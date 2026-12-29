// item_capture (0.4.25, 2026-12-27): one GET of the catalog item url, the SHA-256 of its bytes, their length, the status and
// the time, put into the record. Nothing else of the bytes is kept.
//
// Why. An AI Catalog attestation that points at a gate record wants the digest of the item bytes the observer saw
// (subject.artifactDigest). Until 0.4.24 the gate read the A2A agent card for condition agent_card and kept no digest of it,
// and it fetched no MCP server card at all.
//
// The A2A agent card is captured from the one GET condition agent_card already makes (no second GET), so the digest is
// of the very bytes condition agent_card judged. The MCP server card has no fixed place; it is fetched once only when
// POST /check names it (same origin as the endpoint).
//
// What this suite holds, offline, with a fake fetch:
//   1  measured: the digest and length are those of the served bytes, the card url is GET once, the content is not in the
//      record, values are ASCII strings and integers only, record_sha256 still recomputes; a card with a BOM is read as before
//   1b the verdict does not depend on item_capture: a card over 1 MiB still passes condition agent_card, without a digest
//   2  size limit (1 MiB): exactly the limit is measured; one byte more is not-measured, with and without content-length
//   3  time limit (10 s for the whole fetch): no headers, and headers with a body that stalls, are both not-measured
//   4  redirects: same origin is followed (at most three) and named in redirected_to; another origin is never contacted
//   5  exactly one GET of the item url, also when it fails (no retry); a non-2xx answer is not-measured with its status
//   6  gate-side failure (the gate's relay path) and target failure are told apart in the reason
//   7  POST /check mcp_server_card_url: same origin is captured as the MCP server card; another origin, http and
//      credentials are refused with 400 and nothing is fetched
//   8  records made before 0.4.25 keep their bytes and their sha256: three made-up records in the exact shape of a
//      0.4.24 record (two) and a 0.4.1 record (one), kept as bytes under test/fixtures_item_capture/ with the sha256
//      as the file name, recompute byte for byte through canonicalOf, POST /recompute and the record store, exactly as
//      before, and keep the 0.4.24 key order; a new record differs from a 0.4.24 record only by item_capture.
//      The fixtures are made, not production records: the endpoint is under .made-up-fixture.invalid and the person
//      named in number_safety is a made-up name. The same checks were run once, outside this repository, on three
//      production records of this gate's own rows; all three kept their sha256.
//
// Run: node test/item_capture.test.mjs   (in workers/hs-verify-gate). Exit 1 on any failure.
import worker, { _itemCapture, _recordBytes } from "../src/worker.js";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const C = _itemCapture;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const CTX = { waitUntil(p) { if (p && p.catch) p.catch(() => {}); } };
const jres = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { "content-type": "application/json" } });

const R = [];
const t = (kind, name, ok, detail = "") => R.push({ kind, name, ok: !!ok, detail: String(detail) });

// ---- the fake network -----------------------------------------------------------------------------------------
// Every request is logged. Hosts under .item.invalid answer per ROUTES; anything else answers 599 and is logged as stray.
const LOG = [];
const ROUTES = new Map();   // "https://host/path" -> () => Response | Promise<Response>
const CARD_MARK = "card-body-marker-7f3e";   // must never appear in a record
const CARD = { name: "Item Agent", description: "a card for item_capture " + CARD_MARK, url: "" };
const CARD_BYTES = Buffer.from(JSON.stringify(CARD), "utf8");
const TOOLS = [{ name: "alpha", description: "tool alpha", inputSchema: { type: "object", properties: {} } }];
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === "string" ? url : url.url);
  const method = (init && init.method) || "GET";
  LOG.push({ url: u.href, method });
  const key = u.origin + u.pathname;
  if (ROUTES.has(key)) return await ROUTES.get(key)(init);
  if (/\.item\.invalid$/.test(u.hostname) && u.pathname === "/mcp" && method === "POST") {
    const body = JSON.parse(init.body); const id = body.id;
    if (body.method === "initialize") return jres({ jsonrpc: "2.0", id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "it", version: "0" }, capabilities: { tools: {} } } });
    if (body.method === "tools/list") return jres({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return jres({ jsonrpc: "2.0", id, error: { code: -32601, message: "nope" } });
  }
  if (/\.item\.invalid$/.test(u.hostname) && u.pathname === "/.well-known/agent-card.json") return new Response(CARD_BYTES, { status: 200, headers: { "content-type": "application/json" } });
  if (/\.item\.invalid$/.test(u.hostname)) return new Response("not found", { status: 404 });
  return new Response("stray", { status: 599 });
};
const gets = (href) => LOG.filter((x) => x.url === href && x.method === "GET").length;
const onlyAscii = (v) => {
  let ok = true;
  (function walk(x) {
    if (typeof x === "string") { if (!/^[\x20-\x7e]*$/.test(x)) ok = false; return; }
    if (typeof x === "number") { if (!Number.isInteger(x)) ok = false; return; }
    if (x && typeof x === "object") { for (const k of Object.keys(x)) { if (!/^[a-z_0-9]+$/.test(k)) ok = false; walk(x[k]); } return; }
    ok = false;   // booleans, null, undefined are not in the agreed shape (url null is checked separately)
  })(v);
  return ok;
};
const check = (endpoint, extra) => worker.fetch(new Request("https://gate.horizonshield.dev/check", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint, ...(extra || {}) })
}), {}, CTX);

// ---- 1. measured --------------------------------------------------------------------------------------------------
{
  const EP = "https://one.item.invalid/mcp";
  const CARD_URL = "https://one.item.invalid/.well-known/agent-card.json";
  const before = LOG.length;
  const rec = await (await check(EP)).json();
  const ic = rec.item_capture;
  t("control", "1 the record carries item_capture at the top level, result measured, type A2A agent card, url the card url",
    ic && ic.result === "measured" && ic.type === C.ITEM_TYPE_A2A && ic.url === CARD_URL, JSON.stringify(ic));
  t("control", "1 sha256 is the lowercase hex SHA-256 of the served bytes and length is their byte count",
    ic && ic.sha256 === sha256(CARD_BYTES) && /^[0-9a-f]{64}$/.test(ic.sha256) && ic.length === CARD_BYTES.length, JSON.stringify(ic));
  t("control", "1 status is the integer 200 and fetched_at is an ISO UTC time not before the check started",
    ic && ic.status === 200 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(ic.fetched_at) && ic.fetched_at >= rec.checked_at, ic && ic.fetched_at + " vs " + rec.checked_at);
  t("control", "1 the measured shape has exactly the agreed keys (result, type, url, status, sha256, length, fetched_at)",
    ic && JSON.stringify(Object.keys(ic)) === JSON.stringify(["result", "type", "url", "status", "sha256", "length", "fetched_at"]), ic && Object.keys(ic).join(","));
  t("control", "1 item_capture holds ASCII strings and integers only (no boolean, no null, no fraction)", onlyAscii(ic), JSON.stringify(ic));
  t("attack", "1 the content of the item is not kept: the card's unique marker is nowhere in the record", !JSON.stringify(rec).includes(CARD_MARK));
  const copy = JSON.parse(JSON.stringify(rec)); delete copy.record_sha256; delete copy.recompute_note;
  t("control", "1 record_sha256 recomputes from the record with record_sha256 and recompute_note removed (item_capture inside the hashed bytes)",
    sha256(Buffer.from(JSON.stringify(copy), "utf8")) === rec.record_sha256 && "item_capture" in copy);
  t("control", "1 item_capture is not a condition: checks has the four 0.4.24 conditions and no other",
    JSON.stringify(Object.keys(rec.checks)) === JSON.stringify(["mcp_endpoint", "agent_card", "compensation_disclosure", "determinism"]), Object.keys(rec.checks).join(","));
  t("control", "1 the card url was GET exactly once in this measurement (item_capture reuses the GET of condition agent_card)",
    LOG.slice(before).filter((x) => x.url === CARD_URL && x.method === "GET").length === 1);
  t("control", "1 condition agent_card passed on the same bytes", rec.checks.agent_card.pass === true && rec.checks.agent_card.detail.name === CARD.name);
  t("control", "1 the record says the gate_version of src/worker.js (0.4.25 and later)", rec.gate_version === (readFileSync(new URL("../src/worker.js", import.meta.url), "utf8").match(/const CONFIG = \{\s*version: "(\d+\.\d+\.\d+)"/) || [])[1], rec.gate_version);
}

// ---- 1a. a card with a UTF-8 BOM: res.json() strips it, and so does the new read --------------------------------------
{
  const BOM = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), CARD_BYTES]);
  ROUTES.set("https://bom.item.invalid/.well-known/agent-card.json", () => new Response(BOM, { status: 200 }));
  const rec = await (await check("https://bom.item.invalid/mcp")).json();
  t("control", "1a a card that starts with a UTF-8 BOM still passes condition agent_card (as with res.json() in 0.4.24), and the digest covers the BOM",
    rec.checks.agent_card.pass === true && rec.item_capture.sha256 === sha256(BOM) && rec.item_capture.length === BOM.length, JSON.stringify(rec.item_capture));
  ROUTES.set("https://html.item.invalid/.well-known/agent-card.json", () => new Response("<html>no card</html>", { status: 200 }));
  const h = await (await check("https://html.item.invalid/mcp")).json();
  t("control", "1a a 200 that is not JSON fails condition agent_card with the 0.4.24 reason, and its bytes are still captured (an observation, not a verdict)",
    h.checks.agent_card.pass === false && /agent-card is not JSON/.test(h.checks.agent_card.reason) && h.item_capture.result === "measured" && h.item_capture.length === 20, JSON.stringify(h.item_capture));
}

// ---- 1b. item_capture does not move the verdict ---------------------------------------------------------------------
{
  // a valid card larger than 1 MiB: condition agent_card reads it all, as in 0.4.24, and passes; item_capture writes no digest
  const EP = "https://big.item.invalid/mcp";
  const BIG = Buffer.from(JSON.stringify({ ...CARD, pad: "x".repeat(C.ITEM_CAPTURE_MAX_BYTES) }), "utf8");
  ROUTES.set("https://big.item.invalid/.well-known/agent-card.json", () => new Response(BIG, { status: 200 }));
  const rec = await (await check(EP)).json();
  const ref = await (await check("https://one.item.invalid/mcp")).json();
  t("attack", "1b a card over 1 MiB still passes condition agent_card; item_capture is not-measured (size), and status and reachable are as for a small card",
    rec.item_capture.result === "not-measured" && /size limit/.test(rec.item_capture.reason) && rec.status === ref.status && rec.reachable === ref.reachable && rec.checks.agent_card.pass === true,
    JSON.stringify([rec.status, ref.status, rec.reachable, rec.item_capture]));
  t("control", "1b establishes and does_not_establish do not mention item_capture (gateDisclaimers reads checks only)",
    !JSON.stringify(rec.establishes).includes("item_capture") && !JSON.stringify(rec.does_not_establish).includes("item_capture"));
}

// ---- 2. size limit --------------------------------------------------------------------------------------------------
{
  const M = C.ITEM_CAPTURE_MAX_BYTES;
  t("control", "2 the size limit is 1 MiB", M === 1048576, M);
  const exact = Buffer.alloc(M, 0x61);
  ROUTES.set("https://size.item.invalid/exact.json", () => new Response(exact, { status: 200 }));
  ROUTES.set("https://size.item.invalid/over.json", () => new Response(Buffer.alloc(M + 1, 0x61), { status: 200 }));
  // chunked, no content-length, more than the limit in 64 KiB pieces; counts how many pieces were pulled
  let pulled = 0;
  ROUTES.set("https://size.item.invalid/stream.json", () => new Response(new ReadableStream({
    pull(ctrl) { pulled++; if (pulled > 64) { ctrl.close(); return; } ctrl.enqueue(new Uint8Array(65536)); }
  }), { status: 200 }));
  // a content-length that already says too much: refused before reading
  let bodyRead = false;
  ROUTES.set("https://size.item.invalid/declared.json", () => new Response(new ReadableStream({
    pull(ctrl) { bodyRead = true; ctrl.enqueue(new Uint8Array(10)); ctrl.close(); }
  }, { highWaterMark: 0 }), { status: 200, headers: { "content-length": String(M + 5) } }));   // highWaterMark 0: pull runs only on a read
  const ep = "https://size.item.invalid/mcp";
  const a = await C.captureItem(ep, undefined, "https://size.item.invalid/exact.json");
  t("control", "2 a body of exactly 1 MiB is measured, with its digest and length", a.result === "measured" && a.length === M && a.sha256 === sha256(exact), JSON.stringify(a).slice(0, 200));
  const b = await C.captureItem(ep, undefined, "https://size.item.invalid/over.json");
  t("attack", "2 one byte over 1 MiB is not-measured, reason names the size limit, no digest and no length",
    b.result === "not-measured" && /size limit of 1048576 bytes/.test(b.reason) && !("sha256" in b) && !("length" in b) && b.status === 200, JSON.stringify(b));
  const c = await C.captureItem(ep, undefined, "https://size.item.invalid/stream.json");
  t("attack", "2 a chunked body without content-length is cut at the limit: reading stops after 17 pieces of 64 KiB, not 64",
    c.result === "not-measured" && /size limit/.test(c.reason) && pulled <= 18, pulled + " " + JSON.stringify(c));
  const d = await C.captureItem(ep, undefined, "https://size.item.invalid/declared.json");
  t("attack", "2 a content-length over the limit is refused before the body is read", d.result === "not-measured" && /size limit/.test(d.reason) && bodyRead === false, JSON.stringify(d));
  t("control", "2 the not-measured shape has exactly result, type, url, status, reason here (status because the server answered)",
    JSON.stringify(Object.keys(b)) === JSON.stringify(["result", "type", "url", "status", "reason"]) && onlyAscii(b), Object.keys(b).join(","));
}

// ---- 3. time limit (both cases run together, about 10 s) ----------------------------------------------------------
{
  const late = await C.captureFromBytes(C.ITEM_TYPE_A2A, "https://late.item.invalid/.well-known/agent-card.json", 200, new Uint8Array(5), Date.now() - 10001, []);
  t("attack", "3 A2A: bytes that finished more than 10 s after the GET began get no digest (the card was still read for condition agent_card)",
    late.result === "not-measured" && /time limit of 10000 ms/.test(late.reason) && late.status === 200 && !("sha256" in late), JSON.stringify(late));
  t("control", "3 the time limit is 10 seconds for the whole fetch", C.ITEM_CAPTURE_TIMEOUT_MS === 10000, C.ITEM_CAPTURE_TIMEOUT_MS);
  ROUTES.set("https://slow.item.invalid/never.json", () => new Promise(() => {}));
  ROUTES.set("https://slow.item.invalid/stall.json", () => new Response(new ReadableStream({
    start(ctrl) { ctrl.enqueue(new Uint8Array(100)); }   // first piece, then nothing, never closes
  }), { status: 200 }));
  const t0 = Date.now();
  const [a, b] = await Promise.all([
    C.captureItem("https://slow.item.invalid/mcp", undefined, "https://slow.item.invalid/never.json"),
    C.captureItem("https://slow.item.invalid/mcp", undefined, "https://slow.item.invalid/stall.json")
  ]);
  const secs = (Date.now() - t0) / 1000;
  t("attack", "3 no answer at all is not-measured within the limit, reason names the time limit, no status",
    a.result === "not-measured" && /time limit of 10000 ms/.test(a.reason) && !("status" in a), JSON.stringify(a));
  t("attack", "3 headers with a body that stalls are not-measured within the limit (the limit covers the body, not only the headers)",
    b.result === "not-measured" && /time limit of 10000 ms/.test(b.reason) && b.status === 200, JSON.stringify(b));
  t("control", "3 both ended near 10 s, not later", secs >= 9.5 && secs < 13, secs);
}

// ---- 4. redirects -----------------------------------------------------------------------------------------------------
{
  const R1 = "https://redir.item.invalid/a.json", R2 = "https://redir.item.invalid/b.json";
  ROUTES.set(R1, () => new Response("", { status: 302, headers: { location: "/b.json" } }));
  ROUTES.set(R2, () => new Response(CARD_BYTES, { status: 200 }));
  const a = await C.captureItem("https://redir.item.invalid/mcp", undefined, R1);
  t("control", "4 a same-origin redirect is followed; url stays the stated url, redirected_to names where the bytes came from, the digest is of those bytes",
    a.result === "measured" && a.url === R1 && a.redirected_to === R2 && a.sha256 === sha256(CARD_BYTES), JSON.stringify(a));
  const X1 = "https://redir.item.invalid/x.json";
  ROUTES.set(X1, () => new Response("", { status: 301, headers: { location: "https://elsewhere.item.invalid/card.json" } }));
  const before = LOG.length;
  const b = await C.captureItem("https://redir.item.invalid/mcp", undefined, X1);
  t("attack", "4 a redirect to another origin is not followed: not-measured, reason says off-origin, and the other origin got no request",
    b.result === "not-measured" && /redirected off-origin to elsewhere\.item\.invalid/.test(b.reason) && !LOG.slice(before).some((x) => /elsewhere/.test(x.url)), JSON.stringify(b));
  for (let i = 0; i < 5; i++) ROUTES.set("https://loop.item.invalid/" + i + ".json", () => new Response("", { status: 307, headers: { location: "/" + (i + 1) + ".json" } }));
  const c = await C.captureItem("https://loop.item.invalid/mcp", undefined, "https://loop.item.invalid/0.json");
  t("attack", "4 more than three same-origin redirects is not-measured (too many redirects)", c.result === "not-measured" && /too many redirects/.test(c.reason), JSON.stringify(c));
  // the A2A card through /check: same rules, because it is the GET of condition agent_card
  ROUTES.set("https://ra.item.invalid/.well-known/agent-card.json", () => new Response("", { status: 302, headers: { location: "/card2.json" } }));
  ROUTES.set("https://ra.item.invalid/card2.json", () => new Response(CARD_BYTES, { status: 200 }));
  const ra = await (await check("https://ra.item.invalid/mcp")).json();
  t("control", "4 A2A: a same-origin redirect of the card is followed and named in redirected_to",
    ra.item_capture.result === "measured" && ra.item_capture.redirected_to === "https://ra.item.invalid/card2.json" && ra.item_capture.sha256 === sha256(CARD_BYTES), JSON.stringify(ra.item_capture));
  ROUTES.set("https://rx.item.invalid/.well-known/agent-card.json", () => new Response("", { status: 302, headers: { location: "https://elsewhere2.item.invalid/c.json" } }));
  const b2 = LOG.length;
  const rx = await (await check("https://rx.item.invalid/mcp")).json();
  t("attack", "4 A2A: a redirect of the card to another origin is not followed and item_capture is not-measured (target)",
    rx.item_capture.result === "not-measured" && /^target: redirected off-origin/.test(rx.item_capture.reason) && !LOG.slice(b2).some((x) => /elsewhere2/.test(x.url)), JSON.stringify(rx.item_capture));
}

// ---- 5. exactly one GET, no retry; non-2xx -----------------------------------------------------------------------------
{
  const U = "https://once.item.invalid/card.json";
  ROUTES.set(U, () => new Response(CARD_BYTES, { status: 200 }));
  const n0 = gets(U);
  await C.captureItem("https://once.item.invalid/mcp", undefined, U);
  t("control", "5 a successful capture GETs the item url exactly once", gets(U) - n0 === 1, gets(U) - n0);
  const F = "https://once.item.invalid/fail.json";
  ROUTES.set(F, () => new Response("busy", { status: 503 }));
  const a = await C.captureItem("https://once.item.invalid/mcp", undefined, F);
  t("control", "5 a failing capture is not retried (one GET) and is not-measured with the integer status and a reason naming it",
    gets(F) === 1 && a.result === "not-measured" && a.status === 503 && /http 503/.test(a.reason), JSON.stringify(a));
  const N = "https://once.item.invalid/missing.json";
  const b = await C.captureItem("https://once.item.invalid/mcp", undefined, N);
  t("control", "5 a 404 is not-measured with status 404 (the server answered; there were no item bytes)", b.result === "not-measured" && b.status === 404, JSON.stringify(b));
}

// ---- 6. gate-side failure and target failure ---------------------------------------------------------------------------
{
  // the gate measuring itself with no relay configured: the existing gate-side rule of probeFetch
  const self = await (await check("https://gate.horizonshield.dev/mcp")).json();
  const a = self.item_capture;
  t("control", "6 a self-probe without a relay is not-measured and the reason starts with gate-side failure",
    a.result === "not-measured" && /^gate-side failure \(the gate's own instrument, not a statement about the target\)/.test(a.reason) && a.url === "https://gate.horizonshield.dev/.well-known/agent-card.json" && self.checks.agent_card.gate_side === true, JSON.stringify(a));
  // an own-zone row in http context with a relay that throws: gate-side, as condition agent_card says
  const env = { RELAY_URL: "https://relay.item.invalid/relay", RELAY_TOKEN: "relay-token-test" };
  ROUTES.set("https://relay.item.invalid/relay", () => { throw new TypeError("fetch failed"); });
  ROUTES.set("https://own.horizonshield.dev/.well-known/agent-card.json", () => { throw new Error("must go through the relay"); });
  // GATE_ENV is set by the HTTP entry; a /check through the worker carries env
  const recRes = await worker.fetch(new Request("https://gate.horizonshield.dev/check", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: "https://own.horizonshield.dev/mcp" })
  }), env, CTX);
  const rec = await recRes.json();
  t("control", "6 a relay that cannot be reached makes item_capture not-measured with a gate-side reason, next to the gate_side conditions",
    rec.item_capture && rec.item_capture.result === "not-measured" && /^gate-side failure/.test(rec.item_capture.reason) && rec.checks.agent_card.gate_side === true,
    JSON.stringify(rec.item_capture));
  // the target itself unreachable: a target reason, never gate-side
  ROUTES.set("https://down.item.invalid/card.json", () => { throw new TypeError("fetch failed"); });
  const b = await C.captureItem("https://down.item.invalid/mcp", undefined, "https://down.item.invalid/card.json");
  t("control", "6 a target that cannot be reached is not-measured with a reason starting target:, never gate-side",
    b.result === "not-measured" && /^target: fetch failed/.test(b.reason) && !/gate-side/.test(b.reason), JSON.stringify(b));
}

// ---- 7. POST /check mcp_server_card_url --------------------------------------------------------------------------------
{
  const EP = "https://srv.item.invalid/mcp";
  const SC = "https://srv.item.invalid/mcp/server-card";
  const SC_BYTES = Buffer.from(JSON.stringify({ name: "srv", version: "1.0.0" }), "utf8");
  ROUTES.set(SC, () => new Response(SC_BYTES, { status: 200 }));
  const n0 = gets(SC);
  const rec = await (await check(EP, { mcp_server_card_url: SC + "#frag" })).json();
  const ic = rec.item_capture;
  t("control", "7 a same-origin mcp_server_card_url is captured as the MCP server card (type, url without fragment, digest, length)",
    ic && ic.result === "measured" && ic.type === C.ITEM_TYPE_MCP && ic.url === SC && ic.sha256 === sha256(SC_BYTES) && ic.length === SC_BYTES.length, JSON.stringify(ic));
  t("control", "7 the server card url was GET exactly once in that measurement", gets(SC) - n0 === 1, gets(SC) - n0);
  const bad = [
    ["https://other.item.invalid/server-card", /same origin/],
    ["http://srv.item.invalid/server-card", /https/],
    ["https://u:p@srv.item.invalid/server-card", /credentials/],
    ["not a url", /not a URL/],
    [42, /non-empty string/]
  ];
  for (const [v, re] of bad) {
    const before = LOG.length;
    const res = await check(EP, { mcp_server_card_url: v });
    const j = await res.json();
    t("attack", "7 mcp_server_card_url " + JSON.stringify(v) + " is refused with 400 and nothing is fetched",
      res.status === 400 && j.error === "mcp_server_card_url_rejected" && re.test(j.reason) && LOG.length === before, res.status + " " + JSON.stringify(j));
  }
  const nu = await C.captureItem(EP, undefined, null);
  t("control", "7 with no server card url the MCP capture is not-measured, url null, and says the gate does not guess a path",
    nu.result === "not-measured" && nu.url === null && /does not guess/.test(nu.reason) && nu.type === C.ITEM_TYPE_MCP, JSON.stringify(nu));
  const none = await (await check(EP, { mcp_server_card_url: null })).json();
  t("control", "7 mcp_server_card_url null is the same as absent (the A2A agent card is captured)", none.item_capture && none.item_capture.type === C.ITEM_TYPE_A2A);
}

// ---- 8. records made before 0.4.25 keep their bytes and sha256 ---------------------------------------------------------
{
  const FIX = path.join(HERE, "fixtures_item_capture");
  const files = readdirSync(FIX).filter((f) => /^[0-9a-f]{64}\.json$/.test(f)).sort();
  t("control", "8 three made-up records are kept as fixtures, named by the sha256 of their bytes", files.length === 3 && readdirSync(FIX).length === 3, readdirSync(FIX).join(","));
  const KEYS_0424_BYTES = ["gate", "gate_version", "gate_commit", "endpoint", "checked_at", "reachable", "status", "scope_note", "tools_called", "coordinate_derivation", "consent_basis", "consent_source", "consent_lookup", "probed_via", "measured_from", "checks", "absence_vs_failure", "canonicalization", "establishes", "does_not_establish", "number_safety"];
  const versions = [];
  for (const f of files) {
    const sha = f.slice(0, 64);
    const bytes = readFileSync(path.join(FIX, f));
    const rec = JSON.parse(bytes.toString("utf8"));
    versions.push(rec.gate_version);
    const tag = f.slice(0, 12) + " (" + rec.gate_version + ")";
    t("control", "8 " + tag + ": a made-up record, not a production one (its endpoint is under .made-up-fixture.invalid)",
      typeof rec.endpoint === "string" && new URL(rec.endpoint).hostname.endsWith(".made-up-fixture.invalid"), rec.endpoint);
    t("control", "8 " + tag + ": the fixture bytes hash to its name", sha256(bytes) === sha);
    t("control", "8 " + tag + ": it is shaped as a record before 0.4.25 and carries no item_capture and no manifest_sha256",
      rec.gate_version !== "0.4.25" && !("item_capture" in rec) && !bytes.toString("utf8").includes("manifest_sha256"));
    if (rec.gate_version === "0.4.24") {
      // a scheduled sweep record has no consent_lookup (only POST /check without proven consent writes it)
      const want = KEYS_0424_BYTES.filter((k) => k !== "consent_lookup");
      t("control", "8 " + tag + ": its keys are the keys of a 0.4.24 sweep record, in the 0.4.24 order",
        JSON.stringify(Object.keys(rec)) === JSON.stringify(want), Object.keys(rec).join(","));
    }
    t("control", "8 " + tag + ": canonicalOf in this version gives the same bytes (the hashed form did not change)",
      _recordBytes.canonicalOf(rec) === bytes.toString("utf8"));
    const rc = await worker.fetch(new Request("https://gate.horizonshield.dev/recompute", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ object: rec, claimed: sha })
    }), {}, CTX);
    const rj = await rc.json();
    t("control", "8 " + tag + ": POST /recompute in this version reproduces record_sha256 from the record",
      rc.status === 200 && rj.mode === "verify" && rj.claimed === sha && rj.reproduced === true, rc.status + " " + JSON.stringify(rj).slice(0, 240));
    const moved = { ...rec, checked_at: rec.checked_at.replace(/.$/, (c) => (c === "Z" ? "z" : "Z")) };
    const rc2 = await worker.fetch(new Request("https://gate.horizonshield.dev/recompute", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ object: moved, claimed: sha })
    }), {}, CTX);
    const rj2 = await rc2.json();
    t("attack", "8 " + tag + ": the same record with one character of checked_at changed does not reproduce the sha (the check is not vacuous)",
      rj2.reproduced === false, rc2.status + " " + JSON.stringify(rj2).slice(0, 160));
    const kvs = new Map();
    const env = { HS_VERIFY_KV: { get: async (k) => (kvs.has(k) ? kvs.get(k) : null), put: async (k, v) => { kvs.set(k, v); }, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) } };
    const st = await _recordBytes.storeRecordBytes(env, { ...rec, record_sha256: sha });
    t("control", "8 " + tag + ": the record store of this version accepts it under the same sha (it rehashes the bytes)", st.stored === true && st.sha === sha, JSON.stringify(st));
  }
  t("control", "8 the fixtures cover two 0.4.24 records and one 0.4.1 record", JSON.stringify(versions.slice().sort()) === JSON.stringify(["0.4.1", "0.4.24", "0.4.24"]), versions.join(","));
  // a 0.4.24 record, made by the base commit with the same fake network, has exactly these top-level keys in this order
  const KEYS_0424 = ["gate", "gate_version", "gate_commit", "endpoint", "checked_at", "reachable", "status", "scope_note", "tools_called", "coordinate_derivation", "consent_basis", "consent_source", "consent_lookup", "probed_via", "measured_from", "checks", "absence_vs_failure", "canonicalization", "establishes", "does_not_establish", "number_safety", "record_sha256", "recompute_note"];
  const rec = await (await check("https://one.item.invalid/mcp")).json();
  const keys = Object.keys(rec).filter((k) => k !== "item_capture");
  t("control", "8 a 0.4.25 record minus item_capture has the 0.4.24 keys in the 0.4.24 order (the only new field is item_capture, after measured_from)",
    JSON.stringify(keys) === JSON.stringify(KEYS_0424) && Object.keys(rec).indexOf("item_capture") === Object.keys(rec).indexOf("measured_from") + 1, Object.keys(rec).join(","));
}

// ---- report ---------------------------------------------------------------------------------------------------------
const stray = LOG.filter((x) => !/\.item\.invalid$|\.horizonshield\.dev$/.test(new URL(x.url).hostname));
t("control", "no request left the fake network's hosts", stray.length === 0, stray.map((x) => x.url).join(" "));
let pass = 0;
for (const r of R) { console.log((r.ok ? "  ok   " : "  NG   ") + "[" + r.kind + "] " + r.name + (r.ok ? "" : "   <<< " + r.detail)); if (r.ok) pass++; }
console.log("");
console.log("=== " + pass + " / " + R.length + " 合格 (item capture、扉 0.4.25) ===");
process.exit(pass === R.length ? 0 : 1);
