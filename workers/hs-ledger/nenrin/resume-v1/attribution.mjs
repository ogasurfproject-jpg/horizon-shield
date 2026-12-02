// attribution.mjs (2026-12-02): which agreement rows the Résumé lists in agreements[].
//
// The Résumé lists an agreement on the endpoint of a party it names. That says the agreement is that party's, so it
// lists only a record the verifier found attributable to the party's domain: key_urls_checked true in the verifier's
// report (each party's key_url served the key pinned in the signed bytes, and each key_url sits under that party's own
// domain). Under a2a-agreement-v1.1 a key_url on another host is a finding (key_url_off_domain), not a refusal
// (2026-09-11, agreement-v0/README.md "A rule that moved"): the record is accepted, stored and batched with
// key_urls_checked false, and the verifier does not say it is the party's. Before this file the Résumé still listed it
// in that party's agreements[], so anyone could put a row in this project's Résumé with a key on a host they run.
// The intake and the verifier are unchanged; only the Résumé reads the flag. A row left out is named in not_counted
// with why "attribution_withheld" (and a detail), never dropped without a word.
//
// Two sources of rows:
//   - this ledger's own pool (agr:anchored:<sha>, {record_canonical, report, ...}): the stored report is the verifier's,
//     unchanged. Listed only when report.key_urls_checked is the boolean true; false, absent, null, "true" or any other
//     value is withheld (fail closed).
//   - the agreement intake's rows (agreement.horizonshield.dev, intake_rows.mjs): the Résumé reads only their bytes, and
//     no report travels with them. For a row of kind agreement the bytes still say the half of key_urls_checked that a
//     record can fail on its own: each party's key_url must be an https URL on a host under that party's own domain
//     (the verifier's own normDomain, hostOfHttps and underDomain). Whether the URL served the pinned key is what the
//     intake checked when it accepted the record. Contracts (kind contract) are not agreements of this verifier and are
//     read as before.
//
// 2026-12-03: keys made from public labels speak for no one (admission-intake 0.5.2). Two keys under this project's
// /keys/ are made that way on purpose (seki-check-agent.json and seki-check-principal.json, the SEKI door's check
// contract): sha256 of a public label is the private half, so anyone can sign with them. A record resting on one is a
// record anyone could have made in the name of the party whose domain serves it: the SEKI check contract (contract_sha256
// d8f28e81) was listed in agreements[] of shield.the-horizons-innovation.com and the-horizons-innovation.com, and a
// contract or an agreement signed with the same keys and a new nonce would have been listed beside it. Now any row, of
// either source and either kind, whose party or signature pins one of those keys or names one of their files by its
// key_url (namesPublicLabelKey, admission_intake.mjs) is named in not_counted as attribution_withheld with the detail
// key_made_from_public_label. The check contract keeps its place in the ledger and at the intake; only the Résumé
// stops reading it as the party's agreement.
import { normDomain, hostOfHttps, underDomain, SCHEMAS } from "../agreement-v0/agreement_verify.mjs";
import { namesPublicLabelKey } from "../musubi-v0/admission_intake.mjs";

export const ATTRIBUTION_WITHHELD = "attribution_withheld";
export const DETAIL_REPORT = "report_key_urls_checked_not_true";
export const DETAIL_BYTES = "key_url_not_under_the_party_domain";
export const DETAIL_PUBLIC_LABEL = "key_made_from_public_label";

// any row, parsed (an agreement of either source, a contract): true when it rests on a key made from a public label
export function restsOnPublicLabelKey(rec) {
  return namesPublicLabelKey(rec);
}

// a row of this ledger's own pool: the stored record ({record_canonical, report, ...}) as agr:anchored keeps it
export function reportAttributes(stored) {
  const rep = stored && typeof stored === "object" ? stored.report : null;
  return Boolean(rep && typeof rep === "object" && !Array.isArray(rep) && rep.key_urls_checked === true);
}

// an agreement row of the agreement intake: the parsed bytes
export function bytesAttribute(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec) || !SCHEMAS.includes(rec.schema)) return false;
  if (!Array.isArray(rec.parties) || rec.parties.length < 2) return false;
  return rec.parties.every((p) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) return false;
    const d = normDomain(p.domain), kh = hostOfHttps(p.key_url);
    return Boolean(d && kh && underDomain(kh, d));
  });
}
