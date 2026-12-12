#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-11. checkpoint-conformance-vectors: vectors.json and cose-vectors.json, read from the README text.
Nothing imported from the checkpointed-local-log repository, none of its code run.
    python3 -I cp_check.py <dir of checkpoint-conformance-vectors>
"""
import hashlib, json, sys, importlib.util, os
here = os.path.dirname(os.path.abspath(__file__))
sp = importlib.util.spec_from_file_location("ed_check", os.path.join(here, "ed_check.py")); ed = importlib.util.module_from_spec(sp); sp.loader.exec_module(ed)
sp = importlib.util.spec_from_file_location("sig03_check", os.path.join(here, "sig03_check.py")); s3 = importlib.util.module_from_spec(sp); sp.loader.exec_module(s3)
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
        print("   %-15s tag %s | payload = claims_hex %s | alg %s | kid = key_id %s | cwt %s | content type %s | unprotected %s | signature (our arithmetic, strict) %s" % (
            which, top[1], payload == claims_b, prot.get(1), prot.get(4, b"").hex() == v["key_id"], prot.get(15), prot.get(3), unprot, ed.verify(prot[4], m, sig, True)))
