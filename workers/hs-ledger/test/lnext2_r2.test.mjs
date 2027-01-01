// test/lnext2_r2.test.mjs : the second version of LNEXT2 (2027-01). The red team found that the first version stopped
// for good in two ways that need no attacker, and this file is their reproduction (probes/p_budget.mjs, its "seq" and
// "task" runs) made into cases, at both published operation limits (1,000 and 10,000):
//   H1  the witness batch, as the ledger grows: seq 40 to 100,000, a real chain with a head checkpoint every 31 entries
//       (as the nightly checkpoint writes it); the batch must anchor its pool on the first night and state the true head
//   H2  the task pool, as it grows: 2,000 to 150,000 keys; the oldest genuine record, whose id sorts last, must be in the
//       first night's batch, and the pool is listed once a night
//   F   a failure injected at the N-th KV operation of a loaded night (seq past the first version's threshold, a task pool
//       past one list page): the next nights heal it, no record is listed twice, none is lost, the chain stays whole
//   L3  a commitment whose batch was written but not marked, and whose pool value the observation then replaced: the mark
//       the next night writes is still the commitment mark
// Run: node test/lnext2_r2.test.mjs   (offline, a minute or two; LNEXT_FULL=1 for the whole set, several minutes). Written to fail on the tree after a709ed2e (the first
// version) and pass on the second; it imports only what the first version has.
import { loadWorker, checker } from "./load.mjs";
import { canon, chainBody } from "../src/chain_v1.mjs";
import { evidenceId, canonical as canonObs } from "../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs";
import { createHash } from "node:crypto";

const worker = await loadWorker("src/worker.js");
const chk = checker("hs-ledger LNEXT2 r2");
const TOKEN = "t".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");
globalThis.fetch = async () => new Response("{}", { status: 404 });
const LIMITS = [1000, 10000];
// Every push runs a short set (the failure at about 60 operations spread over the night, no pool past 20,000 keys but the
// one of 150,000 with every other pool loaded). LNEXT_FULL=1 runs all of it.
const FULL = process.env.LNEXT_FULL === "1";

// ---- the KV: Workers KV where it matters (key-ordered list, 1000 a page with a cursor, metadata returned by list, bulk
// get of up to 100 keys as one operation, the call past the limit throws as the platform does, a failure at the N-th
// operation, and a failure at the first put a predicate names). The key order is kept as keys come and go, so pools of
// 150,000 keys and ledgers of 100,000 entries list quickly.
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
const brief = (r) => "ops " + r.ops + (r.failed.length ? ", failed: " + r.failed.join(" | ").slice(0, 160) : "") + " | " + r.logs.filter((l) => /^witness batch|^task witness batch|chain walk|^head checkpoint/.test(l)).map((l) => l.replace(/"url":"[^"]*",?|"note":"[^"]*",?/g, "").slice(0, 110)).join(" || ");

// =================================================================================================================
// H1. the witness batch as the ledger grows
const SEQS = [40, 400, 826, 1200, 2400, 10000, 28951, 50000, 100000];
const chains = new Map();
for (const seq of SEQS) chains.set(seq, chainFixture(seq));
for (const LIM of LIMITS) {
  for (const seq of SEQS) {
    const kv = cfKV(chains.get(seq));
    const ids = fill(kv, "wit", 200, "w" + seq + "-");
    const r = await night(kv, LIM);
    const got = anchoredCount(kv, "wit", ids);
    const ents = newEntries(kv, seq + 1);
    const wb = ents.find((x) => x.r && x.r.schema === SCHEMA.wit);
    const cp = ents.find((x) => x.r && x.r.schema === "nenrin-head-checkpoint-v1");
    const th = trueHead(kv, seq);
    const headOk = !!wb && wb.r.ledger_head && wb.r.ledger_head.n === seq && wb.r.ledger_head.entry_sha256 === th.head;
    const cpOk = !!cp && cp.r.ledger_head.n === cp.n - 1 && cp.r.ledger_head.entry_sha256 === trueHead(kv, cp.n - 1).head;
    chk("H1 limit " + LIM + ", seq " + seq + ": the witness pool of 200 is anchored on the first night, under the limit", got === 200 && r.failed.length === 0 && r.ops <= LIM, got + "/200, " + brief(r));
    chk("H1 limit " + LIM + ", seq " + seq + ": the batch states the true head of 1.." + seq + ", and the head checkpoint the true head of the entries before it", headOk && cpOk, (wb ? JSON.stringify(wb.r.ledger_head).slice(0, 120) : "no batch") + (cp ? "" : ", no checkpoint"));
  }
}
{
  // the stated head far back: no checkpoint in the newest 1,000 entries (the checkpoint failed for a month)
  const base = chainFixture(5000, { lastStated: 4000 });
  for (const LIM of LIMITS) {
    const kv = cfKV(base);
    const ids = fill(kv, "wit", 200, "far-");
    const r = await night(kv, LIM);
    const wb = newEntries(kv, 5001).find((x) => x.r && x.r.schema === SCHEMA.wit);
    chk("H1 limit " + LIM + ": with the newest stated head 1,000 entries back, the pool is anchored and the head is true", anchoredCount(kv, "wit", ids) === 200 && !!wb && wb.r.ledger_head.entry_sha256 === trueHead(kv, 5000).head && r.ops <= LIM, brief(r));
  }
  // a missing entry above the newest stated head: the batch says where the chain breaks, as the walk from the root did
  const kb = cfKV(chainFixture(3000));
  kb.del("entry:2995");
  const ids = fill(kb, "wit", 200, "hole-");
  const r = await night(kb, 1000);
  const wb = newEntries(kb, 3001).find((x) => x.r && x.r.schema === SCHEMA.wit);
  chk("H1 limit 1000: an entry missing above the stated head is written as broken_at 2995, last_linked 2994, and the pool is still anchored", anchoredCount(kb, "wit", ids) === 200 && !!wb && wb.r.ledger_head.broken_at === 2995 && wb.r.ledger_head.last_linked === 2994, (wb ? JSON.stringify(wb.r.ledger_head) : "no batch") + " " + brief(r));
  // the probe's own form: seq set, no entry at all (the walk from the root stops at entry 1, as before)
  for (const LIM of LIMITS) {
    const kn = cfKV(); kn.put("seq", "100000");
    const idn = fill(kn, "wit", 200, "bare-");
    const rn = await night(kn, LIM);
    const b = newEntries(kn, 100001).find((x) => x.r && x.r.schema === SCHEMA.wit);
    chk("H1 limit " + LIM + ": seq 100,000 with no entry (the probe's form): anchored, written as broken_at 1", anchoredCount(kn, "wit", idn) === 200 && !!b && b.r.ledger_head.broken_at === 1, brief(rn));
  }
  // every pool loaded on a long ledger: every pool anchors on the first night
  for (const LIM of LIMITS) {
    const kv = cfKV(chains.get(100000));
    const ids = { wit: fill(kv, "wit", 500, "aw"), task: fill(kv, "task", 2000, "ak"), agr: fill(kv, "agr", 500, "aa"), tpin: fill(kv, "tpin", 200, "at"), vpin: fill(kv, "vpin", 200, "av"), slotw: fill(kv, "slotw", 200, "as") };
    const r = await night(kv, LIM);
    const per = Object.keys(ids).map((p) => p + " " + anchoredCount(kv, p, ids[p]));
    chk("H1 limit " + LIM + ", seq 100,000, every pool loaded: every pool anchors on the first night, under the limit", Object.keys(ids).every((p) => anchoredCount(kv, p, ids[p]) > 0) && r.failed.length === 0 && r.ops <= LIM, per.join(", ") + "; ops " + r.ops);
  }
}

// =================================================================================================================
// H2. the task pool as it grows (seq 600, a real chain; the genuine record was received first and its id sorts last)
const chain600 = chainFixture(600);
for (const LIM of LIMITS) {
  for (const N of FULL ? [2000, 20000, 80000, 101000, 150000] : [2000, 20000]) {
    const kv = cfKV(chain600);
    const g = hex("genuine", "f"); kv.put("nenrin:tw:pending:" + g, TK(g), { t: rat(-1) });
    const ids = fill(kv, "task", N, "k" + N + "-", 0, "0");
    const r = await night(kv, LIM);
    const gotG = kv.val("nenrin:tw:anchored:" + g) !== null;
    const pages = Math.ceil((N + 1) / 1000);
    chk("H2 limit " + LIM + ", task pool " + N + ": the oldest record (its id sorts last) is anchored on the first night, under the limit", gotG && r.failed.length === 0 && r.ops <= LIM, "anchored " + anchoredCount(kv, "task", ids) + ", " + brief(r));
    chk("H2 limit " + LIM + ", task pool " + N + ": the pool is listed once that night (" + pages + " pages)", r.lists <= pages + 12, r.lists + " list calls");
  }
}
{
  // every pool loaded and a task pool of 150,000 at the smaller limit
  const kv = cfKV(chainFixture(2000));
  const g = hex("genuine-all", "f"); kv.put("nenrin:tw:pending:" + g, TK(g), { t: rat(-1) });
  const ids = { wit: fill(kv, "wit", 500, "bw"), task: fill(kv, "task", 150000, "bk", 0, "0"), agr: fill(kv, "agr", 500, "ba"), tpin: fill(kv, "tpin", 200, "bt"), vpin: fill(kv, "vpin", 200, "bv"), slotw: fill(kv, "slotw", 200, "bs") };
  const r = await night(kv, 1000);
  chk("H2 limit 1000, task pool 150,000 and every other pool loaded: the oldest task record is anchored on the first night, every pool anchors", kv.val("nenrin:tw:anchored:" + g) !== null && Object.keys(ids).every((p) => anchoredCount(kv, p, ids[p]) > 0) && r.ops <= 1000, Object.keys(ids).map((p) => p + " " + anchoredCount(kv, p, ids[p])).join(", ") + "; ops " + r.ops);
}

// =================================================================================================================
// F. a failure at the N-th KV operation of a loaded night, then clean nights
function batchesOf(kv, pool, from) {
  return newEntries(kv, from).filter((x) => x.r && x.r.schema === SCHEMA[pool]).map((x) => ({ n: x.n, ids: x.r.records.map((y) => y[IDF[pool]]) }));
}
for (const LIM of LIMITS) {
  const SEQ = 900;
  const base = chainFixture(SEQ);
  const g = hex("crash-genuine", "f"); base.put("nenrin:tw:pending:" + g, TK(g), { t: rat(-1) });
  const ids = { wit: fill(base, "wit", 60, "cw"), task: [g, ...fill(base, "task", 1100, "ck", 0, "0")], agr: fill(base, "agr", 40, "ca"), tpin: fill(base, "tpin", 20, "ct"), vpin: fill(base, "vpin", 20, "cv"), slotw: fill(base, "slotw", 20, "cs") };
  const clean = await night(cfKV(base), LIM);
  const step = FULL ? (LIM === 1000 ? 1 : 3) : Math.max(1, Math.floor(clean.ops / 60));
  const bad = []; let runs = 0;
  for (let N = 1; N <= clean.ops; N += step) {
    runs++;
    const kv = cfKV(base);
    kv.failAt = N;
    await night(kv, LIM);
    for (let k = 0; k < 12 && Object.keys(ids).some((p) => kv.count(PFX[p] + "pending:")); k++) { await new Promise((res) => setTimeout(res, 2)); await night(kv, LIM); }
    for (const p of Object.keys(ids)) {
      const bs = batchesOf(kv, p, SEQ + 1);
      const l = bs.flatMap((x) => x.ids);
      const once = l.length === ids[p].length && new Set(l).size === l.length;
      const marks = ids[p].every((id) => { const a = kv.val(PFX[p] + "anchored:" + id); if (!a) return false; const n = JSON.parse(a).n; return bs.some((x) => x.n === n && x.ids.includes(id)); });
      if (!once || !marks || kv.count(PFX[p] + "pending:")) bad.push("N=" + N + " " + p + (once ? "" : " listed " + l.length + "/" + ids[p].length) + (marks ? "" : " marks") + (kv.count(PFX[p] + "pending:") ? " pending " + kv.count(PFX[p] + "pending:") : ""));
    }
    const top = Number(kv.val("seq"));
    if (!trueHead(kv, top).ok) bad.push("N=" + N + " chain broken");
  }
  chk("F limit " + LIM + ", seq " + SEQ + ": a failure at operation N of the first night (" + runs + " values of N, 1.." + clean.ops + (step > 1 ? " every " + step : "") + "): the next nights anchor every record in one batch, once, its mark pointing at it, and the chain stays whole", bad.length === 0 && clean.failed.length === 0, bad.length + " bad: " + bad.slice(0, 5).join("; ") + (clean.failed.length ? " | clean night failed: " + clean.failed.join(" ") : ""));
}

// =================================================================================================================
// L3. a commitment's batch written, its mark not; then the observation replaces the pool value
{
  const kv = chainFixture(100);
  const o = { task_id: "r2-l3", hop: { seq: 0, from: "https://a.agent.example", to: "https://b.agent.example" }, prev_evidence_id: null, conduct: { verdict: "PASS" }, witness_id: "https://w.agent.example" };
  o.evidence_id = await evidenceId(o);
  const eid = o.evidence_id;
  kv.put("nenrin:tw:pending:" + eid, canonObs({ evidence_id: eid, commitment: true }), { t: rat(0) });
  kv.failPut = (k) => k === "nenrin:tw:anchored:" + eid;
  await night(kv, 1000);
  const listed = newEntries(kv, 101).find((x) => x.r && x.r.schema === SCHEMA.task);
  chk("L3 setup: the batch lists the commitment, and the run failed before its mark", !!listed && listed.r.records.some((x) => x.evidence_id === eid && x.commitment === true) && kv.val("nenrin:tw:anchored:" + eid) === null);
  kv.put("nenrin:tw:pending:" + eid, canonObs(o), { t: rat(0) });   // as the intake writes it on a re-POST with both consents
  await new Promise((res) => setTimeout(res, 2));
  await night(kv, 1000);
  const mark = kv.val("nenrin:tw:anchored:" + eid);
  let m = null; try { m = JSON.parse(mark); } catch (_e) { m = null; }
  chk("L3 the next night's mark follows the batch: commitment true, obs null, n of that batch", !!m && m.commitment === true && m.obs === null && listed && m.n === listed.n, String(mark).slice(0, 160));
  const twice = newEntries(kv, 101).filter((x) => x.r && x.r.schema === SCHEMA.task && x.r.records.some((y) => y.evidence_id === eid)).length;
  chk("L3 and the record is in one batch only", twice === 1, twice + " batches");
}

process.exitCode = chk.done() ? 1 : 0;
