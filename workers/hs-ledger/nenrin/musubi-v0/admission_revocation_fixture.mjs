// admission_revocation_fixture.mjs: the revocation fixtures, with the principal's key under /keys/ (2026-12-02).
//
// Since admission-intake 0.5.2 a revocation's principal key is read only at https://<host>/keys/<one file name>. The
// contract in fixtures/admission_intake/cases.json names the principal's key at https://a.example/k.json, outside
// /keys/, inside its signed bytes, and that file was written by a door this repository does not carry from keys it does
// not hold, so it cannot be re-signed here. makeRevocationFixture(C) returns the same contract and the same three
// revocations with the principal's key_url moved to https://a.example/keys/principal.json, re-signed with test keys made
// here from fixed seeds (labels, not secrets: 32 bytes of 0x5a for the principal, 0x5b for the contractor). cases.json
// is unchanged, so its sha256 in fixtures/ADMISSION_FIXTURES.sha256 and the copy sdk-python carries stay as they are.
// mut(principal) may edit the principal's party entry before signing (the tests use it for hosts of the wrong shape).
// Used by admission_intake.test.mjs and ../../test/admission.test.mjs. Node only (node:crypto).
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { canonical } from "./canonical_v0.mjs";

const seeded = (byte) => {
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, byte)]), format: "der", type: "pkcs8" });
  return { priv, pub: Buffer.from(createPublicKey(priv).export({ format: "jwk" }).x, "base64url").toString("base64") };
};
const without = (o, drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));
const signText = (ctx, o, drop, key) => sign(null, Buffer.from(ctx + "\n" + canonical(without(o, drop)), "utf8"), key.priv).toString("base64");

export const REVOCATION_FIXTURE_KEY_URL = "https://a.example/keys/principal.json";

export function makeRevocationFixture(C, mut) {
  const P = seeded(0x5a), K = seeded(0x5b);
  const c = JSON.parse(C.contract_canonical);
  const prin = c.parties.find((p) => p.role === "principal"), con = c.parties.find((p) => p.role === "contractor");
  prin.key_url = REVOCATION_FIXTURE_KEY_URL; prin.public_key_ed25519_b64 = P.pub; con.public_key_ed25519_b64 = K.pub;
  const oldPrin = prin.domain;
  if (mut) mut(prin);
  c.signatures = c.signatures.map((s) => Object.assign({}, s, s.domain === oldPrin ? { domain: prin.domain } : {}));
  const byDomain = { [prin.domain]: P, [con.domain]: K };
  c.signatures = c.signatures.map((s) => Object.assign({}, s, { signature: signText("a2a-contract-v0", c, ["signatures"], byDomain[s.domain]) }));
  const contractSha = createHash("sha256").update("a2a-contract-v0\n" + canonical(without(c, ["signatures"])), "utf8").digest("hex");
  const rev = (text, key) => {
    const o = JSON.parse(text);
    o.contract_ref = Object.assign({}, o.contract_ref, { contract_sha256: contractSha });
    o.signatures = o.signatures.map((s) => Object.assign({}, s, { sig_b64: signText("a2a-revocation-v0", o, ["signatures", "anchor"], key) }));
    return canonical(o);
  };
  return { contract_canonical: canonical(c), contract_sha256: contractSha, principal_key_url: prin.key_url, principal_pub_b64: P.pub, contractor_pub_b64: K.pub,
    revocation_grant: rev(C.revocation_grant, P), revocation_key: rev(C.revocation_key, P), revocation_by_contractor: rev(C.revocation_by_contractor, K) };
}
