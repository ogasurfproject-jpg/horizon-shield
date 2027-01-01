// The eleven files of admission-2027-01-12 (agent-governance-vocabulary#193) through the adapter and, with a key made up
// here and a state in memory, through the door's own decision. Nothing is sent to the hosted door.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
const [repo, dir] = process.argv.slice(2).map((x) => resolve(x));
const A = await import(join(repo, "workers/hs-ledger/nenrin/musubi-v0/adapters/aps_receipt/adapter_aps_receipt.mjs"));
const D = await import(join(repo, "workers/hs-ledger/nenrin/refund-door-v0/refund_door_v0.mjs"));
const { verifyAnswers } = await import(join(repo, "workers/hs-ledger/nenrin/refund-door-v0/verify_answer.mjs"));
globalThis.fetch = async () => { throw new Error("no network in this step"); };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const SRC = {
  aps: ["inputs/aps-approval.json", "inputs/aps-intent.json", "inputs/aps-action.json", "inputs/aps-payload.json", "inputs/decision-evidence.json", "trust/aps-consumption.json"],
  handoff: ["trust/handoff-issuance.json", "trust/handoff-evaluation.json"],
  pic: ["inputs/pic-proposal.json", "inputs/pic-verification.json", "trust/pic-keys.json"],
};
const raw = {};
for (const [d, fs] of Object.entries(SRC)) for (const f of fs) raw[f] = readFileSync(join(dir, d, f));
if (A.FILES.some((f) => !raw[f]) || Object.keys(raw).length !== 11) throw new Error("not the eleven files");
for (const d of ["aps", "pic"]) {
  const want = {}; const walk = (x) => { if (x && typeof x === "object") { if (typeof x.path === "string" && typeof x.sha256 === "string") want[x.path] = x.sha256.replace(/^sha256:/, ""); Object.values(x).forEach(walk); } };
  const m = JSON.parse(readFileSync(join(dir, d, "MANIFEST.json"), "utf8")); walk(m);
  for (const f of SRC[d]) console.log("MANIFEST", d, f, sha(raw[f]), want[f] === sha(raw[f]) ? "equal" : "manifest says " + want[f]);
}
for (const f of SRC.handoff) console.log("HANDOFF", f, sha(raw[f]));
const { sdk } = await A.pinnedSdk();
const files = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v]));
const text = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.toString("utf8")]));
const RUN = "admission-2027-01-12";
const AT = [["2027-01-01T18:59:59.999Z", RUN], ["2027-01-01T19:00:00.000Z", RUN], ["2027-01-12T14:00:00.000Z", RUN], ["2027-01-13T22:00:00.000Z", RUN], ["2027-01-15T23:59:59.999Z", RUN], ["2027-01-16T00:00:00.000Z", RUN], ["2027-01-12T14:00:00.000Z", "admission-2026-12-15"]];
const door = D.doorKeyFromSeed(Buffer.from(sha(Buffer.from("trial j193 door")), "hex").toString("base64"), "trial-door");
const VIEW = { height: 930000, header_sha256: "ab".repeat(32) };
for (const [at, run_id] of AT) {
  const rp = await D.replaySequence([{ run_id, inputs: text, consumed_at: at }], { sdk, door, chainView: VIEW });
  const r = rp.body.results[0], m = r.mapping ? JSON.parse(r.mapping) : {};
  console.log("DOOR", at, run_id, r.disposition, "step", m.step ?? r.step ?? "-", r.code || m.code || "-", "problems", JSON.stringify(verifyAnswers(rp.body, D.keyDocument(door, null))[0].problems));
}
const seq = [["2027-01-12T14:00:00.000Z"], ["2027-01-12T14:00:01.000Z"], ["2027-01-13T22:00:00.000Z"]].map(([at]) => ({ run_id: RUN, inputs: text, consumed_at: at }));
const rp = await D.replaySequence(seq, { sdk, door, chainView: VIEW });
console.log("REPEAT", rp.body.results.map((r) => r.disposition + (r.repeated ? " (the same admission)" : "")).join(" | "));
const a = JSON.parse(rp.body.results[0].admission); console.log("RECORD", JSON.stringify({ decision_id: a.decision_id, amount: a.amount, currency: a.currency, committed_at: a.committed_at, valid_until: a.valid_until, keys: Object.keys(a).length }));
