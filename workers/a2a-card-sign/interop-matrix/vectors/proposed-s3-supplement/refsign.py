#!/usr/bin/env python3
"""Reference signer for the a2a-card-sign-v01 corpus: ES256 over RFC 8785 bytes,
deterministic k per RFC 6979 (HMAC-SHA256). Pure Python: P-256 arithmetic only.

Self-test before use: `python3 refsign.py --selftest <vector.json>` must reproduce
the vector's published signature byte for byte.
"""
import base64
import hashlib
import hmac
import json
import subprocess
import sys

P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
A = P - 3
B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
GX = 0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296
GY = 0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5
PHRASE = "HORIZON SHIELD A2A card-signing interop test key v1 (public, test vectors only)"
KID = "hs-interop-test-v1"
JKU = "https://example.com/a2a-card-sign-v01/testkey_jwks.json"
import os
JCS_BIN = os.environ.get("JCS_BIN", "jcsc")  # gowebpki/jcs built as a stdin->stdout filter


def inv(a, m=P):
    return pow(a, m - 2, m)


def add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    (x1, y1), (x2, y2) = p1, p2
    if x1 == x2 and (y1 + y2) % P == 0:
        return None
    if p1 == p2:
        lam = (3 * x1 * x1 + A) * inv(2 * y1) % P
    else:
        lam = (y2 - y1) * inv(x2 - x1) % P
    x3 = (lam * lam - x1 - x2) % P
    return (x3, (lam * (x1 - x3) - y1) % P)


def mul(k, pt=(GX, GY)):
    out = None
    while k:
        if k & 1:
            out = add(out, pt)
        pt = add(pt, pt)
        k >>= 1
    return out


def private_key():
    d = int.from_bytes(hashlib.sha256(PHRASE.encode()).digest(), "big") % (N - 1) + 1
    return d


def public_jwk():
    x, y = mul(private_key())
    b64 = lambda i: base64.urlsafe_b64encode(i.to_bytes(32, "big")).rstrip(b"=").decode()
    return {"kty": "EC", "crv": "P-256", "x": b64(x), "y": b64(y), "kid": KID, "alg": "ES256", "use": "sig"}


def rfc6979_k(d, digest):
    """RFC 6979 section 3.2 with HMAC-SHA256, qlen = 256, hlen = 256."""
    x = d.to_bytes(32, "big")
    h1 = digest
    v = b"\x01" * 32
    k = b"\x00" * 32
    k = hmac.new(k, v + b"\x00" + x + h1, hashlib.sha256).digest()
    v = hmac.new(k, v, hashlib.sha256).digest()
    k = hmac.new(k, v + b"\x01" + x + h1, hashlib.sha256).digest()
    v = hmac.new(k, v, hashlib.sha256).digest()
    while True:
        v = hmac.new(k, v, hashlib.sha256).digest()
        cand = int.from_bytes(v, "big")
        if 1 <= cand < N:
            yield cand
        k = hmac.new(k, v + b"\x00", hashlib.sha256).digest()
        v = hmac.new(k, v, hashlib.sha256).digest()


def sign(payload: bytes, protected: str = None):
    """ES256 (r||s, 32+32 bytes, base64url no padding) over the JWS signing input
    `protected || '.' || b64url(payload)`, deterministic k per RFC 6979."""
    d = private_key()
    protected = protected or protected_header()
    signing_input = (protected + "." + base64.urlsafe_b64encode(payload).rstrip(b"=").decode()).encode()
    digest = hashlib.sha256(signing_input).digest()
    z = int.from_bytes(digest, "big")
    for k in rfc6979_k(d, digest):
        r = mul(k)[0] % N
        if r == 0:
            continue
        s = (inv(k, N) * (z + r * d)) % N
        if s == 0:
            continue
        return base64.urlsafe_b64encode(r.to_bytes(32, "big") + s.to_bytes(32, "big")).rstrip(b"=").decode()


def verify(payload: bytes, sig_b64: str, jwk=None, protected: str = None) -> bool:
    protected = protected or protected_header()
    jwk = jwk or public_jwk()
    x = int.from_bytes(base64.urlsafe_b64decode(jwk["x"] + "=="), "big")
    y = int.from_bytes(base64.urlsafe_b64decode(jwk["y"] + "=="), "big")
    raw = base64.urlsafe_b64decode(sig_b64 + "=" * (-len(sig_b64) % 4))
    r, s = int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
    if not (1 <= r < N and 1 <= s < N):
        return False
    signing_input = (protected + "." + base64.urlsafe_b64encode(payload).rstrip(b"=").decode()).encode()
    z = int.from_bytes(hashlib.sha256(signing_input).digest(), "big")
    w = inv(s, N)
    pt = add(mul(z * w % N), mul(r * w % N, (x, y)))
    return pt is not None and pt[0] % N == r


def protected_header() -> str:
    hdr = {"alg": "ES256", "jku": JKU, "kid": KID, "typ": "JOSE"}
    return base64.urlsafe_b64encode(json.dumps(hdr, separators=(",", ":"), sort_keys=True).encode()).rstrip(b"=").decode()


def jcs(obj) -> bytes:
    """RFC 8785 via the gowebpki/jcs oracle (v1.0.1), the corpus' own listed implementation."""
    raw = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode()
    out = subprocess.run([JCS_BIN], input=raw, capture_output=True, check=True)
    return out.stdout


def sign_card(card: dict, signed_form: dict) -> dict:
    """Return the signature object over JCS(signed_form). `card` is not mutated."""
    payload = jcs(signed_form)
    return {"protected": protected_header(), "signature": sign(payload)}


def _selftest(path):
    d = json.load(open(path))
    served = d["served_card"]
    published = served["signatures"][0]
    form = {k: v for k, v in served.items() if k != "signatures"}
    payload = jcs(form)
    ok_bytes = payload.hex() == d["canonical_utf8_hex"]
    mine = sign(payload)
    ok_sig = mine == published["signature"]
    ok_hdr = protected_header() == published["protected"]
    print(f"{d['id']}: bytes match published={ok_bytes} signature match={ok_sig} header match={ok_hdr}")
    print(f"  my canonical {len(payload)}B, published {len(d['canonical_utf8_hex']) // 2}B")
    print(f"  my sig      {mine[:24]}...")
    print(f"  published   {published['signature'][:24]}...")
    print(f"  independent verify(my sig) = {verify(payload, mine)}  published verifies = {verify(payload, published['signature'])}")
    return ok_bytes and ok_sig and ok_hdr


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        ok = all(_selftest(p) for p in sys.argv[2:])
        sys.exit(0 if ok else 1)
    if len(sys.argv) > 1 and sys.argv[1] == "--jwk":
        print(json.dumps({"keys": [public_jwk()]}, indent=2))
        sys.exit(0)
    print(__doc__)
