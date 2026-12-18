#!/usr/bin/env python3
"""TSUNAGI batch adapter for the A2A Task Evidence reference implementation (action-state-group/capsule-evidence,
formerly capsule-emit; examples/a2a-task-evidence), on the corpus of the rule it implements: a2a-task-evidence-canon-v0/reference
before its commit e81057b (2026-12-16), a2a-task-evidence-canon-v0/rfc8785 from it.

    cd <capsule-emit checkout> && .tsunagi-venv/bin/python -I -B capsule_emit_te_batch.py \\
        examples/a2a-task-evidence <in.json> <out.json>

The row's setup makes the virtual environment and installs the checkout's own Python package into it, the way the
example's README says, and the rfc8785 library its evidence_extension.py imports from e81057b; this adapter installs
nothing. For each case of the batch the board writes,
[{"name": "<case>", "input": "<a JSON text>"}, ...], it

  1. parses the input with json.loads, as a verifier reads the bundle it was handed;
  2. calls the implementation's canonical_json_digest on the value and keeps the bytes that function hands to
     hashlib.sha256 (the corpus is bytes, the function returns their digest), and requires the returned digest to be
     the SHA-256 of those bytes;
  3. calls the implementation's verify_evidence_bundle on a bundle that carries the value as taskEvidencePayload and
     that digest as evidenceId, and requires its contentBinding to be PASS.

It writes {"<case>": {"canonical_hex": "<lower case hex>"}}; a step that fails is {"<case>": {"error": "..."}}. The
board compares every answer with the corpus itself; this adapter decides nothing. The SHA-256 of the two modules it ran
is printed to stderr.
"""
import copy
import hashlib
import json
import os
import sys


def main():
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    example, inp, outp = sys.argv[1:]
    example = os.path.abspath(example)
    sys.path.insert(0, example)
    import evidence_extension as ee
    from verifier import ObservedTaskContext, TrustConfig, verify_evidence_bundle
    for m in ("evidence_extension.py", "verifier.py"):
        with open(os.path.join(example, m), "rb") as fh:
            print("capsule_emit_te_batch: %s sha256 %s" % (m, hashlib.sha256(fh.read()).hexdigest()), file=sys.stderr)
    real = hashlib.sha256
    out = {}
    with open(inp, encoding="utf-8") as fh:
        cases = json.load(fh)
    for c in cases:
        try:
            value = json.loads(c["input"])
            seen = []

            def recorder(data=b"", *a, **kw):
                seen.append(bytes(data))
                return real(data, *a, **kw)

            hashlib.sha256 = recorder
            try:
                digest = ee.canonical_json_digest(copy.deepcopy(value))
            finally:
                hashlib.sha256 = real
            if len(seen) != 1 or real(seen[0]).hexdigest() != digest:
                raise RuntimeError("canonical_json_digest did not hash exactly one byte string whose digest it returned")
            observed = ObservedTaskContext(
                authority=str(value.get("authority")), task_id=str(value.get("taskId")),
                context_id=str(value.get("contextId")), terminal_state=str(value.get("terminalState")),
                non_evidence_artifact_ids=frozenset(a.get("artifactId") for a in value.get("nonEvidenceArtifacts", [])))
            res = verify_evidence_bundle({"taskEvidencePayload": copy.deepcopy(value), "evidenceId": digest},
                                         observed_task=observed, trust=TrustConfig())
            if res.state("contentBinding") != "PASS":
                raise RuntimeError("verify_evidence_bundle's contentBinding is %s on the digest canonical_json_digest "
                                   "returned" % res.state("contentBinding"))
            out[c["name"]] = {"canonical_hex": seen[0].hex()}
        except Exception as e:  # a failure is recorded as this case's answer, never hidden
            out[c["name"]] = {"error": ("%s: %s" % (type(e).__name__, e))[:200]}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
