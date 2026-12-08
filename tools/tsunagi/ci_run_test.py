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


# A card verifier that answers from the cards' own accept_under and reject_under (what this repository's copy states), so
# a right answer is known without an SDK. ADMIT_ALL admits every card. EXIT is its exit code.
CARD_READER = """import json, os, sys
d, key = sys.argv[1], sys.argv[2]
readings = sys.argv[3].split(",") if len(sys.argv) > 3 and sys.argv[3] else ["*"]
json.load(open(key, encoding="utf-8"))
out = []
for f in sorted(os.listdir(d)):
    if not f.endswith(".json") or f == os.path.basename(key):
        continue
    c = json.load(open(os.path.join(d, f), encoding="utf-8"))
    def adm(r):
        if os.environ.get("ADMIT_ALL"):
            return True
        return bool(c["accept_under"]) if r == "*" else r in c["accept_under"]
    if len(readings) == 1:
        out.append({"id": c["id"], "admitted": adm(readings[0])})
    else:
        out.append({"id": c["id"], "readings": {r: {"admitted": adm(r)} for r in readings}})
print(json.dumps({"results": out}))
sys.exit(int(os.environ.get("EXIT", "0")))
"""


def crosswalk_report(mode, flip=False):
    """The comparison report the pinned expectations call for, finding by finding; flip changes one relationship."""
    E = json.load(open(os.path.join(HERE, "expected", "vate-nenrin-s3-crosswalk-v0.json"), encoding="utf-8"))
    modes = E["evidence_modes"][mode]
    cases = []
    for name, w in E["cases"].items():
        rels = [{"id": k, "status": v} for k, v in w["relationships"].items()]
        if flip and not cases:
            rels[0]["status"] = "not " + str(rels[0]["status"])
        cases.append({"nenrin_case": name, "vate_case": w["vate_case"], "evidence_modes": modes, "relationships": rels,
                      "native_reports": {k: {"report": {"verdict": v["verdict"],
                                                        "refusals": [{"code": a, "reason": b} for a, b in v["refusals"]]}}
                                         for k, v in w["native"].items()},
                      "vate_report": {"report": dict(w["vate"])}})
    return {"schema": E["report_schema"], "pins": E["pins"], "evidence_modes": modes, "cases": cases}, E


def card_and_crosswalk():
    import shutil
    vec = os.path.join(ROOT, "workers", "a2a-card-sign", "interop-matrix", "vectors", "a2a-card-sign-v01")
    with tempfile.TemporaryDirectory() as t:
        impl = os.path.join(t, "cards")
        os.makedirs(impl)
        open(os.path.join(impl, "verify_cards.py"), "w").write(CARD_READER)
        cmd = "python3 -I verify_cards.py {vectors} {key}"
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--out", os.path.join(t, "s0")])
        check("A2A s0-control: a verifier that admits what the copy admits passes 5 of 5", code == 0 and "**pass**: 5 of 5" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--out", os.path.join(t, "s0-all")],
                            env={"ADMIT_ALL": "1"})
        check("A2A s0-control: a verifier that admits every card is not a pass (the reject case)",
              code == 1 and "**not a pass**: 4 of 5" in out and "S0-REJECT-005" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--out", os.path.join(t, "s0-exit")],
                            env={"EXIT": "1"})
        check("A2A s0-control: as on the board, the verdicts are the result and the exit code is only recorded",
              code == 0 and "**pass**: 5 of 5" in out and "| your command exited | 1 |" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", "python3 verify_cards.py {in} {out}"])
        check("A2A: a command with {in} or {out} is refused (exit 2)", code == 2 and "takes no {in} or {out}" in err, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields", "--impl-dir", impl, "--command", cmd])
        check("A2A s3-unknown-fields without --readings is refused (exit 2) and names the readings",
              code == 2 and "needs --readings" in err and "unknown-exclude" in err and "unknown-retain" in err, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields", "--impl-dir", impl, "--command", cmd,
                             "--readings", "no-such-reading"])
        check("A2A: a reading the group does not state is refused (exit 2)", code == 2 and "states no reading" in err, out + err)
        for rd in ("unknown-exclude", "unknown-retain"):
            code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields", "--impl-dir", impl, "--command", cmd + " " + rd,
                                 "--readings", rd, "--out", os.path.join(t, "s3-" + rd)])
            check("A2A s3-unknown-fields under %s: a verifier that follows it passes 13 of 13" % rd,
                  code == 0 and "**pass**: 13 of 13" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields", "--impl-dir", impl, "--command", cmd + " unknown-exclude",
                             "--readings", "unknown-retain", "--out", os.path.join(t, "s3-wrong")])
        check("A2A s3-unknown-fields: verdicts of one reading declared as the other are not a pass",
              code == 1 and "**not a pass**" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields (unknown-retain)", "--impl-dir", impl,
                             "--command", cmd + " unknown-retain", "--out", os.path.join(t, "s3r")])
        check("A2A s3 (unknown-retain) takes its reading from its name and passes 13 of 13", code == 0 and "**pass**: 13 of 13" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s3-unknown-fields (unknown-retain)", "--impl-dir", impl,
                             "--command", cmd, "--readings", "unknown-exclude"])
        check("A2A s3 (unknown-retain) under another reading is refused (exit 2)", code == 2 and "unknown-retain only" in err, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s4-dual-name", "--impl-dir", impl,
                             "--command", cmd + " dual-name-tolerate,dual-name-refuse", "--readings", "dual-name-tolerate,dual-name-refuse",
                             "--out", os.path.join(t, "s4")])
        check("A2A s4-dual-name under both readings passes 5 of 5", code == 0 and "**pass**: 5 of 5" in out, out + err)
        shutil.copytree(os.path.join(vec, "s0-control"), os.path.join(impl, "frozen"))
        shutil.copyfile(os.path.join(vec, "testkey_jwks.json"), os.path.join(impl, "frozen", "testkey_jwks.json"))
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--upstream", "frozen",
                             "--out", os.path.join(t, "up")])
        check("A2A --upstream: a frozen copy byte for byte this repository's passes", code == 0 and "**pass**: 5 of 5" in out, out + err)
        with open(os.path.join(impl, "frozen", "S0-001.json"), "ab") as f:
            f.write(b" ")
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--upstream", "frozen",
                             "--out", os.path.join(t, "up-bad")])
        check("A2A --upstream: a frozen copy one byte off is not a pass", code == 1 and "**not a pass**: 4 of 5" in out, out + err)
        open(os.path.join(impl, "frozen", "S0-001.json"), "wb").write(open(os.path.join(vec, "s0-control", "S0-001.json"), "rb").read())
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--cwd", "frozen",
                             "--command", "python3 -I ../verify_cards.py . testkey_jwks.json", "--upstream", "frozen",
                             "--out", os.path.join(t, "own")])
        check("A2A: a verifier that reads only its own frozen copy (as Probity's do) passes when that copy is checked",
              code == 0 and "**pass**: 5 of 5" in out, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--cwd", "frozen",
                             "--command", "python3 -I ../verify_cards.py . testkey_jwks.json"])
        check("A2A: a command that reads neither {vectors} nor a checked --upstream is refused (exit 2)",
              code == 2 and "--upstream" in err, out + err)
        code, out, err = ci(["--corpus", "a2a-card-sign-v01/s0-control", "--impl-dir", impl, "--command", cmd, "--upstream", "../x"])
        check("A2A --upstream outside the checkout is refused (exit 2)", code == 2 and "not a path inside" in err, out + err)

        cw = os.path.join(t, "crosswalk")
        report, E = crosswalk_report("saved")
        shutil.copytree(os.path.join(ROOT, E["records"]["ours"]), os.path.join(cw, "records"))
        json.dump(report, open(os.path.join(cw, "good.json"), "w"))
        json.dump(crosswalk_report("saved", flip=True)[0], open(os.path.join(cw, "flip.json"), "w"))
        open(os.path.join(cw, "cw.py"), "w").write("import shutil, sys\nshutil.copyfile(sys.argv[1], sys.argv[2])\nsys.exit(1)\n")
        base = ["--corpus", "vate-nenrin-s3-crosswalk-v0", "--impl-dir", cw, "--records", "records"]
        code, out, err = ci(base + ["--mode", "saved", "--command", "python3 cw.py good.json {out}", "--out", os.path.join(t, "cw")])
        check("crosswalk: the report the expectations call for, over this repository's records, passes 3 of 3 (its exit 1 recorded)",
              code == 0 and "**pass**: 3 of 3" in out, out + err)
        code, out, err = ci(base + ["--mode", "rerun", "--command", "python3 cw.py good.json {out}", "--out", os.path.join(t, "cw-mode")])
        check("crosswalk: a saved-mode report declared as rerun is not a pass", code == 1 and "**not a pass**" in out, out + err)
        code, out, err = ci(base + ["--mode", "saved", "--command", "python3 cw.py flip.json {out}", "--out", os.path.join(t, "cw-flip")])
        check("crosswalk: one relationship off is not a pass (2 of 3)", code == 1 and "**not a pass**: 2 of 3" in out, out + err)
        first = sorted(os.listdir(os.path.join(cw, "records")))[0]
        with open(os.path.join(cw, "records", first, E["records"]["file"]), "ab") as f:
            f.write(b" ")
        code, out, err = ci(base + ["--mode", "saved", "--command", "python3 cw.py good.json {out}", "--out", os.path.join(t, "cw-rec")])
        check("crosswalk: records one byte off are not a pass", code == 1 and "**not a pass**: 2 of 3" in out, out + err)
        open(os.path.join(cw, "mark.py"), "w").write("import os, sys\nopen('setup-saw', 'w').write(str(os.path.isfile(sys.argv[1])))\n")
        code, out, err = ci(base + ["--mode", "saved", "--setup", "python3 mark.py {board}/ci_run.py",
                                    "--command", "python3 cw.py good.json {out}", "--out", os.path.join(t, "cw-setup")])
        check("--setup gets {board} too (the crosswalk's rerun setup is one of the board's adapters)",
              code == 1 and open(os.path.join(cw, "setup-saw")).read() == "True", out + err)
        code, out, err = ci(["--corpus", "vate-nenrin-s3-crosswalk-v0", "--impl-dir", cw, "--records", "records",
                             "--command", "python3 cw.py good.json {out}"])
        check("crosswalk without --mode is refused (exit 2)", code == 2 and "--mode saved or --mode rerun" in err, out + err)
        code, out, err = ci(["--corpus", "erc8404-rvr-canonical-json-v0", "--impl-dir", cw, "--readings", "x",
                             "--command", "python3 r.py {in} {out}"])
        check("--readings on a batch corpus is refused (exit 2)", code == 2 and "A2A groups and the crosswalk only" in err, out + err)


def main():
    code, out, err = ci(["list"])
    check("list names the corpora a single row can be scored on",
          code == 0 and "erc8404-rvr-canonical-json-v0" in out and "nenrin-interop-v0.2-edge" in out and "musubi-approval-v2" in out
          and "x402-delivered-resource-v0" in out, out + err)
    check("list names the A2A Agent Card groups and the crosswalk",
          all(n in out for n in ("a2a-card-sign-v01/s0-control", "a2a-card-sign-v01/s3-unknown-fields (unknown-retain)",
                                 "a2a-card-sign-v01/s4-dual-name", "vate-nenrin-s3-crosswalk-v0")), out)
    card_and_crosswalk()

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

    # Someone else's CI checks the board out sparsely (the reusable workflow's "board" step). Everything the board reads
    # before it runs a row must lie inside that checkout, or every outside run stops before it starts (2026-12-06: the
    # A2A groups were read up front, and the four conformance jobs of #145's first commit failed on a missing file).
    import glob, re, shutil
    wf = open(os.path.join(ROOT, ".github", "workflows", "tsunagi-conformance.yml"), encoding="utf-8").read()
    step = wf[wf.index("path: board"):]
    pats = []
    for ln in step[step.index("sparse-checkout: |"):].split("\n")[1:]:
        if not ln.strip().startswith("/"):
            break
        pats.append(ln.strip().lstrip("/"))
    with tempfile.TemporaryDirectory(prefix="tsunagi-sparse-") as t:
        for rel in pats:
            if rel.endswith("/"):
                shutil.copytree(os.path.join(ROOT, rel), os.path.join(t, rel), dirs_exist_ok=True,
                                ignore=shutil.ignore_patterns("__pycache__", "node_modules"))
            else:
                for f in glob.glob(os.path.join(ROOT, rel)):
                    dst = os.path.join(t, os.path.relpath(f, ROOT))
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.copyfile(f, dst)
        code = ("import sys; sys.path.insert(0, %r); import ci_run; rb = ci_run.board_module(); names = ci_run.corpora(rb); "
                "rows, pairs, heads, diff = rb.run_board({'implementations': [], 'pairs': []}, %r); print(len(names))"
                % (os.path.join(t, "tools", "tsunagi"), os.path.join(t, "ext")))
        p = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=600)
        check("the board loads every corpus a single row can be scored on from the reusable workflow's sparse checkout alone",
              p.returncode == 0 and re.fullmatch(r"\d+\s*", p.stdout or "") is not None and int(p.stdout) > 0,
              (p.stdout + p.stderr)[-800:])
        # negative control: list reads every A2A group, so the reusable workflow's sparse checkout must hold them; the
        # same checkout without that one line must fail on them (the line is there for a reason, not by chance)
        vec = "workers/a2a-card-sign/interop-matrix/vectors/a2a-card-sign-v01/"
        check("the reusable workflow's sparse checkout holds the A2A groups", vec in pats, str(pats))
        shutil.rmtree(os.path.join(t, vec), ignore_errors=True)
        q = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=600)
        check("negative control: without the A2A groups the sparse checkout cannot list the corpora",
              q.returncode != 0 and "a2a-card-sign" in q.stderr, (q.stdout + q.stderr)[-400:])

    print("%d failed" % len(FAILS) if FAILS else "all passed")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
