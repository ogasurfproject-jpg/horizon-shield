#!/usr/bin/env python3
"""TSUNAGI batch adapter for TRACE's own TR-ANC-002 check (parse "batch_trace_referee"): trace_tests.modules.tr_anc.check.

    python3 -I -B trace_tests_anchor_batch.py <trace-spec checkout> <in.json> <out.json>

Reads the batch the board writes (tools/tsunagi/trace_corpus.py) and, with the checkout's conformance/src on the path,
calls tr_anc.check(claim, receipt=..., entry=...) for each vector the way TRACE's own test does
(conformance/tests/test_anchor_vectors.py). The answer for a vector is the status of its TR-ANC-002 finding, as
{"<name>": {"value": "pass" or "fail" or another status}}, or {"<name>": {"error": "..."}} when the check raised or gave no
TR-ANC-002 finding. It judges nothing: the board compares every answer with TRACE's vectors.
"""
import json
import os
import sys


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    impl, inp, outp = argv
    sys.path.insert(0, os.path.join(os.path.abspath(impl), "conformance", "src"))
    b = json.load(open(inp, encoding="utf-8"))
    out = {}
    try:
        from trace_tests.modules import tr_anc
    except Exception as e:  # the module did not load: every vector says why
        why = "the check did not load: %s: %s" % (type(e).__name__, str(e)[:200])
        out = {v["id"]: {"error": why} for v in b["vectors"]}
    else:
        for v in b["vectors"]:
            try:
                findings = tr_anc.check(v["claim"], receipt=v["receipt"], entry=v["entry"])
                f = next((f for f in findings if f.code == "TR-ANC-002"), None)
                if f is None:
                    out[v["id"]] = {"error": "no TR-ANC-002 finding"}
                else:
                    out[v["id"]] = {"value": f.status.value}
            except Exception as e:  # a vector's exception is that vector's answer, not the run's end
                out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
