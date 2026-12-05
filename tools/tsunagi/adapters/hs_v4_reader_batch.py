#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's reader of the bounded subject in the ERC-8404 V4 candidate's lab
(tools/erc8404/hs_v4_reader.py).

    python3 -I hs_v4_reader_batch.py <in.json> <out.json>

Reads the batch the board writes (the lab's rows, one JSON array) and writes one answer a row id:
{"<row id>": {"reportHex": ..., "resultHex": ... or null, "trace": [...]}}, or {"<row id>": {"error": "..."}} when the
reader raised. The adapter only calls the reader's evaluate() and writes what it returns; the board compares the answers
with the lab's itself (v4lab_corpus.py).
"""
import importlib.util
import json
import os
import sys


def _reader():
    """hs_v4_reader.py loaded by path: under -I neither this directory nor the reader's is on sys.path. The reader puts
    its own directory on sys.path for rvr_reader.py, which sits beside it."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "..", "erc8404", "hs_v4_reader.py")
    spec = importlib.util.spec_from_file_location("hs_v4_reader", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    inp, outp = sys.argv[1:]
    r = _reader()
    out = {}
    for n, row in enumerate(json.load(open(inp, encoding="utf-8"))):
        key = row.get("id") if isinstance(row, dict) and isinstance(row.get("id"), str) else "row-%d" % n
        try:
            a = r.evaluate(row)
            out[key] = {"reportHex": a["reportHex"], "resultHex": a["resultHex"], "trace": a["trace"]}
        except Exception as e:  # a crash is recorded as this row's answer, never hidden
            out[key] = {"error": "%s: %s" % (type(e).__name__, str(e)[:160])}
    with open(outp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=True, sort_keys=True)
    print("wrote %d answers (hs_v4_reader)" % len(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
