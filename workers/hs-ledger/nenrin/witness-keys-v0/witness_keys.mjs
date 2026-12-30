// witness_keys.mjs : a dated record of which key each witness of the ledger served at its own key_url.
//
// Why this exists. A signed record in the ledger names its signer by a page on the signer's own host (key_url), and the
// intake compared the key with that page when the record was filed. The signature can be checked for ever, because the
// record carries the key. The other half, "this host served this key", cannot be asked again once the witness has
// rotated the key, moved, or let the domain go. Records are kept longer than keys. So once a day the page of every
// witness is fetched and kept, and a reader years later can see on which days the host named the key.
//
//   pairsIn(objects, leaveOut)                    -> [{ key_url, key }]     who signed, read from the kept records
//   names(text, key)                              -> bool                   does this document name this key, in any usual form
//   observe({ pairs, fetch, now })                -> { observations, raw }  one run, no I/O but fetch
//   mergeIndex(index, observations)               -> index                  first_seen / last_seen / days per host page and key
//   servedKey({ index, key_url, key, at, windowDays }) -> { code, ... }     the reader's question
//
// What a day here establishes: that a fetch of that https URL from a GitHub Actions runner returned these bytes, and that
// they name the key; the OpenTimestamps proof says when the file existed. What it does not: that the runner's network was
// honest beyond TLS, that the key was not stolen, or anything about a day nobody looked. The observer is this project. The
// same file run from somebody else's account is a second observer.
import { createHash } from "node:crypto";

export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const MAX_BYTES = 65536;
const raw32 = (s) => {                       // the 32 bytes a word stands for, or null
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, "hex");
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (/^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/.test(s)) return Buffer.from(s, "base64").subarray(19);      // OpenSSH: "ssh-ed25519" and the key
  if (/^z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/.test(s)) { const b = b58(s.slice(1)); return b.length === 34 ? b.subarray(2) : null; }      // multibase; "z6Mk" is how the multicodec ed25519-pub begins
  return null;
};
function b58(s) {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let n = 0n;
  for (const c of s) n = n * 58n + BigInt(A.indexOf(c));
  const h = n.toString(16); return Buffer.from(h.length % 2 ? "0" + h : h, "hex");
}
const keyBytes = (key) => { const b = raw32(String(key)); if (!b) throw new Error("not an Ed25519 public key: " + String(key).slice(0, 60)); return b; };

// Does the document name the key? Words are looked at, not member names: hosts serve the key as JSON of their own shape,
// as a JWK, as a DID document, or as one OpenSSH line.
export function names(text, key) {
  const k = keyBytes(key);
  return (String(text).match(/[A-Za-z0-9+/_-]{43,}/g) || []).some((w) => { const b = raw32(w); return b !== null && b.equals(k); });
}

const okUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password; } catch { return false; } };

// objects: the parsed JSON of the kept records. A signer is an object that has both a key_url and the key. leaveOut: pages whose owners asked not to be read.
export function pairsIn(objects, leaveOut = []) {
  const seen = new Map();
  const walk = (o, d) => {
    if (d > 60 || !o || typeof o !== "object") return;
    if (!Array.isArray(o) && typeof o.key_url === "string" && typeof o.public_key_ed25519_b64 === "string" && okUrl(o.key_url) && !leaveOut.includes(o.key_url) && raw32(o.public_key_ed25519_b64)) {
      const key = keyBytes(o.public_key_ed25519_b64).toString("base64"); seen.set(o.key_url + "\n" + key, { key_url: o.key_url, key });
    }
    for (const v of Object.values(o)) walk(v, d + 1);
  };
  for (const o of objects) walk(o, 0);
  return [...seen.values()].sort((a, b) => (a.key_url + a.key < b.key_url + b.key ? -1 : 1));
}

// fetch(url) -> { status, body: Buffer }. Never throws; a transport failure is a status of 0.
export async function observe({ pairs, fetch, now = new Date() }) {
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z"); const observations = []; const raw = {};
  for (const key_url of [...new Set(pairs.map((p) => p.key_url))]) {
    const row = { key_url, fetched_at: at }; const keys = pairs.filter((p) => p.key_url === key_url).map((p) => p.key);
    const r = await fetch(key_url); row.status = r.status; observations.push(row);
    if (r.status !== 200) { row.error = r.status ? "status" : "no_answer"; continue; }
    if (r.body.length > MAX_BYTES) { row.error = "too_long"; continue; }
    row.document_sha256 = sha256(r.body); raw[row.document_sha256] = r.body;
    const text = r.body.toString("utf8"); row.names = keys.filter((k) => names(text, k)); row.does_not_name = keys.filter((k) => !row.names.includes(k));
  }
  return { observations, raw };
}

// index: { "<key_url>": { "<key>": { first_seen, last_seen, days } } }, days = distinct UTC days on which the page named the key
export function mergeIndex(index, observations) {
  const out = JSON.parse(JSON.stringify(index || {}));
  for (const o of observations) for (const k of o.names || []) {
    const day = o.fetched_at.slice(0, 10); const per = (out[o.key_url] = out[o.key_url] || {}); const e = per[k];
    if (!e) per[k] = { first_seen: day, last_seen: day, days: 1 };
    else if (day < e.first_seen) { e.first_seen = day; e.days++; }
    else if (day > e.last_seen) { e.last_seen = day; e.days++; }
  }
  return out;
}

const DAY = 86400000;
// Did the host name this key around `at`, the time the record was filed?
//   served_then      seen at or before that day, and at or after it, or within windowDays of the last sight
//   served_later     the record is older than the first look; the host still named the key when it was looked at
//   served_before    the last sight is more than windowDays before the record: the key may have been gone by then
//   never_seen       no look ever found the key at that page
export function servedKey({ index, key_url, key, at, windowDays = 7 }) {
  const t = Date.parse(at); if (!Number.isFinite(t)) return { ok: false, code: "at_not_a_time" };
  const e = ((index || {})[key_url] || {})[keyBytes(key).toString("base64")]; if (!e) return { ok: false, code: "never_seen" };
  const first = Date.parse(e.first_seen + "T00:00:00Z"); const last = Date.parse(e.last_seen + "T23:59:59Z");
  if (t < first) return { ok: false, code: "served_later", ...e };
  if (t > last + windowDays * DAY) return { ok: false, code: "served_before", ...e };
  return { ok: true, code: "served_then", ...e };
}
