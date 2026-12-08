#!/usr/bin/env python3
"""Offline checks of judge.py on outputs written here in the reader's own line formats: the output the example should
give passes, and each way it can go wrong does not. Runs nothing but judge.py."""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
GOOD = """manifest: 10 files, 0 mismatched
key   hiring.example     derived from the published seed: same
key   sourcing.example   derived from the published seed: same
key   screening.example  derived from the published seed: same
key   jobboard.example   derived from the published seed: same
chain  G1 signed by hiring.example              yes
chain  G2 names G1 by sha256                    yes
ref(G1) aa  ref(G2) bb
case   bound/execution-A.json     pass          within_grant, executed_as_evaluated           as expected
case   bound/execution-B.json     fail          within_grant, executed_other_than_evaluated   as expected
case   unbound/execution-A.json   inconclusive  within_grant, evaluation_not_bound            as expected
case   unbound/execution-B.json   inconclusive  within_grant, evaluation_not_bound            as expected
cases: 4 of 4 as expected
counter-check digest for C-17: equals evaluated_action_digest
counter-check digest for C-23: different
counter-check digest for C-31: different
counter-check execution-A with changed target: signature breaks
live   contract sha256 of the signed bytes d9, equal to the full digest in the admission True and in the execution True
live   decision of the admission: admit
live   contract signature principal (a.example): holds
live   contract signature contractor (b.example): holds
live   door signature on the admission: holds (1 signature)
live   contractor signature on the execution: holds
live   execution names the admission: yes
live   binding from the executed values = action_binding_digest of the admission: yes
live   execution and admission same nonce: yes
live   header view 979198 to 979227: 30 headers, linked and with proof of work within the floor 17080000: yes
live   chain_view names 979198, sha256 of the header equal: yes
live   anchored files equal the plain ones without anchor: admission True, execution True
live   admission anchored in block 979227: yes
live     start sha256(signed bytes)                                 does not reach it
live     start sha256(canonical with signatures)                    reaches the root
live     start sha256(canonical without anchor of the anchored file) reaches the root
live   execution anchored in block 979227: yes
live     start sha256(signed bytes)                                 does not reach it
live     start sha256(canonical with signatures)                    reaches the root
live     start sha256(canonical without anchor of the anchored file) reaches the root
live   time in header 979198: 2026-12-07T00:00:00Z
live   block hash 979198: 00
live   block hash 979227: 00
"""

fail = 0


def run(text, status="0"):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
        f.write(text)
    try:
        r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "judge.py"), f.name, status], capture_output=True, text=True)
    finally:
        os.unlink(f.name)
    return r.returncode, r.stdout


def t(name, ok):
    global fail
    print(("ok   " if ok else "NG   ") + name)
    fail += not ok


code, out = run(GOOD)
t("the output the example should give passes", code == 0 and "**pass**" in out and "**does not hold**" not in out)
t("the summary carries the reader's whole output", "live   block hash 979227: 00" in out)
for name, old, new in [
    ("a key that does not derive from its seed", "hiring.example     derived from the published seed: same", "hiring.example     derived from the published seed: DIFFERENT"),
    ("a manifest mismatch", "manifest: 10 files, 0 mismatched", "MANIFEST mismatch keys.json\nmanifest: 10 files, 1 mismatched"),
    ("a check of the grant chain that says NO", "G2 names G1 by sha256                    yes", "G2 names G1 by sha256                    NO"),
    ("a case that comes out otherwise", "unbound/execution-B.json   inconclusive  within_grant, evaluation_not_bound            as expected", "unbound/execution-B.json   pass          within_grant, executed_as_evaluated           DIFFERENT"),
    ("a case missing", "case   unbound/execution-B.json   inconclusive  within_grant, evaluation_not_bound            as expected\n", ""),
    ("the evaluated digest matching another candidate", "C-23: different", "C-23: equals evaluated_action_digest"),
    ("a changed target that keeps the signature", "signature breaks", "signature holds"),
    ("a contract digest the execution does not name", "in the admission True and in the execution True", "in the admission True and in the execution False"),
    ("a refusal", "decision of the admission: admit", "decision of the admission: refuse"),
    ("a contract signature that does not hold", "contractor (b.example): holds", "contractor (b.example): DOES NOT HOLD"),
    ("two door signatures", "holds (1 signature)", "holds (2 signature)"),
    ("an execution that names another admission", "execution names the admission: yes", "execution names the admission: NO"),
    ("a header view that does not link", "17080000: yes", "17080000: NO"),
    ("an anchored file that differs from the plain one", "admission True, execution True", "admission True, execution False"),
    ("an anchor that does not reach the root", "admission anchored in block 979227: yes", "admission anchored in block 979227: NO"),
    ("an anchor that starts from the signed bytes", "start sha256(signed bytes)                                 does not reach it\nlive     start sha256(canonical with signatures)                    reaches the root\nlive     start sha256(canonical without anchor of the anchored file) reaches the root\nlive   execution",
     "start sha256(signed bytes)                                 reaches the root\nlive     start sha256(canonical with signatures)                    reaches the root\nlive     start sha256(canonical without anchor of the anchored file) reaches the root\nlive   execution"),
    ("a header missing from the view", "live   execution anchored in block 979227: yes\n", "live   execution anchor in 979300: header not in the view\n"),
    ("the live part cut off", GOOD[GOOD.index("live   contract sha256"):], ""),
]:
    assert old in GOOD, name
    code, out = run(GOOD.replace(old, new, 1))
    t("not a pass: " + name, code == 1 and "**not a pass**" in out)
code, out = run(GOOD, "1")
t("not a pass: the reader exited 1", code == 1)
code, out = run(GOOD, "x")
t("unreadable inputs are exit 2", code == 2)

print("")
if fail:
    print("FAIL %d (judge.py)" % fail)
    sys.exit(1)
print("ALL PASS (judge.py)")
