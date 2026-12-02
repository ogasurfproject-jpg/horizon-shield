// test/resume_kv_bulk.test.mjs
// GET /resume reads its KV in bulk (resume_fast_v1, 2026-12-02), and the answer does not change by one byte.
//
// Before: one get per entry (up to 400) and one get per record a batch lists, with nothing between the route and the
// 1,000 KV operations one invocation may make. Now: the same keys through the binding's bulk get, 100 keys a call, and
// key by key wherever the binding does not answer an array with a map of strings.
//
// What this file holds, on the LIVE worker (src/worker.js) with a mock KV and a mock agreement intake, no network:
//   1. the same ledger read four ways (key by key; bulk; a bulk get that throws; a bulk get that answers objects)
//      gives the same status and the same body, for /resume (JSON and markdown) and /trust-signal, on made-up ledgers
//      that reach every branch of the route's loop, the 422 of an orphan record and the failure of a broken entry;
//   2. the header x-hs-kv-read says which way was taken and in how many calls;
//   3. a bulk call never carries more than 100 keys and never the same key twice;
//   4. a ledger whose Résumé needs more than 1,000 single gets fails key by key under a KV that refuses the 1,001st
//      operation, and is answered in a dozen calls in bulk, with the body the uncapped key by key read gives.
// The clock is fixed so that evaluated_at and freshness are the same in every read.
//
// To compare with the worker as it was before the change (the bytes must be equal there too), give its path:
//   HS_RESUME_BEFORE=/path/to/src/worker_before.js node test/resume_kv_bulk.test.mjs
// (the file has to sit beside worker.js so that its relative imports resolve).
//
// Run: node test/resume_kv_bulk.test.mjs
import crypto from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadWorker } from "./load.mjs";
import { canonical } from "../nenrin/resume-v1/resume_v1.mjs";
import { canonicalUtf8 } from "../nenrin/agreement-v0/agreement_canonical.mjs";

const RealDate = Date;
const FIXED = RealDate.parse("2026-12-02T03:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(FIXED); }
  static now() { return FIXED; }
};

const ORIGIN = "https://ledger.horizonshield.dev", INTAKE = "https://agreement.horizonshield.dev";
const worker = await loadWorker("src/worker.js");
const before = process.env.HS_RESUME_BEFORE ? (await import(pathToFileURL(resolve(process.env.HS_RESUME_BEFORE)).href)).default : null;
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 900) : "")); } };

// ---- a seeded generator: the same ledgers on every run ----
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];

const HOSTS = ["gate.horizonshield.dev", "shield.the-horizons-innovation.com", "other.example"];
const EPS = ["https://gate.horizonshield.dev/", "https://shield.the-horizons-innovation.com/", "https://mcp.horizonshield.dev/mcp", "https://other.example/x"];
const ANCH = [
  { ots_status: "confirmed", bitcoin_block: 975001, block_time: "2026-11-20T06:00:00Z" },
  { ots_status: "confirmed", bitcoin_block: 975002, block_time: "2026-11-21 06:00 UTC" },
  { ots_status: "pending", bitcoin_block: null, block_time: null },
  { ots_status: "confirmed", bitcoin_block: 975003, block_time: null },
  {},
];
function walk(base, i, r) {
  return { schema: "jidec-path-v1", base, purpose: "a2a-conduct-walk", walked_at: "2026-11-" + String(10 + (i % 15)).padStart(2, "0") + "T0" + (i % 10) + ":00:00Z",
    witness: { name: pick(r, ["anonymous", "w-" + (i % 7)]), vantage: "v" + (i % 5) },
    verdict: { ok: i % 4 !== 0, outcome: i % 4 !== 0 ? "PASS" : "FAIL", n_pass: 5, n_total: 5 },
    nodes: [{ n: 0, kind: "card", request: { method: "GET", url: base + "/.well-known/agent-card.json" }, response: { status: 200, body_sha256: "ab".repeat(32) } }],
    assertions: [] };
}
function wstored(rec, o) {
  const rc = canonical(rec);
  return { sha: sha(rc), record_canonical: o.tamper ? rc + " " : rc, signed: false, mode: o.mode || "full", endpoint: o.endpoint, counted: o.counted !== false,
    count_reason: o.counted === false ? "same witness, same endpoint, same day" : null, purpose: rec.purpose, witness_name: rec.witness.name, vantage: rec.witness.vantage, submitted_at: "2026-11-20T01:00:00Z" };
}
function agreement(parties, checked) {
  const rec = { schema: "a2a-agreement-v1.1", agreement_id: "ag-" + parties.join(","), parties: parties.map((d, i) => ({ role: i ? "contractor" : "principal", domain: d, key_url: "https://" + d + "/keys/agreement.json" })), publication: "public" };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-agreement-v1.1", verdict: "accepted", key_urls_checked: checked } };
}
function admission(domain, i, contract) {
  const rec = { schema: "a2a-admission-v0", admission_id: "adm-" + i, relying_party: { domain, key_url: "https://" + domain + "/keys/door.json" },
    contract_ref: { contract_id: "c-" + i, contract_sha256: contract }, decision: i % 3 ? "admit" : "refuse", reasons: ["inside_grant"], rules: { version: i % 2 ? "0.4" : "0.2" },
    signatures: [{ alg: "ed25519", domain, sig: "s" }], publication: "public" };
  if (i % 2) rec.content = { answered: true, check_sha256: sha("c" + i), checked: true, decision: "pass", input_commit: sha("i" + i), marks: [], rules: "a2a-content-check-v1", rules_sha256: sha("r"), scope_sha256: null, unread: false };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-admission-v0", verdict: "accepted" } };
}
function revocation(contract) {
  const rec = { schema: "a2a-revocation-v0", contract_ref: { contract_id: "c", contract_sha256: contract }, revoked_by: "principal", signatures: [] };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-revocation-v0", verdict: "accepted" } };
}

// one made-up ledger: [store entries], and the intake's files
function ledger(seed, { entries = 40, perBatch = 6, broken = false, orphan = false } = {}) {
  const r = rng(seed);
  const put = new Map();
  const files = {};
  let wi = 0;
  for (let n = 1; n <= entries; n++) {
    const a = pick(r, ANCH), kind = r();
    let e;
    if (kind < 0.40) { // a witness batch
      const items = [];
      const k = 1 + Math.floor(r() * perBatch);
      for (let j = 0; j < k; j++) {
        wi++;
        const host = pick(r, HOSTS), v = r();
        const s = wstored(walk("https://" + host, wi, r), { endpoint: "https://" + host + "/", mode: v < 0.1 ? "commitment" : "full", counted: !(v >= 0.1 && v < 0.2), tamper: orphan && wi % 4 === 3 });
        items.push(s);
        if (v >= 0.2 && v < 0.27) continue; // listed, its bytes missing
        put.set("wit:anchored:" + s.sha, v >= 0.27 && v < 0.31 ? "{not json" : JSON.stringify({ n, stored: s }));
      }
      items.sort((x, y) => (x.sha < y.sha ? -1 : 1));
      const recs = items.map((s, j) => ({ sha: j % 9 === 8 ? s.sha.toUpperCase() : s.sha, purpose: s.purpose, witness_name: s.witness_name, vantage: s.vantage, signed: false }));
      if (r() < 0.2) recs.push({ sha: 7 }, null);
      const rc = JSON.stringify({ schema: "nenrin-witness-batch-v1", anchored_at: "2026-11-20T00:30:00Z", count: recs.length, records: recs });
      e = { n, work: "NENRIN witness batch", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ...a };
    } else if (kind < 0.70) { // an agreement batch: the ledger's pool rows, the intake's rows, admissions, a revocation, a day record
      const pool = [], rows = [];
      const k = 1 + Math.floor(r() * perBatch);
      for (let j = 0; j < k; j++) {
        wi++;
        const host = pick(r, HOSTS), v = r();
        if (v < 0.35) { const s = agreement([host, "buyer-" + wi + ".example.net"], pick(r, [true, true, false, "true"])); pool.push(s); rows.push({ canonical_sha256: s.canonical_sha256, record_schema: s.report.record_schema, verdict: "accepted" }); }
        else if (v < 0.60) { const c = sha("contract" + (wi % 5)); const s = admission(host, wi, c); pool.push(v < 0.40 ? { ...s, record_canonical: s.record_canonical + " " } : s); rows.push({ canonical_sha256: s.canonical_sha256, record_schema: "a2a-admission-v0" }); }
        else if (v < 0.68) { const s = revocation(sha("contract" + (wi % 5))); pool.push(s); rows.push({ canonical_sha256: s.canonical_sha256, record_schema: "a2a-revocation-v0" }); }
        else if (v < 0.75) { rows.push({ canonical_sha256: sha("day" + wi), record_schema: "furui-check-day-v0" }); }
        else if (v < 0.80) { rows.push({ canonical_sha256: sha("gone" + wi), record_schema: "a2a-agreement-v1.1" }); } // listed, not stored
        else { // a row the agreement intake wrote: its bytes are at the intake
          const rec = canonicalUtf8({ schema: "a2a-agreement-v1", agreement_id: "intake-" + wi, parties: [{ role: "principal", domain: host, key_url: "https://" + host + "/keys/agreement.json" }, { role: "contractor", domain: "b.example", key_url: "https://b.example/keys/agreement.json" }] });
          const s = sha(rec);
          rows.push({ sha: s, kind: "agreement", schema: "a2a-agreement-v1", parties: [host, "b.example"], bytes_url: INTAKE + "/agreement/" + s });
          if (v < 0.95) files[INTAKE + "/agreement/" + s] = [200, v < 0.83 ? rec + " " : rec];
        }
      }
      for (const s of pool) put.set("agr:anchored:" + s.canonical_sha256, JSON.stringify({ n, stored: s }));
      const rc = JSON.stringify({ schema: "nenrin-agreement-batch-v1", anchored_at: "2026-11-20T00:45:00Z", count: rows.length, records: rows });
      e = { n, work: "NENRIN agreement batch", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ...a };
    } else if (kind < 0.85) { // a witness walk anchored as its own entry
      wi++;
      const rec = walk("https://" + pick(r, HOSTS), wi, r);
      if (r() < 0.2) delete rec.witness;
      const rc = canonical(rec);
      e = { n, claim_sha256: sha(rc), record_canonical: rc, ...a };
    } else if (kind < 0.95) { // anything else the ledger holds
      const rc = pick(r, ["{}", "plain text", JSON.stringify({ schema: "jidec-claim-v1", x: n }), "[1,2]"]);
      e = { n, claim_sha256: sha(rc), record_canonical: rc, ...a };
    } else continue; // an entry number with nothing stored
    put.set("entry:" + n, JSON.stringify(e));
  }
  if (broken) put.set("entry:" + Math.max(1, entries - 3), "{broken");
  put.set("seq", String(entries));
  put.set("resp:host:gate.horizonshield.dev:" + sha("resp1"), JSON.stringify({ subject: "https://gate.horizonshield.dev", statement: "x" }));
  return { put, files };
}

// ---- four KV bindings over the same store ----
function kvOf(put, how, cap = Infinity) {
  const st = { ops: 0, bulkCalls: 0, maxKeys: 0, dup: false, singles: 0 };
  const one = (k) => (put.has(k) ? put.get(k) : null);
  const tick = () => { st.ops++; if (st.ops > cap) throw new Error("Too many API requests by single worker invocation."); };
  const binding = {
    get: async (k) => {
      if (!Array.isArray(k)) { tick(); st.singles++; return one(k); }
      if (how === "single") { tick(); return null; }                 // a binding that knows nothing of arrays
      if (how === "throws") { tick(); throw new Error("bulk get failed"); }
      tick(); st.bulkCalls++; st.maxKeys = Math.max(st.maxKeys, k.length);
      if (new Set(k).size !== k.length) st.dup = true;
      if (k.length > 100) throw new Error("400: too many keys");
      if (how === "objects") return new Map(k.map((x) => [x, one(x) === null ? null : { v: one(x) }]));
      return new Map(k.map((x) => [x, one(x)]));
    },
    put: async () => {}, delete: async () => {},
    list: async (opt) => { tick(); const pre = (opt && opt.prefix) || ""; return { keys: [...put.keys()].filter((x) => x.startsWith(pre)).map((name) => ({ name })), list_complete: true }; },
  };
  return { binding, st };
}
const answer = (files, req) => { const u = new URL(req.url); const f = files[u.origin + u.pathname]; return f ? new Response(f[1], { status: f[0] }) : new Response("{}", { status: 404 }); };
globalThis.fetch = async () => new Response("not found", { status: 404 });
async function read(w, L, how, path, cap) {
  const { binding, st } = kvOf(L.put, how, cap);
  const env = { LEDGER: binding, AGREEMENT_INTAKE: { fetch: async (req) => answer(L.files, req) } };
  try {
    const r = await w.fetch(new Request(ORIGIN + path), env, { waitUntil: () => {} });
    return { status: r.status, body: await r.text(), hdr: r.headers.get("x-hs-kv-read"), st };
  } catch (err) { return { status: "threw", body: String(err && err.message), hdr: null, st }; }
}

// ---- 1 to 3: many ledgers, every way, every endpoint ----
const LEDGERS = [];
for (let s = 1; s <= 24; s++) LEDGERS.push(["ledger " + s, ledger(s, { entries: 20 + (s * 7) % 60, perBatch: 3 + (s % 6) })]);
LEDGERS.push(["an empty ledger", ledger(900, { entries: 0 })]);
LEDGERS.push(["a ledger past the window of 400", ledger(901, { entries: 430, perBatch: 4 })]);
LEDGERS.push(["an orphan record (422)", ledger(902, { entries: 30, perBatch: 8, orphan: true })]);
LEDGERS.push(["a broken entry", ledger(903, { entries: 30, broken: true })]);
let seen200 = 0, seen422 = 0, seenOther = 0, rowsSeen = 0, ncSeen = 0, measSeen = 0, admSeen = 0;
for (const [name, L] of LEDGERS) {
  for (const ep of EPS) {
    for (const path of ["/resume?endpoint=" + encodeURIComponent(ep), "/resume?format=md&endpoint=" + encodeURIComponent(ep), "/trust-signal?endpoint=" + encodeURIComponent(ep)]) {
      const tag = name + " " + path.slice(0, 24) + " @ " + new URL(ep).host;
      const a = await read(worker, L, "single", path), b = await read(worker, L, "bulk", path), c = await read(worker, L, "throws", path), d = await read(worker, L, "objects", path);
      t(tag + ": bulk gives the status of key by key", a.status === b.status, [a.status, b.status]);
      t(tag + ": bulk gives the bytes of key by key", a.body === b.body);
      t(tag + ": a bulk get that throws falls back to the same bytes", a.status === c.status && a.body === c.body);
      t(tag + ": a bulk get that answers objects falls back to the same bytes", a.status === d.status && a.body === d.body);
      t(tag + ": no bulk call over 100 keys, no key twice", b.st.maxKeys <= 100 && !b.st.dup && !d.st.dup, b.st);
      if (before) {
        const o = await read(before, L, "single", path);
        t(tag + ": the worker before the change gave the same status and bytes", o.status === a.status && o.body === a.body && o.body === b.body, [o.status, a.status]);
        t(tag + ": key by key makes no more KV calls than before, plus the two bulk attempts' chunks", a.st.singles <= o.st.singles, [a.st.singles, o.st.singles]);
      }
      if (path.startsWith("/resume?endpoint=")) {
        if (a.status === 200) {
          seen200++;
          const j = JSON.parse(a.body);
          rowsSeen += j.agreements.length; ncSeen += j.not_counted.length; measSeen += j.measurements.length; admSeen += j.admissions.length;
          const nE = Math.min(Number(L.put.get("seq")), 400);
          if (nE === 0) { t(tag + ": nothing to read, one call (seq) every way", [a, b, c, d].every((x) => x.hdr === "bulk; ops=1"), [a.hdr, b.hdr, c.hdr, d.hdr]); continue; }
          t(tag + ": header says key by key", /^single; ops=\d+$/.test(a.hdr || ""), a.hdr);
          t(tag + ": header says bulk, and counts the calls", /^bulk; ops=\d+$/.test(b.hdr || "") && Number(b.hdr.split("=")[1]) === 1 + b.st.bulkCalls && b.st.bulkCalls >= Math.ceil(nE / 100), [b.hdr, b.st]);
          t(tag + ": in bulk the loop reads no key on its own", b.st.singles === 1 + (j.subject_responses ? j.subject_responses.length : 0), b.st);
          t(tag + ": the fallbacks say key by key", /^single; /.test(c.hdr || "") && /^single; /.test(d.hdr || ""), [c.hdr, d.hdr]);
        } else if (a.status === 422) seen422++; else seenOther++;
      }
    }
  }
}
t("the made-up ledgers reached answers of 200, a 422 and a failure", seen200 > 60 && seen422 >= 1 && seenOther >= 1, { seen200, seen422, seenOther });
t("and filled measurements, agreements[], admissions[] and not_counted", measSeen > 20 && rowsSeen > 10 && admSeen > 10 && ncSeen > 50, { measSeen, rowsSeen, admSeen, ncSeen });

// ---- 4: more than 1,000 single gets ----
{
  const L = ledger(77, { entries: 400, perBatch: 9 });
  const path = "/resume?endpoint=" + encodeURIComponent("https://gate.horizonshield.dev/");
  const free = await read(worker, L, "single", path);
  const capped = await read(worker, L, "single", path, 1000);
  const bulk = await read(worker, L, "bulk", path, 1000);
  t("the big ledger needs more than 1,000 single gets", free.st.singles > 1000 && free.status === 200, free.st);
  t("key by key, a KV that refuses the 1,001st operation fails the Résumé", capped.status !== 200, capped.status);
  t("in bulk the same KV answers it", bulk.status === 200, [bulk.status, bulk.body.slice(0, 200)]);
  t("in a dozen calls or so", bulk.st.ops <= 25 && bulk.st.maxKeys === 100, bulk.st);
  t("with the bytes of the uncapped key by key read", bulk.body === free.body);
  if (before) {
    const o = await read(before, L, "single", path), oc = await read(before, L, "single", path, 1000);
    t("the worker before the change: same bytes uncapped, and it fails under the cap", o.body === free.body && oc.status !== 200, [o.status, oc.status]);
  }
}

console.log("answers 200: " + seen200 + ", 422: " + seen422 + ", failures: " + seenOther + "; measurements " + measSeen + ", agreements " + rowsSeen + ", admissions " + admSeen + ", not_counted " + ncSeen);
console.log("");
if (fail) { console.log("FAIL " + fail + " of " + (pass + fail) + " (resume_kv_bulk: the Résumé's KV in bulk, the same bytes)"); process.exit(1); }
console.log("PASS " + pass + "/" + pass + " (resume_kv_bulk: the Résumé's KV in bulk, the same bytes" + (before ? "; compared with the worker before the change" : "") + ")");
