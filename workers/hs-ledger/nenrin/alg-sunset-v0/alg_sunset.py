"""alg-sunset-v0: does a signature still count after its algorithm has a date?

    python3 alg_sunset.py vectors.json        (prints one line a case and SAME n / n; exit 0 only if all are the same)

The rule (ALG_SUNSET_v0.md): a policy gives an algorithm a date D ("distrusted_from"). From D on, a signature under that
algorithm can be made by anyone, so by itself it attributes nothing. It still counts when the record together with its signature, not the
message alone and not the signature alone, is shown to have existed before D by a clock the signer does not control. This file holds the rule only: it does
no cryptography. The caller says whether the signature verifies and whether each anchor's path holds; the rule decides
what that is worth. Standard library only.
"""
import json, re, sys
from datetime import datetime, timezone

MARGIN = 7200  # seconds: a block's time may lag the true time (it need only exceed the median of the previous 11 blocks)

TIME = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z")

def ts(s):
    m = TIME.fullmatch(s) if isinstance(s, str) else None
    if not m:
        raise ValueError("time must be YYYY-MM-DDThh:mm:ssZ in ASCII digits, two digits each")
    y, mo, d, h, mi, sec = (int(x) for x in m.groups())
    if not 1970 <= y <= 9999 or sec > 59:
        raise ValueError("the year must be 1970 to 9999, and there is no second 60")
    return int(datetime(y, mo, d, h, mi, sec, tzinfo=timezone.utc).timestamp())

COVERS = ("record-with-signature", "signature-only", "message-only")

def decide(case):
    """returns (answer, why). answers: counts, counts-by-anchor, not-attributable, invalid, malformed"""
    try:
        pol, now = case["policy"], ts(case["evaluated_at"])
        sigs = case["signatures"]
        if not isinstance(sigs, list) or not sigs or not isinstance(pol, dict):
            return "malformed", "no signatures or no policy"
        algs = pol["algorithms"]
        if not isinstance(algs, dict) or not algs:
            return "malformed", "the policy names no algorithm"
        dates = {}
        for a, v in algs.items():  # the whole policy is read first: one broken entry makes the case malformed
            if not isinstance(v, dict) or "distrusted_from" not in v:
                return "malformed", "policy entry %s needs distrusted_from (a time or null)" % a
            if v["distrusted_from"] is not None:
                dates[a] = ts(v["distrusted_from"])
        known = set(algs)
        for s in sigs:  # every anchor of every signature is read before anything is decided
            if not isinstance(s, dict) or not isinstance(s.get("alg"), str) or not isinstance(s.get("verifies"), bool) or not isinstance(s.get("anchors", []), list):
                return "malformed", "a signature needs alg (text), verifies (true or false) and anchors (a list)"
            for a in s.get("anchors", []):
                if not isinstance(a, dict) or not isinstance(a.get("path_holds"), bool) or a.get("covers") not in COVERS:
                    return "malformed", "an anchor needs path_holds (true or false) and covers (%s)" % ", ".join(COVERS)
                ts(a["block_time"])
        best = None
        for s in sigs:
            alg, ok, anchors = s["alg"], s["verifies"], s.get("anchors", [])
            if alg not in known:
                r = ("not-attributable", "algorithm %s is not in the policy" % alg)
            elif not ok:
                r = ("invalid", "the %s signature does not verify" % alg)
            elif alg not in dates or now < dates[alg]:
                r = ("counts", "%s is trusted at the time of evaluation" % alg)
            else:
                d, r = dates[alg], None
                for a in anchors:
                    if a["path_holds"] and a["covers"] == "record-with-signature" and ts(a["block_time"]) + MARGIN < d:
                        r = ("counts-by-anchor", "%s is distrusted from %s, and the record with its signature is anchored before it" % (alg, pol["algorithms"][alg]["distrusted_from"]))
                        break
                if r is None:
                    why = "no anchor" if not anchors else \
                          "an anchor holds before the date but does not cover the record together with its signature" if any(a["path_holds"] and ts(a["block_time"]) + MARGIN < d for a in anchors) else \
                          "no anchor holds before the date (with the two hour margin)"
                    r = ("not-attributable", "%s is distrusted from %s: %s" % (alg, pol["algorithms"][alg]["distrusted_from"], why))
            rank = {"counts": 3, "counts-by-anchor": 2, "not-attributable": 1, "invalid": 0}[r[0]]
            if r[0] == "invalid":
                return r  # one signature that does not verify refuses the record: a broken co-signature is not skipped
            if best is None or rank > best[0]:
                best = (rank, r)
        return best[1]
    except (KeyError, TypeError, ValueError, AttributeError) as e:
        return "malformed", "%s: %s" % (type(e).__name__, e)

def main(argv):
    doc = json.load(open(argv[0]))
    same = 0
    for c in doc["cases"]:
        got, why = decide(c["input"])
        same += got == c["expect"]
        print("%-58s expect %-17s ours %-17s %s" % (c["id"], c["expect"], got, "same" if got == c["expect"] else "DIFFERENT (" + why + ")"))
    print("SAME %d / %d" % (same, len(doc["cases"])))
    return 0 if same == len(doc["cases"]) else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
