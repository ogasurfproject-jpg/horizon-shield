// test/lnext2b.test.mjs : LNEXT2b (2027-01), the decisions of the paper of 2026-12-31 02:45 on top of r2a (252aea23).
// Written to fail on the r2a tree where r2a differs from the decisions, and pass after; it imports only what r2a has.
//   D    the run's KV operation limit defaults to 9,000; the run still holds at 1,000 (the target cases below)
//   W    the night's chain walk: from the root while half the run pays for it (an entry removed or changed below the
//        newest stated head is seen, red team r2 L-3); past that, from the newest head the ledger's own runs stated
//        (M-1 stays closed: test/lnext2_r2_attack.test.mjs); when neither reaches, the witness batch is written with
//        ledger_head null and only the head checkpoint is skipped, with a note (the night never stops silently)
//   P    the listing: the night keeps a bounded set of rows (red team r2 M-3); a pool too large to list in one run is
//        batched from what was listed and the run says "more" (it anchored nothing, every night, in r2a)
//   U    a value that is not a record leaves every pool, bytes unchanged, under <pool>:unreadable:<id>
//   S    /health chain_read; the task route's 500 names no cause; listAllKeys says when keys were left unlisted
//   T    the paper's targets: limits 1,000 and 9,000, seq 40 to 100,000, task pool 2,000 to 400,000
//   F    a failure at the N-th KV operation of a loaded night, at 1,000 and 9,000 (every N)
// Run: node test/lnext2b.test.mjs   (offline, a few minutes; the largest pool is 1,000,000 keys)
//      LNEXT_FULL=1 node test/lnext2b.test.mjs   (every N, and the pools of 150,000 and 400,000 keys in T)
import { loadWorker, checker } from "./load.mjs";
import { canon, chainBody } from "../src/chain_v1.mjs";
import * as PB from "../src/pool_batch.mjs";
import { createHash } from "node:crypto";

const worker = await loadWorker("src/worker.js");
const { anchorTaskWitnessPool } = await import("../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs");
const chk = checker("hs-ledger LNEXT2b");
const TOKEN = "t".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");
globalThis.fetch = async () => new Response("{}", { status: 404 });
const LIMITS = [1000, 9000];
const ONLY = process.env.LNEXT2B_ONLY || "";   // a letter (D W P U S T F) to run one part while working
const part = (x) => !ONLY || ONLY.includes(x);
// The whole set takes a quarter of an hour or more. Every push runs a short one: the failure is injected at about 60
// operations spread over the night instead of at every one, and the two largest pools are left out. LNEXT_FULL=1 runs all.
const FULL = process.env.LNEXT_FULL === "1";
const every = (ops) => (FULL ? 1 : Math.max(1, Math.floor(ops / 60)));

// ---- the KV (as test/lnext2_r2.test.mjs: key-ordered list, 1000 a page and a cursor, metadata on list, bulk get of 100
// keys as one operation, the call past the limit throws, a failure at the N-th operation). Added: a lazy pool, whose
// values are made when read (a pool of 1,000,000 keys without 1,000,000 stored values), loaded in one sort.
function cfKV(seed) {
  const store = new Map(seed ? [...seed.store].map(([k, e]) => [k, { ...e }]) : []);
  let sorted = seed ? seed.sorted.slice() : [];
  const lower = (x) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; } return lo; };
  const add = (k) => { if (!store.has(k)) sorted.splice(lower(k), 0, k); };
  const del = (k) => { if (store.has(k)) sorted.splice(lower(k), 1); };
  const s = { store, ops: 0, lists: 0, limit: Infinity, failAt: 0, gen: null };
  Object.defineProperty(s, "sorted", { get: () => sorted });
  const valOf = (k) => { const e = store.get(k); if (!e) return null; return e.v !== undefined ? e.v : s.gen(k); };
  const tick = () => {
    s.ops++;
    if (s.failAt && s.ops === s.failAt) throw new Error("injected failure at operation " + s.ops);
    if (s.ops > s.limit) throw new Error("Too many API requests by single worker invocation.");
  };
  s.binding = {
    async get(k) {
      tick();
      if (Array.isArray(k)) { if (k.length > 100) throw new Error("bulk get: at most 100 keys"); const m = new Map(); for (const x of k) m.set(x, valOf(x)); return m; }
      return valOf(k);
    },
    async getWithMetadata(k) { tick(); const e = store.get(k); return { value: valOf(k), metadata: e ? e.meta : null }; },
    async put(k, v, o) { tick(); add(k); store.set(k, { v: String(v), meta: o && o.metadata !== undefined ? o.metadata : null }); },
    async delete(k) { tick(); del(k); store.delete(k); },
    async list(opt = {}) {
      tick(); s.lists++;
      const p = opt.prefix || "";
      const from = lower(p);
      let end; { let lo = from, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m].startsWith(p) || sorted[m] < p) lo = m + 1; else hi = m; } end = lo; }
      const start = from + (opt.cursor ? Number(opt.cursor) : 0), lim = Math.min(opt.limit || 1000, 1000);
      const page = sorted.slice(start, Math.min(start + lim, end)), done = start + lim >= end;
      return { keys: page.map((name) => (store.get(name).meta ? { name, metadata: store.get(name).meta } : { name })), list_complete: done, cursor: done ? undefined : String(start + lim - from) };
    },
  };
  s.val = valOf;
  s.count = (p) => { let n = 0; for (let i = lower(p); i < sorted.length && sorted[i].startsWith(p); i++) n++; return n; };
  s.put = (k, v, meta = null) => { add(k); store.set(k, { v: typeof v === "string" ? v : JSON.stringify(v), meta }); };
  s.del = (k) => { del(k); store.delete(k); };
  s.lazy = (names, meta) => { for (const k of names) store.set(k, { v: undefined, meta }); sorted = sorted.concat(names); sorted.sort(); };
  return s;
}
async function night(kv, limit, envExtra = {}) {
  kv.ops = 0; kv.lists = 0; kv.limit = limit === null ? Infinity : limit;
  const env = { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_CHECKPOINT_WAIT_MS: "0", ...envExtra };
  if (limit !== null) env.LEDGER_KV_OPS_PER_RUN = String(limit);
  const logs = []; const o = console.log; console.log = (...a) => logs.push(a.map(String).join(" "));
  try { await worker.scheduled({}, env, { waitUntil() {} }); } catch (e) { logs.push("scheduled threw: " + (e && e.message)); } finally { console.log = o; }
  const ops = kv.ops; kv.limit = Infinity; kv.failAt = 0;
  return { ops, logs, lists: kv.lists, failed: logs.filter((l) => / failed:|threw:/.test(l)) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- a ledger as production writes it (jidec-chain-v1, a head checkpoint every 31 entries, anchored_by "schedule") ----
const T0 = Date.parse("2026-06-01T00:00:00Z");
const at = (i) => new Date(T0 + i * 1000).toISOString();
const eSha = (e, prev) => sha(canon(chainBody(e, prev)));
function chainFixture(seq, { every = 31, lastStated = Infinity, hole = 0 } = {}) {
  const kv = cfKV();
  let prev = "0".repeat(64);
  const names = [];
  for (let n = 1; n <= seq; n++) {
    let rc = JSON.stringify({ schema: "fixture-v0", n });
    if (n % every === 0 && n > 1 && n <= lastStated) {
      const marker = sha(canon({ n: n - 1, schema: "jidec-head-v1", prev_entry_sha256: prev, head: prev }));
      rc = JSON.stringify({ schema: "nenrin-head-checkpoint-v1", anchored_at: at(n), ledger_head: { chain: "jidec-chain-v1", n: n - 1, entry_sha256: prev, marker_sha256: marker }, note: "fixture" });
    }
    const e = { n, work: "fixture " + n, claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: at(n), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
    if (rc.includes("nenrin-head-checkpoint-v1")) e.anchored_by = "schedule";
    prev = eSha(e, prev);
    if (n === hole) continue;
    kv.store.set("entry:" + n, { v: JSON.stringify(e), meta: null }); names.push("entry:" + n);
    kv.store.set("hash:" + e.claim_sha256, { v: String(n), meta: null }); names.push("hash:" + e.claim_sha256);
  }
  kv.store.set("seq", { v: String(seq), meta: null }); names.push("seq");
  names.sort();
  const so = kv.sorted; for (const k of names) so.push(k);
  return kv;
}
function trueHead(kv, m) {
  let prev = "0".repeat(64);
  for (let n = 1; n <= m; n++) {
    const raw = kv.val("entry:" + n); if (!raw) return { broken_at: n, head: prev };
    const e = JSON.parse(raw); if (e.n !== n || typeof e.claim_sha256 !== "string") return { broken_at: n, head: prev };
    prev = eSha(e, prev);
  }
  return { ok: true, head: prev };
}
function newEntries(kv, from) {
  const out = []; const top = Number(kv.val("seq") || 0);
  for (let n = from; n <= top; n++) { const raw = kv.val("entry:" + n); if (!raw) continue; const e = JSON.parse(raw); let r = null; try { r = JSON.parse(e.record_canonical); } catch (_e) { r = null; } out.push({ n, e, r }); }
  return out;
}

// ---- pool values (the shapes of test/lnext2_r2.test.mjs) -----------------------------------------------------------
const hex = (i, lead = "") => (lead + sha("lnext2b/" + i)).slice(0, 64);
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
// A task pool of n keys, all received at one time after `genuine`, whose id sorts last; values made when read.
function lazyTaskPool(kv, n, tag) {
  const P = "nenrin:tw:pending:";
  const names = new Array(n);
  for (let i = 0; i < n; i++) names[i] = P + hex(tag + i, "0");
  const meta = { t: rat(0) };
  kv.gen = (k) => (k.startsWith(P) ? JSON.stringify(TK(k.slice(P.length))) : null);
  kv.lazy(names, meta);
  const g = hex(tag + "genuine", "f");
  kv.put(P + g, TK(g), { t: rat(-1) });
  return g;
}
const anchoredCount = (kv, pool, ids) => ids.filter((id) => kv.val(PFX[pool] + "anchored:" + id) !== null).length;
const walkLog = (r) => r.logs.filter((l) => /^chain walk|^head checkpoint/.test(l)).map((l) => l.slice(0, 200)).join(" || ");

// =================================================================================================================
// D. the default limit
if (part("D")) {
  chk("D1 KV_OPS_PER_RUN is 9,000 and is the limit when env names none", PB.KV_OPS_PER_RUN === 9000 && PB.opsLimit({}) === 9000, String(PB.KV_OPS_PER_RUN) + " / " + PB.opsLimit({}));
  const kv = chainFixture(600);
  const ids = { wit: fill(kv, "wit", 600, "dw"), task: fill(kv, "task", 1500, "dk") };
  const r = await night(kv, null);
  chk("D2 a night with no LEDGER_KV_OPS_PER_RUN uses more than 1,000 operations and anchors both pools (600 + 1,500)", r.ops > 1000 && r.ops <= 9000 && anchoredCount(kv, "wit", ids.wit) === 600 && anchoredCount(kv, "task", ids.task) === 1500 && r.failed.length === 0, "ops " + r.ops + ", wit " + anchoredCount(kv, "wit", ids.wit) + ", task " + anchoredCount(kv, "task", ids.task));
}

// =================================================================================================================
// W. the walk
if (part("W")) {
  for (const LIM of LIMITS) {
    // L-3: an entry removed below the newest stated head
    const kv = chainFixture(600);
    kv.del("entry:100");
    const ids = fill(kv, "wit", 50, "w3-" + LIM);
    const r = await night(kv, LIM);
    const wb = newEntries(kv, 601).find((x) => x.r && x.r.schema === SCHEMA.wit);
    const cp = newEntries(kv, 601).find((x) => x.r && x.r.schema === "nenrin-head-checkpoint-v1");
    chk("W1 limit " + LIM + ": entry 100 removed below the stated head: the batch says broken_at 100, last_linked 99, no checkpoint is written, the pool is anchored", !!wb && wb.r.ledger_head && wb.r.ledger_head.broken_at === 100 && wb.r.ledger_head.last_linked === 99 && !cp && anchoredCount(kv, "wit", ids) === 50, (wb ? JSON.stringify(wb.r.ledger_head).slice(0, 120) : "no batch") + " | " + walkLog(r));
    // L-3: an entry changed below the newest stated head (created_at)
    const k2 = chainFixture(600);
    const e = JSON.parse(k2.val("entry:100")); e.created_at = "2026-07-01T00:00:00.000Z"; k2.put("entry:100", JSON.stringify(e));
    const ids2 = fill(k2, "wit", 50, "w4-" + LIM);
    const r2 = await night(k2, LIM);
    const wb2 = newEntries(k2, 601).find((x) => x.r && x.r.schema === SCHEMA.wit);
    chk("W2 limit " + LIM + ": entry 100 changed below the stated head: the batch states the head of the chain as it now is, and the log says the stated head differs", !!wb2 && wb2.r.ledger_head.entry_sha256 === trueHead(k2, 600).head && r2.logs.some((l) => /differs from the walk from the root/.test(l)) && anchoredCount(k2, "wit", ids2) === 50, (wb2 ? JSON.stringify(wb2.r.ledger_head).slice(0, 120) : "no batch") + " | " + walkLog(r2));
  }
  // the log says which walk the night made (from the root within half the limit; from the stated head past it)
  {
    const kv = chainFixture(14000, { every: 31 });
    fill(kv, "wit", 20, "wfrom");
    const r1 = await night(cfKV(kv), 1000), r9 = await night(cfKV(kv), 9000);
    chk("W3 seq 14,000: limit 1,000 walks from the stated head (560 operations from the root is more than half), limit 9,000 from the root", r1.logs.some((l) => /"from":"stated"/.test(l)) && r9.logs.some((l) => /"from":"root"/.test(l)), walkLog(r1) + " ## " + walkLog(r9));
  }
  // neither way reaches: a hole at 500, no head stated after it, seq 14,000, limit 1,000
  {
    const kv = chainFixture(14000, { lastStated: 499, hole: 500 });
    const ids = fill(kv, "wit", 50, "wun");
    const r = await night(kv, 1000);
    const wb = newEntries(kv, 14001).find((x) => x.r && x.r.schema === SCHEMA.wit);
    const cp = newEntries(kv, 14001).find((x) => x.r && x.r.schema === "nenrin-head-checkpoint-v1");
    chk("W4 limit 1,000, a hole at 500 and seq 14,000 (red team r2 L-2): the witness pool is anchored, the batch states ledger_head null, no checkpoint, and the log says why", anchoredCount(kv, "wit", ids) === 50 && !!wb && wb.r.ledger_head === null && !cp && r.logs.some((l) => /head checkpoint:.*could not be reached/.test(l)) && r.ops <= 1000, (wb ? JSON.stringify(wb.r.ledger_head) : "no batch") + ", anchored " + anchoredCount(kv, "wit", ids) + " | " + walkLog(r));
  }
  // the walk from the root keeps only the newest entries (large batch entries deep in the chain are hashed and dropped)
  {
    const kv = chainFixture(1000);
    // three 15 MB entries at 1001..1003, then 200 more ordinary entries
    let prev = trueHead(kv, 1000).head;
    for (let b = 0; b < 3; b++) {
      const n = 1001 + b;
      const recs = []; for (let i = 0; i < 500; i++) recs.push({ evidence_id: hex("big-" + n + "-" + i), task_id: "t", hop_seq: 0, witness_id: "w", verdict: "P".repeat(31000), witness_sig: false, edge_sig: false });
      const rc = JSON.stringify({ schema: "nenrin-task-witness-batch-v1", anchored_at: rat(b), count: 500, records: recs });
      const e = { n, work: "big", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: rat(b), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null, anchored_by: "schedule" };
      prev = eSha(e, prev); kv.put("entry:" + n, JSON.stringify(e)); kv.put("hash:" + e.claim_sha256, String(n));
    }
    for (let n = 1004; n <= 1203; n++) {
      const rc = JSON.stringify({ schema: "fixture-v0", n });
      const e = { n, work: "f", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: at(n), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
      prev = eSha(e, prev); kv.put("entry:" + n, JSON.stringify(e)); kv.put("hash:" + e.claim_sha256, String(n));
    }
    kv.put("seq", "1203");
    const budget = PB.kvBudget(kv.binding, 9000); budget.night = PB.nightCache();
    const w = await PB.walkHead(budget.kv, budget.night, 1203, { cap: 4500 });
    const keys = [...budget.night.entries.keys()];
    let longest = 0; for (const [, d] of budget.night.entries) for (const x of (d && d.rec && d.rec.records) || []) for (const v of Object.values(x || {})) if (typeof v === "string" && v.length > longest) longest = v.length;
    chk("W5 the walk from the root over 1,203 entries (three of 15 MB at 1,001..1,003) states the true head and keeps only the newest 64 entries, as digests", w.ok && w.head === trueHead(kv, 1203).head && keys.length <= 64 && Math.min(...keys) >= 1140 && longest <= 128, "ok " + w.ok + ", kept " + keys.length + " (from " + Math.min(...keys) + "), longest " + longest + ", ops " + budget.used());
  }
}

// =================================================================================================================
// P. the listing
if (part("P")) {
  // the night keeps a bounded set of rows (r2a kept every key: 0.32 KB a key, 128 MB at about 400,000)
  {
    const kv = chainFixture(100);
    const g = lazyTaskPool(kv, 400000, "p1-");
    const budget = PB.kvBudget(kv.binding, 9000); budget.night = PB.nightCache();
    const env = { LEDGER: budget.kv, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_KV_OPS_PER_RUN: "9000" };
    await anchorTaskWitnessPool(env, "https://ledger.horizonshield.dev", "schedule", budget);
    const st = budget.night.pools.get("nenrin:tw:pending:");
    const held = st ? (st.live ? st.live.length : 0) + (Array.isArray(st.keys) ? st.keys.length : 0) + (Array.isArray(st.buf) ? st.buf.length : 0) : -1;
    chk("P1 a task pool of 400,001 keys: the night holds at most 5,000 rows after listing it, and the oldest record (id sorts last) is in the batch", held >= 0 && held <= 5000 && kv.val("nenrin:tw:anchored:" + g) !== null, "rows held " + held + ", ops " + budget.used());
  }
  // a pool too large to list in one run: batched from what was listed, and the run says so
  {
    const kv = chainFixture(600);
    lazyTaskPool(kv, 1000000, "p2-");
    const r = await night(kv, 1000);
    const top = Number(kv.val("seq"));
    const tb = newEntries(kv, 601).filter((x) => x.r && x.r.schema === SCHEMA.task);
    const n = tb.reduce((a, x) => a + x.r.records.length, 0);
    chk("P2 limit 1,000, a task pool of 1,000,001 keys (more than one run can list): the night anchors task records, says more is in the pool, under the limit", n > 0 && r.logs.some((l) => /more in the pool than tonight lists|more_in_pool/.test(l)) && r.ops <= 1000 && r.failed.length === 0, n + " anchored in " + tb.length + " batches, ops " + r.ops + ", lists " + r.lists + ", seq " + top);
  }
}

// =================================================================================================================
// U. <pool>:unreadable:
if (part("U")) {
  const kv = chainFixture(100);
  const bad = {}; const good = {};
  for (const p of Object.keys(PFX)) {
    const id = hex("bad-" + p);
    bad[p] = { id, bytes: "{not json " + p + "é" };
    kv.put(PFX[p] + "pending:" + id, bad[p].bytes, { t: rat(0) });
    good[p] = fill(kv, p, 3, "good-" + p, 1);
  }
  const r = await night(kv, 1000);
  const rows = Object.keys(PFX).map((p) => {
    const moved = kv.val(PFX[p] + "unreadable:" + bad[p].id);
    return { p, moved: moved === bad[p].bytes, gone: kv.val(PFX[p] + "pending:" + bad[p].id) === null, anchored: anchoredCount(kv, p, good[p]) === 3 };
  });
  chk("U1 in all six pools a value that is not a record moves to <pool>:unreadable:<id> with its bytes unchanged, leaves the pending prefix, and the pool's records are anchored (the task pool's name stays nenrin:tw:unreadable:)", rows.every((x) => x.moved && x.gone && x.anchored), rows.map((x) => x.p + (x.moved ? "" : " not-moved") + (x.gone ? "" : " still-pending") + (x.anchored ? "" : " not-anchored")).join(", ") + " | " + r.failed.join(" "));
}

// =================================================================================================================
// S. small ones
if (part("S")) {
  {
    const kv = cfKV(); kv.put("seq", "0");
    const res = await worker.fetch(new Request("https://ledger.horizonshield.dev/health"), { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN }, { waitUntil() {} });
    const j = await res.json();
    chk("S1 /health says chain_read prefetch-bulk-20270102", j.chain_read === "prefetch-bulk-20270102", String(j.chain_read));
  }
  {
    const kv = cfKV();
    const b = kv.binding;
    const env = { LEDGER: { ...b, get: async () => { throw new Error("kv-secret-detail-91c2"); }, put: async () => { throw new Error("kv-secret-detail-91c2"); }, list: async () => { throw new Error("kv-secret-detail-91c2"); } }, LEDGER_ADMIN_TOKEN: TOKEN };
    const o = { task_id: "s2", hop: { seq: 0, from: "https://a.agent.example", to: "https://b.agent.example" }, prev_evidence_id: null, conduct: { verdict: "PASS" }, witness_id: "https://w.agent.example" };
    const logs = []; const ol = console.log; console.log = (...a) => logs.push(a.map(String).join(" "));
    let res, text;
    try {
      res = await worker.fetch(new Request("https://ledger.horizonshield.dev/witness/task?task_id=s2", { method: "GET" }), env, { waitUntil() {} });
      text = await res.text();
    } finally { console.log = ol; }
    let j = null; try { j = JSON.parse(text); } catch (_e) { j = null; }
    chk("S2 a throw inside the task route: 500 JSON task_witness_internal, the answer carries no exception text, the log does", res.status === 500 && j && j.error === "task_witness_internal" && !("detail" in j) && !text.includes("kv-secret-detail-91c2") && logs.some((l) => l.includes("kv-secret-detail-91c2")), res.status + " " + String(text).slice(0, 160));
  }
  {
    const kv = cfKV();
    for (let i = 0; i < 2500; i++) kv.put("lk:" + String(i).padStart(5, "0"), "1");
    const a = await PB.listAllKeys(kv.binding, "lk:", 1500);
    const b = await PB.listAllKeys(kv.binding, "lk:");
    chk("S3 listAllKeys past its count says more (true), and listed to the end says no more (false)", a.length >= 1500 && a.length < 2500 && a.more === true && b.length === 2500 && b.more === false, a.length + " more=" + a.more + ", " + b.length + " more=" + b.more);
  }
}

// =================================================================================================================
// T. the paper's targets
if (part("T")) {
  // seq: the witness pool of 200 on the first night (seq 5,000 at 1,000: one or two nights), true heads, under the limit
  const SEQS = [40, 400, 5000, 12400, 28951, 100000];
  for (const seq of SEQS) {
    const base = chainFixture(seq);
    for (const LIM of LIMITS) {
      const kv = cfKV(base);
      const ids = fill(kv, "wit", 200, "t" + seq + "-");
      const r = await night(kv, LIM);
      let got = anchoredCount(kv, "wit", ids), nights = 1;
      if (got < 200) { await sleep(2); await night(kv, LIM); nights = 2; got = anchoredCount(kv, "wit", ids); }
      const ents = newEntries(kv, seq + 1);
      const wb = ents.find((x) => x.r && x.r.schema === SCHEMA.wit);
      const cp = ents.find((x) => x.r && x.r.schema === "nenrin-head-checkpoint-v1");
      const headOk = !!wb && wb.r.ledger_head && wb.r.ledger_head.n === seq && wb.r.ledger_head.entry_sha256 === trueHead(kv, seq).head;
      const cpOk = !!cp && cp.r.ledger_head.entry_sha256 === trueHead(kv, cp.n - 1).head;
      const need = seq === 5000 && LIM === 1000 ? 2 : 1;
      chk("T1 limit " + LIM + ", seq " + seq + ": the witness pool of 200 within " + need + " night(s), true heads, under the limit", got === 200 && nights <= need && headOk && cpOk && r.ops <= LIM && r.failed.length === 0, got + "/200 in " + nights + ", ops " + r.ops + " | " + walkLog(r));
    }
  }
  // the task pool: the oldest record (its id sorts last) on the first night, under the limit
  for (const N of FULL ? [2000, 20000, 150000, 400000] : [2000, 20000]) {
    for (const LIM of LIMITS) {
      const kv = chainFixture(600);
      const g = lazyTaskPool(kv, N, "tp" + N + "-");
      const r = await night(kv, LIM);
      chk("T2 limit " + LIM + ", task pool " + N + ": the oldest record is anchored on the first night, under the limit", kv.val("nenrin:tw:anchored:" + g) !== null && r.ops <= LIM && r.failed.length === 0, "ops " + r.ops + ", lists " + r.lists);
    }
  }
}

// =================================================================================================================
// F. a failure at the N-th KV operation, at both limits, every N
if (part("F")) {
  function batchesOf(kv, pool, from) {
    return newEntries(kv, from).filter((x) => x.r && x.r.schema === SCHEMA[pool]).map((x) => ({ n: x.n, ids: x.r.records.map((y) => y[IDF[pool]]) }));
  }
  for (const LIM of LIMITS) {
    const SEQ = 900;
    const base = chainFixture(SEQ);
    const g = hex("crash-genuine", "f"); base.put("nenrin:tw:pending:" + g, TK(g), { t: rat(-1) });
    const ids = { wit: fill(base, "wit", 60, "cw"), task: [g, ...fill(base, "task", 1100, "ck", 0, "0")], agr: fill(base, "agr", 40, "ca"), tpin: fill(base, "tpin", 20, "ct"), vpin: fill(base, "vpin", 20, "cv"), slotw: fill(base, "slotw", 20, "cs") };
    base.put("wit:pending:" + hex("crash-bad"), "{not json", { t: rat(5) });
    const clean = await night(cfKV(base), LIM);
    const bad = []; let runs = 0;
    const step = every(clean.ops);
    for (let N = 1; N <= clean.ops; N += step) {
      runs++;
      const kv = cfKV(base);
      kv.failAt = N;
      await night(kv, LIM);
      for (let k = 0; k < 12 && Object.keys(ids).some((p) => kv.count(PFX[p] + "pending:")); k++) { await sleep(2); await night(kv, LIM); }
      for (const p of Object.keys(ids)) {
        const bs = batchesOf(kv, p, SEQ + 1);
        const l = bs.flatMap((x) => x.ids);
        const once = l.length === ids[p].length && new Set(l).size === l.length;
        const marks = ids[p].every((id) => { const a = kv.val(PFX[p] + "anchored:" + id); if (!a) return false; const n = JSON.parse(a).n; return bs.some((x) => x.n === n && x.ids.includes(id)); });
        if (!once || !marks || kv.count(PFX[p] + "pending:")) bad.push("N=" + N + " " + p + (once ? "" : " listed " + l.length + "/" + ids[p].length) + (marks ? "" : " marks") + (kv.count(PFX[p] + "pending:") ? " pending " + kv.count(PFX[p] + "pending:") : ""));
      }
      if (kv.val("wit:unreadable:" + hex("crash-bad")) !== "{not json") bad.push("N=" + N + " the unreadable value was not kept");
      const top = Number(kv.val("seq"));
      if (!trueHead(kv, top).ok) bad.push("N=" + N + " chain broken");
      const heads = newEntries(kv, SEQ + 1).filter((x) => x.r && x.r.ledger_head && x.r.ledger_head.entry_sha256);
      if (heads.some((x) => trueHead(kv, x.r.ledger_head.n).head !== x.r.ledger_head.entry_sha256)) bad.push("N=" + N + " a false head");
    }
    chk("F limit " + LIM + ", seq " + SEQ + ": a failure at operation N of the first night (" + (step === 1 ? "every N" : "every " + step + "th N") + ", 1.." + clean.ops + "): the next nights anchor every record in one batch, once, its mark pointing at it, the unreadable value kept, every stated head true, the chain whole", bad.length === 0 && clean.failed.length === 0 && runs === Math.ceil(clean.ops / step), runs + " runs, " + bad.length + " bad: " + bad.slice(0, 5).join("; ") + (clean.failed.length ? " | clean night failed: " + clean.failed.join(" ") : ""));
  }
}

process.exitCode = chk.done() ? 1 : 0;
