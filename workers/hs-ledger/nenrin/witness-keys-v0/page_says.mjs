// page_says.mjs : what a page says of a key. No I/O.
//
// Four versions of this reader tried to understand pages: by words that put a key aside, by words that may stand beside a key in use,
// by exact forms nested in each other. Our reviewers found holes in every one, fifty-one of them in one evening. What the witnesses
// really serve is small: one JSON object with one key in it, or one line with the key. So this one knows a page with one key and nothing
// else that it does not know:
//
//   * a JSON object without another inside it: one Ed25519 key, and members whose name and value are both in the tables below
//     ("revoked": false, "valid_until": a day still ahead, "alg": "ed25519", ...);
//   * one line: the key alone, "key=...", or an OpenSSH line without a comment or with the words "witness key";
//   * one PEM block.
//
// Every other page is "unclear", whatever it seems to say: the bytes are kept, somebody reads them, and the reading is on file in
// READ_BY_HAND.json under their digest. That holds in both directions. A page that is not understood does not say that a key is gone.
//
// Nor does the machine try to understand such a page beside the person. The fifth version did: it looked for the key on the page, and for
// words near it, to catch what the person had missed. A key has more spellings than a program knows, and a word more places to stand. Now the
// person says it: which keys the page names, which it has as earlier ones, which were looked for and are not there, and which of the words
// that put a key aside stand on the page. The machine only refuses: a reading that leaves such a word unsaid, one that does not know that an
// end on the page has passed since, and a "not there" for a key that it can see itself.
//
//   reads(text, key, { key_url, at, byHand }) ->
//     "names"       the page names the key as one in use
//     "earlier"     the page has the key as one that is no longer in use: revoked, retired, expired, in one of the exact forms
//     "no"          the page was understood, and it names another key
//     "unclear"     the page is not one of the three above
//     "in_address"  the key is in the page's own address, so a page that repeats its address would name it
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
/** Forty-three letters without a "=" can also be a key in base58, about one such key in seventeen. The other 32 bytes that the word may stand for, or null. */
const other32 = (s) => { if (!/^[1-9A-HJ-NP-Za-km-z]{43}$/.test(s)) return null; const b = b58(s); return b.length > 32 ? null : Buffer.concat([Buffer.alloc(32 - b.length), b]); };
const isKey = (s) => typeof s === "string" && raw32(s.trim()) !== null; const same = (s, k) => { const b = raw32(String(s).trim()); return b !== null && b.equals(k); };
const holds = (s, k) => words43(s).some((w) => { const b = raw32(w.replace(/=$/, "")) || raw32(w); return b !== null && b.equals(k); });

const OK = 0; const UNCLEAR = 1; const PUT = 2;

// ---- the exact names and values
/** A member name without its case and its joints: "retired_at", "retiredAt" and "Retired-At" are one. A name with any other sign in it is none of ours. */
const plain = (name) => (/^[A-Za-z0-9_. -]+$/.test(name) ? name.replace(/[^A-Za-z0-9]/g, "").toLowerCase() : "?");
const DONE = "revoked|retired|disabled|compromised|expired|inactive|superseded|deprecated|withdrawn|suspended|destroyed|deactivated|decommissioned|replaced|archived|lost|stolen|leaked"; const BEFORE = "previous|prev|earlier|old|former|past|prior";
const KEY = /^(k|x|key|value|current|pubkey|ed25519|(current|witness|signing|verification|verify)?(public)?key(ed25519)?(multibase|base64|base64url|b64|hex|pem|ssh)?)$/;
const ASIDE = new RegExp("^(is|was)?(" + DONE + "|revocation|retirement)(at|on|date|time|from|since|reason)?$"); const ASIDE_FLAG = new RegExp("^(is|was)?(" + DONE + ")$"); const ASIDE_LIST = new RegExp("^(" + DONE + "|" + BEFORE + ")(public)?(witness)?(key|keys)?$");
const IN_USE = /^(is)?(active|enabled|current|valid|inuse|live)$/; const STATUS = /^(key)?(status|state|lifecycle|lifecyclestate|lifecyclestatus)$/; const USED = new Set(["active", "current", "enabled", "valid", "live", "in use", "in_use", "in-use"]); const PAST = new RegExp("^(" + DONE + "|" + BEFORE + ")$");
const END = /^(key)?(expires?|expiry|exp|expiration|notafter|validuntil|validto)(at|on|date|time)?$/; const START = /^(key)?(created|issued|since|validfrom|notbefore|nbf|iat|published|updated|activated|activefrom)(at|on|date|time)?$/;
const FORM = { alg: ["ed25519", "eddsa"], algorithm: ["ed25519", "eddsa"], kty: ["okp"], crv: ["ed25519"], curve: ["ed25519"], keytype: ["ed25519"], type: ["ed25519", ...[2018, 2020].map((y) => "ed25519verificationkey" + y), "multikey", "jsonwebkey", "jsonwebkey" + 2020], use: ["sig", "sign", "signing", "witness", "external-witness"], keyuse: ["sig"], keyops: ["verify", "sign"], encoding: ["base64", "base64url", "hex", "raw"], format: ["base64", "base64url", "hex", "raw"] };
const nothing = (v) => v === null || (typeof v === "string" && ["", "n/a", "none", "null"].includes(v.trim().toLowerCase())) || (typeof v === "object" && !Object.keys(v).length);
const flag = (v) => { const s = typeof v === "string" ? v.trim().toLowerCase() : v; return s === true || s === 1 || s === "true" || s === "yes" || s === "1" ? true : s === false || s === 0 || s === "false" || s === "no" || s === "0" ? false : null; };
/** A time in milliseconds, or NaN: an ISO day, an ISO time with its zone, seconds or milliseconds from 2001 on. No other spelling: 01.11.2026 is January somewhere, and ten digits that can be a day with its hour, 2025010100, are no seconds. */
const dayWithHour = (v) => { const [, y, m, d, h] = String(Math.floor(v)).match(/^(\d{4})(\d\d)(\d\d)(\d\d)$/).map(Number); return y >= 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31 && h <= 24; };
const when = (v) => (typeof v === "number" ? (v >= 1e12 && v < 1e13 ? v : v >= 1e9 && v < 1e10 && !dayWithHour(v) ? v * 1000 : NaN) : typeof v !== "string" ? NaN : /^\d{4}-\d\d-\d\d$/.test(v) || /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : /^\d{10}(\d{3})?$/.test(v) ? when(Number(v)) : NaN);
const endOf = (v) => when(v) + (typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? 86400000 - 1 : 0);

/** What one member says of the key it stands beside: OK, UNCLEAR or PUT (aside). page: { url, now }. */
function says(name, v, page) {
  const n = plain(name); const f = flag(v); const time = when(v);
  if (ASIDE.test(n) || ASIDE_LIST.test(n)) return nothing(v) || f === false ? OK : n.endsWith("reason") || !ASIDE.test(n) ? UNCLEAR : Number.isFinite(time) ? (time <= page.now ? PUT : OK) : f === true && ASIDE_FLAG.test(n) ? PUT : UNCLEAR;
  if (n === "reason") return nothing(v) ? OK : UNCLEAR;
  if (IN_USE.test(n)) return f === true ? OK : f === false ? PUT : UNCLEAR;
  if (STATUS.test(n)) { const s = typeof v === "string" ? v.trim().toLowerCase() : ""; return USED.has(s) ? OK : PAST.test(s) ? PUT : UNCLEAR; }
  if (END.test(n)) return v === null ? OK : !Number.isFinite(time) ? UNCLEAR : endOf(v) < page.now ? PUT : OK;
  if (START.test(n)) return time <= page.now ? OK : UNCLEAR;      // a key that is not in use yet, or a day that cannot be read
  if (Object.hasOwn(FORM, n)) return (Array.isArray(v) && v.length ? v : [v]).every((x) => typeof x === "string" && FORM[n].includes(x.toLowerCase())) ? OK : UNCLEAR;
  if (n === "keyurl" || n === "url") return page.url && v === page.url ? OK : UNCLEAR;
  if (n === "domain" || n === "host") { let h = ""; try { h = new URL(page.url).hostname; } catch { /* no address given */ } return typeof v === "string" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && (h === v || h.endsWith("." + v)) ? OK : UNCLEAR; }
  return UNCLEAR;
}

// ---- the three pages it knows. Each gives { key, aside } or null
/** The key that a string is, alone or as an OpenSSH line, or null. Where the word can be read in two ways, .other is the second. */
function keyOf(s) {
  const w = s.trim().split(/\s+/); if (w[0] !== "ssh-ed25519") { const b = w.length === 1 ? raw32(w[0]) : null; if (b) b.other = other32(w[0]); return b; }
  return w.length > 1 && w[1].startsWith(SSH) && ["", "witness", "witness key"].includes(w.slice(2).join(" ")) ? raw32(w[1]) : null;
}
/** One object, one key, written once or in several of its forms. */
function object(doc, page) {
  let key = null; let aside = false;      // a list has the names 0, 1, 2, which are no names of ours
  for (const [name, v] of Object.entries(doc)) {
    const b = KEY.test(plain(name)) && typeof v === "string" ? keyOf(v) : null; if (b) { if (key && !key.equals(b)) return null; key = b; continue; }
    const s = says(name, v, page); if (s === UNCLEAR) return null; if (s === PUT) aside = true;
  }
  return key && { key, aside };
}
function text(t) {
  const l = t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); let key = null;
  if (l.length === 1) { const m = l[0].match(/^(?:public_|witness_)?key[ \t]*[=:]/); key = keyOf(m ? l[0].slice(m[0].length) : l[0]); }
  else if (l[0] === "-----BEGIN PUBLIC KEY-----" && l[l.length - 1] === "-----END PUBLIC KEY-----") { const b = l.slice(1, -1).join(""); key = b.startsWith(SPKI) ? raw32(b) : null; }
  return key && { key, aside: false };
}
/** Does JSON.parse keep every member that is written there? It keeps the last of two with one name, and another reader the first. */
const twice = (text, doc) => {
  let written = 0; for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (m[1]) written++;
  let kept = 0; const stack = [doc]; while (stack.length) { const v = stack.pop(); if (v && typeof v === "object") { if (!Array.isArray(v)) kept += Object.keys(v).length; for (const x of Object.values(v)) stack.push(x); } }
  return written !== kept;
};

// ---- readings by hand
const STEM = /revok|revoc|retir|disabl|compromis|expir|inactiv|supersed|supercede|deprecat|withdr|suspend|destroy|deactivat|decommission|replac|archiv|stolen|leak|obsolet|invalid|rotat|cancel|terminat|sunset|rescind|retract|outdated|untrust|nolonger|rekey/;
const WHOLE = new Set(["lost", "previous", "prev", "earlier", "old", "former", "past", "prior", "dead", "void", "lapsed", "unused", "blocked", "banned", "stale", "legacy", "removed", "deleted", "eol", "expd", "rvkd", "depr"]);
const SAID = [["no longer", /no[\s_-]+longer/], ["do not use", /do(?:n.?t|[\s_-]+not)[\s_-]+use/], ["not in use", /not[\s_-]+in[\s_-]+use/], ["end of life", /end[\s_-]+of[\s_-]+life/], ["rolled over", /rolled[\s_-]+over/]];
/** The letters that a page writes in other ways, as letters: escapes, entities, percent signs, one inside the other. */
function undone(t, fold = (x) => x) {
  const ch = (n) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""); let s = fold(String(t));
  for (let i = 0; i < 3; i++) s = fold(s.replace(/\\u\{([0-9a-fA-F]{1,6})\}|(?:\\|%)u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})|%([0-9a-fA-F]{2})|&#[xX]([0-9a-fA-F]{1,6});?/g, (_, ...h) => ch(parseInt(h.slice(0, 5).find(Boolean), 16))).replace(/&#(\d{1,7});?/g, (_, d) => ch(Number(d))).replace(/\\([0-3][0-7]{2})/g, (_, o) => ch(parseInt(o, 8))).replace(/&amp;/gi, "&").replace(/&(?:shy|zwn?j);|\\[nrt]/gi, (x) => (x[0] === "&" ? "" : "\n")).replace(/&nbsp;/gi, " ").replace(/\\\//g, "/"));
  return s;
}
/** Wide, bold and accented letters are the plain ones, and what is not seen is not there. */
const folded = (s) => s.normalize("NFKD").replace(/[\u0000\p{Default_Ignorable_Code_Point}\p{Cf}\p{M}]/gu, "");
let last = ["", []];
/** The words on a page that may put a key aside, in small letters, each once; and words that mix the Latin letters with ones that only look like them. */
export function asideWords(t) {
  if (last[0] === t) return [...last[1]]; const s = undone(t, folded).toLowerCase(); const out = new Set();
  for (const x of [s, s.replace(/<[^<>]{0,200}>|-[ \t]*\r?\n[ \t]*/g, "")]) {      // a tag, or the end of a line, may stand inside a word
    for (const w of x.match(/[a-z]+/g) || []) if (STEM.test(w) || WHOLE.has(w)) out.add(w);
    for (const w of x.match(/[a-z\u0131\u0370-\u052f]+/g) || []) if (/[a-z]/.test(w) && /[^a-z]/.test(w)) out.add(w);
    for (const [name, re] of SAID) if (re.test(x)) out.add(name);
  }
  last = [t, [...out].sort()]; return [...last[1]];
}
/** What in a JSON page has ended by then: "exp 2025-12-28T00:00:00.000Z", "active false", at any depth and beside whatever key; and a name that is written twice. */
export function ended(t, at = Date.now()) {
  const now = typeof at === "string" ? Date.parse(at) : at; let doc; try { doc = JSON.parse(String(t).replace(/^\uFEFF/, "")); } catch { return []; } const out = new Set(); const stack = [doc];
  while (stack.length) {
    const v = stack.pop(); if (!v || typeof v !== "object") continue; if (Array.isArray(v)) { for (const x of v) stack.push(x); continue; }
    for (const [name, x] of Object.entries(v)) {
      const n = plain(name); const time = END.test(n) ? endOf(x) + 1 : ASIDE.test(n) ? when(x) : NaN;
      if (time <= now) out.add(n + " " + new Date(END.test(n) ? endOf(x) : time).toISOString()); else if (IN_USE.test(n) && flag(x) === false) out.add(n + " false"); stack.push(x);
    }
  }
  if (doc && typeof doc === "object" && twice(t, doc)) out.add("a name twice"); return [...out].sort();
}
/** Is the key on the page in one of the usual spellings, as far as a machine can see? Asked only before it is said that the key is not there. */
function seen(t, k) {
  if (holds(t, k)) return true; const [, , wire, mb] = spellings(k); const u = undone(t); const forms = [k.toString("base64").slice(0, 43), k.toString("base64url"), wire, mb, b58of(k), [...k].join(",")];
  return [t, u].some((x) => { const y = x.replace(/[\s\u0000]/g, ""); return forms.some((f) => x.includes(f) || y.includes(f)) || y.toLowerCase().replace(/[:-]|0x/g, "").includes(k.toString("hex")); });
}
/**
 * What the entry of READ_BY_HAND.json for this document says of the key, or null. The entry holds for the addresses in key_url, and until the end of
 * the day in until where there is one. names, earlier, not_here: keys; a key that is in none of them was not looked for. words: the words of
 * asideWords(), all of them and no other, so that whoever writes "names" has seen them. ended: what ended() finds and is of another key; an end
 * that passes after the reading is not in it, and the page has to be read again. An entry with a part that cannot be read counts for nothing.
 */
function readByHand(t, k, e, page) {
  if (!e || typeof e !== "object" || ![].concat(e.key_url ?? "").includes(page.url) || (e.until !== undefined && !(endOf(e.until) >= page.now))) return null;
  const list = (m) => (e[m] === undefined ? [] : e[m]); if (!["names", "earlier", "not_here"].every((m) => Array.isArray(list(m)) && list(m).every(isKey)) || ![list("words"), list("ended")].every(Array.isArray)) return null;
  const at = ["names", "earlier", "not_here"].filter((m) => list(m).some((x) => same(x, k))); if (at.length !== 1) return null;
  if (at[0] === "names") return JSON.stringify(asideWords(t)) === JSON.stringify([...new Set(list("words"))].sort()) && ended(t, page.now).every((x) => list("ended").includes(x)) ? "names" : null;
  return at[0] === "earlier" ? "earlier" : seen(t, k) ? null : "no";
}

const b58of = (b) => { let v = BigInt("0x" + b.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; };
/** base64, base64url, the word of an OpenSSH line, multibase */
const spellings = (k) => [k.toString("base64").slice(0, 43), k.toString("base64url"), Buffer.concat([Buffer.from(SSH + "A".repeat(43), "base64").subarray(0, 19), k]).toString("base64"), "z" + b58of(Buffer.concat([Buffer.from([0xed, 1]), k]))];
export function inAddress(url, k) {
  if (!url) return false; let s = String(url); for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  const forms = spellings(k);
  return forms.some((x) => s.includes(x)) || s.toLowerCase().includes(k.toString("hex"));
}

/** at: the time of the look. byHand: the entry of READ_BY_HAND.json for this document, see readByHand(). */
export function reads(t, key, { key_url = "", at, byHand } = {}) {
  const k = keyBytes(key); const now = at === undefined ? Date.now() : Date.parse(at); t = String(t).replace(/^\uFEFF/, ""); const page = { url: key_url, now };
  if (inAddress(key_url, k)) return "in_address";
  const person = readByHand(t, k, byHand, page); if (person === "earlier") return "earlier";
  let doc; try { doc = JSON.parse(t); } catch { /* not JSON */ } if (doc === null || typeof doc !== "object") doc = undefined;
  const r = doc === undefined ? text(t) : twice(t, doc) ? null : object(doc, page);
  if (r && r.key.equals(k)) return r.aside ? "earlier" : "names";
  return r && !(r.key.other && r.key.other.equals(k)) ? "no" : person || "unclear";
}
export const names = (t, key, opts) => reads(t, key, opts) === "names";
