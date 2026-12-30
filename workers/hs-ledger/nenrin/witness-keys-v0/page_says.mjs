// page_says.mjs : what a page says of a key. No I/O.
//
// The first two versions of this reader knew words that put a key aside ("revoked", "retired", ...) and read every other page
// as naming the key. The third knew the words that may stand beside a key in use. In one evening our reviewers found twenty holes
// that came from this alone: words have no end, and known words can be put together to say anything. This one reads no words. It
// knows a few exact forms: a member with an exact name and an exact value, an OpenSSH line, a PEM block. A page names a key when
// the key and everything beside it have such a form and none of them puts the key aside. Everything else is "unclear": the bytes
// are kept, somebody reads them, and the reading is on file in READ_BY_HAND.json under their digest.
//
//   reads(text, key, { key_url, at, byHand }) ->
//     "names"       the page names the key as one in use
//     "earlier"     the page lists the key among those it no longer uses, in one of the exact forms
//     "unclear"     the key is on the page, beside something this reader does not know
//     "in_address"  the key is in the page's own address, so a page that repeats its address would name it
//     "no"          the key is not on the page, or only as a key that does not sign (X25519, another curve)
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const SSH = "AAAAC3NzaC1lZDI1NTE5AAAAI"; const SPKI = "MCowBQYDK2VwAyEA";      // how an OpenSSH "ssh-ed25519" line and an RFC 8410 public key begin, in base64
export const raw32 = (s) => {                // the 32 bytes a word stands for, or null
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, "hex");
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (s.startsWith(SSH) && /^[A-Za-z0-9+/]{68}$/.test(s)) { const b = Buffer.from(s, "base64"); return b[18] === 32 ? b.subarray(19) : null; }
  if (s.startsWith(SPKI) && /^[A-Za-z0-9+/]{59}=?$/.test(s)) return Buffer.from(s, "base64").subarray(12);
  if (/^z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/.test(s)) { const b = b58(s.slice(1)); return b.length === 34 && b[0] === 0xed && b[1] === 1 ? b.subarray(2) : null; }      // multibase, multicodec ed25519-pub
  return null;
};
function b58(s) {
  let n = 0n; for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const h = n.toString(16); return Buffer.from(h.length % 2 ? "0" + h : h, "hex");
}
export const keyBytes = (key) => { const b = raw32(String(key)); if (!b) throw new Error("not an Ed25519 public key: " + String(key).slice(0, 60)); return b; };
const words43 = (s) => String(s).match(/[A-Za-z0-9+/_-]{43,}=?/g) || [];
const isKey = (s) => typeof s === "string" && raw32(s.trim()) !== null; const same = (s, k) => { const b = raw32(String(s).trim()); return b !== null && b.equals(k); };
const holds = (s, k) => words43(s).some((w) => { const b = raw32(w.replace(/=$/, "")) || raw32(w); return b !== null && b.equals(k); });
const holdsAny = (v, d = 0) => (typeof v === "string" ? words43(v).some((w) => raw32(w) !== null) : v && typeof v === "object" ? d >= 200 || Object.entries(v).some(([n, x]) => (!Array.isArray(v) && holdsAny(n)) || holdsAny(x, d + 1)) : false);

const within = (v, k, d = 0) => (typeof v === "string" ? holds(v, k) : v && typeof v === "object" ? d >= 200 || Object.entries(v).some(([n, x]) => (!Array.isArray(v) && holds(n, k)) || within(x, k, d + 1)) : false);

const OK = 0; const UNCLEAR = 1; const PUT = 2; const worst = (a) => a.reduce((x, y) => Math.max(x, y), OK);

// ---- the exact names and values
/** A member name without its case and its joints: "retired_at", "retiredAt" and "Retired-At" are one. A name with any other sign in it is none of ours. */
const plain = (name) => (/^[A-Za-z0-9_. -]+$/.test(name) ? name.replace(/[^A-Za-z0-9]/g, "").toLowerCase() : "?");
const DONE = "revoked|retired|disabled|compromised|expired|inactive|superseded|deprecated|withdrawn|suspended|destroyed|deactivated|decommissioned|replaced|archived|lost|stolen|leaked"; const BEFORE = "previous|prev|earlier|old|former|past|prior";
const KEY = /^(k|x|key|value|current|pubkey|ed25519|(current|witness|signing|verification|verify)?(public)?key(ed25519)?(multibase|base64|base64url|b64|hex|pem|ssh)?)$/;
const DATED = /^\d{1,4}([.-]\d{1,2}){0,3}$/;      // keys listed under a year or a day: { "2026-09": { "key": ... } }
const LIST = /^(jwks|publickey|key|(current|active|public|witness|signing|verification)?keys|verificationmethod)$/;
const ASIDE_LIST = new RegExp("^(" + DONE + "|" + BEFORE + ")(public)?(witness)?(key|keys)?$"); const ASIDE = new RegExp("^(is|was)?(" + DONE + "|revocation|retirement)(at|on|date|time|from|since|reason)?$");
const IN_USE = /^(is)?(active|enabled|current|valid|inuse|live)$/; const STATUS = /^(key)?(status|state|lifecycle|lifecyclestate|lifecyclestatus)$/; const USED = new Set(["active", "current", "enabled", "valid", "live", "in use", "in_use", "in-use"]);
const END = /^(key)?(expires?|expiry|exp|expiration|notafter|validuntil|validto)(at|on|date|time)?$/; const START = /^(key)?(created|issued|since|validfrom|notbefore|nbf|iat|published|updated|activated|activefrom)(at|on|date|time)?$/;
const FORM = { alg: ["ed25519", "eddsa"], algorithm: ["ed25519", "eddsa"], kty: ["okp"], crv: ["ed25519"], curve: ["ed25519"], keytype: ["ed25519"], type: ["ed25519", "ed25519verificationkey2018", "ed25519verificationkey2020", "multikey", "jsonwebkey", "jsonwebkey2020"], use: ["sig", "sign", "signing", "witness", "external-witness"], keyuse: ["sig"], keyops: ["verify", "sign"], encoding: ["base64", "base64url", "hex", "raw"], format: ["base64", "base64url", "hex", "raw"] };
const NOT_SIGNING = /^(x25519|x448|encryption|encrypt|enc|ecdh|hpke|kem|keyagreement)/;      // a member for another kind of key says nothing of this one
const nothing = (v) => v === null || v === undefined || (typeof v === "string" && /^\s*(n\/a|none|null)?\s*$/i.test(v)) || (typeof v === "object" && !Object.keys(v).length);
const flag = (v) => { const s = typeof v === "string" ? v.trim().toLowerCase() : v; return s === true || s === 1 || s === "true" || s === "yes" || s === "1" ? true : s === false || s === 0 || s === "false" || s === "no" || s === "0" ? false : null; };
/** A time in milliseconds, or NaN: an ISO day, an ISO time with its zone, seconds or milliseconds. No other spelling: 01.11.2026 is January somewhere. */
const when = (v) => (typeof v === "number" ? (v > 1e11 ? v : v > 1e8 ? v * 1000 : NaN) : typeof v !== "string" ? NaN : /^\d{4}-\d\d-\d\d$/.test(v) || /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : /^\d{9,13}$/.test(v) ? when(Number(v)) : NaN);
const endOf = (v) => when(v) + (typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? 86400000 - 1 : 0);

/** What one member says of the key it stands beside: OK, UNCLEAR or PUT (aside). page: { url, now }. */
function says(name, v, page) {
  const n = plain(name); if (isKey(name) || NOT_SIGNING.test(n)) return OK; const f = flag(v); const time = when(v);
  if (name === "@context") return (Array.isArray(v) ? v : [v]).every((x) => typeof x === "string" && /^https:\/\/(www\.w3\.org|w3id\.org)\/[A-Za-z0-9/._-]*$/.test(x)) ? OK : UNCLEAR;
  if (holdsAny(v)) return (typeof v === "object" && (LIST.test(n) || DATED.test(name))) || (ASIDE_LIST.test(n) && (Array.isArray(v) || n.endsWith("keys") || (isKey(v) && new RegExp("^(" + BEFORE + ")").test(n)))) ? OK : UNCLEAR;      // a list of other keys speaks of those; "replaced_by": another key speaks of this one
  if (ASIDE.test(n) || ASIDE_LIST.test(n)) {
    if (nothing(v) || f === false) return OK; if (!ASIDE.test(n)) return UNCLEAR; if (Number.isFinite(time)) return time <= page.now ? PUT : OK;
    return (f === true && new RegExp("^(is|was)?(" + DONE + ")$").test(n)) || (n.endsWith("reason") && typeof v === "string") ? PUT : UNCLEAR;
  }
  if (n === "reason") return nothing(v) ? OK : UNCLEAR;
  if (IN_USE.test(n)) return f === true ? OK : f === false ? PUT : UNCLEAR;
  if (STATUS.test(n)) { const s = typeof v === "string" ? v.trim().toLowerCase() : ""; return USED.has(s) ? OK : new RegExp("^(" + DONE + "|" + BEFORE + ")$").test(s) ? PUT : UNCLEAR; }
  if (END.test(n)) return v === null ? OK : !Number.isFinite(time) ? UNCLEAR : endOf(v) < page.now ? PUT : OK;
  if (START.test(n)) return time <= page.now ? OK : UNCLEAR;      // a key that is not in use yet, or a day that cannot be read
  if (Object.hasOwn(FORM, n)) return (Array.isArray(v) ? v : [v]).every((x) => typeof x === "string" && FORM[n].includes(x.toLowerCase())) ? OK : UNCLEAR;
  if (n === "keyurl" || n === "url") return page.url && v === page.url ? OK : UNCLEAR;
  if (n === "domain" || n === "host") { let h = ""; try { h = new URL(page.url).hostname; } catch { /* no address given */ } return typeof v === "string" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && (h === v || h.endsWith("." + v)) ? OK : UNCLEAR; }
  return UNCLEAR;
}

// ---- JSON
const OTHER_CURVE = /x25519|x448|ed448|p-?(256|384|521)|secp|ecdsa|ecdh|(es|rs|ps)(256|384|512)|curve25519|ml-?dsa|ml-?kem|\brsa/i;
const otherCurve = (o) => { const s = ["crv", "curve", "kty", "alg", "algorithm", "type", "key_type", "keyType"].map((n) => o[n]).filter((v) => typeof v === "string").join(" "); return (OTHER_CURVE.test(s) && !/ed25519|eddsa/i.test(s)) || o.use === "enc" || o.crv === "X25519"; };
/** One OK, UNCLEAR or PUT for each place where the key stands. All of them have to be OK, or the page does not name it. */
function json(doc, k, page) {
  const found = []; const stack = [[doc, OK, 0]];
  while (stack.length) {
    const [v, so, d] = stack.pop();
    if (typeof v === "string") { if (holds(v, k)) found.push(Math.max(so, same(v, k) ? OK : line(v, k))); continue; }
    if (!v || typeof v !== "object") continue; if (d >= 200) { if (holdsAny(v)) found.push(UNCLEAR); continue; }
    if (Array.isArray(v)) { for (const x of v) stack.push([x, so, d + 1]); continue; }
    const members = Object.entries(v); const beside = members.filter(([n, x]) => !same(n, k) && !within(x, k));      // the way to the key is judged below
    const here = Math.max(so, worst(beside.map(([n, x]) => says(n, x, page)))); const other = otherCurve(v);
    for (const [name, x] of members) {
      const n = plain(name); if (NOT_SIGNING.test(n) || (other && typeof x === "string")) continue;
      if (holds(name, k)) found.push(!same(name, k) ? UNCLEAR : Math.max(here, x === null || x === true ? OK : x === false ? PUT : typeof x === "string" ? (holdsAny(x) ? OK : says("status", x, page)) : typeof x === "object" && !Array.isArray(x) ? worst(Object.entries(x).filter(([m, y]) => !(typeof y === "string" && holds(y, k))).map(([m, y]) => says(m, y, page))) : UNCLEAR));
      // under a name that is none of ours ("successor", "signed_by") the key is mentioned, whatever the object around it says of another key
      const way = ASIDE_LIST.test(n) ? PUT : isKey(name) || (typeof x === "string" ? KEY.test(n) : LIST.test(n)) || DATED.test(name) ? OK : UNCLEAR;
      stack.push([x, way === UNCLEAR ? UNCLEAR : Math.max(here, way), d + 1]);
    }
  }
  return found.length ? worst(found) : null;
}
/** Does JSON.parse keep every member that is written there? It keeps the last of two with one name, and another reader the first. */
const twice = (text, doc) => {
  let written = 0; for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (m[1]) written++;
  let kept = 0; const stack = [doc]; while (stack.length) { const v = stack.pop(); if (v && typeof v === "object") { if (!Array.isArray(v)) kept += Object.keys(v).length; for (const x of Object.values(v)) stack.push(x); } }
  return written !== kept;
};

// ---- a page that is not JSON: the key alone on a line, "key=...", an OpenSSH line with an address and the words "witness key" after it, or a PEM block
function line(l, k) {
  const m = l.trim().match(/^(?:(?:public_|witness_)?key\s*[=:]\s*|ssh-ed25519\s+)?(\S+)((?:\s+(?:[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|witness|key))*)$/);
  return m && same(m[1], k) ? OK : UNCLEAR;
}
function text(t, k) {
  const pem = t.trim().match(/^-----BEGIN PUBLIC KEY-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END PUBLIC KEY-----$/); if (pem) return same(pem[1].replace(/\s/g, ""), k) ? OK : UNCLEAR;
  return worst(t.split(/\r?\n/).filter((l) => l.trim()).map((l) => (holds(l, k) ? line(l, k) : words43(l).filter(isKey).some((w) => line(l, keyBytes(w)) === OK) ? OK : UNCLEAR)));      // every line of the page, not only the key's own
}
/** Is there a sentence with the key and a word such as "revoked" in it? Then a reading by hand has to be made by changing this file, not by an entry. */
const against = (t, k) => t.split(/\r?\n|(?<=[}\],])/).some((l) => holds(l, k) && new RegExp("\\b(" + DONE + ")\\b", "i").test(l));

export function inAddress(url, k) {
  if (!url) return false; let s = String(url); for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  const b = k.toString("base64"); const mb = (() => { let v = BigInt("0xed01" + k.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; })();
  const plain = [b.slice(0, 43), k.toString("base64url"), Buffer.concat([Buffer.from(SSH + "A".repeat(43), "base64").subarray(0, 19), k]).toString("base64"), mb];
  return plain.some((x) => s.includes(x)) || s.toLowerCase().includes(k.toString("hex"));
}

/** at: the time of the look. byHand: the entry of READ_BY_HAND.json for this document, { names: [key], earlier: [key], until: a day }. An entry that cannot be read counts for nothing. */
export function reads(t, key, { key_url = "", at, byHand } = {}) {
  const k = keyBytes(key); const now = at === undefined ? Date.now() : Date.parse(at); t = String(t).replace(/^\uFEFF/, "");
  if (inAddress(key_url, k)) return "in_address";
  if (!holds(t, k)) return "no";
  let doc; let isJson = true; try { doc = JSON.parse(t); } catch { isJson = false; }
  let r = isJson ? json(doc, k, { url: key_url, now }) : text(t, k); if (r === null) return "no"; if (isJson && r === OK && twice(t, doc)) r = UNCLEAR;
  const hand = (m) => { const list = byHand && typeof byHand === "object" ? byHand[m] : null; return Array.isArray(list) && list.some((x) => same(x, k)); };
  if (r !== PUT && hand("earlier")) return "earlier";
  if (r === UNCLEAR && hand("names") && !against(t, k) && (byHand.until === undefined || endOf(byHand.until) >= now)) return "names";
  return ["names", "unclear", "earlier"][r];
}
export const names = (t, key, opts) => reads(t, key, opts) === "names";
