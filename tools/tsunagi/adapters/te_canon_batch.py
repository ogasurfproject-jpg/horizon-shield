#!/usr/bin/env python3
"""TSUNAGI batch adapter for this project's serializations of a2a-task-evidence-canon-v0
(workers/a2a-task-evidence/canon-v0/canon.py), on the corpus of one named rule.

    cd tools/tsunagi/adapters && python3 -I te_canon_batch.py <rule> <in.json> <out.json>
        (rule: reference, rfc8785 or codepoint-ascii-integer)

For each case of the batch the board writes, [{"name": "<case>", "input": "<a JSON text>"}, ...], it parses the input
and serializes it under the rule's form, and writes {"<case>": {"canonical_hex": "<lower case hex>"}}. An input the
module refuses (a lone surrogate, a non-finite number, an integer outside the double range) is
{"<case>": {"rejected": true, "why": "..."}}; any other exception is {"<case>": {"error": "..."}}. The board compares
every answer with the corpus itself; this adapter decides nothing. Python standard library only.
"""
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MODULE = os.path.join(HERE, "..", "..", "..", "workers", "a2a-task-evidence", "canon-v0", "canon.py")
FORMS = {"reference": ("ascii-lower", "python-repr", "code-point"), "rfc8785": ("utf8", "ecmascript", "utf16"),
         "codepoint-ascii-integer": ("ascii-lower", "ecmascript", "code-point")}


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in FORMS:
        print(__doc__, file=sys.stderr)
        return 2
    rule, inp, outp = sys.argv[1:]
    spec = importlib.util.spec_from_file_location("hs_te_canon", MODULE)
    canon = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(canon)
    with open(MODULE, "rb") as fh:
        print("te_canon_batch: canon.py sha256 %s, rule %s" % (hashlib.sha256(fh.read()).hexdigest(), rule),
              file=sys.stderr)
    out = {}
    with open(inp, encoding="utf-8") as fh:
        cases = json.load(fh)
    for c in cases:
        try:
            out[c["name"]] = {"canonical_hex": canon.canonical_bytes(c["input"], *FORMS[rule]).hex()}
        except (ValueError, TypeError) as e:
            out[c["name"]] = {"rejected": True, "why": ("%s: %s" % (type(e).__name__, e))[:200]}
        except Exception as e:  # a crash is recorded as this case's answer, never hidden
            out[c["name"]] = {"error": ("%s: %s" % (type(e).__name__, e))[:200]}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
