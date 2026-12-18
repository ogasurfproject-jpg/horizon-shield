"""Checks of mhw_corpus.py, the board's referee for the MHW-0 corpus:
python3 -I tools/tsunagi/mhw_corpus_test.py

The corpus (draft 0.1) is built from the author's repository at the pinned commit, as in a board run: the one commit is fetched
from github.com, or read from a checkout of it named by TSUNAGI_MHW_SOURCE (then nothing goes over a network). The
corpus loads only as pinned, nothing of the window is kept in this repository, P1's window is the example's data files unchanged, each case changes
only what its vector says, this project's reader (tools/mhw0/mhw_reader.py) is scored as it answers, and every malformed
answer counts against the implementation.
"""
import copy
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mhw_corpus as mc  # noqa: E402

NAME = "mhw-0-b8868ae"
fails, count = [], [0]


def check(name, cond, detail=None):
    count[0] += 1
    if not cond:
        fails.append(name)
    print(("PASS  " if cond else "FAIL  ") + name + ("" if cond or detail is None else "  " + str(detail)[:300]))


def raises(fn, text):
    try:
        fn()
    except ValueError as e:
        return text in str(e)
    return False


cases, batch = mc.load(NAME)
doc = mc.read_pinned(NAME)
by = {b["name"]: b["files"] for b in batch}
check("ten cases, P1 and F1 to F9, in the vectors' order", [b["name"] for b in batch] == ["P1"] + ["F%d" % i for i in range(1, 10)])
check("P1 expects a pass and every F case at least one failure", cases["P1"] == () and all(cases[k] for k in cases if k != "P1"))
check("P1's window is the example's data files, peers.json and the declaration, unchanged",
      all(by["P1"][f] == "".join(x + "\n" for x in doc["base"][f].split("\n") if x.strip()) for f in mc.DATA))
check("the base data files are the bytes the example's sha256 name",
      all(mc.hashlib.sha256(doc["base"][f].encode("utf-8")).hexdigest() == doc["source"]["sha256"]["data/" + f]
          for f in mc.DATA[:3]))
check("the repository's MIT licence travels with its data", doc["license"].startswith("MIT License")
      and "Copyright (c) 2026 babyblueviper1" in doc["license"])
changed = {k: sorted(f for f in mc.DATA if by[k][f] != by["P1"][f]) for k in by}
check("each case changes only the file its vector touches", changed == {
    "P1": [], "F1": [mc.DATA[0]], "F2": [mc.DATA[0]], "F3": [mc.DATA[0]], "F4": [mc.DATA[1]], "F5": [mc.DATA[1]],
    "F6": [mc.DATA[1]], "F7": [mc.DATA[1]], "F8": [mc.DATA[2]], "F9": [mc.DATA[4]]}, changed)
check("F4 drops one hold, F8 adds one chain row", len(by["F4"][mc.DATA[1]].splitlines()) == 12
      and len(by["F8"][mc.DATA[2]].splitlines()) == len(by["P1"][mc.DATA[2]].splitlines()) + 1)
check("the batch carries no answer", "expect_fail" not in json.dumps(batch)
      and all(sorted(b) == ["files", "name"] and sorted(b["files"]) == sorted(mc.DATA) for b in batch))

perfect = {k: {"fails": list(v)} for k, v in cases.items()}
r = mc.score(NAME, cases, perfect, 10)
check("the vectors' own answers score 10 of 10", r["reproduced"] == r["of"] == 10 and r["scored_by"] == "board")
shuffled = {k: {"fails": list(reversed(v)) + list(v)} for k, v in cases.items()}
check("order and repeats inside an answer do not matter", mc.score(NAME, cases, shuffled, 10)["reproduced"] == 10)
bad = copy.deepcopy(perfect)
bad["F1"]["fails"].append("M1_NOT_YET_ANCHORED")
bad["F2"] = {"fails": ["B3_POSITION"]}
bad["F3"] = {"error": "x"}
bad["F4"] = {"fails": ["C1_MISSED_DAY"], "why": []}
bad["F5"] = {"fails": "B1_ID"}
del bad["F6"]
bad["X1"] = {"fails": []}
r = mc.score(NAME, cases, bad, 10)
check("an id too many, an id too few, an error, another shape, a missing case: each counts against it",
      r["reproduced"] == 4 and [k for k, v in r["per_vector"].items() if not v["ok"]] == ["F1", "F2", "F3", "F4", "F5", "F6"])
check("an extra case is named", r["extra_cases"] == ["X1"])
check("no output file, and an output that is not an object", "no readable" in mc.score(NAME, cases, None, 10)["problem"]
      and "not a JSON object" in mc.score(NAME, cases, [], 10)["problem"])

with tempfile.TemporaryDirectory() as d:
    src, dst = os.path.join(d, "in.json"), os.path.join(d, "out.json")
    with open(src, "w", encoding="utf-8") as f:
        json.dump(batch, f)
    p = subprocess.run([sys.executable, "-I", "-B", os.path.join(HERE, "..", "mhw0", "mhw_reader.py"), "batch", src, dst],
                       capture_output=True, text=True)
    got = json.load(open(dst)) if p.returncode == 0 else None
    r = mc.score(NAME, cases, got, 10)
    check("this project's reader: 10 of 10, every case on exactly the ids its vector names", r["reproduced"] == r["of"] == 10, r)

# nothing of the window is kept in this repository: no line of the three data files is in tools/
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
probe = [x for f in mc.DATA[:3] for x in doc["base"][f].split("\n")[:3] if x.strip()]
hits = []
for dp, dn, fn in os.walk(os.path.join(ROOT, "tools")):
    dn[:] = [x for x in dn if x not in ("__pycache__", "node_modules", ".git")]
    for f in fn:
        with open(os.path.join(dp, f), "rb") as fh:
            raw = fh.read()
        if any(x.encode("utf-8") in raw for x in probe):
            hits.append(os.path.relpath(os.path.join(dp, f), ROOT))
check("no line of the window's data files is kept in tools/ (the corpus is built in each run)", len(probe) == 9 and not hits,
      hits)
check("nothing of the window is kept beside the pin (the declaration now comes from the author's repository)",
      sorted(mc.PINS[NAME]) == ["commit", "corpus_sha256", "path", "repo"]
      and not os.path.exists(os.path.join(HERE, "expected", "mhw-0-declarations")))

with tempfile.TemporaryDirectory() as d:
    src = os.environ.get(mc.SOURCE_ENV)
    import shutil
    if src:
        bad = os.path.join(d, "src")
        shutil.copytree(src, bad, ignore=shutil.ignore_patterns(".git"))
        with open(os.path.join(bad, "LICENSE"), "a", encoding="utf-8") as f:
            f.write("\n")
        os.environ[mc.SOURCE_ENV] = bad
        mc._BUILT.clear()
        check("a source that builds other bytes is refused", raises(lambda: mc.load(NAME), "pinned sha256"))
        os.environ[mc.SOURCE_ENV] = src
    else:
        check("a source that builds other bytes is refused (needs TSUNAGI_MHW_SOURCE; skipped)", True)
    if src:
        bad = os.path.join(d, "src2")
        shutil.copytree(src, bad, ignore=shutil.ignore_patterns(".git"))
        fn = os.path.join(bad, mc.PINS[NAME]["path"], "data", mc.DATA[4])
        with open(fn, "rb") as f:
            raw = f.read()
        with open(fn, "wb") as f:
            f.write(raw.replace(b'"kind": 1', b'"kind": 2', 1))
        os.environ[mc.SOURCE_ENV] = bad
        mc._BUILT.clear()
        check("a declaration that is not the author's bytes is refused", raises(lambda: mc.load(NAME), "SHA256SUMS"))
        os.environ[mc.SOURCE_ENV] = src
    else:
        check("a declaration that is not the author's bytes is refused (needs TSUNAGI_MHW_SOURCE; skipped)", True)

print(("%d of %d checks failed" % (len(fails), count[0])) if fails else ("mhw_corpus: %d checks, ALL PASS" % count[0]))
sys.exit(1 if fails else 0)
