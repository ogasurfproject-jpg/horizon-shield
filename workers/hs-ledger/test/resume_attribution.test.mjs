// test/resume_attribution.test.mjs (2026-12-02)
// The Résumé lists an agreement of the ledger's own pool only when the verifier's stored report says key_urls_checked
// true (nenrin/resume-v1/attribution.mjs). On the LIVE worker (src/worker.js) with a mock KV, a mock Durable Object and a
// mock global fetch. No network. The keys are RFC 8032 7.1 TEST 1 (its private half is printed in the RFC) and a seeded
// test key; nothing here is a real key.
//
// G2: a v1.1 agreement that names this project's site as a party and puts that party's key_url under /keys/ of a host
// the signer runs. The verifier accepts it with the finding key_url_off_domain and key_urls_checked false (a finding,
// not a refusal, since 2026-09-11), so the intake stores it and the daily batch lists it. Before 2026-12-02 the site's
// Résumé listed it in agreements[]; now it is named in not_counted as attribution_withheld.
//
// Run: node test/resume_attribution.test.mjs
import crypto from "node:crypto";
import { loadWorkerModule, mockKV } from "./load.mjs";
import { AgreementDedupeDO } from "../nenrin/agreement-v0/agreement_intake.mjs";
import { canonicalUtf8 } from "../nenrin/agreement-v0/agreement_canonical.mjs";
import { signingBytes } from "../nenrin/agreement-v0/agreement_verify.mjs";
import { reportAttributes, bytesAttribute } from "../nenrin/resume-v1/attribution.mjs";

const ORIGIN = "https://ledger.horizonshield.dev";
const worker = (await loadWorkerModule("src/worker.js")).default;
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; console.log("ok   " + name); } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 700) : "")); } };

// ---- 0. the two functions ----
t("0. reportAttributes: only the boolean true", reportAttributes({ report: { key_urls_checked: true } }) === true
  && [false, "true", null, 1, undefined, [true], { v: true }].every((v) => reportAttributes({ report: { key_urls_checked: v } }) === false)
  && reportAttributes({ report: {} }) === false && reportAttributes({}) === false && reportAttributes(null) === false && reportAttributes({ report: [true] }) === false);
const P = (d, ku) => ({ domain: d, key_url: ku });
t("0. bytesAttribute: each party's key_url under its own domain, as the verifier reads them",
  bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("horizonshield.dev", "https://gate.horizonshield.dev/keys/agreement.json"), P("b.example", "https://b.example/keys/a.json")] }) === true
  && bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("SHIELD.example.com.", "https://shield.example.com/keys/a.json"), P("b.example", "https://b.example/keys/a.json")] }) === true
  && bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("shield.example.com", "https://attacker.example/keys/door.json"), P("attacker.example", "https://attacker.example/keys/a.json")] }) === false
  && bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("shield.example.com", "https://shield.example.com.attacker.example/keys/a.json"), P("b.example", "https://b.example/keys/a.json")] }) === false
  && bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("shield.example.com", "http://shield.example.com/keys/a.json"), P("b.example", "https://b.example/keys/a.json")] }) === false
  && bytesAttribute({ schema: "a2a-agreement-v1.1", parties: [P("shield.example.com", "https://shield.example.com/keys/a.json")] }) === false
  && bytesAttribute({ schema: "a2a-contract-v0", parties: [P("a.example", "https://a.example/keys/a.json"), P("b.example", "https://b.example/keys/a.json")] }) === false
  && bytesAttribute(null) === false);

// ---- the worker ----
const kpSeed = (hex) => {
  const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(hex, "hex")]), format: "der", type: "pkcs8" });
  return { priv, pubB64: Buffer.from(crypto.createPublicKey(priv).export({ format: "jwk" }).x, "base64url").toString("base64") };
};
const TEST1 = kpSeed("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
const OTHER = kpSeed("5c".repeat(32));
const D = "shield.the-horizons-innovation.com", ATT = "attacker.example";
const OFF = "https://" + ATT + "/keys/door.json";              // G2: the site's key_url on the signer's host
const ON = "https://" + D + "/keys/c8-trial.json";               // control: the site's key_url under the site's /keys/
const ATT_KEY = "https://" + ATT + "/keys/agreement.json";
const SERVED = { [OFF]: TEST1.pubB64, [ON]: TEST1.pubB64, [ATT_KEY]: OTHER.pubB64 };
const fetched = [];
globalThis.fetch = async (url) => {
  const u = String(url && url.url ? url.url : url); fetched.push(u);
  if (u in SERVED) return new Response(JSON.stringify({ public_key_ed25519_b64: SERVED[u] }), { status: 200, headers: { "content-type": "application/json" } });
  return new Response("not found", { status: 404 });
};
const fakeState = () => { const map = new Map(); let chain = Promise.resolve();
  return { storage: { get: async (k) => (map.has(k) ? map.get(k) : undefined), put: async (k, v) => { map.set(k, v); }, delete: async (k) => { map.delete(k); } },
    blockConcurrencyWhile: (fn) => { const r = chain.then(() => fn()); chain = r.catch(() => {}); return r; } }; };
const mockDO = () => { const insts = new Map();
  return { idFromName: (n) => n, get: (id) => { if (!insts.has(id)) insts.set(id, new AgreementDedupeDO(fakeState())); const d = insts.get(id); return { fetch: (u, init) => d.fetch(new Request(u, init)) }; } }; };
const kv = mockKV([["seq", "40"]]);
const env = { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: "t".repeat(64), AGREEMENT_DEDUPE_DO: mockDO() };
const call = async (method, p, body, headers) => {
  const r = await worker.fetch(new Request(ORIGIN + p, { method, headers: { "content-type": "application/json", ...(headers || {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_e) {} return { status: r.status, j, text };
};
const p11 = (dom, keyUrl, role, pubB64, shaC, other) => ({ domain: dom, key_url: keyUrl, public_key_ed25519_b64: pubB64,
  agent_card: `https://${dom}/.well-known/agent-card.json`, agent_card_sha256: sha(dom),
  conduct_record: { sha256: shaC, url: `https://gate.example/record/${shaC}`, subject_domain: other, measured_by_domain: "gate.example" }, role });
const agreementWith = (siteKeyUrl, id) => {
  const ag = { schema: "a2a-agreement-v1.1", agreement_id: id, agreed_at: "2026-11-30T08:00:00Z",
    parties: [p11(D, siteKeyUrl, "payer", TEST1.pubB64, "a".repeat(64), ATT), p11(ATT, ATT_KEY, "payee", OTHER.pubB64, "b".repeat(64), D)],
    terms: { what: "one audit of one estimate", consideration: "money", who_pays_whom: { from: D, to: ATT },
             amount_minor_units: 10000n, minor_unit_scale: 0n, currency: "JPY", disclosure_url: "https://" + ATT + "/pricing" },
    recorder: { domain: "recorder.example", is_a_party: false, fee: { basis: "per_record", amount_minor_units: 0n, currency: "JPY" } },
    record_paid_by: "both", publication: "public",
    establishes: ["that both parties signed these bytes at the stated time", "that each party named the counterparty conduct record by sha256 at that moment"],
    does_not_establish: ["that either party performed", "that this record is a contract", "that money moved", "that the conduct record each side pinned is accurate", "that the terms are lawful or complete"],
    signatures: [] };
  const m = Buffer.from(signingBytes(ag, "a2a-agreement-v1.1"));
  ag.signatures = [{ domain: D, alg: "ed25519", signature: crypto.sign(null, m, TEST1.priv).toString("base64") },
                   { domain: ATT, alg: "ed25519", signature: crypto.sign(null, m, OTHER.priv).toString("base64") }];
  return canonicalUtf8(ag);
};

// ---- 1. G2 and its control through POST /agreement, the daily batch and GET /resume ----
const G2 = agreementWith(OFF, "c8c8c8c8c8c8c8c8c8c8c8c8c8c8c801"), K1 = agreementWith(ON, "c8c8c8c8c8c8c8c8c8c8c8c8c8c8c802");
const G2S = sha(G2), K1S = sha(K1);
const pub = { "cf-connecting-ip": "203.0.113.8" };
let r = await call("POST", "/agreement", { record_canonical: G2 }, pub);
t("1. G2 is still accepted by the intake (the 2026-09-11 decision stands): 201, finding key_url_off_domain, key_urls_checked false",
  r.status === 201 && r.j.report && r.j.report.key_urls_checked === false && (r.j.report.findings || []).some((f) => f.code === "key_url_off_domain"), r.j);
r = await call("POST", "/agreement", { record_canonical: K1 }, pub);
t("1. the control (the site's key_url under the site's /keys/): 201, key_urls_checked true", r.status === 201 && r.j.report && r.j.report.key_urls_checked === true, r.j);
const a = await call("POST", "/agreement/anchor", undefined, { "x-ledger-key": "t".repeat(64) });
const n = a.j && a.j.n;
const entry = n ? JSON.parse(kv.store.get("entry:" + n)) : null;
const listed = entry ? JSON.parse(entry.record_canonical).records.map((x) => x.canonical_sha256) : [];
t("1. both ride the daily batch", a.status === 201 && listed.includes(G2S) && listed.includes(K1S), { status: a.status, listed });
entry.ots_status = "confirmed"; entry.bitcoin_block = 999999; entry.block_time = "2026-12-02T01:00:00Z";
kv.store.set("entry:" + n, JSON.stringify(entry));
const resume = async (ep, extra = "") => call("GET", "/resume?endpoint=" + encodeURIComponent(ep) + extra);
const shas = (j) => ((j && j.agreements) || []).map((x) => x.record_sha256);
const withheld = (j, s) => ((j && j.not_counted) || []).filter((x) => x.record_sha256 === s && x.why === "attribution_withheld");
for (const ep of ["https://" + D + "/", "https://" + D.toUpperCase() + "/", "https://sub." + D + "/mcp", "https://" + ATT + "/"]) {
  r = await resume(ep);
  t("1. " + ep + ": G2 not in agreements[], named attribution_withheld (report_key_urls_checked_not_true, kind agreement)",
    r.status === 200 && !shas(r.j).includes(G2S) && withheld(r.j, G2S).length === 1 && withheld(r.j, G2S)[0].detail === "report_key_urls_checked_not_true" && withheld(r.j, G2S)[0].kind === "agreement", r.j);
  if (ep !== "https://" + ATT + "/") t("1. " + ep + ": the control is listed", shas(r.j).includes(K1S), r.j && r.j.agreements);
}
r = await resume("https://" + D + "/", "&format=md");
t("1. the Markdown Résumé does not list G2 among the agreements and names it as attribution_withheld", r.status === 200 && /attribution_withheld/.test(r.text), r.text.slice(0, 400));
r = await call("GET", "/trust-signal?endpoint=" + encodeURIComponent("https://" + D + "/"));
t("1. /trust-signal (made from the same envelope) answers 200 and does not carry G2 as an agreement", r.status === 200 && !shas(r.j).includes(G2S) && !JSON.stringify((r.j && r.j.agreements) || []).includes(G2S), r.j);

// ---- 2. the stored report's flag, set by hand (the KV is the ledger's own; this is what a bad write would look like) ----
const stored = JSON.parse(kv.store.get("agr:anchored:" + K1S));
for (const [name, v] of [["false", false], ["absent", undefined], ['"true" (a string)', "true"], ["null", null], ["1", 1]]) {
  const s = JSON.parse(JSON.stringify(stored));
  if (v === undefined) delete s.stored.report.key_urls_checked; else s.stored.report.key_urls_checked = v;
  kv.store.set("agr:anchored:" + K1S, JSON.stringify(s));
  r = await resume("https://" + D + "/");
  t("2. key_urls_checked " + name + ": the control is withheld", !shas(r.j).includes(K1S) && withheld(r.j, K1S).length === 1, r.j);
}
{
  const s = JSON.parse(JSON.stringify(stored)); delete s.stored.report;
  kv.store.set("agr:anchored:" + K1S, JSON.stringify(s));
  r = await resume("https://" + D + "/");
  t("2. no report at all: withheld", !shas(r.j).includes(K1S) && withheld(r.j, K1S).length === 1, r.j);
}
kv.store.set("agr:anchored:" + K1S, JSON.stringify(stored));
r = await resume("https://" + D + "/");
t("2. the flag back to true: listed again", shas(r.j).includes(K1S) && withheld(r.j, K1S).length === 0, r.j);
{
  const s = JSON.parse(kv.store.get("agr:anchored:" + G2S)); s.stored.report.key_urls_checked = true;
  kv.store.set("agr:anchored:" + G2S, JSON.stringify(s));
  r = await resume("https://" + D + "/");
  t("2. (the flag is the only thing read) G2 with its stored flag forced to true would be listed", shas(r.j).includes(G2S), r.j);
}

console.log("");
if (fail) { console.log("FAIL " + fail + " of " + (pass + fail) + " (resume_attribution)"); process.exit(1); }
console.log("PASS " + pass + "/" + pass + " (resume_attribution: an agreement is listed only when the verifier found it attributable)");
