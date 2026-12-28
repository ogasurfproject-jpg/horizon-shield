"""0.13.1: hop.seq, hop.from, hop.to, conduct.verdict and conduct.detail_ref are read one way in every rule
(provenance-v0/VERIFIER.md section 5, Missing fields inside a record): a hop or conduct that is missing or not a JSON
object has every child missing. Before 0.13.1 a missing or null hop or conduct raised JSTypeError with no report, as
the JavaScript twin threw (the observation {} of the 2026-12-28 conformance run). The port must give the JavaScript's
verdict signature on every bundle of conformance-v0/pinned and of conformance-v0/pinned-s28 (the 27 bundles of that
run); verifier_version is 0.1.9 or later."""
import base64
import copy
import hashlib
import json
import os

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import nenrin_verify as N
from nenrin_verify import provenance as P
from nenrin_verify._js import UNDEF

REPO = os.path.join(os.path.dirname(N.__file__), "_repo", "conformance-v0")
PINNED = os.path.join(REPO, "pinned")
S28 = os.path.join(REPO, "pinned-s28")
VALUES = [("missing", UNDEF), ("null", None), ("0", 0), ("1", 1), ('""', ""), ('"x"', "x"), ("true", True),
          ("false", False), ("[]", []), ("[1]", [1]), ("{}", {})]


def _load(name):
    with open(os.path.join(S28 if name.startswith("s28_") else PINNED, "fixtures", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def _verify(b):
    b = dict(b)
    b["resolve"] = N.did_key_resolver
    return N.verify_provenance(b)


def _sig(r):
    return r["verdict"], sorted(set(x["code"] for x in r["refusals"])), sorted(set(x["code"] for x in r["findings"]))


def test_verifier_version():
    assert N.VERIFIER_VERSION == "0.2.0"  # 0.1.9 brought this reading; 0.2.0 (delegation_rules) keeps it


def test_every_pinned_bundle_gives_the_javascript_signature():
    cases = {}
    for d in (PINNED, S28):
        with open(os.path.join(d, "expected.json"), encoding="utf-8") as f:
            cases.update(json.load(f)["cases"])
    assert len(cases) == 72 and sum(1 for n in cases if n.startswith("s28_")) == 27
    for name, c in cases.items():
        e = c["expect"]
        b = _load(name)
        r = N.verify_provenance(dict(b, resolve=N.did_key_resolver) if isinstance(b, dict) else b)
        assert _sig(r) == (e["verdict"], e["refusals"], e["findings"]), name


def test_empty_object_observation_gets_a_report():
    b = _load("s00_base")
    b["observations"].append({})
    assert _sig(_verify(b)) == ("refused", ["delegation_chain_broken", "delegation_observation_invalid", "task_id_mismatch"],
                                ["evidence_bound_unchecked"])


def test_hop_and_conduct_of_every_json_type_never_raise():
    base = _load("s00_base")
    for parent in ("hop", "conduct"):
        for vn, v in VALUES:
            for mode in ("append", "replace"):
                for rs in (True, False):
                    b = copy.deepcopy(base)
                    o = copy.deepcopy(b["observations"][1])
                    if v is UNDEF:
                        del o[parent]
                    else:
                        o[parent] = copy.deepcopy(v)
                    b["observations"] = b["observations"] + [o] if mode == "append" else [b["observations"][0], o]
                    b["require_signatures"] = rs
                    r = _verify(b)
                    assert r["verdict"] == "refused", (parent, vn, mode, rs)


def test_child_of():
    for p in (UNDEF, None, 0, "x", "", True, False, [], [1]):
        assert P.child_of({"hop": p}, "hop", "seq") is UNDEF
    assert P.child_of({}, "hop", "from") is UNDEF
    assert P.child_of({"hop": {"seq": 0}}, "hop", "seq") == 0


def test_r1_reads_hop_through_child_of():
    assert P.witness_independent({"witness_id": "w", "hop": None}) is True
    assert P.witness_independent({"hop": "x"}) is False


def test_r4_verdict_of_a_non_object_conduct_is_missing():
    assert P.aggregate_verdict([{"conduct": None}, {"conduct": 5}]) is UNDEF
    assert P.aggregate_verdict([{"conduct": None}, {"conduct": {"verdict": "pass"}}]) == "disagreement"


def test_missing_hop_from_is_never_resolved():
    b = _load("s28_three_hop_ok")
    seed = hashlib.sha256(b"nenrin conformance-v0 s28 test key W2").digest()
    key = Ed25519PrivateKey.from_private_bytes(seed)
    calls = []

    def rec(i):
        calls.append(i)
        return N.did_key_resolver(i)

    for vn, v in VALUES:
        if vn not in ("missing", "null", "0", '"x"', "[]"):
            continue
        q = copy.deepcopy(b["observations"][1])
        edge = q.pop("edge_sig")
        q.pop("witness_sig")
        if v is UNDEF:
            del q["hop"]
        else:
            q["hop"] = copy.deepcopy(v)
        q["witness_sig"] = base64.b64encode(key.sign(P.canonical(P.preimage(q)).encode("utf-8"))).decode("ascii")
        q["edge_sig"] = edge
        assert P.verify_signed(q, rec) == {"ok": False, "reason": "edge_sig_invalid"}, vn
    assert UNDEF not in calls and len(calls) == 5


def test_r4_groups_a_missing_seq_apart_from_seq_0_and_together_with_hop_null():
    base = _load("s00_base")
    b = copy.deepcopy(base)
    b["require_signatures"] = False
    o = copy.deepcopy(b["observations"][0])
    o["hop"] = 0
    o["conduct"] = {"verdict": "fail", "detail_ref": None}
    b["observations"].append(o)
    r = _verify(b)
    assert "witness_disagreement" not in _sig(r)[2]
    assert r["layers"]["delegation"]["observations"][2]["seq"] is UNDEF
    b = copy.deepcopy(base)
    b["require_signatures"] = False
    x = copy.deepcopy(b["observations"][1])
    x["hop"] = None
    x["conduct"] = {"verdict": "a", "detail_ref": None}
    y = copy.deepcopy(b["observations"][1])
    del y["hop"]
    y["conduct"] = {"verdict": "b", "detail_ref": None}
    b["observations"] += [x, y]
    assert "witness_disagreement" in _sig(_verify(b))[2]


def test_wrong_link_from_a_non_object_hop_reports_a_missing_seq():
    b = _load("s00_base")
    b["require_signatures"] = False
    w = copy.deepcopy(b["observations"][1])
    w["hop"] = 0
    w["conduct"] = {"verdict": "pass", "detail_ref": "nenrin-exec://" + "0" * 64}
    b["observations"].append(w)
    lm = [x for x in _verify(b)["refusals"] if x["code"] == "linkage_receipt_mismatch"]
    assert len(lm) == 1 and len(lm[0]["records"]) == 1 and lm[0]["records"][0]["seq"] is UNDEF
