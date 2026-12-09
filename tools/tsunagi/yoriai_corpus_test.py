"""Offline checks of yoriai_corpus.py, the board's referee for YORIAI's vectors: python3 tools/tsunagi/yoriai_corpus_test.py

No network and no YORIAI checkout: the answers are built from the pinned values, then broken one way at a time.
"""
import copy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import yoriai_corpus as yc  # noqa: E402

FAILS = []
COUNT = [0]


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


COMMIT = {"ee6069c": "ee6069c12ca282e74f321222f0f256af1cd2587d", "299e481": "299e481ee94f8237b04d4d362154cbb8c71a8eb0",
          "e032452": "e032452cc3d30a567d2c6d41fe95c41a17b4af7c", "c06aafa": "c06aafac43e2a2026f89dac6d1aba92b009a502e",
          "4009985": "40099852e478b700f37bdfa9a761c04a84ca6ff6"}


def perfect(cases):
    return {k: {"value": copy.deepcopy(v)} for k, v in cases.items()}


def main():
    loaded = {}
    for name, total in yc.CORPORA.items():
        cases, batch = yc.load(name)
        loaded[name] = (cases, batch)
        check("%s: %d vectors, each named once" % (name, total), len(cases) == total)
        check("%s: the batch names its corpus and the commit the vectors were taken from" % name,
              batch["corpus"] == name and batch["source"]["commit"] == COMMIT[yc.PIN_OF[name]])
        res = yc.score(name, cases, perfect(cases), total)
        check("%s: the pinned values themselves reproduce every vector" % name,
              res["reproduced"] == res["of"] == total and all(e["ok"] for e in res["per_vector"].values()))
        check("%s: the board scored it, and result and want are the same sha256 when they agree" % name,
              res["scored_by"] == "board" and all(e["result"] == e["want"] for e in res["per_vector"].values()))

    cases, batch = loaded["yoriai-log-v1"]
    ans = perfect(cases)
    ans["root 3"]["value"] = "00" * 32
    res = yc.score("yoriai-log-v1", cases, ans, 424)
    bad = [k for k, e in res["per_vector"].items() if not e["ok"]]
    check("log: one changed root fails that vector and no other", bad == ["root 3"] and res["reproduced"] == 423)
    check("log: a wrong value keeps the start of what was written", res["per_vector"]["root 3"].get("got") == json.dumps("00" * 32))
    ans = perfect(cases)
    del ans["inclusion 2/5"]
    ans["head signature"] = {"error": "no key"}
    ans["receipt signature"] = {"value": cases["receipt signature"], "note": "extra key"}
    ans["a vector the corpus does not have"] = {"value": 1}
    res = yc.score("yoriai-log-v1", cases, ans, 424)
    pv = res["per_vector"]
    check("log: a missing vector counts against", pv["inclusion 2/5"]["ok"] is False and pv["inclusion 2/5"]["problem"] == "missing")
    check("log: an error counts against and is kept", pv["head signature"]["ok"] is False and "no key" in pv["head signature"]["problem"])
    check("log: an answer with another key beside value counts against", pv["receipt signature"]["ok"] is False)
    check("log: an extra vector is listed", res.get("extra_cases") == ["a vector the corpus does not have"])
    check("log: 421 of 424", res["reproduced"] == 421)
    check("log: no output is no pass", yc.score("yoriai-log-v1", cases, None, 424)["reproduced"] == 0
          and "no readable output" in yc.score("yoriai-log-v1", cases, None, 424)["problem"])
    check("log: an output that is not an object keyed by name is no pass",
          "not a JSON object" in yc.score("yoriai-log-v1", cases, [1, 2], 424)["problem"])
    check("log: the inclusion vectors hand the implementation the path and root to verify, as YORIAI's check does",
          all(set(v) == {"id", "index", "size", "path", "root"} for v in batch["tree"]["inclusion"]))
    check("log: the root vectors hand over only the size", all(set(v) == {"id", "size"} for v in batch["tree"]["roots"]))
    check("log: the batch carries the attestors file for receipts made with the real attestors",
          isinstance(batch.get("real_attestors", {}).get("attestors"), list))

    cases, batch = loaded["yoriai-measure-v2"]
    ans = perfect(cases)
    k0 = "measure 0"
    ans[k0]["value"] = dict(ans[k0]["value"], tool="anything", reading="anything", something_else=1)
    res = yc.score("yoriai-measure-v2", cases, ans, 111)
    check("measure: keys that are not in expected (tool, reading, others) are not compared, as measure-v2.json says",
          res["per_vector"][k0]["ok"] and res["per_vector"][k0]["result"] == res["per_vector"][k0]["want"])
    k1 = "measure 1"
    check("measure: the pinned expected values have no top-level reading", "reading" not in cases[k1])
    ans = perfect(cases)
    ans[k1]["value"] = dict(ans[k1]["value"], effective_voters=float(ans[k1]["value"]["effective_voters"]))
    res = yc.score("yoriai-measure-v2", cases, ans, 111)
    check("measure: a number written as a JSON number, not a string with three decimals, fails", res["per_vector"][k1]["ok"] is False)
    ans = perfect(cases)
    del ans[k1]["value"]["tally"]
    res = yc.score("yoriai-measure-v2", cases, ans, 111)
    check("measure: a key of expected that the answer lacks fails", res["per_vector"][k1]["ok"] is False)
    check("measure: the batch carries each input and no expected value",
          all(set(v) == {"id", "input"} for v in batch["vectors"]))

    check("numbers: 3 and 3.0 are the same value, 3 and 3.5 are not",
          yc.canonical({"a": [3.0, 1.0]}) == yc.canonical({"a": [3, 1]}) and yc.canonical(3.5) != yc.canonical(3))
    check("numbers: true is not 1", yc.canonical(True) != yc.canonical(1))

    cases, batch = loaded["yoriai-witness-v1"]
    check("witness: the batch carries no checks and no expected report",
          all("checks" not in v for v in batch["cases"]) and all("expected" not in v for v in batch["reports"]))
    check("witness: report witnesses that pointed at a case now hold that case's record",
          all(not (isinstance(r, dict) and "case" in r) for v in batch["reports"] for lst in v["witnesses"].values()
              if isinstance(lst, list) for r in lst))

    saved = dict(yc.FILES)
    try:
        yc.FILES["log-v1.json"] = "0" * 64
        try:
            yc.load("yoriai-log-v1")
            refused = False
        except ValueError as e:
            refused = "pinned sha256" in str(e)
        check("a vector file that is not the pinned bytes is refused", refused)
    finally:
        yc.FILES.clear()
        yc.FILES.update(saved)

    # the second pin (v0.16.2): the log with the published answers, and select
    old, _ = loaded["yoriai-log-v1"]
    cases, batch = loaded["yoriai-log-v1-0.16.2"]
    pubs = [k for k in cases if k.startswith("publication: ")]
    check("log 0.16.2: the 424 vectors of the first pin, the same names and the same values, and 14 published answers more",
          len(pubs) == 14 and set(cases) - set(pubs) == set(old) and all(yc.canonical(cases[k]) == yc.canonical(old[k]) for k in old))
    check("log 0.16.2: the batch hands over each publication, its proof and the key, and no expected checks",
          [v["id"] for v in batch["publications"]] == pubs and all(set(v) == {"id", "publication", "proof", "key"} for v in batch["publications"]))
    check("log: the first pin's batch has no publications", "publications" not in loaded["yoriai-log-v1"][1])
    ans = perfect(cases)
    ans[pubs[0]]["value"] = [[n, not ok] for n, ok in cases[pubs[0]]]
    res = yc.score("yoriai-log-v1-0.16.2", cases, ans, 438)
    check("log 0.16.2: one publication whose checks are turned over fails that vector and no other",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == [pubs[0]] and res["reproduced"] == 437)
    cases, batch = loaded["yoriai-select-v1"]
    check("select: the batch carries each input and no expected value, and no attestors file",
          all(set(v) == {"id", "input"} for v in batch["vectors"]) and "real_attestors" not in batch)
    check("select: the pinned expected values have no top-level reading", all("reading" not in c for c in cases.values() if isinstance(c, dict)))
    k1 = "select 0"
    ans = perfect(cases)
    ans[k1]["value"] = dict(ans[k1]["value"], tool={"name": "x"}, reading="words")
    check("select: tool and reading are not compared, as select-v1.json says",
          yc.score("yoriai-select-v1", cases, ans, 51)["reproduced"] == 51)
    ans = perfect(cases)
    ans[k1]["value"] = dict(ans[k1]["value"], voters=ans[k1]["value"]["voters"] + 1)
    res = yc.score("yoriai-select-v1", cases, ans, 51)
    check("select: one changed key of expected fails that vector and no other",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == [k1])
    saved2 = dict(yc.FILES_0162)
    try:
        yc.FILES_0162["select-v1.json"] = "0" * 64
        try:
            yc.load("yoriai-select-v1")
            refused = False
        except ValueError as e:
            refused = "yoriai-299e481/select-v1.json" in str(e)
        check("a vector file of the second pin that is not the pinned bytes is refused, and the first pin still loads",
              refused and len(yc.load("yoriai-log-v1")[0]) == 424)
    finally:
        yc.FILES_0162.clear()
        yc.FILES_0162.update(saved2)
    check("the two files the second pin does not copy are pinned by the first pin's sha256",
          yc.SAME_AT_0162 == {"measure-v2.json": yc.FILES["measure-v2.json"], "witness-v1.json": yc.FILES["witness-v1.json"]})

    # the third pin (v0.16.3): the votes from promptfoo and Inspect AI
    cases, batch = yc.load("yoriai-convert-v1")
    check("convert: 31 vectors, 8 of them refusals with their exact text, the rest the votes",
          len(cases) == 31 and sum(1 for c in cases.values() if set(c) == {"error"}) == 8 and sum(1 for c in cases.values() if set(c) == {"result"}) == 23)
    check("convert: the batch carries each input, its format and its options, no expected value, no error text and no attestors file",
          set(batch) == {"vectors", "corpus", "source", "schema"} and len(batch["vectors"]) == 31
          and all(set(v) == {"id", "format", "options", "input"} and v["format"] in ("promptfoo", "inspect") for v in batch["vectors"]))
    check("convert: the batch names the tag v0.16.3 and its commit",
          batch["source"] == {"repo": "ogasurfproject-jpg/yoriai", "commit": COMMIT["e032452"], "tag": "v0.16.3"})
    check("convert: the pinned answers reproduce all 31", yc.score("yoriai-convert-v1", cases, perfect(cases), 31)["reproduced"] == 31)
    kerr = [k for k, c in cases.items() if "error" in c][0]
    kres = [k for k, c in cases.items() if "result" in c][0]
    ans = perfect(cases)
    ans[kerr] = {"value": {"error": cases[kerr]["error"] + "."}}
    res = yc.score("yoriai-convert-v1", cases, ans, 31)
    check("convert: an error text one character off fails that vector and no other", res["reproduced"] == 30 and not res["per_vector"][kerr]["ok"])
    ans = perfect(cases)
    ans[kres] = {"value": {"error": "made-up"}}
    ans[kerr] = {"value": {"result": cases[kres]["result"]}}
    res = yc.score("yoriai-convert-v1", cases, ans, 31)
    check("convert: an error where votes are due, and votes where an error is due, both fail",
          res["reproduced"] == 29 and not res["per_vector"][kres]["ok"] and not res["per_vector"][kerr]["ok"])
    saved3 = dict(yc.FILES_0163)
    try:
        yc.FILES_0163["convert-v1.json"] = "0" * 64
        try:
            yc.load("yoriai-convert-v1")
            refused = False
        except Exception as e:
            refused = "yoriai-e032452/convert-v1.json" in str(e)
        check("convert: a copy that is not the pinned bytes is refused by name", refused)
    finally:
        yc.FILES_0163.clear()
        yc.FILES_0163.update(saved3)
    check("the corpora of the first two pins are what they were: 111, 424, 72, 438, 51",
          [yc.CORPORA[k] for k in ("yoriai-measure-v2", "yoriai-log-v1", "yoriai-witness-v1", "yoriai-log-v1-0.16.2", "yoriai-select-v1")] == [111, 424, 72, 438, 51])

    # the fourth pin (v0.16.4): the votes from promptfoo, Inspect AI and DeepEval
    c3, _ = yc.load("yoriai-convert-v1")
    cases, batch = yc.load("yoriai-convert-v1-0.16.4")
    check("convert 0.16.4: 45 vectors, 12 of them refusals with their exact text, the rest the votes",
          len(cases) == 45 and sum(1 for c in cases.values() if set(c) == {"error"}) == 12 and sum(1 for c in cases.values() if set(c) == {"result"}) == 33)
    check("convert 0.16.4: its first 31 vectors are those of v0.16.3, the same names and the same values",
          all(cases["convert %d" % k] == c3["convert %d" % k] for k in range(31)))
    check("convert 0.16.4: the 14 added are DeepEval runs, 4 of them refusals",
          [v["format"] for v in batch["vectors"][31:]] == ["deepeval"] * 14
          and sum(1 for k in range(31, 45) if "error" in cases["convert %d" % k]) == 4)
    check("convert 0.16.4: the batch carries each input, its format and its options, no expected value, no error text and no attestors file",
          set(batch) == {"vectors", "corpus", "source", "schema"} and len(batch["vectors"]) == 45
          and all(set(v) == {"id", "format", "options", "input"} and v["format"] in ("promptfoo", "inspect", "deepeval") for v in batch["vectors"]))
    check("convert 0.16.4: the batch names the tag v0.16.4 and its commit",
          batch["source"] == {"repo": "ogasurfproject-jpg/yoriai", "commit": COMMIT["c06aafa"], "tag": "v0.16.4"})
    check("convert 0.16.4: the pinned answers reproduce all 45", yc.score("yoriai-convert-v1-0.16.4", cases, perfect(cases), 45)["reproduced"] == 45)
    kde = [k for k in ("convert %d" % i for i in range(31, 45)) if "result" in cases[k]][0]
    ans = perfect(cases)
    ans[kde] = {"value": {"result": cases["convert 0"]["result"] if "result" in cases["convert 0"] else []}}
    res = yc.score("yoriai-convert-v1-0.16.4", cases, ans, 45)
    check("convert 0.16.4: another run's votes for a DeepEval vector fail that vector and no other",
          res["reproduced"] == 44 and not res["per_vector"][kde]["ok"])
    saved4 = dict(yc.FILES_0164)
    try:
        yc.FILES_0164["convert-v1.json"] = "0" * 64
        try:
            yc.load("yoriai-convert-v1-0.16.4")
            refused = False
        except Exception as e:
            refused = "yoriai-c06aafa/convert-v1.json" in str(e)
        check("convert 0.16.4: a copy that is not the pinned bytes is refused by name", refused)
    finally:
        yc.FILES_0164.clear()
        yc.FILES_0164.update(saved4)
    check("the corpora of the first three pins are what they were: 111, 424, 72, 438, 51, 31",
          [yc.CORPORA[k] for k in ("yoriai-measure-v2", "yoriai-log-v1", "yoriai-witness-v1", "yoriai-log-v1-0.16.2", "yoriai-select-v1",
                                   "yoriai-convert-v1")] == [111, 424, 72, 438, 51, 31])

    # the fifth pin (v0.16.5): all five files new, each a corpus of its own; the earlier corpora unchanged
    m1, _ = yc.load("yoriai-measure-v2")
    m5, b5 = yc.load("yoriai-measure-v2-0.16.5")
    check("measure 0.16.5: 120 vectors, the first 111 those of the first pin, the same names and the same values",
          len(m5) == 120 and all(m5["measure %d" % k] == m1["measure %d" % k] for k in range(111)))
    s1, _ = yc.load("yoriai-select-v1")
    s5, _ = yc.load("yoriai-select-v1-0.16.5")
    check("select 0.16.5: 54 vectors, the first 51 those of v0.16.2", len(s5) == 54 and all(s5["select %d" % k] == s1["select %d" % k] for k in range(51)))
    w1, _ = yc.load("yoriai-witness-v1")
    w5, wb5 = yc.load("yoriai-witness-v1-0.16.5")
    check("witness 0.16.5: 73 vectors, every one of the first pin's 72 unchanged, and report 8 added",
          len(w5) == 73 and all(w5[k] == v for k, v in w1.items()) and sorted(set(w5) - set(w1)) == ["report 8"])
    l2, _ = yc.load("yoriai-log-v1-0.16.2")
    l5, lb5 = yc.load("yoriai-log-v1-0.16.5")
    added = sorted(set(l5) - set(l2))
    check("log 0.16.5: 452 vectors, every one of v0.16.2's 438 unchanged, and 7 receipts and 7 published answers added",
          len(l5) == 452 and all(l5[k] == v for k, v in l2.items()) and len(added) == 14
          and sum(1 for k in added if k.startswith("receipt: ")) == 7 and sum(1 for k in added if k.startswith("publication: ")) == 7)
    check("log and witness 0.16.5: the batch carries the attestors file, the same bytes as at the first pin",
          lb5.get("real_attestors") == wb5.get("real_attestors") and isinstance(lb5.get("real_attestors", {}).get("attestors"), list)
          and yc.FILES_0165["attestors.json"] == yc.FILES["attestors.json"])
    c4, _ = yc.load("yoriai-convert-v1-0.16.4")
    c5, cb5 = yc.load("yoriai-convert-v1-0.16.5")
    check("convert 0.16.5: 47 vectors, 12 refusals with their exact text as at v0.16.4, the first 34 those of v0.16.4",
          len(c5) == 47 and sum(1 for c in c5.values() if set(c) == {"error"}) == 12
          and all(c5["convert %d" % k] == c4["convert %d" % k] for k in range(34)))
    check("0.16.5: every batch names the tag v0.16.5 and its commit",
          all(yc.load(n)[1]["source"] == {"repo": "ogasurfproject-jpg/yoriai", "commit": COMMIT["4009985"], "tag": "v0.16.5"}
              for n in yc.CORPORA if n.endswith("-0.16.5")))
    check("measure 0.16.5: compared on the keys of expected only, as at the first pin",
          "yoriai-measure-v2-0.16.5" in yc.BY_EXPECTED_KEYS and "yoriai-select-v1-0.16.5" in yc.BY_EXPECTED_KEYS)
    saved5 = dict(yc.FILES_0165)
    try:
        yc.FILES_0165["measure-v2.json"] = "0" * 64
        try:
            yc.load("yoriai-measure-v2-0.16.5")
            refused = False
        except Exception as e:
            refused = "yoriai-4009985/measure-v2.json" in str(e)
        check("measure 0.16.5: a copy that is not the pinned bytes is refused by name", refused)
    finally:
        yc.FILES_0165.clear()
        yc.FILES_0165.update(saved5)
    check("the corpora of the first four pins are what they were: 111, 424, 72, 438, 51, 31, 45",
          [yc.CORPORA[k] for k in ("yoriai-measure-v2", "yoriai-log-v1", "yoriai-witness-v1", "yoriai-log-v1-0.16.2", "yoriai-select-v1",
                                   "yoriai-convert-v1", "yoriai-convert-v1-0.16.4")] == [111, 424, 72, 438, 51, 31, 45])

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("YORIAI_CORPUS_SELFTEST ok" if not FAILS else "YORIAI_CORPUS_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
