#!/usr/bin/env python3
"""TSUNAGI batch adapter for Pavlo Tvardovskyi's Python implementation of RVR v0
(pipavlo82/recomputable-verification-receipts, conformance/rvr-v0/adapter.py), on the corpus
erc8404-rvr-canonical-json-v0.

    cd <the implementation checkout> && python3 -I -B rvr_pavlo_py_batch.py <in.json> <out.json>

For each case of the batch the board writes, [{"name": "<case>", "input": "<a JSON text>"}, ...], it calls the
implementation's own functions, unchanged and in the order the implementation itself uses them:
strict_json_loads(text), then canonical_bytes(value). It writes {"<case>": {"canonical_hex": "<lower case hex>"}}.
An RvrError from either (the implementation's StrictJsonError or CanonicalizationError) is a refusal,
{"<case>": {"rejected": true, "why": "<class>: <message>"}}; any other exception is {"<case>": {"error": "..."}}.
The board compares every answer with the corpus itself; this adapter decides nothing.

The module is loaded by path from the checkout, so nothing is installed and nothing in the checkout is written. The
sha256 of the module it ran is printed to stderr. Python standard library only.
"""
import hashlib
import importlib.util
import json
import os
import sys

MODULE = os.path.join("conformance", "rvr-v0", "adapter.py")


def _implementation():
    path = os.path.join(os.getcwd(), MODULE)
    spec = importlib.util.spec_from_file_location("pipavlo82_rvr_v0_adapter", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for name in ("strict_json_loads", "canonical_bytes", "RvrError"):
        if not hasattr(mod, name):
            raise SystemExit("%s has no %s" % (MODULE, name))
    with open(path, "rb") as fh:
        print("rvr_pavlo_py_batch: %s sha256 %s" % (MODULE, hashlib.sha256(fh.read()).hexdigest()), file=sys.stderr)
    return mod


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    inp, outp = sys.argv[1:]
    impl = _implementation()
    out = {}
    with open(inp, encoding="utf-8") as fh:
        cases = json.load(fh)
    for c in cases:
        try:
            value = impl.strict_json_loads(c["input"])
            out[c["name"]] = {"canonical_hex": impl.canonical_bytes(value).hex()}
        except impl.RvrError as e:
            out[c["name"]] = {"rejected": True, "why": ("%s: %s" % (type(e).__name__, e))[:200]}
        except Exception as e:  # a crash is recorded as this case's answer, never hidden
            out[c["name"]] = {"error": ("%s: %s" % (type(e).__name__, e))[:200]}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
