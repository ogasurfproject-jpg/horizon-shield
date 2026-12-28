#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-28. Tests of the v06 reader against draft-mih-scitt-checkpointed-local-log-06.
Each test names the -06 text it holds the reader to. A test marked MAY checks our own choice where -06 lets a verifier
reject (past the limits of "The Checkpoint"); every other test is a MUST or MUST NOT of -06, or a whole vector set.
The statements built here are signed with a fixture seed (0x11 repeated), not a credential. Signing uses pyca/cryptography;
every verification is the reader's own arithmetic.

    python3 -I test_v06.py <checkpointed-local-log checkout or copy holding the vector dirs> [--reader <dir of v06 files>] [--v1 <dir of v1 files>]
exit status 0 when every test passes.
"""
import hashlib, importlib.util, json, os, sys
from cryptography.hazmat.primitives.asymmetric import ed25519

args = sys.argv[1:]
V = args[0]
here = os.path.dirname(os.path.abspath(__file__))
R = args[args.index("--reader") + 1] if "--reader" in args else here
V1 = args[args.index("--v1") + 1] if "--v1" in args else os.path.dirname(here)

def load(d, n, alias):
    sp = importlib.util.spec_from_file_location(alias, os.path.join(d, n + ".py")); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
ed = load(R, "ed_check", "ed6"); s3 = load(R, "sig03_check", "s36"); oc = load(R, "oc_check", "oc6"); rc = load(R, "rc_check", "rc6"); mmr = load(R, "mmr06", "mmr6")
s3v1 = load(V1, "sig03_check", "s3v1"); ocv1 = load(V1, "oc_check", "ocv1")

results = []
def check(name, ok, detail=""):
    results.append(ok); print("%s  %s%s" % ("PASS" if ok else "FAIL", name, ("  (" + detail + ")") if detail else ""))

# ---------- a small CBOR writer for the statements built here
class Raw:
    def __init__(s, b): s.b = b
class TagV:
    def __init__(s, n, v): s.n, s.v = n, v
def hd(mt, n):
    if n < 24: return bytes([mt << 5 | n])
    for ai, ln in ((24, 1), (25, 2), (26, 4), (27, 8)):
        if n < 1 << (8 * ln): return bytes([mt << 5 | ai]) + n.to_bytes(ln, "big")
def E(v):
    if isinstance(v, Raw): return v.b
    if v is False: return b"\xf4"
    if v is True: return b"\xf5"
    if v is None: return b"\xf6"
    if isinstance(v, int): return hd(0, v) if v >= 0 else hd(1, -1 - v)
    if isinstance(v, bytes): return hd(2, len(v)) + v
    if isinstance(v, str): b = v.encode("utf-8"); return hd(3, len(b)) + b
    if isinstance(v, list): return hd(4, len(v)) + b"".join(E(x) for x in v)
    if isinstance(v, TagV): return hd(6, v.n) + E(v.v)
    if isinstance(v, dict):
        it = sorted((E(k), E(x)) for k, x in v.items()); return hd(5, len(it)) + b"".join(k + x for k, x in it)
    raise TypeError(type(v))

SEED = bytes([0x11]) * 32
SK = ed25519.Ed25519PrivateKey.from_private_bytes(SEED); PUB = SK.public_key().public_bytes_raw()
BASE = {"kind": "cll-checkpoint", "log_size": 1, "prev_size": 0, "commitment": hashlib.sha256(b"leaf").digest(),
        "prev_commitment": b"", "issued_at": "2026-12-27T00:00:00Z"}

def statement(claims=None, prot_extra=None, unprot=None, iss="test-log", sub=None, alg=-19, kid=None, sig=None):
    cl = dict(BASE); cl.update(claims or {})
    prot = {1: alg, 4: kid if kid is not None else PUB, 15: {1: iss, 2: iss if sub is None else sub}}
    prot.update(prot_extra or {})
    pb, pl = E(prot), E(cl)
    tbs = E(["Signature1", pb, b"", pl])
    s = sig if sig is not None else SK.sign(tbs)
    return hd(6, 18) + hd(4, 4) + E(pb) + (unprot.b if isinstance(unprot, Raw) else E(unprot if unprot is not None else {})) + E(pl) + E(s)

def key(log_id, pub=PUB, alg=-19): return {"log_id": log_id, "alg": alg, "public_key_hex": pub.hex()}
def arrays(k, inner=0):
    v = inner
    for _ in range(k): v = [v]
    return v
def tags(k, inner=0):
    v = inner
    for _ in range(k): v = TagV(100, v)
    return v
def out(st, keys=None): return oc.outcome(st, keys)[0]

# ---------- 1. the vector sets
def set_runs():
    v = json.load(open(os.path.join(V, "checkpoint-conformance-vectors/ed25519-vectors.json")))
    a = sum(ed.verify(*[bytes.fromhex(c[k]) for k in ("public_key_hex", "message_hex", "signature_hex")], True) == c["valid"] for c in v["ed25519_cases"])
    b = 0
    for c in v["cose_cases"]:
        top, _ = ed.dec(bytes.fromhex(c["cose_hex"])); pb, _, pl, sg = top[2]; pr, _ = ed.dec(pb)
        b += ed.verify(pr[4], ed.tbs(pb, pl), sg, True) == c["valid"]
    check("set: ed25519-vectors, -06 strict Ed25519", (a, b) == (len(v["ed25519_cases"]), len(v["cose_cases"])), "%d/%d raw, %d/%d COSE" % (a, len(v["ed25519_cases"]), b, len(v["cose_cases"])))
    v = json.load(open(os.path.join(V, "cll-03-signature-vectors/vectors.json")))
    pays = {p["id"]: p["payload_hex"] for p in v["payloads"]}
    n = sum(s3.verify(c, pays)[0] == c["expect"] for c in v["cases"])
    check("set: cll-03-signature-vectors, signature rules and checks 1, 2, 4, 8", n == len(v["cases"]), "%d/%d" % (n, len(v["cases"])))
    v = json.load(open(os.path.join(V, "checkpoint-conformance-vectors/outcome-vectors.json")))
    n = 0
    for c in v["cases"]:
        ks = None if c["keys"] is None else [v["keys"][k] for k in c["keys"]]
        n += oc.outcome(bytes.fromhex(v["statements"][c["statement"]]), ks)[0] == c["expected"]
    check("set: outcome-vectors", n == len(v["cases"]), "%d/%d" % (n, len(v["cases"])))
    v = json.load(open(os.path.join(V, "checkpoint-conformance-vectors/encoding-vectors.json")))
    n, bad = oc.encoding(v)
    check("set: encoding-vectors", n == len(v["cases"]) and not bad, "%d/%d" % (n, len(v["cases"])))
    s, t, _, _ = rc.run(os.path.join(V, "checkpoint-conformance-vectors/receipt-vectors.json"), 0, "rfc9162", False)
    check("set: receipt-vectors (tag not a level, RFC 9162 leaf)", s == t, "%d/%d" % (s, t))
    # check 8 on the set's own consistency proof, and two tamperings of it
    p = {x["id"]: bytes.fromhex(x["payload_hex"]) for x in v_cll03()["payloads"]}
    cl, _ = s3.dec(p["cp2"]); pr, _ = s3.dec(cl["consistency_proof"])
    try: mmr.check8(mmr.SHA256, 32, cl["prev_size"], cl["log_size"], cl["prev_commitment"], cl["commitment"], pr); ok = True
    except mmr.Bad: ok = False
    check("check 8 holds on cll-03 cp2 (11 to 39)", ok)
    bad = json.loads(json.dumps([pr[0], pr[1], [[x.hex() for x in q] for q in pr[2]], [x.hex() for x in pr[3]]]))
    def back(j): return [j[0], j[1], [[bytes.fromhex(x) for x in q] for q in j[2]], [bytes.fromhex(x) for x in j[3]]]
    t1 = back(bad); q = next(q for q in t1[2] if q); q[0] = bytes([q[0][0] ^ 1]) + q[0][1:]
    t2 = back(bad); t2[3] = t2[3] + [t2[3][0]] if t2[3] else [b"\x00" * 32]
    for nm, tp in (("a path node flipped", t1), ("one right-peak too many", t2)):
        try: mmr.check8(mmr.SHA256, 32, cl["prev_size"], cl["log_size"], cl["prev_commitment"], cl["commitment"], tp); ok = False
        except mmr.Bad: ok = True
        check("check 8 refuses cp2's proof with %s" % nm, ok)
    t3 = back(bad); q = next(q for q in t3[2] if q); q.append(q[-1])
    try: mmr.consistent_roots(mmr.SHA256, cl["prev_size"], cl["log_size"], mmr.split_nodes(cl["prev_commitment"], 32), t3[2]); why = "no error"
    except mmr.Bad as e: why = str(e)
    check("MMR profile 8.1.1: consistent_roots refuses a path one node too long at the length step", "wrong length" in why, why)
def v_cll03(): return json.load(open(os.path.join(V, "cll-03-signature-vectors/vectors.json")))

# ---------- 2. strict Ed25519: a signature anyone can make without a private key
IDENT = (1).to_bytes(32, "little")                    # the identity point (0, 1): small order (order 1)
def forged_case(pub, iss, payload_hex):
    prot = {1: -19, 4: pub, 15: {1: iss, 2: iss}}
    pb = E(prot); pl = bytes.fromhex(payload_hex)
    sig = IDENT + bytes(32)                            # R = identity, S = 0: [0]B = R + [k]A holds when [k]A is the identity
    cose = hd(6, 18) + hd(4, 4) + E(pb) + E({}) + E(pl) + E(sig)
    return {"id": "forged", "profile": "default", "payload": "cp1", "cose_hex": cose.hex(), "key": {"kty": 1, "crv": 6, "pub": pub.hex()}}, pb, pl, sig
def order8_point():
    """a point of order 8 found with the reader's own arithmetic: y = 1 is order 1, so search the 8-torsion from a known form"""
    for cand in ("c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05"):
        b = bytes.fromhex(cand); P = ed.decode(b, True)
        if P and ed.small(P) and not ed.eq(ed.mul(4, P), (0, 1, 1, 0)): return b
def forgery():
    v = v_cll03(); pays = {p["id"]: p["payload_hex"] for p in v["payloads"]}
    case, pb, pl, sig = forged_case(IDENT, "https://producer.example/logs/1", pays["cp1"])
    pays2 = dict(pays)
    got1 = s3v1.verify(case, pays2)[0]; got6 = s3.verify(case, pays2)[0]
    check("v1 sig03_check accepts the forged signature (identity key, R identity, S 0): the hole in v1", got1 == "valid", "v1 says %s" % got1)
    check("-06 Ed25519 verification: v06 sig03_check refuses it", got6 == "signature-invalid", "v06 says %s" % got6)
    A8 = order8_point()
    if A8 is None: check("an order-8 point was found", False); return
    for n in range(64):
        iss = "https://producer.example/logs/%d" % n
        case, pb, pl, sig = forged_case(A8, iss, pays["cp1"])
        tbs = s3.enc(["Signature1", pb, b"", pl])
        k = int.from_bytes(hashlib.sha512(sig[:32] + A8 + tbs).digest(), "little") % ed.L
        if k % 8 == 0: break
    got1 = s3v1.verify(case, pays)[0]; got6 = s3.verify(case, pays)[0]
    plain = ed.verify(A8, tbs, sig, False)
    check("an order-8 key with R identity and S 0 passes the plain cofactorless equation once k is a multiple of 8", plain, "iss ...%d" % n)
    check("-06 Ed25519 verification: v06 sig03_check refuses the order-8 forgery", got6 == "signature-invalid", "v06 %s, v1 %s" % (got6, got1))
    st = statement(kid=IDENT, sig=IDENT + bytes(32))
    check("-06 Ed25519 verification: v06 oc_check refuses a forged statement under its own kid", out(st) == "signature-invalid", out(st))
    # S >= L: a valid signature with S + L
    c = next(c for c in v["cases"] if c["id"] == "ed25519-19-cp2")
    top, _ = s3.dec(bytes.fromhex(c["cose_hex"])); pb, u, pl, sg = top[2]
    S = int.from_bytes(sg[32:], "little") + ed.L
    c2 = dict(c); c2["cose_hex"] = (hd(6, 18) + hd(4, 4) + E(pb) + E({}) + E(pl) + E(sg[:32] + S.to_bytes(32, "little"))).hex()
    check("-06 Ed25519 verification: S not less than L is refused", s3.verify(c2, pays)[0] == "signature-invalid")
    check("control: the unchanged ed25519-19-cp2 is valid", s3.verify(c, pays)[0] == "valid")

# ---------- 3. iss and sub
def iss_sub():
    st = statement(iss="﻿log")
    check("-06 Registration: iss and sub starting with U+FEFF are not refused (no key list)", out(st) == "verified", out(st))
    check("-06 Registration: the same under a key for that log identity", out(st, [key("﻿log")]) == "verified", out(st, [key("﻿log")]))
    st = statement(iss="café")
    check("-06 Registration: compared byte for byte, no normalization (decomposed iss, composed key log_id)", out(st, [key("café")]) == "no-covering-key", out(st, [key("café")]))
    check("control: the same bytes are covered", out(st, [key("café")]) == "verified")
    st = statement(iss="not an id!  ​")
    check("-06 Registration: other characters are not refused", out(st) == "verified", out(st))

# ---------- 4. the limits, in each of the three parts
def limits():
    st = statement(claims={"x": arrays(15)})
    check("-06 limits MUST accept: payload, an unknown claim inside 16 levels", out(st) == "verified", out(st))
    st = statement(claims={"x": tags(15)})
    check("-06 limits MUST accept: payload, 15 tags in a row (a tag is not a reason to refuse)", out(st) == "verified", out(st))
    st = statement(claims={"x": arrays(16)})
    check("-06 limits MAY reject (our choice): payload, 17 levels refused", out(st) == "malformed", out(st))
    st = statement(prot_extra={100: arrays(15)})
    check("-06 limits MUST accept: protected header, a label inside 16 levels", out(st) == "verified", out(st))
    st = statement(prot_extra={100: tags(15)})
    check("-06 limits MUST accept: protected header, an unknown label holding 15 tags", out(st) == "verified", out(st))
    st = statement(prot_extra={100: arrays(16)})
    check("-06 limits MAY reject (our choice): protected header, 17 levels refused", out(st) == "malformed", out(st))
    st = statement(unprot={100: arrays(15)})
    check("-06 limits MUST accept: unprotected header, the map and 15 arrays", out(st) == "verified", out(st))
    st = statement(unprot={100: tags(15)})
    check("-06 limits MUST accept: unprotected header, 15 tags", out(st) == "verified", out(st))
    st = statement(unprot={100: arrays(16)})
    check("-06 limits MAY reject (our choice): unprotected header, 17 levels refused", out(st) == "malformed", out(st))
    st = statement(unprot=Raw(E({100: TagV(2, b"\x01" * 9), 101: Raw(b"\xf7"), 102: Raw(b"\xf8\x63"), 103: Raw(b"\x1b" + b"\xff" * 8)})))
    check("unprotected header: a bignum tag, undefined, simple 99 and 2^64-1 are read and ignored", out(st) == "verified", out(st))
    st = statement(claims={"x": list(range(10000 - 7))})
    check("-06 limits MUST accept: payload with 10,000 array elements and map entries", out(st) == "verified", out(st))
    st = statement(claims={"x": list(range(10000 - 6))})
    check("-06 limits MAY reject (our choice): payload with 10,001", out(st) == "malformed", out(st))
    st = statement(prot_extra={100: [0] * (10000 - 6)})
    check("-06 limits MUST accept: protected header with 10,000", out(st) == "verified", out(st))
    st = statement(prot_extra={100: [0] * (10000 - 5)})
    check("-06 limits MAY reject (our choice): protected header with 10,001", out(st) == "malformed", out(st))
    st = statement(unprot={100: [0] * (10000 - 1)})
    check("-06 limits MUST accept: unprotected header with 10,000", out(st) == "verified", out(st))
    st = statement(unprot={100: [0] * 10000})
    check("-06 limits MAY reject (our choice): unprotected header with 10,001", out(st) == "malformed", out(st))
    st = statement(claims={"x": [0] * 6000}, prot_extra={100: [0] * 6000}, unprot={100: [0] * 6000})
    check("-06 limits MUST accept: 6,000 in each of the three parts (each part has its own 10,000)", out(st) == "verified", out(st))
    base = len(statement(unprot={100: b""}))
    for want, expect, word in ((65536, "verified", "MUST accept: a statement of 65,536 bytes"), (65537, "malformed", "MAY reject (our choice): 65,537 bytes")):
        pad = want - base
        for d in range(0, 8):
            st = statement(unprot={100: b"\x00" * (pad - d)})
            if len(st) == want: break
        check("-06 limits %s" % word, len(st) == want and out(st) == expect, "%d bytes, %s" % (len(st), out(st)))

# ---------- 5. the form of -01, and the form of -05 / -06
def forms():
    one = hashlib.sha256(b"leaf").digest()
    st = statement(claims={"commitment": E([one])})
    check("-06 Checking a Checkpoint: the form of -01 is not reported as verified (it is earlier-form)", out(st) == "earlier-form", out(st))
    check("the form of -01 under a covering key is earlier-form too", out(st, [key("test-log")]) == "earlier-form")
    st = statement()
    check("-06 form: a first checkpoint, one peak of 32 bytes, verifies", out(st) == "verified", out(st))
    st = statement(claims={"commitment": one + b"\x00"})
    check("-06 check 4: a commitment of 33 bytes for one peak is malformed", out(st) == "malformed", out(st))
    st = statement(claims={"log_size": 0, "commitment": b""})
    check("-06 form: the empty log with a zero-length commitment verifies", out(st) == "verified", out(st))

# ---------- 6. the holes of v1 that -06 names, shown on statements of the -01 form (the only form v1 reads)
def v1_holes():
    one = hashlib.sha256(b"leaf").digest(); c01 = {"commitment": E([one])}
    g, why = ocv1.outcome(statement(claims=c01), None)
    check("v1 oc_check reports a -01 form statement as verified (-06: MUST NOT)", g == "verified", g)
    g, why = ocv1.outcome(statement(claims=c01, iss="\ufefflog"), None)
    check("v1 oc_check refuses iss and sub starting with U+FEFF (-06: MUST NOT reject for the characters)", g == "malformed" and "byte order mark" in why, why)
    g, why = ocv1.outcome(statement(claims=dict(c01, x=tags(15))), None)
    check("v1 oc_check refuses a tag inside the limits (-06: MUST accept)", g == "malformed" and why == "tag", why)

# ---------- 7. the encoding, issued_at, and iss and sub that are not empty (-06 as of 2026-12-28)
def s3case(claims=None, iss="test-log", sub=None):
    """the same statement given to sig03_check: (answer, notes)"""
    cl = dict(BASE); cl.update(claims or {})
    return s3.verify({"id": "x", "profile": "default", "payload": "p", "cose_hex": statement(claims=claims, iss=iss, sub=sub).hex(),
                      "key": {"kty": 1, "crv": 6, "pub": PUB.hex()}}, {"p": E(cl).hex()})[0]
def encoding_rules():
    big, neg = 1 << 64, bytes([1]) + bytes(8)
    parts = (("payload", lambda v: statement(claims={"x": v})), ("protected header", lambda v: statement(prot_extra={100: v})),
             ("unprotected header", lambda v: statement(unprot={100: v})))
    for where, make in parts:
        for word, v in (("2(h'01'), the integer 1", TagV(2, b"\x01")), ("2(h'ffffffffffffffff'), the largest major type 0 carries", TagV(2, b"\xff" * 8)),
                        ("3(h'ffffffffffffffff'), -2^64, the last major type 1 carries", TagV(3, b"\xff" * 8)), ("2(h''), zero", TagV(2, b"")),
                        ("2(h'00' and nine bytes), a leading zero", TagV(2, b"\x00" + neg)), ("3(h'00' and nine bytes), a leading zero", TagV(3, b"\x00" + neg)),
                        ("2(h'01') inside another tag", TagV(100, TagV(2, b"\x01"))), ("2(h'01') in an array in a map", {"a": [0, TagV(2, b"\x01")]})):
            st = make(v); check("-06 The Checkpoint: %s, %s is malformed" % (where, word), out(st) == "malformed", out(st))
        for word, v in (("2^64 as a bignum", TagV(2, neg)), ("-2^64 - 1 as a bignum", TagV(3, neg)), ("tag 2 around an integer (no bignum)", TagV(2, 1)),
                        ("a byte string that holds the bytes of 2(h'01')", E(TagV(2, b"\x01"))), ("a byte string that holds a wide integer", b"\x18\x01")):
            st = make(v); check("-06 The Checkpoint: %s, %s is not a reason to refuse" % (where, word), out(st) == "verified", out(st))
    # the CBOR that consistency_proof carries: cp2 of cll-03 with one more bignum beside it is not the proof's shape, so the rule is
    # shown on the reader's own decoder with the call form06 makes
    for word, b, ok in (("2(h'01')", E([TagV(2, b"\x01")]), False), ("2^64", E([TagV(2, neg)]), True)):
        try: oc.whole(b, {}); got = True
        except oc.Mal: got = False
        check("-06 The Checkpoint: inside consistency_proof, %s is %s" % (word, "read" if ok else "refused"), got == ok)
    for word, kw in (("iss and sub", {"iss": ""}), ("iss", {"iss": "", "sub": "a"}), ("sub", {"iss": "a", "sub": ""})):
        g, why = oc.outcome(statement(**kw), None)
        check("-06 check 1: empty %s is malformed, for that reason" % word, g == "malformed" and "empty" in why, why)
        check("-06 check 1: empty %s, sig03_check answers claims-missing" % word, s3case(**kw) == "claims-missing", s3case(**kw))
    st = statement(iss=" ")
    check("control: iss and sub of one space verify", out(st) == "verified" and s3case(iss=" ") == "valid", out(st))
    for s in ("2026-12-28T00:00:00Z", "2026-12-28T00:00:00.123456789+09:00", "0000-01-01T00:00:00Z", "9999-12-31T23:59:59Z", "2024-02-29T00:00:00Z"):
        g, a = out(statement(claims={"issued_at": s})), s3case({"issued_at": s})
        check("-06 The Checkpoint: issued_at %s is read" % s, (g, a) == ("verified", "valid"), "%s, %s" % (g, a))
    for word, s in (("a lower-case t", "2026-12-28t00:00:00Z"), ("a lower-case z", "2026-12-28T00:00:00z"), ("a space for T", "2026-12-28 00:00:00Z"),
                    ("a leap second", "2016-12-31T23:59:60Z"), ("no offset", "2026-12-28T00:00:00"), ("a UTC year below 0000", "0000-01-01T00:00:00+00:01"),
                    ("a UTC year above 9999", "9999-12-31T23:59:59-00:01"), ("29 February of 2026", "2026-02-29T00:00:00Z"), ("a newline after it", "2026-12-28T00:00:00Z\n"),
                    ("digits of another script", "\uff12\uff10\uff12\uff16-12-28T00:00:00Z"), ("an empty fraction", "2026-12-28T00:00:00.Z"), ("an integer", 1798416000)):
        g, a = out(statement(claims={"issued_at": s})), s3case({"issued_at": s})
        check("-06 The Checkpoint: issued_at with %s is malformed" % word if isinstance(s, str) else "-06 check 2: issued_at as an integer is malformed",
              (g, a) == ("malformed", "claims-invalid"), "%s, %s" % (g, a))

set_runs(); forgery(); iss_sub(); limits(); forms(); v1_holes(); encoding_rules()
print("tests passed: %d of %d" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
