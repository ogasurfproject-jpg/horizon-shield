#!/usr/bin/env python3
"""TSUNAGI in your own CI: run one implementation against one corpus, scored by the nightly board's own code.

    python3 tools/tsunagi/ci_run.py list
    python3 tools/tsunagi/ci_run.py --corpus erc8404-rvr-canonical-json-v0 \
        --command "python3 conformance/reader.py {in} {out}" --impl-dir /path/to/your/checkout

This writes a one-row implementations file for your checkout and runs run_board.py on it (--only, --local,
--no-differential, --implementations). The corpus, the referee, the guard that restores the corpora if a run changes
them, and the scoring are therefore the board's own, at the commit of this repository you run. Your command gets the
cases in {in} without their answers and writes its answers to {out}, in the shape the corpus's contract states
(tools/tsunagi/README.md). It runs in --impl-dir, or in --cwd inside it, after --setup if you give one.

Exit 0 only when every case reproduces and the command exits 0; 1 when it does not; 2 when the request is wrong or the
board itself could not run. In GitHub Actions it also writes the result to the job summary and to the step outputs
passed, reproduced, of and board_sha256. The reusable workflow .github/workflows/tsunagi-conformance.yml runs it for you.

What a pass establishes and what it does not are the same as for a cell of the board: this code, at this commit,
reproduced these cases on this run. Not that the cases cover the specification, nor that the code is correct elsewhere.
Nothing is sent anywhere; the result stays in your CI unless you publish it.
"""
import argparse, json, os, shlex, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROW_ID = "under-test"


def board_module():
    """run_board.py beside this file, imported only to read which corpora exist and how each is scored."""
    sys.path.insert(0, HERE)
    import run_board
    return run_board


def corpora(rb):
    """{name: (parse, number of cases)} for every corpus a single row can be scored on. Crosswalks compare two other
    checkers' saved reports and need a records directory, so they are run on the board itself, not here."""
    out = {}
    for name in rb.REFEREE.CORPORA:
        cases, _ = rb.REFEREE.load_corpus(name, rb.NENRIN)
        out[name] = ("batch_referee", len(cases))
    for name in rb.CANONICAL_CORPORA:
        cases, _ = rb.load_canonical_corpus(name)
        out[name] = ("batch_canonical_referee", len(cases))
    for name in rb.APPROVAL_CORPORA:
        cases, _ = rb.load_approval_corpus(name)
        out[name] = ("batch_approval_referee", len(cases))
    for name in rb.YORIAI.CORPORA:
        cases, _ = rb.YORIAI.load(name)
        out[name] = ("batch_yoriai_referee", len(cases))
    for name in rb.RECEIPT.CORPORA:
        cases, _ = rb.RECEIPT.load(name)
        out[name] = ("batch_receipt_referee", len(cases))
    for name in rb.PAYMENT.CORPORA:
        cases, _ = rb.PAYMENT.load(name)
        out[name] = ("batch_payment_referee", len(cases))
    for name in rb.V4LAB.CORPORA:
        cases, _ = rb.V4LAB.load(name)
        out[name] = ("batch_v4lab_referee", len(cases))
    for name in rb.TASUKI.CORPORA:
        cases, _ = rb.TASUKI.load(name)
        out[name] = ("batch_tasuki_referee", len(cases))
    return out


def command_argv(command):
    """The command as an argument list for the board: {in} and {out} (or the board's own @in and @out) where the files
    go, and {board} for the board's tools/tsunagi directory at the pinned commit, where its adapters are (for example
    {board}/adapters/receipt_dir_batch.py). No shell is involved; the string is split the way a POSIX shell would split
    it, without expanding anything."""
    argv = shlex.split(command)
    if not argv:
        raise ValueError("the command is empty")
    argv = [a.replace("{in}", "@in").replace("{out}", "@out").replace("{board}", "@board") for a in argv]
    if not any("@in" in a for a in argv) or not any("@out" in a for a in argv):
        raise ValueError("the command must name the input file with {in} and the output file with {out}")
    return argv


def build_row(corpus, kind, total, argv, setup=None, cwd=None, author=None, repo=None, language=None):
    run = {"corpus": corpus, "cwd": "@impl" + ("/" + cwd.strip("/") if cwd and cwd.strip("/") not in ("", ".") else ""),
           "cmd": argv, "parse": kind, "total": total}
    if setup:
        run["setup"] = shlex.split(setup)
    return {"id": ROW_ID, "ours": False, "author": author or "the repository under test", "repo": repo or None,
            "language": language or None, "license": None, "runs": [run]}


def _summary_lines(corpus, row, impl, board):
    res = ("**pass**" if row.get("passed") else "**not a pass**")
    lines = ["### TSUNAGI: %s" % corpus, "",
             "| | |", "|---|---|",
             "| result | %s: %s of %s cases reproduced, scored by the board's referee |" % (res, row.get("reproduced", 0), row.get("expected_total")),
             "| your command exited | %s |" % row.get("exit", "did not run"),
             "| your commit | `%s` |" % (impl.get("commit") or "not recorded"),
             "| corpus and referee | ogasurfproject-jpg/horizon-shield at `%s` |" % (board.get("repository_commit") or "not a git checkout"),
             "| board.json sha256 | `%s` |" % board.get("board_sha256"), ""]
    if row.get("status") == "not_run":
        lines.append("Not run: %s" % row.get("reason"))
    bad = [(k, v) for k, v in (row.get("per_vector") or {}).items() if not v.get("ok")]
    if bad:
        lines += ["Cases not reproduced (first 20):", ""]
        for k, v in bad[:20]:
            lines.append("- `%s`: want %s, got %s%s" % (k, v.get("want"), v.get("result"), (" (%s)" % v["problem"]) if v.get("problem") else ""))
    if row.get("problem"):
        lines += ["", "Problem: %s" % row["problem"]]
    if row.get("stderr_tail"):
        lines += ["", "End of your command's stderr:", "", "```", row["stderr_tail"], "```"]
    lines += ["", "A pass shows that this code, at this commit, reproduced these cases on this run. It does not show that the "
              "cases cover the specification, or that the code is correct beyond them."]
    return lines


def main(argv=None):
    a = list(sys.argv[1:] if argv is None else argv)
    rb = board_module()
    known = corpora(rb)
    if a[:1] == ["list"]:
        for name in sorted(known):
            print("%-40s %3d cases  (%s)" % (name, known[name][1], known[name][0]))
        return 0
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--corpus", required=True)
    ap.add_argument("--command", required=True, help='your command, with {in} and {out}, for example "python3 reader.py {in} {out}"')
    ap.add_argument("--impl-dir", required=True, help="your checkout")
    ap.add_argument("--cwd", default="", help="where to run the command, relative to --impl-dir (default: --impl-dir)")
    ap.add_argument("--setup", default="", help="a command to run first in the same directory, for example to install dependencies")
    ap.add_argument("--author", default="")
    ap.add_argument("--repo", default="")
    ap.add_argument("--language", default="")
    ap.add_argument("--out", default="", help="where run_board.py writes board.json and BOARD.md (default: a temporary directory)")
    o = ap.parse_args(a)
    if o.corpus not in known:
        print("unknown corpus %r. Corpora a single row can be scored on: %s" % (o.corpus, ", ".join(sorted(known))), file=sys.stderr)
        return 2
    try:
        cmd = command_argv(o.command)
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 2
    impl = os.path.abspath(o.impl_dir)
    if not os.path.isdir(impl):
        print("--impl-dir %s is not a directory" % impl, file=sys.stderr)
        return 2
    kind, total = known[o.corpus]
    row = build_row(o.corpus, kind, total, cmd, o.setup or None, o.cwd, o.author, o.repo, o.language)
    out = os.path.abspath(o.out or tempfile.mkdtemp(prefix="tsunagi-ci-"))
    os.makedirs(out, exist_ok=True)
    spec_path = os.path.join(out, "implementations-under-test.json")
    with open(spec_path, "w", encoding="utf-8") as f:
        json.dump({"schema": "hs-tsunagi-implementations-v1", "implementations": [row], "pairs": []}, f, indent=2)
    p = subprocess.run([sys.executable, os.path.join(HERE, "run_board.py"), "--out", out, "--only", ROW_ID,
                        "--local", ROW_ID + "=" + impl, "--no-differential", "--implementations", spec_path],
                       capture_output=True, text=True)
    if p.returncode != 0:
        print("the board could not run (exit %d):\n%s" % (p.returncode, (p.stderr or p.stdout)[-2000:]), file=sys.stderr)
        return 2
    board = json.load(open(os.path.join(out, "board.json"), encoding="utf-8"))
    runs = [r for r in board.get("runs", []) if r.get("implementation") == ROW_ID]
    if len(runs) != 1:
        print("the board wrote %d rows for this run, expected 1" % len(runs), file=sys.stderr)
        return 2
    r = runs[0]
    impl_head = (board.get("implementations") or {}).get(ROW_ID) or {}
    lines = _summary_lines(o.corpus, r, impl_head, board)
    print("\n".join(lines))
    passed = bool(r.get("passed"))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write("passed=%s\nreproduced=%s\nof=%s\nboard_sha256=%s\n"
                    % ("true" if passed else "false", r.get("reproduced", 0), r.get("expected_total"), board.get("board_sha256")))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
