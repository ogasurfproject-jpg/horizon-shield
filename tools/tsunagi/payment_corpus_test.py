"""Offline checks of payment_corpus.py, its adapter and the outside reader: python3 -I tools/tsunagi/payment_corpus_test.py

No network and no checkout of the cases' author: both corpora (check-payment-v0 and -v1) are rebuilt from the pinned copy,
the outside reader is run on every case through the adapter (v0 under --rules=v0, v1 under its default rules), the referee
is given right answers and then answers broken one way at a time, the adapter is given each kind of line, and a copy of the
reader with its trusted-key check removed must fail the untrusted-key case. v1's two derived cases are checked to change
only what build_corpus.py says they change, and copies of the reader that take the first AuthorizationUsed and Transfer,
skip the valid_before check, or admit valid_before itself must each fail exactly the case aimed at them.
"""
import copy
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
CP = os.path.join(ROOT, "tools", "x402_check_payment")
ADAPTER = os.path.join(HERE, "adapters", "check_payment_batch.py")
NAME = "check-payment-v0"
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


def run_adapter(cwd, batch, extra=()):
    with tempfile.TemporaryDirectory(prefix="payment-test-") as t:
        i, o = os.path.join(t, "in.json"), os.path.join(t, "out.json")
        json.dump(batch, open(i, "w", encoding="utf-8"))
        p = subprocess.run([sys.executable, "-I", ADAPTER] + list(extra) + [i, o], cwd=cwd, capture_output=True, text=True)
        return p.returncode, (json.load(open(o, encoding="utf-8")) if os.path.isfile(o) else None), p.stderr


def main():
    pc = by_path("payment_corpus_under_test", os.path.join(HERE, "payment_corpus.py"))
    ad = by_path("check_payment_batch_under_test", ADAPTER)
    cases, batch = pc.load(NAME)
    C = pc.read_pinned(NAME)
    check("7 cases, each named once: 3 settled and reviewed or not reviewed, 4 settled and refused",
          len(cases) == 7 == pc.CORPORA[NAME] and sorted(cases.values()).count(("VERIFIED", "INVALID")) == 4
          and list(cases.values()).count(("VERIFIED", "NOT REVIEWED")) == 1)
    check("the batch carries each case's inputs and nothing about the answer",
          all(set(b) == {"name", "files"} and {"tx.txt", "rpc.json"} <= set(b["files"]) <= set(pc.INPUTS) for b in batch))
    src = {n: {f: open(os.path.join(CP, "source", n, f), encoding="utf-8").read() for f in pc.INPUTS
               if os.path.isfile(os.path.join(CP, "source", n, f))} for n in cases}
    check("every case's inputs are the pinned source, byte for byte", all(b["files"] == src[b["name"]] for b in batch))

    p = subprocess.run([sys.executable, "-I", os.path.join(CP, "build_corpus.py"), "--check"], capture_output=True, text=True)
    check("the pinned corpus is what tools/x402_check_payment/build_corpus.py builds from source/", p.returncode == 0, p.stdout + p.stderr)
    theirs = {n: json.load(open(os.path.join(CP, "source", n, "expected.json"), encoding="utf-8")) for n in cases}
    check("the corpus's answers are the author's expected answers", all(cases[n] == (theirs[n]["settled"], theirs[n]["reviewed"]) for n in cases))

    code, out, err = run_adapter(CP, batch, ["--checker", "reader.py", "--checker-arg", "--rules=v0"])
    s = pc.score(NAME, cases, out, 7)
    check("the outside reader, through the adapter, under --rules=v0, reproduces 7 of 7", code == 0 and s["reproduced"] == 7, (code, err, s))

    right = {k: {"settled": v[0], "reviewed": v[1]} for k, v in cases.items()}
    check("right answers score 7 of 7", pc.score(NAME, cases, right, 7)["reproduced"] == 7)
    w = copy.deepcopy(right)
    w["refuse-untrusted-key"]["reviewed"] = "VERIFIED"
    check("one wrong reviewed answer scores 6", pc.score(NAME, cases, w, 7)["reproduced"] == 6)
    w = copy.deepcopy(right)
    w["accept-unreviewed-random-payment"]["reviewed"] = "VERIFIED"
    check("calling an unreviewed payment reviewed scores 6", pc.score(NAME, cases, w, 7)["reproduced"] == 6)
    w = copy.deepcopy(right)
    w["accept-onesource-reviewed-with-args"] = {"error": "could not read"}
    s = pc.score(NAME, cases, w, 7)
    check("an error answer counts against the implementation and is recorded",
          s["reproduced"] == 6 and s["per_vector"]["accept-onesource-reviewed-with-args"]["problem"].startswith("error"))
    w = copy.deepcopy(right)
    w["accept-onesource-reviewed-with-args"] = {"settled": "VERIFIED", "reviewed": "maybe"}
    check("an outcome outside the corpus's words is not an answer", pc.score(NAME, cases, w, 7)["reproduced"] == 6)
    w = copy.deepcopy(right)
    del w["refuse-bound-args-edited"]
    check("a missing case scores 6", pc.score(NAME, cases, w, 7)["reproduced"] == 6)
    w = dict(copy.deepcopy(right), extra={"settled": "VERIFIED", "reviewed": "VERIFIED"})
    check("an extra case is named", pc.score(NAME, cases, w, 7).get("extra_cases") == ["extra"])
    check("no output file is a problem, not a crash", pc.score(NAME, cases, None, 7)["reproduced"] == 0)
    check("an output that is not an object is a problem", pc.score(NAME, cases, [], 7).get("problem") is not None)

    check("the adapter reads a settled and reviewed payment", ad.answer(0, "SETTLED      VERIFIED  12 atomic\nREVIEWED     VERIFIED\n   x\n", "")
          == {"settled": "VERIFIED", "reviewed": "VERIFIED", "why": ["x"]})
    check("the adapter reads NOT REVIEWED, two words", ad.answer(2, "SETTLED      VERIFIED\nREVIEWED     NOT REVIEWED\n", "")["reviewed"] == "NOT REVIEWED")
    check("the adapter reads a payment that did not settle", ad.answer(1, "SETTLED      INVALID  (tx failed)\n", "")
          == {"settled": "INVALID", "reviewed": None, "why": []})
    check("an exit that disagrees with the lines is an error", "error" in ad.answer(1, "SETTLED      VERIFIED\nREVIEWED     VERIFIED\n", ""))
    check("a traceback is an error", "error" in ad.answer(1, "", "Traceback (most recent call last):\n  ...\nKeyError: 'x'"))
    check("no SETTLED line is an error", "error" in ad.answer(0, "hello\n", ""))
    check("settled without a REVIEWED line is an error", "error" in ad.answer(0, "SETTLED      VERIFIED\n", ""))

    with tempfile.TemporaryDirectory(prefix="payment-nc-") as t:
        txt = open(os.path.join(CP, "reader.py"), encoding="utf-8").read()
        cut = 'if ev["pubkey"] != PUBLISHED_KEY and ev["pubkey"] not in trusted:'
        check("the reader has the trusted-key check this test removes", txt.count(cut) == 1)
        open(os.path.join(t, "reader.py"), "w", encoding="utf-8").write(txt.replace(cut, "if False:"))
        shutil.copyfile(os.path.join(ROOT, "tools", "x402_receipt", "reader.py"), os.path.join(t, "x402_receipt_reader.py"))
        code, out, err = run_adapter(t, batch, ["--checker", "reader.py", "--checker-arg", "--rules=v0"])
        s = pc.score(NAME, cases, out, 7)
        bad = [k for k, v in s["per_vector"].items() if not v["ok"]]
        check("a reader without the trusted-key check fails exactly the untrusted-key case (negative control)",
              bad == ["refuse-untrusted-key"], (code, err, bad))
        code, out, err = run_adapter(t, batch, ["--checker", "reader.py", "--trusted-key", "814e8623ddd2da4f" + "0" * 48])
        check("the adapter passes --trusted-key through to the checker", code == 0 and isinstance(out, dict), err)

    # ---- check-payment-v1: the same cases at b2f7257, where a verdict checked without bound args is UNSCOPED, and two ----
    # ---- refuse cases derived here from the OneSource case (agreed with the author on 2026-12-08) ----
    V1 = "check-payment-v1"
    c1, b1 = pc.load(V1)
    bc = by_path("build_corpus_under_test", os.path.join(CP, "build_corpus.py"))
    DER = sorted(bc.DERIVED)
    WIN, TWO = "refuse-settled-at-valid-before", "refuse-two-authorizations-in-one-receipt"
    diff = sorted(k for k in c1 if k in cases and c1[k] != cases[k])
    check("v1 holds v0's seven cases with the same inputs, then the two derived ones, and only accept-variable-price-reviewed changes answer",
          b1[:7] == batch and [b["name"] for b in b1[7:]] == [WIN, TWO] and DER == sorted([WIN, TWO])
          and len(c1) == 9 == pc.CORPORA[V1] and diff == ["accept-variable-price-reviewed"]
          and c1[diff[0]] == ("VERIFIED", "UNSCOPED") and cases[diff[0]] == ("VERIFIED", "VERIFIED"))
    check("the derived cases answer as they are built to: refused at review, and not settled",
          c1[WIN] == ("VERIFIED", "INVALID") == bc.DERIVED[WIN]["want"] and c1[TWO] == ("INVALID", None) == bc.DERIVED[TWO]["want"])
    theirs1 = {n: json.load(open(os.path.join(CP, "source-b2f7257" if n == diff[0] else "source", n, "expected.json"), encoding="utf-8"))
               for n in c1 if n in cases}
    check("v1's answers on the seven are the author's expected answers at b2f7257",
          len(theirs1) == 7 and all(c1[n] == (theirs1[n]["settled"], theirs1[n]["reviewed"]) for n in theirs1))
    base = next(b["files"] for b in b1 if b["name"] == bc.DERIVED_FROM)
    der = {b["name"]: b["files"] for b in b1[7:]}
    check("a derived case changes only rpc.json of the OneSource case: its tx, verdict and bound args are the pinned bytes",
          all(set(f) == set(base) and all(f[k] == base[k] for k in base if k != "rpc.json") and f["rpc.json"] != base["rpc.json"]
              for f in der.values()))

    def flat(o, at=""):
        if isinstance(o, dict):
            return {k: v for key in o for k, v in flat(o[key], at + "/" + key).items()}
        if isinstance(o, list):
            return {k: v for i, x in enumerate(o) for k, v in flat(x, at + "/%d" % i).items()}
        return {at: o}
    fb = flat(json.loads(base["rpc.json"]))
    fw, f2 = flat(json.loads(der[WIN]["rpc.json"])), flat(json.loads(der[TWO]["rpc.json"]))
    changed_w = sorted(k.rsplit("/", 1)[-1] for k in set(fb) | set(fw) if fb.get(k, KeyError) != fw.get(k, KeyError))
    check("the valid_before case changes the recorded block time and nothing else (the block's and the two logs' copies)",
          changed_w == ["blockTimestamp", "blockTimestamp", "blockTimestampMs", "blockTimestampMs", "timestamp", "timestampMs"], changed_w)
    changed_2 = sorted(k for k in set(fb) | set(f2) if fb.get(k, KeyError) != f2.get(k, KeyError))
    check("the two-authorization case adds two logs and changes nothing else but the two logsBloom",
          all("/logs/2/" in k or "/logs/3/" in k or k.endswith("/logsBloom") for k in changed_2)
          and sum(k.endswith("/logsBloom") for k in changed_2) == 2, changed_2)
    rc2 = next(v for k, v in json.loads(der[TWO]["rpc.json"]).items() if k.startswith("eth_getTransactionReceipt"))
    check("its receipt's logsBloom is the bloom of its four logs, and the second nonce is not the first",
          rc2["logsBloom"] == bc.bloom_of(rc2["logs"]) and len(rc2["logs"]) == 4
          and rc2["logs"][2]["topics"][2] == bc.SECOND_NONCE != rc2["logs"][0]["topics"][2])
    C1 = pc.read_pinned(V1)
    check("v1 names b2f7257 and pins every file it was built from, the two that changed included",
          C1["source"]["commit"] == "b2f72579c396d9018ac7a8bc73105637df90a78c"
          and C1["source"]["files"]["accept-variable-price-reviewed/expected.json"].startswith("579e5129")
          and C1["source"]["files"]["cases.json"].startswith("f635c899") and len(C1["source"]["files"]) == len(C["source"]["files"]))
    code, out, err = run_adapter(CP, b1, ["--checker", "reader.py"])
    s = pc.score(V1, c1, out, 9)
    check("the outside reader, through the adapter, under its default rules, reproduces v1 9 of 9",
          code == 0 and s["reproduced"] == 9 and out[diff[0]]["reviewed"] == "UNSCOPED", (code, err, s))
    code, out, err = run_adapter(CP, b1, ["--checker", "reader.py", "--checker-arg", "--rules=v0"])
    s = pc.score(V1, c1, out, 9)
    check("the same reader under --rules=v0 fails v1 on exactly the case the rule is about (the adapter passes the argument through)",
          [k for k, v in s["per_vector"].items() if not v["ok"]] == [diff[0]], s)
    code, out, err = run_adapter(CP, batch, ["--checker", "reader.py"])
    s = pc.score(NAME, cases, out, 7)
    check("and under its default rules it fails v0 on that case only, which v0 cannot even name (UNSCOPED is not a v0 word)",
          [k for k, v in s["per_vector"].items() if not v["ok"]] == [diff[0]] and "outside" in s["per_vector"][diff[0]].get("problem", ""), s)
    right1 = {k: {"settled": v[0], "reviewed": v[1]} for k, v in c1.items()}
    check("right v1 answers score 9 of 9", pc.score(V1, c1, right1, 9)["reproduced"] == 9)
    w = copy.deepcopy(right1)
    w[diff[0]]["reviewed"] = "VERIFIED"
    check("calling the unscoped verdict VERIFIED scores 8 on v1", pc.score(V1, c1, w, 9)["reproduced"] == 8)

    # Negative controls for the two derived cases: a copy of the reader with one of the two readings taken out must fail
    # exactly the case aimed at it, as check_payment.py at d860b8dc would (it took the first of each and had no window).
    txt = open(os.path.join(CP, "reader.py"), encoding="utf-8").read()
    before = "if \"valid_before\" in args and not p[\"block_time\"] < int(str(args[\"valid_before\"])):"
    controls = [
        ("a reader that takes the first AuthorizationUsed and the first Transfer", TWO,
         [("if len(au) != 1 or len(au[0][\"topics\"]) != 3:", "if not au or len(au[0][\"topics\"]) != 3:"),
          ("        if len(tr) != 1:\n", "        if not tr:\n")]),
        ("a reader without the valid_before check", WIN, [(before, "if False:")]),
        ("a reader whose window admits valid_before itself", WIN, [(before, before.replace(" < int(", " <= int("))]),
    ]
    for label, aimed, edits in controls:
        with tempfile.TemporaryDirectory(prefix="payment-nc1-") as t:
            cut = txt
            for a, b in edits:
                check("the reader has the line this control changes (%s)" % a.strip()[:60], cut.count(a) == 1)
                cut = cut.replace(a, b)
            open(os.path.join(t, "reader.py"), "w", encoding="utf-8").write(cut)
            shutil.copyfile(os.path.join(ROOT, "tools", "x402_receipt", "reader.py"), os.path.join(t, "x402_receipt_reader.py"))
            code, out, err = run_adapter(t, b1, ["--checker", "reader.py"])
            s = pc.score(V1, c1, out, 9)
            bad = [k for k, v in s["per_vector"].items() if not v["ok"]]
            check("%s fails exactly %s on v1, accepting it (negative control)" % (label, aimed),
                  bad == [aimed] and s["per_vector"][aimed]["result"] == "settled VERIFIED, reviewed VERIFIED", (code, err, bad))
    check("the adapter reads UNSCOPED with exit 3", ad.answer(3, "SETTLED      VERIFIED\nREVIEWED     UNSCOPED\n   no bound args\n", "")
          == {"settled": "VERIFIED", "reviewed": "UNSCOPED", "why": ["no bound args"]})
    check("UNSCOPED with exit 0 is an error", "error" in ad.answer(0, "SETTLED      VERIFIED\nREVIEWED     UNSCOPED\n", ""))
    case = os.path.join(CP, "source", diff[0])
    p = subprocess.run([sys.executable, "-I", os.path.join(CP, "reader.py"), "--tx", open(os.path.join(case, "tx.txt")).read().strip(),
                        "--replay", os.path.join(case, "rpc.json"), "--verdict", os.path.join(case, "verdict.json"), "--offline"],
                       capture_output=True, text=True)
    q = subprocess.run(p.args + ["--rules", "v0"], capture_output=True, text=True)
    check("the reader exits 3 on an unscoped verdict, and 0 on the same verdict under --rules v0",
          p.returncode == 3 and "REVIEWED     UNSCOPED" in p.stdout and q.returncode == 0 and "REVIEWED     VERIFIED" in q.stdout, (p.stdout, q.stdout))

    print("payment_corpus_test: %d of %d checks pass" % (COUNT[0] - len(FAILS), COUNT[0]))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
