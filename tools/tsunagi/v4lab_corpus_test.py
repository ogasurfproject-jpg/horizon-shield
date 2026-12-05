"""Offline checks of v4lab_corpus.py, its two adapters and the adapter of this project's own reader: python3 -I tools/tsunagi/v4lab_corpus_test.py [LAB_ZIP]

No network and none of the lab's code: the referee is given the lab's own answers, then answers broken one way at a time;
the adapters are run on a stand-in model written here. With the lab's zip (ERC8404_V4_LOCAL_20261204.zip) as the
argument, the pinned corpus file is also rebuilt from it and must come out byte for byte.
"""
import copy
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "erc8404-v4-lab-v0"
FAILS = []
COUNT = [0]


def check(what, cond, detail=""):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what + ("" if cond else "  " + str(detail)[-800:]))
    if not cond:
        FAILS.append(what)


def by_path(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def flip(h):
    return h[:-2] + ("00" if h[-2:] != "00" else "01")


def main(argv):
    v = by_path("v4lab_corpus_under_test", os.path.join(HERE, "v4lab_corpus.py"))
    cases, batch = v.load(NAME)
    C = v.read_pinned(NAME)
    rows = json.loads(batch)
    check("the pinned corpus loads: 109 rows, the lab's report contract", len(cases) == 109 and C["report_contract"] == "local illustrative report")
    check("the corpus names the lab's zip by commit and sha256",
          C["source"]["commit"] == v.SOURCE["commit"] and C["source"]["zip_sha256"] == v.SOURCE["zip_sha256"])
    check("the batch is the rows in the lab's replay bytes and carries no answer",
          batch.encode("utf-8") == v.batch_bytes(rows) and all(set(r).isdisjoint({"expected", "reportHex", "resultHex"}) for r in rows))
    check("the batch's row ids are the corpus's, in order", [r["id"] for r in rows] == list(cases))
    every = {k: dict(w) for k, w in cases.items()}
    r = v.score(NAME, cases, every, 109)
    check("the lab's own answers reproduce 109 of 109", r["reproduced"] == r["of"] == 109 and not r.get("problem"))
    first = next(iter(cases))
    for field, key in (("report", "reportHex"), ("trace", "trace")):
        bad = copy.deepcopy(every)
        bad[first][key] = flip(bad[first][key]) if key == "reportHex" else bad[first][key][:-1]
        r = v.score(NAME, cases, bad, 109)
        check("one %s changed: that row is not reproduced and the referee says what differs" % field,
              r["reproduced"] == 108 and r["per_vector"][first]["differs"] == [field], r["per_vector"][first])
    with_result = next(k for k, w in cases.items() if w["resultHex"] is not None)
    bad = copy.deepcopy(every)
    bad[with_result]["resultHex"] = flip(bad[with_result]["resultHex"])
    r = v.score(NAME, cases, bad, 109)
    check("one result byte changed: not reproduced", r["per_vector"][with_result]["differs"] == ["result"])
    bad = copy.deepcopy(every)
    bad[with_result]["resultHex"] = None
    check("a missing result where the lab has one: not reproduced", v.score(NAME, cases, bad, 109)["reproduced"] == 108)
    for label, answer in (("an error", {"error": "x"}), ("an extra key", dict(every[first], id=first)),
                          ("upper-case hex", dict(every[first], reportHex=every[first]["reportHex"].upper())),
                          ("a trace that is not a list", dict(every[first], trace="final-identities"))):
        bad = copy.deepcopy(every)
        bad[first] = answer
        r = v.score(NAME, cases, bad, 109)
        check("%s: not reproduced, with the problem named" % label,
              r["reproduced"] == 108 and r["per_vector"][first].get("problem"), r["per_vector"][first])
    bad = copy.deepcopy(every)
    del bad[first]
    bad["not-a-row"] = every[first]
    r = v.score(NAME, cases, bad, 109)
    check("a missing row counts against, an extra one is listed", r["reproduced"] == 108 and r["extra_cases"] == ["not-a-row"])
    check("an answer file that is not an object is scored zero", v.score(NAME, cases, [1], 109)["reproduced"] == 0)
    check("no answer file is scored zero and said so", v.score(NAME, cases, None, 109)["problem"].startswith("the implementation"))
    check("the summary reads the report: status or disposition, reason, last stage",
          v.summary(every[first]).count("@") == 1 and v.summary(every[first]).split()[0] in (
              "REPRODUCED", "DIVERGED", "CANNOT_RECOMPUTE", "GATE_REJECTED", "EVALUATION_FAILED"))

    adapters = os.path.join(HERE, "adapters")
    with tempfile.TemporaryDirectory(prefix="v4lab-test-") as t:
        model = os.path.join(t, "model.py")
        with open(model, "w", encoding="utf-8") as fh:  # a stand-in model: answers from a file, in input order
            fh.write("import json, sys\nans = json.load(open(sys.argv[1]))\n"
                     "print(json.dumps([ans[r['id']] for r in json.load(sys.stdin)]))\n")
        answers = os.path.join(t, "answers.json")
        json.dump(every, open(answers, "w", encoding="utf-8"))
        path_in, path_out = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        open(path_in, "w", encoding="utf-8").write(batch)
        p = subprocess.run([sys.executable, "-I", "-B", os.path.join(adapters, "stdin_rows_batch.py"), "--cwd", t, path_in,
                            path_out, "--", sys.executable, "-I", "model.py", answers], capture_output=True, text=True)
        out = json.load(open(path_out, encoding="utf-8"))
        check("stdin_rows_batch: a model's array becomes the answer file keyed by row id, and it reproduces",
              p.returncode == 0 and v.score(NAME, cases, out, 109)["reproduced"] == 109, p.stderr)
        p = subprocess.run([sys.executable, "-I", "-B", os.path.join(adapters, "stdin_rows_batch.py"), path_in, path_out,
                            "--", sys.executable, "-I", "-c", "import sys; sys.stderr.write('boom'); print('[]')"],
                           capture_output=True, text=True)
        out = json.load(open(path_out, encoding="utf-8"))
        check("stdin_rows_batch: standard error or a wrong count is an error for every row, and a failing exit",
              p.returncode == 1 and set(out) == set(cases) and all("error" in a for a in out.values()))

        z = os.path.join(t, "lab.zip")
        with zipfile.ZipFile(z, "w") as zf:
            zf.writestr("model.py", "print(1)\n")
            zf.writestr("sub/x.json", "{}")
        pin = hashlib.sha256(open(z, "rb").read()).hexdigest()
        unpack = [sys.executable, "-I", "-B", os.path.join(adapters, "zip_unpack.py")]
        p = subprocess.run(unpack + [z, "0" * 64, "dest"], cwd=t, capture_output=True, text=True)
        check("zip_unpack: another sha256 unpacks nothing", p.returncode != 0 and not os.path.exists(os.path.join(t, "dest")))
        p = subprocess.run(unpack + [z, pin, "dest"], cwd=t, capture_output=True, text=True)
        check("zip_unpack: the pinned zip unpacks", p.returncode == 0 and os.path.isfile(os.path.join(t, "dest", "sub", "x.json")), p.stderr)
        p = subprocess.run(unpack + [z, pin, "dest"], cwd=t, capture_output=True, text=True)
        check("zip_unpack: unpacking again into the same bytes is fine", p.returncode == 0, p.stderr)
        open(os.path.join(t, "dest", "model.py"), "w").write("print(2)\n")
        p = subprocess.run(unpack + [z, pin, "dest"], cwd=t, capture_output=True, text=True)
        check("zip_unpack: a changed file in the target stops the setup", p.returncode != 0)
        evil = os.path.join(t, "evil.zip")
        with zipfile.ZipFile(evil, "w") as zf:
            zf.writestr("../escape.txt", "x")
        epin = hashlib.sha256(open(evil, "rb").read()).hexdigest()
        p = subprocess.run(unpack + [evil, epin, "dest2"], cwd=t, capture_output=True, text=True)
        check("zip_unpack: a member that leaves the target stops the setup",
              p.returncode != 0 and not os.path.exists(os.path.join(t, "escape.txt")))

    # this project's own reader, through its adapter: the third row of the board on this corpus
    with tempfile.TemporaryDirectory() as t:
        inp, outp = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        cases, batch = v.load(NAME)
        with open(inp, "w", encoding="utf-8") as f:
            f.write(batch)
        p = subprocess.run([sys.executable, "-I", os.path.join(HERE, "adapters", "hs_v4_reader_batch.py"), inp, outp],
                           capture_output=True, text=True)
        got = json.load(open(outp, encoding="utf-8")) if p.returncode == 0 and os.path.exists(outp) else None
        res = v.score(NAME, cases, got, 109)
        check("hs_v4_reader, through its adapter, reproduces the lab's 109 rows: report, result and trace",
              res["reproduced"] == 109 and res["of"] == 109 and "extra_cases" not in res, p.stderr + json.dumps(
                  [k for k, e in res["per_vector"].items() if not e["ok"]][:5]))
        broken = json.loads(batch)
        del broken[0]["receipt"]
        with open(inp, "w", encoding="utf-8") as f:
            json.dump(broken[:2] + ["not a row"], f)
        p = subprocess.run([sys.executable, "-I", os.path.join(HERE, "adapters", "hs_v4_reader_batch.py"), inp, outp],
                           capture_output=True, text=True)
        got = json.load(open(outp, encoding="utf-8")) if p.returncode == 0 else {}
        check("hs_v4_reader's adapter: a row it cannot read is answered or recorded as an error under its own key, the rest still answered",
              len(got) == 3 and set(got[broken[1]["id"]]) == {"reportHex", "resultHex", "trace"} and "row-2" in got and "error" in got["row-2"],
              p.stderr + json.dumps(got)[:300])

    if argv:
        data = v.build(argv[0])
        pinned = open(os.path.join(HERE, "expected", v.FILES[NAME][0]), "rb").read()
        check("rebuilt from the lab's zip, the corpus file is the pinned one byte for byte", data == pinned)
    print("v4lab_corpus_test: %d of %d checks pass" % (COUNT[0] - len(FAILS), COUNT[0]))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
