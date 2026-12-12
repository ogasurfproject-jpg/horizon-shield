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
          "4009985": "40099852e478b700f37bdfa9a761c04a84ca6ff6", "2c5aeba": "2c5aeba387eb840176d1f9da01c71e6b14bba5b0",
          "5ae8a0d": "5ae8a0de1ee7819096595f89029cb470629df016"}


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

    # the sixth pin (v0.16.6): log and witness new bytes, measure, select and convert the fifth pin's; the earlier corpora unchanged
    l6, lb6 = yc.load("yoriai-log-v1-0.16.6")
    added = sorted(set(l6) - set(l5))
    check("log 0.16.6: 454 vectors, every one of v0.16.5's 452 unchanged, and 2 receipts added",
          len(l6) == 454 and all(l6[k] == v for k, v in l5.items()) and len(added) == 2 and all(k.startswith("receipt: ") for k in added))
    enc_ids = [v["id"] for v in lb6["receipts"] if "enclaves" in v]
    check("log 0.16.6: one added receipt is checked with the enclaves of the attestors file, the other without",
          len(enc_ids) == 1 and enc_ids[0] in added and [v["enclaves"] for v in lb6["receipts"] if "enclaves" in v] == ["real"])
    crt = open(os.path.join(yc.DIR_0166, "confidential_space_root.crt"), encoding="ascii").read()
    re6 = lb6.get("real_enclaves") or []
    check("log 0.16.6: the batch hands over the enclave entry of the attestors file with its pinned root as root_pem",
          len(re6) == 1 and re6[0]["kind"] == "gcp-confidential-space" and re6[0]["root_pem"] == crt
          and {k: v for k, v in re6[0].items() if k != "root_pem"} == lb6["real_attestors"]["enclaves"][0])
    check("log 0.16.6: the root's DER is the root_sha256 the entry names", yc.der_sha256(crt) == re6[0]["root_sha256"])
    check("log 0.16.6: the attestors are the same addresses as at the first pin, and the entry for the enclave is new",
          lb6["real_attestors"]["attestors"] == lb5["real_attestors"]["attestors"] and "enclaves" not in lb5["real_attestors"])
    check("the batches of the earlier pins carry no enclaves",
          all("real_enclaves" not in loaded[n][1] and all("enclaves" not in v for v in loaded[n][1].get("receipts", []))
              for n in loaded if not n.endswith(("-0.16.6", "-0.16.7"))))
    ans = perfect(l6)
    ans[enc_ids[0]]["value"] = [[n, not ok] for n, ok in l6[enc_ids[0]]]
    res = yc.score("yoriai-log-v1-0.16.6", l6, ans, 454)
    check("log 0.16.6: the receipt with the enclaves, its checks turned over, fails that vector and no other",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == [enc_ids[0]] and res["reproduced"] == 453)

    w6, wb6 = yc.load("yoriai-witness-v1-0.16.6")
    kinds = {}
    for k in w6:
        kinds[k.rsplit(" ", 1)[0]] = kinds.get(k.rsplit(" ", 1)[0], 0) + 1
    check("witness 0.16.6: 217 vectors, every one of v0.16.5's 73 unchanged, and 20 service, 51 sha2, 32 pss and 41 enclave added",
          len(w6) == 217 and all(w6[k] == v for k, v in w5.items())
          and {k: v for k, v in kinds.items() if k in ("service", "sha2", "pss", "enclave")} == {"service": 20, "sha2": 51, "pss": 32, "enclave": 41})
    check("witness 0.16.6: a service record is scored on its checks and its finding, a provider record on its checks",
          all(set(w6["service %d" % k]) == {"checks", "finding"} for k in range(20))
          and all((set(w6[v["id"]]) == {"checks", "finding"}) if v["kind"] == "service" else isinstance(w6[v["id"]], list) for v in wb6["enclave"]))
    check("witness 0.16.6: the batch carries no checks, no finding and no known answer",
          all(not ({"checks", "finding", "ok", "output"} & set(v)) for part in ("service", "enclave", "sha2", "pss") for v in wb6[part])
          and all(set(v) == {"id", "alg", "input"} for v in wb6["sha2"])
          and all(set(v) == {"id", "alg", "n", "e", "message", "signature", "salt"} for v in wb6["pss"]))
    doc6 = yc.read_pinned("witness-v1.json", "2c5aeba")
    e6 = doc6["enclave"]
    check("witness 0.16.6: each record comes with the attestors and the enclave entries YORIAI's checks give it",
          all(v["attestors"] == ([doc6["test_attestor"]] if c["attestors"] == "test" else c["attestors"])
              and v["enclaves"] == (([e6["enclave_ita"]] if c["enclaves"] == "ita" else c["enclaves"]) if "enclaves" in c else [e6["enclave"]])
              for v, c in zip(wb6["enclave"], e6["cases"])))
    check("witness 0.16.6: the cases on Intel Trust Authority get the entry that names its root",
          any(c.get("enclaves") == "ita" for c in e6["cases"])
          and all("ita" in v["enclaves"][0] for v, c in zip(wb6["enclave"], e6["cases"]) if c.get("enclaves") == "ita"))
    check("witness 0.16.6: a provider record hands over expect and endpoints, a service record its endpoint",
          all(("endpoint" in v) if v["kind"] == "service" else ({"expect", "endpoints"} <= set(v)) for v in wb6["enclave"])
          and all(set(v) == {"id", "record", "attestors", "endpoint"} for v in wb6["service"]))
    ans = perfect(w6)
    ans["service 0"]["value"] = dict(ans["service 0"]["value"], finding="something else")
    ans["pss 0"]["value"] = not w6["pss 0"]
    ans["sha2 0"]["value"] = "00" + w6["sha2 0"][2:]
    res = yc.score("yoriai-witness-v1-0.16.6", w6, ans, 217)
    check("witness 0.16.6: another finding, a turned verdict and a changed digest each fail that vector and no other",
          sorted(k for k, e in res["per_vector"].items() if not e["ok"]) == sorted(["service 0", "pss 0", "sha2 0"]) and res["reproduced"] == 214)
    check("0.16.6: both batches name the tag v0.16.6 and its commit",
          all(yc.load(n)[1]["source"] == {"repo": "ogasurfproject-jpg/yoriai", "commit": COMMIT["2c5aeba"], "tag": "v0.16.6"}
              for n in ("yoriai-log-v1-0.16.6", "yoriai-witness-v1-0.16.6")))
    check("the three files the sixth pin does not copy are pinned by the fifth pin's sha256",
          yc.SAME_AT_0166 == {k: yc.FILES_0165[k] for k in ("measure-v2.json", "select-v1.json", "convert-v1.json")})
    spec = json.load(open(os.path.join(HERE, "implementations.json"), encoding="utf-8"))
    rows6 = [i for i in spec["implementations"] if i["id"] in ("yoriai-python-0.16.6", "yoriai-js-0.16.6")]
    want_runs = [("yoriai-measure-v2-0.16.5", 120), ("yoriai-log-v1-0.16.6", 454), ("yoriai-witness-v1-0.16.6", 217),
                 ("yoriai-select-v1-0.16.5", 54), ("yoriai-convert-v1-0.16.5", 47)]
    check("rows yoriai-python-0.16.6 and yoriai-js-0.16.6: pinned to the tag's commit, the five corpora with their totals (892)",
          len(rows6) == 2 and all(r["pin"] == COMMIT["2c5aeba"] and [(x["corpus"], x["total"]) for x in r["runs"]] == want_runs
                                  and all(x["parse"] == "batch_yoriai_referee" and yc.CORPORA[x["corpus"]] == x["total"] for x in r["runs"])
                                  for r in rows6) and sum(t for _, t in want_runs) == 892)
    saved6 = dict(yc.FILES_0166)
    try:
        for f, corpus in (("witness-v1.json", "yoriai-witness-v1-0.16.6"), ("confidential_space_root.crt", "yoriai-log-v1-0.16.6")):
            yc.FILES_0166[f] = "0" * 64
            try:
                yc.load(corpus)
                refused = False
            except Exception as e:
                refused = ("yoriai-2c5aeba/" + f) in str(e)
            yc.FILES_0166.clear()
            yc.FILES_0166.update(saved6)
            check("0.16.6: a copy of %s that is not the pinned bytes is refused by name" % f, refused)
    finally:
        yc.FILES_0166.clear()
        yc.FILES_0166.update(saved6)
    att6 = yc.read_pinned("attestors.json", "2c5aeba")
    att6["enclaves"][0]["root_sha256"] = "0" * 64
    try:
        yc.real_enclaves("2c5aeba", att6)
        refused = False
    except ValueError as e:
        refused = "is not the certificate root_sha256 names" in str(e)
    check("0.16.6: a root whose DER is not the root_sha256 its entry names is refused, as load_enclaves refuses it", refused)
    check("the corpora of the first five pins are what they were: 111, 424, 72, 438, 51, 31, 45, 120, 54, 73, 452, 47",
          [yc.CORPORA[k] for k in ("yoriai-measure-v2", "yoriai-log-v1", "yoriai-witness-v1", "yoriai-log-v1-0.16.2", "yoriai-select-v1",
                                   "yoriai-convert-v1", "yoriai-convert-v1-0.16.4", "yoriai-measure-v2-0.16.5", "yoriai-select-v1-0.16.5",
                                   "yoriai-witness-v1-0.16.5", "yoriai-log-v1-0.16.5", "yoriai-convert-v1-0.16.5")]
          == [111, 424, 72, 438, 51, 31, 45, 120, 54, 73, 452, 47])

    # the seventh pin (v0.16.7): witness new bytes, measure, select and convert the fifth pin's, log the sixth pin's; the earlier corpora unchanged
    w7, wb7 = yc.load("yoriai-witness-v1-0.16.7")
    kinds = {}
    for k in w7:
        kinds[k.rsplit(" ", 1)[0]] = kinds.get(k.rsplit(" ", 1)[0], 0) + 1
    same = [k for k in w6 if not k.startswith(("enclave ", "pss "))]
    check("witness 0.16.7: 233 vectors, v0.16.6's 73, 20 service and 51 sha2 unchanged, 32 pss with the same answers, and 57 enclave",
          len(w7) == 233 and len(same) == 144 and all(w7[k] == w6[k] for k in same) and all(w7["pss %d" % k] == w6["pss %d" % k] for k in range(32))
          and {k: v for k, v in kinds.items() if k in ("service", "sha2", "pss", "enclave")} == {"service": 20, "sha2": 51, "pss": 32, "enclave": 57})
    doc7 = yc.read_pinned("witness-v1.json", "5ae8a0d")
    e7 = doc7["enclave"]
    names6, names7 = [c["name"] for c in e6["cases"]], [c["name"] for c in e7["cases"]]
    at = [names7.index(x) for x in names6]
    check("witness 0.16.7: the 41 enclave records of v0.16.6 are there by name with what they check, 37 in their place and four at 52, 53, 54 and 56",
          len(set(names7)) == 57 and all(w7["enclave %d" % j] == w6["enclave %d" % i] for i, j in enumerate(at))
          and at[:37] == list(range(37)) and at[37:] == [52, 53, 54, 56])
    new7 = [k for k, x in enumerate(names7) if x not in names6]
    check("witness 0.16.7: 16 enclave records are new, 12 of them checked against the file's entry of the Intel kind",
          new7 == list(range(37, 52)) + [55] and sum(1 for c in e7["cases"] if c.get("enclaves") == "ita_only") == 12
          and all(k in new7 for k, c in enumerate(e7["cases"]) if c.get("enclaves") == "ita_only"))
    named = {"ita": "enclave_ita", "ita_only": "enclave_ita_only"}
    check("witness 0.16.7: each record comes with the attestors and the enclave entries YORIAI's checks give it",
          all(v["attestors"] == ([doc7["test_attestor"]] if c["attestors"] == "test" else c["attestors"])
              and v["enclaves"] == (([e7[named[c["enclaves"]]]] if isinstance(c["enclaves"], str) else c["enclaves"]) if "enclaves" in c else [e7["enclave"]])
              for v, c in zip(wb7["enclave"], e7["cases"])))
    only = [v for v, c in zip(wb7["enclave"], e7["cases"]) if c.get("enclaves") == "ita_only"]
    check("witness 0.16.7: the entry of the Intel kind names Intel's hardware name and an issuer, and carries its root as root_pem",
          all(len(v["enclaves"]) == 1 and v["enclaves"][0]["kind"] == "gcp-confidential-space-ita" and v["enclaves"][0]["hardware"] == ["INTEL_TDX"]
              and "issuer" in v["enclaves"][0] and yc.der_sha256(v["enclaves"][0]["root_pem"]) == v["enclaves"][0]["root_sha256"] for v in only))
    alone = [v for v in wb7["enclave"] if (v["record"].get("attestation") or {}).get("type") == "ita"]
    check("witness 0.16.7: the records of Intel's token alone carry type, report and the certificates, and no token of Google's",
          len(alone) >= 12 and all({"type", "report"} <= set(v["record"]["attestation"]) for v in alone)
          and any(isinstance(v["record"]["attestation"].get("x5c"), list) for v in alone))
    check("witness 0.16.7: the batch carries no checks, no finding and no known answer",
          all(not ({"checks", "finding", "ok", "output"} & set(v)) for part in ("service", "enclave", "sha2", "pss") for v in wb7[part]))
    ans = perfect(w7)
    k7 = "enclave %d" % new7[0]
    ans[k7]["value"] = [[n, not ok] for n, ok in w7[k7]]
    res = yc.score("yoriai-witness-v1-0.16.7", w7, ans, 233)
    check("witness 0.16.7: a record of Intel's token alone, its checks turned over, fails that vector and no other",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == [k7] and res["reproduced"] == 232)
    check("0.16.7: the batch names the tag v0.16.7 and its commit",
          wb7["source"] == {"repo": "ogasurfproject-jpg/yoriai", "commit": COMMIT["5ae8a0d"], "tag": "v0.16.7"})
    re7 = wb7.get("real_enclaves") or []
    crt7 = {f: open(os.path.join(yc.DIR_0167, f), encoding="ascii").read() for f in ("confidential_space_root.crt", "intel_trust_authority_root.crt")}
    check("0.16.7: the attestors file lists three enclave entries, two of Google's kind and one of the Intel kind, each with its pinned root",
          [e["kind"] for e in re7] == ["gcp-confidential-space", "gcp-confidential-space", "gcp-confidential-space-ita"]
          and all(e["root_pem"] == crt7[e["root"]] and yc.der_sha256(e["root_pem"]) == e["root_sha256"] for e in re7)
          and re7[2]["hardware"] == ["INTEL_TDX"] and re7[0] == lb6["real_enclaves"][0])
    check("0.16.7: Google's root is the same bytes as at the sixth pin, and the attestors are the same addresses",
          yc.FILES_0167["confidential_space_root.crt"] == yc.FILES_0166["confidential_space_root.crt"]
          and wb7["real_attestors"]["attestors"] == lb6["real_attestors"]["attestors"])
    check("the four files the seventh pin does not copy are pinned by the sha256 of the fifth and sixth pins",
          yc.SAME_AT_0167 == dict({k: yc.FILES_0165[k] for k in ("measure-v2.json", "select-v1.json", "convert-v1.json")},
                                  **{"log-v1.json": yc.FILES_0166["log-v1.json"]}))
    rows7 = [i for i in spec["implementations"] if i["id"] in ("yoriai-python-0.16.7", "yoriai-js-0.16.7")]
    want_runs = [("yoriai-measure-v2-0.16.5", 120), ("yoriai-log-v1-0.16.6", 454), ("yoriai-witness-v1-0.16.7", 233),
                 ("yoriai-select-v1-0.16.5", 54), ("yoriai-convert-v1-0.16.5", 47)]
    check("rows yoriai-python-0.16.7 and yoriai-js-0.16.7: pinned to the tag's commit, the five corpora with their totals (908)",
          len(rows7) == 2 and all(r["pin"] == COMMIT["5ae8a0d"] and [(x["corpus"], x["total"]) for x in r["runs"]] == want_runs
                                  and all(x["parse"] == "batch_yoriai_referee" and yc.CORPORA[x["corpus"]] == x["total"] for x in r["runs"])
                                  for r in rows7) and sum(t for _, t in want_runs) == 908)
    check("the rows of the sixth pin are what they were",
          [(r["id"], r["pin"], [(x["corpus"], x["total"]) for x in r["runs"]]) for r in rows6]
          == [(i, COMMIT["2c5aeba"], [("yoriai-measure-v2-0.16.5", 120), ("yoriai-log-v1-0.16.6", 454), ("yoriai-witness-v1-0.16.6", 217),
                                      ("yoriai-select-v1-0.16.5", 54), ("yoriai-convert-v1-0.16.5", 47)])
              for i in ("yoriai-python-0.16.6", "yoriai-js-0.16.6")])
    saved7 = dict(yc.FILES_0167)
    try:
        for f in ("witness-v1.json", "attestors.json", "intel_trust_authority_root.crt"):
            yc.FILES_0167[f] = "0" * 64
            try:
                yc.load("yoriai-witness-v1-0.16.7")
                refused = False
            except Exception as e:
                refused = ("yoriai-5ae8a0d/" + f) in str(e)
            yc.FILES_0167.clear()
            yc.FILES_0167.update(saved7)
            check("0.16.7: a copy of %s that is not the pinned bytes is refused by name" % f, refused)
    finally:
        yc.FILES_0167.clear()
        yc.FILES_0167.update(saved7)
    att7 = yc.read_pinned("attestors.json", "5ae8a0d")
    att7["enclaves"][2]["root_sha256"] = "0" * 64
    try:
        yc.real_enclaves("5ae8a0d", att7)
        refused = False
    except ValueError as e:
        refused = "is not the certificate root_sha256 names" in str(e)
    check("0.16.7: an Intel root whose DER is not the root_sha256 its entry names is refused, as load_enclaves refuses it", refused)
    check("the corpora of the sixth pin are what they were: 454, 217",
          [yc.CORPORA[k] for k in ("yoriai-log-v1-0.16.6", "yoriai-witness-v1-0.16.6")] == [454, 217])

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("YORIAI_CORPUS_SELFTEST ok" if not FAILS else "YORIAI_CORPUS_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
