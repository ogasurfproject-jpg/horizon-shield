#!/usr/bin/env python3
"""Offline checks of keep_board.py: the board the keep job writes to main is one this registry could have made, and
nothing an implementation wrote reaches BOARD.md, the badges or IMPLEMENTATIONS.md as a link, a tag or a broken table.
Reads the board kept in this checkout (ops/tsunagi/) and tampers with copies of it."""
import copy, hashlib, json, os, shutil, subprocess, sys, tempfile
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
        row["runs"] = [{"corpus": x["corpus"], "mode": x["mode"], "total": x["expected_total"]}
                       for x in board["runs"] if x["implementation"] == iid]
        out.append(row)
    return dict(spec, implementations=out)


spec_now = json.load(open(os.path.join(HERE, "implementations.json"), encoding="utf-8"))
board0 = json.load(open(os.path.join(KEPT, "board.json"), encoding="utf-8"))
hist0 = json.load(open(os.path.join(KEPT, "history.json"), encoding="utf-8"))
spec = registry_of(board0, spec_now)
commit = board0["repository_commit"]
older = dict(board0, measured_at="2000-01-01T00:00:00Z")   # a kept board from before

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
t("check: the kept board passes against its own commit and this registry", kb.check(board0, spec, commit, older) == [])


def run_keep(board, kept_board=older, kept_hist=None, commit=commit, expect=None):
    tin, tout = tempfile.mkdtemp(), tempfile.mkdtemp()
    try:
        with open(os.path.join(tin, "board.json"), "w", encoding="utf-8") as f:
            f.write(json.dumps(board, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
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
        code, lines = kb.keep(tin, tout, spec, commit, expect)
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
    {"reproduced": b["runs"][0]["expected_total"] + 5}), "passed, but reproduced is not the expected total")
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

# ---- plain(): what run_board.py makes of outside text ----------------------------------------------------------
p = RB.plain("a|b [c](d) <e> `f` \\g\nh\ti\x07j")
t("plain: | [ ] < > ` \\ and control characters become ?, line breaks become spaces",
  p == "a?b ?c?(d) ?e? ?f? ?g h i?j" and kb.is_plain(p))
t("plain: keeps the last 300 characters", RB.plain("x" * 299 + "y" * 10) == "x" * 290 + "y" * 10)
t("plain: an honest reason stays as it is",
  RB.plain("setup failed (exit 1): error: could not compile `serde` (lib)") != "" and
  RB.plain("the repository could not be cloned: fatal: repository 'https://github.com/x/y.git/' not found")
  == "the repository could not be cloned: fatal: repository 'https://github.com/x/y.git/' not found")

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
