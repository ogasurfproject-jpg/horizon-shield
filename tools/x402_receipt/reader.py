#!/usr/bin/env python3
"""An outside reader of the delivered-resource x402 payment receipt, standard library only.

The receipt is babyblueviper1/invinoveritas, examples/payment-receipt/delivered-resource (Apache-2.0): one real purchase
from an x402 seller on Base, governed by a signed verdict and closed by a signed receipt. HORIZON SHIELD wrote this reader
from the five files, their README and the author's published key; it shares no code with the author's check.py. It
decides the answer of every case of the TSUNAGI corpus x402-delivered-resource-v0 (build_corpus.py beside this file).

    python3 -I reader.py [DIR]        read terms.json, delivered_body.json, verdict.json, receipt.json and trace.json in DIR
                                      (default: the directory this file is in), one line per check; exit 0 when every check
                                      holds, 1 when one does not, 2 when a file cannot be read as JSON
    python3 -I reader.py --selftest   Keccak-256, BIP-340 and secp256k1 against known values

What it checks, offline:
  - the offer: terms_hash = sha256 over the accepted requirement in RFC 8785 (here, sorted keys and no whitespace)
  - the delivery: output_hash = sha256 over delivered_body.json, byte for byte
  - the verdict event: its NIP-01 id and BIP-340 signature, under the key the author publishes for pinning
    (keys/governance-pubkey.json, below), which the content also names; the signed action_binding_args_hash,
    action_binding_tool_hash and agent id against the bound args, tool and agent; decision_ref recomputed from
    decision_ref_preimage_fields (absent fields as null); a verdict that approves
  - the bound args against the offer: terms_hash, payTo, amount, network, asset and the resource URL
  - the EIP-3009 authorization in trace.json: nonce = decision_ref, its fields = the bound args, and the EIP-712 signature
    recovers the payer (domain from the offer: USD Coin, version 2, chain 8453, the token contract)
  - the receipt event: its NIP-01 id and BIP-340 signature under the same pinned key; the unsigned response.receipt equal
    to the signed content; no denial code; the settlement, hashes, idempotency key, parties and the verdict it names
  - trace.json and the receipt's request, against the files they repeat

What it does not: that the delivered bytes are a correct answer or that the seller sent them, anything on chain (the
receipt says what the issuer observed; this reader does not ask an RPC), the ML-DSA companion signature, the wall-clock
times in the README.
"""
import calendar
import hashlib
import json
import os
import sys

FILES = ("terms.json", "delivered_body.json", "verdict.json", "receipt.json", "trace.json")

# The key the author publishes "so a verifier can pin our key from a host other than the one serving the records"
# (keys/README.md): keys/governance-pubkey.json at babyblueviper1/invinoveritas 358ece05, sha256 c35939e3..., status
# active, valid from 2026-05-20T00:00:00Z, no end.
PINNED_KEY = "6786e18a864893a900bd9858e650f67ccc3513f248fed374b591e2ff6922fbb7"
PINNED_FROM = calendar.timegm((2026, 5, 20, 0, 0, 0))

# ---- secp256k1, BIP-340, ECDSA recovery -------------------------------------------------------------------------------
P = 2 ** 256 - 2 ** 32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
     0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)


def _add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and (a[1] + b[1]) % P == 0:
        return None
    if a == b:
        lam = 3 * a[0] * a[0] * pow(2 * a[1], -1, P) % P
    else:
        lam = (b[1] - a[1]) * pow(b[0] - a[0], -1, P) % P
    x = (lam * lam - a[0] - b[0]) % P
    return (x, (lam * (a[0] - x) - a[1]) % P)


def _mul(k, pt):
    out = None
    while k:
        if k & 1:
            out = _add(out, pt)
        pt = _add(pt, pt)
        k >>= 1
    return out


def _lift_x(x):
    if not 0 <= x < P:
        return None
    c = (pow(x, 3, P) + 7) % P
    y = pow(c, (P + 1) // 4, P)
    if y * y % P != c:
        return None
    return (x, y if y % 2 == 0 else P - y)


def _tagged(tag, msg):
    t = hashlib.sha256(tag.encode()).digest()
    return hashlib.sha256(t + t + msg).digest()


def bip340_verify(pub, msg, sig):
    """BIP-340 verification: pub 32 bytes (x only), msg 32 bytes, sig 64 bytes."""
    if len(pub) != 32 or len(msg) != 32 or len(sig) != 64:
        return False
    pt = _lift_x(int.from_bytes(pub, "big"))
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if pt is None or r >= P or s >= N:
        return False
    e = int.from_bytes(_tagged("BIP0340/challenge", sig[:32] + pub + msg), "big") % N
    R = _add(_mul(s, G), _mul(N - e, pt))
    return R is not None and R[1] % 2 == 0 and R[0] == r


def bip340_pubkey(seckey):
    return _mul(int.from_bytes(seckey, "big"), G)[0].to_bytes(32, "big")


def bip340_sign(seckey, msg, aux):
    """BIP-340 signing, used only to build the corpus's re-signed copies under a test key from a public label."""
    d0 = int.from_bytes(seckey, "big")
    if not 1 <= d0 < N:
        raise ValueError("secret key out of range")
    pt = _mul(d0, G)
    d = d0 if pt[1] % 2 == 0 else N - d0
    t = (d ^ int.from_bytes(_tagged("BIP0340/aux", aux), "big")).to_bytes(32, "big")
    px = pt[0].to_bytes(32, "big")
    k0 = int.from_bytes(_tagged("BIP0340/nonce", t + px + msg), "big") % N
    if k0 == 0:
        raise ValueError("nonce is zero")
    R = _mul(k0, G)
    k = k0 if R[1] % 2 == 0 else N - k0
    rx = R[0].to_bytes(32, "big")
    e = int.from_bytes(_tagged("BIP0340/challenge", rx + px + msg), "big") % N
    sig = rx + ((k + e * d) % N).to_bytes(32, "big")
    if not bip340_verify(px, msg, sig):
        raise ValueError("the signature does not verify")
    return sig


def ecrecover(digest, sig65):
    """The Ethereum address that signed digest (65 bytes r, s, v with v 27 or 28, s in the lower half), or None."""
    if len(sig65) != 65:
        return None
    r, s, v = int.from_bytes(sig65[:32], "big"), int.from_bytes(sig65[32:64], "big"), sig65[64]
    if v not in (27, 28) or not 1 <= r < N or not 1 <= s <= N // 2:
        return None
    R = _lift_x(r)
    if R is None:
        return None
    if R[1] % 2 != v - 27:
        R = (R[0], P - R[1])
    e = int.from_bytes(digest, "big") % N
    Q = _mul(pow(r, -1, N), _add(_mul(s, R), _mul((N - e) % N, G)))
    if Q is None:
        return None
    return "0x" + keccak256(Q[0].to_bytes(32, "big") + Q[1].to_bytes(32, "big"))[12:].hex()


# ---- Keccak-256 (the original padding, as Ethereum uses it, not SHA3-256) ------------------------------------------------
_M64 = (1 << 64) - 1
_ROT = ((0, 36, 3, 41, 18), (1, 44, 10, 45, 2), (62, 6, 43, 15, 61), (28, 55, 25, 21, 56), (27, 20, 39, 8, 14))  # [x][y]


def _round_constants():
    out, R = [], 1
    for _ in range(24):
        rc = 0
        for j in range(7):
            R = ((R << 1) ^ ((R >> 7) * 0x71)) % 256
            if R & 2:
                rc |= 1 << ((1 << j) - 1)
        out.append(rc)
    return out


_RC = _round_constants()


def _rol(v, n):
    return ((v << n) | (v >> (64 - n))) & _M64 if n else v


def _keccak_f(st):
    for rc in _RC:
        C = [st[x] ^ st[x + 5] ^ st[x + 10] ^ st[x + 15] ^ st[x + 20] for x in range(5)]
        D = [C[(x - 1) % 5] ^ _rol(C[(x + 1) % 5], 1) for x in range(5)]
        A = [st[i] ^ D[i % 5] for i in range(25)]
        B = [0] * 25
        for x in range(5):
            for y in range(5):
                B[y + 5 * ((2 * x + 3 * y) % 5)] = _rol(A[x + 5 * y], _ROT[x][y])
        for x in range(5):
            for y in range(5):
                st[x + 5 * y] = B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y]) & B[(x + 2) % 5 + 5 * y])
        st[0] ^= rc


def keccak256(data):
    rate = 136
    msg = bytearray(data) + b"\x01"
    while len(msg) % rate:
        msg.append(0)
    msg[-1] |= 0x80
    st = [0] * 25
    for off in range(0, len(msg), rate):
        for i in range(rate // 8):
            st[i] ^= int.from_bytes(msg[off + 8 * i:off + 8 * i + 8], "little")
        _keccak_f(st)
    return b"".join(st[i].to_bytes(8, "little") for i in range(4))


# ---- EIP-712 for EIP-3009 transferWithAuthorization ------------------------------------------------------------------
_DOMAIN = b"EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
_TWA = b"TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"


def _word_address(a):
    b = bytes.fromhex(_hex(a))
    if len(b) != 20:
        raise ValueError("not a 20-byte address: %r" % a)
    return b"\x00" * 12 + b


def _word_uint(v):
    n = int(str(v), 10)
    if not 0 <= n < 2 ** 256:
        raise ValueError("not a uint256: %r" % v)
    return n.to_bytes(32, "big")


def eip3009_digest(name, version, chain_id, contract, auth):
    domain = keccak256(keccak256(_DOMAIN) + keccak256(name.encode()) + keccak256(version.encode())
                       + _word_uint(chain_id) + _word_address(contract))
    nonce = bytes.fromhex(_hex(auth["nonce"]))
    if len(nonce) != 32:
        raise ValueError("the nonce is not 32 bytes")
    struct = keccak256(keccak256(_TWA) + _word_address(auth["from"]) + _word_address(auth["to"]) + _word_uint(auth["value"])
                       + _word_uint(auth["validAfter"]) + _word_uint(auth["validBefore"]) + nonce)
    return keccak256(b"\x19\x01" + domain + struct)


# ---- RFC 8785 (JCS) for the values these files hold, and the NIP-01 serialization ----------------------------------------
_ESC = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t"}


def _jcs_str(s):
    out = []
    for ch in s:
        o = ord(ch)
        if ch in _ESC:
            out.append(_ESC[ch])
        elif o < 0x20 or 0xD800 <= o <= 0xDFFF:
            out.append("\\u%04x" % o)
        else:
            out.append(ch)
    return '"' + "".join(out) + '"'


def jcs(v):
    """RFC 8785 for null, booleans, strings, safe integers, arrays and objects; anything else is refused, not guessed."""
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, int):
        if abs(v) > 2 ** 53 - 1:
            raise ValueError("an integer outside the safe range")
        return str(v)
    if isinstance(v, str):
        return _jcs_str(v)
    if isinstance(v, list):
        return "[" + ",".join(jcs(x) for x in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
        return "{" + ",".join(_jcs_str(k) + ":" + jcs(v[k]) for k in keys) + "}"
    raise ValueError("a value this reader does not canonicalize: %s" % type(v).__name__)


_NIP01_ESC = {"\n": "\\n", '"': '\\"', "\\": "\\\\", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f"}


def _nip01(v):
    if isinstance(v, str):
        return '"' + "".join(_NIP01_ESC.get(ch, ch) for ch in v) + '"'
    if isinstance(v, bool) or v is None:
        raise ValueError("not in a NIP-01 event")
    if isinstance(v, int):
        return str(v)
    if isinstance(v, list):
        return "[" + ",".join(_nip01(x) for x in v) + "]"
    raise ValueError("not in a NIP-01 event")


def nip01_id(e):
    """sha256 of [0, pubkey, created_at, kind, tags, content], escaped as NIP-01 says and nothing else."""
    return hashlib.sha256(_nip01([0, e["pubkey"], e["created_at"], e["kind"], e["tags"], e["content"]]).encode("utf-8")).hexdigest()


def sha(b):
    return "sha256:" + hashlib.sha256(b).hexdigest()


def _hex(s):
    s = str(s)
    return s[2:] if s[:2].lower() == "0x" else s


def _ref_hex(ref):
    """The 64 hex of a decision_ref ("sha256:<hex>") or of a 0x nonce, in lower case."""
    s = str(ref)
    return (s.split(":", 1)[1] if s.startswith("sha256:") else _hex(s)).lower()


def _lc(a):
    return str(a).lower()


# ---- the checks ------------------------------------------------------------------------------------------------------
def load(d):
    """{name: parsed JSON} for the four JSON files and the body's bytes under "delivered_body.json"."""
    f = {}
    for name in FILES:
        raw = open(os.path.join(d, name), "rb").read()
        f[name] = raw if name == "delivered_body.json" else json.loads(raw.decode("utf-8"))
    return f


def _event_ok(e, need_key):
    sig_ok = False
    try:
        sig_ok = bip340_verify(bytes.fromhex(e["pubkey"]), bytes.fromhex(e["id"]), bytes.fromhex(e["sig"]))
    except ValueError:
        pass
    return nip01_id(e) == e["id"], sig_ok, e["pubkey"] == need_key


def checks(f):
    """[(name, holds, detail)], every check, in order. A check whose fields are missing or malformed does not hold."""
    out = []

    def c(name, fn):
        try:
            ok, detail = fn()
        except Exception as x:  # a missing or malformed field fails its check, never the reader
            ok, detail = False, "cannot be read: %s: %s" % (type(x).__name__, str(x)[:120])
        out.append((name, bool(ok), detail))

    terms, body, verdict, receipt, trace = (f[n] for n in FILES)
    acc = terms["accepted"]
    ab = verdict["action_binding"]
    args = ab["args"]
    ve = verdict["proof_event"]
    vc = json.loads(ve["content"])
    resp = receipt["response"]
    re_ = resp["event"]
    rc = json.loads(re_["content"])
    step = {s["step"]: s for s in trace}
    auth = step["authorization_signed"]["authorization"]
    terms_hash = sha(jcs(acc).encode("utf-8"))
    output_hash = sha(body)
    dref = _ref_hex(vc["decision_ref"])
    tx = step["delivered"]["settlement"]["transaction"]

    c("offer: terms_hash recomputes from the accepted requirement", lambda: (terms["terms_hash"] == terms_hash, terms_hash))
    c("delivery: output_hash is the sha256 of delivered_body.json, and trace.json says the same",
      lambda: (step["delivered"]["output_hash"] == output_hash, output_hash))
    vid, vsig, vkey = _event_ok(ve, PINNED_KEY)
    c("verdict event: NIP-01 id", lambda: (vid, ve["id"]))
    c("verdict event: BIP-340 signature over that id", lambda: (vsig, ""))
    c("verdict event: signed by the key the author publishes, which the content names, within its window",
      lambda: (vkey and vc["verifier_pubkey"] == vc["key_id"] == ve["pubkey"] and ve["created_at"] >= PINNED_FROM, ve["pubkey"]))
    c("verdict: signed action_binding_args_hash = sha256(JCS(bound args))",
      lambda: (vc["action_binding_args_hash"] == sha(jcs(args).encode("utf-8")), vc["action_binding_args_hash"]))
    c("verdict: signed action_binding_tool_hash = sha256(tool)",
      lambda: (vc["action_binding_tool_hash"] == sha(ab["tool"].encode("utf-8")), ab["tool"]))
    c("verdict: signed action_binding_agent_id = agent_id", lambda: (vc["action_binding_agent_id"] == ab["agent_id"], ab["agent_id"]))
    c("verdict: decision_ref recomputes from its preimage fields (absent as null)",
      lambda: (vc["decision_ref"] == sha(jcs({k: vc.get(k) for k in vc["decision_ref_preimage_fields"]}).encode("utf-8")), vc["decision_ref"]))
    c("verdict: it approves, and the unsigned copy says the same",
      lambda: (vc["verdict"] in ("approve", "approve_with_concerns") and verdict["verdict"] == vc["verdict"], vc["verdict"]))
    c("bound args: terms_hash is the offer's", lambda: (args["terms_hash"] == terms_hash == terms["terms_hash"], args["terms_hash"]))
    c("bound args: payee and amount are the offer's",
      lambda: (_lc(args["to"]) == _lc(acc["payTo"]) and args["amount_atomic"] == str(acc["amount"]), "%s %s" % (args["to"], args["amount_atomic"])))
    c("bound args: chain and token are the offer's network and asset",
      lambda: (args["chain"] == acc["network"] and _lc(args["token"]) == _lc(acc["asset"]), "%s %s" % (acc["network"], acc["asset"])))
    c("bound args: resource URL is the offer's", lambda: (args["resource_url"] == terms["resource"]["url"], args["resource_url"]))
    c("authorization: nonce = decision_ref", lambda: (_ref_hex(auth["nonce"]) == dref, auth["nonce"]))
    c("authorization: from, to, value and validity window = the bound args",
      lambda: ((_lc(auth["from"]), _lc(auth["to"]), str(auth["value"]), str(auth["validAfter"]), str(auth["validBefore"]))
               == (_lc(args["from"]), _lc(args["to"]), args["amount_atomic"], args["valid_after"], args["valid_before"]), ""))

    def signer():
        chain = args["chain"].split(":")
        if chain[0] != "eip155":
            return False, "not an EVM chain: %s" % args["chain"]
        dig = eip3009_digest(acc["extra"]["name"], acc["extra"]["version"], int(chain[1]), args["token"], auth)
        who = ecrecover(dig, bytes.fromhex(_hex(step["authorization_signed"]["signature"])))
        return who is not None and who == _lc(args["from"]), str(who)
    c("authorization: the EIP-712 signature recovers the payer", signer)

    rid, rsig, rkey = _event_ok(re_, PINNED_KEY)
    c("receipt event: NIP-01 id", lambda: (rid, re_["id"]))
    c("receipt event: BIP-340 signature over that id", lambda: (rsig, ""))
    c("receipt event: signed by the verdict's key, the one the author publishes, which the content names",
      lambda: (rkey and re_["pubkey"] == ve["pubkey"] and rc["issuer_key_id"] == "bip340:" + re_["pubkey"]
               and rc["key_id"] == rc["verifier_pubkey"] == re_["pubkey"], re_["pubkey"]))
    c("receipt: the unsigned response.receipt is the signed content, and content_sha256 is its hash",
      lambda: (resp["receipt"] == rc and resp["content_sha256"] == hashlib.sha256(re_["content"].encode("utf-8")).hexdigest(), ""))
    c("receipt: no denial", lambda: (rc["denial_code"] is None and rc["denial_codes"] == [] and rc["denial_reason"] is None,
                                     json.dumps(rc.get("denial_codes"))))
    c("receipt: paid, output recorded, settlement valid, amount and payee observed",
      lambda: (rc["job_state"] == "paid_output_recorded" and rc["settlement_status"] == "valid" and rc["amount_matches"] is True
               and rc["payee_matches"] is True and rc["authorization_used_on_chain"] is True, rc["job_state"]))
    c("receipt: the settlement is the transaction trace.json names, and the one asked about",
      lambda: (_lc(rc["settlement_id"]) == _lc(tx) == _lc(step["tx_confirmed"]["tx"]) == _lc(receipt["request"]["tx_hash"])
               and step["delivered"]["settlement"]["success"] is True and step["delivered"]["settlement"]["network"] == args["chain"], tx))
    c("receipt: terms_hash and output_hash are the recomputed ones, in the signed content and in the request",
      lambda: (rc["terms_hash"] == receipt["request"]["terms_hash"] == terms_hash
               and rc["output_hash"] == receipt["request"]["output_hash"] == output_hash, ""))
    c("receipt: idempotency key and replay nonce = decision_ref",
      lambda: (_ref_hex(rc["idempotency_key"]) == _ref_hex(rc["replay_nonce"]) == dref, rc["idempotency_key"]))
    c("receipt: payee, payer, network, asset, amounts, endpoint and window are the bound ones",
      lambda: (_lc(rc["payee"]) == _lc(rc["observed_payee"]) == _lc(args["to"]) and _lc(rc["payer"]) == _lc(args["from"])
               and rc["network"] == args["chain"] and _lc(rc["asset"]) == _lc(args["token"])
               and rc["expected_amount"] == rc["observed_amount"] == args["amount_atomic"]
               and rc["endpoint"] == args["resource_url"] and rc["authorization_valid_before"] == args["valid_before"], ""))
    c("receipt: it names this verdict, and was asked for this verdict event and these args",
      lambda: (rc["facilitator_verdict"]["decision_ref"] == vc["decision_ref"] and rc["facilitator_verdict"]["verdict_event_id"] == ve["id"]
               and rc["facilitator_verdict"]["verdict"] == vc["verdict"] and rc["facilitator_verdict"]["allows_payment"] is True
               and receipt["request"]["event"] == ve and receipt["request"]["args"] == args, ""))
    c("trace: the challenge, verdict and receipt steps repeat the files",
      lambda: (step["challenge"]["terms_hash"] == terms_hash and _lc(step["challenge"]["pay_to"]) == _lc(acc["payTo"])
               and str(step["challenge"]["amount_atomic"]) == str(acc["amount"]) and _lc(step["challenge"]["payer"]) == _lc(args["from"])
               and step["verdict"]["event_id"] == ve["id"] and step["verdict"]["decision_ref"] == vc["decision_ref"]
               and step["verdict"]["args_hash"] == vc["action_binding_args_hash"] and step["verdict"]["verdict"] == vc["verdict"]
               and step["receipt"]["event_id"] == re_["id"] and step["receipt"]["denial_codes"] == rc["denial_codes"]
               and step["receipt"]["job_state"] == rc["job_state"] and step["delivered"]["http_status"] == 200, ""))
    return out


def failed(f):
    return [name for name, ok, _ in checks(f) if not ok]


# ---- self test against known values ----------------------------------------------------------------------------------
def selftest():
    n = 0
    assert _RC[0] == 1 and _RC[1] == 0x8082 and _RC[23] == 0x8000000080008008; n += 1
    assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"; n += 1
    assert keccak256(b"abc").hex() == "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"; n += 1
    assert keccak256(b"a" * 135).hex() != keccak256(b"a" * 136).hex(); n += 1   # the block edge, both paddings
    assert keccak256(_TWA).hex() == "7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267"; n += 1
    # BIP-340 test vector 0 of the BIP (secret key 3, aux and message all zero)
    sk = (3).to_bytes(32, "big")
    pk = bip340_pubkey(sk)
    assert pk.hex() == "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9"; n += 1
    sig = bip340_sign(sk, b"\x00" * 32, b"\x00" * 32)
    assert sig.hex() == ("e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca8215"
                         "25f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0"); n += 1
    assert bip340_verify(pk, b"\x00" * 32, sig) and not bip340_verify(pk, b"\x01" + b"\x00" * 31, sig); n += 1
    assert jcs({"b": [1, None, True], "a": "é\n"}) == '{"a":"é\\n","b":[1,null,true]}'; n += 1
    try:
        jcs({"x": 1.5}); raise AssertionError("a float was canonicalized")
    except ValueError:
        n += 1
    print("selftest: %d checks pass" % n)
    return 0


def main(argv):
    if argv[:1] == ["--selftest"]:
        return selftest()
    d = argv[0] if argv else os.path.dirname(os.path.abspath(__file__))
    try:
        f = load(d)
    except (OSError, ValueError) as x:
        print("cannot read the files in %s: %s" % (d, x))
        return 2
    res = checks(f)
    for name, ok, detail in res:
        print(("PASS " if ok else "FAIL ") + name + ("  (%s)" % detail if detail and not ok else ""))
    bad = [r for r in res if not r[1]]
    print("ALL PASS (%d checks)" % len(res) if not bad else "%d OF %d CHECKS FAILED" % (len(bad), len(res)))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
