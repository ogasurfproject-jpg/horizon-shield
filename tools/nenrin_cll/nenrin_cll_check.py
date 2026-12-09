"""A minimal checker of MMR inclusion and consistency proofs, written apart from nenrin_cll.py and from
tools/trace_anchor/hs_trace_checkpoint.py: python3 nenrin_cll_check.py <proof.json>   (accepted or refused; exit 0 or 1)

It splits a complete MMR into its mountains (perfect trees of 2^(h+1) - 1 nodes, left to right, as the -02 profile lays
them out), finds a leaf's mountain from the leaf counts, and walks down that mountain from its root to the leaf, then back
up with the witness. It uses no index_height and no stack of peaks. Hashing is the -02 profile's: a leaf is
SHA-256(0x00 || body_digest), the node at array index i is SHA-256(be64(i + 1) || left || right), and a root is the peaks
bagged right to left. The proof shapes are the TRACE registry corpus's mmr_inclusion and mmr_consistency inputs.
"""
import hashlib
import json
import re
import sys

HEX = re.compile(r"^[0-9a-f]{64}$")


def h(*p):
    return hashlib.sha256(b"".join(p)).digest()


def mountains(size):
    """[(base index, height)] of a complete MMR of size nodes, left to right; None when size is not complete."""
    out, base, left = [], 0, size
    while left:
        hh = (left + 1).bit_length() - 1
        n = (1 << (hh + 1)) - 1
        if n > left:
            hh -= 1
            n = (1 << (hh + 1)) - 1
        if n <= 0:
            return None
        if out and hh >= out[-1][1]:
            return None
        out.append((base, hh))
        base += n
        left -= n
    return out


def frames(base, height, j, stop=0):
    """From the root of the perfect tree at base down to the subtree of height stop holding leaf j (counted inside the
    tree): [(the parent's index, whether we went left, the sibling's index)], top first."""
    out = []
    while height > stop:
        half = (1 << height) - 1          # nodes in each child tree
        root = base + 2 * half
        if j < (1 << (height - 1)):
            out.append((root, True, base + 2 * half - 1))
        else:
            out.append((root, False, base + half - 1))
            base += half
            j -= 1 << (height - 1)
        height -= 1
    return out


def climb(value, fr, witness):
    if len(witness) != len(fr):
        return None
    for (parent, went_left, _), w in zip(reversed(fr), witness):
        value = h((parent + 1).to_bytes(8, "big"), value, w) if went_left else h((parent + 1).to_bytes(8, "big"), w, value)
    return value


def bag(vals):
    v = list(vals)
    if not v:
        return bytes(32)
    while len(v) > 1:
        r = v.pop()
        l = v.pop()
        v.append(h(r, l))
    return v[0]


def hexes(xs):
    if not isinstance(xs, list) or not all(isinstance(x, str) and HEX.match(x) for x in xs):
        raise ValueError("a list of 64 lowercase hex values was expected")
    return [bytes.fromhex(x) for x in xs]


def check_inclusion(d):
    p = d["proof"]
    if p.get("kind") != "inclusion" or p.get("size") != d["size"] or p.get("leaf_index") != d["leaf_index"]:
        return False
    ms = mountains(d["size"])
    if ms is None:
        return False
    e = d["leaf_index"]
    for k, (base, height) in enumerate(ms):
        if e < (1 << height):
            break
        e -= 1 << height
    else:
        return False
    if len(p["peaks_left"]) != k or len(p["peaks_right"]) != len(ms) - k - 1:
        return False
    top = climb(h(b"\x00", bytes.fromhex(d["body_digest"])), frames(base, height, e), hexes(p["witness"]))
    return top is not None and bag(hexes(p["peaks_left"]) + [top] + hexes(p["peaks_right"])).hex() == d["root"]


def check_consistency(d):
    p = d["proof"]
    if p.get("kind") != "consistency" or p.get("size_a") != d["old_size"] or p.get("size_b") != d["new_size"]:
        return False
    old, new = mountains(d["old_size"]), mountains(d["new_size"])
    if old is None or new is None or d["old_size"] > d["new_size"]:
        return False
    op, npk, wit = hexes(p["old_peaks"]), hexes(p["new_peaks"]), p["witness"]
    if len(op) != len(old) or len(npk) != len(new) or len(wit) != len(old):
        return False
    if bag(op).hex() != d["old_root"] or bag(npk).hex() != d["new_root"]:
        return False
    first_leaf, nfirst = 0, []
    for base, height in new:
        nfirst.append(first_leaf)
        first_leaf += 1 << height
    leaf_at = 0
    for (obase, oheight), value, w in zip(old, op, wit):
        k = max(q for q in range(len(new)) if nfirst[q] <= leaf_at)
        nbase, nheight = new[k]
        fr = frames(nbase, nheight, leaf_at - nfirst[k], oheight)
        reached = climb(value, fr, hexes(w))
        if reached is None or reached != npk[k]:
            return False
        leaf_at += 1 << oheight
    return True


def main(argv):
    d = json.load(open(argv[0], encoding="utf-8"))
    ok = check_inclusion(d) if "body_digest" in d else check_consistency(d)
    print("accepted" if ok else "refused")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
