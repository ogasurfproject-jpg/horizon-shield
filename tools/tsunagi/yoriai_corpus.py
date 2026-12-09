"""YORIAI's conformance vectors on the TSUNAGI board: yoriai-measure-v2, yoriai-log-v1 and yoriai-witness-v1 as taken at commit
ee6069c, and yoriai-log-v1-0.16.2 and yoriai-select-v1 as taken at commit 299e481 (the tag v0.16.2).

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

The second pin, expected/yoriai-299e481/ (commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0, the tag v0.16.2, the tree of the
packages yoriai 0.16.2 on PyPI and npm): there measure-v2.json and witness-v1.json are the same bytes as at ee6069c (SAME_AT_0162
has their sha256), so the rows pinned to 299e481 run yoriai-measure-v2 and yoriai-witness-v1 as they are; log-v1.json has 14 more
vectors, the published answers ("publication: <name>", compared whole like a receipt), which is yoriai-log-v1-0.16.2 (438); and
select-v1.json is new, yoriai-select-v1 (51, "select <k>"), compared by the rule its vector file states, the same rule as
measure-v2's: every key of expected except the top-level reading. The corpora of the first pin are not changed by the second.

The third pin, expected/yoriai-e032452/ (commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c, the tag v0.16.3): the four files above are the
same bytes as at 299e481, and convert-v1.json is new, yoriai-convert-v1 (31, "convert <k>"): the votes read from a promptfoo
results file or an Inspect AI eval log (YORIAI's CONVERT.md). A vector's value is {"result": <the votes>} or, for the 8 inputs the
conversion refuses, {"error": <the exact text>}, compared whole, as the vector file's "compare" says.

The fourth pin, expected/yoriai-c06aafa/ (commit c06aafac43e2a2026f89dac6d1aba92b009a502e, the tag v0.16.4, the tree of the
packages yoriai 0.16.4 on PyPI and npm): the four files of the second pin are the same bytes as at 299e481, and convert-v1.json
keeps the 31 vectors of the third pin unchanged as its first 31 and adds 14, the votes read from a DeepEval test run (format
"deepeval"), 4 of them inputs the conversion refuses. That is yoriai-convert-v1-0.16.4 (45, "convert <k>"), compared as at the
third pin. The corpus of the third pin is not changed by the fourth.

The fifth pin, expected/yoriai-4009985/ (commit 40099852e478b700f37bdfa9a761c04a84ca6ff6, the tag v0.16.5, the tree of the
packages yoriai 0.16.5 on PyPI and npm): all five vector files are new bytes, so each is a corpus of its own, read and compared
as at the earlier pins: yoriai-measure-v2-0.16.5 (120: the 111 of the first pin unchanged and 9 more), yoriai-select-v1-0.16.5
(54: the 51 of the second pin and 3 more), yoriai-witness-v1-0.16.5 (73: the primitives and the 46 cases unchanged, and a ninth
report), yoriai-log-v1-0.16.5 (452: the 438 of the second pin, and 7 more receipts and 7 more published answers after them) and
yoriai-convert-v1-0.16.5 (47: the 45 of the fourth pin and two more DeepEval inputs that convert, placed among the DeepEval part
from 34 on: a multi-label classifier that writes its evaluation model on its first label only, and an entry with no evaluation
model read as a further label of the classifier before it; the 12 refusals are as at the fourth pin).
attestors.json is the same bytes as at the first pin. The corpora of the earlier pins are not changed by the fifth.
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
SOURCE_0162 = {"repo": "ogasurfproject-jpg/yoriai", "commit": "299e481ee94f8237b04d4d362154cbb8c71a8eb0", "tag": "v0.16.2"}
DIR_0162 = os.path.join(HERE, "expected", "yoriai-299e481")
FILES_0162 = {
    "log-v1.json": "c54daca99d4fa90bc399e52549db12042538074d0c0fc56e5d5e11557c4a6fe2",
    "select-v1.json": "3431ecd2d594f79fffcfef38630928cfd6a51cd9f3d656cba8070a3c535af071",
    "attestors.json": "afc756fc450cf59cf6b1d03dfe730024c83ddcb13d1c257aaadcea2f80b3834c",
}
SAME_AT_0162 = {"measure-v2.json": FILES["measure-v2.json"], "witness-v1.json": FILES["witness-v1.json"]}   # the same bytes at 299e481
SOURCE_0163 = {"repo": "ogasurfproject-jpg/yoriai", "commit": "e032452cc3d30a567d2c6d41fe95c41a17b4af7c", "tag": "v0.16.3"}
DIR_0163 = os.path.join(HERE, "expected", "yoriai-e032452")
FILES_0163 = {"convert-v1.json": "64d9044163b2de3b8b50ac03948197c9bd46b1d1d0336327093aecbfe6b7d676"}
SOURCE_0164 = {"repo": "ogasurfproject-jpg/yoriai", "commit": "c06aafac43e2a2026f89dac6d1aba92b009a502e", "tag": "v0.16.4"}
DIR_0164 = os.path.join(HERE, "expected", "yoriai-c06aafa")
FILES_0164 = {"convert-v1.json": "c6bb8ef6c558554c82e3e87bbf7d9a1505ee489e4af3543a27584629bba6c022"}
SOURCE_0165 = {"repo": "ogasurfproject-jpg/yoriai", "commit": "40099852e478b700f37bdfa9a761c04a84ca6ff6", "tag": "v0.16.5"}
DIR_0165 = os.path.join(HERE, "expected", "yoriai-4009985")
FILES_0165 = {
    "measure-v2.json": "90df90ea61c1f57f8dd0a9f3f50a34b0b67dacf6c4f46cff7c158ed13558b89d",
    "select-v1.json": "415cf210b76f36edd861b11baa5bd35465daa3ecee6015ebb3592040e8dc3cb6",
    "witness-v1.json": "8e0d4cf71516dc186a0cd02ac3046613afcbf8791cb958b693d3379b5b2bc632",
    "log-v1.json": "0688ca45171080a04af5f5dcf839b30036595a2439fbaf18147088b817f0726f",
    "convert-v1.json": "157347ecefd9a121c87dfa35721153bfaecaede9dda7d105849861effedaf106",
    "attestors.json": "afc756fc450cf59cf6b1d03dfe730024c83ddcb13d1c257aaadcea2f80b3834c",
}
PINS = {"ee6069c": (DIR, FILES, SOURCE), "299e481": (DIR_0162, FILES_0162, SOURCE_0162), "e032452": (DIR_0163, FILES_0163, SOURCE_0163),
        "c06aafa": (DIR_0164, FILES_0164, SOURCE_0164), "4009985": (DIR_0165, FILES_0165, SOURCE_0165)}
CORPORA = {"yoriai-measure-v2": 111, "yoriai-log-v1": 424, "yoriai-witness-v1": 72, "yoriai-log-v1-0.16.2": 438, "yoriai-select-v1": 51,
           "yoriai-convert-v1": 31, "yoriai-convert-v1-0.16.4": 45,
           "yoriai-measure-v2-0.16.5": 120, "yoriai-select-v1-0.16.5": 54, "yoriai-witness-v1-0.16.5": 73,
           "yoriai-log-v1-0.16.5": 452, "yoriai-convert-v1-0.16.5": 47}
PIN_OF = {"yoriai-measure-v2": "ee6069c", "yoriai-log-v1": "ee6069c", "yoriai-witness-v1": "ee6069c",
          "yoriai-log-v1-0.16.2": "299e481", "yoriai-select-v1": "299e481", "yoriai-convert-v1": "e032452",
          "yoriai-convert-v1-0.16.4": "c06aafa",
          "yoriai-measure-v2-0.16.5": "4009985", "yoriai-select-v1-0.16.5": "4009985", "yoriai-witness-v1-0.16.5": "4009985",
          "yoriai-log-v1-0.16.5": "4009985", "yoriai-convert-v1-0.16.5": "4009985"}
NO_ATTESTORS = ("yoriai-measure-v2", "yoriai-select-v1", "yoriai-convert-v1", "yoriai-convert-v1-0.16.4",
                "yoriai-measure-v2-0.16.5", "yoriai-select-v1-0.16.5", "yoriai-convert-v1-0.16.5")   # their checks read no attestors file
BY_EXPECTED_KEYS = ("yoriai-measure-v2", "yoriai-select-v1", "yoriai-measure-v2-0.16.5", "yoriai-select-v1-0.16.5")   # compared on the keys of expected only, as measure-v2.json's "compare" says


def read_pinned(name, pin="ee6069c"):
    d, files, _ = PINS[pin]
    raw = open(os.path.join(d, name), "rb").read()
    if hashlib.sha256(raw).hexdigest() != files[name]:
        raise ValueError("tools/tsunagi/expected/yoriai-%s/%s does not match its pinned sha256" % (pin, name))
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


def _measure(pin="ee6069c"):
    doc = read_pinned("measure-v2.json", pin)
    cases, vectors = {}, []
    for k, c in enumerate(doc["cases"]):
        want = dict(c["expected"])
        want.pop("reading", None)
        _put(cases, "measure %d" % k, want)
        vectors.append({"id": "measure %d" % k, "input": c["input"]})
    return cases, {"vectors": vectors}


def _log(pin="ee6069c"):
    doc = read_pinned("log-v1.json", pin)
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
    if "publications" in doc:   # LOG.md section 9, in the vector file from v0.16.2 on: the checks of a published answer
        b["publications"] = []
        for c in doc["publications"]:
            name = "publication: " + c["name"]
            _put(cases, name, c["expect"])
            b["publications"].append({"id": name, "publication": c["publication"], "proof": c["proof"], "key": c["key"]})
    return cases, b


def _log_0162():
    return _log("299e481")


def _select(pin="299e481"):
    doc = read_pinned("select-v1.json", pin)
    cases, vectors = {}, []
    for k, c in enumerate(doc["cases"]):
        want = dict(c["expected"])
        want.pop("reading", None)
        _put(cases, "select %d" % k, want)
        vectors.append({"id": "select %d" % k, "input": c["input"]})
    return cases, {"vectors": vectors}


def _convert(pin="e032452"):
    doc = read_pinned("convert-v1.json", pin)
    cases, vectors = {}, []
    for k, c in enumerate(doc["cases"]):
        if ("expected" in c) == ("error" in c):
            raise ValueError("convert %d does not have exactly one of expected and error" % k)
        _put(cases, "convert %d" % k, {"result": c["expected"]} if "expected" in c else {"error": c["error"]})
        vectors.append({"id": "convert %d" % k, "format": c["format"], "options": c.get("options") or {}, "input": c["input"]})
    return cases, {"vectors": vectors}


def _convert_0164():
    return _convert("c06aafa")


def _witness(pin="ee6069c"):
    doc = read_pinned("witness-v1.json", pin)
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
    build = {"yoriai-measure-v2": _measure, "yoriai-log-v1": _log, "yoriai-witness-v1": _witness,
             "yoriai-log-v1-0.16.2": _log_0162, "yoriai-select-v1": _select, "yoriai-convert-v1": _convert,
             "yoriai-convert-v1-0.16.4": _convert_0164,
             "yoriai-measure-v2-0.16.5": lambda: _measure("4009985"), "yoriai-select-v1-0.16.5": lambda: _select("4009985"),
             "yoriai-witness-v1-0.16.5": lambda: _witness("4009985"), "yoriai-log-v1-0.16.5": lambda: _log("4009985"),
             "yoriai-convert-v1-0.16.5": lambda: _convert("4009985")}[name]
    cases, batch = build()
    if len(cases) != CORPORA[name]:
        raise ValueError("%s has %d vectors, not %d" % (name, len(cases), CORPORA[name]))
    pin = PIN_OF[name]
    batch = dict(batch, corpus=name, source=PINS[pin][2], schema="tsunagi-yoriai-batch-v1")
    if name not in NO_ATTESTORS:
        batch["real_attestors"] = read_pinned("attestors.json", pin)
    return cases, batch


def compare(name, got, want):
    """(equal, the value the board records). For yoriai-measure-v2 and yoriai-select-v1 only the keys of want are taken from
    got (want already has no top-level reading); elsewhere the whole value is compared."""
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
