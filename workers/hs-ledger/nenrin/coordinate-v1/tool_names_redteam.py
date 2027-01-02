#!/usr/bin/env python3
"""
The two fields that name the declared tool surface, checked from the reference side. Offline, deterministic.

tool_set_sha256 (the gate, since 0.3.x) joins the sorted names with one space, so ["a b", "c"] and ["a", "b c"]
give the same value with the same tool_count. The gate 0.4.28 keeps that field and adds tool_names_sha256 (the
RFC 8785 form of the JSON array of the sorted names). This file checks tool_set_sha256_gate and tool_names_sha256
in instant_coordinate.py against the values the deployed gate issued and against the pinned vectors that
workers/hs-verify-gate/test/tool_names_sha256.test.mjs also checks, so the two implementations are held to the
same bytes from both sides.

Run: python3 -B tool_names_redteam.py
"""

import hashlib
import json
import os

from instant_coordinate import tool_names_canonical, tool_names_sha256, tool_set_digest, tool_set_sha256_gate

HERE = os.path.dirname(os.path.abspath(__file__))
GATE_TEST = os.path.normpath(os.path.join(HERE, "..", "..", "..", "hs-verify-gate", "test"))
RESULTS = []


def case(kind, name, ok, detail=""):
    RESULTS.append((kind, name, bool(ok), detail))


def sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


A, B = ["a b", "c"], ["a", "b c"]

# --- the collision, and the field that does not collide ------------------------------------------------
case("residual", "tool_set_sha256_gate: [\"a b\",\"c\"] and [\"a\",\"b c\"] give the same value (kept on purpose)",
     tool_set_sha256_gate(A) == tool_set_sha256_gate(B) == sha("a b c"))
case("attack", "tool_names_sha256: the same two lists give different values",
     tool_names_sha256(A) != tool_names_sha256(B))
case("control", "tool_names_sha256 of [\"a b\",\"c\"] is SHA-256 of the bytes [\"a b\",\"c\"]",
     tool_names_sha256(A) == sha('["a b","c"]'), tool_names_sha256(A))
case("control", "tool_names_sha256 of [\"a\",\"b c\"] is SHA-256 of the bytes [\"a\",\"b c\"]",
     tool_names_sha256(B) == sha('["a","b c"]'), tool_names_sha256(B))
case("misclass", "tool_set_digest (NUL join, this reference since 2026-09-05) is not the gate's tool_set_sha256 and is left as it was",
     tool_set_digest(["x", "y"]) == sha("x\x00y") and tool_set_sha256_gate(["x", "y"]) == sha("x y"))

# --- the values the deployed gate issued -----------------------------------------------------------------
FIX = os.path.join(GATE_TEST, "fixtures_item_capture")
seen = 0
for f in sorted(os.listdir(FIX)):
    if not f.endswith(".json"):
        continue
    with open(os.path.join(FIX, f), encoding="utf-8") as fh:
        v = json.load(fh)
    names = (((v.get("checks") or {}).get("mcp_endpoint") or {}).get("detail") or {}).get("tools")
    issued = (v.get("coordinate_derivation") or {}).get("tool_set_sha256")
    if not isinstance(names, list) or not issued:
        continue
    seen += 1
    case("control", "issued verdict %s (gate %s, %d tools): tool_set_sha256_gate gives the issued tool_set_sha256"
         % (f[:12], v.get("gate_version"), len(names)), tool_set_sha256_gate(names) == issued, issued)
case("control", "three issued verdicts were checked", seen == 3, str(seen))

# --- pinned vectors shared with the gate's suite ---------------------------------------------------------
with open(os.path.join(GATE_TEST, "tool_names_vectors.json"), encoding="utf-8") as fh:
    PIN = json.load(fh)
for v in PIN["vectors"]:
    case("control", "pinned tool_set_sha256: " + v["label"], tool_set_sha256_gate(v["names"]) == v["tool_set_sha256"])
    case("control", "pinned tool_names_sha256: " + v["label"], tool_names_sha256(v["names"]) == v["tool_names_sha256"])

# --- edges -------------------------------------------------------------------------------------------------
case("control", "order does not matter", tool_names_sha256(["z", "x", "y"]) == tool_names_sha256(["x", "y", "z"]))
case("control", "sorted by UTF-16 code units, as the gate sorts: U+1F600 comes before U+FF61",
     tool_names_canonical(["｡", "\U0001F600"]) == '["\U0001F600","｡"]'.encode("utf-8"))
case("control", "control characters, quotes and backslash are written as RFC 8785 writes them",
     tool_names_canonical(["tab\there", "q\"", "b\\", "\x07", "\x7f"]) == '["\\u0007","b\\\\","q\\"","tab\\there","\x7f"]'.encode("utf-8"),
     repr(tool_names_canonical(["tab\there", "q\"", "b\\", "\x07", "\x7f"])))
case("misclass", "empty list is None for both fields (unmeasured, not failed)",
     tool_names_sha256([]) is None and tool_set_sha256_gate([]) is None)
case("control", "non strings and empty names are skipped, as the gate skips them",
     tool_names_sha256(["a", "", 3, None, "b"]) == sha('["a","b"]') and tool_set_sha256_gate(["a", "", 3, None, "b"]) == sha("a b"))
try:
    tool_names_sha256(["a", "a"])
    dup = False
except ValueError:
    dup = True
case("attack", "duplicate names are refused", dup)
try:
    tool_names_sha256(["\U0001F600", "😀"])
    dup2 = False
except ValueError:
    dup2 = True
case("attack", "the same name written as one code point and as a surrogate pair is one name (as in a JavaScript string)", dup2)
case("control", "a lone surrogate is written as \\udXXX (lowercase) in the new field, and as U+FFFD in the old one",
     tool_names_canonical(["ok", "bad\ud800"]) == b'["bad\\ud800","ok"]' and tool_set_sha256_gate(["ok", "bad\ud800"]) == sha("bad� ok"))
case("attack", "two different lone surrogates give different new values (the old field gives the same)",
     tool_names_sha256(["a\ud800", "b"]) != tool_names_sha256(["a\ud801", "b"]) and tool_set_sha256_gate(["a\ud800", "b"]) == tool_set_sha256_gate(["a\ud801", "b"]))
case("attack", "with a lone surrogate name present, the space-shift rename still moves the new field",
     tool_names_sha256(["a b", "c", "x\ud800"]) != tool_names_sha256(["a", "b c", "x\ud800"]))
case("control", "a surrogate pair written as two code points is one character, as in a JavaScript string",
     tool_names_canonical(["😀"]) == '["\U0001F600"]'.encode("utf-8"))

# --- verify_derivation and a block of the gate ------------------------------------------------------------
from instant_coordinate import build_derivation, verify_derivation, GATE_BLOCK_REASON
gate_blocks = 0
for f in sorted(os.listdir(FIX)):
    if f.endswith(".json"):
        with open(os.path.join(FIX, f), encoding="utf-8") as fh:
            cd = json.load(fh).get("coordinate_derivation")
        if isinstance(cd, dict) and "derived" in cd:
            gate_blocks += 1
            ok, why = verify_derivation(cd, "11" * 32, ["a"])
            case("control", "verify_derivation on the gate's block of verdict %s says to use gate_derivation.py, and nothing else" % f[:12],
                 (not ok) and why == [GATE_BLOCK_REASON], str(why))
case("control", "at least one issued verdict carries a gate block with derived", gate_blocks >= 1, str(gate_blocks))
_anchor = {"commit_height": 900000, "window_open_height": 900144, "block_hash": "00" * 32}
_own = build_derivation("11" * 32, "https://example.test/mcp", "2026-09", ["b_write", "a_read"], _anchor)
_ok, _why = verify_derivation(_own, "11" * 32, ["a_read", "b_write"])
case("control", "the reference's own form still verifies as before (no derived in it)", _ok and _why == [] and "derived" not in _own, str(_why))

# --- report ------------------------------------------------------------------------------------------------
kinds = {}
for kind, _n, ok, _d in RESULTS:
    a, b = kinds.get(kind, (0, 0))
    kinds[kind] = (a + (1 if ok else 0), b + 1)
print("--- 種別 ---")
for k in ("attack", "control", "misclass", "residual"):
    if k in kinds:
        print("  %-10s %d / %d" % (k, kinds[k][0], kinds[k][1]))
print()
for kind, n, ok, d in RESULTS:
    if not ok:
        print("  NG  [%s] %s\n      %s" % (kind, n, d))
passed = sum(1 for _k, _n, ok, _d in RESULTS if ok)
print("=== %d / %d 合格 (tool_names_sha256、見本の Python) ===" % (passed, len(RESULTS)))
raise SystemExit(0 if passed == len(RESULTS) else 1)
