#!/usr/bin/env python3
"""TSUNAGI adapter for a payment checker with check_payment.py's command line (parse "batch_payment_referee").

    python3 -I check_payment_batch.py [--checker check_payment.py] [--trusted-key HEX]... [--checker-arg ARG]...
                                      [--timeout 60] IN OUT                   (run in the checker's directory)

For the corpora check-payment-v0 and check-payment-v1 this runs, for example, babyblueviper1/invinoveritas's
examples/payment-receipt/check_payment.py. For each case of IN, the case's files go into a new temporary directory, and
the checker runs from where it is (so it imports what lies beside it, such as bip340.py) with that directory as its
working directory, offline and on the recorded answers only:

    python3 -I <current directory>/<checker> --tx <tx.txt> --replay rpc.json --offline [--verdict verdict.json] [--args args.json]
                                                                                       [--trusted-key HEX]... [ARG]...

where each ARG is one --checker-arg, passed through unchanged (this project's reader takes --rules=v0 for check-payment-v0).
Its lines decide the answer: "SETTLED <outcome>" and, when it settled, "REVIEWED <outcome>", the outcome being VERIFIED,
INVALID, UNVERIFIABLE, NOT REVIEWED or UNSCOPED (check_payment.py since 7d7acd8: a verdict checked without bound args);
any further indented lines are kept as "why". A Python traceback, no SETTLED line, an outcome of another word, an exit code
that disagrees with the lines (0 settled and reviewed, 3 settled and reviewed UNSCOPED, 2 settled and not reviewed, 1
otherwise) or no exit within the timeout is {"error": "..."}: the checker could not read the case, which is not an answer.
Which outcomes a corpus accepts is the referee's to say (v0 has no UNSCOPED), not this file's. The answers go to OUT as one JSON object keyed by case name. The adapter changes nothing in the current
directory, and the board's referee, not this file, compares the answers with the corpus.
"""
import json
import os
import subprocess
import sys
import tempfile

WORDS = ("NOT REVIEWED", "UNVERIFIABLE", "UNSCOPED", "VERIFIED", "INVALID")
EXIT = {("VERIFIED", "VERIFIED"): 0, ("VERIFIED", "UNSCOPED"): 3, ("VERIFIED", "NOT REVIEWED"): 2}


def outcome(rest):
    rest = rest.strip()
    for w in WORDS:
        if rest == w or rest.startswith(w + " "):
            return w
    return None


def answer(code, out, err, timed_out=False):
    if timed_out:
        return {"error": "no exit within the timeout"}
    if "Traceback (most recent call last)" in err:
        return {"error": "the checker stopped on an exception: " + err.strip().splitlines()[-1][:200]}
    settled = reviewed = None
    why = []
    for ln in out.splitlines():
        if ln.startswith("SETTLED") and settled is None:
            settled = outcome(ln[len("SETTLED"):]) or "?"
        elif ln.startswith("REVIEWED") and reviewed is None:
            reviewed = outcome(ln[len("REVIEWED"):]) or "?"
        elif ln.startswith(" ") and ln.strip():
            why.append(ln.strip()[:200])
    if settled is None:
        return {"error": "the checker printed no SETTLED line (exit %s)" % code}
    if "?" in (settled, reviewed):
        return {"error": "an outcome the adapter does not know: %r" % out.strip()[:200]}
    if settled == "VERIFIED" and reviewed is None:
        return {"error": "settled, but no REVIEWED line (exit %s)" % code}
    if settled != "VERIFIED" and reviewed is not None:
        return {"error": "not settled, yet a REVIEWED line"}
    want = EXIT.get((settled, reviewed), 1)
    if code != want:
        return {"error": "exit %s does not match the lines (settled %s, reviewed %s)" % (code, settled, reviewed)}
    return {"settled": settled, "reviewed": reviewed, "why": why[:20]}


def run_case(files, checker, trusted, timeout, here, extra=()):
    with tempfile.TemporaryDirectory(prefix="tsunagi-payment-") as t:
        for name, text in files.items():
            if os.path.basename(name) != name or name in ("", ".", ".."):
                return {"error": "a case file name with a path in it: %r" % name}
            with open(os.path.join(t, name), "w", encoding="utf-8", newline="") as fh:
                fh.write(text)
        if "tx.txt" not in files or "rpc.json" not in files:
            return {"error": "the case has no tx.txt or no rpc.json"}
        cmd = [sys.executable, "-I", os.path.join(here, checker), "--tx", files["tx.txt"].strip(), "--replay", "rpc.json", "--offline"]
        if "verdict.json" in files:
            cmd += ["--verdict", "verdict.json"]
        if "args.json" in files:
            cmd += ["--args", "args.json"]
        for k in trusted:
            cmd += ["--trusted-key", k]
        cmd += list(extra)
        try:
            p = subprocess.run(cmd, cwd=t, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return answer(None, "", "", timed_out=True)
        return answer(p.returncode, p.stdout, p.stderr)


def main(argv):
    checker, timeout, trusted, extra, rest = "check_payment.py", 60, [], [], []
    i = 0
    while i < len(argv):
        if argv[i] == "--checker":
            checker, i = argv[i + 1], i + 2
        elif argv[i] == "--timeout":
            timeout, i = int(argv[i + 1]), i + 2
        elif argv[i] == "--trusted-key":
            trusted.append(argv[i + 1]); i += 2
        elif argv[i] == "--checker-arg":
            extra.append(argv[i + 1]); i += 2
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
    out = {c["name"]: run_case(c["files"], checker, trusted, timeout, here, extra) for c in cases}
    with open(rest[1], "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
