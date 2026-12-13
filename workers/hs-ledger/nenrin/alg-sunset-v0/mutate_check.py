"""each wrong rule below must be caught by at least one vector (the vectors are worth something only if they tell rules apart)"""
import json, re, subprocess, sys, tempfile, os
src = open("alg_sunset.py").read()
MUT = [
 ("no margin", 'ts(a["block_time"]) + MARGIN < d:\n                        r =', 'ts(a["block_time"]) < d:\n                        r ='),
 ("margin not strict", 'ts(a["block_time"]) + MARGIN < d:\n                        r =', 'ts(a["block_time"]) + MARGIN <= d:\n                        r ='),
 ("a message anchor is enough", 'a["path_holds"] and a["covers"] == "record-with-signature" and ts(a["block_time"]) + MARGIN < d:\n                        r =', 'a["path_holds"] and ts(a["block_time"]) + MARGIN < d:\n                        r ='),
 ("a broken path is enough", 'if a["path_holds"] and a["covers"] == "record-with-signature" and ts(a["block_time"]) + MARGIN < d:\n                        r =', 'if a["covers"] == "record-with-signature" and ts(a["block_time"]) + MARGIN < d:\n                        r ='),
 ("date not enforced", 'elif alg not in dates or now < dates[alg]:', 'elif True:'),
 ("date inclusive of the last second", 'now < dates[alg]', 'now <= dates[alg]'),
 ("a bad co-signature is skipped", '            if r[0] == "invalid":\n                return r', '            if False:\n                return r'),
 ("an unknown algorithm counts", 'r = ("not-attributable", "algorithm %s is not in the policy" % alg)', 'r = ("counts", "x")'),
 ("an anchored bad signature counts", 'elif not ok:', 'elif not ok and not anchors:'),
 ("one digit times pass", 'TIME = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z")', 'TIME = re.compile(r"([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})T([0-9]{1,2}):([0-9]{2}):([0-9]{2})Z")'),
 ("digits of any script pass", 'TIME = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z")', 'TIME = re.compile(r"(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})Z")'),
 ("any year passes", 'if not 1970 <= y <= 9999 or sec > 59:', 'if not 1 <= y <= 9999 or sec > 59:'),
 ("the policy is read lazily", 'return "malformed", "policy entry %s needs distrusted_from (a time or null)" % a', 'continue'),
 ("first signature decides", 'if best is None or rank > best[0]:', 'if best is None:'),
]
doc = json.load(open("vectors.json")); bad = 0
for name, a, b in MUT:
    assert src.count(a) == 1, (name, src.count(a))
    ns = {}
    exec(compile(src.replace(a, b), "m", "exec"), ns)
    caught = [c["id"] for c in doc["cases"] if ns["decide"](c["input"])[0] != c["expect"]]
    print("%-36s caught by %d: %s" % (name, len(caught), ", ".join(caught[:3])))
    bad += not caught
print("MUTANTS_ALL_CAUGHT" if not bad else "MUTANTS_NOT_CAUGHT %d" % bad); sys.exit(1 if bad else 0)
