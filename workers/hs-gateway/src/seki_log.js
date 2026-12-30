// seki_log.js (hs-gateway): the coverage log in front of the SEKI door (2026-12, hs-coverage-log-v1).
//
// Why. Until now the only records of a guarded store's /report were the door's own signed decisions. The answers the
// gateway gives before the door is asked (402 insufficient_tickets, 400 content_mismatch, 413 body_too_long and the rest)
// left no record at all, and nothing said which requests a set of records covers. So the absence of a decision could not be
// read from them (probityai/agent-evidence-vectors#995, the day 2026-12-02).
//
// What is written, in the Durable Object SekiLogDO (SQLite storage), one chain per store and UTC day:
//   - a "declaration" line first in every store's day (and again when the code that writes the log changes during the day):
//     the store, the path, the UTC day, the promise below, the code that writes the log (the sha256 of each source file and
//     the deploy's version), what the log does not establish, and the last earlier day of the store that has lines;
//   - a "request" line for every request to POST /report that reached the guarded branch (the store token accepted, the store
//     one a SEKI door guards), written before the door is asked: the store, the service asked for, the sha256 and length of
//     the body as the gateway read it, or the declared length when the body was over the cap and not read;
//   - a "door" line when the door was asked, written before anything is spent: the status, decision and record hashes the
//     gateway received, or the gateway's own error when the door was not bound, did not answer or does not hold the store;
//   - an "answer" line for every answer the gateway gave to such a request, written before the answer is returned: the
//     status, the error code, the sha256 and length of the body, the tickets spent, and need and balance for a 402.
// When a line cannot be written, the gateway answers 503 log_unavailable and admits nothing: at the request line the door is
// not asked; at the door line nothing is spent and the door's answer is not passed on; at the answer line the tickets spent
// are refunded and the answer is not returned. The 503 itself is not in the log.
//
// Every line names the line before it in the same store and day (prev_record_sha256; the first names 64 zeros), and
// record_sha256 is the sha256 of the MUSUBI canonical bytes (src/seki.js canonical) of the line without record_sha256.
// The record_sha256 of the last line of a day is the day's head. A day is closed when the UTC day is over: no line can be
// written into it afterwards, since every line is written into the day of the instant it is written. The heads of closed
// days go on the public ledger (an operator's step, outside this file).
//
// The names of the fields are in one place, SHAPE below. To follow a shape someone else gives for a coverage declaration,
// change SHAPE and nothing else: every line, every answer of the readers and checkDay() read their names from it.
//
// Reading (public, no key): GET /seki/log, GET /seki/log/head?store=&day=, GET /seki/log/lines?store=&day=&after=&limit=.
// The bytes of requests and answers are not kept, only their sha256 and length.
import { canonical, SEKI_STORES, sekiOpen, OPEN_LIMITS } from "./seki.js";
import { SEKI_LOG_CODE } from "./seki_log_code.js";

// ---------------------------------------------------------------- the shape (the one place the names live)
export const SHAPE = Object.freeze({
  schema_name: "hs-coverage-log-v1",
  fields: Object.freeze({
    schema: "schema", store: "store", day: "utc_day", n: "n", kind: "kind", at: "at",
    prev: "prev_record_sha256", record: "record_sha256",
    // declaration
    path: "path", range: "range", from: "from", until: "until", scope: "scope", promise: "promise", coverage: "coverage",
    effective_from: "effective_from", code: "code", files: "files", deploy: "deploy", version_id: "version_id",
    version_tag: "version_tag", version_timestamp: "version_timestamp", build_sha256: "build_sha256",
    prev_day: "previous_day_with_lines", head: "head", records: "records", does_not_establish: "does_not_establish",
    reason: "reason",
    // request
    store_as_named: "store_as_named", service: "service", body_read: "body_read", body_sha256: "body_sha256",
    body_length: "body_length", declared_length: "declared_length",
    // door
    request_record: "request_record_sha256", door_status: "door_status", decision: "decision",
    admission_sha256: "admission_sha256", door_record_sha256: "door_record_sha256", error: "error",
    // answer
    status: "status", content_type: "content_type", need: "need", balance: "balance", tickets_spent: "tickets_spent",
    // the readers
    closed: "closed", first_at: "first_at", last_at: "last_at", declaration_sha256: "declaration_sha256",
    started_at: "started_at", stores: "stores", days: "days", lines: "lines", next: "next", routes: "routes",
    fields: "fields",
  }),
});
const F = SHAPE.fields;

export const LOG_PATH = "/report";
export const ZERO = "0".repeat(64);
export const PAGE_MAX = 1000;
export const STATUS_DAYS = 62;

export const SCOPE = "requests to POST /report?store=<store> for a store a SEKI door guards (src/seki.js SEKI_STORES) whose store token the gateway accepted; the guarded branch of hs-gateway starts there";
export const PROMISE = "Every request to POST /report for this store that reached the guarded branch of hs-gateway in this range is in this log as a request line, written before the SEKI door is asked, and every answer the gateway gave to such a request, 402, 400 and 413 included, is in this log as an answer line, written before the answer was returned. When a line cannot be written, the gateway answers 503 log_unavailable and admits nothing: the door is not asked or its answer is not used, and nothing is spent.";
// Decided 2026-12-16 (the log's owner): the first three items are promised in #995 and stay as they are.
export const DOES_NOT_ESTABLISH = Object.freeze([
  "independence: the agent, the gateway and the door are run by the same company; this log is the operator's own account and the observer is not independent",
  "that a day was not rewritten before its head was closed: the log's owner keeps this storage and can rewrite a day until its head is closed and put on the public ledger; once the head is on the ledger and anchored in Bitcoin, a rewrite no longer matches it",
  "requests that fell before the guarded branch: no store, a store token not accepted (401), a call through MCP, or a request that never reached the gateway",
  "the 503 log_unavailable answers themselves: they are given when a line cannot be written, so they are not in the log; a request line without an answer line is a request answered 503 log_unavailable, or one during which the gateway stopped",
  "the bytes of the requests and answers: only their sha256 and length are kept",
  "what the door decided beyond what the gateway received from it: the door's own signed record is the door's account",
  "anything for a day before effective_from: the log may hold lines for such a day, but nothing is promised for it",
]);
// 2026-12-29: the open store takes no store token and its agent is anybody, so three sentences of its declaration are its own.
export const OPEN_SCOPE = "requests to POST /report?store=<store> for the open store (src/seki.js SEKI_OPEN_STORES), which takes no store token: anyone may be the agent; the guarded branch of hs-gateway starts after the day's count (at most " + OPEN_LIMITS.calls_a_day + " calls a UTC day, " + OPEN_LIMITS.calls_a_day_from_one_address + " from one address)";
export const OPEN_DOES_NOT_ESTABLISH = Object.freeze([
  "independence of the operator: the gateway and the door are run by the same company; the agent is whoever calls, and holds the door's signed record and the gateway's signed answer, which names the line its request was written in",
  DOES_NOT_ESTABLISH[1],
  "requests that fell before the guarded branch: a call over the day's count or over one address's count (429, signed), a call through MCP, or a request that never reached the gateway",
  "who called: the contractor's key of this store's contract is made from a public label, so anyone can sign under it, and no address is kept; a caller who wants to show later that a call was its own puts its own signature, or something only it knows, into the body",
  ...DOES_NOT_ESTABLISH.slice(3),
]);
const scopeOf = (store) => (sekiOpen(store) ? OPEN_SCOPE : SCOPE);
const limitsOf = (store) => (sekiOpen(store) ? OPEN_DOES_NOT_ESTABLISH : DOES_NOT_ESTABLISH).slice();
// Decided 2026-12-16: the log applies from the first UTC day after it was published (started), never before.
export const EFFECTIVE_RULE = "effective_from is the UTC day after started_at, the instant the log was first read or written after its deploy; days before it are not covered";

const STORE_RE = /^[A-Za-z0-9._-]{1,40}$/;
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();

// ---------------------------------------------------------------- sha256, synchronous (inside transactionSync nothing awaits)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
export function sha256hexSync(input) {
  const msg = typeof input === "string" ? enc.encode(input) : input;
  const len = msg.length, total = ((len + 9 + 63) >> 6) << 6;
  const b = new Uint8Array(total);
  b.set(msg); b[len] = 0x80;
  const bits = len * 8;
  b[total - 4] = (bits >>> 24) & 0xff; b[total - 3] = (bits >>> 16) & 0xff; b[total - 2] = (bits >>> 8) & 0xff; b[total - 1] = bits & 0xff;
  b[total - 5] = Math.floor(len / 0x20000000) & 0xff;
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7], bb = h[1];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h).map((x) => x.toString(16).padStart(8, "0")).join("");
}

// ---------------------------------------------------------------- lines
// A line is built with the internal keys of SHAPE.fields and named here; a key not in SHAPE throws, so no name is written
// that SHAPE does not hold. The paths under "files" and the names under "fields" are values, not names.
export function named(o) {
  if (Array.isArray(o)) return o.map(named);
  if (o === null || typeof o !== "object") return o;
  const out = {};
  for (const k of Object.keys(o)) {
    if (!Object.prototype.hasOwnProperty.call(F, k)) throw new Error("seki_log: the key " + k + " is not in SHAPE");
    out[F[k]] = k === "files" || k === "fields" ? o[k] : named(o[k]);
  }
  return out;
}
export const lineSha = (line) => sha256hexSync(canonical(line));
export const nextDay = (day) => new Date(Date.parse(day + "T00:00:00.000Z") + 86400000).toISOString().slice(0, 10);
const dayOf = (iso) => iso.slice(0, 10);
const nowIso = () => new Date(Date.now()).toISOString();

// What a field may hold: printable ASCII strings of at most 200 characters, integers, booleans, null. The worker sends only
// these; anything else is refused, so a line never carries what the readers could not print as it is.
function clean(v) {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") { if (!Number.isSafeInteger(v)) throw new Error("seki_log: not an integer"); return v; }
  if (typeof v === "string") { if (v.length > 200 || !/^[\x20-\x7e]*$/.test(v)) throw new Error("seki_log: not printable ASCII of at most 200"); return v; }
  throw new Error("seki_log: a field holds " + typeof v);
}
const ALLOWED = {
  request: ["store_as_named", "service", "body_read", "body_sha256", "body_length", "declared_length"],
  door: ["request_record", "door_status", "decision", "admission_sha256", "door_record_sha256", "error"],
  answer: ["request_record", "status", "error", "content_type", "body_sha256", "body_length", "need", "balance", "tickets_spent", "admission_sha256"],
};
function cleanFields(kind, fields) {
  const keys = ALLOWED[kind];
  if (!keys) throw new Error("seki_log: no such kind");
  const out = {};
  for (const k of keys) out[k] = Object.prototype.hasOwnProperty.call(fields || {}, k) ? clean(fields[k]) : null;
  for (const k of Object.keys(fields || {})) if (keys.indexOf(k) < 0) throw new Error("seki_log: the field " + k + " is not one of " + kind);
  return out;
}
function cleanCode(code) {
  const files = {};
  const src = code && code.files;
  if (!src || typeof src !== "object") throw new Error("seki_log: the code has no files");
  for (const p of Object.keys(src).sort()) {
    if (!/^src\/[A-Za-z0-9._-]{1,64}$/.test(p) || !HEX64.test(src[p])) throw new Error("seki_log: a file of the code is not a path and a sha256");
    files[p] = src[p];
  }
  if (!files["src/seki_log.js"] || !files["src/index.js"]) throw new Error("seki_log: the code does not name src/seki_log.js and src/index.js");
  const d = code.deploy;
  const deploy = d && typeof d === "object" ? { version_id: clean(d.version_id ?? null), version_tag: clean(d.version_tag ?? null), version_timestamp: clean(d.version_timestamp ?? null) } : null;
  const build_sha256 = code.build_sha256 == null ? null : (HEX64.test(code.build_sha256) ? code.build_sha256 : (() => { throw new Error("seki_log: build_sha256"); })());
  return { files, deploy, build_sha256 };
}

// ---------------------------------------------------------------- storage
export function createTables(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS sl_line (seq INTEGER PRIMARY KEY, store TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, rec TEXT NOT NULL, record_sha256 TEXT NOT NULL)");
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS sl_line_day ON sl_line (store, day, n)");
  sql.exec("CREATE TABLE IF NOT EXISTS sl_head (store TEXT NOT NULL, day TEXT NOT NULL, head TEXT NOT NULL, records INTEGER NOT NULL, declaration_sha256 TEXT NOT NULL, code_key TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, PRIMARY KEY (store, day))");
  sql.exec("CREATE TABLE IF NOT EXISTS sl_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql.exec("CREATE TABLE IF NOT EXISTS sl_open (store TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY (store, day))");
}
function startedAt(sql, at) {
  const r = sql.exec("SELECT v FROM sl_meta WHERE k = 'started_at'").toArray();
  if (r.length) return r[0].v;
  if (!at) return null;
  sql.exec("INSERT INTO sl_meta (k, v) VALUES ('started_at', ?)", at);
  return at;
}
function coverageOf(day, effective) { return effective && day >= effective ? "declared" : "not_declared_before_effective_from"; }

function appendRaw(sql, store, day, kind, body, at, h) {
  const n = h ? Number(h.records) + 1 : 1;
  const prev = h ? h.head : ZERO;
  const rec = named({ schema: SHAPE.schema_name, store, day, n, kind, at, ...body, prev });
  const rs = lineSha(rec);
  sql.exec("INSERT INTO sl_line (store, day, n, kind, rec, record_sha256) VALUES (?, ?, ?, ?, ?, ?)", store, day, n, kind, canonical(rec), rs);
  return { rec, rs, n };
}

// One line (and the day's declaration before it when the day has none, or when the code changed). Synchronous; the caller
// runs it inside transactionSync, so the lines of a day never interleave and a failure leaves nothing.
export function writeLine(sql, { store, kind, fields, code }) {
  if (!STORE_RE.test(String(store)) || SEKI_STORES.indexOf(store) < 0) throw new Error("seki_log: not a guarded store");
  const body = cleanFields(kind, fields);
  const c = cleanCode(code);
  const codeKey = sha256hexSync(canonical(c));
  const at = nowIso();
  const day = dayOf(at);
  const started = startedAt(sql, at);
  const effective = nextDay(dayOf(started));
  const hr = sql.exec("SELECT head, records, declaration_sha256, code_key, first_at FROM sl_head WHERE store = ? AND day = ?", store, day).toArray();
  let h = hr.length ? hr[0] : null;
  let declSha = h ? h.declaration_sha256 : null;
  const first = h ? h.first_at : at;
  if (!h || h.code_key !== codeKey) {
    const pd = sql.exec("SELECT day, head, records FROM sl_head WHERE store = ? AND day < ? ORDER BY day DESC LIMIT 1", store, day).toArray();
    const decl = {
      path: LOG_PATH, range: { from: day + "T00:00:00.000Z", until: nextDay(day) + "T00:00:00.000Z" }, scope: scopeOf(store), promise: PROMISE,
      coverage: coverageOf(day, effective), effective_from: effective, started_at: started, code: c,
      prev_day: pd.length ? { day: pd[0].day, head: pd[0].head, records: Number(pd[0].records) } : null,
      does_not_establish: limitsOf(store), reason: h ? "code_changed" : "first_line_of_day",
    };
    const d = appendRaw(sql, store, day, "declaration", decl, at, h);
    if (!declSha) declSha = d.rs;
    h = { head: d.rs, records: d.n };
  }
  const l = appendRaw(sql, store, day, kind, body, at, h);
  sql.exec("INSERT INTO sl_head (store, day, head, records, declaration_sha256, code_key, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (store, day) DO UPDATE SET head = excluded.head, records = excluded.records, code_key = excluded.code_key, last_at = excluded.last_at",
    store, day, l.rs, l.n, declSha, codeKey, first, at);
  return { ...l.rec, [F.record]: l.rs };
}

export function readHead(sql, store, day, now = Date.now()) {
  const started = startedAt(sql, null);
  const effective = started ? nextDay(dayOf(started)) : null;
  const r = sql.exec("SELECT head, records, declaration_sha256, first_at, last_at FROM sl_head WHERE store = ? AND day = ?", store, day).toArray();
  const h = r.length ? r[0] : null;
  return named({
    schema: SHAPE.schema_name, store, day, path: LOG_PATH, range: { from: day + "T00:00:00.000Z", until: nextDay(day) + "T00:00:00.000Z" },
    closed: now >= Date.parse(nextDay(day) + "T00:00:00.000Z"), records: h ? Number(h.records) : 0, head: h ? h.head : null,
    declaration_sha256: h ? h.declaration_sha256 : null, first_at: h ? h.first_at : null, last_at: h ? h.last_at : null,
    started_at: started, effective_from: effective, coverage: coverageOf(day, effective),
  });
}

export function readLines(sql, store, day, { after = 0, limit = PAGE_MAX } = {}) {
  const lim = Math.max(1, Math.min(PAGE_MAX, limit | 0));
  const rows = sql.exec("SELECT n, rec, record_sha256 FROM sl_line WHERE store = ? AND day = ? AND n > ? ORDER BY n LIMIT ?", store, day, after | 0, lim + 1).toArray();
  const more = rows.length > lim;
  const page = rows.slice(0, lim);
  return named({ schema: SHAPE.schema_name, store, day, lines: page.map((r) => canonical({ ...JSON.parse(r.rec), [F.record]: r.record_sha256 })), next: more ? Number(page[page.length - 1].n) : null });
}

export function readStatus(sql, now = Date.now()) {
  const started = startedAt(sql, new Date(now).toISOString());
  const rows = sql.exec("SELECT store, day, head, records FROM sl_head ORDER BY day DESC, store LIMIT ?", STATUS_DAYS * SEKI_STORES.length).toArray();
  // the rows keep the internal keys; sekiLogRead names them once, with the rest of the answer
  return { started, effective: nextDay(dayOf(started)), days: rows.map((r) => ({ store: r.store, day: r.day, records: Number(r.records), head: r.head })) };
}

// Where every guarded store's log stood at one moment: the last line of each store's day, for this UTC day and the one before.
// The open store's answers carry it, so what an outside caller holds, signed by the gateway, also fixes the lines written
// until then at the stores that caller cannot call. Whoever changes one of them later has to change every line after it, and
// the line the caller holds is no longer there.
export function readHeads(sql, day) {
  const before = new Date(Date.parse(day + "T00:00:00.000Z") - 86400000).toISOString().slice(0, 10);
  return sql.exec("SELECT store, day, head, records FROM sl_head WHERE day >= ? AND day <= ? ORDER BY day, store", before, day).toArray()
    .map((r) => ({ store: r.store, utc_day: r.day, n: Number(r.records), record_sha256: r.head }));
}

// One IPv4 address, or the first 64 bits of an IPv6 address (one network usually has all the rest to itself).
export function addressKey(address) {
  const a = String(address || "none").toLowerCase().slice(0, 64);
  if (a.indexOf(":") < 0) return a;
  const [head, tail] = a.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill("0"), t);
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

// The open store's count of a UTC day, taken before the guarded branch. byAddress is the object's memory for one day
// ({ day, n: Map }), so an address is never written anywhere, and a restart of the object forgets it; the day's count is in
// the storage. Returns { ok: true } and counts the call, or { ok: false, error, limit } and counts nothing.
export function openRoom(sql, byAddress, store, address, now = Date.now()) {
  if (!sekiOpen(store)) throw new Error("seki_log: not the open store");
  const day = new Date(now).toISOString().slice(0, 10);
  if (byAddress.day !== day) { byAddress.day = day; byAddress.n = new Map(); }
  const a = addressKey(address);
  const mine = byAddress.n.get(a) || 0;
  if (mine >= OPEN_LIMITS.calls_a_day_from_one_address) return { ok: false, error: "open_store_address_full", limit: OPEN_LIMITS.calls_a_day_from_one_address };
  const r = sql.exec("SELECT calls FROM sl_open WHERE store = ? AND day = ?", store, day).toArray();
  const n = r.length ? Number(r[0].calls) : 0;
  if (n >= OPEN_LIMITS.calls_a_day) return { ok: false, error: "open_store_day_full", limit: OPEN_LIMITS.calls_a_day };
  sql.exec("INSERT INTO sl_open (store, day, calls) VALUES (?, ?, 1) ON CONFLICT (store, day) DO UPDATE SET calls = calls + 1", store, day);
  sql.exec("DELETE FROM sl_open WHERE day < ?", day);
  byAddress.n.set(a, mine + 1);
  return { ok: true };
}

// A reader's check of one store's day, its lines in order: each line is canonical text, hashes to its record_sha256 and names
// the line before it. Returns the head, or throws naming the first line that does not hold. For a day read in pages, pass
// each page with the record_sha256 of the last line of the page before.
export function checkDay(lines, prev = ZERO) {
  lines.forEach((line, i) => {
    const r = JSON.parse(line);
    const { [F.record]: rs, ...rest } = r;
    if (canonical(r) !== line) throw new Error("line " + (i + 1) + ": not canonical text");
    if (lineSha(rest) !== rs) throw new Error("line " + (i + 1) + ": record_sha256 is not the sha256 of the line");
    if (rest[F.prev] !== prev) throw new Error("line " + (i + 1) + ": prev_record_sha256 is not the line before");
    prev = rs;
  });
  return prev;
}

// ---------------------------------------------------------------- the Durable Object
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json" } });
export class SekiLogDO {
  constructor(state) {
    this.storage = state.storage;
    this.byAddress = { day: null, n: new Map() };   // the open store's count from one address, in memory only
    createTables(this.storage.sql);
  }
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/line") {
        const b = await request.json();
        const out = this.storage.transactionSync(() => {
          const line = writeLine(this.storage.sql, b);
          return b.kind === "request" && sekiOpen(b.store) ? { line, heads: readHeads(this.storage.sql, line[F.day]) } : { line };
        });
        return J({ ok: true, ...out });
      }
      if (request.method === "POST" && url.pathname === "/open") {
        const b = await request.json();
        return J({ ok: true, room: this.storage.transactionSync(() => openRoom(this.storage.sql, this.byAddress, b.store, b.address)) });
      }
      const store = url.searchParams.get("store") || "", day = url.searchParams.get("day") || "";
      if (url.pathname === "/status") return J({ ok: true, ...this.storage.transactionSync(() => readStatus(this.storage.sql)) });
      if (url.pathname === "/head") return J({ ok: true, head: readHead(this.storage.sql, store, day) });
      if (url.pathname === "/lines") return J({ ok: true, page: readLines(this.storage.sql, store, day, { after: Number(url.searchParams.get("after")) || 0, limit: Number(url.searchParams.get("limit")) || PAGE_MAX }) });
      return J({ ok: false, error: "not_found" }, 404);
    } catch (e) {
      return J({ ok: false, error: "log_error", detail: String(e && e.message || e) }, 500);
    }
  }
}

// ---------------------------------------------------------------- the worker's side
// The code that writes the log: the sha256 of each source file (src/seki_log_code.js, checked by test/seki_log.test.mjs
// against the files) and the deploy's version (the version_metadata binding CF_VERSION_METADATA), and the bundle's sha256
// when the worker is built as a bundle.
export function sekiLogCode(env, build) {
  const m = env && env.CF_VERSION_METADATA;
  return {
    files: SEKI_LOG_CODE,
    deploy: m && typeof m === "object" ? { version_id: typeof m.id === "string" ? m.id : null, version_tag: typeof m.tag === "string" && m.tag ? m.tag.slice(0, 200) : null, version_timestamp: typeof m.timestamp === "string" ? m.timestamp : null } : null,
    build_sha256: build && typeof build.bundle_sha256 === "string" ? build.bundle_sha256 : null,
  };
}
async function doFetch(env, path, init) {
  if (!env || !env.SEKI_LOG_DO || typeof env.SEKI_LOG_DO.idFromName !== "function") return null;
  try {
    const r = await env.SEKI_LOG_DO.get(env.SEKI_LOG_DO.idFromName("v1")).fetch("https://seki-log.internal" + path, init);
    const j = await r.json();
    return r.status === 200 && j && j.ok === true ? j : null;
  } catch (e) {
    return null;
  }
}
async function writeOne(env, st, kind, fields) {
  const j = await doFetch(env, "/line", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store: st.store, kind, fields, code: st.code }) });
  if (j && Array.isArray(j.heads)) st.heads = j.heads;   // the open store's request line only
  return j && j.line && HEX64.test(j.line[F.record]) ? j.line : null;
}
const plain = (s, re) => (typeof s === "string" && re.test(s) ? s : null);
const SERVICE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const ERROR_RE = /^[a-z0-9_]{1,64}$/;
const int = (v) => (Number.isSafeInteger(v) ? v : null);

export const LOG_UNAVAILABLE = Object.freeze({ ok: false, error: "log_unavailable", spent: 0,
  why: "every request and answer of this guarded store's /report is written to the coverage log first (GET /seki/log); the log could not be written, so the door was not asked or its answer was not used, and nothing was spent" });

// The request line. store: the store as the call named it (the branch is entered only for a guarded store); cap: what
// readBodyCapped gave ({ ok, text } or { ok: false, bytes }, or null when the read failed). Returns the state the other
// calls take, with ok false when the line could not be written (then answer 503 LOG_UNAVAILABLE and ask nobody).
export async function sekiLogRequest(env, { store, ledgerStore, service, cap, build }) {
  const st = { ok: false, dead: false, store: ledgerStore, code: sekiLogCode(env, build), request_record: null, spent: null };
  const fields = {
    store_as_named: store === ledgerStore ? null : String(store).slice(0, 200).replace(/[^\x20-\x7e]/g, "?"),
    service: plain(service, SERVICE_RE), body_read: !!(cap && cap.ok),
    body_sha256: cap && cap.ok ? sha256hexSync(cap.text) : null, body_length: cap && cap.ok ? enc.encode(cap.text).length : null,
    declared_length: cap && !cap.ok && Number.isSafeInteger(cap.bytes) ? cap.bytes : null,
  };
  const line = await writeOne(env, st, "request", fields);
  if (!line) { st.dead = true; return st; }
  st.ok = true;
  st.request_record = line[F.record];
  st.day = line[F.day];
  return st;
}

// The open store's count, before the guarded branch: { ok: true }, { ok: false, error, limit }, or null when the log's object
// did not answer (then answer 503 LOG_UNAVAILABLE).
export async function sekiLogOpen(env, store, address) {
  const j = await doFetch(env, "/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ store, address: address || null }) });
  return j && j.room && typeof j.room.ok === "boolean" ? j.room : null;
}

// The door line, after sekiAsk and before anything is spent. false: the line could not be written (answer 503).
export async function sekiLogDoor(env, st, rseki) {
  if (!st || !st.ok) return false;
  const b = rseki && rseki.body && typeof rseki.body === "object" ? rseki.body : {};
  const line = await writeOne(env, st, "door", {
    request_record: st.request_record,
    door_status: rseki && rseki.ok ? 200 : int(rseki && rseki.status),
    decision: plain(rseki && rseki.decision, /^(admit|escalate|refuse)$/),
    admission_sha256: plain(rseki && rseki.admission_sha256, HEX64), door_record_sha256: plain(rseki && rseki.record_sha256, HEX64),
    error: rseki && rseki.by_gateway === true || (rseki && !rseki.ok && !rseki.decision) ? plain(b.error, ERROR_RE) : null,
  });
  if (!line) { st.ok = false; st.dead = true; return false; }
  return true;
}

// The answer line, before the answer is returned. The answer's body is read once and given back as the same bytes with the
// same status and headers. When the line cannot be written, refundFn (tickets spent for this call) runs and unavailable()
// is returned instead.
export async function sekiLogAnswer(env, st, resp, refundFn, unavailable) {
  if (!st || st.dead) return resp;
  const buf = new Uint8Array(await resp.arrayBuffer());
  const ct = resp.headers.get("Content-Type") || "";
  let body = null;
  if (/json/i.test(ct) && buf.length <= 65536) { try { body = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { body = null; } }
  const ok = body && typeof body === "object";
  const spentH = Number(resp.headers.get("X-Tickets-Spent"));
  const line = await writeOne(env, st, "answer", {
    request_record: st.request_record, status: resp.status, error: ok ? plain(body.error, ERROR_RE) : null,
    content_type: plain(ct.slice(0, 100), /^[\x20-\x7e]*$/), body_sha256: sha256hexSync(buf), body_length: buf.length,
    need: ok && body.error === "insufficient_tickets" ? int(body.need) : null, balance: ok && body.error === "insufficient_tickets" ? int(body.balance) : null,
    tickets_spent: Number.isSafeInteger(spentH) && spentH > 0 ? spentH : 0,
    admission_sha256: plain(resp.headers.get("X-Seki-Admission-Sha256"), HEX64),
  });
  if (!line) {
    st.dead = true;
    if (typeof refundFn === "function" && st.spent) { try { await refundFn(st.spent); } catch (e) { /* the answer is 503 either way */ } }
    return unavailable(LOG_UNAVAILABLE);
  }
  return new Response(buf, { status: resp.status, headers: resp.headers });
}

// GET /seki/log, /seki/log/head, /seki/log/lines. null when the path is not one of them.
export async function sekiLogRead(env, url, cors, build) {
  const p = url.pathname;
  if (p !== "/seki/log" && p !== "/seki/log/head" && p !== "/seki/log/lines") return null;
  const H = { "Content-Type": "application/json", "Cache-Control": "no-store", ...(cors || {}) };
  const out = (o, s) => new Response(JSON.stringify(o, null, 2), { status: s || 200, headers: H });
  if (p === "/seki/log") {
    const j = await doFetch(env, "/status", { method: "GET" });
    if (!j) return out(LOG_UNAVAILABLE, 503);
    return out(named({
      schema: SHAPE.schema_name, path: LOG_PATH, stores: SEKI_STORES.slice(), scope: SCOPE, promise: PROMISE,
      does_not_establish: DOES_NOT_ESTABLISH.slice(), started_at: j.started, effective_from: j.effective,
      code: sekiLogCode(env, build), days: j.days,
      routes: ["GET /seki/log/head?store=<store>&day=<YYYY-MM-DD>", "GET /seki/log/lines?store=<store>&day=<YYYY-MM-DD>&after=<n>&limit=<at most 1000>"],
      fields: SHAPE.fields,
    }));
  }
  const store = url.searchParams.get("store") || "", day = url.searchParams.get("day") || "";
  if (SEKI_STORES.indexOf(store) < 0 || !DAY_RE.test(day) || Number.isNaN(Date.parse(day + "T00:00:00Z")) || new Date(Date.parse(day + "T00:00:00Z")).toISOString().slice(0, 10) !== day) {
    return out({ ok: false, error: "bad_store_or_day", stores: SEKI_STORES }, 400);
  }
  if (p === "/seki/log/head") {
    const j = await doFetch(env, "/head?store=" + encodeURIComponent(store) + "&day=" + day, { method: "GET" });
    return j ? out(j.head) : out(LOG_UNAVAILABLE, 503);
  }
  const after = Math.max(0, Math.floor(Number(url.searchParams.get("after")) || 0));
  const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(Number(url.searchParams.get("limit")) || PAGE_MAX)));
  const j = await doFetch(env, "/lines?store=" + encodeURIComponent(store) + "&day=" + day + "&after=" + after + "&limit=" + limit, { method: "GET" });
  return j ? out(j.page) : out(LOG_UNAVAILABLE, 503);
}
