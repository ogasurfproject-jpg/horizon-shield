#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's independent reader of rvr-canonical-json-v0, the canonical JSON of ERC-8404
(tools/erc8404/rvr_reader.py).

    python3 -I rvr_reader_batch.py <in.json> <out.json>

Reads the batch the board writes, [{"name": "<case>", "input": "<a JSON text>"}, ...], and writes one answer a case:
{"<case>": {"canonical_hex": "<the canonical UTF-8 bytes, lower case hex>"}} or {"<case>": {"rejected": true, "why": "..."}}.
The adapter only calls the reader and writes what it returns; the board compares the answers with the corpus itself.
"""
import importlib.util
import json
import os
import sys


def _reader():
    """rvr_reader.py loaded by path: under -I neither this directory nor the reader's is on sys.path."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "..", "erc8404", "rvr_reader.py")
    spec = importlib.util.spec_from_file_location("rvr_reader", path)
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
    for c in json.load(open(inp, encoding="utf-8")):
        try:
            out[c["name"]] = {"canonical_hex": r.canonical_bytes(c["input"]).hex()}
        except r.Rejected as e:
            out[c["name"]] = {"rejected": True, "why": str(e)[:200]}
        except Exception as e:  # a crash is recorded as this case's answer, never hidden
            out[c["name"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:160])}
    with open(outp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=True, sort_keys=True)
    print("wrote %d answers (rvr_reader)" % len(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
