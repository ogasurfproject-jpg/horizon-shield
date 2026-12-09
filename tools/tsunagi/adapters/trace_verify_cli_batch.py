#!/usr/bin/env python3
"""TSUNAGI batch adapter for the TRACE registry's own verifier, trace-verify (parse "batch_trace_referee").

    python3 -I -B trace_verify_cli_batch.py <trace-registry checkout> <in.json> <out.json>

Reads the batch the board writes (tools/tsunagi/trace_corpus.py). For each vector it writes the claim, the receipt and
the registry entry to three files, unchanged, and runs the checkout's own command line on them as its README gives it:

    python -m trace_verify --claim CLAIM --proof PROOF --entry ENTRY --no-verify-signature --json

from the checkout's src/, with the interpreter's environment variables and user site ignored. --no-verify-signature,
because the vectors' signatures are opaque strings (TR-ANC-002 is inclusion only). The command's own exit code is its
verdict: 0 (proven included) is "pass"; 1 (does not verify) and 2 (input it cannot read, such as a receipt or an entry
that is not there) are "fail", since Registry Anchor Format v1, section 5.1, counts any failure as not proven included.
Any other exit, or no exit within 60 seconds, is that vector's {"error": ...}. It judges nothing else: the board compares
every answer with TRACE's vectors.
"""
import json
import os
import subprocess
import sys
import tempfile

VERDICT = {0: "pass", 1: "fail", 2: "fail"}


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    impl, inp, outp = argv
    src = os.path.join(os.path.abspath(impl), "src")
    out = {}
    with tempfile.TemporaryDirectory(prefix="trace-verify-") as tmp:
        for k, v in enumerate(json.load(open(inp, encoding="utf-8"))["vectors"]):
            files = {}
            for part, value in (("claim", v["claim"]), ("proof", v["receipt"]), ("entry", v["entry"])):
                files[part] = os.path.join(tmp, "%d-%s.json" % (k, part))
                with open(files[part], "w", encoding="utf-8") as fh:
                    fh.write(json.dumps(value, ensure_ascii=True) + "\n")
            cmd = [sys.executable, "-E", "-s", "-B", "-m", "trace_verify", "--claim", files["claim"], "--proof", files["proof"],
                   "--entry", files["entry"], "--no-verify-signature", "--json"]
            try:
                p = subprocess.run(cmd, cwd=src, capture_output=True, text=True, timeout=60)
            except subprocess.TimeoutExpired:
                out[v["id"]] = {"error": "no exit within 60 seconds"}
                continue
            if p.returncode in VERDICT:
                out[v["id"]] = {"value": VERDICT[p.returncode]}
            else:
                out[v["id"]] = {"error": "exit %d: %s" % (p.returncode, (p.stderr or p.stdout).strip()[-200:])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
