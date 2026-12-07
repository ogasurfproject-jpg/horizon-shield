// pregate_log.js: the gateway's own copy of the receipts it gives before the gate (src/pregate.js), one Merkle tree a
// day, the day's root signed and anchored on the NENRIN ledger (2026-12-08).
//
// src/pregate.js puts a receipt on every answer /report gives before the gate, but only the caller holds it: the gateway
// kept no copy, so it could not show how many such answers it gave on a day, and a holder could not show that its receipt
// is among them. This module keeps that copy.
//
//   - A receipt to a call whose store token checked is a leaf. Leaf hash = sha256(0x00 || the receipt's canonical bytes),
//     as RFC 6962 hashes a leaf. Leaves are kept in the order the log received them, under the UTC day the log received
//     them. Only the leaf hash is kept, never the receipt.
//   - An answer to a call with no store or a bad store token (store_required, invalid_store_token) is only counted, so a
//     caller who holds no token cannot fill the log. Past PREGATE_LOG_DAY_CAP leaves in one day, receipts are only
//     counted too (over_cap).
//   - After a day ends, the day is closed (cron, 02:50 UTC, src/index.js scheduled): its count and its Merkle tree hash (RFC 6962,
//     the empty tree is sha256 of no bytes) are frozen in a day record, signed with the gateway's key (src/pregate.js)
//     and appended to the NENRIN ledger. A day before the log was opened is never closed.
//   - GET /pregate/day/<YYYY-MM-DD>: the day record when closed (with its bytes, signature and ledger entry), else what
//     the open day holds so far. GET /pregate/day/<YYYY-MM-DD>/leaves: the leaf hashes in order. GET
//     /pregate/proof/<leaf hash>: the audit path of one leaf to its closed day's root (RFC 9162, 2.1.3).
//
// What is not served: the receipts. A receipt carries sha256 of the store id, and the stores are few, so a receipt would
// tell who was refused, and when. A leaf hash tells nothing without the receipt: the receipt binds its time to the
// millisecond. The holder of a receipt computes its leaf hash and asks for the proof.
//
// What a closed day shows: that the gateway committed, before the block that anchors its ledger entry, to exactly these
// leaves for that day, and to these counts. It does not show that the log received every answer the gateway gave: a
// receipt whose write failed is not among the leaves, and its holder can show the receipt (src/pregate.js) but not its
// inclusion. It does not show that any refusal was right.
//
// Not merged or deployed before 2027-01-11 JST (with src/pregate.js).

import { canonical } from "./seki.js";
import { b64url, unb64url, pregateKey } from "./pregate.js";

export var PREGATE_DAY_SCHEMA = "hs-gateway-pregate-day-v0";
export var PREGATE_PROOF_SCHEMA = "hs-gateway-pregate-proof-v0";
export var PREGATE_LOG_DAY_CAP = 5000;
export var PREGATE_LOG_COUNTED = ["store_required", "invalid_store_token"];
export var PREGATE_LOG_ANCHOR_WORK = "gateway-pregate-day";
// the ledger the gateway already appends its receipts to (src/adapter.js LEDGER_URL), reached through LEDGER_SVC
export var PREGATE_LOG_LEDGER_URL = "https://hs-ledger.oga-surf-project.workers.dev";
var LEAF_RULE = "sha256(0x00 || the canonical bytes of the receipt in X-HS-Pregate-Receipt)";
var TREE_RULE = "RFC 6962 Merkle tree hash over the leaf hashes in the order the log received them; no leaves: sha256 of no bytes";

var enc = new TextEncoder();
var ZERO = new Uint8Array([0]), ONE = new Uint8Array([1]);

function hex(u8) { return Array.from(u8).map(function (b) { return b.toString(16).padStart(2, "0"); }).join(""); }
function unhex(s) { var out = new Uint8Array(s.length / 2); for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16); return out; }
function isHex64(s) { return typeof s === "string" && /^[0-9a-f]{64}$/.test(s); }
export function isDay(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function dayOf(date) { return new Date(date).toISOString().slice(0, 10); }
function dayBefore(day, n) { return new Date(Date.parse(day + "T00:00:00Z") - n * 86400000).toISOString().slice(0, 10); }
async function sha(u8) { return new Uint8Array(await crypto.subtle.digest("SHA-256", u8)); }
function cat() {
  var len = 0, i;
  for (i = 0; i < arguments.length; i++) len += arguments[i].length;
  var out = new Uint8Array(len), at = 0;
  for (i = 0; i < arguments.length; i++) { out.set(arguments[i], at); at += arguments[i].length; }
  return out;
}

// ---- RFC 6962 / RFC 9162 ----
export async function leafHashOf(bytes) { return sha(cat(ZERO, bytes)); }
async function nodeHash(l, r) { return sha(cat(ONE, l, r)); }
function split(n) { var k = 1; while (k * 2 < n) k *= 2; return k; }   // the largest power of two below n (n >= 2)
// The levels of the tree: levels[0] are the leaf hashes, levels[j][i] the hash of the perfect subtree of 2^j leaves
// that starts at leaf i * 2^j. Every hash the tree needs is one of these, or is made from O(log n) of them (rangeHash),
// so a day's tree is hashed once (n - 1 node hashes) and every proof after that is read from it.
export async function treeLevels(leaves) {
  var levels = [leaves.slice()];
  while (levels[levels.length - 1].length > 1) {
    var below = levels[levels.length - 1], up = [];
    for (var i = 0; i + 1 < below.length; i += 2) up.push(await nodeHash(below[i], below[i + 1]));
    levels.push(up);
  }
  return levels;
}
// MTH(D[a : a + m]) for the ranges the RFC 6962 recursion meets (a is a multiple of the largest power of two <= m)
async function rangeHash(levels, a, m) {
  if ((m & (m - 1)) === 0) { var j = Math.log2(m); return levels[j][a / m]; }
  var k = split(m);
  return nodeHash(levels[Math.log2(k)][a / k], await rangeHash(levels, a + k, m - k));
}
async function rootOf(levels, n) { return n === 0 ? sha(new Uint8Array(0)) : rangeHash(levels, 0, n); }
async function pathOf(levels, a, size, m) {
  if (size <= 1) return [];
  var k = split(size);
  if (m < k) return (await pathOf(levels, a, k, m)).concat([await rangeHash(levels, a + k, size - k)]);
  return (await pathOf(levels, a + k, size - k, m - k)).concat([await rangeHash(levels, a, k)]);
}
// MTH over leaf hashes (Uint8Array(32) each)
export async function treeHash(leaves) { return rootOf(await treeLevels(leaves), leaves.length); }
// PATH(m, D[n]) over leaf hashes
export async function auditPath(m, leaves) { return pathOf(await treeLevels(leaves), 0, leaves.length, m); }
// RFC 9162 2.1.3.2: does path take leaf (at index, in a tree of size) to root?
export async function verifyInclusion(leaf, index, size, path, root) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return false;
  var fn = index, sn = size - 1, r = leaf;
  for (var i = 0; i < path.length; i++) {
    var p = path[i];
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) {
      r = await nodeHash(p, r);
      if ((fn & 1) === 0) { while ((fn & 1) === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2); } }
    } else {
      r = await nodeHash(r, p);
    }
    fn = Math.floor(fn / 2); sn = Math.floor(sn / 2);
  }
  if (sn !== 0 || r.length !== root.length) return false;
  for (var j = 0; j < r.length; j++) if (r[j] !== root[j]) return false;
  return true;
}

// ---- the Durable Object that holds the log ----
// leaves(seq, day, leaf)   one row a logged receipt; leaf is the leaf hash in hex, unique
// counted(day, why, n)     answers counted and not logged: store_required, invalid_store_token, over_cap
// days(day, record, signature, kid, anchor)   a closed day: the canonical bytes of its record, the signature over them,
//                                              the ledger's answer to its anchor (JSON), or null while not anchored
// meta(k, v)               opened_at: when this log was opened (ISO); no day before its date is ever closed
export class PregateLogDO {
  constructor(state, env) {
    this.env = env;
    this.trees = new Map();   // a closed day's tree levels, kept while this object lives (a day closes once)
    this.sql = state.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS leaves (seq INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, leaf TEXT NOT NULL UNIQUE)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS leaves_by_day ON leaves (day, seq)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS counted (day TEXT NOT NULL, why TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, why))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, record TEXT NOT NULL, signature TEXT, kid TEXT, anchor TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    if (this.sql.exec("SELECT v FROM meta WHERE k = 'opened_at'").toArray().length === 0) {
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('opened_at', ?)", new Date().toISOString());
    }
  }
  _openedAt() { return this.sql.exec("SELECT v FROM meta WHERE k = 'opened_at'").toArray()[0].v; }
  _count(day, why) {
    this.sql.exec("INSERT INTO counted (day, why, n) VALUES (?, ?, 1) ON CONFLICT (day, why) DO UPDATE SET n = n + 1", day, why);
  }
  _counts(day) {
    var out = {};
    PREGATE_LOG_COUNTED.concat(["over_cap"]).forEach(function (w) { out[w] = 0; });
    this.sql.exec("SELECT why, n FROM counted WHERE day = ?", day).toArray().forEach(function (r) { out[r.why] = Number(r.n); });
    return out;
  }
  _leaves(day) { return this.sql.exec("SELECT leaf FROM leaves WHERE day = ? ORDER BY seq", day).toArray().map(function (r) { return r.leaf; }); }
  _closed(day) { var r = this.sql.exec("SELECT day, record, signature, kid, anchor FROM days WHERE day = ?", day).toArray(); return r.length ? r[0] : null; }
  _dayAnswer(row) {
    return { schema: PREGATE_DAY_SCHEMA, closed: true, record: JSON.parse(row.record), record_b64: b64url(enc.encode(row.record)),
      signature_b64: row.signature || null, kid: row.kid || null, anchor: row.anchor ? JSON.parse(row.anchor) : null };
  }

  // a leaf (the gateway computed it from the receipt) or a count; the day is the log's own UTC day
  append(body) {
    var day = dayOf(Date.now());
    if (body && typeof body.why === "string" && PREGATE_LOG_COUNTED.indexOf(body.why) >= 0) { this._count(day, body.why); return { ok: true, day: day, counted: body.why }; }
    if (!body || !isHex64(body.leaf)) return { ok: false, error: "bad_leaf" };
    var n = Number(this.sql.exec("SELECT COUNT(*) AS c FROM leaves WHERE day = ?", day).toArray()[0].c);
    if (n >= PREGATE_LOG_DAY_CAP) { this._count(day, "over_cap"); return { ok: true, day: day, counted: "over_cap" }; }
    var before = this.sql.exec("SELECT seq FROM leaves WHERE leaf = ?", body.leaf).toArray();
    if (before.length) return { ok: true, day: day, duplicate: true, seq: Number(before[0].seq) };
    this.sql.exec("INSERT INTO leaves (day, leaf) VALUES (?, ?)", day, body.leaf);
    return { ok: true, day: day, seq: Number(this.sql.exec("SELECT seq FROM leaves WHERE leaf = ?", body.leaf).toArray()[0].seq) };
  }

  day(day) {
    var row = this._closed(day);
    if (row) return this._dayAnswer(row);
    return { schema: PREGATE_DAY_SCHEMA, closed: false, day: day, count_so_far: this._leaves(day).length, counted_so_far: this._counts(day), opened_at: this._openedAt() };
  }

  // freeze a day that has ended, once; the same record every later time
  async close(day, gateway) {
    var row = this._closed(day);
    if (row) return { ok: true, already: true, answer: this._dayAnswer(row) };
    var today = dayOf(Date.now()), opened = this._openedAt();
    if (!isDay(day) || day >= today) return { ok: false, status: 409, error: "day_not_over", why: "a day is closed only after it ends (UTC)" };
    if (day < opened.slice(0, 10)) return { ok: false, status: 409, error: "before_the_log", why: "the log was opened at " + opened + "; a day before it is never closed" };
    var leaves = this._leaves(day);
    var levels = await treeLevels(leaves.map(unhex));
    var root = hex(await rootOf(levels, leaves.length));
    this.trees.set(day, { n: leaves.length, root: root, levels: levels });
    var k = await pregateKey(this.env);
    var record = canonical({ schema: PREGATE_DAY_SCHEMA, gateway: String(gateway || ""), kid: k ? k.kid : null, day: day, count: leaves.length,
      root: root, counted: this._counts(day), opened_at: opened, closed_at: new Date().toISOString(), leaf: LEAF_RULE, tree: TREE_RULE });
    var sig = k ? b64url(await crypto.subtle.sign({ name: "Ed25519" }, k.key, enc.encode(record))) : null;
    // two closes of one day that overlap (the hashing above lets another request in) store one record: the first. Both
    // answer the stored one, so a day has one record, whoever asked.
    this.sql.exec("INSERT OR IGNORE INTO days (day, record, signature, kid, anchor) VALUES (?, ?, ?, ?, NULL)", day, record, sig, k ? k.kid : null);
    var stored = this._closed(day);
    return { ok: true, already: stored.record !== record, answer: this._dayAnswer(stored) };
  }

  anchored(day, anchor) {
    if (!this._closed(day)) return { ok: false, error: "not_closed" };
    this.sql.exec("UPDATE days SET anchor = ? WHERE day = ?", JSON.stringify(anchor), day);
    return { ok: true };
  }

  async proof(leaf) {
    if (!isHex64(leaf)) return { ok: false, status: 400, error: "bad_leaf" };
    var r = this.sql.exec("SELECT day FROM leaves WHERE leaf = ?", leaf).toArray();
    if (!r.length) return { ok: false, status: 404, error: "unknown_leaf", why: "this log holds no such leaf (or the receipt's write never reached it)" };
    var day = r[0].day, row = this._closed(day);
    if (!row) return { ok: false, status: 409, error: "day_not_closed", day: day, why: "the proof is to a closed day's root; this day is still open" };
    var rec = JSON.parse(row.record);
    var leaves = this._leaves(day);
    var index = leaves.indexOf(leaf);
    var tree = this.trees.get(day);
    if (!tree) {
      var lv = await treeLevels(leaves.map(unhex));
      tree = { n: leaves.length, root: hex(await rootOf(lv, leaves.length)), levels: lv };
      this.trees.set(day, tree);
    }
    if (leaves.length !== rec.count || tree.n !== rec.count || tree.root !== rec.root) return { ok: false, status: 500, error: "log_inconsistent", day: day };
    var path = (await pathOf(tree.levels, 0, tree.n, index)).map(hex);
    return { ok: true, answer: { schema: PREGATE_PROOF_SCHEMA, day: day, leaf: leaf, index: index, count: rec.count, root: rec.root, path: path,
      record_b64: b64url(enc.encode(row.record)), signature_b64: row.signature || null, kid: row.kid || null, anchor: row.anchor ? JSON.parse(row.anchor) : null } };
  }

  // the days to close and anchor now: every ended day since the log opened, back at most `back` days
  due(back) {
    var today = dayOf(Date.now()), opened = this._openedAt().slice(0, 10), out = [];
    for (var i = Math.max(1, back); i >= 1; i--) {
      var d = dayBefore(today, i);
      if (d < opened) continue;
      var row = this._closed(d);
      var a = row && row.anchor ? JSON.parse(row.anchor) : null;
      if (!row || !a || a.anchored !== true) out.push(d);
    }
    return out;
  }

  async fetch(request) {
    var u = new URL(request.url), p = u.pathname, j = function (o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json" } }); };
    try {
      if (p === "/append" && request.method === "POST") return j(this.append(await request.json()));
      if (p === "/day" && request.method === "GET") { var d = u.searchParams.get("d"); return isDay(d) ? j(this.day(d)) : j({ ok: false, error: "bad_day" }, 400); }
      if (p === "/leaves" && request.method === "GET") { var dl = u.searchParams.get("d"); return isDay(dl) ? j({ day: dl, leaves: this._leaves(dl) }) : j({ ok: false, error: "bad_day" }, 400); }
      if (p === "/close" && request.method === "POST") { var c = await this.close(u.searchParams.get("d"), u.searchParams.get("gateway")); return j(c, c.ok ? 200 : c.status); }
      if (p === "/anchored" && request.method === "POST") { var a = this.anchored(u.searchParams.get("d"), await request.json()); return j(a, a.ok ? 200 : 409); }
      if (p === "/proof" && request.method === "GET") { var pr = await this.proof(u.searchParams.get("leaf")); return pr.ok ? j(pr.answer) : j(pr, pr.status); }
      if (p === "/due" && request.method === "GET") return j({ days: this.due(Number(u.searchParams.get("back")) || 7) });
      return j({ ok: false, error: "not_found" }, 404);
    } catch (e) {
      return j({ ok: false, error: "pregate_log_error", detail: String(e && e.message || e) }, 500);
    }
  }
}

// ---- the gateway's side ----
function logStub(env) {
  if (!env || !env.PREGATE_LOG || typeof env.PREGATE_LOG.idFromName !== "function") return null;
  return env.PREGATE_LOG.get(env.PREGATE_LOG.idFromName("v0"));
}

// Hand one answer before the gate to the log. Never throws: the answer has already gone out, and the log is a copy.
// counted: the error of an answer that is only counted (store_required, invalid_store_token); else the receipt is logged.
export async function pregateLogAppend(env, receiptB64, error, counted) {
  try {
    var s = logStub(env);
    if (!s) return { ok: false, error: "no_log" };
    var body;
    if (counted) {
      if (PREGATE_LOG_COUNTED.indexOf(error) < 0) return { ok: false, error: "not_counted_here" };
      body = { why: error };
    } else {
      if (typeof receiptB64 !== "string" || !receiptB64) return { ok: false, error: "no_receipt" };
      body = { leaf: hex(await leafHashOf(unb64url(receiptB64))) };
    }
    var r = await s.fetch("https://pregate-log.internal/append", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { ok: false, error: "log_unreachable", detail: String(e && e.message || e) };
  }
}

// GET /pregate/day/<d>, /pregate/day/<d>/leaves, /pregate/proof/<leaf>; null when the path is none of them
export async function pregateLogRoute(env, path, cors) {
  var m = path.match(/^\/pregate\/day\/([0-9-]{10})(\/leaves)?$/), pm = path.match(/^\/pregate\/proof\/([0-9a-f]{64})$/);
  if (!m && !pm) return null;
  var h = Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, cors || {});
  var s = logStub(env);
  if (!s) return new Response(JSON.stringify({ ok: false, error: "no_pregate_log_here" }), { status: 404, headers: h });
  if (m && !isDay(m[1])) return new Response(JSON.stringify({ ok: false, error: "bad_day" }), { status: 400, headers: h });
  var inner = pm ? "/proof?leaf=" + pm[1] : (m[2] ? "/leaves?d=" : "/day?d=") + m[1];
  var r = await s.fetch("https://pregate-log.internal" + inner);
  return new Response(await r.text(), { status: r.status, headers: h });
}

// The cron's work: close every ended day not yet anchored (since the log opened, at most `back` days back), and append
// each closed day's record to the NENRIN ledger. The ledger append is the same call src/adapter.js makes for a receipt:
// POST /ledger/append through LEDGER_SVC with LEDGER_ADMIN_TOKEN; without the token the day is closed and signed, and its
// anchor says why it is not anchored, and the next run tries again.
export async function pregateCloseAndAnchor(env, gateway, back, ledgerUrl) {
  var s = logStub(env), done = [];
  if (!s) return { ok: false, error: "no_log", days: done };
  var due = (await (await s.fetch("https://pregate-log.internal/due?back=" + (back || 7))).json()).days || [];
  for (var i = 0; i < due.length; i++) {
    var d = due[i];
    var c = await (await s.fetch("https://pregate-log.internal/close?d=" + d + "&gateway=" + encodeURIComponent(gateway || ""), { method: "POST" })).json();
    if (!c.ok) { done.push({ day: d, closed: false, error: c.error }); continue; }
    var rec = new TextDecoder().decode(unb64url(c.answer.record_b64));
    var claim = hex(await sha(enc.encode(rec)));
    var anchor;
    if (!env.LEDGER_ADMIN_TOKEN) {
      anchor = { anchored: false, reason: "LEDGER_ADMIN_TOKEN unset", claim_sha256: claim };
    } else {
      try {
        var lf = env.LEDGER_SVC && typeof env.LEDGER_SVC.fetch === "function" ? env.LEDGER_SVC.fetch.bind(env.LEDGER_SVC) : fetch;
        var lh = new Headers({ "Content-Type": "application/json" });
        lh.set("x-ledger-key", env.LEDGER_ADMIN_TOKEN);
        var res = await lf((ledgerUrl || PREGATE_LOG_LEDGER_URL) + "/ledger/append", {
          method: "POST",
          headers: lh,
          body: JSON.stringify({ claim_sha256: claim, record_canonical: rec, work: PREGATE_LOG_ANCHOR_WORK })
        });
        var jj = await res.json().catch(function () { return null; });
        anchor = res.ok && jj && Number.isInteger(jj.n) ? { anchored: true, entry: jj.n, claim_sha256: claim } : { anchored: false, reason: "ledger_append_failed", status: res.status, claim_sha256: claim };
      } catch (e) {
        anchor = { anchored: false, reason: "ledger_unreachable", claim_sha256: claim };
      }
    }
    await s.fetch("https://pregate-log.internal/anchored?d=" + d, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(anchor) });
    done.push({ day: d, closed: true, count: c.answer.record.count, anchor: anchor });
  }
  return { ok: true, days: done };
}
