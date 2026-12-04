#!/usr/bin/env python3
"""check_case.py: check one published FURUI day (RFC 6962 tree, signed root and count) from its raw bytes, and build the
accepted and rejected versions of the case. Python 3 standard library only; it reads files and never the network.

  python3 -I -B check_case.py selftest          RFC 8032 section 7.1 TEST 1 (Ed25519) and RFC 6962 tree shapes
  python3 -I -B check_case.py check DIR          one day: day.json, keys.json and the leaf<i>.json files in DIR; each leaf
                                                 is checked at the position its file name gives (leaf3.json at position 3)
  python3 -I -B check_case.py cases RAW_DIR      A (accepted) and the rejected versions R1 (one leaf dropped, each of the
                                                 n ways), R2 (leaf 0's decision changed from pass to stop), R3 (leaves 0 and 1
                                                 swapped); prints one JSON object (compare it with EXPECTED.json)
  python3 -I -B check_case.py write-cases RAW_DIR OUT_DIR
                                                 writes each rejected version as a folder of OUT_DIR in the layout of RAW_DIR,
                                                 so that `check OUT_DIR/<version>` checks it; each version changes one thing
                                                 and keeps every other byte of the files as they are in RAW_DIR

What is computed (each from the bytes, nothing taken on trust):
  record:    sha256 of the day record's canonical bytes (record_canonical) is the identifier the ledger serves it under,
             and record_canonical is in canonical form
  leaf:      leaf_sha256 = sha256(0x00 || canonical(envelope)); envelope_sha256 = sha256(canonical(envelope))
  path:      the RFC 6962 audit path folds the leaf hash to the day record's root at (index, n)
  tree:      the RFC 6962 root of all envelopes in index order equals the root, and their number equals n
  envelope:  Ed25519 over b"furui-check-signed-v1\\n" + canonical({schema, check, signer}) with the key listed for the
             envelope's key_id
  day:       Ed25519 over b"furui-check-day-v0\\n" + canonical(record without "signatures") with the key listed for the
             record's key_id
canonical() is musubi-canonical-v0: integers in the safe range as shortest decimals, strings with the escapes
\\" \\\\ \\b \\f \\n \\r \\t and \\u00xx (lowercase) below U+0020, everything else raw, object keys sorted by code point
and printable ASCII, no whitespace.
Not computed here: the Bitcoin anchor of the day record (the ledger answered it as pending_anchor when these bytes
were taken), and whether any check inside an envelope was right.
"""
import base64
import hashlib
import json
import os
import re
import sys

# ---------------------------------------------------------------- musubi-canonical-v0

SAFE = 2 ** 53 - 1


def _s(x):
    out = ['"']
    for ch in x:
        c = ord(ch)
        if ch == '"':
            out.append('\\"')
        elif ch == "\\":
            out.append("\\\\")
        elif c == 0x08:
            out.append("\\b")
        elif c == 0x0C:
            out.append("\\f")
        elif c == 0x0A:
            out.append("\\n")
        elif c == 0x0D:
            out.append("\\r")
        elif c == 0x09:
            out.append("\\t")
        elif c < 0x20 or 0xD800 <= c <= 0xDFFF:
            out.append("\\u%04x" % c)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def canon_text(v):
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, int):
        if not -SAFE <= v <= SAFE:
            raise ValueError("unsafe_number")
        return str(v)
    if isinstance(v, float):
        raise ValueError("non_integer_number")
    if isinstance(v, str):
        return _s(v)
    if isinstance(v, list):
        return "[" + ",".join(canon_text(x) for x in v) + "]"
    if isinstance(v, dict):
        for k in v:
            if not all(0x20 <= ord(c) <= 0x7E for c in k):
                raise ValueError("key_not_printable_ascii")
        return "{" + ",".join(_s(k) + ":" + canon_text(v[k]) for k in sorted(v)) + "}"
    raise ValueError("not a JSON value")


def canon(v):
    return canon_text(v).encode("utf-8", "surrogatepass")


def H(b):
    return hashlib.sha256(b).hexdigest()


def load(b):
    def pairs(ps):
        d = {}
        for k, v in ps:
            if k in d:
                raise ValueError("duplicate key %s" % k)
            d[k] = v
        return d
    return json.loads(b.decode("utf-8"), object_pairs_hook=pairs)


# ---------------------------------------------------------------- Ed25519 (RFC 8032 section 6, verification and signing)

p = 2 ** 255 - 19
L = 2 ** 252 + 27742317777372353535851937790883648493
d = -121665 * pow(121666, p - 2, p) % p
SQRT_M1 = pow(2, (p - 1) // 4, p)


def _add(P, Q):
    A, B = (P[1] - P[0]) * (Q[1] - Q[0]) % p, (P[1] + P[0]) * (Q[1] + Q[0]) % p
    C, D = 2 * P[3] * Q[3] * d % p, 2 * P[2] * Q[2] % p
    E, F, G, Hh = B - A, D - C, D + C, B + A
    return (E * F % p, G * Hh % p, F * G % p, E * Hh % p)


def _mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = _add(Q, P)
        P = _add(P, P)
        s >>= 1
    return Q


def _eq(P, Q):
    return (P[0] * Q[2] - Q[0] * P[2]) % p == 0 and (P[1] * Q[2] - Q[1] * P[2]) % p == 0


def _recover_x(y, sign):
    if y >= p:
        return None
    x2 = (y * y - 1) * pow(d * y * y + 1, p - 2, p)
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (p + 3) // 8, p)
    if (x * x - x2) % p != 0:
        x = x * SQRT_M1 % p
    if (x * x - x2) % p != 0:
        return None
    if (x & 1) != sign:
        x = p - x
    return x


g_y = 4 * pow(5, p - 2, p) % p
g_x = _recover_x(g_y, 0)
G = (g_x, g_y, 1, g_x * g_y % p)


def _compress(P):
    zinv = pow(P[2], p - 2, p)
    x, y = P[0] * zinv % p, P[1] * zinv % p
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _decompress(s):
    if len(s) != 32:
        return None
    y = int.from_bytes(s, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % p)


def _sha512_int(b):
    return int.from_bytes(hashlib.sha512(b).digest(), "little")


def _secret_expand(secret):
    h = hashlib.sha512(secret).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def ed25519_public(secret):
    a, _ = _secret_expand(secret)
    return _compress(_mul(a, G))


def ed25519_sign(secret, msg):
    a, prefix = _secret_expand(secret)
    A = _compress(_mul(a, G))
    r = _sha512_int(prefix + msg) % L
    Rs = _compress(_mul(r, G))
    h = _sha512_int(Rs + A + msg) % L
    s = (r + h * a) % L
    return Rs + int.to_bytes(s, 32, "little")


def ed25519_verify(public, msg, sig):
    if len(public) != 32 or len(sig) != 64:
        return False
    A = _decompress(public)
    if A is None:
        return False
    Rs = sig[:32]
    R = _decompress(Rs)
    if R is None:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= L:
        return False
    h = _sha512_int(Rs + public + msg) % L
    return _eq(_mul(s, G), _add(R, _mul(h, A)))


# ---------------------------------------------------------------- RFC 6962 tree

def leaf_hash(envelope):
    return hashlib.sha256(b"\x00" + canon(envelope)).digest()


def node(l, r):
    return hashlib.sha256(b"\x01" + l + r).digest()


def mth(leaves):
    n = len(leaves)
    if n == 0:
        return hashlib.sha256(b"").digest()
    if n == 1:
        return leaves[0]
    k = 1
    while k * 2 < n:
        k *= 2
    return node(mth(leaves[:k]), mth(leaves[k:]))


def path_of(leaves, m):
    n = len(leaves)
    if n <= 1:
        return []
    k = 1
    while k * 2 < n:
        k *= 2
    if m < k:
        return path_of(leaves[:k], m) + [mth(leaves[k:])]
    return path_of(leaves[k:], m - k) + [mth(leaves[:k])]


def fold(leaf, index, n, path):
    """RFC 9162 section 2.1.3.2 (the RFC 6962 audit path): the root the path gives, or None if it cannot."""
    if index >= n:
        return None
    fn, sn, r = index, n - 1, leaf
    for p_ in path:
        if sn == 0:
            return None
        if fn & 1 or fn == sn:
            r = node(p_, r)
            if not fn & 1:
                while not fn & 1 and fn != 0:
                    fn >>= 1
                    sn >>= 1
        else:
            r = node(r, p_)
        fn >>= 1
        sn >>= 1
    return r if sn == 0 else None


# ---------------------------------------------------------------- the checks

HEX64 = re.compile(r"[0-9a-f]{64}")


def key_for(keys, key_id):
    for k in keys.get("keys", []):
        if k.get("key_id") == key_id:
            return base64.b64decode(k["public_key_ed25519_b64"], validate=True), k
    return None, None


def check_day(day_doc, keys):
    """The day record as the ledger serves it. Returns (record dict, list of (name, ok, detail))."""
    out = []
    rc = day_doc["record_canonical"]
    rec = load(rc.encode("utf-8"))
    rid = H(rc.encode("utf-8"))
    out.append(("record_id", rid == day_doc.get("canonical_sha256"), rid))
    out.append(("record_is_canonical", canon(rec) == rc.encode("utf-8"), ""))
    sig = rec["signatures"][0]
    pub, k = key_for(keys, sig["key_id"])
    body = {x: rec[x] for x in rec if x != "signatures"}
    ok = pub is not None and ed25519_verify(pub, b"furui-check-day-v0\n" + canon(body), base64.b64decode(sig["sig"], validate=True))
    out.append(("day_signature_%s" % sig["key_id"], ok, ""))
    ok_h = k is not None and k.get("from_height", 0) <= rec["first_height"] and (k.get("revoked_height") is None or rec["last_height"] < k["revoked_height"])
    out.append(("day_key_heights", ok_h, "%s..%s" % (rec["first_height"], rec["last_height"])))
    return rec, out


def check_leaf(leaf_doc, rec, keys, index=None):
    """One leaf document. index overrides the leaf's own index (for a reordered day). Returns (leaf hash, results)."""
    out = []
    env = leaf_doc["envelope"]
    lh = leaf_hash(env)
    i = leaf_doc["index"] if index is None else index
    out.append(("leaf_sha256_named", lh.hex() == leaf_doc["leaf_sha256"], lh.hex()))
    out.append(("envelope_sha256_named", H(canon(env)) == leaf_doc["envelope_sha256"], ""))
    path = [bytes.fromhex(x) for x in leaf_doc["proof"] if HEX64.fullmatch(x)]
    r = fold(lh, i, rec["n"], path) if len(path) == len(leaf_doc["proof"]) else None
    out.append(("audit_path_reaches_root", r is not None and r.hex() == rec["root"], r.hex() if r else "no root"))
    sig = env["signatures"][0]
    pub, k = key_for(keys, sig["key_id"])
    pre = b"furui-check-signed-v1\n" + canon({"schema": env["schema"], "check": env["check"], "signer": env["signer"]})
    out.append(("envelope_signature_%s" % sig["key_id"], pub is not None and ed25519_verify(pub, pre, base64.b64decode(sig["sig"], validate=True)), ""))
    h = env["check"].get("checked_at_height")
    out.append(("envelope_key_height", k is not None and isinstance(h, int) and k.get("from_height", 0) <= h and
                (k.get("revoked_height") is None or h < k["revoked_height"]), str(h)))
    return lh, out


def check_set(day_doc, leaves, keys):
    """leaves: [(position, leaf document)] in position order; each leaf is checked at its position."""
    rec, res = check_day(day_doc, keys)
    hs = []
    for pos, lf in leaves:
        lh, r = check_leaf(lf, rec, keys, index=pos)
        hs.append(lh)
        res += [("leaf%d_%s" % (lf["index"], a), b, c) for a, b, c in r]
    root = mth(hs)
    res.append(("count_equals_n", len(leaves) == rec["n"], "%d of %d" % (len(leaves), rec["n"])))
    res.append(("tree_of_all_leaves_equals_root", root.hex() == rec["root"], root.hex()))
    return res


LEAF_FILE = re.compile(r"leaf(0|[1-9][0-9]*)\.json")


def read_files(d):
    """{file name: bytes} of day.json, keys.json and every leaf<i>.json in d."""
    names = ["day.json", "keys.json"] + sorted((x for x in os.listdir(d) if LEAF_FILE.fullmatch(x)), key=lambda x: int(x[4:-5]))
    return {x: open(os.path.join(d, x), "rb").read() for x in names}


def parse_files(files):
    day = load(files["day.json"])
    keys = load(files["keys.json"])
    leaves = sorted(((int(x[4:-5]), load(b)) for x, b in files.items() if LEAF_FILE.fullmatch(x)), key=lambda pl: pl[0])
    return day, leaves, keys


def read_raw(d):
    return parse_files(read_files(d))


def versions(raw_dir):
    """The rejected versions, each as {file name: bytes}, made from the raw files by one change each."""
    raw = read_files(raw_dir)
    leaves = [x for x in raw if LEAF_FILE.fullmatch(x)]
    out = {}
    for x in leaves:
        out["R1_drop_" + x[:-5]] = {k: v for k, v in raw.items() if k != x}
    old, new = b'"decision":"pass"', b'"decision":"stop"'
    if raw["leaf0.json"].count(old) != 1:
        raise SystemExit("leaf0.json does not hold exactly one %s" % old.decode())
    out["R2_leaf0_decision_stop"] = dict(raw, **{"leaf0.json": raw["leaf0.json"].replace(old, new)})
    out["R3_swap_leaf0_leaf1"] = dict(raw, **{"leaf0.json": raw["leaf1.json"], "leaf1.json": raw["leaf0.json"]})
    return raw, out


def summary(res):
    bad = [a for a, b, _ in res if not b]
    return {"verdict": "accepted" if not bad else "rejected", "failed": bad,
            "lines": ["%s %s%s" % ("ok" if b else "NG", a, (" " + c) if c else "") for a, b, c in res]}


def cases(d):
    raw, vs = versions(d)
    day, leaves, keys = parse_files(raw)
    rec = load(day["record_canonical"].encode("utf-8"))
    out = {"tool_sha256": H(open(os.path.abspath(__file__), "rb").read()), "day": rec["day"], "n": rec["n"], "root": rec["root"],
           "record_sha256": day["canonical_sha256"], "decisions": [lf["envelope"]["check"]["decision"] for _, lf in leaves], "versions": {}}
    out["versions"]["A_as_published"] = summary(check_set(day, leaves, keys))
    for name, files in vs.items():
        out["versions"][name] = summary(check_set(*parse_files(files)))
    return out


def write_cases(raw_dir, out_dir):
    _, vs = versions(raw_dir)
    if os.path.exists(out_dir):
        raise SystemExit("%s already exists; use a new folder" % out_dir)
    os.makedirs(out_dir)
    for name, files in vs.items():
        os.makedirs(os.path.join(out_dir, name))
        for x, b in files.items():
            with open(os.path.join(out_dir, name, x), "xb") as fh:
                fh.write(b)
        print("wrote %s (%s)" % (name, ", ".join(files)))
    return 0


# ---------------------------------------------------------------- selftest

def selftest():
    fails = 0

    def ok(name, c):
        nonlocal fails
        fails += not c
        print("%s %s" % ("ok " if c else "NG ", name))

    sk = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
    pk = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
    sg = bytes.fromhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
    ok("RFC 8032 TEST 1: public key from the secret", ed25519_public(sk) == pk)
    ok("RFC 8032 TEST 1: signature of the empty message", ed25519_sign(sk, b"") == sg)
    ok("RFC 8032 TEST 1: the signature verifies", ed25519_verify(pk, b"", sg))
    ok("RFC 8032 TEST 1: a changed message does not verify", not ed25519_verify(pk, b"x", sg))
    ok("RFC 8032 TEST 1: a changed signature does not verify", not ed25519_verify(pk, b"", sg[:-1] + bytes([sg[-1] ^ 1])))
    for n in range(1, 12):
        lv = [hashlib.sha256(bytes([i])).digest() for i in range(n)]
        root = mth(lv)
        good = all(fold(lv[m], m, n, path_of(lv, m)) == root for m in range(n))
        ok("RFC 6962: every audit path of a %d-leaf tree folds to its root" % n, good)
    lv = [hashlib.sha256(bytes([i])).digest() for i in range(5)]
    ok("RFC 6962: a path folded at the wrong index does not reach the root", fold(lv[1], 0, 5, path_of(lv, 1)) != mth(lv))
    ok("canonical: keys sorted, integers, escapes", canon({"b": 1, "a": "x\"\n\u0001 /"}) == b'{"a":"x\\"\\n\\u0001\xe2\x80\xa8/","b":1}')
    print("SELFTEST %s (%d failed)" % ("ok" if not fails else "NG", fails))
    return 1 if fails else 0


def main(argv):
    if argv[:1] == ["selftest"]:
        return selftest()
    if argv[:1] == ["check"] and len(argv) == 2:
        day, leaves, keys = read_raw(argv[1])
        s = summary(check_set(day, leaves, keys))
        print("\n".join(s["lines"]))
        print("VERDICT %s" % s["verdict"])
        return 0 if s["verdict"] == "accepted" else 1
    if argv[:1] == ["cases"] and len(argv) == 2:
        print(json.dumps(cases(argv[1]), indent=1, sort_keys=True))
        return 0
    if argv[:1] == ["write-cases"] and len(argv) == 3:
        return write_cases(argv[1], argv[2])
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
