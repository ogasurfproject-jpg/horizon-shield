// seki_log.test.mjs: the coverage log of a guarded store's /report (src/seki_log.js), through the worker's own fetch handler.
// The ticket ledger is the real TicketLedgerDO over an in-memory SQL stub (as seki.test.mjs); the log is the real SekiLogDO
// over node:sqlite (test/lib/seki_log_stand_in.mjs); the door and hs-pdf-gen are stubs. No network. The clock is fixed per
// call (Date.now), so the UTC day of every line is known.
//
// What it holds:
//   [1] sha256hexSync is node's sha256; SHAPE holds every name a line, a head or the status uses; src/seki_log_code.js holds
//       the sha256 of every source file;
//   [2] 402 insufficient_tickets: a request line before, an answer line with status, error, need and balance; the door is
//       not asked, so no door line;
//   [3] 400 content_mismatch and 400 store_id_not_canonical: request and answer lines, no door line;
//   [4] 413 body_too_long: a request line with the declared length and body_read false, an answer line;
//   [5] the door admits: request, door (admit, the admission's sha256) and answer (200, tickets spent, the PDF's sha256);
//   [6] the door refuses: request, door (refuse), answer (403); nothing spent;
//   [7] the log cannot be written: 503 log_unavailable and nothing admitted, at each line (no binding, the object down, the
//       request line, the door line, the answer line of a paid admit with the tickets refunded, the answer line of a read);
//       the same call afterwards goes through;
//   [8] the chain: the lines read back hash to the head; a line changed by one byte, a hash changed, a line removed are caught;
//   [9] the UTC day's edge: a request at 23:59:59.900Z and its answer at 00:00:00.100Z go to two days, each with its own
//       declaration, chain and head; the second day's declaration names the first day's head; the first day is closed;
//  [10] effective_from is the UTC day after the first touch; the first day is not declared, the next is;
//  [11] GET /seki/log, /seki/log/head, /seki/log/lines and /health; the declaration's promise and does_not_establish;
//  [12] a store no door guards is not logged; a guarded store's bad token (401) is not logged; a code change in the day
//       writes a second declaration.
import worker from "../src/index.js";
import { TicketLedgerDO } from "../src/ticket_do.js";
import { SEKI_STORES, canonical } from "../src/seki.js";
import { PRICES } from "../src/tickets.js";
import { SHAPE, sha256hexSync, checkDay, named, DOES_NOT_ESTABLISH, PROMISE, ZERO } from "../src/seki_log.js";
import { SEKI_LOG_CODE } from "../src/seki_log_code.js";
import { expected as expectedCode } from "../tools/seki_log_code.mjs";
import { standIn } from "./lib/seki_log_stand_in.mjs";
import { createHash, randomBytes } from "node:crypto";

var pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 400))); } }
var F = SHAPE.fields;
var sha = function (b) { return createHash("sha256").update(b).digest("hex"); };
var realNow = Date.now;
function at(iso) { var t = Date.parse(iso); Date.now = function () { return t; }; }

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
function j(obj, status) { return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } }); }
var ADMIT = { applies: true, ok: true, status: 200, decision: "admit", reasons: ["within_grant"], admission_sha256: "ab".repeat(32), record_sha256: "cd".repeat(32), published: { accepted: true } };
var REFUSE = { applies: true, ok: false, status: 403, content_type: "application/problem+json", decision: "refuse", reasons: ["amount_over_limit"],
  admission_sha256: "ef".repeat(32), record_sha256: "12".repeat(32), body: { type: "https://iana.org/assignments/http-problem-types#ae-required", status: 403 } };
var VERSION = { id: "11111111-2222-3333-4444-555555555555", tag: "", timestamp: "2026-12-20T22:24:00.000Z" };
function makeEnv(door, opt) {
  opt = opt || {};
  var d = new TicketLedgerDO({ storage: { sql: sqlStub() } }, {});
  var c = { pdf: 0, door: 0 };
  var L = opt.log === undefined ? standIn() : opt.log;
  var env = {
    ADMIN_KEY: "test-admin", GATEWAY_STORE_SALT: SALT, CF_VERSION_METADATA: Object.assign({}, VERSION),
    TICKETS_DO: { idFromName: function () { return "v1"; }, get: function () { return { fetch: function (u, init) { return d.fetch(new Request(u, init)); } }; } },
    PDFGEN_SVC: { fetch: async function () { c.pdf++; return new Response("%PDF-1.7 stub", { headers: { "Content-Type": "application/pdf" } }); } },
    SEKI_SVC: { fetch: async function (u, init) { c.door++; return door(u, init); } },
  };
  if (L) env.SEKI_LOG_DO = L.ns;
  return { env: env, c: c, L: L };
}
async function grant(env, store, n) { return (await worker.fetch(new Request("https://gw/admin/grant?store=" + store + "&tickets=" + n, { headers: { "X-Admin-Key": "test-admin" } }), env, {})).json(); }
async function balance(env, store) { return (await worker.fetch(new Request("https://gw/balance?store=" + store, { headers: { "x-store-token": await tok(store) } }), env, {})).json(); }
async function report(env, store, service, body, opt) {
  opt = opt || {};
  var text = typeof body === "string" ? body : JSON.stringify(body);
  var headers = { "Content-Type": "application/json", "x-store-token": opt.token === undefined ? await tok(store) : opt.token };
  if (opt.length !== undefined) headers["Content-Length"] = String(opt.length);
  return worker.fetch(new Request("https://gw/report?store=" + encodeURIComponent(store) + "&service=" + service, { method: "POST", headers: headers, body: text }), env, {});
}
async function get(env, p) { var r = await worker.fetch(new Request("https://gw" + p), env, {}); return { status: r.status, body: await r.json() }; }
async function lines(env, store, day) { var g = await get(env, "/seki/log/lines?store=" + store + "&day=" + day); return g.body[F.lines].map(function (l) { return { text: l, o: JSON.parse(l) }; }); }
async function head(env, store, day) { return (await get(env, "/seki/log/head?store=" + store + "&day=" + day)).body; }
var sub = { action_request: { nonce: "11".repeat(16) }, presentation: [] };
function guarded(payload, content) { return Object.assign({}, payload, { seki: Object.assign({}, sub, { content: content === undefined ? payload : content }) }); }
var G = SEKI_STORES[0], R = "hs-seki-rows", P = { koji_type: "gaiheki_30tsubo", teiji_kingaku: 1200000 };
var D1 = "2026-12-22", D2 = "2026-12-23";
function kinds(ls) { return ls.map(function (l) { return l.o[F.kind]; }).join(","); }
function lastAnswer(ls) { return ls.filter(function (l) { return l.o[F.kind] === "answer"; }).pop().o; }

console.log("[1] sha256, SHAPE, the code's hashes");
var lens = [0, 1, 55, 56, 63, 64, 65, 119, 1000, 65536, 70001];
ok("sha256hexSync is node's sha256 for " + lens.length + " lengths", lens.every(function (n) { var b = randomBytes(n); return sha256hexSync(new Uint8Array(b)) === sha(b); }));
ok("sha256hexSync of a string is the sha256 of its UTF-8", sha256hexSync("見積 abc") === sha(Buffer.from("見積 abc", "utf8")));
var threw = false; try { named({ not_a_field: 1 }); } catch (e) { threw = true; }
ok("a key not in SHAPE is refused", threw);
ok("SHAPE.schema_name is hs-coverage-log-v1", SHAPE.schema_name === "hs-coverage-log-v1");
ok("src/seki_log_code.js holds the sha256 of every source file", JSON.stringify(SEKI_LOG_CODE) === JSON.stringify(expectedCode()), { have: SEKI_LOG_CODE, want: expectedCode() });
var names = new Set(Object.values(F));
function allNamed(o, under) { if (Array.isArray(o)) return o.every(function (x) { return allNamed(x, under); }); if (o === null || typeof o !== "object") return true; return Object.keys(o).every(function (k) { return under === F.files || (names.has(k) && allNamed(o[k], k)); }); }

console.log("[2] 402 insufficient_tickets");
at(D1 + "T01:00:00.000Z");
var e2 = makeEnv(function () { return j(ADMIT); });
await grant(e2.env, G, 10);
var r2 = await report(e2.env, G, "compare", guarded(P));
var b2t = await r2.text();
ok("402, insufficient_tickets, the door not asked, nothing spent", r2.status === 402 && JSON.parse(b2t).error === "insufficient_tickets" && e2.c.door === 0 && (await balance(e2.env, G)).tickets === 10, b2t);
var l2 = await lines(e2.env, G, D1);
ok("the day holds declaration, request, answer and no door line", kinds(l2) === "declaration,request,answer", kinds(l2));
var a2 = lastAnswer(l2);
ok("the answer line: 402, insufficient_tickets, need 50, balance 10, nothing spent", a2[F.status] === 402 && a2[F.error] === "insufficient_tickets" && a2[F.need] === PRICES.compare && a2[F.balance] === 10 && a2[F.tickets_spent] === 0, a2);
ok("the answer line binds the body returned (sha256 and length)", a2[F.body_sha256] === sha(Buffer.from(b2t)) && a2[F.body_length] === Buffer.byteLength(b2t));
var q2 = l2[1].o;
var sent2 = JSON.stringify(guarded(P));
ok("the request line: store, service, the body's sha256 and length, read", q2[F.store] === G && q2[F.service] === "compare" && q2[F.body_read] === true && q2[F.body_sha256] === sha(Buffer.from(sent2)) && q2[F.body_length] === Buffer.byteLength(sent2) && q2[F.store_as_named] === null, q2);
ok("the answer names its request line", a2[F.request_record] === q2[F.record]);
ok("every name in the lines is one of SHAPE", l2.every(function (l) { return allNamed(l.o, null); }));

console.log("[3] 400 content_mismatch and store_id_not_canonical");
var r3 = await report(e2.env, G, "report", guarded(P, { koji_type: "other" }));
ok("400 content_mismatch, the door not asked", r3.status === 400 && (await r3.json()).error === "content_mismatch" && e2.c.door === 0);
var l3 = await lines(e2.env, G, D1);
ok("two more lines: request, answer (400 content_mismatch)", kinds(l3) === "declaration,request,answer,request,answer" && lastAnswer(l3)[F.status] === 400 && lastAnswer(l3)[F.error] === "content_mismatch");
var r3b = await report(e2.env, G + "!", "report", guarded(P));
ok("400 store_id_not_canonical for an alias of the store", r3b.status === 400 && (await r3b.json()).error === "store_id_not_canonical");
var l3b = await lines(e2.env, G, D1);
var q3b = l3b[l3b.length - 2].o;
ok("logged under the store, with the name the call used", q3b[F.kind] === "request" && q3b[F.store] === G && q3b[F.store_as_named] === G + "!" && lastAnswer(l3b)[F.error] === "store_id_not_canonical", q3b);

console.log("[4] 413 body_too_long");
var big = JSON.stringify(guarded(Object.assign({}, P, { pad: "x".repeat(70000) })));
var r4 = await report(e2.env, G, "report", big, { length: Buffer.byteLength(big) });
ok("413, the door not asked", r4.status === 413 && (await r4.json()).error === "body_too_long" && e2.c.door === 0);
var l4 = await lines(e2.env, G, D1);
var q4 = l4[l4.length - 2].o;
ok("the request line: body not read, the declared length, no sha256", q4[F.kind] === "request" && q4[F.body_read] === false && q4[F.declared_length] === Buffer.byteLength(big) && q4[F.body_sha256] === null, q4);
ok("the answer line: 413 body_too_long", lastAnswer(l4)[F.status] === 413 && lastAnswer(l4)[F.error] === "body_too_long");

console.log("[5] the door admits");
await grant(e2.env, G, 100);
var r5 = await report(e2.env, G, "report", guarded(P));
var b5 = Buffer.from(await r5.arrayBuffer());
ok("200, a PDF, 20 tickets spent, the door asked once", r5.status === 200 && r5.headers.get("X-Tickets-Spent") === "20" && b5.toString() === "%PDF-1.7 stub" && e2.c.door === 1 && e2.c.pdf === 1);
var l5 = await lines(e2.env, G, D1);
var dl5 = l5[l5.length - 2].o, a5 = lastAnswer(l5);
ok("a door line: admit, status 200, the admission and record sha256", dl5[F.kind] === "door" && dl5[F.decision] === "admit" && dl5[F.door_status] === 200 && dl5[F.admission_sha256] === ADMIT.admission_sha256 && dl5[F.door_record_sha256] === ADMIT.record_sha256 && dl5[F.error] === null, dl5);
ok("the answer line: 200, the PDF's sha256 and length, 20 spent, the admission", a5[F.status] === 200 && a5[F.body_sha256] === sha(b5) && a5[F.body_length] === b5.length && a5[F.tickets_spent] === 20 && a5[F.admission_sha256] === ADMIT.admission_sha256 && a5[F.content_type] === "application/pdf", a5);
ok("door and answer name the same request line", dl5[F.request_record] === a5[F.request_record] && l5[l5.length - 3].o[F.record] === a5[F.request_record]);

console.log("[6] the door refuses");
var e6 = makeEnv(function () { return j(REFUSE); });
await grant(e6.env, G, 100);
var r6 = await report(e6.env, G, "audit", guarded({}));
ok("403 as the door gave it, nothing spent, hs-pdf-gen not called", r6.status === 403 && (await balance(e6.env, G)).tickets === 100 && e6.c.pdf === 0);
var l6 = await lines(e6.env, G, D1);
ok("request, door (refuse, 403, the refusal's record), answer (403)", kinds(l6) === "declaration,request,door,answer" && l6[2].o[F.decision] === "refuse" && l6[2].o[F.door_status] === 403 && l6[2].o[F.admission_sha256] === REFUSE.admission_sha256 && lastAnswer(l6)[F.status] === 403);

console.log("[7] the log cannot be written: 503 log_unavailable, nothing admitted");
async function unavailable(name, e, store, service, body, expect) {
  var before = store === R ? null : (await balance(e.env, store)).tickets;
  var r = await report(e.env, store, service, body);
  var t = await r.json();
  ok(name + ": 503 log_unavailable, no admit header, nothing spent", r.status === 503 && t.error === "log_unavailable" && t.spent === 0 && r.headers.get("X-Seki-Decision") === null
    && (before === null || (await balance(e.env, store)).tickets === before), { status: r.status, t: t });
  ok(name + ": door asked " + expect.door + ", hs-pdf-gen called " + expect.pdf, e.c.door === expect.door && e.c.pdf === expect.pdf, e.c);
}
var e7a = makeEnv(function () { return j(ADMIT); }, { log: null });
await grant(e7a.env, G, 100);
await unavailable("no log binding", e7a, G, "report", guarded(P), { door: 0, pdf: 0 });
var e7b = makeEnv(function () { return j(ADMIT); });
await grant(e7b.env, G, 100);
e7b.L.down(true);
await unavailable("the log's object cannot be reached", e7b, G, "report", guarded(P), { door: 0, pdf: 0 });
e7b.L.down(false);
e7b.L.failNext(1);
await unavailable("the request line fails", e7b, G, "report", guarded(P), { door: 0, pdf: 0 });
ok("the failed request line left nothing", e7b.L.count() === 0);
e7b.L.failNext(2);
await unavailable("the door line fails (the door was asked, its admit not used)", e7b, G, "report", guarded(P), { door: 1, pdf: 0 });
var l7 = await lines(e7b.env, G, D1);
ok("the log holds the request line alone", kinds(l7) === "declaration,request", kinds(l7));
e7b.L.failNext(3);
await unavailable("the answer line of a paid admit fails (spent, then refunded)", e7b, G, "report", guarded(P), { door: 2, pdf: 1 });
var l7b = await lines(e7b.env, G, D1);
ok("the log holds request and door lines, no answer line", kinds(l7b) === "declaration,request,request,door", kinds(l7b));
var r7ok = await report(e7b.env, G, "report", guarded(P));
ok("the same call afterwards: 200 and 20 spent from 100", r7ok.status === 200 && (await balance(e7b.env, G)).tickets === 80);
ok("and its three lines are in the log", kinds(await lines(e7b.env, G, D1)) === "declaration,request,request,door,request,door,answer");
var e7r = makeEnv(function () { return j({ applies: true, ok: true, status: 200, decision: "admit", admission_sha256: "ab".repeat(32), record_sha256: "cd".repeat(32) }); });
e7r.L.failNext(3);
await unavailable("the answer line of a read fails (the door's admit is not passed on)", e7r, R, "read", guarded({ q: 1 }), { door: 1, pdf: 0 });
var r7r = await report(e7r.env, R, "read", guarded({ q: 1 }));
ok("the same read afterwards: 200 admit", r7r.status === 200 && (await r7r.json()).decision === "admit");

console.log("[8] the chain");
var l8 = await lines(e2.env, G, D1);
var h8 = await head(e2.env, G, D1);
var c8 = null; try { c8 = checkDay(l8.map(function (l) { return l.text; })); } catch (e) { c8 = String(e); }
ok("the lines hash to the head; the records count is the lines", c8 === h8[F.head] && h8[F.records] === l8.length && l8[0].o[F.prev] === ZERO, { c8: c8, h8: h8 });
function caught(ls) { try { checkDay(ls); return false; } catch (e) { return true; } }
var texts = l8.map(function (l) { return l.text; });
var k8 = 3, t8 = texts[k8], pos = t8.indexOf('"' + F.body_length + '":') + F.body_length.length + 3;
var one = texts.slice(); one[k8] = t8.slice(0, pos) + String.fromCharCode(t8.charCodeAt(pos) === 57 ? 56 : t8.charCodeAt(pos) + 1) + t8.slice(pos + 1);
ok("one byte changed in a line (a digit of body_length) is caught", one[k8].length === t8.length && one[k8] !== t8 && caught(one));
var two = texts.slice(); var o8 = JSON.parse(texts[k8]); var rs8 = o8[F.record]; o8[F.record] = (rs8[0] === "0" ? "1" : "0") + rs8.slice(1); two[k8] = canonical(o8);
ok("one character of a record_sha256 changed is caught", caught(two));
var three = texts.slice(); three.splice(2, 1);
ok("a line removed is caught", caught(three));
var four = texts.slice(); var o4 = JSON.parse(texts[k8]); delete o4[F.record]; o4[F.status] = 200; o4[F.record] = sha256hexSync(canonical(o4)); four[k8] = canonical(o4);
ok("a line rewritten with its own sha256 is caught at the next line", caught(four));
var p1 = await get(e2.env, "/seki/log/lines?store=" + G + "&day=" + D1 + "&limit=4");
var p2 = await get(e2.env, "/seki/log/lines?store=" + G + "&day=" + D1 + "&after=" + p1.body[F.next]);
var pk = null; try { pk = checkDay(p2.body[F.lines], checkDay(p1.body[F.lines])); } catch (e) { pk = String(e); }
ok("read in two pages, the chain joins to the same head", p1.body[F.lines].length === 4 && pk === h8[F.head], pk);

console.log("[9] the UTC day's edge");
var e9 = makeEnv(function () { at(D2 + "T00:00:00.100Z"); return j(ADMIT); });
at(D1 + "T23:59:59.000Z");
await grant(e9.env, G, 100);
at(D1 + "T23:59:59.900Z");
var r9 = await report(e9.env, G, "report", guarded(P));
ok("the call goes through", r9.status === 200);
var d1l = await lines(e9.env, G, D1), d2l = await lines(e9.env, G, D2);
ok("day " + D1 + ": declaration, request", kinds(d1l) === "declaration,request", kinds(d1l));
ok("day " + D2 + ": declaration, door, answer", kinds(d2l) === "declaration,door,answer", kinds(d2l));
var dec2 = d2l[0].o;
ok("each day's chain starts at 64 zeros and has its own n", d1l[0].o[F.prev] === ZERO && d2l[0].o[F.prev] === ZERO && d2l[0].o[F.n] === 1 && d2l[2].o[F.n] === 3);
ok("the second day's declaration names the first day's head", dec2[F.prev_day] && dec2[F.prev_day][F.day] === D1 && dec2[F.prev_day][F.head] === d1l[1].o[F.record] && dec2[F.prev_day][F.records] === 2, dec2[F.prev_day]);
ok("the answer names the request line of the day before", d2l[2].o[F.request_record] === d1l[1].o[F.record]);
ok("the lines carry their day: " + D1 + "T23:59:59.900Z and " + D2 + "T00:00:00.100Z", d1l[1].o[F.at] === D1 + "T23:59:59.900Z" && d1l[1].o[F.day] === D1 && d2l[2].o[F.at] === D2 + "T00:00:00.100Z" && d2l[2].o[F.day] === D2);
var h91 = await head(e9.env, G, D1), h92 = await head(e9.env, G, D2);
ok("now in " + D2 + ": " + D1 + " is closed, " + D2 + " is not", h91[F.closed] === true && h92[F.closed] === false && h91[F.head] === checkDay(d1l.map(function (l) { return l.text; })) && h92[F.head] === checkDay(d2l.map(function (l) { return l.text; })));
ok("the range of a day is its UTC 00:00 to the next 00:00", h91[F.range][F.from] === D1 + "T00:00:00.000Z" && h91[F.range][F.until] === D2 + "T00:00:00.000Z");

console.log("[10] effective_from");
ok("started on " + D1 + ": effective_from " + D2, dec2[F.effective_from] === D2 && d1l[0].o[F.effective_from] === D2);
ok(D1 + " is not declared (the day the log started), " + D2 + " is", d1l[0].o[F.coverage] === "not_declared_before_effective_from" && dec2[F.coverage] === "declared");
var e10 = makeEnv(function () { return j(ADMIT); });
at(D1 + "T05:00:00.000Z");
var s10 = await get(e10.env, "/seki/log");
at(D2 + "T00:30:00.000Z");
await grant(e10.env, G, 100);
await report(e10.env, G, "report", guarded(P));
var l10 = await lines(e10.env, G, D2);
ok("a log first read on " + D1 + " (GET /seki/log after the deploy) declares " + D2, s10.body[F.started_at] === D1 + "T05:00:00.000Z" && s10.body[F.effective_from] === D2 && l10[0].o[F.coverage] === "declared");

console.log("[11] the readers and the declaration");
ok("GET /seki/log: schema, stores, promise, effective_from, routes, fields = SHAPE", s10.status === 200 && s10.body[F.schema] === "hs-coverage-log-v1" && JSON.stringify(s10.body[F.stores]) === JSON.stringify(SEKI_STORES)
  && s10.body[F.promise] === PROMISE && JSON.stringify(s10.body[F.fields]) === JSON.stringify(F) && s10.body[F.routes].length === 2);
ok("GET /seki/log names the code: the files' sha256 and the deploy's version", JSON.stringify(s10.body[F.code][F.files]) === JSON.stringify(SEKI_LOG_CODE) && s10.body[F.code][F.deploy][F.version_id] === VERSION.id && s10.body[F.code][F.deploy][F.version_timestamp] === VERSION.timestamp);
var dl = l10[0].o;
ok("the declaration: store, path /report, the UTC day, the range, the promise", dl[F.kind] === "declaration" && dl[F.store] === G && dl[F.path] === "/report" && dl[F.day] === D2 && dl[F.range][F.from] === D2 + "T00:00:00.000Z" && dl[F.promise] === PROMISE && /402, 400 and 413/.test(dl[F.promise]) && /503 log_unavailable/.test(dl[F.promise]));
ok("the declaration names the code (src/seki_log.js, src/index.js) and the deploy", dl[F.code][F.files]["src/seki_log.js"] === SEKI_LOG_CODE["src/seki_log.js"] && dl[F.code][F.files]["src/index.js"] === SEKI_LOG_CODE["src/index.js"] && dl[F.code][F.deploy][F.version_id] === VERSION.id);
var dne = dl[F.does_not_establish].join(" | ");
ok("does_not_establish: the same company runs agent, gateway and door; the observer is not independent", /the agent, the gateway and the door are run by the same company/.test(dne) && /not independent/.test(dne));
ok("does_not_establish: the owner can rewrite a day until its head is closed", /can rewrite a day until its head is closed/.test(dne));
ok("does_not_establish: requests that fell before the guarded branch are not in it", /requests that fell before the guarded branch/.test(dne));
ok("does_not_establish is the list in src/seki_log.js", JSON.stringify(dl[F.does_not_establish]) === JSON.stringify(DOES_NOT_ESTABLISH));
var bad = await get(e10.env, "/seki/log/head?store=hs-partner-001&day=" + D2), bad2 = await get(e10.env, "/seki/log/head?store=" + G + "&day=2026-02-30");
ok("a store no door guards or a day that is not a date: 400", bad.status === 400 && bad2.status === 400);
var hz = await head(e10.env, R, D2);
ok("a guarded store's day without lines: records 0, head null", hz[F.records] === 0 && hz[F.head] === null);
var s10b = await get(e10.env, "/seki/log");
var dd10 = (s10b.body[F.days] || []).filter(function (x) { return x[F.store] === G && x[F.day] === D2; });
ok("GET /seki/log after a day has lines: 200, the day listed with store, utc_day, records and head", s10b.status === 200 && dd10.length === 1 && dd10[0][F.records] === l10.length && dd10[0][F.head] === l10[l10.length - 1].o[F.record], s10b);
var hl = await get(e10.env, "/health");
ok("GET /health says seki_coverage_log hs-coverage-log-v1", hl.body.seki_coverage_log === "hs-coverage-log-v1");
var e11 = makeEnv(function () { return j(ADMIT); }, { log: null });
var g11 = await get(e11.env, "/seki/log/head?store=" + G + "&day=" + D2);
ok("the readers without the log: 503 log_unavailable", g11.status === 503 && g11.body.error === "log_unavailable");

console.log("[12] what is not logged, and a code change in the day");
var e12 = makeEnv(function () { throw new Error("the door must not be asked"); });
at(D2 + "T03:00:00.000Z");
await grant(e12.env, "hs-partner-001", 100);
var r12 = await report(e12.env, "hs-partner-001", "report", P);
ok("a store no door guards: 200 as before, nothing in the log", r12.status === 200 && e12.L.count() === 0);
var r12b = await report(e12.env, G, "report", guarded(P), { token: "0".repeat(64) });
ok("a guarded store with a bad token: 401, nothing in the log (before the branch)", r12b.status === 401 && e12.L.count() === 0);
var e13 = makeEnv(function () { return j(ADMIT); });
await grant(e13.env, G, 100);
await report(e13.env, G, "report", guarded(P));
e13.env.CF_VERSION_METADATA = { id: "99999999-2222-3333-4444-555555555555", tag: "", timestamp: "2026-12-23T04:00:00.000Z" };
await report(e13.env, G, "report", guarded(P));
var l13 = await lines(e13.env, G, D2);
ok("a deploy in the day: a second declaration (code_changed) before the next line", kinds(l13) === "declaration,request,door,answer,declaration,request,door,answer" && l13[4].o[F.reason] === "code_changed" && l13[4].o[F.code][F.deploy][F.version_id].startsWith("9999"), kinds(l13));
var h13 = await head(e13.env, G, D2);
ok("the head's declaration_sha256 is the day's first declaration", h13[F.declaration_sha256] === l13[0].o[F.record] && h13[F.head] === checkDay(l13.map(function (l) { return l.text; })));

Date.now = realNow;
console.log("");
console.log(fail === 0 ? "PASS " + pass + "/" + pass + " (seki_log: every request in the guarded branch and every answer, 402, 400 and 413 included, is a line in a chain per store and UTC day; a log that cannot be written answers 503 and admits nothing)" : "FAIL " + fail + " of " + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
