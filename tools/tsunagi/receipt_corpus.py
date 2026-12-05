"""Receipt corpora on the TSUNAGI board (parse "batch_receipt_referee"): x402-delivered-resource-v0 and -v1.

The board scores these itself. It reads the corpora pinned beside this file (expected/x402-delivered-resource-v0.json and
-v1.json, sha256 pinned below, built by tools/x402_receipt/build_corpus.py; v1 is v0 and two more cases): the delivered-resource x402 payment receipt of
babyblueviper1/invinoveritas as recorded, and copies of it changed one way each, every one with the answer of HORIZON
SHIELD's reader of the receipt (tools/x402_receipt/reader.py), which the receipt's author does not maintain.

The batch (@in) is a JSON array [{"name", "files": {file name: its text}}], the five files of each case in full and nothing
about the answer. The answer file (@out) is one JSON object keyed by case name; each value is {"accepted": true or false}
with an optional "why" (a list of strings, recorded and not scored), or {"error": "<why>"}. A checker that reads the files
from its own directory runs through adapters/receipt_dir_batch.py. The board compares "accepted" with the corpus exactly:
a missing case, an error, an answer of another shape and an extra case count against the implementation.

What a pass shows: that this checker, at this commit, accepts the recorded receipt and refuses each changed copy, as the
outside reader does. Not that it refuses for the same reason, nor anything the cases do not change.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CORPORA = {"x402-delivered-resource-v0": 12, "x402-delivered-resource-v1": 14}
FILES = {"x402-delivered-resource-v0": ("x402-delivered-resource-v0.json",
                                        "baaa52362cbd19efa884a6a8ed70ca96454183ce8d6fdc29209437593b9301e4"),
         "x402-delivered-resource-v1": ("x402-delivered-resource-v1.json",
                                        "414743034dd68bc152f41c696859189cb4573b5dfb5c37876d05fc53bfb671b4")}
WHY_KEPT = 5


def read_pinned(name):
    fn, pin = FILES[name]
    raw = open(os.path.join(HERE, "expected", fn), "rb").read()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("tools/tsunagi/expected/%s does not match its pinned sha256" % fn)
    return json.loads(raw.decode("utf-8"))


def load(name):
    """(cases {name: accepted}, batch [{name, files}]). The batch carries no answer."""
    C = read_pinned(name)
    if C.get("corpus") != name or C.get("schema") != "hs-tsunagi-receipt-corpus-v0":
        raise ValueError("the pinned file is not the corpus %s" % name)
    cases, batch = {}, []
    for c in C["cases"]:
        if c["name"] in cases:
            raise ValueError("%s names a case twice" % name)
        if not isinstance(c["accepted"], bool) or set(c["files"]) - set(C["files"]):
            raise ValueError("%s: case %s is malformed" % (name, c["name"]))
        cases[c["name"]] = c["accepted"]
        batch.append({"name": c["name"], "files": dict(C["files"], **c["files"])})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch


def _answer(a):
    """(True or False, why) for a well-formed answer, otherwise (None, what is wrong with it)."""
    if not isinstance(a, dict):
        return None, ("missing" if a is None else "not an answer object")
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if "accepted" not in a or set(a) - {"accepted", "why"}:
        return None, "neither {accepted} nor {accepted, why}"
    if not isinstance(a["accepted"], bool):
        return None, "accepted is not true or false"
    why = a.get("why", [])
    if not isinstance(why, list) or not all(isinstance(w, str) for w in why):
        return None, "why is not a list of strings"
    return a["accepted"], [w[:200] for w in why[:WHY_KEPT]]


def _word(b):
    return "accepted" if b else "refused"


def score(name, cases, result, total):
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got, why = _answer(result.get(k) if ok_out else None)
        good = got is not None and got == want
        n += good
        e = {"ok": good, "result": None if got is None else _word(got), "reason": None, "want": _word(want)}
        if got is None:
            e["problem"] = why
        elif why:
            e["why"] = why
        per[k] = e
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by case name"
    return out
