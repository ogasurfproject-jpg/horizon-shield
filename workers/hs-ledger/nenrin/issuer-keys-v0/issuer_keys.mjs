// issuer_keys.mjs : a dated, outside record of which signing keys an identity provider served, so that a reader of an
// idp-bind-v0 binding can decide whether the JWKS shipped next to it is the issuer's, without fetching it again later.
//
// Why this exists. trusted_identity.mjs (idp-bind-v0) names an issuer and subject as fact only when the JWKS digest is
// one the reader trusts, because anyone can mint a key, sign a token with any `iss`, and ship the matching JWKS beside
// it. A reader checking a binding months later cannot fetch the issuer's keys of that day: issuers rotate keys. And the
// digest of the JWKS bytes is not stable even while the keys are: Google served the same two keys on 2026-10-15 and
// 2026-10-16 with different bytes (sha256 5488d26f... and c863d760...), because the order of keys and members changes
// between fetches. So this records keys, not bytes: each key's RFC 7638 thumbprint, under the issuer whose discovery
// document named the jwks_uri it came from, with the first and last day it was seen. The raw bytes are kept too.
//
//   observe({ issuers, fetch, now })                    -> { observations, raw: {sha256: text} }   one run, no I/O but fetch
//   mergeIndex(index, observations)                     -> index                                   per key: the days it was served, and the days it was not
//   indexOfDays(log)                                    -> index                                   the same, from the files of a log directory
//   checkJwks({ index, issuer, document, at, windowDays }) -> { ok, keys: [...], trust }          the reader's question
//
// What a record here establishes: that on that UTC day, fetching `<issuer>/.well-known/openid-configuration` returned
// a document whose `issuer` is exactly that string and whose `jwks_uri` served keys with these thumbprints. What it does
// not: that the observer's network was not intercepted (TLS was checked by the runtime, nothing more), that a key was
// not compromised, or anything about keys on days nobody fetched. The OpenTimestamps proof next to each day's file says
// when the file existed, not that it is true.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { addLook } from "../witness-keys-v0/witness_keys.mjs";

const enc = new TextEncoder();
export const sha256 = (s) => createHash("sha256").update(typeof s === "string" ? enc.encode(s) : s).digest("hex");
const b64u = (buf) => Buffer.from(buf).toString("base64url");

// RFC 7638: the required members only, in lexicographic order, no whitespace.
const REQUIRED = { RSA: ["e", "kty", "n"], EC: ["crv", "kty", "x", "y"], OKP: ["crv", "kty", "x"] };
export function thumbprint(jwk) {
  const req = jwk && REQUIRED[jwk.kty];
  if (!req) return null;
  const o = {};
  for (const m of req) { if (typeof jwk[m] !== "string" || !jwk[m]) return null; o[m] = jwk[m]; }
  return b64u(createHash("sha256").update(JSON.stringify(o, req)).digest());
}

function keysOf(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return { error: "jwks_not_json" }; }
  if (!doc || !Array.isArray(doc.keys)) return { error: "jwks_without_keys" };
  const keys = [];
  for (const k of doc.keys) {
    const t = thumbprint(k);
    if (t) keys.push({ kid: typeof k.kid === "string" ? k.kid : null, kty: k.kty, alg: typeof k.alg === "string" ? k.alg : null, thumbprint: t });
  }
  keys.sort((a, b) => (a.thumbprint < b.thumbprint ? -1 : a.thumbprint > b.thumbprint ? 1 : 0));
  return { keys, skipped: doc.keys.length - keys.length };
}

// fetch(url) -> { status, text }. Never throws for an HTTP status; a transport failure is a status of 0.
export async function observe({ issuers, fetch, now = new Date() }) {
  const at = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const observations = [], raw = {};
  for (const iss of issuers) {
    const row = { name: iss.name, issuer: iss.issuer, fetched_at: at };
    const durl = iss.issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
    row.discovery_url = durl;
    const d = await fetch(durl);
    row.discovery_status = d.status;
    if (d.status !== 200) { row.error = "discovery_status"; observations.push(row); continue; }
    row.discovery_sha256 = sha256(d.text);
    let disc;
    try { disc = JSON.parse(d.text); } catch { row.error = "discovery_not_json"; observations.push(row); continue; }
    // The discovery document must name the issuer exactly (OpenID Connect Discovery 1.0, section 4.3). A mismatch is
    // recorded, not followed: keys from a document that names another issuer are not that issuer's keys.
    if (disc.issuer !== iss.issuer) { row.error = "discovery_names_another_issuer"; row.discovery_issuer = String(disc.issuer); observations.push(row); continue; }
    if (typeof disc.jwks_uri !== "string" || !disc.jwks_uri.startsWith("https://")) { row.error = "jwks_uri_not_https"; observations.push(row); continue; }
    row.jwks_uri = disc.jwks_uri;
    const j = await fetch(disc.jwks_uri);
    row.jwks_status = j.status;
    if (j.status !== 200) { row.error = "jwks_status"; observations.push(row); continue; }
    row.jwks_sha256 = sha256(j.text);
    const k = keysOf(j.text);
    if (k.error) { row.error = k.error; observations.push(row); continue; }
    row.keys = k.keys;
    if (k.skipped) row.keys_skipped = k.skipped;
    raw[row.jwks_sha256] = j.text;
    observations.push(row);
  }
  return { observations, raw };
}

// index: { "<issuer>": { "<thumbprint>": { kid, kty, alg, first_seen, last_seen, days, seen, not_seen? } } }, days = distinct
// UTC days seen. seen and not_seen are lists of [from, to], the times of the first and the last look of a run of days with
// none missing between them; not_seen are looks at which the issuer answered and the key was not in its JWKS. Looks made
// before a key was first seen are known only when the index is made from all days at once (indexOfDays).
const DAY = 86400000; const dayStart = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
export function mergeIndex(index, observations) {
  const out = JSON.parse(JSON.stringify(index || {}));
  for (const o of observations) if (o.keys) {
    const per = (out[o.issuer] = out[o.issuer] || {});
    for (const k of o.keys) per[k.thumbprint] = per[k.thumbprint] || { kid: k.kid, kty: k.kty, alg: k.alg };
  }
  for (const o of observations) if (o.keys) for (const [t, e] of Object.entries(out[o.issuer])) {
    if (!e.seen && e.first_seen) e.seen = [[e.first_seen + "T00:00:00Z", e.last_seen + "T23:59:59Z"]];
    const m = o.keys.some((k) => k.thumbprint === t) ? "seen" : "not_seen"; addLook((e[m] = e[m] || []), o.fetched_at);
    const { kid, kty, alg, seen = [], not_seen } = e; const last = seen[seen.length - 1];
    out[o.issuer][t] = { kid, kty, alg, ...(last ? { first_seen: seen[0][0].slice(0, 10), last_seen: last[1].slice(0, 10) } : {}), days: seen.reduce((n, r) => n + (dayStart(r[1]) - dayStart(r[0])) / DAY + 1, 0), seen, ...(not_seen ? { not_seen } : {}) };
  }
  return out;
}
/** The index, made from every day of a log. The kept JWKS bytes are read, not the word of the day's file. */
export function indexOfDays(log) {
  const dir = path.join(log, "observations"); if (!existsSync(dir)) return {}; const all = [];
  for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort()) for (const o of JSON.parse(readFileSync(path.join(dir, f), "utf8")).observations) {
    if (!o.keys) continue; if (o.fetched_at.slice(0, 10) !== f.slice(0, 10)) throw new Error(f + " holds a look of another day: " + o.fetched_at);
    const p = path.join(log, "jwks", o.jwks_sha256 + ".json"); if (!/^[0-9a-f]{64}$/.test(o.jwks_sha256) || !existsSync(p)) { all.push(o); continue; }
    const text = readFileSync(p, "utf8"); if (sha256(text) !== o.jwks_sha256) throw new Error("the bytes in jwks/" + o.jwks_sha256 + ".json are not those of the name"); all.push({ ...o, keys: keysOf(text).keys });
  }
  return mergeIndex({}, all);
}
/** Two looks of one day in one file: an issuer that answered is not given up for a later look that got no answer, nor written twice for the same bytes. */
export function sameDay(before, after) {
  const keep = before.filter((o) => o.keys);
  return [...keep, ...after.filter((o) => !keep.some((x) => x.issuer === o.issuer && (!o.keys || x.jwks_sha256 === o.jwks_sha256)))];
}

// The nearest look on each side of t, and whether the key was there. Inside a run every day has a look, at an hour that is
// not kept: the day before and the day after are sure.
function near(e, t) {
  const D = Math.floor(t / DAY) * DAY; let before = null; let after = null;
  for (const [there, list] of [[false, e.not_seen || []], [true, e.seen || [[e.first_seen + "T00:00:00Z", e.last_seen + "T23:59:59Z"]]]]) for (const r of list) {
    const [a, b] = r.map(Date.parse); const x = b <= t ? b : a <= t ? Math.max(a, D - DAY) : null; const y = a > t ? a : b > t ? Math.min(b, D + 2 * DAY) : null;
    if (x !== null && (!before || x > before.at)) before = { at: x, there };
    if (y !== null && (!after || y < after.at)) after = { at: y, there };
  }
  return { before, after };
}
// The reader's question: is every key in this JWKS document one the issuer was serving at `at` (the binding's bound_at)?
// Yes, when the look before `at` or the look after it found the key, not more than windowDays away. A look in between that
// did not find the key ends it: a key that was withdrawn does not vouch for the week after. (Until 2026-12-30 it did, since
// only the first and the last day were kept.) Between a look that found the key and the next one that did not, nobody can
// say on which side `at` lies; that is accepted and shown (changed_around_then). All keys, not only the one that signed:
// trusted_identity trusts a document digest, and a document with one extra key of somebody else's would let that somebody's
// tokens through under the same trust.
export function checkJwks({ index, issuer, document, at, windowDays = 7 }) {
  const per = (index || {})[issuer];
  const k = keysOf(document);
  if (k.error) return { ok: false, code: k.error, keys: [] };
  if (k.skipped) return { ok: false, code: "jwks_has_keys_without_thumbprint", keys: k.keys };
  if (!per) return { ok: false, code: "issuer_never_observed", keys: k.keys };
  const t = Date.parse(at);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(String(at)) || !Number.isFinite(t)) return { ok: false, code: "at_not_a_time", keys: k.keys };      // without a zone it would be another time in another place
  if (!Number.isInteger(windowDays) || windowDays < 0) return { ok: false, code: "window_not_a_number_of_days", keys: k.keys };
  const keys = k.keys.map((x) => {
    const e = per[x.thumbprint];
    if (!e || !e.first_seen) return { ...x, observed: false };
    const { before, after } = near(e, t); const w = windowDays * DAY; const start = (ms) => Math.floor(ms / DAY) * DAY;
    const yes = Boolean((before && before.there && t < start(before.at) + DAY + w) || (after && after.there && t >= start(after.at) - w));
    const gone = Boolean((before && !before.there) || (after && !after.there));
    return { ...x, observed: true, first_seen: e.first_seen, last_seen: e.last_seen, within_window: yes, ...(gone ? (yes ? { changed_around_then: true } : { not_served_then: true }) : {}) };
  });
  const ok = keys.length > 0 && keys.every((x) => x.observed && x.within_window);
  return { ok, code: ok ? "every_key_observed" : keys.some((x) => !x.observed) ? "key_not_observed" : keys.some((x) => x.not_served_then) ? "key_not_served_then" : "observed_outside_window",
           keys, trust: ok ? issuer + "=" + sha256(document) : null };
}

// 2026-12-22. observe.mjs exits 0 when at least one issuer was observed, so a day on which one issuer did not answer
// was green and, before this, stamped like a full day; the scheduled and slot=cron runs then saw the stamp and did
// nothing more that day, so the missing issuer stayed missing. Now a day that is not complete is not stamped (the late
// scheduled run of the same day tries again), one issuer missing is a warning, and the same issuer missing on
// RED_DAYS UTC days running is red. Two, because checkJwks accepts a key seen within windowDays (7) of bound_at, so one
// missing day is covered by the days around it, while a second one running is no longer a passing outage: each day has
// had two runs (the 03:23 dispatch and the late schedule), so four tries failed, and a key that lived only those days
// would be missed.
export const RED_DAYS = 2;

// days: [{ day: "YYYY-MM-DD", observations: [...] }] (the observation files, any order). The last day is today.
// -> { day, complete, missing: [names], streaks: { name: days running }, red: [names] }
export function issuerHealth(days, redDays = RED_DAYS) {
  const byDay = new Map(days.filter((d) => d && typeof d.day === "string" && Array.isArray(d.observations)).map((d) => [d.day, d]));
  const sorted = [...byDay.keys()].sort();
  if (!sorted.length) return { day: null, complete: false, missing: [], streaks: {}, red: [] };
  const today = sorted[sorted.length - 1];
  const failed = (d, name) => d.observations.some((o) => o.name === name && !o.keys);
  const missing = byDay.get(today).observations.filter((o) => !o.keys).map((o) => o.name);
  const streaks = {};
  for (const name of missing) {
    let n = 0, t = Date.parse(today + "T00:00:00Z");
    // calendar days running, back from today; a day with no file ends the count (nothing was recorded that day)
    for (;;) {
      const d = byDay.get(new Date(t).toISOString().slice(0, 10));
      if (!d || !failed(d, name)) break;
      n++; t -= 86400000;
    }
    streaks[name] = n;
  }
  return { day: today, complete: missing.length === 0, missing, streaks, red: missing.filter((n) => streaks[n] >= redDays) };
}
