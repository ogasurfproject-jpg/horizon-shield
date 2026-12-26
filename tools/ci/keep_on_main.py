#!/usr/bin/env python3
"""Keep a workflow's own files on main, even when main moved while the workflow ran.

    python3 tools/ci/keep_on_main.py --message MSG [--union FILE]... [--merge FILE]... [--github-output FILE] -- PATH [PATH...]

Run it where the workflow checked out main (actions/checkout with ref: main) and wrote its files, before any commit. It
takes what the workflow changed under the PATHs (files written, added or deleted, against the checkout's HEAD), then up
to three times: fetches main, resets to it (git reset --hard origin/main), writes those changes again on top, and
pushes. So a commit that landed on main in between (another workflow's, or an earlier run of this one) is kept, and
this run's files are put on top of it rather than rebased into a conflict.

- A file this run did not change is never written: main's copy stays, however new.
- A file that this run writes whole each time (a status, a board, a page) replaces main's copy. When main's copy changed
  since the checkout, the run says so by name, so nothing of main's is replaced in silence.
- A file named with --union (an append-only log, one record per line) is not overwritten: main's lines are kept, in
  their order, and this run's lines that main does not hold are added after them.
- A file named with --merge (one that people edit too, such as a README with a block this run writes) is merged three
  ways when main's copy changed since the checkout. The same lines changed on both sides: nothing is pushed, exit 1.
- When main already holds everything this run would write (an earlier run wrote the same), nothing is committed and the
  exit is 0. With --github-output, committed=true or committed=false is written there.
- With --newer FILE KEY (a file that carries the time it was made, such as a board's measured_at): when main's FILE
  has KEY at or after this run's, main already holds a newer one; nothing is written and the exit is 0.
- With --base REV, what this run changed is read against REV instead of HEAD. For a job that has to check out the commit
  its run started at, and first puts main's copy of its files in place (git checkout REV -- PATH), so that a history it
  adds to goes on from the last one kept.
- A fetch or a push that fails is tried again; three times (no permission, no network, a broken repository) exits 1.
Standard library only; it calls git.
"""
import argparse, json, os, subprocess, sys, tempfile, time


def git(*args, check=True, text=True):
    p = subprocess.run(["git", *args], capture_output=True, text=text)
    if check and p.returncode != 0:
        err = p.stderr or p.stdout
        raise SystemExit("git %s failed: %s" % (" ".join(args[:3]), (err if text else err.decode("utf-8", "replace")).strip()[-400:]))
    return p


def content(path):
    with open(path, "rb") as f:
        return f.read()


def changes(paths, base):
    """{path: bytes or None (deleted)} of what the working tree holds against base under paths, untracked files included."""
    got = {}
    for p in git("diff", "--name-only", "-z", "--no-renames", base, "--", *paths).stdout.split("\0"):
        if p:
            got[p] = content(p) if os.path.lexists(p) else None
    for p in git("ls-files", "--others", "--exclude-standard", "-z", "--", *paths).stdout.split("\0"):
        if p:
            got[p] = content(p)
    return got


def at(rev, path):
    """the bytes of path at rev, None when it has none"""
    p = git("show", "%s:%s" % (rev, path), check=False, text=False)
    return p.stdout if p.returncode == 0 else None


def union(main_bytes, ours):
    """main's lines in their order, then this run's lines that main does not hold."""
    main_lines = main_bytes.decode("utf-8").splitlines()
    have = set(main_lines)
    extra = [ln for ln in ours.decode("utf-8").splitlines() if ln not in have]
    text = "\n".join(main_lines + extra)
    return (text + "\n").encode("utf-8") if text else b""


def merge(mains, before, ours):
    """the three-way merge of main's copy and this run's, from the copy both started from; None on a conflict, and when
    one side deleted the file"""
    if mains is None or ours is None:
        return None
    with tempfile.TemporaryDirectory() as d:
        names = [os.path.join(d, n) for n in ("main", "before", "ours")]
        for n, data in zip(names, (mains, before or b"", ours)):
            with open(n, "wb") as f:
                f.write(data)
        p = git("merge-file", "-p", *names, check=False, text=False)
    return p.stdout if p.returncode == 0 else None


def apply(saved, base, paths, unions, merges):
    """writes this run's changes onto the working tree (main's of this moment); the files it could not, if any"""
    since = set(git("diff", "--name-only", "-z", "--no-renames", base, "HEAD", "--", *paths).stdout.split("\0"))
    todo, stuck = {}, []
    for path, data in saved.items():
        now = content(path) if os.path.isfile(path) else None
        moved = path in since and now != data
        if path in unions and data is not None and now is not None:
            data = union(now, data)
        elif path in merges and moved:
            data = merge(now, at(base, path), data)
            if data is None:
                stuck.append(path)
                continue
        elif moved:
            say("main's copy of %s changed since this run's checkout; this run's %s" % (path, "copy replaces it" if data is not None else "deletion stands"))
        todo[path] = data
    if stuck:
        return stuck
    for path, data in todo.items():
        if data is None:
            if os.path.lexists(path):
                os.remove(path)
            continue
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
    return []


def made_at(data, key):
    try:
        v = json.loads(data.decode("utf-8")).get(key)
    except (ValueError, AttributeError, UnicodeDecodeError):
        return None
    return v if isinstance(v, str) else None


def say(msg, summary=True):
    print(msg, flush=True)
    s = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary and s:
        with open(s, "a", encoding="utf-8") as f:
            f.write(msg + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--message", required=True)
    ap.add_argument("--union", action="append", default=[])
    ap.add_argument("--merge", action="append", default=[])
    ap.add_argument("--github-output")
    ap.add_argument("--newer", nargs=2, metavar=("FILE", "KEY"))
    ap.add_argument("--base", default="HEAD")
    ap.add_argument("--attempts", type=int, default=3)
    ap.add_argument("--remote", default="origin")
    ap.add_argument("--branch", default="main")
    ap.add_argument("paths", nargs="+")
    a = ap.parse_args(argv)

    def out(committed):
        if a.github_output:
            with open(a.github_output, "a", encoding="utf-8") as f:
                f.write("committed=%s\n" % ("true" if committed else "false"))

    base = git("rev-parse", "--verify", a.base + "^{commit}").stdout.strip()
    saved = changes(a.paths, base)
    if not saved:
        say("nothing changed")
        out(False)
        return 0
    say("%d files changed by this run" % len(saved), summary=False)
    what = ""
    for i in range(1, a.attempts + 1):
        p = git("fetch", "--no-tags", a.remote, a.branch, check=False)
        if p.returncode != 0:
            what = "fetch"
            print("fetch failed (attempt %d): %s" % (i, (p.stderr or "").strip()[-300:]), flush=True)
            time.sleep(5 * i if i < a.attempts else 0)
            continue
        git("reset", "--hard", "FETCH_HEAD")
        if a.newer and saved.get(a.newer[0]) and os.path.isfile(a.newer[0]):
            mine, theirs = made_at(saved[a.newer[0]], a.newer[1]), made_at(content(a.newer[0]), a.newer[1])
            if mine and theirs and theirs >= mine:
                say("main holds a newer %s (%s %s, this run's %s); nothing is written" % (a.newer[0], a.newer[1], theirs, mine))
                out(False)
                return 0
        stuck = apply(saved, base, a.paths, set(a.union), set(a.merge))
        if stuck:
            say("main changed the same lines of %s since this run's checkout; nothing is pushed" % ", ".join(stuck))
            out(False)
            return 1
        git("add", "-A", "--", *[p for p in a.paths if os.path.lexists(p) or git("ls-files", "--", p).stdout])
        if git("diff", "--cached", "--quiet", check=False).returncode == 0:
            say("main already holds what this run would write; nothing to commit")
            out(False)
            return 0
        git("commit", "-q", "-m", a.message)
        p = git("push", a.remote, "HEAD:" + a.branch, check=False)
        if p.returncode == 0:
            say("kept on %s: %s" % (a.branch, git("rev-parse", "HEAD").stdout.strip()[:12]))
            out(True)
            return 0
        what = "push"
        print("push failed (attempt %d): %s" % (i, (p.stderr or "").strip()[-300:]), flush=True)
        time.sleep(5 * i if i < a.attempts else 0)
    say("%s failed %d times; this run's files were not kept" % (what, a.attempts))
    out(False)
    return 1


if __name__ == "__main__":
    sys.exit(main())
