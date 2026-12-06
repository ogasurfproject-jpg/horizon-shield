#!/usr/bin/env python3
"""HORIZON SHIELD's reader of an EIP-3009 payment and the verdict that reviewed it (TSUNAGI corpora check-payment-v1, v0).

    python3 -I reader.py --tx 0x... --replay rpc.json [--verdict verdict.json] [--args args.json] [--trusted-key HEX]...
                         [--offline] [--rules v1|v0]
    python3 -I reader.py --selftest

It answers the two questions of babyblueviper1/invinoveritas's examples/payment-receipt/check_payment.py, from the same
inputs and in the same output lines, so the board's adapter (tools/tsunagi/adapters/check_payment_batch.py) runs either
one. It shares no code with check_payment.py: the hashes, RFC 8785, NIP-01 and BIP-340 are this repository's
(tools/x402_receipt/reader.py), the two event topics are computed here from their signatures with Keccak-256, and the
reading below was written from the case files, the README of the cases and the docstring of check_payment.py.

  SETTLED   VERIFIED when the recorded receipt of --tx is that transaction's, succeeded, and carries exactly one
            AuthorizationUsed(authorizer, nonce) and exactly one Transfer(authorizer -> payee, amount) on the same token
            contract, and the recorded block is the receipt's block. INVALID otherwise; UNVERIFIABLE when a recorded
            answer it needs is missing. (check_payment.py takes the first of each; with more than one this reader does not
            choose.)
  REVIEWED  NOT REVIEWED with no verdict. Otherwise VERIFIED only when the verdict's NIP-01 id and BIP-340 signature hold,
            its decision_ref recomputes from its signed preimage, the decision_ref is the payment's nonce, the verdict is
            not reject, the settlement block is not earlier than the verdict, the signer is the published invinoveritas
            verdict key or a --trusted-key, and, with --args, the bound args hash to the signed action_binding_args_hash
            and their payer, payee, amount, token, chain and validity window agree with the chain. INVALID otherwise.
            Under the rules of v1 (the default; check_payment.py since 7d7acd8, b2f7257), a verdict that holds all of that
            but is checked without --args is UNSCOPED: it came first, but nothing shows it was for these terms. Under
            --rules v0 (the corpus check-payment-v0, taken at d860b8dc) the same verdict is VERIFIED.

Exit: 0 settled and reviewed, 3 settled and reviewed UNSCOPED, 2 settled and not reviewed, 1 anything else, as
check_payment.py. --offline is accepted and changes nothing: this reader never looks a verdict up, and with --replay it
reads no network at all.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
# The published invinoveritas verdict key, as pinned for the delivered-resource receipt (tools/x402_receipt/reader.py,
# from keys/governance-pubkey.json of babyblueviper1/invinoveritas) and named by check_payment.py's docstring.
PUBLISHED_KEY = "6786e18a864893a900bd9858e650f67ccc3513f248fed374b591e2ff6922fbb7"
OUTCOMES = ("VERIFIED", "UNSCOPED", "INVALID", "NOT REVIEWED", "UNVERIFIABLE")
RULES = ("v1", "v0")


def _crypto():
    """This repository's own primitives (tools/x402_receipt/reader.py), loaded by path."""
    p = os.path.join(ROOT, "tools", "x402_receipt", "reader.py")
    if not os.path.isfile(p):
        p = os.path.join(HERE, "x402_receipt_reader.py")  # a copy beside this file, when only this directory is present
    spec = importlib.util.spec_from_file_location("hs_x402_receipt_reader", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


X = _crypto()
T_AUTH_USED = "0x" + X.keccak256(b"AuthorizationUsed(address,bytes32)").hex()
T_TRANSFER = "0x" + X.keccak256(b"Transfer(address,address,uint256)").hex()


class Missing(Exception):
    """A recorded answer this reading needs is not in the replay file."""


def _key(method, params):
    """How the cases key a recorded RPC answer: the method, a space, the params as compact JSON."""
    return method + " " + json.dumps(params, separators=(",", ":"))


def _rec(replay, method, params):
    k = _key(method, params)
    if k not in replay or replay[k] is None:
        raise Missing("%s %s is not in the recorded answers" % (method, json.dumps(params)))
    return replay[k]


def _word_addr(topic):
    t = str(topic).lower()
    if len(t) != 66 or t[:2] != "0x" or t[2:26] != "0" * 24:
        raise ValueError("not an address word: %r" % topic)
    return "0x" + t[26:]


def _qty(h):
    h = str(h)
    if h[:2] != "0x" or len(h) < 3:
        raise ValueError("not a hex quantity: %r" % h)
    return int(h, 16)


def settled(replay, tx):
    """(outcome, payment or None, why)."""
    tx = tx.strip().lower()
    try:
        rc = _rec(replay, "eth_getTransactionReceipt", [tx])
        if str(rc.get("transactionHash", "")).lower() != tx:
            return "INVALID", None, ["the recorded receipt is not the receipt of --tx"]
        if rc.get("status") != "0x1":
            return "INVALID", None, ["the transaction did not succeed (status %r)" % rc.get("status")]
        logs = rc.get("logs") or []
        au = [l for l in logs if (l.get("topics") or [None])[0] == T_AUTH_USED]
        if len(au) != 1 or len(au[0]["topics"]) != 3:
            return "INVALID", None, ["%d AuthorizationUsed logs of the expected shape, not exactly one" % len(au)]
        token = str(au[0]["address"]).lower()
        payer = _word_addr(au[0]["topics"][1])
        nonce = str(au[0]["topics"][2]).lower()
        tr = [l for l in logs if (l.get("topics") or [None])[0] == T_TRANSFER and str(l.get("address", "")).lower() == token
              and len(l["topics"]) == 3 and _word_addr(l["topics"][1]) == payer]
        if len(tr) != 1:
            return "INVALID", None, ["%d Transfer logs from the authorizer on the token, not exactly one" % len(tr)]
        payee = _word_addr(tr[0]["topics"][2])
        amount = _qty(tr[0]["data"])
        blk = _rec(replay, "eth_getBlockByNumber", [rc["blockNumber"], False])
        if str(blk.get("hash", "")).lower() != str(rc.get("blockHash", "")).lower() or blk.get("number") not in (None, rc["blockNumber"]):
            return "INVALID", None, ["the recorded block is not the receipt's block"]
        chain = _qty(_rec(replay, "eth_chainId", []))
    except Missing as e:
        return "UNVERIFIABLE", None, [str(e)]
    except (KeyError, TypeError, ValueError, IndexError, AttributeError) as e:
        return "INVALID", None, ["the recorded answers do not read as a receipt: %s" % e]
    p = {"token": token, "payer": payer, "payee": payee, "amount": amount, "nonce": nonce,
         "block": _qty(rc["blockNumber"]), "block_time": _qty(blk["timestamp"]), "chain_id": chain}
    return "VERIFIED", p, ["%d atomic of %s from %s to %s, block %d (chain %d), nonce %s"
                           % (amount, token, payer, payee, p["block"], chain, nonce)]


def _event(d):
    if not isinstance(d, dict):
        return None
    for k in ("proof_event", "event"):
        if isinstance(d.get(k), dict):
            return d[k]
    return d


def reviewed(p, verdict, args, trusted, rules="v1"):
    """(outcome, why). verdict: the parsed verdict file or None; args: the parsed bound args or None; rules: "v1" or "v0"."""
    if rules not in RULES:
        raise ValueError("rules must be one of %s" % ", ".join(RULES))
    if verdict is None:
        return "NOT REVIEWED", ["no verdict was presented for this payment's nonce"]
    ev = _event(verdict)
    try:
        if X.nip01_id(ev) != ev.get("id"):
            return "INVALID", ["the verdict's id is not the NIP-01 hash of the event"]
        if not X.bip340_verify(bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["id"]), bytes.fromhex(ev["sig"])):
            return "INVALID", ["the verdict's BIP-340 signature does not verify"]
        c = json.loads(ev["content"])
        fields = c.get("decision_ref_preimage_fields")
        if not isinstance(fields, list) or not fields or not all(isinstance(f, str) for f in fields):
            return "INVALID", ["the verdict names no decision_ref preimage"]
        pre = {f: c.get(f) for f in fields}
        if c.get("decision_ref") != X.sha(X.jcs(pre).encode("utf-8")):
            return "INVALID", ["decision_ref does not recompute from its signed preimage"]
        ref = str(c["decision_ref"]).split(":", 1)
        if len(ref) != 2 or ref[0] != "sha256" or "0x" + ref[1].lower() != p["nonce"]:
            return "INVALID", ["the verdict's decision_ref is not this payment's nonce"]
        if c.get("verdict") == "reject":
            return "INVALID", ["the verdict is reject"]
        if not isinstance(ev.get("created_at"), int) or p["block_time"] < ev["created_at"]:
            return "INVALID", ["the settlement block is earlier than the verdict"]
        why = ["verdict %s, %d s before settlement, decision_ref = nonce" % (c.get("verdict"), p["block_time"] - ev["created_at"])]
        if args is not None:
            if c.get("action_binding_args_hash") != X.sha(X.jcs(args).encode("utf-8")):
                return "INVALID", ["the bound args do not hash to the signed action_binding_args_hash"]
            if (str(args.get("from", "")).lower(), str(args.get("to", "")).lower(), str(args.get("amount_atomic"))) != (
                    p["payer"], p["payee"], str(p["amount"])):
                return "INVALID", ["the bound payer, payee or amount is not the chain's"]
            if "token" in args and str(args["token"]).lower() != p["token"]:
                return "INVALID", ["the bound token is not the token that moved"]
            if "chain" in args and str(args["chain"]) != "eip155:%d" % p["chain_id"]:
                return "INVALID", ["the bound chain is not this chain"]
            if "valid_after" in args and not int(str(args["valid_after"])) < p["block_time"]:
                return "INVALID", ["the settlement block is not after the bound valid_after"]
            if "valid_before" in args and not p["block_time"] < int(str(args["valid_before"])):
                return "INVALID", ["the settlement block is not before the bound valid_before"]
            why.append("bound payer, payee, amount, token, chain and validity window agree with the chain and the signed args hash")
        if ev["pubkey"] != PUBLISHED_KEY and ev["pubkey"] not in trusted:
            return "INVALID", why + ["signed by %s..., which is not a trusted verdict key" % ev["pubkey"][:16]]
        why.append("signer %s..." % ev["pubkey"][:16])
        if args is None and rules == "v1":
            return "UNSCOPED", why + ["no bound args: the verdict came first, but nothing here shows it was for this payment's "
                                      "payer, payee and amount (it commits only to their hash)"]
        return "VERIFIED", why
    except (KeyError, TypeError, ValueError, AttributeError) as e:
        return "INVALID", ["the verdict does not read: %s" % e]


def read_case(replay, tx, verdict=None, args=None, trusted=(), rules="v1"):
    """{"settled", "reviewed" (None when not settled), "why"}."""
    s, p, why = settled(replay, tx)
    if s != "VERIFIED":
        return {"settled": s, "reviewed": None, "why": why}
    r, why2 = reviewed(p, verdict, args, set(trusted), rules)
    return {"settled": s, "reviewed": r, "why": why + why2}


def selftest():
    known = ("0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",   # Transfer(address,address,uint256)
             "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5")   # the EIP-3009 event of a used nonce
    ok = [(T_TRANSFER, T_AUTH_USED) == known]
    ok.append(_key("eth_getBlockByNumber", ["0x1", False]) == 'eth_getBlockByNumber ["0x1",false]')
    ok.append(_word_addr("0x" + "0" * 24 + "ab" * 20) == "0x" + "ab" * 20)
    print("selftest: %d of %d" % (sum(ok), len(ok)))
    return 0 if all(ok) else 1


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--tx")
    ap.add_argument("--replay")
    ap.add_argument("--rpc", help="not used: this reader reads recorded answers only")
    ap.add_argument("--verdict")
    ap.add_argument("--args")
    ap.add_argument("--trusted-key", action="append", default=[])
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--rules", choices=RULES, default="v1",
                    help="v1 (default): a verdict checked without --args is UNSCOPED; v0: it is VERIFIED (check-payment-v0)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest()
    if not a.tx or not a.replay:
        ap.error("--tx and --replay are required (this reader reads recorded answers only)")
    replay = json.load(open(a.replay, encoding="utf-8"))
    verdict = json.load(open(a.verdict, encoding="utf-8")) if a.verdict else None
    args = json.load(open(a.args, encoding="utf-8")) if a.args else None
    r = read_case(replay, a.tx, verdict, args, a.trusted_key, a.rules)
    print("SETTLED      %s" % r["settled"])
    if r["reviewed"] is not None:
        print("REVIEWED     %s" % r["reviewed"])
    for ln in r["why"]:
        print("             " + ln)
    if r["settled"] == "VERIFIED" and r["reviewed"] == "VERIFIED":
        return 0
    if r["settled"] == "VERIFIED" and r["reviewed"] == "UNSCOPED":
        return 3
    if r["settled"] == "VERIFIED" and r["reviewed"] == "NOT REVIEWED":
        return 2
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
