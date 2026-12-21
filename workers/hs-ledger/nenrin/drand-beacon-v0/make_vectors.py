#!/usr/bin/env python3
"""Writes vectors.json: one real round of drand's default network, as an OCTA journal carried it, and the ways it can be
broken. Standard library only; no network. The inputs are written into this file, with where each came from.

    python3 -I make_vectors.py            (writes vectors.json beside this file)
    python3 -I make_vectors.py --check    (exit 1 unless vectors.json is what this writes)

Each case's "expect" is the report the checker must give. The signature cases are written with an oracle that says a
signature holds for exactly one (public key, message, signature): the real round. Under BLS that is what a correct
verifier answers, since every other case changes the message, the key or the signature. CI runs the cases through the
real BLS of both packages (py_ecc in Python, @noble/curves in JavaScript), so an expectation that is wrong is a red run.
"""
import copy, hashlib, importlib.util, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("drand_beacon", os.path.join(HERE, "../sdk-python/src/nenrin_verify/drand_beacon.py"))
D = importlib.util.module_from_spec(spec)
spec.loader.exec_module(D)

SOURCES = {
    "beacon": "EPOCH_START.beacon of examples/beacon-sample/2026-12-21-sample-journal.jsonl in "
              "https://github.com/MattyIceMatrix/vlc-1 at commit c3799e984552d97f3dfa8015fc8ba5fe4600bb59 (MIT; a sample "
              "day the author published outside live/ to try a beacon; file sha256 "
              "5f1fefd62908330b1cba94f874842334595b42d5f1a3a5f3dcf8997d7b089fd0). Only the beacon is used here.",
    "previous_signature": "the signature of round 6746005 of drand's default network, as https://api.drand.sh/public/6746005 "
                          "serves it; it is also round 6746006's previous_signature there",
    "chain_info_json": "the bytes https://api.drand.sh/info served for drand's default network (League of Entropy); its "
                       "chain hash is recomputed by every case, so the file is not trusted",
    "chain_hash_rule": "drand/drand common/chain/info.go Info.Hash at commit 6beb49e49b3224ca4ec8a0753fb427ae04832431: "
                       "period uint32 BE, genesis int64 BE, public key, genesis seed (groupHash), and the beacon ID unless "
                       "it is default or empty",
}
BEACON = {
    "chain_hash": "8990e7a9aaed2ffed73dbd7092123d6f289930540d7651336225dc172e51b2ce",
    "randomness": "39c5de73c0773a91a7ae55a696f584aae5885da1e371095db1eeddf4dce00130",
    "round": 6746006,
    "round_time": 1797811200,
    "signature": "a8a1ca9b71625822f61ba8f6b13b92d702510390c00bca4090d8869f97346ae84346ca698c875de3d7fdbc34ac4b0900"
                 "01424e1e64becda3595ed85b083a0563e202bd7ebedc9a2be45d002e37bcd7bc16edb96667b931cd915bf1712260bc4a",
    "v": "octa.beacon.drand.v1",
}
# the bytes https://api.drand.sh/info served on 2026-12-22 (beaconID is under metadata there)
INFO_JSON = '{"public_key":"868f005eb8e6e4ca0a47c8a77ceaa5309a47978a7c71bc5cce96366b5d7a569937c529eeda66c7293784a9402801af31","period":30,"genesis_time":1595431050,"hash":"8990e7a9aaed2ffed73dbd7092123d6f289930540d7651336225dc172e51b2ce","groupHash":"176f93498eac9ca337150b46d21dd58673ea4e3581185f869672e59fa4cb390a","schemeID":"pedersen-bls-chained","metadata":{"beaconID":"default"}}'  # gitleaks:allow (a public BLS key, the drand network's)
INFO = json.loads(INFO_JSON)


def flip(h, i=-1):
    b = bytearray(bytes.fromhex(h))
    b[i] ^= 1
    return b.hex()


def cases(prev):
    B, I = BEACON, INFO
    out = []

    def add(name, why, beacon=B, info=I, previous=prev, **edits):
        text = INFO_JSON if info is I else json.dumps(info, separators=(",", ":"), ensure_ascii=False)
        out.append({"name": name, "why": why, "beacon": copy.deepcopy(beacon), "chain_info_json": text,
                    "previous_signature": previous})
    add("round_6746006", "the round as the journal carried it, the previous signature given beside it")
    add("previous_signature_in_record", "the same, with previous_signature carried in the beacon itself",
        beacon=dict(B, previous_signature=prev), previous=None)
    add("signature_bit_flipped", "one bit of the signature changed", beacon=dict(B, signature=flip(B["signature"])))
    add("previous_signature_bit_flipped", "one bit of the previous signature changed", previous=flip(prev))
    add("next_round", "the same signature claimed for the next round", beacon=dict(B, round=B["round"] + 1, round_time=B["round_time"] + 30))
    add("round_time_off_by_one_period", "round_time one period late", beacon=dict(B, round_time=B["round_time"] + 30))
    add("randomness_changed", "randomness that is not sha256 of the signature", beacon=dict(B, randomness=flip(B["randomness"])))
    add("chain_info_g1_point_changed", "the information file names another group point", info=dict(I, public_key=flip(I["public_key"])))
    add("chain_info_period_changed", "the information file says period 31", info=dict(I, period=31))
    add("chain_info_genesis_changed", "the information file moves genesis by one second", info=dict(I, genesis_time=I["genesis_time"] + 1))
    add("chain_info_group_hash_changed", "the information file has another group hash", info=dict(I, groupHash=flip(I["groupHash"])))
    add("chain_info_other_beacon_id", "a beacon ID other than default enters the chain hash", info=dict(I, metadata={"beaconID": "other"}))
    add("chain_info_empty_beacon_id", "an empty beacon ID is the default one", info=dict(I, metadata={"beaconID": ""}))
    add("scheme_not_checked_here", "a scheme other than pedersen-bls-chained is refused, not guessed at", info=dict(I, schemeID="other-scheme"))
    add("no_previous_signature", "without the previous signature the signature cannot be checked", previous=None)
    add("previous_signature_not_hex", "a previous signature that is not 96 bytes of lowercase hex", previous=prev.upper())
    add("signature_short", "a signature that is not 96 bytes", beacon=dict(B, signature=B["signature"][:-2]))
    add("round_written_as_integral_float", "6746006.0 is the integer 6746006 to a JSON reader", beacon=dict(B, round=6746006.0))
    add("round_zero", "rounds start at 1", beacon=dict(B, round=0))
    add("period_true", "a boolean is not a period", info=dict(I, period=True))
    return out


def build(prev):
    pk = bytes.fromhex(INFO["public_key"])
    real = (pk, D.message(bytes.fromhex(prev), BEACON["round"]), bytes.fromhex(BEACON["signature"]))

    def oracle(p, m, s):
        return (p, m, s) == real
    cs = cases(prev)
    for c in cs:
        rep = D.check(c["beacon"], json.loads(c["chain_info_json"]), c["previous_signature"], oracle)
        c["expect"] = {k: rep[k] for k in ("ok", "problems", "signature_checked", "signature_valid", "randomness_is_sha256_of_signature")}
        c["expect"]["chain_hash.matches"] = rep["chain_hash"]["matches"]
        c["expect"]["round_time.matches"] = rep["round_time"]["matches"]
        c["expect"]["controls.next_round_rejected"] = rep["controls"]["next_round_rejected"]
        c["expect"]["controls.altered_previous_rejected"] = rep["controls"]["altered_previous_rejected"]
    return {"schema": "nenrin-drand-beacon-vectors-v0", "scheme": D.SCHEME, "dst": D.DST, "sources": SOURCES,
            "cases": cs}


def text(prev):
    return json.dumps(build(prev), indent=1, sort_keys=True, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    with open(os.path.join(HERE, "previous_signature_6746005.txt"), encoding="ascii") as f:
        prev = f.read().strip()
    t = text(prev)
    p = os.path.join(HERE, "vectors.json")
    if "--check" in sys.argv[1:]:
        ok = os.path.exists(p) and open(p, encoding="utf-8").read() == t
        print("vectors.json is what make_vectors.py writes" if ok else "vectors.json differs from what make_vectors.py writes")
        sys.exit(0 if ok else 1)
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        f.write(t)
    os.replace(p + ".tmp", p)
    print("wrote %d cases" % len(json.loads(t)["cases"]))
