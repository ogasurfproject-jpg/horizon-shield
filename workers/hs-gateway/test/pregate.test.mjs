// pregate.test.mjs (2026-12-08):
// every answer /report gives before the gate carries a receipt (X-HS-Pregate-Receipt), and a signature
// and key id (X-HS-Pregate-Signature, X-HS-Pregate-Kid) when the gateway holds its key (src/pregate.js). For each of those
// answers: the status and the body are the same with a key, without one and with a key that cannot be read; the receipt
// is canonical and binds the body; the signature verifies with the published key document, checked twice (verifyPregate
// and node:crypto alone); a changed body, a changed receipt, a changed signature and another key all fail; nothing is
// spent and hs-pdf-gen is not called. A door's own refusal, an admitted call, an unguarded call that runs and every other
// route carry no receipt. The private key appears in no answer. The ticket ledger is the real TicketLedgerDO over an
// in-memory SQL stub (as seki.test.mjs); the door, hs-pdf-gen and the ledger binding are stubs that count calls.
import { logNamespace } from "./lib/seki_log_stand_in.mjs";
import worker from "../src/index.js";
import { TicketLedgerDO } from "../src/ticket_do.js";
import { SEKI_STORES, SEKI_READ_STORES, SEKI_BODY_MAX_BYTES, canonical } from "../src/seki.js";
import { PREGATE_SCHEMA, PREGATE_HEADERS, verifyPregate, unb64url, b64url } from "../src/pregate.js";
import { createHash, createPublicKey, verify as nodeVerify } from "node:crypto";

var pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 400))); } }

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
function sha(text) { return createHash("sha256").update(text, "utf8").digest("hex"); }
var ADMIT = { applies: true, ok: true, decision: "admit", admission_sha256: "a".repeat(64), record_sha256: "b".repeat(64), published: { accepted: true } };

// key: a JWK string for PREGATE_ED25519_JWK, or undefined; door: a function for the door's answer, or null for no door
function makeEnv(key, door) {
  var d = new TicketLedgerDO({ storage: { sql: sqlStub() } }, {});
  var c = { pdf: 0, door: 0, ledger: 0 };
  var env = {
    ADMIN_KEY: "test-admin",
    GATEWAY_STORE_SALT: SALT,
    SEKI_LOG_DO: logNamespace(), // 2026-12: the coverage log (src/seki_log.js), a stand-in over node:sqlite
    TICKETS_DO: { idFromName: function () { return "v1"; }, get: function () { return { fetch: function (u, init) { return d.fetch(new Request(u, init)); } }; } },
    PDFGEN_SVC: { fetch: async function () { c.pdf++; return new Response("%PDF-1.7 stub", { headers: { "Content-Type": "application/pdf" } }); } },
    LEDGER_SVC: { fetch: async function () { c.ledger++; return j({ ok: true }); } }
  };
  if (door !== null) env.SEKI_SVC = { fetch: async function () { c.door++; return (door || function () { return j(ADMIT); })(); } };
  if (key !== undefined) env.PREGATE_ED25519_JWK = key;
  return { env: env, c: c };
}
async function grant(env, store, n) { return (await worker.fetch(new Request("https://gw/admin/grant?store=" + encodeURIComponent(store) + "&tickets=" + n, { headers: { "X-Admin-Key": "test-admin" } }), env, {})).json(); }
async function balance(env, store) { return (await worker.fetch(new Request("https://gw/balance?store=" + encodeURIComponent(store), { headers: { "x-store-token": await tok(store) } }), env, {})).json(); }
async function post(env, store, service, body, token) {
  var q = [];
  if (store !== null) q.push("store=" + encodeURIComponent(store));
  if (service !== null) q.push("service=" + encodeURIComponent(service));
  var headers = { "Content-Type": "application/json" };
  if (store !== null) headers["x-store-token"] = token === undefined ? await tok(store) : token;
  var bytes = new TextEncoder().encode(body);
  headers["Content-Length"] = String(bytes.length);
  return worker.fetch(new Request("https://gw/report?" + q.join("&"), { method: "POST", headers: headers, body: bytes }), env, {});
}
async function keyDoc(env) { return (await worker.fetch(new Request("https://gw/.well-known/hs-gateway-pregate-key.json"), env, {})).json(); }
var logs = [], keep = console.log;
async function quiet(f) { logs = []; console.log = function () { logs.push([...arguments].join(" ")); }; try { return await f(); } finally { console.log = keep; } }

var G = SEKI_STORES.filter(function (s) { return SEKI_READ_STORES.indexOf(s) < 0; })[0];   // guarded, all services
var R = SEKI_READ_STORES[0];                                                                  // guarded, read only
var U = "pregate-test-store";                                                                 // not guarded
var P = { koji_type: "gaiheki_30tsubo", teiji_kingaku: 1200000 };
function guarded(payload, content) { return JSON.stringify(Object.assign({}, payload, { seki: { action_request: { nonce: "11".repeat(16) }, presentation: [], content: content === undefined ? payload : content } })); }
var GOOD = guarded(P);

// two keys, made here; K2 is someone else's
async function makeKey() {
  var kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  var jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { text: JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x }), d: jwk.d, x: jwk.x,
    kid: createHash("sha256").update(Buffer.from(jwk.x, "base64url")).digest("hex").slice(0, 16) };
}
var K1 = await makeKey(), K2 = await makeKey();
ok("two different keys were made", K1.x !== K2.x && K1.kid !== K2.kid);

console.log("[the key document, GET /.well-known/hs-gateway-pregate-key.json]");
var e1 = makeEnv(K1.text);
var kr = await worker.fetch(new Request("https://gw/.well-known/hs-gateway-pregate-key.json"), e1.env, {});
var krText = await kr.text(), kd1 = JSON.parse(krText);
ok("200 JSON, Cache-Control no-store, CORS *", kr.status === 200 && /application\/json/.test(kr.headers.get("Content-Type") || "") && kr.headers.get("Cache-Control") === "no-store" && kr.headers.get("Access-Control-Allow-Origin") === "*", [kr.status, [...kr.headers]]);
ok("schema, alg Ed25519, the public key x, kid = the first 16 hex of sha256(raw x)", kd1.schema === PREGATE_SCHEMA && kd1.alg === "Ed25519" && kd1.public_key_b64url === K1.x && kd1.kid === K1.kid, kd1);
ok("the private key d is not in the key document", krText.indexOf(K1.d) < 0 && !Object.prototype.hasOwnProperty.call(kd1, "d"));
var kd0 = await keyDoc(makeEnv(undefined).env);
ok("no key: kid null, public_key_b64url null", kd0.schema === PREGATE_SCHEMA && kd0.kid === null && kd0.public_key_b64url === null, kd0);
var kdb = await keyDoc(makeEnv("{not json").env);
ok("a key that cannot be read: kid null (the gateway does not pretend to hold a key)", kdb.kid === null && kdb.public_key_b64url === null, kdb);
var kdh = await keyDoc(makeEnv(JSON.stringify({ kty: "OKP", crv: "Ed25519", x: K1.x })).env);
ok("a JWK with no d: kid null (a public key alone cannot sign)", kdh.kid === null, kdh);
var kd2 = await keyDoc(makeEnv(K2.text).env);
ok("another key gives another kid", kd2.kid === K2.kid && kd2.kid !== kd1.kid, [kd2.kid, kd1.kid]);

// Each answer before the gate. setup(env) returns { store (the balance to watch) }; run(env) makes the call.
// body: the exact body text the answer must have (the same text main gives today, checked against origin/main when this
// branch was built), or a function that checks the parsed body where the text carries a message from elsewhere.
var CASES = [
  { name: "store_required", status: 400, error: "store_required", store: null, service: "report", request: null, door: 0,
    body: '{"ok":false,"error":"store_required"}',
    run: function (env) { return post(env, null, "report", "{}"); } },
  { name: "invalid_store_token (a guarded store)", status: 401, error: "invalid_store_token", store: G, service: "report", request: null, door: 0,
    body: '{"ok":false,"error":"invalid_store_token"}',
    run: function (env) { return post(env, G, "report", GOOD, "00"); } },
  { name: "invalid_store_token (a store no door guards)", status: 401, error: "invalid_store_token", store: U, service: "audit", request: null, door: 0,
    body: '{"ok":false,"error":"invalid_store_token"}',
    run: function (env) { return post(env, U, "audit", "{}", "ff"); } },
  { name: "body_too_long (65537 bytes to a guarded store)", status: 413, error: "body_too_long", store: G, service: "report", request: null, door: 0,
    body: '{"ok":false,"error":"body_too_long","max_bytes":65536,"spent":0,"why":"the body of a call to a store a SEKI door guards is at most 65536 bytes; the door was not asked and nothing was spent"}',
    run: function (env) { return post(env, G, "report", "{\"note\":\"" + "x".repeat(SEKI_BODY_MAX_BYTES + 1 - 11) + "\"}"); } },
  { name: "bad_payload (not JSON, a guarded store)", status: 400, error: "bad_payload", store: G, service: "report", request: "not json", door: 0,
    body: '{"ok":false,"error":"bad_payload"}',
    run: function (env) { return post(env, G, "report", "not json"); } },
  { name: "bad_payload (JSON that is not an object, a store no door guards)", status: 400, error: "bad_payload", store: U, service: "report", request: "7", door: 0,
    body: '{"ok":false,"error":"bad_payload"}',
    run: function (env) { return post(env, U, "report", "7"); } },
  { name: "unknown_service", status: 400, error: "unknown_service", store: U, service: "nope", request: "{}", door: 0,
    body: '{"ok":false,"error":"unknown_service","valid":["report","audit","compare"]}',
    run: function (env) { return post(env, U, "nope", "{}"); } },
  { name: "unknown_service with a service that is not a plain name (the receipt says null)", status: 400, error: "unknown_service", store: U, service: null, request: "{}", door: 0,
    body: '{"ok":false,"error":"unknown_service","valid":["report","audit","compare"]}',
    run: function (env) { return post(env, U, "a b/c", "{}"); } },
  { name: "unknown_service with a 65 character service (the receipt says null)", status: 400, error: "unknown_service", store: U, service: null, request: "{}", door: 0,
    body: '{"ok":false,"error":"unknown_service","valid":["report","audit","compare"]}',
    run: function (env) { return post(env, U, "s".repeat(65), "{}"); } },
  { name: "unknown_service at the read-only store (only read is offered)", status: 400, error: "unknown_service", store: R, service: "report", request: GOOD, door: 0,
    body: '{"ok":false,"error":"unknown_service","valid":["read"]}',
    run: function (env) { return post(env, R, "report", GOOD); } },
  { name: "store_id_not_canonical", status: 400, error: "store_id_not_canonical", store: G + "!", service: "report", request: GOOD, door: 0,
    body: '{"ok":false,"error":"store_id_not_canonical","why":"a guarded store is named only by its exact id; nothing was spent"}',
    run: function (env) { return post(env, G + "!", "report", GOOD); } },
  { name: "content_mismatch", status: 400, error: "content_mismatch", store: G, service: "report", request: guarded(P, { koji_type: "x" }), door: 0,
    body: function (b) { return b.ok === false && b.error === "content_mismatch" && b.spent === 0 && typeof b.why === "string" && Object.keys(b).join() === "ok,error,why,spent"; },
    run: function (env) { return post(env, G, "report", guarded(P, { koji_type: "x" })); } },
  { name: "insufficient_tickets before the door (a guarded store with 0 tickets)", status: 402, error: "insufficient_tickets", store: G, service: "report", request: GOOD, door: 0, tickets: 0,
    body: '{"ok":false,"error":"insufficient_tickets","need":20,"balance":0}',
    run: function (env) { return post(env, G, "report", GOOD); } },
  { name: "seki_door_unavailable (no door bound)", status: 503, error: "seki_door_unavailable", store: G, service: "report", request: GOOD, door: 0, noDoor: true, sekiHeaders: true,
    body: '{"ok":false,"error":"seki_door_unavailable","why":"this store is guarded by a SEKI door and the door is not bound here; nothing was spent","spent":0}',
    run: function (env) { return post(env, G, "report", GOOD); } },
  { name: "seki_door_unreachable (the door throws)", status: 503, error: "seki_door_unreachable", store: G, service: "report", request: GOOD, door: 1, sekiHeaders: true,
    doorAnswer: function () { throw new Error("connection reset"); },
    body: '{"ok":false,"error":"seki_door_unreachable","why":"the door did not answer (connection reset); nothing was spent","spent":0}',
    run: function (env) { return post(env, G, "report", GOOD); } },
  { name: "seki_door_unreachable (the door answers no JSON)", status: 503, error: "seki_door_unreachable", store: G, service: "report", request: GOOD, door: 1, sekiHeaders: true,
    doorAnswer: function () { return new Response("<html>", { status: 502 }); },
    body: function (b) { return b.ok === false && b.error === "seki_door_unreachable" && b.spent === 0 && /^the door did not answer \(/.test(b.why); },
    run: function (env) { return post(env, G, "report", GOOD); } },
  { name: "seki_door_does_not_hold_this_store (applies false)", status: 503, error: "seki_door_does_not_hold_this_store", store: G, service: "report", request: GOOD, door: 1, sekiHeaders: true,
    doorAnswer: function () { return j({ applies: false }); },
    body: '{"ok":false,"error":"seki_door_does_not_hold_this_store","why":"the gateway guards this store and the door does not; nothing was spent","spent":0}',
    run: function (env) { return post(env, G, "report", GOOD); } },
  { name: "no_seki_door_for_this_store (a seki member for a store no door guards)", status: 400, error: "no_seki_door_for_this_store", store: U, service: "report", request: guarded(P), door: 0,
    body: '{"ok":false,"error":"no_seki_door_for_this_store","why":"the seki member is read only for a store a SEKI door guards; nothing was spent"}',
    run: function (env) { return post(env, U, "report", guarded(P)); } },
  { name: "insufficient_tickets at the spend (a store no door guards, 0 tickets)", status: 402, error: "insufficient_tickets", store: U, service: "compare", request: JSON.stringify(P), door: 0, tickets: 0,
    body: function (b) { return b.ok === false && b.error === "insufficient_tickets" && b.balance === 0 && Number.isInteger(b.need) && b.need > 0 && Object.keys(b).join() === "ok,error,need,balance"; },
    run: function (env) { return post(env, U, "compare", JSON.stringify(P)); } }
];

var EXPECTED_KEYS = ["at", "body_sha256", "error", "gateway", "kid", "request_sha256", "schema", "service", "status", "store_sha256"];
var MODES = [["signed", K1.text], ["no key", undefined], ["a key that cannot be read", "{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"d\":\"!!\",\"x\":\"??\"}"]];

for (var cs of CASES) {
  console.log("[" + cs.name + "]");
  var texts = [];
  for (var [mode, key] of MODES) {
    var e = makeEnv(key, cs.noDoor ? null : (cs.doorAnswer || null));
    var watch = cs.store !== null && cs.store !== "" ? (cs.store === G + "!" ? G : cs.store) : G;
    if (cs.tickets !== 0) await grant(e.env, watch, 100);
    var before = (await balance(e.env, watch)).tickets;
    var t0 = Date.now();
    var r = await quiet(function () { return cs.run(e.env); });
    var t1 = Date.now();
    var text = await r.text();
    texts.push(text);
    var after = (await balance(e.env, watch)).tickets;
    var b = null; try { b = JSON.parse(text); } catch (x) { b = null; }
    var tag = cs.error + " / " + mode + ": ";
    ok(tag + "status " + cs.status + ", the body as it was", r.status === cs.status && b !== null && b.error === cs.error && (typeof cs.body === "function" ? cs.body(b) : text === cs.body), [r.status, text]);
    ok(tag + "Content-Type application/json, CORS *", r.headers.get("Content-Type") === "application/json" && r.headers.get("Access-Control-Allow-Origin") === "*", [...r.headers]);
    ok(tag + "nothing spent, hs-pdf-gen not called, the door asked " + cs.door + " time(s)", before === after && e.c.pdf === 0 && e.c.door === cs.door, [before, after, e.c]);
    if (cs.sekiHeaders) ok(tag + "X-Seki-Decision and X-Seki-Tickets as before (the gateway answered for the door)", r.headers.get("X-Seki-Decision") === "" && /no monetary value/.test(r.headers.get("X-Seki-Tickets") || ""), [...r.headers]);
    var rc = r.headers.get("X-HS-Pregate-Receipt"), sg = r.headers.get("X-HS-Pregate-Signature"), kid = r.headers.get("X-HS-Pregate-Kid");
    ok(tag + "X-HS-Pregate-Receipt is there; Access-Control-Expose-Headers names the three", typeof rc === "string" && rc.length > 0 && r.headers.get("Access-Control-Expose-Headers") === PREGATE_HEADERS.join(", "), [...r.headers]);
    var bytes = null, rcpt = null, rtext = null;
    try { bytes = unb64url(rc); rtext = new TextDecoder().decode(bytes); rcpt = JSON.parse(rtext); } catch (x) { rcpt = null; }
    ok(tag + "the receipt is base64url of canonical JSON, printable ASCII, with exactly its ten keys", rcpt !== null && canonical(rcpt) === rtext && /^[\x20-\x7e]+$/.test(rtext) && Object.keys(rcpt).sort().join() === EXPECTED_KEYS.join() && b64url(bytes) === rc, rtext);
    if (rcpt === null) continue;
    ok(tag + "schema, gateway, status, error, service", rcpt.schema === PREGATE_SCHEMA && rcpt.gateway === "0.1.0-draft" && rcpt.status === cs.status && rcpt.error === cs.error && rcpt.service === cs.service, rcpt);
    ok(tag + "store_sha256: " + (cs.store ? "sha256 of the store as the call gave it" : "null, no store") + "; the store id itself is not in the receipt",
      rcpt.store_sha256 === (cs.store ? sha(cs.store) : null) && (!cs.store || rtext.indexOf(cs.store) < 0), [rcpt.store_sha256, cs.store]);
    ok(tag + "request_sha256: " + (cs.request === null ? "null (answered before the body was read whole)" : "sha256 of the body the gateway read"), rcpt.request_sha256 === (cs.request === null ? null : sha(cs.request)), [rcpt.request_sha256]);
    ok(tag + "body_sha256 is sha256 of the answer's body bytes", rcpt.body_sha256 === sha(text), [rcpt.body_sha256, sha(text)]);
    ok(tag + "at is ISO 8601 UTC with milliseconds, within the call", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(rcpt.at) && Date.parse(rcpt.at) >= t0 && Date.parse(rcpt.at) <= t1, [rcpt.at, t0, t1]);
    ok(tag + "the private key is in neither the body nor any header", text.indexOf(K1.d) < 0 && [...r.headers].every(function (h) { return h[1].indexOf(K1.d) < 0; }));
    if (mode === "signed") {
      ok(tag + "signed: X-HS-Pregate-Kid and the receipt's kid are the published kid", kid === K1.kid && rcpt.kid === K1.kid && typeof sg === "string" && sg.length > 0, [kid, rcpt.kid]);
      var v = await verifyPregate(text, rc, sg, kd1);
      ok(tag + "verifyPregate with the key document: ok", v.ok === true && v.why === "signed by " + K1.kid, v);
      var pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: kd1.public_key_b64url }, format: "jwk" });
      ok(tag + "node:crypto alone verifies the signature over the receipt's bytes", nodeVerify(null, Buffer.from(rc, "base64url"), pub, Buffer.from(sg, "base64url")) === true);
      ok(tag + "a body changed by one byte fails", (await verifyPregate(text + " ", rc, sg, kd1)).ok === false);
      var forged = Object.assign({}, rcpt, { status: 200 });
      ok(tag + "a receipt changed (status 200), signature kept, fails", (await verifyPregate(text, b64url(new TextEncoder().encode(canonical(forged))), sg, kd1)).ok === false);
      var sb = Buffer.from(sg, "base64url"); sb[0] ^= 1;
      ok(tag + "a signature changed by one bit fails", (await verifyPregate(text, rc, sb.toString("base64url"), kd1)).ok === false);
      ok(tag + "another key's document fails (the receipt names another key)", (await verifyPregate(text, rc, sg, kd2)).ok === false);
      ok(tag + "the same kid with another public key fails", (await verifyPregate(text, rc, sg, Object.assign({}, kd2, { kid: K1.kid }))).ok === false);
      var spaced = Buffer.from(JSON.stringify(rcpt, null, 1)).toString("base64url");
      ok(tag + "the same receipt not in canonical form fails", (await verifyPregate(text, spaced, sg, kd1)).ok === false);
    } else {
      ok(tag + "not signed: no X-HS-Pregate-Signature, no X-HS-Pregate-Kid, kid null", sg === null && kid === null && rcpt.kid === null, [sg, kid, rcpt.kid]);
      var vu = await verifyPregate(text, rc, null, null);
      ok(tag + "verifyPregate without a key: the receipt binds the body, the signature not checked", vu.ok === true && /signature not checked/.test(vu.why), vu);
      var vk = await verifyPregate(text, rc, null, kd1);
      ok(tag + "verifyPregate with a key document: not ok, the answer is not signed", vk.ok === false && vk.why === "the answer is not signed", vk);
    }
  }
  ok(cs.error + ": the body is the same text with a key, without one and with a key that cannot be read", texts[0] === texts[1] && texts[1] === texts[2], texts);
}

console.log("[answers that are not the gateway's before the gate carry no receipt]");
function noReceipt(r) { return PREGATE_HEADERS.every(function (h) { return r.headers.get(h) === null; }) && r.headers.get("Access-Control-Expose-Headers") === null; }
// the door's own refusal, even one whose body names an error the gateway itself uses
var dr = makeEnv(K1.text, function () { return j({ applies: true, ok: false, decision: "refuse", status: 403, content_type: "application/problem+json", body: { ok: false, error: "seki_door_unreachable" }, admission_sha256: "c".repeat(64) }); });
await grant(dr.env, G, 100);
var drr = await post(dr.env, G, "report", GOOD);
var drb = await drr.json();
ok("a door's refusal passes as the door's answer (403, its body), with no receipt, even when its body says seki_door_unreachable",
  drr.status === 403 && drb.error === "seki_door_unreachable" && drr.headers.get("X-Seki-Decision") === "refuse" && noReceipt(drr) && dr.c.door === 1 && dr.c.pdf === 0, [drr.status, drb, [...drr.headers]]);
// an admitted call runs and is charged as before
var ad = makeEnv(K1.text);
await grant(ad.env, G, 100);
var adb0 = (await balance(ad.env, G)).tickets;
var adr = await quiet(function () { return post(ad.env, G, "report", GOOD); });
var adt = await adr.text();
ok("an admitted call: 200, the PDF, charged, no receipt", adr.status === 200 && adt === "%PDF-1.7 stub" && (await balance(ad.env, G)).tickets < adb0 && ad.c.pdf === 1 && noReceipt(adr), [adr.status, [...adr.headers]]);
// a read at the read-only store: the door's admit is the answer
var rd = makeEnv(K1.text);
var rdr = await post(rd.env, R, "read", GOOD);
var rdb = await rdr.json();
ok("a read admitted at the read-only store: 200, the door's decision, no receipt", rdr.status === 200 && rdb.ok === true && rdb.decision === "admit" && noReceipt(rdr) && rd.c.pdf === 0, [rdr.status, rdb]);
// a store no door guards, with tickets: runs as before
var un = makeEnv(K1.text);
await grant(un.env, U, 100);
var unr = await quiet(function () { return post(un.env, U, "report", JSON.stringify(P)); });
ok("a store no door guards, with tickets: 200, no receipt", unr.status === 200 && noReceipt(unr) && un.c.pdf === 1, [unr.status]);
// other routes are untouched
var bb = await worker.fetch(new Request("https://gw/balance?store=" + U, { headers: { "x-store-token": "00" } }), makeEnv(K1.text).env, {});
ok("GET /balance with a bad token: as before, no receipt (only /report's answers before the gate carry one)", bb.status === 401 && noReceipt(bb), [bb.status]);
var pr = await worker.fetch(new Request("https://gw/pricing"), makeEnv(K1.text).env, {});
ok("GET /pricing: no receipt", noReceipt(pr), [pr.status]);

console.log("");
console.log(fail === 0 ? "PASS " + pass + "/" + (pass + fail) + " (pregate: every answer /report gives before the gate carries a receipt that binds its body, signed when the gateway holds its key; status, body and tickets as before)" : "FAIL " + fail + " of " + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
