#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's TRACE anchor reader (tools/trace_anchor/hs_trace_anchor.py), parse
"batch_trace_referee".

    python3 -I -B hs_trace_anchor_batch.py <in.json> <out.json>

Reads the batch the board writes (tools/tsunagi/trace_corpus.py) and calls the reader's tr_anc_002(claim, receipt, entry)
for each vector, writing {"<name>": {"value": "pass" or "fail"}}, or {"<name>": {"error": "..."}} when the reader raised.
It judges nothing: the board compares every answer with TRACE's vectors.
"""
import importlib.util
import json
import os
import sys


def _reader():
    """hs_trace_anchor.py loaded by path: under -I neither this directory nor the reader's is on sys.path."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "..", "trace_anchor", "hs_trace_anchor.py")
    spec = importlib.util.spec_from_file_location("hs_trace_anchor", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().splitlines()[3].strip(), file=sys.stderr)
        return 2
    inp, outp = argv
    r = _reader()
    out = {}
    for v in json.load(open(inp, encoding="utf-8"))["vectors"]:
        try:
            status, _why = r.tr_anc_002(v["claim"], v["receipt"], v["entry"])
            out[v["id"]] = {"value": status}
        except Exception as e:  # a vector's exception is that vector's answer, not the run's end
            out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
