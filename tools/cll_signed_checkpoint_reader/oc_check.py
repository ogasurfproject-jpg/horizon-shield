#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-12. checkpoint-conformance-vectors/outcome-vectors.json read by our own code.
Sources: the rule table of the set's README, draft -03 (Checking a Checkpoint, Signature Algorithms and Key Identifiers),
the MMR profile's included_root / index_height / hash_pospair64, RFC 8949, RFC 9052, RFC 3339. Nothing imported from the
checkpointed-local-log repository, none of its code run (generate_outcome.py and the four libraries not read).
The payload here is the wire form the libraries still emit (commitment as a CBOR array of node values, consistency_proof as a
map of size_a, size_b, old_peaks, witness, new_peaks), which draft -03 no longer specifies; how we read that map is stated in
consistency() below and is our reading, taken from the member names and the README of mmr-conformance-vectors.
    python3 -I oc_check.py <path to outcome-vectors.json> [-v]
"""
import hashlib, json, os, re, struct, sys, importlib.util, collections
here = os.path.dirname(os.path.abspath(__file__))
def load(n):
    sp = importlib.util.spec_from_file_location(n, os.path.join(here, n + ".py")); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
ed = load("ed_check"); s3 = load("sig03_check")
from dilithium_py.ml_dsa import ML_DSA_65, ML_DSA_87
from cryptography.hazmat.primitives.asymmetric import mldsa
from cryptography.exceptions import InvalidSignature

class Mal(Exception): pass
I64MIN, I64MAX = -(1 << 63), (1 << 63) - 1
class F:  # a float kept as a value
    def __init__(s, v): s.v = v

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
    """P: dict of rules. returns (value, next)"""
    mt, ai, n, j = head(b, i)
    if mt in (4, 5) and depth > P.get("depth", 10 ** 9): raise Mal("too deep")
    if mt == 7:
        if ai == 20: return False, j
        if ai == 21: return True, j
        if ai == 22: return None, j
        if ai in (25, 26, 27) and P.get("floats"): return fl(b, i, ai, n), j
        raise Mal("simple value or float")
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
        if P["seen"] > P.get("count", 10 ** 9): raise Mal("too many elements")
        out = []
        for _ in range(n): v, j = item(b, j, depth + 1, P); out.append(v)
        return out, j
    if mt == 5:
        P["seen"] = P.get("seen", 0) + n
        if P["seen"] > P.get("count", 10 ** 9): raise Mal("too many entries")
        out = {}; last = None
        for _ in range(n):
            k0 = j; k, j = item(b, j, depth + 1, P); kb = bytes(b[k0:j])
            if isinstance(k, bool) or not isinstance(k, (int, str)): raise Mal("map key type")
            if k in out: raise Mal("repeated key")
            if P.get("ordered") and last is not None and not last < kb: raise Mal("keys out of order")
            last = kb; v, j = item(b, j, depth + 1, P); out[k] = v
        return out, j
    raise Mal("tag")

def whole(b, P):
    v, j = item(b, 0, 1, P)
    if j != len(b): raise Mal("bytes after the item")
    return v

isint = lambda x: isinstance(x, int) and not isinstance(x, bool)
H = lambda x: hashlib.sha256(x).digest()

# ---- MMR (MMR profile, 0-based node indices)
def index_height(i):
    pos = i + 1
    while pos & (pos + 1): pos -= (1 << (pos.bit_length() - 1)) - 1
    return pos.bit_length() - 1
def included_root(i, node, proof):
    root = node; g = index_height(i)
    for sib in proof:
        if index_height(i + 1) > g: i += 1; root = H((i + 1).to_bytes(8, "big") + sib + root)
        else: i += 2 << g; root = H((i + 1).to_bytes(8, "big") + root + sib)
        g += 1
    return root
def peaks(size):
    """0-based indices of the peaks of a complete MMR of size nodes, or None if size is not a complete MMR size"""
    out = []; pos = 0; rem = size; prev = None
    while rem:
        h = (rem + 1).bit_length() - 1; sz = (1 << h) - 1
        if prev is not None and sz >= prev: return None
        out.append(pos + sz - 1); pos += sz; rem -= sz; prev = sz
    return out

def commitment(v, size):
    if not isinstance(v, bytes): raise Mal("commitment type")
    pk = peaks(size)
    if size == 0:
        if v != b"": raise Mal("commitment of size 0 is not empty")
        return []
    arr = whole(v, {})
    if not isinstance(arr, list) or not all(isinstance(x, bytes) and len(x) == 32 for x in arr): raise Mal("commitment is not an array of node values")
    if len(arr) != len(pk): raise Mal("commitment peak count")
    return arr

def consistency(cp, prev_size, log_size, old, new):
    """our reading of the libraries' form: old_peaks is the accumulator at size_a, new_peaks the one at size_b; witness holds one
    path per old peak, which included_root carries from that peak to a peak of the new accumulator; the roots reached, with
    repeats dropped, are the first peaks of new_peaks, in order."""
    if not isinstance(cp, dict): raise Mal("consistency_proof is not a map")
    if not (isint(cp.get("size_a")) and isint(cp.get("size_b")) and cp["size_a"] == prev_size and cp["size_b"] == log_size): raise Mal("proof sizes")
    op, wt, np_ = cp.get("old_peaks"), cp.get("witness"), cp.get("new_peaks")
    for x in (op, wt, np_):
        if not isinstance(x, list): raise Mal("proof member is not an array")
    if not all(isinstance(x, bytes) and len(x) == 32 for x in op + np_): raise Mal("proof peaks")
    if not all(isinstance(p, list) and all(isinstance(x, bytes) and len(x) == 32 for x in p) for p in wt): raise Mal("proof paths")
    if op != old or np_ != new or len(wt) != len(op): raise Mal("proof does not carry the two accumulators")
    roots = []
    for idx, node, path in zip(peaks(prev_size), op, wt):
        r = included_root(idx, node, path)
        if not roots or roots[-1] != r: roots.append(r)
    if roots != new[:len(roots)]: raise Mal("old peaks do not reach the new accumulator")

DT = re.compile(r"^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)$")
def issued_at(s):
    if not isinstance(s, str): raise Mal("issued_at type")
    m = DT.match(s)
    if not m or s != m.group(0): raise Mal("issued_at form")
    y, mo, d, h, mi, se = (int(m.group(k)) for k in range(1, 7))
    dim = [31, 29 if (y % 4 == 0 and (y % 100 or y % 400 == 0)) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if not (1 <= mo <= 12 and 1 <= d <= dim[mo - 1] and h <= 23 and mi <= 59 and se <= 59): raise Mal("issued_at value")
    off = 0
    if m.group(8) != "Z":
        oh, om = int(m.group(8)[1:3]), int(m.group(8)[4:6])
        if oh > 23 or om > 59: raise Mal("issued_at offset")
        off = (oh * 60 + om) * (1 if m.group(8)[0] == "+" else -1)
    # the UTC year must be 0000-9999
    days = d + sum(dim[:mo - 1]); minutes = h * 60 + mi - off
    if y == 0 and days == 1 and minutes < 0: raise Mal("UTC year below 0000")
    if y == 9999 and mo == 12 and d == 31 and minutes >= 24 * 60: raise Mal("UTC year above 9999")

MEDIA = re.compile(r"^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$")
SIGLEN = {-8: 64, -19: 64, -49: 3309, -50: 4627}

def outcome(st, keys):
    try:
        if len(st) > 65536: raise Mal("statement too large")
        # envelope: tag 18, array of four, each head in shortest form
        mt, ai, n, j = head(st, 0); short(ai, n)
        if mt != 6 or n != 18: raise Mal("not tag 18")
        mt, ai, n, j = head(st, j); short(ai, n)
        if mt != 4 or n != 4: raise Mal("not an array of four")
        mt, ai, n, k = head(st, j); short(ai, n)
        if mt != 2 or k + n > len(st): raise Mal("protected")
        prot_b = bytes(st[k:k + n]); j = k + n
        unprot, j = item(st, j, 1, {"int64": True, "floats": True})
        if not isinstance(unprot, dict): raise Mal("unprotected")
        mt, ai, n, k = head(st, j); short(ai, n)
        if mt != 2 or k + n > len(st): raise Mal("payload")
        payload = bytes(st[k:k + n]); j = k + n
        mt, ai, n, k = head(st, j); short(ai, n)
        if mt != 2 or k + n != len(st): raise Mal("signature or bytes after")
        sig = bytes(st[k:k + n])
        # protected header
        prot = whole(prot_b, {"int64": True, "floats": True, "count": 10000})
        if not isinstance(prot, dict): raise Mal("protected is not a map")
        alg, kid = prot.get(1), prot.get(4)
        if not isint(alg) or alg not in SIGLEN: raise Mal("alg")
        if not isinstance(kid, bytes): raise Mal("kid")
        if 3 in prot and (not isinstance(prot[3], str) or prot[3].startswith("\ufeff")): raise Mal("content type")
        cwt = prot.get(15)
        if not isinstance(cwt, dict) or not isinstance(cwt.get(1), str) or not isinstance(cwt.get(2), str): raise Mal("CWT claims")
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
        # claims
        cl = whole(payload, {"ordered": True, "depth": 16, "count": 10000, "floats": True})
        if not isinstance(cl, dict) or not all(isinstance(k_, str) for k_ in cl): raise Mal("claims are not a map with text names")
        if cl.get("kind") != "cll-checkpoint": raise Mal("kind")
        ls, ps = cl.get("log_size"), cl.get("prev_size")
        if not (isint(ls) and isint(ps) and 0 <= ps <= ls < (1 << 50)): raise Mal("sizes")
        if peaks(ls) is None or peaks(ps) is None: raise Mal("not complete MMR sizes")
        if "commitment" not in cl or "prev_commitment" not in cl: raise Mal("commitment missing")
        new = commitment(cl["commitment"], ls); old = commitment(cl["prev_commitment"], ps)
        issued_at(cl.get("issued_at"))
        if "leaf_count" in cl:
            lc = cl["leaf_count"]
            if not isint(lc) or lc != len([1 for i in range(ls) if index_height(i) == 0]): raise Mal("leaf_count")
        if ps == 0 or ps == ls:
            if "consistency_proof" in cl: raise Mal("consistency_proof must be absent")
            if ps == ls and ps and new != old: raise Mal("same size, another commitment")
        else:
            if "consistency_proof" not in cl: raise Mal("consistency_proof missing")
            consistency(cl["consistency_proof"], ps, ls, old, new)
        iss, sub = cwt[1], cwt[2]
        if iss.startswith("\ufeff") or sub.startswith("\ufeff"): raise Mal("iss or sub starts with a byte order mark")
        if not (sub == iss or (alg in (-8, -19) and sub == "%s#%d" % (iss, ls))): raise Mal("sub")
    except Mal as e:
        return "malformed", str(e)
    except (ValueError, IndexError, struct.error, RecursionError) as e:
        return "malformed", "decode: %r" % e
    tbs = ed.head(4, 4) + ed.head(3, 10) + b"Signature1" + ed.bstr(prot_b) + ed.bstr(b"") + ed.bstr(payload)
    if keys is None:
        if alg not in (-8, -19): return "no-covering-key", "no key list"
        return ("verified" if ed.verify(kid, tbs, sig, True) else "signature-invalid"), "under kid"
    for kk in keys:
        pub = bytes.fromhex(kk["public_key_hex"])
        if kk["log_id"] != iss: continue
        if alg in (-8, -19):
            if kk["alg"] not in (-8, -19) or pub != kid: continue
            return ("verified" if ed.verify(pub, tbs, sig, True) else "signature-invalid"), "covering key"
        if kk["alg"] != alg or s3.akp_thumbprint(alg, pub, "default")[0] != kid: continue
        a = (ML_DSA_65 if alg == -49 else ML_DSA_87).verify(pub, tbs, sig, ctx=b"")
        return ("verified" if a else "signature-invalid"), "covering key"
    return "no-covering-key", "no key covers"

if __name__ == "__main__":
    raw = open(sys.argv[1], "rb").read(); v = json.loads(raw); verbose = "-v" in sys.argv
    print("outcome-vectors.json sha256", hashlib.sha256(raw).hexdigest())
    same = 0; bad = collections.OrderedDict()
    for c in v["cases"]:
        ks = None if c["keys"] is None else [v["keys"][k] for k in c["keys"]]
        got, why = outcome(bytes.fromhex(v["statements"][c["statement"]]), ks)
        same += got == c["expected"]
        if got != c["expected"]: bad.setdefault(c["statement"], []).append((json.dumps(c["keys"])[:24], c["expected"], got, why))
        if verbose: print(" %-70s expect %-18s ours %-18s %s" % (c["name"][:70], c["expected"], got, "same" if got == c["expected"] else "DIFFERENT"))
    print("cases the same as expected: %d of %d | statements with a difference: %d of %d" % (same, len(v["cases"]), len(bad), len(v["statements"])))
    # what the reader returns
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
        try: got = cadence(whole(ed.dec(bytes.fromhex(v["statements"][n]))[0][2][2], {"floats": True}))
        except Mal as e: got = {"error": str(e)}
        cd += got == want
        if got != want: print("  cadence", n, "want", want, "got", got)
    print("signed_fields the same: %d of %d | cadence the same: %d of %d | entry_hashes: %d values, not derived here (the set does not say how the witness entry hash is made)" % (sf, len(v["signed_fields"]), cd, len(v["cadence"]), len(v["entry_hashes"])))
    for s, l in bad.items(): print("  %-62s %s" % (s[:62], "; ".join("%s exp %s got %s (%s)" % x for x in l)[:210]))
