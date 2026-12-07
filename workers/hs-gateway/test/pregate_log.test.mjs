// pregate_log.test.mjs (2026-12-08, branch lab/gateway-pregate-signed; not merged or deployed before 2027-01-11 JST):
// the gateway's own copy of the receipts it gives before the gate (src/pregate_log.js).
//
//   1. the Merkle tree: the CT reference vectors of RFC 6962 (roots of 1 to 8 leaves, four audit paths), and against a
//      reference written here with node:crypto for every size up to 70 and every index: the root, the path, inclusion
//      verified, and a wrong index, size, path or root refused;
//   2. the log (PregateLogDO over a real SQLite, node:sqlite): leaves, counts, duplicates, the cap of a day, closing (not
//      today, not before the log opened, once, the same bytes every time), the record signed, proofs only to a closed day;
//   3. the gateway (src/index.js): every answer before the gate leaves a leaf (the receipt's leaf hash) or, for a call with
//      no store or a bad store token, a count; an admitted call and a door's refusal leave nothing; the routes; the cron
//      closes yesterday, signs it and appends it to the ledger once, and tries again when the ledger did not take it;
//      the receipts themselves and the store's hash are nowhere in the log; a log that fails never changes an answer.
process.removeAllListeners("warning");
process.on("warning", function (w) { if (w && w.name !== "ExperimentalWarning") console.error(String(w)); });
const { DatabaseSync } = await import("node:sqlite");
import { createHash, createPublicKey, verify as nodeVerify } from "node:crypto";

const RealDate = Date;
let NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
};

const worker = (await import("../src/index.js")).default;
const { TicketLedgerDO } = await import("../src/ticket_do.js");
const { SEKI_STORES, SEKI_READ_STORES } = await import("../src/seki.js");
const { unb64url } = await import("../src/pregate.js");
const L = await import("../src/pregate_log.js");

let pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 400))); } }
const H = (b) => createHash("sha256").update(b).digest();
const hexOf = (u8) => Buffer.from(u8).toString("hex");
const B = (h) => new Uint8Array(Buffer.from(h, "hex"));

// ---- 1. the tree ----
const refLeaf = (d) => H(Buffer.concat([Buffer.from([0]), Buffer.from(d)]));
const refNode = (l, r) => H(Buffer.concat([Buffer.from([1]), l, r]));
function refSplit(n) { let k = 1; while (k * 2 < n) k *= 2; return k; }
function refRoot(hs) { if (hs.length === 0) return H(Buffer.alloc(0)); if (hs.length === 1) return hs[0]; const k = refSplit(hs.length); return refNode(refRoot(hs.slice(0, k)), refRoot(hs.slice(k))); }
function refPath(m, hs) { const n = hs.length; if (n <= 1) return []; const k = refSplit(n); return m < k ? refPath(m, hs.slice(0, k)).concat([refRoot(hs.slice(k))]) : refPath(m - k, hs.slice(k)).concat([refRoot(hs.slice(0, k))]); }
// the inclusion check of RFC 9162 2.1.3.2, written again here
function refVerify(leaf, index, size, path, root) {
  if (index >= size) return false;
  let fn = index, sn = size - 1, r = leaf;
  for (const p of path) {
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) { r = refNode(p, r); if ((fn & 1) === 0) while ((fn & 1) === 0 && fn !== 0) { fn >>= 1; sn >>= 1; } }
    else r = refNode(r, p);
    fn >>= 1; sn >>= 1;
  }
  return sn === 0 && Buffer.compare(r, root) === 0;
}
const CT = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"].map((h) => Buffer.from(h, "hex"));
const CT_ROOTS = ["6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d", "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
  "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77", "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
  "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4", "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
  "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c", "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328"];
const CT_PATHS = [[0, 8, ["96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7", "5f083f0a1a33ca076a95279832580db3e0ef4584bdff1f54c8a360f50de3031e", "6b47aaf29ee3c2af9af889bc1fb9254dabd31177f16232dd6aab035ca39bf6e4"]],
  [5, 8, ["bc1a0643b12e4d2d7c77918f44e0f4f79a838b6cf9ec5b5c283e1f4d88599e6b", "ca854ea128ed050b41b35ffc1b87b8eb2bde461e9e3b5596ece6b9d5975a0ae0", "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7"]],
  [2, 3, ["fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125"]],
  [1, 5, ["6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d", "5f083f0a1a33ca076a95279832580db3e0ef4584bdff1f54c8a360f50de3031e", "bc1a0643b12e4d2d7c77918f44e0f4f79a838b6cf9ec5b5c283e1f4d88599e6b"]]];
const ctLeaves = [];
for (const d of CT) ctLeaves.push(await L.leafHashOf(new Uint8Array(d)));
let ctOk = true;
for (let i = 1; i <= 8; i++) if (hexOf(await L.treeHash(ctLeaves.slice(0, i))) !== CT_ROOTS[i - 1]) ctOk = false;
ok("RFC 6962 reference roots of 1 to 8 leaves (the CT test vectors)", ctOk);
ok("the empty tree is sha256 of no bytes", hexOf(await L.treeHash([])) === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
for (const [m, n, want] of CT_PATHS) {
  const p = (await L.auditPath(m, ctLeaves.slice(0, n))).map(hexOf);
  ok("RFC 6962 reference audit path of leaf " + m + " in a tree of " + n, JSON.stringify(p) === JSON.stringify(want), p);
  ok("  and it verifies to the reference root", await L.verifyInclusion(ctLeaves[m], m, n, want.map(B), B(CT_ROOTS[n - 1])));
}
let rnd = 7; const next = () => { rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0; return rnd; };
let treeBad = 0, pathBad = 0, verBad = 0, refuseBad = 0, checked = 0;
for (let n = 0; n <= 70; n++) {
  const data = Array.from({ length: n }, () => Buffer.from(String(next()) + ":" + String(next())));
  const mine = []; for (const d of data) mine.push(await L.leafHashOf(new Uint8Array(d)));
  const ref = data.map(refLeaf);
  if (mine.some((x, i) => Buffer.compare(Buffer.from(x), ref[i]) !== 0)) treeBad++;
  const root = await L.treeHash(mine);
  if (Buffer.compare(Buffer.from(root), refRoot(ref)) !== 0) treeBad++;
  for (let m = 0; m < n; m++) {
    checked++;
    const p = await L.auditPath(m, mine), rp = refPath(m, ref);
    if (p.length !== rp.length || p.some((x, i) => Buffer.compare(Buffer.from(x), rp[i]) !== 0)) pathBad++;
    if (!(await L.verifyInclusion(mine[m], m, n, p, root)) || !refVerify(ref[m], m, n, rp, refRoot(ref))) verBad++;
    // a wrong index, a changed path, a path with one more node, another root, an index past the size: refused. (A
    // wrong size with the same root is not refused by the check alone: RFC 9162 binds the size to the root through the
    // signed tree head, here the signed day record, which carries both count and root.)
    const other = Buffer.from(root); other[0] ^= 1;
    const bent = p.map((x) => Uint8Array.from(x)); if (bent.length) bent[0][0] ^= 1;
    const wrong = [n > 1 && await L.verifyInclusion(mine[m], (m + 1) % n, n, p, root),
      bent.length > 0 && await L.verifyInclusion(mine[m], m, n, bent, root),
      await L.verifyInclusion(mine[m], m, n, p.concat([mine[0]]), root),
      await L.verifyInclusion(mine[m], m, n, p, new Uint8Array(other)),
      await L.verifyInclusion(mine[m], n, n, p, root), await L.verifyInclusion(mine[m], -1, n, p, root)];
    if (wrong.some((x) => x === true)) refuseBad++;
  }
}
ok("leaf hashes and roots for every size 0 to 70 are the reference's", treeBad === 0, treeBad);
ok("audit paths for every index (" + checked + ") are the reference's", pathBad === 0, pathBad);
ok("every path verifies, by this module and by the reference check", verBad === 0, verBad);
ok("a wrong index, path or root, an extra node or an index past the size is refused every time", refuseBad === 0, refuseBad);

// ---- 2. the log ----
function sqlite() {
  const db = new DatabaseSync(":memory:");
  const none = { toArray() { return []; } };
  return { db, exec(q, ...args) {
    const s = q.trim();
    if (/^(CREATE)/i.test(s) && args.length === 0) { db.exec(s); return none; }
    const st = db.prepare(s);
    if (/^SELECT/i.test(s)) { const rows = st.all(...args); return { toArray() { return rows; } }; }
    st.run(...args); return none;
  } };
}
async function makeKey() {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const j = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { text: JSON.stringify({ kty: j.kty, crv: j.crv, d: j.d, x: j.x }), x: j.x, d: j.d, kid: createHash("sha256").update(Buffer.from(j.x, "base64url")).digest("hex").slice(0, 16) };
}
const K = await makeKey();
const verifySig = (bytes, sigB64, x) => nodeVerify(null, Buffer.from(bytes), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), Buffer.from(sigB64, "base64url"));
const leafX = (s) => createHash("sha256").update(s).digest("hex");

NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const st1 = sqlite();
const D1 = new L.PregateLogDO({ storage: { sql: st1 } }, { PREGATE_ED25519_JWK: K.text });
ok("the log opens with its time", D1._openedAt() === "2026-12-08T10:00:00.000Z", D1._openedAt());
const a1 = D1.append({ leaf: leafX("a") }), a2 = D1.append({ leaf: leafX("b") }), a3 = D1.append({ leaf: leafX("a") });
ok("a leaf, a second, the first again: seq 1, 2, then duplicate of 1", a1.seq === 1 && a2.seq === 2 && a3.duplicate === true && a3.seq === 1, [a1, a2, a3]);
ok("a leaf that is not 64 lowercase hex is refused", D1.append({ leaf: "ABC" }).error === "bad_leaf" && D1.append({ leaf: leafX("x").toUpperCase() }).error === "bad_leaf" && D1.append({}).error === "bad_leaf");
D1.append({ why: "store_required" }); D1.append({ why: "store_required" }); D1.append({ why: "invalid_store_token" });
ok("an answer that is only counted is counted, any other why is not", D1.append({ why: "bad_payload" }).error === "bad_leaf" && JSON.stringify(D1._counts("2026-12-08")) === JSON.stringify({ store_required: 2, invalid_store_token: 1, over_cap: 0 }), D1._counts("2026-12-08"));
const open1 = D1.day("2026-12-08");
ok("an open day says so, with what it holds so far", open1.closed === false && open1.count_so_far === 2 && open1.counted_so_far.store_required === 2, open1);
const c0 = await D1.close("2026-12-08", "g");
ok("today is not closed (409 day_not_over)", c0.ok === false && c0.status === 409 && c0.error === "day_not_over", c0);
ok("a day to come is not closed", (await D1.close("2026-12-09", "g")).error === "day_not_over");
ok("a day before the log opened is never closed (409 before_the_log)", (await D1.close("2026-12-07", "g")).error === "before_the_log");
ok("a day that does not exist is not closed", (await D1.close("2026-02-30", "g")).ok === false && (await D1.close("x", "g")).ok === false);
ok("an open day's leaf has no proof yet (409 day_not_closed)", (await D1.proof(leafX("a"))).status === 409);
ok("an unknown leaf: 404; a leaf that is not hex: 400", (await D1.proof(leafX("zz"))).status === 404 && (await D1.proof("nope")).status === 400);
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
D1.append({ leaf: leafX("c") });   // a leaf of the next day: it is not in the closed day
const c1 = await D1.close("2026-12-08", "0.1.0-draft");
const rec1 = c1.answer && c1.answer.record;
const recBytes = c1.answer ? unb64url(c1.answer.record_b64) : new Uint8Array();
ok("the ended day closes: count 2, the root of its two leaves, its counts, the rules", c1.ok && rec1.count === 2 && rec1.root === refRoot([B(leafX("a")), B(leafX("b"))].map(Buffer.from)).toString("hex")
  && JSON.stringify(rec1.counted) === JSON.stringify({ invalid_store_token: 1, over_cap: 0, store_required: 2 }) && rec1.day === "2026-12-08" && rec1.schema === L.PREGATE_DAY_SCHEMA && /RFC 6962/.test(rec1.tree), rec1);
ok("the record is the canonical bytes, signed with the gateway's key (node:crypto)", rec1 && rec1.kid === K.kid && c1.answer.kid === K.kid && verifySig(recBytes, c1.answer.signature_b64, K.x), c1.answer);
const c1b = await D1.close("2026-12-08", "other");
ok("closing again changes nothing: the same bytes and signature", c1b.ok && c1b.already === true && c1b.answer.record_b64 === c1.answer.record_b64 && c1b.answer.signature_b64 === c1.answer.signature_b64);
const p1 = await D1.proof(leafX("b"));
ok("a proof to the closed day's root, checked by the reference", p1.ok && p1.answer.index === 1 && p1.answer.count === 2 && refVerify(B(leafX("b")), 1, 2, p1.answer.path.map((h) => Buffer.from(h, "hex")), Buffer.from(rec1.root, "hex")), p1);
ok("the proof carries the day's record bytes and signature", p1.ok && p1.answer.record_b64 === c1.answer.record_b64 && p1.answer.signature_b64 === c1.answer.signature_b64);
ok("the next day's leaf is not in the closed day, and its day is open", (await D1.proof(leafX("c"))).status === 409 && D1.day("2026-12-09").count_so_far === 1);
ok("due: the closed day is due until it is anchored", JSON.stringify(D1.due(7)) === JSON.stringify(["2026-12-08"]), D1.due(7));
D1.anchored("2026-12-08", { anchored: true, entry: 501 });
ok("due: an anchored day is not due; a day before the log is never due", JSON.stringify(D1.due(7)) === "[]" && D1.day("2026-12-08").anchor.entry === 501, D1.due(7));
// nothing of a receipt is kept: only leaf hashes, counts, day records
const tables = st1.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
ok("the log's tables: counted, days, leaves (seq, day, leaf), meta", JSON.stringify(tables) === JSON.stringify(["counted", "days", "leaves", "meta"]) && JSON.stringify(st1.db.prepare("SELECT * FROM leaves LIMIT 1").columns().map((c) => c.name)) === JSON.stringify(["seq", "day", "leaf"]), tables);
// two closes of one day that overlap store one record, and both answer it
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const D4 = new L.PregateLogDO({ storage: { sql: sqlite() } }, { PREGATE_ED25519_JWK: K.text });
D4.append({ leaf: leafX("r1") }); D4.append({ leaf: leafX("r2") });
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
const [o1, o2] = await Promise.all([D4.close("2026-12-08", "g"), (async () => { NOW += 5; return D4.close("2026-12-08", "g"); })()]);
ok("two overlapping closes of one day: one record, the same bytes in both answers", o1.ok && o2.ok && o1.answer.record_b64 === o2.answer.record_b64 && (o1.already !== o2.already || (o1.already === false && o2.already === false && o1.answer.record_b64 === o2.answer.record_b64)), [o1.already, o2.already]);
// a log with no key: the record is closed unsigned
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const D2 = new L.PregateLogDO({ storage: { sql: sqlite() } }, {});
D2.append({ leaf: leafX("q") });
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
const c2 = await D2.close("2026-12-08", "g");
ok("no key: the day closes with kid null and no signature", c2.ok && c2.answer.record.kid === null && c2.answer.signature_b64 === null && c2.answer.kid === null, c2.answer);
// the cap of a day: past it, receipts are only counted
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const D3 = new L.PregateLogDO({ storage: { sql: sqlite() } }, {});
for (let i = 0; i < L.PREGATE_LOG_DAY_CAP; i++) D3.append({ leaf: leafX("cap" + i) });
const over = D3.append({ leaf: leafX("one more") });
ok("past " + L.PREGATE_LOG_DAY_CAP + " leaves a day, a receipt is counted as over_cap, not logged", over.counted === "over_cap" && D3._leaves("2026-12-08").length === L.PREGATE_LOG_DAY_CAP && D3._counts("2026-12-08").over_cap === 1, over);
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
const t0 = RealDate.now();
const c3 = await D3.close("2026-12-08", "g");
const ms = RealDate.now() - t0;
ok("a full day of " + L.PREGATE_LOG_DAY_CAP + " leaves closes, its root the reference's (" + ms + " ms here)", c3.ok && c3.answer.record.count === L.PREGATE_LOG_DAY_CAP && c3.answer.record.counted.over_cap === 1
  && c3.answer.record.root === refRoot(D3._leaves("2026-12-08").map((h) => Buffer.from(h, "hex"))).toString("hex"), [c3.ok, ms]);

// ---- 3. the gateway ----
function sqlStub() { const s = sqlite(); return s; }
const SALT = "test-salt";
async function tok(store) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SALT), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("hs-gateway-store:" + store));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const j = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } });
const ADMIT = { applies: true, ok: true, decision: "admit", admission_sha256: "a".repeat(64), record_sha256: "b".repeat(64), published: { accepted: true } };
function makeGateway(opts = {}) {
  const ticketsDO = new TicketLedgerDO({ storage: { sql: sqlStub() } }, {});
  const c = { pdf: 0, door: 0, appends: [] };
  const env = {
    ADMIN_KEY: "test-admin", GATEWAY_STORE_SALT: SALT,
    TICKETS_DO: { idFromName: () => "v1", get: () => ({ fetch: (u, init) => ticketsDO.fetch(new Request(u, init)) }) },
    PDFGEN_SVC: { fetch: async () => { c.pdf++; return new Response("%PDF-1.7 stub", { headers: { "Content-Type": "application/pdf" } }); } },
    SEKI_SVC: { fetch: async () => { c.door++; return (opts.door || (() => j(ADMIT)))(); } },
    LEDGER_SVC: { fetch: async (u, init) => { const b = JSON.parse(init.body); b._key = new Headers(init.headers).get("x-ledger-key"); b._url = String(u); c.appends.push(b); return (opts.ledger || (() => j({ ok: true, n: 600 + c.appends.length })))(b); } }
  };
  if (opts.key !== false) env.PREGATE_ED25519_JWK = K.text;
  if (opts.token !== false) env.LEDGER_ADMIN_TOKEN = "ledger-token";
  let log = null;
  if (opts.log !== false) {
    log = new L.PregateLogDO({ storage: { sql: sqlite() } }, env);
    env.PREGATE_LOG = { idFromName: () => "v0", get: () => ({ fetch: async (u, init) => { if (opts.logThrows) throw new Error("log down"); return log.fetch(new Request(u, init)); } }) };
  }
  return { env, c, log };
}
async function call(g, method, p, opts = {}) {
  const pending = [];
  const ctx = { waitUntil: (pr) => pending.push(pr) };
  const headers = { "Content-Type": "application/json" };
  if (opts.token !== undefined) headers["x-store-token"] = opts.token;
  const r = await worker.fetch(new Request("https://gw" + p, { method, headers, body: opts.body }), g.env, ctx);
  const text = await r.text();
  const waited = await Promise.all(pending);
  return { r, text, waited };
}
async function grant(g, store, n) { return call(g, "GET", "/admin/grant?store=" + encodeURIComponent(store) + "&tickets=" + n, {}).then(() => null).catch(() => null); }
async function grantReal(g, store, n) { return worker.fetch(new Request("https://gw/admin/grant?store=" + encodeURIComponent(store) + "&tickets=" + n, { headers: { "X-Admin-Key": "test-admin" } }), g.env, {}); }

const G = SEKI_STORES.filter((s) => SEKI_READ_STORES.indexOf(s) < 0)[0], U = "pregate-log-store";
const P = { koji_type: "gaiheki_30tsubo", teiji_kingaku: 1200000 };
const guarded = (payload, content) => JSON.stringify(Object.assign({}, payload, { seki: { action_request: { nonce: "11".repeat(16) }, presentation: [], content: content === undefined ? payload : content } }));
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const g = makeGateway();
await grantReal(g, G, 100); await grantReal(g, U, 100);
const quiet = async (f) => { const keep = console.log; console.log = () => {}; try { return await f(); } finally { console.log = keep; } };
const answers = [];
const CALLS = [
  ["store_required", "/report?service=report", undefined, "{}", true],
  ["invalid_store_token", "/report?store=" + U + "&service=report", "00", "{}", true],
  ["bad_payload", "/report?store=" + U + "&service=report", await tok(U), "not json", false],
  ["unknown_service", "/report?store=" + U + "&service=nope", await tok(U), "{}", false],
  ["store_id_not_canonical", "/report?store=" + encodeURIComponent(G + "!") + "&service=report", await tok(G + "!"), guarded(P), false],
  ["content_mismatch", "/report?store=" + G + "&service=report", await tok(G), guarded(P, { koji_type: "x" }), false],
  ["no_seki_door_for_this_store", "/report?store=" + U + "&service=report", await tok(U), guarded(P), false]
];
for (const [err, p, t, body, counted] of CALLS) {
  NOW += 1000;
  const a = await quiet(() => call(g, "POST", p, { token: t, body }));
  const b = JSON.parse(a.text);
  const rc = a.r.headers.get("X-HS-Pregate-Receipt");
  answers.push({ err, rc, counted, waited: a.waited, status: a.r.status, hdrs: [...a.r.headers], text: a.text });
  ok(err + ": the answer is the same as without a log (status, error), with its receipt", b.error === err && typeof rc === "string", [a.r.status, b]);
  ok(err + ": " + (counted ? "only counted" : "its leaf hash, and nothing else, went to the log"), a.waited.length === 1 && (counted ? a.waited[0].counted === err : a.waited[0].ok === true && typeof a.waited[0].seq === "number"), a.waited);
}
// an admitted call and a door's refusal leave nothing in the log
const adm = await quiet(async () => call(g, "POST", "/report?store=" + G + "&service=report", { token: await tok(G), body: guarded(P) }));
ok("an admitted call: 200, nothing to the log", adm.r.status === 200 && adm.waited.length === 0, [adm.r.status, adm.waited]);
const gref = makeGateway({ door: () => j({ applies: true, ok: false, decision: "refuse", status: 403, content_type: "application/problem+json", body: { ok: false, error: "seki_door_unreachable" } }) });
await grantReal(gref, G, 100);
const dref = await quiet(async () => call(gref, "POST", "/report?store=" + G + "&service=report", { token: await tok(G), body: guarded(P) }));
ok("a door's refusal: the door's answer, nothing to the log", dref.r.status === 403 && dref.waited.length === 0 && gref.log._leaves("2026-12-08").length === 0, [dref.r.status, dref.waited]);
// the leaves are the receipts' leaf hashes, in order
const logged = answers.filter((a) => !a.counted);
const wantLeaves = logged.map((a) => refLeaf(unb64url(a.rc)).toString("hex"));
const lv = await call(g, "GET", "/pregate/day/2026-12-08/leaves");
ok("GET /pregate/day/<today>/leaves: the receipts' leaf hashes, sha256(0x00 || receipt bytes), in order", lv.r.status === 200 && JSON.stringify(JSON.parse(lv.text).leaves) === JSON.stringify(wantLeaves), [lv.text.slice(0, 200)]);
const dy = JSON.parse((await call(g, "GET", "/pregate/day/2026-12-08")).text);
ok("GET /pregate/day/<today>: open, 5 so far, 1 store_required and 1 invalid_store_token counted", dy.closed === false && dy.count_so_far === 5 && dy.counted_so_far.store_required === 1 && dy.counted_so_far.invalid_store_token === 1, dy);
ok("a proof is not given for an open day (409)", (await call(g, "GET", "/pregate/proof/" + wantLeaves[0])).r.status === 409);
ok("a day that is not a date: 400; another path under /pregate/: 404", (await call(g, "GET", "/pregate/day/2026-13-01")).r.status === 400 && (await call(g, "GET", "/pregate/day/2026-02-30")).r.status === 400 && (await call(g, "GET", "/pregate/receipt/" + wantLeaves[0])).r.status === 404);
// the store's hash and the receipts are nowhere in the log
const storeHashes = [G, U, G + "!"].map((s) => createHash("sha256").update(s).digest("hex"));
const dump = JSON.stringify(g.log.sql.db ? null : null) + JSON.stringify(g.log._leaves("2026-12-08")) + JSON.stringify(g.log.day("2026-12-08"));
ok("the log holds neither a receipt nor a store's hash", answers.every((a) => dump.indexOf(a.rc) < 0) && storeHashes.every((h) => dump.indexOf(h) < 0));
// the cron: the next day (02:50 UTC) closes 2026-12-08, signs it, appends it to the ledger once
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
const pend = []; await worker.scheduled({ scheduledTime: NOW, cron: "50 2 * * *" }, g.env, { waitUntil: (p) => pend.push(p) }); const sres = await Promise.all(pend);
ok("the cron closed 2026-12-08 with 5 leaves and anchored it (entry 601)", sres[0] && sres[0].ok && sres[0].days.length === 1 && sres[0].days[0].day === "2026-12-08" && sres[0].days[0].count === 5 && sres[0].days[0].anchor.anchored === true && sres[0].days[0].anchor.entry === 601, sres);
const ap = g.c.appends[0] || {};
const keyDoc = JSON.parse((await call(g, "GET", "/.well-known/hs-gateway-pregate-key.json")).text);
const closed = JSON.parse((await call(g, "GET", "/pregate/day/2026-12-08")).text);
const cb = unb64url(closed.record_b64);
ok("the append went to /ledger/append with the ledger's token", ap._key === "ledger-token" && /\/ledger\/append$/.test(ap._url || ""), [ap._key, ap._url]);
ok("the ledger got the record's canonical bytes, claim_sha256 = sha256 of them, work gateway-pregate-day", ap.work === "gateway-pregate-day" && ap.record_canonical === new TextDecoder().decode(cb) && ap.claim_sha256 === createHash("sha256").update(Buffer.from(cb)).digest("hex"), ap);
ok("GET /pregate/day/2026-12-08: closed, the record, its signature verifies with the published key, the ledger entry", closed.closed === true && closed.record.count === 5 && closed.kid === keyDoc.kid && verifySig(cb, closed.signature_b64, keyDoc.public_key_b64url) && closed.anchor.entry === 601, closed);
ok("the day's root is the reference root of the receipts' leaf hashes", closed.record.root === refRoot(wantLeaves.map((h) => Buffer.from(h, "hex"))).toString("hex"));
let proofsOk = true;
for (let i = 0; i < wantLeaves.length; i++) {
  const pr = JSON.parse((await call(g, "GET", "/pregate/proof/" + wantLeaves[i])).text);
  if (!(pr.index === i && pr.count === 5 && pr.root === closed.record.root && refVerify(Buffer.from(wantLeaves[i], "hex"), i, 5, pr.path.map((h) => Buffer.from(h, "hex")), Buffer.from(pr.root, "hex")))) proofsOk = false;
}
ok("every receipt's holder gets a proof of its leaf to the day's root (reference check)", proofsOk);
const pend2 = []; await worker.scheduled({ scheduledTime: NOW }, g.env, { waitUntil: (p) => pend2.push(p) }); await Promise.all(pend2);
ok("the cron again: nothing more is appended", g.c.appends.length === 1, g.c.appends.length);
// tools/verify_pregate.mjs, which uses node:crypto alone, checks an answer saved as curl -D saves it, with its proof
{
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "pregate-cli-"));
  const a0 = logged[0];
  writeFileSync(join(dir, "a.headers"), "HTTP/1.1 " + a0.status + " Bad Request\r\n" + a0.hdrs.map(([k, v]) => k + ": " + v).join("\r\n") + "\r\n\r\n");
  writeFileSync(join(dir, "a.body"), a0.text);
  writeFileSync(join(dir, "key.json"), JSON.stringify(keyDoc));
  const proofText = (await call(g, "GET", "/pregate/proof/" + wantLeaves[0])).text;
  writeFileSync(join(dir, "proof.json"), proofText);
  const run = (files) => spawnSync(process.execPath, ["tools/verify_pregate.mjs", ...files.map((f) => join(dir, f))], { encoding: "utf8" });
  const r1 = run(["a.headers", "a.body", "key.json", "proof.json"]);
  ok("the CLI: receipt, signature, leaf, audit path, day record and its signature all PASS", r1.status === 0 && /\nPASS\n?$/.test(r1.stdout) && r1.stdout.indexOf(wantLeaves[0]) >= 0 && r1.stdout.indexOf("n 601") >= 0, r1.stdout.slice(-600));
  const bent = JSON.parse(proofText); bent.path[0] = bent.path[0].replace(/^./, (c) => (c === "0" ? "1" : "0"));
  writeFileSync(join(dir, "bent.json"), JSON.stringify(bent));
  const r2 = run(["a.headers", "a.body", "key.json", "bent.json"]);
  ok("the CLI: a proof with one changed path node FAILs", r2.status === 1 && /audit path/.test(r2.stdout) && /FAIL/.test(r2.stdout), r2.stdout.slice(-300));
  const other = JSON.parse(proofText); const rec = JSON.parse(Buffer.from(other.record_b64, "base64url").toString()); rec.count = 6; other.record_b64 = Buffer.from(JSON.stringify(rec)).toString("base64url");
  writeFileSync(join(dir, "other.json"), JSON.stringify(other));
  const r3 = run(["a.headers", "a.body", "key.json", "other.json"]);
  ok("the CLI: a day record changed (count 6) FAILs (not canonical, other count, signature)", r3.status === 1 && /day record/.test(r3.stdout), r3.stdout.slice(-300));
}
// without the ledger's token the day is closed and signed, not anchored, and the next run with a token anchors it
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const g2 = makeGateway({ token: false });
await quiet(() => call(g2, "POST", "/report?store=" + U + "&service=nope", { token: "x" }));
await quiet(async () => call(g2, "POST", "/report?store=" + U + "&service=nope", { token: await tok(U), body: "{}" }));
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
let pq = []; await worker.scheduled({}, g2.env, { waitUntil: (p) => pq.push(p) }); let r2 = await Promise.all(pq);
ok("no token: closed, anchor says LEDGER_ADMIN_TOKEN unset, nothing appended", r2[0].days[0].closed === true && r2[0].days[0].anchor.anchored === false && /LEDGER_ADMIN_TOKEN/.test(r2[0].days[0].anchor.reason) && g2.c.appends.length === 0, r2);
g2.env.LEDGER_ADMIN_TOKEN = "ledger-token";
pq = []; await worker.scheduled({}, g2.env, { waitUntil: (p) => pq.push(p) }); r2 = await Promise.all(pq);
ok("the next run with the token anchors the same record (the same bytes)", r2[0].days.length === 1 && r2[0].days[0].anchor.anchored === true && g2.c.appends.length === 1 && g2.c.appends[0].record_canonical === new TextDecoder().decode(unb64url(JSON.parse((await call(g2, "GET", "/pregate/day/2026-12-08")).text).record_b64)), r2);
// a ledger that refuses: not anchored, tried again
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
let refuse = true;
const g3 = makeGateway({ ledger: () => (refuse ? j({ error: "nope" }, 500) : j({ ok: true, n: 777 })) });
NOW = RealDate.parse("2026-12-09T02:50:00.000Z");
pq = []; await worker.scheduled({}, g3.env, { waitUntil: (p) => pq.push(p) }); let r3 = await Promise.all(pq);
ok("a ledger that answers 500: the empty day is closed, not anchored (ledger_append_failed)", r3[0].days[0].count === 0 && r3[0].days[0].anchor.anchored === false && r3[0].days[0].anchor.reason === "ledger_append_failed", r3);
refuse = false;
pq = []; await worker.scheduled({}, g3.env, { waitUntil: (p) => pq.push(p) }); r3 = await Promise.all(pq);
ok("the next run anchors it (entry 777)", r3[0].days[0].anchor.entry === 777 && g3.c.appends.length === 2 && g3.c.appends[0].claim_sha256 === g3.c.appends[1].claim_sha256, r3);
// no log bound: answers as before, the routes say so; a log that fails: answers as before
NOW = RealDate.parse("2026-12-08T10:00:00.000Z");
const g4 = makeGateway({ log: false }), g5 = makeGateway({ logThrows: true });
const n4 = await quiet(async () => call(g4, "POST", "/report?store=" + U + "&service=nope", { token: await tok(U), body: "{}" }));
const n5 = await quiet(async () => call(g5, "POST", "/report?store=" + U + "&service=nope", { token: await tok(U), body: "{}" }));
ok("no log bound: the same answer, nothing waited for, /pregate/ routes answer 404 no_pregate_log_here", n4.r.status === 400 && JSON.parse(n4.text).error === "unknown_service" && n4.waited.length === 0 && JSON.parse((await call(g4, "GET", "/pregate/day/2026-12-08")).text).error === "no_pregate_log_here");
ok("a log that throws: the same answer; the copy reports log_unreachable", n5.r.status === 400 && n5.text === n4.text && n5.waited[0].error === "log_unreachable", n5.waited);
pq = []; await worker.scheduled({}, g4.env, { waitUntil: (p) => pq.push(p) }); const r4 = await Promise.all(pq);
ok("the cron with no log bound does nothing", r4[0].ok === false && r4[0].error === "no_log" && g4.c.appends.length === 0, r4);

console.log("");
console.log(fail === 0 ? "PASS " + pass + "/" + (pass + fail) + " (pregate_log: the gateway keeps the leaf hash of every receipt it gives before the gate, closes each day as an RFC 6962 tree, signs it and anchors it once)" : "FAIL " + fail + " of " + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
