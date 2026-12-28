// make_pinned_s28.mjs : builds the s28_* bundles of pinned-s28/ (the 2026-12-28 conformance run: the observation {} that stopped
// the reference before nenrin-verify 0.12.1, the edge-z candidates the three implementations already agreed on, and the
// readings VERIFIER.md section 5 now writes down). Unlike make_pinned.mjs the keys are fixed: each is derived from a
// seed named below, and Ed25519 signatures are deterministic, so running this again writes the same bytes. Bundles
// that only add or break an element start from the frozen pinned/fixtures/s00_base.json and need no signature.
// They live apart from pinned/ (whose 45 bundles are published as they are) in pinned-s28/. It writes
// pinned-s28/fixtures/ and pinned-s28/cases.json; then run pin_expected.py.
//   node make_pinned_s28.mjs && python3 pin_expected.py
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { evidenceId } from "../task-delegation-bind-v0/bind.mjs";
import { signObservation, signEdge } from "../task-delegation-bind-v0/sign.mjs";
import { grantRef, receiptId } from "../task-execution-bind-v0/bind_exec.mjs";
import { signGrant, signReceipt } from "../task-execution-bind-v0/sign_exec.mjs";
import { intentId, signIntent } from "../task-execution-bind-v0/preflight.mjs";
import { didKeyEncode, rawFromKeyObject } from "../task-delegation-bind-v0/verify_fixture.mjs";

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
function did(name) {
  const seed = createHash("sha256").update("nenrin conformance-v0 s28 test key " + name, "utf8").digest();
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
  return { privateKey, id: didKeyEncode(rawFromKeyObject(createPublicKey(privateKey))) };
}
const A = did("A"), B = did("B"), C = did("C"), W1 = did("W1"), W2 = did("W2");
const REF = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const ACTION = { tool: "a2a.invoke", target: "/task", args_sha256: "x" };
const T = "task_pinned";
const link = (r) => "nenrin-exec://" + r.receipt_id;

function G(o = {}) {
  const g = { schema: "task-execution-bind-v0/grant", task_id: o.tid === undefined ? T : o.tid, action: o.gaction === undefined ? ACTION : o.gaction, caller_id: A.id, provider_id: B.id, nonce: "n", not_before: o.nb === undefined ? "2026-10-04T00:00:00Z" : o.nb, not_after: o.na === undefined ? "2026-10-04T01:00:00Z" : o.na };
  if (o.noTaskId) delete g.task_id;
  if (!o.noGrantRef) g.grant_ref = grantRef(g);
  return signGrant(g, A.privateKey);
}
function R(grant, o = {}) {
  const r = { schema: "task-execution-bind-v0/receipt", task_id: o.tid === undefined ? T : o.tid, grant_ref: grant.grant_ref, executed_action: o.raction === undefined ? ACTION : o.raction, outcome: { status: "completed", result_sha256: "r", evidence: { kind: "ledger_record", ref: REF, system: o.system === undefined ? "s" : o.system } }, provider_id: B.id, executed_at: o.at === undefined ? "2026-10-04T00:30:00Z" : o.at };
  if (o.noGrantRef) delete r.grant_ref;
  if (o.noTaskId) delete r.task_id;
  r.receipt_id = receiptId(r); return signReceipt(r, B.privateKey);
}
function I(grant, o = {}) {
  const i = { schema: "task-execution-bind-v0/intent", task_id: o.tid === undefined ? T : o.tid, grant_ref: grant.grant_ref, proposed_action: o.iaction === undefined ? ACTION : o.iaction, provider_id: B.id, declared_at: "2026-10-04T00:20:00Z" };
  i.intent_id = intentId(i); return signIntent(i, B.privateKey);
}
// observation: the witness signs it, hop.from signs the edge
function O(x) {
  const q = { task_id: x.tid === undefined ? T : x.tid, hop: { seq: x.seq, from: x.from.id, to: x.to.id }, prev_evidence_id: x.prev === undefined ? null : x.prev, conduct: { verdict: x.v === undefined ? "pass" : x.v, detail_ref: x.ref === undefined ? null : x.ref }, witness_id: x.w.id, observed_at: "2026-10-04T00:30:00Z" };
  q.evidence_id = evidenceId(q);
  return signEdge(signObservation(q, x.w.privateKey), x.from.privateKey);
}
// the two-hop chain A->B (W1, seq 0, carrying ref) then B->C (W2, seq 1)
function chain(ref, o = {}) {
  const h0 = O({ seq: 0, from: A, to: B, w: W1, ref, prev: o.prev0, tid: o.tid, v: o.v0 });
  const h1 = O({ seq: 1, from: B, to: C, w: W2, prev: o.prev1 === undefined ? h0.evidence_id : o.prev1, tid: o.tid });
  return [h0, h1];
}
const base = () => JSON.parse(readFileSync(new URL("./pinned/fixtures/s00_base.json", import.meta.url), "utf8"));
const copy = (v) => JSON.parse(JSON.stringify(v));

const OUT = [];
const add = (name, intent, bundle) => OUT.push({ name, intent, bundle });

// ---- the edge-z candidates of 2026-12-28 that the reference, the PyPI port and the blind implementation already agreed on ----
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h2 = O({ seq: 2, from: C, to: A, w: W1, prev: h1.evidence_id });
  add("s28_three_hop_ok", "edge-z: a valid three hop chain, h2.hop.from = h1.hop.to (R3)", { task_id: T, observations: [h0, h1, h2], grant: g, receipt: r }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h2 = O({ seq: 2, from: C, to: A, w: W1, prev: h0.evidence_id });
  add("s28_h2_prev_h0", "edge-z: the seq 2 observation names h0, not an observation at seq 1: broken_link (R3)", { task_id: T, observations: [h0, h1, h2], grant: g, receipt: r }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h1b = O({ seq: 1, from: B, to: A, w: W1, prev: h0.evidence_id });
  add("s28_seq1_branch", "edge-z: two seq 1 observations B->C and B->A, both naming h0, same verdict: accepted (R3 takes a set; both hop.from are h0.hop.to)", { task_id: T, observations: [h0, h1, h1b], grant: g, receipt: r }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { prev0: REF });
  add("s28_seq0_prev_nonnull", "edge-z: the root's prev_evidence_id is a hex string, not null: root_prev_not_null (R3)", { task_id: T, observations: [h0, h1], grant: g, receipt: r }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { prev1: null });
  add("s28_seq1_prev_null", "edge-z: the seq 1 prev_evidence_id is null: broken_link (R3)", { task_id: T, observations: [h0, h1], grant: g, receipt: r }); }
{ const g = G({ nb: null, na: null }), r = R(g, { at: "2026-02-30T00:00:00Z" }), [h0, h1] = chain(link(r));
  add("s28_at_feb30_no_window", "edge-z: no window, executed_at 2026-02-30 is not a timestamp: invalid_timestamp under execution_invalid (step 2)", { task_id: T, observations: [h0, h1], grant: g, receipt: r }); }
{ const g = G({ nb: null, na: null }), r = R(g, { at: "yesterday" }), [h0, h1] = chain(link(r));
  add("s28_at_yesterday_no_window", "edge-z: no window, executed_at \"yesterday\": invalid_timestamp under execution_invalid (step 2)", { task_id: T, observations: [h0, h1], grant: g, receipt: r }); }
{ const tid = "", g = G({ tid }), r = R(g, { tid }), [h0, h1] = chain(link(r), { tid });
  add("s28_task_id_empty_all", "edge-z: bundle and every record carry task_id \"\", every record re-signed: task_id_missing alone (step 0; s13_g3 is the same reading with records not re-signed)", { task_id: tid, observations: [h0, h1], grant: g, receipt: r }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r));
  add("s28_receipts_dup_identical", "edge-z: receipts holds the same receipt twice and receipt is null: one receipt after dedup, accepted (section 1)", { task_id: T, observations: [h0, h1], grant: g, receipt: null, receipts: [r, copy(r)] }); }
{ const g = G({ gaction: null }), r = R(g, { raction: null }), i = I(g, { iaction: null }), [h0, h1] = chain(link(r));
  add("s28_actions_all_null", "edge-z: grant.action, receipt.executed_action and intent.proposed_action all null: execution_invalid, preflight_invalid, declared_executed_divergence", { task_id: T, observations: [h0, h1], grant: g, receipt: r, intent: i }); }
{ const b = base(); b.observations = { 0: b.observations[0], 1: b.observations[1] };
  add("s28_observations_object", "edge-z: observations is an object keyed 0 and 1, not an array: no observation presented (no_delegation_observations), accepted", b); }
{ const b = base(); b.receipt = [];
  add("s28_receipt_empty_array", "edge-z: receipt is [] beside a grant: execution_invalid (record_not_object) and execution_incomplete_pair", b); }

// ---- step 5's precondition (section 3 step 5, section 5 Malformed records) ----
{ const b = base(); b.receipt = 5; b.intent = 5; b.observations.push(5);
  add("s28_malformed_slots_link", "receipt 5, intent 5, observations [h0, h1, 5], h0 links the receipt that never entered the set: no receipt reconciles, so step 5 does not run (no linkage_receipt_mismatch)", b); }
{ const g = G(), r = R(g), [h0, h1] = chain(null);
  add("s28_malformed_receipt_no_link", "receipts is an object, receipt null, no observation links: no receipt reconciles, so step 5 does not run (no no_digest_link)", { task_id: T, observations: [h0, h1], grant: g, receipt: null, receipts: { 0: r } }); }

// ---- Party continuity, the known weakness of v0 (section 5): accepted now ----
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h1b = O({ seq: 1, from: C, to: A, w: W1, prev: h0.evidence_id });
  add("s28_r3_party_gap", "Party continuity (section 5, known weakness of v0): seq 1 holds B->C and C->A, both naming h0 (A->B); C has no hop delegating to it, and R3 accepts", { task_id: T, observations: [h0, h1, h1b], grant: g, receipt: r }); }

// ---- hop and conduct read one way (section 5, Missing fields inside a record); the reference threw before 0.12.1 ----
{ const b = base(); b.observations.push({});
  add("s28_obs_empty_object", "the observation {}: R1 (witness_id and hop.from both missing), R3 seq_gap (hop.seq missing), task_id_mismatch (record task_id missing); no report before nenrin-verify 0.12.1", b); }
{ const b = base(); b.observations.push({ task_id: b.task_id });
  add("s28_obs_empty_object_with_task_id", "the observation {task_id} with the bundle's task_id: the pair of s28_obs_empty_object without task_id_mismatch", b); }
{ const b = base(); const o = copy(b.observations[1]); delete o.hop; b.observations.push(o);
  add("s28_obs_hop_missing", "a copy of h1 without hop: hop.seq, hop.from and hop.to all missing; R2 fails, edge_sig is not resolved, R3 seq_gap", b); }
{ const b = base(); const o = copy(b.observations[1]); o.hop = null; b.observations.push(o);
  add("s28_obs_hop_null", "a copy of h1 with hop null: read as s28_obs_hop_missing", b); }
{ const b = base(); const o = copy(b.observations[1]); o.conduct = null; b.observations.push(o);
  add("s28_obs_conduct_null", "a copy of h1 with conduct null: R2 fails; its verdict is missing and differs from h1's at seq 1 (witness_disagreement); it is not a link", b); }

// ---- readings the 2026-12-28 blind run had to guess (GAPS B4, B5, B8, B9, B10, B14), now written in section 5 ----
{ const b = base(); b.task_id = null; const g = b.grant; g.task_id = null;
  add("s28_task_id_null_all", "B4: bundle task_id null and a grant whose task_id is null, nothing else: null equals null, so task_id_missing without task_id_mismatch", { task_id: null, grant: g }); }
{ const b = base(); b.require_signatures = false;
  const n = copy(b.observations[1]); n.hop.seq = null; n.conduct.verdict = "fail";
  const m = copy(b.observations[1]); delete m.hop.seq; m.conduct.verdict = "pass";
  b.observations.push(n, m);
  add("s28_r4_seq_missing_vs_null", "B5: without signatures, one observation with hop.seq null (verdict fail) and one with hop.seq missing (verdict pass): two R4 groups, so no witness_disagreement", b); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { v0: { k: 1 } });
  add("s28_r4_object_verdict_dup", "B9: h0 with an object verdict presented twice: R4 compares object verdicts by identity, the two parsed copies differ, witness_disagreement", { task_id: T, observations: [h0, copy(h0), h1], grant: g, receipt: r }); }
{ const g = G({ noGrantRef: true }), r = R(g, { noGrantRef: true }), [h0, h1] = chain(link(r));
  add("s28_2d_grant_ref_missing_both", "B8: without signatures, neither grant nor receipt has grant_ref (the receipt_id recomputes without it): a missing identifier equals a missing one, so the receipt reconciles in step 2d (no execution_unreconciled); the grant fails 2a", { task_id: T, observations: [h0, h1], grant: g, receipt: r, require_signatures: false }); }
{ const g = G(), r = R(g, { system: " " }), [h0, h1] = chain(link(r));
  add("s28_evidence_system_space", "B10: evidence.system is a single space, a non-empty string: evidence_bound_unchecked (step 4)", { task_id: T, observations: [h0, h1], grant: g, receipt: r }); }
{ const g = G({ noTaskId: true }), r = R(g, { noTaskId: true });
  add("s28_task_id_missing_all", "step 0: the bundle has no task_id and neither has any record (grant and receipt, re-signed without it): a missing bundle task_id equals a record whose task_id is missing, so task_id_missing without task_id_mismatch", { grant: g, receipt: r }); }
{ const g = G(), i = I(g);
  add("s28_malformed_grant_intent", "B14: grant 5 and a signed intent, no receipt: the malformed grant is as if null, so preflight_without_grant", { task_id: T, grant: 5, intent: i }); }

mkdirSync(new URL("./pinned-s28/fixtures/", import.meta.url), { recursive: true });
for (const c of OUT) writeFileSync(new URL("./pinned-s28/fixtures/" + c.name + ".json", import.meta.url), JSON.stringify(c.bundle, null, 2) + "\n");
writeFileSync(new URL("./pinned-s28/cases.json", import.meta.url), JSON.stringify(OUT.map((c) => ({ name: c.name, intent: c.intent })), null, 2) + "\n");
console.log("wrote " + OUT.length + " bundles to pinned-s28/fixtures/ and pinned-s28/cases.json");
