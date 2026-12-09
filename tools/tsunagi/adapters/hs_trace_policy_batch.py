#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's TR-POL-003 reader (tools/trace_anchor/hs_trace_policy.py), parse
"batch_trace_referee".

    python3 -I -B hs_trace_policy_batch.py <in.json> <out.json>

Reads TRACE's policy-resolution vectors as the board writes them (tools/tsunagi/trace_corpus.py,
trace-policy-resolution-v1), writes the policy directory the batch hands it to a temporary folder, and calls the reader's
tr_pol_003(record, dir_resolver(folder), expected_policy_hash) for each vector, writing {"<name>": {"value": status}}. A
vector where the reader raised is answered as an error. It judges nothing: the board compares every answer with TRACE's
vectors.
"""
import base64
import importlib.util
import json
import os
import sys
import tempfile


def _reader():
    """hs_trace_policy.py loaded by path: under -I neither this directory nor the reader's is on sys.path."""
    here = os.path.dirname(os.path.abspath(__file__))
    spec = importlib.util.spec_from_file_location("hs_trace_policy", os.path.join(here, "..", "..", "trace_anchor", "hs_trace_policy.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().splitlines()[3].strip(), file=sys.stderr)
        return 2
    inp, outp = argv
    r = _reader()
    b = json.load(open(inp, encoding="utf-8"))
    out = {}
    with tempfile.TemporaryDirectory(prefix="hs-trace-policy-") as root:
        for rel, data in b["policy_dir"].items():
            p = os.path.join(root, *rel.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as fh:
                fh.write(base64.b64decode(data))
        resolve = r.dir_resolver(root)
        for v in b["vectors"]:
            try:
                out[v["id"]] = {"value": r.tr_pol_003(v["record"], resolve, v["expected_policy_hash"])[0]}
            except Exception as e:  # a vector's exception is that vector's answer, not the run's end
                out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
