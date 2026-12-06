#!/usr/bin/env python3
"""interop-v0.4/second-kill: a second vector for every declared fault the TSUNAGI board killed with one fixture only.

adequacy-v1 (../../conformance-v0/adequacy-v1/REPORT.md) measured the 13 declared faults of
../../conformance-v0/adequacy-v0/mutations.json on the corpora the board runs. With conformance-v0/pinned on the board,
every fault is killed, but six of them by one fixture only: F3 (p02), F4b (p07), F6a (p03), F6c (p05), F7 (p06) and
F10 (p08), all of interop-v0.3/survivors. One fixture is all that stands between each of those faults and a passing
implementation. Each vector here kills one of them again, from a side the first one does not touch:

  F3   p02 refuses a grant signed by the provider. k01 keeps a valid pair and adds a forged second receipt, signed by
       the caller under the provider's name and outside the window: the pair is accepted only if the forged receipt
       is set aside at step 2b; a verifier that tries every party's key lets it in and refuses the valid pair.
  F4b  p07 puts executed_at after not_after. k02 puts the intent's declared_at after not_after (step 3).
  F6a  p03 replaces grant_ref with another value. k03 leaves grant_ref out of the grant altogether.
  F6c  p05 names another grant_ref in the receipt. k04 names this grant's grant_ref in upper case hex.
  F7   p06 writes hour 24. k05 writes 31 September in executed_at, and k06 31 September in the grant's not_before;
       Date.parse rolls both over to 1 October, inside the window.
  F10  p08 has the receipt signed by another provider. k07 has the intent signed by another provider (step 3).

k00 and k00b are the clean pair and the clean pair with an intent, so that a refusal elsewhere comes from the one
change. The intended verdict signatures below are written from VERIFIER.md by hand, not copied from a verifier run;
run_second_kill.mjs, the Python and Go ports and run_adequacy_v1.py then check them.

Keys come from the same public labels as the proposals of adequacy-v0 (sha256 of a label is the Ed25519 seed), so the
caller, the provider and the other provider are the parties of interop-v0.3/survivors, anyone regenerates the same
bytes, and no key material is stored. They are test keys and protect nothing.

  python3 -I -B make_second_kill.py      (writes fixtures/*.json and expected.json next to this file)
"""
import base64
import hashlib
import json
import os
import sys

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, "..", "..", "sdk-python", "src")))
from nenrin_verify import provenance as P  # noqa: E402

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
TASK = "task_adequacy_second_kill"
ACTION = {"tool": "a2a.invoke", "target": "/task", "args_sha256": "sha_args_ok"}
REF = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
BASE_FIND = ["evidence_bound_unchecked", "no_delegation_observations"]


def b58(b):
    n = int.from_bytes(b, "big")
    s = ""
    while n:
        n, r = divmod(n, 58)
        s = B58[r] + s
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + s


class Party:
    def __init__(self, label):
        seed = hashlib.sha256(("nenrin adequacy-v0 proposal test key: " + label).encode("utf-8")).digest()
        self.priv = Ed25519PrivateKey.from_private_bytes(seed)
        raw = self.priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        self.id = "did:key:z" + b58(b"\xed\x01" + raw)

    def sign(self, obj):
        return base64.b64encode(self.priv.sign(P.canonical(obj).encode("utf-8"))).decode("ascii")


CALLER, PROVIDER, OTHER = Party("caller"), Party("provider"), Party("other provider")


def grant(drop_ref=False, **o):
    g = {"schema": "task-execution-bind-v0/grant", "task_id": TASK, "action": ACTION, "caller_id": CALLER.id,
         "provider_id": PROVIDER.id, "nonce": "n1", "not_before": "2026-10-04T00:00:00Z",
         "not_after": "2026-10-04T01:00:00Z"}
    g.update(o)
    if not drop_ref:
        g["grant_ref"] = P.grant_ref(g)
    g["caller_sig"] = CALLER.sign(P.grant_preimage(g))
    return g


def receipt(g, signer=PROVIDER, provider=None, **o):
    r = {"schema": "task-execution-bind-v0/receipt", "task_id": TASK, "grant_ref": P.grant_ref(g),
         "executed_action": ACTION,
         "outcome": {"status": "completed", "result_sha256": "sha_res_1",
                     "evidence": {"kind": "ledger_record", "ref": REF, "system": "ledger.horizonshield.dev"}},
         "provider_id": (provider or signer).id, "executed_at": "2026-10-04T00:30:00Z"}
    r.update(o)
    r["receipt_id"] = P.receipt_id(r)
    r["provider_sig"] = signer.sign(P.receipt_preimage(r))
    return r


def intent(g, signer=PROVIDER, **o):
    i = {"schema": "task-execution-bind-v0/intent", "task_id": TASK, "grant_ref": P.grant_ref(g),
         "proposed_action": ACTION, "provider_id": signer.id, "declared_at": "2026-10-04T00:20:00Z"}
    i.update(o)
    i["intent_id"] = P.intent_id(i)
    i["intent_sig"] = signer.sign(P.intent_preimage(i))
    return i


def bundle(g, r, extra=None, it=None):
    b = {"task_id": TASK, "grant": g, "receipt": r}
    if extra is not None:
        b["receipts"] = extra
    if it is not None:
        b["intent"] = it
    return b


def cases():
    out = []

    def add(name, targets, b, refusals, findings, why):
        out.append((name, targets, b, {"verdict": "refused" if refusals else "accepted",
                                       "refusals": sorted(refusals), "findings": sorted(findings)}, why))

    g = grant()
    add("k00_base", [], bundle(g, receipt(g)), [], BASE_FIND,
        "the clean pair the receipt-side vectors change in one place: accepted")

    g = grant()
    add("k00b_base_with_intent", [], bundle(g, receipt(g), it=intent(g)), [], BASE_FIND,
        "the clean pair with a clean intent declared at 00:20 by the authorized provider, which the intent-side "
        "vectors change in one place: accepted")

    g = grant()
    forged = receipt(g, signer=CALLER, provider=PROVIDER, executed_at="2026-10-04T01:00:01Z")
    add("k01_forged_second_receipt_set_aside", ["F2", "F3"], bundle(g, receipt(g), extra=[forged]), [], BASE_FIND,
        "step 2b and 2d: a valid pair, and a second receipt that names the authorized provider but is signed with the "
        "caller's key, executed one second after not_after. Its provider_sig does not verify under the key of the "
        "provider it names, so step 2b sets it aside and 2d does not count it: accepted. A verifier that tries the "
        "key of every party of the pair takes the forged receipt as signed, checks it at step 2a and refuses the "
        "valid pair (execution_invalid)")

    g = grant()
    add("k02_intent_declared_after_not_after", ["F4", "F4b"],
        bundle(g, receipt(g), it=intent(g, declared_at="2026-10-04T01:00:01Z")), ["preflight_invalid"], BASE_FIND,
        "step 3: the intent is declared one second after not_after; the receipt is inside the window: "
        "preflight_invalid (outside_authorization_window)")

    g = grant(drop_ref=True)
    add("k03_grant_ref_absent", ["F6a"], bundle(g, receipt(g)), ["execution_invalid", "execution_unreconciled"],
        BASE_FIND,
        "step 2a: the grant carries no grant_ref at all (it is outside the signed preimage, so caller_sig still "
        "verifies): execution_invalid (grant_recompute_mismatch). The receipt names the recomputed id, and 2d finds "
        "no receipt for a grant that names none: execution_unreconciled. A verifier that recomputes grant_ref only "
        "when one is present keeps only execution_unreconciled")

    g = grant()
    add("k04_receipt_grant_ref_upper_case", ["F6c"],
        bundle(g, receipt(g, grant_ref=P.grant_ref(g).upper())), ["execution_invalid", "execution_unreconciled"],
        BASE_FIND,
        "step 2a: the receipt, validly signed, names this grant's grant_ref in upper case hex. The binding compares "
        "the exact string: execution_invalid (receipt_unbound); 2d: no receipt names the grant's grant_ref: "
        "execution_unreconciled")

    g = grant(not_before="2026-10-01T00:00:00Z", not_after="2026-10-01T01:00:00Z")
    add("k05_executed_at_31_september", ["F7"], bundle(g, receipt(g, executed_at="2026-09-31T00:30:00Z")),
        ["execution_invalid"], BASE_FIND,
        "step 2a, section 5: executed_at 2026-09-31T00:30:00Z is not a real calendar day: execution_invalid "
        "(invalid_timestamp). Date.parse rolls it over to 2026-10-01T00:30:00Z, inside the window, so a verifier "
        "without the strict check accepts")

    g = grant(not_before="2026-09-31T00:00:00Z", not_after="2026-10-01T01:00:00Z")
    add("k06_not_before_31_september", ["F7"], bundle(g, receipt(g, executed_at="2026-10-01T00:30:00Z")),
        ["execution_invalid"], BASE_FIND,
        "step 2a, section 5: the grant's not_before 2026-09-31T00:00:00Z is not a real calendar day: "
        "execution_invalid (invalid_timestamp). Date.parse rolls it over to 2026-10-01T00:00:00Z, and executed_at "
        "is inside that window, so a verifier without the strict check accepts")

    g = grant()
    add("k07_intent_from_unauthorized_provider", ["F10"], bundle(g, receipt(g), it=intent(g, signer=OTHER)),
        ["preflight_invalid"], BASE_FIND,
        "step 3: the intent is validly signed by a provider other than grant.provider_id; the receipt comes from "
        "the authorized provider: preflight_invalid (provider_not_authorized)")
    return out


def main():
    fx = os.path.join(HERE, "fixtures")
    os.makedirs(fx, exist_ok=True)
    exp = {"schema": "nenrin-interop-expected-v0", "version": "0.4.0",
           "verifier": "nenrin-provenance-verify-v0 (sdk/nenrin_verify.mjs; npm and PyPI nenrin-verify; Go nenrin-verify-go)",
           "note": "the canonical verdict signature each fixture must reproduce: verdict, sorted refusal codes, sorted "
                   "finding codes. targets names the declared faults in ../../conformance-v0/adequacy-v0/mutations.json "
                   "the vector kills; it is not part of the signature",
           "cases": {}}
    for name, targets, b, expect, why in cases():
        with open(os.path.join(fx, name + ".json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(b, f, indent=2, ensure_ascii=False)
            f.write("\n")
        exp["cases"][name] = {"intent": why, "targets": targets, "task_id": TASK, "expect": expect}
    with open(os.path.join(HERE, "expected.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(exp, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print("wrote %d vectors" % len(exp["cases"]))


if __name__ == "__main__":
    main()
