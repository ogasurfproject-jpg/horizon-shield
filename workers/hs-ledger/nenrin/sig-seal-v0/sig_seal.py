"""sig-seal-v0.1: one hash over a record and its signature together, so an anchor can cover both.

    python3 sig_seal.py vectors.json      (SAME n / n; exit 0 only if all are the same)

key_id = alg ":" hex(SHA-256(raw public key bytes))        never a name: a name can be served with another key later
seal   = SHA-256( "nenrin-signature-seal-v1" 0x00  L(record) record  L(alg) alg  L(key_id) key_id  L(signature) signature )
L(x) is the length of x in bytes as 8 bytes, big endian. alg is a short ASCII name. Standard library only.

covered(line, record_hex, alg, public_key_hex, signature_hex) answers covered, another-record, another-signer,
another-signature or malformed (SIG_SEAL_v0.md).
"""
import hashlib, json, re, sys
TAG = b"nenrin-signature-seal-v1\x00"
HEX64 = re.compile(r"[0-9a-f]{64}")
HEXB = re.compile(r"(?:[0-9a-f]{2})+")
ALG = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")
KID = re.compile(r"[a-z0-9][a-z0-9-]{0,31}:[0-9a-f]{64}")

def L(b): return len(b).to_bytes(8, "big")
def key_id(alg, public_key): return alg + ":" + hashlib.sha256(public_key).hexdigest()
def seal(record, alg, kid, signature):
    a, k = alg.encode("ascii"), kid.encode("ascii")
    return hashlib.sha256(TAG + L(record) + record + L(a) + a + L(k) + k + L(signature) + signature).hexdigest()
def line_for(record, alg, public_key, signature):
    kid = key_id(alg, public_key)
    return {"record_sha256": hashlib.sha256(record).hexdigest(), "alg": alg, "key_id": kid, "seal_sha256": seal(record, alg, kid, signature)}

def covered(line, record_hex, alg, public_key_hex, signature_hex):
    if not isinstance(line, dict) or set(line) != {"record_sha256", "alg", "key_id", "seal_sha256"}: return "malformed"
    if not all(isinstance(v, str) for v in line.values()): return "malformed"
    if not HEX64.fullmatch(line["record_sha256"]) or not HEX64.fullmatch(line["seal_sha256"]) or not ALG.fullmatch(line["alg"]) or not KID.fullmatch(line["key_id"]): return "malformed"
    if not line["key_id"].startswith(line["alg"] + ":"): return "malformed"
    for x in (record_hex, public_key_hex, signature_hex):
        if not isinstance(x, str) or not HEXB.fullmatch(x): return "malformed"
    if not isinstance(alg, str) or not ALG.fullmatch(alg): return "malformed"
    record, pub, sig = bytes.fromhex(record_hex), bytes.fromhex(public_key_hex), bytes.fromhex(signature_hex)
    if line["record_sha256"] != hashlib.sha256(record).hexdigest(): return "another-record"
    kid = key_id(alg, pub)
    if line["alg"] != alg or line["key_id"] != kid: return "another-signer"
    return "covered" if line["seal_sha256"] == seal(record, alg, kid, sig) else "another-signature"

def main(argv):
    doc = json.load(open(argv[0])); same = 0
    for c in doc["cases"]:
        i = c["input"] if isinstance(c.get("input"), dict) else {}
        got = covered(i.get("line"), i.get("record_hex"), i.get("alg"), i.get("public_key_hex"), i.get("signature_hex"))
        same += got == c["expect"]
        if got != c["expect"]: print("DIFFERENT", c["id"], "expect", c["expect"], "ours", got)
    print("SAME %d / %d" % (same, len(doc["cases"]))); return 0 if same == len(doc["cases"]) else 1

if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
