#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's TRACE checkpoint reader (tools/trace_anchor/hs_trace_checkpoint.py), parse
"batch_trace_referee".

    python3 -I -B hs_trace_checkpoint_batch.py <in.json> <out.json>

Reads a group of the TRACE registry's portable verifier corpus as the board writes it (tools/tsunagi/trace_corpus.py) and
calls the reader's registry_mmr_inclusion, registry_mmr_consistency or registry_checkpoint_signature on each case's
input, by its operation, writing {"<case id>": {"value": true or false}}. The reader reads no other operation, and a case
of another one is answered as an error, as is a case where the reader raised. It judges nothing: the board compares
every answer with the corpus.
"""
import importlib.util
import json
import os
import sys


def _reader():
    """hs_trace_checkpoint.py loaded by path: under -I neither this directory nor the reader's is on sys.path."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "..", "trace_anchor", "hs_trace_checkpoint.py")
    spec = importlib.util.spec_from_file_location("hs_trace_checkpoint", path)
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
    for c in json.load(open(inp, encoding="utf-8"))["cases"]:
        try:
            if c["operation"] not in r.READERS:
                raise ValueError("this reader does not read the operation %s" % c["operation"])
            out[c["id"]] = {"value": r.READERS[c["operation"]](c["input"])[0]}
        except Exception as e:  # a case's exception is that case's answer, not the run's end
            out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
