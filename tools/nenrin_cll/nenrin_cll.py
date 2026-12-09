"""The NENRIN ledger's head as an MMR checkpoint in the shape of SCITT's checkpointed local log (offline, no key).

    python3 nenrin_cll.py checkpoint  <export.jsonl> [--entries N]   the checkpoint of the first N entries (default all)
    python3 nenrin_cll.py inclusion   <export.jsonl> <n> [--entries N] the inclusion proof of entry n (1-based) at N
    python3 nenrin_cll.py consistency <export.jsonl> <A> <B>          the consistency proof from A entries to B entries

Reads the ledger's public export (https://ledger.horizonshield.dev/ledger/export.jsonl: one JSON object per entry, n from
1, each with entry_sha256 and prev_entry_sha256, and a last line of schema jidec-head-v1 naming the head). Before
anything is built the export must read as one chain: n is 1, 2, 3 ... with no gap or repeat, each entry_sha256 and
prev_entry_sha256 is 64 lowercase hex digits, each prev_entry_sha256 is the entry before it (the first is 64 zeros),
and the head line, when there is one, names the last entry's n and entry_sha256.

The MMR is the one draft-mih-scitt-checkpointed-local-log-02 uses (the MMR profile of draft-ietf-scitt-receipts-mmr-
profile): the leaf for entry n is SHA-256(0x00 || entry_sha256 as 32 bytes), appended in order of n; an interior node
at array index i is SHA-256(be64(i + 1) || left || right). It is built here with a stack of peaks (merge while the two
rightmost have one height), not with index_height, so a reader that uses index_height checks it from another side.

A checkpoint gives, for N entries: the MMR size (its node count), the peaks (highest first, as -02's accumulator), the
commitment (SHA-256 of the peaks concatenated, as -02's commitment digest), and the root the TRACE registry's checkpoints
carry (the peaks bagged right to left). Proofs are in the TRACE registry's corpus shapes (mmr_inclusion,
mmr_consistency), so tools/trace_anchor/hs_trace_checkpoint.py reads them as they are. Nothing is signed: a signed
checkpoint needs a key, and no key is made here.
"""
import hashlib
import json
import re
import sys

HEX64 = re.compile(r"^[0-9a-f]{64}$")
ZERO = "0" * 64


def read_export(text):
    """The entries of an export, as a list of 32-byte entry_sha256 values in order of n, checked as one chain."""
    rows = [json.loads(ln) for ln in text.splitlines() if ln.strip()]
    head = None
    if rows and rows[-1].get("schema") == "jidec-head-v1":
        head = rows.pop()
    out, prev = [], ZERO
    for k, r in enumerate(rows, 1):
        if not isinstance(r, dict) or r.get("n") != k or type(r.get("n")) is not int:
            raise ValueError("entry %d: n is not %d (a gap, a repeat or a line out of order)" % (k, k))
        e, p = r.get("entry_sha256"), r.get("prev_entry_sha256")
        if not (isinstance(e, str) and HEX64.match(e) and isinstance(p, str) and HEX64.match(p)):
            raise ValueError("entry %d: entry_sha256 and prev_entry_sha256 must be 64 lowercase hex digits" % k)
        if p != prev:
            raise ValueError("entry %d: prev_entry_sha256 is not the entry before it (the chain is broken)" % k)
        out.append(bytes.fromhex(e))
        prev = e
    if head is not None and (head.get("n") != len(out) or head.get("head") != prev):
        raise ValueError("the head line does not name the last entry")
    return out


def sha(*parts):
    return hashlib.sha256(b"".join(parts)).digest()


def leaf(entry):
    return sha(b"\x00", entry)


class MMR:
    """Nodes in one array in the order they are added; heights and the peak stack kept as they are made."""

    def __init__(self, entries=()):
        self.nodes, self.heights, self.stack = [], [], []
        self.size_after = [0]   # node count after each number of leaves
        self.stacks = [[]]      # peak indices after each number of leaves
        for e in entries:
            self.add(e)

    def add(self, entry):
        self.nodes.append(leaf(entry))
        self.heights.append(0)
        self.stack.append(len(self.nodes) - 1)
        while len(self.stack) > 1 and self.heights[self.stack[-1]] == self.heights[self.stack[-2]]:
            r, l = self.stack.pop(), self.stack.pop()
            i = len(self.nodes)
            self.nodes.append(sha((i + 1).to_bytes(8, "big"), self.nodes[l], self.nodes[r]))
            self.heights.append(self.heights[r] + 1)
            self.stack.append(i)
        self.size_after.append(len(self.nodes))
        self.stacks.append(list(self.stack))

    def leaf_index_of(self, e):
        """The array index of the leaf for leaf number e (0-based): the node count before it was added."""
        return self.size_after[e]

    def path(self, i, last):
        """Sibling indices from node i up to its peak in the MMR whose last node index is last."""
        out, h = [], self.heights[i]
        while True:
            span = (2 << h) - 1                       # nodes in a mountain of height h + 1
            if i + 1 < len(self.heights) and i + 1 <= last and self.heights[i + 1] == h + 1:
                sib, parent = i - span, i + 1          # i is a right child
            else:
                sib, parent = i + span, i + span + 1   # i is a left child
            if parent > last or sib > last:
                return out
            out.append(sib)
            i, h = parent, h + 1


def bag(values):
    vals = list(values)
    if not vals:
        return bytes(32)
    while len(vals) > 1:
        r = vals.pop()
        l = vals.pop()
        vals.append(sha(r, l))
    return vals[0]


def checkpoint(m, n):
    tops = m.stacks[n]
    pk = [m.nodes[t] for t in tops]
    return {"schema": "nenrin-cll-checkpoint-v0", "log": "nenrin", "entries": n, "mmr_size": m.size_after[n],
            "peaks": [p.hex() for p in pk], "commitment": sha(*pk).hex() if pk else hashlib.sha256(b"").hexdigest(),
            "root": bag(pk).hex(), "signed": False,
            "note": "Unsigned: no key is made here. The peaks are the -02 accumulator, highest first; root is them bagged right to left."}


def inclusion(m, entries, n_entry, n):
    """The mmr_inclusion input for entry n_entry (1-based) in the MMR of the first n entries."""
    if not 1 <= n_entry <= n:
        raise ValueError("entry %d is not among the first %d" % (n_entry, n))
    e = n_entry - 1
    size, tops = m.size_after[n], m.stacks[n]
    i = m.leaf_index_of(e)
    k = next(q for q, t in enumerate(tops) if t >= i)
    return {"root": bag(m.nodes[t] for t in tops).hex(), "size": size, "leaf_index": e, "body_digest": entries[e].hex(),
            "proof": {"v": 1, "kind": "inclusion", "size": size, "leaf_index": e,
                      "witness": [m.nodes[j].hex() for j in m.path(i, size - 1)],
                      "peaks_left": [m.nodes[t].hex() for t in tops[:k]], "peaks_right": [m.nodes[t].hex() for t in tops[k + 1:]]}}


def consistency(m, a, b):
    """The mmr_consistency input from the first a entries to the first b (a <= b)."""
    if not 0 <= a <= b < len(m.size_after):
        raise ValueError("need 0 <= A <= B <= the number of entries")
    sa, sb = m.size_after[a], m.size_after[b]
    old, new = m.stacks[a], m.stacks[b]
    return {"old_root": bag(m.nodes[t] for t in old).hex(), "old_size": sa, "new_root": bag(m.nodes[t] for t in new).hex(),
            "new_size": sb, "proof": {"v": 1, "kind": "consistency", "size_a": sa, "size_b": sb,
                                      "old_peaks": [m.nodes[t].hex() for t in old],
                                      "witness": [[m.nodes[j].hex() for j in m.path(q, sb - 1)] for q in old],
                                      "new_peaks": [m.nodes[t].hex() for t in new]}}


def _opt(args, name, default):
    if name in args:
        i = args.index(name)
        v = int(args[i + 1])
        del args[i:i + 2]
        return v
    return default


def main(argv):
    args = list(argv)
    if len(args) < 2 or args[0] not in ("checkpoint", "inclusion", "consistency"):
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    entries = read_export(open(args[1], encoding="utf-8").read())
    n = _opt(args, "--entries", len(entries))
    if not 0 <= n <= len(entries):
        raise SystemExit("--entries must be from 0 to %d" % len(entries))
    m = MMR(entries[:max(n, int(args[3]) if args[0] == "consistency" and len(args) > 3 else 0)])
    if args[0] == "checkpoint":
        out = checkpoint(m, n)
    elif args[0] == "inclusion":
        out = inclusion(m, entries, int(args[2]), n)
    else:
        out = consistency(m, int(args[2]), int(args[3]))
    print(json.dumps(out, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
