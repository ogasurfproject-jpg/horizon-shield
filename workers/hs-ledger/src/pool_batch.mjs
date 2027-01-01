// pool_batch.mjs: the nightly batch of every NENRIN pool, in one place (2027-01, LNEXT2).
//
// Why. The six pools (witness, task witness, agreement, TRACE pin, Vouch pin, slot witness) each had their own copy of
// the batch, and the copies had drifted. The witness pool was fixed on 2026-10-09 (red team R3-2: the whole pool, oldest
// first, up to five batches a night, an already anchored record is healed). The others were not, or only in part:
//   - the task pool took the first 500 keys in evidence_id order, one batch a night, so a sender who kept 500 well formed
//     records a day in the pool could postpone a record with a high evidence_id forever;
//   - the agreement and TRACE pools read one list page and took the first 200 keys in sha order, one batch a night;
//   - a value that would not parse stopped the witness and agreement batches outright (JSON.parse without a catch);
//   - a pool that held only values that were not records still appended a batch of 0 records (TRACE, Vouch, slot);
//   - after the ledger entry was written, a failure while the records were being marked anchored left them pending,
//     and the next night they were batched again into a second entry.
// And none of them counted KV operations. One invocation may make a limited number of them (the published figures
// disagree: 1,000 on the KV limits page, 10,000 on the Workers limits page since 2026-02-11), and the cron runs every
// pool in one invocation. A batch of 500 read one key at a time and then wrote two keys a record: 1,500 operations.
//
// What this file does, for every pool alike:
//   - the whole pool is listed, past the 1,000 key page (listAllKeys);
//   - the order is the time the ledger received the record, oldest first, then the key. The time is the KV metadata of
//     the pending key ({ t: ISO time }), written by the intake from now on; the value and its id are not changed by a
//     byte. A value written before this version has no metadata: where the value itself carries the time
//     (submitted_at, received_at, observed_at) it is read from the value; where it does not (the task pool), the value
//     counts as older than everything that has a time, because it was received before this version was deployed;
//   - values are read with the binding's bulk get (readMany: up to 100 keys a call, each call one operation; where the
//     binding does not answer in bulk, one key at a time, as before);
//   - every KV operation goes through a counter (kvBudget). A batch takes only as many records as the operations left
//     can mark, and stops cleanly before the limit; the rest stays in the pool and goes first the next night;
//   - a record whose anchored key already exists is healed (its pending key is removed). A record that a recent ledger
//     batch of the same pool already lists, but whose anchored key was never written (the run failed after the entry),
//     is marked with that entry's number instead of being batched a second time. The ledger entry is the journal: no
//     new KV key is used for it;
//   - a batch is never written with 0 records.
// What it does not change: the batch bytes of each pool (schema, members, record order), the ledger entry members, the
// anchored values, the KV key names, and the answers' member names.

// LNEXT2, second version (r2). The first version stopped for good in two cases that need no attacker:
//   - the witness batch walked the whole chain every time (ceil(seq / 25) operations) and kept back twice that for the
//     head checkpoint, so past seq 826 (limit 1,000) or 28,951 (limit 10,000) no witness batch was ever written again;
//   - a pool was listed again at every batch, so a task pool of 80,000 keys (limit 1,000) spent its share on lists;
//   and a batch that could not pay for 50 reads stopped instead of reading fewer, said more:false so no later round gave
//   it more, and the first round divided the operations by six even when five pools were empty.
// Now: the chain head is walked once a night from the newest head the ledger itself stated and stamped (a head
// checkpoint or a witness batch among the newest entries), and the walk is shared by the witness batches and the head
// checkpoint (walkHead); a pool is listed once a night, in as many rounds as it takes, with no cap at 100,000 keys, and
// the sorted pool is kept for the night's later batches (nightCache); a batch reads as many candidates as the operations
// left pay for; a pool that stopped for the limit is offered the next round; the first round's share is divided by the
// pools that hold records.
import { CHAIN_ROOT, CHAIN_SCHEMA, entrySha } from "./chain_v1.mjs";

// LNEXT2b: 9,000, a tenth below the Workers limits page's 10,000. The production run of 2026-12-29 00:30 UTC wrote
// entries 603 to 606 (a witness batch that walked 602 entries and a head checkpoint that walked 605, one get an entry):
// at least 1,207 reads in one invocation, which a limit of 1,000 would have stopped. So the 1,000 on the KV limits page
// is taken as the older figure. The run still holds at 1,000 (test/lnext2b.test.mjs). env.LEDGER_KV_OPS_PER_RUN
// replaces it (tests; or the operator).
export const KV_OPS_PER_RUN = 9000;
export const KV_BULK_KEYS = 100;
// Ledger entries are read 25 to a call: a batch entry carries its record list, and a bulk get may answer at most 25 MiB.
export const ENTRY_BULK_KEYS = 25;
// How many of the newest ledger entries are searched for a batch that already lists a pending record.
export const RECENT_ENTRIES = 64;
// What one append can cost in this worker's KV (the sequencer does its writes in its own invocation; without it,
// appendEntryKv reads hash and seq and writes entry, hash and seq).
const APPEND_OPS = 5;
// What the listing of a pool leaves the whole run besides one chunk of candidates: the cron's reserve for the steps after
// the pools (the head checkpoint).
const LIST_RESERVE = 40;

export class KvBudgetSpent extends Error {
  constructor(limit) { super("kv_budget_spent: " + limit + " KV operations"); this.code = "kv_budget_spent"; }
}

export function opsLimit(env) {
  const v = Number(env && env.LEDGER_KV_OPS_PER_RUN);
  return Number.isSafeInteger(v) && v > 0 ? v : KV_OPS_PER_RUN;
}

// A KV binding that counts its calls and refuses the call that would pass `limit`. sub(n) is a share of it: its calls
// count in both, and it refuses at whichever limit comes first.
export function kvBudget(kv, limit) {
  let used = 0;
  const parent = kv && kv.__budget;
  const left = () => Math.max(0, Math.min(limit - used, parent ? parent.left() : Infinity));
  const take = () => { if (left() < 1) throw new KvBudgetSpent(limit); used++; };
  const b = {
    __budget: null,
    async get(k, o) { take(); return o === undefined ? kv.get(k) : kv.get(k, o); },
    async put(k, v, o) { take(); return o === undefined ? kv.put(k, v) : kv.put(k, v, o); },
    async delete(k) { take(); return kv.delete(k); },
    async list(o) { take(); return kv.list(o); },
  };
  if (typeof kv.getWithMetadata === "function") b.getWithMetadata = async (k, o) => { take(); return o === undefined ? kv.getWithMetadata(k) : kv.getWithMetadata(k, o); };
  let own;
  const budget = {
    kv: b, limit, used: () => used, left, sub: (n) => kvBudget(b, n),
    // LNEXT2b: what the whole run has left (a share's parent chain to the top), for the listing's floor.
    rootLeft: () => (parent ? parent.rootLeft() : Math.max(0, limit - used)),
    // The night's shared reads (nightCache): set on the run's budget, seen by every share of it.
    get night() { return own !== undefined ? own : parent ? parent.night : null; },
    set night(v) { own = v; },
  };
  b.__budget = budget;
  return budget;
}

// What one run reads once and every batch of the night uses again: each pool's listing (with the cursor where it
// stopped) and its sorted rows, the ledger entries read so far, whether the binding answers in bulk, and the chain walk.
export function nightCache() { return { pools: new Map(), entries: new Map(), bulk: null, walk: null }; }
const leftOf = (kv) => (kv && kv.__budget ? kv.__budget.left() : Infinity);

// The same env with another LEDGER binding (every other binding unchanged).
export function withLedger(env, kv) {
  return new Proxy(env, { get: (t, p) => (p === "LEDGER" ? kv : t[p]) });
}

// Every key under a prefix, following the KV cursor (a single list stops at 1000). Each key keeps its metadata.
// LNEXT2b: past `max` keys it stops and says so: the array it returns carries more: true when keys were left unlisted
// (the first version stopped silently at 100,000, and the keys past it, the highest ids, were never listed). No cap by
// default. The nightly batches do not use it: they keep a bounded set of rows while listing (listOn).
export async function listAllKeys(kv, prefix, max = Infinity) {
  const out = []; let cursor;
  do {
    const r = await kv.list({ prefix, cursor, limit: 1000 });
    out.push(...((r && r.keys) || []));
    cursor = r && !r.list_complete ? r.cursor : undefined;
  } while (cursor && out.length < max);
  out.more = !!cursor;
  return out;
}

// The binding's bulk get: a Map key -> string or null, or null when the binding does not answer an array of keys with a
// map of strings (a mock, an older runtime) or a call fails. Each call is one operation.
export async function kvGetBulk(kv, keys, perCall = KV_BULK_KEYS) {
  const out = new Map();
  if (!keys.length) return out;
  try {
    for (let i = 0; i < keys.length; i += perCall) {
      const chunk = keys.slice(i, i + perCall);
      const m = await kv.get(chunk);
      if (m === null || typeof m !== "object" || typeof m.get !== "function" || typeof m.has !== "function") return null;
      for (const k of chunk) {
        const v = m.get(k);
        if (!m.has(k) || (v !== null && typeof v !== "string")) return null;
        out.set(k, v);
      }
    }
  } catch (e) {
    if (e instanceof KvBudgetSpent) throw e;
    return null;
  }
  return out;
}

function metaTime(k) {
  const m = k && k.metadata;
  return m && typeof m === "object" && typeof m.t === "string" ? m.t : null;
}

async function sha256hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Reads `names` (bulk where the binding can). The night remembers whether the binding answered in bulk.
async function readMany(kv, names, night, perCall = KV_BULK_KEYS) {
  const uniq = [...new Set(names)];
  const map = new Map();
  if (!uniq.length) return { map };
  if (!night || night.bulk !== false) {
    const bulk = await kvGetBulk(kv, uniq, perCall);
    if (bulk) { if (night) night.bulk = true; return { map: bulk }; }
    if (night) night.bulk = false;
  }
  for (const k of uniq) { const v = await kv.get(k); map.set(k, v === undefined ? null : v); }
  return { map };
}
const readCost = (n, bulk, perCall = KV_BULK_KEYS) => (n ? (bulk ? Math.ceil(n / perCall) : n) : 0);
const CHUNK = 50;   // candidates read at a time: their values and their anchored keys, 100 keys, one bulk call

// ---- the chain head, walked once a night ---------------------------------------------------------------------------
// The witness batch carries the jidec-chain-v1 head of the entries before it, and the head checkpoint stamps it. Both
// walked entry:1..seq from the root at every batch and every try: ceil(seq / 25) operations a walk.
// LNEXT2b: the walk is made once a night and shared: the witness batches and the head checkpoint of one night extend it
// by the entries the night writes (walkHead). It goes from the root whenever the run pays for it: ceil(seq / 25)
// operations within `rootCap`, which the cron sets to what the night's pools leave (poolNeed), at most half the run
// (seq 12,500 at a limit of 1,000, seq 112,500 at 9,000). On such a night the walk sees an entry removed or changed
// anywhere in the chain, as the full walk did, and no head written by anyone is trusted. On a night the pools fill, or
// past that length, it starts from the newest head the ledger's own runs stated (a head checkpoint or a witness batch with anchored_by "schedule" or "operator", among the newest
// entries; the second version did this at every length). When it walks from the root, it compares that stated head
// with the walk and says so in walk.stated_mismatch (the cron logs it). A head that cannot be reached within `cap` by
// either way is { ok: false, unknown: true, unreachable: true }: the witness batch is still written (its ledger_head is
// null) and the head checkpoint is skipped with a note; the other pools go on.
// Memory (red team r2, H-1): the walk from the root keeps only the newest RECENT_ENTRIES entries (the pools' journals
// read them), as digests; every other entry is hashed and dropped. An entry read below them while the stated head is
// searched keeps no batch records.
const ANCHOR_SCHEMAS = new Set(["nenrin-head-checkpoint-v1", "nenrin-witness-batch-v1"]);
const HEX64 = /^[0-9a-f]{64}$/;
// LNEXT2 r2, red team r2 (H-1): what the night keeps of an entry is a digest, never the stored bytes. The night used to
// keep every entry it read as the raw string, and each pool's journal kept the parsed records of the recent batches; a
// batch entry can be about 15 MB (500 task observations with a 31 KB verdict each), so five of them among the newest 64
// entries kept more than the isolate's 128 MB, every night, and the run died before it wrote anything (so they stayed
// among the newest 64). The digest keeps the fields the chain hashes (n, schema, claim_sha256, created_at, with the same
// presence rules as chainBody), who wrote the entry (anchored_by), the stated head, and of a batch's records only their
// short members (ids, flags), which is all the journal and the marks read. withRecords false: no records at all.
const SLIM_STR = 128;
function slimRecord(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = {};
  for (const k of Object.keys(x)) {
    const v = x[k];
    if (v === null || typeof v === "boolean" || typeof v === "number" || (typeof v === "string" && v.length <= SLIM_STR)) o[k] = v;
  }
  return o;
}
export function digestEntry(raw, withRecords = true) {
  if (typeof raw !== "string") return null;
  let e; try { e = JSON.parse(raw); } catch (_e) { return null; }
  if (!e || typeof e !== "object") return null;
  const d = { n: e.n, claim_sha256: e.claim_sha256, anchored_by: typeof e.anchored_by === "string" ? e.anchored_by : null, rec: null };
  if (typeof e.schema === "string") d.schema = e.schema;
  if (typeof e.created_at === "string") d.created_at = e.created_at;
  let rec = null;
  if (typeof e.record_canonical === "string") { try { rec = JSON.parse(e.record_canonical); } catch (_e) { rec = null; } }
  if (rec && typeof rec === "object" && !Array.isArray(rec)) {
    const h = rec.ledger_head;
    d.rec = {
      schema: rec.schema,
      ledger_head: h && typeof h === "object" ? { chain: h.chain, n: h.n, entry_sha256: h.entry_sha256 } : null,
      records: withRecords && Array.isArray(rec.records) ? rec.records.map(slimRecord) : [],
    };
  }
  return d;
}
const parseEntry = (d) => (d && typeof d === "object" ? d : null);
// Who may state a head the night starts from: the ledger's own runs, which write anchored_by beside the bytes ("schedule"
// for the cron, "operator" for POST /witness/anchor; both build the bytes themselves). An entry that POST /ledger/append
// wrote has no anchored_by, whatever its bytes say: a record shaped as a head checkpoint, appended once with the admin
// key, used to become the start of every later night's walk, so every head the ledger stamped after it was false while
// GET /ledger/head, walking from the root, stated the true one (red team r2, M-1).
const HEAD_WRITERS = new Set(["schedule", "operator"]);
// The head of 1..k that an entry states inside its stamped bytes, or null.
function statedHead(e) {
  if (!e || !e.rec || !Number.isSafeInteger(e.n) || !HEAD_WRITERS.has(e.anchored_by)) return null;
  const rec = e.rec;
  if (!ANCHOR_SCHEMAS.has(rec.schema)) return null;
  const h = rec.ledger_head;
  if (!h || typeof h !== "object" || h.chain !== CHAIN_SCHEMA || !Number.isSafeInteger(h.n) || h.n < 1 || h.n >= e.n) return null;
  if (typeof h.entry_sha256 !== "string" || !HEX64.test(h.entry_sha256)) return null;
  return { n: h.n, head: h.entry_sha256 };
}
// Reads the entries `want` (numbers), ENTRY_BULK_KEYS a call, as digests (with their batch records from keepFrom on),
// without keeping them. Stops before `cap` operations or the budget's end; complete says whether every one was read.
async function readDigests(kv, night, want, cap, keepFrom = 0) {
  const map = new Map();
  const dig = (n, raw) => map.set(n, digestEntry(raw, n >= keepFrom));
  let ops = 0;
  for (let i = 0; i < want.length;) {
    if (ops + 1 > cap || leftOf(kv) < 1) return { map, ops, complete: false };
    ops++;
    if (night.bulk !== false) {
      const part = want.slice(i, i + ENTRY_BULK_KEYS);
      const m = await kvGetBulk(kv, part.map((n) => "entry:" + n), ENTRY_BULK_KEYS);
      if (!m) {
        // LNEXT2b red team (M-2 again): when this is the night's first bulk call, a refusal alone does not say whether the
        // binding cannot answer in bulk or these entries are large (a night that starts from the stated head reads the
        // newest entries first, where large batches are). One key in bulk tells: if it answers, the binding does bulk
        // and only this group is read one key at a time; the night used to fall back to one key a call everywhere.
        if (night.bulk !== true && night.bulk !== false) {
          if (ops + 1 > cap || leftOf(kv) < 1) return { map, ops, complete: false };
          ops++;
          if (await kvGetBulk(kv, ["entry:" + part[0]], 1)) night.bulk = true;
        }
        // A binding that has answered in bulk tonight refused this call: its answer is capped in size (25 MiB) and these
        // entries are large. They are read one at a time; the night's other reads stay in bulk (red team r2, M-2: the
        // whole night used to fall back to one key a call, which halved what it anchored).
        if (night.bulk === true) {
          for (const n of part) {
            if (ops + 1 > cap || leftOf(kv) < 1) return { map, ops, complete: false };
            ops++;
            dig(n, await kv.get("entry:" + n));
          }
          i += part.length;
          continue;
        }
        night.bulk = false; continue;
      }
      night.bulk = true;
      for (const n of part) dig(n, m.get("entry:" + n));
      i += part.length;
    } else {
      dig(want[i], await kv.get("entry:" + want[i]));
      i++;
    }
  }
  return { map, ops, complete: true };
}
// Reads entry:from..to that the night has not read yet (refreshNull: and those it read as absent) and keeps them.
async function readEntries(kv, night, from, to, { cap = Infinity, refreshNull = false } = {}) {
  const want = [];
  for (let n = from; n <= to; n++) if (!night.entries.has(n) || (refreshNull && night.entries.get(n) === null)) want.push(n);
  const r = await readDigests(kv, night, want, cap, night.recentLo || 0);
  for (const [n, d] of r.map) night.entries.set(n, d);
  return { complete: r.complete, ops: r.ops };
}
const validAt = (e, n) => !!e && e.n === n && typeof e.claim_sha256 === "string";
// From the root, as the full walk: to the first missing entry, or to upTo, within `cap` operations. Keeps the entries
// from upTo - RECENT_ENTRIES + 1 on (and those the night already holds); the others are hashed and dropped. hashAt: the
// head of 1..n for every n it holds a key for. { n, head, spent } / { result, at, spent } / { unknown: true, spent }.
async function walkFromRoot(kv, night, upTo, cap, hashAt) {
  const keepFrom = Math.max(1, upTo - RECENT_ENTRIES + 1);
  let prev = CHAIN_ROOT, spent = 0;
  for (let from = 1; from <= upTo; from += ENTRY_BULK_KEYS) {
    const to = Math.min(upTo, from + ENTRY_BULK_KEYS - 1);
    const want = [];
    for (let n = from; n <= to; n++) if (!night.entries.has(n)) want.push(n);
    let got = null;
    if (want.length) {
      const r = await readDigests(kv, night, want, cap - spent, keepFrom);
      spent += r.ops;
      if (!r.complete) return { unknown: true, spent };
      got = r.map;
    }
    for (let n = from; n <= to; n++) {
      const e = parseEntry(got && got.has(n) ? got.get(n) : night.entries.get(n));
      if (got && got.has(n) && n >= keepFrom) night.entries.set(n, got.get(n));
      if (!validAt(e, n)) return { result: { ok: false, broken_at: n, head: prev, n: n - 1 }, at: { n: n - 1, head: prev }, spent };
      prev = await entrySha(e, prev);
      if (hashAt && hashAt.has(n)) hashAt.set(n, prev);
    }
  }
  return { n: upTo, head: prev, spent };
}
// Where tonight's walk starts: { n, head } (the head of 1..n), or { result, at } (the chain is broken, found from the
// root), or { unknown: true }.
async function findStart(kv, night, upTo, cap, rootCap = cap) {
  const W = night.walk;
  if (upTo < 1) { W.from = "root"; W.ops = 0; return { n: 0, head: CHAIN_ROOT }; }
  if (!night.recentLo) night.recentLo = Math.max(1, upTo - RECENT_ENTRIES + 1);
  let spent = 0;
  // LNEXT2b: from the root, when the run pays for it.
  const rootCost = night.bulk === false ? upTo : Math.ceil(upTo / ENTRY_BULK_KEYS);
  if (rootCost <= Math.min(cap, rootCap, leftOf(kv))) {
    const hashAt = new Map();
    for (let n = Math.max(1, upTo - 3 * RECENT_ENTRIES + 1); n <= upTo; n++) hashAt.set(n, null);
    // LNEXT2b red team: the walk from the root spends at most what was offered to it (rootCap), not half the run. Its
    // estimate counts one call for 25 entries; large entries read one at a time used to let it spend up to half the
    // run, which the pools had been left (poolNeed), and leave nothing for the stated head: ledger_head null and no
    // checkpoint, every night, once the chain held enough large batches.
    const r = await walkFromRoot(kv, night, upTo, Math.min(cap, rootCap), hashAt);
    spent += r.spent;
    if (!r.unknown) {
      W.from = "root"; W.ops = r.spent; W.root_cost = rootCost;
      // The newest head the ledger's own runs stated, against the walk: a difference is said, never used.
      for (let n = upTo; n >= Math.max(1, upTo - RECENT_ENTRIES + 1); n--) {
        const a = statedHead(parseEntry(night.entries.get(n)));
        if (!a) continue;
        const h = hashAt.get(a.n);
        if (typeof h === "string" && h !== a.head) W.stated_mismatch = { entry: n, n: a.n };
        break;
      }
      return r.result ? { result: r.result, at: r.at } : { n: r.n, head: r.head };
    }
    // Large entries read one at a time ate the share: the stated head, with what is left.
  }
  W.from = "stated"; W.root_cost = rootCost; W.root_cap = Math.max(0, Math.min(cap, rootCap));
  let hi = upTo, lo = Math.max(1, upTo - RECENT_ENTRIES + 1);
  let r = await readEntries(kv, night, lo, hi, { cap: cap - spent });
  spent += r.ops;
  if (!r.complete) return { unknown: true };
  for (;;) {
    let missing = false, anchor = null;
    for (let n = hi; n >= lo; n--) {
      const e = parseEntry(night.entries.get(n));
      if (!validAt(e, n)) { missing = true; continue; }
      if (!anchor) anchor = statedHead(e);
    }
    if (anchor) {
      if (anchor.n + 1 < lo) {
        r = await readEntries(kv, night, anchor.n + 1, lo - 1, { cap: cap - spent });
        spent += r.ops;
        if (!r.complete) return { unknown: true };
      }
      W.ops = spent; W.stated_at = anchor.n;
      return anchor;
    }
    if (lo === 1) { W.ops = spent; return { n: 0, head: CHAIN_ROOT }; }
    if (missing) {
      const w = await walkFromRoot(kv, night, upTo, cap - spent);
      W.ops = spent + w.spent;
      if (w.unknown) return { unknown: true };
      return w.result ? { result: w.result, at: w.at } : { n: w.n, head: w.head };
    }
    hi = lo - 1; lo = Math.max(1, lo - 4 * ENTRY_BULK_KEYS);
    r = await readEntries(kv, night, lo, hi, { cap: cap - spent });
    spent += r.ops;
    if (!r.complete) return { unknown: true };
  }
}
// The jidec-chain-v1 head of entry:1..upTo, in walkChain's shape ({ ok, head, n } or { ok: false, broken_at, head, n }),
// or { ok: false, unknown: true, more } when the run's operations do not reach it (more: a larger share may;
// unreachable: the night's walk could not find where to start, and no share of this run will).
// refresh: read again the entries that were absent (the checkpoint's wait for entries the sequencer handed out).
// rootCap: what the walk from the root may spend (the cron gives it what the night's pools leave; default cap).
export async function walkHead(kv, night, upTo, { cap = Infinity, rootCap = cap, refresh = false } = {}) {
  const W = night.walk || (night.walk = { known: null, unknown: false, broken: null, brokenAt: null });
  if (refresh) {
    for (const [n, v] of night.entries) if (v === null) night.entries.delete(n);
    if (W.broken) { W.known = W.brokenAt; W.broken = null; }
  }
  if (W.broken && W.broken.broken_at <= upTo) return W.broken;
  if (W.known && W.known.n > upTo) W.known = null;
  if (!W.known) {
    if (W.unknown) return { ok: false, unknown: true, unreachable: true, more: false, n: 0, head: CHAIN_ROOT };
    const s = await findStart(kv, night, upTo, cap, rootCap);
    if (s.unknown) { W.unknown = true; return { ok: false, unknown: true, unreachable: true, more: false, n: 0, head: CHAIN_ROOT }; }
    if (s.result) { W.broken = s.result; W.brokenAt = s.at; W.known = s.at; return s.result; }
    W.known = { n: s.n, head: s.head };
  }
  let { n, head } = W.known;
  if (n < upTo) await readEntries(kv, night, n + 1, upTo, { refreshNull: true });
  for (let x = n + 1; x <= upTo; x++) {
    if (!night.entries.has(x)) return { ok: false, unknown: true, more: true, n, head };
    const e = parseEntry(night.entries.get(x));
    if (!validAt(e, x)) return { ok: false, broken_at: x, head, n: x - 1 };
    head = await entrySha(e, head);
    n = x;
    W.known = { n, head };
  }
  return { ok: true, head, n: upTo };
}

// ---- the pools ---------------------------------------------------------------------------------------------------------
// LNEXT2b (red team r2, M-3): the night no longer keeps every key it lists. A pool of about 400,000 keys kept 128 MB of
// listing alone (0.32 KB a key). While listing, the night keeps the NIGHT_ROWS oldest keys it has seen (by the time in
// their metadata, then the name; a key with no time counts as the oldest), which is more than five batches of the
// largest pool take. listed counts every key seen. The listing goes to the end of the pool over the night's rounds, as
// in the second version, while the whole run keeps a floor; when the run comes down to it first, the listing stops for
// the night (stopped) and the pool batches the oldest of what it listed: the run says "more" (more_in_pool) instead of
// anchoring nothing, every night (the second version listed on and never batched once a pool was too large to list in
// one run). The same when the pool holds more keys than NIGHT_ROWS. There is no cap on the size of a pool.
export const NIGHT_ROWS = 5000;
const rowOrder = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
function compactRows(st) {
  st.buf.sort(rowOrder);
  // A key repeated at a page boundary makes one row (red team r2, L-1).
  const seen = new Set(); const uniq = [];
  for (const r of st.buf) {
    if (seen.has(r.name)) continue;
    if (uniq.length >= NIGHT_ROWS) { st.truncated = true; break; }
    seen.add(r.name); uniq.push(r);
  }
  st.buf = uniq;
}
function poolState(night, prefix) {
  let st = night.pools.get(prefix);
  if (!st) { st = { buf: [], listed: 0, truncated: false, cursor: undefined, started: false, complete: false, stopped: false, live: null, listedIn: null }; night.pools.set(prefix, st); }
  return st;
}
const moreInPool = (st) => !!(st.stopped || st.truncated);
// Lists on from where the night stopped, while more than `keep` operations are left (at most `calls` calls); true when
// the pool is fully listed.
async function listOn(kv, st, prefix, calls = Infinity, keep = 0, halt = null) {
  while (!st.complete && !st.stopped && calls-- > 0) {
    if (leftOf(kv) <= keep || (halt && halt())) return false;
    const r = await kv.list(st.cursor ? { prefix, cursor: st.cursor, limit: 1000 } : { prefix, limit: 1000 });
    st.started = true;
    for (const k of (r && r.keys) || []) {
      if (!k || typeof k.name !== "string") continue;
      st.listed++;
      const t = metaTime(k);
      st.buf.push({ name: k.name, t: t === null ? "" : t, legacy: t === null });
    }
    if (st.buf.length >= 2 * NIGHT_ROWS) compactRows(st);
    st.cursor = r && !r.list_complete && r.cursor ? r.cursor : undefined;
    if (!st.cursor) st.complete = true;
  }
  return st.complete;
}
// The first page of a pool, kept for its batch: is the pool empty? (One operation; the cron's first round divides the
// operations by the pools that hold records.)
export async function probePool(kv, night, prefix, calls = 1) {
  const st = poolState(night, prefix);
  if (!st.started) { await listOn(kv, st, prefix, 1); calls--; }
  if (calls > 0) await listOn(kv, st, prefix, calls);
  return { empty: st.complete && !st.listed, complete: st.complete, listed: st.listed, calls: Math.ceil(st.listed / 1000) };
}
// One batch of one pool.
//   cfg.prefix            the pending prefix; the id of a record is its key after the prefix
//   cfg.anchoredKey(id)   its anchored key
//   cfg.parse(raw, id)    the record, or null when the value is not a record of this pool
//   cfg.timeOf(item)      the time the value itself carries, for values written before the metadata; null: none
//   cfg.asideKey(id)      where a value that is not a record is moved, bytes unchanged; null: it is left where it is.
//                         LNEXT2b: every pool sets it to <pool>:unreadable:<id> (the pending prefix with "pending:"
//                         replaced by "unreadable:"; for the task pool that is nenrin:tw:unreadable:, as deployed)
//   cfg.max               records a batch
//   cfg.schema            the batch schema, and cfg.idsOfBatch(record) the ids a batch lists, in the order of its
//                         records (to find a batch that already lists a pending record)
//   cfg.prepare(env, night) reads made before the batch is built (the witness pool's chain head); { unknown: true }:
//                         the batch waits
//   cfg.build(items, ctx) -> { canonical, entry(h) }
//   cfg.anchoredValue(item, n, listed)  listed: the record as the batch lists it, when a batch that stopped before its
//                         marks is recovered (the pending value may have changed since: the mark follows the batch)
//   cfg.body(kind, info)  the answer, in the pool's own members
// Every read and write is counted by `budget`; the batch plans so that it ends before the budget does: it reads as many
// candidates as what is left pays for (their reads, two writes each, and the append). Returns { status, body, more }:
// more is true when records are left that a next batch could take, also when this one stopped for the limit.
// With budget.night (the cron), the listing, the sorted rows, the journal of recent batches and the entries read are
// kept for the night's later batches of the pool; a failure drops the pool's part of it.
export async function anchorPool(env, cfg, budget, appendEntry) {
  const night = budget.night || nightCache();
  try {
    const r = await anchorPoolIn(env, cfg, budget, appendEntry, night);
    const st = night.pools.get(cfg.prefix);
    if (st && moreInPool(st)) r.more_in_pool = { listed: st.listed, complete: st.complete };
    return r;
  } catch (e) {
    night.pools.delete(cfg.prefix);
    throw e;
  }
}

async function anchorPoolIn(env, cfg, budget, appendEntry, night) {
  const kv = budget.kv;
  const benv = withLedger(env, kv);
  const st = poolState(night, cfg.prefix);
  const info = { set_aside: 0, healed: 0, recovered: 0 };
  const TAIL = 1 + APPEND_OPS + 1 + 2;   // the hash check, the append, the entry read on a dedup, and a margin
  const isBulk = () => night.bulk !== false;
  const spent = (remaining) => ({ status: 200, body: cfg.body("budget", { ...info, remaining }), more: remaining > 0 });

  // The pool, listed once a night. LNEXT2b: while the share pays for it, leaving enough for one chunk of candidates; a
  // listing that cannot go on stops for the night, and the batch takes the oldest of what was listed (more_in_pool).
  // The listing goes on over the night's rounds while the whole run keeps a floor: one chunk of candidates and the steps
  // after the pools. A pool whose listing has not reached its end when the run comes down to that floor stops listing
  // for the night and batches the oldest of what it listed, in the same call; a pool whose share ran out before that
  // waits for its next round, as in the second version. One call outside the cron batches at once.
  const cron = !!budget.night;
  const floor = readCost(2 * CHUNK, isBulk()) + 2 * CHUNK + TAIL + LIST_RESERVE;
  const atFloor = () => (budget.rootLeft ? budget.rootLeft() : budget.left()) <= floor;
  if (!st.complete && !st.stopped) {
    await listOn(kv, st, cfg.prefix, Infinity, 0, atFloor);
    if (!st.complete) {
      if (cron && !atFloor()) return spent(st.listed || 1);
      st.stopped = true;
    }
  }
  if (!st.listed) return st.complete ? { status: 200, body: cfg.body("empty", {}), more: false } : spent(1);

  // A recent batch of this pool that already lists a pending record: the run that wrote it stopped before marking.
  // Read once a night; nothing is batched before it is read.
  if (!st.listedIn) {
    if (leftOf(kv) < 1) return spent(st.listed);
    const seq = Number((await kv.get("seq")) || 0);
    const lo = Math.max(1, seq - RECENT_ENTRIES + 1);
    if (seq >= 1 && !(await readEntries(kv, night, lo, seq)).complete) return spent(st.listed);
    const listedIn = new Map();
    for (let n = lo; n <= seq; n++) {
      const e = parseEntry(night.entries.get(n));
      if (!e || !Number.isSafeInteger(e.n)) continue;
      const rec = e.rec;
      if (!rec || rec.schema !== cfg.schema) continue;
      const recs = Array.isArray(rec.records) ? rec.records : [];
      cfg.idsOfBatch(rec).forEach((id, j) => { if (!listedIn.has(id)) listedIn.set(id, { n: e.n, rec: recs[j] }); });
    }
    st.listedIn = listedIn;
  }
  const ctx = cfg.prepare ? await cfg.prepare(benv, night) : null;
  // unreachable: the night found no head to start from within its share; the batch is written all the same (the witness
  // pool states ledger_head null) and only the head checkpoint is skipped. A head a larger share may reach waits.
  if (ctx && ctx.unknown && !ctx.unreachable) {
    const r = spent(st.live ? st.live.filter((x) => !x.done).length : st.listed);
    return { ...r, more: r.more && ctx.more === true };
  }

  // The rows, sorted once a night: values written before the metadata take their time from the value, when the pool's
  // values carry one, read while what is left still pays for one chunk of candidates; a value not read in time keeps
  // the place of the oldest.
  if (!st.live) {
    // The rows the night kept while listing (the NIGHT_ROWS oldest, one row a key: red team r2, L-1).
    compactRows(st);
    const rows = st.buf.map((k) => ({ name: k.name, id: k.name.slice(cfg.prefix.length), t: k.legacy ? null : k.t, raw: undefined, item: undefined }));
    st.buf = [];
    if (cfg.timeOf) {
      const legacy = rows.filter((r) => r.t === null);
      for (let i = 0; i < legacy.length; i += KV_BULK_KEYS) {
        const chunk = legacy.slice(i, i + KV_BULK_KEYS);
        if (budget.left() < readCost(chunk.length, isBulk()) + readCost(2 * CHUNK, isBulk()) + 2 * CHUNK + TAIL) break;
        const got = await readMany(kv, chunk.map((r) => r.name), night);
        for (const r of chunk) {
          r.raw = got.map.get(r.name);
          if (r.raw == null) { r.gone = true; continue; }
          r.item = cfg.parse(r.raw, r.id);
          if (r.item) { const t = cfg.timeOf(r.item); r.t = typeof t === "string" ? t : ""; } else { r.bad = true; r.t = ""; }
        }
      }
    }
    for (const r of rows) if (r.t === null) r.t = "";
    rows.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    st.live = rows;
  }
  const live = st.live;
  const skip = (r) => r.done || r.gone || (r.bad && !cfg.asideKey);   // a value that is not a record, and nowhere to put it, is left
  const remainingNow = () => live.filter((r) => !skip(r)).length;

  const fresh = [];
  let i = 0, stopped = false;
  while (fresh.length < cfg.max) {
    const want = Math.min(CHUNK, cfg.max - fresh.length);
    const chunk = [];
    while (i < live.length && chunk.length < want) { const r = live[i++]; if (!skip(r)) chunk.push(r); }
    if (!chunk.length) break;
    // As many of them as what is left pays for: their reads, two writes each, the batch so far, the append.
    const need = (k) => {
      const c = chunk.slice(0, k);
      return readCost(c.filter((r) => r.raw === undefined).length + c.filter((r) => !r.checked).length, isBulk()) + 2 * k + 2 * fresh.length + TAIL;
    };
    let k = chunk.length;
    while (k > 0 && budget.left() < need(k)) k--;
    if (!k) { stopped = true; break; }
    const part = chunk.slice(0, k);
    const unread = part.filter((r) => r.raw === undefined);
    const unchecked = part.filter((r) => !r.checked);
    const got = await readMany(kv, [...unread.map((r) => r.name), ...unchecked.map((r) => cfg.anchoredKey(r.id))], night);
    for (const r of unread) {
      r.raw = got.map.get(r.name);
      if (r.raw == null) { r.gone = true; continue; }
      r.item = cfg.parse(r.raw, r.id);
      if (!r.item) r.bad = true;
    }
    for (const r of part) {
      if (r.gone) continue;
      if (!r.checked) { r.checked = true; r.anchoredSeen = !!got.map.get(cfg.anchoredKey(r.id)); }
      if (r.bad) {
        if (!cfg.asideKey) { r.raw = r.item = null; continue; }
        await kv.put(cfg.asideKey(r.id), r.raw);
        await kv.delete(r.name);
        r.done = true; r.raw = r.item = null; info.set_aside++;
        continue;
      }
      if (r.anchoredSeen) { await kv.delete(r.name); r.done = true; r.raw = r.item = null; info.healed++; continue; }
      if (st.listedIn.has(r.id)) {
        const L = st.listedIn.get(r.id);
        await kv.put(cfg.anchoredKey(r.id), cfg.anchoredValue(r.item, L.n, L.rec));
        await kv.delete(r.name);
        r.done = true; r.raw = r.item = null; info.recovered++; info.healed++;
        continue;
      }
      fresh.push(r);
    }
    if (k < chunk.length) { stopped = true; break; }
  }

  if (!fresh.length) {
    const remaining = remainingNow();
    if (stopped) return spent(remaining);
    return { status: 200, body: cfg.body("none", { ...info, remaining }), more: false };
  }
  const fit = Math.floor((budget.left() - TAIL) / 2);
  const take = fresh.slice(0, Math.max(0, fit));
  if (!take.length) return spent(remainingNow());
  const items = take.map((r) => r.item);
  const built = await cfg.build(items.slice(), ctx);
  const h = (await sha256hex(built.canonical)).toLowerCase();
  // The same bytes already in the ledger (a cron delivered twice, a run that stopped after its append): those records are
  // in that entry, so they are marked with its number, as after a fresh append; nothing is appended. Only when the entry
  // at that number does carry this hash: otherwise nothing is marked, and the records wait for the next run.
  const dupRaw = await kv.get("hash:" + h);
  const ap = dupRaw ? { n: Number(dupRaw), dedup: true } : await appendEntry(benv, h, built.entry(h));
  const n = ap.n;
  if (ap.dedup) {
    let same = false;
    try { same = JSON.parse(await kv.get("entry:" + n)).claim_sha256 === h; } catch (_e) { same = false; }
    if (!same) return { status: 200, body: cfg.body("dedup", { n }), more: false };
  }
  // A row that is done keeps no bytes: the night keeps its rows for the later batches, and 2,500 rows of 31 KB with
  // their parsed values were more than the isolate's 128 MB (red team r2, H-1).
  for (const r of take) {
    await kv.put(cfg.anchoredKey(r.id), cfg.anchoredValue(r.item, n));
    await kv.delete(r.name);
    r.done = true; r.raw = r.item = null;
  }
  const remaining = remainingNow();
  if (ap.dedup) return { status: 200, body: cfg.body("dedup", { n }), more: remaining > 0 };
  return { status: 201, body: cfg.body("done", { ...info, n, anchored: items.length, remaining }), more: remaining > 0 };
}

// LNEXT2b: what the night's pools will ask for, from the first page of each (probePool; runPools reuses it): two writes a
// record and its share of the bulk reads, up to `rounds` batches a pool (p.max records each), and each batch's reads, hash
// check and append. A pool whose first page is not its last counts as full. The cron gives the walk from the root only
// what is left after this, so a loaded night (six pools full: about 7,400 operations) is not shortened by the walk; the
// walk then starts from the stated head, and the log says so.
export async function poolNeed(pools, budget, { rounds = 5 } = {}) {
  let need = 0;
  for (const p of pools) {
    if (!p.prefix) continue;
    let pr;
    try { pr = await probePool(budget.kv, budget.night, p.prefix); } catch (e) { if (e instanceof KvBudgetSpent) throw e; continue; }
    if (pr.empty) continue;
    const max = p.max || 500, top = rounds * max;
    const n = pr.complete ? Math.min(pr.listed, top) : top;
    need += 2 * n + Math.ceil((2 * n) / KV_BULK_KEYS) + Math.ceil(n / max) * (1 + APPEND_OPS + 1 + 2 + 2);
  }
  return need;
}

// The nightly run of the pools. Every pool is first listed one page (probePool, with the run's night cache); then the
// pools that need more pages are listed on, up to `listShare` of the operations left (the listing is what finds the
// oldest record, and a share that the listing ate would leave a large pool nothing to anchor with while the small pools
// spent theirs). The first round divides the operations left (less `reserve` for the steps after the pools) by the
// pools that hold records and are not yet served in the round; a pool that uses less leaves the rest to the next. A
// pool that stopped for the limit is offered the next round, with what the others left. At most `rounds` batches a pool
// a night. A pool that fails is logged and left for the next night; the others go on.
export async function runPools(pools, budget, { reserve = 60, rounds = 5, listShare = 0.4, log = console.log } = {}) {
  const night = budget.night;
  const empty = new Set();
  if (night) {
    for (const p of pools) {
      if (!p.prefix) continue;
      try { if ((await probePool(budget.kv, night, p.prefix)).empty) empty.add(p); } catch (e) { log(p.label + " failed:", String(e && e.message || e)); }
    }
    let listing = Math.floor(Math.max(0, budget.left() - reserve) * listShare);
    for (const p of pools) {
      if (!p.prefix || empty.has(p) || listing < 1) continue;
      const st = night.pools.get(p.prefix);
      if (!st || st.complete) continue;
      const before = budget.used();
      try { await probePool(budget.kv, night, p.prefix, listing); } catch (e) { log(p.label + " failed:", String(e && e.message || e)); }
      listing -= budget.used() - before;
    }
  }
  let active = pools.slice();
  for (let round = 0; round < rounds && active.length; round++) {
    const next = [];
    for (let i = 0; i < active.length; i++) {
      const p = active[i];
      if (empty.has(p)) {
        try { const r = await p.run(budget.sub(0)); log(p.label + ":", JSON.stringify(r.body)); } catch (e) { log(p.label + " failed:", String(e && e.message || e)); }
        continue;
      }
      const waiting = active.slice(i).filter((q) => !empty.has(q)).length;
      const share = Math.floor((budget.left() - reserve) / waiting);
      if (share < 20) { log(p.label + ": skipped tonight, " + budget.left() + " KV operations left of " + budget.limit); continue; }
      try {
        const r = await p.run(budget.sub(share));
        log(p.label + ":", JSON.stringify(r.body) + (r.more_in_pool ? " more_in_pool " + JSON.stringify(r.more_in_pool) : ""));
        if (r.more) next.push(p);
      } catch (e) {
        log(p.label + " failed:", String(e && e.message || e));
      }
    }
    active = next;
  }
}
