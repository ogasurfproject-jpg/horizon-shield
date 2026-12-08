#!/usr/bin/env python3
"""Offline checks of build.py: it copies main.go into the checkout it runs in and calls go build there, with a stand-in
"go" on PATH that records its arguments and its directory. No network, no Go toolchain.

    python3 -I tools/tsunagi/adapters/a2a_go_card/build_test.py
"""
import os
import stat
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build.py")
MAIN = open(os.path.join(HERE, "main.go"), "rb").read()
FAKE_GO = """#!/bin/sh
printf '%s\\n' "$PWD" > "$GO_LOG"
for a in "$@"; do printf '%s\\n' "$a" >> "$GO_LOG"; done
exit "${GO_EXIT:-0}"
"""

ok = []


def t(name, cond):
    ok.append(bool(cond))
    print(("  ok   " if cond else "  NG   ") + name)


def run(cwd, args=(), go_exit=0):
    bindir = tempfile.mkdtemp(prefix="fakego-")
    go = os.path.join(bindir, "go")
    with open(go, "w") as f:
        f.write(FAKE_GO)
    os.chmod(go, os.stat(go).st_mode | stat.S_IXUSR)
    log = os.path.join(bindir, "go.log")
    env = dict(os.environ, PATH=bindir + os.pathsep + os.environ.get("PATH", ""), GO_LOG=log, GO_EXIT=str(go_exit))
    p = subprocess.run([sys.executable, "-I", "-B", BUILD] + list(args), cwd=cwd, env=env, capture_output=True, text=True)
    called = open(log).read().splitlines() if os.path.exists(log) else None
    return p.returncode, called, p.stderr


def checkout():
    d = tempfile.mkdtemp(prefix="a2a-go-")
    with open(os.path.join(d, "go.mod"), "w") as f:
        f.write("module github.com/a2aproject/a2a-go/v2\n")
    return d


d = checkout()
rc, called, _ = run(d)
t("in a checkout with go.mod: exit 0, main.go copied byte for byte into tsunagi_a2a_go_card/",
  rc == 0 and open(os.path.join(d, "tsunagi_a2a_go_card", "main.go"), "rb").read() == MAIN)
t("go is called once, in the checkout, as: go build -o .tsunagi/a2a_go_card ./tsunagi_a2a_go_card",
  called is not None and os.path.realpath(called[0]) == os.path.realpath(d)
  and called[1:] == ["build", "-o", os.path.join(".tsunagi", "a2a_go_card"), "./tsunagi_a2a_go_card"])
t(".tsunagi/ exists for the binary", os.path.isdir(os.path.join(d, ".tsunagi")))
rc, called, _ = run(d)
t("a second run over the same checkout works and copies again", rc == 0 and called is not None)
rc, _, _ = run(checkout(), go_exit=3)
t("the exit code is go build's", rc == 3)
e = tempfile.mkdtemp(prefix="no-go-mod-")
rc, called, err = run(e)
t("without go.mod: exit 2, go not called, nothing written",
  rc == 2 and called is None and "go.mod" in err and os.listdir(e) == [])
rc, called, _ = run(checkout(), args=["x"])
t("an argument: exit 2, go not called", rc == 2 and called is None)
f = checkout()
open(os.path.join(f, "tsunagi_a2a_go_card"), "w").close()
rc, called, _ = run(f)
t("tsunagi_a2a_go_card as a file: exit 2, go not called", rc == 2 and called is None)
s = checkout()
os.makedirs(os.path.join(s, "tsunagi_a2a_go_card"))
target = os.path.join(tempfile.mkdtemp(prefix="elsewhere-"), "x.go")
open(target, "w").close()
os.symlink(target, os.path.join(s, "tsunagi_a2a_go_card", "main.go"))
rc, called, _ = run(s)
t("main.go as a symlink: exit 2, go not called, the link's target untouched",
  rc == 2 and called is None and open(target, "rb").read() == b"")
before = sorted(os.listdir(HERE))
run(checkout())
t("nothing is written beside build.py (the board's directory)", sorted(os.listdir(HERE)) == before)

print("build_test %d / %d %s" % (sum(ok), len(ok), "all green" if all(ok) else "RED"))
sys.exit(0 if all(ok) else 1)
