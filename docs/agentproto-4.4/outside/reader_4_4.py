# MIT License
#
# Copyright (c) 2026 Konrad Gruszka, b7n0de
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
"""Independent reader of the agentproto Section 4.4 example in horizon-shield.
Written from the example's README and ADMISSION.md; it does not run check.py or gen_records.py.
Ed25519 from pyca/cryptography, hashes from hashlib. Usage: python3 -I reader_4_4.py <repository root>"""
import base64, hashlib, json, os, struct, sys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives import serialization

ROOT = sys.argv[1]
EX = os.path.join(ROOT, "docs", "agentproto-4.4")
out = []
def line(s): out.append(s); print(s)

def no_float(o):
    if isinstance(o, float): raise ValueError("float")
    if isinstance(o, dict): [no_float(v) for v in o.values()]
    if isinstance(o, list): [no_float(v) for v in o]
def canon(o):
    no_float(o)
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
def without(o, *k): return {a: b for a, b in o.items() if a not in k}
def signed(rec): return rec["schema"].encode("ascii") + b"\n" + canon(without(rec, "signatures"))
def ref(rec): return hashlib.sha256(signed(rec)).hexdigest()
def load(p): return json.load(open(os.path.join(EX, p), encoding="utf-8"))
def ed_ok(pub_b64, sig_b64, data):
    try: Ed25519PublicKey.from_public_bytes(base64.b64decode(pub_b64)).verify(base64.b64decode(sig_b64), data); return True
    except Exception: return False

# 0. Manifest and keys
errors = 0
for z in open(os.path.join(EX, "MANIFEST.sha256")):
    h, p = z.split()
    if hashlib.sha256(open(os.path.join(EX, p), "rb").read()).hexdigest() != h: errors += 1; line("MANIFEST mismatch " + p)
line("manifest: %d files, %d mismatched" % (sum(1 for _ in open(os.path.join(EX, "MANIFEST.sha256"))), errors))
keys = load("keys.json")["keys"]
for party, pub in keys.items():
    seed = hashlib.sha256(("agentproto-4.4 example key: " + party).encode("ascii")).digest()
    der = Ed25519PrivateKey.from_private_bytes(seed).public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    line("key   %-18s derived from the published seed: %s" % (party, "same" if base64.b64encode(der).decode() == pub else "DIFFERENT"))

def sig_ok(rec, who):
    s = [x for x in rec.get("signatures", []) if x.get("signer") == who and x.get("alg") == "ed25519"]
    return len(s) == 1 and who in keys and ed_ok(keys[who], s[0]["sig"], signed(rec))

# 1. Chain of grants
G1, G2 = load("grants/G1.json"), load("grants/G2.json")
chain = {
 "G1 signed by hiring.example": sig_ok(G1, G1["issuer"]) and G1["issuer"] == "hiring.example",
 "G1 is the root": G1["parent_sha256"] is None,
 "G2 signed by sourcing.example": sig_ok(G2, G2["issuer"]),
 "G2 names G1 by sha256": G2["parent_sha256"] == ref(G1),
 "G2 issuer is the holder of G1": G2["issuer"] == G1["holder"],
 "G2 actions within may_delegate of G1": set(G2["actions"]) <= set(G1["may_delegate"]),
 "G2 delegates no further than G1": set(G2["may_delegate"]) <= set(G1["may_delegate"]),
 "G2 same listing": G2["listing"] == G1["listing"],
 "G2 candidates narrower": G1["candidates"] is None or set(G2["candidates"] or []) <= set(G1["candidates"]),
 "G2 ends no later than G1": G2["valid_until"] <= G1["valid_until"],
 "G2 keeps the evaluator": G2["evaluation_by"] == G1["evaluation_by"],
}
for k, v in chain.items(): line("chain  %-40s %s" % (k, "yes" if v else "NO"))
line("ref(G1) %s  ref(G2) %s" % (ref(G1), ref(G2)))

def read(exe_p, dec_p):
    e, d = load(exe_p), load(dec_p); why = []
    if not sig_ok(e, e["actor"]): return "fail", ["execution_signature"]
    if e["actor"] != G2["holder"] or e["grant_sha256"] != ref(G2): return "fail", ["not_last_grant"]
    x = e["executed"]; tgt = x["target"]
    pref = "listing:%s/candidate:" % G2["listing"]
    inner = x["action"] in G2["actions"] and tgt.startswith(pref) and tgt[len(pref):] in (G2["candidates"] or [])
    if not inner: return "fail", ["outside_grant"]
    why.append("within_grant")
    if e["decision_sha256"] != ref(d): return "fail", why + ["decision_not_in_hand"]
    if d["evaluator"] != G2["evaluation_by"] or not sig_ok(d, d["evaluator"]): return "fail", why + ["decision_signature"]
    if d["decision"] != "admit" or d["grant_sha256"] != ref(G2) or d["action"] != x["action"]: return "fail", why + ["not_admitted"]
    if "evaluated_action_digest" not in d: return "inconclusive", why + ["evaluation_not_bound"]
    if x.get("nonce") != d.get("nonce"): return "fail", why + ["nonce_mismatch"]
    dig = hashlib.sha256(canon({"grant_sha256": e["grant_sha256"], "action": x["action"], "target": tgt, "nonce": x["nonce"]})).hexdigest()
    return ("pass", why + ["executed_as_evaluated"]) if dig == d["evaluated_action_digest"] else ("fail", why + ["executed_other_than_evaluated"])

exp = load("expected.json")["cases"]; same = 0
for c in exp:
    v, w = read(c["execution"], c["decision"])
    ok = v == c["verdict"] and w == c["why"]; same += ok
    line("case   %-26s %-13s %-45s %s" % (c["execution"], v, ", ".join(w), "as expected" if ok else "DIFFERENT"))
line("cases: %d of %d as expected" % (same, len(exp)))
# own counter-check: the digest the decision carries belongs to C-17 and to no other candidate of G2
d = load("bound/decision.json")
for cand in G2["candidates"]:
    dg = hashlib.sha256(canon({"grant_sha256": ref(G2), "action": "read_profile", "target": "listing:L-1042/candidate:" + cand, "nonce": d["nonce"]})).hexdigest()
    line("counter-check digest for %s: %s" % (cand, "equals evaluated_action_digest" if dg == d["evaluated_action_digest"] else "different"))
# own counter-check: one changed byte in execution-A breaks the signature
e = load("bound/execution-A.json"); e2 = json.loads(json.dumps(e)); e2["executed"]["target"] += "x"
line("counter-check execution-A with changed target: signature %s" % ("holds" if sig_ok(e2, "screening.example") else "breaks"))

# 2. Live pair
L = load("live/LIVE.json")
run = os.path.normpath(os.path.join(EX, L["run"]))
def lr(p): return json.load(open(os.path.join(run, p), encoding="utf-8"))
adm, adm_a, exe, exe_a = lr(L["admission"]), lr(L["admission_anchored"]), lr(L["execution"]), lr(L["execution_anchored"])
con = json.load(open(os.path.normpath(os.path.join(EX, L["contract"])), encoding="utf-8"))
csha = hashlib.sha256(signed(con)).hexdigest()
line("live   contract sha256 of the signed bytes %s, equal to the full digest in the admission %s and in the execution %s" % (csha, csha == adm["contract_ref"]["contract_sha256"], csha == exe["contract_ref"]["contract_sha256"]))
line("live   decision of the admission: %s" % adm.get("decision"))
for p in con["parties"]:
    sg = [x for x in con["signatures"] if x.get("domain") == p["domain"]]
    line("live   contract signature %s (%s): %s" % (p["role"], p["domain"], "holds" if len(sg) == 1 and ed_ok(p["public_key_ed25519_b64"], sg[0]["signature"], signed(con)) else "DOES NOT HOLD"))
door = L["door_key"]["public_key_ed25519_b64"]
s = [x for x in adm["signatures"]]
line("live   door signature on the admission: %s (%d signature)" % ("holds" if len(s) == 1 and ed_ok(door, s[0].get("sig") or s[0].get("sig_b64"), signed(adm)) else "DOES NOT HOLD", len(s)))
contractor_pub = [p for p in con["parties"] if p["role"] == "contractor"][0]["public_key_ed25519_b64"]
se = [x for x in exe["signatures"] if x.get("role") == "contractor"]
line("live   contractor signature on the execution: %s" % ("holds" if len(se) == 1 and ed_ok(contractor_pub, se[0]["sig_b64"], signed(exe)) else "DOES NOT HOLD"))
adm_sha = hashlib.sha256(signed(adm)).hexdigest()
ar = exe["admission_ref"][0]
line("live   execution names the admission: %s" % ("yes" if ar["admission_sha256"] == adm_sha else "NO"))
x = ar["executed"]
bind = hashlib.sha256(canon({"contract_sha256": adm["contract_ref"]["contract_sha256"], "action": x["action"], "target": x["target"], "amount": x["amount"], "nonce": x["nonce"], "expiry_height": x["expiry_height"]})).hexdigest()
line("live   binding from the executed values = action_binding_digest of the admission: %s" % ("yes" if bind == adm["action_ref"]["action_binding_digest"] else "NO"))
line("live   execution and admission same nonce: %s" % ("yes" if x["nonce"] == adm["action_ref"]["nonce"] else "NO"))

def sha256d(b): return hashlib.sha256(hashlib.sha256(b).digest()).digest()
def target(bits):
    e, m = bits >> 24, bits & 0xffffff
    if m & 0x800000: return None
    return m << (8 * (e - 3)) if e >= 3 else m >> (8 * (3 - e))
view = json.load(open(os.path.join(EX, L["headers"]), encoding="utf-8"))["headers"]
floor = target(int(con["grant"]["finality"]["max_target_bits"], 16))
hd, prev, ok = {}, None, True
for h in view:
    raw = bytes.fromhex(h["hex"]); assert len(raw) == 80
    hid = sha256d(raw)
    t = target(struct.unpack("<I", raw[72:76])[0])
    if prev is not None and raw[4:36] != prev: ok = False
    if t is None or t > floor or int.from_bytes(hid, "little") > t: ok = False
    hd[h["height"]] = raw; prev = hid
hs = sorted(hd)
line("live   header view %d to %d: %d headers, linked and with proof of work within the floor %s: %s" % (hs[0], hs[-1], len(hs), con["grant"]["finality"]["max_target_bits"], "yes" if ok and hs == list(range(L["range"]["from"], L["range"]["to"] + 1)) else "NO"))
cv = adm["chain_view"]
line("live   chain_view names %d, sha256 of the header equal: %s" % (cv["height"], "yes" if hashlib.sha256(hd[cv["height"]]).hexdigest() == cv["header_sha256"] else "NO"))
def anchor(anch, plain, name):
    a = anch["anchor"]; raw = hd.get(a["height"])
    if raw is None: line("live   %s anchor in %d: header not in the view" % (name, a["height"])); return
    if sha256d(raw)[::-1].hex() != a["block_hash"]: line("live   %s: block_hash does not match the header" % name)
    cands = {"sha256(signed bytes)": hashlib.sha256(signed(plain)).digest(),
             "sha256(canonical with signatures)": hashlib.sha256(canon(plain)).digest(),
             "sha256(canonical without anchor of the anchored file)": hashlib.sha256(canon(without(anch, "anchor"))).digest()}
    hits = []
    for kn, m in cands.items():
        for op in a["proof"]:
            if op["op"] == "sha256": m = hashlib.sha256(m).digest()
            elif op["op"] == "hexlify": m = m.hex().encode("ascii")
            elif op["op"] == "append": m = m + bytes.fromhex(op["hex"])
            elif op["op"] == "prepend": m = bytes.fromhex(op["hex"]) + m
            else: m = None; break
        if m == raw[36:68]: hits.append(kn)
    line("live   %s anchored in block %d: %s" % (name, a["height"], ("yes" if hits else "NO")))
    for kn in cands: line("live     start %-52s %s" % (kn, "reaches the root" if kn in hits else "does not reach it"))
line("live   anchored files equal the plain ones without anchor: admission %s, execution %s" % (without(adm_a, "anchor") == adm, without(exe_a, "anchor") == exe))
anchor(adm_a, adm, "admission"); anchor(exe_a, exe, "execution")
import datetime
for hh in (cv["height"], exe_a["anchor"]["height"]):
    line("live   time in header %d: %s" % (hh, datetime.datetime.fromtimestamp(struct.unpack("<I", hd[hh][68:72])[0], datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")))
line("live   block hash %d: %s" % (hs[0], sha256d(hd[hs[0]])[::-1].hex()))
line("live   block hash %d: %s" % (hs[-1], sha256d(hd[hs[-1]])[::-1].hex()))
