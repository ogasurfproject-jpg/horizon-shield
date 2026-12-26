#!/usr/bin/env python3
"""Every test in this repository, run by one job that finds them itself.

A test that no job runs can be wrong for months without anyone seeing it. On 2026-12-26 this repository had about 380 test
files, 124 of them in no workflow, and eleven of those failed for everybody, though public pages tell a reader to run
some of them. So this tool keeps no list of what to run. It takes every tracked file whose name says it is a test, and
every tracked program that has a self test, runs each in its own folder, and fails if one fails. What it leaves out is a
short list with a reason for each (run_every.json beside this file), and a reason that no longer holds is a failure too.

    python3 -I -B tools/tests/run_every.py --setup      npm ci in the folders the list names (needs the network)
    python3 -I -B tools/tests/run_every.py              run them all (offline is enough; exit 0 only if all is well)
    python3 -I -B tools/tests/run_every.py --shard 2/4  the second of four parts (four jobs side by side)
    python3 -I -B tools/tests/run_every.py --only WORD  only those whose path holds WORD
    python3 -I -B tools/tests/run_every.py --list       what was found, and what the list says about each
    python3 -I -B tools/tests/run_every.py --selftest   this tool's own test, in a repository made for it

A name says "test" when test, selftest or itest stands in it between dots, dashes or underscores, or it begins with
run_all or run_tests; the endings are .py .mjs .cjs .js .sh. A program has a self test when its text holds "--selftest",
"--self-test", "selftest" or "self-test" in quotes; it is run with the first of these it holds. A Python file with test
functions and no main of its own is given to pytest; one in a folder tests beside a folder src can import what is in src;
a program inside a package (its folder has an __init__.py) is run as a module of it. A test is well when it ends with exit
code 0 inside its time limit and prints something: one that prints nothing has shown nothing. Tests of one folder never
run at the same time, because some of them change a file there and put it back. One that fails is run once more alone, and
a pass at the second try is reported as unsteady. The working tree has to be the same after the run as before it.

Each result is printed when that test ends, and once a minute what is still running, so a log that breaks off says where.
A test is stopped with every process it started, and is a failure, when it does not end in time, leaves a process behind
that keeps its output open, prints more than 64 MB, or is the largest when the memory of the machine runs out (Linux only:
on 2026-12-26 one test took about 1 GB a second, and three runners in a row were gone without a word).

run_every.json:
  npm_ci     folders with a package-lock.json that some tests need installed
  args       {path: {"args": [...], "why": ...}}: the arguments to run it with ({tmp} is a new empty folder)
  not_here   [{"path": a file or a folder ending in /, "missing": a file, "why": ...}]: needs a file that this repository
             does not hold. Wrong as soon as the file is here.
  package    [{"path": ..., "module": a Python module (or "program": a command), "why": ...}]: needs what somebody else
             made. Wrong as soon as the module can be imported, or the command found, here.
  elsewhere  [{"path": ..., "workflow": a file of .github/workflows, "why": ...}]: another workflow runs it. Wrong if that
             workflow does not hold its name (or the words in "as", when it runs the whole folder).
  covered    {path: by}: "by" runs it as part of its own test (each settle_v1_N runs the one before it). Wrong if "by" does
             not name it, or is not run here itself.
  live       [{"path": ..., "host": ..., "why": ...}]: talks to a running service, so it is run by hand. Wrong if the file
             no longer names that host.
  helper     {path: why}: named like a test, or holds the word, and does nothing alone
"""
import argparse, importlib.util, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
LIST = "run_every.json"
NAME = re.compile(r"(^|[._-])(self|i)?test([._-]|$)|^run_(all|tests)\b", re.I)
SELF = [re.compile(r"""["'](%s)["']""" % w) for w in ("--selftest", "--self-test", "selftest", "self-test")]
RUNNER = {".mjs": ["node"], ".cjs": ["node"], ".js": ["node"], ".sh": ["bash"], ".py": [sys.executable, "-B"]}
PYTEST = re.compile(r"^(?:async )?def test_|^class Test\w*[:(]|^import pytest|^from pytest", re.M)
MAIN = re.compile(r"__name__\s*==\s*['\"]__main__['\"]")
PRINTED = 64 * 1024 * 1024      # bytes: a test that prints more than this is stopped
AFTER = 10                      # seconds: how long the output of a test may stay open after the test ended
RUNNING, GUARD = {}, threading.Lock()   # {the process: [its test, when it began, why it was stopped]}
KINDS = ("npm_ci", "args", "not_here", "package", "elsewhere", "covered", "live", "helper")


def git(root, *a):
    return subprocess.run(["git", "-C", root, "-c", "core.quotepath=off"] + list(a), check=True, capture_output=True, text=True).stdout


def text(root, p):
    with open(os.path.join(root, p), encoding="utf-8", errors="replace") as f:
        return f.read()


def find(root):
    """{path: the arguments it is run with}"""
    out = {}
    for p in sorted(git(root, "ls-files").split("\n")):
        stem, ext = os.path.splitext(os.path.basename(p))
        if ext not in RUNNER or not os.path.isfile(os.path.join(root, p)):
            continue
        if NAME.search(stem):
            out[p] = []
            continue
        t = text(root, p)
        for r in SELF:
            m = r.search(t)
            if m:
                out[p] = [m.group(1)]
                break
    return out


def load(path):
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    extra = set(d) - set(KINDS)
    if extra:
        raise SystemExit("%s: unknown member %s" % (LIST, ", ".join(sorted(extra))))
    return {k: d.get(k, {} if k in ("args", "covered", "helper") else []) for k in KINDS}


def sort_out(root, found, lst):
    """(what to run, {path: why it is left out}, what is wrong with the list)"""
    left, wrong, tracked = {}, [], set(git(root, "ls-files").split("\n"))

    def leave(entry, why):
        hit = [t for t in found if t == entry or (entry.endswith("/") and t.startswith(entry))]
        if not hit:
            wrong.append("%s: no such test here any more" % entry)
        for t in hit:
            if t in left:
                wrong.append("%s: listed twice" % t)
            left[t] = why
        return hit

    for e in lst["not_here"]:
        leave(e["path"], "not here: %s (needs %s)" % (e["why"], e["missing"]))
        if e["missing"] in tracked:
            wrong.append("%s: %s is in the repository now, so it can run here" % (e["path"], e["missing"]))
    for e in lst["package"]:
        need = e.get("module") or e["program"]
        leave(e["path"], "package: %s (needs %s)" % (e["why"], need))
        if importlib.util.find_spec(need) if "module" in e else shutil.which(need):
            wrong.append("%s: %s is installed, so it can run here" % (e["path"], need))
    for e in lst["elsewhere"]:
        leave(e["path"], "elsewhere: %s (%s)" % (e["workflow"], e["why"]))
        w = os.path.join(".github", "workflows", e["workflow"])
        if (e.get("as") or os.path.basename(e["path"].rstrip("/"))) not in (text(root, w) if os.path.isfile(os.path.join(root, w)) else ""):
            wrong.append("%s: %s does not name it" % (e["path"], e["workflow"]))
    for e in lst["live"]:
        for t in leave(e["path"], "live: %s (%s)" % (e["host"], e["why"])):
            if e["host"] not in text(root, t):
                wrong.append("%s: it does not name %s any more" % (t, e["host"]))
    for t, by in lst["covered"].items():
        leave(t, "covered: by " + by)
        if by not in found or os.path.basename(t) not in text(root, by):
            wrong.append("%s: %s does not run it" % (t, by))
    for t, why in lst["helper"].items():
        leave(t, "helper: " + why)
    for t, by in lst["covered"].items():
        seen = {t}
        while by in lst["covered"] and by not in seen:
            seen.add(by)
            by = lst["covered"][by]
        if by in left:
            wrong.append("%s: nothing runs it here (%s is left out)" % (t, by))
    for t in lst["args"]:
        if t not in found:
            wrong.append("%s: no such test here any more" % t)
    for d in lst["npm_ci"]:
        if d + "/package-lock.json" not in tracked:
            wrong.append("npm_ci: %s has no package-lock.json" % d)
    return [t for t in found if t not in left], left, wrong


def command(root, t, args):
    """(the command, a folder that Python has to find modules in, or None)"""
    folder, name = os.path.split(os.path.join(root, t))
    stem, ext = os.path.splitext(name)
    cmd, path = list(RUNNER[ext]), None
    if ext == ".py":
        src = os.path.join(os.path.dirname(folder), "src")
        if os.path.basename(folder) == "tests" and os.path.isdir(src):
            path = src
        if args and os.path.isfile(os.path.join(folder, "__init__.py")):
            path, mod = folder, [stem]
            while os.path.isfile(os.path.join(path, "__init__.py")):
                path, one = os.path.split(path)
                mod.insert(0, one)
            return cmd + ["-m", ".".join(mod)] + args, path
        s = text(root, t)
        if not args and PYTEST.search(s) and not MAIN.search(s) and "unittest.main(" not in s:
            cmd += ["-m", "pytest", "-q", "-p", "no:cacheprovider", "--import-mode=importlib"]
    return cmd + [name] + args, path


def say(line):
    """One line at once, so that two threads never share one."""
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def family(pid):
    """{process: the bytes of memory it holds} for all that the test pid started and that still runs: its session, and the
    children of its children. Read from /proc; empty where there is none (macOS)."""
    up, session, held = {}, {}, {}
    for p in os.listdir("/proc") if os.path.isdir("/proc") else []:
        if p.isdigit():
            try:
                with open("/proc/%s/stat" % p) as f:
                    x = f.read().rsplit(")", 1)[1].split()
                with open("/proc/%s/statm" % p) as f:
                    m = int(f.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")
            except (OSError, IndexError, ValueError):       # it ended while it was read
                continue
            if x[0] != "Z":
                up[int(p)], session[int(p)], held[int(p)] = int(x[1]), int(x[3]), m
    out = {p for p in session if p == pid or session[p] == pid}
    while True:
        more = {p for p in up if up[p] in out} - out
        if not more:
            return {p: held[p] for p in out}
        out |= more


def stop(pid):
    for p in family(pid):
        try:
            os.kill(p, signal.SIGKILL)
        except OSError:
            pass
    try:
        os.killpg(pid, signal.SIGKILL)                       # its session began with it, so its group has its number
    except OSError:
        pass


def memory():
    """(bytes that are free for new work, bytes in all) of this machine, or None where /proc does not say."""
    try:
        with open(os.environ.get("RUN_EVERY_MEMINFO", "/proc/meminfo")) as f:
            m = dict(re.findall(r"^(\w+):\s+(\d+) kB", f.read(), re.M))
        return int(m["MemAvailable"]) * 1024, int(m["MemTotal"]) * 1024
    except (OSError, KeyError):
        return None


def watch(over, floor, every):
    """Until over is set: stop the largest test when less than floor bytes of memory are left (an eighth of a small
    machine), and say once in every `every` seconds what is still running."""
    began = told = time.time()
    going = None                                             # one that was stopped: its memory comes back in a moment
    while not over.wait(0.25):
        m, now = memory(), time.time()
        if going and family(going):
            continue
        low = m is not None and m[0] < min(floor, m[1] // 8) and not going
        going = None
        if not low and now - told < every:
            continue
        with GUARD:
            rows = [(sum(family(pid).values()), pid, e) for pid, e in RUNNING.items()]
            if low:
                rows = sorted((r for r in rows if not r[2][2]), key=lambda r: r[0], reverse=True)[:1]
                for size, pid, e in rows:
                    e[2] = "stopped: it held %d MB, and this machine had %d MB left of %d" % (size >> 20, m[0] >> 20, m[1] >> 20)
                    stop(pid)
                    going = pid
                continue
        told = now
        if rows:
            say("      at %d s still running: %s%s" % (
                now - began, ", ".join("%s (%d s%s)" % (e[0], now - e[1], ", %d MB" % (size >> 20) if size else "") for size, _, e in rows),
                "; %d of %d MB free" % (m[0] >> 20, m[1] >> 20) if m else ""))


def run_one(root, t, args, limit, home):
    tmp = tempfile.mkdtemp(prefix="run_every_")
    try:
        env = dict(os.environ, HOME=home, GIT_CONFIG_GLOBAL=os.path.join(home, ".gitconfig"), PYTHONDONTWRITEBYTECODE="1")
        cmd, path = command(root, t, [a.replace("{tmp}", tmp) for a in args])
        if path:
            env["PYTHONPATH"] = os.pathsep.join([path] + [p for p in (os.environ.get("PYTHONPATH"),) if p])
        t0, said, seen = time.time(), [], [0]
        p = subprocess.Popen(cmd, cwd=os.path.dirname(os.path.join(root, t)), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, env=env, start_new_session=True)
        entry = [t, t0, None]
        with GUARD:
            RUNNING[p.pid] = entry

        def listen():
            while True:
                b = p.stdout.read1(1 << 16)
                if not b:
                    return
                seen[0] += len(b)
                if seen[0] <= PRINTED:
                    said.append(b)
                elif not entry[2]:
                    entry[2] = "stopped: it printed more than %d MB" % (PRINTED >> 20)
                    stop(p.pid)
        ear = threading.Thread(target=listen, daemon=True)
        ear.start()
        try:
            code = p.wait(timeout=limit)
            ear.join(AFTER)
            if ear.is_alive() and not entry[2]:              # the test ended, and something it started holds its output open
                entry[2] = "it ended (exit %d) and left a process running" % code
        except subprocess.TimeoutExpired:
            entry[2] = entry[2] or "no end after %d s" % limit
        finally:
            if entry[2] or p.poll() is None:
                stop(p.pid)
            p.wait()
            ear.join(10)
            with GUARD:
                del RUNNING[p.pid]
        out, code = b"".join(said).decode("utf-8", "replace"), entry[2] or code
        if code == 0 and not out.strip():
            code = "exit 0, but it printed nothing"
        return code, out, time.time() - t0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def side_by_side(todo, go, jobs, tell=lambda r: None):
    """go(t) for every t, at most jobs at a time and never two of one folder; the answers in the order of todo. tell(r) is
    called with each answer when it is there."""
    res, waiting, busy, turn = {}, list(todo), set(), threading.Condition()

    def worker():
        while True:
            with turn:
                while True:
                    t = next((x for x in waiting if os.path.dirname(x) not in busy), None)
                    if t is not None or not waiting:
                        break
                    turn.wait()
                if t is None:
                    return
                waiting.remove(t)
                busy.add(os.path.dirname(t))
            try:
                r = go(t)
            except Exception as e:                                   # a fault of this tool, not a reason to wait forever
                r = (t, "could not be run", "%s: %s" % (type(e).__name__, e), 0.0)
            with turn:
                res[t] = r
                tell(r)
                busy.discard(os.path.dirname(t))
                turn.notify_all()
    hands = [threading.Thread(target=worker, daemon=True) for _ in range(max(1, jobs))]
    for h in hands:
        h.start()
    try:
        for h in hands:
            h.join()
    except BaseException:                                            # stopped from outside: begin no other test
        with turn:
            waiting.clear()
        raise
    return [res[t] for t in todo]


def main(argv=None, root=ROOT, listfile=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--setup", action="store_true")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--shard", default="1/1", metavar="I/N")
    ap.add_argument("--jobs", type=int, default=max(2, os.cpu_count() or 2))
    ap.add_argument("--limit", type=int, default=1800, help="seconds for one test (the longest takes about 13 minutes on a GitHub runner)")
    ap.add_argument("--floor", type=int, default=700, help="MB of memory that have to stay free; below it the largest test is stopped (Linux)")
    ap.add_argument("--tell", type=int, default=60, help="say once in so many seconds what is still running")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest()
    if not re.fullmatch(r"[1-9]\d*/[1-9]\d*", a.shard) or int(a.shard.split("/")[0]) > int(a.shard.split("/")[1]):
        raise SystemExit("--shard I/N, with I from 1 to N")
    part, parts = (int(x) for x in a.shard.split("/"))
    lst = load(listfile or os.path.join(HERE, LIST))
    found = find(root)
    for t, e in lst["args"].items():
        if t in found:
            found[t] = list(e["args"])
    todo, left, wrong = sort_out(root, found, lst)
    if a.setup:
        for d in lst["npm_ci"]:
            for n in (1, 2, 3):                                       # a registry that did not answer once is no finding
                print("npm ci in %s%s" % (d, "" if n == 1 else ", try %d" % n), flush=True)
                if subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=os.path.join(root, d),
                                  stdout=subprocess.DEVNULL).returncode == 0:
                    break
                time.sleep(0 if n == 3 else float(os.environ.get("RUN_EVERY_PAUSE", "20")))
            else:
                print("npm ci in %s failed three times" % d)
                return 1
        return 0
    if a.list:
        for t in found:
            print("%-9s %s%s" % ("left out" if t in left else "run", " ".join([t] + found[t]), "  <- " + left[t] if t in left else ""))
    for w in wrong:
        print("LIST  " + w)
    if a.list:
        print("%d found, %d to run, %d left out, %d wrong in the list" % (len(found), len(todo), len(left), len(wrong)))
        return 1 if wrong else 0
    todo = [t for t in todo if a.only in t][part - 1::parts]
    before = git(root, "status", "--porcelain")
    home = tempfile.mkdtemp(prefix="run_every_home_")
    with open(os.path.join(home, ".gitconfig"), "w", encoding="utf-8") as f:
        f.write("[user]\n\tname = every test\n\temail = every-test@example.invalid\n[init]\n\tdefaultBranch = main\n")
    bad, unsteady, t0 = [], [], time.time()

    def go(t):
        return (t,) + run_one(root, t, found[t], a.limit, home)

    def why(code):
        return code if isinstance(code, str) else "exit %d" % code

    def tell(r):
        t, code, _out, sec = r
        say("%s  %s  (%.1f s%s)" % ("ok  " if code == 0 else "again", " ".join([t] + found[t]), sec, "" if code == 0 else ", " + why(code)))
    over = threading.Event()
    eye = threading.Thread(target=watch, args=(over, a.floor << 20, a.tell), daemon=True)
    eye.start()
    try:
        for t, code, out, sec in side_by_side(todo, go, a.jobs, tell):
            if code == 0:
                continue
            name = " ".join([t] + found[t])
            _t, code2, out2, sec2 = go(t)                          # once more, alone
            if code2 == 0:
                unsteady.append(t)
                say("ok, at the second try  %s  (first: %s)" % (name, why(code)))
                continue
            bad.append(t)
            say("\n".join(["FAIL  %s  (%s)" % (name, why(code2))] + ["      | " + l[:400] for l in out2.strip().split("\n")[-25:]]))
    finally:
        over.set()
        eye.join()
        with GUARD:
            for pid in list(RUNNING):                              # this run is being stopped: take its tests along
                stop(pid)
        shutil.rmtree(home, ignore_errors=True)
    after = git(root, "status", "--porcelain")
    if after != before:
        bad.append("(the working tree)")
        print("FAIL  a test left the working tree changed:\n" + after)
    if not todo:
        bad.append("(nothing)")
        print("FAIL  no test to run")
    print("RUN_EVERY %s: part %s, %d run, %d failed, %d unsteady, %d left out for a reason, %d wrong in the list, %d s"
          % ("NG" if bad or wrong else "OK", a.shard, len(todo), len(bad), len(unsteady), len(left), len(wrong), time.time() - t0))
    return 1 if bad or wrong else 0


def selftest():
    import contextlib, io
    n = ng = 0

    def ok(what, c, detail=""):
        nonlocal n, ng
        n += 1
        ng += not c
        print(("ok   " if c else "NG   ") + what + ("" if c else "  " + str(detail)[-600:]))

    top = tempfile.mkdtemp(prefix="run_every_selftest_")
    try:
        root = os.path.join(top, "repo")
        env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)

        def put(p, s):
            q = os.path.join(root, p)
            os.makedirs(os.path.dirname(q), exist_ok=True)
            with open(q, "w", encoding="utf-8") as f:
                f.write(s)

        def drop(p):
            os.remove(os.path.join(root, p))

        def run(lst, *argv, add=True):
            put(LIST, json.dumps(lst))
            if add:
                subprocess.run(["git", "-C", root, "add", "-A"], check=True, env=env)
            b = io.StringIO()
            with contextlib.redirect_stdout(b):
                try:
                    c = main(["--jobs", "2", "--limit", "20"] + list(argv), root=root, listfile=os.path.join(root, LIST))
                except SystemExit as e:
                    c = "stop: %s" % e
            return c, b.getvalue()

        os.makedirs(root)
        subprocess.run(["git", "init", "-q", root], check=True, env=env)
        put("a/one_test.py", "import os\nprint('fine', os.path.basename(os.getcwd()))\n")
        put("a/two.test.mjs", "console.log('fine')\n")
        put("a/test_three.py", "def test_x():\n    assert 1 + 1 == 2\n")
        put("a/four.test.sh", "echo fine\n")
        put("a/latest.py", "raise SystemExit(1)\n")
        put("a/attestation.mjs", "process.exit(1)\n")
        put("a/testkit.mjs", "process.exit(1)\n")
        put("a/trace_tests_batch.py", "raise SystemExit(1)\n")
        put("a/test.txt", "not a program\n")
        c, o = run({})
        ok("four tests in four ways, found by name; latest, attestation, testkit, trace_tests and a text file are not tests",
           c == 0 and "RUN_EVERY OK: part 1/1, 4 run, 0 failed" in o, o)
        c, o = run({}, "--only", "one_test")
        ok("a test runs in its own folder", c == 0 and "1 run" in o, o)
        put("p/prog.py", "import sys\nif '--selftest' in sys.argv: print('self test fine')\nelse: raise SystemExit(9)\n")
        put("p/sub.mjs", "if (process.argv[2] !== 'selftest') process.exit(9); console.log('fine')\n")
        put("p/plain.py", '"""Run its --selftest first."""\nraise SystemExit(1)\n')
        c, o = run({})
        ok("a program with a self test is run with it; one that only speaks of a self test is not run",
           c == 0 and "ok    p/prog.py --selftest" in o and "ok    p/sub.mjs selftest" in o and "plain.py" not in o and "6 run" in o, o)
        c1, o1 = run({}, "--shard", "1/2")
        c2, o2 = run({}, "--shard", "2/2")
        ok("two parts run everything once", c1 == c2 == 0 and "3 run" in o1 and "3 run" in o2
           and len({l.split()[1] for l in (o1 + o2).split("\n") if l.startswith("ok ")}) == 6, o1 + o2)
        ok("a part that does not exist stops the run", str(run({}, "--shard", "3/2")[0]).startswith("stop: --shard"))
        put("p/prog.py", "import sys\nprint('self test: 1 failed')\nif '--selftest' in sys.argv: raise SystemExit(1)\n")
        c, o = run({})
        ok("a self test that fails is a failure", c == 1 and "FAIL  p/prog.py --selftest  (exit 1)" in o, o)
        drop("p/prog.py"); drop("p/sub.mjs"); drop("p/plain.py")
        put("lib/src/pkg/__init__.py", "x = 1\n")
        put("lib/src/pkg/inner.py", "import sys\nfrom . import x\nif '--selftest' in sys.argv: print('fine', x)\n")
        put("lib/tests/test_pkg.py", "from pkg import x\ndef test_x():\n    assert x == 1\n")
        c, o = run({}, "--only", "lib/")
        ok("a test in tests/ finds the package in src/ beside it; a program inside a package is run as a module of it", c == 0 and "2 run" in o, o)
        drop("lib/src/pkg/__init__.py"); drop("lib/src/pkg/inner.py"); drop("lib/tests/test_pkg.py")
        put("a/test_three.py", "def test_x():\n    assert 1 + 1 == 3\n")
        c, o = run({})
        ok("a test function that fails is seen, though the file alone would end with 0", c == 1 and "FAIL  a/test_three.py" in o and "assert" in o, o)
        put("a/test_three.py", "print('fine')\n")
        put("b/run_all.mjs", "console.log('one line of the reason'); process.exit(3)\n")
        c, o = run({})
        ok("a failing test: exit 1, its name, its exit code and what it said", c == 1 and "FAIL  b/run_all.mjs  (exit 3)" in o and "| one line of the reason" in o and "1 failed" in o, o)
        put("b/run_all.mjs", "process.exit(0)\n")
        c, o = run({})
        ok("exit 0 without a word is a failure", c == 1 and "printed nothing" in o, o)
        c, o = run({"helper": {"b/run_all.mjs": "used by one_test"}})
        ok("a helper on the list is left out", c == 0 and "1 left out" in o, o)
        put("b/run_all.mjs", "setTimeout(() => {}, 60000); console.log('waiting')\n")
        c, o = run({}, "--limit", "2")
        ok("a test without an end is stopped and is a failure", c == 1 and "no end after 2 s" in o, o)
        put("b/run_all.mjs", "import fs from 'node:fs'; const f = process.env.HOME + '/seen'; if (!fs.existsSync(f)) { fs.writeFileSync(f, '1'); process.exit(1); } console.log('fine now')\n")
        c, o = run({})
        ok("a pass at the second try is told, and is not a failure", c == 0 and "ok, at the second try  b/run_all.mjs" in o and "1 unsteady" in o, o)
        put("b/run_all.mjs", "import fs from 'node:fs'; fs.writeFileSync('left_behind.txt', 'x'); console.log('fine')\n")
        c, o = run({})
        ok("a test that leaves a file behind is a failure", c == 1 and "left the working tree changed" in o and "left_behind.txt" in o, o)
        drop("b/left_behind.txt")
        put("b/run_all.mjs", "import '../secret/mod.mjs'; console.log('fine')\n")
        away = {"not_here": [{"path": "b/", "missing": "secret/mod.mjs", "why": "its source is kept elsewhere"}]}
        c, o = run(away)
        ok("a test whose source is not in the repository is left out with its reason", c == 0 and "1 left out" in o, o)
        put("secret/mod.mjs", "export const x = 1;\n")
        c, o = run(away)
        ok("the same entry once the file is there: the list is wrong, exit 1", c == 1 and "LIST  b/: secret/mod.mjs is in the repository now" in o, o)
        c, o = run({"package": [{"path": "b/run_all.mjs", "module": "no_such_module_here", "why": "x"}]})
        ok("a test that needs a package that is not installed is left out", c == 0 and "1 left out" in o, o)
        c, o = run({"package": [{"path": "b/run_all.mjs", "module": "json", "why": "x"}]})
        ok("the same entry when the module can be imported: exit 1", c == 1 and "json is installed" in o, o)
        c, o = run({"package": [{"path": "b/run_all.mjs", "program": "no-such-command-here", "why": "x"}]})
        ok("a test that needs a command that is not installed is left out", c == 0 and "1 left out" in o, o)
        c, o = run({"package": [{"path": "b/run_all.mjs", "program": "git", "why": "x"}]})
        ok("the same entry when the command is there: exit 1", c == 1 and "git is installed" in o, o)
        put("b/run_all.mjs", "await fetch('https://live.example.invalid/')\n")
        c, o = run({"live": [{"path": "b/run_all.mjs", "host": "live.example.invalid", "why": "by hand"}]})
        ok("a test of a running service is left out", c == 0 and "1 left out" in o, o)
        c, o = run({"live": [{"path": "b/run_all.mjs", "host": "other.example.invalid", "why": "by hand"}]})
        ok("the same entry when the file does not name that host: exit 1", c == 1 and "does not name other.example.invalid" in o, o)
        put("b/run_all.mjs", "console.log('fine')\n")
        put("s/v2.py", "import sys, subprocess, os\nif '--selftest' in sys.argv: subprocess.run([sys.executable, 'v1.py', '--selftest'], check=True); print('fine')\n")
        put("s/v1.py", "import sys\nif '--selftest' in sys.argv: print('fine')\n")
        c, o = run({"covered": {"s/v1.py": "s/v2.py"}})
        ok("a self test that a later version runs is not run twice", c == 0 and "1 left out" in o and "ok    s/v2.py --selftest" in o and "s/v1.py" not in o, o)
        c, o = run({"covered": {"s/v2.py": "s/v1.py"}})
        ok("covered by one that does not name it: exit 1", c == 1 and "s/v2.py: s/v1.py does not run it" in o, o)
        c, o = run({"covered": {"s/v1.py": "s/v2.py"}, "helper": {"s/v2.py": "x"}})
        ok("covered by one that is left out itself: exit 1", c == 1 and "nothing runs it here (s/v2.py is left out)" in o, o)
        put("s/v1.py", "import sys\nif '--selftest' in sys.argv: print('fine', 'v2.py')\n")
        c, o = run({"covered": {"s/v1.py": "s/v2.py", "s/v2.py": "s/v1.py"}})
        ok("two that cover each other: exit 1", c == 1 and "nothing runs it here" in o, o)
        drop("s/v1.py"); drop("s/v2.py")
        c, o = run({"helper": {"b/gone_test.mjs": "x"}})
        ok("an entry for a test that is gone: exit 1", c == 1 and "b/gone_test.mjs: no such test here any more" in o, o)
        put(".github/workflows/w.yml", "jobs:\n  x:\n    run: node b/run_all.mjs\n")
        c, o = run({"elsewhere": [{"path": "b/run_all.mjs", "workflow": "w.yml", "why": "long"}]})
        ok("left to a workflow that names it", c == 0 and "1 left out" in o, o)
        c, o = run({"elsewhere": [{"path": "b/run_all.mjs", "workflow": "w.yml", "as": "node b/", "why": "long"}]})
        ok("left to a workflow that runs its folder, by the words given", c == 0 and "1 left out" in o, o)
        c, o = run({"elsewhere": [{"path": "b/run_all.mjs", "workflow": "w.yml", "as": "node c/", "why": "long"}]})
        ok("left to a workflow without those words: exit 1", c == 1 and "w.yml does not name it" in o, o)
        put(".github/workflows/w.yml", "jobs: {}\n")
        c, o = run({"elsewhere": [{"path": "b/run_all.mjs", "workflow": "w.yml", "why": "long"}]})
        ok("left to a workflow that does not name it: exit 1", c == 1 and "w.yml does not name it" in o, o)
        c, o = run({"elsewhere": [{"path": "b/run_all.mjs", "workflow": "none.yml", "why": "long"}]})
        ok("left to a workflow that does not exist: exit 1", c == 1 and "none.yml does not name it" in o, o)
        put("c/needs_test.py", "import sys, os\nassert os.path.isdir(sys.argv[1]) and sys.argv[2] == 'x'\nprint('fine')\n")
        ok("a test without the argument it needs fails", run({})[0] == 1)
        with_args = {"args": {"c/needs_test.py": {"args": ["{tmp}", "x"], "why": "a folder to work in"}}}
        c, o = run(with_args)
        ok("with the argument from the list it passes", c == 0, o)
        c, o = run({"arg": {}})
        ok("a member the list does not have stops the run", str(c).startswith("stop: run_every.json: unknown member arg"), c)
        c, o = run({"npm_ci": ["c"]})
        ok("npm_ci on a folder without a lock file: exit 1", c == 1 and "c has no package-lock.json" in o, o)
        fake = os.path.join(top, "bin")
        os.makedirs(fake)
        with open(os.path.join(fake, "npm"), "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\nn=$(cat tries 2>/dev/null || echo 0); echo $((n+1)) > tries; [ $((n+1)) -ge $(cat works_at) ]\n")
        os.chmod(os.path.join(fake, "npm"), 0o755)
        was = {k: os.environ.get(k) for k in ("PATH", "RUN_EVERY_PAUSE")}
        os.environ.update(PATH=fake + os.pathsep + was["PATH"], RUN_EVERY_PAUSE="0")
        try:
            put("h/package-lock.json", "{}\n"); put("h/works_at", "3\n")
            c, o = run({"npm_ci": ["h"]}, "--setup")
            ok("npm ci that fails twice is tried a third time", c == 0 and "npm ci in h, try 3" in o, o)
            drop("h/tries"); put("h/works_at", "9\n")
            c, o = run({"npm_ci": ["h"]}, "--setup")
            ok("and three failures are a failure", c == 1 and "npm ci in h failed three times" in o, o)
        finally:
            os.environ.update({k: v for k, v in was.items() if v is not None})
            if was["RUN_EVERY_PAUSE"] is None:
                del os.environ["RUN_EVERY_PAUSE"]
        drop("h/package-lock.json"); drop("h/works_at"); drop("h/tries")
        c, o = run({"helper": {"c/needs_test.py": "x"}}, "--list")
        ok("--list runs nothing and says what is left out", c == 0 and "left out  c/needs_test.py  <- helper: x" in o and "RUN_EVERY" not in o, o)
        c, o = run(with_args, "--only", "nothing like this")
        ok("nothing to run is a failure", c == 1 and "no test to run" in o, o)
        # two of one folder would find each other's file; two of two folders wait for each other's
        alone = "import os, sys, time\nif os.path.exists('mine'): sys.exit('not alone')\nopen('mine', 'w').close(); time.sleep(0.4); os.remove('mine')\nprint('fine')\n"
        put("e/first_test.py", alone); put("e/second_test.py", alone); put("e/third_test.py", alone)
        c, o = run({}, "--only", "e/", "--jobs", "3")
        ok("tests of one folder never run at the same time", c == 0 and "3 run, 0 failed, 0 unsteady" in o, o)
        meet = ("import os, sys, time\nh = os.environ['HOME']\nopen(h + '/%s', 'w').close()\nfor _ in range(100):\n"
                "    if os.path.exists(h + '/%s'): print('fine'); sys.exit(0)\n    time.sleep(0.1)\nsys.exit('nobody came')\n")
        put("f/meet_test.py", meet % ("f", "g")); put("g/meet_test.py", meet % ("g", "f"))
        c, o = run({}, "--only", "meet_test", "--jobs", "2")
        ok("tests of two folders do", c == 0 and "2 run, 0 failed, 0 unsteady" in o, o)
        for x in ("e/first_test.py", "e/second_test.py", "e/third_test.py", "f/meet_test.py", "g/meet_test.py"):
            drop(x)
        # what a log says when the machine is taken away, and what takes a machine away
        put("m/live_slow_test.py", "import time\ntime.sleep(3)\nprint('fine')\n"); put("n/live_quick_test.py", "print('fine')\n")
        c, o = run({}, "--only", "live_", "--jobs", "2", "--tell", "1")
        ok("a result is printed when its test ends, the quick one first though its name comes later",
           c == 0 and -1 < o.find("ok    n/live_quick_test.py") < o.find("ok    m/live_slow_test.py"), o)
        ok("what is still running is said", re.search(r"at \d+ s still running: m/live_slow_test\.py \(\d+ s", o), o)
        drop("m/live_slow_test.py"); drop("n/live_quick_test.py")
        child = "import subprocess, sys, time\nsubprocess.Popen([sys.executable, '-c', %r])\nprint('fine', flush=True)\n%s\n"
        late = "import os, time; time.sleep(4); open(os.environ['LATE'], 'w').close()"
        keep = globals()["PRINTED"], globals()["AFTER"]
        try:
            globals()["AFTER"] = 1
            os.environ["LATE"] = os.path.join(top, "late")
            put("m/leaves_test.py", child % (late, ""))
            c, o = run({}, "--only", "leaves_test")
            ok("a test that ends and leaves a process behind with its output open is a failure", c == 1 and "FAIL  m/leaves_test.py  (it ended (exit 0) and left a process running)" in o, o)
            put("m/leaves_test.py", child % (late, "time.sleep(60)"))
            c, o = run({}, "--only", "leaves_test", "--limit", "1")
            time.sleep(4)
            ok("a test is stopped with what it started: nothing of it is there afterwards", c == 1 and "no end after 1 s" in o and not os.path.exists(os.environ["LATE"]), o)
            globals()["PRINTED"] = 1 << 20
            put("m/leaves_test.py", "while True:\n    print('x' * 1000)\n")
            c, o = run({}, "--only", "leaves_test")
            ok("a test that prints without end is stopped", c == 1 and "(stopped: it printed more than 1 MB)" in o, o)
            put("m/leaves_test.py", "import time\nprint('fine', flush=True)\ntime.sleep(60)\n")
            with open(os.path.join(top, "meminfo"), "w", encoding="utf-8") as f:
                f.write("MemTotal:       16000000 kB\nMemFree:          100000 kB\nMemAvailable:     300000 kB\n")
            os.environ["RUN_EVERY_MEMINFO"] = os.path.join(top, "meminfo")
            c, o = run({}, "--only", "leaves_test")
            ok("when the memory runs out the test is stopped and named, not the machine", c == 1 and re.search(r"FAIL  m/leaves_test\.py  \(stopped: it held \d+ MB, and this machine had 292 MB left of 15625\)", o), o)
        finally:
            globals()["PRINTED"], globals()["AFTER"] = keep
            os.environ.pop("LATE", None); os.environ.pop("RUN_EVERY_MEMINFO", None)
        drop("m/leaves_test.py")
        put("d/untracked_test.py", "raise SystemExit(1)\n")
        c, o = run(with_args, add=False)
        ok("a file git does not track is not run", c == 0 and "untracked_test" not in o, o)
    finally:
        shutil.rmtree(top, ignore_errors=True)
    print("%d of %d" % (n - ng, n))
    print("SELF-TEST PASSED" if not ng else "SELF-TEST FAILED")
    return 1 if ng else 0


if __name__ == "__main__":
    sys.exit(main())
