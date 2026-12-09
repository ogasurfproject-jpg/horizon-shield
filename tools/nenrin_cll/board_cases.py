"""The TSUNAGI board's nenrin-cll-proofs-v1 cases, made from the NENRIN ledger's kept export by nenrin_cll.py.

    python3 -I board_cases.py --write     writes tools/tsunagi/expected/nenrin-cll-proofs-v1/cases.json
    python3 -I board_cases.py --check     makes them again and compares with the pinned file byte for byte

The cases are fixed at the first 478 entries of workers/hs-ledger/nenrin/survive-v0/kept/export.jsonl, the export as it
stood on 2026-12-09: the export may grow, these cases do not. Before anything is made, the first 478 entries must give
the chain head and the first-478-lines SHA-256 written below, so a changed export stops this rather than changing the
cases.

13 real proofs, each expected true: 7 inclusion proofs (entries and sizes chosen to touch one-leaf trees, the leftmost
and rightmost leaves, a mountain's last leaf, and the full 478) and 6 consistency proofs between sizes. Then each of the
13 changed in exactly one place, each expected false. Every case is in the TRACE registry's portable verifier corpus
shape, {"id", "operation", "input", "expected"}, with operation mmr_inclusion or mmr_consistency, so any reader of that
corpus reads these unchanged.
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import nenrin_cll as T  # noqa: E402

EXPORT = os.path.join(ROOT, "workers", "hs-ledger", "nenrin", "survive-v0", "kept", "export.jsonl")
OUT = os.path.join(ROOT, "tools", "tsunagi", "expected", "nenrin-cll-proofs-v1", "cases.json")
ENTRIES = 478
HEAD_478 = "2cb196ebbb5e9f3d477f2a24d0a6e213c1f9948718f350e22e511465e35e89c4"
PREFIX_SHA256 = "a7bd2c6a8af76214e76cd179231a60a0303242e1b52ab4100d4327bff8516bd9"   # the first 478 lines of the kept export, as of 2026-12-09


def flip(h):
    return h[:-1] + ("0" if h[-1] != "0" else "1")


def prefix(text):
    lines = [ln for ln in text.splitlines() if ln.strip()][:ENTRIES]
    return lines, hashlib.sha256(("\n".join(lines) + "\n").encode("utf-8")).hexdigest()


def make():
    text = open(EXPORT, encoding="utf-8").read()
    lines, psha = prefix(text)
    entries = T.read_export("\n".join(lines))
    if len(entries) != ENTRIES or entries[-1].hex() != HEAD_478 or psha != PREFIX_SHA256:
        raise SystemExit("STOP: the kept export's first %d entries are not the ones these cases were made from" % ENTRIES)
    m = T.MMR(entries)
    cases = []

    def add(op, inp, want, note):
        cases.append({"id": "ncll-%02d" % (len(cases) + 1), "operation": op, "input": inp, "expected": want, "note": note})

    inc = [(1, 1), (7, 5), (64, 64), (255, 100), (478, 1), (478, 300), (478, 478)]
    con = [(1, 7), (7, 64), (64, 255), (255, 478), (100, 478), (477, 478)]
    good_inc = [T.inclusion(m, entries, e, n) for n, e in inc]
    good_con = [T.consistency(m, a, b) for a, b in con]
    for (n, e), x in zip(inc, good_inc):
        add("mmr_inclusion", x, True, "entry %d in the MMR of the first %d entries" % (e, n))
    for (a, b), x in zip(con, good_con):
        add("mmr_consistency", x, True, "from the first %d entries to the first %d" % (a, b))

    def changed(x, path, value):
        y = json.loads(json.dumps(x))
        at = y
        for p in path[:-1]:
            at = at[p]
        at[path[-1]] = value
        return y
    g = good_inc
    bad_inc = [
        (changed(g[0], ["root"], flip(g[0]["root"])), "the root changed in its last hex digit"),
        (changed(g[1], ["proof", "witness", 0], flip(g[1]["proof"]["witness"][0])), "a witness value changed"),
        (changed(g[2], ["body_digest"], entries[62].hex()), "the body digest of another entry"),
        (changed(changed(g[3], ["leaf_index"], 100), ["proof", "leaf_index"], 100), "the leaf index moved by one, in the input and the proof"),
        (changed(g[4], ["proof", "peaks_right", 0], flip(g[4]["proof"]["peaks_right"][0])), "a peak to the right changed"),
        (changed(g[5], ["proof", "witness"], g[5]["proof"]["witness"][:-1]), "the witness one value short"),
        (changed(g[6], ["proof", "peaks_left", 0], flip(g[6]["proof"]["peaks_left"][0])), "a peak to the left changed"),
    ]
    c = good_con
    bad_con = [
        (changed(c[0], ["proof", "old_peaks", 0], flip(c[0]["proof"]["old_peaks"][0])), "an old peak changed"),
        (changed(c[1], ["proof", "new_peaks", -1], flip(c[1]["proof"]["new_peaks"][-1])), "a new peak changed"),
        (changed(c[2], ["proof", "witness", 0, 0], flip(c[2]["proof"]["witness"][0][0])), "a path value changed"),
        (changed(c[3], ["old_root"], flip(c[3]["old_root"])), "the old root changed"),
        (changed(c[4], ["new_root"], flip(c[4]["new_root"])), "the new root changed"),
        (changed(c[5], ["proof", "witness", 0], c[5]["proof"]["witness"][0] + [c[5]["proof"]["new_peaks"][0]]), "a path one value too long"),
    ]
    for x, note in bad_inc:
        add("mmr_inclusion", x, False, note)
    for x, note in bad_con:
        add("mmr_consistency", x, False, note)
    doc = {"format": "nenrin-cll-proofs-v1",
           "about": ("Real MMR proofs over the NENRIN ledger's first 478 entries, in the TRACE registry's portable verifier corpus "
                     "shapes, and each changed in one place. Made by tools/nenrin_cll/board_cases.py from the kept export; the "
                     "MMR is draft-mih-scitt-checkpointed-local-log-02's (leaf = SHA-256(0x00 || entry_sha256))."),
           "source": {"export": "workers/hs-ledger/nenrin/survive-v0/kept/export.jsonl", "entries": ENTRIES,
                      "first_lines_sha256": psha, "head_entry_sha256": HEAD_478,
                      "checkpoint": {k: v for k, v in T.checkpoint(m, ENTRIES).items() if k in ("mmr_size", "root", "commitment")}},
           "cases": cases}
    return json.dumps(doc, indent=1, sort_keys=True) + "\n", psha


def main(argv):
    text, psha = make()
    if argv == ["--write"]:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        open(OUT, "w", encoding="utf-8").write(text)
        print("NCLL_CASES_WRITTEN %s (first lines %s)" % (hashlib.sha256(text.encode()).hexdigest(), psha))
        return 0
    if argv == ["--check"]:
        same = open(OUT, encoding="utf-8").read() == text
        print("NCLL_CASES_SAME" if same else "NCLL_CASES_DIFFER")
        return 0 if same else 1
    print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
