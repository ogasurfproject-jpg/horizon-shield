"""YORIAI's conformance vectors on the TSUNAGI board: yoriai-measure-v2, yoriai-log-v1 and yoriai-witness-v1.

The board scores these itself. It reads the copies of YORIAI's vector files pinned beside this file (expected/yoriai-ee6069c/,
taken from github.com/ogasurfproject-jpg/yoriai at commit ee6069c12ca282e74f321222f0f256af1cd2587d), writes for each corpus a
batch that holds what the repository's own checks (vectors/check_*.py and check_*.mjs) pass to an implementation, and compares
every value the implementation writes back with the value those checks compare against. Each vector is named as those checks
name a failure ("canonical 3", "inclusion 2/5", "receipt: <name>", "case 12", "report 3"), so a red cell reads in YORIAI's own
words. The answer file is one JSON object keyed by vector name; each value is {"value": <what the implementation computed>} or
{"error": "<why>"}. The batch carries no value the vector is scored on, except where the check itself hands the implementation
a path, a proof, a root or a signature to verify (the inclusion, consistency and signature vectors): the vectors are public,
so this is a conformance check, not a test an implementation could not copy.

yoriai-measure-v2 is compared by the rule its vector file states ("compare"): as JSON values, every key of expected except
the top-level reading must be equal, and numbers are strings with exactly three decimals; other keys an implementation writes
(tool, reading, anything else) are not compared. The log and witness vectors are compared whole.

Where YORIAI's Python and JavaScript checks compare different things, the board keeps to what both compare: "head signature"
compares the signature and its verification (the Python check also derives the public key from the seed; the JavaScript one
is given the key), and the JavaScript check's extra, uncounted test that a changed head does not verify is not a vector here.
The witness cases run every check the checkers run by default (to check 12, the block the claim names), the reports checks
1 to 9, as YORIAI's checks do. No vector uses the network.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = {"repo": "ogasurfproject-jpg/yoriai", "commit": "ee6069c12ca282e74f321222f0f256af1cd2587d"}
DIR = os.path.join(HERE, "expected", "yoriai-ee6069c")
FILES = {
    "measure-v2.json": "94957c5e26e6b14d4c5ca5c71a5d1912099bfdb2cd296a94ccf248cfa231eba5",
    "log-v1.json": "7429c992c9562fb19658c3c35fcb5e4c4934b8b3318fdfc335c6261b45e19d77",
    "witness-v1.json": "38d1c367c1deff2268aeba1828d0832fe9435bed2151508d400181ece75b36ff",
    "attestors.json": "afc756fc450cf59cf6b1d03dfe730024c83ddcb13d1c257aaadcea2f80b3834c",
}
CORPORA = {"yoriai-measure-v2": 111, "yoriai-log-v1": 424, "yoriai-witness-v1": 72}
BY_EXPECTED_KEYS = ("yoriai-measure-v2",)   # compared on the keys of expected only, as measure-v2.json's "compare" says


def read_pinned(name):
    raw = open(os.path.join(DIR, name), "rb").read()
    if hashlib.sha256(raw).hexdigest() != FILES[name]:
        raise ValueError("tools/tsunagi/expected/yoriai-ee6069c/%s does not match its pinned sha256" % name)
    return json.loads(raw.decode("utf-8"))


def _numbers(v):
    """A whole number is the same value written 3 or 3.0, as YORIAI's checks compare it (Python ==, JavaScript numbers)."""
    if isinstance(v, float) and v.is_integer() and abs(v) < 2 ** 53:
        return int(v)
    if isinstance(v, dict):
        return {k: _numbers(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_numbers(x) for x in v]
    return v


def canonical(v):
    return json.dumps(_numbers(v), ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def value_id(v):
    return "sha256:" + hashlib.sha256(canonical(v).encode("utf-8")).hexdigest()


def _put(cases, name, want):
    if name in cases:
        raise ValueError("two vectors are named %r" % name)
    cases[name] = want


def _measure():
    doc = read_pinned("measure-v2.json")
    cases, vectors = {}, []
    for k, c in enumerate(doc["cases"]):
        want = dict(c["expected"])
        want.pop("reading", None)
        _put(cases, "measure %d" % k, want)
        vectors.append({"id": "measure %d" % k, "input": c["input"]})
    return cases, {"vectors": vectors}


def _log():
    doc = read_pinned("log-v1.json")
    cases = {}
    b = {"canonical": [], "receipts": []}
    for k, c in enumerate(doc["canonical"]):
        _put(cases, "canonical %d" % k, {"canonical": c["canonical"], "sha256": c["sha256"]})
        b["canonical"].append({"id": "canonical %d" % k, "value": c["value"]})
    cm = doc["commitment"]
    _put(cases, "commitment", {"normalized": cm["normalized"], "input_commitment": cm["input_commitment"]})
    b["commitment"] = {"id": "commitment", "input": cm["input"], "salt": cm["salt"]}
    t = doc["tree"]
    tree = {"bodies": t["bodies"], "leaf_hashes": "leaf hashes", "roots": [], "inclusion": [], "consistency": [],
            "nodes_roots": [], "nodes_inclusion": [], "nodes_consistency": []}
    _put(cases, "leaf hashes", t["leaf_hashes"])
    for n, root in enumerate(t["roots"]):
        _put(cases, "root %d" % n, root)
        tree["roots"].append({"id": "root %d" % n, "size": n})
    for c in t["inclusion"]:
        name = "inclusion %d/%d" % (c["index"], c["size"])
        _put(cases, name, {"path": c["path"], "verifies": True})
        tree["inclusion"].append({"id": name, "index": c["index"], "size": c["size"], "path": c["path"],
                                  "root": t["roots"][c["size"]]})
    for c in t["consistency"]:
        name = "consistency %d/%d" % (c["first"], c["second"])
        _put(cases, name, {"proof": c["proof"], "verifies": True})
        tree["consistency"].append({"id": name, "first": c["first"], "second": c["second"], "proof": c["proof"],
                                    "first_root": t["roots"][c["first"]], "second_root": t["roots"][c["second"]]})
    for pos in range(len(t["bodies"])):
        _put(cases, "nodes root %d" % (pos + 1), t["roots"][pos + 1])
        tree["nodes_roots"].append({"id": "nodes root %d" % (pos + 1), "size": pos + 1})
    for c in t["inclusion"]:
        name = "nodes inclusion %d/%d" % (c["index"], c["size"])
        _put(cases, name, c["path"])
        tree["nodes_inclusion"].append({"id": name, "index": c["index"], "size": c["size"]})
    for c in t["consistency"]:
        name = "nodes consistency %d/%d" % (c["first"], c["second"])
        _put(cases, name, c["proof"])
        tree["nodes_consistency"].append({"id": name, "first": c["first"], "second": c["second"]})
    b["tree"] = tree
    for c in doc["receipts"]:
        name = "receipt: " + c["name"]
        _put(cases, name, c["expect"])
        b["receipts"].append({"id": name, "receipt": c["receipt"], "key": c["key"], "request": c["request"],
                              "answer": c["answer"], "attestors": c.get("attestors")})
    o = doc["ots"]
    b["ots"] = {"real": []}
    for c in o["real"]:
        _put(cases, "ots " + c["name"], {"digest": c["digest"], "walk": c["walk"], "same_bytes": True})
        b["ots"]["real"].append({"id": "ots " + c["name"], "ots": c["ots"]})
    _put(cases, "ots calendar answers joined", o["calendar"]["ots"])
    b["ots"]["calendar"] = {"id": "ots calendar answers joined", "digest": o["calendar"]["digest"],
                            "answers": [a["answer"] for a in o["calendar"]["answers"]]}
    _put(cases, "ots upgrade", {"ots": o["upgrade"]["ots"], "walk": o["upgrade"]["walk"]})
    b["ots"]["upgrade"] = {"id": "ots upgrade", "pending": o["upgrade"]["pending"],
                           "calendars_answer": o["upgrade"]["calendars_answer"]}
    s = doc["signatures"]
    _put(cases, "head signature", {"sig": s["head_sig"], "verifies": True})
    _put(cases, "receipt signature", {"sig": s["receipt_sig"], "verifies": True})
    b["signatures"] = {"head_id": "head signature", "receipt_id": "receipt signature", "seed_hex": s["seed_hex"],
                       "public_key": s["public_key"], "head": s["head"], "head_sig": s["head_sig"],
                       "receipt": s["receipt"], "receipt_sig": s["receipt_sig"]}
    return cases, b


def _witness():
    doc = read_pinned("witness-v1.json")
    p = doc["primitives"]
    cases = {}
    b = {"test_attestor": doc["test_attestor"], "keccak256": [], "recover": [], "jcs": [], "cases": [], "reports": []}
    for k, (inp, out) in enumerate(p["keccak256"]):
        _put(cases, "keccak %d" % k, out)
        b["keccak256"].append({"id": "keccak %d" % k, "input": inp})
    for k, c in enumerate(p["recover"]):
        _put(cases, "recover %d" % k, c["address"])
        b["recover"].append({"id": "recover %d" % k, "message": c["message"], "signature": c["signature"]})
    for k, c in enumerate(p["jcs"]):
        _put(cases, "jcs %d" % k, c["canonical"])
        b["jcs"].append({"id": "jcs %d" % k, "value": c["value"]})
    for k, c in enumerate(doc["cases"]):
        _put(cases, "case %d" % k, c["checks"])
        b["cases"].append({"id": "case %d" % k, "record": c["record"], "attestors": c["attestors"], "expect": c["expect"],
                           "endpoints": c["endpoints"]})
    for k, c in enumerate(doc.get("reports", [])):
        wit = {v: ([doc["cases"][r["case"]]["record"] if isinstance(r, dict) and "case" in r else r for r in lst]
                   if isinstance(lst, list) else lst) for v, lst in c["witnesses"].items()}
        _put(cases, "report %d" % k, c["expected"])
        b["reports"].append({"id": "report %d" % k, "witnesses": wit, "votes": c["votes"], "attestors": c["attestors"],
                             "endpoints": c["endpoints"]})
    return cases, b


def load(name):
    """(cases {vector name: the value it is scored on}, batch). The batch is what the implementation reads."""
    build = {"yoriai-measure-v2": _measure, "yoriai-log-v1": _log, "yoriai-witness-v1": _witness}[name]
    cases, batch = build()
    if len(cases) != CORPORA[name]:
        raise ValueError("%s has %d vectors, not %d" % (name, len(cases), CORPORA[name]))
    batch = dict(batch, corpus=name, source=SOURCE, schema="tsunagi-yoriai-batch-v1")
    if name != "yoriai-measure-v2":
        batch["real_attestors"] = read_pinned("attestors.json")
    return cases, batch


def compare(name, got, want):
    """(equal, the value the board records). For yoriai-measure-v2 only the keys of want are taken from got (want already
    has no top-level reading); elsewhere the whole value is compared."""
    if name in BY_EXPECTED_KEYS and isinstance(got, dict) and isinstance(want, dict):
        got = {k: got[k] for k in want if k in got}
    return canonical(got) == canonical(want), got


def score(name, cases, result, total):
    """Compare every value with the pinned one, after canonical JSON (keys sorted). A missing vector, an error, an answer of
    any other shape and an extra vector count against the implementation. result and want are the sha256 of the canonical
    value; got keeps the start of a wrong value."""
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        a = result.get(k) if ok_out else None
        e = {"ok": False, "result": None, "reason": None, "want": value_id(want)}
        if isinstance(a, dict) and set(a) == {"value"}:
            e["ok"], got = compare(name, a["value"], want)
            e["result"] = value_id(got)
            if not e["ok"]:
                e["got"] = canonical(got)[:512]
        elif isinstance(a, dict) and "error" in a:
            e["problem"] = "error: " + str(a["error"])[:200]
        else:
            e["problem"] = "missing" if a is None else "neither {value} alone nor {error}"
        n += e["ok"]
        per[k] = e
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by vector name"
    return out
