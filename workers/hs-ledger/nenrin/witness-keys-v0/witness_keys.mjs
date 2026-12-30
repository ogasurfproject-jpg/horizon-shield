// witness_keys.mjs : a dated record of which key each witness of the ledger served at its own key_url.
//
// Why this exists. A signed record in the ledger names its signer by a page on the signer's own host (key_url), and the
// intake compared the key with that page when the record was filed. The signature can be checked for ever, because the
// record carries the key. The other half, "this host served this key", cannot be asked again once the witness has
// rotated the key, moved, or let the domain go. Records are kept longer than keys. So once a day the page of every
// witness is fetched and kept, and a reader years later can see on which days the host named the key.
//
//   pairsIn(objects, leaveOut)                    -> [{ key_url, key }]     who signed, read from the kept records
//   reads(text, key, { key_url, at })             -> "names" | "earlier" | "in_address" | "no"    what the page says of the key
//   names(text, key)                              -> bool                   does this document name this key as one in use
//   observe({ pairs, fetch, now })                -> { observations, raw }  one run, no I/O but fetch
//   mergeIndex(index, observations)               -> index                  per page and key: the days it was named, and the days it was not
//   indexOfDays(log, pairs)                       -> index                  the same, from the files of a log directory
//   servedKey({ index, key_url, key, at, windowDays }) -> { code, ... }     the reader's question
//
// What a day here establishes: that a fetch of that https URL from a GitHub Actions runner returned these bytes, and that
// they name the key; the OpenTimestamps proof says when the file existed. What it does not: that the runner's network was
// honest beyond TLS, that the key was not stolen, or anything about a day nobody looked. The observer is this project. The
// same file run from somebody else's account is a second observer.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const MAX_BYTES = 65536;
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const SSH = "AAAAC3NzaC1lZDI1NTE5AAAAI"; const SPKI = "MCowBQYDK2VwAyEA";      // how an OpenSSH "ssh-ed25519" line and an RFC 8410 public key begin, in base64
const raw32 = (s) => {                       // the 32 bytes a word stands for, or null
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
const keyBytes = (key) => { const b = raw32(String(key)); if (!b) throw new Error("not an Ed25519 public key: " + String(key).slice(0, 60)); return b; };
const holds = (s, k) => (String(s).match(/[A-Za-z0-9+/_-]{43,}/g) || []).some((w) => { const b = raw32(w); return b !== null && b.equals(k); });

// ---- what a page says of a key
// A host may list a key it no longer uses: "previous", "revoked", a status, a date of retirement. Such a key is not one the
// host names, and it is not one the host never heard of either. It is written down as "earlier".
const OVER = "revoked revocation retired retirement expired superseded replaced deprecated inactive disabled deactivated decommissioned withdrawn compromised stolen leaked lost obsolete outdated stale invalid invalidated suspended destroyed archived".split(" ");
const ASIDE = new Set([...OVER, ..."previous prev prior earlier old older former formerly supersedes replaces past historical rotated".split(" ")]);
const toks = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// the same in Japanese, Chinese, Korean, German, French, Spanish, Portuguese and Italian
const ELSEWHERE = /(失効|失效|無効|无效|廃止|撤回|取り消し)(?!し?て?い?(ません|ない|なし))|旧|以前の|過去の|期限切れ|漏洩|吊销|撤销|过期|作废|泄露|폐기|만료|이전 키|취소된|widerrufen|abgelaufen|ungültig|veraltet|ehemalig|früher|révoqué|expirée?|périmé|ancien|précédent|compromis|revocad[ao]|caducad[ao]|vencid[ao]|expirad[ao]|antigu[ao]|anterior|obsolet[ao]|revogad[ao]|antig[ao]|revocat[ao]|scadut[ao]|precedente|vecchi[ao]/i;
const aside = (s) => { const t = toks(s); return ELSEWHERE.test(s) || / (no longer|out of use|do not use|not (active|current|valid|in use|used)) /.test(" " + t.join(" ") + " ") || t.some((x, i) => ASIDE.has(x) && !["not", "non", "never", "un"].includes(t[i - 1] === "been" ? t[i - 2] : t[i - 1])); };
const FLAG = new Set("at on date time since from timestamp ts utc is was key reason".split(" ")); const STATE = new Set(OVER);
const END = /^(expires?|expiry|exp|expiration|notafter|validuntil|validto|validthrough|enddate|endsat|end|until)(at|on|date|time)?$/;
const OTHER_CURVE = /x25519|x448|ed448|p-?(256|384|521)|secp|ecdsa|ecdh|(es|rs|ps)(256|384|512)|curve25519|ml-?dsa|ml-?kem|\brsa/i;
const NOT_SIGNING = new Set("x25519 x448 encryption encrypt enc ecdh hpke kem".split(" "));

const when = (v) => (typeof v === "number" ? (v > 1e11 ? v : v > 1e8 ? v * 1000 : NaN) : typeof v !== "string" ? NaN : /^\d{4}-\d\d-\d\d$/.test(v) ? Date.parse(v) : /^\d{4}-\d\d-\d\d[T ]/.test(v) ? Date.parse(v) : /^\d{9,13}$/.test(v) ? when(Number(v)) : NaN);
// Does the object say of itself that it is over? Only its own members count: revoked: true, status: "retired", retired_at: a day that has come, not_after: a day that has passed.
function over(o, now) {
  for (const [name, v] of Object.entries(o)) {
    const t = toks(name); if (!t.length) { if (v === true && aside(name)) return true; continue; }
    if (v === true && t.every((x) => ASIDE.has(x) || FLAG.has(x)) && aside(name)) return true;
    if (t.some((x) => STATE.has(x)) && t.every((x) => STATE.has(x) || FLAG.has(x))) {
      const d = when(v); if (Number.isFinite(d)) { if (d <= now) return true; continue; }
      if (typeof v === "string" && !/^\s*(no|none|null|false|never|not .*|n\/a|-|https?:.*)?\s*$/i.test(v) && !/[A-Za-z0-9+/_-]{43,}/.test(v)) return true;
    }
    if (t.every((x) => ["key", "status", "state"].includes(x)) && typeof v === "string" && aside(v)) return true;
    if (v === false && ["active", "current", "enabled", "valid", "in use", "usable"].includes(t.filter((x) => x !== "is").join(" "))) return true;
    if (END.test(t.join(""))) { let d = when(v); if (Number.isFinite(d)) { if (typeof v === "string" && v.length === 10) d += 86400000 - 1; if (d < now) return true; } }
  }
  return false;
}
const strings = (o, names) => names.map((n) => o[n]).filter((v) => typeof v === "string").join(" ");
const otherCurve = (o) => { const s = strings(o, ["crv", "curve", "kty", "alg", "algorithm", "type", "key_type", "keyType"]); return (OTHER_CURVE.test(s) && !/ed25519|eddsa/i.test(s)) || o.use === "enc" || o.crv === "X25519"; };

/** "names", "earlier", "in_address" or "no". at: the time of the look, for a key with a last day. */
export function reads(text, key, { key_url = "", at } = {}) {
  const k = keyBytes(key); const now = at === undefined ? Date.now() : Date.parse(at); text = String(text);
  if (inAddress(key_url, k)) return "in_address";      // a page that only repeats its own address would name it
  if (!holds(text, k)) return "no";
  let use = false; let put = false; let said = false;      // in use; put aside; put aside only in a sentence
  let doc; let json = true; try { doc = JSON.parse(text); } catch { json = false; }
  if (!json) { const l = lines(text, k); use = l.use; put = l.put; }
  else {
    const stack = [[doc, false, 0]];
    while (stack.length) {
      const [v, off, d] = stack.pop();
      if (typeof v === "string") { if (holds(v, k)) { if (off) put = true; else if (/\s/.test(v.trim()) && lines(v, k).put) said = true; else use = true; } }
      else if (v && typeof v === "object" && d < 200) {
        if (Array.isArray(v)) { for (const x of v) stack.push([x, off, d + 1]); continue; }
        const here = off || over(v, now); const other = otherCurve(v);
        for (const [name, x] of Object.entries(v)) {
          const t = toks(name); if (t.some((w) => NOT_SIGNING.has(w)) || (other && typeof x === "string")) continue;
          const a = aside(name) && !t.includes("current") && !t.includes("active"); if (a && ["by", "to", "successor", "next"].some((w) => t.includes(w))) continue;      // replaced_by: the key that came after, said beside the old one
          if (holds(name, k)) { if (here || (x && typeof x === "object" && !Array.isArray(x) && over(x, now)) || (typeof x === "string" && aside(x))) put = true; else use = true; }
          stack.push([x, here || a, d + 1]);
        }
      }
    }
  }
  return put ? "earlier" : use ? "names" : said ? "earlier" : "no";
}
export const names = (text, key, opts) => reads(text, key, opts) === "names";

// A page that is not JSON: an OpenSSH line, a PEM block, HTML, plain text. A key is put aside when its own line says so, or
// the heading above it: a short line without a key, such as "# old keys" or <h2>Revoked</h2>.
function lines(text, k) {
  let head = false; let use = false; let put = false;
  for (const line of text.split(/(<[^<>]*>)|\r?\n|\r/)) {
    const l = (line || "").trim(); if (!l || /^-----(BEGIN|END) /.test(l)) continue;
    if (holds(l, k)) { if (head || aside(l.replace(/[A-Za-z0-9+/_-]{43,}=?/g, " "))) put = true; else use = true; }
    else if (l[0] !== "<" && !/[A-Za-z0-9+/_-]{43,}/.test(l)) head = l.length <= 60 && !/[.!?。]$/.test(l) && aside(l);
  }
  return { use, put };
}
function inAddress(url, k) {
  if (!url) return false; let s = String(url); for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  const b = k.toString("base64"); const mb = (() => { let v = BigInt("0xed01" + k.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; })();
  const plain = [b.slice(0, 43), k.toString("base64url"), Buffer.concat([Buffer.from(SSH + "A".repeat(43), "base64").subarray(0, 19), k]).toString("base64"), mb];
  return plain.some((x) => s.includes(x)) || s.toLowerCase().includes(k.toString("hex"));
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

// What one document says of each key: the members of an observation. earlier and in_address are there only when there is something in them.
function said(text, keys, key_url, at) {
  const by = { names: [], does_not_name: [], earlier: [], in_address: [] };
  for (const k of keys) by[{ names: "names", no: "does_not_name", earlier: "earlier", in_address: "in_address" }[reads(text, k, { key_url, at })]].push(k);
  for (const m of ["earlier", "in_address"]) if (!by[m].length) delete by[m];
  return by;
}

// fetch(url) -> { status, body: Buffer, moved_to? }. A transport failure is a status of 0. Pages are asked atOnce at a time, and
// after budgetMs no further page is asked: a slow host costs its own row and not the day.
export async function observe({ pairs, fetch, now = new Date(), atOnce = 24, budgetMs = 480_000 }) {
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z"); const raw = {}; const urls = [...new Set(pairs.map((p) => p.key_url))]; const observations = urls.map((key_url) => ({ key_url, fetched_at: at }));
  const start = Date.now(); let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++; const row = observations[i]; const key_url = urls[i];
      if (Date.now() - start >= budgetMs) { row.status = 0; row.error = "not_asked"; continue; }
      let r; try { r = await fetch(key_url); } catch { r = { status: 0, body: Buffer.alloc(0) }; }
      row.status = r.status; if (r.moved_to) row.moved_to = r.moved_to;
      if (r.status !== 200) { row.error = r.status ? "status" : "no_answer"; continue; }
      if (r.body.length > MAX_BYTES) { row.error = "too_long"; continue; }
      row.document_sha256 = sha256(r.body); raw[row.document_sha256] = r.body;
      Object.assign(row, said(r.body.toString("utf8"), pairs.filter((p) => p.key_url === key_url).map((p) => p.key), key_url, at));
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, urls.length) }, worker));
  return { observations, raw };
}

/** Two looks of one day in one file: a look that got an answer is not given up for a later one that got none, nor written twice for the same bytes. */
export function sameDay(before, after) {
  const keep = before.filter((o) => !o.error); const has = (o) => keep.some((x) => x.key_url === o.key_url && (o.error || x.document_sha256 === o.document_sha256));
  return [...keep, ...after.filter((o) => !has(o))].sort((a, b) => (a.key_url === b.key_url ? (a.fetched_at < b.fetched_at ? -1 : 1) : a.key_url < b.key_url ? -1 : 1));
}

// ---- the index
// { "<key_url>": { "<key>": { first_seen, last_seen, days, seen, not_named?, earlier? } } }. days = distinct UTC days on which the page
// named the key. seen, not_named and earlier are lists of [from, to], the times of the first and the last look of a run of days
// with no day missing between them; not_named are looks at which the page answered and the key was not on it. Order does not matter.
const DAY = 86400000; const dayOf = (iso) => iso.slice(0, 10); const dayNo = (iso) => Date.parse(dayOf(iso) + "T00:00:00Z") / DAY;
/** Adds the time of a look to a list of runs of days, in place. Also used by ../issuer-keys-v0. */
export function addLook(list, iso) {
  const r = list.find((x) => dayOf(iso) >= dayOf(x[0]) && dayOf(iso) <= dayOf(x[1]));
  if (r) { if (iso < r[0]) r[0] = iso; if (iso > r[1]) r[1] = iso; return; }
  list.push([iso, iso]); list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (let i = list.length - 1; i > 0; i--) if (dayNo(list[i][0]) - dayNo(list[i - 1][1]) === 1) { list[i - 1][1] = list[i][1]; list.splice(i, 1); }
}
const runs = (e) => e.seen || (e.first_seen ? [[e.first_seen + "T00:00:00Z", e.last_seen + "T23:59:59Z"]] : []);
export function mergeIndex(index, observations) {
  const out = JSON.parse(JSON.stringify(index || {}));
  for (const o of observations) for (const [from, to] of [["names", "seen"], ["does_not_name", "not_named"], ["earlier", "earlier"]]) for (const k of o[from] || []) {
    const per = (out[o.key_url] = out[o.key_url] || {}); const e = { ...(per[k] || {}) }; if (runs(e).length) e.seen = runs(e); addLook((e[to] = e[to] || []), o.fetched_at);
    const s = e.seen || []; per[k] = { ...(s.length ? { first_seen: dayOf(s[0][0]), last_seen: dayOf(s[s.length - 1][1]) } : {}), days: s.reduce((n, r) => n + dayNo(r[1]) - dayNo(r[0]) + 1, 0) };
    for (const m of ["seen", "not_named", "earlier"]) if (e[m]) per[k][m] = e[m];
  }
  return out;
}
/** The index, read again from the days of a log. The bytes are read, not the word of the day's file, so a better reader corrects the old days too; a pair that is new today is looked up in the old days. */
export function indexOfDays(log, pairs = []) {
  let index = {}; const dir = path.join(log, "observations"); if (!existsSync(dir)) return index;
  for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()) {
    const rows = JSON.parse(readFileSync(path.join(dir, f), "utf8")).observations.map((o) => {
      if (dayOf(o.fetched_at) !== f.slice(0, 10)) throw new Error(f + " holds a look of another day: " + o.fetched_at);
      const d = o.document_sha256 && path.join(log, "documents", o.document_sha256); if (!d || !/^[0-9a-f]{64}$/.test(o.document_sha256) || !existsSync(d)) return o;
      const b = readFileSync(d); if (sha256(b) !== o.document_sha256) throw new Error("the bytes in documents/" + o.document_sha256 + " are not those of the name");
      const keys = [...new Set([...["names", "does_not_name", "earlier", "in_address"].flatMap((m) => o[m] || []), ...pairs.filter((p) => p.key_url === o.key_url).map((p) => p.key)])];
      return { key_url: o.key_url, fetched_at: o.fetched_at, ...said(b.toString("utf8"), keys, o.key_url, o.fetched_at) };
    });
    index = mergeIndex(index, rows);
  }
  return index;
}

// Did the host name this key around `at`, the time the record was filed?
//   served_then         named at a look before and at a look after, and at no look between was it gone; or nobody has looked since, and the last sight is at most windowDays old
//   changed_around_then named at the look before, gone at the look after: it went in between, and nobody can say on which side of the record
//   served_later        the record is older than the first sight; the host still named the key when it was looked at
//   served_before       the key was gone by then: a look before the record did not find it, or the last sight is more than windowDays old
//   named_as_earlier    no look found it in use; the page lists it among keys it no longer uses
//   never_seen          no look ever found the key at that page
export function servedKey({ index, key_url, key, at, windowDays = 7 }) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(String(at)) || !Number.isFinite(Date.parse(at))) return { ok: false, code: "at_not_a_time" };      // without a zone it would be another time in another place
  if (!Number.isInteger(windowDays) || windowDays < 0) return { ok: false, code: "window_not_a_number_of_days" };
  const t = Date.parse(at); const e = ((index || {})[key_url] || {})[keyBytes(key).toString("base64")]; if (!e) return { ok: false, code: "never_seen" };
  const no = (code) => ({ ok: false, code, ...e }); const seen = runs(e).map((r) => r.map(Date.parse)); if (!seen.length) return no(e.earlier ? "named_as_earlier" : "never_seen");
  // the nearest looks that named it, before and after. Inside a run every day has one, at an hour that is not kept: the day before and the day after are sure.
  const D = Math.floor(t / DAY) * DAY; let s1 = -Infinity; let s2 = Infinity;
  for (const [a, b] of seen) { if (b <= t) s1 = Math.max(s1, b); else if (a > t) s2 = Math.min(s2, a); else { s1 = Math.max(s1, a, D - DAY); s2 = Math.min(s2, b, D + 2 * DAY); } }
  if (s1 === -Infinity) return no("served_later");
  const gone = [...(e.not_named || []), ...(e.earlier || [])].map((r) => r.map(Date.parse)); const goneIn = (x, y) => gone.some(([a, b]) => a <= y && b > x);
  if (goneIn(s1, t)) return no("served_before");
  if (s2 === Infinity && t > (Math.floor(s1 / DAY) + 1) * DAY - 1000 + windowDays * DAY) return no("served_before");
  if (goneIn(t, s2)) return no("changed_around_then");
  return { ok: true, code: "served_then", ...e, ...(s2 !== Infinity && s2 - s1 > (windowDays + 1) * DAY ? { nobody_looked_days: Math.floor((s2 - s1) / DAY) } : {}) };
}
