#!/usr/bin/env python3
"""Offline: which tapes tape_gate.py lets the scoring job replay. Every case is a run's jobs, their logs and the
artifacts handed over, written to a temp dir; nothing is fetched."""
import hashlib, json, os, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tape_gate as tg  # noqa: E402

FAILS = []


def t(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    if not ok:
        FAILS.append(name)


def tape(iid, body="x"):
    return json.dumps({"schema": "hs-tsunagi-tape-v1", "implementation": iid, "body": body}).encode()


def sha(b):
    return hashlib.sha256(b).hexdigest()


def run_case(jobs, logs, tapes, ids):
    with tempfile.TemporaryDirectory(prefix="tsunagi-gate-") as td:
        jp = os.path.join(td, "jobs.tsv")
        with open(jp, "w", encoding="utf-8") as f:
            f.write("".join("%s\t%s\t%s\t%s\n" % j for j in jobs))
        os.makedirs(os.path.join(td, "logs"))
        for jid, text in logs.items():
            with open(os.path.join(td, "logs", "%s.txt" % jid), "w", encoding="utf-8") as f:
                f.write(text)
        for iid, raw in tapes.items():
            d = os.path.join(td, "tapes", "tape-" + iid)
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, iid + ".json"), "wb") as f:
                f.write(raw)
        ok, refused = tg.gate(ids, tg.read_jobs(jp), os.path.join(td, "logs"), os.path.join(td, "tapes"), os.path.join(td, "out"))
        kept = {n[:-5]: open(os.path.join(td, "out", n), "rb").read() for n in os.listdir(os.path.join(td, "out")) if not n.startswith("_")}
        written = json.load(open(os.path.join(td, "out", "_refused.json"), encoding="utf-8"))
        return ok, refused, kept, written


TS = "2026-12-08T18:59:49.1234567Z "
A, B = tape("a"), tape("b")
jobs = [("11", "plan", "completed", "success"), ("21", "impl (a)", "completed", "success"), ("22", "impl (b)", "completed", "success")]
logs = {"21": "﻿" + TS + "##[group]Run python3 tools/tsunagi/run_board.py --record\n" + TS + "TSUNAGI_TAPE a %s\n" % sha(A),
        "22": TS + "TSUNAGI_TAPE b %s\n" % sha(B)}
ok, refused, kept, written = run_case(jobs, logs, {"a": A, "b": B}, ["a", "b"])
t("gate: each tape whose sha256 its own job printed passes, byte for byte", ok == ["a", "b"] and kept == {"a": A, "b": B} and not refused)
t("gate: the refusals are written beside the tapes (none here)", written == {})

# b's job prints a line for a and hands over a forged tape as tape-a: only a's own job speaks for a
forged = tape("a", "forged by b")
logs2 = dict(logs, **{"22": logs["22"] + TS + "TSUNAGI_TAPE a %s\n" % sha(forged)})
ok, refused, kept, _ = run_case(jobs, logs2, {"a": forged, "b": B}, ["a", "b"])
t("gate: a tape another job printed a line for, and handed over in a's name, is refused", "a" not in kept and "not the one its job printed" in refused["a"])
t("gate: the other job's own tape still passes", kept.get("b") == B)

# b's job also printed a second line for its own id: two records, which one is b's? neither
logs3 = dict(logs, **{"22": logs["22"] + TS + "TSUNAGI_TAPE b %s\n" % sha(tape("b", "other"))})
ok, refused, kept, _ = run_case(jobs, logs3, {"a": A, "b": B}, ["a", "b"])
t("gate: a job that printed two different records for its implementation is refused", "b" not in kept and "more than one" in refused["b"])

# the same line twice is one record
logs4 = dict(logs, **{"22": logs["22"] + logs["22"]})
ok, refused, kept, _ = run_case(jobs, logs4, {"a": A, "b": B}, ["a", "b"])
t("gate: the same line printed twice is one record", kept.get("b") == B)

ok, refused, kept, _ = run_case(jobs, {"21": logs["21"], "22": TS + "something else\n"}, {"a": A, "b": B}, ["a", "b"])
t("gate: a job that printed no record is refused, with its conclusion", "b" not in kept and "printed no record" in refused["b"] and "success" in refused["b"])

ok, refused, kept, _ = run_case(jobs, {"21": logs["21"]}, {"a": A, "b": B}, ["a", "b"])
t("gate: a job whose log could not be read is refused", "b" not in kept and "log could not be read" in refused["b"])

ok, refused, kept, _ = run_case(jobs, logs, {"a": A}, ["a", "b"])
t("gate: a record that was not handed over is refused", "b" not in kept and "not handed over" in refused["b"])

ok, refused, kept, _ = run_case(jobs, logs, {"a": A, "b": tape("b", "overwritten")}, ["a", "b"])
t("gate: an artifact overwritten after its job printed is refused", "b" not in kept and "not the one its job printed" in refused["b"])

ok, refused, kept, _ = run_case(jobs[:2], logs, {"a": A, "b": B}, ["a", "b"])
t("gate: an implementation with no job of its own in this run is refused", "b" not in kept and "no job" in refused["b"])

ok, refused, kept, _ = run_case(jobs + [("23", "impl (b)", "completed", "success")], dict(logs, **{"23": logs["22"]}), {"a": A, "b": B}, ["a", "b"])
t("gate: two jobs with one implementation's name are refused, not chosen between", "b" not in kept and "more than one" in refused["b"])

ok, refused, kept, _ = run_case(jobs + [("24", "impl (../x)", "completed", "success")], logs, {"a": A}, ["a", "../x"])
t("gate: an id that is not an implementation id is refused before any path is built", "../x" in refused and "not an implementation id" in refused["../x"])

# a line only counts at the start of a log line, after GitHub's timestamp: an echoed command is not a record
logs5 = dict(logs, **{"22": TS + "echo 'TSUNAGI_TAPE b %s'\n" % sha(B)})
ok, refused, kept, _ = run_case(jobs, logs5, {"a": A, "b": B}, ["a", "b"])
t("gate: a record line inside another line (an echoed command) is not a record", "b" not in kept)

keep_max = tg.MAX_TAPE
tg.MAX_TAPE = 10
ok, refused, kept, _ = run_case(jobs, logs, {"a": A, "b": B}, ["a", "b"])
tg.MAX_TAPE = keep_max
t("gate: a record larger than the board reads is refused", not kept and all("larger" in v for v in refused.values()))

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
    os.makedirs(os.path.join(td, "logs")); os.makedirs(os.path.join(td, "tapes", "tape-a"))
    with open(os.path.join(td, "logs", "21.txt"), "w") as f:
        f.write(TS + "TSUNAGI_TAPE a %s\n" % sha(A))
    with open(os.path.join(td, "tapes", "tape-a", "a.json"), "wb") as f:
        f.write(A)
    args = ["--ids", os.path.join(td, "ids.json"), "--jobs", os.path.join(td, "jobs.tsv"), "--logs", os.path.join(td, "logs"),
            "--tapes", os.path.join(td, "tapes"), "--out", os.path.join(td, "out")]
    t("gate: one record of three is kept, and with no floor the step goes on", tg.main(args) == 0)
    t("gate: one record of three is under half: the step ends red and the board is not scored", tg.main(args + ["--min-share", "0.5"]) == 2)
    t("gate: one of three is at a floor of a third", tg.main(args + ["--min-share", "0.33"]) == 0)

print()
if FAILS:
    print("FAILED: %d" % len(FAILS))
    sys.exit(1)
print("ALL PASS (tsunagi: which tapes the scoring job replays)")
