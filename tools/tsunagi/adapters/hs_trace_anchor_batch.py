#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's TRACE anchor reader (tools/trace_anchor/hs_trace_anchor.py), parse
"batch_trace_referee".

    python3 -I -B hs_trace_anchor_batch.py <in.json> <out.json>

Reads a batch the board writes (tools/tsunagi/trace_corpus.py). On TRACE's anchor inclusion vectors it calls the reader's
tr_anc_002(claim, receipt, entry) for each vector, writing {"<name>": {"value": "pass" or "fail"}}. On a group of the TRACE
registry's portable verifier corpus it calls registry_batch_inclusion(input) for each batch_inclusion case, writing
{"<case id>": {"value": true or false}}; the reader reads no other operation, and a case of another one is answered as an
error. Where the reader raised, the answer is {"error": "..."}. It judges nothing: the board compares every answer with the
corpus.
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
    batch = json.load(open(inp, encoding="utf-8"))
    out = {}
    if batch.get("schema") == "tsunagi-trace-registry-batch-v1":
        for c in batch["cases"]:
            try:
                if c["operation"] != "batch_inclusion":
                    raise ValueError("this reader does not read the operation %s" % c["operation"])
                out[c["id"]] = {"value": r.registry_batch_inclusion(c["input"])[0]}
            except Exception as e:  # a case's exception is that case's answer, not the run's end
                out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    else:
        for v in batch["vectors"]:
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
