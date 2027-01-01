// test/lnext2_r2_attack.test.mjs : the red team's reading of LNEXT2 r2 (2027-01), made into cases. Written to fail on the
// r2 tree (bad3f2d1) and pass with the red team's patch on top of it. It imports only what r2 has.
//   M1  an entry that POST /ledger/append wrote, shaped as a head checkpoint with a false head, is not where the night's
//       walk starts: every head the ledger states after it is the true head of the chain
//   H1  the night keeps no stored bytes: the entries it read are kept as digests (no record_canonical, no long member of
//       a batch record), and a pool row that is done keeps neither its raw value nor its parsed value
//   M2  large entries among the newest 64 and a bulk answer capped at 25 MiB: the night anchors as much as with small ones
//   L1  a key the listing repeats at a page boundary is batched once
// Run: node test/lnext2_r2_attack.test.mjs   (offline, under a minute)
import { loadWorker, checker } from "./load.mjs";
import { canon, chainBody } from "../src/chain_v1.mjs";
import { kvBudget, nightCache } from "../src/pool_batch.mjs";
import { createHash } from "node:crypto";

const worker = await loadWorker("src/worker.js");
const { anchorTaskWitnessPool } = await import("../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs");
const chk = checker("hs-ledger LNEXT2 r2 red team");
const TOKEN = "t".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");
globalThis.fetch = async () => new Response("{}", { status: 404 });
function cfKV(seed) {
  const store = new Map(seed ? [...seed.store].map(([k, e]) => [k, { ...e }]) : []);
  const sorted = seed ? seed.sorted.slice() : [];
  const lower = (x) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; } return lo; };
  const add = (k) => { if (!store.has(k)) sorted.splice(lower(k), 0, k); };
  const del = (k) => { if (store.has(k)) sorted.splice(lower(k), 1); };
  const s = { store, sorted, ops: 0, lists: 0, limit: Infinity, failAt: 0, failPut: null };
  const tick = () => {
    s.ops++;
    if (s.failAt && s.ops === s.failAt) throw new Error("injected failure at operation " + s.ops);
    if (s.ops > s.limit) throw new Error("Too many API requests by single worker invocation.");
  };
  s.binding = {
    async get(k) {
      tick();
      if (Array.isArray(k)) { if (k.length > 100) throw new Error("bulk get: at most 100 keys"); const m = new Map(); for (const x of k) m.set(x, store.has(x) ? store.get(x).v : null); return m; }
      return store.has(k) ? store.get(k).v : null;
    },
    async getWithMetadata(k) { tick(); const e = store.get(k); return { value: e ? e.v : null, metadata: e ? e.meta : null }; },
    async put(k, v, o) {
      tick();
      if (s.failPut && s.failPut(k)) { s.failPut = null; throw new Error("injected failure at the put of " + k); }
      add(k); store.set(k, { v: String(v), meta: o && o.metadata !== undefined ? o.metadata : null });
    },
    async delete(k) { tick(); del(k); store.delete(k); },
    async list(opt = {}) {
      tick(); s.lists++;
      const p = opt.prefix || "";
      const from = lower(p);
      let end = from; { let lo = from, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m].startsWith(p) || sorted[m] < p) lo = m + 1; else hi = m; } end = lo; }
      const start = from + (opt.cursor ? Number(opt.cursor) : 0), lim = Math.min(opt.limit || 1000, 1000);
      const page = sorted.slice(start, Math.min(start + lim, end)), done = start + lim >= end;
      return { keys: page.map((name) => (store.get(name).meta ? { name, metadata: store.get(name).meta } : { name })), list_complete: done, cursor: done ? undefined : String(start + lim - from) };
    },
  };
  s.val = (k) => (store.has(k) ? store.get(k).v : null);
  s.count = (p) => { let n = 0; for (let i = lower(p); i < sorted.length && sorted[i].startsWith(p); i++) n++; return n; };
  s.put = (k, v, meta = null) => { add(k); store.set(k, { v: typeof v === "string" ? v : JSON.stringify(v), meta }); };
  s.del = (k) => { del(k); store.delete(k); };
  return s;
}
async function night(kv, limit) {
  kv.ops = 0; kv.lists = 0; kv.limit = limit;
  const env = { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_CHECKPOINT_WAIT_MS: "0", LEDGER_KV_OPS_PER_RUN: String(limit) };
  const logs = []; const o = console.log; console.log = (...a) => logs.push(a.map(String).join(" "));
  try { await worker.scheduled({}, env, { waitUntil() {} }); } catch (e) { logs.push("scheduled threw: " + (e && e.message)); } finally { console.log = o; }
  const ops = kv.ops; kv.limit = Infinity; kv.failAt = 0;
  return { ops, logs, lists: kv.lists, failed: logs.filter((l) => / failed:|threw:/.test(l)) };
}

// ---- a ledger as production writes it: entry:1..seq chained (jidec-chain-v1), a head checkpoint every 31 entries ------
const T0 = Date.parse("2026-06-01T00:00:00Z");
const at = (i) => new Date(T0 + i * 1000).toISOString();
const eSha = (e, prev) => sha(canon(chainBody(e, prev)));
function chainFixture(seq, { every = 31, lastStated = Infinity } = {}) {
  const kv = cfKV();
  let prev = "0".repeat(64);
  for (let n = 1; n <= seq; n++) {
    let rc = JSON.stringify({ schema: "fixture-v0", n });
    if (n % every === 0 && n > 1 && n <= lastStated) {
      const marker = sha(canon({ n: n - 1, schema: "jidec-head-v1", prev_entry_sha256: prev, head: prev }));
      rc = JSON.stringify({ schema: "nenrin-head-checkpoint-v1", anchored_at: at(n), ledger_head: { chain: "jidec-chain-v1", n: n - 1, entry_sha256: prev, marker_sha256: marker }, note: "fixture" });
    }
    const e = { n, work: "fixture " + n, claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: at(n), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
    if (rc.includes("nenrin-head-checkpoint-v1")) e.anchored_by = "schedule";   // as the cron writes it (beside the bytes)
    prev = eSha(e, prev);
    kv.put("entry:" + n, JSON.stringify(e));
    kv.put("hash:" + e.claim_sha256, String(n));
  }
  kv.put("seq", String(seq));
  return kv;
}
// The true head of entry:1..m, walked from the root over the store itself: { ok, head } or { broken_at }.
function trueHead(kv, m) {
  let prev = "0".repeat(64);
  for (let n = 1; n <= m; n++) {
    const raw = kv.val("entry:" + n); if (!raw) return { broken_at: n, head: prev };
    const e = JSON.parse(raw); if (e.n !== n || typeof e.claim_sha256 !== "string") return { broken_at: n, head: prev };
    prev = eSha(e, prev);
  }
  return { ok: true, head: prev };
}
// The entries a night wrote (from `from` on), parsed, with their record.
function newEntries(kv, from) {
  const out = []; const top = Number(kv.val("seq") || 0);
  for (let n = from; n <= top; n++) { const raw = kv.val("entry:" + n); if (!raw) continue; const e = JSON.parse(raw); let r = null; try { r = JSON.parse(e.record_canonical); } catch (_e) { r = null; } out.push({ n, e, r }); }
  return out;
}

// ---- pool values, as each intake stores them (the same shapes as test/lnext2.test.mjs and probes/p_budget.mjs) -------
const hex = (i, lead = "") => (lead + sha("lnext2r2/" + i)).slice(0, 64);
const W = (id, t) => ({ sha: id, purpose: "p", witness_name: "w", vantage: "v", signed: false, submitted_at: t, record_canonical: "{}" });
const AG = (id, t) => ({ canonical_sha256: id, record_canonical: "{}", report: { record_schema: "a2a-agreement-v0", verdict: "accepted" }, verifier_version: "t", recorder_domain: "x", submitted_at: t, status: "pending_anchor" });
const TR = (id, t) => ({ schema: "nenrin-trace-pin-v0", sha: id, iat: 1, subject: "s", key_thumbprint: "k", fresh_at_intake: true, received_at: t });
const VO = (id, t) => ({ schema: "nenrin-vouch-pin-v0", sha: id, issuer: "did:web:x", credential_id_sha256: null, proof_created: t, received_at: t });
const SL = (id, t) => ({ sha: id, record_jcs: "{}", request_slot: "r", receipt_event_id: "e", verdict: "ok", observed_at: t, response_sha256: null });
const TK = (id) => ({ task_id: "t-" + id.slice(0, 8), hop: { seq: 0, from: "https://a.agent.example", to: "https://b.agent.example" }, prev_evidence_id: null, conduct: { verdict: "PASS" }, witness_id: "https://w.agent.example", evidence_id: id });
const MK = { wit: W, agr: AG, tpin: TR, vpin: VO, slotw: SL };
const PFX = { wit: "wit:", task: "nenrin:tw:", agr: "agr:", tpin: "tpin:", vpin: "vpin:", slotw: "slotw:" };
const SCHEMA = { wit: "nenrin-witness-batch-v1", task: "nenrin-task-witness-batch-v1", agr: "nenrin-agreement-batch-v1", tpin: "nenrin-trace-pin-batch-v0", vpin: "nenrin-vouch-pin-batch-v0", slotw: "nenrin-slot-witness-batch-v0" };
const IDF = { wit: "sha", task: "evidence_id", agr: "canonical_sha256", tpin: "sha", vpin: "sha", slotw: "sha" };
const R0 = Date.parse("2026-12-20T00:00:00Z");
const rat = (i) => new Date(R0 + i * 1000).toISOString();
function fill(kv, pool, n, tag, t0 = 0, lead = "") {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const id = hex(tag + i, lead); const t = rat(t0 + i);
    if (pool === "task") kv.put("nenrin:tw:pending:" + id, TK(id), { t });
    else kv.put(PFX[pool] + "pending:" + id, MK[pool](id, t), { t });
    ids.push(id);
  }
  return ids;
}
const anchoredCount = (kv, pool, ids) => ids.filter((id) => kv.val(PFX[pool] + "anchored:" + id) !== null).length;
function batchesOf(kv, pool, from) {
  return newEntries(kv, from).filter((x) => x.r && x.r.schema === SCHEMA[pool]).map((x) => ({ n: x.n, ids: x.r.records.map((y) => y[IDF[pool]]) }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const envOf = (kv, limit) => ({ LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_CHECKPOINT_WAIT_MS: "0", LEDGER_KV_OPS_PER_RUN: String(limit) });
function bigBatchEntries(kv, from, count, prev) {
  for (let b = 0; b < count; b++) {
    const n = from + b;
    const recs = []; for (let i = 0; i < 500; i++) recs.push({ evidence_id: hex("big-" + n + "-" + i), task_id: "t", hop_seq: 0, witness_id: "w", verdict: "P".repeat(31000), witness_sig: false, edge_sig: false });
    const rc = JSON.stringify({ schema: "nenrin-task-witness-batch-v1", anchored_at: rat(b), count: 500, records: recs });
    const e = { n, work: "big", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: rat(b), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null, anchored_by: "schedule" };
    prev = eSha(e, prev);
    kv.put("entry:" + n, JSON.stringify(e)); kv.put("hash:" + e.claim_sha256, String(n));
  }
  kv.put("seq", String(from + count - 1));
}

// ---- M1 -------------------------------------------------------------------------------------------------------------
{
  const kv = chainFixture(600);
  const rc = JSON.stringify({ schema: "nenrin-head-checkpoint-v1", anchored_at: "2026-12-31T00:00:00.000Z", ledger_head: { chain: "jidec-chain-v1", n: 600, entry_sha256: "f".repeat(64) }, note: "x" });
  const r = await worker.fetch(new Request("https://ledger.horizonshield.dev/ledger/append", { method: "POST", headers: { "content-type": "application/json", "x-ledger-key": TOKEN }, body: JSON.stringify({ claim_sha256: sha(rc), record_canonical: rc }) }), envOf(kv, 100000), { waitUntil() {} });
  chk("M1 setup: the admin key appends a record shaped as a head checkpoint (entry 601)", r.status === 201);
  const ids = fill(kv, "wit", 10, "m1-");
  for (let d = 0; d < 3; d++) { await night(kv, 1000); fill(kv, "wit", 3, "m1d" + d + "-"); await sleep(2); }
  const st = newEntries(kv, 602).filter((x) => x.r && x.r.ledger_head && x.r.ledger_head.entry_sha256);
  const wrong = st.filter((x) => trueHead(kv, x.r.ledger_head.n).head !== x.r.ledger_head.entry_sha256);
  chk("M1 three nights later: every head the ledger stated after it is the true head", st.length >= 3 && wrong.length === 0 && anchoredCount(kv, "wit", ids) === 10, st.length + " stated, " + wrong.length + " false");
}
// the same at seq 100,000 and the smaller limit: the walk still starts from a head the ledger's own run stated
{
  const kv = cfKV(chainFixture(100000));
  const rc = JSON.stringify({ schema: "nenrin-head-checkpoint-v1", anchored_at: "2026-12-31T00:00:00.000Z", ledger_head: { chain: "jidec-chain-v1", n: 100000, entry_sha256: "e".repeat(64) }, note: "x" });
  await worker.fetch(new Request("https://ledger.horizonshield.dev/ledger/append", { method: "POST", headers: { "content-type": "application/json", "x-ledger-key": TOKEN }, body: JSON.stringify({ claim_sha256: sha(rc), record_canonical: rc }) }), envOf(kv, 100000), { waitUntil() {} });
  const ids = fill(kv, "wit", 50, "m1b-");
  const r = await night(kv, 1000);
  const wb = newEntries(kv, 100002).find((x) => x.r && x.r.schema === SCHEMA.wit);
  chk("M1 seq 100,000, limit 1000: the batch is written and states the true head of 1..100,001", anchoredCount(kv, "wit", ids) === 50 && !!wb && wb.r.ledger_head.entry_sha256 === trueHead(kv, 100001).head && r.ops <= 1000, wb ? JSON.stringify(wb.r.ledger_head).slice(0, 100) : "no batch, ops " + r.ops);
}

// ---- H1 -------------------------------------------------------------------------------------------------------------
{
  const kv = chainFixture(600);
  bigBatchEntries(kv, 601, 2, trueHead(kv, 600).head);
  for (let i = 0; i < 1200; i++) { const id = hex("h1-" + i, "0"); const o = TK(id); o.conduct = { verdict: "P".repeat(2000) }; kv.put("nenrin:tw:pending:" + id, o, { t: rat(i) }); }
  const budget = kvBudget(kv.binding, 100000);
  budget.night = nightCache();
  const env = { ...envOf(kv, 100000), LEDGER: budget.kv };
  for (let k = 0; k < 3; k++) await anchorTaskWitnessPool(env, "https://ledger.horizonshield.dev", "schedule", budget);
  const st = budget.night.pools.get("nenrin:tw:pending:");
  const done = st ? st.live.filter((r) => r.done) : [];
  const kept = done.filter((r) => r.raw != null || r.item != null).length;
  chk("H1 a pool row that is done keeps neither its raw value nor its parsed value", done.length >= 1000 && kept === 0, done.length + " done, " + kept + " keep bytes");
  let longest = 0, raw = 0;
  for (const [, d] of budget.night.entries) {
    if (typeof d === "string") { raw++; continue; }
    if (!d) continue;
    if ("record_canonical" in d) raw++;
    for (const x of (d.rec && d.rec.records) || []) for (const v of Object.values(x || {})) if (typeof v === "string" && v.length > longest) longest = v.length;
  }
  chk("H1 the entries the night read are kept as digests (no stored bytes, no member longer than 128)", budget.night.entries.size >= 60 && raw === 0 && longest <= 128, budget.night.entries.size + " entries, " + raw + " raw, longest member " + longest);
  // the journal still finds a batch that stopped before its marks (the digest keeps the ids and the commitment flag)
  const kv2 = chainFixture(100);
  const eid = hex("h1-journal", "a");
  kv2.put("nenrin:tw:pending:" + eid, JSON.stringify({ evidence_id: eid, commitment: true }), { t: rat(0) });
  kv2.failPut = (k) => k === "nenrin:tw:anchored:" + eid;
  await night(kv2, 1000);
  await sleep(2);
  await night(kv2, 1000);
  const m = JSON.parse(kv2.val("nenrin:tw:anchored:" + eid) || "null");
  const twice = newEntries(kv2, 101).filter((x) => x.r && x.r.schema === SCHEMA.task && x.r.records.some((y) => y.evidence_id === eid)).length;
  chk("H1 a batch written but not marked is still recovered from the digest: one batch, commitment mark", !!m && m.commitment === true && twice === 1, JSON.stringify(m) + ", " + twice + " batches");
}

// ---- M2 -------------------------------------------------------------------------------------------------------------
{
  const CAP = 25 * 1048576;
  const capBulk = (kv) => { const g = kv.binding.get; kv.binding.get = async (k, o) => { const r = await g(k, o); if (r instanceof Map) { let sz = 0; for (const v of r.values()) sz += v ? v.length : 0; if (sz > CAP) throw new Error("bulk get: answer over 25 MiB"); } return r; }; };
  for (const LIM of [1000, 10000]) {
    const kv = chainFixture(600);
    bigBatchEntries(kv, 601, 3, trueHead(kv, 600).head);
    capBulk(kv);
    const ids = fill(kv, "task", 3000, "m2t", 0), wids = fill(kv, "wit", 600, "m2w", 0);
    const r = await night(kv, LIM);
    const k2 = chainFixture(603);
    capBulk(k2);
    const ids2 = fill(k2, "task", 3000, "m2t", 0), wids2 = fill(k2, "wit", 600, "m2w", 0);
    const r2 = await night(k2, LIM);
    const a = anchoredCount(kv, "task", ids) + anchoredCount(kv, "wit", wids), b = anchoredCount(k2, "task", ids2) + anchoredCount(k2, "wit", wids2);
    chk("M2 limit " + LIM + ": three 15 MB entries among the newest 64 and a 25 MiB bulk cap: the night anchors at least 90% of what it does with small entries", a >= 0.9 * b && r.ops <= LIM, a + " vs " + b + ", ops " + r.ops + " / " + r2.ops);
  }
}

// ---- L1 -------------------------------------------------------------------------------------------------------------
{
  const kv = chainFixture(300);
  fill(kv, "wit", 1500, "l1w", 0);
  const l = kv.binding.list;
  kv.binding.list = async (o) => { const r = await l(o); if (o.prefix === "wit:pending:" && o.cursor === "1000") { const first = (await l({ prefix: o.prefix, limit: 1000 })).keys; return { ...r, keys: [first[999], first[998], ...r.keys] }; } return r; };
  await night(kv, 10000);
  kv.binding.list = l;
  const bs = batchesOf(kv, "wit", 301);
  const all = bs.flatMap((b) => b.ids);
  chk("L1 a key the listing repeats at a page boundary is batched once", all.length > 0 && all.length === new Set(all).size, all.length + " listed, " + new Set(all).size + " distinct");
}

process.exitCode = chk.done() ? 1 : 0;
