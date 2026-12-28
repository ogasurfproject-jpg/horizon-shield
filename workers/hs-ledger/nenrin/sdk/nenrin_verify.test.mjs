// Faithfulness + CLI test for the single-file SDK nenrin_verify.mjs.
// Runs identical inputs through the SDK and the pinned repo modules and asserts byte-identical outputs, then
// runs the CLI on a real did:key bundle offline. If these pass, the bundle is a faithful copy of the sources.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evidenceId as repoEid } from "../task-delegation-bind-v0/bind.mjs";
import { newAgentKey, signObservation, signEdge } from "../task-delegation-bind-v0/sign.mjs";
import { grantRef as repoGref, receiptId } from "../task-execution-bind-v0/bind_exec.mjs";
import { signGrant, signReceipt } from "../task-execution-bind-v0/sign_exec.mjs";
import { verifyProvenance as repoVP } from "../provenance-v0/provenance_verify.mjs";
import { consumeEvidence as repoConsume } from "../provenance-v0/consume.mjs";
import { didKeyEncode, rawFromKeyObject } from "../task-delegation-bind-v0/verify_fixture.mjs";
import { verifyProvenance as sdkVP, consumeEvidence as sdkConsume, evidenceId as sdkEid, grantRef as sdkGref, publicKeyFromDidKey, didKeyResolver } from "./nenrin_verify.mjs";
import { childOf, witnessIndependent, chainContinuous, aggregateVerdict, verifySigned as sdkVerifySigned } from "./nenrin_verify.mjs";

const DASH = new RegExp("[" + String.fromCharCode(0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xFF0D) + "]");
let fail = 0;
const chk = (n, c, x = "") => { console.log((c ? "PASS  " : "FAIL  ") + n + (c ? "" : "  <<< " + String(x).slice(0, 200))); if (!c) fail++; };

const T = "task_sdk_1", NB = "2026-09-18T00:00:00Z", NA = "2026-09-18T01:00:00Z", IN = "2026-09-18T00:30:00Z";
const REF = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const GOODEV = { kind: "ledger_record", ref: REF, system: "ledger.horizonshield.dev" };
const K = {}; for (const n of ["A", "B", "C", "W1", "W2"]) K[n] = newAgentKey();
const did = (n) => didKeyEncode(rawFromKeyObject(K[n].publicKey));
const idOf = {}; for (const n of ["A", "B", "C", "W1", "W2"]) idOf[n] = did(n);
const resolve = didKeyResolver;

const grant = (() => { const g = { schema: "task-execution-bind-v0/grant", task_id: T, action: { tool: "a2a.invoke", target: "/invoices/pay", args_sha256: "sha_args_ok" }, caller_id: idOf.A, provider_id: idOf.B, nonce: "n1", not_before: NB, not_after: NA }; g.grant_ref = repoGref(g); return signGrant(g, K.A.privateKey); })();
const receipt = (() => { const r = { schema: "task-execution-bind-v0/receipt", task_id: T, grant_ref: grant.grant_ref, executed_action: { tool: "a2a.invoke", target: "/invoices/pay", args_sha256: "sha_args_ok" }, outcome: { status: "completed", result_sha256: "sha_res_1", evidence: GOODEV }, provider_id: idOf.B, executed_at: IN }; r.receipt_id = receiptId(r); return signReceipt(r, K.B.privateKey); })();
const mkObs = (o) => { const obs = { task_id: T, hop: { seq: o.seq, from: o.from, to: o.to }, prev_evidence_id: o.prev === undefined ? null : o.prev, conduct: { verdict: o.verdict, detail_ref: o.detail_ref === undefined ? null : o.detail_ref }, witness_id: o.witness, observed_at: IN }; obs.evidence_id = repoEid(obs); return signEdge(signObservation(obs, K[o.wk].privateKey), K[o.fk].privateKey); };
const h0 = mkObs({ seq: 0, from: idOf.A, to: idOf.B, witness: idOf.W1, wk: "W1", fk: "A", verdict: "pass", detail_ref: "nenrin-exec://" + receipt.receipt_id });
const h1 = mkObs({ seq: 1, from: idOf.B, to: idOf.C, witness: idOf.W2, wk: "W2", fk: "B", verdict: "pass", prev: h0.evidence_id });
const input = { task_id: T, observations: [h0, h1], grant, receipt, resolve };

// ---- faithfulness: SDK output must equal repo output byte for byte ----
chk("pure hashes agree (evidenceId, grantRef)", sdkEid(h0) === repoEid(h0) && sdkGref(grant) === repoGref(grant));
const rRepo = repoVP(input), rSdk = sdkVP(input);
chk("both verifiers accept the same signed graph", rRepo.verdict === "accepted" && rSdk.verdict === "accepted", rSdk.verdict + " " + JSON.stringify(rSdk.refusals));
chk("verifyProvenance report is byte-identical (SDK == repo)", JSON.stringify(rSdk) === JSON.stringify(rRepo));
chk("consumeEvidence projection is byte-identical (SDK == repo)", JSON.stringify(sdkConsume(input)) === JSON.stringify(repoConsume(input)));

// ---- did:key resolution works offline in the SDK ----
chk("SDK resolves a did:key to a usable public key", !!publicKeyFromDidKey(idOf.W1) && didKeyResolver("did:key:zNotValid") === null);

// ---- tamper is still caught by the SDK alone ----
const tampered = Object.assign({}, receipt, { outcome: Object.assign({}, receipt.outcome, { status: "failed" }) });
const rTamper = sdkVP({ ...input, receipt: tampered, receipts: [tampered] });
chk("SDK alone refuses a tampered receipt", rTamper.verdict === "refused");

// ---- CLI: verify a real did:key bundle offline, exit 0, says accepted ----
const { resolve: _r, ...bundle } = input;
const bpath = new URL("./_sdk_smoke_bundle.gen.json", import.meta.url);
writeFileSync(bpath, JSON.stringify(bundle));
let cliOut = "", cliCode = 0;
try { cliOut = execFileSync("node", [new URL("./nenrin_verify.mjs", import.meta.url).pathname, bpath.pathname], { encoding: "utf8" }); }
catch (e) { cliCode = e.status || 1; cliOut = String(e.stdout || "") + String(e.stderr || ""); }
chk("CLI verifies the bundle offline, exit 0, verdict accepted", cliCode === 0 && /"verdict":\s*"accepted"/.test(cliOut), "code=" + cliCode);
// ---- 0.13.0: the same bundle with one text changed. A verdict twice is not read at all; a number the canonical form does not
// take has no report, which is not the verdict "refused" (1) ----
for (const [what, to, code, line] of [
  ["a verdict named twice, the good one last", '"conduct":{"verdict":"fail",', 4, /two members named "verdict"/],
  ["a verdict named twice, the good one first", '"conduct":{"verdict":"ok","verdict":"fail","x":1,', 4, /two members named "verdict"/],
  ["1e999 in the conduct", '"conduct":{"n":1e999,', 2, /^nenrin-verify: no report for this input \(Error: non_integer_number at /],
]) {
  const text = JSON.stringify(bundle), dir = mkdtempSync(join(tmpdir(), "nvt-")), f = join(dir, "bundle.json");
  if (!text.includes('"conduct":{')) throw new Error("the smoke bundle has no conduct");
  writeFileSync(f, text.replace('"conduct":{', to));
  const p = spawnSync(process.execPath, [new URL("./nenrin_verify.mjs", import.meta.url).pathname, f], { encoding: "utf8" });
  chk("CLI: " + what + ": exit " + code, p.status === code && p.stdout === "" && line.test(p.stderr) && !/\n\s+at /.test(p.stderr), "code=" + p.status + " " + p.stderr.slice(0, 160));
}

chk("no em/en/bar dashes in SDK report", !DASH.test(JSON.stringify(rSdk)));

// ---- 0.12.1: hop and conduct are read one way (provenance-v0/VERIFIER.md section 5, Missing fields inside a record) ----
// A hop or conduct that is missing or not an object has every child missing. Before 0.12.1 a missing or null hop or
// conduct threw a TypeError with no report (the observation {} of the 2026-12-28 conformance run).
{
  const sigOf = (r) => r.verdict + "|" + [...new Set(r.refusals.map((x) => x.code))].sort().join(",") + "|" + [...new Set(r.findings.map((x) => x.code))].sort().join(",");
  const run = (b) => { try { return { sdk: sdkVP(b), repo: repoVP(b) }; } catch (e) { return { error: String(e && e.message) }; } };
  const cp = (v) => JSON.parse(JSON.stringify(v));
  const r0 = run({ task_id: T, observations: [h0, h1, {}], grant, receipt, resolve });
  chk("an observation {} gets a report (no TypeError)", !r0.error, r0.error);
  chk("{} beside a valid chain: refused, delegation_chain_broken + delegation_observation_invalid + task_id_mismatch, evidence_bound_unchecked",
    !r0.error && sigOf(r0.sdk) === "refused|delegation_chain_broken,delegation_observation_invalid,task_id_mismatch|evidence_bound_unchecked", r0.error || sigOf(r0.sdk));
  const VALUES = [["missing", undefined], ["null", null], ["0", 0], ["1", 1], ['""', ""], ['"x"', "x"], ["true", true], ["false", false], ["[]", []], ["[1]", [1]], ["{}", {}]];
  let stops = [], differs = [];
  for (const parent of ["hop", "conduct"]) for (const [vn, v] of VALUES) for (const mode of ["append", "replace"]) {
    const o = cp(h1); if (v === undefined) delete o[parent]; else o[parent] = cp(v);
    const obs = mode === "append" ? [h0, h1, o] : [h0, o];
    for (const rs of [true, false]) {
      const r = run({ task_id: T, observations: obs, grant, receipt, resolve, require_signatures: rs });
      const name = parent + "=" + vn + " " + mode + (rs ? "" : " nosig");
      if (r.error) stops.push(name + ": " + r.error); else if (JSON.stringify(r.sdk) !== JSON.stringify(r.repo)) differs.push(name);
    }
  }
  chk("hop and conduct of every JSON type (missing, null, 0, 1, \"\", \"x\", true, false, [], [1], {}), appended or replacing h1, with and without signatures: 88 reports, none stops", stops.length === 0, stops.join("; "));
  chk("the same 88 bundles: SDK report == repo report", differs.length === 0, differs.join("; "));
  chk("childOf: a non-object parent has every child missing", [undefined, null, 0, "x", "", true, false, [], [1]].every((p) => childOf({ hop: p }, "hop", "seq") === undefined) && childOf({ hop: { seq: 0 } }, "hop", "seq") === 0 && childOf({}, "conduct", "verdict") === undefined);
  chk("R1 reads hop.from and hop.to through childOf (hop null: no TypeError, witness differs from both missing fields)", (() => { try { return witnessIndependent({ witness_id: "w", hop: null }) === true && witnessIndependent({ hop: "x" }) === false; } catch (e) { return false; } })());
  chk("R3 single-witness chain: hop null is seq_gap, not a TypeError", (() => { try { const c = chainContinuous([{ hop: null, prev_evidence_id: null }]); return c.ok === false && c.reason === "seq_gap"; } catch (e) { return false; } })());
  chk("R4 verdict: conduct null and conduct 5 are both a missing verdict (one value); missing against pass disagrees", (() => { try { return aggregateVerdict([{ conduct: null }, { conduct: 5 }]) === undefined && aggregateVerdict([{ conduct: null }, { conduct: { verdict: "pass" } }]) === "disagreement"; } catch (e) { return false; } })());
  // edge_sig: a missing hop.from is never handed to the resolver
  { const calls = []; const rec = (id) => { calls.push(id); return resolve(id); };
    let ok = true;
    for (const [vn, v] of VALUES.filter(([n]) => ["missing", "null", "0", '"x"', "[]"].includes(n))) {
      const q = cp(h1); delete q.witness_sig; delete q.edge_sig; if (v === undefined) delete q.hop; else q.hop = cp(v);
      const signed = Object.assign(signObservation(q, K.W2.privateKey), { edge_sig: h1.edge_sig });
      let res; try { res = sdkVerifySigned(signed, rec); } catch (e) { res = { ok: true, reason: "threw " + e.message }; }
      if (res.ok || res.reason !== "edge_sig_invalid") ok = false;
    }
    chk("edge_sig: hop missing or not an object, witness_sig valid: edge_sig_invalid, and the resolver is never called with a missing hop.from", ok && !calls.includes(undefined), JSON.stringify(calls.map(String))); }
  // R4 grouping: a missing seq (hop missing or not an object) is one group, apart from null and from seq 0
  { const fail0 = cp(h0); fail0.hop = 0; fail0.conduct = { verdict: "fail", detail_ref: null };
    const r = run({ task_id: T, observations: [h0, h1, fail0], grant, receipt, resolve, require_signatures: false });
    chk("R4: an observation whose hop is 0 is not in seq 0's group (no witness_disagreement with h0)", !r.error && !r.sdk.findings.some((f) => f.code === "witness_disagreement"), r.error || sigOf(r.sdk));
    chk("report: layers.delegation.observations[].seq is missing for hop 0", !r.error && r.sdk.layers.delegation.observations[2].seq === undefined, r.error || JSON.stringify(r.sdk.layers.delegation.observations[2])); }
  { const a = cp(h1); a.hop = null; a.conduct = { verdict: "a", detail_ref: null };
    const b2 = cp(h1); delete b2.hop; b2.conduct = { verdict: "b", detail_ref: null };
    const r = run({ task_id: T, observations: [h0, h1, a, b2], grant, receipt, resolve, require_signatures: false });
    chk("R4: hop null and hop missing are the same missing seq, so their verdicts a and b disagree", !r.error && r.sdk.findings.some((f) => f.code === "witness_disagreement"), r.error || sigOf(r.sdk)); }
  // linkage: the reported seq of a wrong link from an observation whose hop is not an object is missing
  { const w = cp(h1); w.hop = 0; w.conduct = { verdict: "pass", detail_ref: "nenrin-exec://" + "0".repeat(64) };
    const r = run({ task_id: T, observations: [h0, h1, w], grant, receipt, resolve, require_signatures: false });
    const lm = !r.error && r.sdk.refusals.find((x) => x.code === "linkage_receipt_mismatch");
    chk("linkage: a wrong link from an observation whose hop is 0 is linkage_receipt_mismatch, its seq missing", !!lm && lm.records.length === 1 && lm.records[0].seq === undefined, r.error || JSON.stringify(lm)); }
}

// ---- 0.13.0: delegation_rules (provenance-v0/VERIFIER.md section 5A, verifier_version 0.2.0) ----
{
  const sigOf = (r) => r.verdict + "|" + [...new Set(r.refusals.map((x) => x.code))].sort().join(",") + "|" + [...new Set(r.findings.map((x) => x.code))].sort().join(",");
  const both = (b) => { try { const x = sdkVP(b), y = repoVP(b); return JSON.stringify(x) === JSON.stringify(y) ? x : { mismatch: true }; } catch (e) { return { error: String(e && e.message) }; } };
  const cp = (v) => JSON.parse(JSON.stringify(v));
  const reasons = (r) => (r.refusals || []).map((x) => x.reason).filter(Boolean);
  const base = both(input);
  chk("delegation_rules absent: the report says v0", base.delegation_rules === "v0", JSON.stringify(base.delegation_rules));
  const nul = both(Object.assign({}, input, { delegation_rules: null }));
  chk("delegation_rules null: v0, the same report as absent", nul.delegation_rules === "v0" && JSON.stringify(nul) === JSON.stringify(base));
  const st = both(Object.assign({}, input, { delegation_rules: "strict-1" }));
  chk("delegation_rules strict-1 on a continuous chain: accepted, the report says strict-1", st.delegation_rules === "strict-1" && sigOf(st) === sigOf(base), JSON.stringify([st.delegation_rules, st.error]));
  let unk = [];
  for (const v of ["strict-2", "", "Strict-1", 1, 0, true, false, {}, ["strict-1"]]) {
    const r = both(Object.assign({}, input, { delegation_rules: v }));
    if (r.error || r.mismatch || r.verdict !== "refused" || r.delegation_rules !== "v0" || !r.refusals.some((x) => x.code === "unknown_delegation_rules")) unk.push(JSON.stringify(v) + " " + JSON.stringify(r).slice(0, 120));
  }
  chk("unknown delegation_rules (9 values): refused with unknown_delegation_rules and a full report that says v0, never a stop", unk.length === 0, unk.join("; "));
  // (a)
  const nw = (() => { const q = cp(h0); delete q.witness_sig; delete q.edge_sig; delete q.witness_id; q.evidence_id = repoEid(q); return q; })();
  const h1nw = (() => { const q = cp(h1); delete q.witness_sig; delete q.edge_sig; q.prev_evidence_id = nw.evidence_id; q.evidence_id = repoEid(q); return q; })();
  const aIn = { task_id: T, observations: [nw, h1nw], grant, receipt, resolve, require_signatures: false };
  const a0 = both(aIn), a1 = both(Object.assign({}, aIn, { delegation_rules: "strict-1" }));
  chk("(a) without signatures, no witness_id: v0 accepts, strict-1 refuses with party_id_missing", a0.verdict === "accepted" && a1.verdict === "refused" && reasons(a1).includes("party_id_missing"), sigOf(a0) + " / " + (a1.error || sigOf(a1)));
  // (b)
  const gap = mkObs({ seq: 1, from: idOf.C, to: idOf.A, witness: idOf.W1, wk: "W1", fk: "C", verdict: "pass", prev: h0.evidence_id });
  const bIn = { task_id: T, observations: [h0, h1, gap], grant, receipt, resolve };
  const b0 = both(bIn), b1 = both(Object.assign({}, bIn, { delegation_rules: "strict-1" }));
  chk("(b) a seq 1 hop from C naming h0 (A->B): v0 accepts, strict-1 refuses with party_gap", b0.verdict === "accepted" && b1.verdict === "refused" && reasons(b1).includes("party_gap"), sigOf(b0) + " / " + (b1.error || sigOf(b1)));
  // (c)
  const ho = mkObs({ seq: 0, from: idOf.A, to: idOf.B, witness: idOf.W1, wk: "W1", fk: "A", verdict: { k: 1, j: [1] }, detail_ref: "nenrin-exec://" + receipt.receipt_id });
  const h1o = mkObs({ seq: 1, from: idOf.B, to: idOf.C, witness: idOf.W2, wk: "W2", fk: "B", verdict: "pass", prev: ho.evidence_id });
  const cIn = { task_id: T, observations: [ho, cp(ho), h1o], grant, receipt, resolve };
  const c0 = both(cIn), c1 = both(Object.assign({}, cIn, { delegation_rules: "strict-1" }));
  const wd = (r) => (r.findings || []).some((f) => f.code === "witness_disagreement");
  chk("(c) an object verdict presented twice: v0 gives witness_disagreement (identity), strict-1 does not (canonical form)", wd(c0) && !wd(c1) && c1.verdict === "accepted", sigOf(c0) + " / " + (c1.error || sigOf(c1)));
  // the corpus conformance-v0/strict-1
  const sdir = new URL("../conformance-v0/strict-1/", import.meta.url);
  const sexp = JSON.parse(readFileSync(new URL("expected.json", sdir), "utf8")).cases;
  let sbad = [];
  for (const [n, c] of Object.entries(sexp)) {
    const b = JSON.parse(readFileSync(new URL("fixtures/" + n + ".json", sdir), "utf8"));
    const r = both(Object.assign({}, b, { resolve: didKeyResolver }));
    const e = c.expect;
    if (r.error || r.mismatch || sigOf(r) !== e.verdict + "|" + e.refusals.join(",") + "|" + e.findings.join(",") || r.delegation_rules !== (b.delegation_rules === "strict-1" ? "strict-1" : "v0")) sbad.push(n);
  }
  chk("conformance-v0/strict-1: all " + Object.keys(sexp).length + " bundles give their expected signature, and each report names the rules applied", sbad.length === 0, sbad.join(", "));
  // the CLI flag
  let co = "", cc = 0;
  try { co = execFileSync("node", [new URL("./nenrin_verify.mjs", import.meta.url).pathname, bpath.pathname, "--delegation-rules", "strict-1"], { encoding: "utf8" }); }
  catch (e) { cc = e.status || 1; co = String(e.stdout || "") + String(e.stderr || ""); }
  chk("CLI --delegation-rules strict-1: exit 0, the report says strict-1", cc === 0 && /"delegation_rules":\s*"strict-1"/.test(co), "code=" + cc);
}

console.log(fail ? ("\n" + fail + " FAILED") : "\nALL PASS (nenrin_verify.mjs: single-file SDK is a faithful copy and verifies offline)");
process.exit(fail ? 1 : 0);
