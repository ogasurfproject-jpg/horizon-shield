#!/usr/bin/env python3
"""Offline checks of fetch_at.py on a repository made here: it fetches exactly the commit asked for, checks a symlink out
as a plain file, puts each --copy inside the directory, runs the command there and returns its exit code, and refuses a
directory that exists, a commit that is not a full sha, a commit the repository does not have and a --copy that leaves
the directory. A failed command runs once more and its second exit code is the answer; one that cannot be started does
not. The second run starts from the commit as fetched: what the first run changed, added or left in an ignored
directory is gone, a nested repository too, and each --copy is back. No network, and no pause between the two runs
(FETCH_AT_RETRY_PAUSE=0).

    python3 -I tools/tsunagi/selftest/fetch_at_test.py
"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "fetch_at.py")
ENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t",
           GIT_COMMITTER_EMAIL="t@example.invalid", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
           FETCH_AT_RETRY_PAUSE="0")
FAILED = []

# The body of a command (after counted()) whose first run fails and leaves things behind, and whose later runs fail
# with 4, saying what is left, unless the directory is the commit as fetched with the --copy at pkg/main.go.
STALE = """if n == 1:
    os.makedirs('obj', exist_ok=True); open('obj/failed', 'w').write('x'); open('a.txt', 'w').write('changed')
    open('added.txt', 'w').write('x'); os.remove('pkg/main.go')
    import subprocess; subprocess.run(['git', 'init', '-q', 'nested'], check=True); sys.exit(3)
bad = [w for w, ok in (('a failure record left in obj/', not os.path.exists('obj/failed')),
                       ('a.txt as changed', open('a.txt').read() == 'second\\n'),
                       ('an added file', not os.path.exists('added.txt')),
                       ('a nested repository', not os.path.exists('nested')),
                       ('no --copy', os.path.exists('pkg/main.go'))) if not ok]
if bad:
    print('left behind: ' + ', '.join(bad), file=sys.stderr)
sys.exit(4 if bad else 0)
"""


def git(*a, cwd=None):
    return subprocess.run(["git"] + list(a), cwd=cwd, env=ENV, capture_output=True, text=True, check=True).stdout.strip()


def tool(*a, cwd):
    return subprocess.run([sys.executable, "-I", "-B", TOOL] + list(a), cwd=cwd, env=ENV, capture_output=True, text=True)


def check(name, ok, detail=""):
    print("%s %s%s" % ("ok  " if ok else "FAIL", name, (": " + detail) if (detail and not ok) else ""))
    if not ok:
        FAILED.append(name)


def main():
    with tempfile.TemporaryDirectory(prefix="fetch-at-test-") as t:
        src = os.path.join(t, "src")
        os.makedirs(src)
        git("init", "-q", src)
        git("config", "uploadpack.allowAnySHA1InWant", "true", cwd=src)
        with open(os.path.join(src, "a.txt"), "w") as f:
            f.write("first\n")
        git("add", "a.txt", cwd=src)
        git("commit", "-q", "-m", "first", cwd=src)
        first = git("rev-parse", "HEAD", cwd=src)
        with open(os.path.join(src, "a.txt"), "w") as f:
            f.write("second\n")
        os.symlink("/etc/passwd", os.path.join(src, "link"))
        with open(os.path.join(src, ".gitignore"), "w") as f:
            f.write("obj/\n")
        git("add", "a.txt", "link", ".gitignore", cwd=src)
        git("commit", "-q", "-m", "second", cwd=src)
        second = git("rev-parse", "HEAD", cwd=src)
        extra = os.path.join(t, "extra.go")
        with open(extra, "w") as f:
            f.write("package main\n")
        work = os.path.join(t, "work")
        os.makedirs(work)

        # The older commit, not the head: exactly what was asked for.
        r = tool(src, first, "old", cwd=work)
        check("the commit asked for, not the head", r.returncode == 0 and git("rev-parse", "HEAD", cwd=os.path.join(work, "old")) == first
              and open(os.path.join(work, "old", "a.txt")).read() == "first\n", r.stderr)

        # A copy, a command run in the directory, a symlink as a plain file.
        r = tool(src, second, "new", "--copy", extra, "pkg/main.go", "--", sys.executable, "-I", "-c",
                 "import os, sys; open('ran', 'w').write(os.getcwd()); sys.exit(7)", cwd=work)
        new = os.path.join(work, "new")
        check("the command's exit code is the tool's", r.returncode == 7, "exit %d: %s" % (r.returncode, r.stderr))
        check("the command ran in the directory", os.path.exists(os.path.join(new, "ran"))
              and os.path.realpath(open(os.path.join(new, "ran")).read()) == os.path.realpath(new))
        check("--copy put the file inside the directory", open(os.path.join(new, "pkg", "main.go")).read() == "package main\n")
        link = os.path.join(new, "link")
        check("a symlink is a plain file holding its target's name", os.path.isfile(link) and not os.path.islink(link)
              and open(link).read() == "/etc/passwd")

        # Refusals.
        r = tool(src, second, "new", cwd=work)
        check("a directory that exists is refused", r.returncode == 2, "exit %d" % r.returncode)
        r = tool(src, second[:12], "short", cwd=work)
        check("a commit that is not a full sha is refused", r.returncode == 2 and not os.path.exists(os.path.join(work, "short")))
        r = tool(src, "0" * 40, "absent", cwd=work)
        check("a commit the repository does not have fails, after the fetch is tried once more",
              r.returncode != 0 and "from git fetch; running it once more" in r.stderr, "exit %d" % r.returncode)

        # A failed command runs once more; the second exit code is the answer, and the first failure is said. The count
        # of runs is kept outside the directory, which the second run finds clean.
        def counted(name, body):
            """A command that counts its runs in work/<name>.n (n is this run's number) and then runs body."""
            return [sys.executable, "-I", "-c", "import os, sys; c = os.path.join(%r, %r); n = int(open(c).read()) + 1 "
                    "if os.path.exists(c) else 1; open(c, 'w').write(str(n))\n%s" % (work, name + ".n", body)]

        def runs(name):
            return open(os.path.join(work, name + ".n")).read()
        r = tool(src, second, "flaky", "--", *counted("flaky", "sys.exit(3 if n == 1 else 0)"), cwd=work)
        check("a command that fails once and then passes is a pass, run twice, its first failure said",
              r.returncode == 0 and runs("flaky") == "2"
              and "exit 3 from the setup command; running it once more in 0 seconds, from a clean checkout" in r.stderr,
              "exit %d: %s" % (r.returncode, r.stderr))
        r = tool(src, second, "broken", "--", *counted("broken", "sys.exit(5 if n == 1 else 6)"), cwd=work)
        check("a command that fails twice is not run a third time, and its second exit code is the tool's",
              r.returncode == 6 and runs("broken") == "2", "exit %d" % r.returncode)

        # The second run starts clean (2026-12-23: a build's second run read the errors its first run had left in obj/
        # and failed again in 0.19 seconds without trying). The first run leaves a failure record in an ignored
        # directory, changes a tracked file, adds a file, a nested repository, and removes the --copy; a command that
        # repeats a recorded failure would fail again if any of it were left.
        r = tool(src, second, "stale", "--copy", extra, "pkg/main.go", "--", *counted("stale", STALE), cwd=work)
        check("the second run finds the commit as fetched: nothing the first run changed, added or left in an ignored "
              "directory, no nested repository, the --copy back",
              r.returncode == 0 and runs("stale") == "2" and git("rev-parse", "HEAD", cwd=os.path.join(work, "stale")) == second,
              "exit %d: %s" % (r.returncode, r.stderr))
        r = tool(src, second, "stale2", "--", *counted("stale2", "open('a.txt', 'w').write('changed'); sys.exit(3 if n == 1 else 0)"),
                 cwd=work)
        check("a pass on the second run keeps what that run made", r.returncode == 0
              and open(os.path.join(work, "stale2", "a.txt")).read() == "changed", "exit %d" % r.returncode)
        # A first run that leaves git's index lock behind: the checkout cannot be put back.
        r = tool(src, second, "unclean", "--", *counted("unclean", "open('.git/index.lock', 'w').close(); sys.exit(3)"), cwd=work)
        check("a checkout that cannot be put back is not run a second time, and that failure is the answer",
              r.returncode not in (0, 3) and runs("unclean") == "1" and "putting " in r.stderr and "back before the second run" in r.stderr,
              "exit %d: %s" % (r.returncode, r.stderr))
        r = tool(src, second, "nocmd", "--", os.path.join(t, "no-such-command"), cwd=work)
        check("a command that cannot be started is 127 and is not run again",
              r.returncode == 127 and "could not run" in r.stderr and "once more" not in r.stderr, "exit %d" % r.returncode)
        r = tool(src, second, "esc", "--copy", extra, "../outside.go", cwd=work)
        check("a --copy that leaves the directory is refused", r.returncode == 2 and not os.path.exists(os.path.join(work, "outside.go")))
        r = tool(src, second, "odd", "--nope", cwd=work)
        check("an argument it does not know is refused", r.returncode == 2 and not os.path.exists(os.path.join(work, "odd")))
    if FAILED:
        print("%d check(s) failed" % len(FAILED))
        return 1
    print("all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
