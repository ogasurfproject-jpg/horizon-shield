#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-27 (v06; v1 of 2026-12-11 is ../ed_check.py, unchanged). checkpoint-conformance-vectors/
ed25519-vectors.json read by our own Ed25519 arithmetic (RFC 8032 section 5.1, written here; nothing imported from the
checkpointed-local-log repository, none of its code run).
draft-mih-scitt-checkpointed-local-log-06, "Ed25519 verification": for both -19 and -8 a verifier MUST reject a public key or
an R that is not a canonical encoding or is of small order, and an S that is not less than L, and MUST check the cofactorless
equation [S]B = R + [k]A. That is `strict` below, the rule every other v06 program calls (verify(..., True)).
Each case is decided three ways:
  strict : the rule of -06 above (and of the file's note)
  plain  : RFC 8032 section 5.1.7 as written and nothing more (decode A and R, S < L, cofactorless equation)
  openssl: Ed25519 of OpenSSL through pyca/cryptography, as v1 of sig03_check.py called it

    python3 -I ed_check.py <path to ed25519-vectors.json>
"""
import hashlib, json, sys
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric import ed25519

p = 2**255 - 19; L = 2**252 + 27742317777372353535851937790883648493
d = -121665 * pow(121666, p - 2, p) % p; I = pow(2, (p - 1) // 4, p)

def recover_x(y, sign):
    x2 = (y * y - 1) * pow(d * y * y + 1, p - 2, p) % p
    if x2 == 0: return None if sign else 0          # x = 0 with the sign bit set is not an encoding
    x = pow(x2, (p + 3) // 8, p)
    if (x * x - x2) % p: x = x * I % p
    if (x * x - x2) % p: return None                 # not on the curve
    return p - x if (x & 1) != sign else x

def decode(b, canonical):
    """a point, or None. Both ways refuse the two non-canonical encodings: y >= p, and x = 0 with the sign bit set
    (RFC 8032 5.1.3 refuses them as well, so `canonical` changes nothing here; small order is checked in verify)"""
    if len(b) != 32: return None
    n = int.from_bytes(b, "little"); y = n & ((1 << 255) - 1); sign = n >> 255
    if y >= p: return None
    x = recover_x(y, sign)
    return None if x is None else (x, y, 1, x * y % p)

def add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % p; B = (P[1] + P[0]) * (Q[1] + Q[0]) % p
    C = 2 * P[3] * Q[3] * d % p; D = 2 * P[2] * Q[2] % p
    E, F, G, H = B - A, D - C, D + C, B + A
    return (E * F % p, G * H % p, F * G % p, E * H % p)

def mul(s, P):
    Q = (0, 1, 1, 0)
    while s:
        if s & 1: Q = add(Q, P)
        P = add(P, P); s >>= 1
    return Q

def eq(P, Q): return (P[0] * Q[2] - Q[0] * P[2]) % p == 0 and (P[1] * Q[2] - Q[1] * P[2]) % p == 0
By = 4 * pow(5, p - 2, p) % p; B = (recover_x(By, 0), By, 1, recover_x(By, 0) * By % p)
def small(P): return eq(mul(8, P), (0, 1, 1, 0))

def verify(pk, msg, sig, strict):
    if len(pk) != 32 or len(sig) != 64: return False
    A = decode(pk, strict); R = decode(sig[:32], strict); S = int.from_bytes(sig[32:], "little")
    if A is None or R is None or S >= L: return False
    if strict and (small(A) or small(R)): return False
    k = int.from_bytes(hashlib.sha512(sig[:32] + pk + msg).digest(), "little") % L
    return eq(mul(S, B), add(R, mul(k, A)))

def openssl(pk, msg, sig):
    try: ed25519.Ed25519PublicKey.from_public_bytes(pk).verify(sig, msg); return True
    except (InvalidSignature, ValueError): return False

# CBOR, the same few lines as sig03_check.py
def dec(b, i=0):
    ib = b[i]; mt, ai = ib >> 5, ib & 31; i += 1
    if ai < 24: n = ai
    elif ai in (24, 25, 26, 27): ln = 1 << (ai - 24); n = int.from_bytes(b[i:i + ln], "big"); i += ln
    else: raise ValueError
    if mt == 0: return n, i
    if mt == 1: return -1 - n, i
    if mt == 2: return bytes(b[i:i + n]), i + n
    if mt == 3: return b[i:i + n].decode(), i + n
    if mt == 4:
        o = []
        for _ in range(n): v, i = dec(b, i); o.append(v)
        return o, i
    if mt == 5:
        o = {}
        for _ in range(n): k, i = dec(b, i); v, i = dec(b, i); o[k] = v
        return o, i
    if mt == 6: v, i = dec(b, i); return ("tag", n, v), i
    if mt == 7 and ai in (20, 21, 22): return (False, True, None)[ai - 20], i
    raise ValueError
def head(mt, n):
    if n < 24: return bytes([mt << 5 | n])
    for ai, ln in ((24, 1), (25, 2), (26, 4), (27, 8)):
        if n < 1 << (8 * ln): return bytes([mt << 5 | ai]) + n.to_bytes(ln, "big")
def bstr(b): return head(2, len(b)) + b
def tbs(prot_b, payload): return head(4, 4) + head(3, 10) + b"Signature1" + bstr(prot_b) + bstr(b"") + bstr(payload)

def main(path):
    raw = open(path, "rb").read(); v = json.loads(raw); print("ed25519-vectors.json sha256", hashlib.sha256(raw).hexdigest())
    n = {"strict": 0, "plain": 0, "openssl": 0}; rows = []
    for c in v["ed25519_cases"]:
        a = [bytes.fromhex(c[k]) for k in ("public_key_hex", "message_hex", "signature_hex")]
        r = {"strict": verify(*a, True), "plain": verify(*a, False), "openssl": openssl(*a)}
        for k in n: n[k] += r[k] == c["valid"]
        rows.append((c["name"], c["valid"], r))
    for name, valid, r in rows:
        if not all(x == valid for x in r.values()):
            print("  raw  %-46s vector %-5s strict %-5s plain %-5s openssl %-5s" % (name, valid, r["strict"], r["plain"], r["openssl"]))
    print("raw cases the same as the vector: strict %d, plain RFC 8032 %d, OpenSSL %d, of %d" % (n["strict"], n["plain"], n["openssl"], len(rows)))
    n = {"strict": 0, "plain": 0, "openssl": 0}
    for c in v["cose_cases"]:
        top, _ = dec(bytes.fromhex(c["cose_hex"])); prot_b, _, payload, sig = top[2]; prot, _ = dec(prot_b); kid = prot[4]; m = tbs(prot_b, payload)
        r = {"strict": verify(kid, m, sig, True), "plain": verify(kid, m, sig, False), "openssl": openssl(kid, m, sig)}
        for k in n: n[k] += r[k] == c["valid"]
        if not all(x == c["valid"] for x in r.values()):
            print("  cose %-46s vector %-5s strict %-5s plain %-5s openssl %-5s  alg %s" % (c["name"], c["valid"], r["strict"], r["plain"], r["openssl"], prot[1]))
    print("cose cases the same as the vector: strict %d, plain RFC 8032 %d, OpenSSL %d, of %d" % (n["strict"], n["plain"], n["openssl"], len(v["cose_cases"])))

if __name__ == "__main__": main(sys.argv[1])
