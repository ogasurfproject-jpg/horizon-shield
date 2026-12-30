// page_says.mjs : what a page says of a key. No I/O.
//
// The first two versions of this reader knew a list of words that put a key aside ("revoked", "retired", ...) and read
// every other page as naming the key. Thirty holes in one day showed that such a list has no end: another member, another
// language, another way to write a date. This one is built the other way round. A page names a key when the reader knows
// every word that stands beside it and none of them puts the key aside. One word it does not know, and the answer is
// "unclear": the bytes are kept, somebody reads them, and the reading is on file in READ_BY_HAND.json under their digest.
//
//   reads(text, key, { key_url, at, byHand }) ->
//     "names"       the page names the key as one in use
//     "earlier"     the page lists the key among those it no longer uses
//     "unclear"     the key is on the page, beside something this reader does not know
//     "in_address"  the key is in the page's own address, so a page that repeats its address would name it
//     "no"          the key is not on the page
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
const KEYLIKE = /[A-Za-z0-9+/_-]{43,}=?/g; const words43 = (s) => String(s).match(/[A-Za-z0-9+/_-]{43,}/g) || [];
const holds = (s, k) => words43(s).some((w) => { const b = raw32(w); return b !== null && b.equals(k); });
const holdsAny = (v, d = 0) => (typeof v === "string" ? words43(v).some((w) => raw32(w) !== null) : v && typeof v === "object" && d < 200 ? Object.entries(v).some(([n, x]) => (!Array.isArray(v) && holdsAny(n)) || holdsAny(x, d + 1)) : false);

// ---- words
const set = (s) => new Set(s.split(" "));
const toks = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const OVER = set("revoked revocation retired retirement expired superseded replaced deprecated inactive disabled deactivated decommissioned withdrawn compromised stolen leaked lost obsolete outdated stale invalid invalidated suspended destroyed archived struckout");
const ASIDE = new Set([...OVER, ...set("previous prev prior earlier old older former formerly supersedes replaces past historical rotated")]);
// the same in Japanese, Chinese, Korean, German, French, Spanish, Portuguese and Italian. A word that is missing here costs nothing but a reading by hand.
const ELSEWHERE = /(失効|失效|無効|无效|廃止|撤回|取り消し|使用停止|停用|撤銷|過期)(?!し?て?い?(ません|ない|なし)|前)|(?<!復)旧|以前の|過去の|期限切れ(?!で?は?(ありません|ない))|もう使って|漏洩|(?<!未)(吊销|撤销)|过期|作废|泄露|폐기|만료|철회|무효|이전 키|취소된|(?<!nicht )(widerrufen|abgelaufen|gesperrt|zurückgezogen|ersetzt)|ungültig|veraltet|ehemalig|früher|(?<!non )révoqué|expirée?|périmé|ancien|précédent|compromis|retirée?|obsolète|remplacée?|(?<!no )revocad[ao]|caducad[ao]|vencid[ao]|expirad[ao]|antigu[ao]|anterior|obsolet[ao]|revogad[ao]|antig[ao]|(?<!non )revocat[ao]|scadut[ao]|precedente|vecchi[ao]|retirad[ao]|reemplazad[ao]|substituíd[ao]|desativad[ao]|ritirat[ao]|sostituit[ao]/iu;
const NOT = set("not non never un isn aren");
const aside = (s) => {
  const t = toks(s); const all = " " + t.join(" ") + " ";
  return ELSEWHERE.test(s) || / (no longer|out of use|do not use|don t use|not (active|current|valid|in use|used)) /.test(all) || t.some((x, i) => ASIDE.has(x) && !NOT.has(t[i - 1] === "been" ? t[i - 2] : t[i - 1]));
};
// Words that say nothing against a key, and words that say it is in use.
const USED = set("active current currently enabled valid live good ok operational trusted verified primary usable effective present now today use uses used using yes true いまの鍵 現在の鍵 使用中 有効 生效 aktiv gültig actif active activa vigente ativa attiva");
const PLAIN = set("a an the our your its this that these those is are be was has have of for to from in on at by with and or as we us you it all one each only any here below above following page file document doc docs data " +
  "key keys public pubkey pub pk witness witnesses signer signers sign signs signed signing signature signatures verify verifies verification verifier ed25519 eddsa ssh openssh rfc jwk jwks pem spki der base64 base64url b64 hex raw x k okp method methods assertion authentication capability invocation delegation multibase multikey " +
  "status state since start day date time utc kid id ids identity identities name names value values key_ops ops sig external record records ledger log agent agents service services server domain host origin type alg algorithm kty crv curve version url uri link href html head body meta title charset utf 8 en lang content " +
  "main primary production organization org company owner operator contact email mail comment note January February March April May June July August September October November December".toLowerCase() +
  " 鍵 公開鍵 公钥 密钥 金鑰 공개키 키 schlüssel öffentlicher clé clés clef clave claves llave chave chaves chiave chiavi");
const plainText = (s) => {                   // does the reader know every word of it
  const rest = String(s).replace(KEYLIKE, " ").replace(/\bhttps?:\/\/[^\s"'<>]+/gi, " ").replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, " ").replace(/\b[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, (h) => (aside(h) ? h : " "));
  const T = toks(rest); return T.every((x, i) => (NOT.has(x) && OVER.has(T[i + 1])) || (OVER.has(x) && NOT.has(T[i - 1])) || PLAIN.has(x) || USED.has(x) || /^\d+(t\d+|z|h|st|nd|rd|th)?$/.test(x));
};

// ---- members
const HOW = set("is was at on date time timestamp ts utc key reason by"); const has = (t, s) => t.some((x) => s.has(x)); const every = (t, s) => t.length > 0 && t.every((x) => s.has(x));
const END = /^(key)?(expires?|expiry|exp|expiration|notafter|notvalidafter|validuntil|validto|validthrough|validtill|enddate|endsat|ends?|until|sunset|lastday|lastused|to)(at|on|date|time)?$/;
const START = /^(key)?(validfrom|notbefore|nbf|activefrom|activatedat|activated|activation|activationdate|startdate|startsat|starts?|begins?|from|effectivefrom|effective)(at|on|date|time)?$/;
const MADE = /^(created|createdat|createdon|creationdate|issued|issuedat|iat|since|added|addedat|published|publishedat|generated|generatedat|updated|updatedat|updatedon|lastupdated|modified|modifiedat|firstseen|date|rotatedat|rotated|lastrotated|lastrotatedat)$/;
const STATUS = set("status state lifecycle phase condition stage event action standing"); const STATUS_WITH = set("key usage use current is the value name code witness of");
const FLAGS = set("active current enabled valid live usable trusted operational good"); const FLAG_WITH = set("is in use key");
// Members that describe the key or its owner: any value will do, unless it puts something aside.
const ABOUT = set("alg algorithm kty crv curve type format encoding size bits length version v schema context fingerprint sha256 sha512 hash thumbprint x5t url uri href link spec docs see source license kid id name label title domain host origin issuer iss operator owner organization organisation org company controller subject sub contact email homepage website issue index kind service services endpoint endpoints alias aka x5c supersedes replaces previous prior");
const ABOUT_WITH = set("key keys public of the at jwks page record records did witness signer agent server service s256 sha 256");
const HOLDER = set("attributes properties metadata meta validity period history events log changes status state lifecycle usage info details lifetime x");
const TEXT = set("note notes description comment comments role purpose remark remarks about text message what this is not info usage use used for key ops readme warning notice signs scope");
const nothing = (v) => v === null || v === undefined || v === "" || (typeof v === "object" && !Object.keys(v).length) || (typeof v === "string" && /^\s*(-|n\/a|none|null|never|not yet)?\s*$/i.test(v));
const flag = (v) => (v === true || v === 1 || /^\s*(true|yes|y|on|1)\s*$/i.test(typeof v === "string" ? v : "") ? true : v === false || v === 0 || /^\s*(false|no|n|off|0)\s*$/i.test(typeof v === "string" ? v : "") ? false : null);
const isUrl = (v) => typeof v === "string" && /^\s*https?:\/\/\S+\s*$/i.test(v);
/** A time in milliseconds, or NaN. An ISO day or time, seconds or milliseconds, an HTTP date. 01.11.2026 is not read: it is January somewhere. */
const when = (v) => (typeof v === "number" ? (v > 1e11 ? v : v > 1e8 ? v * 1000 : NaN) : typeof v !== "string" ? NaN : /^\d{4}-\d\d-\d\d$/.test(v) ? Date.parse(v) : /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v) ? Date.parse(v) : /^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/.test(v) ? Date.parse(v) : /^\d{9,13}$/.test(v) ? when(Number(v)) : NaN);
const endOf = (v) => when(v) + (typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? 86400000 - 1 : 0);

const OK = 0; const UNCLEAR = 1; const PUT = 2; const worst = (a) => a.reduce((x, y) => Math.max(x, y), OK);
const word = (v) => (aside(v) ? PUT : plainText(v) ? OK : UNCLEAR);
/** What one member that holds no key says of the key beside it: OK, UNCLEAR or PUT (aside). */
function says(name, v, now, d = 0) {
  if (nothing(v) || holdsAny(name)) return OK; if (d > 50) return UNCLEAR;      // a member named by a key speaks of that key
  const t = toks(name); const joined = t.join(""); const f = flag(v); const time = when(v); const dated = Number.isFinite(time); const str = typeof v === "string"; const obj = v !== null && typeof v === "object";
  const inside = () => worst(Array.isArray(v) ? v.map((x) => says(name, x, now, d + 1)) : Object.entries(v).map(([n, x]) => (["value", "name", "code"].includes(n) && has(t, STATUS) ? says("status", x, now, d + 1) : says(n, x, now, d + 1))));
  if (holdsAny(v)) return obj && !Array.isArray(v) && has(t, OVER) && Object.keys(v).some((n) => has(toks(n), set("by signer signed signature authority issuer"))) ? PUT : str && aside(v) ? UNCLEAR : OK;      // it speaks of the key it holds; "revocation": { "by": another key } speaks of this one
  if (has(t, NOT) && !aside(name) && !END.test(joined) && !START.test(joined) && !every(t, TEXT)) return f === true && aside(t.filter((x) => !NOT.has(x)).join(" ")) ? OK : UNCLEAR;      // not_revoked: true
  if (MADE.test(joined)) return dated || (str && plainText(v)) ? OK : UNCLEAR;
  if ((has(t, OVER) || aside(name)) && !every(t, new Set([...ABOUT, ...ABOUT_WITH]))) {
    const alone = every(t, new Set([...OVER, ...HOW])) || ELSEWHERE.test(name);      // "revoked", "retired_at", "失効"; not "revocation_endpoint"
    if (f === false || isUrl(v) || (str && /^\s*not\b/i.test(v) && plainText(v))) return OK; if (f === true) return PUT;
    if (dated) return !alone ? UNCLEAR : time <= now ? PUT : OK;
    if (obj && !Array.isArray(v) && alone) { const times = JSON.stringify(v).match(/\d{4}-\d\d-\d\d(T[\d:.]+(Z|[+-]\d\d:\d\d))?/g) || []; return times.length && times.every((x) => when(x) > now) ? OK : PUT; }
    return str && alone ? PUT : UNCLEAR;
  }
  if (END.test(joined)) return dated ? (endOf(v) < now ? PUT : OK) : UNCLEAR;
  if (START.test(joined)) return dated ? (time <= now ? OK : UNCLEAR) : UNCLEAR;      // a key that is not in use yet
  if (t.some((x) => FLAGS.has(x)) || joined === "inuse" || joined === "isinuse") if (t.every((x) => FLAGS.has(x) || FLAG_WITH.has(x))) return f === true ? OK : f === false ? PUT : dated ? (time <= now ? OK : UNCLEAR) : str ? word(v) : UNCLEAR;
  if (has(t, STATUS) && t.every((x) => STATUS.has(x) || STATUS_WITH.has(x))) return obj ? inside() : str ? word(v) : UNCLEAR;
  if (every(t, TEXT)) return obj ? inside() : str ? (plainText(v) && !aside(v) ? OK : UNCLEAR) : UNCLEAR;
  if (has(t, ABOUT) && t.every((x) => ABOUT.has(x) || ABOUT_WITH.has(x))) return obj ? inside() : str && aside(v) && !isUrl(v) && !has(t, set("supersedes replaces previous prior")) ? UNCLEAR : f === null || !has(t, set("previous prior")) ? OK : PUT;
  if (str && /^[\w+/=-]{32,}$/.test(v) && !aside(v) && t.every((x) => PLAIN.has(x) || ["y", "n", "e"].includes(x))) return OK;      // a key of another kind, a signature
  if (every(t, HOLDER) && obj) return inside();
  if (joined === "keyagreement" || (obj && has(t, set("authentication assertion verification capability")) && t.every((x) => PLAIN.has(x)))) return obj ? inside() : OK;      // the other lists of a DID document
  return UNCLEAR;
}

// ---- JSON
const NOT_SIGNING = set("x25519 x448 encryption encrypt enc ecdh hpke kem"); const AFTER = set("successor replacement next new by to with into"); const OTHER_CURVE = /x25519|x448|ed448|p-?(256|384|521)|secp|ecdsa|ecdh|(es|rs|ps)(256|384|512)|curve25519|ml-?dsa|ml-?kem|\brsa/i;
const otherCurve = (o) => { const s = ["crv", "curve", "kty", "alg", "algorithm", "type", "key_type", "keyType"].map((n) => o[n]).filter((v) => typeof v === "string").join(" "); return (OTHER_CURVE.test(s) && !/ed25519|eddsa/i.test(s)) || o.use === "enc" || o.crv === "X25519"; };
/** A member name on the way to the key. */
const wayName = (name) => { const n = String(name); if (holdsAny(n)) return OK; if (aside(n) && !toks(n).includes("current") && !toks(n).includes("active")) return PUT; return has(toks(n), set("next new")) || !plainText(n) ? UNCLEAR : OK; };

function json(doc, k, now) {
  const found = [];      // one OK, UNCLEAR or PUT for each place where the key stands
  const stack = [[doc, OK, 0]];
  while (stack.length) {
    const [v, off, d] = stack.pop();
    if (typeof v === "string") { if (holds(v, k)) { const l = /\s/.test(v.trim()) ? lines(v, k) : OK; found.push(l === PUT && off === OK ? "said" : Math.max(off, l)); } continue; }
    if (!v || typeof v !== "object" || d >= 200) { if (v && typeof v === "object" && holdsAny(v)) found.push(UNCLEAR); continue; }
    if (Array.isArray(v)) { for (const x of v) stack.push([x, off, d + 1]); continue; }
    const members = Object.entries(v); const here = Math.max(off, worst(members.filter(([n, x]) => !holds(n, k) && !(typeof x === "string" && holds(x, k))).map(([n, x]) => says(n, x, now)))); const other = otherCurve(v);
    for (const [name, x] of members) {
      const t = toks(name); if (t.some((w) => NOT_SIGNING.has(w)) || (other && typeof x === "string")) continue;
      if ((aside(name) || here === PUT) && has(t, AFTER) && !holds(name, k)) { if (holdsAny(x)) stack.push([x, UNCLEAR, d + 1]); continue; }      // replaced_by, successor: the key that came after, said beside the old one
      const way = Math.max(here, wayName(name));
      if (holds(name, k)) found.push(Math.max(here, x && typeof x === "object" ? (Array.isArray(x) ? UNCLEAR : worst(Object.entries(x).map(([n, y]) => says(n, y, now)))) : typeof x === "boolean" ? (x ? OK : PUT) : nothing(x) || holdsAny(x) ? OK : says("status", x, now)));
      stack.push([x, way, d + 1]);
    }
  }
  const real = found.filter((x) => x !== "said"); if (!found.length) return null;
  return real.includes(PUT) ? PUT : real.includes(OK) ? OK : real.length ? UNCLEAR : PUT;      // named in one place and mentioned in another: named. Named and put aside: put aside.
}
/** Does JSON.parse keep every member that is written there? It keeps the last of two with one name, and another reader the first. */
const twice = (text, doc) => {
  let written = 0; for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (m[1]) written++;
  let kept = 0; const stack = [doc]; while (stack.length) { const v = stack.pop(); if (v && typeof v === "object") { if (!Array.isArray(v)) kept += Object.keys(v).length; for (const x of Object.values(v)) stack.push(x); } }
  return written !== kept;
};

// ---- a page that is not JSON: an OpenSSH line, a PEM block, HTML, YAML, plain text
/** HTML as lines: a row, a paragraph and a list item on one line, a heading marked with "#", and the attributes that carry meaning kept as words. */
const untag = (text) => (!/<[a-z!][^<>]*>/i.test(text) ? text : text.replace(/<!--([\s\S]*?)-->/g, "\n$1\n").replace(/\r?\n/g, " ").replace(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>/gi, (_, end, tag, attrs) => {
  const T = tag.toLowerCase(); const more = (words43(attrs).length ? attrs : [...attrs.matchAll(/\b(class|style|title|hidden|alt|aria-\w+)\b(\s*=\s*("[^"]*"|'[^']*'|\S+))?/gi)].map((m) => m[0]).join(" ")).replace(/["'=]/g, " ");
  if (/^(del|s|strike)$/.test(T)) return end ? " " : " struckout ";
  return (/^(p|div|tr|li|br|h[1-6]|table|ul|ol|section|article|body|head|html|dl|dt|pre|meta|title|footer|header|main|thead|tbody)$/.test(T) ? "\n" : " ") + (!end && /^h[1-6]$/.test(T) ? "# " : "") + more + (T === "meta" ? "\n" : " ");
}).replace(/<![^<>]*>/g, " "));
function lines(text, k) {
  const L = untag(text).split(/\r?\n|\r/).map((x) => x.trim()); const isKey = (l) => words43(l).some((w) => raw32(w) !== null); const heading = (l) => /^(#+\s|\[\[?|-\s*$|[{}\[\],\s]*$)/.test(l) || /[:：]$/.test(l);
  const found = []; let head = OK;
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; if (!l || /^-----(BEGIN|END) (?!.*(PRIVATE|ENCRYPTED))/.test(l) || /^[{}\[\],\s]*$/.test(l)) continue;
    if (!isKey(l)) { const short = l.length <= 60 && !/[.!?。]$/.test(l); if (aside(l)) head = short ? PUT : Math.max(head, UNCLEAR); else if (!plainText(l)) head = Math.max(head, UNCLEAR); else if (has(toks(l), USED) && short) head = OK; continue; }
    // the lines under a key that speak of it: "status: revoked", up to the next key, an empty line or a heading. A line without ":" or "=" in front of another key belongs to that key.
    const own = []; let j = i + 1;
    for (; j < L.length && !isKey(L[j]) && L[j] && !/^(#+\s|\[)/.test(L[j]); j++) own.push(L[j]);
    const next = L.slice(j).some(isKey); const mine = own.filter((x) => (next ? /[:=]\s*\S/.test(x) && !heading(x) : !/^[{}\[\],\s]*$/.test(x) && !/^-----END/.test(x)));
    if (holds(l, k)) {
      // "revoked, replaced by K": the key after such words is the one that came after
      const at = l.search(new RegExp(words43(l).filter((w) => { const b = raw32(w); return b && b.equals(k); })[0].replace(/[+/]/g, "\\$&"))); const before = l.slice(0, at);
      if (/(replaced|superseded|succeeded) (by|with)|successor|new key|→|->/i.test(before) && holdsAny(before)) { i = j - 1 - (next ? own.length - mine.length : 0); continue; }
      const m = l.match(/(?:expiry-time|valid-before)="?(\d{4})(\d\d)(\d\d)/i); const over = m ? (Date.parse(`${m[1]}-${m[2]}-${m[3]}`) <= lines.now ? PUT : OK) : OK; const text0 = l.replace(KEYLIKE, " ").replace(/(?:expiry-time|valid-before)="?\d+Z?"?/gi, " ");
      found.push(Math.max(head, over, word(text0), worst(mine.map((x) => member(x)))));
    }
  }
  return !found.length ? UNCLEAR : found.includes(PUT) ? PUT : found.includes(OK) ? OK : UNCLEAR;
}
lines.now = 0;
/** A line "name: value" or "name = value", as a member. */
function member(l) { const m = l.replace(/^[-*\s]+/, "").match(/^["']?([^:="']{1,60})["']?\s*[:=]\s*["']?(.*?)["']?,?\s*$/); return m ? says(m[1], m[2], lines.now) : word(l); }

export function inAddress(url, k) {
  if (!url) return false; let s = String(url); for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  const b = k.toString("base64"); const mb = (() => { let v = BigInt("0xed01" + k.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; })();
  const plain = [b.slice(0, 43), k.toString("base64url"), Buffer.concat([Buffer.from(SSH + "A".repeat(43), "base64").subarray(0, 19), k]).toString("base64"), mb];
  return plain.some((x) => s.includes(x)) || s.toLowerCase().includes(k.toString("hex"));
}

/** at: the time of the look, for a key with a last day. byHand: the entry of READ_BY_HAND.json for this document, { names: [key], earlier: [key], until }. */
export function reads(text, key, { key_url = "", at, byHand } = {}) {
  const k = keyBytes(key); const now = at === undefined ? Date.now() : Date.parse(at); text = String(text).replace(/^\uFEFF/, "");
  if (inAddress(key_url, k)) return "in_address";
  if (!holds(text, k)) return "no";
  lines.now = now; let doc; let isJson = true; try { doc = JSON.parse(text); } catch { isJson = false; }
  let r = isJson ? json(doc, k, now) : lines(text, k); if (r === null) return "no"; if (isJson && r === OK && twice(text, doc)) r = UNCLEAR;
  const hand = (m) => ((byHand || {})[m] || []).some((x) => keyBytes(x).equals(k));
  if (r !== PUT && hand("earlier")) return "earlier";
  if (r === UNCLEAR && hand("names") && !(byHand.until && endOf(byHand.until) < now)) return "names";
  return ["names", "unclear", "earlier"][r];
}
export const names = (text, key, opts) => reads(text, key, opts) === "names";
