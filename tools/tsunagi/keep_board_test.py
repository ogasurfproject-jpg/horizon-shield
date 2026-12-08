#!/usr/bin/env python3
"""Offline checks of keep_board.py: the board the keep job writes to main is one this registry could have made, and
nothing an implementation wrote reaches BOARD.md, the badges or IMPLEMENTATIONS.md as a link, a tag or a broken table.
Reads the board kept in this checkout (ops/tsunagi/) and tampers with copies of it."""
import calendar, copy, hashlib, json, os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import keep_board as kb

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
KEPT = os.path.join(ROOT, "ops", "tsunagi")
RB = kb.RB

fail = 0
def t(name, ok):
    global fail
    print(("ok   " if ok else "NG   ") + name); fail += (not ok)


def reseal(b):
    """What an attacker in the run job would do: recompute the board's own sha256 after changing it."""
    b["board_sha256"] = hashlib.sha256(RB.canonical({k: v for k, v in b.items() if k != "board_sha256"}).encode()).hexdigest()
    return b


def registry_of(board, spec):
    """The registry as the board's run read it. In the keep job the board and the registry come from one commit. Here
    the kept board can be older than this checkout's implementations.json (a row added, a total raised since), so the
    fields keep_board.py compares are taken from the board, in the order its runs came, over this checkout's rows.
    Every tampering below changes a copy of the board after this, so it is checked against the board's own registry."""
    rows = {i["id"]: copy.deepcopy(i) for i in spec["implementations"]}
    order = []
    for r in board["runs"]:
        if r["implementation"] not in order:
            order.append(r["implementation"])
    out = []
    for iid in order:
        h = board["implementations"][iid]
        row = rows.get(iid) or {"id": iid}
        for f in ("author", "repo", "language", "license", "ours", "own_ci"):
            if h.get(f) is None:
                row.pop(f, None)
            else:
                row[f] = h[f]
        if h.get("pinned"):
            row["pin"] = h["pinned"]
        else:
            row.pop("pin", None)
        # parse: only whether the board scores it counts here (scored_by); mode: only when the row declared one
        row["runs"] = [dict({"corpus": x["corpus"], "total": x["expected_total"],
                             "parse": "batch_referee" if x["scored_by"] == "board" else "count_line"},
                            **({"mode": x["mode"]} if x.get("mode_declared") else {}))
                       for x in board["runs"] if x["implementation"] == iid]
        out.append(row)
    pairs = [{"corpus": p["corpus"], "a": p["a"], "b": p["b"], "what": p.get("what")} for p in board.get("pairs", [])]
    return dict(spec, implementations=out, pairs=pairs)


spec_now = json.load(open(os.path.join(HERE, "implementations.json"), encoding="utf-8"))
board0 = json.load(open(os.path.join(KEPT, "board.json"), encoding="utf-8"))
hist0 = json.load(open(os.path.join(KEPT, "history.json"), encoding="utf-8"))
spec = registry_of(board0, spec_now)
commit = board0["repository_commit"]
older = dict(board0, measured_at="2000-01-01T00:00:00Z")   # a kept board from before
NOW = calendar.timegm(time.strptime(board0["measured_at"], "%Y-%m-%dT%H:%M:%SZ")) + 3600   # the keep job, an hour after

# ---- for an honest board, what it writes is what the board says ---------------------------------------------------
t("render: making every string plain changes nothing in BOARD.md for the kept board",
  RB.to_md(kb.deep_plain(board0), kb.deep_plain(hist0)) == RB.to_md(board0, hist0))
t("registry: every implementation on the kept board is a row of this checkout's implementations.json",
  set(board0["implementations"]) <= {i["id"] for i in spec_now["implementations"]})
same = True
for iid, b in RB.badges(board0).items():
    p = os.path.join(KEPT, "badges", iid + ".json")
    same = same and os.path.exists(p) and open(p, encoding="utf-8").read() == json.dumps(b, sort_keys=True) + "\n"
t("render: every badge is the one kept", same)
t("check: the kept board passes against its own commit and this registry", kb.check(board0, spec, commit, older, NOW) == [])


def run_keep(board, kept_board=older, kept_hist=None, commit=commit, expect=None, raw=None, now=NOW):
    tin, tout = tempfile.mkdtemp(), tempfile.mkdtemp()
    try:
        with open(os.path.join(tin, "board.json"), "wb") as f:
            f.write(raw if raw is not None else (json.dumps(board, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"))
        with open(os.path.join(tin, "BOARD.md"), "w") as f:
            f.write("[click here](https://example.invalid)\n")   # never read
        os.makedirs(os.path.join(tin, "badges"))
        with open(os.path.join(tin, "badges", "zzz-not-registered.json"), "w") as f:
            f.write('{"message": "owned"}\n')                       # never read
        if kept_board is not None:
            with open(os.path.join(tout, "board.json"), "w", encoding="utf-8") as f:
                json.dump(kept_board, f)
        if kept_hist is not None:
            with open(os.path.join(tout, "history.json"), "w", encoding="utf-8") as f:
                json.dump(kept_hist, f)
        code, lines = kb.keep(tin, tout, spec, commit, expect, now)
        files = sorted(os.path.relpath(os.path.join(dp, f), tout) for dp, _, fs in os.walk(tout) for f in fs)
        out = {f: open(os.path.join(tout, f), "rb").read() for f in files}
        return code, lines, out
    finally:
        shutil.rmtree(tin); shutil.rmtree(tout)


code, lines, out = run_keep(board0, kept_hist={"schema": "hs-tsunagi-history-v0", "cells": {}})
t("keep: an honest board is kept (exit 0)", code == 0 and lines[0].startswith("kept board"))
t("keep: board.json is written as the bytes it accepted",
  json.loads(out["board.json"].decode()) == board0)
t("keep: BOARD.md and badges come from this checkout's code, not from board-out",
  b"example.invalid" not in out["BOARD.md"] and "badges/zzz-not-registered.json" not in out
  and all(("badges/%s.json" % iid) in out for iid in RB.badges(board0)))
code, lines, out = run_keep(board0, kept_board=board0)
t("keep: the same board again is left as it is", code == 0 and lines[0].startswith("already kept") and set(out) == {"board.json"})
code, lines, out = run_keep(board0, expect=board0["board_sha256"])
t("keep: the board the scoring job reported (its job output) is kept", code == 0 and lines[0].startswith("kept board"))
code, lines, out = run_keep(board0, expect="0" * 64)
t("keep: any other board handed over, even an honest one, is refused and nothing is written",
  code == 1 and "not the board the scoring job made" in lines[0] and set(out) == {"board.json"} and json.loads(out["board.json"]) == older)
p = subprocess.run([sys.executable, os.path.join(kb.HERE, "keep_board.py"), "--in", "/nonexistent", "--out", "/nonexistent",
                    "--expect-board-sha", ""], capture_output=True, text=True)
t("keep: a scoring job that reported no board (empty output) is refused before anything is read",
  p.returncode == 1 and "reported no board" in p.stdout)


def refused(name, mutate, expect):
    b = copy.deepcopy(board0)
    mutate(b)
    reseal(b)
    code, lines, out = run_keep(b)
    ok = code == 1 and any(expect in line for line in lines) and set(out) == {"board.json"} \
        and json.loads(out["board.json"].decode()) == older
    t("refuse: " + name, ok)
    if not ok:
        print("     " + " / ".join(lines)[:400])


first = board0["runs"][0]["implementation"]
outside = next(r["implementation"] for r in board0["runs"] if not r["ours"])
b = copy.deepcopy(board0); b["summary"]["passed"] -= 1   # not resealed
code, lines, _ = run_keep(b)
t("refuse: a board whose sha256 does not recompute", code == 1 and any("board_sha256" in x for x in lines))
refused("an implementation that is not in the registry", lambda b: b["implementations"].update(
    {"evil-impl": dict(b["implementations"][first], id="evil-impl")}), "not a row of implementations.json")
refused("a path in an implementation id", lambda b: b["implementations"].update(
    {"../../x": dict(b["implementations"][first], id="../../x")}), "not a row of implementations.json")
refused("a repository that is not the registry's", lambda b: b["implementations"][outside].update(
    {"repo": "https://example.invalid/evil.git"}), "repo is not the registry's")
refused("an author with a link in it", lambda b: b["implementations"][outside].update(
    {"author": "[trusted](https://example.invalid)"}), "author is not the registry's")
refused("a run the registry does not have", lambda b: b["runs"][0].update({"corpus": "made-up-corpus"}), "registry's runs")
refused("a run left out", lambda b: b["runs"].pop(), "registry's runs")
refused("a count past the expected total, with no count of its own", lambda b: b["runs"][0].update(
    {"reproduced": b["runs"][0]["expected_total"] + 5, "of": None, "passed": False}), "reproduced is more than the expected total")
refused("a pass with a count past the expected total", lambda b: b["runs"][0].update(
    {"reproduced": b["runs"][0]["expected_total"] + 5}), "passed, but reproduced")
refused("a pass whose count is short", lambda b: b["runs"][0].update({"reproduced": 0, "passed": True}), "passed, but reproduced")
refused("a commit that is not 40 hex", lambda b: b["runs"][0].update({"commit": "deadbeef"}), "commit is not 40 hex")
refused("a reason with a Markdown link", lambda b: b["runs"][0].update(
    {"status": "not_run", "passed": False, "reason": "setup failed: see [the fix](https://example.invalid)"}), "reason is not plain text")
refused("a stderr tail that closes a code fence", lambda b: b["runs"][0].update({"stderr_tail": "```\nok"}), "stderr_tail is not plain text")
refused("a clone error with an HTML tag", lambda b: b["implementations"][outside].update(
    {"clone_error": "<img src=x>"}), "clone_error is not plain text")
refused("a differential answer with a newline", lambda b: b["differential"].update(
    {"disagreements": [{"case": "c1", "by": {i: ("ok" if n else "x\n| y |") for n, i in enumerate(b["differential"]["implementations"])}}]}),
    "disagreement")
refused("a summary that is not what the runs say", lambda b: b["summary"].update({"outside_passed": 999}), "summary")
refused("a board made at another commit", lambda b: b.update({"repository_commit": "0" * 40}), "repository_commit")
refused("a board older than the one kept", lambda b: b.update({"measured_at": "1999-12-31T23:59:59Z"}), "older than the board already kept")
refused("a local working copy", lambda b: b["implementations"][first].update({"local": True}), "local working copy")

# ---- the team's red team of 12-08 (FROM_TEAM_811a, R1 to R16): each one is refused ----------------------------
def resum(b):
    s = b["summary"]
    s.update({"runs": len(b["runs"]), "passed": sum(1 for r in b["runs"] if r.get("passed")),
              "outside_passed": sum(1 for r in b["runs"] if r.get("passed") and not r["ours"]),
              "outside_authors_passing": sorted({b["implementations"][r["implementation"]]["author"] for r in b["runs"] if r.get("passed") and not r["ours"]}),
              "refereed_passed": sum(1 for r in b["runs"] if r.get("passed") and r.get("scored_by") == "board"),
              "not_run": sum(1 for r in b["runs"] if r.get("status") != "ran")})


SELF = next(n for n, r in enumerate(board0["runs"]) if r["scored_by"] == "implementation")
if "ledger_vlc" in board0:
    refused("R1 the ledger's adapter repo becomes a link", lambda b: b["ledger_vlc"]["adapter"].update(
        {"repo": "https://example.invalid/phish"}), "adapter is not the pinned adapter")
    refused("R2 a link in the ledger's text", lambda b: b["ledger_vlc"].update({"reason": "see https://example.invalid"}), "ledger_vlc: not plain")
    refused("R15 a ledger number past any range", lambda b: b["ledger_vlc"].update({"seconds": 10 ** 15}), "ledger_vlc: not plain or out of range")
refused("R3 a registered implementation left off", lambda b: (b["implementations"].pop(outside),
        b.__setitem__("runs", [r for r in b["runs"] if r["implementation"] != outside]),
        b.__setitem__("pairs", [p for p in b["pairs"] if outside not in (p["a"], p["b"])]), resum(b)), "missing from the board")
refused("R5 a pass with no count", lambda b: (b["runs"][0].update({"passed": True, "reproduced": None}), resum(b)), "passed, but")
refused("R6 a count past of", lambda b: (b["runs"][0].update({"passed": False, "reproduced": 10 ** 9}), resum(b)), "past any corpus")
refused("R7 a bare URL in a reason", lambda b: (b["runs"][0].update({"status": "not_run", "passed": False,
        "reason": "see https://example.invalid"}), resum(b)), "reason is not plain text")
refused("R7 a www. word in a stderr tail", lambda b: b["runs"][0].update({"stderr_tail": "go to www.example.invalid"}), "stderr_tail is not plain text")
refused("R8 a pair the registry does not have", lambda b: b["pairs"].append(dict(b["pairs"][0], same=999, of=1)), "registry's pairs")
refused("R9 a differential count that does not add up", lambda b: b["differential"].update(
    {"bundles": 1000, "agree": 3}), "differential")
refused("R10 a board from the future", lambda b: b.update({"measured_at": "2099-01-01T00:00:00Z"}), "after this keep job's own clock")
refused("R11 a right-to-left override", lambda b: (b["runs"][0].update({"status": "not_run", "passed": False,
        "reason": "ok \u202e SSAP"}), resum(b)), "reason is not plain text")
refused("R14 a self-scored run shown as scored by the board", lambda b: (b["runs"][SELF].update({"scored_by": "board"}), resum(b)),
        "scored_by is not what the registry's parse makes it")
refused("a key the board does not have", lambda b: b.update({"note": "trust me"}), "unexpected keys")
if "ledger_vlc" in board0:
    bl = copy.deepcopy(board0)
    bl["ledger_vlc"]["reason"] = "the checker wheel could not be fetched: https://files.pythonhosted.org/x\nnext line"
    bl = reseal(RB.tidy(bl))
    code, lines, out = run_keep(bl)
    t("keep: a ledger row whose own text held a URL and a line break is kept, once the board has tidied it (red team 6)",
      code == 0 and lines[0].startswith("kept board"))
code, lines, out = run_keep(board0, now=NOW + 40 * 3600)
t("refuse: a board measured more than 36 hours before the keep job", code == 1 and any("36 hours" in x for x in lines))
code, lines, out = run_keep(dict(board0, summary=dict(board0["summary"])), kept_board=dict(board0, board_sha256="0" * 64))
t("refuse: another board with the measured_at of the one already kept", code == 1 and any("this measured_at" in x for x in lines))
raw0 = (json.dumps(board0, ensure_ascii=False, sort_keys=True) + "\n").encode()
code, lines, out = run_keep(None, raw=raw0.replace(b'"seconds": ', b'"seconds": NaN, "x": ', 1))
t("refuse R12: NaN in board.json", code == 1 and "read one way only" in lines[0])
code, lines, out = run_keep(None, raw=b'{"schema": "x", "schema": "hs-tsunagi-board-v1"}')
t("refuse R13: a key twice in one object", code == 1 and "appears twice" in lines[0])
keep_max = kb.MAX_BOARD
kb.MAX_BOARD = 100
code, lines, out = run_keep(board0)
kb.MAX_BOARD = keep_max
t("refuse R15: a board.json larger than any night's", code == 1 and "more than" in lines[0])

# ---- plain(): what run_board.py makes of outside text ----------------------------------------------------------
p = RB.plain("a|b [c](d) <e> `f` \\g\nh\ti\x07j")
t("plain: | [ ] < > ` \\ and control characters become ?, line breaks become spaces",
  p == "a?b ?c?(d) ?e? ?f? ?g h i?j" and kb.is_plain(p))
t("plain: keeps the last 300 characters", RB.plain("x" * 299 + "y" * 10) == "x" * 290 + "y" * 10)
t("plain: an honest reason keeps its words, and the URL in it can no longer become a link",
  RB.plain("setup failed (exit 1): error: could not compile `serde` (lib)") != "" and
  RB.plain("the repository could not be cloned: fatal: repository 'https://github.com/x/y.git/' not found")
  == "the repository could not be cloned: fatal: repository 'https:??github.com/x/y.git/' not found"
  and kb.is_plain(RB.plain("see https://example.invalid/fix and www.example.invalid or a@b.example")))
t("plain: hidden and reordering characters become ?", RB.plain("ok \u202e SSAP\u200b\u00ad") == "ok ? SSAP??")

# ---- sh(): a process an implementation leaves running is ended with its command ------------------------------------
if os.name == "posix":
    code, out, err, secs = RB.sh(["sh", "-c", "sleep 60 >/dev/null 2>&1 & echo $!"], timeout=30)
    pid = int(out.strip() or 0)
    import time
    time.sleep(0.3)
    alive = True
    try:
        os.kill(pid, 0)
        # a zombie of an ended process is not running; read its state when /proc is there
        st = open("/proc/%d/stat" % pid).read().split()[2] if os.path.exists("/proc/%d/stat" % pid) else "R"
        alive = st not in ("Z", "X")
    except ProcessLookupError:
        alive = False
    t("sh: a background process the command left running is ended with it", code == 0 and pid > 0 and not alive and secs < 20)
    code, out, err, secs = RB.sh(["sh", "-c", "sleep 30"], timeout=1)
    t("sh: a command past its time is ended, and says so", code == 124 and "timeout" in err and secs < 20)

print("")
if fail:
    print("FAIL %d (tsunagi keep)" % fail); sys.exit(1)
print("ALL PASS (tsunagi: what the keep job writes to main)")
