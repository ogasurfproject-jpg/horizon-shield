#!/usr/bin/env python3
"""Read the output of reader_4_4.py, the outside reader of this example, and decide whether it agrees with the example.

    python3 -I judge.py <the reader's output> <the reader's exit status> [<the example directory>]

The reader exits 0 whatever it finds and reports each check on its own line, so its exit status is not the result.
This script requires every line the example should give, reads the counts it needs from the example's own files
(MANIFEST.sha256, keys.json, expected.json, bound/execution-A.json), and prints a Markdown summary with the reader's
whole output. Exit 0 when every check holds, 1 when one does not, 2 when the inputs cannot be read. Standard library
only; it runs nothing.
"""
import json
import os
import re
import sys

BAD = ("MANIFEST mismatch", "DIFFERENT", "DOES NOT HOLD", "header not in the view", "block_hash does not match")


def main(argv):
    if len(argv) not in (2, 3):
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    try:
        text = open(argv[0], encoding="utf-8").read()
        status = int(argv[1])
        ex = argv[2] if len(argv) == 3 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        files = sum(1 for z in open(os.path.join(ex, "MANIFEST.sha256"), encoding="utf-8") if z.strip())
        keys = json.load(open(os.path.join(ex, "keys.json"), encoding="utf-8"))["keys"]
        cases = json.load(open(os.path.join(ex, "expected.json"), encoding="utf-8"))["cases"]
        target = json.load(open(os.path.join(ex, "bound", "execution-A.json"), encoding="utf-8"))["executed"]["target"]
    except (OSError, ValueError, KeyError) as e:
        print("cannot read the inputs: %s" % e, file=sys.stderr)
        return 2
    lines = [l.rstrip() for l in text.splitlines()]
    evaluated = target.rsplit(":", 1)[-1]
    checks = []

    def need(name, ok):
        checks.append((name, bool(ok)))

    def first(prefix):
        return next((l for l in lines if l.startswith(prefix)), None)

    def ends(prefix, tail):
        l = first(prefix)
        return l is not None and l.endswith(tail)

    need("the reader exited 0", status == 0)
    need("no line reports a mismatch, a difference, a signature that does not hold or a missing header",
         not any(b in l for l in lines for b in BAD))
    need("the manifest: %d files, 0 mismatched" % files, first("manifest:") == "manifest: %d files, 0 mismatched" % files)
    kl = [l for l in lines if l.startswith("key ")]
    need("each of the %d keys derives from its published seed" % len(keys),
         len(kl) == len(keys) and all(l.endswith("derived from the published seed: same") for l in kl))
    cl = [l for l in lines if l.startswith("chain ")]
    need("every check of the grant chain says yes (%d)" % len(cl), len(cl) >= 1 and all(l.endswith(" yes") for l in cl))
    casel = [l for l in lines if l.startswith("case ")]
    need("the %d cases as expected.json says" % len(cases),
         first("cases:") == "cases: %d of %d as expected" % (len(cases), len(cases))
         and len(casel) == len(cases) and all(l.endswith("as expected") for l in casel))
    cc = [l for l in lines if l.startswith("counter-check digest for ")]
    eq = [l for l in cc if l.endswith(": equals evaluated_action_digest")]
    need("the evaluated digest belongs to %s and to no other candidate" % evaluated,
         len(cc) >= 2 and len(eq) == 1 and eq[0] == "counter-check digest for %s: equals evaluated_action_digest" % evaluated
         and all(l.endswith(": different") for l in cc if l not in eq))
    need("a changed target breaks the signature of execution-A",
         first("counter-check execution-A with changed target:") == "counter-check execution-A with changed target: signature breaks")
    need("live: the contract digest both records name is the sha256 of its signed bytes",
         ends("live   contract sha256 of the signed bytes", "in the admission True and in the execution True"))
    need("live: the admission admits", first("live   decision of the admission:") == "live   decision of the admission: admit")
    sl = [l for l in lines if l.startswith("live   contract signature ")]
    need("live: every contract signature holds (%d)" % len(sl), len(sl) >= 1 and all(l.endswith(": holds") for l in sl))
    need("live: the door's one signature on the admission holds",
         first("live   door signature on the admission:") == "live   door signature on the admission: holds (1 signature)")
    need("live: the contractor's signature on the execution holds", ends("live   contractor signature on the execution:", ": holds"))
    need("live: the execution names the admission", ends("live   execution names the admission:", ": yes"))
    need("live: the executed values give the admitted action_binding_digest", ends("live   binding from the executed values", ": yes"))
    need("live: the execution and the admission carry the same nonce", ends("live   execution and admission same nonce:", ": yes"))
    need("live: the header view is linked and within the floor", ends("live   header view ", ": yes"))
    need("live: chain_view names a header in the view", ends("live   chain_view names ", ": yes"))
    need("live: the anchored files are the plain ones with an anchor added",
         first("live   anchored files equal the plain ones without anchor:")
         == "live   anchored files equal the plain ones without anchor: admission True, execution True")
    for name in ("admission", "execution"):
        need("live: the %s's anchor reaches the merkle root" % name,
             any(re.fullmatch(r"live   %s anchored in block \d+: yes" % name, l) for l in lines))
    starts = [l for l in lines if l.startswith("live     start ")]

    def start(kind):
        return [l.split(kind, 1)[1].strip() for l in starts if kind in l]
    need("live: as the README says, each anchor starts from the canonical record with its signatures",
         start("sha256(canonical with signatures)") == ["reaches the root"] * 2)
    need("live: and not from the signed bytes the records name each other by",
         start("sha256(signed bytes)") == ["does not reach it"] * 2)

    bad = [n for n, ok in checks if not ok]
    print("### The outside reader (reader_4_4.py by Konrad Gruszka, b7n0de)")
    print()
    print("**%s**: %d of %d checks of its output hold." % ("pass" if not bad else "not a pass", len(checks) - len(bad), len(checks)))
    print()
    print("| check | |")
    print("|---|---|")
    for n, ok in checks:
        print("| %s | %s |" % (n, "holds" if ok else "**does not hold**"))
    print()
    print("<details><summary>The reader's output</summary>")
    print()
    print("```")
    print(text.rstrip("\n"))
    print("```")
    print()
    print("</details>")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
