"""each wrong seal or wrong check below must be caught by at least one vector"""
import json, sys
src = open("sig_seal.py").read()
MUT = [
 ("no lengths", "TAG + L(record) + record + L(a) + a + L(k) + k + L(signature) + signature", "TAG + record + a + k + signature"),
 ("no tag", "TAG + L(record)", "L(record)"),
 ("lengths of four bytes", 'len(b).to_bytes(8, "big")', 'len(b).to_bytes(4, "big")'),
 ("signature left out of the seal", "+ L(signature) + signature)", ")"),
 ("key id is not compared", 'if line["alg"] != alg or line["key_id"] != kid: return "another-signer"', 'if line["alg"] != alg: return "another-signer"\n    kid = line["key_id"]'),
 ("a name is taken as a key id", 'KID = re.compile(r"[a-z0-9][a-z0-9-]{0,31}:[0-9a-f]{64}")', 'KID = re.compile(r"[a-z0-9][a-z0-9:.-]{0,120}")'),
 ("key id prefix not held to alg", 'if not line["key_id"].startswith(line["alg"] + ":"): return "malformed"', "pass"),
 ("record not compared", 'if line["record_sha256"] != hashlib.sha256(record).hexdigest(): return "another-record"', "pass"),
 ("capital hex taken in the line", 'HEX64 = re.compile(r"[0-9a-f]{64}")', 'HEX64 = re.compile(r"[0-9a-fA-F]{64}")'),
 ("loose hex taken in the inputs", 'HEXB = re.compile(r"(?:[0-9a-f]{2})+")', 'HEXB = re.compile(r"[0-9a-fA-F\\s]*")'),
 ("extra members taken", 'set(line) != {"record_sha256", "alg", "key_id", "seal_sha256"}', 'not {"record_sha256", "alg", "key_id", "seal_sha256"} <= set(line)'),
 ("empty parts taken", 'HEXB = re.compile(r"(?:[0-9a-f]{2})+")', 'HEXB = re.compile(r"(?:[0-9a-f]{2})*")'),
 ("alg in capitals taken", 'ALG = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")', 'ALG = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,31}")'),
]
doc = json.load(open("vectors.json")); bad = 0
for name, a, b in MUT:
    assert src.count(a) == 1, (name, src.count(a))
    ns = {}; exec(compile(src.replace(a, b), "m", "exec"), ns)
    caught = []
    for c in doc["cases"]:
        i = c["input"]
        try: got = ns["covered"](i.get("line"), i.get("record_hex"), i.get("alg"), i.get("public_key_hex"), i.get("signature_hex"))
        except Exception as e: got = "raised " + type(e).__name__
        if got != c["expect"]: caught.append(c["id"])
    print("%-36s caught by %d: %s" % (name, len(caught), ", ".join(caught[:2]))); bad += not caught
print("MUTANTS_ALL_CAUGHT" if not bad else "MUTANTS_NOT_CAUGHT %d" % bad); sys.exit(1 if bad else 0)
