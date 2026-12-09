#!/usr/bin/env python3
"""TSUNAGI batch adapter for the TRACE registry's own signature check, trace_verify.verify_claim_signature (parse
"batch_trace_referee").

    python3 -I -B trace_verify_record_batch.py <trace-registry checkout> <in.json> <out.json>

Reads TRACE's canonicalization vectors as the board writes them (tools/tsunagi/trace_corpus.py, trace-canonicalization-v1)
and, with the checkout's src/ on the path, calls verify_claim_signature(record, record["cnf"]["jwk"]) for each record: the
registry's check of a claim's embedded signature (RFC 8785 body, Ed25519), given the key the record itself carries. True is
"pass" and False is "fail"; the function raises ValueError on a malformed input, and that, any other exception, or a
record with no cnf.jwk object is that vector's {"error": ...}. The check uses rfc8785 and cryptography, which the board's
job installs at pinned versions. It judges nothing: the board compares every answer with TRACE's vectors.
"""
import json
import os
import sys


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[3].strip(), file=sys.stderr)
        return 2
    impl, inp, outp = argv
    sys.path.insert(0, os.path.join(os.path.abspath(impl), "src"))
    b = json.load(open(inp, encoding="utf-8"))
    out = {}
    try:
        from trace_verify._signature import verify_claim_signature
    except Exception as e:  # the module did not load: every vector says why
        why = "the check did not load: %s: %s" % (type(e).__name__, str(e)[:200])
        out = {v["id"]: {"error": why} for v in b["vectors"]}
    else:
        for v in b["vectors"]:
            rec = v["record"]
            try:
                cnf = rec.get("cnf") if isinstance(rec, dict) else None
                jwk = cnf.get("jwk") if isinstance(cnf, dict) else None
                if not isinstance(jwk, dict):
                    raise ValueError("the record carries no cnf.jwk object")
                out[v["id"]] = {"value": "pass" if verify_claim_signature(rec, jwk) is True else "fail"}
            except Exception as e:  # a vector's exception is that vector's answer, not the run's end
                out[v["id"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
