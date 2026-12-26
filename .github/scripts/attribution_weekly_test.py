#!/usr/bin/env python3
"""attribution_weekly.py without git or the network: find_contributions.py is replaced by fake answers."""
import json, os, subprocess, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import attribution_weekly as w

bad = count = 0


def check(what, got, want):
    global bad, count
    count += 1
    if got != want:
        bad += 1
        print("FAIL %s\n  got  %r\n  want %r" % (what, got, want))


def row(n, inv="silent", verdict="changed"):
    return {"thread": "acme/box#%d" % n, "number": n, "repository": "acme/box", "verdict": verdict, "inventory": inv,
            "mentions": [{"path": "A.md", "line": 1}], "commits": [{"sha": "%040x" % n}], "pull": None, "credits": {"someone": 1}}


def fake(rc, rows=None, stdout=None, seen=None, asked=()):
    def run(cmd, **kw):
        if seen is not None:
            seen.append(cmd)
        out = stdout if stdout is not None else json.dumps({"commit": "c", "rows": rows or [], "unresolved": [], "asked": list(asked)})
        return subprocess.CompletedProcess(cmd, rc, out, "Traceback (most recent call last):\nValueError: x\n" if rc not in (0, 1) or stdout == "" else "")
    return run


def broken(f):
    try:
        f()
    except w.Broken as e:
        return str(e)
    return None


clone = tempfile.mkdtemp(prefix="attribution-test-")
os.makedirs(os.path.join(clone, w.DOCS))
for n in ("HS-ATTRIBUTION-INVENTORY-v1.md", "HS-ATTRIBUTION-INVENTORY-v2.md", "HS-ATTRIBUTION-INVENTORY-v10.md",
          "HS-ATTRIBUTION-DECLARATION-v11.json", "README.md"):
    open(os.path.join(clone, w.DOCS, n), "w").close()

v1 = [row(n) for n in (20, 23, 24, 25, 26, 31, 34, 36, 41, 48, 51, 52, 53, 54, 56, 64, 76, 172, 174, 196, 197)]
seen = []
said = w.watch(clone, "rec.json", fake(1, v1, seen=seen))
check("the watch passes on the known answer", said.startswith("The watch on version 1 (38a38863): 21 silent threads, issue 26"), True)
check("the watch runs version 1's commit and inventory", (seen[0][seen[0].index("--commit") + 1], os.path.basename(seen[0][seen[0].index("--inventory") + 1])),
      (w.V1_COMMIT, "HS-ATTRIBUTION-INVENTORY-v1.md"))
check("the record is passed and data/ is skipped", (seen[0][seen[0].index("--record") + 1], seen[0][seen[0].index("--skip") + 1], "--json" in seen[0]), ("rec.json", "data/", True))
check("the watch is red without issue 26", "it found 21" in (broken(lambda: w.watch(clone, "r", fake(1, [r for r in v1 if r["number"] != 26] + [row(99)]))) or ""), True)
check("the watch is red on 20 threads", "it found 20" in (broken(lambda: w.watch(clone, "r", fake(1, v1[1:]))) or ""), True)
check("the watch counts only the silent ones", broken(lambda: w.watch(clone, "r", fake(1, v1 + [row(300, "left out in words")]))), None)
check("the watch is red when the tool finds nothing", "found 0" in (broken(lambda: w.watch(clone, "r", fake(0, []))) or ""), True)

check("a crash is red", "ended with 2" in (broken(lambda: w.latest(clone, "r", "abc", fake(2))) or ""), True)
check("a traceback that ends with 1 is red", "no JSON" in (broken(lambda: w.latest(clone, "r", "abc", fake(1, stdout=""))) or ""), True)
check("1 with no rows is red", "disagree" in (broken(lambda: w.latest(clone, "r", "abc", fake(1, []))) or ""), True)
check("0 with rows is red", "disagree" in (broken(lambda: w.latest(clone, "r", "abc", fake(0, [row(5)]))) or ""), True)
check("JSON without rows is red", "without rows" in (broken(lambda: w.latest(clone, "r", "abc", fake(0, stdout="[]"))) or ""), True)

seen = []
text = w.latest(clone, "r", "a942c2dc0edbe9c180f6d00f1f15a1a7003ea4fd", fake(1, [row(174, verdict="merged"), row(75, "left out in words")], seen=seen))
check("the newest inventory is v10, not v2", os.path.basename(seen[0][seen[0].index("--inventory") + 1]), "HS-ATTRIBUTION-INVENTORY-v10.md")
check("the given commit is read", seen[0][seen[0].index("--commit") + 1], "a942c2dc0edbe9c180f6d00f1f15a1a7003ea4fd")
check("found threads are listed", ("| #174 | merged | silent | 1 |" in text, "| #75 | changed | left out in words |" in text), (True, True))
check("and counted", text.splitlines()[-1], "2 threads: the inventory is silent on 1 and leaves 1 out in words.")
check("no account names in the summary", "someone" in text, False)
q = {"where": "the text of pull request 73", "number": 3, "ours": "acme/box#3", "or": ["other/lib#3"], "commit": "c"}
check("a question for a person is passed on", w.latest(clone, "r", "abc", fake(0, [], asked=[q])).splitlines()[-1],
      "- the text of pull request 73 says #3 alone, and the lines it changed name other/lib#3")
check("no question, no heading", "A person" in w.latest(clone, "r", "abc", fake(0, [])), False)
check("nothing found is said", "Nothing: every thread" in w.latest(clone, "r", "abc", fake(0, [])), True)

real = w.tool
w.tool = lambda *a, **k: {"rows": [row(5)]}
check("main: latest with findings is 0", w.main(["latest", clone, "r", "abc"]), 0)
w.tool = lambda *a, **k: (_ for _ in ()).throw(w.Broken("x"))
check("main: broken is 2", w.main(["watch", clone, "r"]), 2)
w.tool = real
check("main: wrong arguments are 2", w.main(["watch", clone]), 2)

os.rename(os.path.join(clone, w.DOCS), os.path.join(clone, "gone"))
os.makedirs(os.path.join(clone, w.DOCS))
check("no inventory is red", broken(lambda: w.newest(clone)), "no inventory in docs/attribution")

print("attribution_weekly: %d of %d checks pass" % (count - bad, count))
sys.exit(1 if bad else 0)
