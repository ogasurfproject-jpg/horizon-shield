// make_strict1.mjs : builds the bundles of strict-1/, which pin delegation_rules strict-1 (provenance-v0/VERIFIER.md
// section 5A): the key itself (strict-1, null, and values no verifier knows), (a) party identifiers, (b) party
// continuity, (c) verdicts compared by canonical form. Keys are derived from named seeds and times are fixed, so a re-run
// writes the same bytes. Bundles that only add the key start from the frozen pinned/fixtures/s00_base.json.
//   node make_strict1.mjs && python3 pin_expected.py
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
  const seed = createHash("sha256").update("nenrin conformance-v0 strict-1 test key " + name, "utf8").digest();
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
  if (x.mod) x.mod(q);
  q.evidence_id = evidenceId(q);
  return signEdge(signObservation(q, x.w.privateKey), x.from.privateKey);
}
// the two-hop chain A->B (W1, seq 0, carrying ref) then B->C (W2, seq 1)
function chain(ref, o = {}) {
  const h0 = O({ seq: 0, from: A, to: B, w: W1, ref, prev: o.prev0, tid: o.tid, v: o.v0, mod: o.mod0 });
  const h1 = O({ seq: 1, from: B, to: C, w: W2, prev: o.prev1 === undefined ? h0.evidence_id : o.prev1, tid: o.tid });
  return [h0, h1];
}
const base = () => JSON.parse(readFileSync(new URL("./pinned/fixtures/s00_base.json", import.meta.url), "utf8"));
const copy = (v) => JSON.parse(JSON.stringify(v));

const OUT = [];
const add = (name, intent, bundle) => OUT.push({ name, intent, bundle });
const S = "strict-1";

// ---- the key itself ----
{ const b = base(); b.delegation_rules = S;
  add("st1_base", "the frozen s00_base with delegation_rules strict-1: a continuous chain with named parties, accepted, the report says strict-1", b); }
{ const b = base(); b.delegation_rules = null;
  add("st1_null", "delegation_rules null is v0: the same signature as s00_base, the report says v0", b); }
for (const [n, v] of [["strict_2", "strict-2"], ["v0", "v0"], ["empty", ""], ["case", "Strict-1"], ["number", 1], ["true", true], ["false", false], ["object", {}], ["array", ["strict-1"]]]) {
  const b = base(); b.delegation_rules = v;
  add("st1_unknown_" + n, "delegation_rules " + JSON.stringify(v) + " is not a rule set this verifier knows: unknown_delegation_rules, v0 applied to the rest, refused", b);
}

// ---- (a) party identifiers ----
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { mod0: (q) => { delete q.witness_id; } });
  add("st1_a_witness_missing_nosig", "(a) without signatures, h0 has no witness_id (hop.from present): v0 accepts (R1 passes), strict-1 refuses with party_id_missing", { task_id: T, observations: [h0, h1], grant: g, receipt: r, require_signatures: false, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { mod0: (q) => { q.witness_id = ""; } });
  add("st1_a_witness_empty_nosig", "(a) without signatures, h0's witness_id is \"\": v0 accepts, strict-1 refuses with party_id_missing", { task_id: T, observations: [h0, h1], grant: g, receipt: r, require_signatures: false, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { mod0: (q) => { delete q.hop.to; } });
  add("st1_a_to_missing_nosig", "(a) without signatures, h0 has no hop.to: v0 accepts (R1 compares a present witness with a missing hop.to), strict-1 refuses with party_id_missing, and with party_gap too (h1.hop.from B has no hop.to to continue)", { task_id: T, observations: [h0, h1], grant: g, receipt: r, require_signatures: false, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { mod0: (q) => { q.hop.from = 7; } });
  add("st1_a_from_number_nosig", "(a) without signatures, h0's hop.from is the number 7: v0 accepts, strict-1 refuses with party_id_missing", { task_id: T, observations: [h0, h1], grant: g, receipt: r, require_signatures: false, delegation_rules: S }); }

// ---- (b) party continuity ----
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h1b = O({ seq: 1, from: C, to: A, w: W1, prev: h0.evidence_id });
  add("st1_b_party_gap", "(b) seq 1 holds B->C and C->A, both naming h0 (A->B): v0 accepts (pinned-s28 s28_r3_party_gap), strict-1 refuses with party_gap", { task_id: T, observations: [h0, h1, h1b], grant: g, receipt: r, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h2 = O({ seq: 2, from: C, to: A, w: W1, prev: h1.evidence_id });
  add("st1_b_three_hop_ok", "(b) A->B, B->C, C->A, each naming the one before: accepted under strict-1", { task_id: T, observations: [h0, h1, h2], grant: g, receipt: r, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h1b = O({ seq: 1, from: B, to: A, w: W1, prev: h0.evidence_id }); const h2 = O({ seq: 2, from: A, to: C, w: W2, prev: h1b.evidence_id });
  add("st1_b_branch_ok", "(b) a branch at seq 1 (B->C and B->A, both continuing h0) and seq 2 from A naming B->A: accepted under strict-1", { task_id: T, observations: [h0, h1, h1b, h2], grant: g, receipt: r, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h1b = O({ seq: 1, from: B, to: A, w: W1, prev: h0.evidence_id }); const h2 = O({ seq: 2, from: C, to: A, w: W2, prev: h1b.evidence_id });
  add("st1_b_branch_gap", "(b) seq 2 from C names B->A, whose hop.to is A: party_gap under strict-1, although B->C is also at seq 1 (only the observations prev_evidence_id names count)", { task_id: T, observations: [h0, h1, h1b, h2], grant: g, receipt: r, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r));
  add("st1_b_named_twice_ok", "(b) h0 presented twice: two presented observations have the evidence_id h1 names, one is enough; accepted under strict-1", { task_id: T, observations: [h0, copy(h0), h1], grant: g, receipt: r, delegation_rules: S }); }
{ const g = G(), r = R(g), [h0, h1] = chain(link(r)); const h2 = O({ seq: 2, from: B, to: A, w: W1, prev: h0.evidence_id });
  add("st1_b_broken_link_first", "(b) seq 2 names h0 (broken_link) and also does not continue: one delegation_chain_broken, reason broken_link, under strict-1", { task_id: T, observations: [h0, h1, h2], grant: g, receipt: r, delegation_rules: S }); }

// ---- (c) verdicts by canonical form ----
{ const g = G(), r = R(g), [h0, h1] = chain(link(r), { v0: { k: 1 } });
  add("st1_c_object_dup", "(c) h0 with the object verdict {k:1} presented twice: one value under strict-1, no witness_disagreement (v0 gives it, pinned-s28 s28_r4_object_verdict_dup)", { task_id: T, observations: [h0, copy(h0), h1], grant: g, receipt: r, delegation_rules: S }); }
const twoWitnesses = (v1, v2, name, intent) => { const g = G(), r = R(g), [h0, h1] = chain(link(r), { v0: v1 }); const w = O({ seq: 0, from: A, to: B, w: W2, v: v2, ref: link(r) });
  add(name, intent, { task_id: T, observations: [h0, w, h1], grant: g, receipt: r, delegation_rules: S }); };
twoWitnesses({ a: 1, b: 2 }, { b: 2, a: 1 }, "st1_c_same_members", "(c) two witnesses of seq 0 with {a:1,b:2} and {b:2,a:1}: the same canonical bytes, they agree under strict-1");
twoWitnesses({}, [], "st1_c_object_vs_array", "(c) {} against []: different canonical bytes, witness_disagreement under strict-1");
twoWitnesses([1, 2], [2, 1], "st1_c_array_order", "(c) [1,2] against [2,1]: different canonical bytes, witness_disagreement under strict-1");
twoWitnesses({ k: 1 }, "pass", "st1_c_object_vs_string", "(c) an object verdict against the string pass: witness_disagreement under strict-1");

mkdirSync(new URL("./strict-1/fixtures/", import.meta.url), { recursive: true });
for (const c of OUT) writeFileSync(new URL("./strict-1/fixtures/" + c.name + ".json", import.meta.url), JSON.stringify(c.bundle, null, 2) + "\n");
writeFileSync(new URL("./strict-1/cases.json", import.meta.url), JSON.stringify(OUT.map((c) => ({ name: c.name, intent: c.intent })), null, 2) + "\n");
console.log("wrote " + OUT.length + " bundles to strict-1/fixtures/ and strict-1/cases.json");
