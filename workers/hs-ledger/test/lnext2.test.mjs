// test/lnext2.test.mjs : the six fixes of LNEXT2 (2027-01), against a KV that behaves like Workers KV where it matters:
// list in key order, 1000 keys a page with a cursor, metadata kept with a key and returned by list, bulk get of up to
// 100 keys answered with a Map (one operation), and two switches: the operation limit of one invocation (the smaller
// published figure, 1,000; the call past it throws as the platform does) and a failure injected at the N-th operation.
//   1  the task pool: the whole pool, oldest receipt first, past the 1000-key page; a value with no receipt time first
//   2  the other pools: a value that does not parse, the order, no batch of 0, a run that stopped after its entry
//   3  KV operations: a loaded night stays under the limit, bulk reads, a failure at every operation of a night heals
//   4  the refund door: an input named "__proto__" is kept and the set is refused as INPUT_SET
//   5  strict_json: deeper than 200 is refused as too_deep
//   6  handle(): a throw no route catches is a JSON 500 that names no cause
// Run: node test/lnext2.test.mjs   (offline). Every case is written to fail on the tree before LNEXT2 and pass after it.
import { loadWorker, checker } from "./load.mjs";
import { evidenceId, canonical as canonObs } from "../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs";
import { anchorTaskWitnessPool } from "../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs";
import { parseStrict, checkCanonicalInput } from "../nenrin/task-delegation-bind-v0/strict_json.mjs";
import { anchorTracePinPool } from "../nenrin/trace-pin-v0/trace_pin_v0.mjs";
import { anchorVouchPinPool } from "../nenrin/vouch-pin-v0/vouch_pin_v0.mjs";
import { anchorSlotWitnessPool } from "../nenrin/slot-witness-v0/slot_witness_v0.mjs";
import { readRequest } from "../nenrin/refund-door-v0/refund_door_v0.mjs";
import { checkRefundCase, FILES as REFUND_FILES } from "../nenrin/musubi-v0/adapters/aps_receipt/adapter_aps_receipt.mjs";
import { createHash } from "node:crypto";

const worker = await loadWorker("src/worker.js");
const chk = checker("hs-ledger LNEXT2");
const ORIGIN = "https://ledger.horizonshield.dev";
const TOKEN = "t".repeat(64);
const sha = (s) => createHash("sha256").update(s).digest("hex");
globalThis.fetch = async () => new Response("{}", { status: 404 });
const quiet = async (f) => { const logs = []; const o = console.log; console.log = (...a) => logs.push(a.map(String).join(" ")); try { await f(); } finally { console.log = o; } return logs; };
const tryIt = async (f) => { try { return await f(); } catch (e) { return { thrown: String(e && e.message || e) }; } };

// ---- the KV ------------------------------------------------------------------------------------------------------
const LIMIT = 1000;
function cfKV(seed) {
  const store = new Map(seed ? [...seed.store].map(([k, e]) => [k, { ...e }]) : []);
  const s = { store, ops: 0, gets: 0, limit: Infinity, failAt: 0 };
  const tick = () => {
    s.ops++;
    if (s.failAt && s.ops === s.failAt) throw new Error("injected failure at operation " + s.ops);
    if (s.ops > s.limit) throw new Error("Too many API requests by single worker invocation.");
  };
  s.binding = {
    async get(k) {
      tick(); s.gets++;
      if (Array.isArray(k)) { if (k.length > 100) throw new Error("bulk get: at most 100 keys"); const m = new Map(); for (const x of k) m.set(x, store.has(x) ? store.get(x).v : null); return m; }
      return store.has(k) ? store.get(k).v : null;
    },
    async getWithMetadata(k) { tick(); s.gets++; const e = store.get(k); return { value: e ? e.v : null, metadata: e ? e.meta : null }; },
    async put(k, v, o) { tick(); store.set(k, { v: String(v), meta: o && o.metadata !== undefined ? o.metadata : null }); },
    async delete(k) { tick(); store.delete(k); },
    async list(opt = {}) {
      tick();
      const all = [...store.keys()].filter((k) => k.startsWith(opt.prefix || "")).sort();
      const start = opt.cursor ? Number(opt.cursor) : 0, lim = Math.min(opt.limit || 1000, 1000);
      const page = all.slice(start, start + lim), done = start + lim >= all.length;
      return { keys: page.map((name) => (store.get(name).meta ? { name, metadata: store.get(name).meta } : { name })), list_complete: done, cursor: done ? undefined : String(start + lim) };
    },
  };
  s.val = (k) => (store.has(k) ? store.get(k).v : null);
  s.keys = (p) => [...store.keys()].filter((k) => k.startsWith(p));
  s.night = async (opts = {}) => {
    s.ops = 0; s.gets = 0; s.limit = opts.limit === undefined ? LIMIT : opts.limit; s.failAt = opts.failAt || 0;
    // LNEXT2b: the default limit is 9,000 now; these cases keep the run at 1,000, the figure they were written for.
    const env = { LEDGER: s.binding, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_CHECKPOINT_WAIT_MS: "0", LEDGER_KV_OPS_PER_RUN: String(LIMIT) };
    const logs = await quiet(async () => { try { await worker.scheduled({}, env, { waitUntil() {} }); } catch (e) { console.log("scheduled threw:", String(e && e.message || e)); } });
    const ops = s.ops; s.limit = Infinity; s.failAt = 0;
    return { logs, ops, failed: logs.filter((l) => / failed:|threw:/.test(l)) };
  };
  s.env = (extra = {}) => ({ LEDGER: s.binding, LEDGER_ADMIN_TOKEN: TOKEN, LEDGER_CHECKPOINT_WAIT_MS: "0", ...extra });
  s.put = (k, v, meta = null) => store.set(k, { v: typeof v === "string" ? v : JSON.stringify(v), meta });
  return s;
}
const SCHEMA = { witness: "nenrin-witness-batch-v1", task: "nenrin-task-witness-batch-v1", agreement: "nenrin-agreement-batch-v1",
  trace: "nenrin-trace-pin-batch-v0", vouch: "nenrin-vouch-pin-batch-v0", slot: "nenrin-slot-witness-batch-v0" };
const ID = { witness: "sha", task: "evidence_id", agreement: "canonical_sha256", trace: "sha", vouch: "sha", slot: "sha" };
const PFX = { witness: "wit:", task: "nenrin:tw:", agreement: "agr:", trace: "tpin:", vouch: "vpin:", slot: "slotw:" };
function batches(kv, pool) {
  const out = [];
  for (const k of kv.keys("entry:")) {
    let e, r; try { e = JSON.parse(kv.val(k)); r = JSON.parse(e.record_canonical); } catch (_e) { continue; }
    if (r && r.schema === SCHEMA[pool]) out.push({ n: e.n, ids: r.records.map((x) => x[ID[pool]]), count: r.count });
  }
  return out.sort((a, b) => a.n - b.n);
}
const hex = (i, lead = "") => (lead + sha("lnext2/" + i)).slice(0, 64);

// ---- pool values, as each intake stores them ----------------------------------------------------------------------
const W = (id, at) => ({ sha: id, purpose: "p", witness_name: "w", vantage: "v", signed: false, submitted_at: at, record_canonical: "{}" });
const AG = (id, at) => ({ canonical_sha256: id, record_canonical: "{}", report: { record_schema: "a2a-agreement-v0", verdict: "accepted" }, verifier_version: "t", recorder_domain: "ledger.horizonshield.dev", submitted_at: at, status: "pending_anchor" });
const TR = (id, at) => ({ schema: "nenrin-trace-pin-v0", sha: id, iat: 1, subject: "s", key_thumbprint: "k", fresh_at_intake: true, received_at: at });
const VO = (id, at) => ({ schema: "nenrin-vouch-pin-v0", sha: id, issuer: "did:web:x", credential_id_sha256: null, proof_created: at, received_at: at });
const SL = (id, at) => ({ sha: id, record_jcs: "{}", request_slot: "r", receipt_event_id: "e", verdict: "ok", observed_at: at, response_sha256: null });
const T0 = Date.parse("2026-12-01T00:00:00Z");
const at = (i) => new Date(T0 + i * 1000).toISOString();
async function taskObs(i, lead) {
  for (let j = 0; ; j++) {
    const o = { task_id: "lnext2-" + i + "-" + j, hop: { seq: 0, from: "https://a.agent.example", to: "https://b.agent.example" }, prev_evidence_id: null, conduct: { verdict: "PASS" }, witness_id: "https://w.agent.example" };
    o.evidence_id = await evidenceId(o);
    if (lead === undefined || lead(o.evidence_id)) return o;
  }
}
async function postTask(kv, o, ip) {
  const r = await worker.fetch(new Request(ORIGIN + "/witness/task", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(o) }), kv.env(), { waitUntil() {} });
  return r.status;
}

// =================================================================================================================
// 1. the task pool
{
  const kv = cfKV();
  kv.put("seq", "40");
  const victim = await taskObs("victim", (e) => e.startsWith("f"));
  chk("1.0 the victim's observation is accepted", (await postTask(kv, victim, "198.51.100.1")) === 200);
  await new Promise((r) => setTimeout(r, 5));
  let accepted = 0;
  for (let i = 0; i < 1100; i++) {
    const o = await taskObs("x" + i, (e) => !e.startsWith("f"));
    if ((await postTask(kv, o, "203.0.113." + (1 + Math.floor(i / 190)))) === 200) accepted++;
  }
  chk("1.0 1100 later observations with lower ids are accepted (past one list page)", accepted === 1100, String(accepted));
  const n1 = await kv.night();
  const anchored = (o) => kv.val("nenrin:tw:anchored:" + o.evidence_id) !== null;
  chk("1.1 the oldest observation is anchored on the first night, though its id sorts last of 1101", anchored(victim));
  chk("1.2 the first night stays under the operation limit: no step failed", n1.failed.length === 0 && n1.ops <= LIMIT, n1.failed.join(" | ").slice(0, 200) + " ops " + n1.ops);
  let nights = 1;
  while (kv.keys("nenrin:tw:pending:").length && nights < 12) { const r = await kv.night(); if (r.failed.length) break; nights++; }
  const b = batches(kv, "task");
  const ids = b.flatMap((x) => x.ids);
  chk("1.3 every observation is anchored in one batch exactly, within a few nights", kv.keys("nenrin:tw:pending:").length === 0 && ids.length === 1101 && new Set(ids).size === 1101, nights + " nights, " + ids.length + " listed");
  chk("1.3 the victim is in the first batch", b.length > 0 && b[0].ids.includes(victim.evidence_id));

  // a value written before the receipt time was kept counts as the oldest
  const kv2 = cfKV(); kv2.put("seq", "40");
  for (let i = 0; i < 520; i++) { const o = await taskObs("y" + i, (e) => !e.startsWith("ff")); await postTask(kv2, o, "203.0.114." + (1 + Math.floor(i / 190))); }
  const old = await taskObs("old", (e) => e.startsWith("ff"));
  kv2.put("nenrin:tw:pending:" + old.evidence_id, canonObs(old));   // as the version before this one wrote it: no metadata
  await tryIt(() => anchorTaskWitnessPool(kv2.env(), ORIGIN, "test"));
  chk("1.4 a pending value with no receipt time (written before this version) goes in the first batch", kv2.val("nenrin:tw:anchored:" + old.evidence_id) !== null);
}

// =================================================================================================================
// 2. the other pools
{
  // 2.1 witness and 2.2 agreement: one value that does not parse does not stop the batch
  for (const [pool, route, mk] of [["witness", "/witness/anchor", W], ["agreement", "/agreement/anchor", AG]]) {
    const kv = cfKV(); kv.put("seq", "40");
    kv.put(PFX[pool] + "pending:" + hex("bad", "0"), "not json");
    const good = hex("good", "f");
    kv.put(PFX[pool] + "pending:" + good, mk(good, at(1)));
    const r = await tryIt(async () => { const res = await worker.fetch(new Request(ORIGIN + route, { method: "POST", headers: { "x-ledger-key": TOKEN } }), kv.env(), { waitUntil() {} }); return { status: res.status, j: await res.json() }; });
    chk("2." + (pool === "witness" ? 1 : 2) + " " + pool + ": a value that does not parse does not stop the batch", r.status === 201 && r.j.anchored === 1 && kv.val(PFX[pool] + "anchored:" + good) !== null, JSON.stringify(r).slice(0, 160));
  }
  // 2.3 agreement and 2.4 TRACE: the oldest goes first, from the whole pool
  for (const [pool, mk, run] of [
    ["agreement", AG, async (kv) => worker.fetch(new Request(ORIGIN + "/agreement/anchor", { method: "POST", headers: { "x-ledger-key": TOKEN } }), kv.env(), { waitUntil() {} })],
    ["trace", TR, async (kv) => anchorTracePinPool(kv.env(), ORIGIN, "test")],
  ]) {
    const kv = cfKV(); kv.put("seq", "40");
    const victim = "f" + hex("victim-" + pool).slice(1);
    kv.put(PFX[pool] + "pending:" + victim, mk(victim, at(0)));
    for (let i = 0; i < 1100; i++) { const id = "0" + hex(pool + i).slice(1); kv.put(PFX[pool] + "pending:" + id, mk(id, at(10 + i))); }
    await tryIt(() => run(kv));
    chk("2." + (pool === "agreement" ? 3 : 4) + " " + pool + ": the oldest record goes in the batch though its sha sorts last of 1101", kv.val(PFX[pool] + "anchored:" + victim) !== null);
  }
  // 2.5 a pool that holds no record writes no batch of 0
  for (const [pool, run] of [["trace", anchorTracePinPool], ["vouch", anchorVouchPinPool], ["slot", anchorSlotWitnessPool]]) {
    const kv = cfKV(); kv.put("seq", "40");
    kv.put(PFX[pool] + "pending:" + hex("odd-" + pool), "{}");
    await tryIt(() => run(kv.env(), ORIGIN, "test"));
    chk("2.5 " + pool + ": a pool of values that are not records writes no batch of 0", batches(kv, pool).length === 0, JSON.stringify(batches(kv, pool)));
  }
  // 2.6 the run stopped after its ledger entry and before marking: the next run marks from that entry, no second listing
  const runs = {
    witness: async (kv) => worker.fetch(new Request(ORIGIN + "/witness/anchor", { method: "POST", headers: { "x-ledger-key": TOKEN } }), kv.env(), { waitUntil() {} }),
    agreement: async (kv) => worker.fetch(new Request(ORIGIN + "/agreement/anchor", { method: "POST", headers: { "x-ledger-key": TOKEN } }), kv.env(), { waitUntil() {} }),
    task: async (kv) => anchorTaskWitnessPool(kv.env(), ORIGIN, "test"),
    trace: async (kv) => anchorTracePinPool(kv.env(), ORIGIN, "test"),
    vouch: async (kv) => anchorVouchPinPool(kv.env(), ORIGIN, "test"),
    slot: async (kv) => anchorSlotWitnessPool(kv.env(), ORIGIN, "test"),
  };
  const MK = { witness: W, agreement: AG, trace: TR, vouch: VO, slot: SL };
  for (const pool of Object.keys(runs)) {
    const kv = cfKV(); kv.put("seq", "40");
    const vals = [];
    for (let i = 0; i < 3; i++) {
      if (pool === "task") { const o = await taskObs(pool + i); vals.push([o.evidence_id, canonObs(o)]); }
      else { const id = hex(pool + "-crash-" + i); vals.push([id, JSON.stringify(MK[pool](id, at(i)))]); }
    }
    for (const [id, v] of vals) kv.put(PFX[pool] + "pending:" + id, v);
    await tryIt(() => runs[pool](kv));
    // the state a failure right after the append leaves: the entry exists, the records are still pending, not marked
    for (const [id, v] of vals) { kv.store.delete(PFX[pool] + "anchored:" + id); kv.put(PFX[pool] + "pending:" + id, v); }
    await tryIt(() => runs[pool](kv));
    const listed = batches(kv, pool).flatMap((x) => x.ids);
    const marked = vals.every(([id]) => { const a = kv.val(PFX[pool] + "anchored:" + id); return a && JSON.parse(a).n === batches(kv, pool)[0].n; });
    chk("2.6 " + pool + ": a run that stopped before marking is healed from its own entry, each record listed once", listed.length === 3 && new Set(listed).size === 3 && marked && kv.keys(PFX[pool] + "pending:").length === 0, listed.length + " listed");
  }
}

// =================================================================================================================
// 3. KV operations
function seedAll(kv, sizes) {
  kv.put("seq", "40");
  const ids = {};
  for (const pool of ["witness", "agreement", "trace", "vouch", "slot"]) {
    ids[pool] = [];
    const mk = { witness: W, agreement: AG, trace: TR, vouch: VO, slot: SL }[pool];
    for (let i = 0; i < sizes[pool]; i++) { const id = hex(pool + "-all-" + i); kv.put(PFX[pool] + "pending:" + id, mk(id, at(i))); ids[pool].push(id); }
  }
  return ids;
}
{
  const kv = cfKV();
  const ids = seedAll(kv, { witness: 300, agreement: 300, trace: 200, vouch: 200, slot: 200 });
  ids.task = [];
  for (let i = 0; i < 400; i++) { const o = await taskObs("all" + i); kv.put("nenrin:tw:pending:" + o.evidence_id, canonObs(o)); ids.task.push(o.evidence_id); }
  const n1 = await kv.night();
  chk("3.1 a night with every pool loaded stays under the operation limit: no step failed", n1.failed.length === 0 && n1.ops <= LIMIT, n1.failed.join(" | ").slice(0, 240));
  const some = Object.keys(ids).every((p) => batches(kv, p).length > 0);
  chk("3.1 and every pool anchored on the first night (a fair share each)", some, Object.keys(ids).map((p) => p + " " + batches(kv, p).length).join(", "));
  let nights = 1;
  while (Object.keys(ids).some((p) => kv.keys(PFX[p] + "pending:").length) && nights < 20) { await kv.night(); nights++; }
  const allOnce = Object.keys(ids).every((p) => { const l = batches(kv, p).flatMap((x) => x.ids); return l.length === ids[p].length && new Set(l).size === l.length; });
  chk("3.2 night after night the pools drain, each record listed once", allOnce && Object.keys(ids).every((p) => kv.keys(PFX[p] + "pending:").length === 0), nights + " nights");

  // bulk reads: one batch of 150 TRACE pins
  const kb = cfKV(); kb.put("seq", "40");
  for (let i = 0; i < 150; i++) { const id = hex("bulk" + i); kb.put("tpin:pending:" + id, TR(id, at(i))); }
  kb.ops = 0; kb.gets = 0;
  await tryIt(() => anchorTracePinPool(kb.env(), ORIGIN, "test"));
  chk("3.3 a batch of 150 reads in bulk: fewer than 20 reads, at most 2 writes a record and 20 more", kb.gets < 20 && kb.ops <= 2 * 150 + 20 && batches(kb, "trace").length === 1, "reads " + kb.gets + ", operations " + kb.ops);
}
{
  // a failure at every operation of a night, then clean nights: each record ends anchored, in one batch, once
  const base = cfKV();
  const ids = seedAll(base, { witness: 8, agreement: 5, trace: 5, vouch: 5, slot: 5 });
  ids.task = [];
  for (let i = 0; i < 12; i++) { const o = await taskObs("crash" + i); base.put("nenrin:tw:pending:" + o.evidence_id, canonObs(o)); ids.task.push(o.evidence_id); }
  const clean = cfKV(base);
  const c = await clean.night({ limit: Infinity });
  let bad = [];
  for (let N = 1; N <= c.ops; N++) {
    const kv = cfKV(base);
    // nights are a day apart: a few milliseconds here, so no two nights build a batch in the same millisecond
    await kv.night({ limit: Infinity, failAt: N });
    for (let k = 0; k < 4; k++) { await new Promise((r) => setTimeout(r, 2)); await kv.night({ limit: Infinity }); }
    for (const p of Object.keys(ids)) {
      const l = batches(kv, p).flatMap((x) => x.ids);
      const okOnce = l.length === ids[p].length && new Set(l).size === l.length;
      const okMark = ids[p].every((id) => { const a = kv.val(PFX[p] + "anchored:" + id); if (!a) return false; const n = JSON.parse(a).n; return batches(kv, p).some((x) => x.n === n && x.ids.includes(id)); });
      if (!okOnce || !okMark || kv.keys(PFX[p] + "pending:").length) { bad.push("N=" + N + " " + p + (okOnce ? "" : " listed " + l.length) + (okMark ? "" : " marks")); }
    }
  }
  chk("3.4 a failure injected at each of the " + c.ops + " operations of a night is healed by the next nights: every record in one batch, once, its mark pointing at it", bad.length === 0, bad.length + " bad: " + bad.slice(0, 6).join("; "));
}

// =================================================================================================================
// 4. the refund door
{
  const inputs = {}; for (const f of REFUND_FILES) inputs[f] = "{}";
  const body = JSON.parse(JSON.stringify({ run_id: "r1", inputs }).replace(/}}$/, ',"__proto__":"{}"}}'));
  const r = readRequest(body);
  chk("4.1 an input named __proto__ is kept as an input of its own", !!r.files && Object.prototype.hasOwnProperty.call(r.files, "__proto__") && Object.keys(r.files).length === 12 && Object.getPrototypeOf(r.files) === Object.prototype, r.files ? Object.keys(r.files).length + " keys" : JSON.stringify(r));
  const c = await tryIt(() => checkRefundCase({ files: r.files, run_id: "r1", consumed_at: "2026-10-28T00:00:00.000Z", sdk: {} }));
  chk("4.2 and the adapter refuses the set at step 0 (INPUT_SET)", c && c.code === "INPUT_SET" && c.step === 0, JSON.stringify(c).slice(0, 160));
}

// =================================================================================================================
// 5. strict_json depth
{
  const deep = (d) => "[".repeat(d) + "]".repeat(d);
  const code = (f) => { try { f(); return "ok"; } catch (e) { return e && e.code ? e.code : "threw:" + (e && e.name); } };
  chk("5.1 200 deep parses", code(() => parseStrict(deep(200))) === "ok");
  chk("5.2 201 deep is refused as too_deep", code(() => parseStrict(deep(201))) === "too_deep", code(() => parseStrict(deep(201))));
  chk("5.3 100000 deep is refused as too_deep, not a stack overflow", code(() => parseStrict(deep(100000))) === "too_deep", code(() => parseStrict(deep(100000))));
  let v = []; for (let i = 0; i < 200; i++) v = [v];
  chk("5.4 checkCanonicalInput refuses a value 201 deep as too_deep", code(() => checkCanonicalInput(v)) === "too_deep", code(() => checkCanonicalInput(v)));
  const kv = cfKV(); kv.put("seq", "40");
  const o = { task_id: "deep", hop: { seq: 0, from: "https://a.agent.example", to: "https://b.agent.example" }, prev_evidence_id: null, conduct: { verdict: "PASS", detail: JSON.parse(deep(199)) }, witness_id: "https://w.agent.example" };
  const r = await tryIt(async () => { const res = await worker.fetch(new Request(ORIGIN + "/witness/task", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.7" }, body: JSON.stringify({ ...o, evidence_id: "0".repeat(64) }) }), kv.env(), { waitUntil() {} }); return { status: res.status, j: await res.json() }; });
  chk("5.5 POST /witness/task with a body 201 deep answers 400 too_deep", r.status === 400 && r.j.error === "too_deep", JSON.stringify(r).slice(0, 160));
}

// =================================================================================================================
// 6. a throw no route catches
{
  const kv = cfKV(); kv.put("seq", "40");
  kv.put("wit:pending:" + hex("broken"), "not json");
  let res = null, logs = [];
  logs = await quiet(async () => { res = await tryIt(async () => { const x = await worker.fetch(new Request(ORIGIN + "/witness/pending"), kv.env(), { waitUntil() {} }); return { status: x.status, ct: x.headers.get("content-type"), text: await x.text() }; }); });
  chk("6.1 an unexpected throw answers a JSON 500, not a dead worker", res && res.status === 500 && /json/.test(res.ct || "") && JSON.parse(res.text).error === "internal_error", JSON.stringify(res).slice(0, 160));
  chk("6.2 the answer names no cause and no stack; the log has it", res && res.text && !/SyntaxError|JSON|at |\.js/.test(res.text) && logs.some((l) => /SyntaxError|JSON/.test(l)), res && res.text);
  const env = { LEDGER: { ...kv.binding, get: async () => { throw new Error("kv-detail-7f3a"); } }, LEDGER_ADMIN_TOKEN: TOKEN };
  logs = await quiet(async () => { res = await tryIt(async () => { const x = await worker.fetch(new Request(ORIGIN + "/ledger/1?format=json"), env, { waitUntil() {} }); return { status: x.status, text: await x.text() }; }); });
  chk("6.3 a KV failure inside a route: 500 JSON, the detail only in the log", res && res.status === 500 && !res.text.includes("kv-detail-7f3a") && logs.some((l) => l.includes("kv-detail-7f3a")), JSON.stringify(res).slice(0, 160));
}

process.exitCode = chk.done() ? 1 : 0;
