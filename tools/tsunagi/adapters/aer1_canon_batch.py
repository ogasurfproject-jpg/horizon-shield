#!/usr/bin/env python3
"""TSUNAGI batch adapter for the serializer of AER-1's Python conformance runner (zambodotdev/aer-1, conformance.py), on
the corpus a2a-task-evidence-canon-v0/codepoint-ascii-integer.

    cd <aer-1 checkout> && python3 -I -B aer1_canon_batch.py conformance.py <in.json> <out.json>

conformance.py serializes with _canonical_json_bytes(value), the canonical JSON of the draft's Section 7.1 as the runner
writes it: member names by code point, no whitespace, ensure_ascii escaping, an integral float written as an integer.
The runner runs its corpus only under __main__, so loading the file as a module defines its functions and runs nothing
else; this adapter loads it so and calls that function. For each case of the batch the board writes,
[{"name": "<case>", "input": "<a JSON text>"}, ...], it parses the input with json.loads and writes
{"<case>": {"canonical_hex": "<lower case hex>"}}; a case the function raises on is {"<case>": {"error": "..."}}. If the
file no longer defines the function, the adapter says so and exits 3, so the cell shows the board's adapter needs
updating rather than a wrong answer. The board compares every answer with the corpus itself; this adapter decides
nothing. The SHA-256 of the file it loaded is printed to stderr. Python standard library only.
"""
import hashlib
import importlib.util
import json
import os
import sys

FUNCTION = "_canonical_json_bytes"


def main():
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    runner, inp, outp = sys.argv[1:]
    runner = os.path.abspath(runner)
    with open(runner, "rb") as fh:
        print("aer1_canon_batch: %s sha256 %s" % (os.path.basename(runner), hashlib.sha256(fh.read()).hexdigest()),
              file=sys.stderr)
    spec = importlib.util.spec_from_file_location("aer1_conformance", runner)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    fn = getattr(mod, FUNCTION, None)
    if not callable(fn):
        print("aer1_canon_batch: %s defines no %s; the board's adapter needs updating"
              % (os.path.basename(runner), FUNCTION), file=sys.stderr)
        return 3
    out = {}
    with open(inp, encoding="utf-8") as fh:
        cases = json.load(fh)
    for c in cases:
        try:
            b = fn(json.loads(c["input"]))
            if not isinstance(b, (bytes, bytearray)):
                raise TypeError("%s returned %s, not bytes" % (FUNCTION, type(b).__name__))
            out[c["name"]] = {"canonical_hex": bytes(b).hex()}
        except Exception as e:  # a failure is recorded as this case's answer, never hidden
            out[c["name"]] = {"error": ("%s: %s" % (type(e).__name__, e))[:200]}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
