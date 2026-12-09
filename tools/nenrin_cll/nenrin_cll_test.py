"""Offline checks of nenrin_cll.py: python3 -I tools/nenrin_cll/nenrin_cll_test.py      NENRIN_CLL_TESTS_PASS

No network and no key. The MMR against the CLL -02 known answers that tools/trace_anchor/hs_trace_checkpoint_test.py pins
(the 21-entry log's 39 node values and 22 commitments, by their SHA-256); the ledger's kept export
(workers/hs-ledger/nenrin/survive-v0/kept/export.jsonl) as one chain; every inclusion proof at several sizes and the
consistency proofs between them, each read by two checkers written apart from this tool (hs_trace_checkpoint.py's
included_root, and nenrin_cll_check.py); each proof changed one way at a time, refused by both; and a rewritten history,
which a holder of an earlier checkpoint catches.
"""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
FAILS, COUNT = [], [0]


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


T = _load("nenrin_cll", os.path.join(HERE, "nenrin_cll.py"))
C = _load("nenrin_cll_check", os.path.join(HERE, "nenrin_cll_check.py"))
ck = _load("hs_trace_checkpoint", os.path.join(ROOT, "tools", "trace_anchor", "hs_trace_checkpoint.py"))
kat = _load("hs_trace_checkpoint_test", os.path.join(ROOT, "tools", "trace_anchor", "hs_trace_checkpoint_test.py"))
EXPORT = os.path.join(ROOT, "workers", "hs-ledger", "nenrin", "survive-v0", "kept", "export.jsonl")


def check(what, cond):
    COUNT[0] += 1
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        FAILS.append(what)


def both(d):
    """(the reader's verdict, the minimal checker's verdict) for one proof input."""
    if "body_digest" in d:
        return ck.registry_mmr_inclusion(d)[0], C.check_inclusion(d)
    return ck.registry_mmr_consistency(d)[0], C.check_consistency(d)


def refused_by_both(d):
    try:
        a = ck.registry_mmr_inclusion(d)[0] if "body_digest" in d else ck.registry_mmr_consistency(d)[0]
    except Exception:
        a = False
    try:
        b = C.check_inclusion(d) if "body_digest" in d else C.check_consistency(d)
    except Exception:
        b = False
    return a is False and b is False


def flip(x):
    return x[:-1] + ("0" if x[-1] != "0" else "1")


def mutate(d, path, value):
    out = json.loads(json.dumps(d))
    at = out
    for p in path[:-1]:
        at = at[p]
    at[path[-1]] = value
    return out


def main():
    # CLL -02's known answers
    entries = [hashlib.sha256(("cll-02 vector entry %d" % k).encode()).digest() for k in range(21)]
    m = T.MMR(entries)
    check("CLL -02: the 21-entry log built here has 39 nodes whose values hash to the vectors' own",
          len(m.nodes) == 39 and hashlib.sha256(b"".join(m.nodes)).hexdigest() == kat.NODES39)
    commits = [bytes.fromhex(T.checkpoint(m, n)["commitment"]) for n in range(22)]
    check("CLL -02: the commitments of the 22 sizes (0 to 21 entries) hash to the vectors' own", hashlib.sha256(b"".join(commits)).hexdigest() == kat.COMMITS22)
    big = T.MMR([hashlib.sha256(b"x%d" % k).digest() for k in range(600)])
    check("sizes, peaks and node heights agree with hs_trace_checkpoint.py's index_height, peaks and leaf_position for 0 to 600 entries",
          all(big.size_after[n] == ck.leaf_position(n) and big.stacks[n] == ck.peaks(big.size_after[n]) for n in range(601))
          and all(big.heights[i] == ck.index_height(i) for i in range(len(big.nodes))))

    # the ledger's kept export as one chain
    text = open(EXPORT, encoding="utf-8").read()
    es = T.read_export(text)
    L = T.MMR(es)
    N = len(es)
    cp = T.checkpoint(L, N)
    check("the kept export reads as one chain of %d entries, its head line naming the last" % N,
          N > 400 and cp["mmr_size"] == 2 * N - bin(N).count("1") and len(cp["peaks"]) == bin(N).count("1"))
    check("the checkpoint is unsigned and says so, and its root is its peaks bagged", cp["signed"] is False
          and cp["root"] == ck.bag([bytes.fromhex(x) for x in cp["peaks"]]).hex())

    sizes = [1, 2, 3, 7, 8, 64, 100, 255, 256, N - 1, N]
    inc_total, inc_ok = 0, 0
    for n in sizes:
        for e in range(1, n + 1):
            r = both(T.inclusion(L, es, e, n))
            inc_total += 1
            inc_ok += r == (True, True)
    check("every inclusion proof at %d sizes (%d proofs) is accepted by both checkers" % (len(sizes), inc_total), inc_ok == inc_total)
    con_total, con_ok = 0, 0
    for a in [0] + sizes:
        for b in sizes:
            if a <= b:
                con_total += 1
                con_ok += both(T.consistency(L, a, b)) == (True, True)
    check("every consistency proof between those sizes (%d proofs) is accepted by both checkers" % con_total, con_ok == con_total)

    inc = T.inclusion(L, es, 200, N)
    for what, path, value in (("a witness value", ["proof", "witness", 0], flip(inc["proof"]["witness"][0])),
                              ("the body digest (another entry)", ["body_digest"], es[200].hex()),
                              ("the leaf index", ["leaf_index"], 200), ("the proof's leaf index", ["proof", "leaf_index"], 200),
                              ("a right peak", ["proof", "peaks_right", 0], flip(inc["proof"]["peaks_right"][0])),
                              ("the root", ["root"], flip(inc["root"])),
                              ("one witness value too few", ["proof", "witness"], inc["proof"]["witness"][:-1]),
                              ("a size that is not complete", ["size"], inc["size"] + 1)):
        check("inclusion changed (%s): refused by both" % what, refused_by_both(mutate(inc, path, value)))
    con = T.consistency(L, 300, N)
    for what, path, value in (("an old peak", ["proof", "old_peaks", 0], flip(con["proof"]["old_peaks"][0])),
                              ("a new peak", ["proof", "new_peaks", -1], flip(con["proof"]["new_peaks"][-1])),
                              ("a path value", ["proof", "witness", 1, 0], flip(con["proof"]["witness"][1][0])),
                              ("the old root", ["old_root"], flip(con["old_root"])),
                              ("the old size", ["old_size"], con["old_size"] + 1)):
        check("consistency changed (%s): refused by both" % what, refused_by_both(mutate(con, path, value)))

    # the chain must hold before anything is built
    lines = text.splitlines()
    rows = [json.loads(x) for x in lines]

    def refused(rs):
        try:
            T.read_export("\n".join(json.dumps(r) for r in rs))
            return False
        except ValueError:
            return True
    r2 = json.loads(json.dumps(rows))
    r2[99]["entry_sha256"] = flip(r2[99]["entry_sha256"])
    check("an entry_sha256 changed in the middle: the chain breaks at the next entry, refused", refused(r2))
    check("an entry left out (a gap in n): refused", refused(rows[:50] + rows[51:]))
    check("an entry repeated: refused", refused(rows[:50] + [rows[49]] + rows[50:]))
    r3 = json.loads(json.dumps(rows))
    r3[10]["entry_sha256"] = r3[10]["entry_sha256"].upper()
    check("upper-case hex: refused", refused(r3))
    check("a head line naming another entry: refused", refused(rows[:-2] + [rows[-1]]))
    check("without the head line the entries still read", len(T.read_export("\n".join(lines[:-1]))) == N)

    # a rewritten history: entry 100 replaced and the chain written again after it
    fake = [bytes(x) for x in es]
    fake[99] = hashlib.sha256(b"a different entry 100").digest()
    F = T.MMR(fake)
    held = T.checkpoint(L, 150)   # a checkpoint someone kept before the rewrite
    proof = T.consistency(F, 150, N)
    check("a rewritten history: its own proof from 150 entries is well formed, but its old root is not the root a holder kept",
          both(proof) == (True, True) and proof["old_root"] != held["root"])
    check("and the rewritten log's proof made to claim the kept root is refused by both",
          refused_by_both(mutate(proof, ["old_root"], held["root"])))

    # the command line
    with tempfile.TemporaryDirectory() as t:
        out = subprocess.run([sys.executable, "-I", os.path.join(HERE, "nenrin_cll.py"), "inclusion", EXPORT, "5", "--entries", "8"],
                             capture_output=True, text=True)
        p = os.path.join(t, "inc.json")
        open(p, "w").write(out.stdout)
        a = subprocess.run([sys.executable, "-I", os.path.join(HERE, "nenrin_cll_check.py"), p], capture_output=True, text=True)
    check("the command line: an inclusion proof printed by the tool is accepted by the checker's command line",
          out.returncode == 0 and a.returncode == 0 and a.stdout.strip() == "accepted")

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("NENRIN_CLL_TESTS_PASS" if not FAILS else "NENRIN_CLL_TESTS_FAIL")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
