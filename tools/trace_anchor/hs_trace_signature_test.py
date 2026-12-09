"""Offline checks of this project's TRACE signature reader: python3 -I tools/trace_anchor/hs_trace_signature_test.py

No network. Ed25519 against RFC 8032's own test vectors (section 7.1, tests 1 to 3) and each changed one way at a time;
RFC 8785 against the examples of its own text and against the rules TRACE v0.2 section 3.2.2 adds; base64url's canonical
form; the TRACE registry's four producer_signature cases (the copy the board pins in
tools/tsunagi/expected/trace-registry-verifier-v1/), with inputs changed one way at a time; and TRACE's four
canonicalization vectors (the copy the board pins in tools/tsunagi/expected/trace-canonicalization-v1/): each record
verifies, and does not over the bytes of each ad-hoc json.dumps form it names. Where the rfc8785 and
cryptography packages are installed (the board's jobs install both), it also compares JCS bytes with rfc8785 on random
objects and Ed25519 verdicts with cryptography on random keys; without them those two checks say they were skipped.
"""
import base64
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


s = _load("hs_trace_signature", os.path.join(HERE, "hs_trace_signature.py"))
tc = _load("tsunagi_trace_corpus", os.path.join(HERE, "..", "tsunagi", "trace_corpus.py"))


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def refused(f, *a):
    try:
        f(*a)
        return False
    except s.Refused:
        return True


# RFC 8032 section 7.1, TEST 1 to TEST 3: (public key, message, signature), as the RFC prints them
RFC8032 = (
    ("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
     "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"),
    ("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
     "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"),
    ("fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82",
     "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"),
)


def main():
    vectors = [(bytes.fromhex(a), bytes.fromhex(m), bytes.fromhex(g)) for a, m, g in RFC8032]
    check("Ed25519: RFC 8032's tests 1 to 3 verify", all(s.ed25519_verify(a, m, g) for a, m, g in vectors))
    bad = True
    for a, m, g in vectors:
        bad = bad and not s.ed25519_verify(a, m + b"\x00", g)
        bad = bad and not s.ed25519_verify(a, m, g[:-1] + bytes([g[-1] ^ 1]))
        bad = bad and not s.ed25519_verify(a, m, bytes([g[0] ^ 1]) + g[1:])
        bad = bad and not s.ed25519_verify(bytes([a[0] ^ 1]) + a[1:], m, g)
        big = (int.from_bytes(g[32:], "little") + s.L).to_bytes(32, "little")
        bad = bad and not s.ed25519_verify(a, m, g[:32] + big)   # S + L: the same point, refused since S must be below L
        bad = bad and not s.ed25519_verify(a[:31], m, g) and not s.ed25519_verify(a, m, g[:63])
    check("Ed25519: each changed one way is refused: the message, the signature's last or first byte, the key, S plus "
          "the group order, a short key or signature", bad)

    # RFC 8785
    j = lambda v: s.jcs_bytes(v).decode("utf-8")  # noqa: E731
    check("JCS: members sorted by UTF-16 code units, so U+1F600 (a surrogate pair) sorts before U+E000",
          j({"": 1, "\U0001f600": 2, "a": 3}) == '{"a":3,"\U0001f600":2,"":1}')
    check("JCS: strings as UTF-8 with only the escapes RFC 8259 requires, controls as lowercase \\u00xx",
          j({"a": "\"\\/\b\f\n\r\t\x00\x1f\x7fé "}) == '{"a":"\\"\\\\/\\b\\f\\n\\r\\t\\u0000\\u001f\x7fé "}'
          and s.jcs_bytes({"t": "café"}) == b'{"t":"caf\xc3\xa9"}')
    check("JCS: true, false, null, nesting, no whitespace, integers as written, an integral float as its integer",
          j({"b": [True, False, None, {}, []], "n": [0, -1, 9007199254740991, 1785000000.0]})
          == '{"b":[true,false,null,{},[]],"n":[0,-1,9007199254740991,1785000000]}')
    check("JCS under TRACE v0.2 section 3.2.2: refused: an integer past 2^53-1, a fraction, NaN, an unpaired surrogate in "
          "a string or a key, a value with no JSON form",
          refused(s.jcs_bytes, {"a": 9007199254740992}) and refused(s.jcs_bytes, {"a": -9007199254740992})
          and refused(s.jcs_bytes, {"a": 1.5}) and refused(s.jcs_bytes, {"a": float("nan")})
          and refused(s.jcs_bytes, {"a": "\ud800"}) and refused(s.jcs_bytes, {"\udc00": 1}) and refused(s.jcs_bytes, {"a": {1}}))

    # base64url
    raw = bytes(range(64))
    enc = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    check("base64url: the canonical unpadded form is read; padding, the standard alphabet, a non-zero unused bit, a wrong "
          "length are refused",
          s.b64url_decode(enc, 64, "x") == raw and refused(s.b64url_decode, enc + "==", 64, "x")
          and refused(s.b64url_decode, base64.b64encode(bytes([0xfb] * 64)).decode().rstrip("="), 64, "x")
          and refused(s.b64url_decode, enc[:-1] + chr(ord(enc[-1]) + 1), 64, "x") and refused(s.b64url_decode, enc[:-4], 64, "x")
          and refused(s.b64url_decode, None, 64, "x"))

    # the TRACE registry's producer_signature cases
    cases, batch = tc.load("trace-registry-verifier-v1/producer_signature")
    got = {c["id"]: s.registry_producer_signature(c["input"]) for c in batch["cases"]}
    check("the TRACE registry's 4 producer_signature cases: every answer as the registry expects (1 accepted, 3 refused)",
          all(got[k][0] is want for k, want in cases.items()) and list(cases.values()).count(True) == 1)
    good = [c["input"] for c in batch["cases"] if cases[c["id"]]][0]
    rp = s.registry_producer_signature

    def changed(**kw):
        d = dict(good)
        d.update(kw)
        return rp(d)[0]

    key = good["registered_keys"][0]
    claim = good["claim"]
    check("refused when changed one way: another producer selected, the claim naming another producer, a second key for "
          "the producer, no key, a key that is not Ed25519, a padded or short signature, a changed member, an added member",
          rp(good)[0] is True and not changed(producer_id="other/1.0.0")
          and not changed(claim=dict(claim, producer="other/1.0.0"))
          and not changed(registered_keys=[key, dict(key)]) and not changed(registered_keys=[])
          and not changed(registered_keys=[dict(key, key_type="ES256")])
          and not changed(registered_keys=[dict(key, public_key_jwk=dict(key["public_key_jwk"], crv="X25519"))])
          and not changed(claim=dict(claim, signature=claim["signature"] + "=="))
          and not changed(claim=dict(claim, signature=claim["signature"][:-4]))
          and not changed(claim=dict(claim, text="cafe")) and not changed(claim=dict(claim, extra=1)))
    check("a key registered for another producer beside the selected one does not matter, and member order does not",
          changed(registered_keys=[dict(key, producer_id="other/1.0.0"), key]) is True
          and changed(claim=dict(reversed(list(claim.items())))) is True)
    check("refusal is (False, why) and acceptance (True, why), never another value",
          all(isinstance(g, tuple) and type(g[0]) is bool and isinstance(g[1], str) and g[1] for g in got.values())
          and rp(None)[0] is False and rp({"claim": [], "producer_id": "x", "registered_keys": []})[0] is False)

    # TRACE's canonicalization vectors: each record verifies over its JCS bytes, and not over the bytes of the ad-hoc
    # forms it names (TRACE's conformance/tests/test_canonicalization_boundary.py, AD_HOC, written out the same way)
    ad_hoc = {
        "sort_keys_default": lambda d: json.dumps(d, sort_keys=True).encode(),
        "sort_keys_compact": lambda d: json.dumps(d, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode(),
        "sort_keys_compact_utf8": lambda d: json.dumps(d, sort_keys=True, separators=(",", ":"),
                                                       ensure_ascii=False).encode("utf-8"),
    }
    ccases, cbatch = tc.load("trace-canonicalization-v1")
    cvec = {f: tc.read_canon(f) for f in tc.CANON_FILES}
    rs = s.record_signature
    check("TRACE's 4 canonicalization records: each embedded signature verifies under its cnf.jwk, as TRACE expects",
          all(rs(v["record"])[0] is True for v in cbatch["vectors"]) and set(ccases.values()) == {"pass"})

    def raw_verifies(rec, body):
        return s.ed25519_verify(s.b64url_decode(rec["cnf"]["jwk"]["x"], 32, "x"), body,
                                s.b64url_decode(rec["signature"], 64, "sig"))
    boundary = []
    for f, v in sorted(cvec.items()):
        rec = v["record"]
        body = {k: x for k, x in rec.items() if k != "signature"}
        boundary.append(raw_verifies(rec, s.jcs_bytes(body))
                        and all(ad_hoc[n](body) != s.jcs_bytes(body) and not raw_verifies(rec, ad_hoc[n](body))
                                for n in v["diverges_under"]))
    check("and each is a boundary: the bytes of every ad-hoc form it names differ from its JCS bytes and do not verify "
          "(2 vectors name 2 forms, 2 name all 3)",
          all(boundary) and len(boundary) == 4
          and sorted(len(v["diverges_under"]) for v in cvec.values()) == [2, 2, 3, 3])
    check("the forms a vector does not name give its JCS bytes: sort_keys_compact_utf8 on the two that do not name it",
          all(ad_hoc["sort_keys_compact_utf8"]({k: x for k, x in v["record"].items() if k != "signature"})
              == s.jcs_bytes({k: x for k, x in v["record"].items() if k != "signature"})
              for v in cvec.values() if "sort_keys_compact_utf8" not in v["diverges_under"]))
    rec = cbatch["vectors"][0]["record"]
    jwk = rec["cnf"]["jwk"]
    other_x = base64.urlsafe_b64encode(bytes.fromhex(RFC8032[0][0])).decode().rstrip("=")
    check("a record is refused when changed one way: a value, a member added, the signature's first character, another "
          "key (RFC 8032's test 1)",
          not rs(dict(rec, data_class=rec["data_class"] + "x"))[0] and not rs(dict(rec, extra=1))[0]
          and not rs(dict(rec, signature=("B" if rec["signature"][0] != "B" else "C") + rec["signature"][1:]))[0]
          and not rs(dict(rec, cnf={"jwk": dict(jwk, x=other_x)}))[0] and other_x != jwk["x"])
    check("... and the key's crv, a private d beside the key, no cnf and no signature are refused with a reason",
          not rs(dict(rec, cnf={"jwk": dict(jwk, crv="X25519")}))[0]
          and "private" in rs(dict(rec, cnf={"jwk": dict(jwk, d=jwk["x"])}))[1]
          and not rs({k: x for k, x in rec.items() if k != "cnf"})[0]
          and not rs({k: x for k, x in rec.items() if k != "signature"})[0]
          and rs(None) == (False, "the record is not a JSON object"))
    check("member order does not matter", rs(dict(reversed(list(rec.items()))))[0] is True)

    # against the reference libraries, where installed
    try:
        import rfc8785
    except ImportError:
        rfc8785 = None
    if rfc8785 is None:
        check("JCS against rfc8785 on random objects: skipped, rfc8785 is not installed", True)
    else:
        rnd = random.Random(20261209)
        pool = [chr(c) for c in list(range(0, 0x80)) + [0xe9, 0x3042, 0xd7ff, 0xe000, 0xfffd, 0xff61, 0x10000, 0x1f600, 0x10ffff]]

        def rs():
            return "".join(rnd.choice(pool) for _ in range(rnd.randint(0, 6)))

        def rv(d):
            t = rnd.randint(0, 6 if d < 3 else 4)
            if t == 0:
                return rnd.randint(-9007199254740991, 9007199254740991)
            if t in (1, 4):
                return rs()
            if t == 2:
                return rnd.choice([True, False, None])
            if t == 3:
                return rnd.randint(-5, 5)
            if t == 5:
                return [rv(d + 1) for _ in range(rnd.randint(0, 3))]
            return {rs(): rv(d + 1) for _ in range(rnd.randint(0, 3))}

        objs = [{rs(): rv(0) for _ in range(rnd.randint(0, 4))} for _ in range(1000)]
        check("JCS: the same bytes as rfc8785 on 1000 random objects inside the profile",
              all(s.jcs_bytes(o) == rfc8785.dumps(o) for o in objs))
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    except ImportError:
        Ed25519PrivateKey = None
    if Ed25519PrivateKey is None:
        check("Ed25519 against cryptography on random keys: skipped, cryptography is not installed", True)
    else:
        rnd = random.Random(8032)
        agree = True
        for _ in range(100):
            sk = Ed25519PrivateKey.generate()
            pk = sk.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
            msg = bytes(rnd.randrange(256) for _ in range(rnd.randint(0, 100)))
            sig = sk.sign(msg)
            agree = agree and s.ed25519_verify(pk, msg, sig) and not s.ed25519_verify(pk, msg + b"!", sig)
        check("Ed25519: the same verdicts as cryptography on 100 random keys, each signature and a changed message", agree)

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("HS_TRACE_SIGNATURE_SELFTEST ok" if not FAILS else "HS_TRACE_SIGNATURE_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
