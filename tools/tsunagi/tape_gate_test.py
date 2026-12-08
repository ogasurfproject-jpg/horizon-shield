#!/usr/bin/env python3
"""Offline: which tapes tape_gate.py lets the scoring job replay. Every case is a run's jobs and their logs, written to
a temp dir; nothing is fetched. A tape travels only inside its own job's log (TSUNAGI_TAPE_PART lines and one
TSUNAGI_TAPE line), as run_board.py --record prints it."""
import base64, gzip, hashlib, json, os, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tape_gate as tg  # noqa: E402

FAILS = []
TS = "2026-12-08T18:59:49.1234567Z "


def t(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    if not ok:
        FAILS.append(name)


def tape(iid, body="x"):
    return json.dumps({"schema": "hs-tsunagi-tape-v1", "implementation": iid, "body": body}).encode()


def sha(b):
    return hashlib.sha256(b).hexdigest()


def printed(iid, raw, chunk=40, sha_of=None):
    """The lines run_board.py --record prints for a tape, with GitHub's timestamps."""
    b = base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()
    parts = [b[i:i + chunk] for i in range(0, len(b), chunk)]
    lines = ["TSUNAGI_TAPE_PART %s %d/%d %s" % (iid, i, len(parts), c) for i, c in enumerate(parts, 1)]
    lines.append("TSUNAGI_TAPE %s %s" % (iid, sha(sha_of if sha_of is not None else raw)))
    return "".join(TS + x + "\n" for x in lines)


def run_case(jobs, logs, ids):
    with tempfile.TemporaryDirectory(prefix="tsunagi-gate-") as td:
        jp = os.path.join(td, "jobs.tsv")
        with open(jp, "w", encoding="utf-8") as f:
            f.write("".join("%s\t%s\t%s\t%s\n" % j for j in jobs))
        os.makedirs(os.path.join(td, "logs"))
        for jid, text in logs.items():
            with open(os.path.join(td, "logs", "%s.txt" % jid), "w", encoding="utf-8") as f:
                f.write(text)
        ok, refused = tg.gate(ids, tg.read_jobs(jp), os.path.join(td, "logs"), os.path.join(td, "out"))
        kept = {n[:-5]: open(os.path.join(td, "out", n), "rb").read() for n in os.listdir(os.path.join(td, "out")) if not n.startswith("_")}
        written = json.load(open(os.path.join(td, "out", "_refused.json"), encoding="utf-8"))
        return ok, refused, kept, written


A, B = tape("a"), tape("b")
jobs = [("11", "plan", "completed", "success"), ("21", "impl (a)", "completed", "success"), ("22", "impl (b)", "completed", "success")]
logs = {"21": "﻿" + TS + "##[group]Run python3 tools/tsunagi/run_board.py --record\n" + printed("a", A),
        "22": printed("b", B)}
ok, refused, kept, written = run_case(jobs, logs, ["a", "b"])
t("gate: each tape rebuilt from its own job's log, byte for byte", ok == ["a", "b"] and kept == {"a": A, "b": B} and not refused)
t("gate: the refusals are written beside the tapes (none here)", written == {})

forged = tape("a", "forged by b")
ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": logs["22"] + printed("a", forged)}), ["a", "b"])
t("gate: a tape another job printed for a is never read; a's own log speaks for a", kept.get("a") == A and kept.get("b") == B)

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": logs["22"] + TS + "TSUNAGI_TAPE b %s\n" % sha(tape("b", "other"))}), ["a", "b"])
t("gate: a job that named two different records for its implementation is refused", "b" not in kept and "more than one record" in refused["b"])

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": logs["22"] + logs["22"]}), ["a", "b"])
t("gate: the same record printed twice is one record", kept.get("b") == B)

twice = printed("b", B, chunk=40) + printed("b", B, chunk=30)
ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": twice}), ["a", "b"])
t("gate: a record printed twice in different pieces is refused, not chosen between", "b" not in kept and "differently" in refused["b"])

lines = logs["22"].splitlines(True)
bad = "".join(x if not x.startswith(TS + "TSUNAGI_TAPE_PART b 2/") else x[:-5] + "AAAA\n" for x in lines) + logs["22"]
ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": bad}), ["a", "b"])
t("gate: two different texts for one part are refused", "b" not in kept and "differently" in refused["b"])

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": "".join(x for x in lines if " 2/" not in x)}), ["a", "b"])
t("gate: a record with a part missing is refused", "b" not in kept and "parts of its record" in refused["b"])

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": TS + "TSUNAGI_TAPE_PART b 1/1 bm90IGd6aXA=\n" + TS + "TSUNAGI_TAPE b %s\n" % sha(B)}), ["a", "b"])
t("gate: parts that are not a gzip'd tape are refused", "b" not in kept and "does not decode" in refused["b"])

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": printed("b", B, sha_of=tape("b", "named"))}), ["a", "b"])
t("gate: a record whose bytes are not the ones its job named is refused", "b" not in kept and "not the one its job named" in refused["b"])

ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": TS + "TSUNAGI_TAPE_TOO_LARGE b 99999999\n" + TS + "TSUNAGI_TAPE b %s\n" % sha(B)}), ["a", "b"])
t("gate: a record its own job could not print (too large) is refused", "b" not in kept and "larger" in refused["b"])

ok, refused, kept, _ = run_case(jobs, {"21": logs["21"], "22": TS + "something else\n"}, ["a", "b"])
t("gate: a job that printed no record is refused, with its conclusion", "b" not in kept and "printed no record" in refused["b"] and "success" in refused["b"])

ok, refused, kept, _ = run_case(jobs, {"21": logs["21"]}, ["a", "b"])
t("gate: a job whose log could not be read is refused", "b" not in kept and "log could not be read" in refused["b"])

ok, refused, kept, _ = run_case(jobs[:2], logs, ["a", "b"])
t("gate: an implementation with no job of its own in this run is refused", "b" not in kept and "no job" in refused["b"])

ok, refused, kept, _ = run_case(jobs + [("23", "impl (b)", "completed", "success")], dict(logs, **{"23": logs["22"]}), ["a", "b"])
t("gate: two jobs with one implementation's name are refused, not chosen between", "b" not in kept and "more than one" in refused["b"])

ok, refused, kept, _ = run_case(jobs + [("24", "impl (../x)", "completed", "success")], logs, ["a", "../x"])
t("gate: an id that is not an implementation id is refused before any path is built", "../x" in refused and "not an implementation id" in refused["../x"])

echoed = "".join(TS + "echo '" + x[len(TS):].rstrip("\n") + "'\n" for x in lines)
ok, refused, kept, _ = run_case(jobs, dict(logs, **{"22": echoed}), ["a", "b"])
t("gate: record lines inside another line (an echoed command) are not a record", "b" not in kept)

keep_max = tg.MAX_TAPE
tg.MAX_TAPE = 10
ok, refused, kept, _ = run_case(jobs, logs, ["a", "b"])
tg.MAX_TAPE = keep_max
t("gate: a record that decompresses past what the board reads is refused (no gzip bomb)", not kept and all("larger" in v for v in refused.values()))

t("gate: GitHub's timestamped line, a BOM, and a bare line are all read",
  all(tg.LINE.match(x) for x in ["﻿" + TS + "TSUNAGI_TAPE a " + "0" * 64, TS + "TSUNAGI_TAPE a " + "0" * 64 + "\r",
                                 "TSUNAGI_TAPE a.b_c-1 " + "f" * 64]))
t("gate: a short or upper-case sha is not a record line",
  not tg.LINE.match(TS + "TSUNAGI_TAPE a " + "0" * 63) and not tg.LINE.match(TS + "TSUNAGI_TAPE a " + "A" * 64))

with tempfile.TemporaryDirectory(prefix="tsunagi-gate-cli-") as td:
    with open(os.path.join(td, "ids.json"), "w") as f:
        json.dump(["a", "b", "c"], f)
    with open(os.path.join(td, "jobs.tsv"), "w") as f:
        f.write("21\timpl (a)\tcompleted\tsuccess\n")
    os.makedirs(os.path.join(td, "logs"))
    with open(os.path.join(td, "logs", "21.txt"), "w") as f:
        f.write(printed("a", A))
    args = ["--ids", os.path.join(td, "ids.json"), "--jobs", os.path.join(td, "jobs.tsv"), "--logs", os.path.join(td, "logs"),
            "--out", os.path.join(td, "out")]
    t("gate: one record of three is kept, and with no floor the step goes on", tg.main(args) == 0)
    t("gate: one record of three is under half: the step ends red and the board is not scored", tg.main(args + ["--min-share", "0.5"]) == 2)
    t("gate: one of three is at a floor of a third", tg.main(args + ["--min-share", "0.33"]) == 0)

print()
if FAILS:
    print("FAILED: %d" % len(FAILS))
    sys.exit(1)
print("ALL PASS (tsunagi: which tapes the scoring job replays)")
