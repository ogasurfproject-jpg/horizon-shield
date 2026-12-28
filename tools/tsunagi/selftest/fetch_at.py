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

A failed fetch, and a failed COMMAND, run once more after a pause of FETCH_AT_RETRY_PAUSE seconds (45 unless the
environment says otherwise), and the first failure is said on stderr: a one-off download error in the fetch or in the
repository's own setup is not what the job measures (2026-12-09: the .NET SDK's setup failed once and passed when the
job was run again). Before COMMAND runs again, DIR is put back to COMMIT as it was fetched: every file COMMAND changed
is checked out again, every file it added is removed, ignored ones and nested repositories included, and each --copy
is put back. A second run that started from what the first left behind could repeat the first failure without trying
again (2026-12-23: dotnet build's second run took 0.19 seconds and repeated the errors the first had written into
obj/). The second exit code is the answer. A COMMAND that cannot be started is not run again.
"""
import os
import re
import shutil
import subprocess
import sys
import time

PAUSE = float(os.environ.get("FETCH_AT_RETRY_PAUSE", "45"))


def say(msg):
    print("fetch_at: " + msg, file=sys.stderr, flush=True)


def twice(what, run, between=None):
    """run() once, and once more after PAUSE seconds if it failed. between(), if given, runs before the second run and
    answers an exit code: when it is not 0, that is the answer and run() is not run again. The second exit code is the
    answer."""
    code = run()
    if code != 0:
        say("exit %d from %s; running it once more in %g seconds%s" % (code, what, PAUSE, ", from a clean checkout" if between else ""))
        time.sleep(PAUSE)
        if between:
            back = between()
            if back != 0:
                return back
        code = run()
    return code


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


def put_copies(dest, copies):
    """Each --copy SRC DEST at DEST inside DIR: 0, or 2 when DEST leaves DIR."""
    root = os.path.realpath(dest)
    for src, rel in copies:
        to = os.path.realpath(os.path.join(dest, rel))
        if os.path.commonpath([root, to]) != root or to == root:
            say("--copy DEST %s leaves %s" % (rel, dest))
            return 2
        os.makedirs(os.path.dirname(to), exist_ok=True)
        shutil.copyfile(src, to)
    return 0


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
        run = lambda argv_=argv_: subprocess.run(argv_, env=env).returncode  # noqa: E731
        code = twice("git fetch", run) if what == "fetch" else run()
        if code != 0:
            say("exit %d from git %s" % (code, what))
            return code
    head = subprocess.run(["git", "-C", dest, "rev-parse", "HEAD"], env=env, capture_output=True, text=True).stdout.strip()
    if head != commit:
        say("HEAD of %s is %r, not %s" % (dest, head, commit))
        return 1
    code = put_copies(dest, copies)
    if code != 0:
        return code
    say("%s at %s in %s" % (repo, commit, dest))
    if not cmd:
        return 0

    def clean():
        """DIR as it was before COMMAND first ran: COMMIT checked out again, everything else removed, the copies back."""
        for what, argv_ in (("checkout", ["git", "-C", dest, "-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null",
                                          "checkout", "-q", "-f", "--detach", commit]),
                            ("clean", ["git", "-C", dest, "clean", "-q", "-f", "-f", "-d", "-x"])):
            code = subprocess.run(argv_, env=env).returncode
            if code != 0:
                say("exit %d from git %s, putting %s back before the second run" % (code, what, dest))
                return code
        now = subprocess.run(["git", "-C", dest, "rev-parse", "HEAD"], env=env, capture_output=True, text=True).stdout.strip()
        if now != commit:
            say("HEAD of %s is %r after putting it back, not %s" % (dest, now, commit))
            return 1
        return put_copies(dest, copies)
    try:
        return twice("the setup command", lambda: subprocess.run(cmd, cwd=dest).returncode, clean)
    except FileNotFoundError as e:
        say("could not run %s: %s" % (cmd[0], e))
        return 127


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
