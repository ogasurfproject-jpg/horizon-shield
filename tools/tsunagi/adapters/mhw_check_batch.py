#!/usr/bin/env python3
"""TSUNAGI adapter for the MHW-0 draft's own checker (check_mhw.py, babyblueviper1/preaction-governance-conformance,
examples/mutual-head-witness), on the board's MHW-0 corpus (parse "batch_mhw_referee", tools/tsunagi/mhw_corpus.py).

  python3 -I mhw_check_batch.py <in> <out>      run with the example's directory as the working directory

The checker (draft 0.1) reads its files at the paths its peers.json gives, under the directory it sits in (its module's
HERE). For each case this adapter writes the case's files into a fresh directory at those paths (peers.json at the top),
points HERE there, calls the checker's own load() and check(data) unchanged, and writes the ids of the failures it
returns, each without its "@where" ({"<case>": {"fails": [ids]}}). A case the checker raises on is {"error": ...}. It
decides nothing: the board's referee compares.
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.getcwd())
import check_mhw  # noqa: E402


def paths(peers):
    """{base name: path relative to the example directory} for every file peers.json names."""
    a, b = peers.get("A", {}), peers.get("B", {})
    rel = [b.get("entries_file"), a.get("holds_file"), a.get("chain_file")] + list(a.get("declaration_files", []))
    return {os.path.basename(r): r for r in rel if r}


def main(src, dst):
    with open(src, encoding="utf-8") as f:
        batch = json.load(f)
    out = {}
    for case in batch:
        with tempfile.TemporaryDirectory() as d:
            try:
                where = paths(json.loads(case["files"]["peers.json"]))
                for name, text in case["files"].items():
                    p = os.path.join(d, where.get(name, name))
                    os.makedirs(os.path.dirname(p), exist_ok=True)
                    with open(p, "w", encoding="utf-8", newline="\n") as f:
                        f.write(text)
                check_mhw.HERE = d
                _, fails = check_mhw.check(check_mhw.load())
                out[case["name"]] = {"fails": sorted({x.split("@", 1)[0] for x in fails})}
            except Exception as e:
                out[case["name"]] = {"error": type(e).__name__ + ": " + str(e)[:160]}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, sort_keys=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
