"""TRACE's anchor inclusion vectors on the TSUNAGI board (parse "batch_trace_referee"): trace-anchor-inclusion-v1.

The board scores this itself. It reads the 27 numbered vector files of TRACE's conformance suite,
conformance/tests/vectors/anchor-inclusion/ in github.com/agentrust-io/trace-spec at commit
e349f18f20b09e18fca9e6c64e2e3b3e5e989e66 (Apache-2.0), copied byte for byte into expected/trace-anchor-inclusion-v1/ and
each pinned by sha256 below. Each file holds a claim, a receipt and the TR-ANC-002 status TRACE expects for it, "pass" or
"fail" (Registry Anchor Format v1, section 5.1): 9 pass, and 18 fail, each of those naming a passing twin it was changed
from. The expectations are TRACE's own, made by the generator beside the vectors; the board adds none.

The batch (@in) hands each vector what TRACE's own test (conformance/tests/test_anchor_vectors.py) hands tr_anc.check: the
claim, the receipt, and a registry entry that agrees with the receipt by construction (the receipt's merkle_root and
leaf_count, with the test's fixed ts, producer and batch_id), or null where the receipt carries no root and count. So the
binding of receipt to entry holds and the replay of section 5.1 is what is measured, as the vectors' README says. The
expected status is not in the batch. The answer file (@out) is one JSON object keyed by vector name; each value is
{"value": "pass"} or {"value": "fail"}, or {"error": "<why>"}. A vector is named as TRACE's test names it (its "name").

What a pass shows: that this code, at this commit, gives TR-ANC-002 the status TRACE's vectors give on each of the 27. Not
a whole-record Level 2 verdict, not a signature check (the vectors' signatures are opaque strings), and not the registry's
append-only property: the vectors' README says the same of them.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
          "path": "conformance/tests/vectors/anchor-inclusion", "license": "Apache-2.0"}
DIR = os.path.join(HERE, "expected", "trace-anchor-inclusion-v1")
# (sha256, file): the hash first, so that no line reads as a name followed by a secret
PINNED = (
    ("de7f316bf07599f54ddd41accaad731cc59a6af9e42a962a61eb5cbc4d699e88", "01-tree-1-index-0.json"),
    ("2f3375095da18277cb58656e9469c8ff307db1c86cc92dae6dbb6fc819c80ad1", "02-tree-2-index-0.json"),
    ("01615ce21f1ea7f86bdb2922761246a3dec6c19f4150ec524d92b6011b9ad4bf", "03-tree-2-index-1.json"),
    ("6df208d560af98d206a715bc3e59be480f3ff924a442b49cf063f79b1d32548c", "04-tree-3-index-2.json"),
    ("c684f9113d0c17bf12582c4c76e536d953f6ede3a7dbe4d7258f7ff90984916b", "05-tree-5-index-0.json"),
    ("fa30c74fff9ed67fb3438d4f6d327f6dcc209792b02f9f4b4ee0903da3b5f10c", "06-tree-5-index-3.json"),
    ("a373daa2859a55be120bd50f71c5ebc977be93117202c7acd308415de0127d79", "07-tree-5-index-4.json"),
    ("6fb586d9adbc9ec4004f603c73c31a9383cceb5b50e97e3ff02f82fb739a4499", "08-tree-9-index-8.json"),
    ("d2b044a8561de1327db754b3b230fd1032fb9c0e8928f503895a1940f86d04d0", "09-unicode-codepoint-order.json"),
    ("f7cc2cc80b67037dad4293fcf94e5ff0190288691fd1f9f4f319d57587470f49", "10-changed-subject.json"),
    ("9db86e1ed75dfc21c8fd1f7977beabf33f4345ec0c7eae05d9239f6d3ecdaccf", "11-changed-signature.json"),
    ("62696613e3c235243c4f191aec073914564817f58bde52c80a1de266f59da712", "12-wrong-root.json"),
    ("1d55cdf416d842eed3a115bac8c9e823345c41230fabe9f3b9f68a89cd358713", "13-wrong-index.json"),
    ("182b4766c61c17506d5d0a47774a07f968de0ca71c153ef0424c3f201db6d071", "14-reversed-path.json"),
    ("cbeea27b929da2e70535be81cbcdf32e14b978120485a3aef99aaa3d6a6e08f6", "15-short-path.json"),
    ("e5f71b46e283c8f71f05f5e18b6abb9645f4640f04753fa2671cc34b3b164786", "16-long-path.json"),
    ("9b0cad03dce2f299feccdbe2a93e0a1f75f18d86998794889f3ddc678ded4ae1", "17-out-of-range-index.json"),
    ("cbc715285aa6e07b60a9ea03ecefe95abccd3b24c574efdaa4ea9ca5c3324490", "18-negative-index.json"),
    ("67df934a347fed4495062d052b0594626d87baf93a16f7f0e51d81b5d3a3db22", "19-boolean-index.json"),
    ("c4eb23acf5f0baaa9751a33062cd5c3a0ff4f96185ebce26bc9342be4f371d48", "20-empty-tree.json"),
    ("17ef89cc807cea2f972d3495fa05c532aeb2ae74a6755dacb0065b39fec63358", "21-boolean-count.json"),
    ("55930fc9de373bcad8b086ce8d2b9a7fc3a3ccbfe48a103124ef51168555b73a", "22-malformed-sibling.json"),
    ("db0cb16e01676d5a96d71340f2acd67d80a3a4abddd513ead9a9cd9cebbe934b", "23-missing-receipt.json"),
    ("bac3ad7000152d6d9aa0de52a28da4f2e864ce24a2f7639e13b740434cd7182e", "24-utf8-leaf.json"),
    ("2abee53d73ae7a2bb3033e2aa56bd42c6901a14d499cc6f4d3c338d398e429f6", "25-missing-leaf-prefix.json"),
    ("cab720cfab5d816863958e057a1aca751574667317ee621cbd2963391548ea17", "26-duplicated-odd-leaf.json"),
    ("c84e44da51cc8637df5af16fbeb39cb9d94f78829c630c30ca96381dfbc1a4d0", "27-utf16-key-order.json"),
)
FILES = {f: sha for sha, f in PINNED}
CORPORA = {"trace-anchor-inclusion-v1": 27}
STATUSES = ("pass", "fail")
# The registry entry TRACE's test builds from a receipt (test_anchor_vectors.py, _entry_matching): its merkle_root and
# leaf_count with these three fixed fields.
ENTRY_FIXED = {"ts": "2026-10-15T00:00:00Z", "producer": "anchor-vectors/1.0.0", "batch_id": "anchor-vectors"}


def read_pinned(fname):
    raw = open(os.path.join(DIR, fname), "rb").read()
    if hashlib.sha256(raw).hexdigest() != FILES[fname]:
        raise ValueError("tools/tsunagi/expected/trace-anchor-inclusion-v1/%s does not match its pinned sha256" % fname)
    return json.loads(raw.decode("utf-8"))


def entry_matching(receipt):
    """The registry entry whose root and count the receipt carries, or None, as TRACE's test builds it."""
    if not isinstance(receipt, dict) or not {"merkle_root", "leaf_count"} <= set(receipt):
        return None
    return {"ts": ENTRY_FIXED["ts"], "merkle_root": receipt["merkle_root"], "leaf_count": receipt["leaf_count"],
            "producer": ENTRY_FIXED["producer"], "batch_id": ENTRY_FIXED["batch_id"]}


def load(name):
    """(cases {vector name: "pass" or "fail"}, batch). The batch carries no expected status."""
    if name not in CORPORA:
        raise ValueError("no corpus %r" % name)
    present = sorted(f for f in os.listdir(DIR) if f.endswith(".json"))
    if present != sorted(FILES):
        raise ValueError("expected/trace-anchor-inclusion-v1 holds other files than the 27 pinned ones")
    cases, vectors = {}, []
    for fname in sorted(FILES):
        v = read_pinned(fname)
        nm = v.get("name")
        if not isinstance(nm, str) or nm in cases:
            raise ValueError("%s: no name, or a name used twice" % fname)
        want = (v.get("expected") or {}).get("tr_anc_002")
        if want not in STATUSES or "receipt" not in v or not isinstance(v.get("claim"), dict):
            raise ValueError("%s is not a claim, a receipt and an expected TR-ANC-002 status" % fname)
        cases[nm] = want
        vectors.append({"id": nm, "claim": v["claim"], "receipt": v["receipt"], "entry": entry_matching(v["receipt"])})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d vectors, not %d" % (name, len(cases), CORPORA[name]))
    return cases, {"schema": "tsunagi-trace-anchor-batch-v1", "corpus": name, "source": SOURCE, "vectors": vectors}


def score(name, cases, result, total):
    """Compare every answer with TRACE's expected status. A missing vector, an error, an answer of any other shape and an
    extra vector count against the implementation."""
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        a = result.get(k) if ok_out else None
        e = {"ok": False, "result": None, "reason": None, "want": want}
        if isinstance(a, dict) and set(a) == {"value"} and a["value"] in STATUSES:
            e["result"] = a["value"]
            e["ok"] = a["value"] == want
        elif isinstance(a, dict) and "error" in a:
            e["problem"] = "error: " + str(a["error"])[:200]
        elif isinstance(a, dict) and set(a) == {"value"}:
            e["problem"] = "a status that is neither pass nor fail: " + json.dumps(a["value"], ensure_ascii=False)[:80]
        else:
            e["problem"] = "missing" if a is None else "neither {value} alone nor {error}"
        n += e["ok"]
        per[k] = e
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by vector name"
    return out
