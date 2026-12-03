// test/checkpoint_lag.test.mjs: the daily head checkpoint covers the entries its own run wrote (2026-11-27).
//
// Run: node test/checkpoint_lag.test.mjs   (no network, no production; KV and the Durable Object are in memory)
//
// What this guards. On 2026-11-26 the 00:30 UTC run wrote entries 384..386 and then checkpoint 387 for 1..383; on
// 11-27 it wrote 389..391 and then checkpoint 392 for 1..388. The pools append through the sequencer (the Durable
// Object), which writes KV from its own isolate. The checkpoint took its range from the KV seq read in the worker's
// isolate, where KV keeps a read for 60 seconds, and the run had read seq (for the witness batch's ledger_head)
// before its first append. The KV below gives the worker that view: a key it has read keeps the value it read for
// the rest of the run, and keys can be held back (not readable here yet) for a number of reads. The sequencer reads
// and writes the store itself. On the code before the fix the checkpoint states 1..5 after a run that wrote entry 6;
// with the fix it states 1..6.

import { createHash } from "node:crypto";
import { loadWorker, checker } from "./load.mjs";
import { AgreementDedupeDO } from "../nenrin/agreement-v0/agreement_intake.mjs";
import { walkChain } from "../src/chain_v1.mjs";

const worker = await loadWorker("src/worker.js");
const chk = checker("hs-ledger head checkpoint lag");
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const canon = (o) => "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + JSON.stringify(o[k])).join(",") + "}";

function entries(k) {
  const out = [];
  for (let n = 1; n <= k; n++) {
    const rc = JSON.stringify({ schema: "example", n });
    out.push({ n, work: "w" + n, claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: "2026-11-2" + (n % 10) + "T00:00:00.000Z", ots_status: "confirmed", bitcoin_block: 977000 + n });
  }
  return out;
}

// One store, two views: the worker's (keeps what it read, may not see a key yet) and the sequencer's (the store itself).
function views(es) {
  const store = new Map([["seq", String(es.length)], ...es.map((e) => ["entry:" + e.n, JSON.stringify(e)])]);
  const kept = new Map();
  const hold = new Map();
  const list = async (opt) => {
    const pre = (opt && opt.prefix) || "";
    return { keys: [...store.keys()].filter((k) => k.startsWith(pre)).sort().map((name) => ({ name })), list_complete: true };
  };
  const reads = [];
  const workerView = {
    get: async (k) => {
      reads.push(k);
      if (hold.has(k)) {
        const left = hold.get(k);
        if (left === Infinity || left > 0) { hold.set(k, left - 1); return null; }
        hold.delete(k);
      }
      if (kept.has(k)) return kept.get(k);
      const v = store.has(k) ? store.get(k) : null;
      if (v !== null) kept.set(k, v);
      return v;
    },
    put: async (k, v) => { store.set(k, String(v)); kept.set(k, String(v)); },
    delete: async (k) => { store.delete(k); kept.delete(k); },
    list,
  };
  const sequencerView = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list,
  };
  return { store, kept, hold, reads, workerView, sequencerView };
}
function fakeState() {
  const m = new Map();
  let chain = Promise.resolve();
  return {
    storage: { get: async (k) => m.get(k), put: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => { m.delete(k); } },
    blockConcurrencyWhile(fn) { const p = chain.then(() => fn()); chain = p.catch(() => {}); return p; },
  };
}
function namespace(doEnv, broken) {
  const inst = new Map();
  return {
    idFromName: (name) => String(name),
    get: (id) => {
      if (!inst.has(id)) inst.set(id, new AgreementDedupeDO(fakeState(), doEnv));
      const o = inst.get(id);
      return { fetch: (u, init) => (broken && String(u).endsWith(broken) ? Promise.resolve(new Response("{}", { status: 500 })) : o.fetch(new Request(u, init))) };
    },
  };
}
// A ledger of k entries, one witness record waiting for the day's batch, and the worker wired as in production.
function day(k, opt = {}) {
  const es = entries(k);
  const v = views(es);
  v.store.set("wit:pending:" + "a".repeat(64), JSON.stringify({ sha: "a".repeat(64), purpose: "p", witness_name: "w", vantage: "v", signed: false }));
  const env = { LEDGER: v.workerView, LEDGER_CHECKPOINT_WAIT_MS: "1" };
  if (!opt.noSequencer) env.AGREEMENT_DEDUPE_DO = namespace({ LEDGER: v.sequencerView }, opt.brokenPath);
  return { es, v, env };
}
const entry = (v, n) => { const s = v.store.get("entry:" + n); return s ? JSON.parse(s) : null; };
const record = (e) => (e && e.record_canonical ? JSON.parse(e.record_canonical) : null);
function headOf(v, upTo) {
  let prev = "0".repeat(64);
  for (let n = 1; n <= upTo; n++) {
    const e = entry(v, n);
    const b = { n: e.n, claim_sha256: e.claim_sha256, prev_entry_sha256: prev };
    if (e.schema) b.schema = e.schema;
    if (e.created_at) b.created_at = e.created_at;
    prev = sha(canon(b));
  }
  return prev;
}
const run = async (env) => worker.scheduled({}, env, { waitUntil() {} });

// 1. The run reads seq before its first append, appends the witness batch (entry 6) through the sequencer, then writes
//    the checkpoint. The worker's KV view still answers seq 5.
{
  const { v, env } = day(5);
  await run(env);
  const b6 = record(entry(v, 6));
  const c7 = record(entry(v, 7));
  chk("1 the day's batch is entry 6 and the worker's view of seq is still 5 (the read it kept)",
    b6 && b6.schema === "nenrin-witness-batch-v1" && v.kept.get("seq") === "5" && v.store.get("seq") === "7", JSON.stringify([b6 && b6.schema, v.kept.get("seq"), v.store.get("seq")]));
  chk("1 the checkpoint is entry 7 and states the head of 1..6, the run's own batch included",
    c7 && c7.schema === "nenrin-head-checkpoint-v1" && c7.ledger_head.n === 6 && c7.ledger_head.entry_sha256 === headOf(v, 6), JSON.stringify(c7 && c7.ledger_head));
  chk("1 its work line says 1..6", entry(v, 7).work === "NENRIN head checkpoint (entries 1..6)", entry(v, 7).work);
  const w = await walkChain(async (n) => entry(v, n), 7);
  chk("1 the chain walks 1..7", w.ok && w.n === 7, JSON.stringify(w));
  await run(env);
  chk("1 the next idle run writes nothing (the last entry is the checkpoint, read through the sequencer's count)", v.store.get("seq") === "7" && !v.store.has("entry:8"));
}

// 2. Entry 6 is not readable from the worker's isolate for its first two reads: the checkpoint waits for it.
{
  const { v, env } = day(5);
  const put = v.sequencerView.put;
  v.sequencerView.put = async (k, val) => { await put(k, val); if (k === "entry:6") v.hold.set("entry:6", 2); };
  await run(env);
  const c7 = record(entry(v, 7));
  chk("2 entry 6 held back for two reads: the checkpoint waited and states 1..6", c7 && c7.ledger_head.n === 6 && c7.ledger_head.entry_sha256 === headOf(v, 6), JSON.stringify(c7 && c7.ledger_head));
}

// 3. Entry 6 is never readable from the worker's isolate during the run: the checkpoint states what it could read.
{
  const { v, env } = day(5);
  const put = v.sequencerView.put;
  v.sequencerView.put = async (k, val) => { await put(k, val); if (k === "entry:6") v.hold.set("entry:6", Infinity); };
  await run(env);
  const c7 = record(entry(v, 7));
  chk("3 entry 6 never readable here: the checkpoint states 1..5, which is true", c7 && c7.ledger_head.n === 5 && c7.ledger_head.entry_sha256 === headOf(v, 5), JSON.stringify(c7 && c7.ledger_head));
  chk("3 it is still appended after entry 6 (the sequencer's number)", v.store.get("seq") === "7");
}

// 4. A hole below what KV already showed is a hole in the ledger: not stamped, as before the fix.
{
  const { v, env } = day(5);
  v.store.delete("entry:3");
  await run(env);
  const after = Number(v.store.get("seq"));
  const last = record(entry(v, after));
  chk("4 a missing entry 3: no checkpoint is written", !(last && last.schema === "nenrin-head-checkpoint-v1"), JSON.stringify(last && last.schema));
}

// 5. The sequencer does not answer its count: the checkpoint has only the KV seq, as before the fix (it trails).
{
  const { v, env } = day(5, { brokenPath: "/ledger-seq" });
  await run(env);
  const c7 = record(entry(v, 7));
  chk("5 /ledger-seq answers 500: the checkpoint falls back to the KV seq it can read (1..5), and is still written",
    c7 && c7.schema === "nenrin-head-checkpoint-v1" && c7.ledger_head.n === 5, JSON.stringify(c7 && c7.ledger_head));
}

// 6. No sequencer bound (the unit tests' env, a local run): the old KV sequence, and its own writes are readable.
{
  const { v, env } = day(5, { noSequencer: true });
  await run(env);
  const c7 = record(entry(v, 7));
  chk("6 no sequencer: batch 6 and checkpoint 7 for 1..6, as the KV sequence writes and reads its own keys",
    c7 && c7.ledger_head.n === 6 && v.store.get("seq") === "7", JSON.stringify([c7 && c7.ledger_head, v.store.get("seq")]));
}

// 7. The sequencer's count waits for an append in flight: it is never taken from the middle of one.
{
  const { v, env } = day(5);
  const ns = env.AGREEMENT_DEDUPE_DO;
  const stub = ns.get(ns.idFromName("ledger:seq"));
  const rc = JSON.stringify({ schema: "example", n: "x" });
  const h = sha(rc);
  const e = { n: 0, work: "x", claim_sha256: h, record_canonical: rc, schema: "v0-plain", created_at: "2026-11-27T00:30:00.000Z", ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
  let release;
  const gate = new Promise((r) => { release = r; });
  const put = v.sequencerView.put;
  v.sequencerView.put = async (k, val) => { if (k === "entry:6") await gate; return put(k, val); };
  const post = (path, body) => stub.fetch("https://ledger-seq" + path, { method: "POST", headers: { "content-type": "application/json" }, body }).then((r) => r.json());
  const pa = post("/ledger-append", JSON.stringify({ h, entry: e }));
  await new Promise((r) => setTimeout(r, 20));
  const ps = post("/ledger-seq", "{}");
  const early = await Promise.race([ps.then(() => "answered"), new Promise((r) => setTimeout(() => r("waiting"), 50))]);
  release();
  const [ra, rs] = await Promise.all([pa, ps]);
  chk("7 a count asked while an append is inside the sequencer waits for it, and includes it", early === "waiting" && ra.n === 6 && rs.seq === 6, JSON.stringify([early, ra, rs]));
}

// 8. GET /health says which build is live (the sequencer mark that ops/prod_fix_check.sh reads is unchanged).
{
  const { env } = day(1);
  const r = await worker.fetch(new Request("https://hs-ledger.example.dev/health"), env, { waitUntil() {} });
  const j = await r.json();
  chk("8 /health carries checkpoint_range sequencer-count-20261127 and still sequencer do-serialized-20261013",
    r.status === 200 && j.checkpoint_range === "sequencer-count-20261127" && j.sequencer === "do-serialized-20261013", JSON.stringify([j.checkpoint_range, j.sequencer]));
}

process.exit(chk.done() ? 1 : 0);
