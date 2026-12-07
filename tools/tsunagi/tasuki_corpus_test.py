"""Offline checks of tasuki_corpus.py, the board's referee for the tasuki walk: python3 -I tools/tsunagi/tasuki_corpus_test.py

No network: the corpus is read from the pinned vectors, both adapters (the Python walk and tasuki.mjs) are run on the
batch, and the referee is given right answers, then answers broken one way at a time.
"""
import copy
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
NENRIN = os.path.join(ROOT, "workers", "hs-ledger", "nenrin")
NAME = "nenrin-tasuki-walk-v1"
FAILS = []
COUNT = [0]


def check(what, cond, detail=""):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what + ("" if cond else "  " + str(detail)[-800:]))
    if not cond:
        FAILS.append(what)


def by_path(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def run_adapter(cmd, batch):
    with tempfile.TemporaryDirectory(prefix="tasuki-io-") as t:
        fin, fout = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        json.dump(batch, open(fin, "w", encoding="utf-8"), ensure_ascii=False)
        p = subprocess.run(cmd + [fin, fout], cwd=os.path.join(HERE, "adapters"), capture_output=True, text=True, timeout=600)
        try:
            return p.returncode, json.load(open(fout, encoding="utf-8")), p.stderr
        except (OSError, ValueError):
            return p.returncode, None, p.stderr


def main():
    tc = by_path("tasuki_corpus_under_test", os.path.join(HERE, "tasuki_corpus.py"))
    cases, batch = tc.load(NAME)
    check("the corpus holds 20 cases, each a closed world with no expectation in it",
          len(cases) == 20 and len(batch) == 20 and all(set(b) == {"name", "record_sha256", "now", "answers"} for b in batch))
    V = tc.read_pinned(NAME)
    check("the pin names the vectors file and its sha256", tc.read_pin(NAME)["file"] == "workers/hs-ledger/nenrin/tasuki-v0/vectors/tasuki-walk-v1.json")
    check("every case's links are the walk's eleven, in order", all([x[0] for x in e["links"]] == V["links"] for e in cases.values()))

    saved = tc.VECTORS[NAME]
    with tempfile.TemporaryDirectory() as t:
        p = os.path.join(t, "v.json")
        raw = open(saved, "rb").read()
        open(p, "wb").write(raw.replace(b'"not_yet"', b'"holds"', 1))
        tc.VECTORS[NAME] = p
        try:
            tc.load(NAME)
            check("a vectors file that is not the pinned bytes is refused", False)
        except ValueError:
            check("a vectors file that is not the pinned bytes is refused", True)
    tc.VECTORS[NAME] = saved

    want = {k: copy.deepcopy(v) for k, v in cases.items()}
    r = tc.score(NAME, cases, want, 20)
    check("right answers: 20 of 20", r["reproduced"] == r["of"] == 20 and "extra_cases" not in r, r)
    bad = copy.deepcopy(want)
    k = "frozen-1107"
    bad[k]["links"][1][1] = "missing"
    r = tc.score(NAME, cases, bad, 20)
    check("one link's state changed: that case fails and says which link", r["reproduced"] == 19 and not r["per_vector"][k]["ok"]
          and any(d.startswith("check->day") for d in r["per_vector"][k]["differs"]), r["per_vector"][k])
    bad = copy.deepcopy(want)
    bad[k]["links"][8][2] = None
    check("one follows changed: that case fails", tc.score(NAME, cases, bad, 20)["reproduced"] == 19)
    bad = copy.deepcopy(want)
    bad[k]["causes"] = list(reversed(bad[k]["causes"]))
    check("causes out of order: that case fails", tc.score(NAME, cases, bad, 20)["reproduced"] == 19 or len(bad[k]["causes"]) < 2)
    bad = copy.deepcopy(want)
    bad[k]["why"] = "x"
    r = tc.score(NAME, cases, bad, 20)
    check("an answer with a field not asked for is another shape", r["reproduced"] == 19 and "problem" in r["per_vector"][k])
    bad = copy.deepcopy(want)
    bad[k] = {"error": "no"}
    check("an error counts against", tc.score(NAME, cases, bad, 20)["reproduced"] == 19)
    bad = copy.deepcopy(want)
    del bad[k]
    bad["not-a-case"] = want[k]
    r = tc.score(NAME, cases, bad, 20)
    check("a missing case counts against and an extra case is listed", r["reproduced"] == 19 and r["extra_cases"] == ["not-a-case"])
    check("no output file and an output of another shape", tc.score(NAME, cases, None, 20)["reproduced"] == 0
          and tc.score(NAME, cases, [], 20)["problem"] == "the output file is not a JSON object keyed by case name")

    code, out, err = run_adapter([sys.executable, "-I", "tasuki_batch.py", os.path.join(NENRIN, "sdk-python", "src")], batch)
    r = tc.score(NAME, cases, out, 20) if isinstance(out, dict) else {"reproduced": 0}
    check("the Python walk through its adapter: 20 of 20", code == 0 and r["reproduced"] == 20, err or r)
    node = shutil.which("node")
    if node is None:
        check("node is on PATH for the JavaScript walk", False)
    else:
        code, out, err = run_adapter([node, "tasuki_batch.mjs", os.path.join(NENRIN, "tasuki-v0", "tasuki.mjs")], batch)
        r = tc.score(NAME, cases, out, 20) if isinstance(out, dict) else {"reproduced": 0}
        check("the JavaScript walk (tasuki.mjs) through its adapter: 20 of 20", code == 0 and r["reproduced"] == 20, err or r)

    print("")
    if FAILS:
        print("FAIL %d of %d (tasuki corpus)" % (len(FAILS), COUNT[0]))
        sys.exit(1)
    print("ALL PASS %d (tasuki corpus)" % COUNT[0])


if __name__ == "__main__":
    main()
