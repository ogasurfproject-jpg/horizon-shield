#!/usr/bin/env python3
"""TSUNAGI adapter for a receipt checker that reads its files from its own directory (parse "batch_receipt_referee").

    python3 -I receipt_dir_batch.py [--checker check.py] [--timeout 60] IN OUT        (run in the checker's directory)

For the corpus x402-delivered-resource-v0 this runs, for example, babyblueviper1/invinoveritas's
examples/payment-receipt/delivered-resource/check.py, which takes no argument and reads terms.json, delivered_body.json,
verdict.json, receipt.json and trace.json beside itself. For each case of IN, a new temporary directory gets a copy of
every file at the top of the current directory (the checker and any module it imports from beside itself), then the
case's files over them, and the checker runs there as `python3 -I <checker>`, with no argument, so offline. Its exit
decides the answer:

    0                                      {"accepted": true}
    1, without a Python traceback          {"accepted": false, "why": [the lines it printed that start with "FAIL "]}
    1 with a traceback, any other exit,    {"error": "..."}: the checker could not read the case, which is not a refusal
    or no exit within the timeout

The answers go to OUT as one JSON object keyed by case name. The adapter changes nothing in the current directory, and
the board's referee, not this file, compares the answers with the corpus.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile


def answer(code, out, err, timed_out=False):
    if timed_out:
        return {"error": "no exit within the timeout"}
    if "Traceback (most recent call last)" in err:
        return {"error": "the checker stopped on an exception: " + err.strip().splitlines()[-1][:200]}
    if code == 0:
        return {"accepted": True}
    if code == 1:
        return {"accepted": False, "why": [ln[5:].strip()[:200] for ln in out.splitlines() if ln.startswith("FAIL ")][:20]}
    return {"error": "the checker exited %s" % code}


def run_case(files, checker, timeout, here):
    with tempfile.TemporaryDirectory(prefix="tsunagi-receipt-") as t:
        for name in sorted(os.listdir(here)):
            src = os.path.join(here, name)
            if os.path.isfile(src) and not os.path.islink(src):
                shutil.copyfile(src, os.path.join(t, name))
        for name, text in files.items():
            if os.path.basename(name) != name or name in ("", ".", ".."):
                return {"error": "a case file name with a path in it: %r" % name}
            with open(os.path.join(t, name), "w", encoding="utf-8", newline="") as fh:
                fh.write(text)
        try:
            p = subprocess.run([sys.executable, "-I", checker], cwd=t, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return answer(None, "", "", timed_out=True)
        return answer(p.returncode, p.stdout, p.stderr)


def main(argv):
    checker, timeout, rest = "check.py", 60, []
    i = 0
    while i < len(argv):
        if argv[i] == "--checker":
            checker, i = argv[i + 1], i + 2
        elif argv[i] == "--timeout":
            timeout, i = int(argv[i + 1]), i + 2
        else:
            rest.append(argv[i]); i += 1
    if len(rest) != 2:
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    here = os.getcwd()
    if not os.path.isfile(os.path.join(here, checker)):
        print("no %s in %s" % (checker, here), file=sys.stderr)
        return 2
    cases = json.load(open(rest[0], encoding="utf-8"))
    out = {c["name"]: run_case(c["files"], checker, timeout, here) for c in cases}
    with open(rest[1], "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
