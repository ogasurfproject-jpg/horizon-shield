#!/usr/bin/env node
// open_call.mjs: be the agent. Make one call through the SEKI door, keep the evidence, and see the next day whether the
// gateway's log of that day holds your call. One file, Node 20 or later, nothing to install, no account and no token.
//
//   node open_call.mjs call [read|write] [--text "..."] [--out DIR]   one call; writes DIR/open-call_<day>_<nonce>.json
//   node open_call.mjs check FILE...                                  at once, and again after the UTC day of the call
//
// The gateway, the door and the ledger are run by one company, The HORIZONs Co., Ltd. This store is for finding out whether
// it keeps its log straight without believing it. You are the agent. Before the door is asked, the gateway writes your
// request as a line of its log. It answers with the door's signed decision and signs that answer itself, and the answer
// names your line and the last line, at that moment, of the logs of the stores you cannot call. When the UTC day is over
// the log of that day is closed, and its head goes on a ledger that is anchored in Bitcoin. If your line is not in the
// log, the file you kept holds the signature that says it had to be.
//
// What the door has to decide is worked out here from the contract before it is asked, and written in your file. A signed
// decision that differs is a problem, whoever is right.
//
// "read" is allowed by the store's contract and "write" is prohibited, so you can get an admit and a refusal. Neither runs
// anything. The gateway keeps the SHA-256 and the length of what you send, and nothing else of it. The day takes 300 calls,
// and 12 from one address.
//
// Exit codes. call: 0 when both signatures hold, name your request, and the decision is the contract's. check: 0 when every
// call is in its log (as far as the log goes, while the day is not over), 1 when one is not or differs, 2 when something
// could not be read.
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const GATEWAY = "https://hs-gateway.oga-surf-project.workers.dev";
const STORE = "hs-seki-open";
const DAY_RECORD = "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/refs/heads/records/tasuki/tasuki-day/";
const LEDGER = "https://ledger.horizonshield.dev";
// The door's public key (https://shield.the-horizons-innovation.com/keys/seki-door.json) and the gateway's, as they were when
// this file was written. A caller who reads them again from their pages can compare.
const DOOR_PUB = "wbWKQTE9F1A2ixJzzhqfpITrU7GhDr9G2ri5YYGvCTE=";
const GATEWAY_KID = "29c9fad8ab7ca5c8", GATEWAY_PUB = "XZpWUQgrgsDI54LLumkWRi9qlz72UpLaqKGrA4reCok";
// The store's contract, the same as contract.json beside this file. Its contractor key is made from a public label, so
// anyone can sign a request under it.
const CONTRACT = {"agreed_at":"2026-12-29T00:00:00Z","bond":null,"contract_id":"ee1e0ff1fa2f59ba940c6691733d1b9b","does_not_establish":["that anyone enforced any of this at runtime beyond the relying party's own door; the grant is proved against the records afterwards","that the contractor obeyed the grant, only that its recorded acts match or deviate from it","that anyone judges liability or fault; the verdict is a function anyone recomputes from the contract, the records and the headers","that a prohibited action was impossible, only that performing one is a provable deviation","that this is a legal contract or determines legal responsibility","when either signature was produced; agreed_at is the declared drafting time, not a proven signing time","who the contractor is: an open contract: its two keys are made from public labels (sha256 of 'seki-open-v0:' and the role), so anyone can sign under it and anyone may be the agent; a call at its store runs nothing and spends nothing"],"establishes":["that both parties signed these grant bytes"],"expiry":null,"grant":{"authorized_actions":["read"],"conditional":[],"delegation":{"allowed":[]},"expiry_height":1033826,"finality":{"depth":6,"max_target_bits":"17080000"},"limits":{"read":{"max_amount":1,"unit":"call"}},"privacy":"public_record","prohibited_actions":["write"],"revocation":{"effective_at":"anchor"},"witnesses":[]},"liability_boundary":["relying party: the admissions its door signs"],"lower_bound":{"hash":"00000000000000000001118e625798739d6bf92997c739150efb7bcf7092157f","height":981266,"kind":"bitcoin_block"},"nonce":"f5855bc68ff0b75fae039db95dd1e20a","parent_contract":null,"parties":[{"domain":"the-horizons-innovation.com","key_url":"https://shield.the-horizons-innovation.com/keys/seki-open-principal.json","public_key_ed25519_b64":"IB539QuzQ3jA1UxrYI9lLo1wEV2Jn3Zt2xLFpbvCHaY=","role":"principal"},{"domain":"shield.the-horizons-innovation.com","key_url":"https://shield.the-horizons-innovation.com/keys/seki-open-agent.json","public_key_ed25519_b64":"aV6WqIHdgKK0G9EIrr4FmcBEwwq5pxssn7x2MqglHAk=","role":"contractor"}],"requirements":{"admission":"required_before_execution","evidence":"nenrin_required","recovery":"n/a"},"schema":"a2a-contract-v0","selection_provenance":{"basis":"an open contract: its two keys are made from public labels (sha256 of 'seki-open-v0:' and the role), so anyone can sign under it and anyone may be the agent; a call at its store runs nothing and spends nothing","task_document":{"note":"an open contract: its two keys are made from public labels (sha256 of 'seki-open-v0:' and the role), so anyone can sign under it and anyone may be the agent; a call at its store runs nothing and spends nothing","schema":"seki-open-task-v0","services":{"read":0,"write":0},"store":"hs-seki-open","target":"https://hs-gateway.oga-surf-project.workers.dev/report?store=hs-seki-open","unit":"call"}},"signatures":[{"alg":"ed25519","domain":"the-horizons-innovation.com","signature":"NThtOb3FbHGNSpYKAg6Ci4p0NcY1+kCie21wE1VzfXjW+sbs2A5OoEwk1ccCZBBwArJXdIrsIPA2t22Uxi17Ag=="},{"alg":"ed25519","domain":"shield.the-horizons-innovation.com","signature":"KBF/B6sR0JgjxeXFh8cavkw2z/CgtoUsmsMR8Qwgk3cryqwStOf/8xbESKh22Y564iTJIIggzWxpwrTbL7uNDQ=="}],"task":{"payload_digest":"a7032434e0c8c32a4d0c14bb4b1015e02255aabe9e02fe210c34ab20cbf9fb4b","purpose":"whoever holds the public label's key may ask the door in front of hs-gateway /report for the store hs-seki-open; an open contract: its two keys are made from public labels (sha256 of 'seki-open-v0:' and the role), so anyone can sign under it and anyone may be the agent; a call at its store runs nothing and spends nothing"}};
const AGENT_SEED = createHash("sha256").update("seki-open-v0:agent").digest();

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const utf8 = (s) => Buffer.from(s, "utf8");
export function canonical(v) {   // the MUSUBI canonical form: keys sorted, no spaces, integers only
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") { if (!Number.isSafeInteger(v)) throw new Error("a number has no canonical form"); return v === 0 ? "0" : String(v); }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (Object.keys(v).some((k) => !/^[\x20-\x7e]*$/.test(k))) throw new Error("a key is not printable ASCII");
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}
const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
const signedBytes = (name, o) => utf8(name + "\n" + canonical(without(o, "signatures")));
const b64u = (s) => Buffer.from(s || "", "base64url");
const privateKey = (seed) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
const publicKey = (raw) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });
const signatureHolds = (raw, bytes, sig) => { try { return raw.length === 32 && verify(null, bytes, publicKey(raw), sig); } catch { return false; } };
const contractSha = sha256(signedBytes("a2a-contract-v0", CONTRACT));

// ---------------------------------------------------------------- what the contract says
// The door's decision for a request at a block height, from the contract and the request alone. This contract has no conditional actions and
// no exposure count, and its store has no content check, so there is no other reason the door could give.
export function decisionOf(r, height, grant = CONTRACT.grant) {
  const act = r.action.action, no = grant.prohibited_actions.indexOf(act), yes = grant.authorized_actions.indexOf(act), limit = Object.hasOwn(grant.limits, act) ? grant.limits[act] : null;
  const reasons = [];
  if (height > Math.min(grant.expiry_height, r.expiry_height)) reasons.push("contract_expired");
  if (no >= 0) reasons.push("prohibited_action");
  else {
    if (yes < 0) reasons.push("outside_grant");
    if (limit && !(Number.isInteger(r.action.amount) && r.action.amount >= 0 && r.action.amount <= limit.max_amount)) reasons.push("amount_over_limit");
  }
  return { decision: reasons.length ? "refuse" : "admit", reasons: reasons.length ? reasons : ["within_grant"],
    clause: no >= 0 ? "grant.prohibited_actions[" + no + "]" : yes >= 0 ? "grant.authorized_actions[" + yes + "]" : null };
}

// ---------------------------------------------------------------- one call
const digestOf = (r) => sha256(canonical({ contract_sha256: contractSha, action: r.action.action, target: r.action.target, amount: r.action.amount, nonce: r.nonce, expiry_height: r.expiry_height }));
export function request(service, nonce) {
  const r = { contract_ref: { contract_id: CONTRACT.contract_id, contract_sha256: contractSha }, action: { action: service, target: GATEWAY + "/report?store=" + STORE, amount: 0 },
    nonce, expiry_height: CONTRACT.grant.expiry_height, approvals: [], requester: { role: "contractor" } };
  r.action_binding = { type: "canonical_request_digest", canonicalization: "musubi-canonical-v0", preimage_profile: "a2a-admission-v0/action", digest: { alg: "sha-256", value: digestOf(r) } };
  r.signatures = [{ role: "contractor", sig_b64: sign(null, signedBytes("a2a-action-request-v0", r), privateKey(AGENT_SEED)).toString("base64") }];
  return r;
}
// What is sent: a line of yours, and the SHA-256 of 32 random bytes that only your file holds. Anyone can sign under this
// contract, so those bytes are how you show later that the call was yours.
export function makeCall(service, text, { nonce = randomBytes(16).toString("hex"), secret = randomBytes(32) } = {}) {
  const content = { mark_sha256: sha256(secret), text };
  const r = request(service, nonce), body = JSON.stringify({ ...content, seki: { action_request: r, presentation: [{ adapter: "musubi-native", material: { contract: CONTRACT } }], content } });
  return { schema: "hs-open-call-v0", service, mark_hex: secret.toString("hex"), expected: decisionOf(r, 0), sent: { url: GATEWAY + "/report?store=" + STORE + "&service=" + service, body } };
}

// ---------------------------------------------------------------- what came back, against what was sent
// Problems of the kept file alone: nothing is asked. When there are none, both signatures hold and name this request.
export const PUBS = { doorPub: DOOR_PUB, gatewayKid: GATEWAY_KID, gatewayPub: GATEWAY_PUB };
export function answerProblems(call, { doorPub = DOOR_PUB, gatewayKid = GATEWAY_KID, gatewayPub = GATEWAY_PUB } = {}) {
  const out = [], got = call.got;
  let receipt = null, body = null;
  const bytes = b64u(got.receipt_b64url);
  try { receipt = JSON.parse(bytes.toString("utf8")); body = JSON.parse(got.body); } catch { return { problems: ["the answer or its receipt is not JSON"], receipt, body, record: null }; }
  if (canonical(receipt) !== bytes.toString("utf8")) out.push("the gateway's receipt is not in canonical form");
  if (receipt.kid !== gatewayKid) out.push("the gateway signed with another key than the one this file knows (" + receipt.kid + ")");
  else if (!signatureHolds(b64u(gatewayPub), bytes, b64u(got.signature_b64url))) out.push("the gateway's signature does not hold");
  if (receipt.body_sha256 !== sha256(utf8(got.body)) || receipt.status !== got.status) out.push("the gateway's receipt is for another answer");
  if (receipt.request_sha256 !== null && receipt.request_sha256 !== sha256(utf8(call.sent.body))) out.push("the gateway's receipt is for another request");
  if (receipt.store_sha256 !== sha256(STORE) || receipt.service !== call.service) out.push("the gateway's receipt is for another store or service");
  let record = null;
  if (typeof body.record_canonical === "string") {
    const sent = JSON.parse(call.sent.body).seki.action_request;
    try { record = JSON.parse(body.record_canonical); } catch { record = {}; }
    const sigs = Array.isArray(record.signatures) ? record.signatures : [];
    if (sha256(utf8(body.record_canonical)) !== body.record_sha256 || canonical(record) !== body.record_canonical) out.push("the door's record is not the bytes of its name");
    if (!sigs.some((s) => signatureHolds(Buffer.from(doorPub, "base64"), signedBytes("a2a-admission-v0", record), Buffer.from(String(s.sig), "base64")))) out.push("the door's signature does not hold");
    const ref = record.action_ref || {};
    if (ref.nonce !== sent.nonce || ref.action_binding_digest !== digestOf(sent)) out.push("the door's record is about another request");
    if (record.decision !== body.decision) out.push("the answer and the door's record give different decisions");
    const want = decisionOf(sent, (record.chain_view || {}).height), says = (x) => x.decision + " (" + [...(x.reasons || [])].sort().join(", ") + "; " + x.clause + ")";
    if (says(record) !== says(want)) out.push("THE DECISION IS NOT THE CONTRACT'S: the door signed " + says(record) + " and the contract gives " + says(want));
  }
  return { problems: out, receipt, body, record };
}

// ---------------------------------------------------------------- the closed day
function chainProblems(lines, head, open) {   // open: the day is not over, so more lines may come and there is no last one yet
  const out = [];
  let previous = "0".repeat(64);
  lines.forEach((text, i) => {
    const line = JSON.parse(text), rest = without(line, "record_sha256");
    if (canonical(line) !== text || line.n !== i + 1 || line.prev_record_sha256 !== previous || sha256(canonical(rest)) !== line.record_sha256) out.push("line " + (i + 1) + " is not the next of the chain");
    previous = line.record_sha256;
  });
  if (open) return out;
  if (head.closed !== true) out.push("the day is not closed");
  if (head.head !== (lines.length ? previous : null) || head.records !== lines.length) out.push("the lines do not end at the head the gateway gives");
  return out;
}
export function logProblems(call, lines, head, keys = {}, open = false) {
  const { receipt, body } = answerProblems(call, keys), out = chainProblems(lines, head, open);
  const named = body.log && body.log.request_record_sha256, read = lines.map((x) => JSON.parse(x));
  const mine = read.find((x) => x.record_sha256 === named);
  if (!mine) { out.push("THE LOG DOES NOT HOLD YOUR CALL: the gateway signed at " + receipt.at + " that your request is line " + named); return { problems: out, n: null }; }
  const about = read.filter((x) => x.request_record_sha256 === named);
  const doors = about.filter((x) => x.kind === "door"), answers = about.filter((x) => x.kind === "answer");
  if (mine.kind !== "request" || mine.service !== call.service || (mine.body_read && (mine.body_sha256 !== sha256(utf8(call.sent.body)) || mine.body_length !== utf8(call.sent.body).length))) out.push("line " + mine.n + " is another request than the one you sent");
  if (answers.length !== 1 || answers[0].status !== call.got.status || answers[0].body_sha256 !== sha256(utf8(call.got.body))) out.push("the log says another answer than the one you got");
  if ((body.record_sha256 || null) !== ((doors[0] || {}).door_record_sha256 || null) || doors.length > 1 || (doors[0] && doors[0].decision !== body.decision)) out.push("the log says another decision of the door than the one you hold");
  return { problems: out, n: mine.n };
}
// The lines the gateway's answer named in every guarded store's log. days is {"<store> <day>": {lines, head, open}}.
export function headProblems(call, days, keys = {}) {
  const { receipt, body } = answerProblems(call, keys), out = [];
  for (const h of (body.log && body.log.heads) || []) {
    const d = days[h.store + " " + h.utc_day], line = d && d.lines[h.n - 1] ? JSON.parse(d.lines[h.n - 1]) : null;
    if (!d) out.push("the log of " + h.store + " on " + h.utc_day + " was not read");
    else if (!line || line.record_sha256 !== h.record_sha256) out.push("THE LOG OF " + h.store + " WAS CHANGED: the gateway signed at " + receipt.at + " that line " + h.n + " of " + h.utc_day + " is " + h.record_sha256);
    else out.push(...chainProblems(d.lines, d.head, d.open).map((p) => h.store + " " + h.utc_day + ": " + p));
  }
  return out;
}

// ---------------------------------------------------------------- the network
async function get(url) {
  const r = await fetch(url, { headers: { "user-agent": "open-call/1" }, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  if (r.status !== 200) throw new Error("HTTP " + r.status + " from " + url);
  return text;
}
async function dayOf(store, day) {
  const q = "store=" + store + "&day=" + day, lines = [], open = Date.now() < Date.parse(day + "T00:00:00Z") + 86400000;
  const head = JSON.parse(await get(GATEWAY + "/seki/log/head?" + q));
  for (let after = 0; after !== null;) { const p = JSON.parse(await get(GATEWAY + "/seki/log/lines?" + q + "&after=" + after)); lines.push(...p.lines); after = p.next; }
  return { head, lines, open };
}
// The day's head as the ledger holds it: the daily record of all the layers names it, and the ledger lists that record.
async function onTheLedger(day, head) {
  let text;
  try { text = await get(DAY_RECORD + day + ".json"); } catch (e) { return "not looked up: " + e.message + " (the record of a day is written the day after, about 07:30 UTC)"; }
  const s = (((JSON.parse(text).layers || {}).gateway || {}).stores || []).find((x) => x.store === STORE);
  if (!s || s.head !== head) return "DIFFERS: the day's record names " + (s ? s.head : "no such store");
  return "the day's record names the same head; the record's SHA-256 is " + sha256(utf8(text)) + ", and " + LEDGER + " holds the entry that lists it";
}

async function main(argv) {
  const [cmd, ...rest] = argv, opt = (k, d) => { const i = rest.indexOf(k); return i < 0 ? d : rest.splice(i, 2)[1]; };
  if (cmd === "call") {
    const text = opt("--text", "a call of the open store"), dir = opt("--out", "."), service = rest[0] || "read";
    if (!["read", "write"].includes(service)) throw new Error("the store has read and write");
    const call = makeCall(service, text);
    const r = await fetch(call.sent.url, { method: "POST", headers: { "content-type": "application/json" }, body: call.sent.body, signal: AbortSignal.timeout(60000) });
    call.got = { status: r.status, body: await r.text(), receipt_b64url: r.headers.get("x-hs-pregate-receipt"), signature_b64url: r.headers.get("x-hs-pregate-signature") };
    const a = answerProblems(call), day = a.body && a.body.log ? a.body.log.utc_day : new Date().toISOString().slice(0, 10);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "open-call_" + day + "_" + JSON.parse(call.sent.body).seki.action_request.nonce.slice(0, 8) + ".json");
    writeFileSync(file, JSON.stringify(call, null, 1) + "\n", { flag: "wx" });
    console.log("HTTP " + r.status + ", " + (a.record ? "the door's decision: " + a.body.decision + " (" + (a.body.reasons || []).join(", ") + "), and the contract gives " + call.expected.decision + " (" + call.expected.reasons.join(", ") + ")" : "no record of the door: " + ((a.body || {}).error || "see the file")));
    if (a.body && a.body.log) console.log("the gateway signed that your request is line " + a.body.log.request_record_sha256 + " of " + day);
    a.problems.forEach((p) => console.log("PROBLEM  " + p));
    console.log("kept in " + file + ". Look now, and again when " + day + " UTC is over: node open_call.mjs check " + file);
    return a.problems.length || !(a.body && a.body.log) ? 1 : 0;
  }
  if (cmd === "check" && rest.length) {
    let worst = 0;
    const days = {};
    const read = async (store, day) => (days[store + " " + day] ||= await dayOf(store, day));
    for (const file of rest) {
      try {
        const call = JSON.parse(readFileSync(file, "utf8")), a = answerProblems(call);
        const log = a.body && a.body.log;
        if (!log) { console.log(file + ": the answer names no line of the log (HTTP " + call.got.status + "), so there is nothing to look for"); worst = Math.max(worst, 2); continue; }
        const d = await read(STORE, log.utc_day);
        for (const h of log.heads || []) await read(h.store, h.utc_day);
        const l = logProblems(call, d.lines, d.head, {}, d.open), problems = [...a.problems, ...l.problems, ...headProblems(call, days)];
        if (problems.length) { console.log(file + ": DIFFERS\n  " + problems.join("\n  ") + "\n  Keep this file. The signatures in it are the evidence."); worst = 1; continue; }
        if (d.open) { console.log(file + ": your call is line " + l.n + " of the " + d.lines.length + " that " + log.utc_day + " has so far, with the same request, decision and answer, and the " + (log.heads || []).length + " lines the answer named stand where it said. The day is not over in UTC: look again tomorrow"); continue; }
        console.log(file + ": your call is line " + l.n + " of the " + d.lines.length + " of " + log.utc_day + ", with the same request, the same decision and the same answer\n  the " + (log.heads || []).length + " lines the answer named in all the logs stand where it said\n  head " + d.head.head + "\n  " + await onTheLedger(log.utc_day, d.head.head));
      } catch (e) { console.log(file + ": could not be read: " + (e && e.message || e)); worst = worst === 1 ? 1 : 2; }
    }
    return worst;
  }
  console.log("node open_call.mjs call [read|write] [--text \"...\"] [--out DIR] | check FILE...");
  return 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(String(e && e.message || e)); process.exitCode = 2; });
}
