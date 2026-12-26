#!/usr/bin/env python3
"""Once a week, tools/attribution/find_contributions.py is run twice on a partial clone.

  attribution_weekly.py watch  CLONE RECORD          version 1's commit with version 1's inventory. The answer is
                                                     known (21 threads, issue 26 among them), so a different answer
                                                     means the tool or its sources broke: red.
  attribution_weekly.py latest CLONE RECORD COMMIT   the given commit (main's head) with the newest inventory. What it
                                                     finds goes to the step summary. A thread it finds is not red.

Red is kept for a broken tool or a broken watch: an exit code other than 0 or 1, no JSON, or an answer on
version 1 other than the known one. The summary gives numbers, verdicts and commits, and no account names.
"""
import json, os, re, subprocess, sys

V1_COMMIT = "38a38863fe87a5c6002fa39fa871b98eb3bccfd4"
V1_SILENT, V1_MUST = 21, 26
TOOL = "tools/attribution/find_contributions.py"
OWN = "tools/attribution/own.json"
DOCS = "docs/attribution"


class Broken(Exception):
    pass


def tool(clone, record, commit, inventory, run=subprocess.run):
    cmd = [sys.executable, "-I", os.path.join(clone, TOOL), clone, "--own", os.path.join(clone, OWN), "--skip", "data/",
           "--record", record, "--commit", commit, "--inventory", inventory, "--json"]
    p = run(cmd, capture_output=True, text=True)
    tail = (p.stderr or "").strip().splitlines()[-5:]
    if p.returncode not in (0, 1):
        raise Broken("find_contributions.py ended with %d: %s" % (p.returncode, " | ".join(tail)))
    try:
        out = json.loads(p.stdout)
    except ValueError:
        raise Broken("find_contributions.py gave no JSON (exit %d): %s" % (p.returncode, " | ".join(tail)))
    if not isinstance(out, dict) or not isinstance(out.get("rows"), list):
        raise Broken("find_contributions.py gave JSON without rows")
    if (p.returncode == 1) != bool(out["rows"]):     # 1 means "it found threads"; a crash also ends with 1
        raise Broken("the exit code (%d) and the rows (%d) disagree" % (p.returncode, len(out["rows"])))
    return out


def newest(clone):
    found = [(int(m[1]), n) for n in os.listdir(os.path.join(clone, DOCS)) for m in [re.fullmatch(r"HS-ATTRIBUTION-INVENTORY-v(\d+)\.md", n)] if m]
    if not found:
        raise Broken("no inventory in %s" % DOCS)
    v, n = max(found)
    return v, os.path.join(clone, DOCS, n)


def silent(out):
    return sorted(r["number"] for r in out["rows"] if r.get("inventory") == "silent")


def watch(clone, record, run=subprocess.run):
    out = tool(clone, record, V1_COMMIT, os.path.join(clone, DOCS, "HS-ATTRIBUTION-INVENTORY-v1.md"), run)
    s = silent(out)
    if len(s) != V1_SILENT or V1_MUST not in s:
        raise Broken("on version 1 the tool is to find %d silent threads with issue %d among them; it found %d: %s"
                     % (V1_SILENT, V1_MUST, len(s), s))
    return "The watch on version 1 (%s): %d silent threads, issue %d among them, as before." % (V1_COMMIT[:8], len(s), V1_MUST)


def latest(clone, record, commit, run=subprocess.run):
    v, inv = newest(clone)
    out = tool(clone, record, commit, inv, run)
    rows = out["rows"]
    lines = ["## What came from outside and inventory v%d does not list" % v, "",
             "At `%s`, read with the thread record of this run. A thread here is a candidate for the next version; "
             "it does not make this run red." % commit[:12], ""]
    if not rows:
        lines.append("Nothing: every thread the rules find is in the inventory.")
    else:
        lines += ["| thread | what the rules found | inventory | named in files | first commit |", "|---|---|---|---|---|"]
        for r in rows:
            c = r["commits"][0]["sha"][:8] if r.get("commits") else ""
            t = "#%d" % r["number"] if r.get("inventory") else r["thread"]
            lines.append("| %s | %s | %s | %d | %s |" % (t, r["verdict"], r.get("inventory", ""), len(r.get("mentions") or []), c))
        lines += ["", "%d threads: the inventory is silent on %d and leaves %d out in words."
                  % (len(rows), len(silent(out)), len(rows) - len(silent(out)))]
    if out.get("asked"):                         # a number that stood alone, and the change names it of another repository
        lines += ["", "A person decides which repository is meant:", ""]
        lines += ["- %s says #%d alone, and the lines it changed name %s" % (q["where"], q["number"], " and ".join(q["or"])) for q in out["asked"]]
    return "\n".join(lines)


def main(argv):
    try:
        if argv[:1] == ["watch"] and len(argv) == 3:
            print(watch(*argv[1:]))
            return 0
        if argv[:1] == ["latest"] and len(argv) == 4:
            print(latest(*argv[1:]))
            return 0
    except Broken as e:
        print("::error::%s" % e)
        return 2
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
