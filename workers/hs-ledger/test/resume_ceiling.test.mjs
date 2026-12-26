// test/resume_ceiling.test.mjs (2026-12-10)
// The 400-entry ceiling of GET /resume (2026-12-10). An agreement or an admission in an entry older than the newest 400 was
// dropped from agreements[] and admissions[] without a word (on 2026-12-10 entry 83's agreement went: 7 agreements became 6).
// Agreements and admissions are now read from every entry; measurements keep the ceiling, and scan says which entries
// were read for them and how many were not. Runs on the LIVE worker
// (src/worker.js) with a mock KV shaped like the agreement pool's daily batch (nenrin-agreement-batch-v1, the stored
// bytes at agr:anchored:<sha>). No network.
//
// Run: node test/resume_ceiling.test.mjs
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorker, mockKV } from "./load.mjs";
import { canonicalUtf8 } from "../nenrin/agreement-v0/agreement_canonical.mjs";
import { canonical as resumeCanonical } from "../nenrin/resume-v1/resume_v1.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIGIN = "https://ledger.horizonshield.dev";
const worker = await loadWorker("src/worker.js");
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; console.log("ok   " + name); } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 700) : "")); } };
globalThis.fetch = async () => new Response("not found", { status: 404 });

// marker strings: every text a relying party writes into an admission carries one, so a copy into the Résumé shows
const MARK = {
  admission_id: "MARKadmissionid", key_url: "MARKkeyurl", contract_id: "MARKcontractid", clause: "MARKclause",
  establishes: "MARKestablishes", nonce: "MARKnonce", presentation: "MARKpresentation", sig: "MARKsig", immune: "MARKimmune",
};
const H = (c) => c.repeat(32);
const CONTRACT = H("c1");
function content04({ decision = "pass", marks = [], checked = true, answered = true, unread = false } = {}) {
  return { answered, check_sha256: H("a1"), checked, decision, input_commit: H("a2"), marks, rules: "a2a-content-check-v1", rules_sha256: H("a3"),
    scope_sha256: marks.length ? H("a4") : null, unread };
}
function content03() {
  return { answered: true, check_sha256: H("b1"), checked: true, input_sha256: H("b2"), rules: "a2a-content-check-v0", rules_sha256: H("b3"),
    scope_conflict: null, scope_sha256: null, verdict: "none" };
}
// an a2a-admission-v0 record as the intake stores it (the resume route does not check signatures; the intake did)
function admission(domain, { version = "0.4", decision = "admit", reasons = ["inside_grant"], content = undefined, contract = CONTRACT, id = "1" } = {}) {
  const rec = {
    schema: "a2a-admission-v0", admission_id: MARK.admission_id + "-" + id,
    relying_party: { domain, key_url: "https://" + domain + "/" + MARK.key_url + "/keys.json" },
    contract_ref: { contract_id: MARK.contract_id, contract_sha256: contract },
    action_ref: { action_binding_digest: H("d1"), nonce: MARK.nonce },
    presentation_ref: { presented: MARK.presentation }, chain_view: { height: 974100 }, revocations_seen: [],
    decision, reasons, clause: MARK.clause, rules: version === "v0" ? {} : { version },
    establishes: [MARK.establishes], does_not_establish: ["x"], signatures: [{ alg: "ed25519", domain, sig: MARK.sig }],
    publication: "public",
  };
  if (version === "0.2" || version === "0.3" || version === "0.4") rec.immune = { note: MARK.immune };
  if (version === "0.3") rec.content = content === undefined ? content03() : content;
  if (version === "0.4") rec.content = content === undefined ? content04() : content;
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-admission-v0", verdict: "accepted" } };
}
function revocation(contract = CONTRACT) {
  const rec = { schema: "a2a-revocation-v0", contract_ref: { contract_id: MARK.contract_id, contract_sha256: contract }, revoked_by: "principal", signatures: [] };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-revocation-v0", verdict: "accepted" } };
}
function agreement(parties) {
  const rec = { schema: "a2a-agreement-v1.1", agreement_id: "ag-" + parties.join(","), parties: parties.map((d, i) => ({ role: i ? "contractor" : "principal", domain: d, key_url: "https://" + d + "/keys/agreement.json" })), publication: "public" };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-agreement-v1.1", verdict: "accepted", key_urls_checked: true } };
}
function tamper(s) { return { ...s, record_canonical: s.record_canonical + " " }; }
function batch(n, items, { ots_status = "confirmed", bitcoin_block = 974000 + n, block_time = "2026-11-01T01:00:00Z" } = {}) {
  const b = { schema: "nenrin-agreement-batch-v1", anchored_at: "2026-11-01T00:30:00Z", count: items.length,
    records: [...items].sort((a, c) => (a.canonical_sha256 < c.canonical_sha256 ? -1 : 1)).map((s) => ({ canonical_sha256: s.canonical_sha256, record_schema: s.report.record_schema, verdict: "accepted", verifier_version: "x" })) };
  const rc = JSON.stringify(b);
  return { n, work: "NENRIN agreement batch", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ots_status, bitcoin_block, block_time };
}
let kv, env;
// the binding answers bulk gets (an array of up to 100 keys gives a Map) as Cloudflare's does; BULK "throws" makes every
// bulk get fail. singlesBelow counts the single gets of entries below the ceiling: there must be none.
let BULK = "ok", singlesBelow = 0, LOW = 0;
function withBulk(b) {
  return { ...b, get: async (k, o) => {
    if (!Array.isArray(k)) { const m = /^entry:(\d+)$/.exec(k); if (m && +m[1] < LOW) singlesBelow++; return b.get(k, o); }
    if (BULK === "throws") throw new Error("bulk get failed");
    if (k.length > 100) throw new Error("400: too many keys");
    const vals = await Promise.all(k.map((x) => b.get(x)));
    return new Map(k.map((x, i) => [x, vals[i] === undefined ? null : vals[i]]));
  } };
}
function seed(entries, extra = []) {
  const put = [["seq", String(Math.max(0, ...entries.map(([e]) => e.n)))]];
  for (const [e, items] of entries) {
    put.push(["entry:" + e.n, JSON.stringify(e)]);
    for (const s of items) put.push(["agr:anchored:" + s.canonical_sha256, JSON.stringify({ n: e.n, stored: s })]);
  }
  for (const x of extra) put.push(x);
  kv = mockKV(put); env = { LEDGER: withBulk(kv.binding), LEDGER_ADMIN_TOKEN: "t".repeat(64) };
}
const resume = async (ep) => {
  const r = await worker.fetch(new Request(ORIGIN + "/resume?endpoint=" + encodeURIComponent(ep)), env, { waitUntil: () => {} });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (_e) {}
  return { status: r.status, j, text };
};

const RP = "shield.example.org";
const EP = "https://" + RP + "/";
// a witness walk anchored as its own entry (jidec-path-v1 with a witness), as resume_route_selftest makes it
function walkEntry(n, base) {
  const rec = { schema: "jidec-path-v1", base, purpose: "a2a-conduct-walk", walked_at: "2026-11-01T00:00:00Z", witness: { name: "w", vantage: "tokyo" },
    verdict: { ok: true, outcome: "PASS", n_pass: 1, n_total: 1 }, nodes: [{ n: 0, kind: "card", request: { method: "GET", url: base + "/.well-known/agent-card.json" }, response: { status: 200, body_sha256: "ab".repeat(32) } }], assertions: [] };
  const rc = resumeCanonical(rec);
  return { n, claim_sha256: sha(rc), record_canonical: rc, ots_status: "confirmed", bitcoin_block: 974000 + n, block_time: "2026-11-01T06:00:00Z" };
}
const filler = (n) => ({ n, claim_sha256: H("ee"), record_canonical: JSON.stringify({ schema: "jidec-claim-v1", work: "filler " + n }), ots_status: "confirmed", bitcoin_block: 974000 + n, block_time: "2026-11-01T06:00:00Z" });
const oldAg = agreement([RP, "buyer.example.net"]);
const oldAd = admission(RP, { id: "old" });
const newAg = agreement([RP, "seller.example.net"]);
const SEQ = 450;
const ents = [];
for (let n = 1; n <= SEQ; n++) {
  if (n === 10) ents.push([batch(10, [oldAg, oldAd]), [oldAg, oldAd]]);
  else if (n === 20) ents.push([walkEntry(20, "https://" + RP), []]);
  else if (n === 440) ents.push([batch(440, [newAg]), [newAg]]);
  else if (n === 445) ents.push([walkEntry(445, "https://" + RP), []]);
  else ents.push([filler(n), []]);
}
seed(ents);
const t0 = performance.now();
const r = await resume(EP);
const ms = performance.now() - t0;
t("C1. the agreement in entry 10 (older than the newest 400) is in agreements[], with the one in entry 440", r.status === 200
  && JSON.stringify(r.j.agreements.map((a) => a.ledger_n)) === JSON.stringify([10, 440]), r.j && r.j.agreements);
t("C2. the admission in entry 10 is in admissions[]", r.status === 200 && r.j.admissions.length === 1 && r.j.admissions[0].ledger_n === 10, r.j && r.j.admissions);
t("C3. measurements keep the ceiling: the walk in entry 445 is counted, the one in entry 20 is not read", r.status === 200
  && r.j.measurements.length === 1 && r.j.measurements[0].source_ledger_n === 445, r.j && r.j.measurements && r.j.measurements.map((m) => m.ledger_n));
const sc = r.j && r.j.scan;
t("C4. scan says what was read: measurements from entry 51 to 450, agreements and admissions from entry 1, 50 entries not read for measurements",
  sc && sc.ceiling === 400 && sc.entries_read === 400 && sc.measurements_read && sc.measurements_read.from_n === 51 && sc.measurements_read.to_n === 450
  && sc.agreements_read && sc.agreements_read.from_n === 1 && sc.agreements_read.to_n === 450 && sc.not_read_for_measurements === 50 && sc.complete === false, sc);
t("C5. scan.does_not_establish says that a missing measurement before entry 51 is not looked at", sc && Array.isArray(sc.does_not_establish)
  && sc.does_not_establish.some((x) => /1 to 50/.test(x)), sc && sc.does_not_establish);
// the same ledger with 300 entries: everything read, complete
const ents2 = ents.filter(([e]) => e.n <= 300);
seed(ents2);
const r2 = await resume(EP);
t("C6. a ledger within the ceiling: complete, nothing left unread, the walk in entry 20 counted", r2.status === 200 && r2.j.scan.complete === true
  && r2.j.scan.not_read_for_measurements === 0 && r2.j.measurements.some((m) => m.source_ledger_n === 20) && r2.j.agreements.map((a) => a.ledger_n).join() === "10", r2.j && r2.j.scan);
// the bulk read fails: entries 1 to 50 are read one get a key, and the answer is the same bytes as in bulk
// (both made at one instant: resume_sha256 covers evaluated_at, so two made in different seconds are not the same bytes)
seed(ents); singlesBelow = 0; LOW = 51;
const clock = Date, at = Date.now();
globalThis.Date = class extends clock { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } };
const r3b = await resume(EP);
const bulkSingles = singlesBelow;
BULK = "throws"; singlesBelow = 0;
const r3 = await resume(EP);
BULK = "ok"; LOW = 0;
globalThis.Date = clock;
t("C7. the bulk read fails: entries 1 to 50 are read one get a key, the same answer as in bulk (agreements from entry 1)",
  r3.status === 200 && r3b.status === 200 && bulkSingles === 0 && singlesBelow === 50 && r3.text === r3b.text
  && r3.j.scan.agreements_read.from_n === 1 && r3.j.agreements.map((a) => a.ledger_n).sort().join() === "10,440", { bulkSingles, singlesBelow, st: [r3.status, r3b.status] });
// an entry below the ceiling that is not JSON, and one whose record is not a batch: the Résumé still answers
seed(ents.map(([e, items]) => e.n === 30 ? [{ ...e }, items] : [e, items]), [["entry:31", "{not json nenrin-agreement-batch-v1"], ["entry:32", JSON.stringify({ n: 32, record_canonical: "nenrin-agreement-batch-v1 but not JSON" })]]);
const r4 = await resume(EP);
t("C8. an entry below the ceiling that does not parse, or names the batch schema without being one, is passed over",
  r4.status === 200 && r4.j.agreements.map((a) => a.ledger_n).sort().join() === "10,440" && r4.j.scan.agreements_read.from_n === 1, r4.status + " " + (r4.j ? JSON.stringify(r4.j.agreements) : r4.text.slice(0, 200)));
console.log(`(one Résumé over ${SEQ} entries in ${ms.toFixed(0)} ms on this machine)`);
console.log(fail ? `${pass} passed, ${fail} failed` : `PASS ${pass}/${pass} (resume_ceiling: agreements and admissions from every entry; measurements keep the 400-entry ceiling)`);
process.exit(fail ? 1 : 0);
