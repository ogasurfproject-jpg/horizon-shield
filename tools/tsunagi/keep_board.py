#!/usr/bin/env python3
"""Keep a TSUNAGI board that was made in a job where outside code ran.

The board's run job clones every registered implementation and runs it. Everything that job hands over (board-out/)
is therefore data that an implementation could have written. The keep job used to copy board.json, BOARD.md,
history.json and the badges from it into ops/tsunagi/ and push them to main. This script replaces that copy.

It reads one file, board-out/board.json, and refuses it unless it is a board this checkout could have made:
  - the schema is hs-tsunagi-board-v1, board_sha256 recomputes, and repository_commit is this checkout's commit
    (the run job and the keep job of one workflow run check out the same commit);
  - it is newer than the board already kept (the same board again is left as it is);
  - every implementation it names is a row of tools/tsunagi/implementations.json in this checkout, with that row's
    author, repository, language, licence, own_ci and pin, and its runs are that row's runs, in order, with the row's
    expected totals;
  - every count is a whole number in range, every commit is 40 hex, and the summary is what the runs say;
  - every piece of text that outside code wrote and a page shows (a reason, a clone error, a stderr tail, a
    differential answer) is plain: one line, none of | [ ] < > ` \\ (run_board.py writes them that way).
Then it writes ops/tsunagi/ with this checkout's own code: board.json (the bytes it accepted), history.json (carried
from the history.json already kept), one badge per implementation on the board, and BOARD.md, rendered from a copy of
the board in which every string is plain. Nothing else in board-out/ is read.

A refused board writes nothing: the board already kept stays, and the step ends red with every reason found.

Since 2026-12-08 the board comes from the score job, where no implementation runs: each implementation ran in a job of
its own and the score job replayed only the tapes whose sha256 that implementation's own job printed (tape_gate.py).
--expect-board-sha is the board_sha256 the score job reported as its job output, which nothing after it can change;
a board.json handed over with any other is refused. What this does not do: code an implementation runs can still make
its own job record whatever it likes about itself; a board kept here says what each implementation's own job answered,
scored by this checkout, not that the answers came from honest code.
"""
import argparse, copy, hashlib, importlib.util, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
HEX40 = re.compile(r"[0-9a-f]{40}")
WHEN = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")
SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,120}")
TEXT_CAP = 700


def _run_board():
    """run_board.py beside this file, loaded by path: to_md, badges, update_history, canonical and plain are the same
    code the run job used, read here from this checkout and not from the run job's output."""
    spec = importlib.util.spec_from_file_location("tsunagi_run_board", os.path.join(HERE, "run_board.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RB = _run_board()


def is_plain(s, cap=TEXT_CAP):
    return isinstance(s, str) and len(s) <= cap and not any(c in RB.PLAIN_UNSAFE or ord(c) < 32 or ord(c) == 127 for c in s)


def deep_plain(obj):
    """A copy for rendering only: every string as plain() writes it (nothing cut), keys as they are."""
    if isinstance(obj, dict):
        return {k: deep_plain(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [deep_plain(v) for v in obj]
    if isinstance(obj, str):
        return RB.plain(obj, cap=len(obj) + 1)
    return obj


def _int(v, lo=0, hi=None):
    return isinstance(v, int) and not isinstance(v, bool) and v >= lo and (hi is None or v <= hi)


def check(board, spec, commit, kept=None):
    """Every reason the board cannot be kept; empty when it can."""
    why = []
    if not isinstance(board, dict) or board.get("schema") != "hs-tsunagi-board-v1":
        return ["not an hs-tsunagi-board-v1 board"]
    want = hashlib.sha256(RB.canonical({k: v for k, v in board.items() if k != "board_sha256"}).encode()).hexdigest()
    if board.get("board_sha256") != want:
        why.append("board_sha256 does not recompute")
    if not isinstance(board.get("measured_at"), str) or not WHEN.fullmatch(board["measured_at"]):
        why.append("measured_at is not a UTC time")
    elif isinstance(kept, dict) and isinstance(kept.get("measured_at"), str) and board["measured_at"] < kept["measured_at"]:
        why.append("older than the board already kept (%s)" % kept["measured_at"])
    if not isinstance(board.get("repository_commit"), str) or board["repository_commit"] != commit:
        why.append("repository_commit is not this checkout's commit %s" % commit[:12])

    reg = {i["id"]: i for i in spec["implementations"]}
    heads = board.get("implementations")
    runs = board.get("runs")
    if not isinstance(heads, dict) or not isinstance(runs, list):
        return why + ["implementations or runs missing"]
    for iid, h in heads.items():
        impl = reg.get(iid)
        if impl is None or not SAFE_ID.fullmatch(iid):
            why.append("implementation %r is not a row of implementations.json" % iid[:60]); continue
        if not isinstance(h, dict) or h.get("id") != iid:
            why.append("%s: its head does not name it" % iid); continue
        for f in ("author", "repo", "language", "license", "own_ci"):
            if h.get(f) != impl.get(f):
                why.append("%s: %s is not the registry's" % (iid, f))
        if h.get("ours") is not impl.get("ours"):
            why.append("%s: ours is not the registry's" % iid)
        if h.get("pinned") != impl.get("pin"):
            why.append("%s: pinned is not the registry's pin" % iid)
        if "local" in h:
            why.append("%s: a local working copy is not a nightly run" % iid)
        if h.get("commit") is not None and not (isinstance(h["commit"], str) and HEX40.fullmatch(h["commit"])):
            why.append("%s: commit is not 40 hex" % iid)
        if h.get("clone_error") is not None and not is_plain(h["clone_error"]):
            why.append("%s: clone_error is not plain text" % iid)
        extra = set(h) - {"id", "author", "repo", "language", "license", "ours", "commit", "clone_error", "pinned", "own_ci"}
        if extra:
            why.append("%s: unexpected keys %s" % (iid, ", ".join(sorted(extra))[:120]))

    expected = [(i["id"], r["corpus"], r.get("mode", "rerun"), r["total"])
                for i in spec["implementations"] if i["id"] in heads for r in i["runs"]]
    got = [(r.get("implementation"), r.get("corpus"), r.get("mode"), r.get("expected_total")) if isinstance(r, dict) else None
           for r in runs]
    if got != expected:
        why.append("the runs are not the registry's runs, in its order, with its totals")
    for n, r in enumerate(runs):
        if not isinstance(r, dict):
            why.append("run %d is not an object" % n); continue
        iid = r.get("implementation")
        impl = reg.get(iid) if isinstance(iid, str) else None
        tag = "run %d (%s)" % (n, (iid or "?")[:60] if isinstance(iid, str) else "?")
        if impl is None:
            continue   # reported above
        if r.get("ours") is not impl.get("ours"):
            why.append(tag + ": ours is not the registry's")
        if r.get("pinned") is not bool(impl.get("pin")):
            why.append(tag + ": pinned is not the registry's")
        if r.get("status") not in ("ran", "not_run"):
            why.append(tag + ": status is neither ran nor not_run")
        if "passed" in r and not isinstance(r["passed"], bool):
            why.append(tag + ": passed is not true or false")
        if r.get("status") == "not_run" and r.get("passed"):
            why.append(tag + ": a run that did not run is marked passed")
        if r.get("scored_by") not in ("board", "implementation"):
            why.append(tag + ": scored_by is neither board nor implementation")
        tot = r.get("expected_total")
        for f in ("reproduced", "of"):
            if r.get(f) is not None and not _int(r[f]):
                why.append(tag + ": %s is not a count" % f)
        if r.get("reproduced") is not None and _int(r["reproduced"]) and _int(tot) and r["reproduced"] > tot and r.get("of") is None:
            why.append(tag + ": reproduced is more than the expected total")
        if r.get("passed") and _int(tot) and r.get("reproduced") is not None and r["reproduced"] != tot:
            why.append(tag + ": passed, but reproduced is not the expected total")
        if r.get("commit") is not None and not (isinstance(r["commit"], str) and HEX40.fullmatch(r["commit"])):
            why.append(tag + ": commit is not 40 hex")
        if r.get("commit") != heads.get(iid, {}).get("commit"):
            why.append(tag + ": commit is not its implementation's commit")
        for f in ("reason", "stderr_tail", "problem"):
            if r.get(f) is not None and not is_plain(r[f]):
                why.append(tag + ": %s is not plain text" % f)
        if r.get("tampered_with") is not None and not (isinstance(r["tampered_with"], list) and all(is_plain(x) for x in r["tampered_with"])):
            why.append(tag + ": tampered_with is not a list of plain paths")

    for n, p in enumerate(board.get("pairs") or []):
        if not isinstance(p, dict) or p.get("a") not in reg or p.get("b") not in reg:
            why.append("pair %d does not name two registered implementations" % n); continue
        if p.get("agree") not in (True, False, None):
            why.append("pair %d: agree is not true, false or none" % n)
        for f in ("same", "of"):
            if p.get(f) is not None and not _int(p[f]):
                why.append("pair %d: %s is not a count" % (n, f))
        for f in ("corpus", "reason", "basis", "what", "scored_by"):
            if p.get(f) is not None and not is_plain(p[f]):
                why.append("pair %d: %s is not plain text" % (n, f))
        if p.get("differ") is not None and not (isinstance(p["differ"], list) and all(is_plain(x, 200) for x in p["differ"])):
            why.append("pair %d: differ is not a list of plain names" % n)

    d = board.get("differential")
    if d is not None:
        if not isinstance(d, dict) or d.get("status") not in ("ran", "not_run"):
            why.append("differential: not a ran or not_run record")
        elif d["status"] == "not_run":
            if not is_plain(d.get("reason")):
                why.append("differential: reason is not plain text")
        else:
            ids = d.get("implementations")
            if not isinstance(ids, list) or not all(i in reg for i in ids):
                why.append("differential: names an implementation that is not registered")
                ids = []
            if not (_int(d.get("bundles")) and _int(d.get("agree"), 0, d.get("bundles") if _int(d.get("bundles")) else None)):
                why.append("differential: bundles and agree are not counts")
            for f in ("generator", "note"):
                if d.get(f) is not None and not is_plain(d[f]):
                    why.append("differential: %s is not plain text" % f)
            sk = d.get("skipped")
            if not isinstance(sk, dict) or not all(k in reg and is_plain(v) for k, v in sk.items()):
                why.append("differential: skipped is not registered names with plain reasons")
            dis = d.get("disagreements")
            if not isinstance(dis, list):
                why.append("differential: disagreements is not a list")
            else:
                for x in dis:
                    if not (isinstance(x, dict) and is_plain(x.get("case"), 200) and isinstance(x.get("by"), dict)
                            and set(x["by"]) == set(ids) and all(is_plain(v, 200) for v in x["by"].values())):
                        why.append("differential: a disagreement is not plain answers by the implementations it names")
                        break

    if not why:
        s = board.get("summary") or {}
        want_s = {"runs": len(runs), "passed": sum(1 for r in runs if r.get("passed")),
                  "outside_passed": sum(1 for r in runs if r.get("passed") and not r["ours"]),
                  "outside_authors_passing": sorted({heads[r["implementation"]]["author"] for r in runs if r.get("passed") and not r["ours"]}),
                  "refereed_passed": sum(1 for r in runs if r.get("passed") and r.get("scored_by") == "board"),
                  "not_run": sum(1 for r in runs if r.get("status") != "ran")}
        if s != want_s:
            why.append("the summary is not what the runs say")
    return why


def keep(in_dir, out_dir, spec, commit, expect=None):
    """Returns (code, lines): 0 kept or already kept, 1 refused. expect: the board_sha256 the scoring job reported as
    its job output; a board.json handed over with any other is refused, whatever else it says."""
    raw = open(os.path.join(in_dir, "board.json"), "rb").read()
    try:
        board = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return 1, ["refused: board.json is not UTF-8 JSON"]
    if expect is not None and (not isinstance(board, dict) or board.get("board_sha256") != expect):
        return 1, ["refused: this is not the board the scoring job made (its job reported board %s)" % str(expect)[:16]]
    kept_path = os.path.join(out_dir, "board.json")
    kept = None
    if os.path.exists(kept_path):
        try:
            kept = json.load(open(kept_path, encoding="utf-8"))
        except ValueError:
            kept = None
    if isinstance(kept, dict) and isinstance(board, dict) and kept.get("board_sha256") == board.get("board_sha256") \
            and kept.get("measured_at") == board.get("measured_at"):
        return 0, ["already kept: board %s" % str(board.get("board_sha256"))[:16]]
    why = check(board, spec, commit, kept)
    if why:
        return 1, ["refused: " + w for w in why]
    prev = None
    hist_path = os.path.join(out_dir, "history.json")
    if os.path.exists(hist_path):
        prev = json.load(open(hist_path, encoding="utf-8"))
    hist = RB.update_history(prev, board)
    md = RB.to_md(deep_plain(board), deep_plain(hist))
    os.makedirs(os.path.join(out_dir, "badges"), exist_ok=True)
    with open(kept_path, "wb") as f:
        f.write(raw)
    with open(hist_path, "w", encoding="utf-8") as f:
        f.write(json.dumps(hist, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    for iid, b in RB.badges(board).items():
        with open(os.path.join(out_dir, "badges", iid + ".json"), "w", encoding="utf-8") as f:
            f.write(json.dumps(b, sort_keys=True) + "\n")
    with open(os.path.join(out_dir, "BOARD.md"), "w", encoding="utf-8") as f:
        f.write(md)
    return 0, ["kept board %s, measured %s, %d runs" % (board["board_sha256"][:16], board["measured_at"], len(board["runs"]))]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--in", dest="in_dir", required=True, help="the run job's board-out/ (only board.json is read)")
    ap.add_argument("--out", required=True, help="ops/tsunagi/, where the board is kept")
    ap.add_argument("--implementations", default=os.path.join(HERE, "implementations.json"))
    ap.add_argument("--commit", help="the commit the run job checked out (default: this checkout's HEAD)")
    ap.add_argument("--expect-board-sha", metavar="HEX",
                    help="the board_sha256 the scoring job reported as its job output; any other board is refused")
    a = ap.parse_args(argv)
    if a.expect_board_sha is not None and not re.fullmatch(r"[0-9a-f]{64}", a.expect_board_sha):
        print("refused: the scoring job reported no board (expected 64 hex, got %r)" % a.expect_board_sha[:80])
        return 1
    spec = json.load(open(a.implementations, encoding="utf-8"))
    commit = a.commit or subprocess.run(["git", "-C", ROOT, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    code, lines = keep(a.in_dir, a.out, spec, commit, a.expect_board_sha)
    for line in lines:
        print(line)
    return code


if __name__ == "__main__":
    sys.exit(main())
