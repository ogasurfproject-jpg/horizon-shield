#!/usr/bin/env python3
"""For .github/workflows/tsunagi-conformance-outside.yml: put exactly one commit of an outside repository into a
directory of this checkout and run that repository's own setup there, so that the reusable workflow
tsunagi-conformance.yml can be called on it the way that repository's own CI would call it.

    fetch_at.py REPO COMMIT DIR [--copy SRC DEST] ... [-- COMMAND ...]

REPO is fetched at COMMIT (a full 40-hex sha) into DIR, which must not exist yet, the way run_board.py fetches a row
for the scoring job (fetch_commit): no branch head is checked out on the way, no tag is fetched, no hook runs, and a
symlink is checked out as a plain file holding its target's name. HEAD must then be COMMIT. Each --copy puts the file
SRC at DEST, a path inside DIR (the board's Go adapter goes into the SDK's module this way, as the board's own setup
does). COMMAND then runs in DIR, and its exit code is this script's. Nothing is sent anywhere.
"""
import os
import re
import shutil
import subprocess
import sys


def say(msg):
    print("fetch_at: " + msg, file=sys.stderr, flush=True)


def parse(argv):
    """(repo, commit, dest, [(src, dest inside DIR)], command) or ValueError."""
    cmd = []
    if "--" in argv:
        i = argv.index("--")
        argv, cmd = argv[:i], argv[i + 1:]
    if len(argv) < 3:
        raise ValueError("usage: fetch_at.py REPO COMMIT DIR [--copy SRC DEST] ... [-- COMMAND ...]")
    repo, commit, dest, rest = argv[0], argv[1], argv[2], argv[3:]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("COMMIT must be a full 40-hex commit sha, not %r" % commit)
    copies = []
    while rest:
        if rest[0] != "--copy" or len(rest) < 3:
            raise ValueError("unexpected argument %r (only --copy SRC DEST may follow DIR)" % rest[0])
        copies.append((rest[1], rest[2]))
        rest = rest[3:]
    for _, rel in copies:
        if os.path.isabs(rel) or ".." in rel.replace("\\", "/").split("/"):
            raise ValueError("--copy DEST must be a path inside DIR, not %r" % rel)
    return repo, commit, dest, copies, cmd


def main(argv):
    try:
        repo, commit, dest, copies, cmd = parse(argv)
    except ValueError as e:
        say(str(e))
        return 2
    if os.path.lexists(dest):
        say("%s exists already; it must be a new directory" % dest)
        return 2
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_LFS_SKIP_SMUDGE="1")
    steps = [("init", ["git", "init", "-q", dest]),
             ("fetch", ["git", "-C", dest, "-c", "core.symlinks=false", "fetch", "-q", "--depth", "1", "--no-tags", repo, commit]),
             ("checkout", ["git", "-C", dest, "-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null",
                           "checkout", "-q", "--detach", commit])]
    for what, argv_ in steps:
        r = subprocess.run(argv_, env=env)
        if r.returncode != 0:
            say("exit %d from git %s" % (r.returncode, what))
            return r.returncode
    head = subprocess.run(["git", "-C", dest, "rev-parse", "HEAD"], env=env, capture_output=True, text=True).stdout.strip()
    if head != commit:
        say("HEAD of %s is %r, not %s" % (dest, head, commit))
        return 1
    root = os.path.realpath(dest)
    for src, rel in copies:
        to = os.path.realpath(os.path.join(dest, rel))
        if os.path.commonpath([root, to]) != root or to == root:
            say("--copy DEST %s leaves %s" % (rel, dest))
            return 2
        os.makedirs(os.path.dirname(to), exist_ok=True)
        shutil.copyfile(src, to)
    say("%s at %s in %s" % (repo, commit, dest))
    if not cmd:
        return 0
    try:
        return subprocess.run(cmd, cwd=dest).returncode
    except FileNotFoundError as e:
        say("could not run %s: %s" % (cmd[0], e))
        return 127


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
