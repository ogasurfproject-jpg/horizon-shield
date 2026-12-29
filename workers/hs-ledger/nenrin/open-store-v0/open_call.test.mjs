// open_call.test.mjs: the caller's program against one recorded day (fixtures/day.json: five calls through the gateway's and
// the door's own code, with keys made for the test) and against that day changed the way its operator could before closing it.
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { answerProblems, canonical, decisionOf, headProblems, logProblems, makeCall } from "./open_call.mjs";
import { clausePath, contractSha256, evaluateAction } from "../musubi-v0/clause_eval_v0.mjs";
import * as av from "../musubi-v0/admission_verify_v0.mjs";
import * as pregate from "../../../hs-gateway/src/pregate.js";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const { pubs: keys, calls, day } = JSON.parse(read("fixtures/day.json")), contract = JSON.parse(read("contract.json"));
const sha = (s) => createHash("sha256").update(s).digest("hex"), copy = (o) => JSON.parse(JSON.stringify(o));
let bad = 0, n = 0;
const ok = (name, cond, detail) => { n++; if (!cond) bad++; console.log((cond ? "ok    " : "FAIL  ") + name + (cond ? "" : "   " + JSON.stringify(detail === undefined ? null : detail).slice(0, 400))); };
const body = (c) => JSON.parse(c.got.body), id = body(calls.read).log.request_record_sha256;

// what the program sends and reads, against the public verifiers written apart from it
const mine = makeCall("read", "引用 \" と改行\n"), sent = JSON.parse(mine.sent.body), req = sent.seki.action_request, csha = contractSha256(contract);
ok("the program holds the contract of contract.json", canonical(sent.seki.presentation[0].material.contract) === canonical(contract));
ok("its request is signed and has the digest the public verifier gives it", av.requestSigned(contract, req) && av.requestShapeOk(req) && canonical(req.action_binding) === canonical(av.actionBinding(csha, req)));
ok("the body beside the request is the content the door is shown", canonical(sent.seki.content) === canonical({ mark_sha256: sent.mark_sha256, text: sent.text }) && sent.mark_sha256 === sha(Buffer.from(mine.mark_hex, "hex")));
ok("no two calls have the same nonce or the same mark", makeCall("read", "x").mark_hex !== makeCall("read", "x").mark_hex);
const known = pregate.OPEN_ANSWER_SCHEMA !== undefined;   // the gateway's verifier in this repository may be older than the open store
if (!known) console.log("NOT COMPARED with the gateway's own verifier: its source here does not know the open store's answers yet");
for (const [name, c] of Object.entries(calls)) {
  ok(name + ": both signatures hold and name this request", answerProblems(c, keys).problems.length === 0, answerProblems(c, keys).problems);
  if (known) ok(name + ": the gateway's own verifier says the same of the receipt", (await pregate.verifyPregate(c.got.body, c.got.receipt_b64url, c.got.signature_b64url, { kid: keys.gatewayKid, public_key_b64url: keys.gatewayPub })).ok);
  ok(name + ": it is in the closed log", logProblems(c, day.lines, day.head, keys).problems.length === 0, logProblems(c, day.lines, day.head, keys).problems);
  ok(name + ": the lines its answer names in the logs stand where it said", headProblems(c, { [day.store + " " + day.utc_day]: day }, keys).length === 0);
}
ok("an admit and a refusal, accepted by the public verifier under the door's key", ["read", "write"].every((k) => av.verifyAdmissionText(body(calls[k]).record_canonical, keys.doorPub, contract).verdict === "accepted") && body(calls.read).decision === "admit" && body(calls.write).decision === "refuse");

// what the door has to decide, worked out by the caller, against the public evaluator written apart from it
const WORD = { after_expiry: "contract_expired", prohibited: "prohibited_action", unauthorized: "outside_grant", over_limit: "amount_over_limit" };
let same = 0, cases = 0;
for (const action of ["read", "write", "delete", "toString"]) for (const amount of [0, 1, 2, -1, null]) for (const height of [982300, contract.grant.expiry_height, contract.grant.expiry_height + 1]) {
  const r = { action: { action, amount, target: "x" }, expiry_height: contract.grant.expiry_height }, d = decisionOf(r, height);
  const c = evaluateAction(contract, action, { height, amount }).clauses.map((x) => WORD[x]);
  cases++; same += canonical({ d: d.decision, r: [...d.reasons].sort(), c: d.clause }) === canonical({ d: c.length ? "refuse" : "admit", r: c.length ? c.sort() : ["within_grant"], c: clausePath(contract, action) });
}
ok("the caller's own reading of the contract is the public evaluator's in " + cases + " cases", same === cases, [same, cases]);
ok("a request past its own height is refused", canonical(decisionOf({ action: { action: "read", amount: 0 }, expiry_height: 100 }, 101).reasons) === '["contract_expired"]');
ok("the file says before the call what the contract gives", makeCall("read", "x").expected.decision === "admit" && makeCall("write", "x").expected.reasons[0] === "prohibited_action");
{ // a door that decides otherwise and signs it: the signatures hold, and the caller sees it (keys made here for this door and this gateway)
  const door = generateKeyPairSync("ed25519"), gate = generateKeyPairSync("ed25519"), raw = (k) => k.publicKey.export({ format: "der", type: "spki" }).subarray(12);
  const own = { doorPub: raw(door).toString("base64"), gatewayKid: "test", gatewayPub: raw(gate).toString("base64url") };
  const signed = (which, how) => {
    const x = copy(calls[which]), b = body(x), r = { ...JSON.parse(b.record_canonical), ...how };
    delete r.signatures;
    r.signatures = [{ alg: "ed25519", domain: "x", sig: sign(null, Buffer.from("a2a-admission-v0\n" + canonical(r)), door.privateKey).toString("base64") }];
    Object.assign(b, { record_canonical: canonical(r), decision: r.decision, reasons: r.reasons }); b.record_sha256 = sha(b.record_canonical);
    x.got.body = JSON.stringify(b);
    const receipt = canonical({ ...JSON.parse(Buffer.from(x.got.receipt_b64url, "base64url")), kid: "test", body_sha256: sha(x.got.body) });
    x.got.receipt_b64url = Buffer.from(receipt).toString("base64url"); x.got.signature_b64url = sign(null, Buffer.from(receipt), gate.privateKey).toString("base64url");
    return answerProblems(x, own).problems;
  };
  ok("signed again as it was, nothing is wrong", signed("read", {}).length === 0 && signed("write", {}).length === 0, signed("read", {}));
  for (const [text, which, how] of [["a refusal of what the contract allows", "read", { decision: "refuse", reasons: ["outside_grant"] }], ["an admission of what it prohibits", "write", { decision: "admit", reasons: ["within_grant"] }],
    ["a refusal for another reason", "write", { reasons: ["amount_over_limit"] }], ["another clause", "write", { clause: "grant.authorized_actions[0]" }]]) {
    const got = signed(which, how);
    ok(text + ", signed by the door", got.length === 1 && got[0].startsWith("THE DECISION IS NOT THE CONTRACT'S"), got);
  }
}
// the day is not over: the log so far is enough to look for the call
const sofar = (d, c) => logProblems(c, d.lines, d.head, keys, true).problems.join(" | "), open = { ...day, head: { ...day.head, closed: false }, open: true };
const upto = JSON.parse(day.lines.find((l) => JSON.parse(l).kind === "answer" && JSON.parse(l).request_record_sha256 === id)).n;
ok("on the open day the call stands in the lines so far", sofar({ ...open, lines: day.lines.slice(0, upto) }, calls.read) === "" && /DOES NOT HOLD/.test(sofar({ ...open, lines: day.lines.slice(0, upto) }, calls.write)));
ok("and a call left out is seen on the same day", /DOES NOT HOLD YOUR CALL/.test(sofar({ ...rewritten((x) => x.map((y) => (y.record_sha256 === id || y.request_record_sha256 === id ? null : y))), open: true }, calls.read)));
ok("the lines of the other logs are looked for on the open day too", headProblems(calls.write, { [day.store + " " + day.utc_day]: open }, keys).length === 0);

// an operator who changes the log before the day is closed writes the chain and the head again, so the log looks whole
function rewritten(change) {
  const now = {}, out = [];
  let previous = "0".repeat(64);
  for (const x of change(day.lines.map((l) => JSON.parse(l))).filter(Boolean)) {
    const { record_sha256: was, ...rest } = x;
    rest.n = out.length + 1; rest.prev_record_sha256 = previous;
    if (now[rest.request_record_sha256]) rest.request_record_sha256 = now[rest.request_record_sha256];
    previous = now[was] = sha(canonical(rest));
    out.push(canonical({ ...rest, record_sha256: previous }));
  }
  return { ...day, lines: out, head: { ...day.head, head: previous, records: out.length } };
}
const inLog = (d, c = calls.read) => logProblems(c, d.lines, d.head, keys).problems.join(" | ");
const heads = (d, c) => headProblems(c, { [day.store + " " + day.utc_day]: d }, keys).join(" | ");
const drop = (x) => x.map((y) => (y.record_sha256 === id || y.request_record_sha256 === id ? null : y));
const change = (which, how) => (x) => x.map((y) => (which(y) ? { ...y, ...how } : y));
ok("written again with nothing changed, it is the same log", inLog(rewritten((x) => x)) === "" && heads(rewritten((x) => x), calls.write) === "");
ok("the call left out: its caller sees it", /^THE LOG DOES NOT HOLD YOUR CALL/.test(inLog(rewritten(drop))), inLog(rewritten(drop)));
ok("the call left out: a caller who came later sees it too", /DOES NOT HOLD YOUR CALL/.test(inLog(rewritten(drop), calls.write)) && /WAS CHANGED/.test(heads(rewritten(drop), calls.write)));
ok("a call added before it", /DOES NOT HOLD/.test(inLog(rewritten((x) => [x[0], { ...x[1], body_sha256: "0".repeat(64) }, ...x.slice(1)]))));
const refused = body(calls.write).log.request_record_sha256;
ok("the refusal turned into an admit", /another decision/.test(inLog(rewritten(change((y) => y.kind === "door" && y.request_record_sha256 === refused, { decision: "admit" })), calls.write)));
ok("another status", /another answer/.test(inLog(rewritten(change((y) => y.kind === "answer" && y.request_record_sha256 === id, { status: 503 })))));
ok("an answer line taken out", /another answer/.test(inLog(rewritten((x) => x.map((y) => (y.kind === "answer" && y.request_record_sha256 === id ? null : y))))));
ok("a line changed and nothing written again", /not the next of the chain/.test(inLog({ ...day, lines: day.lines.map((l, i) => (i === 1 ? l.replace('"service":"read"', '"service":"rEad"') : l)) })));
ok("a head that is not the last line, a day that is not closed, a log that was not read", /do not end at the head/.test(inLog({ ...day, head: { ...day.head, head: "0".repeat(64) } })) && /not closed/.test(inLog({ ...day, head: { ...day.head, closed: false } })) && /was not read/.test(headProblems(calls.read, {}, keys).join()));

// what a caller holds cannot be made up by the caller
const edited = (c, how) => { const x = copy(c), b = body(x); how(b, x); x.got.body = JSON.stringify(b); return answerProblems(x, keys).problems.join(" | "); };
ok("another line named in the answer", /receipt is for another answer/.test(edited(calls.read, (b) => { b.log.request_record_sha256 = "1".repeat(64); })));
ok("another decision in the door's record", /door's signature does not hold/.test(edited(calls.write, (b) => { const r = JSON.parse(b.record_canonical); r.decision = b.decision = "admit"; b.record_canonical = canonical(r); b.record_sha256 = sha(b.record_canonical); })));
{ const x = copy(calls.read); x.sent.body = calls.write.sent.body; ok("another request put beside the answer", /for another request/.test(answerProblems(x, keys).problems.join()) && /about another request/.test(answerProblems(x, keys).problems.join())); }
{ const x = copy(calls.read), r = JSON.parse(Buffer.from(x.got.receipt_b64url, "base64url")); r.at = "2020-01-01T00:00:00.000Z"; x.got.receipt_b64url = Buffer.from(canonical(r)).toString("base64url"); ok("another time in the receipt", /gateway's signature does not hold/.test(answerProblems(x, keys).problems.join())); }
ok("under the real keys, this test's answers are nobody's", answerProblems(calls.read).problems.length >= 2);

console.log(bad ? "FAILED " + bad + " of " + n : "OPEN_CALL_OK (" + n + ")");
process.exit(bad ? 1 : 0);
