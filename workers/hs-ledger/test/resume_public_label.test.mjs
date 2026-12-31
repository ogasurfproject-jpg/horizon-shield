// test/resume_public_label.test.mjs (2026-12-03)
// Keys made from public labels speak for no one. Two keys under this project's /keys/ are made that way on purpose, for
// the SEKI door's check contract (seki-check-agent.json and seki-check-principal.json: sha256 of a public label is the
// private half, so anyone can sign with them). The Résumé listed that check contract (contract_sha256 d8f28e81) in
// agreements[] of shield.the-horizons-innovation.com and the-horizons-innovation.com, and a contract or an agreement
// signed with the same keys and a new nonce would have been listed beside it: anyone could add a line to the site's
// Résumé in the site's name. Now a row of either source and either kind that rests on one of those keys is named in
// not_counted as attribution_withheld, detail key_made_from_public_label. On the LIVE worker (src/worker.js) with mock
// KVs and a mock AGREEMENT_INTAKE binding. No network. Nothing here is a private key of anyone: the label keys are
// public by design and the others are made from labels written here.
//
// Run: node test/resume_public_label.test.mjs
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./load.mjs";
import { canonicalUtf8, parseStrict } from "../nenrin/agreement-v0/agreement_canonical.mjs";
import { PUBLIC_LABEL_KEYS, PUBLIC_LABEL_KEY_FILES, namesPublicLabelKey } from "../nenrin/musubi-v0/admission_intake.mjs";
import { restsOnPublicLabelKey, DETAIL_PUBLIC_LABEL } from "../nenrin/resume-v1/attribution.mjs";

const RealDate = Date;
const FIXED = RealDate.parse("2026-12-03T03:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(FIXED); }
  static now() { return FIXED; }
};

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIGIN = "https://ledger.horizonshield.dev", INTAKE = "https://agreement.horizonshield.dev";
const worker = await loadWorker("src/worker.js");
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; console.log("ok   " + name); } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 700) : "")); } };

const S = "shield.the-horizons-innovation.com", T = "the-horizons-innovation.com";
const KA = "lYSMUTTSJ68wliA8NolFMXvnkgJ3UBAR4MbLgdIHfNU=", KP = "V6J3TFKzUy0lNoh3DgWxoYF4+UqmMR2c23swnv6ICKs=";

// ---------- 0. the lists and the check ----------
t("0. PUBLIC_LABEL_KEYS: the two keys of the check contract and the two of the open store's, by their labels", PUBLIC_LABEL_KEYS[KA] === "seki-check-v0:agent" && PUBLIC_LABEL_KEYS[KP] === "seki-check-v0:principal" && Object.values(PUBLIC_LABEL_KEYS).sort().join() === "seki-check-v0:agent,seki-check-v0:principal,seki-open-v0:agent,seki-open-v0:principal");
{
  const names = Object.keys(PUBLIC_LABEL_KEY_FILES);
  const served = names.map((n) => { try { return JSON.parse(readFileSync(resolve(HERE, "../../../keys/" + n), "utf8")).public_key_ed25519_b64; } catch { return null; } });
  t("0. PUBLIC_LABEL_KEY_FILES: each name is a file under keys/ that serves the key listed for it, and each key is in PUBLIC_LABEL_KEYS",
    names.length === 4 && names.every((n, i) => served[i] === PUBLIC_LABEL_KEY_FILES[n] && Object.hasOwn(PUBLIC_LABEL_KEYS, PUBLIC_LABEL_KEY_FILES[n])), { names, served });
}
const P = (o) => ({ schema: "a2a-agreement-v1", parties: [o, { domain: "b.example", key_url: "https://b.example/keys/agreement.json" }] });
const U = (path) => P({ domain: S, key_url: "https://" + S + path });
const yes = [
  ["a party pinning the agent key", { schema: "a2a-contract-v0", parties: [{ domain: S, key_url: "https://" + S + "/keys/x.json", public_key_ed25519_b64: KA }] }],
  ["a party pinning the principal key (another file name)", { parties: [{ domain: T, key_url: "https://" + S + "/keys/seki-principal.json", public_key_ed25519_b64: KP }] }],
  ["a key_url naming the label file", U("/keys/seki-check-agent.json")],
  ["the principal's file", U("/keys/seki-check-principal.json")],
  ["two slashes", U("/keys//seki-check-agent.json")],
  ["a dot segment", U("/keys/./seki-check-agent.json")],
  ["a percent escape", U("/keys/seki%2Dcheck-agent.json")],
  ["an escaped dot segment", U("/keys/%2e/seki-check-agent.json")],
  ["a parent segment", U("/docs/../keys/seki-check-agent.json")],
  ["upper case", U("/keys/SEKI-CHECK-AGENT.JSON")],
  ["a query", U("/keys/seki-check-agent.json?x=1")],
  ["a fragment", U("/keys/seki-check-agent.json#k")],
  ["the same file name in another directory", U("/mirror/keys/seki-check-agent.json")],
  ["another host serving the same file name", P({ domain: "x.example", key_url: "https://x.example/keys/seki-check-agent.json" })],
  ["a signature's key_url", { parties: [{ domain: S, key_url: "https://" + S + "/keys/seki-agent.json" }], signatures: [{ domain: S, key_url: "https://" + S + "/keys/seki-check-agent.json" }] }],
];
const no = [
  ["the SEKI door's own keys", { parties: [{ domain: S, key_url: "https://" + S + "/keys/seki-agent.json" }, { domain: T, key_url: "https://" + S + "/keys/seki-principal.json" }] }],
  ["a pinned key that is not a label key", { parties: [{ domain: S, key_url: "https://" + S + "/keys/x.json", public_key_ed25519_b64: Buffer.alloc(32, 7).toString("base64") }] }],
  ["a file name that only contains the label file's name", U("/keys/seki-check-agent.json.bak")],
  ["the name as a directory", U("/keys/seki-check-agent.json/x.json")],
  ["no parties", { schema: "a2a-agreement-v1" }],
  ["parties not an array", { parties: { domain: S, key_url: "https://" + S + "/keys/seki-check-agent.json" } }],
  ["a key_url that is not a URL (not fetchable, the verifier refuses it)", { parties: [{ domain: S, key_url: "seki-check-agent.json" }] }],
  ["null", null], ["an array", [{ public_key_ed25519_b64: KA }]], ["a string", KA],
];
t("0. namesPublicLabelKey: true for " + yes.length + " ways a record rests on a label key", yes.every(([, r]) => namesPublicLabelKey(r) === true), yes.filter(([, r]) => !namesPublicLabelKey(r)).map(([n]) => n));
t("0. namesPublicLabelKey: false for " + no.length + " records that do not", no.every(([, r]) => namesPublicLabelKey(r) === false), no.filter(([, r]) => namesPublicLabelKey(r)).map(([n]) => n));
t("0. the Résumé reads it through restsOnPublicLabelKey, and names it key_made_from_public_label", yes.every(([, r]) => restsOnPublicLabelKey(r)) && DETAIL_PUBLIC_LABEL === "key_made_from_public_label");

// ---------- the records ----------
const csha = (text) => { const r = parseStrict(text); const b = {}; for (const k of Object.keys(r)) if (k !== "signatures") b[k] = r[k]; return sha("a2a-contract-v0\n" + canonicalUtf8(b)); };
const CHECK = readFileSync(resolve(HERE, "../nenrin/seki-heartbeat/check-contract.json"), "utf8");
const RUN3 = readFileSync(resolve(HERE, "../nenrin/musubi-v0/run0003/contract.json"), "utf8");
const D8 = "d8f28e81288f45d2fcc07f00532f19b67aeeb9b2873ee5a496cc88adb8e50580", E1 = "e1fa47a049a94fd725efafa0a1d603e51a16158c58d2638d4c9052c1329109c8";
t("1. the check contract's contract_sha256 is d8f28e81 (the row in the site's Résumé) and run0003's is e1fa47a0", csha(CHECK) === D8 && csha(RUN3) === E1, [csha(CHECK), csha(RUN3)]);
t("1. the check contract rests on the two label keys; run0003 does not", namesPublicLabelKey(parseStrict(CHECK)) && !namesPublicLabelKey(parseStrict(RUN3)));
// a contract anyone could make: run0003's terms, a new id, the site's two parties holding the two label keys at their files
const FORGED = (() => { const r = JSON.parse(RUN3); r.contract_id = "anyone-can-sign-this";
  r.parties = r.parties.map((p, i) => ({ ...p, public_key_ed25519_b64: i ? KA : KP, key_url: "https://" + S + "/keys/" + (i ? "seki-check-agent.json" : "seki-check-principal.json") }));
  return JSON.stringify(r, null, 1); })();
const FS = csha(FORGED);
const contractRec = (text, s) => ({ text, sha: s, kind: "contract", parties: parseStrict(text).parties.map((p) => p.domain) });
// intake agreements: a v1 (no key pinned) whose site party names the label file, spelled plainly and with an escape, and a control
const agr = (id, keyUrl) => { const rec = { schema: "a2a-agreement-v1", agreement_id: id, parties: [{ role: "principal", domain: S, key_url: keyUrl }, { role: "contractor", domain: "partner.example", key_url: "https://partner.example/keys/agreement.json" }], publication: "public" };
  const text = canonicalUtf8(rec); return { text, sha: sha(text), kind: "agreement", parties: [S, "partner.example"] }; };
const AV1 = agr("label-v1", "https://" + S + "/keys/seki-check-agent.json"), AV1E = agr("label-v1-escaped", "https://" + S + "/keys/seki%2Dcheck-agent.json");
const ACTL = agr("control", "https://" + S + "/keys/agreement.json");
const recs = [contractRec(CHECK, D8), contractRec(RUN3, E1), contractRec(FORGED, FS), AV1, AV1E, ACTL];
const row = (r) => ({ sha: r.sha, kind: r.kind, schema: r.kind === "contract" ? "a2a-contract-v0" : "a2a-agreement-v1", parties: r.parties,
  bytes_url: INTAKE + "/" + r.kind + "/" + r.sha, ...(r.kind === "contract" ? { musubi_version: "0.4.0", contract_sha256: r.sha } : { verifier_version: "x" }) });
function ibatch(n, records) {
  const kinds = {}; for (const r of records) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
  const b = { schema: "nenrin-agreement-batch-v1", anchored_at: "2026-12-02T00:45:00Z", count: records.length, kinds, records: [...records].sort((a, c) => (a.sha < c.sha ? -1 : 1)),
    intake_version: "0.4.0", musubi_version: "0.4.0", verifier_sha256: "0".repeat(64), note: "NENRIN batch" };
  const rc = JSON.stringify(b);
  return { n, work: "NENRIN agreement batch (" + records.length + ")", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ots_status: "confirmed", bitcoin_block: 976000 + n, block_time: "2026-12-02T01:00:00Z" };
}
// a ledger pool agreement (v1.1, the verifier's stored report says key_urls_checked true), the site's party pinning `key`
function lagreement(id, key) {
  const rec = { schema: "a2a-agreement-v1.1", agreement_id: id, parties: [{ role: "principal", domain: S, key_url: "https://" + S + "/keys/" + (key === KA ? "seki-check-agent.json" : "agreement.json"), public_key_ed25519_b64: key },
    { role: "contractor", domain: "partner.example", key_url: "https://partner.example/keys/agreement.json", public_key_ed25519_b64: Buffer.alloc(32, 3).toString("base64") }], publication: "public" };
  const rc = canonicalUtf8(rec);
  return { canonical_sha256: sha(rc), record_canonical: rc, report: { record_schema: "a2a-agreement-v1.1", verdict: "accepted", key_urls_checked: true } };
}
function lbatch(n, items) {
  const b = { schema: "nenrin-agreement-batch-v1", anchored_at: "2026-12-01T00:30:00Z", count: items.length,
    records: items.map((s) => ({ canonical_sha256: s.canonical_sha256, record_schema: s.report.record_schema, verdict: "accepted", verifier_version: "x" })) };
  const rc = JSON.stringify(b);
  return { n, work: "NENRIN agreement batch", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ots_status: "confirmed", bitcoin_block: 975900 + n, block_time: "2026-12-01T01:00:00Z" };
}
const LPL = lagreement("pool-label", KA), LOK = lagreement("pool-control", Buffer.alloc(32, 5).toString("base64"));

// ---------- the mocks ----------
const store = new Map();
for (const r of recs) { const pfx = r.kind === "contract" ? "ctr:" : "agr:"; store.set(pfx + "bytes:" + r.sha, r.text); store.set(pfx + "meta:" + r.sha, JSON.stringify({ verdict: "accepted", parties: r.parties })); }
function ledgerKV() {
  const put = new Map([["seq", "702"]]);
  const e1 = ibatch(700, recs.map(row)), e2 = lbatch(702, [LPL, LOK]);
  put.set("entry:700", JSON.stringify(e1)); put.set("entry:702", JSON.stringify(e2));
  for (const s of [LPL, LOK]) put.set("agr:anchored:" + s.canonical_sha256, JSON.stringify({ n: 702, stored: s }));
  return { get: async (k) => (Array.isArray(k) ? new Map(k.map((x) => [x, put.has(x) ? put.get(x) : null])) : (put.has(k) ? put.get(k) : null)), put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
}
const binding = () => ({ fetch: async (req) => {
  const m = new URL(req.url).pathname.match(/^\/(contract|agreement)\/([0-9a-f]{64})$/);
  const pfx = m && (m[1] === "contract" ? "ctr:" : "agr:");
  const b = m && store.get(pfx + "bytes:" + m[2]);
  return b ? new Response(b, { status: 200 }) : new Response("{}", { status: 404 });
} });
const intakeKV = () => ({ get: async (k) => (Array.isArray(k) ? new Map(k.map((x) => [x, store.has(x) ? store.get(x) : null])) : (store.has(k) ? store.get(k) : null)), put: async () => { throw new Error("no write"); } });
async function resume(env, ep) {
  const r = await worker.fetch(new Request(ORIGIN + "/resume?endpoint=" + encodeURIComponent(ep)), env, { waitUntil: () => {} });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_e) {}
  return { status: r.status, j, text };
}
const listed = (j) => ((j && j.agreements) || []).map((x) => x.record_sha256);
const why = (j, s) => ((j && j.not_counted) || []).filter((x) => x.record_sha256 === s).map((x) => x.why + "/" + (x.detail || "") + "/" + (x.kind || ""));

// ---------- 1 and 2. the Résumé ----------
for (const ep of ["https://" + S + "/", "https://" + T + "/"]) {
  const viaB = await resume({ LEDGER: ledgerKV(), AGREEMENT_INTAKE: binding() }, ep);
  const viaK = await resume({ LEDGER: ledgerKV(), INTAKE_KV: intakeKV(), AGREEMENT_INTAKE: binding() }, ep);
  const j = viaK.j;
  t("1. " + ep + ": the same answer through the binding and from INTAKE_KV", viaB.status === 200 && viaK.status === 200 && viaB.text === viaK.text);
  t("1. " + ep + ": the check contract d8f28e81 is not in agreements[]: attribution_withheld, key_made_from_public_label, kind contract",
    !listed(j).includes(D8) && why(j, D8).join() === "attribution_withheld/key_made_from_public_label/contract", why(j, D8));
  t("1. " + ep + ": a contract anyone could sign with the same keys is withheld the same way", !listed(j).includes(FS) && why(j, FS).join() === "attribution_withheld/key_made_from_public_label/contract", why(j, FS));
  t("1. " + ep + ": run0003 (e1fa47a0, the door's own keys) is listed as before", listed(j).includes(E1) && why(j, E1).length === 0, listed(j));
  if (ep === "https://" + S + "/") {
    t("1. an intake v1 agreement whose site party names the label file: withheld (not listed as the site's)", !listed(j).includes(AV1.sha) && why(j, AV1.sha).join() === "attribution_withheld/key_made_from_public_label/agreement", why(j, AV1.sha));
    t("1. the same with the file name escaped: withheld the same way", !listed(j).includes(AV1E.sha) && why(j, AV1E.sha).join() === "attribution_withheld/key_made_from_public_label/agreement", why(j, AV1E.sha));
    t("1. the control agreement (a key file of its own) is listed", listed(j).includes(ACTL.sha), listed(j));
    t("2. the ledger's own pool: an agreement pinning a label key, its stored report saying key_urls_checked true, is withheld",
      !listed(j).includes(LPL.canonical_sha256) && why(j, LPL.canonical_sha256).join() === "attribution_withheld/key_made_from_public_label/agreement", why(j, LPL.canonical_sha256));
    t("2. the ledger's own pool: the control is listed", listed(j).includes(LOK.canonical_sha256), listed(j));
  }
}

console.log("");
if (fail) { console.log("FAIL " + fail + " of " + (pass + fail) + " (resume_public_label)"); process.exit(1); }
console.log("PASS " + pass + "/" + pass + " (resume_public_label: keys made from public labels speak for no one in the Résumé)");
