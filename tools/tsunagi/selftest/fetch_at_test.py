#!/usr/bin/env python3
"""Offline checks of fetch_at.py on a repository made here: it fetches exactly the commit asked for, checks a symlink out
as a plain file, puts each --copy inside the directory, runs the command there and returns its exit code, and refuses a
directory that exists, a commit that is not a full sha, a commit the repository does not have and a --copy that leaves
the directory. A failed command runs once more and its second exit code is the answer; one that cannot be started does
not. No network, and no pause between the two runs (FETCH_AT_RETRY_PAUSE=0).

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
        git("add", "a.txt", "link", cwd=src)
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

        # A failed command runs once more; the second exit code is the answer, and the first failure is said.
        count = ("import os, sys; n = int(open('n').read()) + 1 if os.path.exists('n') else 1; open('n', 'w').write(str(n)); "
                 "sys.exit(%s)")
        r = tool(src, second, "flaky", "--", sys.executable, "-I", "-c", count % "3 if n == 1 else 0", cwd=work)
        check("a command that fails once and then passes is a pass, run twice, its first failure said",
              r.returncode == 0 and open(os.path.join(work, "flaky", "n")).read() == "2"
              and "exit 3 from the setup command; running it once more" in r.stderr, "exit %d: %s" % (r.returncode, r.stderr))
        r = tool(src, second, "broken", "--", sys.executable, "-I", "-c", count % "5 if n == 1 else 6", cwd=work)
        check("a command that fails twice is not run a third time, and its second exit code is the tool's",
              r.returncode == 6 and open(os.path.join(work, "broken", "n")).read() == "2", "exit %d" % r.returncode)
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
