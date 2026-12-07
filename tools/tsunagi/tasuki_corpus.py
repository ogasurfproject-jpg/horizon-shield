"""The tasuki walk on the TSUNAGI board (parse "batch_tasuki_referee"): nenrin-tasuki-walk-v1.

The board scores this itself. It reads workers/hs-ledger/nenrin/tasuki-v0/vectors/tasuki-walk-v1.json, checked against the
sha256 pinned in expected/nenrin-tasuki-walk-v1.json: the walk of one paid call of the SEKI door (TASUKI.md beside the
vectors), as the public answered on 2026-11-08, and copies of that world changed one way each. Each case's expectation was
made by this project's own walk (nenrin_verify.tasuki, gen_tasuki_vectors.py); there is no outside answer here.

The batch (@in) is a JSON array [{"name", "record_sha256", "now", "answers"}]: answers is the case's whole closed world, URL
-> {"status", "body" (UTF-8) or "body_b64"}; a URL not in it answers 404 with the body {"error":"not_found"}. Nothing about
the expected walk is in it. The answer file (@out) is one JSON object keyed by case name; each value is
{"verdict", "exit", "causes", "links"} with links a list of [link, state, follows] in the walk's order, or
{"error": "<why>"}. The board compares the four fields with the vectors exactly (TASUKI.md section 10: why and digests are
not compared, and are not asked for): a missing case, an error, an answer of another shape and an extra case count against
the implementation.

What a pass shows: that this code, at this commit, walks each closed world to the same states, follows, causes, verdict and
exit as the vectors. Not that it reads the network as the vectors' answers were read, not settle->recompute by
recomputation (no case reaches it, TASUKI.md section 11), and, for this project's two rows, not that two people agree: both
are this project's.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
CORPORA = {"nenrin-tasuki-walk-v1": 20}
VECTORS = {"nenrin-tasuki-walk-v1": os.path.join(ROOT, "workers", "hs-ledger", "nenrin", "tasuki-v0", "vectors", "tasuki-walk-v1.json")}
PIN_SCHEMA = "hs-tsunagi-pin-v0"
STATES = ("holds", "missing", "not_yet")


def read_pin(name):
    """the pin file expected/<name>.json: {schema, corpus, file, sha256, cases}"""
    p = json.load(open(os.path.join(HERE, "expected", name + ".json"), encoding="utf-8"))
    rel = os.path.relpath(VECTORS[name], ROOT).replace(os.sep, "/")
    if p.get("schema") != PIN_SCHEMA or p.get("corpus") != name or p.get("file") != rel or p.get("cases") != CORPORA[name]:
        raise ValueError("tools/tsunagi/expected/%s.json is not the pin of %s" % (name, name))
    return p


def read_pinned(name):
    p = read_pin(name)
    raw = open(VECTORS[name], "rb").read()
    if hashlib.sha256(raw).hexdigest() != p["sha256"]:
        raise ValueError("%s does not match the sha256 pinned in tools/tsunagi/expected/%s.json" % (p["file"], name))
    return json.loads(raw.decode("utf-8"))


def load(name):
    """(cases {name: expect}, batch [{name, record_sha256, now, answers}]). The batch carries no expectation."""
    V = read_pinned(name)
    if V.get("schema") != "nenrin-tasuki-walk-vectors-v1":
        raise ValueError("the pinned file is not nenrin-tasuki-walk-vectors-v1")
    cases, batch = {}, []
    for c in V["cases"]:
        if c["name"] in cases:
            raise ValueError("%s names a case twice" % name)
        e = c["expect"]
        if set(e) != {"verdict", "exit", "causes", "links"} or [x[0] for x in e["links"]] != V["links"]:
            raise ValueError("%s: case %s is malformed" % (name, c["name"]))
        world = dict(V["answers"])
        for u, a in c["over"].items():
            if a is None:
                world.pop(u, None)
            else:
                world[u] = a
        cases[c["name"]] = e
        batch.append({"name": c["name"], "record_sha256": c["record_sha256"], "now": c["now"], "answers": world})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch


def _answer(a):
    """(the answer as compared, None) for a well-formed answer, otherwise (None, what is wrong with it)."""
    if not isinstance(a, dict):
        return None, ("missing" if a is None else "not an answer object")
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if set(a) != {"verdict", "exit", "causes", "links"}:
        return None, "not {verdict, exit, causes, links}"
    if a["verdict"] not in STATES or not isinstance(a["exit"], int) or isinstance(a["exit"], bool):
        return None, "verdict or exit of another shape"
    if not isinstance(a["causes"], list) or not all(isinstance(x, str) for x in a["causes"]):
        return None, "causes is not a list of strings"
    ls = a["links"]
    if not isinstance(ls, list) or not all(isinstance(x, list) and len(x) == 3 and isinstance(x[0], str) and x[1] in STATES
                                           and (x[2] is None or isinstance(x[2], str)) for x in ls):
        return None, "links is not a list of [link, state, follows]"
    return {"verdict": a["verdict"], "exit": a["exit"], "causes": a["causes"], "links": ls}, None


def _diff(got, want):
    """the first fields that differ, for a person"""
    out = []
    for k in ("verdict", "exit", "causes"):
        if got[k] != want[k]:
            out.append("%s %s, want %s" % (k, json.dumps(got[k]), json.dumps(want[k])))
    if len(got["links"]) != len(want["links"]):
        out.append("%d links, want %d" % (len(got["links"]), len(want["links"])))
    else:
        for g, w in zip(got["links"], want["links"]):
            if g != w:
                out.append("%s %s, want %s" % (w[0], json.dumps(g[1:]), json.dumps(w[1:])))
    return out[:5]


def score(name, cases, result, total):
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got, why = _answer(result.get(k) if ok_out else None)
        good = got is not None and json.dumps(got, sort_keys=True) == json.dumps(want, sort_keys=True)
        n += good
        e = {"ok": good, "result": None if got is None else got["verdict"], "reason": None, "want": want["verdict"]}
        if got is None:
            e["problem"] = why
        elif not good:
            e["differs"] = _diff(got, want)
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
