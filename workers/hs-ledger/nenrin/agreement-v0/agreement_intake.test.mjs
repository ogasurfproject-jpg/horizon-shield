// RUN_ALL: suite
// agreement_intake.test.mjs
// Drives the agreement intake against the REAL verifier (agreement_verify.mjs),
// the REAL Durable Object class (AgreementDedupeDO) wrapped in an in memory
// atomic state, a mock key server, and a mock clock. Real Ed25519 from fixed
// seeds, so two people running this file reach the same bytes.
//
// The point of each test is named against ops/AGREEMENT_INTAKE_v0_BOUNDARY.md
// and ops/AGREEMENT_INTAKE_v0_DECISIONS.md. Green means the seam holds: keys are
// gathered, an unreachable key is a 503 and not a verdict, only accepted records
// are stored, storage is deduplicated atomically on the canonical_sha256, the
// bytes are served back unchanged, and the report is passed through untouched.
//
// Run: node agreement_intake.test.mjs

import crypto from "node:crypto";
import { canonicalUtf8, parseStrict } from "./agreement_canonical.mjs";
import { verify, signingBytes, VERIFIER_VERSION } from "./agreement_verify.mjs";
import {
  handleAgreementIntake, handleAgreementGet, agreementSelfDescription,
  AgreementDedupeDO, decideDedupe, INTAKE_VERSION, buildAgreementBatch,
} from "./agreement_intake.mjs";
import { keyUrlUnderKeys, PUBLIC_LABEL_KEYS } from "../musubi-v0/admission_intake.mjs";

// ---- tiny runner ---------------------------------------------------------------------------------
let pass = 0, fail = 0;
const t = (name, ok, detail) => {
  if (ok) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + detail : "")); }
};

// ---- fixtures: real Ed25519 from fixed seeds -----------------------------------------------------
function kp(byte) {
  const seed = Buffer.alloc(32, byte);
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const priv = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const pub = crypto.createPublicKey(priv);
  const x = pub.export({ format: "jwk" }).x;
  return { priv, pubB64: Buffer.from(x, "base64url").toString("base64") };
}
const A = kp(0x11), B = kp(0x22);
const URL_A = "https://party-a.example/keys/agreement.json";
const URL_B = "https://party-b.example/keys/agreement.json";
const KEYS = { [URL_A]: A.pubB64, [URL_B]: B.pubB64 };
const RECORDER = "recorder.example";
const NOW = "2099-01-01T00:00:00Z";
const ORIGIN = "https://ledger.horizonshield.dev";
const sha256hex = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

function p11(dom, role, pub, shaC, other) {
  return {
    domain: dom, key_url: `https://${dom}/keys/agreement.json`, public_key_ed25519_b64: pub,
    agent_card: `https://${dom}/.well-known/agent-card.json`,
    agent_card_sha256: crypto.createHash("sha256").update(dom).digest("hex"),
    conduct_record: { sha256: shaC, url: `https://gate.example/record/${shaC}`, subject_domain: other, measured_by_domain: "gate.example" },
    role,
  };
}
// A fully valid, fully signed v1.1 record. Money fields are BigInt so the canonical
// bytes carry integers (a JS number would be written as a float and refused).
function v11Record(overrides) {
  const rec = {
    schema: "a2a-agreement-v1.1",
    agreement_id: "00112233445566778899aabbccddeeff",
    agreed_at: "2026-09-10T00:00:00Z",
    parties: [p11("party-a.example", "payer", A.pubB64, "a".repeat(64), "party-b.example"),
              p11("party-b.example", "payee", B.pubB64, "b".repeat(64), "party-a.example")],
    terms: {
      what: "one audit of one estimate", consideration: "money",
      who_pays_whom: { from: "party-a.example", to: "party-b.example" },
      amount_minor_units: 10000n, minor_unit_scale: 0n, currency: "JPY",
      disclosure_url: "https://party-b.example/pricing",
    },
    recorder: { domain: "recorder.example", is_a_party: false, fee: { basis: "per_record", amount_minor_units: 0n, currency: "JPY" } },
    record_paid_by: "both",
    publication: "public", // record-privacy-v1: both parties consent to publication, inside the signed bytes
    establishes: ["that both parties signed these bytes at the stated time",
                  "that each party named the counterparty conduct record by sha256 at that moment"],
    does_not_establish: ["that either party performed", "that this record is a contract", "that money moved",
                         "that the conduct record each side pinned is accurate", "that the terms are lawful or complete"],
    signatures: [],
  };
  if (overrides) overrides(rec);
  return rec;
}
function signV11(rec) {
  const msg = signingBytes(rec, "a2a-agreement-v1.1");
  rec.signatures = [
    { domain: "party-a.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msg), A.priv).toString("base64") },
    { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msg), B.priv).toString("base64") },
  ];
  return rec;
}
function partyV1(dom, role, shaC) {
  return { domain: dom, key_url: `https://${dom}/keys/agreement.json`, agent_card: `https://${dom}/.well-known/agent-card.json`,
           conduct_record_sha256: shaC, conduct_record_url: `https://gate.example/record/${shaC}`, role };
}
function signV1(rec) {
  const msg = signingBytes(rec, "a2a-agreement-v1");
  rec.signatures = [
    { domain: "party-a.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msg), A.priv).toString("base64"), key_url: URL_A },
    { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msg), B.priv).toString("base64"), key_url: URL_B },
  ];
  return rec;
}
function v1Record() {
  return {
    schema: "a2a-agreement-v1", agreed_at: "2026-09-10T00:00:00Z",
    parties: [partyV1("party-a.example", "payer", "a".repeat(64)), partyV1("party-b.example", "payee", "b".repeat(64))],
    terms: { what: "one audit of one estimate", who_pays_whom: "party-a.example pays party-b.example", amount: 10000n, currency: "JPY", disclosure_url: "https://party-b.example/pricing" },
    record_paid_by: "both", recorder_fee: { basis: "per_record", amount: 0n, currency: "JPY" }, publication: "public",
    establishes: ["that both parties signed these bytes at the stated time"],
    does_not_establish: ["that either party performed", "that this record is a contract", "that money moved or that payment was made",
                         "that the conduct record each side pinned is accurate", "that the terms are lawful or complete"],
    signatures: [],
  };
}

// ---- in memory atomic store, using the REAL DO class ---------------------------------------------
function fakeState() {
  const map = new Map();
  let chain = Promise.resolve();
  return {
    storage: {
      get: async (k) => (map.has(k) ? map.get(k) : undefined),
      put: async (k, v) => { map.set(k, v); },
      delete: async (k) => { map.delete(k); },
    },
    // serialize critical sections, as a real DO does for one id
    blockConcurrencyWhile: (fn) => { const run = chain.then(() => fn()); chain = run.catch(() => {}); return run; },
  };
}
function doBackedStore() {
  const dos = new Map(); // per canonical_sha256 instance, mirroring idFromName("agreement:"+sha)
  const doFor = (sha) => { if (!dos.has(sha)) dos.set(sha, new AgreementDedupeDO(fakeState())); return dos.get(sha); };
  const pending = new Map(); // agr:pending:{sha}  (the anchor queue, eventually consistent in prod)
  const anchored = new Map(); // agr:anchored:{sha} -> { n, stored }
  return {
    _dos: dos, _pending: pending, _anchored: anchored,
    async claimAccepted(sha, payload) {
      const r = await doFor(sha).fetch(new Request("https://d/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sha, payload }) }));
      return await r.json();
    },
    async queueForAnchor(sha, payload) { pending.set(sha, payload); return { ok: true }; },
    async anchorState(sha) { return anchored.has(sha) ? { anchored: true, ledger_entry: anchored.get(sha).n } : null; },
    async getAccepted(sha) {
      const r = await doFor(sha).fetch(new Request("https://d/get", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      const inDo = (await r.json()).stored || null;
      if (inDo) return inDo;
      if (anchored.has(sha)) return anchored.get(sha).stored;
      if (pending.has(sha)) return pending.get(sha);
      return null;
    },
    // simulate the daily batch: move every pending record to anchored under ledger entry n
    simulateAnchor(n) { for (const [sha, payload] of pending) anchored.set(sha, { n, stored: payload }); pending.clear(); },
  };
}

// ---- mock world ----------------------------------------------------------------------------------
const fetchKeyOK = async (u) => (u in KEYS ? { ok: true, key: KEYS[u] } : { ok: false, why: "key_url answered 404" });
const fetchKeyDown = async () => ({ ok: false, why: "key_url unreachable: connection refused" });
const req = (bodyObj) => ({ json: async () => bodyObj });
const deps = (store, extra) => Object.assign({ verify, fetchKey: fetchKeyOK, store, now: () => NOW, recorderDomain: RECORDER, origin: ORIGIN }, extra || {});

// =================================================================================================
(async () => {

  // pure decideDedupe (the DO's whole decision)
  t("decideDedupe: empty slot is not a duplicate", decideDedupe(null, { a: 1 }).duplicate === false);
  t("decideDedupe: occupied slot is a duplicate and returns what was stored",
    decideDedupe({ a: 1 }, { a: 2 }).duplicate === true && decideDedupe({ a: 1 }, { a: 2 }).stored.a === 1);

  // --- accepted (boundary: the happy path) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("accepted: status 201", r.status === 201, "got " + r.status);
    t("accepted: verdict accepted", r.body.verdict === "accepted");
    t("accepted: report.verdict accepted", r.body.report && r.body.report.verdict === "accepted");
    t("accepted: canonical_sha256 is the sha of the submitted bytes", r.body.canonical_sha256 === sha, r.body.canonical_sha256 + " vs " + sha);
    t("accepted: url serves it by sha", r.body.url === ORIGIN + "/agreement/" + sha);
    t("accepted: verifier_version preserved (boundary 2.7)", r.body.verifier_version === VERIFIER_VERSION && r.body.report.verifier_version === VERIFIER_VERSION);
    t("accepted: recompute recipe carries the version and the offline note (decision 4.5)",
      r.body.recompute && r.body.recompute.verifier_version === VERIFIER_VERSION && /offline/.test(r.body.recompute.offline));

    // report unchanged (boundary 2.6): identical to an independent verify() of the same inputs
    const ref = await verify(parseStrict(can), { keys: KEYS, recorderDomain: RECORDER, now: NOW, inputText: can });
    t("accepted: report is passed through byte for byte (boundary 2.6)", JSON.stringify(r.body.report) === JSON.stringify(ref));

    // stored bytes are the received bytes (boundary 3.5), served back unchanged (boundary 2.5)
    const got = await handleAgreementGet(sha, deps(store));
    t("serve by sha: 200", got.status === 200);
    t("serve by sha: bytes are byte identical to what was submitted (boundary 2.5, 3.5)", got.body.record_canonical === can);
    t("serve by sha: sha256 of the served bytes equals canonical_sha256 (a reader can recompute)", sha256hex(got.body.record_canonical) === sha);
  }

  // --- dedupe, sequential (boundary 2.3) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r1 = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    const r2 = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("dedupe: first is 201 created", r1.status === 201);
    t("dedupe: second is 200 with dedup true", r2.status === 200 && r2.body.dedup === true, "got " + r2.status);
    t("dedupe: same canonical_sha256 both times", r1.body.canonical_sha256 === sha && r2.body.canonical_sha256 === sha);
    t("dedupe: exactly one DO instance holds the record", store._dos.size === 1);
  }

  // --- dedupe, concurrent and atomic (boundary 2.3: no read-then-write window) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const N = 8;
    const results = await Promise.all(Array.from({ length: N }, () => handleAgreementIntake(req({ record_canonical: can }), deps(store))));
    const created = results.filter((r) => r.status === 201).length;
    const deduped = results.filter((r) => r.status === 200 && r.body.dedup === true).length;
    t("atomic dedupe: exactly one of " + N + " concurrent submits is created", created === 1, "created=" + created);
    t("atomic dedupe: the other " + (N - 1) + " are deduped", deduped === N - 1, "deduped=" + deduped);
    const stored = await store.getAccepted(sha);
    t("atomic dedupe: exactly one record is stored", stored && stored.canonical_sha256 === sha);
  }

  // --- unreachable key: 503, not a verdict (boundary 2.2, 3.7) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store, { fetchKey: fetchKeyDown }));
    t("unreachable key: status 503", r.status === 503, "got " + r.status);
    t("unreachable key: Retry-After header set", r.headers["retry-after"] === String(30));
    t("unreachable key: reason is key_url_unreachable, stage key_fetch", r.body.reason_code === "key_url_unreachable" && r.body.stage === "key_fetch");
    t("unreachable key: NO verdict was produced", r.body.verdict === undefined && r.body.report === undefined);
    t("unreachable key: nothing was stored", (await store.getAccepted(sha)) === null);
  }

  // --- refused is returned but never published (decision 4.2): one sided ---
  {
    const rec = signV11(v11Record());
    rec.signatures = [rec.signatures[0]]; // drop one signature
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("one sided: status 422 refused", r.status === 422 && r.body.verdict === "refused", "got " + r.status);
    t("one sided: verifier report returned verbatim (boundary 2.6)", r.body.report && r.body.report.refusals.some((x) => x.code === "one_sided"));
    t("one sided: nothing stored, sha not served (decision 4.2)", (await store.getAccepted(sha)) === null);
    const got = await handleAgreementGet(sha, deps(store));
    t("one sided: GET by sha is 404 (not published)", got.status === 404);
  }

  // --- refused: tampered signature (boundary: signatures must cover the bytes) ---
  {
    const rec = signV11(v11Record());
    const bad = Buffer.from(rec.signatures[0].signature, "base64"); bad[0] ^= 1;
    rec.signatures[0].signature = bad.toString("base64");
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("tampered: refused with signatures_disagree", r.status === 422 && r.body.report.refusals.some((x) => x.code === "signatures_disagree"));
    t("tampered: nothing stored (decision 4.2)", (await store.getAccepted(sha)) === null);
  }

  // --- MUST NOT fix a record (boundary 3.6): a fixable defect is refused, not corrected ---
  {
    const rec = signV11(v11Record((r) => { r.agreement_id = "00112233445566778899AABBCCDDEEFF"; })); // uppercase; sign over the bytes as given
    const can = canonicalUtf8(rec);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("must not fix: uppercase agreement_id is refused, not lowercased (boundary 3.6)", r.status === 422 && r.body.report.refusals.some((x) => x.code === "bad_agreement_id"));
    t("must not fix: nothing stored", (await store.getAccepted(r.body.report.canonical_sha256)) === null);
  }

  // --- MUST NOT re-canonicalise (boundary 3.5): a v1 accepted record submitted non canonical ---
  {
    const rec = signV1(v1Record());
    const can = canonicalUtf8(rec);
    const canonicalSha = sha256hex(can);
    const nonCanon = JSON.stringify(parseStrictToPlain(can), null, 2); // valid, same record, not canonical bytes
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: nonCanon }), deps(store));
    t("no re-canon: v1 non canonical input is accepted", r.status === 201 && r.body.verdict === "accepted", "got " + r.status);
    t("no re-canon: report says the input was not canonical", r.body.report.input_is_canonical === false && r.body.report.findings.some((f) => f.code === "not_canonical"));
    t("no re-canon: dedupe key is the canonical_sha256, not the input sha", r.body.canonical_sha256 === canonicalSha && r.body.canonical_sha256 !== sha256hex(nonCanon));
    const got = await handleAgreementGet(canonicalSha, deps(store));
    t("no re-canon: the bytes served are the non canonical bytes received, untouched (boundary 3.5)", got.body.record_canonical === nonCanon);
    t("no re-canon: so sha256(served bytes) is NOT canonical_sha256, and the report shows both", sha256hex(got.body.record_canonical) !== canonicalSha);
  }

  // --- fail closed if the dedupe gate is not bound (boundary 2.3) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const unboundStore = { claimAccepted: async () => ({ unbound: true }), getAccepted: async () => null };
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(unboundStore));
    t("gate unbound: 503, refuses to store on eventually consistent storage", r.status === 503 && r.body.error === "dedupe_gate_unbound");
  }

  // --- rate limit is a spam control, never a fee (decision 4.4) ---
  {
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const capped = async () => ({ ok: false, error: "daily_per_network_cap_reached", cap: 50, scope: "network" });
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store, { rateLimit: capped }));
    t("rate limit: 429 when capped", r.status === 429 && /never lifted by payment/.test(r.body.note));
    t("rate limit: nothing stored when capped", (await store.getAccepted(sha)) === null);
  }

  // --- parse stage refusal: unreadable record is not a verdict, nothing stored (decision 4.2) ---
  {
    const store = doBackedStore();
    const dupKey = '{"schema":"a2a-agreement-v1.1","schema":"x"}'; // duplicate key, refused by parseStrict
    const r = await handleAgreementIntake(req({ record_canonical: dupKey }), deps(store));
    t("parse stage: 422 with a parse reason code and stage parse", r.status === 422 && r.body.stage === "parse" && r.body.reason_code === "duplicate_json_key", JSON.stringify(r.body));
    t("parse stage: no verifier verdict was produced", r.body.verdict === undefined && r.body.report === undefined);
  }

  // --- bad body (transport) ---
  {
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({}), deps(store));
    t("bad body: 400 when record_canonical is missing", r.status === 400);
  }

  // --- batch and anchor the accepted pool (boundary 2.4) ---
  {
    // buildAgreementBatch is deterministic and sorted by canonical_sha256
    const items = [
      { canonical_sha256: "ff".repeat(32), verifier_version: "0.2.0", report: { record_schema: "a2a-agreement-v1.1", verdict: "accepted" } },
      { canonical_sha256: "00".repeat(32), verifier_version: "0.2.0", report: { record_schema: "a2a-agreement-v1", verdict: "accepted" } },
    ];
    const b1 = buildAgreementBatch(items, "2026-09-16T00:30:00Z");
    const b2 = buildAgreementBatch(items.slice().reverse(), "2026-09-16T00:30:00Z");
    t("batch: schema and count", b1.schema === "nenrin-agreement-batch-v1" && b1.count === 2);
    t("batch: sorted by canonical_sha256, order independent", JSON.stringify(b1) === JSON.stringify(b2) && b1.records[0].canonical_sha256 === "00".repeat(32));
    t("batch: carries sha, schema, verdict, version per record", b1.records[0].record_schema === "a2a-agreement-v1" && b1.records[0].verifier_version === "0.2.0" && b1.records[1].verdict === "accepted");
  }
  {
    // accept, confirm queued, simulate the batch, then GET shows anchored + ledger_entry
    const rec = signV11(v11Record());
    const can = canonicalUtf8(rec);
    const sha = sha256hex(can);
    const store = doBackedStore();
    const r = await handleAgreementIntake(req({ record_canonical: can }), deps(store));
    t("anchor queue: accepted record is queued for the batch", r.status === 201 && store._pending.has(sha));
    const g1 = await handleAgreementGet(sha, deps(store));
    t("anchor queue: before the batch, status is pending_anchor, no ledger entry", g1.body.status === "pending_anchor" && g1.body.ledger_entry === null);
    store.simulateAnchor(41);
    const g2 = await handleAgreementGet(sha, deps(store));
    t("anchor: after the batch, status is anchored with its ledger_entry", g2.body.status === "anchored" && g2.body.ledger_entry === 41 && /\/ledger\/41$/.test(g2.body.ledger_url));
    t("anchor: bytes still served byte identical after anchoring (boundary 2.5)", g2.body.record_canonical === can && sha256hex(g2.body.record_canonical) === sha);
    t("anchor: pool emptied after the batch", store._pending.size === 0);
  }

  // --- self description: caps and no-oracle stated openly (decisions 4.4, 4.5) ---
  {
    const d = agreementSelfDescription(ORIGIN);
    t("self desc: states its caps", d.caps && d.caps.daily_global === 500 && d.caps.daily_per_network === 50);
    t("self desc: states it is not an oracle (decision 4.5)", /run the offline verifier yourself/.test(d.no_oracle));
    t("self desc: points at the boundary and the decisions", d.boundary && d.decisions && d.intake_version === INTAKE_VERSION);
  }

  // --- record-privacy-v1 (intake 0.2.0): publication needs both parties' signed consent ---
  {
    const store = doBackedStore();
    const noPub = signV11(v11Record((r) => { delete r.publication; }));
    const canNo = canonicalUtf8(noPub);
    const r = await handleAgreementIntake(req({ record_canonical: canNo }), deps(store));
    t("privacy: fully signed, verifier accepts, but no publication consent: 422 publication_consent_missing", r.status === 422 && r.body.reason_code === "publication_consent_missing" && r.body.report && r.body.report.verdict === "accepted", r.status + " " + r.body.reason_code);
    const g = await handleAgreementGet(sha256hex(canNo), deps(store));
    t("privacy: that record is not stored or served", g.status === 404, "got " + g.status);
    t("privacy: the refusal says how to publish and how to keep it private", /publication/.test(r.body.how_to_publish) && /timestamp/.test(r.body.how_to_keep_private));

    const priv = signV11(v11Record((r) => { r.publication = "private"; }));
    const rp = await handleAgreementIntake(req({ record_canonical: canonicalUtf8(priv) }), deps(store));
    t("privacy: publication \"private\" is refused as publication_not_public, nothing stored", rp.status === 422 && rp.body.reason_code === "publication_not_public" && (await handleAgreementGet(sha256hex(canonicalUtf8(priv)), deps(store))).status === 404);

    const odd = signV11(v11Record((r) => { r.publication = "Public"; }));
    const ro = await handleAgreementIntake(req({ record_canonical: canonicalUtf8(odd) }), deps(store));
    t("privacy: only the exact string \"public\" counts (\"Public\" is refused)", ro.status === 422 && ro.body.reason_code === "publication_not_public");

    // one party adds consent after the other signed: the verifier refuses, so the intake never reaches the policy step
    const a = v11Record((r) => { delete r.publication; });
    const msgA = signingBytes(a, "a2a-agreement-v1.1");
    const b = v11Record();
    const msgB = signingBytes(b, "a2a-agreement-v1.1");
    b.signatures = [
      { domain: "party-a.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msgA), A.priv).toString("base64") },
      { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, Buffer.from(msgB), B.priv).toString("base64") },
    ];
    const r1 = await handleAgreementIntake(req({ record_canonical: canonicalUtf8(b) }), deps(store));
    t("privacy: consent added by one party after the other signed is refused by the verifier and not stored", r1.status === 422 && r1.body.verdict !== "accepted" && (await handleAgreementGet(sha256hex(canonicalUtf8(b)), deps(store))).status === 404, r1.status + " " + r1.body.verdict);

    const ok = signV11(v11Record());
    const r2 = await handleAgreementIntake(req({ record_canonical: canonicalUtf8(ok) }), deps(store));
    t("privacy: with \"publication\": \"public\" signed by both, it is published (201)", r2.status === 201);
    const d = agreementSelfDescription(ORIGIN);
    t("privacy: GET /agreement states the rule and links the policy", /publication/.test(d.publication_requires_both_parties) && /RECORD_PRIVACY_v1/.test(d.privacy_policy));
  }

  // --- intake 0.2.1: a party's key is read at /keys/<one file name> and nowhere else (the rule of admission-intake 0.5.1) ---
  {
    // the attack (2026-11-30): a file a site serves for another reason carries a key whose private half everyone holds
    // (the site serves a test vector with the public test key of RFC 8032, TEST 1). The holder names the site's domain as a
    // party, that file as its key_url, pins the test key (v1.1) and signs. The verifier finds the served key on the party's own
    // domain and calls the signature attributable to that domain; before 0.2.1 the intake stored and anchored the record.
    const seed = Buffer.from("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "hex");   // RFC 8032 7.1 TEST 1, public
    const tPriv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
    const tPub = Buffer.from(crypto.createPublicKey(tPriv).export({ format: "jwk" }).x, "base64url").toString("base64");
    t("0.2.1: the test key is RFC 8032 TEST 1", Buffer.from(tPub, "base64").toString("hex") === "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
    const DOOR = "shield.the-horizons-innovation.com";
    const H = "https://" + DOOR;
    const VEC = H + "/docs/anchored-claim/vectors/inputs/test_witness_key.json";
    const doorV11 = (keyUrl) => {
      const rec = v11Record((r) => {
        r.parties = [Object.assign(p11(DOOR, "payer", tPub, "a".repeat(64), "party-b.example"), { key_url: keyUrl }),
                     p11("party-b.example", "payee", B.pubB64, "b".repeat(64), DOOR)];
        r.terms.who_pays_whom = { from: DOOR, to: "party-b.example" };
      });
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1.1"));
      rec.signatures = [{ domain: DOOR, alg: "ed25519", signature: crypto.sign(null, msg, tPriv).toString("base64") },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64") }];
      return canonicalUtf8(rec);
    };
    const doorV1 = (keyUrl, sigKeyUrl) => {
      const rec = v1Record();
      rec.parties = [Object.assign(partyV1(DOOR, "payer", "a".repeat(64)), { key_url: keyUrl }), partyV1("party-b.example", "payee", "b".repeat(64))];
      rec.terms.who_pays_whom = DOOR + " pays party-b.example";
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1"));
      rec.signatures = [{ domain: DOOR, alg: "ed25519", signature: crypto.sign(null, msg, tPriv).toString("base64"), key_url: sigKeyUrl === undefined ? keyUrl : sigKeyUrl },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64"), key_url: URL_B }];
      return canonicalUtf8(rec);
    };
    // a key server that serves the test key wherever it is asked to, and counts what was fetched
    const serving = (u) => {
      const fetched = [];
      const keys = { [u]: tPub, [URL_B]: B.pubB64, [URL_A]: A.pubB64 };
      return { fetched, fetchKey: async (x) => { fetched.push(x); return x in keys ? { ok: true, key: keys[x] } : { ok: false, why: "key_url answered 404" }; } };
    };
    const file = async (can, u) => {
      const s = doBackedStore(), k = serving(u);
      const r = await handleAgreementIntake(req({ record_canonical: can }), deps(s, { fetchKey: k.fetchKey }));
      return { r, fetched: k.fetched, stored: s._dos.size + s._pending.size };
    };

    // the record is otherwise good: the verifier alone, handed the key the site serves, accepts it and claims attribution
    const can11 = doorV11(VEC);
    const ref = await verify(parseStrict(can11), { keys: { [VEC]: tPub, [URL_B]: B.pubB64 }, recorderDomain: RECORDER, now: NOW, inputText: can11 });
    t("0.2.1: v1.1 the attack record verifies on its own, attributable to the site's domain (the hole the rule closes)",
      ref.verdict === "accepted" && ref.key_urls_checked === true, ref.verdict + " " + JSON.stringify(ref.refusals));
    let x = await file(can11, VEC);
    t("0.2.1: v1.1 the site's domain as a party, its key_url a file outside /keys/, the test key: 422 key_url_not_under_keys",
      x.r.status === 422 && x.r.body.reason_code === "key_url_not_under_keys" && x.r.body.status === "refused" && x.r.body.key_urls.length === 1 && x.r.body.key_urls[0] === VEC, JSON.stringify(x.r.body).slice(0, 300));
    t("0.2.1: v1.1 nothing was fetched, no verifier verdict, nothing stored or queued",
      x.fetched.length === 0 && x.r.body.verdict === undefined && x.r.body.report === undefined && x.stored === 0, JSON.stringify(x.fetched));
    t("0.2.1: the refusal says where a key is read", /\/keys\/<one file name>/.test(x.r.body.why) && x.r.body.stage === "key_place");

    const can1 = doorV1(VEC);
    const ref1 = await verify(parseStrict(can1), { keys: { [VEC]: tPub, [URL_B]: B.pubB64 }, recorderDomain: RECORDER, now: NOW, inputText: can1 });
    t("0.2.1: v1 the attack record verifies on its own (the key served on the party's domain)", ref1.verdict === "accepted", ref1.verdict + " " + JSON.stringify(ref1.refusals));
    x = await file(can1, VEC);
    t("0.2.1: v1 the same attack: 422 key_url_not_under_keys, nothing fetched, nothing stored",
      x.r.status === 422 && x.r.body.reason_code === "key_url_not_under_keys" && x.fetched.length === 0 && x.stored === 0, JSON.stringify(x.r.body).slice(0, 300));
    x = await file(doorV1(H + "/keys/second.json", VEC), VEC);
    t("0.2.1: v1 a signature's key_url outside /keys/ (the party's under it): refused the same way, nothing fetched",
      x.r.status === 422 && x.r.body.reason_code === "key_url_not_under_keys" && x.r.body.key_urls.join() === VEC && x.fetched.length === 0 && x.stored === 0, JSON.stringify(x.r.body).slice(0, 300));

    // the control: the same signer and record with the key under /keys/ of the same domain is stored, as before (the rule is
    // about the place, not the key; who may put a key under /keys/ is the site's business)
    const K2 = H + "/keys/second.json";
    x = await file(doorV11(K2), K2);
    t("0.2.1: v1.1 the same record with its key at /keys/second.json: 201, both keys fetched",
      x.r.status === 201 && x.fetched.length === 2 && x.fetched.includes(K2) && x.fetched.includes(URL_B), x.r.status + " " + JSON.stringify(x.r.body).slice(0, 300));
    x = await file(doorV1(K2), K2);
    t("0.2.1: v1 the same record with its key at /keys/second.json: 201, both keys fetched",
      x.r.status === 201 && x.fetched.length === 2 && x.fetched.includes(K2) && x.fetched.includes(URL_B), x.r.status + " " + JSON.stringify(x.r.body).slice(0, 300));
    x = await file(canonicalUtf8(signV11(v11Record())), "https://unused.example/keys/x.json");
    t("0.2.1: v1.1 the usual record (party-a.example and party-b.example, /keys/agreement.json): 201 as before", x.r.status === 201 && x.fetched.length === 2);
    x = await file(canonicalUtf8(signV1(v1Record())), "https://unused.example/keys/x.json");
    t("0.2.1: v1 the usual record: 201 as before", x.r.status === 201 && x.fetched.length === 2);

    // every other way to name a file outside /keys/, or to make the fetched URL another than the one read (the admission list)
    const bad = ["/keys/../docs/anchored-claim/vectors/inputs/test_witness_key.json", "/keys/a/b.json", "/keys/", "/keys", "/keys/a.json?x=1", "/keys/a.json#f",
      "/keys/%2e%2e/k.json", "/keys/a%2Fb.json", "/keys//a.json", "/keys/.a.json", "/keys/a..json", "/keys/..", "/Keys/a.json", "/KEYS/a.json", "/.well-known/a.json",
      "/k.json", "/keys/a.json\n", "/keys/a.json ", "/keys/a b.json", "/keys/a.json/", "/keys/a\\b.json", "/keys/\u30ad\u30fc.json", "/keys/" + "a".repeat(129), "/docs/keys/a.json", "//keys/a.json",
      "/docs/anchored-claim/vectors/inputs/E256_record_signature.json"];
    let r11 = 0, r1 = 0, fetchedAny = 0, storedAny = 0;
    for (const p of bad) {
      for (const [v, can] of [["v1.1", doorV11(H + p)], ["v1", doorV1(H + p)]]) {
        const y = await file(can, H + p);
        const ok = y.r.status === 422 && y.r.body.reason_code === "key_url_not_under_keys";
        if (ok) { if (v === "v1.1") r11++; else r1++; } else console.log("     not refused (" + v + "): " + JSON.stringify(p) + " " + y.r.status + " " + JSON.stringify(y.r.body).slice(0, 160));
        fetchedAny += y.fetched.length; storedAny += y.stored;
      }
    }
    t("0.2.1: " + bad.length + " other shapes of key_url, v1.1 and v1: all refused, none fetched, none stored",
      r11 === bad.length && r1 === bad.length && fetchedAny === 0 && storedAny === 0, JSON.stringify({ r11, r1, fetchedAny, storedAny }));
    t("0.2.1: the refusal is keyUrlUnderKeys's judgment (the admission function, imported): every shape above is outside, /keys/second.json is inside",
      bad.every((p) => !keyUrlUnderKeys(H + p)) && keyUrlUnderKeys(K2) && keyUrlUnderKeys(URL_A) && keyUrlUnderKeys(URL_B));
    x = await file(doorV11("HTTPS://" + DOOR + "/keys/second.json"), "HTTPS://" + DOOR + "/keys/second.json");
    t("0.2.1: an upper case scheme (which the fetcher would take) is refused, not fetched", x.r.status === 422 && x.r.body.reason_code === "key_url_not_under_keys" && x.fetched.length === 0);
    x = await file(doorV11("http://" + DOOR + "/docs/anchored-claim/vectors/inputs/test_witness_key.json"), "http://" + DOOR + "/x");
    t("0.2.1: a key_url that is not https is not fetched (only the other party's /keys/ one is) and the verifier refuses it, as before (bad_key_url)",
      x.r.status === 422 && x.fetched.join() === URL_B && x.r.body.report && x.r.body.report.refusals.some((f) => f.code === "bad_key_url"), x.r.status + " " + JSON.stringify(x.fetched) + " " + JSON.stringify(x.r.body.report && x.r.body.report.refusals));

    // what the rule does not change: under v1.1 a key_url on another host is the verifier's finding, as since 2026-09-11
    const OFF = "https://elsewhere.example/keys/a.json";
    x = await file(doorV11(OFF), OFF);
    t("0.2.1: v1.1 a key_url under /keys/ of another host: 201 as before, with the finding key_url_off_domain and attribution withheld",
      x.r.status === 201 && x.r.body.report.findings.some((f) => f.code === "key_url_off_domain") && x.r.body.report.key_urls_checked === false, x.r.status + " " + JSON.stringify(x.r.body).slice(0, 300));
    x = await file(doorV1(OFF), OFF);
    t("0.2.1: v1 a key_url under /keys/ of another host: refused by the verifier as before (bad_key_url)",
      x.r.status === 422 && x.r.body.report && x.r.body.report.refusals.some((f) => f.code === "bad_key_url"), x.r.status + " " + JSON.stringify(x.r.body).slice(0, 300));

    // the shape of the host (admission-intake 0.5.2's hostShapeOk): a party named with a trailing dot, an empty label, a
    // hyphen at a label's end, or as an IP address in any spelling, is refused before anything is fetched
    const asV11 = (dom, keyUrl) => {
      const rec = v11Record((r) => {
        r.parties = [Object.assign(p11(dom, "payer", tPub, "a".repeat(64), "party-b.example"), { key_url: keyUrl }),
                     p11("party-b.example", "payee", B.pubB64, "b".repeat(64), dom)];
        r.terms.who_pays_whom = { from: dom, to: "party-b.example" };
      });
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1.1"));
      rec.signatures = [{ domain: dom, alg: "ed25519", signature: crypto.sign(null, msg, tPriv).toString("base64") },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64") }];
      return canonicalUtf8(rec);
    };
    const asV1 = (dom, keyUrl) => {
      const rec = v1Record();
      rec.parties = [Object.assign(partyV1(dom, "payer", "a".repeat(64)), { key_url: keyUrl }), partyV1("party-b.example", "payee", "b".repeat(64))];
      rec.terms.who_pays_whom = dom + " pays party-b.example";
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1"));
      rec.signatures = [{ domain: dom, alg: "ed25519", signature: crypto.sign(null, msg, tPriv).toString("base64"), key_url: keyUrl },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64"), key_url: URL_B }];
      return canonicalUtf8(rec);
    };
    const badHosts = [DOOR + ".", "." + DOOR, "shield..the-horizons-innovation.com", "-shield.the-horizons-innovation.com", "shield.the-horizons-innovation-.com",
      "185.199.108.153", "3116067993", "0xb9c76c99", "0271.0307.0154.0231", "185.199.27801", "127.1", "a.0x1f", "localhost"];
    let hb = 0, hf = 0, hs = 0;
    for (const h of badHosts) {
      for (const can of [asV11(h, "https://" + h + "/keys/x.json"), asV1(h, "https://" + h + "/keys/x.json")]) {
        const y = await file(can, "https://" + h + "/keys/x.json");
        if (y.r.status === 422 && y.r.body.reason_code === "host_malformed") hb++; else console.log("     not refused: " + JSON.stringify(h) + " " + y.r.status + " " + JSON.stringify(y.r.body).slice(0, 160));
        hf += y.fetched.length; hs += y.stored;
      }
    }
    t("0.2.1: " + badHosts.length + " host spellings named as a party and as its key_url's host, v1.1 and v1: all host_malformed, none fetched, none stored",
      hb === badHosts.length * 2 && hf === 0 && hs === 0, JSON.stringify({ hb, hf, hs }));
    x = await file(asV11(DOOR, "https://127.1/keys/x.json"), "https://127.1/keys/x.json");
    t("0.2.1: a party of the right shape whose key_url's host is an IP spelling: host_malformed, nothing fetched", x.r.status === 422 && x.r.body.reason_code === "host_malformed" && x.fetched.length === 0, JSON.stringify(x.r.body).slice(0, 200));
    x = await file(asV11("Shield.The-Horizons-Innovation.com", "https://Shield.The-Horizons-Innovation.com/keys/second.json"), "https://Shield.The-Horizons-Innovation.com/keys/second.json");
    t("0.2.1: upper case letters are a host name's letters: not refused by the shape (the verifier decides the rest)", x.r.body.reason_code !== "host_malformed" && x.fetched.length > 0, x.r.status + " " + JSON.stringify(x.r.body).slice(0, 200));

    const d = agreementSelfDescription(ORIGIN);
    t("0.2.1: GET /agreement says the rule (key_url and domain)", /key_url_not_under_keys/.test(d.key_url) && /\/keys\/<one file name>/.test(d.key_url)
      && /host_malformed/.test(d.domain) && /IP address/.test(d.domain));

    // --- intake 0.2.2 (2026-12-03): keys made from public labels speak for no one (the rule of admission-intake 0.5.2) ---
    // Two keys under the site's /keys/ are made from public labels on purpose (the SEKI door's check contract):
    // seki-check-agent.json and seki-check-principal.json, private half sha256 of the label. Under 0.2.1 a record naming
    // the site as a party with one of them passed the place rule, the verifier found the key on the party's own domain
    // (key_urls_checked true), and the Résumé listed the record as the site's agreement. Anyone could have made it.
    const labelPair = (label) => {
      const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), crypto.createHash("sha256").update(label, "utf8").digest()]), format: "der", type: "pkcs8" });
      return { priv, pub: Buffer.from(crypto.createPublicKey(priv).export({ format: "jwk" }).x, "base64url").toString("base64") };
    };
    const LA = labelPair("seki-check-v0:agent");
    t("0.2.2: the key the label seki-check-v0:agent makes is the one PUBLIC_LABEL_KEYS lists", PUBLIC_LABEL_KEYS[LA.pub] === "seki-check-v0:agent");
    const LABEL_URL = H + "/keys/seki-check-agent.json", MIRROR = H + "/keys/mirror.json";
    const labelV11 = (keyUrl, pair) => {
      const rec = v11Record((r) => {
        r.parties = [Object.assign(p11(DOOR, "payer", pair.pub, "a".repeat(64), "party-b.example"), { key_url: keyUrl }),
                     p11("party-b.example", "payee", B.pubB64, "b".repeat(64), DOOR)];
        r.terms.who_pays_whom = { from: DOOR, to: "party-b.example" };
      });
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1.1"));
      rec.signatures = [{ domain: DOOR, alg: "ed25519", signature: crypto.sign(null, msg, pair.priv).toString("base64") },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64") }];
      return canonicalUtf8(rec);
    };
    const labelV1 = (keyUrl, pair, sigKeyUrl) => {
      const rec = v1Record();
      rec.parties = [Object.assign(partyV1(DOOR, "payer", "a".repeat(64)), { key_url: keyUrl }), partyV1("party-b.example", "payee", "b".repeat(64))];
      rec.terms.who_pays_whom = DOOR + " pays party-b.example";
      const msg = Buffer.from(signingBytes(rec, "a2a-agreement-v1"));
      rec.signatures = [{ domain: DOOR, alg: "ed25519", signature: crypto.sign(null, msg, pair.priv).toString("base64"), key_url: sigKeyUrl === undefined ? keyUrl : sigKeyUrl },
                        { domain: "party-b.example", alg: "ed25519", signature: crypto.sign(null, msg, B.priv).toString("base64"), key_url: URL_B }];
      return canonicalUtf8(rec);
    };
    // a key server: the label key at the label file and at the mirror, the RFC test key at /keys/second.json
    const fileL = async (can) => {
      const s = doBackedStore(), fetched = [];
      const keys = { [LABEL_URL]: LA.pub, [MIRROR]: LA.pub, [K2]: tPub, [URL_B]: B.pubB64, [URL_A]: A.pubB64 };
      const r = await handleAgreementIntake(req({ record_canonical: can }), deps(s, { fetchKey: async (u) => { fetched.push(u); return u in keys ? { ok: true, key: keys[u] } : { ok: false, why: "key_url answered 404" }; } }));
      return { r, fetched, stored: s._dos.size + s._pending.size };
    };
    const refusedPL = (x, stage) => x.r.status === 422 && x.r.body.reason_code === "key_made_from_public_label" && x.r.body.status === "refused" && x.r.body.stage === stage
      && x.r.body.report === undefined && x.r.body.verdict === undefined && x.stored === 0;

    const canL = labelV11(LABEL_URL, LA);
    const refL = await verify(parseStrict(canL), { keys: { [LABEL_URL]: LA.pub, [URL_B]: B.pubB64 }, recorderDomain: RECORDER, now: NOW, inputText: canL });
    t("0.2.2: v1.1 signed with the label key served at the site's /keys/seki-check-agent.json verifies on its own, attributable to the site (the hole)",
      refL.verdict === "accepted" && refL.key_urls_checked === true, refL.verdict + " " + JSON.stringify(refL.refusals));
    let y = await fileL(canL);
    t("0.2.2: v1.1 that record: 422 key_made_from_public_label before anything is fetched, no verdict, nothing stored", refusedPL(y, "key_place") && y.fetched.length === 0, JSON.stringify(y.r.body).slice(0, 300));
    t("0.2.2: the refusal names the two keys and why they speak for no one", /seki-check-v0:agent/.test(y.r.body.why) && /seki-check-v0:principal/.test(y.r.body.why) && /anyone can sign/.test(y.r.body.why));
    y = await fileL(labelV11(MIRROR, LA));
    t("0.2.2: v1.1 the label key pinned, served under another file name: refused by the pinned key, before anything is fetched", refusedPL(y, "key_place") && y.fetched.length === 0, JSON.stringify(y.r.body).slice(0, 300));
    y = await fileL(labelV1(LABEL_URL, LA));
    t("0.2.2: v1 (no key pinned) its key_url the label file: refused by the file name, before anything is fetched", refusedPL(y, "key_place") && y.fetched.length === 0, JSON.stringify(y.r.body).slice(0, 300));
    y = await fileL(labelV1(MIRROR, LA));
    t("0.2.2: v1 its key_url another file that serves the label key: refused after the fetch, before the verifier runs", refusedPL(y, "key_check") && y.fetched.includes(MIRROR), JSON.stringify(y.r.body).slice(0, 300));
    y = await fileL(labelV1(K2, labelPair("selftest-v0:other"), LABEL_URL));
    t("0.2.2: v1 a signature's key_url the label file (the party's another): refused before anything is fetched", refusedPL(y, "key_place") && y.fetched.length === 0, JSON.stringify(y.r.body).slice(0, 300));
    y = await fileL(labelV11(K2, { priv: tPriv, pub: tPub }));
    t("0.2.2: the control, a key not made from a listed label at /keys/second.json: not refused by this rule (201)", y.r.status === 201, y.r.status + " " + JSON.stringify(y.r.body).slice(0, 200));
    const d2 = agreementSelfDescription(ORIGIN);
    t("0.2.2: GET /agreement says the rule and the version", INTAKE_VERSION === "0.2.2" && d2.intake_version === "0.2.2" && /key_made_from_public_label/.test(d2.public_label_keys)
      && Object.keys(PUBLIC_LABEL_KEYS).every((k) => d2.public_label_keys.includes(k)));
  }

  console.log("");
  console.log(fail ? `agreement_intake: ${fail} FAILURES (${pass} passed)` : `agreement_intake: ALL PASS (${pass})`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// parse the canonical text to a plain (JSON.stringify-able) object, so the test can
// re-serialize it non canonically. Uses the host's JSON, which is fine here because
// the v1 fixture holds no integer past 2^53.
function parseStrictToPlain(text) { return JSON.parse(text); }
