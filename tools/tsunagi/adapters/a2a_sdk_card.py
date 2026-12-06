#!/usr/bin/env python3
"""TSUNAGI adapter: the official A2A Python SDK's Agent Card signature verifier, on this repository's copy of one group
of a2a-card-sign-v01.

The board runs it inside a checkout of a2aproject/a2a-python, in the environment `uv sync --all-extras` makes there:

    uv run -q python -I <board>/adapters/a2a_sdk_card.py <group directory> <testkey_jwks.json>

For each case it reads the served card as the SDK's own interop test does (json_format.ParseDict into AgentCard), asks
the verifier that signing.create_signature_verifier makes (ES256, the key found by kid in the test key set, no jku
fetched) for a verdict, and records the sha256 of the SDK's canonical form of the card. It prints one JSON report and
decides nothing: admitted is true when the verifier returns, false when it raises a SignatureVerificationError (the
class is kept as refusal), and anything else the SDK raises is kept as error, which the board does not count as a
verdict. The board compares each verdict with the group's accept_under and reject_under (run_board.py,
"parse": "a2a_card_readings"). The SDK is imported only in main(), so report() can be checked offline with stand-ins
(run_board_test.py) without running any of the SDK's code.
"""
import hashlib
import json
import os
import sys


def report(group, keys, parse, new_card, signing, jwk):
    """The report for one group: parse is json_format.ParseDict, new_card AgentCard, signing the SDK's a2a.utils.signing
    and jwk PyJWK."""

    def provide(kid, jku):   # the test key set only; a jku is never fetched
        for k in keys:
            if k.get("kid") == kid:
                return jwk(k)
        raise ValueError("kid not in the test key set: %r" % (kid,))

    verify = signing.create_signature_verifier(provide, ["ES256"])
    results = []
    for name in sorted(os.listdir(group)):
        if not name.endswith(".json"):
            continue
        with open(os.path.join(group, name), encoding="utf-8") as fh:
            v = json.load(fh)
        r = {"id": v["id"]}
        try:
            card = parse(v["served_card"], new_card())
        except Exception as e:   # the SDK does not read the card at all: no verdict
            r["error"] = "ParseDict: %s: %s" % (type(e).__name__, str(e)[:200])
            results.append(r)
            continue
        try:
            canonical = signing._canonicalize_agent_card(card)
            r["canonical_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        except Exception as e:
            r["canonical_error"] = "%s: %s" % (type(e).__name__, str(e)[:200])
        try:
            verify(card)
            r["admitted"] = True
        except signing.SignatureVerificationError as e:
            r["admitted"] = False
            r["refusal"] = type(e).__name__
        except Exception as e:
            r["error"] = "verify: %s: %s" % (type(e).__name__, str(e)[:200])
        results.append(r)
    return {"implementation": "a2a-sdk (a2aproject/a2a-python)", "group": os.path.basename(os.path.normpath(group)),
            "results": results}


def main(group, jwks_path):
    from a2a.types import AgentCard
    from a2a.utils import signing
    from google.protobuf import json_format
    from jwt import PyJWK

    with open(jwks_path, encoding="utf-8") as fh:
        keys = json.load(fh)["keys"]
    print(json.dumps(report(group, keys, json_format.ParseDict, AgentCard, signing, PyJWK), indent=1, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
