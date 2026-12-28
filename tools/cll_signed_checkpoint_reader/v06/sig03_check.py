#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-28 (v06; v1 of 2026-12-11 is ../sig03_check.py, unchanged). A reader of
cll-03-signature-vectors written from the text of draft-mih-scitt-checkpointed-local-log-06, sections "Signature Algorithms
and Key Identifiers" and "Checking a Checkpoint", and from RFC 9052 (COSE_Sign1), RFC 8949 section 4.2.1 (deterministic
CBOR), RFC 9679 (COSE Key Thumbprint), RFC 9964 (ML-DSA in COSE) and draft-ietf-scitt-receipts-mmr-profile-01 (mmr06.py).
It imports nothing from the checkpointed-local-log repository and runs none of its code.
Changes from v1:
  - Ed25519 (-19 and -8) is verified by the strict rule of -06 ("Ed25519 verification"), ed_check.verify(..., True), and no
    longer by OpenSSL, which accepts a small-order public key and so a signature anyone can make without a private key.
  - After the five signature rules, checks 1, 2, 4 and 8 of "Checking a Checkpoint": CWT_Claims with non-empty text iss and
    sub (claims-missing), issued_at in the form of "The Checkpoint" (claims-invalid), a deterministically encoded payload (payload-not-deterministic), commitment lengths of N bytes per peak,
    N = 32, or 48 under the CNSA 2.0 profile (commitment-length), and the consistency proof; codes of our own for checks 2, 3 and 6 to 8 (claims-invalid,
    sizes-invalid, consistency-proof) that no case of the set expects.
  - A payload that is not deterministic no longer stops main().
ML-DSA is verified twice, by dilithium-py (pure Python) and by OpenSSL through pyca/cryptography.

    python3 -I sig03_check.py <path to cll-03-signature-vectors/vectors.json>
"""
import hashlib, json, re, sys
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric import mldsa
from dilithium_py.ml_dsa import ML_DSA_44, ML_DSA_65, ML_DSA_87
import importlib.util, os
_here = os.path.dirname(os.path.abspath(__file__))
def _load(n):
    sp = importlib.util.spec_from_file_location(n, os.path.join(_here, n + ".py")); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
ed = _load("ed_check"); mmr = _load("mmr06")

# ---- CBOR (only what these vectors need): uint, nint, bstr, tstr, array, map, tag
def dec(b, i=0):
    ib = b[i]; mt, ai = ib >> 5, ib & 31; i += 1
    if ai < 24: n = ai
    elif ai in (24, 25, 26, 27):
        ln = 1 << (ai - 24); n = int.from_bytes(b[i:i + ln], "big"); i += ln
        if n < (24, 256, 65536, 1 << 32)[ai - 24]: raise ValueError("an integer argument is not in its shortest form")
    else: raise ValueError("indefinite length or reserved")
    if mt == 0: return n, i
    if mt == 1: return -1 - n, i
    if mt == 2: return bytes(b[i:i + n]), i + n
    if mt == 3: return b[i:i + n].decode("utf-8"), i + n
    if mt == 4:
        out = []
        for _ in range(n): v, i = dec(b, i); out.append(v)
        return out, i
    if mt == 5:
        out = {}; last = None
        for _ in range(n):
            k0 = i; k, i = dec(b, i); kb = bytes(b[k0:i])
            if last is not None and not last < kb: raise ValueError("map keys are not in bytewise order")
            last = kb; v, i = dec(b, i); out[k] = v
        return out, i
    if mt == 6: v, i = dec(b, i); return ("tag", n, v), i
    raise ValueError("major type 7 is not used here")

def head(mt, n):
    if n < 24: return bytes([mt << 5 | n])
    for ai, ln in ((24, 1), (25, 2), (26, 4), (27, 8)):
        if n < 1 << (8 * ln): return bytes([mt << 5 | ai]) + n.to_bytes(ln, "big")

def enc(v):
    if isinstance(v, bool): raise ValueError
    if isinstance(v, int): return head(0, v) if v >= 0 else head(1, -1 - v)
    if isinstance(v, bytes): return head(2, len(v)) + v
    if isinstance(v, str): e = v.encode("utf-8"); return head(3, len(e)) + e
    if isinstance(v, list): return head(4, len(v)) + b"".join(enc(x) for x in v)
    if isinstance(v, dict):
        items = sorted((enc(k), enc(x)) for k, x in v.items()); return head(5, len(items)) + b"".join(k + x for k, x in items)
    raise ValueError(type(v))

# ---- the section's table and rules
TABLE = {-19: ("OKP", 64), -8: ("OKP", 64), -49: ("AKP", 3309), -50: ("AKP", 4627)}
PUB_LEN = {-49: 1952, -50: 2592}                     # RFC 9964 section 5 (FIPS 204 public key sizes)
ACCEPT = {"default": {-19, -8, -49, -50}, "cnsa2": {-50}}
ML = {-48: (ML_DSA_44, mldsa.MLDSA44PublicKey), -49: (ML_DSA_65, mldsa.MLDSA65PublicKey), -50: (ML_DSA_87, mldsa.MLDSA87PublicKey)}

def akp_thumbprint(alg, pub, profile):
    data = enc({1: 7, 3: alg, -1: pub})                # RFC 9964 section 6: kty, alg, pub; RFC 9679: deterministic CBOR of those
    return (hashlib.sha384 if profile == "cnsa2" else hashlib.sha256)(data).digest(), data

def key_id(key, profile):
    if key["kty"] == 1: return bytes.fromhex(key["pub"])   # the vectors name the OKP public key "pub" (COSE calls it x, label -2)
    return akp_thumbprint(key["alg"], bytes.fromhex(key["pub"]), profile)[0]

def verify(case, payloads):
    """the first rule broken, in the order of the section, or 'valid'; plus notes on anything else seen"""
    notes = []
    cose = bytes.fromhex(case["cose_hex"]); top, end = dec(cose)
    if end != len(cose) or not (isinstance(top, tuple) and top[1] == 18): return "not a tagged COSE_Sign1", notes
    prot_b, unprot, payload, sig = top[2]
    prot, pe = dec(prot_b)
    if pe != len(prot_b): notes.append("bytes after the protected header map")
    if unprot != {}: notes.append("unprotected header is not empty")
    if set(prot) != {1, 4, 15}: notes.append("protected header members: %s" % sorted(prot))
    if payload != bytes.fromhex(payloads[case["payload"]]): notes.append("payload is not the named payload")
    alg, kid, key, profile = prot[1], prot[4], case["key"], case["profile"]
    if alg not in ACCEPT[profile]: return "alg-not-accepted", notes
    kind, siglen = TABLE[alg]
    if kind == "OKP":
        fits = key.get("kty") == 1 and key.get("crv") == 6 and len(bytes.fromhex(key.get("pub", ""))) == 32
    else:
        fits = key.get("kty") == 7 and key.get("alg") == alg and len(bytes.fromhex(key.get("pub", ""))) == PUB_LEN[alg]
    if not fits: return "alg-key-mismatch", notes
    if kid != key_id(key, profile): return "kid-mismatch", notes
    if len(sig) != siglen: return "signature-length", notes
    tbs = enc(["Signature1", prot_b, b"", payload])    # RFC 9052 section 4.4, external_aad empty
    if kind == "OKP":
        ok = ed.verify(bytes.fromhex(key["pub"]), tbs, sig, True)   # -06 "Ed25519 verification", strict
    else:
        pub = bytes.fromhex(key["pub"])
        a = ML[alg][0].verify(pub, tbs, sig, ctx=b"")
        try: ML[alg][1].from_public_bytes(pub).verify(sig, tbs); b = True
        except InvalidSignature: b = False
        if a != b: notes.append("the two ML-DSA implementations disagree: dilithium-py %s, OpenSSL %s" % (a, b))
        ok = a and b
    if not ok: return "signature-invalid", notes
    return checkpoint_checks(prot, payload, profile, notes), notes

DT = re.compile(r"^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)$", re.ASCII)   # without re.ASCII \d takes the digits of every script
def issued_at(s):
    """-06, The Checkpoint: a date-time of RFC 3339 5.6 with upper-case T and Z, seconds 00 to 59, a UTC year 0000 to 9999"""
    if not isinstance(s, str): raise ValueError("issued_at type")
    m = DT.match(s)
    if not m or s != m.group(0): raise ValueError("issued_at form")
    y, mo, d, h, mi, se = (int(m.group(k)) for k in range(1, 7))
    dim = [31, 29 if (y % 4 == 0 and (y % 100 or y % 400 == 0)) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if not (1 <= mo <= 12 and 1 <= d <= dim[mo - 1] and h <= 23 and mi <= 59 and se <= 59): raise ValueError("issued_at value")
    off = 0
    if m.group(8) != "Z":
        oh, om = int(m.group(8)[1:3]), int(m.group(8)[4:6])
        if oh > 23 or om > 59: raise ValueError("issued_at offset")
        off = (oh * 60 + om) * (1 if m.group(8)[0] == "+" else -1)
    days = d + sum(dim[:mo - 1]); minutes = h * 60 + mi - off
    if y == 0 and days == 1 and minutes < 0: raise ValueError("UTC year below 0000")
    if y == 9999 and mo == 12 and d == 31 and minutes >= 24 * 60: raise ValueError("UTC year above 9999")

def checkpoint_checks(prot, payload, profile, notes):
    """checks 1, 2, 4 and 8 of -06 "Checking a Checkpoint", after the signature rules; the first broken, or 'valid'"""
    cwt = prot.get(15)
    if not (isinstance(cwt, dict) and isinstance(cwt.get(1), str) and isinstance(cwt.get(2), str)): return "claims-missing"
    if not cwt[1] or not cwt[2]: notes.append("check 1: iss or sub is empty"); return "claims-missing"
    try:
        cl, e = dec(payload)
        if e != len(payload) or enc(cl) != payload: raise ValueError("does not re-encode to the same bytes")
    except (ValueError, IndexError, UnicodeDecodeError) as x:
        notes.append("payload: %s" % x); return "payload-not-deterministic"
    N, H = (48, mmr.SHA384) if profile == "cnsa2" else (32, mmr.SHA256)
    isu = lambda x: isinstance(x, int) and not isinstance(x, bool) and x >= 0
    ls, ps, c, pc = cl.get("log_size"), cl.get("prev_size"), cl.get("commitment"), cl.get("prev_commitment")
    if not (isinstance(cl, dict) and cl.get("kind") == "cll-checkpoint" and isu(ls) and isu(ps) and isinstance(c, bytes) and isinstance(pc, bytes)):
        notes.append("check 2: claims"); return "claims-invalid"
    try: issued_at(cl.get("issued_at"))
    except ValueError as x: notes.append("check 2: %s" % x); return "claims-invalid"
    if not (mmr.complete(ls) and mmr.complete(ps) and ps <= ls): notes.append("check 3"); return "sizes-invalid"
    if len(c) != N * mmr.peak_count(ls) or len(pc) != N * mmr.peak_count(ps): return "commitment-length"
    if 0 < ps < ls:
        cp = cl.get("consistency_proof")
        try:
            if not isinstance(cp, bytes): raise mmr.Bad("consistency_proof is not a byte string")
            pv, e = dec(cp)
            if e != len(cp): raise mmr.Bad("bytes after the proof")
            mmr.check8(H, N, ps, ls, pc, c, pv)
        except (mmr.Bad, ValueError, IndexError) as x:
            notes.append("check 8: %s" % x); return "consistency-proof"
    elif "consistency_proof" in cl:
        notes.append("check 6 or 7: consistency_proof present"); return "consistency-proof"
    return "valid"

def main(path):
    raw = open(path, "rb").read(); v = json.loads(raw)
    print("vectors.json sha256", hashlib.sha256(raw).hexdigest(), "| draft", v["draft"], "| section", v["section"])
    payloads = {p["id"]: p["payload_hex"] for p in v["payloads"]}
    for p in v["payloads"]:
        b = bytes.fromhex(p["payload_hex"])
        try:
            claims, e = dec(b); det = e == len(b) and enc(claims) == b
            print(" payload %s: kind %s, log_size %s, prev_size %s, consistency_proof %s, re-encodes to the same bytes %s" % (
                p["id"], claims["kind"], claims["log_size"], claims["prev_size"], "present" if "consistency_proof" in claims else "absent", det))
        except ValueError as x:
            print(" payload %s: not deterministic CBOR (%s)" % (p["id"], x))
    agree = 0; fields = 0
    for c in v["cases"]:
        got, notes = verify(c, payloads)
        # the vector's own stated fields, recomputed
        top, _ = dec(bytes.fromhex(c["cose_hex"])); prot_b, _, _, sig = top[2]; prot, _ = dec(prot_b)
        f = [prot_b.hex() == c["protected_hex"], len(sig) == c["signature_length"], prot[1] == c["alg"], prot[4].hex() == c["kid"]]
        if "cose_key" in c and c["key"].get("kty") == 7:
            f.append(akp_thumbprint(c["key"]["alg"], bytes.fromhex(c["key"]["pub"]), c["profile"])[1].hex() == c["cose_key"])
        fields += all(f); agree += got == c["expect"]
        print(" %-38s %-8s alg %4d sig %4d  ours %-18s expect %-18s %s%s%s" % (c["id"], c["profile"], prot[1], len(sig), got, c["expect"],
              "same" if got == c["expect"] else "DIFFERENT", "" if all(f) else "  stated fields differ: %s" % f, ("  notes: " + "; ".join(notes)) if notes else ""))
    print("conclusions the same as expect: %d of %d | stated fields recomputed the same: %d of %d" % (agree, len(v["cases"]), fields, len(v["cases"])))
    # RFC 9964 appendix A.2: the kid of the all-zero-seed keys, with keys made here by two implementations
    for r in v["rfc9964_kids"]:
        seed = bytes.fromhex(r["seed"]); cls = {-48: mldsa.MLDSA44PrivateKey, -49: mldsa.MLDSA65PrivateKey, -50: mldsa.MLDSA87PrivateKey}[r["alg"]]
        pub_a = cls.from_seed_bytes(seed).public_key().public_bytes_raw()
        pub_b = ML[r["alg"]][0].key_derive(seed)[0]
        kid = akp_thumbprint(r["alg"], pub_a, "default")[0].hex()
        print(" RFC 9964 A.2 alg %d: kid from a key made here %s | two key generations agree: %s" % (r["alg"], "same as the vector" if kid == r["kid"] else "DIFFERENT " + kid, pub_a == pub_b))
    return 0 if agree == len(v["cases"]) else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
