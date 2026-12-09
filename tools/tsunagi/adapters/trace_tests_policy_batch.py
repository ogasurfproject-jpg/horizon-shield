#!/usr/bin/env python3
"""TSUNAGI batch adapter for TRACE's own TR-POL-003 check (parse "batch_trace_referee"): trace_tests.modules.tr_pol.check.

    python3 -I -B trace_tests_policy_batch.py <trace-spec checkout> <in.json> <out.json>

Reads TRACE's policy-resolution vectors as the board writes them (tools/tsunagi/trace_corpus.py,
trace-policy-resolution-v1). It writes the policy directory the batch hands it (the manifest resolutions.json and the
bundles, each its exact bytes) to a temporary folder and resolves a cited URI the way TRACE's own test does
(conformance/tests/test_policy_resolution.py): the manifest's path for the URI, then the bytes of that file, so a URI the
manifest lacks and a file that is not there both raise. With the checkout's conformance/src on the path it gives each
record to tr_pol.check as TRACE's runner does (the TRACE fields from loader.extract_trace, format "trace"), with that
resolver and the vector's expected policy hash, and answers the status of the TR-POL-003 finding as
{"<name>": {"value": "pass", "fail", "skip", "unverified" or another status}}, or {"<name>": {"error": "..."}} when the
check raised or gave no TR-POL-003 finding. It judges nothing: the board compares every answer with TRACE's vectors.
"""
import base64
import json
import os
import sys
import tempfile


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    impl, inp, outp = argv
    sys.path.insert(0, os.path.join(os.path.abspath(impl), "conformance", "src"))
    b = json.load(open(inp, encoding="utf-8"))
    out = {}
    with tempfile.TemporaryDirectory(prefix="trace-policy-") as root:
        for rel, data in b["policy_dir"].items():
            p = os.path.join(root, *rel.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as fh:
                fh.write(base64.b64decode(data))
        with open(os.path.join(root, "resolutions.json"), encoding="utf-8") as fh:
            manifest = json.load(fh)

        def resolve(uri):
            with open(os.path.join(root, *manifest[uri].split("/")), "rb") as fh:
                return fh.read()
        try:
            from trace_tests.loader import extract_trace
            from trace_tests.modules import tr_pol
        except Exception as e:  # the module did not load: every vector says why
            why = "the check did not load: %s: %s" % (type(e).__name__, str(e)[:200])
            out = {v["id"]: {"error": why} for v in b["vectors"]}
        else:
            for v in b["vectors"]:
                try:
                    findings = tr_pol.check(extract_trace(v["record"], "trace"), policy_resolver=resolve,
                                            expected_policy_hash=v["expected_policy_hash"])
                    f = next((f for f in findings if f.code == "TR-POL-003"), None)
                    out[v["id"]] = {"error": "no TR-POL-003 finding"} if f is None else {"value": f.status.value}
                except Exception as e:  # a vector's exception is that vector's answer, not the run's end
                    out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
