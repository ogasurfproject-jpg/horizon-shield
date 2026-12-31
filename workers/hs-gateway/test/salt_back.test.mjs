// salt_back.test.mjs (2026-12, salt back): the gateway carries r (input_r_b64), the salt of the record's content.input_commit,
// from the door's answer to the caller: in the body of a read's admit, in the body of a refusal (the door's body, passed as it
// is) and in the header X-Seki-Input-R of both. Nothing when the door gives none or a value that is not 32 bytes of base64.
// The ticket ledger is the real TicketLedgerDO over the SQL stub of rows_store.test.mjs; the door and hs-pdf-gen are stubs.
import { logNamespace } from "./lib/seki_log_stand_in.mjs";
import worker from "../src/index.js";
import { TicketLedgerDO } from "../src/ticket_do.js";
import { inputR, sekiHeaders } from "../src/seki.js";

var pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 300))); } }
function sqlStub() {
  var bal = new Map(), seen = new Map();
  var none = { toArray() { return []; } };
  return { exec(q) {
    var args = Array.prototype.slice.call(arguments, 1), s = q.replace(/\s+/g, " ").trim();
    if (s.startsWith("CREATE TABLE")) return none;
    if (s.startsWith("SELECT tickets FROM bal WHERE store = ?")) return { toArray() { return bal.has(args[0]) ? [{ tickets: bal.get(args[0]) }] : []; } };
    if (s.startsWith("INSERT INTO bal")) { bal.set(args[0], args[1]); return none; }
    if (s.startsWith("SELECT store, delta, at FROM seen WHERE kind = ? AND ref = ?")) { var k = args[0] + "|" + args[1]; return { toArray() { return seen.has(k) ? [seen.get(k)] : []; } }; }
    if (s.startsWith("INSERT OR IGNORE INTO seen")) { var kk = args[0] + "|" + args[1]; if (!seen.has(kk)) seen.set(kk, { kind: args[0], ref: args[1], store: args[2], delta: args[3], at: args[4] }); return none; }
    if (s.indexOf("SUM(tickets)") > -1) { var sum = 0; bal.forEach(function (v) { sum += Number(v); }); return { toArray() { return [{ s: sum }]; } }; }
    if (s.startsWith("DELETE FROM seen")) return none;
    throw new Error("stub: unhandled SQL: " + s);
  } };
}
var SALT = "test-salt";
async function tok(store) {
  var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SALT), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("hs-gateway-store:" + store));
  return Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
function makeEnv(door) {
  var d = new TicketLedgerDO({ storage: { sql: sqlStub() } }, {});
  var env = { ADMIN_KEY: "test-admin", GATEWAY_STORE_SALT: SALT,
    SEKI_LOG_DO: logNamespace(), // 2026-12: the coverage log (src/seki_log.js), a stand-in over node:sqlite
    TICKETS_DO: { idFromName: function () { return "v1"; }, get: function () { return { fetch: function (u, init) { return d.fetch(new Request(u, init)); } }; } },
    PDFGEN_SVC: { fetch: async function () { return new Response("%PDF-1.7 stub", { headers: { "Content-Type": "application/pdf" } }); } },
    SEKI_SVC: { fetch: async function (u, init) { return door(u, init); } } };
  return env;
}
function j(obj, status) { return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } }); }
async function report(env, store, service, body) {
  return worker.fetch(new Request("https://gw/report?store=" + store + "&service=" + service, { method: "POST", headers: { "Content-Type": "application/json", "x-store-token": await tok(store) }, body: JSON.stringify(body) }), env, {});
}
function body(payload) { return Object.assign({}, payload, { seki: { action_request: { nonce: "22".repeat(16) }, presentation: [], content: payload } }); }
var R = Buffer.from(Array.from({ length: 32 }, function (_, i) { return (i * 37 + 11) & 255; })).toString("base64");
var RS = "hs-seki-rows", ROW = "行の本文\n\"引用\"";
var ADMIT = { applies: true, ok: true, status: 200, decision: "admit", reasons: ["within_grant"], admission_sha256: "ab".repeat(32), record_sha256: "cd".repeat(32), published: { accepted: true }, input_r_b64: R };
var REFUSE = { applies: true, ok: false, status: 403, content_type: "application/problem+json", decision: "refuse", reasons: ["content_flagged"], admission_sha256: "ef".repeat(32), record_sha256: "12".repeat(32),
  input_r_b64: R, body: { status: 403, admission_requirements: { reasons: ["content_flagged"] }, admission: { decision: "refuse" }, input_r_b64: R } };

ok("inputR takes 32 bytes of canonical base64 only", inputR(R) === R && inputR(R.slice(0, -2) + "B=") === null && inputR("AAAA") === null && inputR(null) === null && inputR(Buffer.alloc(33).toString("base64")) === null);

console.log("[read: the door admits with r]");
var r = await report(makeEnv(function () { return j(ADMIT); }), RS, "read", body({ text: ROW }));
var b = await r.json();
ok("200, the body carries input_r_b64 = the door's r", r.status === 200 && b.decision === "admit" && b.input_r_b64 === R, b);
ok("the header X-Seki-Input-R carries the same r", r.headers.get("X-Seki-Input-R") === R, r.headers.get("X-Seki-Input-R"));
ok("the other fields of the read's answer are as before", b.ok === true && b.admission_sha256 === ADMIT.admission_sha256 && b.record_sha256 === ADMIT.record_sha256 && b.spent === 0);

console.log("[read: the door refuses with r]");
r = await report(makeEnv(function () { return j(REFUSE); }), RS, "read", body({ text: ROW }));
b = await r.json();
ok("403, the door's body passed as it is, with input_r_b64", r.status === 403 && b.input_r_b64 === R && JSON.stringify(b) === JSON.stringify(REFUSE.body), b);
ok("the header X-Seki-Input-R on the refusal", r.headers.get("X-Seki-Input-R") === R && r.headers.get("X-Seki-Decision") === "refuse");

console.log("[the door gives no r]");
var A0 = Object.assign({}, ADMIT); delete A0.input_r_b64;
r = await report(makeEnv(function () { return j(A0); }), RS, "read", body({ text: ROW }));
b = await r.json();
ok("no input_r_b64 in the body and no X-Seki-Input-R", r.status === 200 && !("input_r_b64" in b) && r.headers.get("X-Seki-Input-R") === null, b);
var A1 = Object.assign({}, ADMIT, { input_r_b64: "not base64 of 32 bytes" });
r = await report(makeEnv(function () { return j(A1); }), RS, "read", body({ text: ROW }));
b = await r.json();
ok("a value that is not 32 bytes of base64: not carried", r.status === 200 && !("input_r_b64" in b) && r.headers.get("X-Seki-Input-R") === null, b);

console.log("[sekiHeaders]");
ok("sekiHeaders adds X-Seki-Input-R only with a good r", sekiHeaders({ decision: "admit", input_r_b64: R })["X-Seki-Input-R"] === R && !("X-Seki-Input-R" in sekiHeaders({ decision: "admit" })));

console.log("[GET /health]");
var hh = await (await worker.fetch(new Request("https://gw/health"), makeEnv(function () { return j(ADMIT); }), {})).json();
ok("GET /health says seki_input_r true (the deploy script reads it)", hh.seki_input_r === true && JSON.stringify(hh.seki_read_stores) === '["hs-seki-rows","hs-seki-open"]', { seki_input_r: hh.seki_input_r });

console.log("");
if (fail) { console.log("FAIL " + fail + " of " + (pass + fail) + " (salt_back)"); process.exit(1); }
console.log("PASS " + pass + "/" + pass + " (salt_back: the gateway carries the door's r in the read's answer, the refusal's body and X-Seki-Input-R)");
