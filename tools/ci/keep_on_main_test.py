#!/usr/bin/env python3
"""Offline tests of keep_on_main.py with local bare repositories (no network): two runs A and B start from the same old
commit, A pushes first, then B keeps its files; and the old form (git pull --rebase) in the same place, which fails.
    python3 tools/ci/keep_on_main_test.py
"""
import json, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
KEEP = os.path.join(HERE, "keep_on_main.py")
FAILS = []


def t(name, ok, info=""):
    print(("ok   " if ok else "FAIL ") + name, flush=True)
    if not ok:
        FAILS.append(name)
        print("     " + str(info)[-1200:])


def sh(cwd, *args, check=True):
    p = subprocess.run(list(args), cwd=cwd, capture_output=True, text=True,
                       env=dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t",
                                GIT_COMMITTER_EMAIL="t@t", GIT_TERMINAL_PROMPT="0"))
    if check and p.returncode:
        raise RuntimeError("%s: %s" % (" ".join(args), p.stderr))
    return p


def world(td, files):
    """a bare origin with one commit holding files, and two clones A and B of that commit"""
    origin = os.path.join(td, "origin.git")
    sh(td, "git", "init", "-q", "--bare", "-b", "main", origin)
    seed = os.path.join(td, "seed")
    sh(td, "git", "clone", "-q", origin, seed)
    sh(seed, "git", "checkout", "-q", "-b", "main")
    for p, text in files.items():
        os.makedirs(os.path.dirname(os.path.join(seed, p)) or seed, exist_ok=True)
        open(os.path.join(seed, p), "w").write(text)
    sh(seed, "git", "add", "-A")
    sh(seed, "git", "commit", "-q", "-m", "base")
    sh(seed, "git", "push", "-q", "origin", "main")
    a, b = os.path.join(td, "A"), os.path.join(td, "B")
    sh(td, "git", "clone", "-q", "-b", "main", origin, a)
    sh(td, "git", "clone", "-q", "-b", "main", origin, b)
    return origin, a, b


def write(repo, p, text):
    os.makedirs(os.path.dirname(os.path.join(repo, p)) or repo, exist_ok=True)
    open(os.path.join(repo, p), "w").write(text)


def keep(repo, *args):
    return sh(repo, sys.executable, KEEP, "--attempts", "2", *args, check=False)


def main_file(origin, td, p):
    c = os.path.join(td, "check-%d" % len(os.listdir(td)))
    sh(td, "git", "clone", "-q", "-b", "main", origin, c)
    f = os.path.join(c, p)
    return open(f).read() if os.path.exists(f) else None


def run():
    # 1. the status-probe case: both write history (append-only), status and STATUS.md from the same old main
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"ops/status/history.jsonl": "h0\n", "ops/status/status.json": '{"generated_at": "2026-12-25T14:00:00Z"}\n',
                                  "ops/status/STATUS.md": "old\n", "other/x.txt": "x0\n"})
        write(a, "ops/status/history.jsonl", "h0\nhA\n"); write(a, "ops/status/status.json", '{"generated_at": "2026-12-25T14:53:20Z"}\n')
        write(a, "ops/status/STATUS.md", "A\n")
        ra = keep(a, "--message", "A", "--union", "ops/status/history.jsonl", "--newer", "ops/status/status.json", "generated_at", "--", "ops/status")
        write(b, "ops/status/history.jsonl", "h0\nhB\n"); write(b, "ops/status/status.json", '{"generated_at": "2026-12-25T14:54:20Z"}\n')
        write(b, "ops/status/STATUS.md", "B\n")
        rb = keep(b, "--message", "B", "--union", "ops/status/history.jsonl", "--newer", "ops/status/status.json", "generated_at", "--", "ops/status")
        h = main_file(origin, td, "ops/status/history.jsonl")
        t("status-probe case: A then B from the same old main: both rc 0, main holds A's and B's history lines, B's status",
          ra.returncode == 0 and rb.returncode == 0 and h == "h0\nhA\nhB\n" and "14:54:20" in main_file(origin, td, "ops/status/status.json"),
          (ra.stdout, rb.stdout, rb.stderr, h))
    # 2. the same, B's status older than A's (B measured first, pushed last): B writes nothing, rc 0
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"s/status.json": '{"generated_at": "1"}\n', "s/h.jsonl": "h0\n"})
        write(a, "s/status.json", '{"generated_at": "3"}\n'); write(a, "s/h.jsonl", "h0\nhA\n")
        keep(a, "--message", "A", "--union", "s/h.jsonl", "--newer", "s/status.json", "generated_at", "--", "s")
        write(b, "s/status.json", '{"generated_at": "2"}\n'); write(b, "s/h.jsonl", "h0\nhB\n")
        gh = os.path.join(td, "gh_out")
        rb = keep(b, "--message", "B", "--union", "s/h.jsonl", "--newer", "s/status.json", "generated_at", "--github-output", gh, "--", "s")
        t("--newer: main already holds a later status: B writes nothing, rc 0, committed=false",
          rb.returncode == 0 and "newer" in rb.stdout and open(gh).read() == "committed=false\n"
          and main_file(origin, td, "s/status.json") == '{"generated_at": "3"}\n', rb.stdout)
    # 3. another workflow's commit lands meanwhile on another file: kept; B's own file on top
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"mine/BOTS.md": "old\n", "theirs/x": "x0\n"})
        write(a, "theirs/x", "xA\n")
        keep(a, "--message", "other workflow", "--", "theirs")
        write(b, "mine/BOTS.md", "new\n")
        rb = keep(b, "--message", "B", "--", "mine/BOTS.md")
        t("another workflow's commit meanwhile: B rc 0, main holds both", rb.returncode == 0 and main_file(origin, td, "theirs/x") == "xA\n"
          and main_file(origin, td, "mine/BOTS.md") == "new\n", rb.stdout + rb.stderr)
    # 4. a file B did not change, newer on main, stays; a file B deleted is deleted; an added file is added
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"d/keep.txt": "k0\n", "d/gone.txt": "g\n", "d/manifest.json": "m0\n"})
        write(a, "d/manifest.json", "mA\n")
        keep(a, "--message", "A", "--", "d")
        os.remove(os.path.join(b, "d", "gone.txt")); write(b, "d/new.txt", "n\n")
        rb = keep(b, "--message", "B", "--", "d")
        t("a file B did not change keeps main's newer copy; B's deletion and addition are applied",
          rb.returncode == 0 and main_file(origin, td, "d/manifest.json") == "mA\n" and main_file(origin, td, "d/gone.txt") is None
          and main_file(origin, td, "d/new.txt") == "n\n", rb.stdout + rb.stderr)
    # 5. B would write what main already holds (an earlier run wrote the same): no commit, rc 0
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"p/page.html": "0\n"})
        write(a, "p/page.html", "same\n")
        keep(a, "--message", "A", "--", "p")
        write(b, "p/page.html", "same\n")
        gh = os.path.join(td, "gh_out")
        rb = keep(b, "--message", "B", "--github-output", gh, "--", "p")
        n = sh(os.path.join(td, "A"), "git", "rev-list", "--count", "origin/main").stdout.strip()
        t("main already holds the same: B rc 0, nothing committed, committed=false",
          rb.returncode == 0 and "already holds" in rb.stdout and open(gh).read() == "committed=false\n", rb.stdout)
    # 6. nothing changed at all
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"p/f": "0\n"})
        rb = keep(b, "--message", "B", "--", "p")
        t("nothing changed: rc 0", rb.returncode == 0 and "nothing changed" in rb.stdout, rb.stdout)
    # 7. a push that cannot go through (the remote refuses every push): red, after the attempts
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"p/f": "0\n"})
        hook = os.path.join(origin, "hooks", "pre-receive")
        open(hook, "w").write("#!/bin/sh\necho refused >&2\nexit 1\n")
        os.chmod(hook, 0o755)
        write(b, "p/f", "1\n")
        rb = keep(b, "--message", "B", "--", "p")
        t("a refused push (no permission): rc 1 after the attempts", rb.returncode == 1 and "push failed 2 times" in rb.stdout, rb.stdout)
    # 8. a file people edit too (--merge): main's edit elsewhere in it and this run's block are both kept
    page = "title\n\nintro\n\nbody 1\nbody 2\n\nbegin\ncount 1\nend\n"
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"README.md": page, "ops/n.json": "{}\n"})
        write(a, "README.md", page.replace("intro", "a better intro"))
        keep(a, "--message", "a person's edit", "--", "README.md")
        write(b, "README.md", page.replace("count 1", "count 2")); write(b, "ops/n.json", '{"n": 2}\n')
        rb = keep(b, "--message", "B", "--merge", "README.md", "--", "ops", "README.md")
        t("--merge: a README edited on main meanwhile: both edits are on main",
          rb.returncode == 0 and main_file(origin, td, "README.md") == page.replace("intro", "a better intro").replace("count 1", "count 2")
          and main_file(origin, td, "ops/n.json") == '{"n": 2}\n', rb.stdout + rb.stderr)
    # 9. --merge, the same lines changed on both sides: red, the file is named, main is as it was (B's other file too)
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"README.md": page, "ops/n.json": "{}\n"})
        write(a, "README.md", page.replace("count 1", "count by hand"))
        keep(a, "--message", "a person's edit", "--", "README.md")
        write(b, "README.md", page.replace("count 1", "count 2")); write(b, "ops/n.json", '{"n": 2}\n')
        gh = os.path.join(td, "gh_out")
        rb = keep(b, "--message", "B", "--merge", "README.md", "--github-output", gh, "--", "ops", "README.md")
        t("--merge: the same lines changed on both sides: rc 1, README.md named, nothing pushed",
          rb.returncode == 1 and "same lines of README.md" in rb.stdout and open(gh).read() == "committed=false\n"
          and "by hand" in main_file(origin, td, "README.md") and main_file(origin, td, "ops/n.json") == "{}\n", rb.stdout + rb.stderr)
    # 10. --merge, main deleted the file meanwhile: red, not brought back
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"README.md": page, "x": "x\n"})
        os.remove(os.path.join(a, "README.md"))
        keep(a, "--message", "gone", "--", "README.md")
        write(b, "README.md", page.replace("count 1", "count 2"))
        rb = keep(b, "--message", "B", "--merge", "README.md", "--", "README.md")
        t("--merge: main deleted the file meanwhile: rc 1, not brought back", rb.returncode == 1 and main_file(origin, td, "README.md") is None,
          rb.stdout + rb.stderr)
    # 11. a file written whole, main's copy changed meanwhile: this run's copy replaces it, and the run says which
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"s/page.html": "0\n", "s/other.html": "0\n"})
        write(a, "s/page.html", "A\n")
        keep(a, "--message", "A", "--", "s")
        write(b, "s/page.html", "B\n"); write(b, "s/other.html", "B\n")
        rb = keep(b, "--message", "B", "--", "s")
        t("a file written whole that main changed meanwhile: replaced, and named (only that one)",
          rb.returncode == 0 and main_file(origin, td, "s/page.html") == "B\n" and "main's copy of s/page.html changed" in rb.stdout
          and "s/other.html changed" not in rb.stdout, rb.stdout + rb.stderr)
    # 12. a deletion that main made too, and one that only this run made
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"d/x": "x\n", "d/y": "y\n", "d/z": "z\n"})
        os.remove(os.path.join(a, "d", "x"))
        keep(a, "--message", "A", "--", "d")
        os.remove(os.path.join(b, "d", "x")); os.remove(os.path.join(b, "d", "y"))
        rb = keep(b, "--message", "B", "--", "d/x", "d/y", "d/z")
        t("a file both deleted: rc 0, and the one only this run deleted is gone", rb.returncode == 0 and main_file(origin, td, "d/x") is None
          and main_file(origin, td, "d/y") is None and main_file(origin, td, "d/z") == "z\n", rb.stdout + rb.stderr)
    # 13. --base: a job at its run's old commit puts main's copy of its files in place first, so its history goes on from
    #     the last one kept, and a file main changed that it did not is not counted as its own
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"k/history.json": '["n0"]\n', "k/rows.json": "r0\n", "k/old.txt": "o\n", "tool.py": "t0\n"})
        write(a, "k/history.json", '["n0", "nA"]\n'); write(a, "k/rows.json", "r1\n"); os.remove(os.path.join(a, "k", "old.txt"))
        write(a, "tool.py", "t1\n")
        keep(a, "--message", "A", "--", "k", "tool.py")
        sh(b, "git", "fetch", "-q", "--no-tags", "origin", "main")
        base = sh(b, "git", "rev-parse", "FETCH_HEAD").stdout.strip()
        sh(b, "git", "checkout", "-q", "--no-overlay", base, "--", "k")
        kept = json.load(open(os.path.join(b, "k", "history.json")))
        write(b, "k/history.json", json.dumps(kept + ["nB"]) + "\n")
        rb = keep(b, "--message", "B", "--base", base, "--", "k")
        t("--base: the history goes on from main's last one; main's other files stay; the tools at the run's commit are not touched",
          rb.returncode == 0 and "1 files changed by this run" in rb.stdout and main_file(origin, td, "k/history.json") == '["n0", "nA", "nB"]\n'
          and main_file(origin, td, "k/rows.json") == "r1\n" and main_file(origin, td, "k/old.txt") is None
          and main_file(origin, td, "tool.py") == "t1\n", rb.stdout + rb.stderr)
    # 14. from a shallow clone, as actions/checkout makes one
    with tempfile.TemporaryDirectory() as td:
        origin, a, _ = world(td, {"README.md": page, "h.jsonl": "h0\n"})
        b = os.path.join(td, "S")
        sh(td, "git", "clone", "-q", "--depth", "1", "-b", "main", "file://" + origin, b)
        write(a, "README.md", page.replace("intro", "a better intro")); write(a, "h.jsonl", "h0\nhA\n")
        keep(a, "--message", "A", "--", "README.md", "h.jsonl")
        write(b, "README.md", page.replace("count 1", "count 2")); write(b, "h.jsonl", "h0\nhB\n")
        rb = keep(b, "--message", "B", "--merge", "README.md", "--union", "h.jsonl", "--", "README.md", "h.jsonl")
        got = main_file(origin, td, "README.md") or ""
        t("the same from a shallow clone", rb.returncode == 0 and "a better intro" in got and "count 2" in got
          and main_file(origin, td, "h.jsonl") == "h0\nhA\nhB\n", rb.stdout + rb.stderr)
    # 15. a fetch that fails once (the network) is tried again; one that never works is red, and this run's files stay on disk
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"p/f": "0\n"})
        shim = os.path.join(td, "shim")
        os.makedirs(shim)
        with open(os.path.join(shim, "git"), "w") as f:
            f.write('#!/bin/sh\nif [ "$1" = fetch ] && [ ! -e "%s/failed" ]; then touch "%s/failed"; echo "no network" >&2; exit 128; fi\nexec "%s" "$@"\n'
                    % (td, td, shutil.which("git")))
        os.chmod(os.path.join(shim, "git"), 0o755)
        write(b, "p/f", "1\n")
        path, os.environ["PATH"] = os.environ["PATH"], shim + os.pathsep + os.environ["PATH"]
        try:
            rb = keep(b, "--message", "B", "--", "p")
        finally:
            os.environ["PATH"] = path
        write(a, "p/f", "2\n")
        sh(a, "git", "remote", "set-url", "origin", os.path.join(td, "nowhere.git"))
        ra = keep(a, "--message", "A", "--", "p")
        t("a fetch that fails once: rc 0 at the second try; one that never works: rc 1 after the attempts",
          rb.returncode == 0 and "fetch failed (attempt 1)" in rb.stdout and main_file(origin, td, "p/f") == "1\n"
          and ra.returncode == 1 and "fetch failed 2 times" in ra.stdout and open(os.path.join(a, "p", "f")).read() == "2\n",
          (rb.stdout, ra.stdout, ra.stderr))
    # 16. the old form in case 1: B's pull --rebase conflicts and the job is red
    with tempfile.TemporaryDirectory() as td:
        origin, a, b = world(td, {"ops/status/history.jsonl": "h0\n", "ops/status/STATUS.md": "old\n"})
        for repo, tag in ((a, "A"), (b, "B")):
            write(repo, "ops/status/history.jsonl", "h0\nh%s\n" % tag); write(repo, "ops/status/STATUS.md", tag + "\n")
        old = '''git add ops/status
git commit -q -m "$T"
for i in 1 2; do
  if git pull -q --rebase origin main && git push -q; then exit 0; fi
  git rebase --abort 2>/dev/null || true
done
exit 1'''
        ra = sh(a, "bash", "-c", old.replace("$T", "A"), check=False)
        rb = sh(b, "bash", "-c", old.replace("$T", "B"), check=False)
        t("the old form (pull --rebase) in the same case: A rc 0, B rc 1 (the 2026-12-25 red)", ra.returncode == 0 and rb.returncode == 1,
          (ra.returncode, rb.returncode, rb.stderr[-300:]))
    print("%d failed" % len(FAILS))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(run())
