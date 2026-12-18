#!/usr/bin/env python3
"""Offline checks of how TSUNAGI reads each implementation's output. No network; the pin checks clone a throwaway local repository."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_board as rb

fail = 0
def t(name, ok):
    global fail
    print(("ok   " if ok else "NG   ") + name); fail += (not ok)

# 2026-12-09: a setup's reason kept fetch_at's line on stderr and lost dotnet build's error on stdout
_tl = rb.tails("fetch_at: https://x.invalid/r.git at abc in r\n", "error NU1301: Unable to load the service index\n")
t("a failure's tail keeps stderr then stdout when the code wrote both, each as plain text",
  _tl == "stderr: fetch_at: https:??x.invalid/r.git at abc in r ; stdout: error NU1301: Unable to load the service index"
  and rb.plain(_tl, 1000) == _tl)
t("a failure's tail is the one stream written when the other is empty, and nothing when neither is",
  rb.tails("", "only out\n") == "only out" and rb.tails("only err", None) == "only err" and rb.tails(None, "") == ""
  and rb.tails("  \n", "x") == "x")
_tl = rb.tails("e" * 1000, "o" * 1000)
t("a failure's tail keeps the end of each stream within the cap, half for each",
  _tl == "stderr: %s ; stdout: %s" % ("e" * 150, "o" * 150) and len(rb.tails("e" * 1000, "", 200)) == 200)

r = rb.parse("count_line", 0, "interop-v0: 5/5 verdict signatures reproduced\n", 5)
t("count line: 5/5 and exit 0 is a pass", r["passed"] and r["reproduced"] == 5)
r = rb.parse("count_line", 1, "interop-v0: 4/5 verdict signatures reproduced\n", 5)
t("count line: 4/5 is not a pass", not r["passed"])
r = rb.parse("count_line", 0, "13/13 verdict signatures reproduced\n", 36)
t("count line: a full count of a smaller corpus than registered is not a pass", not r["passed"])
r = rb.parse("count_line", 0, "nothing printed here\n", 5)
t("count line: no count line is not a pass", not r["passed"] and r["reproduced"] is None)
r = rb.parse("all_pass", 0, "ALL PASS (nenrin reference interop)\n", 13)
t("all pass: the phrase and exit 0 is a pass", r["passed"])
r = rb.parse("all_pass", 1, "ALL PASS\n", 13)
t("all pass: a non-zero exit is not a pass even with the phrase", not r["passed"])
out = "ok   v2-a   approved   \nok   v2-b   approval_unverified    bad_signature\n2/2 agree\n"
r = rb.parse("approval_lines", 0, out, 2)
t("approval lines: per vector result and reason", r["passed"] and r["per_vector"]["v2-b"] == {"ok": True, "result": "approval_unverified", "reason": "bad_signature"} and r["per_vector"]["v2-a"]["reason"] is None)
r = rb.parse("json_results", 0, 'noise line\n{"passed": true, "results": [{"id": "S3-001", "matches": true, "canonical_sha256": "aa"}, {"id": "S3-002", "matches": false}]}', 2)
t("json results: a vector that does not match is not a pass", not r["passed"] and r["reproduced"] == 1 and r["per_vector"]["S3-002"]["ok"] is False)
r = rb.parse("pytest", 0, "..........\n10 passed in 0.22s\n", 10)
t("pytest: 10 passed is a pass", r["passed"])
r = rb.parse("pytest", 1, "9 passed, 1 failed in 0.3s\n", 10)
t("pytest: one failure is not a pass", not r["passed"] and r["of"] == 10)
VSTEST = "Passed!  - Failed:     0, Passed:    11, Skipped:     0, Total:    11, Duration: 85 ms - A2A.UnitTests.dll (net10.0)\n"
r = rb.parse("dotnet_test", 0, "  A2A -> /x/A2A.dll\n" + VSTEST, 11)
t("dotnet test: VSTest's summary, 11 of 11 and exit 0, is a pass", r["passed"] and r["reproduced"] == 11 and r["of"] == 11)
r = rb.parse("dotnet_test", 1, "Failed!  - Failed:     1, Passed:    10, Skipped:     0, Total:    11, Duration: 90 ms - A2A.UnitTests.dll (net10.0)\n", 11)
t("dotnet test: one failure is not a pass", not r["passed"] and r["reproduced"] == 10 and r["of"] == 11)
r = rb.parse("dotnet_test", 0, VSTEST + VSTEST.replace("net10.0", "net8.0"), 11)
t("dotnet test: two frameworks are counted together, so 22 is not the 11 registered", not r["passed"] and r["of"] == 22)
r = rb.parse("dotnet_test", 0, "Test summary: total: 11, failed: 0, succeeded: 11, skipped: 0, duration: 1.2s\n", 11)
t("dotnet test: the newer summary line is read too", r["passed"] and r["reproduced"] == 11)
r = rb.parse("dotnet_test", 0, "No test matches the given testcase filter `FullyQualifiedName~X` in /x/A2A.UnitTests.dll\n", 11)
t("dotnet test: a filter that matches nothing is no count and not a pass", not r["passed"] and r["reproduced"] is None)
r = rb.parse("dotnet_test", 0, VSTEST.replace("Skipped:     0", "Skipped:     2").replace("Passed:    11", "Passed:     9"), 11)
t("dotnet test: skipped tests are not passes", not r["passed"] and r["reproduced"] == 9 and r["of"] == 11)
try:
    rb.parse("guess", 0, "", 1); t("an unknown parse kind is refused", False)
except ValueError:
    t("an unknown parse kind is refused", True)
spec = __import__("json").load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))
ids = [i["id"] for i in spec["implementations"]]
t("implementation ids are unique", len(ids) == len(set(ids)))
t("every refereed run names a corpus the referee knows", all(r["corpus"] in rb.REFEREE.CORPORA for i in spec["implementations"] for r in i["runs"] if r["parse"] == "batch_referee"))
t("every outside row names a public https repository and a licence", all(i["repo"] and i["repo"].startswith("https://") and i.get("license") for i in spec["implementations"] if not i["ours"]))
t("every pair names two registered implementations", all(p["a"] in ids and p["b"] in ids for p in spec["pairs"]))

# ---- refereed runs, history, badges, differential (offline: fake implementations written to a temp dir) ----------
import json, tempfile
cases, batch = rb.REFEREE.load_corpus("nenrin-interop-v0", rb.NENRIN)
good = {k: v["expect"] for k, v in cases.items()}
r = rb.refereed("nenrin-interop-v0", 0, good, 5)
t("refereed: the frozen expectations themselves score 5/5 and pass", r["passed"] and r["scored_by"] == "board")
bad = dict(good); first = list(bad)[0]; bad[first] = dict(bad[first], verdict="accepted" if bad[first]["verdict"] != "accepted" else "refused")
r = rb.refereed("nenrin-interop-v0", 0, bad, 5)
t("refereed: one changed verdict is 4/5 and not a pass", not r["passed"] and r["reproduced"] == 4 and r["per_vector"][first]["ok"] is False)
r = rb.refereed("nenrin-interop-v0", 0, None, 5)
t("refereed: no output file is not a pass", not r["passed"] and "no readable output" in r["problem"])
r = rb.refereed("nenrin-interop-v0", 1, good, 5)
t("refereed: a non-zero exit is not a pass even with every case right", not r["passed"])
extra = dict(good); extra["invented"] = good[first]
t("refereed: an extra case is not a pass", not rb.refereed("nenrin-interop-v0", 0, extra, 5)["passed"])

b1 = {"measured_at": "2026-10-08T00:00:00Z", "runs": [{"implementation": "x", "corpus": "c", "scored_by": "board", "passed": True, "commit": "a" * 40}]}
h = rb.update_history(None, b1)
b2 = {"measured_at": "2026-10-09T00:00:00Z", "runs": [{"implementation": "x", "corpus": "c", "scored_by": "board", "passed": True, "commit": "a" * 40}]}
h = rb.update_history(h, b2)
cell = h["cells"]["x | c | board"]
t("history: two passing runs make a streak of 2 from the first pass", cell["streak"] == 2 and cell["first_pass"].startswith("2026-10-08"))
b3 = {"measured_at": "2026-10-10T00:00:00Z", "runs": [{"implementation": "x", "corpus": "c", "scored_by": "board", "passed": False, "commit": "b" * 40}]}
h = rb.update_history(h, b3)
cell = h["cells"]["x | c | board"]
t("history: a failure resets the streak and a new commit is noted with its date", cell["streak"] == 0 and cell["commit"] == "b" * 12 and cell["commit_since"].startswith("2026-10-10"))

bd = rb.badges({"runs": [{"implementation": "x", "status": "ran", "passed": True, "reproduced": 5, "expected_total": 5, "scored_by": "board"},
                         {"implementation": "y", "status": "ran", "passed": False, "reproduced": 3, "expected_total": 5},
                         {"implementation": "z", "status": "not_run", "expected_total": 5}]})
t("badges: green when every run passes, red on a failure, grey when nothing ran",
  bd["x"]["color"] == "brightgreen" and "refereed" in bd["x"]["message"] and bd["y"]["color"] == "red" and bd["z"]["color"] == "lightgrey")

with tempfile.TemporaryDirectory() as tmp:
    gen = os.path.join(tmp, "gen.py")
    open(gen, "w").write("import json,sys\njson.dump([{'name':'b1','bundle':{}},{'name':'b2','bundle':{}}],open(sys.argv[1],'w'))\n")
    impl = os.path.join(tmp, "impl.py")
    open(impl, "w").write("import json,sys\nv=sys.argv[1]\no={c['name']:{'verdict':'accepted' if (c['name']=='b1' or v=='a') else 'refused','refusals':[],'findings':[]} for c in json.load(open(sys.argv[2]))}\njson.dump(o,open(sys.argv[3],'w'))\n")
    spec = {"differential": {"generator": {"cwd": tmp, "cmd": [sys.executable, gen, "@gen"]},
                             "implementations": [{"id": "A", "cwd": tmp, "cmd": [sys.executable, impl, "a", "@in", "@out"]},
                                                 {"id": "B", "cwd": tmp, "cmd": [sys.executable, impl, "b", "@in", "@out"]}]}}
    heads = {"A": {"clone_error": None}, "B": {"clone_error": None}}
    d = rb.differential(spec, heads, {"A": None, "B": None}, {})
    t("differential: two implementations that differ on one fresh bundle are listed on exactly that bundle",
      d["status"] == "ran" and d["bundles"] == 2 and d["agree"] == 1 and [x["case"] for x in d["disagreements"]] == ["b2"])

with tempfile.TemporaryDirectory() as tmp:
    gen = os.path.join(tmp, "gen.py")
    open(gen, "w").write("import json,sys\njson.dump([{'name':'a|b','bundle':{}}],open(sys.argv[1],'w'))\n")
    weird = os.path.join(tmp, "weird.py")
    open(weird, "w").write("import json,sys\njson.dump({'a|b':'accepted'},open(sys.argv[2],'w'))\n")
    ok_impl = os.path.join(tmp, "ok.py")
    open(ok_impl, "w").write("import json,sys\njson.dump({'a|b':{'verdict':'accepted','refusals':[],'findings':[]}},open(sys.argv[2],'w'))\n")
    spec = {"differential": {"generator": {"cwd": tmp, "cmd": [sys.executable, gen, "@gen"]},
                             "implementations": [{"id": "W", "cwd": tmp, "cmd": [sys.executable, weird, "@in", "@out"]},
                                                 {"id": "K", "cwd": tmp, "cmd": [sys.executable, ok_impl, "@in", "@out"]}]}}
    d = rb.differential(spec, {"W": {"clone_error": None}, "K": {"clone_error": None}}, {"W": None, "K": None}, {})
    t("differential: an output whose case value is not an object is recorded, not a crash",
      d["status"] == "ran" and d["disagreements"] and d["disagreements"][0]["by"]["W"] == "not a verdict signature")
    md = rb.to_md({"board_sha256": "x", "measured_at": "t", "summary": {"passed": 0, "runs": 0, "outside_passed": 0}, "implementations": {},
                   "runs": [], "pairs": [], "differential": d})
    t("board markdown: a bundle name with a pipe does not break the table", "a\\|b" in md)
    oc = {"corpus": "check-payment-v1", "workflow": "https://github.com/a/b/blob/main/.github/workflows/w.yml",
          "board_commit": "cb362fad13e9e6e0210567b11ec7467087597e03", "run": "https://github.com/a/b/actions/runs/1", "result": "9/9", "named": "2026-12-08"}
    base_md = {"board_sha256": "x", "measured_at": "t", "summary": {"passed": 0, "runs": 0, "outside_passed": 0}, "runs": [], "pairs": []}
    md_oc = rb.to_md(dict(base_md, implementations={"z-impl": {"author": "a", "repo": None, "own_ci": [oc]}, "a-impl": {"author": "b", "repo": None}}))
    t("board markdown: a row's own_ci is linked under In the authors' own CI, and nothing else changes",
      "## In the authors' own CI" in md_oc and "| z-impl | check-payment-v1 | [w.yml](https://github.com/a/b/blob/main/.github/workflows/w.yml) | `cb362fad` | [9/9](https://github.com/a/b/actions/runs/1) |" in md_oc
      and "a-impl |" not in md_oc.split("## In the authors' own CI")[1])
    t("board markdown: no own_ci, no section", "In the authors' own CI" not in rb.to_md(dict(base_md, implementations={"a-impl": {"author": "b", "repo": None}})))

# approval corpus refereed by the board (2026-10-09, #34): the pinned copy, no expected value in the batch, exact comparison
cases, batch = rb.load_approval_corpus("musubi-approval-v2")
t("approval corpus: nine cases from the pinned copy", len(cases) == 9 and len(batch) == 9)
t("approval corpus: the batch carries no expected value", all(set(b) == {"name", "contract", "approval"} for b in batch))
right = {k: dict(v) for k, v in cases.items()}
r = rb.score_approval(cases, right, 9)
t("approval referee: every answer equal is 9/9 with no extra", r["reproduced"] == 9 and not r.get("extra_cases"))
wrong = dict(right); k0 = sorted(cases)[0]; wrong[k0] = {"result": right[k0]["result"], "reason": "something_else"}
t("approval referee: a different reason is not reproduced", rb.score_approval(cases, wrong, 9)["reproduced"] == 8)
padded = dict(right); padded[k0] = dict(right[k0], note="x")
t("approval referee: an extra key in an answer is not reproduced", rb.score_approval(cases, padded, 9)["reproduced"] == 8)
extra = dict(right); extra["made-up"] = {"result": "approved", "reason": None}
t("approval referee: an extra case is listed", rb.score_approval(cases, extra, 9).get("extra_cases") == ["made-up"])
t("approval referee: no output is 0 and says so", rb.score_approval(cases, None, 9)["reproduced"] == 0 and "problem" in rb.score_approval(cases, None, 9))
t("approval referee: a list instead of an object is 0", rb.score_approval(cases, [1, 2], 9)["reproduced"] == 0)
impls = __import__("json").load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["implementations"]
appr_runs = [r for i in impls for r in i["runs"] if r["parse"] == "batch_approval_referee"]
t("every approval-refereed run names a pinned approval corpus", appr_runs and all(r["corpus"] in rb.APPROVAL_CORPORA for r in appr_runs))
import shutil
saved = rb.APPROVAL_CORPORA["musubi-approval-v2"]
rb.APPROVAL_CORPORA["musubi-approval-v2"] = (saved[0], "0" * 64)
try:
    rb.load_approval_corpus("musubi-approval-v2"); t("approval corpus: a changed pin is refused", False)
except ValueError:
    t("approval corpus: a changed pin is refused", True)
rb.APPROVAL_CORPORA["musubi-approval-v2"] = saved

snap = rb.snapshot()
target = os.path.join(rb.HERE, "README.md")
keep = open(target, "rb").read()
open(target, "ab").write(b"tampered")
changed = rb.restore_if_changed(snap)
t("integrity: a guarded file changed by a run is detected and restored", changed == [os.path.relpath(target, rb.ROOT)] and open(target, "rb").read() == keep)
t("integrity: nothing changed reports nothing", rb.restore_if_changed(snap) == [])
code, out, err, _ = rb.sh([sys.executable, "-c", "import sys; sys.stdout.buffer.write(b'ok \\xff\\xfe'); sys.stderr.buffer.write(b'\\x80')"])
t("sh: output that is not UTF-8 is read with replacement characters, never a crash of the board",
  code == 0 and out == "ok \ufffd\ufffd" and err == "\ufffd")
cl = rb.clean({"a\ud800": ["x\udfff", float("nan"), float("inf"), 1.5, {"k": "\ud83d"}], "ok": "fine"})
t("clean: halves of surrogate pairs become U+FFFD and numbers that are not finite become null, in keys and values",
  cl == {"a\ufffd": ["x\ufffd", None, None, 1.5, {"k": "\ufffd"}], "ok": "fine"} and json.dumps(cl, ensure_ascii=False).encode())
t("step shapes: a command's answer is (exit, stdout, stderr, seconds); a batch's (exit, file, seconds, tail)",
  rb.step_ok("cmd|0|c", [0, "o", "e", 1.0]) and rb.step_ok("batch|0|c", [1, None, 2, "t"]) and rb.step_ok("diff", [0, "QQ==", 0, ""])
  and rb.step_ok("crosswalk|0|c|rerun", [0, "", "", 3.5, None]) and not rb.step_ok("cmd|0|c", [0, "o", "e"])
  and not rb.step_ok("cmd|0|c", [False, "o", "e", 1]) and not rb.step_ok("batch|0|c", [0, 5, 1, ""])
  and not rb.step_ok("cmd|0|c", [0, "o\ud800", "", 1]) and not rb.step_ok("other", [0, "", "", 0]))
# ---- what the red team of 12-08 sent: answers that used to stop the whole board ----------------------------------
t("hostile: json_results that nest past the parser, or are not the shape, are no count (no exception)",
  rb.parse_json_results('{"a":' * 100000) == (None, None, None) and rb.parse_json_results('{"results": ["xid", 5]}') == (0, 0, {}))
deep = {}
cur = deep
for _ in range(900):
    cur["x"] = {}
    cur = cur["x"]
bd = rb.tidy({"runs": [{"implementation": "x", "per_vector": {"c1": {"ok": False, "result": deep, "want": "w"}},
                        "extra": ["e" * 5000] * 500}], "implementations": {}})
big = rb.bounded({"k%d" % i: i for i in range(6000)})
t("hostile: 6000 answers are kept as the first 5000, saying how many more", len(big) == 5001 and big["..."] == "1000 more entries")
bd = rb.clean(bd)
t("hostile: an answer nested 900 deep is kept 8 deep, and the board can be written",
  "nested deeper" in json.dumps(bd) and len(json.dumps(bd)) < 100000)
t("hostile: a list of 500 names of 5000 characters is kept as 100 names of 200, saying how many more",
  len(bd["runs"][0]["extra"]) == 101 and bd["runs"][0]["extra"][-1] == "400 more" and len(bd["runs"][0]["extra"][0]) == 200)
huge = rb.tidy({"runs": [{"implementation": "x", "per_vector": {"c%d" % i: {"result": "r" * 1900} for i in range(300)}}], "implementations": {}})
t("hostile: answers larger than the board keeps for one run are replaced by their size, never written whole",
  list(huge["runs"][0]["per_vector"]) == ["..."] and "larger than the board keeps" in huge["runs"][0]["per_vector"]["..."])
t("hostile: an integer past 64 bits is kept as words", rb.bounded(10 ** 30) == "<an integer past 64 bits>" and rb.bounded(5) == 5)
lv = {"schema": "x", "reason": "the checker wheel could not be fetched: https://files.pythonhosted.org/x\nnext line \u202e",
      "checker": {"url": "https://files.pythonhosted.org/p"}, "export": {"url": "https://ledger.horizonshield.dev/ledger/export.jsonl"}}
rb.tidy({"runs": [], "implementations": {}, "ledger_vlc": lv})
t("hostile: the ledger's own text keeps no link, no line break, no hidden character; its pinned URLs stay",
  lv["reason"] == "the checker wheel could not be fetched: https:??files.pythonhosted.org/x next line ?"
  and lv["checker"]["url"].startswith("https://") and lv["export"]["url"].startswith("https://"))
with tempfile.TemporaryDirectory(prefix="tsunagi-read-") as td:
    ok_f = os.path.join(td, "ok.json"); open(ok_f, "wb").write(b'{"a": 1}')
    big_f = os.path.join(td, "big.json"); open(big_f, "wb").write(b"x" * 100)
    os.symlink("/dev/zero", os.path.join(td, "zero.json"))
    t("read_small: a regular file is read, a symlink is never followed, a large file is a marker, a missing one is None",
      rb.read_small(ok_f) == b'{"a": 1}' and rb.read_small(os.path.join(td, "zero.json")) == b"<not a regular file>"
      and rb.read_small(big_f, cap=10) == b"<larger than the board reads>" and rb.read_small(os.path.join(td, "none.json")) is None)
    impl = os.path.join(td, "say.py"); open(impl, "w").write("print('5/5 verdict signatures reproduced')\n")
    spec_x = {"implementations": [{"id": "x", "ours": False, "author": "a", "repo": None, "language": "Python",
                                   "runs": [{"corpus": "nenrin-interop-v0", "cwd": td, "cmd": [sys.executable, impl],
                                             "parse": "no-such-parse", "total": 5}]}], "pairs": []}
    rows_x, _, _, _ = rb.run_board(spec_x, os.path.join(td, "ext"))
    t("a row the board cannot read stops as not run with the error's name, never the board",
      rows_x[0]["status"] == "not_run" and "ValueError" in rows_x[0]["reason"] and "passed" not in rows_x[0])
import tempfile, subprocess
with tempfile.TemporaryDirectory(prefix="tsunagi-pin-test-") as td:
    src = os.path.join(td, "src")
    g = lambda *a: subprocess.run(["git", "-C", src] + list(a), capture_output=True, text=True, check=True).stdout.strip()
    os.makedirs(src)
    subprocess.run(["git", "init", "-q", src], check=True)
    g("config", "user.email", "t@t"); g("config", "user.name", "t"); g("config", "uploadpack.allowAnySHA1InWant", "true")
    open(os.path.join(src, "f"), "w").write("one"); g("add", "f"); g("commit", "-q", "-m", "one"); first = g("rev-parse", "HEAD")
    open(os.path.join(src, "f"), "w").write("two"); g("commit", "-q", "-am", "two"); second = g("rev-parse", "HEAD")
    url = "file://" + src
    ok, err = rb.clone(url, os.path.join(td, "a"))
    t("pin: without a pin the default branch head is cloned", ok and rb.head(os.path.join(td, "a")) == second)
    ok, err = rb.clone(url, os.path.join(td, "b"), first)
    t("pin: with a pin exactly that commit is checked out, not the head", ok and rb.head(os.path.join(td, "b")) == first)
    ok, err = rb.clone(url, os.path.join(td, "c"), first[:12])
    t("pin: a short sha is refused, not guessed", (not ok) and "40-hex" in err)
    ok, err = rb.clone(url, os.path.join(td, "d"), "0" * 40)
    t("pin: a pin that cannot be fetched is a clone error, never a fallback to the head", (not ok) and "could not" in err)

# crosswalk findings refereed by the board (2026-10-14, VATE #84): a case counts only when every finding matches
import copy
E, ours = rb.load_crosswalk_expected("vate-nenrin-s3-crosswalk-v0")
t("crosswalk expectations: three cases, pinned file, this repository's records read", sorted(E["cases"]) == ["match", "missing_receipt", "target_mismatch"] and all(ours.values()))
def cw_report(mode="rerun"):
    """A comparison report in the crosswalk's shape, built from the expectations themselves."""
    modes = E["evidence_modes"][mode]
    cases = []
    for name, w in E["cases"].items():
        cases.append({"nenrin_case": name, "vate_case": w["vate_case"], "evidence_modes": dict(modes),
                      "relationships": [{"id": k, "status": v} for k, v in w["relationships"].items()],
                      "native_reports": {k: {"report": {"verdict": n["verdict"], "refusals": [{"code": c, "reason": r} for c, r in n["refusals"]]}}
                                         for k, n in w["native"].items()},
                      "vate_report": {"report": dict(w["vate"])}})
    return {"schema": E["report_schema"], "pins": dict(E["pins"]), "evidence_modes": dict(modes), "cases": cases}
with tempfile.TemporaryDirectory(prefix="tsunagi-cw-test-") as td:
    for name, raw in ours.items():
        os.makedirs(os.path.join(td, name)); open(os.path.join(td, name, E["records"]["file"]), "wb").write(raw)
    r = rb.score_crosswalk(E, cw_report(), "rerun", td, 3, ours)
    t("crosswalk: every finding as expected is 3/3 and a pass", r["passed"] and r["reproduced"] == 3 and r["scored_by"] == "board")
    bad = cw_report(); tm = [c for c in bad["cases"] if c["nenrin_case"] == "target_mismatch"][0]
    [x for x in tm["relationships"] if x["id"] == "CW-06"][0]["status"] = "matched"
    r = rb.score_crosswalk(E, bad, "rerun", td, 3, ours)
    t("crosswalk: a target mismatch reported as matched fails that case only", not r["passed"] and r["reproduced"] == 2
      and r["per_vector"]["target_mismatch"]["result"] == "differs: CW-06")
    bad = cw_report(); mr = [c for c in bad["cases"] if c["nenrin_case"] == "missing_receipt"][0]
    [x for x in mr["relationships"] if x["id"] == "CW-01"][0]["status"] = "mismatched"
    t("crosswalk: not_assessed turned into a finding fails the missing-receipt case", rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["per_vector"]["missing_receipt"]["ok"] is False)
    bad = cw_report(); bad["cases"][0]["native_reports"]["pypi"]["report"]["verdict"] = "refused"
    t("crosswalk: one native verdict changed fails that case", rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["reproduced"] == 2)
    bad = cw_report(); [c for c in bad["cases"] if c["nenrin_case"] == "match"][0]["vate_report"]["report"]["retry_authorized"] = True
    t("crosswalk: retry_authorized true fails the case", rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["per_vector"]["match"]["ok"] is False)
    bad = cw_report(); [c for c in bad["cases"] if c["nenrin_case"] == "missing_receipt"][0]["vate_report"]["report"]["record_linkage"] = "matched"
    t("crosswalk: VATE record_linkage other than not_assessed fails the missing-receipt case", rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["per_vector"]["missing_receipt"]["result"] == "differs: vate")
    r = rb.score_crosswalk(E, cw_report("saved"), "rerun", td, 3, ours)
    t("crosswalk: a saved-report comparison is not a pass for the rerun row", not r["passed"] and "evidence modes" in r["problem"])
    t("crosswalk: the saved row passes on a saved-report comparison", rb.score_crosswalk(E, cw_report("saved"), "saved", td, 3, ours)["passed"])
    bad = cw_report(); bad["cases"] = bad["cases"][:2]
    t("crosswalk: a case missing from the report is not a pass", not rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["passed"])
    bad = cw_report(); bad["pins"]["nenrin_commit"] = "0" * 40
    t("crosswalk: other NENRIN records pinned is not a pass", not rb.score_crosswalk(E, bad, "rerun", td, 3, ours)["passed"])
    t("crosswalk: no report is 0/3 and says so", rb.score_crosswalk(E, None, "rerun", td, 3, ours)["reproduced"] == 0
      and "no readable" in rb.score_crosswalk(E, None, "rerun", td, 3, ours)["problem"])
    open(os.path.join(td, "match", E["records"]["file"]), "ab").write(b" ")
    r = rb.score_crosswalk(E, cw_report(), "rerun", td, 3, ours)
    t("crosswalk: records that are not byte for byte ours fail that case", r["per_vector"]["match"]["findings"]["records"]["result"] == "different bytes" and r["reproduced"] == 2)
cw_runs = [r for i in impls for r in i["runs"] if r["parse"] == "crosswalk_findings"]
t("every crosswalk run names a pinned expectations file and a mode", cw_runs and all(r["corpus"] in rb.CROSSWALK_CORPORA and r.get("mode") in ("saved", "rerun") for r in cw_runs))
t("crosswalk rows run only at a pinned commit", all(i.get("pin") for i in impls if any(r["parse"] == "crosswalk_findings" for r in i["runs"])))
t("history: a saved and a rerun row of one corpus are separate cells",
  rb.cell_key({"implementation": "x", "corpus": "c", "scored_by": "board", "mode": "saved"}) != rb.cell_key({"implementation": "x", "corpus": "c", "scored_by": "board", "mode": "rerun"}))

# ---- canonical bytes refereed by the board (2026-12-02, ERC-8404 rvr-canonical-json-v0, tools/erc8404) ----------------
import hashlib, importlib.util
def _by_path(name, rel):
    sp = importlib.util.spec_from_file_location(name, os.path.join(rb.ROOT, rel))
    m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)
    return m
ec = _by_path("erc8404_corpus", "tools/erc8404/erc8404_corpus.py")
cf = _by_path("erc8404_counterfactuals", "tools/erc8404/erc8404_counterfactuals.py")
CN = "erc8404-rvr-canonical-json-v0"
ccases, cbatch = rb.load_canonical_corpus(CN)
CJ = json.load(open(rb.CANONICAL_CORPORA[CN][0], encoding="utf-8"))
t("canonical corpus: 38 cases from the pinned file, and the batch carries no answer",
  len(ccases) == 38 and all(set(b) == {"name", "input"} for b in cbatch))
t("canonical corpus: the pinned file is byte for byte what erc8404_corpus.py builds from the pinned copy of the ERC",
  ec.serialise(ec.build()) == open(rb.CANONICAL_CORPORA[CN][0], "rb").read())
stated = [c for c in CJ["cases"] if "stated_sha256" in c]
t("canonical corpus: each of the 11 digests the ERC states is the sha256 of the bytes expected",
  len(stated) == 11 and all(hashlib.sha256(bytes.fromhex(c["expect"]["canonical_hex"])).hexdigest() == c["stated_sha256"] for c in stated))
t("canonical corpus: every case says whether the ERC states it, it is an instance of a rule the ERC states, or it is derived",
  all(c["from"].split(":", 1)[0] in ("stated", "instance", "derived") for c in CJ["cases"]))
right = {k: dict(v) for k, v in ccases.items()}
r = rb.score_canonical(ccases, right, 38)
t("canonical referee: the expectations themselves are 38/38, scored by the board", r["reproduced"] == 38 and not r.get("extra_cases") and r["scored_by"] == "board")
t("canonical referee: a stated case's result is the digest the ERC states",
  r["per_vector"]["table-empty-object"]["result"] == "sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a")
ka, kr = "table-object-z-then-a", "reject-number-member"
def cs(**over):
    return rb.score_canonical(ccases, dict(right, **over), 38)
r = cs(**{ka: {"canonical_hex": right[ka]["canonical_hex"][:-2] + "00"}})
t("canonical referee: one byte different is not reproduced, and what was written is kept", r["reproduced"] == 37 and r["per_vector"][ka]["got_hex"].endswith("00"))
t("canonical referee: a refusal where the ERC gives bytes is not reproduced", cs(**{ka: {"rejected": True}})["reproduced"] == 37)
t("canonical referee: bytes where the ERC says to refuse are not reproduced", cs(**{kr: {"canonical_hex": "7b7d"}})["reproduced"] == 37)
r = cs(**{kr: {"rejected": True, "why": "a number"}})
t("canonical referee: a refusal's why is recorded, not scored", r["reproduced"] == 38 and r["per_vector"][kr]["why"] == "a number")
r = cs(**{ka: {"canonical_hex": right[ka]["canonical_hex"].upper()}})
t("canonical referee: upper case hex is not read as an answer", r["reproduced"] == 37 and "lower case" in r["per_vector"][ka]["problem"])
t("canonical referee: an answer with bytes and a refusal is not reproduced", cs(**{ka: dict(right[ka], rejected=True)})["reproduced"] == 37)
t("canonical referee: an extra key in an answer is not reproduced", cs(**{ka: dict(right[ka], note="x")})["reproduced"] == 37)
r = cs(**{ka: {"error": "boom"}})
t("canonical referee: an error is recorded and not reproduced", r["reproduced"] == 37 and r["per_vector"][ka]["problem"] == "error: boom")
t("canonical referee: an extra case is listed", cs(invented={"rejected": True}).get("extra_cases") == ["invented"])
r = rb.score_canonical(ccases, None, 38)
t("canonical referee: no output is 0 and says so", r["reproduced"] == 0 and "no readable" in r["problem"])
t("canonical referee: a list instead of an object is 0", rb.score_canonical(ccases, [1], 38)["reproduced"] == 0)
saved = rb.CANONICAL_CORPORA[CN]
rb.CANONICAL_CORPORA[CN] = (saved[0], "0" * 64)
try:
    rb.load_canonical_corpus(CN); t("canonical corpus: a changed pin is refused", False)
except ValueError:
    t("canonical corpus: a changed pin is refused", True)
rb.CANONICAL_CORPORA[CN] = saved
canon_runs = [r for i in impls for r in i["runs"] if r["parse"] == "batch_canonical_referee"]
t("every canonical-refereed run names a pinned corpus and counts all of its cases",
  canon_runs and all(r["corpus"] in rb.CANONICAL_CORPORA and r["total"] == len(rb.load_canonical_corpus(r["corpus"])[0]) for r in canon_runs))
t("integrity: tools/erc8404 (the ERC copy, the corpus builder, the reader) is guarded like the corpora",
  os.path.join(rb.ROOT, "tools", "erc8404", "erc-8404_9952d15e.md") in rb.snapshot())
rcpt_runs = [r for i in impls for r in i["runs"] if r["parse"] == "batch_receipt_referee"]
t("every receipt-refereed run names a pinned corpus and counts all of its cases",
  rcpt_runs and all(r["corpus"] in rb.RECEIPT.CORPORA and r["total"] == len(rb.RECEIPT.load(r["corpus"])[0]) for r in rcpt_runs))
t("integrity: tools/x402_receipt (the receipt's copy, the corpus builder, the reader) is guarded like the corpora",
  os.path.join(rb.ROOT, "tools", "x402_receipt", "source", "receipt.json") in rb.snapshot())
t("receipt rows run through the board's adapter, which runs the checker offline in a copy of its directory",
  all(r["cmd"][:3] == ["python3", "-I", "@board/adapters/receipt_dir_batch.py"] for r in rcpt_runs))
pay_runs = [r for i in impls for r in i["runs"] if r["parse"] == "batch_payment_referee"]
t("every payment-refereed run names a pinned corpus and counts all of its cases",
  pay_runs and all(r["corpus"] in rb.PAYMENT.CORPORA and r["total"] == len(rb.PAYMENT.load(r["corpus"])[0]) for r in pay_runs))
t("integrity: tools/x402_check_payment (the cases' copy, the corpus builder, the reader) is guarded like the corpora",
  os.path.join(rb.ROOT, "tools", "x402_check_payment", "source", "cases.json") in rb.snapshot())
t("payment rows run through the board's adapter, which runs the checker offline on the recorded answers",
  all(r["cmd"][:3] == ["python3", "-I", "@board/adapters/check_payment_batch.py"] for r in pay_runs))
t("the payment referee is one the board scores itself", "batch_payment_referee" in rb.BOARD_SCORED)
_pay = {i["id"]: i for i in impls if any(r["parse"] == "batch_payment_referee" for r in i["runs"])}
t("check-payment: the author's checker at the head of its default branch runs v1, and the v0 result stays with the row pinned to d860b8dc",
  [r["corpus"] for r in _pay["babyblueviper1-invinoveritas-check-payment"]["runs"]] == ["check-payment-v1"]
  and "pin" not in _pay["babyblueviper1-invinoveritas-check-payment"]
  and _pay["babyblueviper1-invinoveritas-check-payment-d860b8d"]["pin"] == "d860b8dc0e539dc7c9a888e2600196a94804ad4c"
  and [r["corpus"] for r in _pay["babyblueviper1-invinoveritas-check-payment-d860b8d"]["runs"]] == ["check-payment-v0"])
t("check-payment: this project's reader runs v0 under --rules=v0 and v1 under its default rules",
  {r["corpus"]: r["cmd"][3:-2] for r in _pay["hs-x402-check-payment-reader"]["runs"]}
  == {"check-payment-v0": ["--checker", "reader.py", "--checker-arg", "--rules=v0"], "check-payment-v1": ["--checker", "reader.py"]})
tsk_impls = [i for i in impls if any(r["parse"] == "batch_tasuki_referee" for r in i["runs"])]
tsk_runs = [r for i in tsk_impls for r in i["runs"] if r["parse"] == "batch_tasuki_referee"]
t("every tasuki-refereed run names a pinned corpus and counts all of its cases",
  tsk_runs and all(r["corpus"] in rb.TASUKI.CORPORA and r["total"] == len(rb.TASUKI.load(r["corpus"])[0]) for r in tsk_runs))
t("the tasuki rows are this project's two (Python and JavaScript), each saying it is not independent",
  sorted(i["id"] for i in tsk_impls) == ["hs-tasuki-js", "hs-tasuki-python"] and all(i["ours"] for i in tsk_impls)
  and all("not independent" in i["note"] or "not an independent" in i["note"] for i in tsk_impls))
t("no pair counts the two tasuki rows as two people agreeing",   # the pairs of implementations.json, not the differential test's spec
  not any({p.get("a"), p.get("b")} & {"hs-tasuki-js", "hs-tasuki-python"}
          for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]))
t("integrity: the tasuki vectors, TASUKI.md and tasuki.mjs are guarded like the corpora",
  os.path.join(rb.NENRIN, "tasuki-v0", "vectors", "tasuki-walk-v1.json") in rb.snapshot()
  and os.path.join(rb.NENRIN, "tasuki-v0", "tasuki.mjs") in rb.snapshot())
t("the tasuki walk's referee is one the board scores itself", "batch_tasuki_referee" in rb.BOARD_SCORED)
trc_impls = [i for i in impls if any(r["parse"] == "batch_trace_referee" for r in i["runs"])]
trc_runs = [r for i in trc_impls for r in i["runs"] if r["parse"] == "batch_trace_referee"]
t("every TRACE-anchor-refereed run names a pinned corpus and counts all of its cases",
  trc_runs and all(r["corpus"] in rb.TRACE.CORPORA and r["total"] == len(rb.TRACE.load(r["corpus"])[0]) for r in trc_runs))
_trc_pairs = [{p.get("a"), p.get("b")} for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
              if p.get("corpus") == "trace-anchor-inclusion-v1" and p.get("scored_by") == "board"]
t("the TRACE rows are TRACE's own check, the TRACE registry's verifier and this project's four readers, each saying what "
  "it was written from; on the anchor vectors the board scores a pair of each of TRACE's two with this project's reader, "
  "and none between TRACE's two",
  sorted(i["id"] for i in trc_impls) == ["agentrust-trace-tests", "agentrust-trace-verify", "hs-trace-anchor-reader",
                                         "hs-trace-checkpoint-reader", "hs-trace-policy-reader", "hs-trace-signature-reader"]
  and [i["ours"] for i in sorted(trc_impls, key=lambda i: i["id"])] == [False, False, True, True, True, True]
  and all("written_from" in i for i in trc_impls if i["ours"])
  and sorted(map(sorted, _trc_pairs)) == [["agentrust-trace-tests", "hs-trace-anchor-reader"],
                                          ["agentrust-trace-verify", "hs-trace-anchor-reader"]])
# 2026-12-12: the CLL signed checkpoint vector sets of checkpointed-local-log at ed8cd5e0 (cll_corpus.py)
cll_impls = [i for i in impls if any(r["parse"] == "batch_cll_referee" for r in i["runs"])]
cll_runs = [r for i in cll_impls for r in i["runs"] if r["parse"] == "batch_cll_referee"]
t("every CLL-refereed run names a pinned group and counts all of its cases",
  cll_runs and all(r["corpus"] in rb.CLL.CORPORA and r["total"] == len(rb.CLL.load(r["corpus"])[0]) for r in cll_runs))
t("the CLL row is this project's reader alone, on all five groups, saying what it was written from",
  [i["id"] for i in cll_impls] == ["hs-cll-signed-checkpoint-reader"] and all(i["ours"] and "written_from" in i for i in cll_impls)
  and sorted(r["corpus"] for r in cll_runs) == sorted(rb.CLL.CORPORA))
t("the CLL reader's runs install pinned cryptography and dilithium-py outside the guarded directories, and run the "
  "board's adapter there",
  all(r["cwd"] == "@board/adapters" and r["cmd"] == ["python3", "-I", "-B", "hs_cll_reader_batch.py", "@in", "@out"]
      and "'cryptography==50.0.1', 'dilithium-py==1.5.1'" in r["setup"][-1]
      and "os.path.join(tempfile.gettempdir(), 'tsunagi-hs-cll-venv')" in r["setup"][-1] for r in cll_runs)
  and 'VENV = os.path.join(tempfile.gettempdir(), "tsunagi-hs-cll-venv")' in open(os.path.join(rb.HERE, "adapters", "hs_cll_reader_batch.py"), encoding="utf-8").read())
t("the CLL referee is one the board scores itself", "batch_cll_referee" in rb.BOARD_SCORED)
t("integrity: the CLL vector sets and their licence are guarded like the corpora",
  all(os.path.join(rb.HERE, "expected", "cll-ed8cd5e", *f.split("/")) in rb.snapshot() for f in rb.CLL.FILES))
_cll_sums = dict(l.split()[::-1] for l in open(os.path.join(rb.ROOT, "tools", "cll_signed_checkpoint_reader", "SHA256SUMS"), encoding="utf-8")
                 if l.strip())
_cll_ad = open(os.path.join(rb.HERE, "adapters", "hs_cll_reader_batch.py"), encoding="utf-8").read()
t("the CLL adapter pins the reader's four programs at the sha256 its SHA256SUMS names",
  all('("%s", "%s")' % (_cll_sums[f], f) in _cll_ad for f in ("sig03_check.py", "ed_check.py", "rc_check.py", "oc_check.py")))
t("cll_corpus_test.py: the referee's own offline checks pass",
  __import__("subprocess").run([sys.executable, "-I", os.path.join(rb.HERE, "cll_corpus_test.py")], capture_output=True).returncode == 0)
t("TRACE's check runs through the board's adapter in the checkout, and this project's reader from the board's adapters, "
  "neither with a setup step",
  all("setup" not in r for r in trc_runs)
  and {i["id"]: i["runs"][0]["cmd"] for i in trc_impls} == {
      "agentrust-trace-tests": ["python3", "-I", "-B", "@board/adapters/trace_tests_anchor_batch.py", "@impl", "@in", "@out"],
      "agentrust-trace-verify": ["python3", "-I", "-B", "@board/adapters/trace_verify_cli_batch.py", "@impl", "@in", "@out"],
      "hs-trace-anchor-reader": ["python3", "-I", "-B", "hs_trace_anchor_batch.py", "@in", "@out"],
      "hs-trace-checkpoint-reader": ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"],
      "hs-trace-policy-reader": ["python3", "-I", "-B", "hs_trace_policy_batch.py", "@in", "@out"],
      "hs-trace-signature-reader": ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"]})
t("integrity: TRACE's vectors and this project's reader are guarded like the corpora",
  os.path.join(rb.HERE, "expected", "trace-anchor-inclusion-v1", "12-wrong-root.json") in rb.snapshot()
  and os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_anchor.py") in rb.snapshot())
t("TRACE's anchor referee is one the board scores itself", "batch_trace_referee" in rb.BOARD_SCORED)
tcases, tbatch = rb.TRACE.load("trace-anchor-inclusion-v1")
code, result, secs, tail = rb.run_batch(tbatch, ["python3", "-I", "-B", "hs_trace_anchor_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.TRACE.score("trace-anchor-inclusion-v1", tcases, result, 27)
t("TRACE anchor: this project's reader, run through its adapter as the board runs it, reproduces 27/27",
  code == 0 and r["reproduced"] == 27)
with tempfile.TemporaryDirectory() as stand:   # a stand-in with trace-tests' shape, which answers from this project's reader
    mdir = os.path.join(stand, "conformance", "src", "trace_tests", "modules")
    os.makedirs(mdir)
    open(os.path.join(stand, "conformance", "src", "trace_tests", "__init__.py"), "w").close()
    open(os.path.join(mdir, "__init__.py"), "w").close()
    with open(os.path.join(mdir, "tr_anc.py"), "w") as f:
        f.write("import importlib.util, types\n"
                "s = importlib.util.spec_from_file_location('r', %r)\n" % os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_anchor.py")
                + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n"
                "def check(claim, receipt=None, entry=None):\n"
                "    st = m.tr_anc_002(claim, receipt, entry)[0]\n"
                "    return [types.SimpleNamespace(code='TR-ANC-001', status=types.SimpleNamespace(value='pass')),\n"
                "            types.SimpleNamespace(code='TR-ANC-002', status=types.SimpleNamespace(value=st))]\n")
    code, result, secs, tail = rb.run_batch(tbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_anchor_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    r = rb.TRACE.score("trace-anchor-inclusion-v1", tcases, result, 27)
    t("TRACE anchor: the adapter for TRACE's check reads the TR-ANC-002 finding of tr_anc.check, on a stand-in with its shape",
      code == 0 and r["reproduced"] == 27)
    os.remove(os.path.join(mdir, "tr_anc.py"))
    code, result, secs, tail = rb.run_batch(tbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_anchor_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE anchor: a checkout whose check does not load answers an error for every vector, not a pass",
      code == 0 and isinstance(result, dict) and len(result) == 27 and all("error" in v for v in result.values())
      and rb.TRACE.score("trace-anchor-inclusion-v1", tcases, result, 27)["reproduced"] == 0)
with tempfile.TemporaryDirectory() as stand:   # a stand-in with trace-verify's command line, deciding with this project's reader
    pkg = os.path.join(stand, "src", "trace_verify")
    os.makedirs(pkg)
    open(os.path.join(pkg, "__init__.py"), "w").close()
    with open(os.path.join(pkg, "__main__.py"), "w") as f:
        f.write("import argparse, importlib.util, json, sys\n"
                "s = importlib.util.spec_from_file_location('r', %r)\n" % os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_anchor.py")
                + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n"
                "a = argparse.ArgumentParser(); [a.add_argument(x) for x in ('--claim', '--proof', '--entry')]\n"
                "a.add_argument('--no-verify-signature', action='store_true'); a.add_argument('--json', action='store_true')\n"
                "o = a.parse_args()\n"
                "c, p, e = (json.load(open(x)) for x in (o.claim, o.proof, o.entry))\n"
                "if e is None: sys.exit(2)\n"
                "sys.exit(0 if m.tr_anc_002(c, p, e)[0] == 'pass' else 1)\n")
    code, result, secs, tail = rb.run_batch(tbatch, ["python3", "-I", "-B", "@board/adapters/trace_verify_cli_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    r = rb.TRACE.score("trace-anchor-inclusion-v1", tcases, result, 27)
    t("TRACE anchor: the adapter for trace-verify reads its exit code (0 pass, 1 and 2 fail), on a stand-in with its command line",
      code == 0 and r["reproduced"] == 27)
    with open(os.path.join(pkg, "__main__.py"), "w") as f:
        f.write("import sys\nsys.exit(3)\n")
    code, result, secs, tail = rb.run_batch(tbatch, ["python3", "-I", "-B", "@board/adapters/trace_verify_cli_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE anchor: an exit code trace-verify does not document is an error for that vector, not a fail",
      code == 0 and isinstance(result, dict) and all("error" in v and "exit 3" in v["error"] for v in result.values()))
REG = "trace-registry-verifier-v1"
reg_runs = {i["id"]: [r for r in i["runs"] if r["corpus"].startswith(REG + "/")] for i in trc_impls}
reg_pairs = [p for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
             if p.get("corpus", "").startswith(REG + "/")]
t("the TRACE registry's corpus: the registry's own adapter runs on all five groups through the board's adapter in the "
  "checkout, with no setup step; this project's anchor reader runs on batch_inclusion, its signature reader on "
  "producer_signature, its checkpoint reader on the other three, and TRACE's own check on none",
  sorted(r["corpus"] for r in reg_runs["agentrust-trace-verify"]) == sorted(REG + "/" + op for op in rb.TRACE.OPERATIONS)
  and all(r["cwd"] == "@impl" and "setup" not in r and r["total"] == rb.TRACE.OPERATIONS[r["corpus"][len(REG) + 1:]]
          and r["cmd"] == ["python3", "-I", "-B", "@board/adapters/trace_registry_adapter_batch.py", "@impl", "@in", "@out"]
          for r in reg_runs["agentrust-trace-verify"])
  and [(r["corpus"], r["cmd"]) for r in reg_runs["hs-trace-anchor-reader"]]
  == [(REG + "/batch_inclusion", ["python3", "-I", "-B", "hs_trace_anchor_batch.py", "@in", "@out"])]
  and [(r["corpus"], r["cmd"], r["cwd"]) for r in reg_runs["hs-trace-signature-reader"]]
  == [(REG + "/producer_signature", ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"], "@board/adapters")]
  and [(r["corpus"], r["cmd"], r["cwd"], r["total"]) for r in reg_runs["hs-trace-checkpoint-reader"]]
  == [(REG + "/" + op, ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"], "@board/adapters",
       rb.TRACE.OPERATIONS[op]) for op in ("mmr_inclusion", "mmr_consistency", "checkpoint_signature")]
  and reg_runs["agentrust-trace-tests"] == [])
t("the TRACE registry's corpus: the board scores a pair on each of the five groups, the registry's adapter with this "
  "project's anchor reader on batch_inclusion, with its signature reader on producer_signature and with its checkpoint "
  "reader on the other three, the operations each reads",
  [(p["corpus"], p["a"], p["b"], p["scored_by"]) for p in reg_pairs]
  == [(REG + "/batch_inclusion", "agentrust-trace-verify", "hs-trace-anchor-reader", "board"),
      (REG + "/producer_signature", "agentrust-trace-verify", "hs-trace-signature-reader", "board"),
      (REG + "/mmr_inclusion", "agentrust-trace-verify", "hs-trace-checkpoint-reader", "board"),
      (REG + "/mmr_consistency", "agentrust-trace-verify", "hs-trace-checkpoint-reader", "board"),
      (REG + "/checkpoint_signature", "agentrust-trace-verify", "hs-trace-checkpoint-reader", "board")])
t("integrity: the registry's corpus is guarded like the corpora",
  os.path.join(rb.HERE, "expected", REG, "verifier-v1.json") in rb.snapshot())
rcases, rbatch = rb.TRACE.load(REG + "/batch_inclusion")
code, result, secs, tail = rb.run_batch(rbatch, ["python3", "-I", "-B", "hs_trace_anchor_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.TRACE.score(REG + "/batch_inclusion", rcases, result, 16)
t("TRACE registry: this project's reader, run through its adapter as the board runs it, reproduces 16/16 on batch_inclusion",
  code == 0 and r["reproduced"] == 16 and all(type(v["value"]) is bool for v in result.values()))
mcases, mbatch = rb.TRACE.load(REG + "/mmr_inclusion")
code, result, secs, tail = rb.run_batch(mbatch, ["python3", "-I", "-B", "hs_trace_anchor_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
t("TRACE registry: on an operation it does not read, this project's reader answers an error for each case, not a refusal",
  code == 0 and isinstance(result, dict) and sorted(result) == sorted(mcases)
  and all("error" in v and "does not read" in v["error"] for v in result.values()))
scases, sbatch = rb.TRACE.load(REG + "/producer_signature")
code, result, secs, tail = rb.run_batch(sbatch, ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.TRACE.score(REG + "/producer_signature", scases, result, 4)
t("TRACE registry: this project's signature reader, run through its adapter as the board runs it, reproduces 4/4 on "
  "producer_signature", code == 0 and r["reproduced"] == 4 and all(type(v["value"]) is bool for v in result.values()))
code, result, secs, tail = rb.run_batch(rbatch, ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
t("TRACE registry: on batch_inclusion, which it does not read, the signature reader answers an error for each case",
  code == 0 and isinstance(result, dict) and sorted(result) == sorted(rcases)
  and all("error" in v and "does not read" in v["error"] for v in result.values()))
t("integrity: this project's signature reader is guarded like the corpora",
  os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_signature.py") in rb.snapshot())
for op, n in (("mmr_inclusion", 3), ("mmr_consistency", 2), ("checkpoint_signature", 3)):
    kcases, kbatch = rb.TRACE.load(REG + "/" + op)
    code, result, secs, tail = rb.run_batch(kbatch, ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"],
                                            os.path.join(rb.HERE, "adapters"), {}, None, {})
    r = rb.TRACE.score(REG + "/" + op, kcases, result, n)
    t("TRACE registry: this project's checkpoint reader, run through its adapter as the board runs it, reproduces %d/%d on %s"
      % (n, n, op), code == 0 and r["reproduced"] == n and all(type(v["value"]) is bool for v in result.values()))
code, result, secs, tail = rb.run_batch(rbatch, ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
t("TRACE registry: on batch_inclusion, which it does not read, the checkpoint reader answers an error for each case",
  code == 0 and isinstance(result, dict) and sorted(result) == sorted(rcases)
  and all("error" in v and "does not read" in v["error"] for v in result.values()))
t("integrity: this project's checkpoint reader is guarded like the corpora",
  os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_checkpoint.py") in rb.snapshot())
with tempfile.TemporaryDirectory() as stand:   # a stand-in in the registry adapter's place, speaking its protocol
    os.makedirs(os.path.join(stand, "tools"))
    pinned = os.path.join(rb.HERE, "expected", REG, "verifier-v1.json")

    def stand_in(body):
        with open(os.path.join(stand, "tools", "conformance_adapter.py"), "w") as f:
            f.write("import json, os, sys\nr = json.load(sys.stdin)\n" + body)

    def run_reg(op):
        cs, b = rb.TRACE.load(REG + "/" + op)
        c, res, _s, _t = rb.run_batch(b, ["python3", "-I", "-B", "@board/adapters/trace_registry_adapter_batch.py", "@impl",
                                          "@in", "@out"], stand, {}, stand, {})
        return c, res, cs

    # answers from the board's own copy of the corpus: the plumbing alone, the request read exactly as the runner sends it
    stand_in("assert list(r) == ['id', 'operation', 'input'] and os.path.samefile(os.getcwd(), %r)\n" % stand
             + "w = {c['id']: c['expected'] for c in json.load(open(%r))['cases']}\n" % pinned
             + "print(json.dumps({'id': r['id'], 'accepted': w[r['id']]}))\n")
    ok = True
    for op in rb.TRACE.OPERATIONS:
        c, res, cs = run_reg(op)
        ok = ok and c == 0 and rb.TRACE.score(REG + "/" + op, cs, res, len(cs))["reproduced"] == len(cs)
    t("TRACE registry: the adapter runs the checkout's tools/conformance_adapter.py from its root, hands it id, operation and "
      "input on standard input and reads its Boolean, on a stand-in in its place, on all five groups", ok)
    bad = True
    for body in ("print(json.dumps({'id': r['id'], 'accepted': 1}))\n",
                 "print(json.dumps({'id': r['id'] + 'x', 'accepted': True}))\n",
                 "print(json.dumps({'id': r['id'], 'accepted': True, 'note': 1}))\n",
                 "print('{\"id\": %s, \"accepted\": true, \"accepted\": true}' % json.dumps(r['id']))\n",
                 "print(json.dumps({'id': r['id'], 'accepted': True}))\nprint(json.dumps({'id': r['id'], 'accepted': True}))\n",
                 "print(json.dumps({'id': r['id'], 'accepted': False}))\nsys.exit(1)\n"):
        stand_in(body)
        c, res, cs = run_reg("batch_inclusion")
        bad = bad and c == 0 and isinstance(res, dict) and sorted(res) == sorted(cs) and all("error" in v for v in res.values())
    t("TRACE registry: a reply the registry's runner would not take (1 for true, another id, another member, a member "
      "twice, a second reply) and a non-zero exit are each an error, never a refusal", bad)
CAN = "trace-canonicalization-v1"
can_runs = {i["id"]: [r for r in i["runs"] if r["corpus"] == CAN] for i in trc_impls}
can_pairs = [p for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
             if p.get("corpus") == CAN]
t("TRACE's canonicalization vectors: TRACE's own TR-SIG check and the registry's signature check run through the board's "
  "adapters in their checkouts, this project's signature reader from the board's adapters, all 4 counted, no setup step; "
  "the anchor and checkpoint readers do not run on them",
  [(r["cmd"], r["cwd"], r["total"]) for r in can_runs["agentrust-trace-tests"]]
  == [(["python3", "-I", "-B", "@board/adapters/trace_tests_sig_batch.py", "@impl", "@in", "@out"], "@impl", 4)]
  and [(r["cmd"], r["cwd"], r["total"]) for r in can_runs["agentrust-trace-verify"]]
  == [(["python3", "-I", "-B", "@board/adapters/trace_verify_record_batch.py", "@impl", "@in", "@out"], "@impl", 4)]
  and [(r["cmd"], r["cwd"], r["total"]) for r in can_runs["hs-trace-signature-reader"]]
  == [(["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"], "@board/adapters", 4)]
  and can_runs["hs-trace-anchor-reader"] == [] and can_runs["hs-trace-checkpoint-reader"] == []
  and all("setup" not in r for rs in can_runs.values() for r in rs))
t("on the canonicalization vectors the board scores one pair, TRACE's own check with this project's signature reader",
  [(p["a"], p["b"], p["scored_by"]) for p in can_pairs] == [("agentrust-trace-tests", "hs-trace-signature-reader", "board")])
t("integrity: the canonicalization vectors are guarded like the corpora",
  os.path.join(rb.HERE, "expected", CAN, "03-utf16-key-order.json") in rb.snapshot())
ncases, nbatch = rb.TRACE.load(CAN)
code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.TRACE.score(CAN, ncases, result, 4)
t("TRACE canonicalization: this project's signature reader, run through its adapter as the board runs it, reproduces 4/4",
  code == 0 and r["reproduced"] == 4 and all(v.get("value") == "pass" for v in result.values()))
_bad = json.loads(json.dumps(nbatch))
for _v in _bad["vectors"]:
    _v["record"]["data_class"] += "x"
code, result, secs, tail = rb.run_batch(_bad, ["python3", "-I", "-B", "hs_trace_signature_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
t("TRACE canonicalization: the same reader answers fail for every record changed by one character, so 0/4",
  code == 0 and all(v.get("value") == "fail" for v in result.values()) and rb.TRACE.score(CAN, ncases, result, 4)["reproduced"] == 0)
_reader = os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_signature.py")
with tempfile.TemporaryDirectory() as stand:   # a stand-in with trace-tests' shape, deciding with this project's reader
    src = os.path.join(stand, "conformance", "src", "trace_tests")
    os.makedirs(os.path.join(src, "modules"))
    open(os.path.join(src, "__init__.py"), "w").close()
    open(os.path.join(src, "modules", "__init__.py"), "w").close()
    with open(os.path.join(src, "loader.py"), "w") as f:
        f.write("def extract_trace(record, fmt):\n    assert fmt == 'trace'\n    return record\n")
    with open(os.path.join(src, "modules", "tr_sig.py"), "w") as f:
        f.write("import importlib.util, types\n"
                "s = importlib.util.spec_from_file_location('r', %r)\n" % _reader
                + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n"
                "def check(trace, record, fmt, level=0):\n"
                "    assert trace is record and fmt == 'trace' and level == 0\n"
                "    st = 'pass' if m.record_signature(record)[0] else 'fail'\n"
                "    return [types.SimpleNamespace(code='TR-SIG-004', status=types.SimpleNamespace(value='pass')),\n"
                "            types.SimpleNamespace(code='TR-SIG-005', status=types.SimpleNamespace(value=st))]\n")
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_sig_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: the adapter for TRACE's check gives each record to tr_sig.check as TRACE's runner does and "
      "reads its TR-SIG-005 finding, on a stand-in with its shape",
      code == 0 and rb.TRACE.score(CAN, ncases, result, 4)["reproduced"] == 4)
    with open(os.path.join(src, "modules", "tr_sig.py"), "w") as f:
        f.write("import types\ndef check(trace, record, fmt, level=0):\n"
                "    return [types.SimpleNamespace(code='TR-SIG-004', status=types.SimpleNamespace(value='pass'))]\n")
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_sig_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: a check that gives no TR-SIG-005 finding is an error for each vector, not a pass",
      code == 0 and all(v.get("error") == "no TR-SIG-005 finding" for v in result.values()))
    os.remove(os.path.join(src, "modules", "tr_sig.py"))
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_sig_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: a checkout whose check does not load answers an error for every vector",
      code == 0 and len(result) == 4 and all("did not load" in v.get("error", "") for v in result.values()))
with tempfile.TemporaryDirectory() as stand:   # a stand-in with trace-verify's verify_claim_signature, from this project's reader
    pkg = os.path.join(stand, "src", "trace_verify")
    os.makedirs(pkg)
    open(os.path.join(pkg, "__init__.py"), "w").close()

    def stand_sig(body):
        with open(os.path.join(pkg, "_signature.py"), "w") as f:
            f.write("import importlib.util\n"
                    "s = importlib.util.spec_from_file_location('r', %r)\n" % _reader
                    + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n" + body)
    stand_sig("def verify_claim_signature(claim, public_key_jwk):\n"
              "    assert public_key_jwk is claim['cnf']['jwk']\n"
              "    return m.record_signature(claim)[0]\n")
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_verify_record_batch.py",
                                                     "@impl", "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: the adapter for trace-verify calls verify_claim_signature(record, record's cnf.jwk), True "
      "pass and False fail, on a stand-in with its name", code == 0 and rb.TRACE.score(CAN, ncases, result, 4)["reproduced"] == 4)
    stand_sig("def verify_claim_signature(claim, public_key_jwk):\n    raise ValueError('malformed')\n")
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_verify_record_batch.py",
                                                     "@impl", "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: a ValueError from trace-verify is an error for that vector, not a fail",
      code == 0 and all("ValueError: malformed" in v.get("error", "") for v in result.values()))
    stand_sig("def verify_claim_signature(claim, public_key_jwk):\n    return 1\n")
    code, result, secs, tail = rb.run_batch(nbatch, ["python3", "-I", "-B", "@board/adapters/trace_verify_record_batch.py",
                                                     "@impl", "@in", "@out"], stand, {}, stand, {})
    t("TRACE canonicalization: an answer from trace-verify that is not True is a fail, never a pass",
      code == 0 and all(v.get("value") == "fail" for v in result.values()))
import base64
POLC = "trace-policy-resolution-v1"
pol_runs = {i["id"]: [r for r in i["runs"] if r["corpus"] == POLC] for i in trc_impls}
pol_pairs = [p for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
             if p.get("corpus") == POLC]
t("TRACE's policy-resolution vectors: TRACE's own TR-POL-003 check runs through the board's adapter in its checkout and this "
  "project's policy reader from the board's adapters, all 13 counted, no setup step; no other TRACE row runs on them",
  [(r["cmd"], r["cwd"], r["total"]) for r in pol_runs["agentrust-trace-tests"]]
  == [(["python3", "-I", "-B", "@board/adapters/trace_tests_policy_batch.py", "@impl", "@in", "@out"], "@impl", 13)]
  and [(r["cmd"], r["cwd"], r["total"]) for r in pol_runs["hs-trace-policy-reader"]]
  == [(["python3", "-I", "-B", "hs_trace_policy_batch.py", "@in", "@out"], "@board/adapters", 13)]
  and all(pol_runs[i] == [] for i in pol_runs if i not in ("agentrust-trace-tests", "hs-trace-policy-reader"))
  and all("setup" not in r for rs in pol_runs.values() for r in rs))
t("on the policy-resolution vectors the board scores one pair, TRACE's own check with this project's policy reader",
  [(p["a"], p["b"], p["scored_by"]) for p in pol_pairs] == [("agentrust-trace-tests", "hs-trace-policy-reader", "board")])
t("integrity: the policy-resolution vectors, their bundles and this project's policy reader are guarded like the corpora",
  os.path.join(rb.HERE, "expected", POLC, "policies", "policy-bundle-base.json") in rb.snapshot()
  and os.path.join(rb.HERE, "expected", POLC, "resolutions.json") in rb.snapshot()
  and os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_policy.py") in rb.snapshot())
pcases, pbatch = rb.TRACE.load(POLC)
code, result, secs, tail = rb.run_batch(pbatch, ["python3", "-I", "-B", "hs_trace_policy_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.TRACE.score(POLC, pcases, result, 13)
t("TRACE policy resolution: this project's reader, run through its adapter as the board runs it, reproduces 13/13",
  code == 0 and r["reproduced"] == 13)
_pb = json.loads(json.dumps(pbatch))
_pb["policy_dir"]["policies/policy-bundle-base.json"] = base64.b64encode(b"{}").decode()
code, result, secs, tail = rb.run_batch(_pb, ["python3", "-I", "-B", "hs_trace_policy_batch.py", "@in", "@out"],
                                        os.path.join(rb.HERE, "adapters"), {}, None, {})
t("TRACE policy resolution: with the base bundle's bytes changed, the vectors that resolve it are no longer pass",
  code == 0 and result.get("resolved-and-matches", {}).get("value") == "fail"
  and result.get("resolved-and-matches-sha384", {}).get("value") == "fail"
  and rb.TRACE.score(POLC, pcases, result, 13)["reproduced"] < 13)
with tempfile.TemporaryDirectory() as stand:   # a stand-in with trace-tests' shape, deciding with this project's reader
    src = os.path.join(stand, "conformance", "src", "trace_tests")
    os.makedirs(os.path.join(src, "modules"))
    open(os.path.join(src, "__init__.py"), "w").close()
    open(os.path.join(src, "modules", "__init__.py"), "w").close()
    with open(os.path.join(src, "loader.py"), "w") as f:
        f.write("def extract_trace(record, fmt):\n    assert fmt == 'trace'\n    return record\n")
    _pr = os.path.join(rb.ROOT, "tools", "trace_anchor", "hs_trace_policy.py")
    with open(os.path.join(src, "modules", "tr_pol.py"), "w") as f:
        f.write("import importlib.util, types\n"
                "s = importlib.util.spec_from_file_location('r', %r)\n" % _pr
                + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n"
                "def check(trace, *, policy_resolver=None, expected_policy_hash=None):\n"
                "    def res(u):\n"
                "        try:\n"
                "            return policy_resolver(u)\n"
                "        except Exception as e:\n"
                "            raise m.Unresolvable(str(e))\n"
                "    st = m.tr_pol_003(trace, res if policy_resolver else None, expected_policy_hash)[0]\n"
                "    return [types.SimpleNamespace(code='TR-POL-001', status=types.SimpleNamespace(value='pass')),\n"
                "            types.SimpleNamespace(code='TR-POL-003', status=types.SimpleNamespace(value=st))]\n")
    code, result, secs, tail = rb.run_batch(pbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_policy_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE policy resolution: the adapter for TRACE's check resolves through the manifest and the bytes on disk, hands the "
      "expected policy hash, and reads the TR-POL-003 finding, on a stand-in with its shape",
      code == 0 and rb.TRACE.score(POLC, pcases, result, 13)["reproduced"] == 13)
    with open(os.path.join(src, "modules", "tr_pol.py"), "w") as f:
        f.write("import types\ndef check(trace, *, policy_resolver=None, expected_policy_hash=None):\n"
                "    return [types.SimpleNamespace(code='TR-POL-001', status=types.SimpleNamespace(value='pass'))]\n")
    code, result, secs, tail = rb.run_batch(pbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_policy_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE policy resolution: a check that gives no TR-POL-003 finding is an error for each vector, not a pass",
      code == 0 and len(result) == 13 and all(v.get("error") == "no TR-POL-003 finding" for v in result.values()))
    os.remove(os.path.join(src, "modules", "tr_pol.py"))
    code, result, secs, tail = rb.run_batch(pbatch, ["python3", "-I", "-B", "@board/adapters/trace_tests_policy_batch.py", "@impl",
                                                     "@in", "@out"], stand, {}, stand, {})
    t("TRACE policy resolution: a checkout whose check does not load answers an error for every vector",
      code == 0 and len(result) == 13 and all("did not load" in v.get("error", "") for v in result.values()))
NCLLC = "nenrin-cll-proofs-v1"
ncll_runs = {i["id"]: [r for r in i["runs"] if r["corpus"].startswith(NCLLC + "/")] for i in trc_impls}
ncll_pairs = [p for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
              if p.get("corpus", "").startswith(NCLLC + "/")]
t("the NENRIN ledger's real MMR proofs: the TRACE registry's own adapter and this project's checkpoint reader run on both "
  "groups (14 inclusion, 12 consistency), no other TRACE row, no setup step",
  sorted((r["corpus"], r["total"]) for r in ncll_runs["agentrust-trace-verify"]) == [(NCLLC + "/mmr_consistency", 12), (NCLLC + "/mmr_inclusion", 14)]
  and all(r["cmd"] == ["python3", "-I", "-B", "@board/adapters/trace_registry_adapter_batch.py", "@impl", "@in", "@out"] for r in ncll_runs["agentrust-trace-verify"])
  and sorted((r["corpus"], r["total"]) for r in ncll_runs["hs-trace-checkpoint-reader"]) == [(NCLLC + "/mmr_consistency", 12), (NCLLC + "/mmr_inclusion", 14)]
  and all(r["cmd"] == ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"] and r["cwd"] == "@board/adapters" for r in ncll_runs["hs-trace-checkpoint-reader"])
  and all(ncll_runs[i] == [] for i in ncll_runs if i not in ("agentrust-trace-verify", "hs-trace-checkpoint-reader"))
  and all("setup" not in r for rs in ncll_runs.values() for r in rs))
t("the board scores the registry's adapter with this project's checkpoint reader on each of the two groups",
  sorted((p["corpus"], p["a"], p["b"], p["scored_by"]) for p in ncll_pairs)
  == [(NCLLC + "/mmr_consistency", "agentrust-trace-verify", "hs-trace-checkpoint-reader", "board"),
      (NCLLC + "/mmr_inclusion", "agentrust-trace-verify", "hs-trace-checkpoint-reader", "board")])
t("integrity: the NENRIN proofs are guarded like the corpora",
  os.path.join(rb.HERE, "expected", NCLLC, "cases.json") in rb.snapshot())
for _op, _n in (("mmr_inclusion", 14), ("mmr_consistency", 12)):
    ncases, nbatch_ = rb.TRACE.load(NCLLC + "/" + _op)
    code, result, secs, tail = rb.run_batch(nbatch_, ["python3", "-I", "-B", "hs_trace_checkpoint_batch.py", "@in", "@out"],
                                            os.path.join(rb.HERE, "adapters"), {}, None, {})
    t("NENRIN proofs: this project's checkpoint reader, run through its adapter as the board runs it, reproduces %d/%d on %s"
      % (_n, _n, _op), code == 0 and rb.TRACE.score(NCLLC + "/" + _op, ncases, result, _n)["reproduced"] == _n)
with tempfile.TemporaryDirectory() as stand:   # the registry adapter's protocol, on a stand-in answering from the pinned cases
    os.makedirs(os.path.join(stand, "tools"))
    pinned = os.path.join(rb.HERE, "expected", NCLLC, "cases.json")
    with open(os.path.join(stand, "tools", "conformance_adapter.py"), "w") as f:
        f.write("import json, sys\nr = json.load(sys.stdin)\nassert list(r) == ['id', 'operation', 'input']\n"
                "w = {c['id']: c['expected'] for c in json.load(open(%r))['cases']}\n" % pinned
                + "print(json.dumps({'id': r['id'], 'accepted': w[r['id']]}))\n")
    ok = True
    for _op in ("mmr_inclusion", "mmr_consistency"):
        cs, bt = rb.TRACE.load(NCLLC + "/" + _op)
        c, res, _s, _t = rb.run_batch(bt, ["python3", "-I", "-B", "@board/adapters/trace_registry_adapter_batch.py", "@impl", "@in", "@out"],
                                      stand, {}, stand, {})
        ok = ok and c == 0 and rb.TRACE.score(NCLLC + "/" + _op, cs, res, len(cs))["reproduced"] == len(cs)
    t("NENRIN proofs: the registry adapter's protocol (id, operation and input in, one Boolean out) carries both groups, on a stand-in", ok)
v4_impls = [i for i in impls if any(r["parse"] == "batch_v4lab_referee" for r in i["runs"])]
v4_runs = [r for i in v4_impls for r in i["runs"] if r["parse"] == "batch_v4lab_referee"]
t("every V4-lab-refereed run names a pinned corpus and counts all of its cases",
  v4_runs and all(r["corpus"] in rb.V4LAB.CORPORA and r["total"] == len(rb.V4LAB.load(r["corpus"])[0]) for r in v4_runs))
lab_impls = [i for i in v4_impls if not i.get("ours")]
lab_runs = [r for i in lab_impls for r in i["runs"] if r["parse"] == "batch_v4lab_referee"]
own_runs = [r for i in v4_impls if i.get("ours") for r in i["runs"] if r["parse"] == "batch_v4lab_referee"]
t("the V4 lab's rows are pinned to a commit and unpack only the zip the lab publishes, checked by its sha256",
  len(lab_impls) == 2 and all(i.get("pin") for i in lab_impls)
  and all(rb.V4LAB.SOURCE["zip_sha256"] in " ".join(r["setup"]) and "zip_unpack.py" in " ".join(r["setup"]) for r in lab_runs))
t("the V4 lab's models run through the board's stdin adapter, which decides nothing",
  all(r["cmd"][:4] == ["python3", "-I", "-B", "@board/adapters/stdin_rows_batch.py"] for r in lab_runs))
t("this project's reader of the V4 lab runs from the board's adapters, with no setup and none of the lab's code",
  len(own_runs) == 1 and own_runs[0]["cwd"] == "@board/adapters" and "setup" not in own_runs[0]
  and own_runs[0]["cmd"] == ["python3", "-I", "hs_v4_reader_batch.py", "@in", "@out"])
t("the V4 lab's referee is one the board scores itself", "batch_v4lab_referee" in rb.BOARD_SCORED)
code, result, secs, tail = rb.run_batch(cbatch, ["python3", "-I", "rvr_reader_batch.py", "@in", "@out"], os.path.join(rb.HERE, "adapters"), {}, None, {})
r = rb.score_canonical(ccases, result, 38)
t("canonical: this project's reader, run through its adapter as the board runs it, reproduces 38/38", code == 0 and r["reproduced"] == 38)
cf.run(t, ccases, cbatch, rb.score_canonical)

# ---- the A2A Task Evidence evidenceId under each candidate rule (2026-12-07, workers/a2a-task-evidence/canon-v0) ----
gv = _by_path("te_gen_vectors", "workers/a2a-task-evidence/canon-v0/gen_vectors.py")
TEC = {k: rb.load_canonical_corpus("a2a-task-evidence-canon-v0/" + k) for k in ("reference", "rfc8785", "codepoint-ascii-integer")}
t("task evidence corpora: 7 cases each from the pinned files, the same names and inputs, and the batch carries no answer",
  all(len(c) == 7 and all(set(b) == {"name", "input"} for b in bt) for c, bt in TEC.values())
  and TEC["reference"][1] == TEC["rfc8785"][1] == TEC["codepoint-ascii-integer"][1])
t("task evidence corpora: the pinned files are byte for byte what gen_vectors.py writes from vectors.json",
  all(open(p, "rb").read() == data for p, data in gv.outputs_to_write().items()))
for k, (tc, _) in TEC.items():
    r = rb.score_canonical(tc, {n: dict(v) for n, v in tc.items()}, 7)
    t("task evidence referee (%s): the expectations themselves are 7/7, scored by the board" % k,
      r["reproduced"] == 7 and r["scored_by"] == "board")
r = rb.score_canonical(TEC["reference"][0], {n: dict(v) for n, v in TEC["rfc8785"][0].items()}, 7)
t("task evidence referee: the RFC 8785 bytes reproduce only TE-00 of the reference corpus (the ASCII-only payload)",
  r["reproduced"] == 1 and r["per_vector"]["TE-00"]["ok"])
t("task evidence referee: TE-00 of every corpus is the evidenceId the reference implementation published",
  all(rb._bytes_id(tc["TE-00"]["canonical_hex"]) == "sha256:" + gv.SOURCE["evidenceId"] for tc, _ in TEC.values()))
r = rb.score_canonical(TEC["reference"][0], {n: dict(v) for n, v in TEC["codepoint-ascii-integer"][0].items()}, 7)
t("task evidence referee: the codepoint-ascii-integer bytes differ from the reference corpus exactly where a number is "
  "written with a fraction (TE-02, TE-03, M-02), and its TE-02 is the published evidenceId (0.0 written 0)",
  r["reproduced"] == 4 and sorted(k for k, v in r["per_vector"].items() if not v["ok"]) == ["M-02", "TE-02", "TE-03"]
  and rb._bytes_id(TEC["codepoint-ascii-integer"][0]["TE-02"]["canonical_hex"]) == "sha256:" + gv.SOURCE["evidenceId"])
for k, (tc, bt) in TEC.items():
    code, result, secs, tail = rb.run_batch(bt, ["python3", "-I", "te_canon_batch.py", k, "@in", "@out"],
                                            os.path.join(rb.HERE, "adapters"), {}, None, {})
    r = rb.score_canonical(tc, result, 7)
    t("task evidence: this project's serialization, run through its adapter as the board runs it, reproduces 7/7 (%s)" % k,
      code == 0 and r["reproduced"] == 7)
te_rows = {i["id"]: i for i in impls if any(r["corpus"].startswith("a2a-task-evidence-canon-v0/") for r in i["runs"])}
ref_row = te_rows.get("action-state-group-capsule-emit-task-evidence")
t("task evidence: the reference implementation's row runs the rfc8785 corpus (its rule from capsule-evidence e81057b) "
  "through the board's adapter, after a setup that installs into a venv in the checkout only the checkout's own package "
  "and rfc8785 0.1.4, the library that commit imports",
  ref_row is not None and not ref_row["ours"] and [r["corpus"] for r in ref_row["runs"]] == ["a2a-task-evidence-canon-v0/rfc8785"]
  and ref_row["runs"][0]["cmd"][3] == "@board/adapters/capsule_emit_te_batch.py"
  and "'-e', 'python', 'rfc8785==0.1.4']" in ref_row["runs"][0]["setup"][-1]
  and "requirements" not in ref_row["runs"][0]["setup"][-1])
t("task evidence: this project's row runs the three corpora, each with its own rule",
  sorted((r["corpus"], r["cmd"][3]) for r in te_rows.get("hs-a2a-task-evidence-canon", {"runs": []})["runs"])
  == [("a2a-task-evidence-canon-v0/codepoint-ascii-integer", "codepoint-ascii-integer"),
      ("a2a-task-evidence-canon-v0/reference", "reference"), ("a2a-task-evidence-canon-v0/rfc8785", "rfc8785")])
# AER-1's conformance runners (zambodotdev/aer-1, 2026-12-08), on the corpus of their rule. The board's adapters load the
# runners without running their corpus; here they run on stand-ins written in this file, never on the runners themselves.
AER = {i["id"]: i for i in impls if i["id"].startswith("zambodotdev-aer-1")}
AERC = "a2a-task-evidence-canon-v0/codepoint-ascii-integer"
t("AER-1: two rows, its Python and JavaScript runners from its own repository at the head of the default branch, not ours, "
  "MIT, no setup, each on the codepoint-ascii-integer corpus through the board's adapter",
  sorted(AER) == ["zambodotdev-aer-1-js", "zambodotdev-aer-1-python"]
  and all(not i["ours"] and i["repo"] == "https://github.com/zambodotdev/aer-1.git" and i["license"] == "MIT"
          and "pin" not in i and len(i["runs"]) == 1 and i["runs"][0]["corpus"] == AERC and "setup" not in i["runs"][0]
          and i["runs"][0]["cwd"] == "@impl" and i["runs"][0]["parse"] == "batch_canonical_referee" for i in AER.values())
  and AER["zambodotdev-aer-1-python"]["runs"][0]["cmd"]
  == ["python3", "-I", "-B", "@board/adapters/aer1_canon_batch.py", "conformance.py", "@in", "@out"]
  and AER["zambodotdev-aer-1-js"]["runs"][0]["cmd"]
  == ["node", "@board/adapters/aer1_canon_batch.mjs", "conformance.js", "@in", "@out"])
t("AER-1: the pairs set this project's row against the Python runner and the two runners against each other",
  {(p["a"], p["b"]) for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]
   if p["corpus"] == AERC}
  == {("hs-a2a-task-evidence-canon", "zambodotdev-aer-1-python"), ("zambodotdev-aer-1-python", "zambodotdev-aer-1-js")})
AER_PY = '''import json
from pathlib import Path
HERE = Path(__file__).resolve().parent


def _canonical_json_bytes(value):
    def _norm(v):
        if isinstance(v, float) and v.is_integer() and abs(v) < 2 ** 53:
            return int(v)
        if isinstance(v, list):
            return [_norm(x) for x in v]
        if isinstance(v, dict):
            return {k: _norm(x) for k, x in v.items()}
        return v
    return json.dumps(_norm(value), sort_keys=True, separators=(",", ":")).encode("utf-8")


def main():
    (HERE / "RAN_MAIN").write_text("the corpus ran")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
'''
AER_JS = '''#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const HERE = __dirname;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
function compareCodePoints(a, b) {
    const aa = Array.from(a), bb = Array.from(b);
    for (let i = 0; i < Math.min(aa.length, bb.length); i++) {
        const d = aa[i].codePointAt(0) - bb[i].codePointAt(0);
        if (d) return d;
    }
    return aa.length - bb.length;
}
function sortKeysDeep(v) {
    if (Array.isArray(v)) return v.map(sortKeysDeep);
    if (v !== null && typeof v === "object") {
        const out = {};
        for (const k of Object.keys(v).sort(compareCodePoints)) out[k] = sortKeysDeep(v[k]);
        return out;
    }
    return v;
}
function ascii(s) {
    return s.replace(/[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]|[\\u007F-\\uD7FF\\uE000-\\uFFFF]/g, (m) =>
        Array.from({ length: m.length }, (_, i) => "\\\\u" + m.charCodeAt(i).toString(16).padStart(4, "0")).join(""));
}
function canonicalJson(value) { return ascii(JSON.stringify(sortKeysDeep(value))); }
function main() { fs.writeFileSync(path.join(HERE, "RAN_MAIN"), "the corpus ran"); return 1; }

process.exitCode = main();
'''


def _aer_run(row_id, name, text):
    with tempfile.TemporaryDirectory(prefix="tsunagi-aer1-") as d:
        with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
            fh.write(text)
        cmd = AER[row_id]["runs"][0]["cmd"]
        code, result, secs, tail = rb.run_batch(TEC["codepoint-ascii-integer"][1], cmd, d, {}, d, {})
        return code, result, tail, os.path.exists(os.path.join(d, "RAN_MAIN"))


for row_id, name, text, broken, why in (
        ("zambodotdev-aer-1-python", "conformance.py", AER_PY, AER_PY.replace("def _canonical_json_bytes", "def _renamed"),
         "a runner that no longer defines _canonical_json_bytes"),
        ("zambodotdev-aer-1-js", "conformance.js", AER_JS, AER_JS.replace("process.exitCode = main();", "main();"),
         "a runner whose last statement is no longer process.exitCode = main();")):
    code, result, tail, ran = _aer_run(row_id, name, text)
    r = rb.score_canonical(TEC["codepoint-ascii-integer"][0], result, 7)
    t("AER-1 (%s): the board's adapter, on a stand-in with the runner's shape, reproduces 7/7 and never runs the "
      "stand-in's corpus" % row_id, code == 0 and r["reproduced"] == 7 and not ran)
    code, result, tail, ran = _aer_run(row_id, name, broken)
    t("AER-1 (%s): on %s the adapter exits 3 and says the adapter needs updating" % (row_id, why),
      code == 3 and "adapter needs updating" in tail and not ran)
t("integrity: workers/a2a-task-evidence/canon-v0 (the module this project's row runs, and the vectors) is guarded like the corpora",
  os.path.join(rb.ROOT, "workers", "a2a-task-evidence", "canon-v0", "canon.py") in rb.snapshot())

# ---- A2A Agent Card signatures refereed by the board (2026-12-06: Probity's s3 and s4 readers, the official Python SDK on s0) ----
import copy, types
S0, S3, S4 = "a2a-card-sign-v01/s0-control", "a2a-card-sign-v01/s3-unknown-fields (unknown-retain)", "a2a-card-sign-v01/s4-dual-name"
S3N = "a2a-card-sign-v01/s3-unknown-fields"   # the same group under a name that holds no reading (2026-12-07, the official SDKs)
S3I = "a2a-card-sign-v01/s3-unknown-isolated"   # four cards by kuangmi-bit, one undefined field each (2026-12-09, #202)
c0, k0 = rb.load_a2a_card_corpus(S0)
c3, k3 = rb.load_a2a_card_corpus(S3)
t("a2a card: the s3 group's name without a reading is the same directory and the same pin",
  rb.A2A_CARD_CORPORA[S3N] == rb.A2A_CARD_CORPORA[S3] and rb.load_a2a_card_corpus(S3N) == (c3, k3))
c4, k4 = rb.load_a2a_card_corpus(S4)
t("a2a card: the three groups load from this repository's pinned copy (5, 13 and 5 cases) with the one test key",
  (len(c0), len(c3), len(c4)) == (5, 13, 5) and k0 == k3 == k4)
saved = rb.A2A_CARD_CORPORA[S3]
rb.A2A_CARD_CORPORA[S3] = (saved[0], "0" * 64)
try:
    rb.load_a2a_card_corpus(S3); t("a2a card: a changed pin is refused", False)
except ValueError:
    t("a2a card: a changed pin is refused", True)
rb.A2A_CARD_CORPORA[S3] = saved
def a2a_right(cases, readings):
    """A report as a reader that gets every case right would print it: Probity's shapes, and the SDK adapter's for "*"."""
    res = []
    for cid, c in sorted(cases.items()):
        vs = {rd: rb.a2a_card_want(c, rd) == "admitted" for rd in readings}
        r = {"id": cid, "canonical_sha256": c["forms"][0], "matches": True}
        if len(readings) == 1:
            r["admitted"] = vs[readings[0]]
        else:
            r["readings"] = {rd: {"admitted": a, "refusal": None} for rd, a in vs.items()}
        res.append(r)
    return {"passed": True, "results": res}
R3, R4, R0 = ["unknown-retain"], ["dual-name-tolerate", "dual-name-refuse"], ["*"]
with tempfile.TemporaryDirectory(prefix="tsunagi-a2a-test-") as td:
    up = os.path.join(td, "upstream"); os.makedirs(up)
    for c in c3.values():
        open(os.path.join(up, c["file"]), "wb").write(c["raw"])
    open(os.path.join(up, rb.A2A_CARD_KEY), "wb").write(k3)
    r = rb.score_a2a_card(c3, k3, a2a_right(c3, R3), R3, up, 13)
    t("a2a card: every s3 verdict right under unknown-retain, the copy byte for byte ours, is 13/13 scored by the board",
      r["passed"] and r["reproduced"] == 13 and r["scored_by"] == "board" and r["per_vector"]["S3-002"]["result"] == "refused")
    bad = a2a_right(c3, R3); bad["results"][1]["admitted"] = not bad["results"][1]["admitted"]
    r = rb.score_a2a_card(c3, k3, bad, R3, up, 13)
    t("a2a card: one verdict turned over fails that case and the cell", not r["passed"] and r["reproduced"] == 12)
    bad = a2a_right(c3, R3)
    for x in bad["results"]:
        x["matches"] = False
    bad["passed"] = False
    r = rb.score_a2a_card(c3, k3, bad, R3, up, 13)
    t("a2a card: the reader's own comparison and pass are not read, only kept", r["passed"] and r["implementation_says"] is False)
    open(os.path.join(up, "S3-005.json"), "wb").write(c3["S3-005"]["raw"] + b"\n")
    r = rb.score_a2a_card(c3, k3, a2a_right(c3, R3), R3, up, 13)
    t("a2a card: a frozen copy that is not byte for byte ours fails that case",
      not r["passed"] and r["per_vector"]["S3-005"]["findings"]["bytes"]["result"] == "different bytes" and r["reproduced"] == 12)
    open(os.path.join(up, "S3-005.json"), "wb").write(c3["S3-005"]["raw"])
    open(os.path.join(up, rb.A2A_CARD_KEY), "wb").write(k3 + b" ")
    r = rb.score_a2a_card(c3, k3, a2a_right(c3, R3), R3, up, 13)
    t("a2a card: another test key in the copy is not a pass", not r["passed"] and "test key" in r["problem"])
    open(os.path.join(up, rb.A2A_CARD_KEY), "wb").write(k3)
    bad = a2a_right(c3, R3); bad["results"].append({"id": "S3-999", "admitted": True})
    t("a2a card: a case not in our copy is not a pass", not rb.score_a2a_card(c3, k3, bad, R3, up, 13)["passed"])
    bad = a2a_right(c3, R3); bad["results"].append(dict(bad["results"][0]))
    t("a2a card: a case answered twice is not a pass", "twice" in rb.score_a2a_card(c3, k3, bad, R3, up, 13)["problem"])
    bad = a2a_right(c3, R3); del bad["results"][0]
    r = rb.score_a2a_card(c3, k3, bad, R3, up, 13)
    t("a2a card: a case missing from the report is not reproduced", r["reproduced"] == 12 and r["per_vector"]["S3-001"]["result"] == "not in the report")
    bad = a2a_right(c3, R3); bad["results"][0]["canonical_sha256"] = "0" * 64
    r = rb.score_a2a_card(c3, k3, bad, R3, up, 13)
    t("a2a card: an admitted card whose canonical digest is none of the case's forms fails",
      r["reproduced"] == 12 and r["per_vector"]["S3-001"]["findings"]["canonical"]["ok"] is False)
    bad = a2a_right(c3, R3); bad["results"][1]["canonical_sha256"] = "0" * 64
    t("a2a card: a refused card's digest is not checked (the reading's form is not a form the case names)",
      rb.score_a2a_card(c3, k3, bad, R3, up, 13)["passed"])
    bad = a2a_right(c3, R3); bad["results"][0]["admitted"] = "yes"
    t("a2a card: a verdict that is not true or false is no verdict", rb.score_a2a_card(c3, k3, bad, R3, up, 13)["reproduced"] == 12)
    t("a2a card: no report is 0 and says so",
      rb.score_a2a_card(c3, k3, None, R3, up, 13)["reproduced"] == 0 and "no readable" in rb.score_a2a_card(c3, k3, None, R3, up, 13)["problem"])
    t("a2a card: the S3-D-012 card with two signatures is admitted under retain on either signature's form",
      len(c3["S3-D-012"]["forms"]) >= 2 and rb.a2a_card_want(c3["S3-D-012"], "unknown-retain") == "admitted")
r = rb.score_a2a_card(c4, k4, a2a_right(c4, R4), R4, None, 5)
t("a2a card: s4 under both readings is 5/5, each case's two verdicts in one result",
  r["passed"] and r["per_vector"]["S4-001"]["result"] == "dual-name-tolerate:admitted dual-name-refuse:refused"
  and r["per_vector"]["S4-004"]["want"] == "dual-name-tolerate:admitted dual-name-refuse:admitted")
bad = a2a_right(c4, R4); bad["results"][0]["readings"]["dual-name-refuse"]["admitted"] = True
t("a2a card: one of the two readings wrong fails the case", rb.score_a2a_card(c4, k4, bad, R4, None, 5)["reproduced"] == 4)
bad = a2a_right(c4, R4); del bad["results"][0]["readings"]["dual-name-refuse"]
t("a2a card: a reading the run declares and the report leaves out is no verdict", rb.score_a2a_card(c4, k4, bad, R4, None, 5)["reproduced"] == 4)
bad = a2a_right(c4, R4)
for x in bad["results"]:
    x["admitted"] = x.pop("readings")["dual-name-tolerate"]["admitted"]
t("a2a card: with two readings declared, one top-level verdict is not read as both", rb.score_a2a_card(c4, k4, bad, R4, None, 5)["reproduced"] == 0)
r = rb.score_a2a_card(c0, k0, a2a_right(c0, R0), R0, None, 5)
t("a2a card: s0 needs no reading, every case lists readings on one side only, and is 5/5",
  r["passed"] and r["per_vector"]["S0-REJECT-005"]["want"] == "refused" and r["per_vector"]["S0-001"]["want"] == "admitted")
t("a2a card: \"*\" is refused for a group whose verdict depends on the reading",
  not rb.score_a2a_card(c3, k3, a2a_right(c3, R3), R0, None, 13)["passed"])
bad = a2a_right(c0, R0); bad["results"][4] = {"id": "S0-REJECT-005", "error": "verify: KeyError: 'x'"}
r = rb.score_a2a_card(c0, k0, bad, R0, None, 5)
t("a2a card: an error is kept and is not a refusal", r["reproduced"] == 4 and r["per_vector"]["S0-REJECT-005"]["problem"].startswith("error: verify"))
a2a_runs = [(i, r) for i in impls for r in i["runs"] if r["parse"] == "a2a_card_readings"]
t("a2a card: the runs the board scores itself are the four official SDKs that verify signatures on s0, three of them on s3"
  " and s3-unknown-isolated (JS stays on s0), and Probity on s3 and s4",
  sorted((i["id"], r["corpus"]) for i, r in a2a_runs) == sorted([("a2aproject-a2a-python", S0), ("a2aproject-a2a-dotnet", S0),
                                                                  ("a2aproject-a2a-js", S0), ("a2aproject-a2a-go", S0),
                                                                  ("a2aproject-a2a-python", S3N), ("a2aproject-a2a-dotnet", S3N),
                                                                  ("a2aproject-a2a-go", S3N),
                                                                  ("a2aproject-a2a-python", S3I), ("a2aproject-a2a-dotnet", S3I),
                                                                  ("a2aproject-a2a-go", S3I),
                                                                  ("probity-a2a-card-readers", S3), ("probity-a2a-card-readers", S4)]))
_G = "@hs/workers/a2a-card-sign/interop-matrix/vectors/a2a-card-sign-v01/"
_js = [r for i in impls if i["id"] == "a2aproject-a2a-js" for r in i["runs"]]
_go = [r for i in impls if i["id"] == "a2aproject-a2a-go" for r in i["runs"]]
t("a2a card: the JS SDK is built in its own checkout and its verifier runs through the board's adapter on this repository's copy of s0",
  len(_js) == 1 and _js[0]["parse"] == "a2a_card_readings" and _js[0]["readings"] == ["*"] and _js[0]["total"] == 5
  and _js[0]["cmd"] == ["node", "@board/adapters/a2a_js_card.mjs", "@impl", _G + "s0-control", _G + "testkey_jwks.json"]
  and "['npm', 'ci', '--no-audit', '--no-fund'], ['npm', 'run', 'build']" in _js[0]["setup"][4])
_go0 = [r for r in _go if r["corpus"] == S0]
_go3 = [r for r in _go if r["corpus"] == S3N]
_go3i = [r for r in _go if r["corpus"] == S3I]
t("a2a card: the Go SDK's verifier is built from the board's adapter inside the SDK's own module and runs on this repository's copy of s0",
  len(_go) == 3 and len(_go0) == 1 and _go0[0]["parse"] == "a2a_card_readings" and _go0[0]["readings"] == ["*"] and _go0[0]["total"] == 5
  and _go0[0]["cmd"] == ["@impl/.tsunagi/a2a_go_card", _G + "s0-control", _G + "testkey_jwks.json"]
  and _go0[0]["setup"][-1] == "@board/adapters/a2a_go_card/main.go" and "'go', 'build'" in _go0[0]["setup"][4])
t("a2a card: the same Go build runs on s3 as served, so a field AgentCard does not define stays in what is checked: unknown-retain",
  len(_go3) == 1 and _go3[0]["parse"] == "a2a_card_readings" and _go3[0]["readings"] == ["unknown-retain"] and _go3[0]["total"] == 13
  and _go3[0]["cmd"] == ["@impl/.tsunagi/a2a_go_card", _G + "s3-unknown-fields", _G + "testkey_jwks.json"]
  and _go3[0]["setup"] == _go0[0]["setup"])
t("a2a card: the same Go call on s3-unknown-isolated, under the same reading (unknown-retain), 4 cases",
  len(_go3i) == 1 and _go3i[0]["readings"] == ["unknown-retain"] and _go3i[0]["total"] == 4
  and _go3i[0]["cmd"] == ["@impl/.tsunagi/a2a_go_card", _G + "s3-unknown-isolated", _G + "testkey_jwks.json"]
  and _go3i[0]["setup"] == _go0[0]["setup"])
_gosrc = open(os.path.join(rb.HERE, "adapters", "a2a_go_card", "main.go"), encoding="utf-8").read()
t("a2a go adapter: Verify once per signature on the bytes as served, the test key set only, no network, errors kept apart from verdicts",
  "verifier.Verify(context.Background(), v.ServedCard, &card.Signatures[i])" in _gosrc and "a2acrypto.KeyResolverFunc" in _gosrc
  and "net/http" not in _gosrc and 'r.Error = "signatures: "' in _gosrc and "r.Admitted = &admitted" in _gosrc)
_dn = [i for i in impls if i["id"] == "a2aproject-a2a-dotnet"]
_dn_runs = {(r["parse"], r["corpus"]): r for r in (_dn[0]["runs"] if _dn else [])}
_dn_board, _dn_own = _dn_runs.get(("a2a_card_readings", S0), {}), _dn_runs.get(("dotnet_test", S0), {})
_dn_s3 = _dn_runs.get(("a2a_card_readings", S3N), {})
_dn_s3i = _dn_runs.get(("a2a_card_readings", S3I), {})
t("a2a card: the .NET rows are the SDK's own tests and the board's adapter on s0, and the same adapter on s3 as served: unknown-retain",
  sorted(_dn_runs) == sorted([("dotnet_test", S0), ("a2a_card_readings", S0), ("a2a_card_readings", S3N), ("a2a_card_readings", S3I)])
  and _dn_s3.get("setup") == _dn_board.get("setup") and _dn_s3.get("cmd", [])[:2] == _dn_board.get("cmd", [])[:2]
  and _dn_s3.get("cmd", [])[2:] == [_G + "s3-unknown-fields", _G + "testkey_jwks.json"]
  and _dn_s3.get("readings") == ["unknown-retain"] and _dn_s3.get("total") == 13)
t("a2a card: the same .NET call on s3-unknown-isolated, under the same reading (unknown-retain), 4 cases",
  _dn_s3i.get("setup") == _dn_board.get("setup") and _dn_s3i.get("cmd", [])[:2] == _dn_board.get("cmd", [])[:2]
  and _dn_s3i.get("cmd", [])[2:] == [_G + "s3-unknown-isolated", _G + "testkey_jwks.json"]
  and _dn_s3i.get("readings") == ["unknown-retain"] and _dn_s3i.get("total") == 4)
t("a2a card: the .NET SDK's own interop tests run beside the board's run, filtered to them, on one framework, 11 of 11",
  _dn_own.get("corpus") == S0 and _dn_own.get("total") == 11 and "--filter" in _dn_own.get("cmd", [])
  and _dn_own["cmd"][_dn_own["cmd"].index("-f") + 1] == "net10.0" and "--no-build" in _dn_own["cmd"]
  and _dn_own.get("setup", [])[:2] == ["dotnet", "build"])
t("a2a card: both .NET builds keep warnings as warnings, so an analyzer rule a newer SDK adds cannot stop the measurement",
  "-p:TreatWarningsAsErrors=false" in _dn_own.get("setup", []) and "-p:TreatWarningsAsErrors=false" in _dn_board.get("setup", []))
t("a2a card: the .NET adapter is built from the board against the SDK's checkout, its output written into the checkout",
  _dn_board.get("setup", [])[:3] == ["dotnet", "build", "@board/adapters/a2a_dotnet_card/A2aDotnetCard.csproj"]
  and "-p:ImplDir=@impl" in _dn_board["setup"] and _dn_board["setup"][_dn_board["setup"].index("-o") + 1].startswith("@impl/")
  and _dn_board.get("cmd", [""])[1] == _dn_board["setup"][_dn_board["setup"].index("-o") + 1] + "/A2aDotnetCard.dll")
t("a2a card: the .NET adapter reads this repository's copy of s0, and the test key beside it",
  _dn_board.get("cmd", [])[2:] == ["@hs/workers/a2a-card-sign/interop-matrix/vectors/a2a-card-sign-v01/s0-control",
                                   "@hs/workers/a2a-card-sign/interop-matrix/vectors/a2a-card-sign-v01/testkey_jwks.json"]
  and _dn_board.get("readings") == ["*"] and _dn_board.get("total") == 5)
_props = open(os.path.join(rb.HERE, "adapters", "a2a_dotnet_card", "Directory.Build.props"), encoding="utf-8").read()
_proj = open(os.path.join(rb.HERE, "adapters", "a2a_dotnet_card", "A2aDotnetCard.csproj"), encoding="utf-8").read()
t("a2a card: nothing of the .NET build is written beside the adapter (the board guards tools/tsunagi)",
  "<BaseIntermediateOutputPath>$([MSBuild]::EnsureTrailingSlash('$(ImplDir)'))" in _props
  and '<ProjectReference Include="$(ImplDir)/src/A2A/A2A.csproj" />' in _proj and "PackageReference" not in _proj)
_prog = open(os.path.join(rb.HERE, "adapters", "a2a_dotnet_card", "Program.cs"), encoding="utf-8").read()
t("a2a card: the .NET adapter verifies the card as served with ES256 only and keeps errors apart from verdicts",
  "AgentCardSigning.VerifyAsync(served, resolve, options)" in _prog and 'AllowedAlgorithms = ["ES256"]' in _prog
  and 'r["admitted"] = asServed.IsVerified;' in _prog and 'r["error"] = "verify: "' in _prog and "http" not in _prog.lower())
t("a2a card: the Python and .NET SDKs are a pair the board compares case by case on s0",
  any(p["corpus"] == S0 and {p["a"], p["b"]} == {"a2aproject-a2a-python", "a2aproject-a2a-dotnet"} and p.get("scored_by") == "board"
      for p in json.load(open(os.path.join(rb.HERE, "implementations.json"), encoding="utf-8"))["pairs"]))
t("a2a card: every such run names a pinned group, counts all of its cases, and declares readings every case answers",
  all(r["corpus"] in rb.A2A_CARD_CORPORA and r["total"] == len(rb.load_a2a_card_corpus(r["corpus"])[0])
      and r["readings"] and all(rb.a2a_card_want(c, rd) for c in rb.load_a2a_card_corpus(r["corpus"])[0].values() for rd in r["readings"])
      for i, r in a2a_runs))
_py = {r["corpus"]: r for i, r in a2a_runs if i["id"] == "a2aproject-a2a-python"}
t("a2a card: the Python SDK runs through the board's adapter in its own environment, on this repository's copy of s0, and on s3"
  " read the way its client reads a card it has fetched: unknown-exclude",
  sorted(_py) == sorted([S0, S3N, S3I])
  and all(r["cmd"][:6] == ["uv", "run", "-q", "python", "-I", "@board/adapters/a2a_sdk_card.py"] for r in _py.values())
  and _py[S0]["cmd"][6:] == [_G + "s0-control", _G + "testkey_jwks.json"] and _py[S0]["readings"] == ["*"]
  and _py[S3N]["cmd"][6:] == [_G + "s3-unknown-fields", _G + "testkey_jwks.json", "resolver"]
  and _py[S3N]["readings"] == ["unknown-exclude"] and _py[S3N]["total"] == 13 and _py[S3N]["setup"] == _py[S0]["setup"]
  and _py[S3I]["cmd"][6:] == [_G + "s3-unknown-isolated", _G + "testkey_jwks.json", "resolver"]
  and _py[S3I]["readings"] == ["unknown-exclude"] and _py[S3I]["total"] == 4 and _py[S3I]["setup"] == _py[S0]["setup"])
t("a2a card: Probity's runs name the frozen copy the board checks byte for byte",
  all(r.get("upstream", "").startswith(r["cwd"] + "/") for i, r in a2a_runs if i["id"] == "probity-a2a-card-readers"))
t("a2a card: the referee is one the board scores itself", "a2a_card_readings" in rb.BOARD_SCORED)
saved = rb.A2A_CARD_DIR
rb.A2A_CARD_DIR = os.path.join(rb.ROOT, "no-such-directory-for-this-test")
try:
    with tempfile.TemporaryDirectory(prefix="tsunagi-a2a-none-") as td:
        rows, _, _, _ = rb.run_board({"implementations": [], "pairs": []}, td)
    t("a2a card: a run with no A2A row does not read the vectors (someone else's CI checks out the board without them)", rows == [])
except OSError:
    t("a2a card: a run with no A2A row does not read the vectors (someone else's CI checks out the board without them)", False)
finally:
    rb.A2A_CARD_DIR = saved
t("integrity: the a2a-card-sign vectors are guarded like the corpora",
  os.path.join(rb.A2A_CARD_DIR, "s3-unknown-fields", "S3-001.json") in rb.snapshot())

# The SDK adapter's report(), with stand-ins for the SDK's parser, card type, verifier and key class (none of the SDK's
# code runs here): it decides nothing. The stand-ins pick their behaviour by the whole served card (S0-001 and
# S0-REJECT-005 carry the same deterministic signature; the second card was edited after signing).
class _SigErr(Exception): pass
class _NoSig(_SigErr): pass
class _Invalid(_SigErr): pass
def _card_key(card):
    return json.dumps(card, sort_keys=True)
_key_of = {cid: _card_key(json.loads(c["raw"])["served_card"]) for cid, c in c0.items()}
_act = {_key_of["S0-002"]: _NoSig("no signatures"), _key_of["S0-003"]: KeyError("boom"),
        _key_of["S0-REJECT-005"]: _Invalid("No valid signature found")}
_seen = []
def _make_verifier(provide, algs):
    def v(card):
        e = _act.get(_card_key(card))
        if e is not None:
            raise e
        _seen.append((provide("hs-interop-test-v1", None)["kid"], algs))
    return v
_canon_of = {_key_of[cid]: bytes.fromhex(json.loads(c["raw"])["canonical_utf8_hex"]).decode("utf-8") for cid, c in c0.items()}
_signing = types.SimpleNamespace(SignatureVerificationError=_SigErr, create_signature_verifier=_make_verifier,
                                 _canonicalize_agent_card=lambda card: _canon_of[_card_key(card)])
ad = _by_path("a2a_sdk_card", "tools/tsunagi/adapters/a2a_sdk_card.py")
_keys = json.loads(k0)["keys"]
rep = ad.report(os.path.join(rb.A2A_CARD_DIR, "s0-control"), _keys, lambda d, card: copy.deepcopy(d), dict, _signing, lambda k: k)
got = {x["id"]: x for x in rep["results"]}
t("a2a sdk adapter: returns is admitted, a SignatureVerificationError is a refusal with its class, anything else an error",
  got["S0-001"].get("admitted") is True and got["S0-004"].get("admitted") is True
  and got["S0-002"].get("admitted") is False and got["S0-002"]["refusal"] == "_NoSig"
  and got["S0-REJECT-005"].get("admitted") is False and got["S0-REJECT-005"]["refusal"] == "_Invalid"
  and "admitted" not in got["S0-003"] and got["S0-003"]["error"].startswith("verify: KeyError"))
t("a2a sdk adapter: it asks for ES256 and finds the key by kid in the test key set only",
  _seen and all(s == ("hs-interop-test-v1", ["ES256"]) for s in _seen))
t("a2a sdk adapter: it reads every case of the group, records the canonical digest, and the board scores what it printed",
  sorted(got) == sorted(c0) and all(len(x.get("canonical_sha256", "")) == 64 for x in got.values())
  and rb.score_a2a_card(c0, k0, rep, R0, None, 5)["reproduced"] == 3)
def _bad_parse(d, card):
    raise ValueError("unknown field")
rep = ad.report(os.path.join(rb.A2A_CARD_DIR, "s0-control"), _keys, _bad_parse, dict, _signing, lambda k: k)
t("a2a sdk adapter: a card the SDK cannot read is an error, not a verdict",
  all("admitted" not in x and x["error"].startswith("ParseDict: ValueError") for x in rep["results"])
  and rb.score_a2a_card(c0, k0, rep, R0, None, 5)["reproduced"] == 0 and "parse" not in rep)
_handed = []
def _fake_parse_agent_card(d):   # like the SDK's reader, it changes the dict it is given
    _handed.append(d)
    d.pop("description", None)
    return d
_src = json.loads(c3["S3-001"]["raw"])["served_card"]
_before = json.dumps(_src, sort_keys=True)
_out = ad.resolver_parse(_fake_parse_agent_card)(_src, None)
t("a2a sdk adapter: the word resolver reads each card with the SDK's parse_agent_card on a copy, so the case is not changed",
  json.dumps(_src, sort_keys=True) == _before and _handed and _handed[0] is not _src and _out is _handed[0])
def _bad_resolve(d, card):
    raise ValueError("not a card")
rep = ad.report(os.path.join(rb.A2A_CARD_DIR, "s3-unknown-fields"), _keys, _bad_resolve, dict, _signing, lambda k: k, "parse_agent_card")
t("a2a sdk adapter: under the resolver a card it cannot read is an error named by that reader, and the report names the reader",
  len(rep["results"]) == 13 and all("admitted" not in x and x["error"].startswith("parse_agent_card: ValueError") for x in rep["results"])
  and rep.get("parse") == "parse_agent_card")
t("a2a sdk adapter: a third argument other than the word resolver stops before the SDK is imported",
  ad.main("no-group", "no-key", "served") == 2)
t("a2a sdk adapter: the SDK is imported only when the board runs it", "a2a" not in sys.modules)

# The JS SDK's adapter, run with Node on a stand-in SDK written here (none of the SDK's code runs). The stand-in logs
# with console.debug as the SDK does, refuses S0-002 with the SDK's own message, throws a TypeError on S0-003, and
# refuses a card whose description is not S0-001's (S0-REJECT-005 carries S0-001's signature over an edited card).
import shutil, subprocess
_node = shutil.which("node")
if _node:
    _fake = """export function verifyAgentCardSignature(retrieve) {
  return async (card) => {
    console.debug('Signature verification on entry was not successful: {"noise": true}');
    const key = await retrieve('hs-interop-test-v1', 'https://example.com/jwks.json');
    if (!key || key.kid !== 'hs-interop-test-v1') throw new Error('wrong key');
    const sig = card.signatures[0].signature.slice(0, 12);
    if (sig === %s) throw new Error('No valid signatures found on agent card.');
    if (sig === %s) throw new TypeError('boom');
    if (card.description !== %s) throw new Error('No valid signatures found on agent card.');
  };
}
""" % tuple(json.dumps(x) for x in (json.loads(c0["S0-002"]["raw"])["served_card"]["signatures"][0]["signature"][:12],
                                     json.loads(c0["S0-003"]["raw"])["served_card"]["signatures"][0]["signature"][:12],
                                     json.loads(c0["S0-001"]["raw"])["served_card"]["description"]))
    with tempfile.TemporaryDirectory(prefix="tsunagi-js-sdk-") as td:
        os.makedirs(os.path.join(td, "dist"))
        open(os.path.join(td, "package.json"), "w").write('{"type": "module"}\n')
        open(os.path.join(td, "dist", "index.js"), "w").write(_fake)
        p = subprocess.run([_node, os.path.join(rb.HERE, "adapters", "a2a_js_card.mjs"), td, os.path.join(rb.A2A_CARD_DIR, "s0-control"),
                            os.path.join(rb.A2A_CARD_DIR, rb.A2A_CARD_KEY)], capture_output=True, text=True, timeout=120)
    try:
        rep = json.loads(p.stdout)
    except ValueError:
        rep = None
    t("a2a js adapter: what the SDK logs with console.debug stays off standard output, so the report is the whole of it",
      p.returncode == 0 and rep is not None)
    got = {x["id"]: x for x in (rep or {}).get("results", [])}
    t("a2a js adapter: returning is admitted, the SDK's own refusals are false with its message, anything else an error",
      got.get("S0-001", {}).get("admitted") is True and got.get("S0-004", {}).get("admitted") is True
      and got.get("S0-002", {}).get("admitted") is False and got["S0-002"]["refusal"] == "No valid signatures found on agent card."
      and got.get("S0-REJECT-005", {}).get("admitted") is False
      and "admitted" not in got.get("S0-003", {"admitted": 1}) and got["S0-003"]["error"] == "verify: TypeError: boom")
    t("a2a js adapter: it reads every case of the group and the board scores what it printed",
      sorted(got) == sorted(c0) and rb.score_a2a_card(c0, k0, rep, R0, None, 5)["reproduced"] == 3)
else:
    print("skip the JS adapter's offline run (node is not installed)")

# ---- the ledger's nightly VLC-1 grade (ledger_vlc.py; offline: a made-up ledger, proofs, headers, a stand-in checker) ----
import ledger_vlc_test
ledger_vlc_test.run(t)
row = rb.LEDGER_VLC.run(get=lambda url, limit: (503, b""))
t("ledger: run_board loads ledger_vlc beside it, and a night it cannot reach is not run", row["status"] == "not_run" and "HTTP 503" in row["reason"])
lb = {"measured_at": "2026-11-28T18:41:00Z", "runs": [], "ledger_vlc": row}
h = rb.update_history(None, lb)
h = rb.update_history(h, {"measured_at": "2026-11-29T18:41:00Z", "runs": []})
t("history: a run without the ledger row (--only) keeps the ledger's nights as they were", len(h.get("ledger_vlc", [])) == 1)
for i in range(rb.HISTORY_KEEP + 3):
    h = rb.update_history(h, dict(lb, measured_at="2026-12-%02dT18:41:00Z" % (i % 28 + 1)))
t("history: the ledger keeps the last HISTORY_KEEP nights", len(h["ledger_vlc"]) == rb.HISTORY_KEEP and h["ledger_vlc"][-1]["status"] == "not_run")
base = {"board_sha256": "x", "measured_at": "t", "summary": {"passed": 0, "runs": 0, "outside_passed": 0}, "implementations": {},
        "runs": [], "pairs": [], "differential": None}
t("board markdown: the ledger section is there when the board ran it, and only then",
  "## The ledger, graded by an outside checker" in rb.to_md(dict(base, ledger_vlc=row), h)
  and "Tonight: not run: the checker wheel could not be fetched (HTTP 503)" in rb.to_md(dict(base, ledger_vlc=row), h)
  and "## The ledger" not in rb.to_md(base, h))

# FROM_TEAM_811c H5: an outside row that writes its answers in many-byte characters must not push the board past the six
# job outputs the score job hands it on in (plan_board.py --parts 6), or the keep job falls back to an artifact.
import json, random, time
import plan_board as pb
t("fit: the budget leaves room in the score job's six outputs (with board_sha256 and the file's last line)",
  rb.BOARD_PACKED_BUDGET + 2000 <= 6 * pb.PART_CHARS)
t("fit: the six outputs and the score job's other outputs stay inside GitHub's 1 MB of outputs per job, counted in UTF-16",
  2 * (6 * pb.PART_CHARS + 1000) <= 1000000)
cjk = random.Random(811).choices([chr(c) for c in range(0x4E00, 0x9FA5)], k=90000)
wide = rb.tidy({"runs": [{"implementation": "x", "ours": False, "per_vector": {"c1": {"ok": True, "result": "".join(cjk)[:1999], "want": "w"},
                                                                         **{"k%d" % i: {"result": "".join(cjk[i * 1900:(i + 1) * 1900])} for i in range(1, 47)}}}],
                "implementations": {}})
t("tidy: a per_vector is measured in bytes, so 90,000 three-byte characters (270 KB) are past PER_RUN_KEEP",
  set(wide["runs"][0]["per_vector"]) == {"..."} and "bytes" in wide["runs"][0]["per_vector"]["..."])


def honest_rows(n):
    return [{"implementation": "ours-%d" % i, "corpus": "c", "ours": True, "passed": True,
             "per_vector": {"v%03d" % j: {"ok": True, "result": "accepted [] [x]", "want": "accepted [] [x]"} for j in range(200)}}
            for i in range(n)]


def hostile_row(name, seed):
    chars = random.Random(seed).choices([chr(c) for c in range(0x4E00, 0x9FA5)], k=84000)   # about 252 KB: under PER_RUN_KEEP
    return {"implementation": name, "corpus": "c", "ours": False, "passed": True, "reproduced": 3, "of": 3,
            "per_vector": {"".join(chars[i:i + 200]): {"ok": True, "result": "".join(chars[i + 200:i + 400])} for i in range(0, 83600, 400)}}


small = {"schema": "hs-tsunagi-board-v1", "runs": honest_rows(3), "implementations": {}, "pairs": [], "differential": None}
before = json.dumps(small, sort_keys=True)
t("fit: a board that packs within the budget is left exactly as it was", json.dumps(rb.fit(small), sort_keys=True) == before)
t("fit: one such row is within what tidy lets a row keep (PER_RUN_KEEP, in bytes)",
  len(json.dumps(hostile_row("evil-0", 0)["per_vector"], ensure_ascii=False).encode()) <= rb.PER_RUN_KEEP)
big = {"schema": "hs-tsunagi-board-v1", "runs": honest_rows(20) + [hostile_row("evil-1", 1), hostile_row("evil-2", 2), hostile_row("evil-3", 3)],
       "implementations": {}, "pairs": [], "differential": None}
honest_before = json.dumps([r for r in big["runs"] if r["ours"]], sort_keys=True)
t("fit: three outside rows of random many-byte answers would not fit by themselves", rb.packed_len(big) > rb.BOARD_PACKED_BUDGET)
fitted = rb.fit(big, rb.BOARD_PACKED_BUDGET)
t("fit: after fit the board packs within the budget", rb.packed_len(fitted) <= rb.BOARD_PACKED_BUDGET)
t("fit: rows of this project are never cut", json.dumps([r for r in fitted["runs"] if r["ours"]], sort_keys=True) == honest_before)
cut = [r for r in fitted["runs"] if not r["ours"] and set(r["per_vector"]) == {"..."}]
t("fit: only outside answers are cut, to a note that says so, and each row's counts stay",
  cut and all("cut so the board fits" in r["per_vector"]["..."] and r["reproduced"] == 3 and r["passed"] for r in cut))
t("fit: it cuts no more than it must (largest first, stops once the board fits)",
  len(cut) < 3 or rb.packed_len({**fitted, "runs": [r for r in fitted["runs"] if r["ours"]]}) > rb.BOARD_PACKED_BUDGET)
ours_only = {"schema": "hs-tsunagi-board-v1", "runs": honest_rows(2), "implementations": {}, "pairs": [], "differential": None}
t("fit: a board of only our rows is never cut, even past a tiny budget (it then travels as the artifact)",
  json.dumps(rb.fit(ours_only, 10), sort_keys=True) == json.dumps(ours_only, sort_keys=True))
packed_text, _ = pb.pack(rb.board_bytes(fitted))
t("fit: packed_len is the length plan_board.py --pack gives the same bytes", rb.packed_len(fitted) == len(packed_text))

# score-job time: the fetches of commits whose files the board reads share one budget
ok_, why_ = rb.fetch_commit("https://github.com/a/b", "/nonexistent-tsunagi-test", "a" * 40, timeout=0)
t("fetch: a fetch with no time left is refused before git runs, with the reason", not ok_ and "ran out of the 0 seconds" in why_)
saved = (rb.TAPES, rb.REPLAY_DEADLINE, rb.HEADS)
rb.TAPES = {"far": {"head": {"commit": "b" * 40}}}
rb.HEADS = None
rb.REPLAY_DEADLINE = time.monotonic() - 1
info = {}
got = rb._replay_clone({"id": "far", "repo": "https://github.com/a/b", "pin": "b" * 40, "runs": [{"upstream": "x"}]}, "/nonexistent-tsunagi-test", info)
t("replay: past the scoring job's fetch budget a row that needs its files is not run, with the reason, and nothing is fetched",
  got is None and "used its 30 minutes" in (info.get("clone_error") or "") and "far" in rb.REPLAY_REASON)
rb.TAPES, rb.REPLAY_DEADLINE, rb.HEADS = saved

# 2026-12-09: #196 changed the a2a-card-sign-v01 s3 group, and none of these offline checks ran on it, because
# tsunagi-preview started only on tools/tsunagi. Every corpus the board guards must start them.
import fnmatch, re
_wf = open(os.path.join(rb.ROOT, ".github", "workflows", "tsunagi-preview.yml"), encoding="utf-8").read()
_paths = re.findall(r'^\s+- "([^"]+)"', _wf.split("\npermissions:")[0], re.M)
_missing = [os.path.relpath(g, rb.ROOT).replace(os.sep, "/") for g in rb.GUARDED
            if not any(fnmatch.fnmatch(os.path.relpath(g, rb.ROOT).replace(os.sep, "/") + "/x", p) for p in _paths)]
t("preview: a pull request that changes any corpus the board guards runs these checks (paths cover GUARDED: %s)" % (_missing or "all"),
  len(rb.GUARDED) > 0 and not _missing)

# 2026-12-09: in a run the board scored, a case answered with exactly the value it wanted is written as {"ok": true}.
import copy
_d = "sha256:" + hashlib.sha256(b"x").hexdigest()
_cb = {"runs": [
    {"implementation": "board-row", "ours": True, "scored_by": "board", "per_vector": {
        "same": {"ok": True, "reason": None, "result": _d, "want": _d},
        "miss": {"ok": False, "reason": None, "result": "sha256:" + "cd" * 32, "want": _d},
        "form": {"ok": True, "result": "abc", "want": "one of the forms the case names"},
        "none": {"ok": True, "result": None, "want": None},
        "note": "not an entry"}},
    {"implementation": "outside-row", "ours": False, "scored_by": "board", "per_vector": {"same": {"ok": True, "result": 3, "want": 3}}},
    {"implementation": "self-scored", "ours": False, "scored_by": "implementation", "per_vector": {"same": {"ok": True, "result": 3, "want": 3}}},
    {"implementation": "cut", "ours": False, "scored_by": "board", "per_vector": {"...": "the answers were cut"}},
    {"implementation": "no-pv", "ours": False, "scored_by": "board"}]}
_ca = rb.compact(copy.deepcopy(_cb))
_pv = _ca["runs"][0]["per_vector"]
t("compact: a case answered with exactly the value it wanted keeps ok and its other fields, without result and want",
  _pv["same"] == {"ok": True, "reason": None} and _ca["runs"][1]["per_vector"]["same"] == {"ok": True})
t("compact: a case that did not reproduce keeps its answer and the wanted value", _pv["miss"] == _cb["runs"][0]["per_vector"]["miss"])
t("compact: an ok case whose want names a set of answers, or whose answer is null, keeps both",
  _pv["form"] == _cb["runs"][0]["per_vector"]["form"] and _pv["none"] == _cb["runs"][0]["per_vector"]["none"])
t("compact: a run the implementation scored itself, a cut run, a run with no answers and values that are not cases stay as they were",
  _ca["runs"][2:] == _cb["runs"][2:] and _pv["note"] == "not an entry")
t("compact: counts and verdicts stay, and running it twice changes nothing more",
  json.dumps(rb.compact(copy.deepcopy(_ca)), sort_keys=True) == json.dumps(_ca, sort_keys=True)
  and all(_ca["runs"][0]["per_vector"][k]["ok"] == _cb["runs"][0]["per_vector"][k]["ok"] for k in ("same", "miss", "form", "none")))
_big = {"runs": [{"implementation": "digests", "ours": True, "scored_by": "board", "per_vector": {
    "v%d" % i: {"ok": True, "reason": None, "result": "sha256:" + hashlib.sha256(b"%d" % i).hexdigest(),
                "want": "sha256:" + hashlib.sha256(b"%d" % i).hexdigest()} for i in range(400)}}],
    "pairs": [], "implementations": {}}
t("compact: a run of 400 reproduced digests packs to under a fifth", rb.packed_len(rb.compact(copy.deepcopy(_big))) * 5 < rb.packed_len(_big))
_src = open(os.path.join(rb.HERE, "run_board.py"), encoding="utf-8").read()
t("compact: the board is compacted after its pairs are made (pairs read the full answers)",
  "fit(clean(tidy(compact(board))))" in _src and _src.index('"pairs": pairs') < _src.index("fit(clean(tidy(compact(board))))"))

print("")
if fail:
    print("FAIL %d (tsunagi)" % fail); sys.exit(1)
print("ALL PASS (tsunagi: how each implementation's output is read)")
