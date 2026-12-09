"""Offline checks of this project's TRACE checkpoint reader: python3 -I tools/trace_anchor/hs_trace_checkpoint_test.py

No network. The MMR against the CLL -02 known-answer vectors, which are generated from the draft text and not from an
implementation (draft-mih-scitt-checkpointed-local-log-02; cll-02-vectors/vectors.json in
action-state-group/checkpointed-local-log at 43300c3c, which the TRACE registry copies byte for byte into
tests/fixtures/cll-02/): the 21-entry log is rebuilt here from the conventions the vectors state, with the profile's
add_leaf_hash, and the SHA-256 of its 39 node values, and of its 22 sizes' commitment digests, must be the ones the
vectors' values give. The file itself is not copied here; set CLL02_VECTORS to its path to also compare it node by node
and read its two consistency proofs. Then every inclusion proof and every consistency proof of that log, written here
with the profile's inclusion_proof_path, and each changed one way at a time; the TRACE registry's eight MMR and
checkpoint cases (the copy the board pins in tools/tsunagi/expected/trace-registry-verifier-v1/), changed one way at a
time; the signing body against Python's json.dumps on random strings; and checkpoints signed here (RFC 8032 section
5.1.6 on this project's Ed25519 arithmetic), with each member changed one way at a time. Where cryptography is installed
(the board's jobs install it), the signatures written here must be the same bytes as cryptography's from the same seeds.
"""
import hashlib
import importlib.util
import json
import os
import random
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FAILS = []
COUNT = [0]
NODES39 = "2cff2a7b5abb48ad94ca4aac72cdc725cccc805cf73a088138afd64a72df0565"     # SHA-256 of the 39 node values
COMMITS22 = "32b829390661c06eb5c5a58d837958e8d9c26f17dd0baa6d1156870796ef2d63"   # SHA-256 of the 22 commitment_sha256
VECTORS_SHA256 = "7eec8d865571223ea8cbc3ecdae5d6f2f9ac3582ab7c187d2feca588c4c4ed64"  # the file, as its SHA256SUMS gives


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ck = _load("hs_trace_checkpoint", os.path.join(HERE, "hs_trace_checkpoint.py"))
sg = ck._SIG
tc = _load("tsunagi_trace_corpus", os.path.join(HERE, "..", "tsunagi", "trace_corpus.py"))


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def add_leaf_hash(leaves):
    """The profile's add_leaf_hash, leaf by leaf: the node values."""
    nodes = []
    for f in leaves:
        nodes.append(f)
        g, i = 0, len(nodes)
        while ck.index_height(i) > g:
            nodes.append(ck.interior(i, nodes[i - (2 << g)], nodes[i - 1]))
            g, i = g + 1, len(nodes)
    return nodes


def build(leaves):
    """The MMR appended leaf by leaf with a stack of peaks, merging while the two rightmost have the same height, which
    does not use index_height: (node values, node heights, the peaks after each number of leaves from 0)."""
    nodes, heights, stack, after = [], [], [], [[]]
    for f in leaves:
        nodes.append(f)
        heights.append(0)
        stack.append(len(nodes) - 1)
        while len(stack) > 1 and heights[stack[-1]] == heights[stack[-2]]:
            right, left = stack.pop(), stack.pop()
            nodes.append(ck.interior(len(nodes), nodes[left], nodes[right]))
            heights.append(heights[right] + 1)
            stack.append(len(nodes) - 1)
        after.append(list(stack))
    return nodes, heights, after


def path_indices(i, last):
    """The profile's inclusion_proof_path: the sibling indices from node i to its peak, in the MMR whose last index is last."""
    out, g = [], ck.index_height(i)
    while True:
        off = 2 << g
        if ck.index_height(i + 1) > g:
            sib, i = i - off + 1, i + 1
        else:
            sib, i = i + off - 1, i + off
        if sib > last:
            return out
        out.append(sib)
        g += 1


def hx(values):
    return [v.hex() for v in values]


def flip(h):
    """A 64-character hex value with its last digit changed."""
    return h[:-1] + ("0" if h[-1] != "0" else "1")


def inclusion_case(nodes, size, e, body):
    tops = ck.peaks(size)
    i = ck.leaf_position(e)
    k = next(n for n, t in enumerate(tops) if t >= i)
    return {"root": ck.bag([nodes[t] for t in tops]).hex(), "size": size, "leaf_index": e, "body_digest": body.hex(),
            "proof": {"v": 1, "kind": "inclusion", "size": size, "leaf_index": e,
                      "witness": hx(nodes[j] for j in path_indices(i, size - 1)),
                      "peaks_left": hx(nodes[t] for t in tops[:k]), "peaks_right": hx(nodes[t] for t in tops[k + 1:])}}


def consistency_case(nodes, a, b):
    old_tops, new_tops = ck.peaks(a), ck.peaks(b)
    return {"old_root": ck.bag([nodes[t] for t in old_tops]).hex(), "old_size": a,
            "new_root": ck.bag([nodes[t] for t in new_tops]).hex(), "new_size": b,
            "proof": {"v": 1, "kind": "consistency", "size_a": a, "size_b": b, "old_peaks": hx(nodes[t] for t in old_tops),
                      "witness": [hx(nodes[j] for j in path_indices(q, b - 1)) for q in old_tops],
                      "new_peaks": hx(nodes[t] for t in new_tops)}}


def changed(case, path, value):
    """A deep copy of case with the member at path (a list of keys and list indices) set to value, or removed if value is
    the string "<removed>"."""
    out = json.loads(json.dumps(case))
    at = out
    for p in path[:-1]:
        at = at[p]
    if value == "<removed>":
        del at[path[-1]]
    else:
        at[path[-1]] = value
    return out


def _encode(pt):
    x, y, z, _ = pt
    zi = pow(z, sg.P - 2, sg.P)
    x, y = x * zi % sg.P, y * zi % sg.P
    return (y | ((x & 1) << 255)).to_bytes(32, "little")


def sign(seed, msg):
    """RFC 8032 section 5.1.6 (and 5.1.5 for the public key): (public key, signature)."""
    h = hashlib.sha512(seed).digest()
    a = (int.from_bytes(h[:32], "little") & ((1 << 254) - 8)) | (1 << 254)
    pub = _encode(sg._mul(a, sg.BASE))
    r = int.from_bytes(hashlib.sha512(h[32:] + msg).digest(), "little") % sg.L
    big_r = _encode(sg._mul(r, sg.BASE))
    k = int.from_bytes(hashlib.sha512(big_r + pub + msg).digest(), "little") % sg.L
    return pub, big_r + ((r + k * a) % sg.L).to_bytes(32, "little")


def signed_checkpoint(seed, log_id, mmr_size, root, prev_size, prev_root, timestamp):
    pub, _ = sign(seed, b"")
    cp = {"v": 1, "kind": "mmr_checkpoint", "log_id": log_id, "mmr_size": mmr_size, "root": root, "prev_size": prev_size,
          "prev_root": prev_root, "key_id": pub.hex(), "timestamp": timestamp, "signature": ""}
    cp["signature"] = sign(seed, ck.signed_message(cp))[1].hex()
    return cp


def main():
    rnd = random.Random(20261209)

    # the MMR profile against the CLL -02 vectors
    entries = [hashlib.sha256(("cll-02 vector entry %d" % k).encode()).digest() for k in range(21)]
    nodes, heights, _ = build([ck.leaf_value(e) for e in entries])
    check("CLL -02: the 21-entry log rebuilt from the vectors' conventions has 39 nodes whose values hash to the vectors' own",
          len(nodes) == 39 and hashlib.sha256(b"".join(nodes)).hexdigest() == NODES39)
    sizes = [ck.leaf_position(n) for n in range(22)]
    commits = [hashlib.sha256(b"".join(nodes[t] for t in ck.peaks(s))).digest() for s in sizes]
    check("CLL -02: the commitments (peak values, highest first) of the 22 sizes 0 to 39 hash to the vectors' own",
          hashlib.sha256(b"".join(commits)).hexdigest() == COMMITS22)
    leaves = [hashlib.sha256(b"leaf %d" % n).digest() for n in range(1000)]
    big, big_heights, big_after = build(leaves)
    check("the profile's add_leaf_hash gives the same node values as a stack of peaks, for 21 and for 1000 leaves",
          add_leaf_hash([ck.leaf_value(e) for e in entries]) == nodes and add_leaf_hash(leaves) == big)
    check("index_height gives every node's height as the stack gives it, for the 39 nodes and the 1994 of 1000 leaves",
          [ck.index_height(i) for i in range(39)] == heights and [ck.index_height(i) for i in range(len(big))] == big_heights)
    reached = {ck.leaf_position(n): n for n in range(1001)}
    check("leaf_position(n) is the node count after n leaves, and peaks and leaf_count at it are the stack's, up to 1000 leaves",
          all(len(add_leaf_hash(leaves[:n])) == ck.leaf_position(n) for n in (0, 1, 2, 3, 7, 8, 64, 999, 1000))
          and all(ck.peaks(s) == big_after[n] and ck.leaf_count(s) == n for s, n in reached.items()))
    check("complete(size) holds for exactly the sizes the stack passes through, for every size up to 1994",
          all(ck.complete(s) == (s in reached) for s in range(len(big) + 1)))
    check("a position must fit in 8 bytes: 2^64 - 1, one mountain of height 63, is a complete size and 2^64 is not",
          ck.complete((1 << 64) - 1) and not ck.complete(1 << 64) and not ck.complete(10 ** 30))
    path = os.environ.get("CLL02_VECTORS")
    if not path:
        check("CLL -02 node by node and its two consistency proofs: skipped, CLL02_VECTORS is not set", True)
    else:
        raw = open(path, "rb").read()
        v = json.loads(raw)
        ok = hashlib.sha256(raw).hexdigest() == VECTORS_SHA256 and hx(nodes) == v["nodes"]
        ran = 0
        for cp in v["checkpoints"]:
            pr = cp["consistency_proof"]
            if pr is None:
                continue
            a, b = pr["tree_size_1"], pr["tree_size_2"]
            roots = []
            for q, p in zip(ck.peaks(a), pr["consistency_paths"]):
                value = ck.included_root(q, nodes[q], [bytes.fromhex(x) for x in p])[0]
                if not roots or roots[-1] != value:
                    roots.append(value)
            ok = ok and hx(roots) + pr["right_peaks"] == hx(nodes[t] for t in ck.peaks(b))
            ran += 1
        check("CLL -02 node by node, and its %d consistency proofs read with included_root give the new accumulators" % ran,
              ok and ran == 2)

    # every inclusion proof of the 21-leaf log, at every complete size
    total = accepted = 0
    mutants = refused = 0
    for n in range(1, 22):
        size = ck.leaf_position(n)
        for e in range(n):
            case = inclusion_case(nodes, size, e, entries[e])
            total += 1
            accepted += ck.registry_mmr_inclusion(case)[0] is True
            bad = [changed(case, ["body_digest"], flip(case["body_digest"])), changed(case, ["root"], flip(case["root"])),
                   changed(case, ["proof", "witness"], case["proof"]["witness"] + [case["root"]]),
                   changed(case, ["proof", "size"], size + 1), changed(case, ["proof", "v"], True),
                   changed(case, ["proof", "extra"], 1), changed(case, ["proof", "kind"], "consistency"),
                   changed(case, ["root"], case["root"].upper()), changed(case, ["size"], float(size))]
            bad += [changed(case, ["proof", "witness", j], flip(w)) for j, w in enumerate(case["proof"]["witness"])]
            if case["proof"]["witness"]:
                bad.append(changed(case, ["proof", "witness"], case["proof"]["witness"][:-1]))
            for side in ("peaks_left", "peaks_right"):
                bad += [changed(case, ["proof", side, j], flip(w)) for j, w in enumerate(case["proof"][side])]
            if case["proof"]["peaks_right"]:
                bad.append(changed(changed(case, ["proof", "peaks_right"], case["proof"]["peaks_right"][1:]),
                                   ["proof", "peaks_left"], case["proof"]["peaks_left"] + case["proof"]["peaks_right"][:1]))
            if e + 1 < n:
                bad.append(changed(changed(case, ["leaf_index"], e + 1), ["proof", "leaf_index"], e + 1))
            mutants += len(bad)
            refused += sum(ck.registry_mmr_inclusion(b)[0] is False for b in bad)
    check("mmr_inclusion: all %d proofs of the 21-leaf log (every leaf at every complete size) are accepted" % total,
          total == 231 and accepted == total)
    check("mmr_inclusion: all %d of them changed one way at a time are refused (a leaf, root, size, header, member, digest, "
          "witness or peak, a missing or extra sibling, a peak moved across, the next leaf)" % mutants, refused == mutants)
    check("mmr_inclusion: a leaf index at or beyond the leaf count, an incomplete size and size 0 are refused",
          not ck.registry_mmr_inclusion(changed(changed(inclusion_case(nodes, 4, 2, entries[2]), ["leaf_index"], 3),
                                                ["proof", "leaf_index"], 3))[0]
          and not ck.registry_mmr_inclusion(changed(changed(inclusion_case(nodes, 4, 2, entries[2]), ["size"], 5),
                                                    ["proof", "size"], 5))[0]
          and not ck.registry_mmr_inclusion(changed(changed(inclusion_case(nodes, 1, 0, entries[0]), ["size"], 0),
                                                    ["proof", "size"], 0))[0])

    # every consistency proof between two complete sizes of the 21-leaf log
    total = accepted = mutants = refused = 0
    for a_n in range(22):
        for b_n in range(a_n, 22):
            a, b = ck.leaf_position(a_n), ck.leaf_position(b_n)
            case = consistency_case(nodes, a, b)
            total += 1
            accepted += ck.registry_mmr_consistency(case)[0] is True
            pr = case["proof"]
            bad = [changed(case, ["old_root"], flip(case["old_root"])), changed(case, ["new_root"], flip(case["new_root"])),
                   changed(case, ["proof", "size_b"], b + 1), changed(case, ["proof", "v"], 1.0),
                   changed(case, ["proof", "old_peaks"], "<removed>"), changed(case, ["new_size"], True)]
            bad += [changed(case, ["proof", "old_peaks", j], flip(w)) for j, w in enumerate(pr["old_peaks"])]
            bad += [changed(case, ["proof", "new_peaks", j], flip(w)) for j, w in enumerate(pr["new_peaks"])]
            for j, w in enumerate(pr["witness"]):
                bad += [changed(case, ["proof", "witness", j, m], flip(x)) for m, x in enumerate(w)]
                if w:
                    bad.append(changed(case, ["proof", "witness", j], w[:-1]))
                bad.append(changed(case, ["proof", "witness", j], w + [case["new_root"]]))
            if len(set(pr["new_peaks"])) > 1:
                bad.append(changed(case, ["proof", "new_peaks"], list(reversed(pr["new_peaks"]))))
            if a != b:
                bad.append(changed(changed(changed(case, ["old_size"], b), ["new_size"], a), ["proof", "size_a"], b))
            mutants += len(bad)
            refused += sum(ck.registry_mmr_consistency(x)[0] is False for x in bad)
    check("mmr_consistency: all %d proofs between two complete sizes of the 21-leaf log are accepted, from the empty log "
          "and between equal sizes too" % total, total == 253 and accepted == total)
    check("mmr_consistency: all %d of them changed one way at a time are refused (a root, size, header or member, an old or "
          "new peak, a sibling, a path short or long, the new peaks reversed, the sizes swapped)" % mutants, refused == mutants)
    empty = consistency_case(nodes, 0, 7)
    check("mmr_consistency: the empty log's root is 32 zero bytes, and any other old_root is refused",
          empty["old_root"] == "00" * 32 and not ck.registry_mmr_consistency(changed(empty, ["old_root"], "11" * 32))[0])

    # the TRACE registry's eight MMR and checkpoint cases
    answers = {}
    for op in ("mmr_inclusion", "mmr_consistency", "checkpoint_signature"):
        cases, batch = tc.load("trace-registry-verifier-v1/" + op)
        for c in batch["cases"]:
            answers[c["id"]] = (ck.READERS[op](c["input"])[0], cases[c["id"]], op, c["input"])
    check("the TRACE registry's 8 MMR and checkpoint cases: every answer as the registry expects (3 accepted, 5 refused)",
          len(answers) == 8 and all(got is want for got, want, _, _ in answers.values())
          and sum(want for _, want, _, _ in answers.values()) == 3)
    good = {op: inp for got, want, op, inp in answers.values() if want}
    cp = good["checkpoint_signature"]["checkpoint"]
    sig_bad = [changed(good["checkpoint_signature"], ["checkpoint", m], flip(cp[m]) if isinstance(cp[m], str) and cp[m]
                       else (cp[m] + 1 if type(cp[m]) is int else "x")) for m in ck.SIGNED]
    sig_bad += [changed(good["checkpoint_signature"], ["checkpoint", "signature"], flip(cp["signature"])),
                changed(good["checkpoint_signature"], ["checkpoint", "prev_root"], "<removed>"),
                changed(good["checkpoint_signature"], ["checkpoint", "note"], "x"),
                changed(good["checkpoint_signature"], ["checkpoint", "timestamp"], cp["timestamp"] + "\n"),
                changed(good["checkpoint_signature"], ["checkpoint", "mmr_size"], 8.0),
                changed(good["checkpoint_signature"], ["checkpoint", "consistency_proof"], []),
                changed(changed(good["checkpoint_signature"], ["checkpoint", "key_id"], cp["key_id"].upper()),
                        ["trusted_key_id"], cp["key_id"].upper()),
                changed(good["checkpoint_signature"], ["trusted_key_id"], "<removed>")]
    check("checkpoint_signature: the accepted case with each signed member, the signature, or its shape changed one way at "
          "a time is refused (%d changes)" % len(sig_bad),
          all(ck.registry_checkpoint_signature(x)[0] is False for x in sig_bad))
    with_proof = changed(good["checkpoint_signature"], ["checkpoint", "consistency_proof"], consistency_case(nodes, 4, 11)["proof"])
    check("checkpoint_signature: a consistency_proof of the schema's shape beside it does not change the answer, as the "
          "registry's proof is outside its signature", ck.registry_checkpoint_signature(with_proof)[0] is True)
    check("checkpoint_signature: one of another shape is refused, as the schema allows the checkpoint none",
          ck.registry_checkpoint_signature(changed(with_proof, ["checkpoint", "consistency_proof", "witness"], "x"))[0] is False)
    check("the corpus's signing body is the members other than signature, sorted, with no whitespace",
          ck.signing_body(cp) == '{"key_id":"%s","kind":"mmr_checkpoint","log_id":"synthetic-corpus/v1","mmr_size":8,'
          '"prev_root":"","prev_size":0,"root":"%s","timestamp":"2026-10-25T00:00:00Z","v":1}' % (cp["key_id"], cp["root"]))

    # the signing body against Python's json.dumps
    pool = [chr(c) for c in list(range(0, 0x80)) + [0xA0, 0xE9, 0x2028, 0x2029, 0x3042, 0xFEFF, 0xFFFF, 0xD800, 0xDBFF,
                                                    0xDC00, 0xDFFF, 0x10000, 0x1F600, 0x10FFFF]]
    same = True
    for _ in range(2000):
        s = "".join(rnd.choice(pool) for _ in range(rnd.randint(1, 12)))
        c = dict(cp, log_id=s, mmr_size=rnd.randrange(1, 1 << 70), prev_size=rnd.randrange(0, 1 << 70))
        same = same and ck.signing_body(c) == json.dumps({k: c[k] for k in ck.SIGNED}, sort_keys=True, separators=(",", ":"))
    check("the signing body is Python's json.dumps(sort_keys=True, separators=(',', ':')) byte for byte, on 2000 random "
          "log_ids with control characters, quotes, backslashes, non-ASCII, astral characters and lone surrogates", same)

    # checkpoints signed here
    seeds = [hashlib.sha256(b"hs_trace_checkpoint_test seed %d" % n).digest() for n in range(12)]
    made = [signed_checkpoint(seeds[n], ["trace-registry/v1", "log éあ\U0001F600", "a\"b\\c\n"][n % 3],
                              ck.leaf_position(n + 3), nodes[n].hex(), 0 if n % 2 else ck.leaf_position(n + 1),
                              "" if n % 2 else nodes[n + 1].hex(), "2026-12-09T%02d:00:00%sZ" % (n, ".5" if n % 4 else ""))
            for n in range(12)]
    check("checkpoints signed here over the hex of SHA-256 of their signing body are accepted under their pinned key, "
          "%d of them, ASCII and non-ASCII log_ids alike" % len(made),
          all(ck.registry_checkpoint_signature({"checkpoint": m, "trusted_key_id": m["key_id"]})[0] for m in made))
    other = [dict(m, key_id=made[(n + 1) % len(made)]["key_id"]) for n, m in enumerate(made)]
    check("each with another checkpoint's key put in, and that key pinned, is refused",
          not any(ck.registry_checkpoint_signature({"checkpoint": m, "trusted_key_id": m["key_id"]})[0] for m in other))
    raw = []
    for n in (1, 4, 7):
        m = dict(made[n])
        body = json.dumps({k: m[k] for k in ck.SIGNED}, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        m["signature"] = sign(seeds[n], hashlib.sha256(body.encode("utf-8")).hexdigest().encode("ascii"))[1].hex()
        raw.append(m)
    check("a signature over the body with log_id's characters written as raw UTF-8 (as RFC 8785 would write them) is "
          "refused: the escaping is part of what is signed",
          not any(ck.registry_checkpoint_signature({"checkpoint": m, "trusted_key_id": m["key_id"]})[0] for m in raw))
    over = []
    for n in (0, 5):
        m = dict(made[n])
        body = ck.signing_body(m).encode("ascii")
        for msg in (body, hashlib.sha256(body).digest()):
            over.append(dict(m, signature=sign(seeds[n], msg)[1].hex()))
    check("a signature over the body itself, or over the 32-byte digest, is refused: the key signs the digest's hex text",
          not any(ck.registry_checkpoint_signature({"checkpoint": m, "trusted_key_id": m["key_id"]})[0] for m in over))
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    except ImportError:
        Ed25519PrivateKey = None
    if Ed25519PrivateKey is None:
        check("signatures written here against cryptography's: skipped, cryptography is not installed", True)
    else:
        agree = True
        for n, seed in enumerate(seeds):
            sk = Ed25519PrivateKey.from_private_bytes(seed)
            pub = sk.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
            msg = ck.signed_message(made[n])
            agree = agree and sign(seed, msg) == (pub, sk.sign(msg))
        check("the keys and signatures written here are the same bytes as cryptography's from the same 12 seeds", agree)

    # the command line
    with tempfile.TemporaryDirectory() as d:
        codes = []
        for want in ("case-016", "case-017"):
            inp = answers[want][3]
            p = os.path.join(d, want + ".json")
            json.dump({"operation": "checkpoint_signature", "input": inp}, open(p, "w"))
            codes.append(ck.main([p]))
        p = os.path.join(d, "other.json")
        json.dump({"operation": "batch_inclusion", "input": {}}, open(p, "w"))
        codes.append(ck.main([p]))
        codes.append(ck.main([]))
    check("the command line exits 0 for an accepted case, 1 for a refused one, and 2 for an operation it does not read or "
          "no argument", codes == [0, 1, 2, 2])

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("HS_TRACE_CHECKPOINT_SELFTEST ok" if not FAILS else "HS_TRACE_CHECKPOINT_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
