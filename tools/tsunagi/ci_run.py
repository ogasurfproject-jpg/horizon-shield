#!/usr/bin/env python3
"""TSUNAGI in your own CI: run one implementation against one corpus, scored by the nightly board's own code.

    python3 tools/tsunagi/ci_run.py list
    python3 tools/tsunagi/ci_run.py --corpus erc8404-rvr-canonical-json-v0 \
        --command "python3 conformance/reader.py {in} {out}" --impl-dir /path/to/your/checkout
    python3 tools/tsunagi/ci_run.py --corpus a2a-card-sign-v01/s0-control \
        --command "python3 verify_cards.py {vectors} {key}" --impl-dir /path/to/your/checkout
    python3 tools/tsunagi/ci_run.py --corpus vate-nenrin-s3-crosswalk-v0 --mode saved \
        --records reference/third_party/nenrin/records --command "python3 crosswalk.py --out {out}" --impl-dir ...

This writes a one-row implementations file for your checkout and runs run_board.py on it (--only, --local,
--no-differential, --implementations). The corpus, the referee, the guard that restores the corpora if a run changes
them, and the scoring are therefore the board's own, at the commit of this repository you run. Your command gets the
cases in {in} without their answers and writes its answers to {out}, in the shape the corpus's contract states
(tools/tsunagi/README.md). It runs in --impl-dir, or in --cwd inside it, after --setup if you give one.

A2A Agent Card signatures (a2a-card-sign-v01/...): your command reads the group's cards from {vectors} and the test key
from {key} (this repository's pinned copies) and prints one JSON report on standard output, {"results": [{"id": ...,
"admitted": true|false}]} for a run under one reading, or {"id": ..., "readings": {reading: {"admitted": ...}}} under
several, as tools/tsunagi/README.md states. --readings names the readings your code follows; a group whose verdicts do
not depend on a reading (s0-control) and a group named with its reading take theirs by themselves. --upstream names your
own frozen copy of the group, if you keep one: it is checked byte for byte against this repository's.

The VATE and NENRIN S3 crosswalk (vate-nenrin-s3-crosswalk-v0): your command writes its comparison report to {out};
--mode is saved or rerun, and --records is where your checkout keeps the NENRIN records it compared. Every finding is
compared with this repository's pinned expectations; as agreed in VATE #84, the tool's exit code is recorded but is not
the result, for this corpus and for the A2A groups alike, as on the board.

Exit 0 only when every case reproduces and the command exits 0 (for the two kinds above: when every case reproduces); 1 when it does not; 2 when the request is wrong or the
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
    """{name: (parse, number of cases)} for every corpus a single row can be scored on, the A2A Agent Card groups and
    the crosswalk included."""
    out = {}
    for name in rb.A2A_CARD_CORPORA:
        cases, _ = rb.load_a2a_card_corpus(name)
        out[name] = ("a2a_card_readings", len(cases))
    for name in rb.CROSSWALK_CORPORA:
        E, _ = rb.load_crosswalk_expected(name)
        out[name] = ("crosswalk_findings", len(E["cases"]))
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
    for name in rb.TRACE.CORPORA:
        cases, _ = rb.TRACE.load(name)
        out[name] = ("batch_trace_referee", len(cases))
    for name in rb.CLL.CORPORA:
        cases, _ = rb.CLL.load(name)
        out[name] = ("batch_cll_referee", len(cases))
    for name in rb.MHW.CORPORA:   # counted from the pin: the corpus is built from the author's repository only in a run
        out[name] = ("batch_mhw_referee", rb.MHW.CORPORA[name])
    return out


def card_readings(rb, name, asked):
    """The readings a run on an A2A group is scored under: the one in the group's name, "*" for a group whose verdicts do
    not depend on a reading, else those the caller names, each one the group's copy states. ValueError otherwise."""
    cases, _ = rb.load_a2a_card_corpus(name)
    named = name[name.index("(") + 1:name.rindex(")")] if name.endswith(")") and "(" in name else None
    known = sorted({r for c in cases.values() for r in c["accept_under"] + c["reject_under"]})
    single = all(rb.a2a_card_want(c, "*") is not None for c in cases.values())
    if named:
        if asked and asked != [named]:
            raise ValueError("%s is scored under %s only" % (name, named))
        return [named]
    if not asked:
        if single:
            return ["*"]
        raise ValueError("%s needs --readings: the readings your code follows, among %s" % (name, ", ".join(known)))
    bad = [r for r in asked if r not in known]
    if bad:
        raise ValueError("%s states no reading %s; it states %s" % (name, ", ".join(bad), ", ".join(known)))
    return asked


def command_argv(command, kind="batch"):
    """The command as an argument list for the board: {in} and {out} (or the board's own @in and @out) where the files
    go, and {board} for the board's tools/tsunagi directory at the pinned commit, where its adapters are (for example
    {board}/adapters/receipt_dir_batch.py), and {impl} for your checkout's root. For an A2A group (kind "card:<group dir>"), {vectors} and {key} are this
    repository's copy of the group and its test key, and the report goes to standard output; for the crosswalk
    ("crosswalk"), {out} is where the comparison report goes. No shell is involved; the string is split the way a POSIX
    shell would split it, without expanding anything."""
    argv = shlex.split(command)
    if not argv:
        raise ValueError("the command is empty")
    if kind.startswith("card:"):
        d = "@hs/workers/a2a-card-sign/interop-matrix/vectors/a2a-card-sign-v01"
        argv = [a.replace("{vectors}", d + "/" + kind[5:]).replace("{key}", d + "/testkey_jwks.json").replace("{board}", "@board")
                .replace("{impl}", "@impl") for a in argv]
        if any("{in}" in a or "{out}" in a for a in argv):
            raise ValueError("an A2A group's command reads {vectors} and {key} and prints its report; it takes no {in} or {out}")
        return argv
    argv = [a.replace("{in}", "@in").replace("{out}", "@out").replace("{board}", "@board").replace("{impl}", "@impl") for a in argv]
    if kind == "crosswalk":
        if not any("@out" in a for a in argv):
            raise ValueError("the crosswalk's command must name its comparison report with {out}")
        return argv
    if not any("@in" in a for a in argv) or not any("@out" in a for a in argv):
        raise ValueError("the command must name the input file with {in} and the output file with {out}")
    return argv


def _inside(rel):
    """A path under the checkout, as the board writes it (@impl/...); ValueError for one that leaves it."""
    rel = (rel or "").strip("/")
    if rel in ("", "."):
        return "@impl"
    if os.path.isabs(rel) or ".." in rel.split("/"):
        raise ValueError("%s is not a path inside your checkout" % rel)
    return "@impl/" + rel


def build_row(corpus, kind, total, argv, setup=None, cwd=None, author=None, repo=None, language=None,
              readings=None, upstream=None, mode=None, records=None):
    run = {"corpus": corpus, "cwd": _inside(cwd), "cmd": argv, "parse": kind, "total": total}
    if kind == "a2a_card_readings":
        run["readings"] = list(readings)
        if upstream:
            run["upstream"] = _inside(upstream)
    if kind == "crosswalk_findings":
        run["mode"] = mode
        if records:
            run["records"] = _inside(records)
    if setup:
        run["setup"] = [x.replace("{board}", "@board").replace("{impl}", "@impl") for x in shlex.split(setup)]   # as in the command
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
        lines += ["", "End of your command's output (stderr, then stdout, where it wrote both):", "", "```", row["stderr_tail"],
                  "```"]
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
    ap.add_argument("--readings", default="", help="A2A groups: the readings your code follows, comma separated")
    ap.add_argument("--upstream", default="", help="A2A groups: your own frozen copy of the group, relative to --impl-dir")
    ap.add_argument("--mode", default="", help="the crosswalk: saved or rerun")
    ap.add_argument("--records", default="", help="the crosswalk: the NENRIN records your checkout compared, relative to --impl-dir")
    o = ap.parse_args(a)
    if o.corpus not in known:
        print("unknown corpus %r. Corpora a single row can be scored on: %s" % (o.corpus, ", ".join(sorted(known))), file=sys.stderr)
        return 2
    kind, total = known[o.corpus]
    readings = None
    try:
        if kind == "a2a_card_readings":
            readings = card_readings(rb, o.corpus, [r.strip() for r in o.readings.split(",") if r.strip()])
            cmd = command_argv(o.command, "card:" + rb.A2A_CARD_CORPORA[o.corpus][0])
            if "{vectors}" not in o.command and not o.upstream:
                raise ValueError("the command must read this repository's copy of the group ({vectors}), or name your own "
                                 "frozen copy with --upstream so the board can check it byte for byte")
        elif kind == "crosswalk_findings":
            if o.mode not in ("saved", "rerun"):
                raise ValueError("the crosswalk needs --mode saved or --mode rerun")
            if not o.records:
                raise ValueError("the crosswalk needs --records: where your checkout keeps the NENRIN records it compared")
            cmd = command_argv(o.command, "crosswalk")
        else:
            if o.readings or o.upstream or o.mode or o.records:
                raise ValueError("--readings, --upstream, --mode and --records are for the A2A groups and the crosswalk only")
            cmd = command_argv(o.command)
        _inside(o.cwd); _inside(o.upstream); _inside(o.records)
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 2
    impl = os.path.abspath(o.impl_dir)
    if not os.path.isdir(impl):
        print("--impl-dir %s is not a directory" % impl, file=sys.stderr)
        return 2
    row = build_row(o.corpus, kind, total, cmd, o.setup or None, o.cwd, o.author, o.repo, o.language,
                    readings, o.upstream or None, o.mode or None, o.records or None)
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
