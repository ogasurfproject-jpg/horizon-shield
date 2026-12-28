"""drand beacon, checked offline: one round of drand's chained BLS beacon (scheme pedersen-bls-chained, the
League of Entropy "default" network), with no network and no trust in the chain information file.

    nenrin-verify drand-beacon RECORD --chain-info INFO.json [--previous-signature HEX]
    nenrin-verify drand-vectors VECTORS.json

RECORD is a JSON object with a "beacon" member, a JSON Lines file whose first line has one (an OCTA journal's
EPOCH_START), or a beacon object itself: {"chain_hash", "round", "round_time", "randomness", "signature"} and, when
the producer kept it, "previous_signature". INFO.json is drand's chain information (GET /info of any drand relay):
{"public_key", "period", "genesis_time", "groupHash", "schemeID", "metadata": {"beaconID"}} (a top-level
"beaconID" is read first when present).

What is checked, in order (nothing is skipped silently; a check that cannot be made is a problem, never a pass):
  1 chain     sha256(period as uint32 BE || genesis_time as int64 BE || public_key || groupHash, and the beaconID's
              bytes unless it is "default" or empty) must equal the chain_hash the record itself carries. This is
              drand's chain.Info.Hash (drand/drand common/chain/info.go). The public key is then the one the record
              names; the information file is only an input.
  2 scheme    only pedersen-bls-chained is checked here. Any other scheme is refused, not guessed at.
  3 time      round_time = genesis_time + (round - 1) x period.
  4 random    randomness = sha256(signature).
  5 signature BLS on BLS12-381: public key in G1 (48 bytes), signature in G2 (96 bytes), message sha256(previous
              signature || round as uint64 BE), hash to G2 with DST BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_.
              The previous signature is an input that needs no trust: the signature verifies under one previous
              signature only (sha256 is collision resistant), so a wrong one fails rather than passes.
  6 controls  the same signature must not verify for the next round, nor with one bit of the previous signature
              changed. A check that cannot fail would be no check.
The BLS arithmetic is py_ecc's (pip install 'nenrin-verify[drand]'). Without it, steps 1 to 4 still run and the
report says the signature was not checked; it never says it held.
"""
import hashlib, json, re, struct, sys

SCHEMA = "nenrin-drand-beacon-v0"
SCHEME = "pedersen-bls-chained"
DST = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_"
DOES_NOT_ESTABLISH = [
    "that the drand network was honest: a valid signature shows the drand group's key signed this round",
    "that the record was written at round_time: a beacon bounds a record from below only if the record could not "
    "have been made without it",
    "anything about a scheme other than pedersen-bls-chained",
]
HEX = set("0123456789abcdef")


def _hex(x, nbytes):
    return isinstance(x, str) and len(x) == 2 * nbytes and set(x) <= HEX


SAFE = 2 ** 53 - 1   # integers are read as JSON numbers within +-(2^53 - 1), as JavaScript reads them; 30.0 is 30


def _int(x):
    if type(x) is float and x.is_integer():
        x = int(x)
    return type(x) is int and -SAFE <= x <= SAFE


def _n(x):
    return int(x) if _int(x) else None


def chain_hash(info):
    """drand's chain.Info.Hash for this information, as lowercase hex."""
    h = hashlib.sha256()
    h.update(struct.pack(">I", info["period"]))
    h.update(struct.pack(">q", info["genesis_time"]))
    h.update(bytes.fromhex(info["public_key"]))
    h.update(bytes.fromhex(info["groupHash"]))
    bid = info.get("beaconID")
    if bid not in (None, "", "default"):
        h.update(re.sub("[\ud800-\udfff]", "\ufffd", bid).encode("utf-8"))   # as TextEncoder writes a lone surrogate
    return h.hexdigest()


def message(previous_signature, rnd):
    return hashlib.sha256(previous_signature + struct.pack(">Q", rnd)).digest()


def py_ecc_verify():
    """the BLS verify of py_ecc (G2Basic), or None when py_ecc is not installed"""
    try:
        from py_ecc.bls import G2Basic
    except ImportError:
        return None

    def verify(public_key, msg, signature):
        try:
            return bool(G2Basic.Verify(public_key, msg, signature))
        except Exception:  # a malformed point is a signature that does not verify
            return False
    return verify


def check(beacon, info, previous_signature=None, verify="py_ecc"):
    """-> the report. beacon and info are parsed JSON objects; previous_signature is hex or None (then the beacon's
    own previous_signature is used). verify is a function (public_key, message, signature) -> bool, "py_ecc", or
    None to check everything but the signature."""
    if verify == "py_ecc":
        verify = py_ecc_verify()
    rep = {"schema": SCHEMA, "round": None, "scheme": None, "beacon_id": None, "previous_signature_from": None,
           "chain_hash": {"from_chain_info": None, "in_record": None, "matches": False},
           "round_time": {"in_record": None, "by_formula": None, "matches": False},
           "randomness_is_sha256_of_signature": False, "signature_checked": False, "signature_valid": None,
           "controls": {"next_round_rejected": None, "altered_previous_rejected": None},
           "problems": [], "ok": False, "does_not_establish": DOES_NOT_ESTABLISH}
    P = rep["problems"]
    if not isinstance(beacon, dict):
        P.append("no_beacon")
        return rep
    if not isinstance(info, dict):
        P.append("no_chain_info")
        return rep
    rnd, rt = _n(beacon.get("round")), _n(beacon.get("round_time"))
    rep["round"] = rnd
    rep["scheme"] = info.get("schemeID") if isinstance(info.get("schemeID"), str) else None
    meta = info.get("metadata")
    if "beaconID" in info:
        bid = info["beaconID"]
    elif isinstance(meta, dict) and "beaconID" in meta:
        bid = meta["beaconID"]
    else:
        bid = "default"
    rep["beacon_id"] = bid if isinstance(bid, str) else None
    if previous_signature is None and "previous_signature" in beacon:
        previous_signature, rep["previous_signature_from"] = beacon.get("previous_signature"), "record"
    elif previous_signature is not None:
        rep["previous_signature_from"] = "argument"
    good_info = True
    for k, n in (("public_key", 48), ("groupHash", 32)):
        if not _hex(info.get(k), n):
            P.append("chain_info_bad:%s" % k)
            good_info = False
    period, genesis = _n(info.get("period")), _n(info.get("genesis_time"))
    for k, v in (("period", period), ("genesis_time", genesis)):
        if v is None:
            P.append("chain_info_bad:%s" % k)
            good_info = False
    if good_info and not 0 < period < 2 ** 32:
        P.append("chain_info_bad:period")
        good_info = False
    if not isinstance(rep["beacon_id"], str):
        P.append("chain_info_bad:beaconID")
        good_info = False
    good_beacon = True
    for k, n in (("chain_hash", 32), ("randomness", 32), ("signature", 96)):
        if not _hex(beacon.get(k), n):
            P.append("beacon_bad:%s" % k)
            good_beacon = False
    if not (rnd is not None and rnd >= 1):
        P.append("beacon_bad:round")
        good_beacon = False
    if rt is None:
        P.append("beacon_bad:round_time")
        good_beacon = False
    if previous_signature is None:
        P.append("no_previous_signature")
    elif not _hex(previous_signature, 96):
        P.append("previous_signature_bad")
    if rep["scheme"] != SCHEME:
        P.append("scheme_not_checked_here")
    if good_info:
        rep["chain_hash"]["from_chain_info"] = chain_hash(dict(info, period=period, genesis_time=genesis, beaconID=bid))
    if _hex(beacon.get("chain_hash"), 32):
        rep["chain_hash"]["in_record"] = beacon["chain_hash"]
    rep["chain_hash"]["matches"] = bool(good_info and rep["chain_hash"]["from_chain_info"] == rep["chain_hash"]["in_record"])
    if good_info and not rep["chain_hash"]["matches"]:
        P.append("chain_hash_mismatch")
    if good_info and rnd is not None and rnd >= 1 and rt is not None:
        rep["round_time"]["in_record"] = rt
        f = genesis + (rnd - 1) * period
        if -SAFE <= f <= SAFE:
            rep["round_time"]["by_formula"] = f
            rep["round_time"]["matches"] = rt == f
            if not rep["round_time"]["matches"]:
                P.append("round_time_mismatch")
        else:
            P.append("round_time_out_of_range")
    if _hex(beacon.get("signature"), 96) and _hex(beacon.get("randomness"), 32):
        rep["randomness_is_sha256_of_signature"] = hashlib.sha256(bytes.fromhex(beacon["signature"])).hexdigest() == beacon["randomness"]
        if not rep["randomness_is_sha256_of_signature"]:
            P.append("randomness_mismatch")
    ready = (good_info and good_beacon and rep["chain_hash"]["matches"] and rep["scheme"] == SCHEME
             and _hex(previous_signature, 96))
    if ready and verify is None:
        P.append("signature_not_checked:install nenrin-verify[drand]")
    if ready and verify is not None:
        pk, sig, prev = bytes.fromhex(info["public_key"]), bytes.fromhex(beacon["signature"]), bytes.fromhex(previous_signature)
        rep["signature_checked"] = True
        rep["signature_valid"] = bool(verify(pk, message(prev, rnd), sig))
        if not rep["signature_valid"]:
            P.append("signature_invalid")
        altered = prev[:-1] + bytes([prev[-1] ^ 1])
        rep["controls"]["next_round_rejected"] = not verify(pk, message(prev, rnd + 1), sig)
        rep["controls"]["altered_previous_rejected"] = not verify(pk, message(altered, rnd), sig)
        if rep["signature_valid"] and not (rep["controls"]["next_round_rejected"] and rep["controls"]["altered_previous_rejected"]):
            P.append("control_not_rejected")
    rep["ok"] = bool(ready and rep["signature_valid"] and rep["round_time"]["matches"]
                     and rep["randomness_is_sha256_of_signature"] and rep["controls"]["next_round_rejected"]
                     and rep["controls"]["altered_previous_rejected"] and not P)
    return rep


def canonical(rep):
    return json.dumps(rep, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def read_beacon(raw):
    """a beacon from a record's bytes: a JSON object with "beacon", a JSON Lines file whose first line has one, or a
    beacon object. -> (beacon or None, problem or None)"""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return None, "record_not_utf8"
    try:
        obj = json.loads(text)
    except ValueError:
        try:
            obj = json.loads(text.split("\n", 1)[0])
        except ValueError:
            return None, "record_not_json"
    if isinstance(obj, dict) and isinstance(obj.get("beacon"), dict):
        return obj["beacon"], None
    if isinstance(obj, dict) and "signature" in obj and "round" in obj:
        return obj, None
    return None, "record_has_no_beacon"


def run_vectors(vectors, verify="py_ecc"):
    """-> (passed, total, lines): each case's report against its expected fields"""
    if verify == "py_ecc":
        verify = py_ecc_verify()
    passed, lines = 0, []
    for c in vectors["cases"]:
        rep = check(c["beacon"], json.loads(c["chain_info_json"]), c.get("previous_signature"), verify)
        want = c["expect"]
        if verify is None and want.get("signature_checked"):
            lines.append("%s %s (signature not checked: py_ecc absent)" % ("skip", c["name"]))
            continue
        bad = [k for k, v in want.items() if _get(rep, k) != v]
        if bad:
            lines.append("FAIL %s: %s" % (c["name"], ", ".join("%s=%r want %r" % (k, _get(rep, k), want[k]) for k in bad)))
        else:
            passed += 1
            lines.append("ok   %s" % c["name"])
    return passed, len(vectors["cases"]), lines


def _get(rep, key):
    v = rep
    for part in key.split("."):
        v = v.get(part) if isinstance(v, dict) else None
    return v


def main(argv):
    if argv and argv[0] == "drand-vectors":
        if len(argv) != 2:
            print("usage: nenrin-verify drand-vectors VECTORS.json", file=sys.stderr)
            return 2
        verify = py_ecc_verify()
        with open(argv[1], encoding="utf-8") as f:
            vec = json.load(f)
        passed, total, lines = run_vectors(vec, verify)
        for l in lines:
            print(l)
        checked = sum(1 for c in vec["cases"] if not (verify is None and c["expect"].get("signature_checked")))
        print("%d/%d drand vectors give the expected verdict (python%s)" % (passed, checked, "" if verify else ", py_ecc absent: %d signature cases not run" % (total - checked)))
        return 0 if passed == checked else 1
    args, info_path, prev = argv[1:], None, None
    rest = []
    i = 0
    while i < len(args):
        if args[i] == "--chain-info" and i + 1 < len(args):
            info_path, i = args[i + 1], i + 2
        elif args[i] == "--previous-signature" and i + 1 < len(args):
            prev, i = args[i + 1].lower(), i + 2
        else:
            rest.append(args[i])
            i += 1
    if len(rest) != 1 or info_path is None:
        print("usage: nenrin-verify drand-beacon RECORD --chain-info INFO.json [--previous-signature HEX]", file=sys.stderr)
        return 2
    with open(rest[0], "rb") as f:
        beacon, why = read_beacon(f.read())
    with open(info_path, encoding="utf-8") as f:
        info = json.load(f)
    rep = check(beacon, info, prev, "py_ecc")
    if why:
        rep["problems"].insert(0, why)
    text = json.dumps(rep, indent=2, sort_keys=True, ensure_ascii=False)
    print(re.sub("[\ud800-\udfff]", lambda m: "\\u%04x" % ord(m.group()), text))   # as JSON.stringify writes a lone surrogate
    if not rep["signature_checked"] and not why and "signature_not_checked:install nenrin-verify[drand]" in rep["problems"]:
        return 3
    return 0 if rep["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
