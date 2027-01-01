// test/carried_answer.test.mjs
// 2027-01-01. POST /witness and the signed witness answer a record may carry in its member `answer`
// (src/carried_answer.mjs). Before it, the intake checked who signed the record and never read the answer inside, so a
// record signed by one witness could carry another witness's answer and be counted under the first one's domain.
// Proves: (1) a witness's own answer is taken and counted, for both kinds and for v0.2; (2) somebody else's answer in a
// record of one's own is refused, whichever names, key ids and urls are changed to dress it up, and nothing is stored or
// counted; (3) an answer signed before a change of key is refused until it is signed again; (4) the record and the answer
// are about the same day record; (5) the same witness is counted once for one day record and outcome, on another day and
// under another base too; (6) a record without `answer` is taken as before; (7) the real answer in ledger entry 256 still
// passes and the published one of 2026-11-17 has the shape; (8) the shape rules give the answer of the Python helper
// (nenrin/witness-answer-v0/witness_answer_v0.py) on every damaged form tried here.
// Offline: fetch is stubbed. Run: node test/carried_answer.test.mjs   (in workers/hs-ledger; needs python3 for part 8)

import { generateKeyPairSync, sign as edSign, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorker, mockKV, checker } from "./load.mjs";
import { carriedAnswer, answerShape, answerCanonical, notPlainInteger } from "../src/carried_answer.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const worker = await loadWorker("src/worker.js");
const chk = checker("hs-ledger carried answer");
const ORIGIN = "https://ledger.horizonshield.dev";
const sha = (s) => createHash("sha256").update(s).digest("hex");

function person(host, name) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ type: "spki", format: "der" }), raw = der.subarray(der.length - 32);
  return { name, url: `https://${host}/keys/witness.json`, pub: raw.toString("base64"), priv: privateKey,
    kid: "ed25519:" + createHash("sha256").update(raw).digest("hex").slice(0, 16) };
}
const ann = person("ann.example", "ann"), bob = person("bob.example", "bob");
const annNew = { ...person("ann.example", "ann") };
let served = new Map();
const serve = (...ps) => { served = new Map(ps.map((p) => [p.url, p.pub])); };
serve(ann, bob);
globalThis.fetch = async (url) => served.has(String(url))
  ? new Response(JSON.stringify({ public_key_ed25519_b64: served.get(String(url)) }), { status: 200, headers: { "content-type": "application/json" } })
  : new Response("no", { status: 404 });

const canon = (x) => Array.isArray(x) ? "[" + x.map(canon).join(",") + "]"
  : x && typeof x === "object" ? "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canon(x[k])).join(",") + "}"
  : JSON.stringify(x);
const DAY_SHA = sha("day"), ROOT = sha("root");
const sign = (p, text) => edSign(null, Buffer.from(text, "utf8"), p.priv).toString("base64");
function seal(p, body) {   // signs an answer body as p would
  const a = structuredClone(body); delete a.signature;
  return { ...a, signature: { alg: "ed25519", key_id: p.kid, sig: sign(p, a.schema + "\n" + canon(a)) } };
}
const furui = (p, over = {}) => ({ schema: "witness-answer-v0", kind: "furui-day", day: "2026-12-30", day_sha256: DAY_SHA, n: 3, root: ROOT, leaf_index: [0, 2],
  recomputed: ["envelope_shape", "leaf_sha256", "audit_path"], tool: "nenrin-verify 0.13.0", observed_at: "2026-12-31T01:00:00Z", limits: ["digests only"],
  witness: { name: p.name, key_id: p.kid, key_url: p.url }, ...over });
const tooshi = (p, over = {}) => furui(p, { kind: "tooshi-day", n: null, root: null, leaf_index: [], recomputed: ["day_view", "1_sieve_admission", "5_door_runner"], ...over });
const v02 = (p, over = {}) => furui(p, { schema: "witness-answer-v0.2", runner_id: "runner-1", outcome: "match", failures: [],
  implementation: { origin: "own", name: "mine", version: "1.0", sha256: sha("impl") }, ledger_head: { n: 640, head: sha("head"), observed_at: "2026-12-31T01:00:00Z" }, ...over });
const baseOf = (a) => a.kind === "furui-day" ? `${ORIGIN}/furui-check-day/${a.day_sha256}` : `https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tooshi/days/${a.day}.json`;
const record = (p, a, over = {}) => ({ schema: "jidec-path-v1", purpose: a.kind + "-v0: " + a.day, walked_at: a.observed_at, base: baseOf(a), mode: "commitment", commitment: a.day_sha256,
  witness: { name: p.name, vantage: "test", key_url: p.url }, establishes: ["it recomputed the day"], does_not_establish: ["anything beyond the day"], answer: a, ...over });

let kv, env;
const reset = () => { kv = mockKV([["seq", "40"]]); env = { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: "t".repeat(64) }; };
async function post(p, r, { signed = true } = {}) {
  const record_canonical = typeof r === "string" ? r : canon(r);
  const body = signed ? { record_canonical, public_key_ed25519_b64: p.pub, signature_ed25519_b64: sign(p, record_canonical) } : { record_canonical };
  const res = await worker.fetch(new Request(ORIGIN + "/witness", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: JSON.stringify(body) }), env);
  return { status: res.status, j: await res.json() };
}
const kept = () => [...kv.store.keys()].filter((k) => /^wit:(pending|cnt|ans|count|dom|ip):/.test(k)).length;
const refused = (r, step) => r.status === 422 && r.j.reason_code === "bad_answer" && r.j.step === step && kept() === 0;
const show = (r) => r.status + " " + JSON.stringify(r.j).slice(0, 300);

// 1. one's own answer
for (const [what, a] of [["furui-day", seal(ann, furui(ann))], ["tooshi-day", seal(ann, tooshi(ann))], ["v0.2 match", seal(ann, v02(ann))],
  ["v0.2 mismatch", seal(ann, v02(ann, { outcome: "mismatch", failures: [{ leaf: 1, step: "leaf_sha256", detail: "another digest" }] }))]]) {
  reset(); const r = await post(ann, record(ann, a));
  chk("own answer taken and counted: " + what, r.status === 201 && r.j.counted === true && r.j.signed_domain === "ann.example", show(r));
}

// 2. somebody else's answer in a record of one's own
const his = seal(bob, furui(bob));
const dressed = [
  ["as it is", his, {}, "witness"],
  ["the record takes bob's name", his, { witness: { name: "bob", vantage: "test", key_url: ann.url } }, "witness"],
  ["ann's url written into the answer", { ...his, witness: { ...his.witness, key_url: ann.url } }, {}, "witness"],
  ["ann's name and url written into the answer", { ...his, witness: { ...his.witness, name: "ann", key_url: ann.url } }, {}, "key"],
  ["ann's name, url and witness.key_id", { ...his, witness: { name: "ann", key_id: ann.kid, key_url: ann.url } }, {}, "key"],
  ["ann's name, url and both key ids, bob's signature", { ...his, witness: { name: "ann", key_id: ann.kid, key_url: ann.url }, signature: { ...his.signature, key_id: ann.kid } }, {}, "signature"],
];
for (const [what, a, over, step] of dressed) { reset(); const r = await post(ann, record(ann, a, over)); chk("bob's answer in ann's record refused at " + step + ": " + what, refused(r, step), show(r) + " kept " + kept()); }
{ reset(); const r = await post(ann, record(ann, his), { signed: false }); chk("an unsigned record with a key_url is refused before the answer is read", r.status === 422 && kept() === 0, show(r)); }
{ reset(); const rec = record(ann, his); delete rec.witness.key_url; const r = await post(ann, rec, { signed: false }); chk("an unsigned record cannot carry an answer", refused(r, "record"), show(r)); }
{ reset(); const rec = record(ann, seal(ann, furui(ann))); delete rec.witness.key_url; const r = await post(ann, rec); chk("a signed record that names no key_url cannot carry an answer", refused(r, "record"), show(r)); }

// 3. a change of key
{ const old = seal(ann, furui(ann)); serve(annNew, bob); reset(); const r = await post(annNew, record(annNew, old)); chk("an answer signed under the key before the change is refused", refused(r, "key"), show(r));
  reset(); const again = await post(annNew, record(annNew, seal(annNew, furui(annNew)))); chk("signed again under the new key it is taken", again.status === 201 && again.j.counted === true, show(again)); serve(ann, bob); }

// 4. the record and the answer are about one day record
const mine = seal(ann, furui(ann)), T = seal(ann, tooshi(ann));
const about = [
  ["another commitment", mine, { commitment: sha("x") }], ["base of another record", mine, { base: `${ORIGIN}/furui-check-day/${sha("x")}` }],
  ["a query after the base", mine, { base: baseOf(mine) + "?a=1" }], ["an empty query", mine, { base: baseOf(mine) + "?" }], ["a fragment", mine, { base: baseOf(mine) + "#x" }],
  ["a slash after the base", mine, { base: baseOf(mine) + "/" }], ["a base that is no URL", mine, { base: "x" }],
  ["purpose of another day", mine, { purpose: "furui-day-v0: 2026-12-29" }], ["purpose of another kind", mine, { purpose: "tooshi-day-v0: 2026-12-30" }],
  ["purpose of a conduct walk", mine, { purpose: "a2a-conduct-walk-v1: https://agent.example/a2a" }],
  ["tooshi: file of another day", T, { base: baseOf(T).replace("2026-12-30", "2026-12-29") }],
];
for (const [what, a, over] of about) { reset(); const r = await post(ann, record(ann, a, over)); chk("not about the same record: " + what, refused(r, "about"), show(r)); }
for (const t of ["2099-01-01T00:00:00Z", "2099-01-01T99:99:99Z", "2026-12-31T23:59:60Z"]) {
  reset(); const r = await post(ann, record(ann, seal(ann, furui(ann, { observed_at: t })))); chk("observed_at later than the arrival, or no time, is refused: " + t, refused(r, "time"), show(r)); }
for (const [what, a] of [["a word", "yes"], ["null", null], ["a list", [mine]], ["another schema", { ...mine, schema: "witness-answer-v0.1" }], ["no schema", {}]]) {
  reset(); const r = await post(ann, record(ann, mine, { answer: a })); chk("answer that is no witness answer refused: " + what, refused(r, "schema"), show(r)); }
{ reset(); const rec = record(ann, mine); delete rec.mode; const r = await post(ann, { ...rec, nodes: [{ id: "n0", kind: "fetch", request: { url: ORIGIN + "/", method: "GET" }, response: { status: 200, body_sha256: sha("a") } }],
    assertions: [{ claim: "c", op: "eq", result: true, evidence_nodes: ["n0"] }], verdict: { ok: true, outcome: "PASS", n_pass: 1, n_total: 1 } });
  chk("a record that is no commitment cannot carry an answer", r.status === 422 && kept() === 0, show(r)); }

// the shape rules reach the intake (part 8 asks them directly)
for (const [what, a] of [["observed_at before the day", furui(ann, { observed_at: "2026-12-29T01:00:00Z" })], ["21 limits", furui(ann, { limits: Array(21).fill("x") })], ["a tool of 201 characters", furui(ann, { tool: "x".repeat(201) })],
  ["no leaf", furui(ann, { leaf_index: [] })], ["a name with a space at its end", furui({ ...ann, name: "ann " })], ["a match with a failure", v02(ann, { failures: [{ leaf: 0, step: "signature", detail: "x" }] })]]) {
  reset(); const r = await post(ann.name === a.witness.name ? ann : { ...ann, name: a.witness.name }, record(ann.name === a.witness.name ? ann : { ...ann, name: a.witness.name }, seal(ann, a))); chk("a signed answer without the shape is refused: " + what, refused(r, "shape"), show(r)); }
// answer.witness and answer.signature have exactly their members
for (const [what, w, step] of [["one more member", { ...mine.witness, more: 1 }, "witness"], ["no name", { key_id: ann.kid, key_url: ann.url }, "witness"], ["a list", [], "witness"], ["null", null, "witness"]]) {
  reset(); const r = await post(ann, record(ann, { ...mine, witness: w })); chk("answer.witness with " + what + " is refused", refused(r, step), show(r));
  reset(); const s = await post(ann, record(ann, seal(ann, { ...furui(ann), witness: w }))); chk("answer.witness with " + what + ", signed so, is refused", refused(s, step), show(s)); }
for (const [what, s] of [["one more member", { ...mine.signature, more: 1 }], ["no alg", { key_id: ann.kid, sig: mine.signature.sig }], ["another alg", { ...mine.signature, alg: "Ed25519" }], ["null", null], ["a text", "x"]]) {
  reset(); const r = await post(ann, record(ann, { ...mine, signature: s })); chk("answer.signature with " + what + " is refused", refused(r, "key"), show(r)); }
for (const [what, sig] of [["no sig", undefined], ["87 characters", mine.signature.sig.slice(1)], ["another spelling of the same bytes", mine.signature.sig.replace(/(.)==$/, (_m, c) => String.fromCharCode(c.charCodeAt(0) + 1) + "==")], ["base64url", mine.signature.sig.replace(/[A-Za-z0-9]/, "-")]]) {
  reset(); const s = { ...mine.signature, sig }; if (sig === undefined) delete s.sig; const r = await post(ann, record(ann, { ...mine, signature: s })); chk("answer.signature.sig: " + what + " is refused", r.status === 422 && r.j.reason_code === "bad_answer" && ["key", "signature"].includes(r.j.step) && kept() === 0, show(r)); }

// the text decides: one value, two ways to write it, and Python reads the second one as a fraction
const T3 = canon(record(ann, mine)), T02 = canon(record(ann, seal(ann, v02(ann))));
for (const [what, t] of [["3.0", T3.replace('"n":3,', '"n":3.0,')], ["3e0", T3.replace('"n":3,', '"n":3e0,')], ["3E0", T3.replace('"n":3,', '"n":3E0,')], ["30e-1", T3.replace('"n":3,', '"n":30e-1,')], ["0.0 in a list", T3.replace("[0,2]", "[0.0,2]")], ["-0 in a list", T3.replace("[0,2]", "[-0,2]")],
  ["v0.2: 640.0", T02.replace('"n":640', '"n":640.0')], ["outside the answer", T3.replace('"mode":', '"m":1.0,"mode":')]]) {
  chk("the text was changed: " + what, t !== T3 && t !== T02);
  reset(); const r = await post(ann, t); chk("a number that is no plain whole number is refused: " + what, refused(r, "text"), show(r)); }
for (const [what, t] of [["spaces", JSON.stringify(JSON.parse(T3), null, 2)], ["another order", JSON.stringify(record(ann, mine))], ["escaped letters", T3.replace('"kind"', '"\\u006bind"')], ["digits in a text", T3.replace('"test"', '"1.0 e5 -0"')]]) {
  reset(); const r = await post(ann, t); chk("the same record written another way is taken: " + what, r.status === 201 && r.j.counted === true, show(r)); }
{ reset(); const r = await post(ann, T3.replace('{"answer"', '{"__proto__":{"a":1},"answer"')); chk("a record with a member named __proto__ is refused", r.status === 422 && r.j.reason_code === "not_one_reading" && kept() === 0, show(r)); }

// 5. counted once for one day record and outcome
const RealDate = Date;
const at = (iso, f) => { const t0 = RealDate.parse(iso); globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(t0); } static now() { return t0; } }; return Promise.resolve(f()).finally(() => { globalThis.Date = RealDate; }); };
{
  reset();
  const rec = (v, a = mine, over = {}) => { const x = record(ann, a, over); x.witness.vantage = v; return x; };
  const r1 = await at("2027-01-02T03:00:00Z", () => post(ann, rec("one")));
  const r2 = await at("2027-01-02T04:00:00Z", () => post(ann, rec("two")));
  const r3 = await at("2027-01-03T03:00:00Z", () => post(ann, rec("three")));
  const r4 = await at("2027-02-03T03:00:00Z", () => post(ann, rec("four", mine, { base: `https://mirror.example/days/${DAY_SHA}` })));
  chk("filed again the same day, the next day and a month later under another base: stored, not counted",
    r1.j.counted === true && [r2, r3, r4].every((r) => r.status === 201 && r.j.counted === false && /same day record/.test(r.j.count_reason)), [r1, r2, r3, r4].map(show).join(" | "));
  const other = seal(ann, furui(ann, { day_sha256: sha("day 2"), day: "2026-12-29" }));
  const r5 = await at("2027-02-03T03:00:00Z", () => post(ann, record(ann, other)));
  chk("another day record is counted", r5.status === 201 && r5.j.counted === true, show(r5));
  const r6 = await at("2027-02-03T03:00:00Z", () => post(bob, record(bob, his)));
  chk("another witness of the same day record is counted", r6.status === 201 && r6.j.counted === true, show(r6));
}
{
  reset();
  const inc = seal(ann, v02(ann, { outcome: "incomplete", failures: [{ leaf: 1, step: "leaf_sha256", detail: "not read" }] })), ok = seal(ann, v02(ann));
  const a = await at("2027-01-02T03:00:00Z", () => post(ann, record(ann, inc))), b = await at("2027-01-03T03:00:00Z", () => post(ann, record(ann, ok))), c = await at("2027-01-04T03:00:00Z", () => post(ann, { ...record(ann, ok), walked_at: "2027-01-04T02:00:00Z" }));
  reset();
  const d = await at("2027-01-02T03:00:00Z", () => post(ann, record(ann, inc))), e = await at("2027-01-02T04:00:00Z", () => post(ann, record(ann, ok)));
  chk("on one day too: incomplete, then match an hour later", d.j.counted === true && e.j.counted === true, [d, e].map(show).join(" | "));
  reset();
  const bare = record(ann, mine); delete bare.answer;
  const f = await at("2027-01-02T03:00:00Z", () => post(ann, bare)), g = await at("2027-01-02T04:00:00Z", () => post(ann, record(ann, mine)));
  chk("a commitment without an answer does not take the place of the answer", f.j.counted === true && g.j.counted === true, [f, g].map(show).join(" | "));
  reset();
  // one write fails, whichever it is: the witness is told 500, files again, and is counted once
  const counts = () => [...kv.store.entries()].filter(([k]) => k.startsWith("wit:pending:")).filter(([, x]) => JSON.parse(typeof x === "string" ? x : x.value ?? x.v).counted === true).length;
  const rest = (r) => { const x = { ...r }; delete x.answer; return x; };
  for (const [what, prefix] of [["the answer's mark", "wit:ans:"], ["the day's mark", "wit:cnt:"], ["the record", "wit:pending:"]]) for (const [how, first, again] of [["the same record", record(ann, mine), record(ann, mine)], ["another record of the same answer", record(ann, mine), { ...record(ann, mine), walked_at: "2026-12-31T00:20:01Z" }],
    ["a record without an answer", rest(record(ann, mine)), rest(record(ann, mine))]]) {
    if (prefix === "wit:ans:" && !first.answer) continue;
    reset();
    const put = kv.binding.put; kv.binding.put = async (k, v, o) => { if (k.startsWith(prefix)) throw new Error("KV put failed"); return put(k, v, o); };
    const said = console.error; console.error = () => {};
    let st = 0; try { st = (await post(ann, first)).status; } catch { st = 500; }
    console.error = said; kv.binding.put = put;
    const left = [...kv.store.keys()].filter((k) => k.startsWith("wit:pending:")).length;
    const r = await post(ann, again), s = await post(ann, { ...again, walked_at: "2026-12-31T00:20:02Z" });
    chk(`${what} cannot be written: 500, nothing is kept, and ${how} filed again is counted once`, st === 500 && left === 0 && r.status === 201 && r.j.counted === true && s.status === 201 && s.j.counted === false && counts() === 1, [st, left, show(r), show(s), counts()].join(" | "));
  }
  // the mark still stands when its record has gone into a batch
  reset();
  const h = await at("2027-01-02T03:00:00Z", () => post(ann, record(ann, mine)));
  for (const k of [...kv.store.keys()].filter((k) => k.startsWith("wit:pending:"))) { kv.store.set(k.replace("wit:pending:", "wit:anchored:"), kv.store.get(k)); kv.store.delete(k); }
  const i = await at("2027-01-05T03:00:00Z", () => post(ann, { ...record(ann, mine), walked_at: "2027-01-05T02:00:00Z" }));
  chk("the record is in a batch: the same answer filed again is not counted", h.j.counted === true && i.status === 201 && i.j.counted === false, [h, i].map(show).join(" | "));
  // the same walk, filed again without its answer
  reset();
  const bareAt = (t) => ({ ...rest(record(ann, mine)), walked_at: t });
  const m1 = await at("2027-01-02T03:00:00Z", () => post(ann, record(ann, mine))), m2 = await at("2027-01-02T04:00:00Z", () => post(ann, bareAt("2027-01-02T03:30:00Z"))), m3 = await at("2027-01-03T04:00:00Z", () => post(ann, bareAt("2027-01-03T03:30:00Z"))), m4 = await at("2027-01-02T04:00:00Z", () => post(bob, rest(record(bob, his))));
  chk("after a counted answer, a record without an answer is not counted on that day, is on the next, and is for another witness", m1.j.counted === true && m2.j.counted === false && m3.j.counted === true && m4.j.counted === true, [m1, m2, m3, m4].map(show).join(" | "));
  chk("incomplete first and match later are each counted once", a.j.counted === true && b.j.counted === true && c.j.counted === false, [a, b, c].map(show).join(" | "));
}

// 6. without the member
{ reset(); const x = record(ann, mine); delete x.answer; const r = await post(ann, x); chk("a commitment without answer is taken as before", r.status === 201 && r.j.counted === true && ![...kv.store.keys()].some((k) => k.startsWith("wit:ans:")), show(r)); }
{ reset(); const x = record(ann, mine); delete x.answer; const r = await post(ann, canon(x).replace(/}$/, ',"answer":{"schema":"witness-answer-v0"},"\\u0061nswer":' + canon(mine) + "}")); chk("a record that names answer twice is refused (not_one_reading)", r.status === 422 && r.j.reason_code === "not_one_reading" && kept() === 0, show(r)); }
{ reset(); const g = await (await worker.fetch(new Request(ORIGIN + "/witness"), env)).json(); chk("GET /witness states the rule", g.conduct_v1_1.refusals.includes("bad_answer") && /signed the record/.test(g.conduct_v1_1.carried_answer) && /once per witness identity, day record and outcome/.test(g.conduct_v1_1.counting), JSON.stringify(g.conduct_v1_1).slice(0, 300)); }

// 7. real answers
{
  const E = JSON.parse(readFileSync(join(HERE, "../../../docs/anchored-claim/vectors/inputs/E256_record_afe669a3.json"), "utf8"));
  const pub = JSON.parse(readFileSync(join(HERE, "../nenrin/witness-answer-v0/fixtures/pipavlo82_witness_json_20261104.json"), "utf8")).public_key_ed25519_b64;
  const c = await carriedAnswer(E, { text: JSON.stringify(E), pubB64: pub, nowMs: Date.parse("2026-11-05T12:00:00Z") });
  chk("the answer in ledger entry 256 passes", c.ok === true && c.day_sha256 === E.commitment, JSON.stringify(c));
  const other = await carriedAnswer({ ...E, witness: { ...E.witness, name: "ann", key_url: ann.url } }, { text: JSON.stringify(E), pubB64: ann.pub, nowMs: Date.parse("2026-11-05T12:00:00Z") });
  chk("the same answer in ann's record does not", other.ok === false && other.step === "witness", JSON.stringify(other));
  const B = JSON.parse(readFileSync(join(HERE, "../nenrin/witness-answer-v0/answers/furui-day/2026-11-17/b7n0de.com.json"), "utf8"));
  chk("the published answer of 2026-11-17 has the shape", answerShape(B) === "match");
}

// 8. the same shape rules as the Python helper
{
  const base = [seal(ann, furui(ann)), seal(ann, tooshi(ann)), seal(ann, v02(ann)), seal(ann, v02(ann, { outcome: "mismatch", failures: [{ leaf: null, step: "day_record", detail: "x" }] }))];
  const VALUES = [null, true, false, 0, 1, 2, 3, -1, 9007199254740991, "", " ", "x", " x", "x ", "x\u00a0", "\u0085x", "\ufeffx", "a\u0000b", "a\u007fb", "\u2028", "é".repeat(501), "x".repeat(200), "x".repeat(201), "x".repeat(500), "x".repeat(501), "\u{1f600}".repeat(200), "\u{1f600}".repeat(201),
    [], ["x"], ["day_view"], ["day_view", "2_b", "10_a"], ["day_view", "10_a", "2_b"], ["day_view", "day_view"], [0], [0, 0], [1, 0], [0, 1, 2], [0, 3], ["leaf_sha256", "envelope_shape"], ["envelope_shape", "bitcoin_anchor"], {}, { a: 1 },
    "2026-02-29", "2024-02-29", "2026-13-01", "2026-12-31", "0000-01-01", "2026-12-30T24:00:00Z", "2026-12-31T99:99:99Z", "2026-02-30T00:00:00Z", "2026-12-29T23:59:59Z", "2026-12-31T00:00:00Z", "2026-12-31T00:00:00z", "2026-12-31T00:00:00Z\n", "2026-12-30\n",
    sha("q"), sha("q").toUpperCase(), sha("q") + "\n", "match", "mismatch", "incomplete", "runner-1", "runner-3", "furui-day", "tooshi-day", "witness-answer-v0", "witness-answer-v0.2", "٣".repeat(4) + "-12-30"];
  const cases = [];
  const paths = (o, p = []) => o && typeof o === "object" ? [p, ...Object.keys(o).flatMap((k) => paths(o[k], [...p, k]))] : [p];
  const setAt = (o, p, v, del) => { const c = structuredClone(o); let x = c; for (const k of p.slice(0, -1)) x = x[k]; const k = p[p.length - 1]; if (del) { if (Array.isArray(x)) x.splice(+k, 1); else delete x[k]; } else x[k] = v; return c; };
  for (const b of base) {
    cases.push(b);
    for (const p of paths(b)) {
      if (!p.length || p[0] === "witness" || p[0] === "signature") continue;   // read by the intake's own steps above, with their own messages
      cases.push(setAt(b, p, null, true));
      for (const v of VALUES) cases.push(setAt(b, p, v));
    }
    cases.push({ ...b, extra: 1 });
  }
  const dir = mkdtempSync(join(tmpdir(), "carried-"));
  try {
    // and the same for texts: every number of the four answers written in other ways. Kept as texts, so that Python reads the text
    const texts = [];
    for (const b of base) {
      const t = canon(b), at = []; let m; const re = /([:,\[])(-?[0-9]+)(?=[,\]}])/g;
      while ((m = re.exec(t))) at.push([m.index + m[1].length, m[2]]);
      for (const [i, n] of at) for (const f of [n + ".0", n + "e0", n + "E+0", n + "0e-1", n + ".5", "-" + n, n + "00000000000000000000", n]) { const x = t.slice(0, i) + f + t.slice(i + n.length); try { JSON.parse(x); texts.push(x); } catch { /* 00 is no JSON number */ } }
    }
    writeFileSync(join(dir, "cases.json"), "[" + cases.map((c) => JSON.stringify(c)).concat(texts).join(",") + "]");
    writeFileSync(join(dir, "ask.py"), `import importlib.util, json, sys
sp = importlib.util.spec_from_file_location("w", sys.argv[1]); W = importlib.util.module_from_spec(sp); sp.loader.exec_module(W)
out = []
for a in json.load(open(sys.argv[2], encoding="utf-8")):
    try:
        s = a.get("schema"); f = W.SHAPES.get(s) if isinstance(s, str) else None
        if f is None: raise W.Bad("schema")
        f(a); W.preimage(a, s); out.append("ok")
    except W.Bad as e: out.append("bad")
    except Exception as e: out.append("raised " + type(e).__name__)
print(json.dumps(out))
`);
    const py = spawnSync("python3", ["-I", "-B", join(dir, "ask.py"), join(HERE, "../nenrin/witness-answer-v0/witness_answer_v0.py"), join(dir, "cases.json")], { encoding: "utf8", maxBuffer: 1 << 28 });
    const theirs = py.status === 0 ? JSON.parse(py.stdout) : null;
    chk("the Python helper answered", !!theirs && theirs.length === cases.length + texts.length, String(py.stderr).slice(0, 300));
    const textApart = texts.flatMap((t, i) => {
      let o; try { answerShape(JSON.parse(t)); answerCanonical(JSON.parse(t), "signature"); o = notPlainInteger(t) === null ? "ok" : "bad"; } catch { o = "bad"; }
      const h = theirs[cases.length + i] === "ok" ? "ok" : "bad";
      return h === o || (h === "ok" && /[:,\[]-0[,\]}]/.test(t)) ? [] : ["helper " + h + ", intake " + o + " " + t.slice(0, 200)]; });   // -0 is the one the intake refuses and Python reads as 0
    chk(`${texts.length} texts with one number written another way: the intake takes none that the helper refuses, and only -0 the other way`, textApart.length === 0 && texts.length > 80, textApart.length + " apart; " + textApart.slice(0, 3).join("\n   "));
    const ours = cases.map((a) => { try { answerShape(a); answerCanonical(a, "signature"); return "ok"; } catch (e) { return e.constructor.name === "Bad" ? "bad" : "raised " + e; } });
    const apart = (theirs || []).slice(0, cases.length).flatMap((t, i) => {
      const want = t.startsWith("raised") ? "bad" : t;
      // one planned difference: a v0.2 answer without day_sha256 is whole for the helper, but a record cannot commit to it
      if (want === "ok" && ours[i] === "bad" && cases[i].schema === "witness-answer-v0.2" && cases[i].day_sha256 === null) return [];
      return want === ours[i] ? [] : [i + ": helper " + t + ", intake " + ours[i] + " " + JSON.stringify(cases[i]).slice(0, 260)]; });
    chk(`${cases.length} forms: the intake and the helper give one answer`, apart.length === 0, apart.length + " apart; " + apart.slice(0, 4).join("\n   "));
    console.log("      whole by both: " + ours.filter((x) => x === "ok").length + ", refused by both: " + ours.filter((x) => x === "bad").length + ", helper raised something else: " + (theirs || []).filter((t) => t.startsWith("raised")).length);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
process.exit(chk.done() ? 1 : 0);
