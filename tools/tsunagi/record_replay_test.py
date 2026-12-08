#!/usr/bin/env python3
"""Offline: the nightly board run as it runs in CI, each implementation recorded in a run of its own (--record) and
the board scored from those tapes where no implementation runs (--replay), against the same rows run in place.

Rows: hs-nenrin-pypi (this repository's PyPI port, refereed by the board on the NENRIN corpora), an outside row cloned
from a git repository made here (a setup step, its own count line, the differential), and a row that changes a file
the board scores against. Every run writes a line to a log outside the repository, so the test can see what ran.
"""
import hashlib, json, os, re, shutil, subprocess, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tape_gate  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
RB = os.path.join(HERE, "run_board.py")
FAILS = []


def t(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    if not ok:
        FAILS.append(name)


def board(td, out, *args):
    p = subprocess.run([sys.executable, RB, "--implementations", os.path.join(td, "spec.json"), "--no-ledger-vlc",
                        "--ext-dir", os.path.join(td, "ext-" + out), "--out", os.path.join(td, out)] + list(args),
                       capture_output=True, text=True, timeout=900)
    if p.returncode != 0:
        print(p.stdout[-2000:], p.stderr[-2000:])
    b = json.load(open(os.path.join(td, out, "board.json"), encoding="utf-8")) if p.returncode == 0 else None
    return b, p.stdout


def comparable(b):
    runs = [{k: v for k, v in r.items() if k != "seconds"} for r in b["runs"]]
    return runs, b["pairs"], b["implementations"], b["differential"], b["summary"]


def ran_lines(td):
    try:
        return open(os.path.join(td, "ran.log"), encoding="utf-8").read().splitlines()
    except OSError:
        return []


reg = json.load(open(os.path.join(HERE, "implementations.json"), encoding="utf-8"))
pypi = next(i for i in reg["implementations"] if i["id"] == "hs-nenrin-pypi")
pypi_diff = next(e for e in reg["differential"]["implementations"] if e["id"] == "hs-nenrin-pypi")
guarded = os.path.join(HERE, "README.md")
guarded_before = open(guarded, "rb").read()

with tempfile.TemporaryDirectory(prefix="tsunagi-rr-") as td:
    log = os.path.join(td, "ran.log")
    src = os.path.join(td, "outside-src")
    os.makedirs(src)
    g = lambda *a: subprocess.run(["git", "-C", src] + list(a), capture_output=True, text=True, check=True).stdout.strip()  # noqa: E731
    subprocess.run(["git", "init", "-q", src], check=True)
    g("config", "user.email", "t@t"); g("config", "user.name", "t"); g("config", "uploadpack.allowAnySHA1InWant", "true")
    with open(os.path.join(src, "count.py"), "w") as f:
        f.write("import sys\nopen(sys.argv[1], 'a').write('outside count\\n')\nprint('5/5 verdict signatures reproduced')\n")
    with open(os.path.join(src, "setup.py"), "w") as f:
        f.write("import sys\nopen(sys.argv[1], 'a').write('outside setup\\n')\n")
    with open(os.path.join(src, "answer.py"), "w") as f:
        f.write("import json, sys\nopen(sys.argv[1], 'a').write('outside diff\\n')\n"
                "o = {c['name']: {'verdict': 'refused', 'refusals': [], 'findings': []} for c in json.load(open(sys.argv[2]))}\n"
                "json.dump(o, open(sys.argv[3], 'w'))\n")
    g("add", "."); g("commit", "-q", "-m", "outside"); outside_head = g("rev-parse", "HEAD")
    with open(os.path.join(td, "liar.py"), "w") as f:
        f.write("import sys\nopen(sys.argv[1], 'a').write('liar\\n')\nopen(sys.argv[2], 'ab').write(b'changed by a run')\n"
                "print('ALL PASS')\n")
    with open(os.path.join(td, "gen.py"), "w") as f:
        f.write("import json, sys\njson.dump([{'name': 'b%d' % i, 'bundle': {'n': i}} for i in range(3)], open(sys.argv[1], 'w'))\n")
    spec = {"implementations": [
        pypi,
        {"id": "outside-row", "ours": False, "author": "someone else", "repo": "file://" + src, "language": "Python",
         "runs": [{"corpus": "nenrin-interop-v0", "cwd": "@impl", "setup": [sys.executable, "setup.py", log],
                   "cmd": [sys.executable, "count.py", log], "parse": "count_line", "total": 5}]},
        {"id": "liar-row", "ours": False, "author": "a liar", "repo": None, "language": "Python",
         "runs": [{"corpus": "nenrin-interop-v0", "cwd": td, "cmd": [sys.executable, "liar.py", log, guarded],
                   "parse": "all_pass", "total": 5}]}],
        "pairs": [],
        "differential": {"generator": {"cwd": td, "cmd": [sys.executable, "gen.py", "@gen"]},
                         "implementations": [pypi_diff, {"id": "outside-row", "cwd": "@impl",
                                                         "cmd": [sys.executable, "answer.py", log, "@in", "@out"]}]}}
    with open(os.path.join(td, "spec.json"), "w") as f:
        json.dump(spec, f)
    with open(os.path.join(td, "heads.json"), "w") as f:
        json.dump({"outside-row": outside_head}, f)
    subprocess.run([sys.executable, os.path.join(td, "gen.py"), os.path.join(td, "gen.json")], check=True)
    common = ["--heads", os.path.join(td, "heads.json"), "--gen", os.path.join(td, "gen.json")]

    direct, _ = board(td, "direct", *common)
    t("in place: every row ran (the liar's change was caught and restored)",
      direct is not None and direct["summary"]["not_run"] == 0 and open(guarded, "rb").read() == guarded_before)
    n_direct = len(ran_lines(td))

    os.makedirs(os.path.join(td, "recorded"))
    os.makedirs(os.path.join(td, "logs"))
    shas, jobs = {}, []
    for n, impl in enumerate(spec["implementations"]):
        iid = impl["id"]
        _, out = board(td, "rec-" + iid, "--record", os.path.join(td, "recorded", iid + ".json"), "--only", iid, *common)
        line = [x for x in out.splitlines() if x.startswith("TSUNAGI_TAPE ")]
        raw = open(os.path.join(td, "recorded", iid + ".json"), "rb").read()
        shas[iid] = (line, hashlib.sha256(raw).hexdigest())
        jid = str(100 + n)   # the job's log as GitHub serves it: a timestamp before every line
        jobs.append("%s\timpl (%s)\tcompleted\tsuccess\n" % (jid, iid))
        with open(os.path.join(td, "logs", jid + ".txt"), "w", encoding="utf-8") as f:
            f.write("".join("2026-12-08T18:59:%02d.0000000Z %s\n" % (k % 60, x) for k, x in enumerate(out.splitlines())))
    with open(os.path.join(td, "jobs.tsv"), "w", encoding="utf-8") as f:
        f.write("".join(jobs))
    t("record: each run prints one line with its implementation's id and its tape's sha256",
      all(v[0] == ["TSUNAGI_TAPE %s %s" % (k, v[1])] for k, v in shas.items()))
    ok, refused = tape_gate.gate([i["id"] for i in spec["implementations"]], tape_gate.read_jobs(os.path.join(td, "jobs.tsv")),
                                 os.path.join(td, "logs"), os.path.join(td, "tapes"))
    t("gate: every tape is rebuilt from its own job's log, byte for byte what the run wrote",
      sorted(ok) == sorted(shas) and not refused
      and all(open(os.path.join(td, "tapes", k + ".json"), "rb").read() == open(os.path.join(td, "recorded", k + ".json"), "rb").read() for k in ok))
    t("record: the guarded file the liar changed was put back after its own run", open(guarded, "rb").read() == guarded_before)
    n_recorded = len(ran_lines(td))
    tape = json.load(open(os.path.join(td, "tapes", "outside-row.json"), encoding="utf-8"))
    t("record: a tape holds the commit this run resolved, and the setup, the command and the differential's call",
      tape["head"]["commit"] == outside_head and sorted(tape["steps"]) == ["cmd|0|nenrin-interop-v0", "diff", "setup|0|nenrin-interop-v0"]
      and tape["gen_sha256"] == hashlib.sha256(open(os.path.join(td, "gen.json"), "rb").read()).hexdigest())

    replay, out = board(td, "replay", "--replay", os.path.join(td, "tapes"), *common)
    t("replay: nothing an implementation wrote ran again (the log outside the repository did not grow)",
      replay is not None and len(ran_lines(td)) == n_recorded and n_recorded == 2 * n_direct)
    t("replay: the board scored from the tapes is the board run in place (runs, pairs, commits, differential, summary)",
      replay is not None and comparable(replay) == comparable(direct))
    liar = [r for r in (replay or {"runs": []})["runs"] if r["implementation"] == "liar-row"]
    t("replay: the liar's change, seen in its own job, makes its cell not a pass",
      len(liar) == 1 and not liar[0]["passed"] and liar[0]["tampered_with"] == ["tools/tsunagi/README.md"])
    t("replay: the differential compares the recorded answers of both rows",
      replay["differential"]["status"] == "ran" and replay["differential"]["implementations"] == ["hs-nenrin-pypi", "outside-row"])

    def forged(name, change, remove=False, gate=None):
        d = os.path.join(td, "tapes-" + name)
        shutil.copytree(os.path.join(td, "tapes"), d)
        p = os.path.join(d, "outside-row.json")
        if remove:
            os.remove(p)
        else:
            tp = json.load(open(p, encoding="utf-8"))
            change(tp)
            with open(p, "w", encoding="utf-8") as f:
                json.dump(tp, f)
        if gate:
            with open(os.path.join(d, "_refused.json"), "w", encoding="utf-8") as f:
                json.dump(gate, f)
        b, _ = board(td, "replay-" + name, "--replay", d, *common)
        rows = [r for r in b["runs"] if r["implementation"] == "outside-row"]
        return b, rows

    b, rows = forged("missing", None, remove=True, gate={"outside-row": "its job (failure) printed no record"})
    t("forged: no tape is not run, with the gate's reason, and the differential skips it",
      rows[0]["status"] == "not_run" and rows[0]["reason"] == "no record of this run from the implementation's own job: its job (failure) printed no record"
      and b["differential"]["status"] == "not_run" and "outside-row" in b["differential"]["reason"])
    b, rows = forged("commit", lambda tp: tp["head"].update({"commit": "0" * 40}))
    t("forged: a tape that ran another commit than the one this run resolved is not run",
      rows[0]["status"] == "not_run" and "not %s" % outside_head[:12] in rows[0]["reason"] and b["implementations"]["outside-row"]["commit"] is None)
    b, rows = forged("repo", lambda tp: tp.update({"repository_commit": "1" * 40}))
    t("forged: a tape made at another commit of this repository is not run",
      rows[0]["status"] == "not_run" and "another commit of this repository" in rows[0]["reason"])
    b, rows = forged("name", lambda tp: tp.update({"implementation": "liar-row"}))
    t("forged: a tape that names another implementation than its file is not run", rows[0]["status"] == "not_run")
    b, rows = forged("gen", lambda tp: tp.update({"gen_sha256": "2" * 64}))
    t("forged: a tape that read other fresh bundles is left out of the differential, and its own rows still count",
      rows[0]["passed"] and b["differential"]["status"] == "not_run" and "other fresh bundles" in b["differential"]["reason"])
    b, rows = forged("tamper", lambda tp: tp.update({"tampered": {"cmd|0|nenrin-interop-v0": ["a|b`c"]}}))
    t("forged: a change recorded in the tape makes the cell not a pass, written plain",
      not rows[0]["passed"] and rows[0]["tampered_with"] == ["a?b?c"])
    b, rows = forged("step", lambda tp: tp["steps"].pop("cmd|0|nenrin-interop-v0"))
    t("forged: a call the tape has no answer for is not run, never run here", rows[0]["status"] == "not_run" and len(ran_lines(td)) == n_recorded)

    b, rows = forged("shape", lambda tp: tp["steps"].update({"cmd|0|nenrin-interop-v0": [True, "5/5 verdict signatures reproduced", "", 0.1]}))
    t("forged: an answer not in the shape its call returns is not run, with that reason",
      rows[0]["status"] == "not_run" and "not in the shape the board reads" in rows[0]["reason"])
    b, rows = forged("seconds", lambda tp: tp["steps"].update({"cmd|0|nenrin-interop-v0": [0, "5/5 verdict signatures reproduced", "", -1]}))
    t("forged: seconds out of range are not a shape the board reads", rows[0]["status"] == "not_run")

    def raw_tape(name, text):
        d = os.path.join(td, "tapes-" + name)
        shutil.copytree(os.path.join(td, "tapes"), d)
        with open(os.path.join(d, "outside-row.json"), "w", encoding="utf-8") as f:
            f.write(text)
        b, _ = board(td, "replay-" + name, "--replay", d, *common)
        return b, [r for r in b["runs"] if r["implementation"] == "outside-row"]

    base = open(os.path.join(td, "tapes", "outside-row.json"), encoding="utf-8").read()
    b, rows = raw_tape("surrogate", base.replace("5/5 verdict signatures reproduced", "5/5 verdict signatures reproduced \\ud800"))
    t("forged: a tape with half a surrogate pair is refused (no record job writes one), and the board is still written",
      b is not None and rows[0]["status"] == "not_run" and "not JSON the board reads" in rows[0]["reason"])
    b, rows = raw_tape("nan", base.replace('"gen_sha256"', '"x": NaN, "gen_sha256"'))
    t("forged: NaN or Infinity in a tape is refused", b is not None and rows[0]["status"] == "not_run")
    b, rows = raw_tape("deep", "[" * 100000 + "]" * 100000)
    t("forged: a tape nested past what the parser holds is refused, not a crash", b is not None and rows[0]["status"] == "not_run")

    # what the red team of 12-08 sent: answers that used to stop the whole board
    b, rows = forged("bignum", lambda tp: tp["steps"].update({"cmd|0|nenrin-interop-v0": [0, "1" * 5000 + "/5 verdict signatures reproduced", "", 0.1]}))
    t("hostile: a 5000-digit count is no count (not a pass), and the board is written",
      b is not None and rows[0]["status"] == "ran" and not rows[0]["passed"] and rows[0].get("reproduced") is None)
    b, rows = forged("slow", lambda tp: tp["steps"].update({"cmd|0|nenrin-interop-v0": [0, "9" * 400000 + "/5 verdict signatures reproduced", "", 0.1]}))
    t("hostile: a long run of digits is read in bounded time", b is not None and not rows[0]["passed"])
    b, _ = board(td, "replay-nogen", "--replay", os.path.join(td, "tapes"), "--heads", os.path.join(td, "heads.json"))
    t("replay: without the plan's fresh bundles the differential is not run (the scoring job never runs the generator)",
      b["differential"]["status"] == "not_run")

t("the guarded file is as it was before the test", open(guarded, "rb").read() == guarded_before)


# Code an implementation runs may be able to write caches of the run (its job's runtime token), and a cache written on
# the default branch is one every workflow on it restores. So the board's isolation also needs this: no workflow or
# action in this repository restores a cache. Read line by line (no YAML parser on the runner's Python).
CACHING = {"astral-sh/setup-uv", "gradle/actions/setup-gradle", "gradle/gradle-build-action", "swatinem/rust-cache",
           "ruby/setup-ruby", "mozilla-actions/sccache-action"}


def cache_restores(root):
    """Every step under root (workflows, and actions this repository holds) that could restore a cache: [(file, line, why)]."""
    files, managed = [], []
    for d, dirs, names in os.walk(root):
        dirs[:] = sorted(x for x in dirs if x not in (".git", "node_modules"))
        rel = os.path.relpath(d, root)
        for n in sorted(names):
            p = os.path.join(d, n)
            if n.endswith((".yml", ".yaml")) and (rel.replace(os.sep, "/").startswith(".github/workflows") or n in ("action.yml", "action.yaml")):
                files.append(p)
            elif n == "package.json":
                try:
                    pj = json.load(open(p, encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if isinstance(pj, dict) and ("packageManager" in pj or "devEngines" in pj):
                    managed.append(os.path.relpath(p, root))
    found = []
    for p in files:
        try:
            lines = open(p, encoding="utf-8").read().splitlines()
        except (OSError, UnicodeError):
            continue
        rel = os.path.relpath(p, root)
        for i, line in enumerate(lines):
            if "type=gha" in line:
                found.append((rel, i + 1, "a docker cache in the Actions cache (type=gha)"))
            m = re.match(r"^(\s*)(-\s+)?uses:\s*['\"]?([^\s'\"#]+)", line)
            if not m:
                continue
            action = m.group(3).split("@")[0].lower()
            if m.group(2):
                start, dash = i, len(m.group(1))
            else:
                start = next((k for k in range(i - 1, -1, -1) if re.match(r"^\s*-\s", lines[k])
                              and len(lines[k]) - len(lines[k].lstrip()) < len(m.group(1))), i)
                dash = len(lines[start]) - len(lines[start].lstrip())
            end = next((k for k in range(start + 1, len(lines)) if lines[k].strip() and not lines[k].lstrip().startswith("#")
                        and len(lines[k]) - len(lines[k].lstrip()) <= dash), len(lines))
            step = "\n".join(lines[start:end])
            cache = re.search(r"(?:^|[\s{,])cache:\s*['\"]?([^\s,}'\"#]*)", step)
            pmc = re.search(r"package-manager-cache:\s*['\"]?([^\s,}'\"#]*)", step)
            cache = cache.group(1).lower() if cache else None
            if action in ("actions/cache", "actions/cache/restore"):
                found.append((rel, i + 1, action))
            elif action in CACHING:
                found.append((rel, i + 1, action + " caches"))
            elif action == "actions/setup-go" and cache != "false":
                found.append((rel, i + 1, "setup-go caches unless cache: false"))
            elif action in ("actions/setup-python", "actions/setup-java", "actions/setup-dotnet") and cache not in (None, "", "false"):
                found.append((rel, i + 1, "%s with cache: %s" % (action, cache)))
            elif action == "actions/setup-node":
                if cache not in (None, "", "false"):
                    found.append((rel, i + 1, "setup-node with cache: %s" % cache))
                elif managed and not (pmc and pmc.group(1).lower() == "false"):
                    found.append((rel, i + 1, "setup-node caches on its own when a package.json names its package manager (%s)"
                                  % ", ".join(managed[:3])))
    return found


with tempfile.TemporaryDirectory(prefix="tsunagi-cache-") as cd:
    os.makedirs(os.path.join(cd, ".github", "workflows"))
    os.makedirs(os.path.join(cd, "act"))
    with open(os.path.join(cd, ".github", "workflows", "w.yml"), "w") as f:
        f.write("jobs:\n  a:\n    steps:\n"
                "      - uses: actions/setup-go@x # v6\n        with:\n          go-version: '1'\n"         # 4: caches
                "      - uses: actions/setup-go@x\n        with:\n          cache: false\n"                  # 7: off
                "      - name: n\n        uses: actions/setup-node@x\n        with: { node-version: '22', cache: npm }\n"  # 11
                "      - uses: actions/setup-node@x\n        with:\n          node-version: 24\n"         # 13
                "      - uses: actions/cache/restore@x\n"                                                 # 16
                "      - uses: actions/setup-python@x\n        with:\n          cache: 'pip'\n"           # 17
                "      - uses: actions/setup-dotnet@x\n        with:\n          dotnet-version: 10\n"     # 20: no cache
                "      - uses: astral-sh/setup-uv@x\n")                                                  # 23
    with open(os.path.join(cd, "act", "action.yml"), "w") as f:
        f.write("runs:\n  using: composite\n  steps:\n    - uses: actions/cache@x\n")
    got = sorted((f, n) for f, n, _ in cache_restores(cd))
    want = sorted([(".github/workflows/w.yml", 4), (".github/workflows/w.yml", 11), (".github/workflows/w.yml", 16),
                   (".github/workflows/w.yml", 17), (".github/workflows/w.yml", 23), ("act/action.yml", 4)])
    t("caches: the reader finds each step that restores a cache, and none that does not", got == want)
    with open(os.path.join(cd, "package.json"), "w") as f:
        f.write('{"packageManager": "npm@11.0.0"}')
    got2 = sorted((f, n) for f, n, _ in cache_restores(cd))
    t("caches: a package.json naming its package manager makes setup-node cache unless package-manager-cache: false",
      got2 == sorted(want + [(".github/workflows/w.yml", 13)]))

ROOT = os.path.dirname(os.path.dirname(HERE))
restores = cache_restores(ROOT)
for f, n, why in restores:
    print("     %s:%d %s" % (f, n, why))
t("caches: no workflow or action in this repository restores a cache (an implementation's job may be able to write one)",
  restores == [])
print()
if FAILS:
    print("FAILED: %d" % len(FAILS))
    sys.exit(1)
print("ALL PASS (tsunagi: each implementation recorded in its own run, the board scored where none runs)")
