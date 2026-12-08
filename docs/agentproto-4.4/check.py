#!/usr/bin/env python3
"""Worked example for draft-ietf-agentproto-usecases-requirements, Section 4.4 (peer collaborative multi-agent problem
solving): can a later reader tell whether the action an agent executed is the action that was evaluated?

    python3 check.py              read the four cases in this directory and compare with expected.json
    python3 check.py --case bound/execution-B.json --decision bound/decision.json
    python3 check.py --musubi <admission.json> <execution.json> [--key <base64 Ed25519 public key>]
    python3 check.py --live live/LIVE.json    the same binding on a live pair, with both records placed in Bitcoin time
    python3 check.py --selftest

Python 3.8 or later, standard library only, no network. See README.md.

A reading is pass, fail or inconclusive, with the reasons that led to it. It never turns "cannot tell" into pass.
"""
import argparse
import base64
import hashlib
import json
import os
import struct
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_INT = 2 ** 53 - 1


# ---------- canonical bytes and digests ----------

def _only_plain(x):
    """Raise ValueError for anything but strings, integers within 2^53 - 1, true, false, null, lists and objects."""
    if x is None or isinstance(x, (bool, str)):
        return
    if isinstance(x, int):
        if abs(x) > MAX_INT:
            raise ValueError("integer out of range")
        return
    if isinstance(x, list):
        for v in x:
            _only_plain(v)
        return
    if isinstance(x, dict):
        for k, v in x.items():
            if not isinstance(k, str):
                raise ValueError("object key is not a string")
            _only_plain(v)
        return
    raise ValueError("value of type %s is not allowed" % type(x).__name__)


def canonical(obj):
    """Object keys sorted, no white space, UTF-8. Numbers are integers only."""
    _only_plain(obj)
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def signed_bytes(record):
    """What a party signs: the record's schema name in ASCII, a newline, the canonical bytes without signatures."""
    body = {k: v for k, v in record.items() if k != "signatures"}
    return record["schema"].encode("ascii") + b"\n" + canonical(body)


def digest(record):
    """The sha256 by which other records name this one: the sha256 of its signed bytes."""
    return hashlib.sha256(signed_bytes(record)).hexdigest()


def action_digest(grant_sha256, action, target, nonce):
    """Binds one action to one grant and one request: sha256 of the canonical bytes of the four values."""
    return hashlib.sha256(canonical({"grant_sha256": grant_sha256, "action": action, "target": target, "nonce": nonce})).hexdigest()


def _no_duplicates(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("duplicate key %r" % k)
        out[k] = v
    return out


def read_json(path):
    with open(path, "rb") as f:
        return json.loads(f.read().decode("utf-8"), object_pairs_hook=_no_duplicates)


# ---------- Ed25519 (RFC 8032), pure Python ----------

_P = 2 ** 255 - 19
_L = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _add(a, b):
    x1, y1, z1, t1 = a
    x2, y2, z2, t2 = b
    p = (y1 - x1) * (y2 - x2) % _P
    q = (y1 + x1) * (y2 + x2) % _P
    r = t1 * 2 * _D * t2 % _P
    s = z1 * 2 * z2 % _P
    e, f, g, h = q - p, s - r, s + r, q + p
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _mul(n, a):
    out = (0, 1, 1, 0)
    while n > 0:
        if n & 1:
            out = _add(out, a)
        a = _add(a, a)
        n >>= 1
    return out


def _same(a, b):
    return (a[0] * b[2] - b[0] * a[2]) % _P == 0 and (a[1] * b[2] - b[1] * a[2]) % _P == 0


def _decode_point(b):
    """RFC 8032 5.1.3; None where the 32 bytes are not a point."""
    if len(b) != 32:
        return None
    y = int.from_bytes(b, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    if x2 == 0:
        if sign:
            return None
        return (0, y, 1, 0)
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = x * _SQRT_M1 % _P
    if (x * x - x2) % _P != 0:
        return None
    if (x & 1) != sign:
        x = _P - x
    return (x, y, 1, x * y % _P)


def _encode_point(a):
    zi = pow(a[2], _P - 2, _P)
    x, y = a[0] * zi % _P, a[1] * zi % _P
    return (y | ((x & 1) << 255)).to_bytes(32, "little")


_G = _decode_point(bytes.fromhex("5866666666666666666666666666666666666666666666666666666666666666"))


def _expand(seed):
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def ed25519_public(seed):
    return _encode_point(_mul(_expand(seed)[0], _G))


def ed25519_sign(seed, msg):
    a, prefix = _expand(seed)
    pub = _encode_point(_mul(a, _G))
    r = int.from_bytes(hashlib.sha512(prefix + msg).digest(), "little") % _L
    big_r = _encode_point(_mul(r, _G))
    h = int.from_bytes(hashlib.sha512(big_r + pub + msg).digest(), "little") % _L
    return big_r + ((r + h * a) % _L).to_bytes(32, "little")


def ed25519_verify(pub, msg, sig):
    if len(pub) != 32 or len(sig) != 64:
        return False
    a, r = _decode_point(pub), _decode_point(sig[:32])
    if a is None or r is None:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= _L:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + pub + msg).digest(), "little") % _L
    return _same(_mul(s, _G), _add(r, _mul(h, a)))


def b64d(s):
    """Strict standard base64; None if s is not."""
    if not isinstance(s, str):
        return None
    try:
        raw = base64.b64decode(s.encode("ascii"), validate=True)
    except (ValueError, UnicodeEncodeError):
        return None
    if base64.b64encode(raw).decode("ascii") != s:
        return None
    return raw


def signed_by(record, party, keys):
    """True when the record carries exactly one Ed25519 signature, by party, that verifies under party's key."""
    sigs = record.get("signatures")
    if not isinstance(sigs, list) or len(sigs) != 1 or not isinstance(sigs[0], dict):
        return False
    s = sigs[0]
    pub, sig = b64d(keys.get(party)), b64d(s.get("sig"))
    if s.get("signer") != party or s.get("alg") != "ed25519" or pub is None or sig is None:
        return False
    return ed25519_verify(pub, signed_bytes(record), sig)


# ---------- the reading ----------

def _target(listing, candidate):
    return "listing:%s/candidate:%s" % (listing, candidate)


def narrows(child, parent):
    """The child grant is no wider than what its parent let the parent's holder pass on."""
    if child.get("issuer") != parent.get("holder") or child.get("listing") != parent.get("listing"):
        return False
    if child.get("evaluation_by") != parent.get("evaluation_by"):
        return False
    if not set(child.get("actions") or []) <= set(parent.get("may_delegate") or []):
        return False
    if not set(child.get("may_delegate") or []) <= set(child.get("actions") or []):
        return False
    if parent.get("candidates") is not None and not set(child.get("candidates") or []) <= set(parent["candidates"]):
        return False
    if child.get("candidates") is None and parent.get("candidates") is not None:
        return False
    return str(child.get("valid_until")) <= str(parent.get("valid_until"))


def read_case(grants, decision, execution, keys):
    """One execution, read against the grant chain and the decision it names. Returns {verdict, why}."""
    def out(verdict, *why):
        return {"verdict": verdict, "why": list(why)}

    try:
        root, leaf = grants
        if root.get("parent_sha256") is not None or not signed_by(root, root.get("issuer"), keys):
            return out("fail", "grant_unverified")
        if leaf.get("parent_sha256") != digest(root) or not signed_by(leaf, leaf.get("issuer"), keys):
            return out("fail", "grant_unverified")
        if not narrows(leaf, root):
            return out("fail", "grant_not_narrowed")
        grant_sha = digest(leaf)

        if execution.get("actor") != leaf.get("holder") or not signed_by(execution, execution.get("actor"), keys):
            return out("fail", "execution_unverified")
        if execution.get("grant_sha256") != grant_sha:
            return out("fail", "execution_names_another_grant")
        ex = execution.get("executed")
        if not isinstance(ex, dict):
            return out("fail", "execution_malformed")
        candidate = None
        for c in leaf.get("candidates") or []:
            if ex.get("target") == _target(leaf.get("listing"), c):
                candidate = c
        if ex.get("action") not in (leaf.get("actions") or []) or candidate is None:
            return out("fail", "outside_grant")

        named = execution.get("decision_sha256")
        if named is None:
            return out("fail", "within_grant", "not_evaluated")
        if decision is None or named != digest(decision):
            return out("inconclusive", "within_grant", "decision_not_in_hand")
        if decision.get("evaluator") != leaf.get("evaluation_by") or not signed_by(decision, decision.get("evaluator"), keys):
            return out("fail", "within_grant", "decision_unverified")
        if decision.get("grant_sha256") != grant_sha or decision.get("action") != ex.get("action"):
            return out("fail", "within_grant", "decision_for_another_grant_or_action")
        if decision.get("decision") != "admit":
            return out("fail", "within_grant", "executed_after_refusal")

        bound = decision.get("evaluated_action_digest")
        if bound is None:
            return out("inconclusive", "within_grant", "evaluation_not_bound")
        if not isinstance(ex.get("nonce"), str):
            return out("inconclusive", "within_grant", "execution_not_bound")
        if ex.get("nonce") != decision.get("nonce"):
            return out("fail", "within_grant", "executed_other_than_evaluated")
        if action_digest(grant_sha, ex["action"], ex["target"], ex["nonce"]) != bound:
            return out("fail", "within_grant", "executed_other_than_evaluated")
        return out("pass", "within_grant", "executed_as_evaluated")
    except (KeyError, TypeError, ValueError, AttributeError):
        return out("fail", "malformed")


def load_dir(base):
    keys = read_json(os.path.join(base, "keys.json"))["keys"]
    grants = (read_json(os.path.join(base, "grants", "G1.json")), read_json(os.path.join(base, "grants", "G2.json")))
    return keys, grants


def check_manifest(base):
    """The sha256 of every record file must be the one MANIFEST.sha256 names. Returns the list of problems."""
    bad = []
    with open(os.path.join(base, "MANIFEST.sha256"), encoding="ascii") as f:
        for line in f:
            if not line.strip():
                continue
            want, name = line.split(None, 1)
            name = name.strip()
            with open(os.path.join(base, name), "rb") as g:
                got = hashlib.sha256(g.read()).hexdigest()
            if got != want:
                bad.append("%s: sha256 %s, MANIFEST says %s" % (name, got, want))
    return bad


def run_all(base):
    bad = check_manifest(base)
    for b in bad:
        print("MANIFEST: " + b)
    keys, grants = load_dir(base)
    expected = read_json(os.path.join(base, "expected.json"))["cases"]
    print("agentproto 4.4 example: %d cases (grant G2 narrows G1; the job board decides; the screening agent executes)" % len(expected))
    ok = 0
    for case in expected:
        got = read_case(grants, read_json(os.path.join(base, case["decision"])), read_json(os.path.join(base, case["execution"])), keys)
        same = got == {"verdict": case["verdict"], "why": case["why"]}
        ok += same
        print("  %-26s %-13s %-45s %s" % (case["execution"], got["verdict"], ", ".join(got["why"]), "as expected" if same else "NOT AS EXPECTED: " + json.dumps(case)))
    print("%d of %d as expected%s" % (ok, len(expected), "" if not bad else "; the MANIFEST does not match"))
    return 0 if ok == len(expected) and not bad else 1


# ---------- the same binding in MUSUBI admission and execution records ----------

def read_musubi(adm, exe, key_b64=None):
    """Recompute the binding between a MUSUBI admission (a2a-admission-v0) and the execution record (a2a-execution-v0)
    that names it. Returns a list of (label, value) lines and a verdict."""
    lines = []
    adm_sha = hashlib.sha256(b"a2a-admission-v0\n" + canonical({k: v for k, v in adm.items() if k != "signatures"})).hexdigest()
    lines.append(("admission_sha256 (recomputed)", adm_sha))
    refs = [r for r in exe.get("admission_ref") or [] if isinstance(r, dict) and r.get("admission_sha256") == adm_sha]
    if len(refs) != 1:
        return lines + [("the execution names this admission", "no")], "inconclusive"
    ex = refs[0].get("executed") or {}
    c_adm, c_exe = (adm.get("contract_ref") or {}).get("contract_sha256"), (exe.get("contract_ref") or {}).get("contract_sha256")
    if c_adm != c_exe:
        return lines + [("same contract", "no")], "fail"
    fields = {"contract_sha256": c_exe}
    for k in ("action", "target", "amount", "nonce", "expiry_height"):
        if k not in ex:
            return lines + [("executed." + k, "missing")], "inconclusive"
        fields[k] = ex[k]
    got = hashlib.sha256(canonical(fields)).hexdigest()
    want = (adm.get("action_ref") or {}).get("action_binding_digest")
    lines.append(("action_binding_digest in the admission", str(want)))
    lines.append(("the same digest from the executed values", got))
    lines.append(("decision", str(adm.get("decision"))))
    verdict = "pass" if got == want and adm.get("decision") == "admit" else "fail"
    if key_b64 is not None:
        sigs = adm.get("signatures") or []
        pub = b64d(key_b64)
        sig = b64d(sigs[0].get("sig")) if len(sigs) == 1 and isinstance(sigs[0], dict) else None
        good = pub is not None and sig is not None and ed25519_verify(pub, b"a2a-admission-v0\n" + canonical({k: v for k, v in adm.items() if k != "signatures"}), sig)
        lines.append(("the relying party's signature on the admission", "verifies" if good else "does not verify"))
        if not good:
            verdict = "fail"
    return lines, verdict


# ---------- the live pair: a MUSUBI admission and execution, both anchored in Bitcoin ----------

ANCHOR_OPS = ("sha256", "hexlify", "append", "prepend")
MAX_PROOF_OPS, MAX_OPERAND = 512, 4096
HEX = frozenset("0123456789abcdef")


def sha256d(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def block_hash(raw):
    """The block hash as explorers show it: sha256d of the 80 byte header, bytes reversed, hex."""
    return sha256d(raw)[::-1].hex()


def bits_to_target(bits):
    """Compact nBits to the target; None for a negative or zero target."""
    exp, mant = bits >> 24, bits & 0x007fffff
    if bits & 0x00800000 or mant == 0:
        return None
    return mant << (8 * (exp - 3)) if exp >= 3 else mant >> (8 * (3 - exp))


def _is_hex(s, n=None):
    return isinstance(s, str) and (n is None or len(s) == n) and len(s) % 2 == 0 and set(s) <= HEX


def read_headers(view, floor_bits):
    """{height: 80 bytes} from a header view whose heights run without a gap, where each header names the hash of the
    one before it and meets both its own target and the floor (compact nBits as 8 hex). Returns (headers, problem)."""
    if not _is_hex(floor_bits, 8) or bits_to_target(int(floor_bits, 16)) is None:
        return None, "the floor is not a compact nBits of 8 lowercase hex"
    floor = bits_to_target(int(floor_bits, 16))
    items = view.get("headers") if isinstance(view, dict) else None
    if not isinstance(items, list) or not items:
        return None, "the header view holds no headers"
    out, prev = {}, None
    for it in items:
        h, hx = (it.get("height"), it.get("hex")) if isinstance(it, dict) else (None, None)
        if isinstance(h, bool) or not isinstance(h, int) or not _is_hex(hx, 160):
            return None, "a header is not a height and 80 bytes of lowercase hex"
        raw = bytes.fromhex(hx)
        if prev is not None:
            if h != prev[0] + 1:
                return None, "the heights jump at %d" % h
            if raw[4:36] != sha256d(prev[1]):
                return None, "the header at %d does not name the hash of the one before it" % h
        target = bits_to_target(struct.unpack("<I", raw[72:76])[0])
        if target is None or target > floor:
            return None, "the target at %d is invalid or easier than the floor %s" % (h, floor_bits)
        if int.from_bytes(sha256d(raw), "little") > target:
            return None, "the proof of work at %d fails" % h
        out[h] = raw
        prev = (h, raw)
    return out, None


def apply_proof(start, ops):
    """Run an anchor proof from start. Only sha256, hexlify, append and prepend; ValueError on anything else."""
    if not isinstance(ops, list) or len(ops) > MAX_PROOF_OPS:
        raise ValueError("the proof is not a list of at most %d operations" % MAX_PROOF_OPS)
    x = start
    for op in ops:
        name = op.get("op") if isinstance(op, dict) else None
        if name == "sha256":
            x = hashlib.sha256(x).digest()
        elif name == "hexlify":
            x = x.hex().encode("ascii")
        elif name in ("append", "prepend"):
            operand = op.get("hex")
            if not _is_hex(operand) or len(operand) // 2 > MAX_OPERAND:
                raise ValueError("an operand is not lowercase hex of at most %d bytes" % MAX_OPERAND)
            x = x + bytes.fromhex(operand) if name == "append" else bytes.fromhex(operand) + x
        else:
            raise ValueError("operation %r is not one of %s" % (name, ", ".join(ANCHOR_OPS)))
    return x


def anchor_reading(anchored, plain, headers):
    """The height of the block a record's anchor proof reaches, from sha256 of the record's canonical bytes to the
    merkle root in that block's header. Returns (height, problem)."""
    if {k: v for k, v in anchored.items() if k != "anchor"} != plain:
        return None, "the anchored copy is not the record"
    a = anchored.get("anchor") if isinstance(anchored.get("anchor"), dict) else {}
    h = a.get("height")
    raw = headers.get(h) if isinstance(h, int) and not isinstance(h, bool) else None
    if raw is None:
        return None, "the anchor names height %r, which the header view does not hold" % (h,)
    if block_hash(raw) != a.get("block_hash"):
        return None, "the anchor's block hash is not the hash of the header at %d" % h
    try:
        root = apply_proof(hashlib.sha256(canonical(plain)).digest(), a.get("proof"))
    except (ValueError, TypeError) as e:
        return None, "the anchor proof does not run: %s" % e
    if root != raw[36:68]:
        return None, "the anchor proof does not reach the merkle root of block %d" % h
    return h, None


def header_time(raw):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(struct.unpack("<I", raw[68:72])[0]))


def chain_view_digest(raw):
    """How an admission names the chain tip it saw: chain_view.header_sha256 is the sha256 of the 80 byte header."""
    return hashlib.sha256(raw).hexdigest()


def read_live(adm, adm_anchored, exe, exe_anchored, contract, door_key_b64, view, evaluator=None):
    """Everything a reader can check of a live pair without trusting its makers. Returns (lines, verdict, summary).
    evaluator is (module, sha256 of its file): the clause evaluator the door names in rules.evaluator_sha256."""
    lines, problems = [], []

    def line(label, value, ok=True):
        lines.append((label, value))
        if not ok:
            problems.append(label + ": " + value)

    body = {k: v for k, v in contract.items() if k != "signatures"}
    c_sha = hashlib.sha256(b"a2a-contract-v0\n" + canonical(body)).hexdigest()
    named = {(adm.get("contract_ref") or {}).get("contract_sha256"), (exe.get("contract_ref") or {}).get("contract_sha256")}
    line("the contract both records name", c_sha[:16] + "...", named == {c_sha})

    adm_body = {k: v for k, v in adm.items() if k != "signatures"}
    sigs = adm.get("signatures") or []
    sig = b64d(sigs[0].get("sig")) if len(sigs) == 1 and isinstance(sigs[0], dict) else None
    pub = b64d(door_key_b64)
    good = pub is not None and sig is not None and ed25519_verify(pub, b"a2a-admission-v0\n" + canonical(adm_body), sig)
    line("the door's signature on the admission", "verifies" if good else "does not verify", good)

    keys = {p.get("role"): p.get("public_key_ed25519_b64") for p in contract.get("parties") or [] if isinstance(p, dict)}
    exe_body = {k: v for k, v in exe.items() if k not in ("signatures", "anchor")}
    csigs = [x for x in exe.get("signatures") or [] if isinstance(x, dict) and x.get("role") == "contractor"]
    cpub, csig = b64d(keys.get("contractor")), (b64d(csigs[0].get("sig_b64")) if len(csigs) == 1 else None)
    good = cpub is not None and csig is not None and ed25519_verify(cpub, b"a2a-execution-v0\n" + canonical(exe_body), csig)
    line("the contractor's signature on the execution", "verifies (key in the contract)" if good else "does not verify", good)

    mlines, mverdict = read_musubi(adm, exe)
    line("the executed values give the admitted digest", "yes" if mverdict == "pass" else "no", mverdict == "pass")

    if evaluator is not None:
        module, file_sha = evaluator
        named = (adm.get("rules") or {}).get("evaluator_sha256")
        if module is None or file_sha != named:
            line("the decision, by the door's own evaluator", "not run: the file is not the one the door named (%s, named %s)" % (file_sha[:16], str(named)[:16]), False)
        else:
            ex = (exe.get("admission_ref") or [{}])[0].get("executed") or {}
            got = module.evaluate_action(contract, ex.get("action"), approvals=exe.get("approvals") or [],
                                         height=(adm.get("chain_view") or {}).get("height"), amount=ex.get("amount"))
            path = module.clause_path(contract, ex.get("action"))
            inside = got.get("clauses") == [] and got.get("approval") is None
            agrees = inside and adm.get("decision") == "admit" and adm.get("reasons") == ["within_grant"] and path == adm.get("clause")
            limit = ((contract.get("grant") or {}).get("limits") or {}).get(ex.get("action")) or {}
            line("the decision, by the door's own evaluator",
                 ("within the signed grant at %s; amount %s, at most %s (unit %s)" % (path, ex.get("amount"), limit.get("max_amount"), limit.get("unit")))
                 if agrees else "does not give the door's decision (%s)" % got, agrees)

    floor = ((contract.get("grant") or {}).get("finality") or {}).get("max_target_bits")
    headers, problem = read_headers(view, floor)
    if headers is None:
        line("the header view", problem, False)
        return lines, "fail", None
    lo, hi = min(headers), max(headers)
    line("the header view", "%d to %d: %d headers, each naming the one before, each with proof of work within the "
         "contract's floor %s" % (lo, hi, len(headers), floor))

    cv = adm.get("chain_view") or {}
    raw = headers.get(cv.get("height")) if isinstance(cv.get("height"), int) else None
    ok = raw is not None and cv.get("header_sha256") == chain_view_digest(raw)
    line("the admission names block %s" % cv.get("height"), ("its header, mined %s" % header_time(raw)) if ok else "a header the view does not hold", ok)

    placed = {}
    for name, anchored, plain in (("admission", adm_anchored, adm), ("execution", exe_anchored, exe)):
        h, problem = anchor_reading(anchored, plain, headers)
        placed[name] = h
        line("the %s is anchored" % name, ("in block %d, mined %s" % (h, header_time(headers[h]))) if h is not None else problem, h is not None)

    if problems:
        return lines, "fail", None
    if not (cv["height"] < placed["admission"]):
        return lines + [("order", "the admission names a block at or above its anchor")], "fail", None
    summary = ("The decision was made after block %d was mined (%s), because it names that block's header, and it was in "
               "Bitcoin by block %d (%s). The execution record names the decision, so it was made after it, and it was in "
               "Bitcoin by block %d (%s)." % (cv["height"], header_time(headers[cv["height"]]), placed["admission"],
                                              header_time(headers[placed["admission"]]), placed["execution"],
                                              header_time(headers[placed["execution"]])))
    return lines, "pass", summary


def load_evaluator(path, named_sha256):
    """(module, sha256 of the file's bytes). The file is run only when its sha256 is the one the door named; otherwise
    the module is None and nothing of the file has run."""
    import importlib.util
    with open(path, "rb") as f:
        file_sha = hashlib.sha256(f.read()).hexdigest()
    if file_sha != named_sha256:
        return None, file_sha
    spec = importlib.util.spec_from_file_location("door_clause_evaluator", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module, file_sha


def run_live(cfg_path):
    """Paths in the file are relative to this directory."""
    base = HERE
    cfg = read_json(cfg_path)
    run = os.path.join(base, cfg["run"])
    adm = read_json(os.path.join(run, cfg["admission"]))
    named = (adm.get("rules") or {}).get("evaluator_sha256")
    evaluator = load_evaluator(os.path.join(base, cfg["evaluator"]), named) if cfg.get("evaluator") else None
    lines, verdict, summary = read_live(
        adm, read_json(os.path.join(run, cfg["admission_anchored"])),
        read_json(os.path.join(run, cfg["execution"])), read_json(os.path.join(run, cfg["execution_anchored"])),
        read_json(os.path.join(base, cfg["contract"])), cfg["door_key"]["public_key_ed25519_b64"],
        read_json(os.path.join(base, cfg["headers"])), evaluator)
    for label, value in lines:
        print("%-48s %s" % (label, value))
    print("reading: " + verdict)
    if summary:
        print(summary)
    return 0 if verdict == "pass" else 1


# ---------- self test ----------

def selftest():
    import copy
    n, bad = 0, []

    def t(name, cond):
        nonlocal n
        n += 1
        if not cond:
            bad.append(name)

    # RFC 8032 section 7.1, tests 1 and 2
    for seed, pub, msg, sig in (
        ("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
         "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"),
        ("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb", "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
         "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")):
        s, p, m, g = (bytes.fromhex(v) for v in (seed, pub, msg, sig))
        t("rfc8032 public key", ed25519_public(s) == p)
        t("rfc8032 sign", ed25519_sign(s, m) == g)
        t("rfc8032 verify", ed25519_verify(p, m, g))
        t("rfc8032 verify refuses another message", not ed25519_verify(p, m + b"x", g))

    keys, grants = load_dir(HERE)
    seeds = {party: hashlib.sha256(("agentproto-4.4 example key: " + party).encode("ascii")).digest() for party in keys}
    t("keys.json holds the keys of the published seeds", all(base64.b64encode(ed25519_public(seeds[p])).decode() == keys[p] for p in keys))

    def resign(rec, party):
        rec = {k: v for k, v in rec.items() if k != "signatures"}
        rec["signatures"] = [{"signer": party, "alg": "ed25519", "sig": base64.b64encode(ed25519_sign(seeds[party], signed_bytes(rec))).decode()}]
        return rec

    d = read_json(os.path.join(HERE, "bound", "decision.json"))
    a = read_json(os.path.join(HERE, "bound", "execution-A.json"))
    t("A passes", read_case(grants, d, a, keys)["verdict"] == "pass")

    e = copy.deepcopy(a)
    e["executed"]["target"] = _target("L-1042", "C-23")
    t("an execution edited after signing fails", read_case(grants, d, e, keys)["why"] == ["execution_unverified"])
    t("the same edit, signed again, is B", read_case(grants, d, resign(e, "screening.example"), keys)["why"] == ["within_grant", "executed_other_than_evaluated"])

    e = copy.deepcopy(a)
    e["executed"]["nonce"] = "0" * 32
    t("another nonce is another action", read_case(grants, d, resign(e, "screening.example"), keys)["why"] == ["within_grant", "executed_other_than_evaluated"])

    e = copy.deepcopy(a)
    e["executed"]["target"] = _target("L-1042", "C-99")
    t("a candidate outside the grant", read_case(grants, d, resign(e, "screening.example"), keys)["why"] == ["outside_grant"])

    e = copy.deepcopy(a)
    del e["decision_sha256"]
    t("no decision named", read_case(grants, d, resign(e, "screening.example"), keys)["why"] == ["within_grant", "not_evaluated"])

    t("the named decision not in hand", read_case(grants, None, a, keys)["why"] == ["within_grant", "decision_not_in_hand"])

    d2 = copy.deepcopy(d)
    d2["decision"] = "refuse"
    d2 = resign(d2, "jobboard.example")
    e = copy.deepcopy(a)
    e["decision_sha256"] = digest(d2)
    t("executed after a refusal", read_case(grants, d2, resign(e, "screening.example"), keys)["why"] == ["within_grant", "executed_after_refusal"])

    d3 = resign(d, "sourcing.example")
    e = copy.deepcopy(a)
    e["decision_sha256"] = digest(d3)
    t("a decision signed by another party", read_case(grants, d3, resign(e, "screening.example"), keys)["why"] == ["within_grant", "decision_unverified"])

    g2 = copy.deepcopy(grants[1])
    g2["actions"] = ["read_profile", "search_candidates"]
    g2 = resign(g2, "sourcing.example")
    t("a child grant wider than its parent allows", read_case((grants[0], g2), d, a, keys)["why"] == ["grant_not_narrowed"])

    g2 = copy.deepcopy(grants[1])
    g2["valid_until"] = "2027-12-31T00:00:00Z"
    g2 = resign(g2, "sourcing.example")
    t("a child grant that outlives its parent", read_case((grants[0], g2), d, a, keys)["why"] == ["grant_not_narrowed"])

    g2 = copy.deepcopy(grants[1])
    g2["evaluation_by"] = None
    g2 = resign(g2, "sourcing.example")
    t("a child grant that drops the evaluation its parent requires", read_case((grants[0], g2), d, a, keys)["why"] == ["grant_not_narrowed"])

    ub = read_json(os.path.join(HERE, "unbound", "decision.json"))
    t("the unbound decision is the bound one less the digest and the nonce", {k: v for k, v in d.items() if k not in ("evaluated_action_digest", "nonce", "signatures")} == {k: v for k, v in ub.items() if k != "signatures"})

    t("canonical refuses a float", _raises(lambda: canonical({"a": 1.5})))
    t("canonical refuses an integer above 2^53 - 1", _raises(lambda: canonical({"a": 2 ** 53})))
    t("strict base64", b64d("AA==") == b"\x00" and b64d("AA=") is None and b64d("A A==") is None)

    adm = {"schema": "a2a-admission-v0", "contract_ref": {"contract_sha256": "c" * 64}, "decision": "admit"}
    fields = {"contract_sha256": "c" * 64, "action": "report", "target": "https://shop.example/r", "amount": 20, "nonce": "ab" * 16, "expiry_height": 900}
    adm["action_ref"] = {"action_binding_digest": hashlib.sha256(canonical(fields)).hexdigest(), "nonce": "ab" * 16}
    adm_sha = hashlib.sha256(b"a2a-admission-v0\n" + canonical(adm)).hexdigest()
    exe = {"contract_ref": {"contract_sha256": "c" * 64}, "admission_ref": [{"admission_sha256": adm_sha, "executed": {k: v for k, v in fields.items() if k != "contract_sha256"}}]}
    t("musubi: executed as admitted", read_musubi(adm, exe)[1] == "pass")
    exe["admission_ref"][0]["executed"]["target"] = "https://shop.example/other"
    t("musubi: executed other than admitted", read_musubi(adm, exe)[1] == "fail")

    # the live functions on a small chain mined here at an easy target (bits 207fffff)
    def mine(prev_raw, merkle, bits=0x207fffff):
        prev = sha256d(prev_raw) if prev_raw else b"\x00" * 32
        for nonce in range(1 << 20):
            raw = struct.pack("<i", 4) + prev + merkle + struct.pack("<III", 1765000000 + nonce, bits, nonce)
            if int.from_bytes(sha256d(raw), "little") <= bits_to_target(bits):
                return raw
        raise AssertionError("no nonce")

    rec = {"schema": "x", "n": 1}
    ops = [{"op": "hexlify"}, {"op": "prepend", "hex": "7b22"}, {"op": "append", "hex": "227d"}, {"op": "sha256"},
           {"op": "prepend", "hex": "ab" * 32}, {"op": "sha256"}, {"op": "sha256"}]
    root = apply_proof(hashlib.sha256(canonical(rec)).digest(), ops)
    h0 = mine(None, b"\x01" * 32)
    h1 = mine(h0, b"\x02" * 32)
    h2 = mine(h1, root)
    view = {"headers": [{"height": 100 + i, "hex": x.hex()} for i, x in enumerate((h0, h1, h2))]}
    hd, why = read_headers(view, "207fffff")
    t("live: a linked view reads", hd is not None and sorted(hd) == [100, 101, 102])
    anch = dict(rec, anchor={"height": 102, "block_hash": block_hash(h2), "proof": ops})
    t("live: the anchor reaches block 102", anchor_reading(anch, rec, hd) == (102, None))
    t("live: a record that is not the anchored copy", anchor_reading(anch, {"schema": "x", "n": 2}, hd)[1] == "the anchored copy is not the record")
    bad_hash = dict(anch, anchor=dict(anch["anchor"], block_hash="00" * 32))
    t("live: a block hash that is not the header's", "block hash" in anchor_reading(bad_hash, rec, hd)[1])
    bad_op = dict(anch, anchor=dict(anch["anchor"], proof=ops[:-1] + [{"op": "reverse"}]))
    t("live: an operation outside the four", "does not run" in anchor_reading(bad_op, rec, hd)[1])
    bad_root = dict(anch, anchor=dict(anch["anchor"], proof=ops[:4] + [{"op": "prepend", "hex": "cd" * 32}] + ops[5:]))
    t("live: a proof that misses the merkle root", "merkle root" in anchor_reading(bad_root, rec, hd)[1])
    upper = dict(anch, anchor=dict(anch["anchor"], proof=ops[:1] + [{"op": "prepend", "hex": "7B22"}] + ops[2:]))
    t("live: an operand in upper case", "does not run" in anchor_reading(upper, rec, hd)[1])
    gap = {"headers": [view["headers"][0], view["headers"][2]]}
    t("live: a gap in the heights", "jump" in read_headers(gap, "207fffff")[1])
    swapped = {"headers": [view["headers"][0], {"height": 101, "hex": h2.hex()}]}
    t("live: a header that does not name the one before", "does not name" in read_headers(swapped, "207fffff")[1])
    t("live: a target easier than the floor", "floor" in read_headers(view, "1d00ffff")[1])
    hard = h1[:72] + struct.pack("<I", 0x1d00ffff) + h1[76:]
    t("live: proof of work that fails its own target", "proof of work" in read_headers({"headers": [{"height": 1, "hex": hard.hex()}]}, "207fffff")[1])
    t("live: the target of 1d00ffff", bits_to_target(0x1d00ffff) == 0xffff << 208)

    # the live pair itself, when this directory sits in a clone of the repository
    cfg_path = os.path.join(HERE, "live", "LIVE.json")
    cfg = read_json(cfg_path) if os.path.exists(cfg_path) else None
    run = os.path.join(HERE, cfg["run"]) if cfg else None
    if cfg and os.path.isdir(run) and os.path.exists(os.path.join(HERE, cfg["headers"])):
        args = [read_json(os.path.join(run, cfg[k])) for k in ("admission", "admission_anchored", "execution", "execution_anchored")]
        contract, view = read_json(os.path.join(HERE, cfg["contract"])), read_json(os.path.join(HERE, cfg["headers"]))
        door = cfg["door_key"]["public_key_ed25519_b64"]
        t("live pair: pass", read_live(*args, contract, door, view)[1] == "pass")
        if cfg.get("evaluator"):
            ev_path = os.path.join(HERE, cfg["evaluator"])
            named = (args[0].get("rules") or {}).get("evaluator_sha256")
            ev = load_evaluator(ev_path, named)
            t("live pair: the door's evaluator runs and agrees", ev[0] is not None and read_live(*args, contract, door, view, ev)[1] == "pass")
            t("live pair: a file other than the one the door named is not run", load_evaluator(ev_path, "0" * 64)[0] is None)
            t("live pair: and the reading fails", read_live(*args, contract, door, view, load_evaluator(ev_path, "0" * 64))[1] == "fail")
            g = copy.deepcopy(contract)
            g["grant"]["limits"][args[2]["admission_ref"][0]["executed"]["action"]]["max_amount"] = 10
            lines_g, verdict_g, _ = read_live(*args, g, door, view, ev)
            t("live pair: a grant whose limit the amount exceeds", verdict_g == "fail" and dict(lines_g).get("the decision, by the door's own evaluator", "").startswith("does not give"))
        other = [p.get("public_key_ed25519_b64") for p in contract.get("parties") or [] if p.get("role") == "contractor"][0]
        t("live pair: another key for the door", read_live(*args, contract, other, view)[1] == "fail")
        v = copy.deepcopy(view)
        v["headers"] = v["headers"][1:]
        t("live pair: a view without the block the admission names", read_live(*args, contract, door, v)[1] == "fail")
        v = copy.deepcopy(view)
        v["headers"][-1]["hex"] = v["headers"][-1]["hex"][:72] + "00" * 32 + v["headers"][-1]["hex"][136:]
        t("live pair: a header with another merkle root", read_live(*args, contract, door, v)[1] == "fail")
        v = copy.deepcopy(view)
        v["headers"] = v["headers"][:-1]
        t("live pair: a view that stops before the anchor block", read_live(*args, contract, door, v)[1] == "fail")
    else:
        print("selftest: the live pair is not in this copy; its tests are skipped")

    print("selftest: %d of %d pass%s" % (n - len(bad), n, "" if not bad else "; failed: " + "; ".join(bad)))
    return 0 if not bad else 1


def _raises(fn):
    try:
        fn()
    except ValueError:
        return True
    return False


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--case", help="an execution record to read")
    ap.add_argument("--decision", help="the decision record it names")
    ap.add_argument("--musubi", nargs=2, metavar=("ADMISSION", "EXECUTION"), help="recompute the binding of a MUSUBI admission and execution")
    ap.add_argument("--key", help="with --musubi: the relying party's Ed25519 public key, standard base64")
    ap.add_argument("--live", metavar="LIVE.json", help="read a live pair and place it in Bitcoin time (see live/LIVE.json)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest()
    if a.live:
        return run_live(a.live)
    if a.musubi:
        lines, verdict = read_musubi(read_json(a.musubi[0]), read_json(a.musubi[1]), a.key)
        for label, value in lines:
            print("%-48s %s" % (label, value))
        print("reading: " + verdict)
        return 0 if verdict == "pass" else 1
    if a.case:
        keys, grants = load_dir(HERE)
        got = read_case(grants, read_json(a.decision) if a.decision else None, read_json(a.case), keys)
        print("%s %s" % (got["verdict"], ", ".join(got["why"])))
        return 0
    return run_all(HERE)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
