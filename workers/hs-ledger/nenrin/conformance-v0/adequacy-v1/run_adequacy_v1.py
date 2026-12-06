#!/usr/bin/env python3
"""adequacy-v1: the mutation adequacy measurement of adequacy-v0, run unchanged (../adequacy-v0/run_adequacy.py, the same
13 declared faults and two controls of its mutations.json, the same Python port), on two sets of frozen corpora:

  board                the seven NENRIN provenance corpora the TSUNAGI board runs every night (109 fixtures):
                       the six it ran on 2026-12-06 and conformance-v0/pinned, which joined the board after that day's
                       measurement because only its three s03 fixtures kill F9
  board-before-pinned  the six corpora alone (79 fixtures), the board set as measured on 2026-12-06

Only the list of corpora differs from adequacy-v0; run_adequacy.py is loaded by path and not edited.

  python3 -I run_adequacy_v1.py --set board|board-before-pinned --out DIR [--tool PATH | --no-tool] [--expect expect.json]

--expect compares the result with the set's entry in expect.json: the run must have a score (both controls hold) and
every fault the entry lists as killed must be killed. A fault killed that the entry lists as survived is reported as
news and is not a failure. The last line is ADEQUACY_V1_OK or ADEQUACY_V1_NG, and the exit code is 0 only with OK.
"""
import argparse
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
V0 = os.path.normpath(os.path.join(HERE, "..", "adequacy-v0", "run_adequacy.py"))
BOARD = [
    ("interop-v0", "interop-v0"),
    ("interop-v0.1", "interop-v0.1"),
    ("interop-v0.2-edge", "interop-v0.2/edge"),
    ("interop-v0.2-action-presence", "interop-v0.2/action-presence"),
    ("interop-v0.3-survivors", "interop-v0.3/survivors"),
    ("interop-v0.3-own-proto", "interop-v0.3/own-proto"),
]
SETS = {"board": BOARD + [("conformance-v0-pinned", "conformance-v0/pinned")], "board-before-pinned": BOARD}


def load_v0():
    spec = importlib.util.spec_from_file_location("nenrin_adequacy_v0", V0)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", required=True, choices=sorted(SETS))
    ap.add_argument("--out", required=True)
    ap.add_argument("--tool")
    ap.add_argument("--no-tool", action="store_true")
    ap.add_argument("--expect")
    a = ap.parse_args(argv)
    os.makedirs(a.out, exist_ok=True)
    v0 = load_v0()
    v0.CORPORA = SETS[a.set]
    args = ["--out", a.out] + (["--tool", a.tool] if a.tool else []) + (["--no-tool"] if a.no_tool else [])
    code = v0.main(args)
    rep = json.load(open(os.path.join(a.out, "report.json"), encoding="utf-8"))
    rep["adequacy_v1"] = {"set": a.set, "corpora": [d for _, d in SETS[a.set]], "runner": "run_adequacy_v1.py"}
    with open(os.path.join(a.out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write("\n")
    s = rep.get("summary") or {}
    line = "set %s vectors %s killed %d/%d survived %s silent %s controls_ok %s status %s" % (
        a.set, (rep.get("baseline") or {}).get("vectors"), len(s.get("killed", [])), s.get("faults", 0),
        ",".join(s.get("survived", [])) or "none", ",".join(s.get("silent", [])) or "none", s.get("controls_ok"), rep.get("status"))
    if not a.expect:
        print(("ADEQUACY_V1_OK " if code == 0 else "ADEQUACY_V1_NG ") + line)
        return code
    want = json.load(open(a.expect, encoding="utf-8"))["sets"][a.set]
    lost = [f for f in want["killed"] if f not in s.get("killed", [])]
    news = [f for f in want.get("survived", []) if f in s.get("killed", [])]
    if news:
        print("news: killed now, listed as survived in expect.json: " + ",".join(news))
    ok = code == 0 and s.get("controls_ok") is True and not lost
    if lost:
        print("lost: expected killed, not killed now: " + ",".join(lost))
    print(("ADEQUACY_V1_OK " if ok else "ADEQUACY_V1_NG ") + line)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
