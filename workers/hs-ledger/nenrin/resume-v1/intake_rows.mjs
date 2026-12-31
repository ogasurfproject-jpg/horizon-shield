// intake_rows.mjs (2026-11-03): the Résumé's agreements[] for the rows of the agreement intake (agreement.horizonshield.dev).
//
// A nenrin-agreement-batch-v1 entry written by the agreement intake names each record as {sha, kind, schema, parties,
// bytes_url[, contract_sha256]} and keeps the bytes at the intake, not in this ledger. The rows of this ledger's own pool
// carry canonical_sha256 instead and are read as before; nothing here touches them.
//
// For each intake row of kind "contract" (a2a-contract-v0, MUSUBI terms both parties signed) or "agreement" whose listed
// parties name the endpoint's host (or its parent domain), the same two hops as the ledger's own agreements:
//   1. the bytes, fetched from the intake by its fixed path, carry the digest the batch names them by:
//        contract   contract_sha256 = sha256("a2a-contract-v0\n" + canonical record without its signatures)
//        agreement  sha256 of the bytes
//      and the parties in those bytes name the host;
//   2. the batch is an anchored ledger entry.
// A row that fails a hop is listed in not_counted with the reason; none is dropped without a word. Execution rows are
// evidence under a contract, not agreements, and are not read here.
// 2026-12-02: a row of kind agreement whose bytes put a party's key_url on a host outside that party's own domain is not
// attributable to the party (attribution.mjs) and is named in not_counted as attribution_withheld instead of listed.
// 2026-12-03: a row of either kind that rests on a key made from a public label (a party or a signature pinning one, or
// naming one of their files by key_url) is not attributable to anyone and is named the same way, with the detail
// key_made_from_public_label (attribution.mjs).
import { parseStrict, canonicalUtf8 } from "../agreement-v0/agreement_canonical.mjs";
import { bytesAttribute, restsOnPublicLabelKey, ATTRIBUTION_WITHHELD, DETAIL_BYTES, DETAIL_PUBLIC_LABEL } from "./attribution.mjs";

export const INTAKE_ORIGIN = "https://agreement.horizonshield.dev";
export const CONTRACT_CONTEXT = "a2a-contract-v0\n";
export const INTAKE_KINDS = { contract: "/contract/", agreement: "/agreement/" };
const H64 = /^[0-9a-f]{64}$/;
const MAX_BYTES = 262144;

export async function contractSha256(record, sha256hex) {
  const { signatures: _signatures, ...body } = record;   // a member named "__proto__" is part of what was signed
  return (await sha256hex(CONTRACT_CONTEXT + canonicalUtf8(body))).toLowerCase();
}

const covers = (host, d) => host === d || host.endsWith("." + d);
function partyDomains(rec) {
  return rec && Array.isArray(rec.parties) ? rec.parties.map((x) => {
    if (!x || typeof x !== "object") return null;
    if (typeof x.domain === "string") return x.domain.toLowerCase();
    try { return new URL(x.key_url).hostname.toLowerCase(); } catch { return null; }
  }).filter(Boolean) : [];
}

// 2026-12-03 (resume_intake_kv_v1). The rows of one batch whose bytes intakeAgreementRows below would fetch, with the
// url it would fetch, in its order: the same filter, expression for expression (kind, the listed parties covering the
// host, a 64 hex sha, bytes_url being the intake's fixed path). The worker reads all of them before its loop, in bulk,
// from the intake's own KV. Why: Cloudflare allows 32 Worker invocations in one request and each service binding call
// is one ("A single request has a maximum of 32 Worker invocations, and each call to a Service binding counts towards
// this limit. Subsequent calls will throw an exception.", developers.cloudflare.com/workers/runtime-apis/bindings/
// service-bindings/, Limits). One call a row left the rows from about the 32nd on named intake_bytes_unavailable
// (fetch_failed) although the intake had them. test/resume_intake_kv.test.mjs holds this list to the loop's fetches.
export function intakeRowsToRead(records, host) {
  const out = [];
  const rows = (Array.isArray(records) ? records : [])
    .filter((r) => r && typeof r === "object" && typeof r.sha === "string" && typeof r.canonical_sha256 !== "string" && Object.hasOwn(INTAKE_KINDS, r.kind));
  for (const r of rows) {
    const sha = r.sha.toLowerCase(), kind = r.kind;
    const listed = Array.isArray(r.parties) ? r.parties.filter((d) => typeof d === "string").map((d) => d.toLowerCase()) : null;
    if (listed && !listed.some((d) => covers(host, d))) continue;
    const url = INTAKE_ORIGIN + INTAKE_KINDS[kind] + sha;
    if (!H64.test(sha) || r.bytes_url !== url) continue;
    out.push({ kind, sha, url });
  }
  return out;
}

// The keys the agreement intake (worker hs-agreement-intake, KV binding AGR) keeps a record under: <prefix>bytes:<sha>
// the bytes as received, <prefix>meta:<sha> its intake meta with the verifier's verdict.
export const INTAKE_KV_PREFIX = { contract: "ctr:", agreement: "agr:" };

// The answer the intake's GET /agreement/{sha} and GET /contract/{sha} give (intake 0.4.0 src/worker.js and musubi 0.4.0
// handleMusubiGet, as deployed 2026-11-13), made from the same two values: no bytes, 404; a meta that does not parse
// or whose verdict is not "accepted", 410 (withheld, record-privacy-v1); otherwise 200 with the bytes. In the shape
// intakeBytes in the worker gives for those answers, so a row reads the same whichever way its bytes came.
// null when the KV value cannot be answered byte for byte as the binding would: bytes that are not text, or text that
// starts with U+FEFF. The binding's answer passes through Response.text(), which drops one leading byte order mark, and
// a KV read may or may not (workerd's single get keeps it, a bulk get may drop it; found by a second reader on
// 2026-12-02). The worker reads such a row through AGREEMENT_INTAKE as before, so its answer is the binding's by
// construction. The intake stores only what parses strictly (whitespace is space, tab, LF and CR), so an accepted
// record does not start with U+FEFF; this keeps the equality true even for one that did.
export function intakeAnswerFromKv(bytes, meta) {
  if (bytes === null || bytes === undefined) return { ok: false, detail: "http_404" };
  let mo = null;
  try { mo = meta ? JSON.parse(meta) : null; } catch { mo = null; }
  if (!(mo && mo.verdict === "accepted")) return { ok: false, detail: "http_410" };
  if (typeof bytes !== "string" || bytes.charCodeAt(0) === 0xFEFF) return null;
  return { ok: true, text: bytes };
}

// fetchBytes(url) -> { ok: true, text } | { ok: false, detail }. In the worker: from the bulk read of the intake's KV
// when it is bound (resume_intake_kv_v1), otherwise through the AGREEMENT_INTAKE service binding.
export async function intakeAgreementRows(records, o) {
  const { n, host, anchored, anchorWhy, otsStatus, fetchBytes, sha256hex } = o;
  const lines = [], not_counted = [];
  const rows = (Array.isArray(records) ? records : []).map((r, idx) => [r, idx])
    .filter(([r]) => r && typeof r === "object" && typeof r.sha === "string" && typeof r.canonical_sha256 !== "string" && Object.hasOwn(INTAKE_KINDS, r.kind));
  for (const [r, idx] of rows) {
    const sha = r.sha.toLowerCase(), kind = r.kind;
    const listed = Array.isArray(r.parties) ? r.parties.filter((d) => typeof d === "string").map((d) => d.toLowerCase()) : null;
    if (listed && !listed.some((d) => covers(host, d))) continue; // not this endpoint's record
    const url = INTAKE_ORIGIN + INTAKE_KINDS[kind] + sha;
    const nc = (why, extra) => not_counted.push(Object.assign({ n, record_sha256: sha }, extra || {}, { why, kind, url }));
    if (!H64.test(sha)) { nc("intake_row_sha_is_not_64_hex"); continue; }
    if (r.bytes_url !== url) { nc("intake_row_bytes_url_is_not_the_intake", { detail: typeof r.bytes_url === "string" ? r.bytes_url.slice(0, 200) : null }); continue; }
    let got;
    try { got = await fetchBytes(url); } catch { got = { ok: false, detail: "fetch_failed" }; }
    if (!got || !got.ok || typeof got.text !== "string") { nc("intake_bytes_unavailable", { detail: (got && got.detail) || null }); continue; }
    if (got.text.length > MAX_BYTES) { nc("intake_bytes_unavailable", { detail: "too_large" }); continue; }
    let rec = null;
    try { rec = parseStrict(got.text); } catch { rec = null; }
    if (kind === "contract") {
      let c = null;
      try { c = rec && typeof rec === "object" && rec.schema === "a2a-contract-v0" ? await contractSha256(rec, sha256hex) : null; } catch { c = null; }
      if (c !== sha) { nc("contract_bytes_do_not_match_the_contract_sha256"); continue; }
    } else if ((await sha256hex(got.text)).toLowerCase() !== sha) { nc("agreement_bytes_do_not_hash_to_the_listed_sha"); continue; }
    if (!partyDomains(rec).some((d) => covers(host, d))) { nc("record_parties_do_not_name_this_host"); continue; }
    if (restsOnPublicLabelKey(rec)) { nc(ATTRIBUTION_WITHHELD, { detail: DETAIL_PUBLIC_LABEL }); continue; }
    if (kind === "agreement" && !bytesAttribute(rec)) { nc(ATTRIBUTION_WITHHELD, { detail: DETAIL_BYTES }); continue; }
    if (!anchored) { nc(anchorWhy, { ots_status: otsStatus }); continue; }
    lines.push({ record_sha256: sha, source_ledger_n: n, _k: [n, idx] });
  }
  return { lines, not_counted };
}
