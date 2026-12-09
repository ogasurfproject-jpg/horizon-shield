"""Offline checks of trace_corpus.py, the board's referee for TRACE's anchor inclusion vectors, the TRACE registry's
portable verifier corpus, TRACE's canonicalization vectors and its policy-resolution vectors:
python3 -I tools/tsunagi/trace_corpus_test.py

No network and no TRACE checkout: the answers are built from the pinned expectations, then broken one way at a time.
"""
import base64
import copy
import hashlib
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import trace_corpus as tc  # noqa: E402

FAILS = []
COUNT = [0]
NAME = "trace-anchor-inclusion-v1"
REG = "trace-registry-verifier-v1"
CAN = "trace-canonicalization-v1"
POL = "trace-policy-resolution-v1"
NCLL = "nenrin-cll-proofs-v1"


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def perfect(cases):
    return {k: {"value": v} for k, v in cases.items()}


def refused_with(fn, text):
    try:
        fn()
        return False
    except ValueError as e:
        return text in str(e)


def main():
    cases, batch = tc.load(NAME)
    raw = {f: tc.read_pinned(f) for f in tc.FILES}
    by_name = {v["name"]: v for v in raw.values()}
    check("27 vectors, each named once, 9 expected to pass and 18 to fail",
          len(cases) == 27 and sorted(cases.values()).count("pass") == 9 and sorted(cases.values()).count("fail") == 18)
    check("each failing vector names a passing twin, as TRACE's own test requires",
          all(by_name[v["positive_twin"]]["expected"]["tr_anc_002"] == "pass" for v in raw.values()
              if v["expected"]["tr_anc_002"] == "fail"))
    check("the batch names the corpus, the schema, and the commit, path and licence the vectors were copied from",
          batch["corpus"] == NAME and batch["schema"] == "tsunagi-trace-anchor-batch-v1"
          and batch["source"] == {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
                                  "path": "conformance/tests/vectors/anchor-inclusion", "license": "Apache-2.0"})
    check("the batch hands each vector its claim, receipt and entry, and no expected status, twin, reason or construction",
          len(batch["vectors"]) == 27 and all(set(v) == {"id", "claim", "receipt", "entry"} for v in batch["vectors"]))
    check("the claims and receipts are the pinned files' own values",
          all(v["claim"] == by_name[v["id"]]["claim"] and v["receipt"] == by_name[v["id"]]["receipt"] for v in batch["vectors"]))
    check("the entry is the receipt's root and count with TRACE's test's fixed ts, producer and batch_id",
          all(v["entry"] == {"ts": "2026-10-15T00:00:00Z", "merkle_root": v["receipt"]["merkle_root"],
                             "leaf_count": v["receipt"]["leaf_count"], "producer": "anchor-vectors/1.0.0",
                             "batch_id": "anchor-vectors"} for v in batch["vectors"] if v["entry"] is not None))
    check("only the vector with no receipt gets no entry",
          [v["id"] for v in batch["vectors"] if v["entry"] is None] == ["missing-receipt"]
          and by_name["missing-receipt"]["receipt"] is None)

    res = tc.score(NAME, cases, perfect(cases), 27)
    check("the pinned statuses themselves reproduce all 27, scored by the board",
          res["reproduced"] == res["of"] == 27 and res["scored_by"] == "board" and "problem" not in res)
    check("an agreeing vector keeps result and want, the status, for pairs to compare",
          all(e["ok"] and e["result"] == e["want"] == cases[k] and e["reason"] is None for k, e in res["per_vector"].items()))
    ans = perfect(cases)
    ans["wrong-root"] = {"value": "pass"}
    res = tc.score(NAME, cases, ans, 27)
    check("one turned status fails that vector and no other, and the board keeps what was answered",
          [k for k, e in res["per_vector"].items() if not e["ok"]] == ["wrong-root"] and res["reproduced"] == 26
          and res["per_vector"]["wrong-root"]["result"] == "pass" and res["per_vector"]["wrong-root"]["want"] == "fail")
    ans = perfect(cases)
    ans["tree-1-index-0"] = {"value": "skip"}
    ans["tree-2-index-0"] = {"error": "boom"}
    ans["tree-2-index-1"] = {"value": "pass", "note": 1}
    del ans["tree-3-index-2"]
    ans["a vector the corpus does not have"] = {"value": "pass"}
    res = tc.score(NAME, cases, ans, 27)
    pv = res["per_vector"]
    check("a status other than pass or fail, an error, an answer with another key and a missing vector each count against",
          not pv["tree-1-index-0"]["ok"] and "neither pass nor fail" in pv["tree-1-index-0"]["problem"]
          and not pv["tree-2-index-0"]["ok"] and "boom" in pv["tree-2-index-0"]["problem"]
          and not pv["tree-2-index-1"]["ok"] and not pv["tree-3-index-2"]["ok"] and pv["tree-3-index-2"]["problem"] == "missing"
          and res["reproduced"] == 23)
    check("an extra vector is listed", res.get("extra_cases") == ["a vector the corpus does not have"])
    check("no output, or an output that is not an object keyed by name, is no pass",
          tc.score(NAME, cases, None, 27)["reproduced"] == 0 and "no readable output" in tc.score(NAME, cases, None, 27)["problem"]
          and "not a JSON object" in tc.score(NAME, cases, [1], 27)["problem"])

    saved = dict(tc.FILES)
    try:
        tc.FILES["12-wrong-root.json"] = "0" * 64
        check("a copy that is not the pinned bytes is refused by name",
              refused_with(lambda: tc.load(NAME), "trace-anchor-inclusion-v1/12-wrong-root.json"))
    finally:
        tc.FILES.clear()
        tc.FILES.update(saved)
    tmp = tempfile.mkdtemp()
    saved_dir = tc.DIR
    try:
        d = os.path.join(tmp, "v")
        shutil.copytree(tc.DIR, d)
        open(os.path.join(d, "28-made-up.json"), "w").write("{}")
        tc.DIR = d
        check("a folder holding a file that is not one of the 27 pinned ones is refused",
              refused_with(lambda: tc.load(NAME), "other files than the 27 pinned"))
        os.remove(os.path.join(d, "28-made-up.json"))
        os.remove(os.path.join(d, "01-tree-1-index-0.json"))
        check("a folder missing one of them is refused", refused_with(lambda: tc.load(NAME), "other files than the 27 pinned"))
    finally:
        tc.DIR = saved_dir
        shutil.rmtree(tmp)
    check("the board knows the anchor vectors, 27, the registry corpus's five groups, 28 cases between them, the 4 "
          "canonicalization vectors and the 13 policy-resolution vectors",
          tc.CORPORA == {NAME: 27, REG + "/batch_inclusion": 16, REG + "/producer_signature": 4, REG + "/mmr_inclusion": 3,
                         REG + "/mmr_consistency": 2, REG + "/checkpoint_signature": 3, CAN: 4, POL: 13,
                         NCLL + "/mmr_inclusion": 14, NCLL + "/mmr_consistency": 12}
          and refused_with(lambda: tc.load("x"), "no corpus") and refused_with(lambda: tc.load(REG + "/x"), "no corpus"))
    check("loading twice gives the same cases and batch", tc.load(NAME) == (cases, batch) and copy.deepcopy(batch) == batch)

    # the TRACE registry's portable verifier corpus
    whole = tc.read_registry()
    groups = {op: tc.load(REG + "/" + op) for op in tc.OPERATIONS}
    check("the registry's corpus: 28 cases, case-001 to case-028, in the format agentrust-verifier-corpus-v1",
          whole["format"] == "agentrust-verifier-corpus-v1"
          and [c["id"] for c in whole["cases"]] == ["case-%03d" % i for i in range(1, 29)])
    check("each group holds its operation's cases alone, in the corpus's order, each operation accepted and refused, and "
          "together they are the corpus",
          all([c["id"] for c in whole["cases"] if c["operation"] == op] == list(g[0]) and set(g[0].values()) == {True, False}
              for op, g in groups.items())
          and sorted(k for g in groups.values() for k in g[0]) == ["case-%03d" % i for i in range(1, 29)]
          and {op: list(g[0].values()).count(True) for op, g in groups.items()}
          == {"batch_inclusion": 7, "producer_signature": 1, "mmr_inclusion": 1, "mmr_consistency": 1,
              "checkpoint_signature": 1})
    check("each expectation is the corpus's own JSON Boolean",
          all(type(v) is bool and v is c["expected"] for g in groups.values() for k, v in g[0].items()
              for c in whole["cases"] if c["id"] == k))
    check("the batch names the group, the schema, and the commit, path, licence and credit it was copied from",
          all(b["corpus"] == REG + "/" + op and b["schema"] == "tsunagi-trace-registry-batch-v1"
              and b["source"] == {"repo": "agentrust-io/trace-registry", "commit": "7eab4ee465fa791c17a488d7baccc49d141df85f",
                                  "path": "conformance/verifier-v1.json",
                                  "license": "Apache-2.0 and CC BY 4.0, the repository's two parts; conformance/ is named in "
                                             "neither",
                                  "copyright": "AgenTrust Contributors"}
              for op, (c, b) in groups.items()))
    by_id = {c["id"]: c for c in whole["cases"]}
    check("the batch hands each case what the registry's runner hands an adapter: id, operation and input, the corpus's own "
          "values, and no expectation",
          all(set(x) == {"id", "operation", "input"} and x["operation"] == by_id[x["id"]]["operation"]
              and x["input"] == by_id[x["id"]]["input"] for c, b in groups.values() for x in b["cases"]))
    bi_cases, _bi = groups["batch_inclusion"]
    bi = REG + "/batch_inclusion"
    res = tc.score(bi, bi_cases, {k: {"value": v} for k, v in bi_cases.items()}, 16)
    check("the registry's own expectations reproduce all 16 of batch_inclusion, scored by the board",
          res["reproduced"] == res["of"] == 16 and res["scored_by"] == "board" and "problem" not in res
          and all(e["result"] is e["want"] for e in res["per_vector"].values()))
    ans = {k: {"value": v} for k, v in bi_cases.items()}
    ans["case-001"] = {"value": False}
    ans["case-002"] = {"value": 0}
    ans["case-003"] = {"value": "false"}
    ans["case-004"] = {"value": None}
    ans["case-005"] = {"value": True, "why": "x"}
    ans["case-006"] = {"error": "boom"}
    del ans["case-019"]
    ans["case-999"] = {"value": True}
    res = tc.score(bi, bi_cases, ans, 16)
    pv = res["per_vector"]
    check("a turned answer, 0 for false, \"false\", null, an answer with another key, an error and a missing case each count "
          "against, and an extra case is listed",
          res["reproduced"] == 9 and pv["case-001"]["result"] is False and pv["case-001"]["want"] is True
          and all("not a JSON Boolean" in pv[k]["problem"] for k in ("case-002", "case-003", "case-004"))
          and pv["case-005"]["problem"] == "neither {value} alone nor {error}" and "boom" in pv["case-006"]["problem"]
          and pv["case-019"]["problem"] == "missing" and res.get("extra_cases") == ["case-999"])
    check("no output, or an output that is not an object keyed by case id, is no pass",
          tc.score(bi, bi_cases, None, 16)["reproduced"] == 0
          and "keyed by case id" in tc.score(bi, bi_cases, [True], 16)["problem"])

    saved_pin = tc.REGISTRY_PIN
    try:
        tc.REGISTRY_PIN = "0" * 64
        check("a copy of the registry's corpus that is not the pinned bytes is refused by name",
              refused_with(lambda: tc.load(bi), "trace-registry-verifier-v1/verifier-v1.json does not match its pinned"))
    finally:
        tc.REGISTRY_PIN = saved_pin
    tmp = tempfile.mkdtemp()
    saved_dir = tc.REGISTRY_DIR
    try:
        d = os.path.join(tmp, "r")
        shutil.copytree(tc.REGISTRY_DIR, d)
        tc.REGISTRY_DIR = d
        open(os.path.join(d, "verifier-v2.json"), "w").write("{}")
        check("a folder holding another file beside the pinned copy is refused",
              refused_with(lambda: tc.load(bi), "holds other files than verifier-v1.json"))
        os.remove(os.path.join(d, "verifier-v2.json"))
        text = open(os.path.join(d, "verifier-v1.json"), encoding="utf-8").read()

        def as_pinned(t):   # a changed copy, pinned as if it were the real one: what the inventory alone refuses
            open(os.path.join(d, "verifier-v1.json"), "w", encoding="utf-8").write(t)
            tc.REGISTRY_PIN = hashlib.sha256(t.encode("utf-8")).hexdigest()

        doc = json.loads(text)
        as_pinned(json.dumps(dict(doc, cases=doc["cases"][:-1])))
        check("even pinned, a corpus without all 28 cases is refused",
              refused_with(lambda: tc.load(bi), "does not hold the 28 cases"))
        as_pinned(json.dumps(dict(doc, cases=doc["cases"][:-1] + [doc["cases"][0]])))
        check("even pinned, a case id used twice is refused", refused_with(lambda: tc.load(bi), "an id used once"))
        as_pinned(json.dumps(dict(doc, cases=[dict(doc["cases"][0], expected=1)] + doc["cases"][1:])))
        check("even pinned, an expectation of 1 for true is refused", refused_with(lambda: tc.load(bi), "expected true or false"))
        as_pinned(json.dumps(dict(doc, cases=[dict(doc["cases"][0], note="x")] + doc["cases"][1:])))
        check("even pinned, a case with a member the format does not have is refused",
              refused_with(lambda: tc.load(bi), "an id used once"))
        as_pinned(text.replace('"format"', '"format": "x", "format"', 1))
        check("even pinned, a member name used twice in one object is refused",
              refused_with(lambda: tc.load(bi), "twice in one object"))
    finally:
        tc.REGISTRY_DIR = saved_dir
        tc.REGISTRY_PIN = saved_pin
        shutil.rmtree(tmp)
    check("the registry's groups load the same twice", all(tc.load(REG + "/" + op) == groups[op] for op in tc.OPERATIONS))

    # TRACE's canonicalization vectors
    ccases, cbatch = tc.load(CAN)
    craw = {f: tc.read_canon(f) for f in tc.CANON_FILES}
    check("the 4 canonicalization vectors, each pinned, 8,663 bytes between them, the same commit as the anchor vectors",
          sorted(tc.CANON_FILES) == ["01-non-ascii-values.json", "02-non-bmp-values.json", "03-utf16-key-order.json",
                                     "04-utf16-key-order-nested.json"]
          and sum(os.path.getsize(os.path.join(tc.CANON_DIR, f)) for f in tc.CANON_FILES) == 8663
          and all(hashlib.sha256(open(os.path.join(tc.CANON_DIR, f), "rb").read()).hexdigest() == sha
                  for f, sha in tc.CANON_FILES.items())
          and tc.CANON_SOURCE["commit"] == tc.SOURCE["commit"])
    check("each is named once and expected to pass TR-SIG, as TRACE's vectors say, and names the ad-hoc forms it diverges "
          "under from the three TRACE's test has",
          ccases == {"non-ascii-values": "pass", "non-bmp-values": "pass", "utf16-key-order": "pass",
                     "utf16-key-order-nested": "pass"}
          and all(v["expected_tr_sig"] == "PASS" and set(v["diverges_under"]) <= set(tc.AD_HOC) for v in craw.values()))
    check("the batch names the corpus, the schema, and the commit, path and licence the vectors were copied from",
          cbatch["corpus"] == CAN and cbatch["schema"] == "tsunagi-trace-canonicalization-batch-v1"
          and cbatch["source"] == {"repo": "agentrust-io/trace-spec", "commit": tc.SOURCE["commit"],
                                   "path": "conformance/tests/vectors/canonicalization", "license": "Apache-2.0"})
    check("the batch hands each vector its record alone, the pinned file's own, and no expected status or diverges_under",
          all(set(v) == {"id", "record"} for v in cbatch["vectors"])
          and {v["id"]: v["record"] for v in cbatch["vectors"]} == {v["name"]: v["record"] for v in craw.values()}
          and "PASS" not in json.dumps([v["id"] for v in cbatch["vectors"]]) and "diverges" not in json.dumps(cbatch))
    r = tc.score(CAN, ccases, perfect(ccases), 4)
    check("the pinned statuses reproduce all 4, scored by the board", r["reproduced"] == 4 and r["scored_by"] == "board")
    bad = perfect(ccases)
    bad["non-bmp-values"] = {"value": "fail"}
    bad["utf16-key-order"] = {"value": "PASS"}
    bad["utf16-key-order-nested"] = {"error": "no TR-SIG-005 finding"}
    r = tc.score(CAN, ccases, bad, 4)
    check("a fail, \"PASS\" in capitals, and an error each count against that vector alone",
          r["reproduced"] == 1 and r["per_vector"]["non-ascii-values"]["ok"]
          and r["per_vector"]["non-bmp-values"]["result"] == "fail"
          and "neither pass nor fail" in r["per_vector"]["utf16-key-order"]["problem"]
          and r["per_vector"]["utf16-key-order-nested"]["problem"].startswith("error"))
    saved = dict(tc.CANON_FILES)
    try:
        tc.CANON_FILES["02-non-bmp-values.json"] = "0" * 64
        check("a canonicalization copy that is not the pinned bytes is refused by name",
              refused_with(lambda: tc.load(CAN), "trace-canonicalization-v1/02-non-bmp-values.json"))
    finally:
        tc.CANON_FILES.clear()
        tc.CANON_FILES.update(saved)
    tmp = tempfile.mkdtemp()
    saved_dir = tc.CANON_DIR
    try:
        d = os.path.join(tmp, "c")
        shutil.copytree(tc.CANON_DIR, d)
        tc.CANON_DIR = d
        open(os.path.join(d, "05-made-up.json"), "w").write("{}")
        check("a canonicalization folder holding another file is refused",
              refused_with(lambda: tc.load(CAN), "other files than the 4 pinned"))
        os.remove(os.path.join(d, "05-made-up.json"))
        doc = json.load(open(os.path.join(d, "01-non-ascii-values.json"), encoding="utf-8"))

        def as_pinned_c(obj):
            text = json.dumps(obj)
            open(os.path.join(d, "01-non-ascii-values.json"), "w", encoding="utf-8").write(text)
            tc.CANON_FILES["01-non-ascii-values.json"] = hashlib.sha256(text.encode("utf-8")).hexdigest()
        as_pinned_c(dict(doc, diverges_under=["sort_keys_default", "made_up"]))
        check("even pinned, a vector naming a form TRACE's test does not have is refused",
              refused_with(lambda: tc.load(CAN), "diverges under"))
        as_pinned_c(dict(doc, expected_tr_sig="pass"))
        check("even pinned, an expected status that is not PASS or FAIL is refused",
              refused_with(lambda: tc.load(CAN), "diverges under"))
        as_pinned_c(dict(doc, name="non-bmp-values"))
        check("even pinned, a name used twice is refused", refused_with(lambda: tc.load(CAN), "a name used twice"))
    finally:
        tc.CANON_DIR = saved_dir
        tc.CANON_FILES.clear()
        tc.CANON_FILES.update(saved)
        shutil.rmtree(tmp)
    check("the canonicalization vectors load the same twice", tc.load(CAN) == (ccases, cbatch))

    # TRACE's policy-resolution vectors
    pcases, pbatch = tc.load(POL)
    check("18 files pinned, 34,526 bytes, 13 vectors, 4 bundles and the manifest, the same commit as the anchor vectors",
          len(tc.POLICY_FILES) == 18 and sum(len(tc.read_policy_file(r)) for r in tc.POLICY_FILES) == 34526
          and sum(1 for r in tc.POLICY_FILES if r.startswith("policies/")) == 4 and "resolutions.json" in tc.POLICY_FILES
          and tc.POLICY_SOURCE["commit"] == tc.SOURCE["commit"])
    check("the 13 expected statuses are TRACE's: 3 pass, 7 fail, 1 skip, 2 unverified, as the README's table gives them",
          pcases == {"no-policy-uri": "skip", "resolved-and-matches": "pass", "digest-mismatch-minimal-mutation": "fail",
                     "digest-mismatch-different-object": "fail", "referent-unreachable-no-route": "unverified",
                     "resolved-and-matches-sha384": "pass", "digest-bound-to-other-referent": "fail",
                     "policy-uri-is-a-relative-reference": "fail", "sha384-bound-to-other-referent": "fail",
                     "policy-uri-carries-a-space": "fail", "referent-unreachable-route-fails": "unverified",
                     "expected-policy-matches": "pass", "expected-policy-differs": "fail"})
    check("the batch names the corpus, the schema, and the commit, path and licence the vectors were copied from",
          pbatch["corpus"] == POL and pbatch["schema"] == "tsunagi-trace-policy-batch-v1"
          and pbatch["source"] == {"repo": "agentrust-io/trace-spec", "commit": tc.SOURCE["commit"],
                                   "path": "conformance/tests/vectors/policy-resolution", "license": "Apache-2.0"})
    check("the batch hands each vector its record and the expected policy hash (12 and 13 only), and no expected status",
          all(set(v) == {"id", "record", "expected_policy_hash"} for v in pbatch["vectors"])
          and sorted(v["id"] for v in pbatch["vectors"] if v["expected_policy_hash"]) == ["expected-policy-differs", "expected-policy-matches"]
          and "tr_pol_003" not in json.dumps(pbatch) and '"boundary"' not in json.dumps(pbatch))
    pdir = {k: base64.b64decode(v) for k, v in pbatch["policy_dir"].items()}
    check("the batch hands the policy directory once: the manifest and the 4 bundles, each its pinned bytes",
          sorted(pdir) == sorted(r for r in tc.POLICY_FILES if not r[:2].isdigit())
          and all(hashlib.sha256(b).hexdigest() == tc.POLICY_FILES[r] for r, b in pdir.items()))
    man = json.loads(pdir["resolutions.json"])
    cited = {v["id"]: v["record"].get("policy", {}).get("policy_uri") for v in pbatch["vectors"]}
    check("TRACE's two holes are kept: 05 cites a URI the manifest lacks, 11 a URI mapped to a bundle that is not there",
          cited["referent-unreachable-no-route"] not in man and man[cited["referent-unreachable-route-fails"]] not in pdir)
    r = tc.score(POL, pcases, perfect(pcases), 13)
    check("the pinned statuses reproduce all 13, scored by the board", r["reproduced"] == 13 and r["scored_by"] == "board")
    bad = perfect(pcases)
    bad["no-policy-uri"] = {"value": "pass"}
    bad["referent-unreachable-no-route"] = {"value": "fail"}
    bad["resolved-and-matches"] = {"value": "PASS"}
    r = tc.score(POL, pcases, bad, 13)
    check("skip answered pass, unverified answered fail, and PASS in capitals each count against that vector alone",
          r["reproduced"] == 10 and "not one of pass, fail, skip, unverified" in r["per_vector"]["resolved-and-matches"]["problem"]
          and r["per_vector"]["no-policy-uri"]["result"] == "pass")
    saved = dict(tc.POLICY_FILES)
    try:
        tc.POLICY_FILES["policies/policy-bundle-other.json"] = "0" * 64
        check("a policy copy that is not the pinned bytes is refused by name",
              refused_with(lambda: tc.load(POL), "trace-policy-resolution-v1/policies/policy-bundle-other.json"))
    finally:
        tc.POLICY_FILES.clear()
        tc.POLICY_FILES.update(saved)
    tmp = tempfile.mkdtemp()
    saved_dir = tc.POLICY_DIR
    try:
        d = os.path.join(tmp, "p")
        shutil.copytree(tc.POLICY_DIR, d)
        tc.POLICY_DIR = d
        open(os.path.join(d, "policies", "policy-bundle-gone.json"), "w").write("{}")
        check("a policy folder holding a file that is not pinned is refused (the bundle 11 cites must stay missing)",
              refused_with(lambda: tc.load(POL), "other files than the 18 pinned"))
        os.remove(os.path.join(d, "policies", "policy-bundle-gone.json"))
        os.remove(os.path.join(d, "resolutions.json"))
        check("a policy folder missing a pinned file is refused", refused_with(lambda: tc.load(POL), "other files than the 18 pinned"))
    finally:
        tc.POLICY_DIR = saved_dir
        shutil.rmtree(tmp)
    check("the policy-resolution vectors load the same twice", tc.load(POL) == (pcases, pbatch))

    # real MMR proofs over this project's NENRIN ledger
    ni, nib = tc.load(NCLL + "/mmr_inclusion")
    nc, ncb = tc.load(NCLL + "/mmr_consistency")
    check("the NENRIN proofs: 14 inclusion and 12 consistency cases, as many refused as accepted in each, ids used once",
          (len(ni), sum(ni.values()), len(nc), sum(nc.values())) == (14, 7, 12, 6) and not set(ni) & set(nc))
    check("the batch is the registry corpus's shape, so the registry's readers read it unchanged, and carries no expectation",
          nib["schema"] == ncb["schema"] == "tsunagi-trace-registry-batch-v1"
          and all(set(c) == {"id", "operation", "input"} for c in nib["cases"] + ncb["cases"])
          and {c["operation"] for c in nib["cases"]} == {"mmr_inclusion"} and {c["operation"] for c in ncb["cases"]} == {"mmr_consistency"})
    doc = json.load(open(os.path.join(tc.NCLL_DIR, tc.NCLL_FILE), encoding="utf-8"))
    check("the cases name where they come from: the kept export's first 478 entries, by the SHA-256 of those lines and the "
          "478th entry", doc["source"]["entries"] == 478 and len(doc["source"]["first_lines_sha256"]) == 64
          and len(doc["source"]["head_entry_sha256"]) == 64 and doc["format"] == NCLL)
    r = tc.score(NCLL + "/mmr_inclusion", ni, perfect(ni), 14)
    check("the pinned answers reproduce 14, scored by the board", r["reproduced"] == 14 and r["scored_by"] == "board")
    bad = perfect(ni)
    first_true = next(k for k, v in ni.items() if v)
    bad[first_true] = {"value": 1}
    check("1 for true counts against the case, as in the registry's groups",
          tc.score(NCLL + "/mmr_inclusion", ni, bad, 14)["reproduced"] == 13
          and "not a JSON Boolean" in tc.score(NCLL + "/mmr_inclusion", ni, bad, 14)["per_vector"][first_true]["problem"])
    saved = tc.NCLL_PIN
    try:
        tc.NCLL_PIN = "0" * 64
        check("a copy that is not the pinned bytes is refused", refused_with(lambda: tc.load(NCLL + "/mmr_inclusion"), "pinned sha256"))
    finally:
        tc.NCLL_PIN = saved

    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("TRACE_CORPUS_SELFTEST ok" if not FAILS else "TRACE_CORPUS_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
