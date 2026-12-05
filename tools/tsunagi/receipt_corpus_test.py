"""Offline checks of receipt_corpus.py, the board's referee for receipt corpora: python3 -I tools/tsunagi/receipt_corpus_test.py

No network and no checkout of the receipt's author: the corpus is rebuilt from the pinned copy, the outside reader is run on
every case, and the referee is given right answers, then answers broken one way at a time.
"""
import copy
import importlib.util
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
X402 = os.path.join(ROOT, "tools", "x402_receipt")
NAME = "x402-delivered-resource-v0"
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


def main():
    rc = by_path("receipt_corpus_under_test", os.path.join(HERE, "receipt_corpus.py"))
    reader = by_path("x402_receipt_reader", os.path.join(X402, "reader.py"))
    cases, batch = rc.load(NAME)
    C = rc.read_pinned(NAME)
    check("12 cases, each named once, one of them accepted", len(cases) == 12 == rc.CORPORA[NAME] and sum(cases.values()) == 1)
    check("the batch carries the five files of every case and nothing about the answer",
          all(set(b) == {"name", "files"} and set(b["files"]) == set(reader.FILES) for b in batch))
    check("the recorded case is the source as pinned, byte for byte",
          [b for b in batch if b["name"] == "recorded"][0]["files"] == {n: open(os.path.join(X402, "source", n), encoding="utf-8").read() for n in reader.FILES})

    p = subprocess.run([sys.executable, "-I", os.path.join(X402, "build_corpus.py"), "--check"], capture_output=True, text=True)
    check("the pinned corpus is what tools/x402_receipt/build_corpus.py builds from source/", p.returncode == 0, p.stdout + p.stderr)

    agree = []
    for b in batch:
        f = {k: (v.encode("utf-8") if k == "delivered_body.json" else json.loads(v)) for k, v in b["files"].items()}
        failed = reader.failed(f)
        agree.append((not failed) == cases[b["name"]])
        meta = [c for c in C["cases"] if c["name"] == b["name"]][0]
        if meta["aimed_at"] and meta["aimed_at"] not in failed:
            agree[-1] = False
    check("the outside reader gives every case the answer the corpus pins, and refuses each for the reason it is aimed at", all(agree))

    right = {k: {"accepted": v} for k, v in cases.items()}
    res = rc.score(NAME, cases, right, 12)
    check("right answers reproduce 12 of 12, scored by the board", res["reproduced"] == res["of"] == 12 and res["scored_by"] == "board")
    res = rc.score(NAME, cases, {k: {"accepted": True} for k in cases}, 12)
    check("accepting everything reproduces only the recorded case", res["reproduced"] == 1
          and res["per_vector"]["delivered-body-one-character"]["result"] == "accepted"
          and res["per_vector"]["delivered-body-one-character"]["want"] == "refused")
    res = rc.score(NAME, cases, {k: {"accepted": False} for k in cases}, 12)
    check("refusing everything misses the recorded case", res["reproduced"] == 11 and not res["per_vector"]["recorded"]["ok"])
    a = copy.deepcopy(right)
    a["recorded"] = {"accepted": True, "why": ["x" * 300] + ["y"] * 9}
    res = rc.score(NAME, cases, a, 12)
    check("why is kept (five, each cut at 200 characters) and not scored",
          res["reproduced"] == 12 and len(res["per_vector"]["recorded"]["why"]) == 5 and len(res["per_vector"]["recorded"]["why"][0]) == 200)
    for what, bad in (("an error", {"error": "could not read"}), ("an extra key", {"accepted": False, "verdict": "refused"}),
                      ("accepted that is not a boolean", {"accepted": "false"}), ("why that is not a list of strings", {"accepted": False, "why": "x"}),
                      ("a missing answer", None)):
        a = copy.deepcopy(right)
        if bad is None:
            del a["signed-receipt-with-a-denial-code"]
        else:
            a["signed-receipt-with-a-denial-code"] = bad
        res = rc.score(NAME, cases, a, 12)
        e = res["per_vector"]["signed-receipt-with-a-denial-code"]
        check("%s counts against the implementation, with the problem named" % what, res["reproduced"] == 11 and not e["ok"] and e.get("problem"))
    a = dict(right, **{"a-case-nobody-asked-for": {"accepted": True}})
    check("an extra case is listed", rc.score(NAME, cases, a, 12).get("extra_cases") == ["a-case-nobody-asked-for"])
    check("no output file, and output that is not an object, are problems",
          rc.score(NAME, cases, None, 12).get("problem") and rc.score(NAME, cases, [1], 12).get("problem")
          and rc.score(NAME, cases, [1], 12)["reproduced"] == 0)

    saved = rc.FILES[NAME]
    rc.FILES[NAME] = (saved[0], "0" * 64)
    try:
        rc.load(NAME)
        check("a changed pin is refused", False)
    except ValueError:
        check("a changed pin is refused", True)
    rc.FILES[NAME] = saved

    # the adapter, as the board runs it: this repository's reader as a checker that reads its own directory
    before = sorted(os.listdir(X402))
    with tempfile.TemporaryDirectory() as t:
        inp, out = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        json.dump(batch, open(inp, "w", encoding="utf-8"), ensure_ascii=False)
        p = subprocess.run([sys.executable, "-I", os.path.join(HERE, "adapters", "receipt_dir_batch.py"), "--checker", "reader.py", inp, out],
                           cwd=X402, capture_output=True, text=True, timeout=600)
        got = json.load(open(out, encoding="utf-8")) if p.returncode == 0 else None
        res = rc.score(NAME, cases, got, 12)
        check("the adapter runs the reader in a copy of its directory per case: 12 of 12", p.returncode == 0 and res["reproduced"] == 12, p.stderr)
        check("the adapter passes on the checker's FAIL lines as why",
              any("receipt: no denial" in w for w in res["per_vector"]["signed-receipt-with-a-denial-code"].get("why", [])))
        check("the adapter changed nothing in the checker's directory", sorted(os.listdir(X402)) == before, os.listdir(X402))

    # v1: v0 and the two cases the receipt's author asked for on 2026-12-05
    V1 = "x402-delivered-resource-v1"
    cases1, batch1 = rc.load(V1)
    C1 = rc.read_pinned(V1)
    check("v1: 14 cases, each named once, one of them accepted", len(cases1) == 14 == rc.CORPORA[V1] and sum(cases1.values()) == 1)
    check("v1: its first 12 cases are v0's, byte for byte, with the same recorded files, source and test key",
          C1["cases"][:12] == C["cases"] and C1["files"] == C["files"] and C1["source"] == C["source"] and C1["test_key"] == C["test_key"])
    check("v1: the two added cases are the key signed end to end and the authorization's signature",
          [c["name"] for c in C1["cases"][12:]] == ["signed-end-to-end-under-another-key", "authorization-signature-not-the-payer"]
          and not any(cases1[c["name"]] for c in C1["cases"][12:]))
    agree1 = []
    for b1 in batch1:
        f = {k: (v.encode("utf-8") if k == "delivered_body.json" else json.loads(v)) for k, v in b1["files"].items()}
        failed = reader.failed(f)
        meta = [c for c in C1["cases"] if c["name"] == b1["name"]][0]
        agree1.append((not failed) == cases1[b1["name"]] and (not meta["aimed_at"] or meta["aimed_at"] in failed))
    check("v1: the outside reader gives every case the pinned answer, for the reason it is aimed at", all(agree1))
    res = rc.score(V1, cases1, {k: {"accepted": v} for k, v in cases1.items()}, 14)
    check("v1: right answers reproduce 14 of 14", res["reproduced"] == res["of"] == 14)
    v0_answers = {k: {"accepted": v} for k, v in cases.items()}
    res = rc.score(V1, cases1, dict(v0_answers, **{"signed-end-to-end-under-another-key": {"accepted": True},
                                                  "authorization-signature-not-the-payer": {"accepted": True}}), 14)
    check("v1: a checker that accepts the two added cases reproduces 12 of 14", res["reproduced"] == 12
          and not res["per_vector"]["authorization-signature-not-the-payer"]["ok"])
    with tempfile.TemporaryDirectory() as t:
        inp, out = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        json.dump(batch1, open(inp, "w", encoding="utf-8"), ensure_ascii=False)
        p = subprocess.run([sys.executable, "-I", os.path.join(HERE, "adapters", "receipt_dir_batch.py"), "--checker", "reader.py", inp, out],
                           cwd=X402, capture_output=True, text=True, timeout=600)
        got = json.load(open(out, encoding="utf-8")) if p.returncode == 0 else None
        res = rc.score(V1, cases1, got, 14)
        check("v1: the adapter runs the reader on every case: 14 of 14", p.returncode == 0 and res["reproduced"] == 14, p.stderr)

    print("")
    if FAILS:
        print("FAIL %d of %d (receipt corpus)" % (len(FAILS), COUNT[0]))
        return 1
    print("ALL PASS (receipt corpus: %d checks)" % COUNT[0])
    return 0


if __name__ == "__main__":
    sys.exit(main())
