// nenrin-provenance-verify-v0 : one verifier over the whole provenance graph of one A2A task.
//
// It composes three layers that each stand on their own and imports their pinned primitives unchanged:
//   task-delegation-bind-v0 : third-party OBSERVATION of the delegation chain (R1..R4, witness_sig, edge_sig)
//   task-execution-bind-v0  : caller/gateway ACTION + OUTCOME binding (E1..E3, caller_sig, provider_sig)
//   outcome_evidence        : the outcome's commitment to an independently checkable pointer
// and adds the cross-layer checks no single layer can make: task identity across every record, and the
// digest-bound linkage from an observation to the reconciled receipt. It opens no socket and has no clock.
// Key resolution (resolve) and evidence confirmation (lookup) are injected, exactly like the layers below.
//
// Report shape mirrors a2a-agreement-verify-v0: verdict, refusals, findings, establishes, does_not_establish.
// Fail-closed for readers: a refused report establishes nothing; disagreement and equivocation are surfaced,
// never collapsed into the favorable outcome. The wall that no signature can cross (no side-effect oracle) is
// written into does_not_establish on every report, accepted or refused.
import { evidenceId, verifyObservation, chainContinuous, aggregateVerdict, canonical, childOf } from "../task-delegation-bind-v0/bind.mjs";
import { verifySigned as verifyObservationSigned } from "../task-delegation-bind-v0/sign.mjs";
import { receiptId, verifyExecution, reconcileOutcome } from "../task-execution-bind-v0/bind_exec.mjs";
import { verifySignedExecution, reconcileSigned } from "../task-execution-bind-v0/sign_exec.mjs";
import { verifyEvidence } from "../task-execution-bind-v0/outcome_evidence.mjs";
import { verifyPreflight, verifyIntentSig, intentMatchesReceipt } from "../task-execution-bind-v0/preflight.mjs";

export const VERIFIER_VERSION = "0.2.0";
// 0.2.0 (nenrin-verify npm 0.13.0, PyPI 0.14.0, Go 0.8.0): delegation_rules, beside require_signatures. Absent or null,
// nothing changes. "strict-1" closes the three known weaknesses of v0 for a bundle that asks for it: (a) R1 needs
// witness_id, hop.from and hop.to to be non-empty strings (party_id_missing); (b) R3 needs hop.from to equal the hop.to of
// an observation that prev_evidence_id names (party_gap); (c) R4 compares object and array verdicts by canonical form.
// Any other value is refused (unknown_delegation_rules). Every report names the rules it applied (delegation_rules),
// because a verifier from before 0.2.0 ignores the key and applies v0. Corpus: conformance-v0/strict-1.
// 0.1.9 (nenrin-verify npm 0.12.1, PyPI 0.13.1, Go 0.7.1): hop.seq, hop.from, hop.to, conduct.verdict and conduct.detail_ref
// are read one way in every rule (childOf): a hop or conduct that is missing or not an object has every child missing.
// Before, a missing or null hop or conduct threw with no report (the observation {}), and R4 grouped an observation whose
// hop is 0, "" or false under that value (0 joined seq 0), which could add witness_disagreement. Corpus: conformance-v0/pinned-s28.
// 0.1.8 (nenrin-verify npm 0.10.1, PyPI 0.11.1, Go 0.6.1): without signatures, step 2d still needs a named provider.
// With require_signatures false, a grant whose provider_id is null or absent was reconciled by any receipt for its
// grant_ref, and so was a receipt from another provider (fail-open). Now an open grant is no_authorized_provider and
// only receipts whose provider_id equals the grant's reconcile, as VERIFIER.md section 2d says. Signed mode is unchanged.
// 0.1.7 (nenrin-verify 0.5.3, #29): a record's own "__proto__" wire key is part of its preimage like any other
// non-derived field (section 2). The preimage copies used Object.assign, which does not copy that one own key, so a
// record with "__proto__" added after signing recomputed to its stored id and was accepted. Corpus: interop-v0.3/own-proto.
export const LINK_PREFIX = "nenrin-exec://";
export const DELEGATION_RULES = ["strict-1"];

// strict-1 (a): the three party identifiers of an observation are non-empty strings.
export function partiesNamed(o) {
  return [o.witness_id, childOf(o, "hop", "from"), childOf(o, "hop", "to")].every((v) => typeof v === "string" && v.length > 0);
}

// strict-1 (b): every observation at seq k > 0 continues, by hop.from, the hop.to of at least one presented observation
// at seq k - 1 whose recomputed evidence_id equals its prev_evidence_id. Run only when chainContinuousSet holds.
export function partyContinuous(observations) {
  const bySeq = new Map();
  for (const o of observations) { const s = childOf(o, "hop", "seq"); if (!bySeq.has(s)) bySeq.set(s, []); bySeq.get(s).push(o); }
  for (const s of [...bySeq.keys()].sort((a, b) => a - b)) {
    if (s === 0) continue;
    for (const o of bySeq.get(s)) {
      const from = childOf(o, "hop", "from");
      const named = bySeq.get(s - 1).filter((p) => evidenceId(p) === o.prev_evidence_id);
      if (!(typeof from === "string" && from.length > 0 && named.some((p) => childOf(p, "hop", "to") === from))) return { ok: false, reason: "party_gap", at: s };
    }
  }
  return { ok: true };
}

// strict-1 (c): R4 with object and array verdicts compared by canonical form. Other values compare as in v0 (missing is one
// value, null, booleans, numbers and strings by value); a value with no canonical form differs from every other.
export function aggregateVerdictCanonical(observationsForHop) {
  const prims = new Set(), canon = new Set(); let uncanonical = 0; let first; let any = false;
  for (const o of observationsForHop) {
    const v = childOf(o, "conduct", "verdict");
    if (!any) { first = v; any = true; }
    if (v !== null && typeof v === "object") { let c; try { c = canonical(v); } catch (_e) { c = null; } if (c === null) uncanonical++; else canon.add(c); }
    else prims.add(v);
  }
  const distinct = prims.size + canon.size + uncanonical;
  if (distinct === 0) return "no_evidence";
  if (distinct > 1) return "disagreement";
  return first;
}

// R3 generalized to a SET with possibly several witnesses per hop: seqs contiguous from 0, every root has a
// null prev, and every non-root prev_evidence_id resolves to SOME presented observation of the prior hop.
// With exactly one witness per hop this is the pinned chainContinuous, and provenance_adversarial asserts that.
export function chainContinuousSet(observations) {
  const bySeq = new Map();
  for (const o of observations) {
    const s = childOf(o, "hop", "seq");
    if (!bySeq.has(s)) bySeq.set(s, []);
    bySeq.get(s).push(o);
  }
  const seqs = [...bySeq.keys()].sort((a, b) => a - b);
  for (let i = 0; i < seqs.length; i++) if (seqs[i] !== i) return { ok: false, reason: "seq_gap", at: i };
  for (const s of seqs) {
    for (const o of bySeq.get(s)) {
      if (s === 0) { if (o.prev_evidence_id !== null) return { ok: false, reason: "root_prev_not_null", at: 0 }; }
      else {
        const prior = new Set(bySeq.get(s - 1).map(evidenceId));
        if (!prior.has(o.prev_evidence_id)) return { ok: false, reason: "broken_link", at: s };
      }
    }
  }
  return { ok: true };
}

export function verifyProvenance(input) {
  const task_id = input && input.task_id;
  // 0.1.6 (interop-v0.2/edge, kuangmi-bit's two open questions): a record slot or list element that is present but
  // not an object (and not the null/false "not presented" markers) is malformed. It is refused in its own step with
  // reason record_not_object and is otherwise not presented: it is not consulted by step 0, R3, R4 or linkage, and
  // it never makes a verdict "accepted". Before 0.1.6 the reference threw on a non-object observation and treated a
  // non-object record as a record (a cascade of accidental refusals including task_id_mismatch).
  const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const notPresented = (v) => v === undefined || v === null || v === false;
  const rawObservations = Array.isArray(input.observations) ? input.observations : [];
  const malformedObservations = []; rawObservations.forEach((o, i) => { if (!isRecord(o)) malformedObservations.push(i); });
  const observations = rawObservations.filter(isRecord);
  const malformedRecords = [];                                     // [slot, index?]
  const slot = (name) => { const v = input[name]; if (notPresented(v)) return null; if (isRecord(v)) return v; malformedRecords.push(name); return null; };
  const grant = slot("grant");
  const primaryReceipt = slot("receipt");
  // 0.1.3 (horizon-shield#26, reported by Poke-nushi). `receipt` and `receipts` used to feed different checks: the
  // action check ran on `receipt`, reconciliation and the reported receipt_id on `receipts`, so receipt A with
  // receipts [B] reported B's id under A's verdict. Now there is one receipt set, the union of both inputs, and
  // every authentic receipt in it passes the same action and binding checks as the primary one.
  const receipts = [];
  { const seen = new Set();
    const extra = Array.isArray(input.receipts) ? input.receipts : [];
    extra.forEach((r, i) => { if (!isRecord(r)) malformedRecords.push("receipts[" + i + "]"); });
    for (const r of (primaryReceipt ? [primaryReceipt] : []).concat(extra.filter(isRecord))) {
      let key; try { key = canonical(r); } catch (_e) { key = String(receipts.length); }
      if (!seen.has(key)) { seen.add(key); receipts.push(r); }
    } }
  const resolve = typeof input.resolve === "function" ? input.resolve : () => null;
  const lookup = typeof input.lookup === "function" ? input.lookup : null;
  const requireSigs = input.require_signatures !== false;
  // delegation_rules: absent or null is v0 (sections 3 and 5 of VERIFIER.md, unchanged); "strict-1" adds (a), (b), (c); any
  // other value is refused with unknown_delegation_rules, and v0 is applied to the rest so the report is still complete.
  const rulesAsked = input.delegation_rules === undefined ? null : input.delegation_rules;
  const strict1 = rulesAsked === "strict-1";
  const rulesApplied = strict1 ? "strict-1" : "v0";
  const intent = slot("intent");

  const refusals = [], findings = [];
  const refuse = (code, why, extra) => refusals.push(Object.assign({ code, why }, extra || {}));
  const note = (code, why, extra) => findings.push(Object.assign({ code, why }, extra || {}));
  for (const i of malformedObservations) refuse("delegation_observation_invalid", "an element of observations is not an object; it is not an observation and contributes nothing to steps 0, R3, R4 or linkage", { index: i, reason: "record_not_object" });
  for (const name of malformedRecords) refuse(name === "intent" ? "preflight_invalid" : "execution_invalid", "the record slot " + name + " holds a value that is neither an object nor null/false; it is malformed and otherwise treated as not presented", { record: name, reason: "record_not_object" });
  if (rulesAsked !== null && !strict1) refuse("unknown_delegation_rules", "delegation_rules names rules this verifier does not know; it applied v0 and refuses, because a bundle that asked for stricter rules was not checked under them", { requested: rulesAsked, known: DELEGATION_RULES });
  const layers = { identity: null, delegation: null, execution: null, preflight: null, evidence: null, linkage: null };

  // ---- 0. task identity across every presented record ----
  if (typeof task_id !== "string" || task_id.length === 0) refuse("task_id_missing", "input.task_id must be a non-empty string");
  const idChecks = [];
  observations.forEach((o, i) => idChecks.push({ record: "observation[" + i + "]", id: o && o.task_id }));
  if (grant) idChecks.push({ record: "grant", id: grant.task_id });
  if (intent) idChecks.push({ record: "intent", id: intent.task_id });
  receipts.forEach((r, i) => idChecks.push({ record: "receipt[" + i + "]", id: r && r.task_id }));
  const mismatched = idChecks.filter((c) => c.id !== task_id).map((c) => c.record);
  layers.identity = { records: idChecks.length, mismatched };
  if (mismatched.length) refuse("task_id_mismatch", "every record must carry the task_id under verification", { records: mismatched });

  // ---- 1. delegation layer (observation) ----
  if (rawObservations.length === 0) {
    layers.delegation = { present: false };
    note("no_delegation_observations", "no third-party observation of the delegation chain was presented; the execution layer is verified on its own");
  } else {
    const per = observations.map((o, i) => {
      const v = strict1 && !partiesNamed(o) ? { ok: false, reason: "party_id_missing" } : verifyObservation(o);
      const s = requireSigs ? verifyObservationSigned(o, resolve) : { ok: true, reason: "signatures_not_required" };
      return { index: i, seq: childOf(o, "hop", "seq"), witness_id: o.witness_id, ok: v.ok && s.ok, reason: v.ok ? (s.ok ? "ok" : s.reason) : v.reason };
    });
    per.filter((p) => !p.ok).forEach((p) => refuse("delegation_observation_invalid", "an observation failed R1/R2 or its signatures", { index: p.index, seq: p.seq, reason: p.reason }));
    let chain = chainContinuousSet(observations);
    if (strict1 && chain.ok) chain = partyContinuous(observations);
    if (!chain.ok) refuse("delegation_chain_broken", "hop continuity (R3) does not hold over the presented set", { reason: chain.reason, at: chain.at });
    const bySeq = new Map();
    for (const o of observations) { const s = childOf(o, "hop", "seq"); if (!bySeq.has(s)) bySeq.set(s, []); bySeq.get(s).push(o); }
    const hop_verdicts = [...bySeq.keys()].sort((a, b) => a - b).map((s) => ({ seq: s, verdict: (strict1 ? aggregateVerdictCanonical : aggregateVerdict)(bySeq.get(s)), witnesses: bySeq.get(s).map((o) => o.witness_id) }));
    hop_verdicts.filter((h) => h.verdict === "disagreement").forEach((h) => note("witness_disagreement", "witnesses of one hop disagree; the aggregate is disagreement, not the favorable verdict (R4)", { seq: h.seq, witnesses: h.witnesses }));
    layers.delegation = { present: true, observations: per, chain, hop_verdicts };
  }

  // ---- 2. execution layer (grant + receipt) ----
  let reconciledReceipt = null;
  if (!grant && receipts.length === 0) {
    layers.execution = { present: false };
    note("no_execution_records", "no grant/receipt pair was presented; the delegation layer is verified on its own");
  } else if (!grant || receipts.length === 0) {
    layers.execution = { present: true, complete: false };
    refuse("execution_incomplete_pair", "a grant and at least one receipt are both required to verify execution");
  } else {
    const primary = primaryReceipt || receipts[0];
    const ve = verifyExecution(grant, primary);
    ve.findings.forEach((f) => note(f.code, f.why));
    if (!ve.ok) refuse("execution_invalid", "the grant/receipt pair failed recompute, binding, window or E1", Object.assign({ reason: ve.reason }, ve.record ? { record: ve.record } : {}));
    let sigs = { ok: true, reason: "signatures_not_required" };
    if (requireSigs) { sigs = verifySignedExecution(grant, primary, resolve); if (!sigs.ok) refuse("execution_signature_invalid", "caller_sig or provider_sig does not verify", { reason: sigs.reason }); }
    // every other receipt in the set that the authorized provider really signed (or every one, when signatures are
    // not required) must pass the same checks; one that does not is refused by index, not silently reconciled
    receipts.forEach((r, i) => {
      if (r === primary) return;
      if (requireSigs && !verifySignedExecution(grant, r, resolve).ok) return;
      const vr = verifyExecution(grant, r);
      if (!vr.ok) refuse("execution_invalid", "a presented receipt failed recompute, binding, window or E1 against the grant", { reason: vr.reason, receipt_index: i, receipt_id: r && r.receipt_id });
    });
    // 2026-12-07: without signatures the provider still has to be named and to match (VERIFIER.md step 2d); before, an
    // open grant or a receipt from another provider reconciled when require_signatures was false (fail-open).
    const rec = requireSigs ? reconcileSigned(receipts, grant.grant_ref, grant.provider_id, resolve)
      : grant.provider_id == null ? { status: "no_authorized_provider" }
      : reconcileOutcome(receipts.filter((r) => r.provider_id === grant.provider_id), grant.grant_ref);
    if (rec.status === "equivocation") refuse("execution_equivocation", "the authorized provider signed conflicting outcomes for one grant; no single outcome can be established (E2, fail-closed)", { receipt_ids: rec.receipt_ids });
    else if (rec.status !== "reconciled") refuse("execution_unreconciled", "no authentic receipt reconciles this grant", { status: rec.status });
    else reconciledReceipt = receipts.find((r) => r.receipt_id === rec.receipt_id) || primary;
    layers.execution = { present: true, complete: true, pair: ve.reason, signatures: sigs.reason, reconciliation: rec.status, receipt_id: rec.receipt_id || null, outcome: rec.outcome || null, action_binding: ve.action_binding || { grant: "absent", receipt: "absent" } };
  }

  // ---- 2b. preflight layer (pre-execution intent), when an intent is presented ----
  if (!intent) {
    layers.preflight = { present: false };
  } else if (!grant) {
    layers.preflight = { present: true, complete: false };
    refuse("preflight_without_grant", "an intent was presented without a grant; a pre-execution declaration can only be checked against the grant it references");
  } else {
    const pf = verifyPreflight(grant, intent);
    pf.findings.forEach((f) => note(f.code, f.why));
    if (!pf.ok) refuse("preflight_invalid", "the pre-execution intent is not authorized by the grant", Object.assign({ reason: pf.reason }, pf.record ? { record: pf.record } : {}));
    let isig = { ok: true, reason: "signatures_not_required" };
    if (requireSigs) { const ok = verifyIntentSig(intent, resolve(intent.provider_id)); isig = { ok, reason: ok ? "intent_sig_valid" : "intent_sig_invalid" }; if (!ok) refuse("preflight_signature_invalid", "the intent signature does not verify", { reason: isig.reason }); }
    let declared_matches_executed = null;
    // Under a fixed-action grant, declared == executed is IMPLIED once preflight (declared == grant action) and
    // execution E1 (executed == grant action) both pass, so a divergence here always coincides with a
    // preflight_invalid or execution_invalid refusal already raised. We therefore record it as a framing note,
    // not an independent refusal, so the report never double-counts nor overclaims a distinct catch. The real,
    // non-redundant value of the intent is temporal: a signed pre-execution PROMISE, checkable before the receipt exists.
    if (reconciledReceipt) { declared_matches_executed = intentMatchesReceipt(intent, reconciledReceipt); if (!declared_matches_executed) note("declared_executed_divergence", "the pre-execution declaration and the executed action differ; the individual preflight or execution refusal above is the operative one"); }
    layers.preflight = { present: true, complete: true, status: pf.reason, signature: isig.reason, declared_matches_executed };
  }

  // ---- 3. evidence layer (on the reconciled receipt) ----
  const evReceipt = reconciledReceipt || primaryReceipt || receipts[0] || null;
  if (evReceipt) {
    const vev = verifyEvidence(evReceipt, lookup);
    layers.evidence = { bound: vev.bound, checked_externally: vev.checked_externally, result: vev.reason, external: vev.external || null };
    if (!vev.ok) refuse("evidence_invalid", "the outcome's evidence pointer is malformed or was not confirmed by the injected lookup", { reason: vev.reason });
    else if (vev.bound && !vev.checked_externally) note("evidence_bound_unchecked", "the provider committed to an evidence pointer but no external lookup ran; a reader must check it in the named system");
    else if (!vev.bound) note("no_evidence_bound", "the outcome carries no independently checkable pointer; it rests on the provider's signed claim alone");
  } else {
    layers.evidence = { bound: false, checked_externally: false, result: "no_receipt", external: null };
  }

  // ---- 4. linkage (digest-bound carriage from observation to the reconciled receipt) ----
  if (rawObservations.length && reconciledReceipt) {
    const rid = receiptId(reconciledReceipt);
    let links = 0; const bad = [];
    observations.forEach((o, i) => {
      const ref = childOf(o, "conduct", "detail_ref");
      if (typeof ref === "string" && ref.startsWith(LINK_PREFIX)) { links++; const named = ref.slice(LINK_PREFIX.length); if (named !== rid) bad.push({ index: i, seq: childOf(o, "hop", "seq"), named }); }
    });
    layers.linkage = { links, mismatched: bad.length };
    if (bad.length) refuse("linkage_receipt_mismatch", "an observation names an execution receipt by digest that is not the reconciled receipt", { records: bad });
    if (links === 0) note("no_digest_link", "no observation names the execution receipt by digest; the layers verify independently but are not linked");
  } else {
    layers.linkage = { links: 0, mismatched: 0 };
  }

  // ---- 5. verdict and honest scope ----
  const verdict = refusals.length ? "refused" : "accepted";
  const establishes = [];
  if (verdict === "accepted") {
    establishes.push("every presented record carries task_id " + task_id + " (" + idChecks.length + " records)");
    if (layers.delegation.present) {
      establishes.push("each of " + observations.length + " observations recomputes (R2) with a witness structurally distinct from both hop parties (R1)");
      establishes.push("the hop chain is contiguous from seq 0 and every prev_evidence_id resolves to a presented prior-hop observation (R3)");
      establishes.push("per-hop verdicts are aggregated over the full witness set, fail-closed; any disagreement is surfaced in layers.delegation.hop_verdicts, never collapsed (R4)");
      if (requireSigs) establishes.push("each observation carries a valid witness signature and a valid delegator edge signature against the resolved keys");
      if (strict1) establishes.push("under delegation_rules strict-1: every witness_id, hop.from and hop.to is a non-empty string, each hop.from continues the hop.to of an observation its prev_evidence_id names, and object or array verdicts were compared by canonical form");
    }
    if (layers.execution.present) {
      establishes.push("the provider's signed executed_action equals the caller's signed authorization, byte for byte (E1)");
      establishes.push("the receipt hash-references this grant and comes from the executor the grant authorized (E3)");
      establishes.push("executed_at is a strict RFC3339 UTC instant inside the grant window");
      establishes.push("exactly one authentic outcome reconciles for this grant (E2)");
      if (requireSigs) establishes.push("caller_sig and provider_sig verify against the resolved keys");
      const ab = layers.execution.action_binding || {};
      const carried = ["grant", "receipt"].filter((k) => ab[k] === "recomputed");
      if (carried.length) establishes.push("the VATE-shaped action_binding on the " + carried.join(" and ") + " recomputes from the signed action under musubi-canonical-v0 (AB); a recipient reading digest.value as effective_request_hash reads the same bytes E1 compared");
    }
    if (layers.preflight && layers.preflight.present && layers.preflight.complete) {
      establishes.push("the provider declared its action before execution and that declaration equals the caller authorization (preflight): the action was authorized before it ran");
      if (layers.preflight.declared_matches_executed === true) establishes.push("declared equals authorized equals executed: the pre-execution intent, the grant and the reconciled receipt carry the same action byte for byte");
    }
    if (layers.evidence.bound) {
      const ev = evReceipt.outcome.evidence;
      if (layers.evidence.checked_externally) establishes.push("the outcome's evidence pointer " + ev.kind + ":" + ev.ref + " in " + ev.system + " was confirmed by the injected lookup");
      else establishes.push("the provider committed, under its signature, to evidence pointer " + ev.kind + ":" + ev.ref + " in " + ev.system + "; a reader can check it there without the provider");
    }
    if (layers.linkage.links > 0) establishes.push(layers.linkage.links + " observation(s) name the reconciled receipt by digest and the digest recomputes");
  } else {
    establishes.push("nothing: see refusals");
  }
  const does_not_establish = [
    "that any executed action occurred in the world: E1 compares the provider's signed claim to the caller's signed authorization and has no side-effect oracle",
    "that the reconciled outcome is the real-world outcome: E2 proves recoverability and surfaces equivocation, it does not prove truth",
    "that any witness is unaffiliated with the parties: R1 proves structural distinctness, not independence",
    "that bound evidence exists in its system or says what the provider claims, unless layers.evidence.checked_externally is true, and even then only what the injected lookup reported",
    "anything about time beyond the record contents: this verifier has no clock and saw no anchor; a Bitcoin anchor, if one exists, bounds the records separately",
    "that this is the only provenance these parties produced for this task_id",
  ];
  // the portable verification contract, stated on every report (SPEC.md "Canonical form, pinned"):
  // which numbered rules the verdict was computed under, and which signer identities the checks resolved.
  const uniq = (xs) => [...new Set(xs.filter((x) => typeof x === "string" && x.length))];
  const rules = [
    { id: "ID", layer: "cross", applied: true, statement: "every presented record carries the task_id under verification" },
    { id: "R1", layer: "delegation", applied: observations.length > 0, statement: "witness_id differs from hop.from and hop.to (structural independence)" },
    { id: "R2", layer: "delegation", applied: observations.length > 0, statement: "evidence_id recomputes from the canonical preimage" },
    { id: "R3", layer: "delegation", applied: observations.length > 0, statement: "hops contiguous from seq 0, each prev_evidence_id resolves to a presented prior-hop observation" },
    { id: "R4", layer: "delegation", applied: observations.length > 0, statement: "per-hop verdicts aggregate over the full witness set; disagreement is surfaced, never collapsed" },
    { id: "E1", layer: "execution", applied: !!(grant && receipts.length), statement: "the provider's signed executed_action equals the caller's signed authorization, byte for byte" },
    { id: "E2", layer: "execution", applied: !!(grant && receipts.length), statement: "exactly one authentic outcome reconciles for the grant; conflicting outcomes are equivocation" },
    { id: "E3", layer: "execution", applied: !!(grant && receipts.length), statement: "the receipt hash-references the grant and comes from the executor the grant authorized" },
    { id: "AB", layer: "execution", applied: [grant, ...receipts, intent].some((x) => x && x.action_binding !== undefined), statement: "an action_binding, when carried, recomputes from the signed action under the named canonicalization (musubi-canonical-v0); it is derived, outside the preimage, and adds no trust; one that does not recompute refuses the record" },
    { id: "PF", layer: "preflight", applied: !!intent, statement: "the declared pre-execution action equals the caller's grant, from the authorized executor, in the window" },
    { id: "SIG", layer: "attribution", applied: requireSigs, statement: "witness_sig, edge_sig, caller_sig and provider_sig verify against keys resolved from the signer identities" },
  ];
  const signers = {
    signatures_required: requireSigs,
    witnesses: uniq(observations.map((o) => o && o.witness_id)),
    delegators: uniq(observations.map((o) => childOf(o, "hop", "from"))),
    caller_id: grant && typeof grant.caller_id === "string" ? grant.caller_id : null,
    provider_id: grant && typeof grant.provider_id === "string" ? grant.provider_id : null,
    resolution: "identities are did:key or key_url; keys resolve offline from the identifier itself or from the resolve function the caller supplied",
  };
  return {
    schema: "nenrin-provenance-verify-v0", verifier_version: VERIFIER_VERSION, delegation_rules: rulesApplied, task_id, verdict, refusals, findings, layers, establishes, does_not_establish,
    rules, signers,
    recompute: {
      offline: "this verifier opens no socket and has no clock; run it yourself on the same records and do not take this operator's word",
      layers: ["../task-delegation-bind-v0/bind.mjs + sign.mjs (R1..R4, witness_sig, edge_sig)", "../task-execution-bind-v0/bind_exec.mjs + sign_exec.mjs (E1..E3, caller_sig, provider_sig)", "../task-execution-bind-v0/outcome_evidence.mjs (evidence pointer shape and optional lookup)"],
      cross_layer: ["every record must carry the same task_id", "an observation's detail_ref nenrin-exec://<receipt_id> must equal receiptId(reconciled receipt)", "if an intent is present, its proposed_action must equal the grant action (preflight) and the reconciled receipt executed_action (declared equals authorized equals executed)", "if a grant, receipt or intent carries action_binding, digest.value must equal sha256(canonical(its action)) under musubi-canonical-v0; the field is outside every preimage and signature"],
    },
  };
}
