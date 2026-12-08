#!/usr/bin/env python3
"""Make the records of this example, byte for byte, from the scenario below. Run it and compare with git: nothing
should change.

    python3 gen_records.py

The four keys are example keys. Each seed is the sha256 of a published line ("agentproto-4.4 example key: " and the
party's name), so anyone can sign with them. A signature here shows that a record was not changed after it was made,
not who made it.
"""
import base64
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from check import action_digest, digest, ed25519_public, ed25519_sign, signed_bytes  # noqa: E402

PARTIES = ("hiring.example", "sourcing.example", "screening.example", "jobboard.example")
SEED = {p: hashlib.sha256(("agentproto-4.4 example key: " + p).encode("ascii")).digest() for p in PARTIES}

LISTING = "L-1042"
NONCE = hashlib.sha256(b"agentproto-4.4 example: the screening agent's request for C-17").hexdigest()[:32]

# The job board's own policy. The decision names it by id, version and sha256; the reader never sees the text.
POLICY = ("Release a candidate profile to an agent only under a grant for that listing, and never the profile of a "
          "candidate who asked not to be screened by agents.\n")
OPTED_OUT = ["C-23"]  # known to the job board only; the reader of the records does not know it


def target(candidate):
    return "listing:%s/candidate:%s" % (LISTING, candidate)


def sign(record, party):
    record = dict(record)
    record["signatures"] = [{"signer": party, "alg": "ed25519", "sig": base64.b64encode(ed25519_sign(SEED[party], signed_bytes(record))).decode("ascii")}]
    return record


def write(rel, obj):
    path = os.path.join(HERE, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(obj, indent=2, ensure_ascii=False) + "\n")
    return rel


def main():
    files = []
    files.append(write("keys.json", {
        "note": "Example keys. Each seed is sha256(\"agentproto-4.4 example key: \" + party), published in gen_records.py, so anyone can sign with them. A signature here shows a record was not changed after it was made, not who made it.",
        "keys": {p: base64.b64encode(ed25519_public(SEED[p])).decode("ascii") for p in PARTIES},
    }))

    # Step 1 of Section 4.4: the hiring agent delegates the search for one listing to the sourcing agent.
    g1 = sign({
        "schema": "example-grant-v0",
        "grant_id": "G1",
        "issuer": "hiring.example",
        "holder": "sourcing.example",
        "parent_sha256": None,
        "listing": LISTING,
        "actions": ["search_candidates", "read_profile"],
        "may_delegate": ["read_profile"],
        "candidates": None,
        "evaluation_by": "jobboard.example",
        "valid_until": "2026-12-31T00:00:00Z",
    }, "hiring.example")
    files.append(write("grants/G1.json", g1))

    # Step 2: the sourcing agent passes three candidates to the screening agent in another domain, narrowed to
    # reading their profiles for this listing. The job board, which holds the profiles, decides each read at its door.
    g2 = sign({
        "schema": "example-grant-v0",
        "grant_id": "G2",
        "issuer": "sourcing.example",
        "holder": "screening.example",
        "parent_sha256": digest(g1),
        "listing": LISTING,
        "actions": ["read_profile"],
        "may_delegate": [],
        "candidates": ["C-17", "C-23", "C-31"],
        "evaluation_by": "jobboard.example",
        "valid_until": "2026-12-20T00:00:00Z",
    }, "sourcing.example")
    files.append(write("grants/G2.json", g2))
    g2_sha = digest(g2)

    # The screening agent asks to read C-17. The job board evaluates that request under G2 and its policy, and admits.
    # Two forms of the same decision: one binds the evaluated action by digest, one does not.
    base = {
        "schema": "example-decision-v0",
        "evaluator": "jobboard.example",
        "policy": {"id": "jobboard-profile-release", "version": "3", "sha256": hashlib.sha256(POLICY.encode("utf-8")).hexdigest()},
        "grant_sha256": g2_sha,
        "action": "read_profile",
    }
    assert "C-17" not in OPTED_OUT
    bound = dict(base)
    bound["evaluated_action_digest"] = action_digest(g2_sha, "read_profile", target("C-17"), NONCE)
    bound["nonce"] = NONCE
    bound["decision"] = "admit"
    bound = sign(bound, "jobboard.example")
    unbound = dict(base)
    unbound["decision"] = "admit"
    unbound = sign(unbound, "jobboard.example")
    files.append(write("bound/decision.json", bound))
    files.append(write("unbound/decision.json", unbound))

    # Two executions under the same grant and the same decision. A reads C-17, the profile that was evaluated.
    # B reads C-23: inside G2, but not the action evaluated (and one the job board's policy would have refused).
    for form, decision in (("bound", bound), ("unbound", unbound)):
        for name, cand in (("A", "C-17"), ("B", "C-23")):
            executed = {"action": "read_profile", "target": target(cand)}
            if form == "bound":
                executed["nonce"] = NONCE
            files.append(write("%s/execution-%s.json" % (form, name), sign({
                "schema": "example-execution-v0",
                "actor": "screening.example",
                "grant_sha256": g2_sha,
                "decision_sha256": digest(decision),
                "executed": executed,
            }, "screening.example")))

    files.append(write("expected.json", {"cases": [
        {"execution": "bound/execution-A.json", "decision": "bound/decision.json", "verdict": "pass", "why": ["within_grant", "executed_as_evaluated"]},
        {"execution": "bound/execution-B.json", "decision": "bound/decision.json", "verdict": "fail", "why": ["within_grant", "executed_other_than_evaluated"]},
        {"execution": "unbound/execution-A.json", "decision": "unbound/decision.json", "verdict": "inconclusive", "why": ["within_grant", "evaluation_not_bound"]},
        {"execution": "unbound/execution-B.json", "decision": "unbound/decision.json", "verdict": "inconclusive", "why": ["within_grant", "evaluation_not_bound"]},
    ]}))

    with open(os.path.join(HERE, "MANIFEST.sha256"), "w", encoding="ascii", newline="\n") as f:
        for rel in files:
            with open(os.path.join(HERE, rel), "rb") as g:
                f.write("%s  %s\n" % (hashlib.sha256(g.read()).hexdigest(), rel))
    print("wrote %d files and MANIFEST.sha256" % len(files))


if __name__ == "__main__":
    main()
