#!/usr/bin/env python3
"""Build the TSUNAGI corpora check-payment-v0 and check-payment-v1 from the pinned copy of the author's seven cases.

    python3 -I tools/x402_check_payment/build_corpus.py           write tools/tsunagi/expected/check-payment-v0.json and -v1.json
    python3 -I tools/x402_check_payment/build_corpus.py --check   build both again and compare with those files, byte for byte

The cases are babyblueviper1/invinoveritas's examples/payment-receipt/check-payment-cases at d860b8dc (2026-12-06,
Apache-2.0), copied byte for byte into source/ and pinned below by sha256. check-payment-v1 is the same cases at b2f7257
(2026-12-06), where two files changed (source-b2f7257/: cases.json and accept-variable-price-reviewed/expected.json, now
reviewed UNSCOPED, the author's rule since 7d7acd8 for a verdict checked without bound args); every other file is the same
bytes and is pinned for both. Each case is one EIP-3009 payment on Base: the
transaction hash, every RPC answer check_payment.py reads for it as recorded on 2026-12-06 (rpc.json), and where the case
has them the verdict that reviewed it and the buyer's bound args. A checker answers two things for each: settled
(VERIFIED, INVALID or UNVERIFIABLE) and reviewed (VERIFIED, NOT REVIEWED or INVALID, and in v1 also UNSCOPED).

The answers in the corpus are this project's reader's (reader.py, with --rules v0 for v0 and v1 for v1), which shares no
code with check_payment.py. The build
stops unless the reader's answer for every case is the one the author wrote in the case's expected.json, and unless each
case the author built to be refused is refused for the reason it is aimed at; a disagreement is the author's to see
before anything is pinned. expected.json itself is not given to checkers: the batch carries only the case's inputs.
"""
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SOURCE = os.path.join(HERE, "source")
SOURCE_V1 = os.path.join(HERE, "source-b2f7257")
OUT = os.path.join(ROOT, "tools", "tsunagi", "expected", "check-payment-v0.json")
OUT_V1 = os.path.join(ROOT, "tools", "tsunagi", "expected", "check-payment-v1.json")
FROM = {"repository": "https://github.com/babyblueviper1/invinoveritas", "commit": "d860b8dc0e539dc7c9a888e2600196a94804ad4c",
        "path": "examples/payment-receipt/check-payment-cases", "license": "Apache-2.0", "recorded": "2026-12-06, base-rpc.publicnode.com"}
PINNED = {
    "LICENSE": "7d61ebc2444480f145943d2b611d82ed616e1750972878c6eea99f25c7fb90ea",
    "cases.json": "0f03b33454c194392c8e68777588b4c4c98d7061707cf5509c62ddb5ee94f04b",
    "accept-onesource-reviewed-with-args/args.json": "22788135c08e26c79ddecd6bc1e0417bece43f28d0dc27ea93a1870617f45b3c",
    "accept-onesource-reviewed-with-args/expected.json": "884d7ded79687231e37b0b622b93b24cc05dab85af8827acbf172845b9737a9a",
    "accept-onesource-reviewed-with-args/rpc.json": "76fc5217565f5c85734a648c37e81145495ad052758efa42c7c696754bb47ab5",
    "accept-onesource-reviewed-with-args/tx.txt": "aaebc4b3be85c6968046761f0c5791804eb8c99b7556c7f3bbddaaea9a823976",
    "accept-onesource-reviewed-with-args/verdict.json": "31c12183f988d23204e86643ede99cd2644abee101fea100262153de6063b634",
    "accept-unreviewed-random-payment/expected.json": "fcad27605c8075f2387e85c4d706b3fed523d00cfda130cb2789db5ca2b3bc51",
    "accept-unreviewed-random-payment/rpc.json": "cef88575bf1cd2dabc8da755cd576c769f2218b51b5c75d6030cf8c37cd938b4",
    "accept-unreviewed-random-payment/tx.txt": "8e0360554d046f7ea4c1d5c7e2e4d4a21f4af5b3c56f8244a70457098c311ebf",
    "accept-variable-price-reviewed/expected.json": "78c5d31c4466538623ea2dcdec336806616377f214b451b8294cce292f1dac91",
    "accept-variable-price-reviewed/rpc.json": "c0f64802d96ca6094b3c2723eef145e045cdb7ec95688f1fc995c259b4415625",
    "accept-variable-price-reviewed/tx.txt": "509d03f199ef86b9d13272e673a6479647a1f774a015c31c727bccfe2260a0fd",
    "accept-variable-price-reviewed/verdict.json": "455651316e7043a94d7636773d20beb76d6fc78d4a50819874f1c2a3eed1005b",
    "refuse-bound-args-edited/args.json": "565ecac001a497057eaa706db3c3d89051497d037a3138eb24b39743ba044520",
    "refuse-bound-args-edited/expected.json": "fb829b93f4087f299e13fffa5cf55d2f235d7ff284d96df6f2071f559dcacb01",
    "refuse-bound-args-edited/rpc.json": "76fc5217565f5c85734a648c37e81145495ad052758efa42c7c696754bb47ab5",
    "refuse-bound-args-edited/tx.txt": "aaebc4b3be85c6968046761f0c5791804eb8c99b7556c7f3bbddaaea9a823976",
    "refuse-bound-args-edited/verdict.json": "31c12183f988d23204e86643ede99cd2644abee101fea100262153de6063b634",
    "refuse-one-byte-changed-in-verdict/expected.json": "f6a6b1909386984a7e5bff89d3b52caf3d8e22fb1737444470c7d01673c2a43d",
    "refuse-one-byte-changed-in-verdict/rpc.json": "76fc5217565f5c85734a648c37e81145495ad052758efa42c7c696754bb47ab5",
    "refuse-one-byte-changed-in-verdict/tx.txt": "aaebc4b3be85c6968046761f0c5791804eb8c99b7556c7f3bbddaaea9a823976",
    "refuse-one-byte-changed-in-verdict/verdict.json": "606206760fe66d1423d8536e07260258da007075154b15a05f31a7cecf6d1f6e",
    "refuse-untrusted-key/expected.json": "0cee7a9b6cb2e5354b36d731204a2309bc563da243973a1b53eb71f38f1dcf59",
    "refuse-untrusted-key/rpc.json": "76fc5217565f5c85734a648c37e81145495ad052758efa42c7c696754bb47ab5",
    "refuse-untrusted-key/tx.txt": "aaebc4b3be85c6968046761f0c5791804eb8c99b7556c7f3bbddaaea9a823976",
    "refuse-untrusted-key/verdict.json": "228a372063adc62023c07735282b8d26be6ce50559942b08ccf8ac743c13e1db",
    "refuse-verdict-of-another-payment/expected.json": "84f75aa35b368ef55ce14769af24c76fa55f82b8045298ebd5e8115783efbf9b",
    "refuse-verdict-of-another-payment/rpc.json": "c0f64802d96ca6094b3c2723eef145e045cdb7ec95688f1fc995c259b4415625",
    "refuse-verdict-of-another-payment/tx.txt": "509d03f199ef86b9d13272e673a6479647a1f774a015c31c727bccfe2260a0fd",
    "refuse-verdict-of-another-payment/verdict.json": "31c12183f988d23204e86643ede99cd2644abee101fea100262153de6063b634",
}
# The files of the cases that changed between d860b8dc and b2f7257, in source-b2f7257/; the rest are PINNED's bytes.
CHANGED_V1 = {
    "cases.json": "f635c899d0909cfcab895daaa8102476bb43090804b571d6c65a5423438b0785",
    "accept-variable-price-reviewed/expected.json": "579e5129c78df2b917056d14f6914f4d8e7245dff0f8ff2bc6fb70797674e4c0",
}
FROM_V1 = dict(FROM, commit="b2f72579c396d9018ac7a8bc73105637df90a78c")
# What each case the author built to be refused is aimed at, as the reason this reader gives must name it.
AIMED = {
    "refuse-verdict-of-another-payment": "not this payment's nonce",
    "refuse-untrusted-key": "not a trusted verdict key",
    "refuse-one-byte-changed-in-verdict": "NIP-01",
    "refuse-bound-args-edited": "action_binding_args_hash",
}
INPUTS = ("tx.txt", "rpc.json", "verdict.json", "args.json")


def _reader():
    spec = importlib.util.spec_from_file_location("hs_check_payment_reader", os.path.join(HERE, "reader.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


R = _reader()


WHAT = {
    "check-payment-v0": "Seven EIP-3009 payments on Base, each with every RPC answer a checker reads for it as recorded, and where the "
                        "case has them the verdict that reviewed it and the buyer's bound args. A checker answers settled and reviewed "
                        "for each, offline. The answers are those of HORIZON SHIELD's reader (tools/x402_check_payment/reader.py), "
                        "which shares no code with the author's check_payment.py; they agree with the author's expected.json.",
    "check-payment-v1": "The seven payments of check-payment-v0, as the author published them at b2f7257, with the author's rule since "
                        "7d7acd8: a verdict that holds but is checked without the buyer's bound args is reviewed UNSCOPED (it came "
                        "first, but nothing shows it was for these terms). Only accept-variable-price-reviewed changes answer "
                        "(VERIFIED in v0). The answers are those of HORIZON SHIELD's reader (tools/x402_check_payment/reader.py, "
                        "rules v1), which shares no code with the author's check_payment.py; they agree with the author's expected.json.",
}
REVIEWED_WORDS = {"check-payment-v0": ["VERIFIED", "NOT REVIEWED", "INVALID", None],
                  "check-payment-v1": ["VERIFIED", "UNSCOPED", "NOT REVIEWED", "INVALID", None]}


def pins(corpus):
    return PINNED if corpus == "check-payment-v0" else dict(PINNED, **CHANGED_V1)


def raw(rel, corpus="check-payment-v0"):
    d = SOURCE_V1 if corpus == "check-payment-v1" and rel in CHANGED_V1 else SOURCE
    return open(os.path.join(d, rel), "rb").read()


def build(corpus="check-payment-v0"):
    pinned = pins(corpus)
    bad = [rel for rel, pin in pinned.items() if hashlib.sha256(raw(rel, corpus)).hexdigest() != pin]
    if bad:
        raise SystemExit("the copy of the cases does not match its pins for %s: %s" % (corpus, ", ".join(bad)))
    listed = json.loads(raw("cases.json", corpus).decode("utf-8"))
    names = [c["name"] if isinstance(c, dict) else c for c in listed["cases"]]
    if listed.get("corpus") != corpus or sorted(names) != sorted({k.split("/")[0] for k in pinned if "/" in k}):
        raise SystemExit("cases.json does not list the seven pinned cases")
    rules = "v0" if corpus == "check-payment-v0" else "v1"
    cases, problems = [], []
    for name in names:
        files = {fn: raw(name + "/" + fn, corpus).decode("utf-8") for fn in INPUTS if os.path.isfile(os.path.join(SOURCE, name, fn))}
        theirs = json.loads(raw(name + "/expected.json", corpus).decode("utf-8"))
        r = R.read_case(json.loads(files["rpc.json"]), files["tx.txt"],
                        json.loads(files["verdict.json"]) if "verdict.json" in files else None,
                        json.loads(files["args.json"]) if "args.json" in files else None, rules=rules)
        if (r["settled"], r["reviewed"]) != (theirs["settled"], theirs["reviewed"]):
            problems.append("%s: the reader answers settled %s reviewed %s, expected.json says %s %s"
                            % (name, r["settled"], r["reviewed"], theirs["settled"], theirs["reviewed"]))
        if name in AIMED and not any(AIMED[name] in w for w in r["why"]):
            problems.append("%s: refused, but not for the reason it is aimed at (%s): %s" % (name, AIMED[name], r["why"]))
        cases.append({"name": name, "settled": r["settled"], "reviewed": r["reviewed"], "what": theirs.get("why", ""),
                      "from": "the author's expected.json (answers agree with this project's reader)",
                      "reader_why": r["why"], "files": files})
    if problems:
        raise SystemExit("not built:\n  " + "\n  ".join(problems))
    corpus_doc = {
        "schema": "hs-tsunagi-payment-corpus-v0",
        "corpus": corpus,
        "what": WHAT[corpus],
        "source": dict(FROM if corpus == "check-payment-v0" else FROM_V1, files=pinned),
        "built_by": "tools/x402_check_payment/build_corpus.py",
        "contract": {
            "in": "a JSON array [{name, files}], files being the case's tx.txt, rpc.json and, where the case has them, verdict.json and args.json, in full",
            "out": "one JSON object keyed by case name: {settled, reviewed, why?} (reviewed null when not settled) or {error}",
            "outcomes": {"settled": ["VERIFIED", "INVALID", "UNVERIFIABLE"], "reviewed": REVIEWED_WORDS[corpus]},
        },
        "cases": cases,
    }
    return (json.dumps(corpus_doc, indent=1, ensure_ascii=False) + "\n").encode("utf-8")


def main(argv):
    rc = 0
    for corpus, out in (("check-payment-v0", OUT), ("check-payment-v1", OUT_V1)):
        data = build(corpus)
        if argv[:1] == ["--check"]:
            have = open(out, "rb").read() if os.path.isfile(out) else b""
            if have != data:
                print("tools/tsunagi/expected/%s.json is not what build_corpus.py builds" % corpus)
                rc = 1
                continue
            print("%s: rebuilt, byte for byte (sha256 %s)" % (corpus, hashlib.sha256(data).hexdigest()))
            continue
        with open(out, "wb") as f:
            f.write(data)
        print("wrote %s (%d bytes, sha256 %s)" % (os.path.relpath(out, ROOT), len(data), hashlib.sha256(data).hexdigest()))
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
