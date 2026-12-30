// pregate.js: a signed receipt on every answer the gateway gives before the gate (2026-12-08).
//
// On /report the gateway answers some calls itself, before a SEKI door is asked and before anything is spent: no store,
// a bad store token, a body over the cap, a body that is not JSON, a service the store does not have, a guarded store
// named other than by its exact id, a payload that is not the payload the door is shown, a seki member for a store no
// door guards, too few tickets, and a door that is not bound here, does not answer or does not hold the store. Until now
// those answers carried neither a signature nor a record, so the caller could not show anyone else what the gateway had
// said. Each of them now carries a receipt, and a signature when the gateway holds its key. The body of the answer and
// its status do not change, byte for byte; the receipt binds the body by its sha256.
//
//   X-HS-Pregate-Receipt    base64url of the receipt's canonical bytes (the MUSUBI canonical form, src/seki.js)
//   X-HS-Pregate-Signature  base64url of the Ed25519 signature over those bytes; absent when the gateway has no key
//   X-HS-Pregate-Kid        the key id; absent when the gateway has no key
//
//   receipt = { schema: "hs-gateway-pregate-v0", gateway, kid, at, status, error, service, store_sha256, request_sha256,
//               body_sha256 }
//     gateway         the gateway's version
//     kid             the first 16 hex of sha256 of the raw public key, or null when the answer is not signed
//     at              the time the gateway answered, ISO 8601 UTC with milliseconds
//     status, error   the answer's HTTP status and the error code in its body
//     service         the service asked for when it is a plain name (letters, digits, _ . -, at most 64), else null
//     store_sha256    sha256 of the store id as the call gave it, or null when there was none (the id is not repeated)
//     request_sha256  sha256 of the request body the gateway read, or null when it answered before reading it whole
//     body_sha256     sha256 of the answer's body bytes
//
// The public key: GET /.well-known/hs-gateway-pregate-key.json. A receipt shows what the gateway said to the holder of
// that answer, when, and to which body; it does not show that the call was refused rightly, and the gateway keeps no
// copy of it yet (a gateway-side log of receipts is the next step). Key: env.PREGATE_ED25519_JWK, an Ed25519 private key
// as a JWK with d and x, put by the operator as a secret.

import { canonical } from "./seki.js";

export var PREGATE_SCHEMA = "hs-gateway-pregate-v0";
// 2026-12-29: at the open store (src/seki.js SEKI_OPEN_STORES) the answers after the door was asked are signed too, in the
// same form and with the same key, under this name. The body they bind names the line of the coverage log the call is in.
export var OPEN_ANSWER_SCHEMA = "hs-gateway-open-answer-v0";
export var PREGATE_HEADERS = ["X-HS-Pregate-Receipt", "X-HS-Pregate-Signature", "X-HS-Pregate-Kid"];

var enc = new TextEncoder();

function hex(buf) {
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
export async function sha256hexOf(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
export function b64url(bytes) {
  var s = "";
  var u = new Uint8Array(bytes);
  for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64url(s) {
  var t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  var bin = atob(t);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// The gateway's signing key, or null. A key that cannot be read is null, so the answer goes out unsigned with kid null
// rather than not at all: the refusal itself must never depend on the key.
var KEY_CACHE = { jwk: null, key: null, kid: null, x: null };
export async function pregateKey(env) {
  var raw = env && typeof env.PREGATE_ED25519_JWK === "string" ? env.PREGATE_ED25519_JWK : null;
  if (!raw) return null;
  if (KEY_CACHE.jwk === raw) return KEY_CACHE.key ? KEY_CACHE : null;
  KEY_CACHE = { jwk: raw, key: null, kid: null, x: null };
  try {
    var jwk = JSON.parse(raw);
    if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string" || typeof jwk.x !== "string") return null;
    var key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }, { name: "Ed25519" }, false, ["sign"]);
    var kid = hex(await crypto.subtle.digest("SHA-256", unb64url(jwk.x))).slice(0, 16);
    KEY_CACHE = { jwk: raw, key: key, kid: kid, x: jwk.x };
    return KEY_CACHE;
  } catch (e) {
    return null;
  }
}

// GET /.well-known/hs-gateway-pregate-key.json
export async function pregateKeyDocument(env) {
  var k = await pregateKey(env);
  if (!k) return { schema: PREGATE_SCHEMA, alg: "Ed25519", kid: null, public_key_b64url: null, note: "this gateway holds no key; its answers before the gate carry a receipt with kid null and no signature" };
  return { schema: PREGATE_SCHEMA, alg: "Ed25519", kid: k.kid, public_key_b64url: k.x,
    signs: "the canonical bytes of the receipt in X-HS-Pregate-Receipt (base64url); the signature is X-HS-Pregate-Signature (base64url)" };
}

// The answer, with its receipt. ctx: { gateway, store, service, request_text, cors, headers }. Never throws on the
// receipt's account: if the receipt cannot be made, the answer goes out as it did before this module.
export async function pregateAnswer(env, status, body, ctx) {
  ctx = ctx || {};
  var text = JSON.stringify(body);
  var headers = Object.assign({ "Content-Type": "application/json" }, ctx.headers || {}, ctx.cors || {});
  try {
    var k = await pregateKey(env);
    var receipt = {
      schema: ctx.schema === OPEN_ANSWER_SCHEMA ? OPEN_ANSWER_SCHEMA : PREGATE_SCHEMA,
      gateway: String(ctx.gateway || ""),
      kid: k ? k.kid : null,
      at: new Date().toISOString(),
      status: status,
      error: body && typeof body.error === "string" ? body.error : null,
      service: typeof ctx.service === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(ctx.service) ? ctx.service : null,
      store_sha256: typeof ctx.store === "string" && ctx.store !== "" ? await sha256hexOf(ctx.store) : null,
      request_sha256: typeof ctx.request_text === "string" ? await sha256hexOf(ctx.request_text) : null,
      body_sha256: await sha256hexOf(text)
    };
    var bytes = enc.encode(canonical(receipt));
    headers["X-HS-Pregate-Receipt"] = b64url(bytes);
    if (k) {
      headers["X-HS-Pregate-Signature"] = b64url(await crypto.subtle.sign({ name: "Ed25519" }, k.key, bytes));
      headers["X-HS-Pregate-Kid"] = k.kid;
    }
    headers["Access-Control-Expose-Headers"] = PREGATE_HEADERS.join(", ");
  } catch (e) {
    PREGATE_HEADERS.forEach(function (h) { delete headers[h]; });
  }
  return new Response(text, { status: status, headers: headers });
}

// Checks a receipt the way any holder can: the receipt is canonical, binds this body, and (when a key document is given)
// carries a valid signature from that key. Returns { ok, receipt, why }.
export async function verifyPregate(bodyText, receiptB64, signatureB64, keyDoc) {
  var bytes, receipt;
  try { bytes = unb64url(receiptB64); receipt = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return { ok: false, why: "the receipt is not base64url of JSON" }; }
  var again;
  try { again = canonical(receipt); } catch (e) { return { ok: false, why: "the receipt has no canonical form" }; }
  if (again !== new TextDecoder().decode(bytes)) return { ok: false, receipt: receipt, why: "the receipt is not in canonical form" };
  if (receipt.schema !== PREGATE_SCHEMA && receipt.schema !== OPEN_ANSWER_SCHEMA) return { ok: false, receipt: receipt, why: "unknown schema" };
  if (receipt.body_sha256 !== await sha256hexOf(bodyText)) return { ok: false, receipt: receipt, why: "the body is not the body the receipt binds" };
  if (!keyDoc) return { ok: true, receipt: receipt, why: "receipt binds the body; signature not checked (no key given)" };
  if (!signatureB64 || receipt.kid === null) return { ok: false, receipt: receipt, why: "the answer is not signed" };
  if (receipt.kid !== keyDoc.kid) return { ok: false, receipt: receipt, why: "the receipt names another key" };
  try {
    var pub = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: keyDoc.public_key_b64url }, { name: "Ed25519" }, false, ["verify"]);
    var good = await crypto.subtle.verify({ name: "Ed25519" }, pub, unb64url(signatureB64), bytes);
    return good ? { ok: true, receipt: receipt, why: "signed by " + keyDoc.kid } : { ok: false, receipt: receipt, why: "the signature does not verify" };
  } catch (e) {
    return { ok: false, receipt: receipt, why: "the key or the signature cannot be read" };
  }
}
