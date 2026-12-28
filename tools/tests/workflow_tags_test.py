#!/usr/bin/env python3
"""No check starts because somebody tagged a release.

A workflow with `on: push: paths:` and no `branches:` also runs on every new tag, whatever the tag's commit changed. Until
2026-12-28 sixteen of ours did: each release started all of them on a commit that had been checked before, and on that day one
of them went red because a server elsewhere was busy. `branches: ["**"]` keeps every branch and leaves the tags out. A workflow
that is meant for tags says `tags:`.

    python3 tools/tests/workflow_tags_test.py
"""
import glob
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")


def on_every_tag(text):
    """True when a push of any tag starts this workflow."""
    text = re.sub(r"(^|\s)#.*", r"\1", text)
    m = re.search(r"^(?:on|\"on\"|'on'):(.*)\n((?:[ \t].*\n|[ \t]*\n)*)", text + "\n", re.M)
    if not m:
        return False
    inline, block = m.group(1).strip(), m.group(2)
    if inline:
        return "push" in re.findall(r"\w+", inline)
    lines = [x for x in block.splitlines() if x.strip()]
    deep = min((len(x) - len(x.lstrip()) for x in lines), default=0)   # the events themselves
    for i, line in enumerate(lines):
        if len(line) - len(line.lstrip()) != deep or not re.match(r"\s*(-\s*)?push\s*:?\s*$", line):
            continue
        below = []
        for x in lines[i + 1:]:
            if len(x) - len(x.lstrip()) <= deep:
                break
            below.append(x.strip().split(":")[0])
        return not {"branches", "branches-ignore", "tags", "tags-ignore"} & set(below)
    return False


CASES = (("on:\n  push:\n    paths:\n      - a\njobs:\n", True), ("on:\n  push:\n    branches: [main]\n    paths:\n      - a\n", False),
         ("on:\n  push:\n    branches: [\"**\"]   # not on a tag\n    paths:\n      - a\n", False), ("on: push\njobs:\n", True),
         ("on: [push, pull_request]\n", True), ("on:\n  push:\n  pull_request:\n    branches: [main]\n", True), ("on:\n  push:\n    tags: [v*]\n", False),
         ("on:\n  pull_request:\n    paths:\n      - push\n", False), ("on:\n  workflow_dispatch:\n", False), ("on:\n  - push\n  - pull_request\n", True))


def main():
    fails = [t for t, want in CASES if on_every_tag(t) != want]
    print("%s   it tells the %d small examples apart" % ("ok" if not fails else "FAIL", len(CASES)))
    files = sorted(glob.glob(os.path.join(ROOT, ".github", "workflows", "*.y*ml")))
    every = [os.path.basename(f) for f in files if on_every_tag(open(f, encoding="utf-8").read())]
    print("%s   none of the %d workflows starts on every tag%s" % ("ok" if files and not every else "FAIL", len(files), ": " + ", ".join(every) if every else ""))
    return 1 if fails or every or not files else 0


if __name__ == "__main__":
    sys.exit(main())
