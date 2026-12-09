"""Offline checks of this project's TRACE anchor reader: python3 -I tools/trace_anchor/hs_trace_anchor_test.py

No network. The reader against TRACE's 27 anchor inclusion vectors (the copies the board pins in
tools/tsunagi/expected/trace-anchor-inclusion-v1/), the positive vectors' construction rebuilt here with a tree of its own
(the recursive split of RFC 6962), section 1's escaping one rule at a time and against Python's json.dumps on random
claims, the profile's refusals, and section 5.1 on every leaf of every tree from 1 to 40 leaves, with each proof changed
one way at a time. Then the TRACE registry's 16 batch inclusion cases (the copy the board pins in
tools/tsunagi/expected/trace-registry-verifier-v1/) under the registry's two anchor-leaf constructions, its multi-leaf trees
rebuilt here, and transmitted bytes and inputs changed one way at a time.
"""
import hashlib
import importlib.util
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FAILS = []
COUNT = [0]


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


h = _load("hs_trace_anchor", os.path.join(HERE, "hs_trace_anchor.py"))
tc = _load("tsunagi_trace_corpus", os.path.join(HERE, "..", "tsunagi", "trace_corpus.py"))


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def mth(leaves):
    """RFC 6962 Merkle Tree Hash by the recursive split at the largest power of two below n."""
    if len(leaves) == 1:
        return leaves[0]
    k = 1
    while k * 2 < len(leaves):
        k *= 2
    return h.node_hash(mth(leaves[:k]), mth(leaves[k:]))


def path_of(m, leaves):
    """RFC 6962 PATH(m, D[n]), leaf to root."""
    if len(leaves) == 1:
        return []
    k = 1
    while k * 2 < len(leaves):
        k *= 2
    if m < k:
        return path_of(m, leaves[:k]) + [mth(leaves[k:])]
    return path_of(m - k, leaves[k:]) + [mth(leaves[:k])]


def refused(f, *a):
    try:
        f(*a)
        return False
    except h.Refused:
        return True


def main():
    cases, batch = tc.load("trace-anchor-inclusion-v1")
    got = {v["id"]: h.tr_anc_002(v["claim"], v["receipt"], v["entry"]) for v in batch["vectors"]}
    check("TRACE's 27 anchor inclusion vectors: every TR-ANC-002 status as TRACE expects (9 pass, 18 fail)",
          all(got[k][0] == want for k, want in cases.items()) and sorted(cases.values()).count("pass") == 9)
    files = {tc.read_pinned(f)["name"]: tc.read_pinned(f) for f in tc.FILES}
    pos = [v for v in files.values() if v["expected"]["tr_anc_002"] == "pass"]
    check("the positive vectors' canonical preimages are the bytes this reader writes",
          all(h.canonical_claim_bytes(v["claim"]) == v["construction"]["canonical_ascii"].encode("ascii") for v in pos))
    check("the positive vectors' leaf hashes are SHA-256(0x00 || those bytes)",
          all("sha256:" + h.leaf_hash(v["claim"]).hex() == v["construction"]["leaf_hash"] for v in pos))
    ok = True
    for v in pos:
        leaves = [bytes.fromhex(x[7:]) for x in v["construction"]["ordered_leaf_hashes"]]
        r = v["receipt"]
        ok = ok and len(leaves) == r["leaf_count"] and "sha256:" + mth(leaves).hex() == r["merkle_root"]
        ok = ok and ["sha256:" + x.hex() for x in path_of(r["leaf_index"], leaves)] == r["audit_path"]
    check("the positive vectors' roots and audit paths are those of an RFC 6962 tree built here by recursive split", ok)
    why = {k: g[1] for k, g in got.items()}
    check("the failing vectors fail for the reason the vector states: index, count, hash form and a missing proof are "
          "refused before the replay",
          "step 1" in why["out-of-range-index"] and "less than 0" in why["negative-index"]
          and "not an integer" in why["boolean-index"] and "leaf_count is less than 1" in why["empty-tree"]
          and "leaf_count is not an integer" in why["boolean-count"] and "64 lowercase hex" in why["malformed-sibling"]
          and "no inclusion proof" in why["missing-receipt"])

    # section 1, one rule at a time
    cb = lambda c: h.canonical_claim_bytes(c).decode("ascii")  # noqa: E731
    check("section 1: DEL is written \\u007f, the rest of U+0020 to U+007E as itself, / and <>& unescaped",
          cb({"a": "\x7f /<>&~ "}) == '{"a":"\\u007f /<>&~ "}')
    check("section 1: the seven two-character escapes, and \\u00XX for the other control characters",
          cb({"a": "\"\\\b\t\n\f\r\x00\x1f\x0b"}) == '{"a":"\\"\\\\\\b\\t\\n\\f\\r\\u0000\\u001f\\u000b"}')
    check("section 1: BMP characters as lowercase \\uXXXX, a supplementary character as a lowercase surrogate pair",
          cb({"a": "é￿\U0001f600"}) == '{"a":"\\u00e9\\uffff\\ud83d\\ude00"}')
    check("section 1: keys sorted by code point, so U+E000 comes before U+1F600 (UTF-16 order would put it after)",
          cb({"\U0001f600": 1, "": 2}) == '{"\\ue000":2,"\\ud83d\\ude00":1}')
    check("section 1: integers as written, zero as 0, the safe range's ends included",
          cb({"a": [0, -1, 9007199254740991, -9007199254740991]}) == '{"a":[0,-1,9007199254740991,-9007199254740991]}')
    check("section 1: true, false, null and nesting, no whitespace",
          cb({"b": [True, False, None, {"y": [], "x": {}}]}) == '{"b":[true,false,null,{"x":{},"y":[]}]}')
    check("section 1: outside the profile: a non-integer number, an integer past 2^53-1, an unpaired surrogate in a string "
          "or a key, a claim that is not an object",
          refused(h.canonical_claim_bytes, {"a": 1.5}) and refused(h.canonical_claim_bytes, {"a": 1.0})
          and refused(h.canonical_claim_bytes, {"a": 9007199254740992}) and refused(h.canonical_claim_bytes, {"a": -9007199254740992})
          and refused(h.canonical_claim_bytes, {"a": "\ud800"}) and refused(h.canonical_claim_bytes, {"\udc00": 1})
          and refused(h.canonical_claim_bytes, [1]) and refused(h.canonical_claim_bytes, "x"))

    rnd = random.Random(20261209)

    def rstr():
        pool = [chr(c) for c in list(range(0x00, 0x80)) + [0xe9, 0x3042, 0xd7ff, 0xe000, 0xfffd, 0x10000, 0x1f600, 0x10ffff]]
        return "".join(rnd.choice(pool) for _ in range(rnd.randint(0, 6)))

    def rval(d):
        t = rnd.randint(0, 6 if d < 3 else 4)
        if t == 0:
            return rnd.randint(-9007199254740991, 9007199254740991)
        if t == 1:
            return rstr()
        if t == 2:
            return rnd.choice([True, False, None])
        if t == 3:
            return rnd.randint(-5, 5)
        if t == 4:
            return rstr()
        if t == 5:
            return [rval(d + 1) for _ in range(rnd.randint(0, 3))]
        return {rstr(): rval(d + 1) for _ in range(rnd.randint(0, 3))}

    same = True
    for _ in range(600):
        c = {rstr(): rval(0) for _ in range(rnd.randint(0, 4))}
        same = same and h.canonical_claim_bytes(c) == json.dumps(c, sort_keys=True, separators=(",", ":"),
                                                                  ensure_ascii=True).encode("ascii")
    check("section 1: on 600 random claims inside the profile, the same bytes as the Python line the section gives", same)

    # section 5.1 on every leaf of every tree from 1 to 40 leaves
    accept = reject = True
    for n in range(1, 41):
        leaves = [hashlib.sha256(b"leaf %d %d" % (n, i)).digest() for i in range(n)]
        root = mth(leaves)
        for m in range(n):
            p = path_of(m, leaves)
            accept = accept and h.replay(leaves[m], m, p, n, root)
            reject = reject and not h.replay(leaves[m], m, p + [leaves[0]], n, root)
            reject = reject and not h.replay(leaves[m], m, p, n, hashlib.sha256(root).digest())
            reject = reject and not h.replay(leaves[m], n, p, n, root) and not h.replay(leaves[m], m + n, p, n, root)
            if p:
                reject = reject and not h.replay(leaves[m], m, p[:-1], n, root)
                bad = bytearray(p[0])
                bad[0] ^= 1
                reject = reject and not h.replay(leaves[m], m, [bytes(bad)] + p[1:], n, root)
            if n > 1:
                other = m ^ 1 if (m ^ 1) < n else m - 1
                reject = reject and not h.replay(leaves[m], other, p, n, root)
                reject = reject and not h.replay(leaves[(m + 1) % n], m, p, n, root)
    check("section 5.1: every proof of every leaf of trees of 1 to 40 leaves is accepted", accept)
    check("section 5.1: each changed one way is refused: one node too many or too few, a changed node, another root, "
          "another index, another leaf, an index at or past the count", reject)

    # sections 4 and 6
    good = {"ts": "2026-10-15T00:00:00Z", "merkle_root": "sha256:" + "a" * 64, "leaf_count": 2, "producer": "p", "batch_id": "b"}
    check("section 4: an entry with the five fields is read; a fraction of a second is allowed",
          h.read_entry(good) == (bytes.fromhex("a" * 64), 2) and h.read_entry(dict(good, ts="2026-10-15T00:00:00.123456789Z"))[1] == 2)
    check("section 4: an entry is refused without Z, with a time that does not exist, a boolean or zero count, "
          "a root not in lowercase hex, or without producer or batch_id",
          refused(h.read_entry, dict(good, ts="2026-10-15T00:00:00")) and refused(h.read_entry, dict(good, ts="2026-13-01T00:00:00Z"))
          and refused(h.read_entry, dict(good, leaf_count=True)) and refused(h.read_entry, dict(good, leaf_count=0))
          and refused(h.read_entry, dict(good, merkle_root="sha256:" + "A" * 64))
          and refused(h.read_entry, {k: v for k, v in good.items() if k != "producer"})
          and refused(h.read_entry, {k: v for k, v in good.items() if k != "batch_id"}) and refused(h.read_entry, None))
    root, count = h.read_entry(good)
    rc = {"leaf_index": 1, "audit_path": ["sha256:" + "b" * 64]}
    check("section 6: a receipt's own merkle_root or leaf_count must be the entry's",
          h.read_receipt(rc, root, count)[0] == 1
          and h.read_receipt(dict(rc, merkle_root=good["merkle_root"], leaf_count=2), root, count)[0] == 1
          and refused(h.read_receipt, dict(rc, merkle_root="sha256:" + "c" * 64), root, count)
          and refused(h.read_receipt, dict(rc, leaf_count=3), root, count)
          and refused(h.read_receipt, dict(rc, leaf_count=True), root, count))
    check("section 5: a receipt without an audit_path list, or with a path element that is not a hash, is refused",
          refused(h.read_receipt, {"leaf_index": 0}, root, count)
          and refused(h.read_receipt, {"leaf_index": 0, "audit_path": "sha256:" + "b" * 64}, root, count)
          and refused(h.read_receipt, {"leaf_index": 0, "audit_path": [None]}, root, count))

    # the TRACE registry's portable verifier corpus: batch_inclusion under the registry's two anchor-leaf constructions
    rcases, rbatch = tc.load("trace-registry-verifier-v1/batch_inclusion")
    rgot = {c["id"]: h.registry_batch_inclusion(c["input"]) for c in rbatch["cases"]}
    check("the TRACE registry's 16 batch inclusion cases: every answer as the registry expects (7 accepted, 9 refused)",
          all(rgot[k][0] is want for k, want in rcases.items()) and list(rcases.values()).count(True) == 7)
    ins = {c["id"]: c["input"] for c in rbatch["cases"]}
    built = True
    for k in range(19, 29):
        c = ins["case-%03d" % k]
        claims = [{"record_id": "multi-%d" % i} for i in range(c["leaf_count"])]
        leaves = [h.leaf_hash(x) for x in claims]
        honest = [p.hex() for p in path_of(c["leaf_index"], leaves)] == c["audit_path"]
        built = (built and c["claim"] == claims[c["leaf_index"]] and mth(leaves).hex() == c["root"]
                 and rgot["case-%03d" % k][0] is honest and rcases["case-%03d" % k] is honest)
    check("the registry's two- and three-leaf cases: claims and roots of RFC 6962 trees built here; the path built here "
          "accepted, the changed sibling refused", built)
    raw5 = bytes.fromhex(ins["case-005"]["raw_hex"])
    check("as-transmitted: the leaf is over the bytes as sent, spaces, key order and escapes included, not section 1's bytes",
          raw5 != h.canonical_claim_bytes(ins["case-005"]["claim"])
          and hashlib.sha256(b"\x00" + raw5).hexdigest() == ins["case-005"]["root"] and rgot["case-005"][0] is True)
    check("as-transmitted: section 1's own bytes sent as the transmitted ones are another leaf, refused under that root",
          bytes.fromhex(ins["case-006"]["raw_hex"]) == h.canonical_claim_bytes(ins["case-006"]["claim"])
          and rgot["case-006"][0] is False)

    def sent(raw, claim):
        """An as-transmitted input of one leaf whose root is the leaf of these bytes: only the bytes' reading can refuse."""
        return {"claim": claim, "leaf_index": 0, "leaf_count": 1, "audit_path": [], "canonicalization_id": "as-transmitted",
                "raw_hex": raw.hex(), "root": hashlib.sha256(b"\x00" + raw).hexdigest()}

    rb_ = h.registry_batch_inclusion
    check("as-transmitted: bytes of the claim's own, spaced and in another order, are accepted under their root",
          rb_(sent(b' { "b" : [1, 2], "a" : "x" } ', {"a": "x", "b": [1, 2]}))[0] is True
          and rb_(dict(sent(b'{"a":1}', {"a": 1}), raw_hex=b'{"a":1}'.hex().upper()))[0] is True)
    why = {
        "another claim": rb_(dict(ins["case-005"], claim=dict(ins["case-005"]["claim"], text="cafe")))[1],
        "a name twice": rb_(sent(b'{"a":1,"a":1}', {"a": 1}))[1],
        "true for 1": rb_(sent(b'{"a":true}', {"a": 1}))[1],
        "1.0 for 1": rb_(sent(b'{"a":1.0}', {"a": 1}))[1],
        "not UTF-8": rb_(sent(b'{"a":"\xff"}', {"a": "\xff"}))[1],
        "NaN": rb_(sent(b'{"a":NaN}', {"a": float("nan")}))[1],
        "1e999": rb_(sent(b'{"a":1e999}', {"a": float("inf")}))[1],
        "two values": rb_(sent(b'{"a":1} {"a":1}', {"a": 1}))[1],
        "odd hex": rb_(dict(sent(b'{"a":1}', {"a": 1}), raw_hex="7b2"))[1],
        "no raw": rb_({k: v for k, v in sent(b'{"a":1}', {"a": 1}).items() if k != "raw_hex"})[1],
    }
    check("as-transmitted: refused when the bytes read as another claim, use a member name twice, give true or 1.0 for 1, "
          "are not UTF-8, hold NaN or a number past finite, hold two values, are not pairs of hex digits, or are not given, "
          "though each root is the leaf of the bytes given",
          "do not read as the claim" in why["another claim"] and "twice" in why["a name twice"]
          and "do not read as the claim" in why["true for 1"] and "do not read as the claim" in why["1.0 for 1"]
          and "not one UTF-8 JSON value" in why["not UTF-8"] and "non-finite" in why["NaN"] and "finite" in why["1e999"]
          and "not one UTF-8 JSON value" in why["two values"] and "hex digits" in why["odd hex"] and "hex digits" in why["no raw"]
          and rgot["case-005"][0] is True)
    one = ins["case-001"]
    check("sorted-key: a raw_hex beside it is not part of the leaf and is not read",
          rb_(dict(one, raw_hex="00"))[0] is True and rb_(dict(one, raw_hex="zz"))[0] is True)
    nested = {}
    for _ in range(100000):
        nested = {"a": nested}
    deep = b'{"a":' * 100000 + b"1" + b"}" * 100000
    check("refused: a construction other than the registry's two, none declared, or a declaration that is not a string",
          all(rb_(dict(one, canonicalization_id=x))[0] is False and "neither sorted-key nor as-transmitted" in rb_(dict(one, canonicalization_id=x))[1]
              for x in ("jcs", "Sorted-Key", "", None, ["sorted-key"], {"id": "sorted-key"}))
          and rb_({k: v for k, v in one.items() if k != "canonicalization_id"})[0] is False)
    check("refused: a root or sibling with a sha256: prefix, in capitals or of another length, an index or count that is a "
          "boolean or out of range, a path that is not a list, a claim or an input that is not an object, a claim or bytes "
          "nested past reading",
          rb_(dict(one, root="sha256:" + one["root"]))[0] is False and rb_(dict(one, root=one["root"].upper()))[0] is False
          and rb_(dict(one, root=one["root"][:-2]))[0] is False
          and rb_(dict(ins["case-019"], audit_path=["sha256:" + ins["case-019"]["audit_path"][0]]))[0] is False
          and rb_(dict(one, leaf_index=False))[0] is False and rb_(dict(one, leaf_count=True))[0] is False
          and rb_(dict(one, leaf_count=0))[0] is False and rb_(dict(one, leaf_index=-1))[0] is False
          and "step 1" in rb_(dict(one, leaf_index=1))[1] and rb_(dict(one, audit_path=None))[0] is False
          and rb_(dict(one, claim=[one["claim"]]))[0] is False and rb_([one])[0] is False
          and "too deeply" in rb_(dict(one, claim=nested))[1]
          and "too deeply" in rb_(sent(deep, {"a": 1}))[1])
    check("refusal is (False, why) and acceptance (True, why), never another value", all(
        isinstance(g, tuple) and len(g) == 2 and type(g[0]) is bool and isinstance(g[1], str) and g[1] for g in rgot.values()))

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("HS_TRACE_ANCHOR_SELFTEST ok" if not FAILS else "HS_TRACE_ANCHOR_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
