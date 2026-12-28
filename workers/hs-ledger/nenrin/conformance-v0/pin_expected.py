#!/usr/bin/env python3
"""Write pinned/expected.json and pinned-s28/expected.json from the two reference verifiers (npm and PyPI).

Refuses to write when the two disagree on any bundle or either raises: a pinned signature is one both references
already give, so pinning never changes behaviour. Run after make_pinned.mjs or make_pinned_s28.mjs, only when adding
cases. pinned/ holds the 45 bundles published with TSUNAGI v0.1.0 to v0.3.0 and is rewritten byte for byte as it is;
pinned-s28/ holds the 27 of the 2026-12-28 conformance run.
  python3 pin_expected.py
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import differential as d  # noqa: E402


NOTES = {
    "pinned": "edge rules pinned from the 2026-10-12 triage (S1 to S12 in VERIFIER.md) and the 2026-12-07 blind run (s13_*: GAPS G1 to G16 and the unsigned open grant). Not part of the conformance condition at the top of VERIFIER.md; a check you can run.",
    "strict-1": "delegation_rules strict-1 (VERIFIER.md section 5A, verifier_version 0.2.0): the key itself (strict-1, null, and values no verifier knows: unknown_delegation_rules), (a) party identifiers (party_id_missing), (b) party continuity (party_gap), (c) object and array verdicts compared by canonical form. Each bundle carries its own delegation_rules. Not part of the conformance condition at the top of VERIFIER.md; a check you can run.",
    "pinned-s28": "the 2026-12-28 conformance run (s28_*): hop and conduct read one way (the observation {} and its variants, no report before verifier_version 0.1.9), the edge-z candidates, Party continuity (accepted, a known weakness of v0), and the readings VERIFIER.md section 5 writes down (GAPS B4 to B14, a missing bundle task_id against records whose task_id is missing). Not part of the conformance condition at the top of VERIFIER.md; a check you can run.",
}


def pin(folder):
    meta = json.load(open(os.path.join(HERE, folder, "cases.json")))
    cases = [{"name": m["name"], "bundle": json.load(open(os.path.join(HERE, folder, "fixtures", m["name"] + ".json")))} for m in meta]
    js, py = d.run_js(cases), d.run_py(cases)
    bad = [c["name"] for c in cases if js[c["name"]] != py[c["name"]] or "error" in js[c["name"]]]
    if bad:
        print("NOT WRITTEN " + folder + "/expected.json, the references disagree or raise on: " + ", ".join(bad))
        return 1
    out = {
        "schema": "nenrin-interop-expected-v0",
        "version": "0.1.0",
        "verifier": "nenrin-provenance-verify-v0 (sdk/nenrin_verify.mjs, npm: nenrin-verify; and the PyPI port)",
        "note": NOTES[folder],
        "cases": {m["name"]: {"intent": m["intent"], "expect": js[m["name"]]} for m in meta},
    }
    with open(os.path.join(HERE, folder, "expected.json"), "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print("wrote %s/expected.json, %d cases, npm and PyPI agree on every one" % (folder, len(meta)))
    return 0


def main():
    rc = 0
    for folder in ("pinned", "pinned-s28", "strict-1"):
        rc |= pin(folder)
    return rc


if __name__ == "__main__":
    sys.exit(main())
