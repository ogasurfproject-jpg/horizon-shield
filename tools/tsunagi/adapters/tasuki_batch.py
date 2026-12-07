#!/usr/bin/env python3
"""TSUNAGI adapter for the Python tasuki walk (parse "batch_tasuki_referee"): nenrin_verify.tasuki.walk on each closed world.

    python3 -I tasuki_batch.py <sdk-python/src> IN OUT

For each case of IN ({name, record_sha256, now, answers}), the walk runs with a getter that answers from the case's
answers only (a URL not in them: 404 with {"error":"not_found"}), at the case's now; nothing reaches the network. The
adapter writes the walk's verdict, exit code, causes and [link, state, follows] per link to OUT, one JSON object keyed by
case name, or {"error": "..."} when the walk raises. It decides nothing: the board's referee (tasuki_corpus.py) compares.
"""
import base64
import json
import sys

src, fin, fout = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, src)
from nenrin_verify import tasuki as T  # noqa: E402

NF = (404, b'{"error":"not_found"}')


def getter(world):
    def get(url):
        a = world.get(url)
        if a is None:
            return NF
        return a["status"], (base64.b64decode(a["body_b64"]) if "body_b64" in a else a["body"].encode("utf-8"))
    return get


out = {}
for c in json.load(open(fin, encoding="utf-8")):
    try:
        r = T.walk(c["record_sha256"], getter(c["answers"]), T._when(c["now"]))
        out[c["name"]] = {"verdict": r["verdict"], "exit": T.EXIT[r["verdict"]], "causes": r["causes"],
                          "links": [[x["link"], x["state"], x["follows"]] for x in r["links"]]}
    except Exception as e:  # a walk that raises is an error for that case, not a verdict
        out[c["name"]] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}
with open(fout, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False)
