#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-28 (v06; v1 of 2026-12-12 is ../oc_check.py, unchanged). checkpoint-conformance-vectors/
outcome-vectors.json and encoding-vectors.json read by our own code.
Sources: draft-mih-scitt-checkpointed-local-log-06 (The Checkpoint, Signature Algorithms and Key Identifiers, Commitment
Encoding, Consistency Proof, Checking a Checkpoint, Checkpoint Registration), draft-ietf-scitt-receipts-mmr-profile-01
(mmr06.py), the rule table of the set's README where -06 says nothing, RFC 8949, RFC 9052, RFC 3339. Nothing imported from
the checkpointed-local-log repository, none of its code run (generate_outcome.py, reference_verifier.py and the four
libraries not read).
Changes from v1:
  - The claims are read in the form of -05 and -06: `commitment` the peaks concatenated, N = 32 bytes each (check 4), and
    `consistency_proof` a byte string holding the MMR profile's consistency-proof, checked by check 8 (mmr06.check8).
  - The form of -01 (a CBOR array of peaks in `commitment`, a map-shaped proof) is outside -06 ("A verifier that also reads
    the form of -01 does so outside this document, and MUST NOT report such a checkpoint as verified under it"). A statement
    that fails check 4 is read once more by v1's reading of that form; when that reading would say verified, the answer is
    `earlier-form`, never `verified`.
  - `iss` and `sub` are refused for no character and compared byte for byte (-06, Checkpoint Registration). v1 refused a
    leading U+FEFF.
  - The limits of -06, The Checkpoint, apply to each of the protected header, the payload and the unprotected header: at most
    16 levels of arrays, maps and tags (the outer tag 18 not counted) and at most 10,000 array elements and map entries in all,
    within 65,536 bytes. Within them a statement is not refused for its size, depth, count or for carrying a tag. Past them it
    is refused (-06: MAY reject).
  - A tag is read wherever a value may be anything (an unknown claim, an unknown header label, the unprotected header): its
    content is one level deeper. A known claim or header member that is tagged has the wrong type; `cadence` included,
    which -06 does not make a check of (the README: a known claim takes no tag).
  - The unprotected header is not covered by the signature: any well-formed value is read there (tags, simple values,
    undefined, integers past int64), under the map key rule and the limits.
  - A checkpoint is in definite lengths and preferred serialization all through, the unprotected header and the CBOR that
    `consistency_proof` carries included; an integer that major type 0 or 1 can carry is not a bignum, and a bignum has no
    leading zero byte. The rule does not reach inside any other byte string. `iss` and `sub` are not empty. (-06 as of
    2026-12-28.)
  - `claims-not-deterministic` (the set's README): the claims map is out of key order and that is the only fault, and the
    signature holds under a covering key. -06 requires deterministic CBOR, so it is never `verified`.
    python3 -I oc_check.py <path to outcome-vectors.json or encoding-vectors.json> [-v]
"""
import hashlib, json, os, re, struct, sys, importlib.util, collections
here = os.path.dirname(os.path.abspath(__file__))
def load(n):
    sp = importlib.util.spec_from_file_location(n, os.path.join(here, n + ".py")); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
ed = load("ed_check"); s3 = load("sig03_check"); mmr = load("mmr06")
from dilithium_py.ml_dsa import ML_DSA_65, ML_DSA_87

class Mal(Exception): pass
class Order(Mal): pass          # the only fault that claims-not-deterministic allows
I64MIN, I64MAX = -(1 << 63), (1 << 63) - 1
MAXBYTES, MAXDEPTH, MAXCOUNT = 65536, 16, 10000
class F:  # a float kept as a value
    def __init__(s, v): s.v = v
class Tag:
    def __init__(s, n, v): s.n, s.v = n, v
class Simple:
    def __init__(s, n): s.n = n

def head(b, i):
    if i >= len(b): raise Mal("truncated")
    ib = b[i]; mt, ai = ib >> 5, ib & 31; i += 1
    if ai < 24: return mt, ai, ai, i
    if ai <= 27:
        ln = 1 << (ai - 24)
        if i + ln > len(b): raise Mal("truncated")
        n = int.from_bytes(b[i:i + ln], "big")
        return mt, ai, n, i + ln
    raise Mal("indefinite length or reserved")

def short(ai, n):
    if ai >= 24 and n < (24, 256, 65536, 1 << 32)[ai - 24]: raise Mal("not shortest form")

def fl(b, i0, ai, n):
    """a float in its shortest form, or Mal"""
    if ai == 25:
        v = struct.unpack(">e", n.to_bytes(2, "big"))[0]
        if v != v and n != 0x7e00: raise Mal("NaN with a payload")
    elif ai == 26:
        v = struct.unpack(">f", n.to_bytes(4, "big"))[0]
        try:
            if v != v:
                raise Mal("NaN not in its shortest form or with a payload")
            elif struct.unpack(">e", struct.pack(">e", v))[0] == v: raise Mal("float fits fewer bytes")
        except (OverflowError, struct.error): pass
    else:
        v = struct.unpack(">d", n.to_bytes(8, "big"))[0]
        try:
            if v != v:
                raise Mal("NaN not in its shortest form or with a payload")
            elif struct.unpack(">f", struct.pack(">f", v))[0] == v: raise Mal("float fits fewer bytes")
        except (OverflowError, struct.error): pass
    return F(v)

def item(b, i, depth, P):
    """P: dict of rules for one part. depth: the level this item would open if it is an array, map or tag.
    returns (value, next)"""
    mt, ai, n, j = head(b, i)
    if mt in (4, 5, 6) and depth > MAXDEPTH: raise Mal("more than 16 levels of arrays, maps and tags")
    if mt == 7:
        if ai == 20: return False, j
        if ai == 21: return True, j
        if ai == 22: return None, j
        if ai in (25, 26, 27): return fl(b, i, ai, n), j
        if ai == 24 and n < 32: raise Mal("simple value below 32 in two bytes (not well-formed, RFC 8949 3.3)")
        if P.get("simple"): return Simple(n), j        # ai 0 to 19, 23 (undefined), or 32 to 255 after 0xf8
        raise Mal("simple value")
    short(ai, n)
    if mt == 0:
        if P.get("int64") and n > I64MAX: raise Mal("integer outside int64")
        return n, j
    if mt == 1:
        if P.get("int64") and -1 - n < I64MIN: raise Mal("integer outside int64")
        return -1 - n, j
    if mt in (2, 3):
        if j + n > len(b): raise Mal("truncated")
        s = bytes(b[j:j + n])
        if mt == 2: return s, j + n
        try: return s.decode("utf-8"), j + n
        except UnicodeDecodeError: raise Mal("not UTF-8")
    if mt == 4:
        P["seen"] = P.get("seen", 0) + n
        if P["seen"] > MAXCOUNT: raise Mal("more than 10,000 array elements and map entries")
        out = []
        for _ in range(n): v, j = item(b, j, depth + 1, P); out.append(v)
        return out, j
    if mt == 5:
        P["seen"] = P.get("seen", 0) + n
        if P["seen"] > MAXCOUNT: raise Mal("more than 10,000 array elements and map entries")
        out = {}; last = None
        for _ in range(n):
            k0 = j; k, j = item(b, j, depth + 1, P); kb = bytes(b[k0:j])
            if isinstance(k, bool) or not isinstance(k, (int, str)): raise Mal("map key type")
            if k in out: raise Mal("repeated key")
            if P.get("ordered") and last is not None and not last < kb:
                if P.get("order_ok"): P["unordered"] = True
                else: raise Order("keys out of order")
            last = kb; v, j = item(b, j, depth + 1, P); out[k] = v
        return out, j
    v, j = item(b, j, depth + 1, P)      # mt 6: a tag, its content one level deeper
    if n in (2, 3) and isinstance(v, bytes):                         # a bignum, RFC 8949 section 3.4.3
        if v[:1] == b"\x00": raise Mal("bignum with a leading zero byte")
        if len(v) <= 8: raise Mal("bignum that major type 0 or 1 can carry")
    return Tag(n, v), j

def whole(b, P):
    v, j = item(b, 0, 1, P)
    if j != len(b): raise Mal("bytes after the item")
    return v

isint = lambda x: isinstance(x, int) and not isinstance(x, bool)
H = lambda x: hashlib.sha256(x).digest()
N = 32   # MMR_SHA256; the outcome set has no CNSA 2.0 log

# ---- the form of -01, read as v1 read it (outside -06); only to tell earlier-form from malformed
def peaks01(size):
    out = []; pos = 0; rem = size; prev = None
    while rem:
        h = (rem + 1).bit_length() - 1; sz = (1 << h) - 1
        if prev is not None and sz >= prev: return None
        out.append(pos + sz - 1); pos += sz; rem -= sz; prev = sz
    return out

def commitment01(v, size, prev=False):
    if not isinstance(v, bytes): raise Mal("commitment type")
    pk = peaks01(size)
    if size == 0 and (v == b"" or (v == b"\x80" and not prev)): return []
    # the README: the -01 form's h'80' for the empty log's commitment; prev_commitment is zero bytes, not an encoded empty array
    if size == 0: raise Mal("commitment of size 0 is not empty")
    arr = whole(v, {})
    if not isinstance(arr, list) or not all(isinstance(x, bytes) and len(x) == 32 for x in arr): raise Mal("commitment is not an array of node values")
    if len(arr) != len(pk): raise Mal("commitment peak count")
    return arr

def consistency01(cp, prev_size, log_size, old, new):
    if not isinstance(cp, dict): raise Mal("consistency_proof is not a map")
    if not (isint(cp.get("size_a")) and isint(cp.get("size_b")) and cp["size_a"] == prev_size and cp["size_b"] == log_size): raise Mal("proof sizes")
    op, wt, np_ = cp.get("old_peaks"), cp.get("witness"), cp.get("new_peaks")
    for x in (op, wt, np_):
        if not isinstance(x, list): raise Mal("proof member is not an array")
    if not all(isinstance(x, bytes) and len(x) == 32 for x in op + np_): raise Mal("proof peaks")
    if not all(isinstance(p, list) and all(isinstance(x, bytes) and len(x) == 32 for x in p) for p in wt): raise Mal("proof paths")
    if op != old or np_ != new or len(wt) != len(op): raise Mal("proof does not carry the two accumulators")
    roots = []
    for idx, node, path in zip(peaks01(prev_size), op, wt):
        r = mmr.included_root(mmr.SHA256, idx, node, path)
        if not roots or roots[-1] != r: roots.append(r)
    if roots != new[:len(roots)]: raise Mal("old peaks do not reach the new accumulator")

def form01(cl, ls, ps):
    new = commitment01(cl["commitment"], ls); old = commitment01(cl["prev_commitment"], ps, prev=True)
    if ps == 0 or ps == ls:
        if "consistency_proof" in cl: raise Mal("consistency_proof must be absent")
        if ps == ls and ps and new != old: raise Mal("same size, another commitment")
    else:
        if "consistency_proof" not in cl: raise Mal("consistency_proof missing")
        consistency01(cl["consistency_proof"], ps, ls, old, new)

# ---- the form of -05 and -06: checks 4, 6, 7 and 8
def form06(cl, ls, ps):
    c, pc = cl["commitment"], cl["prev_commitment"]
    if not isinstance(c, bytes) or not isinstance(pc, bytes): raise Mal("commitment type")
    if len(c) != N * mmr.peak_count(ls) or len(pc) != N * mmr.peak_count(ps): raise Mal("check 4: commitment length")
    if ps == 0 or ps == ls:
        if "consistency_proof" in cl: raise Mal("check 6 or 7: consistency_proof must be absent")
        if ps == ls and c != pc: raise Mal("check 7: same size, another commitment")
        return
    if "consistency_proof" not in cl: raise Mal("check 8: consistency_proof missing")
    cp = cl["consistency_proof"]
    if not isinstance(cp, bytes): raise Mal("check 8: consistency_proof is not a byte string")
    try: mmr.check8(mmr.SHA256, N, ps, ls, pc, c, whole(cp, {}))
    except mmr.Bad as e: raise Mal("check 8: %s" % e)

def issued_at(s):
    try: s3.issued_at(s)                                            # one rule, kept in sig03_check.py
    except ValueError as e: raise Mal(str(e))

MEDIA = re.compile(r"^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$")
SIGLEN = {-8: 64, -19: 64, -49: 3309, -50: 4627}

def read(st, order_ok):
    """everything but the signature: (alg, kid, prot_b, payload, sig, iss, sub, form, unordered) or Mal"""
    if len(st) > MAXBYTES: raise Mal("statement larger than 65,536 bytes")
    mt, ai, n, j = head(st, 0); short(ai, n)
    if mt != 6 or n != 18: raise Mal("not tag 18")
    mt, ai, n, j = head(st, j); short(ai, n)
    if mt != 4 or n != 4: raise Mal("not an array of four")
    mt, ai, n, k = head(st, j); short(ai, n)
    if mt != 2 or k + n > len(st): raise Mal("protected")
    prot_b = bytes(st[k:k + n]); j = k + n
    unprot, j = item(st, j, 1, {"simple": True})                     # the unprotected header: its own limits
    if not isinstance(unprot, dict): raise Mal("unprotected")
    mt, ai, n, k = head(st, j); short(ai, n)
    if mt != 2 or k + n > len(st): raise Mal("payload")
    payload = bytes(st[k:k + n]); j = k + n
    mt, ai, n, k = head(st, j); short(ai, n)
    if mt != 2 or k + n != len(st): raise Mal("signature or bytes after")
    sig = bytes(st[k:k + n])
    prot = whole(prot_b, {"int64": True})                            # the protected header: its own limits
    if not isinstance(prot, dict): raise Mal("protected is not a map")
    alg, kid = prot.get(1), prot.get(4)
    if not isint(alg) or alg not in SIGLEN: raise Mal("alg")
    if not isinstance(kid, bytes): raise Mal("kid")
    if 3 in prot and (not isinstance(prot[3], str) or prot[3].startswith("\ufeff")): raise Mal("content type")
    cwt = prot.get(15)
    if not isinstance(cwt, dict) or not isinstance(cwt.get(1), str) or not isinstance(cwt.get(2), str): raise Mal("CWT claims")
    if not cwt[1] or not cwt[2]: raise Mal("check 1: iss or sub is empty")
    for bad in (5, 6, 7, 9, 11, 12):
        if bad in prot: raise Mal("IV or countersignature header")
    if 16 in prot:
        t = prot[16]
        if not ((isint(t) and t >= 0) or (isinstance(t, str) and MEDIA.match(t))): raise Mal("typ")
    if 2 in prot:
        crit = prot[2]
        if not isinstance(crit, list) or not crit: raise Mal("crit")
        for l in crit:
            if not isint(l) or l not in prot or l not in (1, 2, 3, 4, 15): raise Mal("crit label")
    if len(sig) != SIGLEN[alg]: raise Mal("signature length")
    P = {"ordered": True, "simple": True, "order_ok": order_ok}         # the payload: its own limits
    cl = whole(payload, P)
    if not isinstance(cl, dict) or not all(isinstance(k_, str) for k_ in cl): raise Mal("claims are not a map with text names")
    for known in ("kind", "log_size", "prev_size", "commitment", "prev_commitment", "issued_at", "leaf_count", "consistency_proof", "cadence"):
        if isinstance(cl.get(known), (Tag, Simple)): raise Mal("a known claim is tagged or a simple value")
    if cl.get("kind") != "cll-checkpoint": raise Mal("kind")
    ls, ps = cl.get("log_size"), cl.get("prev_size")
    if not (isint(ls) and isint(ps) and 0 <= ps <= ls < (1 << 50)): raise Mal("sizes")
    if not (mmr.complete(ls) and mmr.complete(ps)): raise Mal("not complete MMR sizes")
    if "commitment" not in cl or "prev_commitment" not in cl: raise Mal("commitment missing")
    try:
        form06(cl, ls, ps); form = "06"
    except Mal as e06:
        try: form01(cl, ls, ps); form = "01"
        except Mal: raise e06
    issued_at(cl.get("issued_at"))
    if "leaf_count" in cl:
        lc = cl["leaf_count"]
        if not isint(lc) or lc != (mmr.leaf_count(ls - 1) if ls else 0): raise Mal("leaf_count")
    iss, sub = cwt[1], cwt[2]                                         # -06: no character refused, compared byte for byte
    if not (sub == iss or (form == "01" and alg in (-8, -19) and sub == "%s#%d" % (iss, ls))): raise Mal("sub")
    return alg, kid, prot_b, payload, sig, iss, sub, form, P.get("unordered", False)

def signature(alg, kid, prot_b, payload, sig, iss, keys):
    tbs = ed.head(4, 4) + ed.head(3, 10) + b"Signature1" + ed.bstr(prot_b) + ed.bstr(b"") + ed.bstr(payload)
    if keys is None:
        if alg not in (-8, -19): return "no-covering-key"
        return "verified" if ed.verify(kid, tbs, sig, True) else "signature-invalid"
    for kk in keys:
        pub = bytes.fromhex(kk["public_key_hex"])
        if kk["log_id"].encode("utf-8") != iss.encode("utf-8"): continue     # byte for byte
        if alg in (-8, -19):
            if kk["alg"] not in (-8, -19) or pub != kid: continue
            return "verified" if ed.verify(pub, tbs, sig, True) else "signature-invalid"
        if kk["alg"] != alg or s3.akp_thumbprint(alg, pub, "default")[0] != kid: continue
        a = (ML_DSA_65 if alg == -49 else ML_DSA_87).verify(pub, tbs, sig, ctx=b"")
        return "verified" if a else "signature-invalid"
    return "no-covering-key"

def outcome(st, keys):
    """(outcome, why). Only 'verified' is a checkpoint verified under -06."""
    nondet = False
    try:
        try: r = read(st, False)
        except Order:
            r = read(st, True); nondet = True
    except Mal as e:
        return "malformed", str(e)
    except (ValueError, IndexError, struct.error, RecursionError) as e:
        return "malformed", "decode: %r" % e
    alg, kid, prot_b, payload, sig, iss, sub, form, _ = r
    got = signature(alg, kid, prot_b, payload, sig, iss, keys)
    if nondet:
        if got == "verified": return "claims-not-deterministic", "claims out of key order, the only fault"
        return "malformed", "claims out of key order (%s)" % got
    if form == "01":
        if got == "verified": return "earlier-form", "the form of -01: outside -06, never verified under it"
        return got, "the form of -01"
    return got, "under kid" if keys is None else "key list"

def encoding(v, verbose=False):
    """encoding-vectors.json: one checkpoint in other encodings, read with no key list. returns (same, differences)"""
    same, bad = 0, []
    for c in v["cases"]:
        got, why = outcome(bytes.fromhex(c["statement_hex"]), None)
        same += got == c["expected"]
        if got != c["expected"]: bad.append((c["name"], c["expected"], got, why))
        if verbose: print(" %-50s expect %-10s ours %-10s %s  %s" % (c["name"][:50], c["expected"], got, "same" if got == c["expected"] else "DIFFERENT", why))
    return same, bad

if __name__ == "__main__":
    raw = open(sys.argv[1], "rb").read(); v = json.loads(raw); verbose = "-v" in sys.argv
    print(os.path.basename(sys.argv[1]), "sha256", hashlib.sha256(raw).hexdigest())
    if "statements" not in v:
        same, bad = encoding(v, verbose)
        print("cases the same as expected: %d of %d" % (same, len(v["cases"])))
        for x in bad: print("  %s: expected %s, ours %s (%s)" % x)
        sys.exit(1 if bad else 0)
    same = 0; bad = collections.OrderedDict()
    for c in v["cases"]:
        ks = None if c["keys"] is None else [v["keys"][k] for k in c["keys"]]
        got, why = outcome(bytes.fromhex(v["statements"][c["statement"]]), ks)
        same += got == c["expected"]
        if got != c["expected"]: bad.setdefault(c["statement"], []).append((json.dumps(c["keys"])[:24], c["expected"], got, why))
        if verbose: print(" %-70s expect %-24s ours %-24s %s  %s" % (c["name"][:70], c["expected"], got, "same" if got == c["expected"] else "DIFFERENT", why))
    print("cases the same as expected: %d of %d | statements with a difference: %d of %d" % (same, len(v["cases"]), len(bad), len(v["statements"])))
    def fields(st):
        top, _ = ed.dec(st); prot, _ = ed.dec(top[2][0]); cl, _ = ed.dec(top[2][2])
        return {"log_id": prot[15][1], "key_id": prot[4].hex(), "alg": prot[1], "log_size": cl["log_size"], "prev_size": cl["prev_size"], "issued_at": cl["issued_at"]}, cl
    sf = sum(fields(bytes.fromhex(v["statements"][n]))[0] == want for n, want in v["signed_fields"].items())
    def cadence(cl):
        if "cadence" not in cl: return {}
        c = cl["cadence"]
        return {"value": c} if isint(c) and 0 <= c <= (1 << 53) - 1 else {"invalid": True}
    cd = 0
    for n, want in v["cadence"].items():
        try: got = cadence(whole(ed.dec(bytes.fromhex(v["statements"][n]))[0][2][2], {"simple": True}))
        except Mal as e: got = {"error": str(e)}
        cd += got == want
        if got != want: print("  cadence", n, "want", want, "got", got)
    print("signed_fields the same: %d of %d | cadence the same: %d of %d" % (sf, len(v["signed_fields"]), cd, len(v["cadence"])))
    for s, l in bad.items(): print("  %-62s %s" % (s[:62], "; ".join("%s exp %s got %s (%s)" % x for x in l)[:260]))
