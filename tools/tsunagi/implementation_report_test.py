#!/usr/bin/env python3
"""Offline checks for implementation_report.py: no network, no outside code, a made-up board and the board in this
repository. Run from the repository root:  python3 tools/tsunagi/implementation_report_test.py"""
import copy, hashlib, json, os, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
import implementation_report as R  # noqa: E402

FAILS = []


def check(name, cond, detail=""):
    if not cond:
        FAILS.append(name + (": " + detail if detail else ""))
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else "  " + detail))


def seal(board):
    board = {k: v for k, v in board.items() if k != "board_sha256"}
    board["board_sha256"] = hashlib.sha256(R.canonical(board).encode("utf-8")).hexdigest()
    return board


def run(corpus, impl, ours, passed, n, total, scored_by="board", mode="rerun", status="ran", pinned=False, commit="a" * 40, reason=None):
    r = {"commit": commit, "corpus": corpus, "exit": 0 if passed else 1, "expected_total": total, "implementation": impl,
         "mode": mode, "of": total, "ours": ours, "passed": passed, "per_vector": {}, "pinned": pinned, "reproduced": n,
         "scored_by": scored_by, "seconds": 0.1, "status": status}
    if reason:
        r["reason"] = reason
        r.pop("exit")
    return r


def made_up():
    impls = {
        "ours-ref": {"author": "ogasurfproject-jpg", "clone_error": None, "commit": "b" * 40, "id": "ours-ref",
                     "language": "JavaScript", "license": None, "ours": True, "repo": None},
        "out-a": {"author": "alice", "clone_error": None, "commit": "c" * 40, "id": "out-a", "language": "Python",
                  "license": "MIT", "ours": False, "repo": "https://github.com/alice/a.git"},
        "out-b": {"author": "bob | co", "clone_error": None, "commit": "d" * 40, "id": "out-b", "language": "Go",
                  "license": "Apache-2.0", "ours": False, "repo": "https://github.com/bob/b.git"},
        "out-gone": {"author": "carol", "clone_error": "not found", "commit": None, "id": "out-gone", "language": "Rust",
                     "license": "MIT", "ours": False, "repo": "https://github.com/carol/c.git"},
    }
    runs = [
        run("spec-x-v0", "ours-ref", True, True, 12, 12),
        run("spec-x-v0", "out-a", False, True, 12, 12, scored_by="implementation", commit="c" * 40),
        run("spec-x-v0", "out-a", False, True, 12, 12, commit="c" * 40, pinned=True),
        run("spec-x-v0", "out-b", False, False, 11, 12, commit="d" * 40),
        run("spec-y-v0", "out-a", False, True, 3, 3, mode="saved", commit="c" * 40),
        run("spec-y-v0", "out-gone", False, False, None, 3, status="not_run", commit=None,
            reason="the repository could not be cloned: not found"),
    ]
    pairs = [{"a": "ours-ref", "agree": False, "b": "out-b", "corpus": "spec-x-v0", "differ": ["case-7"], "of": 12,
              "same": 11, "scored_by": "board", "what": "..."}]
    return seal({"schema": "hs-tsunagi-board-v1", "measured_at": "2026-12-03T19:59:56Z", "repository_commit": "e" * 40,
                 "implementations": impls, "runs": runs, "pairs": pairs, "summary": {}, "differential": {}, "ledger_vlc": None})


def main():
    with tempfile.TemporaryDirectory() as tmp:
        b = made_up()
        p = os.path.join(tmp, "board.json")
        json.dump(b, open(p, "w", encoding="utf-8"))
        check("a sealed board loads", R.load_board(p)["board_sha256"] == b["board_sha256"])

        bad = copy.deepcopy(b)
        bad["runs"][3]["passed"] = True          # a failure turned into a pass after sealing
        json.dump(bad, open(p, "w", encoding="utf-8"))
        try:
            R.load_board(p)
            check("a board changed after its sha256 is refused", False)
        except ValueError as e:
            check("a board changed after its sha256 is refused", "board_sha256" in str(e))

        other = seal(dict(b, schema="something-else"))
        json.dump(other, open(p, "w", encoding="utf-8"))
        try:
            R.load_board(p)
            check("a file that is not a board is refused", False)
        except ValueError:
            check("a file that is not a board is refused", True)

        ip = os.path.join(tmp, "implementations.json")
        json.dump({"implementations": [{"id": "out-a", "written_from": "SPEC.md alone"}, {"id": "ours-ref"}]}, open(ip, "w"))
        meta, isha = R.load_rows_meta(ip)
        rep = R.build(b, meta, isha)
        check("report_sha256 seals the report", R.verify_report(rep))
        t = copy.deepcopy(rep)
        t["corpora"][0]["all_reproduced"] = True
        check("a report changed after sealing does not verify", not R.verify_report(t))

        x, y = rep["corpora"]
        check("corpora keep the board's order", [x["corpus"], y["corpus"]] == ["spec-x-v0", "spec-y-v0"])
        check("every run is a row, none dropped", len(x["rows"]) + len(y["rows"]) == len(b["runs"]))
        check("a corpus with a failing row is not all reproduced", x["all_reproduced"] is False)
        check("distinct implementations are counted once", x["implementations"] == 3 and x["implementations_outside"] == 2)
        check("outside authors exclude this project", x["outside_authors"] == ["alice", "bob | co"])
        check("written_from comes from implementations.json", x["rows"][1]["written_from"] == "SPEC.md alone")
        check("the pair for the corpus is kept, disagreement included", x["pairs"] and x["pairs"][0]["agree"] is False)
        check("summary counts the board's rows", rep["summary"] == {"corpora": 2, "rows": 6, "rows_passed": 4, "rows_not_run": 1,
                                                                    "outside_authors": ["alice", "bob | co", "carol"]})

        out = os.path.join(tmp, "out")
        md, js = R.write(rep, out)
        md2, js2 = R.write(R.build(b, meta, isha), os.path.join(tmp, "out2"))
        check("the same board gives the same bytes", md == md2 and js == js2)
        check("the JSON written is the report", json.loads(js) == rep)
        check("the failing row is shown as not a pass", "11 of 12 cases reproduced, scored by the board (not a pass)" in md)
        check("the row that did not run is shown with its reason", "not run: the repository could not be cloned: not found" in md)
        check("a self-reported row says so", "as the implementation reported it" in md)
        check("a saved-report row says so", "from the reports the author saved" in md and "(saved reports)" in md)
        check("a pinned commit says so", "pinned as agreed with its author" in md)
        check("the disagreement is in the text to paste", "they differ on case-7" in md)
        check("a | in an author's name does not break the table", "bob \\| co" in md)
        check("the board run is named in the text to paste", b["board_sha256"] in md and ("e" * 40) in md)
        check("this project's own code points at this repository", R.REPO + " (this repository)" in md)
        check("an outside repository is shown without .git", "Code: https://github.com/alice/a\n" in md)
        check("a corpus with a failure says how many reproduced every case",
              "3 implementations ran against the 12 cases; 2 of them reproduced every case" in md)
        check("outside authors are named in the text to paste", "2 of them are maintained outside HORIZON SHIELD, by alice and bob | co." in md)
        check("a corpus run only by outside code says so", "All of them are maintained outside HORIZON SHIELD, by alice and carol." in md)
        check("no dash characters U+2012 to U+2015", not (R.DASHES & set(md + js)))

        dash = copy.deepcopy(b)
        dash["implementations"]["out-a"]["author"] = "alice " + chr(0x2014) + " a"
        dash = seal(dash)
        mdd, jsd = R.write(R.build(dash, {}, None), os.path.join(tmp, "out3"))
        check("a dash in an outside author's name does not stop the report", "alice - a" in mdd)
        check("the Markdown has no dash characters even then", not (R.DASHES & set(mdd)))
        check("the JSON keeps the name as it was", "alice " + chr(0x2014) + " a" in jsd)

        # The board in this repository, as the nightly run last kept it.
        real = os.path.join(ROOT, "ops", "tsunagi", "board.json")
        if os.path.exists(real):
            rb = R.load_board(real)
            rmeta, rsha = R.load_rows_meta(os.path.join(HERE, "implementations.json"))
            rr = R.build(rb, rmeta, rsha)
            s, bs = rr["summary"], rb.get("summary") or {}
            check("this repository's board: rows match its summary", s["rows"] == bs.get("runs") and s["rows_passed"] == bs.get("passed"),
                  "%s %s" % (s, bs))
            outside_passing = sorted({r["author"] for c in rr["corpora"] for r in c["rows"] if r["passed"] and not r["ours"]})
            check("this repository's board: outside authors passing match its summary", outside_passing == bs.get("outside_authors_passing"))
            mdr, jsr = R.write(rr, os.path.join(tmp, "real"))
            check("this repository's board: report written and sealed", R.verify_report(json.loads(jsr)) and mdr.startswith("# Implementations"))
        else:
            print("skip this repository's board (ops/tsunagi/board.json not here)")

    print("%d failed" % len(FAILS) if FAILS else "all passed")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
