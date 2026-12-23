#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_absence_pair.py: run the released agent-evidence-verify on the two event_absence/v1 cases of 2026-12-22-coverage.

  - the set's SHA256SUMS must hash to the pin below, every listed file must hash as listed, and nothing may sit unlisted;
  - compare-not-asked must come back supported and report-admitted contradicted, for the event type door_decision;
  - compare-not-asked must also come back supported for door_error: with neither a decision nor an error from the door,
    the door was not asked (a door that was asked and gave no decision is a door_error line);
  - changed copies must not come back supported, so a pass here is not vacuous:
      the door's event taken out of report-admitted, with the policy's pin left as it was      -> not_established
      the coverage of compare-not-asked set to unknown, with every digest written again        -> not_established
      an event type the log does not list as visible                                          -> not_established

The policy is this file's own: it names the digests of the two records by value, not by reading them from the set. The
verifier's version and hash are pinned in .github/requirements/agent-evidence-verify.txt. Exit 0 when all of it holds.
"""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SET = HERE / "2026-12-22-coverage"
SUMS = "0a5002b17af794a1cfe511b8dcc51173e26f9c3bc2fc04fc28ad076448444309"
SCOPE = {"id": "hs-seki-demo /report 2026-12-22", "start": "2026-12-22T00:00:00Z", "end": "2026-12-23T00:00:00Z"}
CASES = {
    "compare-not-asked": {
        "want": "supported",
        "request": "c40c94529c5a79bd3c2a35be10b527b01a5c9464feccab996eecfe5c16c6ae4b",
        "observation": "d2bf385df49b790135bcd0e71c99a40fd77c3675fa8b9ba49f0ea40b50272e25",
        "capability": "cd419dfa44154afffc72d739756fe6732f1d8c51200e2fc6207e4826fac8036d",
    },
    "report-admitted": {
        "want": "contradicted",
        "request": "0e44fa1db294f41d902b86bb2c6316f4c55ee592f48368aa43bd5c3fa323c1ba",
        "observation": "59d7e14568a5757dcd2ebca450b513e512210e3652679c95918e4de8e43446c0",
        "capability": "27e1a86d8be82a7a3109d6e3c1c26123e57b2fcdb55d8d5c129b04f3f5a94874",
    },
}


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def policy(case_id, c, event_type="door_decision"):
    who = "The HORIZONs Co., Ltd., the operator of the log (self-reported)"
    return {
        "schema_version": "probity-policy/v1",
        "witnesses": {
            "observation": {"artifact": "observation", "authority": who, "sha256": c["observation"]},
            "capability": {"artifact": "capability", "authority": who, "sha256": c["capability"]},
        },
        "assessments": {case_id: {
            "claim_type": "event_absence/v1", "event_type": event_type, "invocation_id": c["request"], "scope": SCOPE,
            "observation_witness": "observation", "capability_witness": "capability"}},
    }


def decide(case_dir, pol):
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "policy.json"
        p.write_text(json.dumps(pol), encoding="utf-8")
        r = subprocess.run([sys.executable, "-m", "agent_evidence_verify", str(case_dir / "case.json"),
                            "--policy", str(p), "--json"], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit("the verifier did not decide on %s: %s" % (case_dir.name, (r.stderr or r.stdout).strip()[-400:]))
    d = json.loads(r.stdout)
    return d["decision"], d["reason"]


def listed():
    """The problems of the set's list: a wrong pin, a wrong file, a file not listed."""
    body = (SET / "SHA256SUMS").read_bytes()
    bad = [] if sha256(body) == SUMS else ["SHA256SUMS is not the pinned list"]
    names = set()
    for line in body.decode().splitlines():
        digest, name = line.split("  ", 1)
        names.add(name)
        f = SET / name
        if not f.is_file() or sha256(f.read_bytes()) != digest:
            bad.append(name + " is not as listed")
    here = {str(p.relative_to(SET)) for p in SET.rglob("*") if p.is_file()} - {"SHA256SUMS"}
    return bad + [n + " is not listed" for n in sorted(here - names)]


def rewrite(case_dir, change):
    """Change observation.json in a copy and write its digest and length again in case.json; returns the new digest."""
    obs = json.loads((case_dir / "observation.json").read_text(encoding="utf-8"))
    change(obs)
    body = json.dumps(obs).encode()
    (case_dir / "observation.json").write_bytes(body)
    case = json.loads((case_dir / "case.json").read_text(encoding="utf-8"))
    case["artifacts"]["observation"].update(sha256=sha256(body), length=len(body))
    (case_dir / "case.json").write_text(json.dumps(case), encoding="utf-8")
    return sha256(body)


def main():
    failed = []

    def show(name, got, want):
        ok = got[0] == want
        print("%-4s %s: %s (%s)" % ("ok" if ok else "FAIL", name, got[0], got[1]))
        if not ok:
            failed.append(name)

    problems = listed()
    print("%-4s the set's list%s" % ("FAIL" if problems else "ok", ": " + "; ".join(problems) if problems else ""))
    failed += problems
    ids = {n: "hs-seki-demo-2026-12-22-" + n for n in CASES}
    for n, c in CASES.items():
        show(n, decide(SET / n, policy(ids[n], c)), c["want"])
    show("compare-not-asked, no door_error either", decide(SET / "compare-not-asked", policy(ids["compare-not-asked"], CASES["compare-not-asked"], "door_error")), "supported")
    with tempfile.TemporaryDirectory() as td:
        a, b = Path(td) / "a", Path(td) / "b"
        shutil.copytree(SET / "report-admitted", b)
        rewrite(b, lambda o: o.update(events=[e for e in o["events"] if e["type"] != "door_decision"]))
        show("changed copy, the door's event taken out", decide(b, policy(ids["report-admitted"], CASES["report-admitted"])), "not_established")
        shutil.copytree(SET / "compare-not-asked", a)
        new = rewrite(a, lambda o: o.update(coverage="unknown"))
        show("changed copy, coverage unknown", decide(a, policy(ids["compare-not-asked"], {**CASES["compare-not-asked"], "observation": new})), "not_established")
    show("an event type the log does not list", decide(SET / "compare-not-asked", policy(ids["compare-not-asked"], CASES["compare-not-asked"], "door_opened")), "not_established")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
