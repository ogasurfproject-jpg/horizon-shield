#!/usr/bin/env python3
"""Check that the leaf envelopes of a FURUI recorded set rebuild the root of the day record they belong to.

    python3 furui_day_root_check.py <set directory>

The set directory holds bytes/ (the leaf envelopes leaf-<i>.json as the runner served them, checked against the corpus
member by `agent-evidence-vectors recorded check`) and day-record.json, the canonical bytes of the day record
(furui-check-day-v0) as the ledger serves them. With nothing but SHA-256 this checks:

1. day-record.json hashes to the ledger_canonical_sha256 that every leaf names, and is a furui-check-day-v0 record whose
   day and n are the leaves' own;
2. each leaf's leaf_sha256 is sha256(0x00 || the envelope as compact JSON with keys sorted), and its index is its own;
3. each leaf's RFC 6962 audit path rebuilds the root that the day record states.

What it does not check: the runner's Ed25519 signatures (in each envelope and in the day record), the Bitcoin anchor of
the ledger entry that holds the day record, or whether the check recorded in any leaf was right. Exit 0 when all hold,
1 when one does not, 2 when the set cannot be read.
"""
import hashlib
import json
import os
import sys


def leaf_hash(envelope):
    c = json.dumps(envelope, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(b"\x00" + c).digest()


def node(a, b):
    return hashlib.sha256(b"\x01" + a + b).digest()


def root_from_path(index, n, leaf, path):
    """The root an RFC 6962 audit path rebuilds for leaf `index` of a tree of `n` leaves (RFC 9162, section 2.1.3.2)."""
    if not 0 <= index < n:
        raise ValueError("index %d is not in a tree of %d leaves" % (index, n))
    fn, sn, r = index, n - 1, leaf
    for p in path:
        if sn == 0:
            raise ValueError("the audit path is longer than the tree")
        if fn % 2 == 1 or fn == sn:
            r = node(p, r)
            while fn % 2 == 0 and fn != 0:
                fn >>= 1
                sn >>= 1
        else:
            r = node(r, p)
        fn >>= 1
        sn >>= 1
    if sn != 0:
        raise ValueError("the audit path is shorter than the tree")
    return r


def main(argv):
    if len(argv) != 1:
        print(__doc__.split("\n\n")[1].strip(), file=sys.stderr)
        return 2
    d = argv[0]
    try:
        raw = open(os.path.join(d, "day-record.json"), "rb").read()
        rec = json.loads(raw.decode("utf-8"))
        names = sorted(f for f in os.listdir(os.path.join(d, "bytes")) if f.startswith("leaf-") and f.endswith(".json"))
        leaves = [json.load(open(os.path.join(d, "bytes", f), encoding="utf-8")) for f in names]
    except (OSError, ValueError) as e:
        print("cannot read the set: %s" % e, file=sys.stderr)
        return 2
    bad = []
    rec_sha = hashlib.sha256(raw).hexdigest()
    n = rec.get("n")
    if rec.get("schema") != "furui-check-day-v0" or rec.get("tree") != "rfc6962-sha256":
        bad.append("day-record.json is not a furui-check-day-v0 record over an RFC 6962 tree")
    if not isinstance(n, int) or len(leaves) != n:
        bad.append("the day record says n %r; the set holds %d leaves" % (n, len(leaves)))
    root = bytes.fromhex(rec.get("root") or "")
    print("day record %s: day %s, n %s, root %s" % (rec_sha, rec.get("day"), n, root.hex()))
    for name, lf in zip(names, leaves):
        i = lf.get("index")
        if name != "leaf-%s.json" % i:
            bad.append("%s holds index %r" % (name, i))
            continue
        if (lf.get("day_record") or {}).get("ledger_canonical_sha256") != rec_sha:
            bad.append("%s names day record %r, not this one" % (name, (lf.get("day_record") or {}).get("ledger_canonical_sha256")))
        if lf.get("day") != rec.get("day") or lf.get("n") != n:
            bad.append("%s is for day %r with n %r" % (name, lf.get("day"), lf.get("n")))
        h = leaf_hash(lf.get("envelope"))
        if h.hex() != lf.get("leaf_sha256"):
            bad.append("%s: the envelope hashes to %s, the leaf says %s" % (name, h.hex(), lf.get("leaf_sha256")))
        try:
            got = root_from_path(i, n, h, [bytes.fromhex(p) for p in lf.get("proof") or []])
        except (TypeError, ValueError) as e:
            bad.append("%s: %s" % (name, e))
            continue
        ok = got == root
        print("%s: leaf %s, audit path rebuilds the record's root: %s" % (name, h.hex(), "yes" if ok else "no (%s)" % got.hex()))
        if not ok:
            bad.append("%s does not rebuild the root" % name)
    for b in bad:
        print("NOT HOLDING: " + b)
    print("all hold" if not bad else "%d do not hold" % len(bad))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
