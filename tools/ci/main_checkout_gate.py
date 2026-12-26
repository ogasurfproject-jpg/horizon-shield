#!/usr/bin/env python3
"""A job that pushes to main must check out main, not the commit its run was started at.

    python3 tools/ci/main_checkout_gate.py [--workflows DIR] [--list]

A run that waits in its concurrency group (or is started twice, by its schedule and by a dispatcher) checks out the
commit it was started at, which may be older than main by the time it runs; it then reads files an earlier run already
replaced and writes them again, and its push conflicts (2026-12-25, horizon-shield status-probe). So every job that
pushes to main (a `git push` that is not of a tag, or tools/ci/keep_on_main.py) must give each actions/checkout of this
repository `ref: main`. A job that checks out its run's commit on purpose says why in its env, as
CHECKOUT_IS_THE_RUNS_COMMIT. Exit 1 with the list when a job does neither; --list prints every job that pushes.
Reads the workflow files with Ruby's YAML (on every GitHub runner), or PyYAML when it is installed.
"""
import argparse, json, os, re, subprocess, sys

PUSH = re.compile(r"\bgit\s+push\b[^\n]*|\bkeep_on_main\.py\b")
TAG = re.compile(r"refs/tags/|--tags\b|\bgit\s+push\s+\S+\s+(?:\"|')?v?\$\{?TAG")


def load(path):
    try:
        import yaml  # noqa: F401
        with open(path, encoding="utf-8") as f:
            return yaml.safe_load(f)
    except ImportError:
        out = subprocess.run(["ruby", "-ryaml", "-rjson", "-e", "puts JSON.dump(YAML.load_file(ARGV[0]))", path],
                             capture_output=True, text=True, check=True).stdout
        return json.loads(out)


def pushes_main(job):
    for step in job.get("steps") or []:
        for m in PUSH.finditer(str(step.get("run") or "")):
            if "keep_on_main" in m.group(0) or not TAG.search(m.group(0)):
                return True
    return False


def bad_checkouts(job):
    out = []
    for i, step in enumerate(job.get("steps") or []):
        if not str(step.get("uses") or "").startswith("actions/checkout@"):
            continue
        w = step.get("with") or {}
        repo = str(w.get("repository") or "")
        if repo and repo != "${{ github.repository }}":
            continue          # another repository's files: not this main
        if str(w.get("ref") or "") != "main":
            out.append(i)
    return out


def check(dirpath):
    rows = []
    for name in sorted(os.listdir(dirpath)):
        if not name.endswith((".yml", ".yaml")):
            continue
        wf = load(os.path.join(dirpath, name)) or {}
        for jid, job in (wf.get("jobs") or {}).items():
            if not isinstance(job, dict) or not pushes_main(job):
                continue
            why = (job.get("env") or {}).get("CHECKOUT_IS_THE_RUNS_COMMIT")
            bad = [] if why else bad_checkouts(job)
            rows.append({"workflow": name, "job": jid, "bad_steps": bad, "exempt": why or ""})
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--workflows", default=".github/workflows")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args(argv)
    rows = check(a.workflows)
    bad = [r for r in rows if r["bad_steps"]]
    for r in rows if a.list else bad:
        state = ("NO ref: main in checkout step(s) %s" % r["bad_steps"]) if r["bad_steps"] else (
            "exempt: " + r["exempt"] if r["exempt"] else "ok")
        print("%-40s %-20s %s" % (r["workflow"], r["job"], state))
    print("%d jobs push to main; %d check out a commit that may be older than main" % (len(rows), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
