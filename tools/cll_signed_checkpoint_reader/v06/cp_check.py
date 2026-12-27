#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-27 (v06; v1 of 2026-12-11 is ../cp_check.py, unchanged). checkpoint-conformance-vectors:
vectors.json and cose-vectors.json, read from the README text and draft-mih-scitt-checkpointed-local-log-06.
Nothing imported from the checkpointed-local-log repository, none of its code run.
Change from v1: each statement's claims are also put through checks 4 and 8 of -06 "Checking a Checkpoint" (mmr06.py).
The README says `cose_hex` is the -05 form, which must pass them, and `pre02_cose_hex` the -01 form, which must not.
    python3 -I cp_check.py <dir of checkpoint-conformance-vectors>
"""
import hashlib, json, sys, importlib.util, os
here = os.path.dirname(os.path.abspath(__file__))
sp = importlib.util.spec_from_file_location("ed_check", os.path.join(here, "ed_check.py")); ed = importlib.util.module_from_spec(sp); sp.loader.exec_module(ed)
sp = importlib.util.spec_from_file_location("sig03_check", os.path.join(here, "sig03_check.py")); s3 = importlib.util.module_from_spec(sp); sp.loader.exec_module(s3)
sp = importlib.util.spec_from_file_location("mmr06", os.path.join(here, "mmr06.py")); mmr = importlib.util.module_from_spec(sp); sp.loader.exec_module(mmr)
def checks48(cl):
    """checks 4 and 8 of -06 on decoded claims; 'pass' or the reason"""
    try:
        ls, ps, c, pc = cl["log_size"], cl["prev_size"], cl["commitment"], cl["prev_commitment"]
        if len(c) != 32 * mmr.peak_count(ls) or len(pc) != 32 * mmr.peak_count(ps): return "check 4 fails"
        if 0 < ps < ls:
            cp = cl.get("consistency_proof")
            if not isinstance(cp, bytes): return "check 8 fails: consistency_proof is not a byte string"
            mmr.check8(mmr.SHA256, 32, ps, ls, pc, c, s3.dec(cp)[0])
        return "pass"
    except (mmr.Bad, KeyError, ValueError, TypeError) as e: return "fails: %s" % e
from cryptography.hazmat.primitives.asymmetric import ed25519
D = sys.argv[1]
def cj(o): return json.dumps(o, sort_keys=True, separators=(",", ":")).encode()
raw = open(D + "/vectors.json", "rb").read(); v = json.loads(raw); print("vectors.json sha256", hashlib.sha256(raw).hexdigest())
seed = bytes.fromhex(v["signing_key_seed_hex"]); sk = ed25519.Ed25519PrivateKey.from_private_bytes(seed)
pub = sk.public_key().public_bytes_raw(); print(" key_id from the seed:", pub.hex() == v["key_id"])
BODY = ["v", "kind", "log_id", "mmr_size", "root", "prev_size", "prev_root", "key_id", "timestamp"]
recs = {}
for c in v["cases"]:
    body = cj({k: c[k] for k in BODY}); dg = hashlib.sha256(body).hexdigest()
    sig = bytes.fromhex(c["signature"])
    ok_v = ed.verify(pub, dg.encode(), sig, True); ok_s = sk.sign(dg.encode()).hex() == c["signature"]
    full = {k: c[k] for k in BODY + ["signature"]}
    tries = {"body+signature": full}
    if "consistency_proof" in c: tries["body+signature+consistency_proof"] = dict(full, consistency_proof=c["consistency_proof"])
    ent = [n for n, o in tries.items() if hashlib.sha256(cj(o)).hexdigest() == c["entry_digest_hex"]]
    print(" %-34s digest_hex %s | signature verifies (our arithmetic) %s | signature re-made from the seed %s | entry_digest_hex over: %s" % (
        c["name"], dg == c["digest_hex"], ok_v, ok_s, ent or "NOT REPRODUCED"))
    recs[c["name"]] = c
raw = open(D + "/cose-vectors.json", "rb").read(); cv = json.loads(raw); print("cose-vectors.json sha256", hashlib.sha256(raw).hexdigest())
for c in cv["cases"]:
    claims_b = bytes.fromhex(c["claims_hex"]); claims, e = s3.dec(claims_b)
    det = e == len(claims_b) and s3.enc(claims) == claims_b
    r = recs[c["checkpoint_case"]]
    print(" %-34s claims: deterministic CBOR %s, members %s" % (c["name"], det, sorted(claims)))
    print("   log_size %s (record mmr_size %s) prev_size %s (record %s) issued_at %s (record %s)" % (claims.get("log_size"), r["mmr_size"], claims.get("prev_size"), r["prev_size"], claims.get("issued_at"), r["timestamp"]))
    for which in ("cose_hex", "pre02_cose_hex"):
        b = bytes.fromhex(c[which]); top, e2 = ed.dec(b); prot_b, unprot, payload, sig = top[2]; prot, _ = ed.dec(prot_b)
        m = ed.tbs(prot_b, payload)
        pcl, _ = ed.dec(payload)
        print("   %-15s -06 checks 4 and 8: %s" % (which, checks48(pcl)))
        print("   %-15s tag %s | payload = claims_hex %s | alg %s | kid = key_id %s | cwt %s | content type %s | unprotected %s | signature (our arithmetic, strict) %s" % (
            which, top[1], payload == claims_b, prot.get(1), prot.get(4, b"").hex() == v["key_id"], prot.get(15), prot.get(3), unprot, ed.verify(prot[4], m, sig, True)))
