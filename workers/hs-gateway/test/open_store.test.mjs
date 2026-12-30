// open_store.test.mjs (2026-12-29): /report for the open store (src/seki.js SEKI_OPEN_STORES, hs-seki-open), which takes no
// store token. The door is a stand-in that signs with a key made here; the log is the real SekiLogDO over node:sqlite.
import { standIn } from "./lib/seki_log_stand_in.mjs";
import worker from "../src/index.js";
import { canonical, OPEN_LIMITS, SEKI_STORES, SEKI_OPEN_STORES, SEKI_READ_STORES, sekiOpen, openBody } from "../src/seki.js";
import { checkDay, openRoom, addressKey, OPEN_SCOPE, SCOPE, OPEN_DOES_NOT_ESTABLISH, DOES_NOT_ESTABLISH } from "../src/seki_log.js";
import { verifyPregate, OPEN_ANSWER_SCHEMA, PREGATE_SCHEMA } from "../src/pregate.js";
import { createHash, generateKeyPairSync } from "node:crypto";

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 400))); } };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const OPEN = "hs-seki-open", KEY = JSON.stringify(generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }));
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json" } });
const rec = (decision, reasons) => canonical({ schema: "a2a-admission-v0", decision, reasons });
const DOOR = {
  read: { applies: true, ok: true, status: 200, decision: "admit", reasons: [], admission_sha256: "ab".repeat(32), record_canonical: rec("admit", []), record_sha256: sha(rec("admit", [])), publish: true, published: null },
  write: { applies: true, ok: false, status: 403, content_type: "application/problem+json", decision: "refuse", reasons: ["prohibited_action"], admission_sha256: "cd".repeat(32), record_canonical: rec("refuse", ["prohibited_action"]),
    record_sha256: sha(rec("refuse", ["prohibited_action"])), publish: true, published: null, body: { status: 403, title: "refused" } },
};
function world(door) {
  const log = standIn(), asked = [], other = [];
  const env = {
    GATEWAY_STORE_SALT: "test-salt", PREGATE_ED25519_JWK: KEY, SEKI_LOG_DO: log.ns,
    SEKI_SVC: { fetch: async (u, i) => { const b = JSON.parse(i.body); asked.push(b); return door ? door(b) : J(DOOR[b.service]); } },
    PDFGEN_SVC: { fetch: async () => { other.push("pdf"); return new Response("x"); } },
    TICKETS_DO: { idFromName: () => "v1", get: () => ({ fetch: async (u) => { other.push("tickets " + u); return J({ ok: false }, 500); } }) },
  };
  return { env, log, asked, other };
}
const PAYLOAD = { text: "a line of the caller's own", key: "anything" };
const bodyOf = (p, content) => JSON.stringify({ ...p, seki: { action_request: { nonce: "11".repeat(16) }, presentation: [], content: content === undefined ? p : content } });
async function call(w, service, text, { store = OPEN, ip = "192.0.2.7", token } = {}) {
  const h = { "Content-Type": "application/json" };
  if (ip) h["CF-Connecting-IP"] = ip;
  if (token) h["x-store-token"] = token;
  const r = await worker.fetch(new Request("https://gw/report?store=" + encodeURIComponent(store) + "&service=" + service, { method: "POST", headers: h, body: text }), w.env, {});
  const t = await r.text();
  const keyDoc = await (await worker.fetch(new Request("https://gw/.well-known/hs-gateway-pregate-key.json"), w.env, {})).json();
  const v = await verifyPregate(t, r.headers.get("X-HS-Pregate-Receipt") || "", r.headers.get("X-HS-Pregate-Signature") || "", keyDoc);
  return { status: r.status, headers: r.headers, text: t, body: JSON.parse(t), receipt: v };
}
const today = () => new Date().toISOString().slice(0, 10);
async function linesOf(w, store = OPEN) {
  const p = await (await worker.fetch(new Request("https://gw/seki/log/lines?store=" + store + "&day=" + today()), w.env, {})).json();
  return p.lines;
}

console.log("[the lists]");
ok("the open store is guarded, read only and open; the other two are not open", SEKI_STORES.includes(OPEN) && SEKI_READ_STORES.includes(OPEN) && JSON.stringify(SEKI_OPEN_STORES) === JSON.stringify([OPEN]) && !sekiOpen("hs-seki-demo") && !sekiOpen("hs-seki-rows"));

console.log("[anybody calls, without a token]");
let w = world();
const text = bodyOf(PAYLOAD);
const a = await call(w, "read", text);
ok("read: 200, the door's admit, its record as it signed it, nothing spent", a.status === 200 && a.body.ok === true && a.body.decision === "admit" && a.body.record_canonical === DOOR.read.record_canonical && a.body.record_sha256 === sha(a.body.record_canonical) && a.body.spent === 0, a.body);
ok("the answer is signed by the gateway under its own name and binds this body and this request", a.receipt.ok && a.receipt.receipt.schema === OPEN_ANSWER_SCHEMA && a.receipt.receipt.request_sha256 === sha(text) && a.receipt.receipt.status === 200, a.receipt);
const b = await call(w, "write", bodyOf(PAYLOAD));
ok("write: 403, the door's refusal and its record", b.status === 403 && b.body.ok === false && b.body.decision === "refuse" && b.body.reasons[0] === "prohibited_action" && b.body.record_sha256 === sha(b.body.record_canonical) && b.receipt.ok, b.body);
ok("the door was asked for this store, the service and the amount 0, with the caller's content", w.asked.length === 2 && w.asked[0].store === OPEN && w.asked[0].service === "read" && w.asked[0].amount === 0 && canonical(w.asked[0].submission.content) === canonical(PAYLOAD));
ok("no ticket was read or spent and no PDF was made", w.other.length === 0, w.other);

console.log("[the caller finds its call in the log]");
const lines = await linesOf(w), parsed = lines.map((l) => JSON.parse(l));
ok("the chain holds: a declaration, then request, door, answer for each call", checkDay(lines) === parsed[parsed.length - 1].record_sha256 && parsed.map((x) => x.kind).join(" ") === "declaration request door answer request door answer");
const mine = parsed.find((x) => x.record_sha256 === a.body.log.request_record_sha256);
ok("the signed answer names the request line, and that line holds the sha256 of the body the caller sent", mine && mine.kind === "request" && mine.body_sha256 === sha(text) && mine.utc_day === a.body.log.utc_day && a.body.log.store === OPEN, a.body.log);
ok("the door line names the record the caller holds, and the answer line the body the gateway signed", parsed[2].door_record_sha256 === a.body.record_sha256 && parsed[2].request_record_sha256 === mine.record_sha256 && parsed[3].body_sha256 === sha(a.text) && parsed[3].body_sha256 === a.receipt.receipt.body_sha256);
ok("the day's declaration says that anyone may be the agent and that no address is kept", parsed[0].scope === OPEN_SCOPE && canonical(parsed[0].does_not_establish) === canonical(OPEN_DOES_NOT_ESTABLISH) && /anyone may be the agent/.test(OPEN_SCOPE) && /no address is kept/.test(OPEN_DOES_NOT_ESTABLISH[3]));
ok("the other stores' declaration is as it was", OPEN_SCOPE !== SCOPE && OPEN_DOES_NOT_ESTABLISH.length === DOES_NOT_ESTABLISH.length + 1 && DOES_NOT_ESTABLISH[0].startsWith("independence: the agent, the gateway and the door are run by the same company"));
ok("the address is in no line and no table", !JSON.stringify(w.log.db.prepare("SELECT * FROM sl_line").all()).includes("192.0.2.7") && !JSON.stringify(w.log.db.prepare("SELECT * FROM sl_open").all()).includes("192.0.2"));

console.log("[an outside caller's answer fixes the other stores' lines too]");
{
  const w2 = world();
  const demo = (await import("../src/seki_log.js")).writeLine, code = (await import("../src/seki_log.js")).sekiLogCode(w2.env, null);
  const put = (store) => demo(w2.log.sql, { store, kind: "request", fields: { service: "report", body_read: true, body_sha256: "aa".repeat(32), body_length: 1 }, code });
  put("hs-seki-demo"); const last = put("hs-seki-demo");
  w2.log.db.prepare("INSERT INTO sl_head (store, day, head, records, declaration_sha256, code_key, first_at, last_at) VALUES ('hs-seki-demo', ?, ?, 12, 'x', 'x', 'x', 'x')").run(new Date(Date.now() - 86400000).toISOString().slice(0, 10), "bb".repeat(32));
  w2.log.db.prepare("INSERT INTO sl_head (store, day, head, records, declaration_sha256, code_key, first_at, last_at) VALUES ('hs-seki-demo', '2026-12-01', ?, 9, 'x', 'x', 'x', 'x')").run("cc".repeat(32));
  const x = await call(w2, "read", bodyOf(PAYLOAD)), hs = x.body.log.heads;
  ok("the signed answer names the last line of hs-seki-demo at that moment, the head of the day before, and its own line", x.receipt.ok && hs.length === 3
    && hs[0].record_sha256 === "bb".repeat(32) && hs[0].n === 12 && hs[1].store === "hs-seki-demo" && hs[1].n === 3 && hs[1].record_sha256 === last.record_sha256
    && hs[2].store === OPEN && hs[2].n === 2 && hs[2].record_sha256 === x.body.log.request_record_sha256, hs);
  const said = JSON.parse((await linesOf(w2, "hs-seki-demo"))[hs[1].n - 1]);
  ok("that line stands at that number in the log of hs-seki-demo", said.record_sha256 === hs[1].record_sha256);
}

console.log("[answers the gateway gives itself]");
const c = await call(w, "read", bodyOf(PAYLOAD, { text: "another" }));
ok("another content than the body: 400 content_mismatch, signed, naming its line; the door is not asked", c.status === 400 && c.body.error === "content_mismatch" && c.receipt.ok && c.receipt.receipt.schema === PREGATE_SCHEMA && /^[0-9a-f]{64}$/.test(c.body.log.request_record_sha256) && w.asked.length === 2, c.body);
const d = await call(w, "report", bodyOf(PAYLOAD));
ok("a service the store does not have: 400 unknown_service with read and write named", d.status === 400 && d.body.error === "unknown_service" && JSON.stringify(d.body.valid) === '["read","write"]' && w.asked.length === 2, d.body);
const d2 = await call(w, "A_STRANGERS_WORDS", bodyOf(PAYLOAD));
ok("a service name a stranger made up is in no answer, no receipt and no line", d2.status === 400 && !d2.text.includes("STRANGER") && d2.receipt.ok && d2.receipt.receipt.service === null && !(await linesOf(w)).join().includes("STRANGER"), d2.body);
const f = await call(w, "read", "{");
ok("a body that is not JSON: 400 bad_payload, in the log", f.status === 400 && f.body.error === "bad_payload" && !!f.body.log);
const g = await call(w, "read", JSON.stringify({ t: "x".repeat(70000) }));
ok("a body over the cap: 413, in the log, the door not asked", g.status === 413 && g.body.error === "body_too_long" && !!g.body.log && w.asked.length === 2);
const all = (await linesOf(w)).map((l) => JSON.parse(l)), named = [c, d, f, g].map((x) => all.find((y) => y.record_sha256 === x.body.log.request_record_sha256));
ok("each of the four is a request line with an answer line of the same body and status", named.every((x) => x && x.kind === "request") && [c, d, f, g].every((x) => all.some((y) => y.kind === "answer" && y.request_record_sha256 === x.body.log.request_record_sha256 && y.body_sha256 === sha(x.text) && y.status === x.status)));

console.log("[a refusal the door gives without a record]");
w = world(() => J({ applies: true, ok: false, status: 403, content_type: "application/problem+json", decision: null, reasons: ["nonce_reused"], publish: false, admission_sha256: "ee".repeat(32), body: { status: 403, detail: "already answered", admission_requirements: { why: { request: { target: "a stranger's words" } } } } }));
const h = await call(w, "read", bodyOf(PAYLOAD));
ok("nothing the caller wrote comes back under the gateway's signature", !h.text.includes("stranger"), h.body);
ok("the door's sentence is passed under door, with no record", h.status === 403 && h.body.record_canonical === null && h.body.record_sha256 === null && h.body.door.detail === "already answered" && h.body.reasons[0] === "nonce_reused" && h.receipt.ok, h.body);
w = world(() => J({ applies: true, ok: false, status: 403, decision: "refuse", reasons: ["presentation_unverifiable"], publish: false, record_canonical: rec("refuse", ["presentation_unverifiable"]), admission_sha256: "ee".repeat(32), body: { status: 403, admission: {} } }));
const h2 = await call(w, "read", bodyOf(PAYLOAD));
ok("a record the door does not keep (nobody signed the request) is not given as one", h2.status === 403 && h2.body.record_canonical === null && h2.body.record_sha256 === null && !!h2.body.door, h2.body);
ok("openBody of a door that gave no reasons says none", JSON.stringify(openBody({ ok: true, decision: "admit", record_canonical: rec("admit", []), record_sha256: "aa" }).reasons) === "[]");
w = world(); w.env.SEKI_SVC = undefined;
const h3 = await call(w, "read", bodyOf(PAYLOAD));
ok("no door bound: 503, signed, in the log", h3.status === 503 && h3.body.error === "seki_door_unavailable" && h3.receipt.ok && !!h3.body.log);

console.log("[the day's count]");
w = world();
const st = [];
for (let i = 0; i < OPEN_LIMITS.calls_a_day_from_one_address + 1; i++) st.push(await call(w, "read", bodyOf({ i }), { ip: "2001:db8:1:2:" + i + "::1" }));
const over = st[st.length - 1];
ok("the thirteenth call of one network is 429, signed, not in the log, and the door is not asked", st.slice(0, -1).every((x) => x.status === 200) && over.status === 429 && over.body.error === "open_store_address_full" && over.receipt.ok && !over.body.log && w.asked.length === 12 && (await linesOf(w)).filter((l) => JSON.parse(l).kind === "request").length === 12, over.body);
ok("another address still gets through", (await call(w, "read", bodyOf(PAYLOAD), { ip: "198.51.100.1" })).status === 200);
w.log.db.prepare("UPDATE sl_open SET calls = ?").run(OPEN_LIMITS.calls_a_day);
const full = await call(w, "read", bodyOf(PAYLOAD), { ip: "198.51.100.2" });
ok("a full day: 429 open_store_day_full, signed", full.status === 429 && full.body.error === "open_store_day_full" && full.receipt.ok);
const by = { day: null, n: new Map() }, t0 = Date.parse("2027-01-02T23:59:59Z");
w.log.db.prepare("DELETE FROM sl_open").run();
for (let i = 0; i < 12; i++) openRoom(w.log.sql, by, OPEN, "192.0.2.9", t0);
ok("the next UTC day starts again, and the day before leaves nothing behind", openRoom(w.log.sql, by, OPEN, "192.0.2.9", t0).ok === false && openRoom(w.log.sql, by, OPEN, "192.0.2.9", t0 + 1000).ok === true && w.log.db.prepare("SELECT day, calls FROM sl_open").all().map((x) => x.day + " " + x.calls).join() === "2027-01-03 1");
let threw = false; try { openRoom(w.log.sql, by, "hs-seki-demo", "x"); } catch { threw = true; }
ok("the count is the open store's only", threw);
ok("one IPv6 network is one address, however it is written", addressKey("2001:DB8:0001:2::9") === addressKey("2001:db8:1:2:ffff:1:2:3") && addressKey("2001:db8::1") === "2001:db8:0:0::/64" && addressKey("::1") === "0:0:0:0::/64" && addressKey("192.0.2.1") === "192.0.2.1" && addressKey(null) === "none");
w.log.down(true);
const dn = await call(w, "read", bodyOf(PAYLOAD), { ip: "198.51.100.3" });
ok("the log cannot be reached: 503 log_unavailable, signed, the door not asked", dn.status === 503 && dn.body.error === "log_unavailable" && dn.receipt.ok);

console.log("[only this store is open]");
w = world();
for (const s of ["hs-seki-demo", "hs-seki-rows", "hs-seki-open!", " hs-seki-open", "HS-SEKI-OPEN"]) {
  const r = await call(w, "read", bodyOf(PAYLOAD), { store: s });
  ok("no token at " + JSON.stringify(s) + ": 401", r.status === 401 && r.body.error === "invalid_store_token" && w.asked.length === 0, r.body);
}
const m = await (await worker.fetch(new Request("https://gw/mcp?store=" + OPEN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "gateway_ask", arguments: { ask: "x" } } }) }), w.env, {})).json();
ok("MCP tools/call does not reach it", m.result.structuredContent.reason === "seki_guarded_store" && w.asked.length === 0);
const he = await (await worker.fetch(new Request("https://gw/health"), { ...w.env, TICKETS_DO: undefined }, {})).json();
ok("GET /health names the open store and its limits", JSON.stringify(he.seki_open_stores) === '["hs-seki-open"]' && he.seki_open_limits.calls_a_day === OPEN_LIMITS.calls_a_day, he);

console.log(fail === 0 ? "ALL PASS (" + pass + ")" : "FAILED " + fail + " of " + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
