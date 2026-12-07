#!/usr/bin/env node
// verify_pregate.mjs: check the receipt on an answer hs-gateway gave before the gate, with node:crypto alone (2026-12-08).
// It does not import the gateway's code: it recomputes everything from the bytes you saved.
//
//   1. save the answer with its headers:
//        curl -sS -D answer.headers -o answer.body -X POST '<gateway>/report?service=report' -H 'Content-Type: application/json' -d '{}'
//   2. save the gateway's key document:
//        curl -sS -o key.json '<gateway>/.well-known/hs-gateway-pregate-key.json'
//   3. check:
//        node verify_pregate.mjs answer.headers answer.body key.json
//   4. after the answer's UTC day has closed (02:50 UTC the next day), its inclusion in the gateway's log of that day:
//        curl -sS -o proof.json '<gateway>/pregate/proof/<the leaf hash this tool prints>'
//        node verify_pregate.mjs answer.headers answer.body key.json proof.json
//
// What passes: the receipt (X-HS-Pregate-Receipt) is base64url of printable ASCII JSON in canonical form (keys sorted, no
// spaces), its schema is hs-gateway-pregate-v0, its body_sha256 is the sha256 of the body bytes you saved, the key
// document's kid is the first 16 hex of sha256 of its public key, the receipt names that kid, and the Ed25519 signature
// (X-HS-Pregate-Signature) verifies over the receipt's bytes. Without key.json, only the receipt and the body are checked.
// An unsigned receipt (kid null) is reported as unsigned and fails when a key document is given.
//
// With proof.json (src/pregate_log.js): the leaf hash is sha256(0x00 || the receipt's bytes), the audit path takes it to
// the day's root (RFC 9162, 2.1.3.2), the day record (record_b64) is canonical and names that root, that count and the
// key, and its signature verifies with the key document. The tool prints the record's sha256: the claim_sha256 of the
// ledger entry named in proof.json's anchor, which anyone looks up on the ledger and checks against Bitcoin.
//
// What a pass shows: that the holder of that key said this answer, with this status and error, at that time, to a call
// whose store and body hash to the receipt's store_sha256 and request_sha256; with proof.json, also that the gateway
// counted it in the day it committed to. It does not show that the refusal was right.
// Exit 0 on a pass, 1 on a fail, 2 on a usage error.
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";

var SCHEMA = "hs-gateway-pregate-v0";
var KEYS = ["at", "body_sha256", "error", "gateway", "kid", "request_sha256", "schema", "service", "status", "store_sha256"];
var args = process.argv.slice(2);
if (args.length < 2 || args.length > 4) {
  console.error("usage: node verify_pregate.mjs <answer.headers> <answer.body> [key.json [proof.json]]");
  process.exit(2);
}

// the last header block in the file (curl -D writes one block per response, 100 Continue included)
function headersOf(text) {
  var blocks = text.replace(/\r/g, "").split(/\n\n+/).filter(function (b) { return /^HTTP\//.test(b.trim()); });
  var last = blocks.length ? blocks[blocks.length - 1].trim().split("\n") : [];
  var h = { status: null };
  last.forEach(function (line, i) {
    if (i === 0) { var m = line.match(/^HTTP\/[\d.]+\s+(\d{3})/); h.status = m ? Number(m[1]) : null; return; }
    var k = line.indexOf(":");
    if (k > 0) h[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim();
  });
  return h;
}
// canonical form for the values a receipt can hold: null, integers, strings, objects with sorted keys
function canon(v) {
  if (v === null) return "null";
  if (typeof v === "number") { if (!Number.isSafeInteger(v)) throw new Error("not an integer"); return String(v); }
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "object" && !Array.isArray(v)) return "{" + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(v[k]); }).join(",") + "}";
  throw new Error("a value a receipt does not hold");
}
var sha = function (b) { return createHash("sha256").update(b).digest("hex"); };

var fails = 0;
function line(okay, text) { if (!okay) fails++; console.log((okay ? "  ok   " : "  FAIL ") + text); }

var H = headersOf(readFileSync(args[0], "utf8"));
var body = readFileSync(args[1]);
var receiptB64 = H["x-hs-pregate-receipt"] || null;
var sigB64 = H["x-hs-pregate-signature"] || null;
console.log("answer: HTTP " + H.status + ", body " + body.length + " bytes");
if (!receiptB64) { line(false, "the answer carries no X-HS-Pregate-Receipt (it is not an answer the gateway gave before the gate, or the gateway predates receipts)"); process.exit(1); }

var bytes = Buffer.from(receiptB64, "base64url"), text = bytes.toString("latin1"), r = null;
line(bytes.toString("base64url") === receiptB64, "the receipt header is base64url");
line(/^[\x20-\x7e]+$/.test(text), "the receipt is printable ASCII");
try { r = JSON.parse(text); } catch (e) { r = null; }
line(r !== null && typeof r === "object" && !Array.isArray(r), "the receipt is a JSON object");
if (r === null) process.exit(1);
var c = null; try { c = canon(r); } catch (e) { c = null; }
line(c === text, "the receipt is in canonical form (keys sorted, no spaces)");
line(Object.keys(r).sort().join() === KEYS.join(), "the receipt has exactly its ten keys");
line(r.schema === SCHEMA, "schema " + JSON.stringify(r.schema));
console.log("");
console.log("  receipt: gateway " + r.gateway + ", at " + r.at + ", status " + r.status + ", error " + r.error + ", service " + r.service);
console.log("           kid " + r.kid + ", store_sha256 " + r.store_sha256 + ", request_sha256 " + r.request_sha256);
console.log("");
line(r.status === H.status, "the receipt's status is the answer's status (" + H.status + ")");
line(r.body_sha256 === sha(body), "body_sha256 is the sha256 of the saved body");
var parsed = null; try { parsed = JSON.parse(body.toString("utf8")); } catch (e) { parsed = null; }
line(parsed !== null && parsed.error === r.error, "the receipt's error is the body's error");

if (args.length === 3) {
  var doc = JSON.parse(readFileSync(args[2], "utf8"));
  if (!doc.public_key_b64url) { line(false, "the key document holds no key (kid null): the gateway signs nothing"); }
  else {
    var x = Buffer.from(doc.public_key_b64url, "base64url");
    line(x.length === 32 && doc.kid === sha(x).slice(0, 16), "the key document's kid is the first 16 hex of sha256 of its public key (" + doc.kid + ")");
    line(r.kid !== null && sigB64 !== null, "the answer is signed (X-HS-Pregate-Signature, kid " + r.kid + ")");
    line(r.kid === doc.kid && H["x-hs-pregate-kid"] === doc.kid, "the receipt and X-HS-Pregate-Kid name this key");
    var good = false;
    try { good = sigB64 !== null && verify(null, bytes, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: doc.public_key_b64url }, format: "jwk" }), Buffer.from(sigB64, "base64url")); } catch (e) { good = false; }
    line(good, "the Ed25519 signature verifies over the receipt's bytes");
  }
} else {
  console.log("  (no key document given: the signature was not checked" + (r.kid === null ? "; this receipt is unsigned)" : ")"));
}
var leafHex = sha(Buffer.concat([Buffer.from([0]), bytes]));
console.log("");
console.log("  leaf hash (for GET /pregate/proof/<leaf>): " + leafHex);

if (args.length === 4) {
  var pf = JSON.parse(readFileSync(args[3], "utf8"));
  var doc4 = JSON.parse(readFileSync(args[2], "utf8"));
  console.log("");
  line(pf.schema === "hs-gateway-pregate-proof-v0", "the proof's schema");
  line(pf.leaf === leafHex, "the proof is for this receipt's leaf hash");
  var node = function (l, r) { return createHash("sha256").update(Buffer.concat([Buffer.from([1]), l, r])).digest(); };
  var good4 = false;
  try {
    var fn = pf.index, sn = pf.count - 1, h = Buffer.from(leafHex, "hex");
    good4 = Number.isSafeInteger(fn) && Number.isSafeInteger(pf.count) && fn >= 0 && fn < pf.count;
    for (var i = 0; good4 && i < pf.path.length; i++) {
      var pp = Buffer.from(pf.path[i], "hex");
      if (sn === 0) { good4 = false; break; }
      if ((fn & 1) === 1 || fn === sn) { h = node(pp, h); if ((fn & 1) === 0) while ((fn & 1) === 0 && fn !== 0) { fn >>= 1; sn >>= 1; } }
      else h = node(h, pp);
      fn >>= 1; sn >>= 1;
    }
    good4 = good4 && sn === 0 && h.toString("hex") === pf.root;
  } catch (e) { good4 = false; }
  line(good4, "the audit path takes the leaf (index " + pf.index + " of " + pf.count + ") to the root " + String(pf.root).slice(0, 16) + "...");
  var rb = Buffer.from(String(pf.record_b64 || ""), "base64url"), rec = null;
  try { rec = JSON.parse(rb.toString("latin1")); } catch (e) { rec = null; }
  var rc4 = null; try { rc4 = canon(rec); } catch (e) { rc4 = null; }
  line(rec !== null && rc4 === rb.toString("latin1") && /^[\x20-\x7e]+$/.test(rb.toString("latin1")), "the day record is canonical printable ASCII JSON");
  line(rec !== null && rec.schema === "hs-gateway-pregate-day-v0" && rec.root === pf.root && rec.count === pf.count && rec.day === pf.day, "the day record names this root, this count and day " + pf.day);
  var sg4 = false;
  try { sg4 = !!pf.signature_b64 && rec.kid === doc4.kid && verify(null, rb, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: doc4.public_key_b64url }, format: "jwk" }), Buffer.from(pf.signature_b64, "base64url")); } catch (e) { sg4 = false; }
  line(sg4, "the day record is signed by the key of the key document (" + doc4.kid + ")");
  console.log("  the day record's sha256 (the claim_sha256 of its ledger entry): " + sha(rb));
  console.log("  its ledger entry: " + (pf.anchor && pf.anchor.anchored === true ? "n " + pf.anchor.entry + " (look it up and check its block)" : "not anchored yet"));
}
console.log("");
console.log(fails === 0 ? "PASS" : "FAIL " + fails);
process.exit(fails === 0 ? 0 : 1);
