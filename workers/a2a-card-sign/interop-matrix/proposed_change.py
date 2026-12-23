"""A fourth function: what the Python SDK would answer after pull request a2aproject/a2a-python#1615 (a draft on 23 December 2026).

The pull request replaces the removal of empty values by a conversion that follows the schema. The function below describes it with
the functions of three_functions.py: members outside the schema are left out, rule 1 is applied as written, and a REQUIRED string or
list that is absent is written with its default value. This program compares it with the answers of the pull request's head to the 63
signed cards (verdicts_20261223/python_pr_1615.json, from the run named there) and counts, for each other SDK, the cards on which
the Python SDK gives the same answer before and after the change. It was written after reading the code of the pull request, imports
no SDK and uses no network. The cards were chosen, so the counts are not rates.
Run: python3 proposed_change.py   (needs the Python package cryptography; exit code 0 when every answer agrees)
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from three_functions import CARD, as_written, b64, ec, keep, known, prune, verify  # noqa: E402

LISTS = {"supportedInterfaces", "defaultInputModes", "defaultOutputModes", "skills", "tags"}   # the REQUIRED lists of the schema


def add(v, sc):
    """an absent REQUIRED string or list is written with its default value; an absent REQUIRED message is not"""
    if isinstance(v, list): return [add(x, sc) for x in v]
    if not isinstance(v, dict) or sc is None: return v
    if sc.mapv is not None: return {k: add(x, sc.mapv()) for k, x in v.items()}
    out = {k: add(x, sc.child(k)) for k, x in v.items()}
    for k in sc.required - sc.messages: out.setdefault(k, [] if k in LISTS else "")
    return out


def proposed(card):
    return add(as_written(known(keep(card), CARD)), CARD)


def main():
    load = lambda *p: json.load(open(os.path.join(HERE, *p), encoding="utf-8"))
    four, pr = load("verdicts_20261223", "four_sdks.json")["cards"], load("verdicts_20261223", "python_pr_1615.json")["answers"]
    corpus = ("vectors", "a2a-card-sign-v01")
    cards = {x["id"]: load(*corpus, x["group"], x["id"] + ".json")["served_card"] for x in four}
    num = lambda s: int.from_bytes(b64(s), "big")
    keys = {k["kid"]: ec.EllipticCurvePublicNumbers(num(k["x"]), num(k["y"]), ec.SECP256R1()).public_key() for k in load(*corpus, "testkey_jwks.json")["keys"]}
    wrong = {n: sum(verify(cards[i], f, keys) != pr[i][n] for i in cards) for n, f in (("pull_request", proposed), ("main", prune))}
    groups = []
    for x in four:
        if x["group"] not in groups: groups.append(x["group"])
    print("cards on which Python agrees with each other SDK, before > after")
    for g in groups:
        rows = [x for x in four if x["group"] == g]
        n = {s: [sum(pr[x["id"]][w] == x["answers"][s] for x in rows) for w in ("main", "pull_request")] for s in ("js", "go", "dotnet")}
        print("%-24s %2d " % (g, len(rows)), "  ".join("%s %d > %d" % (s, *v) for s, v in n.items()))
    print("answers", len(pr), "different", wrong["pull_request"], "main different", wrong["main"])
    return wrong != {"pull_request": 0, "main": 0}


if __name__ == "__main__":
    sys.exit(main())
