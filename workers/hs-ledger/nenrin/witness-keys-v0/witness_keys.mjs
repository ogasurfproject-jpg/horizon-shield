// witness_keys.mjs : a dated record of which key each witness of the ledger served at its own key_url.
//
// Why this exists. A signed record in the ledger names its signer by a page on the signer's own host (key_url), and the
// intake compared the key with that page when the record was filed. The signature can be checked for ever, because the
// record carries the key. The other half, "this host served this key", cannot be asked again once the witness has
// rotated the key, moved, or let the domain go. Records are kept longer than keys. So once a day the page of every
// witness is fetched and kept, and a reader years later can see on which days the host named the key.
//
//   pairsIn(objects, leaveOut)                    -> [{ key_url, key }]     who signed, read from the kept records
//   reads(text, key, { key_url, at, byHand })     -> "names" | "earlier" | "unclear" | "in_address" | "no"    what the page says of the key (page_says.mjs)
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
import { keyBytes, names, raw32, reads } from "./page_says.mjs";

export { names, reads };

export const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const MAX_BYTES = 65536;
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

/** Points of small order: a "signature" of such a key holds over any bytes, so nobody signed with it. y is one of 0, 1, -1 or one of two more, in its two spellings and with either sign. */
const P = 2n ** 255n - 19n; const Y8 = 2707385501144840649318225287225658788936804267575313519463743609750303402022n; const SMALL = new Set([0n, 1n, P - 1n, P, P + 1n, Y8, P - Y8]);
export const smallOrder = (key) => { const b = Buffer.from(keyBytes(key)); b[31] &= 0x7f; return SMALL.has(BigInt("0x" + b.reverse().toString("hex"))); };

/** The readings by hand of a directory: { "<sha256 of the document>": { names: [key], earlier: [key], until, why } }. */
export const byHandIn = (dir, problems = []) => { const f = path.join(dir, "READ_BY_HAND.json"); try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) || {} : {}; } catch (e) { problems.push("READ_BY_HAND.json is not JSON, so no reading by hand counts: " + e.message); return {}; } };

// What one document says of each key: the members of an observation. earlier, unclear and in_address are there only when there is something in them.
function said(text, keys, key_url, at, byHand) {
  const by = { names: [], does_not_name: [], earlier: [], unclear: [], in_address: [] };
  for (const k of keys) by[{ names: "names", no: "does_not_name", earlier: "earlier", unclear: "unclear", in_address: "in_address" }[reads(text, k, { key_url, at, byHand })]].push(k);
  for (const m of ["earlier", "unclear", "in_address"]) if (!by[m].length) delete by[m];
  return by;
}
// The host answered that there is no page here: 404, 410, or a move. A refusal (401, 403), trouble (408, 429, 5xx) or silence says nothing of the page.
const noPage = (status) => (status >= 300 && status < 400) || status === 404 || status === 410;

// fetch(url) -> { status, body: Buffer, moved_to? }. A transport failure is a status of 0. Pages are asked atOnce at a time, and
// after budgetMs no further page is asked: a slow host costs its own row and not the day. read = false: the bytes only, no word on what they say.
export async function observe({ pairs, fetch, now = new Date(), atOnce = 24, budgetMs = 480_000, byHand = {}, read = true }) {
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z"); const raw = {}; const urls = [...new Set(pairs.map((p) => p.key_url))]; const observations = urls.map((key_url) => ({ key_url, fetched_at: at }));
  const start = Date.now(); let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++; const row = observations[i]; const key_url = urls[i];
      if (Date.now() - start >= budgetMs) { row.status = 0; row.error = "not_asked"; continue; }
      let r; try { r = await fetch(key_url); } catch { r = { status: 0, body: Buffer.alloc(0) }; }
      row.status = r.status; if (r.moved_to) row.moved_to = r.moved_to; const keys = pairs.filter((p) => p.key_url === key_url).map((p) => p.key);
      if (r.status !== 200) { row.error = r.status ? "status" : "no_answer"; if (noPage(r.status)) row.no_page = keys; continue; }
      if (r.body.length > MAX_BYTES) { row.error = "too_long"; row.unclear = keys; continue; }      // it answered, and what it said was not read
      row.document_sha256 = sha256(r.body); raw[row.document_sha256] = r.body;
      Object.assign(row, read ? said(r.body.toString("utf8"), keys, key_url, at, byHand[row.document_sha256]) : { keys });
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, urls.length) }, worker));
  return { observations, raw };
}

/** Two looks of one day in one file: a look that got an answer is not given up for a later one that got none, nor written twice for the same answer. "No page here" is an answer. */
export function sameDay(before, after) {
  const silent = (o) => o.error && !noPage(o.status) && o.error !== "too_long"; const keep = before.filter((o) => !silent(o)); const has = (o) => keep.some((x) => x.key_url === o.key_url && (silent(o) || (x.status === o.status && x.document_sha256 === o.document_sha256)));
  return [...keep, ...after.filter((o) => !has(o))].sort((a, b) => (a.key_url === b.key_url ? (a.fetched_at < b.fetched_at ? -1 : 1) : a.key_url < b.key_url ? -1 : 1));
}

// ---- the index
// { "<key_url>": { "<key>": { first_seen, last_seen, days, seen, not_named?, earlier?, unclear?, no_page? } } }. days = distinct UTC days on
// which the page named the key. The others are lists of [from, to], the times of the first and the last look of a run of days with no
// day missing between them: seen, the page named the key; not_named, it answered and the key was not on it; earlier, it listed the key as
// one it no longer uses; unclear, somebody has to read it; no_page, the host answered without a page. Order does not matter.
const DAY = 86400000; const dayOf = (iso) => iso.slice(0, 10); const dayNo = (iso) => Date.parse(dayOf(iso) + "T00:00:00Z") / DAY;
/** Adds the time of a look to a list of runs of days, in place. Also used by ../issuer-keys-v0. */
export function addLook(list, iso) {
  const r = list.find((x) => dayOf(iso) >= dayOf(x[0]) && dayOf(iso) <= dayOf(x[1]));
  if (r) { if (iso < r[0]) r[0] = iso; if (iso > r[1]) r[1] = iso; return; }
  list.push([iso, iso]); list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (let i = list.length - 1; i > 0; i--) if (dayNo(list[i][0]) - dayNo(list[i - 1][1]) === 1) { list[i - 1][1] = list[i][1]; list.splice(i, 1); }
}
const KINDS = [["names", "seen"], ["does_not_name", "not_named"], ["earlier", "earlier"], ["unclear", "unclear"], ["no_page", "no_page"]];
// an entry of the first form kept the days and not the hours: the first sight is somewhere in the first day, the last somewhere in the last
const runs = (e) => e.seen || (e.first_seen ? [[e.first_seen + "T23:59:59Z", e.last_seen === e.first_seen ? e.last_seen + "T23:59:59Z" : e.last_seen + "T00:00:00Z"]] : []);
export function mergeIndex(index, observations) {
  const out = JSON.parse(JSON.stringify(index || {}));
  for (const o of observations) for (const [from, to] of KINDS) for (const k of o[from] || []) {
    const per = (out[o.key_url] = out[o.key_url] || {}); const e = { ...(per[k] || {}) }; if (runs(e).length) e.seen = runs(e); addLook((e[to] = e[to] || []), o.fetched_at);
    const s = e.seen || []; per[k] = { ...(s.length ? { first_seen: dayOf(s[0][0]), last_seen: dayOf(s[s.length - 1][1]) } : {}), days: s.reduce((n, r) => n + dayNo(r[1]) - dayNo(r[0]) + 1, 0) };
    for (const [, m] of KINDS) if (e[m]) per[k][m] = e[m];
  }
  return out;
}
/**
 * The index, read again from the days of a log. The bytes are read, not the word of the day's file, so a better reader corrects the old days
 * too; a pair that is new today is looked up in the old days. A row whose bytes are missing or changed is not believed: its keys are
 * "unclear" for that look, and problems says why. A day's file that cannot be read makes every key "unclear" for that whole day. One
 * spoilt file does not stop the others.
 */
export function indexOfDays(log, pairs = [], { problems = [], byHand = byHandIn(path.dirname(path.resolve(log)), problems) } = {}) {
  let index = {}; const dir = path.join(log, "observations"); if (!existsSync(dir)) return index; const spoiltDays = []; const files = readdirSync(dir);
  for (const f of files.filter((x) => /^\d{4}-\d\d-\d\d\.json\.ots$/.test(x) && !files.includes(x.slice(0, -4)))) { problems.push(f.slice(0, -4) + " is gone, and its stamp is there"); spoiltDays.push(f.slice(0, 10)); }
  for (const f of files.filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()) {
    let looks; try {
      looks = JSON.parse(readFileSync(path.join(dir, f), "utf8")).observations;
      for (const o of looks) { if (!okUrl(o.key_url) || !Number.isFinite(Date.parse(o.fetched_at))) throw new Error("a look without its page or its time"); if (dayOf(o.fetched_at) !== f.slice(0, 10)) throw new Error("a look of another day: " + o.fetched_at); }
    } catch (e) { problems.push(f + " cannot be read: " + e.message); spoiltDays.push(f.slice(0, 10)); continue; }
    const rows = looks.map((o) => {
      const written = ["names", "does_not_name", "earlier", "unclear", "in_address", "no_page", "keys"].flatMap((m) => (o[m] === undefined ? [] : [].concat(o[m]))); const good = written.filter((k) => typeof k === "string" && raw32(k));
      const keys = [...new Set([...good, ...pairs.filter((p) => p.key_url === o.key_url).map((p) => p.key)])]; const row = { key_url: o.key_url, fetched_at: o.fetched_at };
      if (o.error || o.status !== 200) return noPage(o.status) ? { ...row, no_page: keys } : o.error === "too_long" ? { ...row, unclear: keys } : row;
      const spoilt = (why) => { problems.push(f + ", " + o.key_url + ": " + why); return { ...row, unclear: keys }; }; const h = String(o.document_sha256); const d = path.join(log, "documents", h);
      if (good.length !== written.length) return spoilt("a key in it is not a key"); if (!/^[0-9a-f]{64}$/.test(h)) return spoilt("document_sha256 is not a sha256 in small letters"); if (!existsSync(d)) return spoilt("documents/" + h + " is not there");
      const b = readFileSync(d); if (sha256(b) !== h) return spoilt("the bytes in documents/" + h + " are not those of the name");
      return { ...row, ...said(b.toString("utf8"), keys, o.key_url, o.fetched_at, byHand[h]) };
    });
    index = mergeIndex(index, rows);
  }
  const all = [...Object.entries(index).flatMap(([key_url, ks]) => Object.keys(ks).map((key) => ({ key_url, key }))), ...pairs];
  for (const d of spoiltDays) for (const time of ["T00:00:00Z", "T23:59:59Z"]) index = mergeIndex(index, all.map((p) => ({ key_url: p.key_url, fetched_at: d + time, unclear: [p.key] })));
  return index;
}

// Did the host name this key around `at`, the time the record was filed?
//   served_then         named at a look before and at a look after, and at no look between was it gone; or nobody has looked since, and the last sight is at most windowDays old
//   changed_around_then named at the look before, gone at the look after: it went in between, and nobody can say on which side of the record
//   no_page_then        at a look before or after it, with no sight in between, the host answered without a page (404, 410, a move)
//   page_to_be_read     at such a look the key stood beside something the reader does not know: the bytes are kept, somebody has to read them
//   served_later        the record is older than the first sight; the host still named the key when it was looked at
//   served_before       the key was gone by then: the last look before the record did not find it, or found it more than windowDays before and nobody has looked since
//   named_as_earlier    no look found it in use; the page lists it among keys it no longer uses
//   never_seen          no look ever found the key at that page
export function servedKey({ index, key_url, key, at, windowDays = 7 }) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(String(at)) || !Number.isFinite(Date.parse(at))) return { ok: false, code: "at_not_a_time" };      // without a zone it would be another time in another place
  if (!Number.isInteger(windowDays) || windowDays < 0) return { ok: false, code: "window_not_a_number_of_days" };
  const t = Date.parse(at); const e = ((index || {})[key_url] || {})[keyBytes(key).toString("base64")]; if (!e) return { ok: false, code: "never_seen" };
  const no = (code) => ({ ok: false, code, ...e }); const seen = runs(e).map((r) => r.map(Date.parse)); if (!seen.length) return no(e.earlier ? "named_as_earlier" : e.unclear ? "page_to_be_read" : "never_seen");
  // the nearest looks that named it, before and after. Inside a run every day has one, at an hour that is not kept: the day before and the day after are sure.
  const D = Math.floor(t / DAY) * DAY; let s1 = -Infinity; let s2 = Infinity;
  for (const [a, b] of seen) { if (b <= t) s1 = Math.max(s1, b); else if (a > t) s2 = Math.min(s2, a); else { s1 = Math.max(s1, a, D - DAY); s2 = Math.min(s2, b, D + 2 * DAY); } }
  const among = (list) => (x, y) => list.some(([a, b]) => a <= y && b > x); const of = (...m) => m.flatMap((x) => e[x] || []).map((r) => r.map(Date.parse)); const unread = among(of("unclear"));
  if (s1 === -Infinity) return no(unread(-Infinity, t) ? "page_to_be_read" : "served_later");
  const gone = of("not_named", "earlier"); const goneIn = among(gone); const without = among(of("no_page"));
  if (goneIn(s1, t)) return no("served_before");
  const gap = (to) => (to - s1 > (windowDays + 1) * DAY ? { nobody_looked_days: Math.floor((to - s1) / DAY) } : {});
  if (goneIn(t, s2)) return { ...no("changed_around_then"), ...gap(Math.min(...gone.filter(([, b]) => b > t).map(([a]) => Math.max(a, t)))) };
  if (without(s1, s2)) return no("no_page_then"); if (unread(s1, s2)) return no("page_to_be_read");
  if (s2 === Infinity && t > (Math.floor(s1 / DAY) + 1) * DAY - 1000 + windowDays * DAY) return no("served_before");
  return { ok: true, code: "served_then", ...e, ...(s2 !== Infinity ? gap(s2) : {}) };
}
