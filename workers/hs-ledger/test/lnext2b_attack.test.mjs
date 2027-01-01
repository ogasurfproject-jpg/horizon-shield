// test/lnext2b_attack.test.mjs : the red team round on LNEXT2b (2027-01). Written to fail on the 2b tree (1b3e8d87) and
// pass after the red team patch. The harness is the one of test/lnext2b.test.mjs (copied: that file is not a module).
//   X1  red team r2 M-2 again: the night's FIRST bulk call of entries refused for size (a night from the stated head reads
//       the newest entries first) no longer makes the whole night read one key at a time
//   X2  the walk from the root spends at most rootCap: large entries no longer let it eat the pools' share and leave the
//       night with ledger_head null and no checkpoint
//   X3  a value set aside under <pool>:unreadable: (or a pending value that is not a record) is answered 404 set_aside
//       by GET /witness/{sha}, /evidence/trace|vouch|slot/{sha}, and /agreement/{sha} says status set_aside: no 500, no
//       "pending" for ever
// Run: node test/lnext2b_attack.test.mjs   (offline, about a minute)
// Run: node test/lnext2b.test.mjs   (offline, a few minutes; the largest pool is 1,000,000 keys)
import { loadWorker, checker } from "./load.mjs";
import { canon, chainBody } from "../src/chain_v1.mjs";
import * as PB from "../src/pool_batch.mjs";
import { createHash } from "node:crypto";

const worker = await loadWorker("src/worker.js");
const { anchorTaskWitnessPool } = await import("../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs");
const chk = checker("hs-ledger LNEXT2b red team");
const TOKEN = "t".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");
globalThis.fetch = async () => new Response("{}", { status: 404 });
const LIMITS = [1000, 9000];
const ONLY = process.env.LNEXT2B_ONLY || "";   // a letter (D W P U S T F) to run one part while working
const part = (x) => !ONLY || ONLY.includes(x);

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


// ---- added: append entries to a fixture, a head checkpoint record, a bulk get capped in size -----------------------
function appendEntries(kv, from, to, spec = () => null) {
  let prev = trueHead(kv, from - 1).head;
  for (let n = from; n <= to; n++) {
    const s = spec(n, prev) || {};
    const rc = s.rc || JSON.stringify({ schema: "fixture-v0", n });
    const e = { n, work: "f " + n, claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: at(n), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
    if (s.anchored_by) e.anchored_by = s.anchored_by;
    prev = eSha(e, prev);
    kv.put("entry:" + n, JSON.stringify(e)); kv.put("hash:" + e.claim_sha256, String(n));
  }
  kv.put("seq", String(to));
}
function checkpointRc(n, prev) {
  const marker = sha(canon({ n: n - 1, schema: "jidec-head-v1", prev_entry_sha256: prev, head: prev }));
  return JSON.stringify({ schema: "nenrin-head-checkpoint-v1", anchored_at: at(n), ledger_head: { chain: "jidec-chain-v1", n: n - 1, entry_sha256: prev, marker_sha256: marker }, note: "fixture" });
}
// a bulk get answers at most 25 MiB; `big` names keys counted as 15 MB batch entries (without holding 15 MB)
function capBulk(kv, big) {
  const b = kv.binding; const orig = b.get.bind(b);
  b.get = async (k) => {
    if (Array.isArray(k)) {
      let size = 0; for (const x of k) { if (big.has(x)) size += 15e6; else { const v = kv.val(x); size += v ? v.length : 0; } }
      if (size > 25 * 1024 * 1024) { kv.ops++; if (kv.ops > kv.limit) throw new Error("Too many API requests by single worker invocation."); throw new Error("bulk answer too large"); }
    }
    return orig(k);
  };
  return kv;
}
const DAILY = { wit: 500, task: 2000, agr: 500, tpin: 200, vpin: 200, slotw: 200 };

// X1
{
  const B = chainFixture(636);
  appendEntries(B, 637, 700, (n, prev) => (n === 700 ? { rc: checkpointRc(n, prev), anchored_by: "schedule" } : n === 640 || n === 645 ? { rc: JSON.stringify({ schema: "nenrin-task-witness-batch-v1", n, records: [] }), anchored_by: "schedule" } : null));
  const got = [];
  for (const big of [[], [640, 645]]) {
    const kv = cfKV(B); capBulk(kv, new Set(big.map((n) => "entry:" + n)));
    const ids = { task: fill(kv, "task", 3000, "x1t"), wit: fill(kv, "wit", 600, "x1w") };
    const r = await night(kv, 1000);
    got.push({ n: anchoredCount(kv, "task", ids.task) + anchoredCount(kv, "wit", ids.wit), ops: r.ops, failed: r.failed.length });
  }
  chk("X1 limit 1,000, a night from the stated head whose first bulk call of entries is refused for size (two 15 MB entries among entries 637..661) anchors at least 9/10 of the same night with small entries", got[1].n >= 0.9 * got[0].n && got[1].ops <= 1000 && got[1].failed === 0, JSON.stringify(got));
}
// X2
{
  const SEQ = 6000;
  const B = chainFixture(SEQ);
  const kv = cfKV(B);
  const big = new Set(); for (let g = 1; g <= 180; g++) { const lo = 1 + g * 25; big.add("entry:" + (lo + 3)); big.add("entry:" + (lo + 9)); }
  capBulk(kv, big);
  const ids = {}; for (const [p, n] of Object.entries(DAILY)) ids[p] = fill(kv, p, n, "x2" + p);
  const r = await night(kv, 9000);
  const tot = Object.keys(ids).reduce((a, p) => a + anchoredCount(kv, p, ids[p]), 0);
  const ents = newEntries(kv, SEQ + 1);
  const wb = ents.find((x) => x.r && x.r.schema === SCHEMA.wit);
  const cp = ents.find((x) => x.r && x.r.schema === "nenrin-head-checkpoint-v1");
  chk("X2 limit 9,000, seq 6,000, 180 groups of 25 entries whose bulk call is refused for size, every pool at its daily cap: the witness batch states the true head, the checkpoint is written, every record of the night is anchored", !!wb && wb.r.ledger_head && wb.r.ledger_head.entry_sha256 === trueHead(kv, SEQ).head && !!cp && tot === 3600 && r.ops <= 9000 && r.failed.length === 0, "anchored " + tot + "/3600, head " + (wb ? JSON.stringify(wb.r.ledger_head).slice(0, 60) : "no batch") + ", checkpoint " + !!cp + ", ops " + r.ops + " | " + walkLog(r).slice(0, 160));
}
// X3
{
  const O = "https://ledger.horizonshield.dev";
  const kv = chainFixture(100);
  const ROUTE = { wit: (s) => "/witness/" + s, tpin: (s) => "/evidence/trace/" + s, vpin: (s) => "/evidence/vouch/" + s, slotw: (s) => "/evidence/slot/" + s };
  const cases = [];
  for (const p of Object.keys(ROUTE)) {
    const a = hex("x3a-" + p), b = hex("x3b-" + p);
    kv.put(PFX[p] + "pending:" + a, "{broken " + p, { t: rat(0) });
    kv.put(PFX[p] + "pending:" + b, JSON.stringify({ sha: "0".repeat(64) }), { t: rat(0) });
    cases.push({ p, a, b, good: fill(kv, p, 2, "x3g-" + p, 1) });
  }
  // an agreement the dedupe store holds, whose KV queue marker is not a record
  const ag = hex("x3-agr");
  const payload = { canonical_sha256: ag, record_canonical: "{}", report: { record_schema: "a2a-agreement-v0", verdict: "accepted" }, verifier_version: "t", recorder_domain: "x", submitted_at: rat(0), status: "pending_anchor" };
  kv.put("agr:pending:" + ag, "{broken agreement marker", { t: rat(0) });
  const DO = { idFromName: (x) => x, get: () => ({ fetch: async () => new Response(JSON.stringify({ stored: payload }), { headers: { "content-type": "application/json" } }) }) };
  const env = () => ({ LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN, AGREEMENT_DEDUPE_DO: DO });
  const ask = async (path) => { const res = await worker.fetch(new Request(O + path), env(), { waitUntil() {} }); let j = null; try { j = await res.json(); } catch (_e) { j = null; } return { status: res.status, j }; };
  const look = async (when) => {
    const out = [];
    for (const c of cases) for (const s of [c.a, c.b]) { const r = await ask(ROUTE[c.p](s)); out.push({ when, p: c.p, status: r.status, error: r.j && r.j.error, said: r.j && r.j.status }); }
    const g = await ask("/agreement/" + ag); out.push({ when, p: "agr", status: g.status, said: g.j && g.j.status });
    return out;
  };
  const before = await look("before");
  await night(kv, 1000);
  const moved = cases.every((c) => kv.val(PFX[c.p] + "unreadable:" + c.a) !== null && kv.val(PFX[c.p] + "unreadable:" + c.b) !== null) && kv.val("agr:unreadable:" + ag) !== null;
  const after = await look("after");
  const bad = [...before, ...after].filter((x) => x.p === "agr" ? (x.when === "after" ? x.said !== "set_aside" : x.status >= 500) : !(x.status === 404 && x.error === "set_aside"));
  chk("X3 values that are not records, before and after the night sets them aside: GET /witness, /evidence/trace, /evidence/vouch, /evidence/slot answer 404 set_aside (no 500, no pending); /agreement says set_aside, not pending_anchor", moved && bad.length === 0, "moved " + moved + ", wrong " + bad.length + ": " + JSON.stringify(bad.slice(0, 6)));
}

process.exitCode = chk.done() ? 1 : 0;
