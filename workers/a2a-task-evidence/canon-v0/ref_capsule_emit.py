# SPDX-License-Identifier: Apache-2.0
"""Runs the A2A Task Evidence reference implementation on vectors.json and writes a report check_vectors.py scores.

    python3 -I ref_capsule_emit.py <capsule-emit checkout>/examples/a2a-task-evidence vectors.json report.json

It imports the implementation from its own checkout (installed the way its README says, in GitHub Actions only) and
asks two things of every vector that has outputs: the evidenceId its canonical_json_digest derives from the parsed
input, and the contentBinding verdict its verify_evidence_bundle gives on a bundle that carries the parsed input as the
taskEvidencePayload and each output's SHA-256 in turn as the evidenceId. The bundle carries nothing else, so the other
nine properties report what is absent; only contentBinding is read.
"""
import copy
import json
import sys


def main(example_dir, vectors_path, out_path):
    sys.path.insert(0, example_dir)
    from evidence_extension import canonical_json_digest
    from verifier import ObservedTaskContext, TrustConfig, verify_evidence_bundle

    doc = json.load(open(vectors_path, encoding="utf-8"))
    report = {"implementation": "capsule-emit examples/a2a-task-evidence (canonical_json_digest, verify_evidence_bundle)",
              "answers": {}, "content_binding": {}}
    for v in doc["vectors"]:
        if "outputs" not in v:
            continue
        payload = json.loads(v["input_text"])
        try:
            report["answers"][v["id"]] = {"sha256": canonical_json_digest(copy.deepcopy(payload))}
        except Exception as e:  # noqa: BLE001 - a refusal is an answer
            report["answers"][v["id"]] = {"refused": "%s: %s" % (type(e).__name__, e)}
        observed = ObservedTaskContext(
            authority=str(payload.get("authority")), task_id=str(payload.get("taskId")),
            context_id=str(payload.get("contextId")), terminal_state=str(payload.get("terminalState")),
            non_evidence_artifact_ids=frozenset(a.get("artifactId") for a in payload.get("nonEvidenceArtifacts", [])))
        states = {}
        for o in v["outputs"]:
            bundle = {"taskEvidencePayload": copy.deepcopy(payload), "evidenceId": o["sha256"]}
            try:
                states[o["sha256"]] = verify_evidence_bundle(bundle, observed_task=observed,
                                                             trust=TrustConfig()).state("contentBinding")
            except Exception as e:  # noqa: BLE001
                states[o["sha256"]] = "error: %s" % type(e).__name__
        report["content_binding"][v["id"]] = states
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print("wrote", out_path, "for", len(report["answers"]), "vectors")


if __name__ == "__main__":
    main(*sys.argv[1:4])
