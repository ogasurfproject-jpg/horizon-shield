#!/usr/bin/env python3
"""Build the board's Go adapter inside the a2a-go checkout this runs in, the way the board builds it.

    python3 -I -B <board>/adapters/a2a_go_card/build.py

Run from the root of a checkout of github.com/a2aproject/a2a-go (the directory that holds its go.mod). It copies
main.go, the file beside this one, to tsunagi_a2a_go_card/main.go there, as a package inside the SDK's own module, and
runs "go build -o .tsunagi/a2a_go_card ./tsunagi_a2a_go_card" with the SDK's go.mod, so the adapter is built from the
checkout's code. Its exit code is go build's. It writes nothing outside the checkout and nothing into the board's
directory, and it sends nothing anywhere (go build may download the module's dependencies, as the SDK's own build does).

In the reusable workflow tsunagi-conformance.yml, in the SDK's own CI:

    setup: python3 -I -B {board}/adapters/a2a_go_card/build.py
    command: "{impl}/.tsunagi/a2a_go_card {vectors} {key}"
"""
import os
import shutil
import subprocess
import sys

PKG = "tsunagi_a2a_go_card"
OUT = os.path.join(".tsunagi", "a2a_go_card")


def main(argv):
    if argv:
        print("build.py takes no arguments; run it from the a2a-go checkout", file=sys.stderr)
        return 2
    src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "main.go")
    if not os.path.isfile("go.mod"):
        print("build.py: no go.mod in %s; run it from the root of the a2a-go checkout" % os.getcwd(), file=sys.stderr)
        return 2
    for d in (PKG, ".tsunagi"):
        if os.path.islink(d) or (os.path.lexists(d) and not os.path.isdir(d)):
            print("build.py: %s exists and is not a directory" % d, file=sys.stderr)
            return 2
        os.makedirs(d, exist_ok=True)
    dest = os.path.join(PKG, "main.go")
    if os.path.islink(dest):
        print("build.py: %s is a symlink" % dest, file=sys.stderr)
        return 2
    shutil.copyfile(src, dest)
    return subprocess.run(["go", "build", "-o", OUT, "./" + PKG]).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
