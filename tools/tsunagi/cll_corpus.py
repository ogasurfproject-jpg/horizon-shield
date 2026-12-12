"""The CLL signed checkpoint corpora on the TSUNAGI board (parse "batch_cll_referee"): the vector sets of
github.com/action-state-group/checkpointed-local-log, the reference repository of draft-mih-scitt-checkpointed-local-log,
at commit ed8cd5e00550d0aeab17df09888857c30074584b, copied byte for byte into expected/cll-ed8cd5e/ and each pinned by
sha256 below. The repository licenses its tests and tooling under Apache-2.0 (its README, "License"), and these vector
files carry no notice of their own, so they are credited under Apache-2.0: Action State Group, Inc., unchanged. Its
LICENSE-APACHE is copied beside them and pinned too.

cll-03-signature-v1. The 26 cases of cll-03-signature-vectors/vectors.json: the signature section of draft -03 (which
algorithms each profile accepts, the key that must fit the algorithm, the key identifier, the signature length and the
signature itself, Ed25519 and ML-DSA-44, -65 and -87). Each case expects one conclusion: valid, alg-not-accepted,
alg-key-mismatch, kid-mismatch, signature-length or signature-invalid, the first rule the case breaks in the order of the
section. The batch hands each case its id, profile, payload name, key and COSE_Sign1 bytes, and the payloads by name;
not the expected conclusion and not the case's description. The answer is {"value": "<one of the six>"}.

cll-checkpoint-conformance-pre03-v1/<group>. checkpoint-conformance-vectors/ at the same commit, four groups:
ed25519-raw (54 raw Ed25519 cases: public key, message, signature) and ed25519-cose (14 COSE_Sign1 checkpoints signed
with Ed25519, the key being the kid of the protected header), each expecting accepted (true) or refused (false) under
the stricter rule the file's note states (canonical A and R, A and R not of small order, S < L, the cofactorless
equation); receipt (90 receipts of one checkpoint statement: a tag-18 COSE_Sign1 with a detached payload and up to 16
RFC 9162 inclusion proofs, under one authority key, each with the stored tree size and leaf index, expecting accepted or
refused); and outcome (537 cases: a checkpoint statement and the key list a verifier is given, or none, each expecting
one outcome: verified, signature-invalid, no-covering-key or malformed). Named "pre03" because the statements of this
directory are not in the wire form of draft -03: they carry the commitment as a CBOR array of node values and the
consistency proof as a map, the form the draft's Implementation Status calls the form of -01. A group scores what the
vectors expect and nothing about which draft they follow. The batch carries no expected answer and no "why".
The answers are {"value": true} or {"value": false} (a JSON Boolean and nothing else) for the first three groups, and
{"value": "<one of the four outcomes>"} for outcome. {"error": "<why>"} is always allowed and always counts against.

Not scored here: the two cases of vectors.json and of cose-vectors.json (they state fields, not a verdict), the
signed_fields, cadence and entry_hashes of outcome-vectors.json, and RFC 9964's key identifiers in the signature set.

What a pass shows: that this code, at this commit, reached the answer the vectors expect on every case of that group.
The expectations are the repository's own, made by its generators; the board adds none. A pass does not say the code is
a complete verifier of the draft, or anything about the repository's own four implementations.
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = {"repo": "action-state-group/checkpointed-local-log", "commit": "ed8cd5e00550d0aeab17df09888857c30074584b",
          "license": "Apache-2.0 (the repository's license for its tests and tooling)", "copyright": "Action State Group, Inc."}
DIR = os.path.join(HERE, "expected", "cll-ed8cd5e")
# (sha256, file): the hash first, so that no line reads as a name followed by a secret
PINNED = (
    ("cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30", "LICENSE-APACHE"),
    ("65df22c213ce91addd4182f5d5d71a82497412244c9186cc6932dc2d352fa3fd", "cll-03-signature-vectors/vectors.json"),
    ("2394c8ab93291f3945166624181ba5be34df3d89c80768b8b5f15604692503f3", "checkpoint-conformance-vectors/ed25519-vectors.json"),
    ("be29229d7548b180baccffdb2363d20223d4709bdbea6679510fef5ee458d09a", "checkpoint-conformance-vectors/receipt-vectors.json"),
    ("799c57d14b8c364d7d6a46ad88ec11dbf33cc9d3f26ce976edaedfd59dbf4793", "checkpoint-conformance-vectors/outcome-vectors.json"),
)
FILES = {f: sha for sha, f in PINNED}

SIG03 = "cll-03-signature-v1"
PRE03 = "cll-checkpoint-conformance-pre03-v1"
CONCLUSIONS = ("valid", "alg-not-accepted", "alg-key-mismatch", "kid-mismatch", "signature-length", "signature-invalid")
OUTCOMES = ("verified", "signature-invalid", "no-covering-key", "malformed")
CORPORA = {SIG03: 26, PRE03 + "/ed25519-raw": 54, PRE03 + "/ed25519-cose": 14, PRE03 + "/receipt": 90,
           PRE03 + "/outcome": 537}
# what each group's answer is: a JSON Boolean, or one string of a fixed list
ANSWERS = {SIG03: CONCLUSIONS, PRE03 + "/ed25519-raw": bool, PRE03 + "/ed25519-cose": bool, PRE03 + "/receipt": bool,
           PRE03 + "/outcome": OUTCOMES}


def _unique(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("a vector file uses the JSON member name %r twice in one object" % k)
        out[k] = v
    return out


def _no_constant(token):
    raise ValueError("a vector file holds the non-finite JSON constant %s" % token)


def read_pinned(rel):
    """One pinned file: refused if its bytes are not the pinned ones, or if one object uses a member name twice."""
    raw = open(os.path.join(DIR, *rel.split("/")), "rb").read()
    if hashlib.sha256(raw).hexdigest() != FILES[rel]:
        raise ValueError("tools/tsunagi/expected/cll-ed8cd5e/%s does not match its pinned sha256" % rel)
    if rel == "LICENSE-APACHE":
        return raw
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_no_constant)


def _check_dir():
    present = sorted(os.path.relpath(os.path.join(dp, f), DIR).replace(os.sep, "/") for dp, _, fs in os.walk(DIR) for f in fs)
    if present != sorted(FILES):
        raise ValueError("expected/cll-ed8cd5e holds other files than the %d pinned ones" % len(FILES))
    read_pinned("LICENSE-APACHE")


def _hexstr(x):
    return isinstance(x, str) and len(x) % 2 == 0 and all(c in "0123456789abcdef" for c in x)


def _ids(cases, key):
    ids = [c.get(key) if isinstance(c, dict) else None for c in cases]
    if not all(isinstance(i, str) and i for i in ids) or len(set(ids)) != len(ids):
        raise ValueError("a case without a name, or a name used twice")
    return ids


def _load_sig03():
    v = read_pinned("cll-03-signature-vectors/vectors.json")
    if not isinstance(v, dict) or not isinstance(v.get("cases"), list) or not isinstance(v.get("payloads"), list):
        raise ValueError("cll-03-signature-vectors/vectors.json is not a set of cases and payloads")
    payloads = {}
    for p in v["payloads"]:
        if not isinstance(p, dict) or not isinstance(p.get("id"), str) or p["id"] in payloads or not _hexstr(p.get("payload_hex")):
            raise ValueError("a payload without an id used once and its hex")
        payloads[p["id"]] = p["payload_hex"]
    _ids(v["cases"], "id")
    cases, out = {}, []
    for c in v["cases"]:
        if (c.get("expect") not in CONCLUSIONS or c.get("payload") not in payloads or not isinstance(c.get("key"), dict)
                or c.get("profile") not in ("default", "cnsa2") or not _hexstr(c.get("cose_hex"))):
            raise ValueError("signature case %s is not a profile, a named payload, a key, COSE bytes and a conclusion" % c["id"])
        cases[c["id"]] = c["expect"]
        out.append({"id": c["id"], "profile": c["profile"], "payload": c["payload"], "key": c["key"], "cose_hex": c["cose_hex"]})
    if set(cases.values()) != set(CONCLUSIONS):
        raise ValueError("the signature set does not expect each of the six conclusions")
    return cases, {"schema": "tsunagi-cll-batch-v1", "corpus": SIG03, "source": dict(SOURCE, path="cll-03-signature-vectors/vectors.json"),
                   "payloads": payloads, "cases": out}


def _load_ed(group):
    v = read_pinned("checkpoint-conformance-vectors/ed25519-vectors.json")
    key = "ed25519_cases" if group == "ed25519-raw" else "cose_cases"
    if not isinstance(v, dict) or not isinstance(v.get(key), list):
        raise ValueError("ed25519-vectors.json has no %s" % key)
    _ids(v[key], "name")
    cases, out = {}, []
    for c in v[key]:
        if type(c.get("valid")) is not bool:
            raise ValueError("ed25519 case %s does not expect true or false" % c["name"])
        if group == "ed25519-raw":
            if not all(_hexstr(c.get(k)) for k in ("public_key_hex", "message_hex", "signature_hex")):
                raise ValueError("raw ed25519 case %s is not a key, a message and a signature in hex" % c["name"])
            out.append({"id": c["name"], "public_key_hex": c["public_key_hex"], "message_hex": c["message_hex"],
                        "signature_hex": c["signature_hex"]})
        else:
            if not _hexstr(c.get("cose_hex")):
                raise ValueError("COSE ed25519 case %s has no COSE bytes in hex" % c["name"])
            out.append({"id": c["name"], "cose_hex": c["cose_hex"]})
        cases[c["name"]] = c["valid"]
    if set(cases.values()) != {True, False}:
        raise ValueError("ed25519 group %s does not hold both accepted and refused cases" % group)
    return cases, {"schema": "tsunagi-cll-batch-v1", "corpus": PRE03 + "/" + group,
                   "source": dict(SOURCE, path="checkpoint-conformance-vectors/ed25519-vectors.json"), "cases": out}


def _load_receipt():
    v = read_pinned("checkpoint-conformance-vectors/receipt-vectors.json")
    if (not isinstance(v, dict) or not isinstance(v.get("cases"), list) or not _hexstr(v.get("authority_public_key_hex"))
            or not _hexstr(v.get("entry_hash_hex"))):
        raise ValueError("receipt-vectors.json is not an authority key, an entry hash and cases")
    _ids(v["cases"], "name")
    cases, out = {}, []
    for c in v["cases"]:
        if (type(c.get("accept")) is not bool or not isinstance(c.get("receipt_b64"), str)
                or type(c.get("tree_size")) is not int or type(c.get("leaf_index")) is not int):
            raise ValueError("receipt case %s is not a receipt, a tree size, a leaf index and true or false" % c["name"])
        cases[c["name"]] = c["accept"]
        out.append({"id": c["name"], "receipt_b64": c["receipt_b64"], "tree_size": c["tree_size"], "leaf_index": c["leaf_index"]})
    if set(cases.values()) != {True, False}:
        raise ValueError("the receipt group does not hold both accepted and refused cases")
    return cases, {"schema": "tsunagi-cll-batch-v1", "corpus": PRE03 + "/receipt",
                   "source": dict(SOURCE, path="checkpoint-conformance-vectors/receipt-vectors.json"),
                   "authority_public_key_hex": v["authority_public_key_hex"], "entry_hash_hex": v["entry_hash_hex"],
                   "cases": out}


def _load_outcome():
    v = read_pinned("checkpoint-conformance-vectors/outcome-vectors.json")
    if (not isinstance(v, dict) or not isinstance(v.get("cases"), list) or not isinstance(v.get("statements"), dict)
            or not isinstance(v.get("keys"), dict)):
        raise ValueError("outcome-vectors.json is not keys, statements and cases")
    for k in v["keys"].values():
        if not isinstance(k, dict) or not isinstance(k.get("log_id"), str) or type(k.get("alg")) is not int or not _hexstr(k.get("public_key_hex")):
            raise ValueError("outcome-vectors.json holds a key that is not a log id, an algorithm and a public key")
    if not all(_hexstr(s) for s in v["statements"].values()):
        raise ValueError("outcome-vectors.json holds a statement that is not hex")
    _ids(v["cases"], "name")
    cases, out = {}, []
    for c in v["cases"]:
        ks = c.get("keys")
        if (c.get("expected") not in OUTCOMES or c.get("statement") not in v["statements"]
                or not (ks is None or (isinstance(ks, list) and all(isinstance(k, str) and k in v["keys"] for k in ks)))):
            raise ValueError("outcome case %s is not a statement, a key list or none, and an outcome" % c["name"])
        cases[c["name"]] = c["expected"]
        out.append({"id": c["name"], "statement_hex": v["statements"][c["statement"]],
                    "keys": None if ks is None else [v["keys"][k] for k in ks]})
    if set(cases.values()) != set(OUTCOMES):
        raise ValueError("the outcome group does not expect each of the four outcomes")
    return cases, {"schema": "tsunagi-cll-batch-v1", "corpus": PRE03 + "/outcome",
                   "source": dict(SOURCE, path="checkpoint-conformance-vectors/outcome-vectors.json"), "cases": out}


def load(name):
    """(cases {case name: the expected answer}, batch). The batch carries no expected answer."""
    if name not in CORPORA:
        raise ValueError("no corpus %r" % name)
    _check_dir()
    if name == SIG03:
        cases, batch = _load_sig03()
    elif name == PRE03 + "/receipt":
        cases, batch = _load_receipt()
    elif name == PRE03 + "/outcome":
        cases, batch = _load_outcome()
    else:
        cases, batch = _load_ed(name[len(PRE03) + 1:])
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch


def score(name, cases, result, total):
    """Compare every answer with the expected one. A missing case, an error, an answer of any other shape or type (1 and
    "true" are not true; a conclusion or outcome outside the group's list is not an answer) and an extra case count
    against the implementation."""
    kind = ANSWERS[name]
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        a = result.get(k) if ok_out else None
        e = {"ok": False, "result": None, "reason": None, "want": want}
        if (isinstance(a, dict) and set(a) == {"value"}
                and (type(a["value"]) is bool if kind is bool else isinstance(a["value"], str) and a["value"] in kind)):
            e["result"] = a["value"]
            e["ok"] = a["value"] == want
        elif isinstance(a, dict) and "error" in a:
            e["problem"] = "error: " + str(a["error"])[:200]
        elif isinstance(a, dict) and set(a) == {"value"}:
            e["problem"] = (("an answer that is not a JSON Boolean: " if kind is bool else "an answer that is not one of %s: "
                             % ", ".join(kind)) + json.dumps(a["value"], ensure_ascii=False)[:80])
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
        out["problem"] = "the output file is not a JSON object keyed by case name"
    return out
