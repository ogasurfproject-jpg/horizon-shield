// test/pending_bulk.test.mjs
// GET /ledger/pending reads its entries in bulk (pending_bulk_v1, 2026-12-08), and the answer does not change by one byte.
//
// Before: entry:1..seq one KV get after another. At 460 entries the stamper's step (scripts/jidec_stamp.py) took 42 to
// 59 s, and the runs of 2026-12-07 15:17 and 16:17 UTC timed out three times at 60 s each. Now: the same keys through
// kvGetMany, 100 keys a call, key by key wherever the binding does not answer an array with a map of strings.
//
// What this file holds, on the LIVE worker (src/worker.js) with a mock KV, no network:
//   1. the same ledger read four ways (key by key; bulk; a bulk get that throws; a bulk get that answers objects) gives
//      the same status and the same body, and the body is the list a plain sequential read of the store gives;
//   2. x-hs-kv-read says which way was taken and in how many calls; 460 entries are 6 calls in bulk;
//   3. a bulk call never carries more than 100 keys and never the same key twice;
//   4. a ledger of 1,200 entries is answered in bulk under a KV that refuses the 1,001st operation;
//   5. a broken entry fails the request the same way in every read; no key and a wrong key are 401 and read no entry.
//
// To compare with the worker as it was before the change (the bytes must be equal there too), give its path:
//   HS_PENDING_BEFORE=/path/to/src/worker_before.js node test/pending_bulk.test.mjs
// (the file has to sit where its relative imports resolve, e.g. an archived copy of the whole hs-ledger directory).
//
// Run: node test/pending_bulk.test.mjs
import crypto from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadWorker } from "./load.mjs";

const ORIGIN = "https://ledger.horizonshield.dev";
const KEY = "test-admin-key";
const worker = await loadWorker("src/worker.js");
const before = process.env.HS_PENDING_BEFORE ? (await import(pathToFileURL(resolve(process.env.HS_PENDING_BEFORE)).href)).default : null;
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 600) : "")); } };

function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

// a ledger of n entries: confirmed, pending, unstamped, an odd status, no status, and numbers with nothing stored
function ledger(seed, n, opts = {}) {
  const r = rng(seed), put = new Map();
  for (let i = 1; i <= n; i++) {
    const x = r();
    if (x > 0.97) continue;
    const rc = "work: test-" + seed + "-" + i + "\n" + (x < 0.5 ? "" : "note: 日本語 " + i + "\n");
    const st = x < 0.70 ? "confirmed" : x < 0.82 ? "pending" : x < 0.90 ? "unstamped" : x < 0.94 ? "upgrading" : undefined;
    const e = { n: i, schema: "v0-plain", claim_sha256: sha(rc), record_canonical: rc, created_at: "2026-12-0" + (1 + (i % 7)) + "T00:00:00.000Z" };
    if (st !== undefined) e.ots_status = st;
    if (st === "confirmed") { e.bitcoin_block = 975000 + i; e.block_time = "2026-12-01T00:00:00Z"; }
    put.set("entry:" + i, JSON.stringify(e));
  }
  if (opts.broken) put.set("entry:" + opts.broken, "{broken");
  put.set("seq", String(n));
  return put;
}
// what a plain sequential read of the store gives (the route's contract, written out here independently)
function expected(put) {
  const seq = Number(put.get("seq") || 0), out = [];
  for (let n = 1; n <= seq; n++) {
    const r = put.get("entry:" + n);
    const e = r ? JSON.parse(r) : null;
    if (e && e.ots_status !== "confirmed") out.push({ n, claim_sha256: e.claim_sha256, record_canonical: e.record_canonical, ots_status: e.ots_status });
  }
  return JSON.stringify({ pending: out }, null, 2);
}

function kvOf(put, how, cap = Infinity) {
  const st = { ops: 0, bulkCalls: 0, maxKeys: 0, dup: false, singles: 0, entryReads: 0 };
  const one = (k) => (put.has(k) ? put.get(k) : null);
  const tick = () => { st.ops++; if (st.ops > cap) throw new Error("Too many API requests by single worker invocation."); };
  const binding = {
    get: async (k) => {
      if (!Array.isArray(k)) { tick(); st.singles++; if (String(k).startsWith("entry:")) st.entryReads++; return one(k); }
      if (how === "single") { tick(); return null; }
      if (how === "throws") { tick(); throw new Error("bulk get failed"); }
      tick(); st.bulkCalls++; st.maxKeys = Math.max(st.maxKeys, k.length); st.entryReads += k.length;
      if (new Set(k).size !== k.length) st.dup = true;
      if (k.length > 100) throw new Error("400: too many keys");
      if (how === "objects") return new Map(k.map((x) => [x, one(x) === null ? null : { v: one(x) }]));
      return new Map(k.map((x) => [x, one(x)]));
    },
    put: async () => {}, delete: async () => {},
    list: async () => ({ keys: [], list_complete: true }),
  };
  return { binding, st };
}
async function read(w, put, how, cap, key = KEY) {
  const { binding, st } = kvOf(put, how, cap);
  const env = { LEDGER: binding, LEDGER_ADMIN_TOKEN: KEY };
  const headers = key === null ? {} : { "x-ledger-key": key };
  try {
    const r = await w.fetch(new Request(ORIGIN + "/ledger/pending", { headers }), env, { waitUntil: () => {} });
    return { status: r.status, body: await r.text(), hdr: r.headers.get("x-hs-kv-read"), st };
  } catch (err) { return { status: "threw", body: String(err && err.message), hdr: null, st }; }
}

// ---- 1 to 3 ----
const SIZES = [["an empty ledger", 0], ["one entry", 1], ["37 entries", 37], ["99 entries", 99], ["100 entries", 100], ["101 entries", 101], ["460 entries (the ledger of 2026-12-07)", 460], ["517 entries", 517]];
let nonEmpty = 0;
for (const [name, n] of SIZES) {
  for (const seed of [1, 2, 3]) {
    const put = ledger(seed * 1000 + n, n);
    const want = expected(put);
    const a = await read(worker, put, "single"), b = await read(worker, put, "bulk"), c = await read(worker, put, "throws"), d = await read(worker, put, "objects");
    const tag = name + " (seed " + seed + ")";
    if (JSON.parse(want).pending.length) nonEmpty++;
    t(tag + ": 200 every way", [a, b, c, d].every((x) => x.status === 200), [a.status, b.status, c.status, d.status]);
    t(tag + ": bulk gives the list a sequential read gives, byte for byte", b.body === want, [b.body.slice(0, 200), want.slice(0, 200)]);
    t(tag + ": key by key, a bulk get that throws and a bulk get that answers objects give the same bytes", a.body === want && c.body === want && d.body === want);
    const calls = Math.ceil(n / 100);
    t(tag + ": x-hs-kv-read bulk; ops=" + (1 + calls), b.hdr === "bulk; ops=" + (1 + calls) && b.st.ops === 1 + calls, [b.hdr, b.st.ops]);
    // an empty ledger asks the KV for no entry at all, so there is no bulk call to fall back from (kvGetMany: bulk, 0 calls)
    t(tag + ": key by key says single and reads each entry once", n === 0 ? a.hdr === "bulk; ops=1" && a.st.entryReads === 0 : a.hdr === "single; ops=" + (1 + n) && a.st.entryReads === n, [a.hdr, a.st.entryReads]);
    t(tag + ": no bulk call over 100 keys, no key twice", b.st.maxKeys <= 100 && !b.st.dup && b.st.entryReads === n, b.st);
    if (before) {
      const o = await read(before, put, "single");
      t(tag + ": the worker before the change gives the same status and bytes", o.status === b.status && o.body === b.body, [o.status, o.body.slice(0, 200)]);
    }
  }
}
t("the made-up ledgers hold pending entries to list", nonEmpty >= 15, nonEmpty);

// ---- 4: past the 1,000 operations of one invocation ----
const big = ledger(77, 1200);
const capB = await read(worker, big, "bulk", 1000);
t("1,200 entries under a KV that refuses the 1,001st operation: 200 in bulk, 13 calls", capB.status === 200 && capB.hdr === "bulk; ops=13" && capB.body === expected(big), [capB.status, capB.hdr]);
const capS = await read(worker, big, "single", 1000);
t("the same ledger key by key fails under that KV (what the sequential read did)", capS.status !== 200, [capS.status, capS.body.slice(0, 120)]);

// ---- 5: a broken entry, and the key ----
const brk = ledger(5, 120, { broken: 57 });
const w4 = await Promise.all(["single", "bulk", "throws", "objects"].map((h) => read(worker, brk, h)));
t("a broken entry: not 200, and the same status and body every way", w4[0].status !== 200 && w4.every((x) => x.status === w4[0].status && x.body === w4[0].body), w4.map((x) => [x.status, x.body.slice(0, 80)]));
if (before) {
  const ob = await read(before, brk, "single");
  t("a broken entry: the worker before the change fails the same way", ob.status === w4[1].status && ob.body === w4[1].body, [ob.status, ob.body.slice(0, 120)]);
}
const put460 = ledger(460, 460);
const noKey = await read(worker, put460, "bulk", Infinity, null), badKey = await read(worker, put460, "bulk", Infinity, "wrong");
t("no key: 401, no entry read", noKey.status === 401 && noKey.st.entryReads === 0, [noKey.status, noKey.st]);
t("a wrong key: 401, no entry read", badKey.status === 401 && badKey.st.entryReads === 0, [badKey.status, badKey.st]);

console.log((fail === 0 ? "PASS " : "FAIL ") + pass + "/" + (pass + fail) + " (pending_bulk: GET /ledger/pending reads its entries in bulk, the same answer byte for byte; 460 entries in 6 KV calls)" + (before ? " [compared with the worker before]" : ""));
process.exit(fail === 0 ? 0 : 1);
