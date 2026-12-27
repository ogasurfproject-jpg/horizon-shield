#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-27 (v06; v1 of 2026-12-11 is ../rc_check.py, unchanged). checkpoint-conformance-vectors/
receipt-vectors.json read by our own code, written from the rule as the set's README states it (the receipt encoding rule,
detached payload, vds, alg, crit, 1 to 16 inclusion proofs that all decode and fit their tree, one of which rebuilds the signed
root, the holder's stored position) and from RFC 9162 section 2.1.3 for the Merkle arithmetic. Nothing imported from the
checkpointed-local-log repository, none of its code run (generate_receipts.py not read).
Checked again against draft-mih-scitt-checkpointed-local-log-06: the Ed25519 signature is verified by the strict rule of -06
("Ed25519 verification", ed_check.verify(..., True)), as in v1. The one change from v1: `alg` may be EdDSA (-8) or Ed25519
(-19), as the README now says and as -06's table of algorithms treats the two for Ed25519; v1 took -8 only.
    python3 -I rc_check.py <path to receipt-vectors.json> [depth-convention]
"""
import base64, hashlib, json, os, sys, importlib.util
here = os.path.dirname(os.path.abspath(__file__))
sp = importlib.util.spec_from_file_location("ed_check", os.path.join(here, "ed_check.py")); ed = importlib.util.module_from_spec(sp); sp.loader.exec_module(ed)

class Bad(Exception): pass
MAXDEPTH = 16

def sdec(b, i=0, depth=1, outer=False):
    """one item under the receipt encoding rule; returns (value, next index). depth is the level of this item."""
    if depth > MAXDEPTH: raise Bad("deeper than 16 levels")
    if i >= len(b): raise Bad("truncated")
    ib = b[i]; mt, ai = ib >> 5, ib & 31; i += 1
    if mt == 7:
        if ai == 20: return False, i
        if ai == 21: return True, i
        if ai == 22: return None, i
        raise Bad("float, undefined or another simple value")
    if ai < 24: n = ai
    elif ai <= 27:
        ln = 1 << (ai - 24)
        if i + ln > len(b): raise Bad("truncated")
        n = int.from_bytes(b[i:i + ln], "big"); i += ln
        if n < (24, 256, 65536, 1 << 32)[ai - 24]: raise Bad("argument not in shortest form")
    else: raise Bad("indefinite length or reserved")
    if mt == 0: return n, i
    if mt == 1:
        if n >= 1 << 63: raise Bad("integer below -2^63")
        return -1 - n, i
    if mt in (2, 3):
        if i + n > len(b): raise Bad("truncated")
        s = bytes(b[i:i + n]); i += n
        if mt == 2: return s, i
        try: return s.decode("utf-8"), i
        except UnicodeDecodeError: raise Bad("text is not UTF-8")
    if mt == 4:
        out = []
        for _ in range(n): v, i = sdec(b, i, depth + 1); out.append(v)
        return out, i
    if mt == 5:
        out = {}
        for _ in range(n):
            k, i = sdec(b, i, depth + 1)
            if isinstance(k, bool) or not isinstance(k, (int, str)): raise Bad("map key is not an integer or text")
            if k in out: raise Bad("repeated map key")
            v, i = sdec(b, i, depth + 1); out[k] = v
        return out, i
    if mt == 6:
        if outer and n == 18:
            v, i = sdec(b, i, depth + TAGLEVEL); return ("tag18", v), i
        raise Bad("tag")
    raise Bad("?")

def whole(b, outer=False):
    v, i = sdec(b, 0, 1, outer)
    if i != len(b): raise Bad("bytes after the item")
    return v

def isint(x): return isinstance(x, int) and not isinstance(x, bool)
H = lambda x: hashlib.sha256(x).digest()

def path_len(index, size):
    """number of nodes RFC 9162 section 2.1.3.1 gives for leaf index in a tree of size"""
    n = 0; fn, sn = index, size - 1
    while sn:
        if fn & 1 or fn != sn: n += 1
        fn >>= 1; sn >>= 1
    return n

def root_from(leaf, index, size, path):
    """RFC 9162 section 2.1.3.2"""
    fn, sn, r = index, size - 1, leaf
    for p in path:
        if sn == 0: return None
        if fn & 1 or fn == sn:
            r = H(b"\x01" + p + r)
            if not fn & 1:
                while fn and not fn & 1: fn >>= 1; sn >>= 1
        else: r = H(b"\x01" + r + p)
        fn >>= 1; sn >>= 1
    return r if sn == 0 else None

UNDERSTOOD = {1, 15, 395}

def verify_receipt(receipt, authority, entry_hash, tree_size, leaf_index, leaf_rule):
    top = whole(receipt, outer=True)
    if not (isinstance(top, tuple) and top[0] == "tag18"): raise Bad("not a tag-18 COSE_Sign1")
    arr = top[1]
    if not (isinstance(arr, list) and len(arr) == 4): raise Bad("not an array of four")
    prot_b, unprot, payload, sig = arr
    if not isinstance(prot_b, bytes) or not isinstance(unprot, dict) or not isinstance(sig, bytes): raise Bad("COSE_Sign1 member types")
    if payload is not None: raise Bad("payload is not detached")
    prot = whole(prot_b)
    if not isinstance(prot, dict): raise Bad("protected is not a map")
    if not (isint(prot.get(395)) and prot[395] == 1): raise Bad("vds is not the integer 1")
    if not (isint(prot.get(1)) and prot[1] in (-8, -19)): raise Bad("alg is not EdDSA (-8) or Ed25519 (-19)")
    if 2 in prot:
        crit = prot[2]
        if not isinstance(crit, list) or not crit: raise Bad("crit is not a non-empty array")
        for l in crit:
            if isinstance(l, bool) or not isinstance(l, (int, str)): raise Bad("crit label type")
            if l not in prot: raise Bad("crit names an absent label")
            if l not in UNDERSTOOD: raise Bad("crit names a label not understood")
    vdp = unprot.get(396)
    if not isinstance(vdp, dict): raise Bad("no vdp")
    proofs = vdp.get(-1)
    if not isinstance(proofs, list) or not 1 <= len(proofs) <= 16: raise Bad("not 1 to 16 inclusion proofs")
    leaf = H(b"\x00" + entry_hash) if leaf_rule == "rfc9162" else entry_hash
    hits = []
    for pb in proofs:
        if not isinstance(pb, bytes): raise Bad("proof is not a byte string")
        p = whole(pb)
        if not (isinstance(p, list) and len(p) == 3): raise Bad("proof is not an array of three")
        ts, li, path = p
        if not (isint(ts) and isint(li) and ts >= 0 and li >= 0): raise Bad("tree_size or leaf_index is not an unsigned integer")
        if not isinstance(path, list) or not all(isinstance(x, bytes) and len(x) == 32 for x in path): raise Bad("audit path")
        if not li < ts: raise Bad("leaf_index not below tree_size")
        if len(path) != path_len(li, ts): raise Bad("audit path length does not fit the tree")
        root = root_from(leaf, li, ts, path)
        m = ed.head(4, 4) + ed.head(3, 10) + b"Signature1" + ed.bstr(prot_b) + ed.bstr(b"") + ed.bstr(root)
        if ed.verify(authority, m, sig, True): hits.append((ts, li))
    if not hits: raise Bad("no proof rebuilds a root the signature covers")
    if (tree_size, leaf_index) not in hits: raise Bad("the stored position is not the verifying proof's")
    return True

def run(path, taglevel, leaf_rule, show):
    global TAGLEVEL; TAGLEVEL = taglevel
    raw = open(path, "rb").read(); v = json.loads(raw)
    auth = bytes.fromhex(v["authority_public_key_hex"]); eh = bytes.fromhex(v["entry_hash_hex"]); same = 0
    for c in v["cases"]:
        try: got = verify_receipt(base64.b64decode(c["receipt_b64"]), auth, eh, c["tree_size"], c["leaf_index"], leaf_rule); why = ""
        except Bad as e: got = False; why = str(e)
        same += got == c["accept"]
        if show: print(" %-40s vector %-5s ours %-5s %s  %s" % (c["name"], c["accept"], got, "same" if got == c["accept"] else "DIFFERENT", why))
    return same, len(v["cases"]), hashlib.sha256(raw).hexdigest(), v

if __name__ == "__main__":
    p = sys.argv[1]
    for tl in (0, 1):
        for lr in ("rfc9162", "entry"):
            s, n, h, v = run(p, tl, lr, False); print("tag counts as a level: %d | leaf rule %-8s | same as the vector: %d of %d" % (tl, lr, s, n))
    cose = base64.b64decode(v["checkpoint_cose_b64"])
    print("entry_hash_hex = sha256(checkpoint statement):", hashlib.sha256(cose).hexdigest() == v["entry_hash_hex"])
