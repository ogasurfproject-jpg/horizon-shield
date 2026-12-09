#!/usr/bin/env python3
"""TSUNAGI batch adapter for TRACE's own TR-SIG check (parse "batch_trace_referee"): trace_tests.modules.tr_sig.check.

    python3 -I -B trace_tests_sig_batch.py <trace-spec checkout> <in.json> <out.json>

Reads TRACE's canonicalization vectors as the board writes them (tools/tsunagi/trace_corpus.py, trace-canonicalization-v1)
and, with the checkout's conformance/src on the path, gives each record to tr_sig.check the way TRACE's runner does
(conformance/src/trace_tests/runner.py: the TRACE fields from loader.extract_trace, the record, format "trace", level 0).
The answer for a vector is the status of its TR-SIG-005 finding, the signature's, as {"<name>": {"value": "pass" or "fail"
or another status}}, or {"<name>": {"error": "..."}} when the check raised or gave no TR-SIG-005 finding. The check uses
rfc8785 and cryptography, which the board's job installs at pinned versions. It judges nothing: the board compares every
answer with TRACE's vectors.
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
        from trace_tests.loader import extract_trace
        from trace_tests.modules import tr_sig
    except Exception as e:  # the module did not load: every vector says why
        why = "the check did not load: %s: %s" % (type(e).__name__, str(e)[:200])
        out = {v["id"]: {"error": why} for v in b["vectors"]}
    else:
        for v in b["vectors"]:
            try:
                findings = tr_sig.check(extract_trace(v["record"], "trace"), v["record"], "trace", level=0)
                f = next((f for f in findings if f.code == "TR-SIG-005"), None)
                if f is None:
                    out[v["id"]] = {"error": "no TR-SIG-005 finding"}
                else:
                    out[v["id"]] = {"value": f.status.value}
            except Exception as e:  # a vector's exception is that vector's answer, not the run's end
                out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
