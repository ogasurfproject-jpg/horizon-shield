"""Offline checks of trace_corpus.py, the board's referee for TRACE's anchor inclusion vectors:
python3 -I tools/tsunagi/trace_corpus_test.py

No network and no TRACE checkout: the answers are built from the pinned expectations, then broken one way at a time.
"""
import copy
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import trace_corpus as tc  # noqa: E402

FAILS = []
COUNT = [0]
NAME = "trace-anchor-inclusion-v1"


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def perfect(cases):
    return {k: {"value": v} for k, v in cases.items()}


def refused_with(fn, text):
    try:
        fn()
        return False
    except ValueError as e:
        return text in str(e)


def main():
    cases, batch = tc.load(NAME)
    raw = {f: tc.read_pinned(f) for f in tc.FILES}
    by_name = {v["name"]: v for v in raw.values()}
    check("27 vectors, each named once, 9 expected to pass and 18 to fail",
          len(cases) == 27 and sorted(cases.values()).count("pass") == 9 and sorted(cases.values()).count("fail") == 18)
    check("each failing vector names a passing twin, as TRACE's own test requires",
          all(by_name[v["positive_twin"]]["expected"]["tr_anc_002"] == "pass" for v in raw.values()
              if v["expected"]["tr_anc_002"] == "fail"))
    check("the batch names the corpus, the schema, and the commit, path and licence the vectors were copied from",
          batch["corpus"] == NAME and batch["schema"] == "tsunagi-trace-anchor-batch-v1"
          and batch["source"] == {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
                                  "path": "conformance/tests/vectors/anchor-inclusion", "license": "Apache-2.0"})
    check("the batch hands each vector its claim, receipt and entry, and no expected status, twin, reason or construction",
          len(batch["vectors"]) == 27 and all(set(v) == {"id", "claim", "receipt", "entry"} for v in batch["vectors"]))
    check("the claims and receipts are the pinned files' own values",
          all(v["claim"] == by_name[v["id"]]["claim"] and v["receipt"] == by_name[v["id"]]["receipt"] for v in batch["vectors"]))
    check("the entry is the receipt's root and count with TRACE's test's fixed ts, producer and batch_id",
          all(v["entry"] == {"ts": "2026-10-15T00:00:00Z", "merkle_root": v["receipt"]["merkle_root"],
                             "leaf_count": v["receipt"]["leaf_count"], "producer": "anchor-vectors/1.0.0",
                             "batch_id": "anchor-vectors"} for v in batch["vectors"] if v["entry"] is not None))
    check("only the vector with no receipt gets no entry",
          [v["id"] for v in batch["vectors"] if v["entry"] is None] == ["missing-receipt"]
          and by_name["missing-receipt"]["receipt"] is None)

    res = tc.score(NAME, cases, perfect(cases), 27)
    check("the pinned statuses themselves reproduce all 27, scored by the board",
          res["reproduced"] == res["of"] == 27 and res["scored_by"] == "board" and "problem" not in res)
    check("an agreeing vector keeps result and want, the status, for pairs to compare",
          all(e["ok"] and e["result"] == e["want"] == cases[k] and e["reason"] is None for k, e in res["per_vector"].items()))
    ans = perfect(cases)
    ans["wrong-root"] = {"value": "pass"}
    res = tc.score(NAME, cases, ans, 27)
    check("one turned status fails that vector and no other, and the board keeps what was answered",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == ["wrong-root"] and res["reproduced"] == 26
          and res["per_vector"]["wrong-root"]["result"] == "pass" and res["per_vector"]["wrong-root"]["want"] == "fail")
    ans = perfect(cases)
    ans["tree-1-index-0"] = {"value": "skip"}
    ans["tree-2-index-0"] = {"error": "boom"}
    ans["tree-2-index-1"] = {"value": "pass", "note": 1}
    del ans["tree-3-index-2"]
    ans["a vector the corpus does not have"] = {"value": "pass"}
    res = tc.score(NAME, cases, ans, 27)
    pv = res["per_vector"]
    check("a status other than pass or fail, an error, an answer with another key and a missing vector each count against",
          not pv["tree-1-index-0"]["ok"] and "neither pass nor fail" in pv["tree-1-index-0"]["problem"]
          and not pv["tree-2-index-0"]["ok"] and "boom" in pv["tree-2-index-0"]["problem"]
          and not pv["tree-2-index-1"]["ok"] and not pv["tree-3-index-2"]["ok"] and pv["tree-3-index-2"]["problem"] == "missing"
          and res["reproduced"] == 23)
    check("an extra vector is listed", res.get("extra_cases") == ["a vector the corpus does not have"])
    check("no output, or an output that is not an object keyed by name, is no pass",
          tc.score(NAME, cases, None, 27)["reproduced"] == 0 and "no readable output" in tc.score(NAME, cases, None, 27)["problem"]
          and "not a JSON object" in tc.score(NAME, cases, [1], 27)["problem"])

    saved = dict(tc.FILES)
    try:
        tc.FILES["12-wrong-root.json"] = "0" * 64
        check("a copy that is not the pinned bytes is refused by name",
              refused_with(lambda: tc.load(NAME), "trace-anchor-inclusion-v1/12-wrong-root.json"))
    finally:
        tc.FILES.clear()
        tc.FILES.update(saved)
    tmp = tempfile.mkdtemp()
    saved_dir = tc.DIR
    try:
        d = os.path.join(tmp, "v")
        shutil.copytree(tc.DIR, d)
        open(os.path.join(d, "28-made-up.json"), "w").write("{}")
        tc.DIR = d
        check("a folder holding a file that is not one of the 27 pinned ones is refused",
              refused_with(lambda: tc.load(NAME), "other files than the 27 pinned"))
        os.remove(os.path.join(d, "28-made-up.json"))
        os.remove(os.path.join(d, "01-tree-1-index-0.json"))
        check("a folder missing one of them is refused", refused_with(lambda: tc.load(NAME), "other files than the 27 pinned"))
    finally:
        tc.DIR = saved_dir
        shutil.rmtree(tmp)
    check("the corpus is the one name the board knows, 27", tc.CORPORA == {NAME: 27} and refused_with(lambda: tc.load("x"), "no corpus"))
    check("loading twice gives the same cases and batch", tc.load(NAME) == (cases, batch) and copy.deepcopy(batch) == batch)

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("TRACE_CORPUS_SELFTEST ok" if not FAILS else "TRACE_CORPUS_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
