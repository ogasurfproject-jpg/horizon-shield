# SPDX-License-Identifier: Apache-2.0
"""Checks vectors.json, and scores what an implementation answered on it. Python standard library only.

    python3 -I check_vectors.py                       # every output recomputed from its input under every form
    python3 -I check_vectors.py --report R --as NAME  # an implementation's report R scored against the named rule

A report is a JSON object {"implementation": str, "answers": {vector id: {"sha256": hex} or
{"canonical_utf8_hex": hex} or {"refused": why}}, "content_binding": {vector id: {sha256 presented: state}}}. The
second key is optional: a verifier's verdict on a bundle that presents each output's digest as the evidenceId. Every
answer is placed among the outputs of its vector; the run passes when every vector is answered with the output the
named rule gives, and every content binding verdict is PASS for that output and FAIL for every other.
"""
import copy
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import canon  # noqa: E402

PIN = os.path.join(HERE, "vectors.json")


def check(doc):
    problems = []
    named = {r["name"]: r["form"] for r in doc["named"]}
    forms = [canon.form_name(*f) for f in canon.all_forms()]
    for name, form in named.items():
        if form not in forms:
            problems.append("named rule %s has no form %s" % (name, form))
    ids = [v["id"] for v in doc["vectors"]]
    if len(set(ids)) != len(ids):
        problems.append("a vector id is used twice")
    for v in doc["vectors"]:
        vid = v["id"]
        if v["construction"] == "carried-bytes":
            b = bytes.fromhex(v["carried_utf8_hex"])
            if hashlib.sha256(b).hexdigest() != v["carried_sha256"]:
                problems.append("%s: carried_sha256 is not the digest of carried_utf8_hex" % vid)
            want = "confirms" if v["carried_sha256"] == v["claimed_sha256"] else "does not confirm"
            if v["expect"] != want:
                problems.append("%s: expect says %s, hashing the carried bytes %s" % (vid, v["expect"], want))
            got = {}
            for f in canon.all_forms():
                got.setdefault(hashlib.sha256(canon.canonical_bytes(b.decode("utf-8"), *f)).hexdigest(), []).append(
                    canon.form_name(*f))
            if {r["sha256"]: r["forms"] for r in v["reserialized"]} != got:
                problems.append("%s: reserialized differs from a recomputation" % vid)
            continue
        text = v["input_text"]
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != v["input_sha256"]:
            problems.append("%s: input_sha256 is not the digest of input_text" % vid)
        seen = set()
        for o in v["outputs"]:
            b = bytes.fromhex(o["canonical_utf8_hex"])
            if hashlib.sha256(b).hexdigest() != o["sha256"]:
                problems.append("%s: an output's sha256 is not the digest of its bytes" % vid)
            for fname in o["forms"]:
                if fname in seen:
                    problems.append("%s: form %s appears under two outputs" % (vid, fname))
                seen.add(fname)
                if canon.canonical_bytes(text, *fname.split("/")) != b:
                    problems.append("%s: under %s the input does not give these bytes" % (vid, fname))
            want_named = sorted(n for n, f in named.items() if f in o["forms"])
            if sorted(o["named"]) != want_named:
                problems.append("%s: an output names %s, its forms give %s" % (vid, o["named"], want_named))
        if seen != set(forms):
            problems.append("%s: the outputs do not cover every form exactly once" % vid)
    return problems


def place(v, answer):
    """(output index or None, what the answer is)."""
    if not isinstance(answer, dict):
        return None, "no answer"
    if "refused" in answer:
        return None, "refused: %s" % str(answer["refused"])[:120]
    if "canonical_utf8_hex" in answer:
        try:
            h = hashlib.sha256(bytes.fromhex(answer["canonical_utf8_hex"])).hexdigest()
        except (TypeError, ValueError):
            return None, "canonical_utf8_hex is not hex"
    elif "sha256" in answer:
        h = answer["sha256"]
    else:
        return None, "neither sha256 nor canonical_utf8_hex"
    for i, o in enumerate(v["outputs"]):
        if o["sha256"] == h:
            return i, h
    return None, "not among the outputs: %s" % h


def score(doc, report, rule):
    named = {r["name"]: r["form"] for r in doc["named"]}
    form = named[rule]
    rows, ok = [], True
    consistent = set(canon.form_name(*f) for f in canon.all_forms())
    for v in doc["vectors"]:
        if v["construction"] == "carried-bytes":
            continue
        want = next(i for i, o in enumerate(v["outputs"]) if form in o["forms"])
        i, what = place(v, report.get("answers", {}).get(v["id"]))
        good = i == want
        if i is not None:
            consistent &= set(v["outputs"][i]["forms"])
        cb = report.get("content_binding", {}).get(v["id"])
        cb_note = ""
        if cb is not None:
            for j, o in enumerate(v["outputs"]):
                st = cb.get(o["sha256"])
                if st != ("PASS" if j == want else "FAIL"):
                    good = False
                    cb_note += " content binding on %s is %s" % (o["sha256"][:12], st)
        ok &= good
        rows.append("%s %s %s%s" % (v["id"], "ok" if good else "DIFFERS",
                                     ("output %d %s" % (i, ",".join(v["outputs"][i]["named"]) or "(no named rule)"))
                                     if i is not None else what, cb_note))
    return ok, rows, sorted(consistent)


def self_test(doc):
    """Changed copies must be refused, so a pass is not vacuous."""
    bad = 0
    c = copy.deepcopy(doc)
    o = next(v for v in c["vectors"] if v["id"] == "TE-01")["outputs"][0]
    o["canonical_utf8_hex"] = o["canonical_utf8_hex"][:-2] + "7e"
    bad += not check(c)
    c = copy.deepcopy(doc)
    v = next(v for v in c["vectors"] if v["id"] == "M-03")
    v["outputs"][0]["forms"], v["outputs"][1]["forms"] = v["outputs"][1]["forms"], v["outputs"][0]["forms"]
    bad += not check(c)
    c = copy.deepcopy(doc)
    next(v for v in c["vectors"] if v["id"] == "CB-02")["expect"] = "confirms"
    bad += not check(c)
    rep = {"answers": {}}
    for v in doc["vectors"]:
        if "outputs" in v:
            rep["answers"][v["id"]] = {"sha256": next(o for o in v["outputs"] if "rfc8785" in o["named"])["sha256"]}
    bad += score(doc, rep, "reference")[0]          # an RFC 8785 binding must not pass as the reference
    bad += not score(doc, rep, "rfc8785")[0]
    return bad


def main(argv):
    raw = open(PIN, "rb").read()
    doc = json.loads(raw.decode("utf-8"))
    problems = check(doc)
    for p in problems:
        print("PROBLEM", p)
    if problems:
        return 1
    if "--report" in argv:
        report = json.load(open(argv[argv.index("--report") + 1], encoding="utf-8"))
        rule = argv[argv.index("--as") + 1]
        ok, rows, consistent = score(doc, report, rule)
        print("implementation:", report.get("implementation"))
        for r in rows:
            print(" ", r)
        print("forms consistent with every answer:", ", ".join(consistent) or "none")
        print("SCORED_AS_%s_%s" % (rule.upper().replace("-", "_"), "OK" if ok else "DIFFERS"))
        return 0 if ok else 1
    if self_test(doc):
        print("PROBLEM a changed copy was not refused")
        return 1
    n = sum(1 for v in doc["vectors"])
    print("vectors.json sha256 %s: %d vectors, every output recomputed under all %d forms, changed copies refused"
          % (hashlib.sha256(raw).hexdigest(), n, len(canon.all_forms())))
    print("TASK_EVIDENCE_CANON_VECTORS_OK")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
