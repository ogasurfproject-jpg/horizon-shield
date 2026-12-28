"""0.14.0 (verifier_version 0.2.0): delegation_rules (provenance-v0/VERIFIER.md section 5A). Absent or null, v0 and
the report says so; "strict-1" adds (a) party_id_missing, (b) party_gap and (c) verdicts compared by canonical form;
any other value is refused with unknown_delegation_rules, never a stop. The port gives the JavaScript's signature on
every bundle of conformance-v0/strict-1, and every report names the rules it applied."""
import copy
import json
import os

import nenrin_verify as N
from nenrin_verify import cli

REPO = os.path.join(os.path.dirname(N.__file__), "_repo", "conformance-v0")


def _load(folder, name):
    with open(os.path.join(REPO, folder, "fixtures", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def _sig(r):
    return r["verdict"], sorted(set(x["code"] for x in r["refusals"])), sorted(set(x["code"] for x in r["findings"]))


def _reasons(r):
    return [x.get("reason") for x in r["refusals"]]


def test_versions():
    assert N.VERIFIER_VERSION == "0.2.0" and N.__version__ == "0.14.0"


def test_strict1_corpus():
    with open(os.path.join(REPO, "strict-1", "expected.json"), encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    assert len(cases) == 26
    for name, c in cases.items():
        b = _load("strict-1", name)
        r = N.verify_bundle(b)
        e = c["expect"]
        assert _sig(r) == (e["verdict"], e["refusals"], e["findings"]), name
        assert r["delegation_rules"] == ("strict-1" if b.get("delegation_rules") == "strict-1" else "v0"), name


def test_absent_and_null_are_v0():
    b = _load("pinned", "s00_base")
    r0 = N.verify_bundle(b)
    r1 = N.verify_bundle(dict(b, delegation_rules=None))
    assert r0["delegation_rules"] == "v0" and r0 == r1


def test_unknown_values_are_refused_with_a_report():
    b = _load("pinned", "s00_base")
    for v in ("strict-2", "", "Strict-1", 1, 0, True, False, {}, ["strict-1"]):
        r = N.verify_bundle(dict(b, delegation_rules=copy.deepcopy(v)))
        assert r["verdict"] == "refused" and r["delegation_rules"] == "v0", v
        assert "unknown_delegation_rules" in _sig(r)[1], v


def test_a_b_c_against_v0():
    a = _load("strict-1", "st1_a_witness_missing_nosig")
    assert N.verify_bundle(dict(a, delegation_rules=None))["verdict"] == "accepted"
    assert "party_id_missing" in _reasons(N.verify_bundle(a))
    gap = _load("pinned-s28", "s28_r3_party_gap")
    assert N.verify_bundle(gap)["verdict"] == "accepted"
    r = N.verify_bundle(gap, "strict-1")
    assert r["verdict"] == "refused" and "party_gap" in _reasons(r) and r["delegation_rules"] == "strict-1"
    dup = _load("pinned-s28", "s28_r4_object_verdict_dup")
    assert "witness_disagreement" in _sig(N.verify_bundle(dup))[2]
    assert "witness_disagreement" not in _sig(N.verify_bundle(dup, "strict-1"))[2]


def test_cli_flag(capsys):
    path = os.path.join(REPO, "pinned-s28", "fixtures", "s28_r3_party_gap.json")
    assert cli.main([path]) == 0
    assert json.loads(capsys.readouterr().out)["delegation_rules"] == "v0"
    assert cli.main([path, "--delegation-rules", "strict-1"]) == 1
    out = json.loads(capsys.readouterr().out)
    assert out["delegation_rules"] == "strict-1" and out["verdict"] == "refused"
