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
import argparse, calendar, copy, hashlib, importlib.util, json, math, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
HEX40 = re.compile(r"[0-9a-f]{40}")
WHEN = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")
SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,120}")
TEXT_CAP = 700
MAX_BOARD = 16 << 20          # the 12-07 board was 2.0 MB
FUTURE = 600                  # a board measured more than 10 minutes after this keep job's own clock is refused
STALE = 36 * 3600             # and one measured more than 36 hours before it
MAX_COUNT = 100000


def _run_board():
    """run_board.py beside this file, loaded by path: to_md, badges, update_history, canonical and plain are the same
    code the run job used, read here from this checkout and not from the run job's output."""
    spec = importlib.util.spec_from_file_location("tsunagi_run_board", os.path.join(HERE, "run_board.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RB = _run_board()


def is_plain(s, cap=TEXT_CAP):
    """One line of words: none of | [ ] < > ` \\, no control or invisible character, and nothing GitHub would turn
    into a link by itself (://, a word starting www., an e-mail address)."""
    return (isinstance(s, str) and len(s) <= cap
            and not any(c in RB.PLAIN_UNSAFE or ord(c) < 32 or ord(c) == 127 or ord(c) in RB.INVISIBLE for c in s)
            and not RB.LINKY.search(s))


def no_link(s):
    """Text the ledger's checker wrote may hold brackets (the page makes them ?), never a link or an invisible character."""
    return isinstance(s, str) and not RB.LINKY.search(s) and not any(ord(c) in RB.INVISIBLE or ord(c) < 32 for c in s)


def strict_json(raw):
    """board.json as RFC 8259 JSON, read one way only: a key twice in one object, NaN or Infinity, or more than
    MAX_BOARD bytes is an error, never a value a reader might take differently."""
    if len(raw) > MAX_BOARD:
        raise ValueError("board.json is %d bytes, more than %d" % (len(raw), MAX_BOARD))

    def pairs(kv):
        d = {}
        for k, v in kv:
            if k in d:
                raise ValueError("a key appears twice in one object: %r" % k[:60])
            d[k] = v
        return d

    def const(name):
        raise ValueError("%s is not JSON" % name)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=const)


LINK_KEYS = ("repo", "own_ci", "checker", "adapter", "export")   # subtrees check() verifies against this checkout


def deep_plain(obj, links=False):
    """A copy for rendering only: every string as plain() writes it (nothing cut), keys as they are. A link survives
    only under LINK_KEYS, text check() has found equal to this checkout's own (a registry row's repo and own_ci, the
    pinned checker and adapter, the ledger's own export URL); everywhere else it is unlinked."""
    if isinstance(obj, dict):
        return {k: deep_plain(v, links or k in LINK_KEYS) for k, v in obj.items()}
    if isinstance(obj, list):
        return [deep_plain(v, links) for v in obj]
    if isinstance(obj, str):
        return RB.plain(obj, cap=len(obj) + 1, links=links)
    return obj


def _int(v, lo=0, hi=None):
    return isinstance(v, int) and not isinstance(v, bool) and v >= lo and (hi is None or v <= hi)


def _ledger(lv, why):
    """The ledger's VLC-1 row: the pinned checker and adapter, the ledger's own export URL, finite numbers in range,
    and no link or invisible character in any text the checker wrote."""
    LV = RB.LEDGER_VLC
    if not isinstance(lv, dict) or lv.get("schema") != LV.SCHEMA or lv.get("status") not in ("ran", "not_run"):
        why.append("ledger_vlc: not a ran or not_run row of %s" % LV.SCHEMA); return
    ck = {k: LV.CHECKER[k] for k in ("name", "version", "author", "license", "url", "sha256", "module", "module_sha256") if k in LV.CHECKER}
    if lv.get("checker") != ck:
        why.append("ledger_vlc: checker is not the pinned checker")
    if lv.get("adapter") != dict(LV.ADAPTER):
        why.append("ledger_vlc: adapter is not the pinned adapter")
    ex = lv.get("export")
    if ex is not None and not (isinstance(ex, dict) and ex.get("url") in (None, LV.EXPORT_URL)):
        why.append("ledger_vlc: export is not the ledger's own export")
    bad = []

    def walk(o, path, depth):
        if depth > 12:
            bad.append(path + " (too deep)"); return
        if isinstance(o, dict):
            for k, v in o.items():
                if path == "" and k in ("checker", "adapter"):
                    continue
                if path == ".export" and k == "url":
                    continue
                if not (isinstance(k, str) and no_link(k) and len(k) <= 200):
                    bad.append(path + " key"); continue
                walk(v, path + "." + k, depth + 1)
        elif isinstance(o, list):
            if len(o) > 5000:
                bad.append(path + " (too long)"); return
            for i, v in enumerate(o):
                walk(v, "%s[%d]" % (path, i), depth + 1)
        elif isinstance(o, str):
            if not (no_link(o) and len(o) <= 4000):
                bad.append(path)
        elif isinstance(o, bool) or o is None:
            pass
        elif isinstance(o, int):
            if abs(o) > 10 ** 12:
                bad.append(path)
        elif isinstance(o, float):
            if not math.isfinite(o) or abs(o) > 10 ** 12:
                bad.append(path)
        else:
            bad.append(path)
    walk(lv, "", 0)
    if bad:
        why.append("ledger_vlc: not plain or out of range at %s" % ", ".join(bad[:5])[:300])


def check(board, spec, commit, kept=None, now=None):
    """Every reason the board cannot be kept; empty when it can. now: this keep job's clock (seconds since the epoch)."""
    why = []
    now = time.time() if now is None else now
    if not isinstance(board, dict) or board.get("schema") != "hs-tsunagi-board-v1":
        return ["not an hs-tsunagi-board-v1 board"]
    want = hashlib.sha256(RB.canonical({k: v for k, v in board.items() if k != "board_sha256"}).encode()).hexdigest()
    if board.get("board_sha256") != want:
        why.append("board_sha256 does not recompute")
    if not isinstance(board.get("measured_at"), str) or not WHEN.fullmatch(board["measured_at"]):
        why.append("measured_at is not a UTC time")
    else:
        try:
            at = calendar.timegm(time.strptime(board["measured_at"], "%Y-%m-%dT%H:%M:%SZ"))
        except ValueError:
            at = None
            why.append("measured_at is not a time that exists")
        if at is not None and at > now + FUTURE:
            why.append("measured_at %s is after this keep job's own clock" % board["measured_at"])
        if at is not None and at < now - STALE:
            why.append("measured_at %s is more than 36 hours before this keep job" % board["measured_at"])
        if isinstance(kept, dict) and isinstance(kept.get("measured_at"), str):
            if board["measured_at"] < kept["measured_at"]:
                why.append("older than the board already kept (%s)" % kept["measured_at"])
            elif board["measured_at"] == kept["measured_at"] and board.get("board_sha256") != kept.get("board_sha256"):
                why.append("the board already kept has this measured_at and other contents")
    if not isinstance(board.get("repository_commit"), str) or board["repository_commit"] != commit:
        why.append("repository_commit is not this checkout's commit %s" % commit[:12])

    reg = {i["id"]: i for i in spec["implementations"]}
    heads = board.get("implementations")
    runs = board.get("runs")
    if not isinstance(heads, dict) or not isinstance(runs, list):
        return why + ["implementations or runs missing"]
    missing = [i for i in reg if i not in heads]
    if missing:   # a row that could not run is on the board as not run; it is never left off
        why.append("registered implementations missing from the board: %s" % ", ".join(missing)[:200])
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

    reg_runs = [(i, r) for i in spec["implementations"] for r in i["runs"]]
    expected = [(i["id"], r["corpus"], r.get("mode", "rerun"), r["total"]) for i, r in reg_runs]
    got = [(r.get("implementation"), r.get("corpus"), r.get("mode"), r.get("expected_total")) if isinstance(r, dict) else None
           for r in runs]
    if got != expected:
        why.append("the runs are not the registry's runs, in its order, with its totals")
        reg_runs = [None] * len(runs)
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
        rr = reg_runs[n][1] if n < len(reg_runs) and reg_runs[n] else None
        if rr is not None:
            if r.get("scored_by") != ("board" if rr["parse"] in RB.BOARD_SCORED else "implementation"):
                why.append(tag + ": scored_by is not what the registry's parse makes it")
            if bool(r.get("mode_declared")) != ("mode" in rr):
                why.append(tag + ": mode_declared is not the registry's")
        tot = r.get("expected_total")
        for f in ("reproduced", "of"):
            if r.get(f) is not None and not _int(r[f]):
                why.append(tag + ": %s is not a count" % f)
        if r.get("reproduced") is not None and _int(r["reproduced"]) and _int(tot) and r["reproduced"] > tot and r.get("of") is None:
            why.append(tag + ": reproduced is more than the expected total")
        if r.get("passed") and (r.get("status") != "ran" or r.get("reproduced") != tot or r.get("of") not in (None, tot)):
            why.append(tag + ": passed, but reproduced (and of) is not the expected total")
        for f in ("reproduced", "of"):
            if _int(r.get(f)) and r[f] > MAX_COUNT:
                why.append(tag + ": %s is past any corpus" % f)
        if _int(r.get("reproduced")) and _int(r.get("of")) and r["reproduced"] > r["of"]:
            why.append(tag + ": reproduced is more than the cases it was read against")
        if r.get("commit") is not None and not (isinstance(r["commit"], str) and HEX40.fullmatch(r["commit"])):
            why.append(tag + ": commit is not 40 hex")
        if r.get("commit") != heads.get(iid, {}).get("commit"):
            why.append(tag + ": commit is not its implementation's commit")
        for f in ("reason", "stderr_tail", "problem"):
            if r.get(f) is not None and not is_plain(r[f]):
                why.append(tag + ": %s is not plain text" % f)
        if r.get("tampered_with") is not None and not (isinstance(r["tampered_with"], list) and all(is_plain(x) for x in r["tampered_with"])):
            why.append(tag + ": tampered_with is not a list of plain paths")

    bp = board.get("pairs") or []
    if [(p.get("a"), p.get("b"), p.get("corpus")) if isinstance(p, dict) else None for p in bp] != \
            [(p["a"], p["b"], p["corpus"]) for p in spec.get("pairs", [])]:
        why.append("the pairs are not the registry's pairs, in its order")
    for n, p in enumerate(bp):
        if not isinstance(p, dict) or p.get("a") not in reg or p.get("b") not in reg:
            why.append("pair %d does not name two registered implementations" % n); continue
        if _int(p.get("same")) and _int(p.get("of")) and (p["same"] > p["of"] or p["of"] > MAX_COUNT):
            why.append("pair %d: same and of are not counts of one comparison" % n)
        if p.get("agree") is True and p.get("of") is not None and p.get("same") != p.get("of"):
            why.append("pair %d: agree, but not on every vector" % n)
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
            if not (_int(d.get("bundles"), 1, 1000) and _int(d.get("agree"), 0, d.get("bundles") if _int(d.get("bundles")) else None)):
                why.append("differential: bundles and agree are not counts")
            elif isinstance(d.get("disagreements"), list) and d["agree"] != d["bundles"] - len(d["disagreements"]):
                why.append("differential: agree is not the bundles less the disagreements")
            if len(ids) < 2:
                why.append("differential: fewer than two implementations is no comparison")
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

    if "ledger_vlc" in board:
        _ledger(board["ledger_vlc"], why)
    extra = set(board) - {"schema", "measured_at", "repository_commit", "implementations", "runs", "pairs", "differential",
                          "summary", "ledger_vlc", "board_sha256"}
    if extra:
        why.append("unexpected keys %s" % ", ".join(sorted(extra))[:120])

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


def keep(in_dir, out_dir, spec, commit, expect=None, now=None):
    """Returns (code, lines): 0 kept or already kept, 1 refused. expect: the board_sha256 the scoring job reported as
    its job output; a board.json handed over with any other is refused, whatever else it says."""
    raw = open(os.path.join(in_dir, "board.json"), "rb").read()
    try:
        board = strict_json(raw)
    except (UnicodeDecodeError, ValueError, RecursionError) as x:
        return 1, ["refused: board.json is not JSON read one way only (%s)" % str(x)[:120]]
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
    why = check(board, spec, commit, kept, now)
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
