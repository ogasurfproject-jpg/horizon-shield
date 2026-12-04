#!/usr/bin/env python3
"""TSUNAGI implementation report: the board, read the way a specification author needs it.

    python3 tools/tsunagi/implementation_report.py --board ops/tsunagi/board.json \
        --implementations tools/tsunagi/implementations.json --out ops/tsunagi

Writes IMPLEMENTATIONS.md and implementation_report.json beside the board. For each corpus it lists every
implementation the board ran, who maintains it, the commit it ran, how it was scored and what it reproduced, and it
gives a block of plain text that an author can paste into an Implementation Status section of an Internet-Draft
(RFC 7942) or a Test Cases section of an EIP. Every line comes from one board run, and the text names that run by
its board.json sha256.

It reads two JSON files and writes two files. It runs no code from anyone, needs no network and no secret, and the
same board.json always gives the same bytes. It refuses a board.json whose board_sha256 does not match its contents.

What a row establishes: that this code, at this commit, reproduced these cases on that run, scored as the row says.
What it does not: that the cases cover the specification, that the code is correct elsewhere, or that the
specification is right. A failing row, or one that did not run, is listed as it is; nothing here removes it.
"""
import argparse, hashlib, json, os, sys

SCHEMA = "hs-tsunagi-implementation-report-v1"
BOARD_SCHEMA = "hs-tsunagi-board-v1"
REPO = "https://github.com/ogasurfproject-jpg/horizon-shield"
DASHES = {chr(c) for c in range(0x2012, 0x2016)}


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha256_hex(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load_board(path):
    """The board as the nightly run kept it. Refused when its board_sha256 is not the sha256 of the rest of it, the
    same check the keep step of tsunagi-board.yml makes before it commits a board."""
    with open(path, encoding="utf-8") as f:
        board = json.load(f)
    if not isinstance(board, dict) or board.get("schema") != BOARD_SCHEMA:
        raise ValueError("%s is not a %s board" % (path, BOARD_SCHEMA))
    want = board.get("board_sha256")
    got = sha256_hex(canonical({k: v for k, v in board.items() if k != "board_sha256"}))
    if want != got:
        raise ValueError("%s: board_sha256 is %s, its contents hash to %s" % (path, want, got))
    return board


def load_rows_meta(path):
    """{id: {"written_from", "note"}} from implementations.json, and the file's sha256. Optional: without it the report
    says nothing about how an implementation was written."""
    if not path:
        return {}, None
    raw = open(path, "rb").read()
    data = json.loads(raw.decode("utf-8"))
    meta = {}
    for row in data.get("implementations", []):
        if isinstance(row, dict) and isinstance(row.get("id"), str):
            meta[row["id"]] = {"written_from": row.get("written_from"), "note": row.get("note")}
    return meta, hashlib.sha256(raw).hexdigest()


def _row(run, heads, meta):
    iid = run.get("implementation")
    head = heads.get(iid) or {}
    return {
        "implementation": iid,
        "author": head.get("author"),
        "ours": bool(run.get("ours")),
        "language": head.get("language"),
        "license": head.get("license"),
        "repo": head.get("repo"),
        "written_from": (meta.get(iid) or {}).get("written_from"),
        "commit": run.get("commit"),
        "pinned": bool(run.get("pinned")),
        "mode": run.get("mode"),
        "scored_by": run.get("scored_by"),
        "status": run.get("status"),
        "reason": run.get("reason"),
        "reproduced": run.get("reproduced"),
        "of": run.get("of"),
        "expected_total": run.get("expected_total"),
        "passed": bool(run.get("passed")),
    }


def build(board, meta, implementations_sha256=None):
    """The report as one JSON object, everything taken from the board. Corpora and rows keep the board's order."""
    heads = board.get("implementations") or {}
    corpora, order = {}, []
    for run in board.get("runs") or []:
        c = run.get("corpus")
        if c not in corpora:
            corpora[c] = []
            order.append(c)
        corpora[c].append(_row(run, heads, meta))
    pairs = board.get("pairs") or []
    out = []
    for c in order:
        rows = corpora[c]
        totals = sorted({r["expected_total"] for r in rows if isinstance(r["expected_total"], int)})
        ids = []
        for r in rows:
            if r["implementation"] not in ids:
                ids.append(r["implementation"])
        out.append({
            "corpus": c,
            "cases": totals[0] if len(totals) == 1 else totals,
            "implementations": len(ids),
            "implementations_outside": len({r["implementation"] for r in rows if not r["ours"]}),
            "outside_authors": sorted({r["author"] for r in rows if not r["ours"] and r["author"]}),
            "all_reproduced": all(r["passed"] for r in rows),
            "rows": rows,
            "pairs": [{k: p.get(k) for k in ("a", "b", "agree", "same", "of", "scored_by", "differ")}
                      for p in pairs if p.get("corpus") == c],
        })
    runs = board.get("runs") or []
    report = {
        "schema": SCHEMA,
        "what_this_is": ("Each corpus on the TSUNAGI board with every implementation the board ran against it, read from "
                         "one board run. A row shows that the code at that commit reproduced these cases on that run, "
                         "scored as the row says; it does not show that the cases cover the specification, that the "
                         "code is correct elsewhere, or that the specification is right. Failing rows are kept."),
        "board": {"schema": board.get("schema"), "board_sha256": board.get("board_sha256"),
                  "measured_at": board.get("measured_at"), "repository_commit": board.get("repository_commit")},
        "implementations_json_sha256": implementations_sha256,
        "summary": {
            "corpora": len(out),
            "rows": len(runs),
            "rows_passed": sum(1 for r in runs if r.get("passed")),
            "rows_not_run": sum(1 for r in runs if r.get("status") == "not_run"),
            "outside_authors": sorted({(heads.get(r.get("implementation")) or {}).get("author") for r in runs
                                       if not r.get("ours") and (heads.get(r.get("implementation")) or {}).get("author")}),
        },
        "corpora": out,
    }
    report["report_sha256"] = sha256_hex(canonical(report))
    return report


def verify_report(report):
    """True when report_sha256 is the sha256 of the rest of the report."""
    return report.get("report_sha256") == sha256_hex(canonical({k: v for k, v in report.items() if k != "report_sha256"}))


# ---- text ----

def _code(r):
    repo = r["repo"]
    if not repo:
        return REPO + " (this repository)"
    return repo[:-4] if repo.endswith(".git") else repo


def _and(names):
    names = list(names)
    if not names:
        return "authors not recorded"
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _result(r):
    if r["status"] == "not_run":
        return "not run: %s" % (r["reason"] or "no reason recorded")
    n = r["reproduced"] if r["reproduced"] is not None else "?"
    of = r["of"] if r["of"] is not None else "?"
    total = r["expected_total"]
    who = "scored by the board" if r["scored_by"] == "board" else "as the implementation reported it"
    if r["passed"]:
        s = "all %s cases reproduced, %s" % (total if total is not None else of, who)
    else:
        s = "%s of %s cases reproduced, %s (not a pass)" % (n, total if total is not None else of, who)
    if r["mode"] == "saved":
        s += ", from the reports the author saved"
    return s


def _date(ts):
    return (ts or "")[:10] or "an unrecorded date"


def paste_text(corpus, board):
    """Plain text for an Implementation Status section (RFC 7942) or a Test Cases section of an EIP."""
    rows = corpus["rows"]
    lines = ["Implementations of %s, as the TSUNAGI board ran them on %s (UTC)" % (corpus["corpus"], _date(board["measured_at"])), ""]
    cases = corpus["cases"]
    cases = cases if isinstance(cases, int) else " / ".join(str(x) for x in cases)
    full = sorted({r["implementation"] for r in rows if r["passed"]} - {r["implementation"] for r in rows if not r["passed"]})
    n = corpus["implementations"]
    if n == 1:
        lines.append("1 implementation ran against the %s cases, and it %s." % (cases, "reproduced every case" if full else "did not reproduce every case"))
    elif len(full) == n:
        lines.append("%d implementations ran against the %s cases, and all %d reproduced every case." % (n, cases, n))
    else:
        lines.append("%d implementations ran against the %s cases; %d of them reproduced every case, and the others are "
                     "listed below with what they reproduced." % (n, cases, len(full)))
    k = corpus["implementations_outside"]
    if k == n:
        lines.append("%s maintained outside HORIZON SHIELD, by %s." % ("It is" if n == 1 else "All of them are", _and(corpus["outside_authors"])))
    elif k:
        lines.append("%d of them %s maintained outside HORIZON SHIELD, by %s." % (k, "is" if k == 1 else "are", _and(corpus["outside_authors"])))
    else:
        lines.append("All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.")
    seen = []
    for r in rows:
        if r["implementation"] in seen:
            continue
        seen.append(r["implementation"])
        mine = [x for x in rows if x["implementation"] == r["implementation"]]
        lines += ["", "o  %s" % r["implementation"],
                  "   Maintained by: %s%s" % (r["author"] or "not recorded", " (HORIZON SHIELD)" if r["ours"] else ""),
                  "   Code: %s" % _code(r)]
        lang = "; ".join(x for x in (r["language"], ("licence " + r["license"]) if r["license"] else None) if x)
        if lang:
            lines.append("   Language: %s" % lang)
        if r["written_from"]:
            lines.append("   Written from: %s" % r["written_from"])
        commits = []
        for x in mine:
            if x["commit"] and x["commit"] not in commits:
                commits.append(x["commit"])
        for cm in commits:
            pinned = any(x["pinned"] for x in mine if x["commit"] == cm)
            lines.append("   Tested at: commit %s (%s)" % (cm, "pinned as agreed with its author" if pinned else "its default branch head that night"))
        for x in mine:
            lines.append("   Result: %s" % _result(x))
    if corpus["pairs"]:
        lines += ["", "Compared case by case between implementations by different people:"]
        for p in corpus["pairs"]:
            lines.append("   %s and %s: %s of %s cases give the same answer%s" % (
                p["a"], p["b"], p["same"], p["of"], "" if p["agree"] else " (they differ on %s)" % ", ".join(str(d) for d in (p["differ"] or []))))
    lines += ["",
              "Source: TSUNAGI, %s/blob/main/ops/tsunagi/IMPLEMENTATIONS.md" % REPO,
              "Board run measured %s, board.json sha256 %s;" % (board["measured_at"], board["board_sha256"]),
              "cases as in ogasurfproject-jpg/horizon-shield at commit %s." % board["repository_commit"],
              "A result shows that the code at that commit reproduced these cases on that run.",
              "It does not show that the cases cover the specification, or that the code is",
              "correct beyond them."]
    return "\n".join(lines)


def _cell(s):
    return str(s).replace("|", "\\|").replace("\n", " ")


def markdown(report):
    b = report["board"]
    s = report["summary"]
    L = ["# Implementations, as the TSUNAGI board last ran them", "",
         "For specification authors. One section per corpus, with every implementation the board ran against it and a "
         "block of plain text you can paste into an Implementation Status section of an Internet-Draft (RFC 7942) or a "
         "Test Cases section of an EIP. Everything here is read from one board run, named below; nothing is added by hand.",
         "",
         "- Board run: measured %s, board.json sha256 `%s`" % (b["measured_at"], b["board_sha256"]),
         "- Cases as in this repository at commit `%s`" % b["repository_commit"],
         "- This report: implementation_report.json, report_sha256 `%s`" % report["report_sha256"],
         "- Rows: %d, of which %d reproduced every case and %d did not run; outside authors: %s"
         % (s["rows"], s["rows_passed"], s["rows_not_run"], ", ".join(s["outside_authors"]) or "none"),
         "",
         "What a row establishes: that this code, at this commit, reproduced these cases on that run, scored as the row "
         "says. What it does not: that the cases cover the specification, that the code is correct elsewhere, or that "
         "the specification is right. A failing row, or one that did not run, is listed as it is.",
         "",
         "Regenerate from any board.json:",
         "",
         "    python3 tools/tsunagi/implementation_report.py --board ops/tsunagi/board.json \\",
         "        --implementations tools/tsunagi/implementations.json --out /tmp/report",
         "",
         "| corpus | cases | implementations | outside this project | every row reproduced |",
         "|---|---|---|---|---|"]
    for c in report["corpora"]:
        L.append("| %s | %s | %d | %s | %s |" % (_cell(c["corpus"]), _cell(c["cases"]), c["implementations"],
                                                  _cell(", ".join(c["outside_authors"]) or "none"), "yes" if c["all_reproduced"] else "**no**"))
    for c in report["corpora"]:
        L += ["", "## %s" % c["corpus"], "",
              "| implementation | maintained by | language | licence | commit | scored by | result |",
              "|---|---|---|---|---|---|---|"]
        for r in c["rows"]:
            res = ("not run" if r["status"] == "not_run" else
                   "%s of %s" % (r["reproduced"] if r["reproduced"] is not None else "?",
                                 r["expected_total"] if r["expected_total"] is not None else r["of"]))
            if r["status"] != "not_run" and not r["passed"]:
                res = "**%s, not a pass**" % res
            if r["mode"] == "saved":
                res += " (saved reports)"
            L.append("| %s | %s | %s | %s | %s%s | %s | %s |" % (
                _cell(r["implementation"]), _cell((r["author"] or "?") + (" (this project)" if r["ours"] else "")),
                _cell(r["language"] or ""), _cell(r["license"] or ""),
                ("`%s`" % r["commit"][:12]) if r["commit"] else "not recorded", " pinned" if r["pinned"] else "",
                "the board" if r["scored_by"] == "board" else "the implementation", res))
        L += ["", "Text to paste:", "", "```text", paste_text(c, report["board"]), "```"]
    L.append("")
    return "\n".join(L)


def write(report, out_dir):
    """IMPLEMENTATIONS.md and implementation_report.json. This file's own words use no dash characters (U+2012 to
    U+2015); one that arrives in a name or a note from implementations.json is shown in the Markdown as a hyphen, so that
    an outside author's text cannot stop the nightly board from being kept. The JSON keeps every value as it was."""
    os.makedirs(out_dir, exist_ok=True)
    md = markdown(report)
    for c in DASHES:
        md = md.replace(c, "-")
    js = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    with open(os.path.join(out_dir, "IMPLEMENTATIONS.md"), "w", encoding="utf-8") as f:
        f.write(md)
    with open(os.path.join(out_dir, "implementation_report.json"), "w", encoding="utf-8") as f:
        f.write(js)
    return md, js


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--board", required=True, help="board.json as the nightly run kept it")
    ap.add_argument("--implementations", help="tools/tsunagi/implementations.json, for how each implementation was written")
    ap.add_argument("--out", required=True, help="directory for IMPLEMENTATIONS.md and implementation_report.json")
    a = ap.parse_args(argv)
    board = load_board(a.board)
    meta, isha = load_rows_meta(a.implementations)
    report = build(board, meta, isha)
    write(report, a.out)
    s = report["summary"]
    print("implementation report: %d corpora, %d rows (%d reproduced every case, %d not run), report %s"
          % (s["corpora"], s["rows"], s["rows_passed"], s["rows_not_run"], report["report_sha256"][:16]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
