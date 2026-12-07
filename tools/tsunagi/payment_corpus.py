"""Payment corpora on the TSUNAGI board (parse "batch_payment_referee"): check-payment-v0 and check-payment-v1.

The board scores these itself. It reads the corpus pinned beside this file (expected/check-payment-v0.json and -v1.json,
sha256 pinned below, built by tools/x402_check_payment/build_corpus.py): seven EIP-3009 payments on Base from
babyblueviper1/invinoveritas, each with every RPC answer a checker reads for it as recorded, and where the case has them
the verdict that reviewed it and the buyer's bound args. v0 is the cases at d860b8dc; v1 is the same cases at b2f7257,
where the author's checker calls a verdict checked without bound args UNSCOPED (the verdict came first, but nothing shows
it was for these terms), so accept-variable-price-reviewed is reviewed UNSCOPED rather than VERIFIED, and two refuse cases
that are HORIZON SHIELD's, derived from the OneSource case and added with the author's agreement on 2026-12-08 (a
settlement at the bound valid_before; a receipt with two AuthorizationUsed and two Transfer logs). Every case carries the
answer of HORIZON SHIELD's reader of the payment (tools/x402_check_payment/reader.py), which the author of the cases does
not maintain; the build checks it against the author's own expected answers on the seven, and against the answer each
derived case is built for.

The batch (@in) is a JSON array [{"name", "files": {file name: its text}}]: tx.txt, rpc.json and, where the case has them,
verdict.json and args.json, and nothing about the answer. The answer file (@out) is one JSON object keyed by case name;
each value is {"settled": ..., "reviewed": ...} with an optional "why" (a list of strings, recorded and not scored), or
{"error": "<why>"}. settled is VERIFIED, INVALID or UNVERIFIABLE; reviewed is VERIFIED, NOT REVIEWED, INVALID (and in v1
also UNSCOPED), or null when the payment did not settle. A checker with check_payment.py's command line runs through adapters/check_payment_batch.py.
The board compares both answers with the corpus exactly: a missing case, an error, an answer of another shape and an
extra case count against the implementation.

What a pass shows: that this checker, at this commit, gives both answers the outside reader gives on every case, offline.
Not that it reaches them for the same reason, nor anything about payments the cases do not hold, nor a live chain read.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CORPORA = {"check-payment-v0": 7, "check-payment-v1": 9}
FILES = {"check-payment-v0": ("check-payment-v0.json", "288e0280a9d5234e185073cfc2356a95951d4f404a6eeb5f7eb46e59b4698015"),
         "check-payment-v1": ("check-payment-v1.json", "ff9519b6f3a44e46e7b3e2c8e043dbab6d76217763fb8fc0cc8f58e39a0334d4")}
SETTLED = ("VERIFIED", "INVALID", "UNVERIFIABLE")
REVIEWED = ("VERIFIED", "NOT REVIEWED", "INVALID", None)
REVIEWED_IN = {"check-payment-v0": REVIEWED, "check-payment-v1": ("VERIFIED", "UNSCOPED", "NOT REVIEWED", "INVALID", None)}
INPUTS = ("tx.txt", "rpc.json", "verdict.json", "args.json")
WHY_KEPT = 5


def read_pinned(name):
    fn, pin = FILES[name]
    raw = open(os.path.join(HERE, "expected", fn), "rb").read()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("tools/tsunagi/expected/%s does not match its pinned sha256" % fn)
    return json.loads(raw.decode("utf-8"))


def load(name):
    """(cases {name: (settled, reviewed)}, batch [{name, files}]). The batch carries no answer."""
    C = read_pinned(name)
    if C.get("corpus") != name or C.get("schema") != "hs-tsunagi-payment-corpus-v0":
        raise ValueError("the pinned file is not the corpus %s" % name)
    cases, batch = {}, []
    for c in C["cases"]:
        if c["name"] in cases:
            raise ValueError("%s names a case twice" % name)
        if c["settled"] not in SETTLED or c["reviewed"] not in REVIEWED_IN[name] or set(c["files"]) - set(INPUTS) \
                or not {"tx.txt", "rpc.json"} <= set(c["files"]):
            raise ValueError("%s: case %s is malformed" % (name, c["name"]))
        cases[c["name"]] = (c["settled"], c["reviewed"])
        batch.append({"name": c["name"], "files": dict(c["files"])})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch


def _answer(a, reviewed=REVIEWED):
    """((settled, reviewed), why) for a well-formed answer, otherwise (None, what is wrong with it). reviewed: the corpus's
    words for the second answer."""
    if not isinstance(a, dict):
        return None, ("missing" if a is None else "not an answer object")
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if not {"settled", "reviewed"} <= set(a) or set(a) - {"settled", "reviewed", "why"}:
        return None, "neither {settled, reviewed} nor {settled, reviewed, why}"
    if a["settled"] not in SETTLED or a["reviewed"] not in reviewed:
        return None, "an outcome outside the corpus's words"
    why = a.get("why", [])
    if not isinstance(why, list) or not all(isinstance(w, str) for w in why):
        return None, "why is not a list of strings"
    return (a["settled"], a["reviewed"]), [w[:200] for w in why[:WHY_KEPT]]


def _word(pair):
    return "settled %s, reviewed %s" % (pair[0], pair[1] if pair[1] is not None else "-")


def score(name, cases, result, total):
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got, why = _answer(result.get(k) if ok_out else None, REVIEWED_IN[name])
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
