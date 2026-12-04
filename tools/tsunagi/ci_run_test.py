#!/usr/bin/env python3
"""Offline checks for ci_run.py, run from the repository root:  python3 tools/tsunagi/ci_run_test.py

ci_run.py is run as a person would run it: as a subprocess, on this repository's own readers (which must pass) and on
small readers written here that must not."""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
CI = os.path.join(HERE, "ci_run.py")
FAILS = []


def check(name, cond, detail=""):
    if not cond:
        FAILS.append(name)
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else "  " + detail[-1500:]))


def ci(args, env=None):
    e = dict(os.environ)
    for k in ("GITHUB_STEP_SUMMARY", "GITHUB_OUTPUT"):
        e.pop(k, None)
    e.update(env or {})
    p = subprocess.run([sys.executable, CI] + args, capture_output=True, text=True, cwd=ROOT, env=e, timeout=600)
    return p.returncode, p.stdout, p.stderr


WRONG_READER = """import json, sys
cases = json.load(open(sys.argv[1], encoding="utf-8"))
json.dump({c["name"]: {"rejected": True} for c in cases}, open(sys.argv[2], "w", encoding="utf-8"))
"""

# Writes every answer right by asking this repository's reader, then exits 3: a run whose answers are right but whose
# command failed must not pass (run_board scores the exit code too).
RIGHT_BUT_EXIT_3 = """import runpy, sys
sys.argv = ["rvr_reader_batch.py", sys.argv[1], sys.argv[2]]
try:
    runpy.run_path(%r, run_name="__main__")
except SystemExit:
    pass
sys.exit(3)
""" % os.path.join(HERE, "adapters", "rvr_reader_batch.py")


def main():
    code, out, err = ci(["list"])
    check("list names the corpora a single row can be scored on",
          code == 0 and "erc8404-rvr-canonical-json-v0" in out and "nenrin-interop-v0.2-edge" in out and "musubi-approval-v2" in out
          and "x402-delivered-resource-v0" in out, out + err)
    check("list leaves out the crosswalk, which needs saved reports", "vate-nenrin-s3-crosswalk-v0" not in out, out)

    with tempfile.TemporaryDirectory() as t:
        summary, outputs = os.path.join(t, "summary.md"), os.path.join(t, "outputs.txt")
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", ROOT,
                             "--command", "python3 -I tools/tsunagi/adapters/rvr_reader_batch.py {in} {out}",
                             "--out", os.path.join(t, "pass")],
                            env={"GITHUB_STEP_SUMMARY": summary, "GITHUB_OUTPUT": outputs})
        check("this repository's ERC-8404 reader passes, exit 0", code == 0 and "**pass**: 38 of 38" in out, out + err)
        o = dict(line.split("=", 1) for line in open(outputs).read().split())
        check("step outputs are written", o.get("passed") == "true" and o.get("reproduced") == "38" and o.get("of") == "38"
              and len(o.get("board_sha256", "")) == 64, json.dumps(o))
        check("the job summary is written", "### TSUNAGI: erc8404-rvr-canonical-json-v0" in open(summary).read())
        b = json.load(open(os.path.join(t, "pass", "board.json")))
        check("the run is the board's own: one row, scored by the board",
              len(b["runs"]) == 1 and b["runs"][0]["scored_by"] == "board" and b["runs"][0]["implementation"] == "under-test", json.dumps(b["runs"])[:400])

        wrong = os.path.join(t, "wrong")
        os.makedirs(wrong)
        open(os.path.join(wrong, "reader.py"), "w").write(WRONG_READER)
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", wrong,
                             "--command", "python3 reader.py {in} {out}", "--out", os.path.join(t, "w")])
        check("a reader that refuses everything is not a pass, exit 1", code == 1 and "**not a pass**" in out, out + err)
        check("the cases it missed are listed", "Cases not reproduced" in out and "want sha256:" in out, out)

        open(os.path.join(wrong, "right_exit3.py"), "w").write(RIGHT_BUT_EXIT_3)
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", wrong,
                             "--command", "python3 right_exit3.py {in} {out}", "--out", os.path.join(t, "x")])
        check("right answers from a command that exits 3 are not a pass", code == 1 and "38 of 38" in out and "exited | 3" in out, out + err)

        sub = os.path.join(t, "nested", "pkg")
        os.makedirs(sub)
        open(os.path.join(sub, "reader.py"), "w").write(WRONG_READER)
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", os.path.join(t, "nested"), "--cwd", "pkg",
                             "--command", "python3 reader.py {in} {out}", "--out", os.path.join(t, "n")])
        check("--cwd runs the command inside the checkout", code == 1 and "0 of 38" in out, out + err)

        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", wrong, "--command", "python3 reader.py {in}"])
        check("a command without {out} is refused, exit 2", code == 2 and "{out}" in err, err)
        code, out, err = ci(["--corpus", "no-such-corpus", "--impl-dir", wrong, "--command", "x {in} {out}"])
        check("an unknown corpus is refused, exit 2", code == 2 and "unknown corpus" in err, err)
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", os.path.join(t, "absent"), "--command", "x {in} {out}"])
        check("a missing checkout is refused, exit 2", code == 2, err)

        # a receipt checker that reads its files from its own directory, through the board's adapter named with {board}:
        # this repository's reader must pass; one that accepts everything, and one that stops on an exception, must not
        code, out, err = ci(["--corpus", "x402-delivered-resource-v0", "--impl-dir", ROOT, "--cwd", "tools/x402_receipt",
                             "--command", "python3 -I {board}/adapters/receipt_dir_batch.py --checker reader.py {in} {out}",
                             "--out", os.path.join(t, "receipt")])
        check("this repository's receipt reader, run through {board}/adapters/receipt_dir_batch.py, passes 12 of 12",
              code == 0 and "**pass**: 12 of 12" in out, out + err)
        yes = os.path.join(t, "yes")
        os.makedirs(yes)
        open(os.path.join(yes, "check.py"), "w").write("print('ALL PASS')\n")
        code, out, err = ci(["--corpus", "x402-delivered-resource-v0", "--impl-dir", yes,
                             "--command", "python3 -I {board}/adapters/receipt_dir_batch.py {in} {out}", "--out", os.path.join(t, "yes-out")])
        check("a receipt checker that accepts everything is not a pass: only the recorded case reproduces",
              code == 1 and "1 of 12" in out and "want refused, got accepted" in out, out + err)
        open(os.path.join(yes, "check.py"), "w").write("import json\njson.load(open('verdict.json'))['no such key']\n")
        code, out, err = ci(["--corpus", "x402-delivered-resource-v0", "--impl-dir", yes,
                             "--command", "python3 -I {board}/adapters/receipt_dir_batch.py {in} {out}", "--out", os.path.join(t, "crash-out")])
        check("a receipt checker that stops on an exception refuses nothing: every case is an error",
              code == 1 and "0 of 12" in out and "stopped on an exception" in out, out + err)

        try:
            import cryptography  # noqa: F401  the NENRIN reference verifier needs it
            have = True
        except ImportError:
            have = False
        if have:
            code, out, err = ci(["--corpus", "nenrin-interop-v0.2-edge", "--impl-dir", ROOT,
                                 "--command", "python3 tools/tsunagi/adapters/py_module_batch.py --nenrin-verify {in} {out}",
                                 "--out", os.path.join(t, "nenrin")])
            check("this repository's Python verifier passes a NENRIN corpus", code == 0 and "**pass**: 36 of 36" in out, out + err)
        else:
            print("skip the NENRIN corpus (cryptography is not installed)")

    print("%d failed" % len(FAILS) if FAILS else "all passed")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
