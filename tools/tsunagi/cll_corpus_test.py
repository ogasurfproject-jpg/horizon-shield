"""Offline checks of cll_corpus.py, the board's referee for the CLL signed checkpoint vector sets:
python3 -I tools/tsunagi/cll_corpus_test.py

No network and no checkout of checkpointed-local-log: the answers are built from the pinned expectations, then broken one
way at a time. run_board_test.py runs this file too.
"""
import copy
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cll_corpus as cc  # noqa: E402

FAILS = []
COUNT = [0]
SIG = cc.SIG03
PRE = cc.PRE03
# the members of a vector that carry or hint at its answer; none may reach a batch
ANSWER_KEYS = {"expect", "expected", "valid", "accept", "why", "description", "note"}


def check(what, cond):
    COUNT[0] += 1
    if not cond:
        FAILS.append(what)
        print("FAIL", what)


def walk_keys(x):
    if isinstance(x, dict):
        for k, v in x.items():
            yield k
            yield from walk_keys(v)
    elif isinstance(x, list):
        for v in x:
            yield from walk_keys(v)


def right(cases):
    return {k: {"value": v} for k, v in cases.items()}


loaded = {n: cc.load(n) for n in cc.CORPORA}
check("five groups, with the counts of the vector sets: 26, 54, 14, 90 and 537",
      {n: len(c) for n, (c, _) in loaded.items()} == {SIG: 26, PRE + "/ed25519-raw": 54, PRE + "/ed25519-cose": 14,
                                                       PRE + "/receipt": 90, PRE + "/outcome": 537})
check("each batch names its group and the source commit ed8cd5e0, under Apache-2.0",
      all(b["corpus"] == n and b["source"]["commit"] == "ed8cd5e00550d0aeab17df09888857c30074584b"
          and b["source"]["license"].startswith("Apache-2.0") for n, (_, b) in loaded.items()))
check("no batch carries an expected answer, a reason or a description",
      all(not (set(walk_keys(b["cases"])) & ANSWER_KEYS) for _, b in loaded.values()))
check("each batch holds one case for each expected answer, by the same names",
      all(sorted(c["id"] for c in b["cases"]) == sorted(cases) for cases, b in loaded.values()))
check("the signature group expects each of its six conclusions, the outcome group each of its four, the others true and false",
      set(loaded[SIG][0].values()) == set(cc.CONCLUSIONS) and set(loaded[PRE + "/outcome"][0].values()) == set(cc.OUTCOMES)
      and all(set(loaded[PRE + "/" + g][0].values()) == {True, False} for g in ("ed25519-raw", "ed25519-cose", "receipt")))
check("the outcome batch hands each case its key list, or null where the vectors give none",
      any(c["keys"] is None for c in loaded[PRE + "/outcome"][1]["cases"])
      and all(c["keys"] is None or all(set(k) >= {"log_id", "alg", "public_key_hex"} for k in c["keys"])
              for c in loaded[PRE + "/outcome"][1]["cases"]))

for n, (cases, _) in loaded.items():
    r = cc.score(n, cases, right(cases), len(cases))
    check("%s: the expected answers reproduce every case" % n, r["reproduced"] == r["of"] == len(cases) and "extra_cases" not in r)

# broken one way at a time, on one group of each kind
for n in (SIG, PRE + "/receipt"):
    cases = loaded[n][0]
    k0 = sorted(cases)[0]
    a = right(cases)
    if n == SIG:
        a[k0] = {"value": "valid" if cases[k0] != "valid" else "signature-invalid"}
    else:
        a[k0] = {"value": not cases[k0]}
    check("%s: one wrong answer counts against" % n, cc.score(n, cases, a, len(cases))["reproduced"] == len(cases) - 1)
    a = right(cases); del a[k0]
    r = cc.score(n, cases, a, len(cases))
    check("%s: a missing case counts against" % n, r["reproduced"] == len(cases) - 1 and r["per_vector"][k0]["problem"] == "missing")
    a = right(cases); a[k0] = {"error": "could not read"}
    check("%s: an error counts against" % n, cc.score(n, cases, a, len(cases))["reproduced"] == len(cases) - 1)
    a = right(cases); a["not-a-case"] = {"value": True}
    check("%s: an extra case is named" % n, cc.score(n, cases, a, len(cases)).get("extra_cases") == ["not-a-case"])
    a = right(cases); a[k0] = {"value": cases[k0], "why": "x"}
    check("%s: an answer with another member counts against" % n, cc.score(n, cases, a, len(cases))["reproduced"] == len(cases) - 1)
rc = loaded[PRE + "/receipt"][0]
k1 = sorted(rc)[0]
for bad in (1, 0, "true", "false", None):
    a = right(rc); a[k1] = {"value": bad}
    check("receipt: %r is not a JSON Boolean" % (bad,), cc.score(PRE + "/receipt", rc, a, 90)["reproduced"] == 89)
oc = loaded[PRE + "/outcome"][0]
k2 = sorted(oc)[0]
for bad in ("VERIFIED", "valid", True, "accepted"):
    a = right(oc); a[k2] = {"value": bad}
    check("outcome: %r is not one of the four outcomes" % (bad,), cc.score(PRE + "/outcome", oc, a, 537)["reproduced"] == 536)
check("an output that is not an object reproduces nothing and says so",
      cc.score(SIG, loaded[SIG][0], [], 26)["reproduced"] == 0 and "problem" in cc.score(SIG, loaded[SIG][0], [], 26))
check("no output file reproduces nothing and says so", "problem" in cc.score(SIG, loaded[SIG][0], None, 26))

# the pins: a copy of the directory with one byte changed, or one file more, is refused
tmp = tempfile.mkdtemp()
try:
    shutil.copytree(cc.DIR, os.path.join(tmp, "cll-ed8cd5e"))
    saved = cc.DIR
    cc.DIR = os.path.join(tmp, "cll-ed8cd5e")
    check("the copy loads as it is", len(cc.load(SIG)[0]) == 26)
    p = os.path.join(cc.DIR, "checkpoint-conformance-vectors", "receipt-vectors.json")
    raw = open(p, "rb").read()
    open(p, "wb").write(raw + b" ")
    try:
        cc.load(PRE + "/receipt"); ok = False
    except ValueError as e:
        ok = "pinned sha256" in str(e)
    check("a receipt vector changed after it was pinned is refused", ok)
    open(p, "wb").write(raw)
    open(os.path.join(cc.DIR, "extra.json"), "w").write("{}")
    try:
        cc.load(SIG); ok = False
    except ValueError as e:
        ok = "other files" in str(e)
    check("a file the pins do not name is refused", ok)
    cc.DIR = saved
finally:
    shutil.rmtree(tmp)
try:
    cc.load("cll-03-signature-v2"); ok = False
except ValueError:
    ok = True
check("a name that is not one of the five groups is refused", ok)
try:
    json.loads('{"a": 1, "a": 2}', object_pairs_hook=cc._unique); ok = False
except ValueError:
    ok = True
check("the reader of the pinned files refuses a member name used twice", ok)
check("the deep copy of a batch is the batch (no state kept between loads)", copy.deepcopy(cc.load(SIG)[1]) == cc.load(SIG)[1])

print("")
if FAILS:
    print("CLL_CORPUS_SELFTEST FAIL %d of %d" % (len(FAILS), COUNT[0]))
    sys.exit(1)
print("CLL_CORPUS_SELFTEST ok (%d checks)" % COUNT[0])
