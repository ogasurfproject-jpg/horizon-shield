// rows_store.test.mjs (2026-12-07, deploy order 8): /report for a read-only SEKI store (SEKI_READ_STORES, hs-seki-rows).
// The ticket ledger is the real TicketLedgerDO over the SQL stub of seki.test.mjs; the door and hs-pdf-gen are stubs.
import { logNamespace } from "./lib/seki_log_stand_in.mjs";
import worker from "../src/index.js";
import { TicketLedgerDO } from "../src/ticket_do.js";
import { SEKI_STORES, canonical } from "../src/seki.js";
import { PRICES } from "../src/tickets.js";
import { canonical as musubiCanonical } from "../../hs-ledger/nenrin/musubi-v0/canonical_v0.mjs";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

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
  var pdfCalls = [], doorCalls = [];
  var env = {
    ADMIN_KEY: "test-admin",
    GATEWAY_STORE_SALT: SALT,
    SEKI_LOG_DO: logNamespace(), // 2026-12: the coverage log (src/seki_log.js), a stand-in over node:sqlite
    TICKETS_DO: { idFromName: function () { return "v1"; }, get: function () { return { fetch: function (u, init) { return d.fetch(new Request(u, init)); } }; } },
    PDFGEN_SVC: { fetch: async function (u, init) { pdfCalls.push({ url: u, body: JSON.parse(init.body) }); return new Response("%PDF-1.7 stub", { headers: { "Content-Type": "application/pdf" } }); } }
  };
  if (door !== undefined) env.SEKI_SVC = { fetch: async function (u, init) { doorCalls.push({ url: u, body: init && init.body ? JSON.parse(init.body) : null }); return door(u, init); } };
  return { env: env, pdfCalls: pdfCalls, doorCalls: doorCalls };
}
function j(obj, status) { return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } }); }
async function grant(env, store, n) {
  var r = await worker.fetch(new Request("https://gw/admin/grant?store=" + store + "&tickets=" + n, { headers: { "X-Admin-Key": "test-admin" } }), env, {});
  return r.json();
}
async function balance(env, store) { return (await worker.fetch(new Request("https://gw/balance?store=" + store, { headers: { "x-store-token": await tok(store) } }), env, {})).json(); }
async function report(env, store, service, body) {
  return worker.fetch(new Request("https://gw/report?store=" + store + "&service=" + service, { method: "POST", headers: { "Content-Type": "application/json", "x-store-token": await tok(store) }, body: JSON.stringify(body) }), env, {});
}
var RS = "hs-seki-rows";
var ADMIT = { applies: true, ok: true, status: 200, decision: "admit", reasons: ["within_grant"], admission_sha256: "ab".repeat(32), record_sha256: "cd".repeat(32), published: { accepted: true } };
var REFUSE = { applies: true, ok: false, status: 403, content_type: "application/problem+json", decision: "refuse", reasons: ["content_flagged"], admission_sha256: "ef".repeat(32), record_sha256: "12".repeat(32),
  body: { status: 403, admission_requirements: { reasons: ["content_flagged"] } } };
var ROW = "a row of text, with \"quotes\" and a line\nbreak";
function body(payload, content) { return Object.assign({}, payload, { seki: { action_request: { nonce: "22".repeat(16) }, presentation: [], content: content === undefined ? payload : content } }); }

console.log("[read: the door admits]");
var e = makeEnv(function () { return j(ADMIT); });
var r = await report(e.env, RS, "read", body({ text: ROW }));
var b = await r.json();
ok("200 with the door's decision and record, spent 0", r.status === 200 && b.ok === true && b.decision === "admit" && b.admission_sha256 === ADMIT.admission_sha256 && b.record_sha256 === ADMIT.record_sha256 && b.spent === 0, [r.status, b]);
ok("a store with no tickets at all is served (a read needs none), and its balance stays 0", (await balance(e.env, RS)).tickets === 0);
ok("the door was asked once: store hs-seki-rows, service read, amount 0, the submission with content {text}", e.doorCalls.length === 1 && e.doorCalls[0].body.service === "read" && e.doorCalls[0].body.amount === 0
  && JSON.stringify(e.doorCalls[0].body.submission.content) === JSON.stringify({ text: ROW }), e.doorCalls[0] && e.doorCalls[0].body);
ok("hs-pdf-gen was not called", e.pdfCalls.length === 0);
ok("the answer names the admission in the headers, as /report does", r.headers.get("X-Seki-Decision") === "admit" && r.headers.get("X-Seki-Admission-Sha256") === ADMIT.admission_sha256);

console.log("[read: the door refuses]");
e = makeEnv(function () { return j(REFUSE); });
r = await report(e.env, RS, "read", body({ text: ROW }));
ok("the door's 403 is returned as it is, nothing spent, no PDF", r.status === 403 && e.pdfCalls.length === 0 && (await balance(e.env, RS)).tickets === 0);

console.log("[read: before the door]");
e = makeEnv(function () { return j(ADMIT); });
r = await report(e.env, RS, "read", body({ text: ROW }, { text: ROW + " (another text shown to the door)" }));
ok("seki.content other than the body: 400 content_mismatch, the door not asked", r.status === 400 && (await r.json()).error === "content_mismatch" && e.doorCalls.length === 0);
r = await report(e.env, RS, "report", body({ text: ROW }));
ok("report at the read-only store: 400 unknown_service, the door not asked", r.status === 400 && (await r.json()).error === "unknown_service" && e.doorCalls.length === 0);
await grant(e.env, "hs-seki-demo", 100);
r = await report(e.env, "hs-seki-demo", "read", body({ text: ROW }));
ok("read at hs-seki-demo: 400 unknown_service, nothing spent, the door not asked", r.status === 400 && e.doorCalls.length === 0 && (await balance(e.env, "hs-seki-demo")).tickets === 100);
r = await worker.fetch(new Request("https://gw/report?store=" + RS + "&service=read", { method: "POST", headers: { "Content-Type": "application/json", "x-store-token": "0".repeat(64) }, body: JSON.stringify(body({ text: ROW })) }), e.env, {});
ok("a wrong store token: 401, the door not asked", r.status === 401 && e.doorCalls.length === 0);
r = await worker.fetch(new Request("https://gw/report?store=" + RS + "!&service=read", { method: "POST", headers: { "Content-Type": "application/json", "x-store-token": await tok(RS + "!") }, body: JSON.stringify(body({ text: ROW })) }), e.env, {});
ok("an alias of the store (hs-seki-rows!): 400, the door not asked", r.status === 400 && e.doorCalls.length === 0, r.status);

console.log("[read: the body limit of a guarded store (2026-12-02) holds for the read-only store too]");
e = makeEnv(function () { return j(ADMIT); });
r = await report(e.env, RS, "read", body({ text: "x".repeat(40000) }));
ok("a read body over 65536 bytes: 413 body_too_long, the door not asked", r.status === 413 && (await r.json()).error === "body_too_long" && e.doorCalls.length === 0, r.status);

console.log("[GET /health]");
var hh = await (await worker.fetch(new Request("https://gw/health"), makeEnv().env, {})).json();
ok("/health names the read-only stores (seki_read_stores [hs-seki-rows, hs-seki-open]) next to seki_body_max_bytes 65536", JSON.stringify(hh.seki_read_stores) === JSON.stringify(["hs-seki-rows", "hs-seki-open"]) && hh.seki_body_max_bytes === 65536, [hh.seki_read_stores, hh.seki_body_max_bytes]);

console.log("");
if (fail) { console.log("FAIL " + fail + " of " + (pass + fail) + " (rows_store)"); process.exit(1); }
console.log("PASS " + pass + "/" + pass + " (rows_store: a read asks the door and nothing else; nothing spent; other services refused before the door)");
