#!/usr/bin/env python3
"""TSUNAGI (繋): every night, run every registered implementation against the corpora and publish where they agree.

    python3 tools/tsunagi/run_board.py --out ops/tsunagi            (from the repository root; clones into a temp dir)
    python3 tools/tsunagi/run_board.py --out /tmp/b --ext-dir DIR    (reuse clones already in DIR, no network)
    python3 tools/tsunagi/run_board.py --out /tmp/b --only ID --local ID=PATH
                                      (try your row against your own working copy before you open the pull request)

Refereed runs (parse "batch_referee"): for the NENRIN corpora the board does not take an implementation's own count on
trust. It writes the fixtures as one batch file (@in), the implementation writes one verdict signature per fixture
(@out), and the board compares each with the corpus's frozen expected.json itself, using the same referee that ships
in the PyPI package (nenrin-tsunagi). A cell says who scored it: the board, or the implementation's own report.

Canonical bytes (parse "batch_canonical_referee"): for a canonical JSON profile the board writes each input JSON text
without its answer (@in), the implementation writes the canonical bytes in hex or a refusal for each (@out), and the board
compares every answer with a corpus pinned in this repository and taken from the profile's own specification. The first
is rvr-canonical-json-v0 of ERC-8404, from the ERC's text (tools/erc8404). Since 2026-12-07 also a2a-task-evidence-canon-v0
in two corpora, /reference and /rfc8785: the evidenceId serialization the A2A Task Evidence proposal has not fixed, each
candidate rule's bytes for the same inputs (workers/a2a-task-evidence/canon-v0); a binding is scored on its own rule's corpus.
Since 2026-12-08 a third, /codepoint-ascii-integer, the rule of AER-1's Section 7.1, on which the board runs the serializer
of the AER-1 conformance runners (zambodotdev/aer-1, conformance.py and conformance.js) at the head of their branch.

YORIAI's vectors (parse "batch_yoriai_referee"): yoriai-measure-v2, yoriai-log-v1 and yoriai-witness-v1, from YORIAI's own
vector files pinned in expected/yoriai-ee6069c/, and yoriai-log-v1-0.16.2 and yoriai-select-v1, from those of its tag v0.16.2
pinned in expected/yoriai-299e481/, yoriai-convert-v1, from that of its tag v0.16.3 pinned in expected/yoriai-e032452/,
yoriai-convert-v1-0.16.4, from that of its tag v0.16.4 pinned in expected/yoriai-c06aafa/, the five of its tag v0.16.5
(yoriai-measure-v2-0.16.5, yoriai-log-v1-0.16.5, yoriai-witness-v1-0.16.5, yoriai-select-v1-0.16.5, yoriai-convert-v1-0.16.5)
pinned in expected/yoriai-4009985/, yoriai-log-v1-0.16.6 and yoriai-witness-v1-0.16.6, from those of its tag v0.16.6 pinned
in expected/yoriai-2c5aeba/ with its attestors file and the root certificate of the enclave that file lists, and
yoriai-witness-v1-0.16.7, from that of its tag v0.16.7 pinned in expected/yoriai-5ae8a0d/ with its attestors file and the two
root certificates that file names (Google's and Intel Trust Authority's).
The board writes what YORIAI's checks hand an implementation (@in), the
implementation writes the value it computed for each vector (@out), and the board compares every value with the pinned one
(yoriai_corpus.py). Vectors are named as YORIAI's checks name a failure.

Receipts (parse "batch_receipt_referee"): x402-delivered-resource-v0 and -v1, the delivered-resource x402 payment receipt
of babyblueviper1/invinoveritas as recorded and copies of it changed one way each (v1 is v0 and two more). The board writes each case's files (@in),
the implementation answers accepted or refused (@out), and the board compares every answer with the corpus pinned in
expected/, whose answers are an outside reader's (tools/x402_receipt), not the receipt author's (receipt_corpus.py).

Payments (parse "batch_payment_referee"): check-payment-v1 and -v0, seven EIP-3009 payments on Base from
babyblueviper1/invinoveritas (b2f7257 and d860b8dc; v1 reviews a verdict checked without bound args as UNSCOPED, and adds
two refuse cases derived from one of them: a settlement at the bound valid_before, and a receipt with two authorizations),
each with every RPC answer a checker reads for it as recorded and, where the case has them, the verdict that reviewed it
and the buyer's bound args. The board writes each case's inputs (@in), the implementation answers settled and reviewed
(@out), and the board compares both with the corpus pinned in expected/, whose answers are an outside reader's
(tools/x402_check_payment) and agree with the cases' author's own (payment_corpus.py). A checker with check_payment.py's
command line runs through adapters/check_payment_batch.py, offline, on the recorded answers only.

The tasuki walk (parse "batch_tasuki_referee"): nenrin-tasuki-walk-v1, the walk of one paid call of the SEKI door link by
link (workers/hs-ledger/nenrin/tasuki-v0/TASUKI.md), as closed worlds of answers: the public's answers of 2026-11-08 and
copies changed one way each. The board writes each case's world and instant (@in), the implementation writes verdict, exit,
causes and [link, state, follows] per link (@out), and the board compares them with the vectors, whose sha256 is pinned in
expected/ (tasuki_corpus.py). Both rows are this project's; the vectors are its own walk's.

TRACE's anchor inclusion vectors (parse "batch_trace_referee"): trace-anchor-inclusion-v1, the 27 numbered vectors of TRACE's
conformance suite (agentrust-io/trace-spec, conformance/tests/vectors/anchor-inclusion at e349f18f, Apache-2.0), copied into
expected/ and each pinned by its sha256. The board writes each vector's claim and receipt with the registry entry TRACE's own
test builds from the receipt (@in), the implementation writes the TR-ANC-002 status it gives (@out), and the board compares
it with the status TRACE's vector expects (trace_corpus.py). The TRACE registry's portable verifier corpus, under the same
parse: trace-registry-verifier-v1/<operation>, the 28 cases of conformance/verifier-v1.json (agentrust-io/trace-registry at
7eab4ee4), copied into expected/ and pinned by its sha256, one group per operation. The board writes each case's id,
operation and input (@in), the implementation writes true (accepted) or false (refused) for each (@out), and the board
compares it with the registry's expectation.
TRACE's canonicalization vectors, under the same parse: trace-canonicalization-v1, the 4 vectors of TRACE's conformance
suite (conformance/tests/vectors/canonicalization at e349f18f), copied into expected/ and each pinned by its sha256. The
board writes each signed record (@in), the implementation writes the status it gives the record's embedded signature
(@out), and the board compares it with the TR-SIG status TRACE's vector expects. TRACE's policy-resolution vectors, under the
same parse: trace-policy-resolution-v1, the 13 vectors of conformance/tests/vectors/policy-resolution at e349f18f with
their 4 policy bundles and manifest, copied into expected/ and each file pinned by its sha256. The board writes each record
and the verifier's expected policy hash, with the bundles and the manifest once (@in), the implementation writes the
TR-POL-003 status it gives (pass, fail, skip or unverified) (@out), and the board compares it with TRACE's. Real MMR proofs
over this project's NENRIN ledger, under the same parse and in the TRACE registry corpus's shapes:
nenrin-cll-proofs-v1/<operation>, 26 cases made by tools/nenrin_cll/board_cases.py, pinned by their sha256.

The ERC-8404 V4 lab (parse "batch_v4lab_referee"): erc8404-v4-lab-v0, the lab's own 109 controls and the report bytes,
result bytes and stage trace its matrix expects for each, copied from the zip the lab's author publishes (pinned by its
sha256) into expected/. The board writes the rows as the lab's replay hands them to its models (@in), the implementation
writes one {reportHex, resultHex, trace} per row id (@out), and the board compares all three with the lab's (v4lab_corpus.py).
The lab's models read the rows on standard input and run through adapters/stdin_rows_batch.py, inside the board's run only.

The CLL signed checkpoint (parse "batch_cll_referee"): the vector sets of action-state-group/checkpointed-local-log, the
reference repository of draft-mih-scitt-checkpointed-local-log, at ed8cd5e0, copied byte for byte into expected/cll-ed8cd5e/
and pinned by sha256: cll-03-signature-v1 (the 26 cases of draft -03's signature section) and the four groups of
cll-checkpoint-conformance-pre03-v1 (54 raw and 14 COSE Ed25519 cases, 90 receipts, 537 outcomes), whose statements are in
the wire form before -03. The board hands each case without its expected answer and compares every answer with the
vectors' (cll_corpus.py).

MHW-0, the mutual head witness between two ledgers (parse "batch_mhw_referee"): the draft's own example window and
vectors (babyblueviper1/preaction-governance-conformance, examples/mutual-head-witness). The corpus holds both ledgers'
bytes, so it is not kept here: each run takes the author's repository at the pinned commit, builds the corpus with
tools/mhw0/build_corpus.py and uses it only when its sha256 is the pinned one. The board hands each case's window whole,
without its expected answer, and compares the set of failed check ids with the vectors' (mhw_corpus.py).

A2A Agent Card signatures (parse "a2a_card_readings"): the groups of a2a-card-sign-v01 in workers/a2a-card-sign. The
implementation prints one report with a verdict per case under each reading its run declares; the board compares every
verdict with this repository's pinned copy of the group, checks the frozen copy the run reads (if the row names one)
byte for byte, and checks an admitted card's canonical digest against the forms the case names. The official A2A Python
SDK runs through adapters/a2a_sdk_card.py in its own environment; the official .NET SDK through adapters/a2a_dotnet_card,
built inside the board's run against the SDK's checkout; the JS SDK through adapters/a2a_js_card.mjs on the SDK's own
build; the Go SDK through adapters/a2a_go_card, copied into the SDK's module and built there.

Nightly differential: the adversary in conformance-v0 signs a fresh set of edge bundles every run (new keys, no
frozen answer), every implementation that can take a batch reads them, and the board lists each bundle on which two
of them disagree. A disagreement is a finding about the spec, the reference or the other implementation; a person
triages it, never this script.

History and badges: each run is added to history.json (consecutive passing runs, the commit each cell last moved to),
and badges/<id>.json is a shields.io endpoint an author can put in their own README.

The ledger, graded by an outside checker (ledger_vlc.py): each night this project's own JIDEC ledger is read by VLC-1's
vlc-check 1.0.0 (Matthew Moore, MIT; wheel and adapter pinned by sha256) against the head in the newest checkpoint entry
whose OpenTimestamps proof is in a Bitcoin block; the board checks that proof and the block header itself, and every head
stamped inside the entries it reads. The row is in board.json (ledger_vlc), history.json and BOARD.md. It needs the
network; it is skipped with --only or --no-ledger-vlc.

Each row of implementations.json is code in its author's own repository. The board clones it at the default branch
head, runs the command in the row against this repository's corpus, and records the commit it ran, the exit code,
the counts and, where the implementation prints them, one result per vector. Rows marked ours are one column among
the others. A disagreement is written down as a disagreement; nothing here turns it into a pass.

What a green cell establishes: that this code, at this commit, reproduced this corpus's expectations on this run.
What it does not: that the corpus is right, that the code is correct elsewhere, or anything about who wrote it.

A row may also name own_ci: runs of the board's referee in the author's own CI (the reusable workflow
tsunagi-conformance.yml, pinned to a commit of this repository), each with the corpus, the workflow, the board commit
it pins and one passing run the author names. BOARD.md links them under "In the authors' own CI"; the board never
runs them, and they do not change any cell.

Writes board.json (the whole result, canonical JSON, with its own sha256) and BOARD.md (the table people read).
The cloning and running part needs no token and no secret; the workflow runs it with a read-only token.

Nightly, no implementation runs where the board is scored (since 2026-12-08). Each implementation runs in a job of its
own with --record: every call to its code (a setup step, a command, a batch, the differential's batch) goes through
outside(), which runs it and writes what came back to a tape, at the commit the run's plan resolved (--heads), on the
fresh bundles the plan made once (--gen). The scoring job runs with --replay: the same calls are answered from the tapes
that tape_gate.py found to be each implementation's own job's record, and nothing outside runs there, so code an
implementation runs can change its own answers, never the referee, the corpora, the board's files or another
implementation's answers. A tape that is missing, made at another commit, or that ran another commit than the plan's
makes its rows not run, with the reason. Without --record or --replay, every call runs in place, as before (local runs,
ci_run.py, the pull request preview).
"""
import argparse, base64, copy, gzip, hashlib, importlib.util, json, os, re, shutil, signal, stat, subprocess, sys, tempfile, time, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
TIMEOUT = 900
NENRIN = os.path.join(ROOT, "workers", "hs-ledger", "nenrin")
HISTORY_KEEP = 60
KEEP_REPORTS = None   # --keep-reports DIR: write each crosswalk comparison report the board scored, by implementation and mode
# What outside code must not be able to change between runs: the corpora the board scores against, the generator, and
# the board's own tools and adapters. Snapshotted before anything outside runs, checked and restored after each run.
GUARDED = [os.path.join(NENRIN, d) for d in ("interop-v0", "interop-v0.1", "interop-v0.2", "interop-v0.3", "conformance-v0", "sdk", "sdk-python/src",
                                             "musubi-v0", "trace-intake-v0", "trace-bind-v0", "trace-span-v0", "trace-pin-v0",
                                             "vate-s3-v0", "tasuki-v0")] + [HERE, os.path.join(ROOT, "tools", "erc8404"),
                                                               os.path.join(ROOT, "tools", "x402_receipt"),
                                                               os.path.join(ROOT, "tools", "x402_check_payment"),
                                                               os.path.join(ROOT, "tools", "trace_anchor"),
                                                               os.path.join(ROOT, "tools", "mhw0"),
                                                               os.path.join(ROOT, "tools", "peer_head"),
                                                               os.path.join(ROOT, "workers", "a2a-card-sign", "interop-matrix", "vectors"),
                                                               os.path.join(ROOT, "workers", "a2a-task-evidence", "canon-v0")]

# The a2a-approval-v2 vectors (babyblueviper1, settle v1.10's approver), refereed by the board from this repository's pinned copy,
# not from the author's repository: an implementation cannot change the answers it is scored against (2026-10-09, #34).
APPROVAL_CORPORA = {
    "musubi-approval-v2": (os.path.join(NENRIN, "musubi-v0", "fixtures", "babyblueviper1_approver_v2", "vectors.json"),
                           "75b03692f44bc7dd68791e2135d9f8c11569cc95e86fce35bf866906b7904c9b"),
}


def load_approval_corpus(name):
    """(cases {id: {result, reason}}, batch [{name, contract, approval}]). The batch carries no expected value."""
    path, pin = APPROVAL_CORPORA[name]
    raw = open(path, "rb").read()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("%s does not match its pinned sha256" % os.path.relpath(path, ROOT))
    V = json.loads(raw.decode("utf-8"))
    cases = {v["id"]: {"result": v["expect"]["result"], "reason": v["expect"].get("reason")} for v in V["vectors"]}
    batch = [{"name": v["id"], "contract": V["contracts"][v["contract"]], "approval": v.get("approval")} for v in V["vectors"]]
    return cases, batch


def score_approval(cases, result, total):
    """Compare each {result, reason} with the pinned expectation, exactly. A missing case, an error, an extra key or an extra
    case counts against the implementation. Same shape of cell as the NENRIN referee's."""
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got = result.get(k) if ok_out else None
        good = (isinstance(got, dict) and set(got) <= {"result", "reason"}
                and got.get("result") == want["result"] and got.get("reason") == want["reason"])
        n += good
        per[k] = {"ok": good, "result": got.get("result") if isinstance(got, dict) else None,
                  "reason": got.get("reason") if isinstance(got, dict) else None, "want": want}
        if isinstance(got, dict) and "error" in got:
            per[k]["error"] = str(got["error"])[:200]
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by case name"
    return out


# Crosswalks: an outside tool that compares two checkers' reports. The board runs it, reads the comparison report it
# writes, and compares every finding with this repository's pinned expectations itself; the tool's exit code is recorded
# but is not the result (2026-10-14, Poke-nushi's NENRIN and VATE S3 crosswalk, VATE #84).
CROSSWALK_CORPORA = {
    "vate-nenrin-s3-crosswalk-v0": (os.path.join(HERE, "expected", "vate-nenrin-s3-crosswalk-v0.json"),
                                    "a339c11bd95cde67dd5b125ee8c946bb08db6a4687e628ab84b72919b1c96919"),
}


def load_crosswalk_expected(name):
    path, pin = CROSSWALK_CORPORA[name]
    raw = open(path, "rb").read()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("%s does not match its pinned sha256" % os.path.relpath(path, ROOT))
    E = json.loads(raw.decode("utf-8"))
    rec = E["records"]
    ours = {c: open(os.path.join(ROOT, rec["ours"], c, rec["file"]), "rb").read() for c in E["cases"]}   # before outside code runs
    return E, ours


def _dig(obj, *keys):
    for k in keys:
        if not isinstance(obj, dict) or k not in obj:
            return None
        obj = obj[k]
    return obj


def _native_sig(rep):
    """verdict plus the refusals as a sorted list of [code, reason]: what the expectations file states for each verifier."""
    if not isinstance(rep, dict) or not isinstance(rep.get("refusals"), list):
        return None
    try:
        refs = sorted([[x.get("code"), x.get("reason")] for x in rep["refusals"]], key=lambda r: json.dumps(r))
    except AttributeError:
        return None
    return {"verdict": rep.get("verdict"), "refusals": refs}


def score_crosswalk(expected, report, mode, records_dir, total, ours):
    """Compare a crosswalk's comparison report with the pinned expectations, finding by finding, and count a case only
    when every one of its findings matches (as agreed in VATE #84). Per case: the NENRIN records it compared are byte for
    byte this repository's, each relationship CW-01..CW-11 has the expected status, each NENRIN verifier (npm, PyPI) has
    the expected verdict and refusals, and VATE has the expected assessment and record_linkage with
    retry_authorized false. The report's
    schema, pins and evidence modes must be the expected ones for this mode."""
    E = expected
    per, problems = {}, []
    want_modes = E["evidence_modes"].get(mode)
    rec = E["records"]
    if not isinstance(report, dict):
        problems.append("the crosswalk wrote no readable comparison report" if report is None else "the report is not a JSON object")
        report = {}
    else:
        if report.get("schema") != E["report_schema"]:
            problems.append("report schema %r, expected %r" % (report.get("schema"), E["report_schema"]))
        for k, v in E["pins"].items():
            if _dig(report, "pins", k) != v:
                problems.append("pins.%s is %r, expected %r" % (k, _dig(report, "pins", k), v))
        if report.get("evidence_modes") != want_modes:
            problems.append("evidence modes %r, expected %r for mode %s" % (report.get("evidence_modes"), want_modes, mode))
    by = {}
    for c in report.get("cases") if isinstance(report.get("cases"), list) else []:
        if isinstance(c, dict) and isinstance(c.get("nenrin_case"), str):
            by[c["nenrin_case"]] = c
    extra = sorted(set(by) - set(E["cases"]))
    if extra:
        problems.append("cases not in the expectations: " + ", ".join(extra[:10]))
    for case, want in E["cases"].items():
        got = by.get(case)
        theirs = None
        if records_dir:
            theirs = read_small(os.path.join(records_dir, case, rec["file"]))
        r = "identical" if theirs is not None and theirs == ours[case] else ("missing" if theirs is None else "different bytes")
        f = {"records": {"ok": r == "identical", "result": r, "want": "identical"}}
        if got is not None:
            if got.get("vate_case") != want["vate_case"]:
                problems.append("%s is paired with VATE case %r, expected %r" % (case, got.get("vate_case"), want["vate_case"]))
            if got.get("evidence_modes") != want_modes:
                problems.append("%s evidence modes %r, expected %r" % (case, got.get("evidence_modes"), want_modes))
        rels = {}
        for x in (got or {}).get("relationships") or []:
            if isinstance(x, dict) and isinstance(x.get("id"), str):
                rels[x["id"]] = x.get("status")
        for rid, st in want["relationships"].items():
            f[rid] = {"ok": rels.get(rid) == st, "result": rels.get(rid), "want": st}
        for k, w in want["native"].items():
            g = _native_sig(_dig(got, "native_reports", k, "report"))
            f["native." + k] = {"ok": g == w, "result": g, "want": w}
        vr = _dig(got, "vate_report", "report")
        g = {k: vr.get(k) for k in want["vate"]} if isinstance(vr, dict) else None
        f["vate"] = {"ok": g == want["vate"], "result": g, "want": want["vate"]}
        bad = [k for k, v in f.items() if not v["ok"]]
        per[case] = {"ok": not bad and got is not None, "result": "all %d findings match" % len(f) if not bad else
                     ("not in the report" if got is None else "differs: " + ", ".join(bad)),
                     "reason": None, "want": "all %d findings" % len(f), "findings": f}
    n = sum(1 for v in per.values() if v["ok"])
    out = {"reproduced": n, "of": len(per), "expected_total": total, "per_vector": per, "scored_by": "board",
           "passed": n == len(per) == total and not problems}
    if problems:
        out["problems"] = problems[:20]
        out["problem"] = problems[0]
    return out


# Canonical bytes: an implementation of a canonical JSON profile answers each input JSON text with its canonical bytes or
# a refusal. The board writes the inputs without the answers and compares every answer with a corpus pinned here, taken
# from the profile's own specification and built by a script beside it (2026-12-02, ERC-8404 rvr-canonical-json-v0:
# tools/erc8404/erc8404_corpus.py from the pinned copy of the ERC).
CANONICAL_CORPORA = {
    "erc8404-rvr-canonical-json-v0": (os.path.join(HERE, "expected", "erc8404-rvr-canonical-json-v0.json"),
                                      "6eb9fb3e1d0b9411a7a353214096a77cea36c47366cb4aef0a3de582874d8db7"),
    # 2026-12-07: the evidenceId of the A2A Task Evidence proposal, one corpus per candidate rule, all from
    # workers/a2a-task-evidence/canon-v0/vectors.json by its gen_vectors.py (which also checks these files). The third,
    # codepoint-ascii-integer (2026-12-08), is the rule AER-1's conformance runners serialize with.
    "a2a-task-evidence-canon-v0/reference": (os.path.join(HERE, "expected", "a2a-task-evidence-canon-v0-reference.json"),
                                             "b32cb528fb8e60270d237381a2cd78c5413bb4fb9038def1a976522dc502da44"),
    "a2a-task-evidence-canon-v0/rfc8785": (os.path.join(HERE, "expected", "a2a-task-evidence-canon-v0-rfc8785.json"),
                                           "3555ff054235e941faec873282e0a26ea2e1e015d0014ca294756d8db5b27918"),
    "a2a-task-evidence-canon-v0/codepoint-ascii-integer": (
        os.path.join(HERE, "expected", "a2a-task-evidence-canon-v0-codepoint-ascii-integer.json"),
        "f14f8d823366b6a14541fa81a2905f44a0b4440dd76b9b9c7b8fcba02e8e330a"),
}
_LOWER_HEX = re.compile(r"(?:[0-9a-f]{2})*")


def load_canonical_corpus(name):
    """(cases {name: expect}, batch [{name, input}]). The batch carries no expected value."""
    path, pin = CANONICAL_CORPORA[name]
    raw = open(path, "rb").read()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("%s does not match its pinned sha256" % os.path.relpath(path, ROOT))
    C = json.loads(raw.decode("utf-8"))
    cases = {c["name"]: c["expect"] for c in C["cases"]}
    if len(cases) != len(C["cases"]):
        raise ValueError("%s names a case twice" % os.path.relpath(path, ROOT))
    return cases, [{"name": c["name"], "input": c["input"]} for c in C["cases"]]


def _canonical_answer(a):
    """("bytes", hex) for {"canonical_hex": lower case hex}, ("rejected", why) for {"rejected": true} with at most a why,
    otherwise (None, what is wrong with it)."""
    if not isinstance(a, dict):
        return None, "missing" if a is None else "not an answer object"
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if set(a) == {"canonical_hex"}:
        h = a["canonical_hex"]
        if isinstance(h, str) and _LOWER_HEX.fullmatch(h):
            return "bytes", h
        return None, "canonical_hex is not whole bytes in lower case hex"
    if a.get("rejected") is True and set(a) <= {"rejected", "why"}:
        return "rejected", a.get("why")
    return None, "neither {canonical_hex} alone nor {rejected: true}"


def _bytes_id(h):
    return "sha256:" + hashlib.sha256(bytes.fromhex(h)).hexdigest()


def score_canonical(cases, result, total):
    """Compare each answer with the pinned expectation exactly: the same canonical bytes, or a refusal where the corpus
    refuses. A refusal's why is recorded, not scored. A missing case, an error, an answer of any other shape or with an
    extra key, and an extra case count against the implementation. result and want are the sha256 of the bytes (for a
    stated case, the digest the specification states) or "rejected"; got_hex keeps what a wrong answer wrote."""
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        kind, val = _canonical_answer(result.get(k) if ok_out else None)
        if "rejected" in want:
            good, w = kind == "rejected", "rejected"
        else:
            good, w = kind == "bytes" and val == want["canonical_hex"], _bytes_id(want["canonical_hex"])
        n += good
        e = {"ok": good, "result": _bytes_id(val) if kind == "bytes" else kind, "reason": None, "want": w}
        if kind is None:
            e["problem"] = val
        elif kind == "rejected" and val is not None:
            e["why"] = str(val)[:200]
        elif kind == "bytes" and not good:
            e["got_hex"] = val[:512]
        per[k] = e
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by case name"
    return out


# A2A Agent Card signatures (a2a-card-sign-v01, the vectors in workers/a2a-card-sign/interop-matrix/vectors): an
# implementation reads every signed card of one group and says whether it admits it, under the readings of the
# specification's section 8.4.1 that its run declares. Its own expected values, comparison and pass are not read. The
# board compares every verdict with this repository's copy of the group (each case's accept_under and reject_under),
# pinned here; where the run reads a frozen copy of the vectors in its own repository (the run's "upstream"), it checks
# that copy is byte for byte this repository's; and an admitted card's canonical digest, where the report gives one, must
# be one of the forms the case names. (2026-12-06: the last three cells scored only by the implementations themselves,
# Probity's s3 and s4 readers and the official A2A Python SDK on s0.)
A2A_CARD_DIR = os.path.join(ROOT, "workers", "a2a-card-sign", "interop-matrix", "vectors", "a2a-card-sign-v01")
A2A_CARD_KEY = "testkey_jwks.json"
A2A_CARD_CORPORA = {
    "a2a-card-sign-v01/s0-control": ("s0-control", "6e7ba79f9334786497ef8ffffd100ee30727f1aabf0f133f51104d95ee662708"),
    "a2a-card-sign-v01/s3-unknown-fields (unknown-retain)":
        ("s3-unknown-fields", "638cc27537cc514f58600d3377e2f7d2afdb18ea23af4b2f888decb6e0dc53b6"),
    # The same group under a name that holds no reading, for runs that declare their own (the official SDKs differ).
    "a2a-card-sign-v01/s3-unknown-fields":
        ("s3-unknown-fields", "638cc27537cc514f58600d3377e2f7d2afdb18ea23af4b2f888decb6e0dc53b6"),
    "a2a-card-sign-v01/s4-dual-name": ("s4-dual-name", "3ad5cb96ec4f3e51cf9a6d3566fb7ae1bcf00b41b6def11ea86620e0fccc9dc2"),
    # Four cards on the axis of s3, each pair differing in one undefined leaf (by kuangmi-bit, from A2A#2122; #202). A
    # group of its own, so s3-unknown-fields keeps the 13 cards results elsewhere were scored against.
    "a2a-card-sign-v01/s3-unknown-isolated":
        ("s3-unknown-isolated", "c103c5d1dbcf9496e55382fb7d144fa1f0f6f853f5f844e1bc1d754bb5bc056f"),
    # The seven inputs of A2A#2122 (kuangmi-bit, issuecomment-7531506944 and 7573586789): the section's example and six
    # variants that differ by the presence of one value, 20 cards, under six readings. A group of its own, so the groups
    # above keep the cards results elsewhere were scored against.
    "a2a-card-sign-v01/s5-rule1-seven-inputs":
        ("s5-rule1-seven-inputs", "fad654ddf4183b4ed9ce5e275df58b3ad8ec54af1fb09db6ea108e457f417909"),
}


def a2a_card_digest(files):
    """The pin of one group: sha256 of the lines "<sha256 of the file>  <file name>", sorted by name, the test key included."""
    lines = "".join("%s  %s\n" % (hashlib.sha256(b).hexdigest(), n) for n, b in sorted(files.items()))
    return hashlib.sha256(lines.encode("utf-8")).hexdigest()


def load_a2a_card_corpus(name):
    """This repository's copy of one group, read before any outside code runs and checked against its pin. Returns
    ({case id: {"accept_under", "reject_under", "forms", "file", "raw"}}, the test key's bytes); forms holds the sha256 of
    each canonical form the case names (canonical_utf8_hex, and one per signature where a card carries several)."""
    sub, pin = A2A_CARD_CORPORA[name]
    d = os.path.join(A2A_CARD_DIR, sub)
    files = {f: open(os.path.join(d, f), "rb").read() for f in sorted(os.listdir(d)) if f.endswith(".json")}
    key = open(os.path.join(A2A_CARD_DIR, A2A_CARD_KEY), "rb").read()
    if a2a_card_digest(dict(files, **{A2A_CARD_KEY: key})) != pin:
        raise ValueError("a2a-card-sign-v01/%s does not match its pinned sha256" % sub)
    cases = {}
    for f, raw in files.items():
        v = json.loads(raw.decode("utf-8"))
        if str(v.get("id")) + ".json" != f:
            raise ValueError("a2a-card-sign-v01/%s/%s does not carry the id of its file name" % (sub, f))
        forms = [v["canonical_utf8_hex"]] + list(v.get("canonical_utf8_hex_per_signature") or [])
        cases[v["id"]] = {"accept_under": list(v["accept_under"]), "reject_under": list(v["reject_under"]),
                          "forms": sorted({hashlib.sha256(bytes.fromhex(h)).hexdigest() for h in forms}),
                          "file": f, "raw": raw}
    return cases, key


def a2a_card_want(case, reading):
    """What this repository's copy says a verifier does with the case under one reading: "admitted", "refused", or None
    when the case does not say. The reading "*" is for a group whose verdicts do not depend on the reading (s0-control):
    the case must list readings on one side only."""
    acc, rej = case["accept_under"], case["reject_under"]
    if reading == "*":
        return "admitted" if acc and not rej else ("refused" if rej and not acc else None)
    return "admitted" if reading in acc else ("refused" if reading in rej else None)


def _a2a_card_got(res, reading, single):
    """The implementation's verdict on one case under one reading, True or False, or None when it gave none: from
    {"readings": {reading: {"admitted": bool}}}, or, for a run that declares one reading, {"admitted": bool}."""
    rd = res.get("readings")
    if isinstance(rd, dict):
        x = rd.get(reading)
        a = x.get("admitted") if isinstance(x, dict) else None
    else:
        a = res.get("admitted") if single else None
    return a if isinstance(a, bool) else None


def score_a2a_card(cases, key, report, readings, upstream, total):
    """Score one run's report case by case. A case counts when the report gives a verdict under every reading the run
    declares and each is the one this repository's copy states, when the copy the run read (if the row names one) holds
    the case byte for byte as this repository does, and when an admitted card's canonical digest, if the report gives
    one, is one of the forms the case names. A case missing from the report, answered twice, or not in this
    repository's copy counts against the run. The report's own pass is kept as implementation_says, not scored."""
    per, problems = {}, []
    results = report.get("results") if isinstance(report, dict) else None
    if not isinstance(results, list):
        problems.append("the run printed no readable report" if report is None else "the report has no list of results")
        results = []
    by = {}
    for r in results:
        if isinstance(r, dict) and isinstance(r.get("id"), str):
            if r["id"] in by:
                problems.append("%s is answered twice" % r["id"])
            by[r["id"]] = r
    extra = sorted(set(by) - set(cases))
    if extra:
        problems.append("cases not in this repository's copy: " + ", ".join(extra[:10]))
    if upstream:
        theirs = read_small(os.path.join(upstream, A2A_CARD_KEY))
        if theirs != key:
            problems.append("the test key in the copy the run read is " + ("missing" if theirs is None else "not byte for byte this repository's"))
    single = len(readings) == 1
    for cid in sorted(cases):
        c, got = cases[cid], by.get(cid)
        f = {}
        if upstream:
            theirs = read_small(os.path.join(upstream, c["file"]))
            st = "identical" if theirs == c["raw"] else ("missing" if theirs is None else "different bytes")
            f["bytes"] = {"ok": st == "identical", "result": st, "want": "identical"}
        admitted = False
        for rd in readings:
            w = a2a_card_want(c, rd)
            a = _a2a_card_got(got or {}, rd, single)
            admitted = admitted or a is True
            f["reading " + rd] = {"ok": w is not None and a is not None and ("admitted" if a else "refused") == w,
                                  "result": None if a is None else ("admitted" if a else "refused"), "want": w}
            if w is None:
                problems.append("this repository's copy does not say what %s gives under %s" % (cid, rd))
        dig = (got or {}).get("canonical_sha256")
        if admitted and dig is not None:
            f["canonical"] = {"ok": dig in c["forms"], "result": dig, "want": "one of the forms the case names"}
        got_v = [f["reading " + rd]["result"] for rd in readings]
        want_v = [f["reading " + rd]["want"] for rd in readings]
        e = {"ok": got is not None and all(v["ok"] for v in f.values()),
             "result": ("not in the report" if got is None else
                        got_v[0] if single else " ".join("%s:%s" % (rd, v) for rd, v in zip(readings, got_v))),
             "reason": None,
             "want": want_v[0] if single else " ".join("%s:%s" % (rd, v) for rd, v in zip(readings, want_v)),
             "findings": f}
        if got is not None and got.get("error") is not None:
            e["problem"] = "error: " + str(got["error"])[:200]
        per[cid] = e
    n = sum(1 for v in per.values() if v["ok"])
    out = {"reproduced": n, "of": len(per), "expected_total": total, "per_vector": per, "scored_by": "board",
           "passed": n == len(per) == total and not problems}
    if isinstance(report, dict) and isinstance(report.get("passed"), bool):
        out["implementation_says"] = report["passed"]
    if problems:
        out["problems"] = problems[:20]
        out["problem"] = problems[0]
    return out


def snapshot():
    snap = {}
    for top in GUARDED:
        for dp, dn, fn in os.walk(top):
            dn[:] = [d for d in dn if d not in ("__pycache__", "node_modules", ".git")]
            for f in fn:
                if f.endswith(".pyc"):
                    continue
                path = os.path.join(dp, f)
                with open(path, "rb") as fh:
                    snap[path] = fh.read()
    return snap


def restore_if_changed(snap):
    """Put back any guarded file an outside run changed; return the paths it changed (relative), empty if none."""
    changed = []
    for path, data in snap.items():
        try:
            cur = open(path, "rb").read()
        except OSError:
            cur = None
        if cur != data:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as fh:
                fh.write(data)
            changed.append(os.path.relpath(path, ROOT))
    return changed


READ_CAP = 4 << 20


def read_small(path, cap=READ_CAP):
    """A file in an implementation's repository, read as the board reads it: a regular file (never a symlink, a device or
    a fifo), at most cap bytes. None when it is not there; a marker that equals no expected bytes when it is larger."""
    try:
        st = os.lstat(path)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode):
        return b"<not a regular file>"
    if st.st_size > cap:
        return b"<larger than the board reads>"
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    except OSError:
        return None
    with os.fdopen(fd, "rb") as f:
        data = f.read(cap + 1)
    return data if len(data) <= cap else b"<larger than the board reads>"


def _referee():
    """The referee module from the PyPI package source, loaded by path so the board needs nothing installed."""
    path = os.path.join(NENRIN, "sdk-python", "src", "nenrin_verify", "tsunagi.py")
    spec = importlib.util.spec_from_file_location("tsunagi_referee", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


REFEREE = _referee()


def _ledger_vlc():
    """ledger_vlc.py beside this file, loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_ledger_vlc", os.path.join(HERE, "ledger_vlc.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


LEDGER_VLC = _ledger_vlc()


def _yoriai():
    """yoriai_corpus.py beside this file: YORIAI's conformance vectors, pinned here and refereed by the board (parse
    "batch_yoriai_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_yoriai_corpus", os.path.join(HERE, "yoriai_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


YORIAI = _yoriai()


def _receipt():
    """receipt_corpus.py beside this file: receipt corpora, pinned here and refereed by the board (parse
    "batch_receipt_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_receipt_corpus", os.path.join(HERE, "receipt_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


RECEIPT = _receipt()


def _payment():
    """payment_corpus.py beside this file: payment corpora, pinned here and refereed by the board (parse
    "batch_payment_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_payment_corpus", os.path.join(HERE, "payment_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _tasuki():
    """tasuki_corpus.py beside this file: the tasuki walk's vectors, pinned here and refereed by the board (parse
    "batch_tasuki_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_tasuki_corpus", os.path.join(HERE, "tasuki_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _trace():
    """trace_corpus.py beside this file: TRACE's anchor inclusion vectors and the TRACE registry's portable verifier corpus,
    pinned here and refereed by the board (parse "batch_trace_referee"). Loaded by path like the referee, before any outside
    code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_trace_corpus", os.path.join(HERE, "trace_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _cll():
    """cll_corpus.py beside this file: the CLL signed checkpoint vector sets, pinned here and refereed by the board (parse
    "batch_cll_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_cll_corpus", os.path.join(HERE, "cll_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


PAYMENT = _payment()
TASUKI = _tasuki()
TRACE = _trace()
CLL = _cll()


def _mhw():
    """mhw_corpus.py beside this file: the MHW-0 corpus, pinned here and refereed by the board (parse
    "batch_mhw_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_mhw_corpus", os.path.join(HERE, "mhw_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


MHW = _mhw()


def _v4lab():
    """v4lab_corpus.py beside this file: the ERC-8404 V4 lab's controls, pinned here and refereed by the board (parse
    "batch_v4lab_referee"). Loaded by path like the referee, before any outside code runs."""
    spec = importlib.util.spec_from_file_location("tsunagi_v4lab_corpus", os.path.join(HERE, "v4lab_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


V4LAB = _v4lab()


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


PLAIN_UNSAFE = frozenset("|[]<>`\\")
# Characters a page does not show, or that reorder what it shows (soft hyphen, zero width, bidi controls and isolates,
# line and paragraph separators, BOM), C1 controls, and halves of surrogate pairs: all become ?.
INVISIBLE = frozenset([0xAD, 0x61C, 0x180E, 0xFEFF] + list(range(0x80, 0xA0)) + list(range(0x200B, 0x2010))
                      + list(range(0x2028, 0x202F)) + list(range(0x2060, 0x206A)) + list(range(0xD800, 0xE000)))
# What GitHub's Markdown turns into a link with no brackets at all (GFM autolinks): a scheme with ://, a word that
# starts www., and an e-mail address.
LINKY = re.compile(r"://|(?<![A-Za-z0-9_.-])www\.|(?<=[A-Za-z0-9._%+-])@(?=[A-Za-z0-9_-])", re.I)


def unlink(s):
    """Text with no autolink left in it: :// becomes :??, www. becomes www?, the @ of an address becomes ?."""
    return LINKY.sub(lambda m: ":??" if m.group(0) == "://" else (m.group(0)[:3] + "?" if m.group(0)[:3].lower() == "www" else "?"), s)


def plain(text, cap=300, links=False):
    """Text that outside code wrote (an error, a tail of its output), as the board keeps it: one line, the last cap
    characters, none of | [ ] < > ` \\, no control or invisible character (each becomes ?), and no autolink (unlink).
    BOARD.md and IMPLEMENTATIONS.md show it as words; it can never become a link, a tag, a code fence, a broken table
    or text that reads in another order. keep_board.py refuses a board whose outside text is not in this form.
    links=True keeps :// and www. (keep_board.py renders the registry's own links with it, nothing outside)."""
    s = "".join(" " if c in "\r\n\t" else ("?" if (c in PLAIN_UNSAFE or ord(c) < 32 or ord(c) == 127 or ord(c) in INVISIBLE) else c)
                for c in str(text)).strip()
    if not links:
        s = unlink(s)
    return s if len(s) <= cap else s[-cap:]


def plain_head(text, cap=600):
    """plain(), keeping the first cap characters (a problem's start says what it is)."""
    s = plain(str(text)[:cap * 2], cap * 2 + 8)
    return s[:cap]


def tails(err, out, cap=300):
    """The end of what outside code printed, each stream through plain(): stderr then stdout when it wrote both, else the
    one it wrote. Keeping stdout only when stderr was empty lost the cause whenever a tool wrote a progress line to
    stderr and its error to stdout (2026-12-09: in tsunagi-conformance-outside the .NET SDK's setup failed, and its
    reason kept fetch_at's line on stderr, not dotnet build's error on stdout)."""
    e, o = plain(err or "", cap), plain(out or "", cap)
    if e and o:
        return "stderr: %s ; stdout: %s" % (plain(err, cap // 2), plain(out, cap - cap // 2))
    return e or o


def bounded(v, depth=0):
    """A value an implementation wrote, as the board keeps it: at most 8 levels, 5000 entries at the top (no corpus is
    near that) and 500 below, 2000 characters per string, integers within 64 bits. What is cut says so. No answer can
    make the board deep, huge or unwritable; every honest board so far is kept unchanged."""
    if isinstance(v, str):
        return v if len(v) <= 2000 else v[:2000] + "...(%d characters)" % len(v)
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, int):
        return v if -(1 << 63) <= v < (1 << 63) else "<an integer past 64 bits>"
    if isinstance(v, float):
        return v
    if depth >= 8:
        return "<nested deeper than the board keeps>"
    cap = 5000 if depth == 0 else 500
    if isinstance(v, dict):
        items = list(v.items())
        out = {str(k)[:200]: bounded(x, depth + 1) for k, x in items[:cap]}
        if len(items) > cap:
            out["..."] = "%d more entries" % (len(items) - cap)
        return out
    if isinstance(v, (list, tuple)):
        out = [bounded(x, depth + 1) for x in list(v)[:cap]]
        if len(v) > cap:
            out.append("%d more entries" % (len(v) - cap))
        return out
    return "<%s>" % type(v).__name__


PER_RUN_KEEP = 256 << 10


def ledger_text(s):
    """Text in the ledger's row that its checker wrote: one line, no invisible character, no autolink, at most 4000."""
    s = "".join(" " if c in "\r\n\t" else ("?" if (ord(c) < 32 or ord(c) == 127 or ord(c) in INVISIBLE) else c) for c in s)
    return unlink(s)[:4000]


def _tidy_ledger(o, path=""):
    if isinstance(o, dict):
        for k in list(o):
            if path == "" and k in ("checker", "adapter"):
                continue
            if path == ".export" and k == "url":
                continue
            v = o[k]
            if isinstance(v, str):
                o[k] = ledger_text(v)
            else:
                _tidy_ledger(v, path + "." + k)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            if isinstance(v, str):
                o[i] = ledger_text(v)
            else:
                _tidy_ledger(v, path + "[]")


def tidy(board):
    """Every text field on the board that outside code could have written, through plain() once more: a reason, a
    stderr tail, a problem, a clone error, a differential's answers. Idempotent for text that already went through it,
    so the board is the form keep_board.py checks by construction, whatever path a text took to get here. The values an
    implementation wrote that the board keeps as data (per_vector, extra, missing) are bounded, and the ledger's text is
    one line with no link."""
    for r in board.get("runs") or []:
        for k in list(r):   # any field a scorer may fill from an answer: bounded first, then the known ones below
            if k not in ("per_vector", "findings", "extra", "missing", "extra_cases", "readings_seen"):
                r[k] = bounded(r[k])
        for k in ("per_vector", "findings"):
            if k in r:
                r[k] = bounded(r[k])
                size = len(json.dumps(r[k], ensure_ascii=False).encode("utf-8"))   # bytes, not characters
                if size > PER_RUN_KEEP:   # the largest honest per_vector so far is 97 KB
                    r[k] = {"...": "the answers were larger than the board keeps (%d bytes)" % size}
        for k in ("extra", "missing", "extra_cases", "readings_seen"):
            if isinstance(r.get(k), list):
                r[k] = [plain_head(x, 200) if isinstance(x, str) else bounded(x, 7) for x in r[k][:100]] + (
                    ["%d more" % (len(r[k]) - 100)] if len(r[k]) > 100 else [])
            elif k in r:
                r[k] = bounded(r[k], 7)
    if isinstance(board.get("ledger_vlc"), dict):
        _tidy_ledger(board["ledger_vlc"])
    for h in (board.get("implementations") or {}).values():
        if isinstance(h.get("clone_error"), str):
            h["clone_error"] = plain_head(h["clone_error"])
    for r in board.get("runs") or []:
        for k in ("reason", "problem"):
            if isinstance(r.get(k), str):
                r[k] = plain_head(r[k])
        if isinstance(r.get("stderr_tail"), str):
            r["stderr_tail"] = plain(r["stderr_tail"], 600)
        if isinstance(r.get("problems"), list):
            r["problems"] = [plain_head(x, 300) for x in r["problems"]]
        if isinstance(r.get("tampered_with"), list):
            r["tampered_with"] = [plain_head(x, 300) for x in r["tampered_with"]]
    for p in board.get("pairs") or []:
        if isinstance(p.get("differ"), list):
            p["differ"] = [plain_head(x, 200) for x in p["differ"]]
    d = board.get("differential")
    if isinstance(d, dict):
        if isinstance(d.get("reason"), str):
            d["reason"] = plain_head(d["reason"])
        if isinstance(d.get("skipped"), dict):
            d["skipped"] = {k: plain_head(v) for k, v in d["skipped"].items()}
        for x in d.get("disagreements") or []:
            if isinstance(x.get("by"), dict):
                x["by"] = {k: plain_head(v, 200) for k, v in x["by"].items()}
    return board


# The nightly score job hands board.json to the keep job as its own job outputs, six parts of 80,000 characters of the
# file's bytes gzip'd and base64'd (plan_board.py --pack board_json ... --parts 6), because code an implementation runs
# may be able to delete artifacts of the run, never change a job output. So what outside rows wrote must never push the
# board past that: fit() cuts the largest answers an outside row wrote (per_vector, findings), largest first, to a note
# saying so, until the board packed that way is at most BOARD_PACKED_BUDGET characters. It runs after every count and
# pair is made, so it changes no result, only how much of an outside row's answers the board keeps. Rows of this
# project are never cut; an honest board that outgrows the budget by itself travels as the artifact, as before.
# GitHub allows a job at most 1 MB of outputs, its size approximated in UTF-16 (two bytes for each base64 character), so
# the six parts hold at most 480,000 characters, and the budget leaves 2,000 of them for the job's other outputs.
BOARD_PACKED_BUDGET = 478000


def board_bytes(board):
    """board.json as it is written."""
    return (json.dumps(board, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def packed_len(board):
    """Characters of board.json gzip'd and base64'd, as plan_board.py --pack carries it."""
    return 4 * ((len(gzip.compress(board_bytes(board), 9, mtime=0)) + 2) // 3)


def fit(board, budget=BOARD_PACKED_BUDGET):
    """The board with the largest outside answers cut to a note, largest first, until it packs to at most budget."""
    if packed_len(board) <= budget:
        return board
    cut = []
    for r in board.get("runs") or []:
        if r.get("ours"):
            continue
        for k in ("per_vector", "findings"):
            v = r.get(k)
            if v is None or (isinstance(v, dict) and set(v) == {"..."}):
                continue
            cut.append((len(json.dumps(v, ensure_ascii=False).encode("utf-8")), r["implementation"], r.get("corpus") or "", k, r))
    for size, _, _, k, r in sorted(cut, key=lambda x: (-x[0], x[1], x[2], x[3])):
        r[k] = {"...": "the answers were cut so the board fits what the nightly run carries (%d bytes)" % size}
        if packed_len(board) <= budget:
            break
    return board


# ---- record and replay: the board is scored where no outside code runs ---------------------------------------------
# Nightly, each implementation runs in a job of its own with --record: every call to its code goes through outside(),
# which runs it and writes down what came back (exit code, output, the output file's bytes). The scoring job runs with
# --replay: the same calls are answered from those tapes and nothing outside runs there, so the referee, the corpora,
# the other implementations' answers and the board's own files are out of every implementation's reach. Without
# either flag, outside() runs the code in place, as one job always did (local runs, ci_run.py).
TAPE_SCHEMA = "hs-tsunagi-tape-v1"
TAPE_MODE = None
RECORDING = None
TAPES = {}
GEN_PATH = None
HEADS = None      # --heads: the commit of every row with a repository, resolved once by the run's plan job
REFUSED = {}      # why a tape was left out (tape_gate.py's _refused.json, or load_tapes)
REPLAY_REASON = set()   # rows whose clone_error is replay's own reason (no tape, another commit), not git's
# The scoring job's fetches of the commits whose files the board reads (a2a upstream vectors, crosswalk records) share
# one budget, so no row's repository can use up the job's 60 minutes and cost the night's board: past it, a row that
# still needs its files is not run, with the reason, and the board is written.
REPLAY_FETCH_BUDGET = 30 * 60
REPLAY_DEADLINE = None
NO_TAPE = "no record of this run from the implementation's own job"
TAPE_CHUNK = 1000        # the tape goes into the implementation's own job log, gzip and base64, in lines of this many
TAPE_GZ_MAX = 8 << 20    # a tape larger than this, compressed, is not printed: the board reads that row as not run


def no_tape(iid):
    """The reason a row reads when replay has no answer from the implementation's own job."""
    why = REFUSED.get(iid)
    return NO_TAPE + (": " + plain(why, 200) if isinstance(why, str) and why else "")


class NoTape(Exception):
    """Replay asked for a call that no tape from the implementation's own job holds (why: None), or holds in a shape
    the board does not read (why: the reason)."""
    def __init__(self, key, why=None):
        super().__init__(key)
        self.why = why


def _num(x, lo, hi):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and lo <= x <= hi


def _text(x):
    return isinstance(x, str) and not any(0xD800 <= ord(c) <= 0xDFFF for c in x)


def step_ok(key, val):
    """Whether a tape's answer to one call has the shape that call returns: (exit, stdout, stderr, seconds) for a
    command or a setup step, plus the report file for a crosswalk, (exit, output file, seconds, tail) for a batch."""
    if not isinstance(val, list):
        return False
    kind = key.split("|", 1)[0]
    code_ok = lambda c: isinstance(c, int) and not isinstance(c, bool) and -(1 << 31) <= c < (1 << 31)  # noqa: E731
    if kind in ("setup", "cmd"):
        return len(val) == 4 and code_ok(val[0]) and _text(val[1]) and _text(val[2]) and _num(val[3], 0, 86400)
    if kind == "crosswalk":
        return (len(val) == 5 and code_ok(val[0]) and _text(val[1]) and _text(val[2]) and _num(val[3], 0, 86400)
                and (val[4] is None or _text(val[4])))
    if kind in ("batch", "diff"):
        return len(val) == 4 and code_ok(val[0]) and (val[1] is None or _text(val[1])) and _num(val[2], 0, 86400) and _text(val[3])
    return False


def compact(board):
    """In a run the board scored, a case answered with exactly the value it wanted is written as {"ok": true} (with any
    other field it had, such as "reason"), without "result" and "want": the value is the corpus's own, pinned in this
    repository, so writing it twice for every passing case added only bytes (2026-12-09: YORIAI's rows of digests were
    most of the board, which travels in job outputs GitHub caps at 1 MB). A case answered otherwise keeps both, and so
    does an ok case whose "want" names a set of answers rather than one value. Pairs are made before this, from the
    full answers, and a run an implementation scored itself is left as it reported."""
    for r in board.get("runs") or []:
        pv = r.get("per_vector")
        if r.get("scored_by") != "board" or not isinstance(pv, dict):
            continue
        for e in pv.values():
            if (isinstance(e, dict) and e.get("ok") is True and "result" in e and "want" in e
                    and e["result"] is not None and e["result"] == e["want"]):
                del e["result"], e["want"]
    return board


def clean(obj):
    """The board as JSON every reader can read: a string half of a surrogate pair becomes U+FFFD, a number that is
    not finite becomes null. Nothing an implementation wrote can then stop the board from being written."""
    if isinstance(obj, str):
        return "".join("\ufffd" if 0xD800 <= ord(c) <= 0xDFFF else c for c in obj) if any(0xD800 <= ord(c) <= 0xDFFF for c in obj) else obj
    if isinstance(obj, float):
        return obj if obj == obj and obj not in (float("inf"), float("-inf")) else None
    if isinstance(obj, dict):
        return {clean(k): clean(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [clean(v) for v in obj]
    return obj


def outside(iid, key, fn):
    """One call to an implementation's code. Record: run it and keep its answer under key. Replay: return the kept
    answer and run nothing. Otherwise: run it. Answers are lists of JSON values, so a tape is plain JSON."""
    if TAPE_MODE == "record":
        val = list(fn())
        RECORDING["steps"][key] = val
        return val
    if TAPE_MODE == "replay":
        tape = TAPES.get(iid)
        if not isinstance(tape, dict) or key not in tape.get("steps", {}):
            raise NoTape(key)
        val = tape["steps"][key]
        if not step_ok(key, val):
            raise NoTape(key, "its record of this call is not in the shape the board reads")
        return val
    return list(fn())


def after_outside(iid, key, snap):
    """Put back any guarded file an outside run changed and return the paths it changed. Record: kept in the tape with
    the call, so the scoring job marks the cell as the implementation's own job saw it. Replay: read from the tape."""
    changed = restore_if_changed(snap) if snap is not None else []
    if TAPE_MODE == "record":
        RECORDING.setdefault("tampered", {})[key] = changed[:20]
    elif TAPE_MODE == "replay":
        kept = ((TAPES.get(iid) or {}).get("tampered") or {})
        kept = kept.get(key) if isinstance(kept, dict) else None
        if isinstance(kept, list):
            changed = changed + [plain(x, 200) for x in kept[:20] if isinstance(x, str)]
    return changed


def planned_commit(impl):
    """The commit this run's plan resolved for a row with a repository: (commit, None), or (None, why not)."""
    h = (HEADS or {}).get(impl["id"])
    if isinstance(h, str) and re.fullmatch(r"[0-9a-f]{40}", h):
        return h, None
    if isinstance(h, dict) and isinstance(h.get("error"), str):
        return None, "its default branch head could not be read: " + plain(h["error"], 200)
    return None, "this run's plan resolved no commit for it"


def ledger_not_run(reason):
    """The ledger row, in ledger_vlc.run's shape, for a night it was not graded."""
    c = LEDGER_VLC.CHECKER
    return {"schema": LEDGER_VLC.SCHEMA, "status": "not_run", "ok": False, "reason": reason,
            "checker": {k: c[k] for k in ("name", "version", "author", "license", "url", "sha256", "module", "module_sha256") if k in c},
            "adapter": dict(LEDGER_VLC.ADAPTER), "export": None, "checkpoint": None, "stamped_heads": None, "anchor": None,
            "cut": None, "grade": None, "controls": None, "earlier": None, "seconds": 0.0}


def _no_constant(name):
    raise ValueError("%s is not JSON" % name)


def load_tapes(tape_dir, commit):
    """Tapes from implementations' own jobs, one file per implementation id. A tape made at another commit of this
    repository, or not in the tape schema, is left out: the board then reads that implementation as not run."""
    tapes, refused = {}, {}
    gate = os.path.join(tape_dir or "", "_refused.json")
    if tape_dir and os.path.isfile(gate):
        try:
            g = json.load(open(gate, encoding="utf-8"))
            refused.update({k: v for k, v in g.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(g, dict) else {})
        except (OSError, ValueError):
            pass
    for name in sorted(os.listdir(tape_dir)) if tape_dir and os.path.isdir(tape_dir) else []:
        if not name.endswith(".json") or name.startswith("_"):
            continue
        iid = name[:-5]
        try:
            with open(os.path.join(tape_dir, name), "rb") as f:
                t = json.loads(f.read().decode("utf-8"), parse_constant=_no_constant)
            json.dumps(t, ensure_ascii=False).encode("utf-8")   # a lone surrogate anywhere: not a tape a record job writes
        except (OSError, ValueError, RecursionError, UnicodeError):
            refused[iid] = "not JSON the board reads"; continue
        if not isinstance(t, dict) or t.get("schema") != TAPE_SCHEMA or t.get("implementation") != iid:
            refused[iid] = "not a tape of this implementation"; continue
        if t.get("repository_commit") != commit:
            refused[iid] = "made at another commit of this repository"; continue
        if not isinstance(t.get("steps"), dict) or not isinstance(t.get("head"), dict):
            refused[iid] = "no steps or head"; continue
        if not all(isinstance(v, list) for v in t["steps"].values()):
            refused[iid] = "a step that is not a list"; continue
        tapes[iid] = t
    return tapes, refused


def _end_group(pgid):
    """Kill whatever is left of a command's own process group: a process an implementation started and left running
    must not live on into the next implementation's run or the board's own writing."""
    try:
        os.killpg(pgid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        pass


def sh(cmd, cwd=None, env=None, timeout=TIMEOUT):
    """Run one command in a process group of its own, and end that group when the command returns or times out."""
    e = dict(os.environ)
    e.update(env or {})
    t0 = time.time()
    try:
        p = subprocess.Popen(cmd, cwd=cwd, env=e, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                             errors="replace", start_new_session=True)   # bytes that are not UTF-8 never stop the board
    except FileNotFoundError as x:
        return 127, "", str(x), 0.0
    try:
        out, err = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        _end_group(p.pid)
        try:
            out, _ = p.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            out = ""
        return 124, out or "", "timeout after %ss" % timeout, round(time.time() - t0, 1)
    _end_group(p.pid)
    return p.returncode, out, err, round(time.time() - t0, 1)


def clone(repo, dest, pin=None, what="pinned commit"):
    """Clone the default branch head, or, when the row names a pin, exactly that commit (a full 40-hex sha agreed with
    the author). A pin that cannot be fetched, or that does not resolve to itself, is a clone error, never a quiet
    fallback to the head."""
    if not os.path.isdir(os.path.join(dest, ".git")):
        code, out, err, _ = sh(["git", "clone", "-q", "--depth", "1", repo, dest], timeout=600)
        if code != 0:
            return False, plain(err)
    if pin:
        if not re.fullmatch(r"[0-9a-f]{40}", pin):
            return False, "pin must be a full 40-hex commit sha"
        code, out, err, _ = sh(["git", "-C", dest, "fetch", "-q", "--depth", "1", "origin", pin], timeout=600)
        if code != 0:
            return False, ("%s %s could not be fetched: " % (what, pin)) + plain(err, 200)
        code, out, err, _ = sh(["git", "-C", dest, "checkout", "-q", "--detach", pin])
        if code != 0 or head(dest) != pin:
            return False, "%s %s could not be checked out" % (what, pin)
    return True, ""


def fetch_commit(repo, dest, commit, timeout=600):
    """Exactly one commit of a repository, for the scoring job to read files from: no branch head is checked out on the
    way, and a symlink in it is checked out as a plain file holding its target's name, so nothing read through it can
    reach outside the checkout. Nothing in it runs. timeout bounds the three git commands together."""
    if not re.fullmatch(r"[0-9a-f]{40}", commit or ""):
        return False, "not a full 40-hex commit sha"
    env = {"GIT_TERMINAL_PROMPT": "0", "GIT_LFS_SKIP_SMUDGE": "1"}
    steps = [["git", "init", "-q", dest],
             ["git", "-C", dest, "-c", "core.symlinks=false", "fetch", "-q", "--depth", "1", "--no-tags", repo, commit],
             ["git", "-C", dest, "-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null", "checkout", "-q", "--detach", commit]]
    end = time.monotonic() + timeout
    for argv in steps:
        left = end - time.monotonic()
        if left < 1:
            return False, "the fetch ran out of the %d seconds it had" % timeout
        code, out, err, _ = sh(argv, env=env, timeout=round(left, 1))
        if code != 0:
            return False, tails(err, out, 200)
    if head(dest) != commit:
        return False, "the fetched commit is not %s" % commit
    return True, ""


def head(dest):
    code, out, _, _ = sh(["git", "-C", dest, "rev-parse", "HEAD"])
    return out.strip() if code == 0 else None


# ---- parsing what each implementation prints ------------------------------------------------------------------
OUT_TAIL = 1 << 16   # counts are read from the last 64 KiB of what an implementation printed
MAX_COUNT = 100000   # no corpus is near this; keep_board.py refuses a count past it


def parse_count_line(out):
    m = re.findall(r"(\d{1,9})/(\d{1,9}) verdict signatures reproduced", out[-OUT_TAIL:])
    return (int(m[-1][0]), int(m[-1][1]), None) if m else (None, None, None)


def parse_all_pass(out, total):
    return (total, total, None) if "ALL PASS" in out else (0, total, None)


def parse_approval_lines(out):
    per = {}
    out = out[-OUT_TAIL:]
    for line in out.splitlines():
        m = re.match(r"^(ok|NG)\s+(\S+)\s+(\S+)\s*(\S*)\s*$", line)
        if m:
            per[m.group(2)] = {"ok": m.group(1) == "ok", "result": m.group(3), "reason": m.group(4) or None}
    m = re.findall(r"(\d{1,9})/(\d{1,9}) agree", out)
    n, t = (int(m[-1][0]), int(m[-1][1])) if m else (sum(v["ok"] for v in per.values()), len(per))
    return n, t, per or None


def parse_json_results(out):
    try:
        d = json.loads(out[out.index("{"):])
        res = d.get("results") or []
        per = {str(r["id"])[:200]: {"ok": bool(r.get("matches")), "canonical_sha256": None if r.get("canonical_sha256") is None else str(r.get("canonical_sha256"))[:200]}
               for r in res[:10000] if isinstance(r, dict) and "id" in r}
    except Exception:   # not JSON, too deep, numbers past the limit, not the shape: no count
        return None, None, None
    return sum(v["ok"] for v in per.values()), len(per), per


def parse_pytest(out):
    out = out[-OUT_TAIL:]
    p = re.findall(r"(\d{1,9}) passed", out)
    f = re.findall(r"(\d{1,9}) failed", out)
    n = int(p[-1]) if p else 0
    return n, n + (int(f[-1]) if f else 0), None


def parse_dotnet_test(out):
    """dotnet test's summary, summed over every line: VSTest's "Passed!  - Failed: 0, Passed: 11, Skipped: 0, Total: 11"
    (one line per test assembly and framework), or the newer "Test summary: total: 11, failed: 0, succeeded: 11,
    skipped: 0". No summary is no count, never a pass."""
    out = out[-OUT_TAIL:]
    m = re.findall(r"(?:Passed|Failed)!\s+-\s+Failed:\s+(\d{1,9}),\s+Passed:\s+(\d{1,9}),\s+Skipped:\s+(\d{1,9}),\s+Total:\s+(\d{1,9})", out)
    if m:
        return sum(int(x[1]) for x in m), sum(int(x[3]) for x in m), None
    m = re.findall(r"[Tt]est summary: total: (\d{1,9}), failed: (\d{1,9}), succeeded: (\d{1,9}), skipped: (\d{1,9})", out)
    if m:
        return sum(int(x[2]) for x in m), sum(int(x[0]) for x in m), None
    return None, None, None


def parse(kind, code, out, total):
    if kind == "count_line":
        n, t, per = parse_count_line(out)
    elif kind == "all_pass":
        n, t, per = parse_all_pass(out, total)
    elif kind == "approval_lines":
        n, t, per = parse_approval_lines(out)
    elif kind == "json_results":
        n, t, per = parse_json_results(out)
    elif kind == "pytest":
        n, t, per = parse_pytest(out)
    elif kind == "dotnet_test":
        n, t, per = parse_dotnet_test(out)
    else:
        raise ValueError("unknown parse kind %r" % kind)
    if (n is not None and n > MAX_COUNT) or (t is not None and t > MAX_COUNT):
        n, t = None, None   # a count past any corpus is no count, never a pass
    passed = code == 0 and n is not None and n == t == total
    return {"reproduced": n, "of": t, "expected_total": total, "passed": passed, "per_vector": per}


def expand(s, impl_dir, board_dir, vectors, io=None):
    if not isinstance(s, str):
        return s
    if s.startswith("@vectors:"):
        return vectors.get(s[len("@vectors:"):], s)
    if io:
        for k, v in io.items():
            s = s.replace(k, v)
    return (s.replace("@hs", ROOT).replace("@impl", impl_dir or "/nonexistent").replace("@board", board_dir))


def _file_b64(path):
    """An output file's bytes for a tape: None when it is missing or larger than the referee reads."""
    try:
        if os.path.getsize(path) > REFEREE.MAX_OUTPUT_BYTES:
            return None
        with open(path, "rb") as f:
            return base64.b64encode(f.read()).decode("ascii")
    except OSError:
        return None


def read_back(data):
    """An output file as REFEREE.read_output reads it, from the bytes a tape kept: None when absent or not JSON."""
    if data is None:
        return None
    with tempfile.TemporaryDirectory(prefix="tsunagi-io-") as t:
        path = os.path.join(t, "out.json")
        try:
            with open(path, "wb") as f:
                f.write(base64.b64decode(data, validate=True))
            return REFEREE.read_output(path)
        except Exception:  # not base64, missing, too large, not JSON, too deep: scored as no output
            return None


def run_batch_raw(cases_batch, cmd, cwd, env, impl_dir, vectors):
    """Write a batch, run a batch-capable implementation on it: [exit, output file as base64 or None, seconds, tail]."""
    with tempfile.TemporaryDirectory(prefix="tsunagi-io-") as t:
        io = {"@in": os.path.join(t, "in.json"), "@out": os.path.join(t, "out.json")}
        with open(io["@in"], "w", encoding="utf-8") as f:
            if isinstance(cases_batch, str):   # a refereed corpus: the fixtures' exact bytes (REFEREE.batch_text)
                f.write(cases_batch)
            else:
                json.dump(cases_batch, f, ensure_ascii=False)
        argv = [expand(x, impl_dir, HERE, vectors, io) for x in cmd]
        code, out, err, secs = sh(argv, cwd=cwd, env=env)
        data = _file_b64(io["@out"])
    return [code, data, secs, tails(err, out)]


def run_batch(cases_batch, cmd, cwd, env, impl_dir, vectors, iid=None, key=None):
    """Return (exit, out dict or None, seconds, stderr tail); through outside() when iid and key are given."""
    if iid is None:
        code, data, secs, tail = run_batch_raw(cases_batch, cmd, cwd, env, impl_dir, vectors)
    else:
        code, data, secs, tail = outside(iid, key, lambda: run_batch_raw(cases_batch, cmd, cwd, env, impl_dir, vectors))
    return code, read_back(data), secs, plain(tail)


def refereed(corpus, code, result, total, cases=None):
    if cases is None:
        cases, _ = REFEREE.load_corpus(corpus, NENRIN)
    res = REFEREE.score(cases, result)
    per = {k: {"ok": v["ok"], "result": v["got"], "reason": None, "want": v["want"]} for k, v in res["per_vector"].items()}
    passed = code == 0 and result is not None and res["reproduced"] == res["of"] == total and not res["extra"]
    out = {"reproduced": res["reproduced"], "of": res["of"], "expected_total": total, "passed": passed, "per_vector": per,
           "scored_by": "board"}
    if res["extra"]:
        out["extra_cases"] = res["extra"]
        if res.get("extra_more"):
            out["extra_cases_more"] = res["extra_more"]
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    return out


def _replay_clone(impl, ext_dir, info):
    """Replay: the commit the implementation's own job ran, from its tape. The repository is fetched here only when the
    board reads files from it (a2a upstream vectors, crosswalk records); nothing in it runs."""
    tape = TAPES.get(impl["id"])
    if not isinstance(tape, dict):
        REPLAY_REASON.add(impl["id"])
        info["clone_error"] = no_tape(impl["id"])
        return None
    h = tape.get("head") or {}
    if h.get("clone_error"):
        info["clone_error"] = plain(h["clone_error"])
        return None
    commit = h.get("commit")
    if not (isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit)):
        REPLAY_REASON.add(impl["id"])
        info["clone_error"] = "the tape from its own job names no commit"
        return None
    want = impl.get("pin") or (planned_commit(impl)[0] if HEADS is not None else None)
    if want and commit != want:   # the commit is the one this run resolved, never one its own job names
        REPLAY_REASON.add(impl["id"])
        info["clone_error"] = "its own job ran commit %s, not %s, the one this run resolved" % (commit[:12], want[:12])
        return None
    if not any(r.get("upstream") or r.get("records") for r in impl["runs"]):
        info["commit"] = commit
        return None
    impl_dir = os.path.join(ext_dir, impl["id"])
    left = REPLAY_DEADLINE - time.monotonic() if REPLAY_DEADLINE is not None else 600
    if left < 30:
        REPLAY_REASON.add(impl["id"])
        info["clone_error"] = "the scoring job had used its %d minutes for fetching files before this row's turn" % (REPLAY_FETCH_BUDGET // 60)
        return None
    ok, err = fetch_commit(impl["repo"], impl_dir, commit, timeout=min(600, left))
    if not ok:
        info["clone_error"] = "the commit its own job ran could not be fetched here: " + plain(err, 200)
        return None
    info["commit"] = commit
    return impl_dir


def run_board(spec, ext_dir, local=None, providers=None):
    rows, vectors, heads, dirs = [], {}, {}, {}
    local = local or {}
    if TAPE_MODE != "replay":
        mine = {i["id"] for i in spec["implementations"]}
        for prov in providers or []:
            # a row of someone else whose vectors a row here reads (@vectors:<corpus>): cloned for its files, never run
            if prov["id"] in mine or not prov.get("repo"):
                continue
            pdir = os.path.join(ext_dir, prov["id"])
            want = prov.get("pin") or (planned_commit(prov)[0] if HEADS is not None else None)
            if HEADS is not None and not want:
                continue
            ok, _ = clone(prov["repo"], pdir, want, "the commit this run resolved")
            if ok:
                for prun in prov["runs"]:
                    if prun.get("vectors"):
                        vectors[prun["corpus"]] = expand(prun["vectors"], pdir, HERE, vectors)
    corpora = {n: REFEREE.load_corpus(n, NENRIN) for n in REFEREE.CORPORA}   # read before any outside code runs
    batch_texts = {n: REFEREE.batch_text(n, NENRIN) for n in REFEREE.CORPORA}
    approval = {n: load_approval_corpus(n) for n in APPROVAL_CORPORA}
    crosswalk = {n: load_crosswalk_expected(n) for n in CROSSWALK_CORPORA}
    canon = {n: load_canonical_corpus(n) for n in CANONICAL_CORPORA}
    yoriai = {n: YORIAI.load(n) for n in YORIAI.CORPORA}
    receipt = {n: RECEIPT.load(n) for n in RECEIPT.CORPORA}
    payment = {n: PAYMENT.load(n) for n in PAYMENT.CORPORA}
    tasuki = {n: TASUKI.load(n) for n in TASUKI.CORPORA}
    trace = {n: TRACE.load(n) for n in TRACE.CORPORA}
    cll = {n: CLL.load(n) for n in CLL.CORPORA}
    mhw = {}
    for n in MHW.CORPORA:   # built from the author's repository at the pinned commit, only when a row here uses it
        if any(r["parse"] == "batch_mhw_referee" and r["corpus"] == n for i in spec["implementations"] for r in i["runs"]):
            try:
                mhw[n] = MHW.load(n)
            except ValueError as e:
                mhw[n] = "the MHW-0 corpus could not be built: " + str(e)[:200]
    v4lab = {n: V4LAB.load(n) for n in V4LAB.CORPORA}
    # only the groups a row here uses: a run for one row in someone else's CI (ci_run.py, the reusable conformance
    # workflow) checks out the board without workers/a2a-card-sign
    a2a_card = {n: load_a2a_card_corpus(n) for n in A2A_CARD_CORPORA
                if any(r["parse"] == "a2a_card_readings" and r["corpus"] == n for i in spec["implementations"] for r in i["runs"])}
    snap = snapshot()
    for impl in spec["implementations"]:
        impl_dir = None
        info = {"id": impl["id"], "ours": impl["ours"], "author": impl["author"], "repo": impl.get("repo"),
                "language": impl.get("language"), "license": impl.get("license"), "commit": None, "clone_error": None}
        if impl.get("own_ci"):
            info["own_ci"] = impl["own_ci"]   # links the author gave to their own CI's runs of the board's referee; never run here
        if impl["id"] in local:
            impl_dir = os.path.abspath(local[impl["id"]])
            info["commit"] = head(impl_dir) or "local-working-copy"
            info["local"] = True
        elif impl.get("repo") and TAPE_MODE == "replay":
            impl_dir = _replay_clone(impl, ext_dir, info)
            if impl.get("pin"):
                info["pinned"] = impl["pin"]
        elif impl.get("repo"):
            impl_dir = os.path.join(ext_dir, impl["id"])
            if impl.get("pin") or HEADS is None:
                want, why, what = impl.get("pin"), None, "pinned commit"
            else:   # the commit the run's plan resolved, so every job of the run reads the same one
                (want, why), what = planned_commit(impl), "the commit this run resolved"
            ok, err = (False, why) if why else clone(impl["repo"], impl_dir, want, what)
            if not ok:
                info["clone_error"] = err or "clone failed"
            else:
                info["commit"] = head(impl_dir)
            if impl.get("pin"):
                info["pinned"] = impl["pin"]
        else:
            info["commit"] = head(ROOT)
        if TAPE_MODE == "record":
            RECORDING["head"] = {"commit": info["commit"], "clone_error": info["clone_error"]}
        heads[impl["id"]] = info
        dirs[impl["id"]] = impl_dir
        for ri, run in enumerate(impl["runs"]):
            if run.get("vectors") and impl_dir:
                vectors[run["corpus"]] = expand(run["vectors"], impl_dir, HERE, vectors)
            row = {"implementation": impl["id"], "ours": impl["ours"], "corpus": run["corpus"], "commit": info["commit"],
                   "pinned": bool(impl.get("pin")), "mode": run.get("mode", "rerun"),
                   "scored_by": "board" if run["parse"] in BOARD_SCORED else "implementation",
                   "expected_total": run["total"]}
            if "mode" in run:
                row["mode_declared"] = True
            if info["clone_error"]:
                row.update({"status": "not_run", "reason": info["clone_error"] if impl["id"] in REPLAY_REASON
                            else "the repository could not be cloned: " + info["clone_error"]})
                rows.append(row); continue
            try:
                cwd = expand(run["cwd"], impl_dir, HERE, vectors)
                env = {k: expand(v, impl_dir, HERE, vectors) for k, v in (run.get("env") or {}).items()}
                if run.get("setup"):
                    skey = "setup|%d|%s" % (ri, run["corpus"])
                    code, out, err, secs = outside(impl["id"], skey,
                                                   lambda: sh([expand(x, impl_dir, HERE, vectors) for x in run["setup"]], cwd=cwd, env=env))
                    if code != 0:
                        row.update({"status": "not_run", "reason": "setup failed (exit %d): %s" % (code, tails(err, out))})
                        tampered = after_outside(impl["id"], skey, snap)
                        if tampered:
                            row.update({"tampered_with": tampered[:20],
                                        "problem": "the run changed files the board scores against; they were restored"})
                        rows.append(row); continue
                if run["parse"] == "a2a_card_readings":
                    cases, key = a2a_card[run["corpus"]]
                    step = "cmd|%d|%s" % (ri, run["corpus"])
                    code, out, err, secs = outside(impl["id"], step,
                                                   lambda: sh([expand(x, impl_dir, HERE, vectors) for x in run["cmd"]], cwd=cwd, env=env))
                    try:
                        report = json.loads(out[out.index("{"):])
                    except (ValueError, RecursionError):   # nothing that starts a JSON object, not JSON from there on, too deep
                        report = None
                    upstream = expand(run["upstream"], impl_dir, HERE, vectors) if run.get("upstream") else None
                    res = score_a2a_card(cases, key, report, run["readings"], upstream, run["total"])
                    row.update({"status": "ran", "exit": code, "seconds": secs, "readings": run["readings"],
                                "stdout_sha256": hashlib.sha256(out.encode()).hexdigest(), **res})
                    if report is None or code != 0:
                        row["stderr_tail"] = tails(err, out)
                    tampered = after_outside(impl["id"], step, snap)
                    if tampered:
                        row.update({"passed": False, "tampered_with": tampered[:20],
                                    "problem": "the run changed files the board scores against; they were restored and the cell is not a pass"})
                    rows.append(row)
                    continue
                if run["parse"] == "crosswalk_findings":
                    E, ours = crosswalk[run["corpus"]]

                    def _crosswalk_raw(run=run, cwd=cwd, env=env, impl_dir=impl_dir):
                        with tempfile.TemporaryDirectory(prefix="tsunagi-io-") as t:
                            io = {"@out": os.path.join(t, "report.json")}
                            code, out, err, secs = sh([expand(x, impl_dir, HERE, vectors, io) for x in run["cmd"]], cwd=cwd, env=env)
                            return [code, out, err, secs, _file_b64(io["@out"])]
                    step = "crosswalk|%d|%s|%s" % (ri, run["corpus"], run.get("mode", "rerun"))
                    code, out, err, secs, data = outside(impl["id"], step, _crosswalk_raw)
                    report = read_back(data)   # missing, too large, not JSON: scored as no report
                    if report is not None:
                        raw = base64.b64decode(data)
                        row["report_sha256"] = hashlib.sha256(raw).hexdigest()
                        if KEEP_REPORTS:
                            os.makedirs(KEEP_REPORTS, exist_ok=True)
                            with open(os.path.join(KEEP_REPORTS, "%s__%s.json" % (impl["id"], run.get("mode", "rerun"))), "wb") as fh:
                                fh.write(raw)
                    records_dir = expand(run["records"], impl_dir, HERE, vectors) if run.get("records") else None
                    res = score_crosswalk(E, report, run.get("mode", "rerun"), records_dir, run["total"], ours)
                    row.update({"status": "ran", "exit": code, "seconds": secs, **res})
                    if report is None or code != 0:
                        row["stderr_tail"] = tails(err, out)
                    tampered = after_outside(impl["id"], step, snap)
                    if tampered:
                        row.update({"passed": False, "tampered_with": tampered[:20],
                                    "problem": "the run changed files the board scores against; they were restored and the cell is not a pass"})
                    rows.append(row)
                    continue
                if run["parse"] in ("batch_referee", "batch_approval_referee", "batch_canonical_referee", "batch_yoriai_referee",
                                    "batch_receipt_referee", "batch_payment_referee", "batch_v4lab_referee", "batch_tasuki_referee",
                                    "batch_trace_referee", "batch_cll_referee", "batch_mhw_referee"):
                    if run["parse"] == "batch_referee":
                        cases, _ = corpora[run["corpus"]]
                        step = "batch|%d|%s" % (ri, run["corpus"])
                        code, result, secs, tail = run_batch(batch_texts[run["corpus"]], run["cmd"], cwd, env, impl_dir, vectors,
                                                             iid=impl["id"], key=step)
                        res = refereed(run["corpus"], code, result, run["total"], cases)
                    else:
                        if run["parse"] == "batch_approval_referee":
                            cases, batch = approval[run["corpus"]]
                            score = score_approval
                        elif run["parse"] == "batch_yoriai_referee":
                            cases, batch = yoriai[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: YORIAI.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_receipt_referee":
                            cases, batch = receipt[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: RECEIPT.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_payment_referee":
                            cases, batch = payment[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: PAYMENT.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_tasuki_referee":
                            cases, batch = tasuki[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: TASUKI.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_trace_referee":
                            cases, batch = trace[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: TRACE.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_cll_referee":
                            cases, batch = cll[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: CLL.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_mhw_referee":
                            if isinstance(mhw[run["corpus"]], str):
                                row.update({"status": "not_run", "reason": mhw[run["corpus"]]})
                                rows.append(row)
                                continue
                            cases, batch = mhw[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: MHW.score(name, c, r, t)  # noqa: E731
                        elif run["parse"] == "batch_v4lab_referee":
                            cases, batch = v4lab[run["corpus"]]
                            score = lambda c, r, t, name=run["corpus"]: V4LAB.score(name, c, r, t)  # noqa: E731
                        else:
                            cases, batch = canon[run["corpus"]]
                            score = score_canonical
                        step = "batch|%d|%s" % (ri, run["corpus"])
                        code, result, secs, tail = run_batch(batch, run["cmd"], cwd, env, impl_dir, vectors,
                                                             iid=impl["id"], key=step)
                        res = score(cases, result, run["total"])
                        res["passed"] = (code == 0 and isinstance(result, dict) and res["reproduced"] == res["of"] == run["total"]
                                         and not res.get("extra_cases"))
                    row.update({"status": "ran", "exit": code, "seconds": secs, **res})
                    if result is None or code != 0:
                        row["stderr_tail"] = tail
                    tampered = after_outside(impl["id"], step, snap)
                    if tampered:
                        row.update({"passed": False, "tampered_with": tampered[:20],
                                    "problem": "the run changed files the board scores against; they were restored and the cell is not a pass"})
                    rows.append(row)
                    continue
                cmd = [expand(x, impl_dir, HERE, vectors) for x in run["cmd"]]
                step = "cmd|%d|%s" % (ri, run["corpus"])
                code, out, err, secs = outside(impl["id"], step, lambda: sh(cmd, cwd=cwd, env=env))
                res = parse(run["parse"], code, out, run["total"])
                res["scored_by"] = "implementation"
                row.update({"status": "ran", "exit": code, "seconds": secs, "stdout_sha256": hashlib.sha256(out.encode()).hexdigest(), **res})
                if code != 0 and not out.strip():
                    row["stderr_tail"] = plain(err)
                tampered = after_outside(impl["id"], step, snap)
                if tampered:
                    row.update({"passed": False, "tampered_with": tampered[:20],
                                "problem": "the run changed files the board scores against; they were restored and the cell is not a pass"})
                rows.append(row)
            except NoTape as x:   # replay found no answer for this call in the tape of the implementation's own job
                for k in ("exit", "seconds", "stdout_sha256", "report_sha256", "readings"):
                    row.pop(k, None)
                row.update({"status": "not_run", "reason": x.why or no_tape(impl["id"])})
                rows.append(row)
            except Exception as x:   # an answer the board cannot read stops this row, never the board
                if snap is not None:
                    restore_if_changed(snap)
                keep = {k: row[k] for k in ("implementation", "ours", "corpus", "commit", "pinned", "mode", "scored_by",
                                            "expected_total", "mode_declared") if k in row}
                row.clear()
                row.update(keep)
                row.update({"status": "not_run", "reason": "the board could not read this run's answer (%s)" % type(x).__name__})
                if rows and rows[-1] is row:
                    continue
                rows.append(row)
    pairs = []
    by = {(r["implementation"], r["corpus"], r["scored_by"]): r for r in rows}
    for p in spec.get("pairs", []):
        sb = p.get("scored_by", "implementation")
        a, b = by.get((p["a"], p["corpus"], sb)), by.get((p["b"], p["corpus"], sb))
        out = {"corpus": p["corpus"], "a": p["a"], "b": p["b"], "what": p["what"], "scored_by": sb}
        if not a or not b or a.get("status") != "ran" or b.get("status") != "ran":
            out.update({"agree": None, "reason": "one side did not run"})
        elif not (isinstance(a.get("per_vector") or {}, dict) and isinstance(b.get("per_vector") or {}, dict)
                  and all(isinstance(v, dict) for v in list((a.get("per_vector") or {}).values()) + list((b.get("per_vector") or {}).values()))):
            out.update({"agree": None, "reason": "one side's answers are not in a shape the board compares"})
        elif a.get("per_vector") and b.get("per_vector"):
            ids = sorted(set(a["per_vector"]) | set(b["per_vector"]))
            same = [i for i in ids if i in a["per_vector"] and i in b["per_vector"]
                    and a["per_vector"][i].get("result") is not None and b["per_vector"][i].get("result") is not None
                    and (a["per_vector"][i].get("result"), a["per_vector"][i].get("reason")) == (b["per_vector"][i].get("result"), b["per_vector"][i].get("reason"))]
            out.update({"agree": len(same) == len(ids), "same": len(same), "of": len(ids),
                        "differ": [i for i in ids if i not in same]})
        else:
            out.update({"agree": bool(a["passed"] and b["passed"]), "same": None, "of": None,
                        "basis": "both reproduce every expectation of the corpus"})
        pairs.append(out)
    diff = differential(spec, heads, dirs, vectors, snap)
    return rows, pairs, heads, diff


def _cell(v):
    """One implementation's answer to one fresh bundle, as plain words (refusals and findings are its own strings)."""
    sig = REFEREE.signature(v)
    if sig is not None:
        return plain_head("%s; refusals %s; findings %s" % (sig["verdict"], ",".join(sig["refusals"]) or "none",
                                                            ",".join(sig["findings"]) or "none"), 200)
    if isinstance(v, dict) and "error" in v:
        return "error: " + plain(str(v.get("error"))[:120], 120)
    return "missing" if v is None else "not a verdict signature"


def differential(spec, heads, dirs, vectors, snap=None):
    """Fresh signed bundles from the adversary, read by every batch-capable implementation; list the disagreements."""
    d = spec.get("differential")
    if not d or not [e for e in d.get("implementations", []) if e["id"] in heads]:
        return None
    g = d["generator"]
    gen_sha = None
    if GEN_PATH:   # made once for the whole run by the generator, so every job reads the same fresh bundles
        try:
            raw = open(GEN_PATH, "rb").read()
            batch, gen_sha = json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()
        except (OSError, ValueError):
            return {"status": "not_run", "reason": "the fresh bundles made for this run could not be read"}
        if TAPE_MODE == "record":
            RECORDING["gen_sha256"] = gen_sha
        if isinstance(batch, dict) and isinstance(batch.get("error"), str):   # the plan's generator failed
            return {"status": "not_run", "reason": plain(batch["error"])}
    elif TAPE_MODE == "replay":
        return {"status": "not_run", "reason": "the fresh bundles made for this run were not given to the scoring job"}
    elif TAPE_MODE == "record":   # an implementation's own job never runs the generator: its bundles come from the plan
        return {"status": "not_run", "reason": "the fresh bundles made for this run were not given to this job"}
    else:
        with tempfile.TemporaryDirectory(prefix="tsunagi-gen-") as t:
            gen = os.path.join(t, "gen.json")
            code, out, err, _ = sh([expand(x, None, HERE, vectors, {"@gen": gen}) for x in g["cmd"]], cwd=expand(g["cwd"], None, HERE, vectors))
            try:
                batch = json.load(open(gen, encoding="utf-8"))
            except (OSError, ValueError):
                return {"status": "not_run", "reason": "the generator failed (exit %d): %s" % (code, tails(err, out))}
    if not isinstance(batch, list) or not all(isinstance(c, dict) and isinstance(c.get("name"), str) for c in batch):
        return {"status": "not_run", "reason": "the fresh bundles are not a list of named cases"}
    results, skipped = {}, {}
    for entry in d["implementations"]:
        iid = entry["id"]
        if iid not in heads:
            continue
        if heads[iid].get("clone_error"):
            skipped[iid] = heads[iid]["clone_error"] if iid in REPLAY_REASON else "not cloned"
            continue
        if TAPE_MODE == "replay" and (TAPES.get(iid) or {}).get("gen_sha256") != gen_sha:
            skipped[iid] = ("its own job read other fresh bundles than this run made" if iid in TAPES else no_tape(iid))
            continue
        impl_dir = dirs.get(iid)
        cwd = expand(entry["cwd"], impl_dir, HERE, vectors)
        env = {k: expand(v, impl_dir, HERE, vectors) for k, v in (entry.get("env") or {}).items()}
        try:
            code, result, secs, tail = run_batch(batch, entry["cmd"], cwd, env, impl_dir, vectors, iid=iid, key="diff")
        except NoTape as x:
            skipped[iid] = x.why or no_tape(iid)
            continue
        except Exception as x:  # one implementation's failure never stops the board
            skipped[iid] = "the run failed: %s" % type(x).__name__
            continue
        if after_outside(iid, "diff", snap):
            skipped[iid] = "the run changed files the board scores against; they were restored and its results are not used"
            continue
        if not isinstance(result, dict):
            skipped[iid] = "no readable output (exit %d): %s" % (code, tail)
            continue
        results[iid] = {c["name"]: _cell(result.get(c["name"])) for c in batch}
    ids = sorted(results)
    if len(ids) < 2 and TAPE_MODE != "record":   # one answer agrees with nothing: there is no comparison to report
        why = "; ".join("%s: %s" % (k, plain(v, 120)) for k, v in sorted(skipped.items()))
        return {"status": "not_run", "reason": plain("fewer than two implementations read the fresh bundles"
                                                     + ("; " + why[:450] if why else ""), 650)}
    dis = []
    for c in batch:
        seen = {i: results[i][c["name"]] for i in ids}
        if len(set(seen.values())) > 1:
            dis.append({"case": c["name"], "by": seen})
    return {"status": "ran", "generator": " ".join(g["cmd"]), "bundles": len(batch), "implementations": ids,
            "skipped": skipped, "agree": len(batch) - len(dis), "disagreements": dis,
            "note": "fresh keys and signatures every run; there is no frozen answer, only whether the implementations agree"}


BOARD_SCORED = ("batch_referee", "batch_approval_referee", "crosswalk_findings", "batch_canonical_referee", "batch_yoriai_referee",
                "batch_receipt_referee", "batch_payment_referee", "batch_v4lab_referee", "batch_tasuki_referee", "batch_trace_referee",
                "batch_cll_referee", "batch_mhw_referee", "a2a_card_readings")


def cell_key(r):
    """One history cell per implementation, corpus, scorer and, for a crosswalk's saved row, mode."""
    return (r["implementation"] + " | " + r["corpus"] + (" | board" if r.get("scored_by") == "board" else "")
            + (" | saved" if r.get("mode") == "saved" else ""))


def update_history(prev, board):
    """Per cell: consecutive passing runs, first pass, the commit it last moved to; keeps the last HISTORY_KEEP runs."""
    hist = {"schema": "hs-tsunagi-history-v0", "cells": {}}
    if isinstance(prev, dict) and isinstance(prev.get("cells"), dict):
        hist["cells"] = prev["cells"]
    day = board["measured_at"]
    for r in board["runs"]:
        key = cell_key(r)
        c = hist["cells"].get(key) or {"first_seen": day, "first_pass": None, "streak": 0, "commit": None, "commit_since": day, "runs": []}
        passed = bool(r.get("passed"))
        c["streak"] = c["streak"] + 1 if passed else 0
        if passed and not c["first_pass"]:
            c["first_pass"] = day
        commit = (r.get("commit") or "")[:12]
        if commit != c.get("commit"):
            c["commit"], c["commit_since"] = commit, day
        c["runs"] = (c["runs"] + [[day, passed, commit[:8]]])[-HISTORY_KEEP:]
        hist["cells"][key] = c
    if isinstance(prev, dict) and isinstance(prev.get("ledger_vlc"), list):
        hist["ledger_vlc"] = prev["ledger_vlc"]
    if isinstance(board.get("ledger_vlc"), dict):   # one row a night: the ledger's VLC-1 grade (ledger_vlc.history_row)
        hist["ledger_vlc"] = (hist.get("ledger_vlc", []) + [LEDGER_VLC.history_row(day, board["ledger_vlc"])])[-HISTORY_KEEP:]
    return hist


def badges(board):
    """One shields.io endpoint per implementation: everything it reproduced on this run, over everything expected."""
    out = {}
    by = {}
    for r in board["runs"]:
        by.setdefault(r["implementation"], []).append(r)
    for iid, runs in by.items():
        if any(r.get("scored_by") == "board" for r in runs):
            runs = [r for r in runs if r.get("scored_by") == "board"]   # the board's own score, not the same corpus twice
        ran = [r for r in runs if r.get("status") == "ran"]
        n = sum(r.get("reproduced") or 0 for r in ran)
        t = sum(r.get("expected_total") or 0 for r in runs)
        allp = bool(runs) and all(r.get("passed") for r in runs)
        ref = any(r.get("scored_by") == "board" for r in ran)
        msg = "%d/%d reproduced%s" % (n, t, ", refereed" if ref else "")
        color = "brightgreen" if allp else ("lightgrey" if not ran else "red")
        out[iid] = {"schemaVersion": 1, "label": "TSUNAGI", "message": msg, "color": color, "cacheSeconds": 3600}
    return out


RAW = "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/ops/tsunagi/badges/"


def to_md(board, hist=None):
    cells = (hist or {}).get("cells", {})
    s = board["summary"]
    L = ["# TSUNAGI board", "",
         "Every night each registered implementation, cloned from its author's own repository, runs against the corpora "
         "in this repository. A cell is one run of one implementation at one commit. Rows marked ours are this "
         "project's own code, one column among the others. Generated by `tools/tsunagi/run_board.py`; the whole "
         "result is `board.json` (sha256 `%s`)." % board["board_sha256"], "",
         "Run at %s. %d of %d runs reproduced every expectation; %d of them scored by the board itself; %d by authors outside this project." % (
             board["measured_at"], s["passed"], s["runs"], s.get("refereed_passed", 0), s["outside_passed"]), "",
         "Scored by: **board** means the board compared every answer the implementation wrote (a verdict signature, an "
         "approval, a crosswalk finding, canonical bytes) with the frozen expectations itself; **self** means the cell "
         "repeats the count the implementation printed.", "",
         "| implementation | author | corpus | result | scored by | passing runs in a row | commit |", "|---|---|---|---|---|---|---|"]
    heads = board["implementations"]
    for r in board["runs"]:
        h = heads[r["implementation"]]
        who = h["author"] + (" (this project)" if r["ours"] else "")
        if r["status"] != "ran":
            res = "not run: " + r["reason"]
        else:
            res = "%s %s/%s" % ("pass" if r["passed"] else "FAIL", r.get("reproduced"), r.get("expected_total"))
        link = r["implementation"] if not h["repo"] else "[%s](%s)" % (r["implementation"], h["repo"][:-4] if h["repo"].endswith(".git") else h["repo"])
        c = cells.get(cell_key(r), {})
        streak = str(c.get("streak", "")) + ((" (since %s)" % c["first_pass"][:10]) if c.get("first_pass") and c.get("streak") else "")
        by = {"board": "board", "implementation": "self"}.get(r.get("scored_by"), "")
        corpus = r["corpus"] + ((" (%s)" % {"saved": "saved reports", "rerun": "checkers run again"}.get(r.get("mode"), r.get("mode")))
                                if r.get("mode_declared") else "")
        L.append("| %s | %s | %s | %s | %s | %s | `%s`%s |" % (link, who, corpus, res, by, streak, (r.get("commit") or "")[:8],
                                                            " pinned" if r.get("pinned") else ""))
    L += ["", "## Two implementations, one corpus", "", "| corpus | a | b | scored by | agree |", "|---|---|---|---|---|"]
    for p in board["pairs"]:
        if p["agree"] is None:
            ag = "not compared: " + p["reason"]
        elif p.get("of"):
            ag = "%s, %d/%d vectors%s" % ("yes" if p["agree"] else "NO", p["same"], p["of"], "" if p["agree"] else " (differ: " + ", ".join(p["differ"]) + ")")
        else:
            ag = ("yes" if p["agree"] else "NO") + ", " + p["basis"]
        L.append("| %s | %s | %s | %s | %s |" % (p["corpus"], p["a"], p["b"], {"board": "board"}.get(p.get("scored_by"), "self"), ag))
    own = [(iid, h, x) for iid, h in sorted(heads.items()) for x in (h.get("own_ci") or [])]
    if own:
        L += ["", "## In the authors' own CI", "",
              "These implementations also run the board's referee in their own repository's CI, through the reusable "
              "workflow `tsunagi-conformance.yml` pinned to a commit of this repository, so a change on their side is "
              "graded where it is made. The board links what the author named; it does not run these, and a later run "
              "there is the author's own record.", "",
              "| implementation | corpus | workflow | board commit it pins | a passing run named by the author |", "|---|---|---|---|---|"]
        for iid, h, x in own:
            L.append("| %s | %s | [%s](%s) | `%s` | [%s](%s) |" % (iid, x["corpus"], x["workflow"].rsplit("/", 1)[-1], x["workflow"],
                                                               x["board_commit"][:8], x["result"], x["run"]))
    d = board.get("differential")
    if d:
        L += ["", "## Tonight's fresh bundles", ""]
        if d.get("status") != "ran":
            L.append("Not run: " + d["reason"])
        else:
            L.append("The adversary (`%s`) signed %d new bundles with new keys. Every implementation that takes a batch read them; "
                     "there is no frozen answer, only whether they agree. Implementations: %s." % (d["generator"], d["bundles"], ", ".join(d["implementations"])))
            L.append("")
            if not d["disagreements"]:
                L.append("They agree on all %d." % d["bundles"])
            else:
                L.append("They agree on %d of %d. Each disagreement below is a finding about the spec, the reference or an "
                         "implementation, triaged by a person:" % (d["agree"], d["bundles"]))
                L += ["", "| bundle | " + " | ".join(d["implementations"]) + " |", "|---|" + "---|" * len(d["implementations"])]
                esc = lambda t: str(t).replace("|", "\\|")
                for x in d["disagreements"]:
                    L.append("| %s | %s |" % (esc(x["case"]), " | ".join(esc(x["by"][i]) for i in d["implementations"])))
            for k, v in sorted(d.get("skipped", {}).items()):
                L.append("")
                L.append("Skipped %s: %s" % (k, v))
    lv = board.get("ledger_vlc")
    if isinstance(lv, dict):
        L += ["", "## The ledger, graded by an outside checker", ""] + LEDGER_VLC.to_md(lv, (hist or {}).get("ledger_vlc"))
    L += ["", "## Join", "",
          "Add your implementation with one pull request: a row in `tools/tsunagi/implementations.json` naming your "
          "public repository, the command, and the corpus. It appears on the next night's board, at your own commit, "
          "in your own repository. A green cell is a reproduction on that run, not an endorsement. "
          "Before you open it, `pip install nenrin-verify` and run `nenrin-tsunagi run <corpus> -- <your command>`: "
          "it scores your verifier exactly as the board does. `tools/tsunagi/README.md` has the contract. For the "
          "canonical JSON of ERC-8404 (`erc8404-rvr-canonical-json-v0`), `tools/erc8404/README.md` has the contract and "
          "the cases, taken from the ERC's own text.", "",
          "Each implementation has a badge you can put in your own README:", "",
          "```", "![TSUNAGI](https://img.shields.io/endpoint?url=%s<implementation-id>.json)" % RAW, "```", ""]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    ap.add_argument("--ext-dir")
    ap.add_argument("--only", help="comma separated implementation ids")
    ap.add_argument("--local", action="append", default=[], metavar="ID=PATH", help="use a working copy instead of cloning")
    ap.add_argument("--history-in", help="the previous history.json, to carry streaks forward")
    ap.add_argument("--no-differential", action="store_true")
    ap.add_argument("--keep-reports", metavar="DIR", help="write each crosswalk comparison report the board scored (its sha256 is in board.json either way)")
    ap.add_argument("--no-ledger-vlc", action="store_true", help="skip the ledger's nightly VLC-1 grade (it needs the network; --only skips it too)")
    ap.add_argument("--implementations", metavar="FILE",
                    help="the rows to run, in the shape of implementations.json (default: the one beside this script). "
                         "ci_run.py uses it to run one row for a checkout in someone else's CI")
    ap.add_argument("--record", metavar="TAPE",
                    help="run exactly one implementation (--only ID) and write every call to its code, with what came back, "
                         "to TAPE; the scoring job replays it")
    ap.add_argument("--replay", metavar="DIR",
                    help="score from the tapes in DIR (<id>.json) and run no implementation's code here")
    ap.add_argument("--gen", metavar="FILE", help="the differential's fresh bundles, made once for every job of a run")
    ap.add_argument("--ledger-only", metavar="FILE", help="run only the ledger's VLC-1 grade and write its row to FILE")
    ap.add_argument("--ledger-in", metavar="FILE", help="the ledger row that the ledger's own job wrote")
    ap.add_argument("--heads", metavar="FILE",
                    help="the commit of every row with a repository, resolved once by the run's plan (plan_board.py): "
                         "a row is cloned at that commit, and replay refuses a tape that ran another")
    a = ap.parse_args()
    global KEEP_REPORTS, TAPE_MODE, RECORDING, TAPES, GEN_PATH, HEADS, REFUSED, REPLAY_DEADLINE
    KEEP_REPORTS = os.path.abspath(a.keep_reports) if a.keep_reports else None
    GEN_PATH = os.path.abspath(a.gen) if a.gen else None
    if a.heads:
        HEADS = json.load(open(a.heads, encoding="utf-8"))
        if not isinstance(HEADS, dict):
            ap.error("--heads: not a JSON object")
    spec = json.load(open(a.implementations or os.path.join(HERE, "implementations.json"), encoding="utf-8"))
    full = copy.deepcopy(spec)
    if a.ledger_only:   # its own job: vlc-check is outside code too
        prev = json.load(open(a.history_in, encoding="utf-8")) if a.history_in and os.path.exists(a.history_in) else None
        snap = snapshot()
        row = LEDGER_VLC.run(out_dir=os.path.join(os.path.abspath(a.out), "ledger"),
                             earlier=prev.get("ledger_vlc") if isinstance(prev, dict) else None)
        tampered = restore_if_changed(snap)
        if tampered:
            row.update({"ok": False, "tampered_with": tampered[:20],
                        "problem": "the run changed files the board scores against; they were restored and the row is not ok"})
        raw = (json.dumps(row, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode("utf-8")
        with open(a.ledger_only, "wb") as f:
            f.write(raw)
        print(LEDGER_VLC.summary(row))
        print("TSUNAGI_LEDGER %s" % hashlib.sha256(raw).hexdigest())
        return 0
    if a.record:
        if not a.only or "," in a.only:
            ap.error("--record runs exactly one implementation: give --only ID")
        TAPE_MODE = "record"
        RECORDING = {"schema": TAPE_SCHEMA, "implementation": a.only, "repository_commit": head(ROOT), "head": {}, "steps": {}}
    if a.replay:
        TAPE_MODE = "replay"
        REPLAY_DEADLINE = time.monotonic() + REPLAY_FETCH_BUDGET
        TAPES, REFUSED = load_tapes(a.replay, head(ROOT))
        print("replay: %d tapes read%s" % (len(TAPES), "".join("; %s left out (%s)" % (k, v) for k, v in sorted(REFUSED.items()))))
    if a.only:
        keep = set(a.only.split(","))
        spec["implementations"] = [i for i in spec["implementations"] if i["id"] in keep]
    ext = os.path.abspath(a.ext_dir or tempfile.mkdtemp(prefix="tsunagi-"))
    os.makedirs(ext, exist_ok=True)
    if a.only:
        spec["pairs"] = [p for p in spec.get("pairs", []) if p["a"] in keep and p["b"] in keep]
        if spec.get("differential"):
            spec["differential"]["implementations"] = [e for e in spec["differential"]["implementations"] if e["id"] in keep]
    if a.no_differential:
        spec.pop("differential", None)
    local = dict(x.split("=", 1) for x in a.local)
    prev = None
    if a.history_in and os.path.exists(a.history_in):
        prev = json.load(open(a.history_in, encoding="utf-8"))   # read before any outside code runs
    providers = [i for i in full["implementations"] if any(r.get("vectors") for r in i["runs"])] if a.only else []
    rows, pairs, heads, diff = run_board(spec, ext, local, providers)
    if a.record:
        # The tape goes into this job's own log, which no other job can write: TSUNAGI_TAPE_PART lines, then one
        # TSUNAGI_TAPE line with the sha256 of the tape itself. tape_gate.py rebuilds it from that log only.
        raw = (json.dumps(RECORDING, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode("utf-8")
        with open(a.record, "wb") as f:
            f.write(raw)
        gz = gzip.compress(raw, 9, mtime=0)
        if len(gz) > TAPE_GZ_MAX:
            print("TSUNAGI_TAPE_TOO_LARGE %s %d" % (a.only, len(gz)))
        else:
            b64 = base64.b64encode(gz).decode("ascii")
            parts = [b64[i:i + TAPE_CHUNK] for i in range(0, len(b64), TAPE_CHUNK)]
            for i, c in enumerate(parts, 1):
                print("TSUNAGI_TAPE_PART %s %d/%d %s" % (a.only, i, len(parts), c))
        print("TSUNAGI_TAPE %s %s" % (a.only, hashlib.sha256(raw).hexdigest()), flush=True)
    ledger = None
    if a.ledger_in:   # the row the ledger's own job wrote: data here, nothing of it runs
        try:
            ledger = json.load(open(a.ledger_in, encoding="utf-8"))
        except (OSError, ValueError, RecursionError):
            ledger = None
        if not isinstance(ledger, dict):
            ledger = ledger_not_run("no record from the ledger's own job")
    elif TAPE_MODE == "replay" and not a.no_ledger_vlc:
        ledger = ledger_not_run("no record from the ledger's own job")
    elif not (a.only or a.no_ledger_vlc):   # after every implementation, with its own snapshot: vlc-check is outside code too
        snap = snapshot()
        ledger = LEDGER_VLC.run(out_dir=os.path.join(os.path.abspath(a.out), "ledger"),
                                earlier=prev.get("ledger_vlc") if isinstance(prev, dict) else None)
        tampered = restore_if_changed(snap)
        if tampered:
            ledger.update({"ok": False, "tampered_with": tampered[:20],
                           "problem": "the run changed files the board scores against; they were restored and the row is not ok"})
    board = {"schema": "hs-tsunagi-board-v1", "measured_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
             "repository_commit": head(ROOT), "implementations": heads, "runs": rows, "pairs": pairs, "differential": diff,
             "summary": {"runs": len(rows), "passed": sum(1 for r in rows if r.get("passed")),
                         "outside_passed": sum(1 for r in rows if r.get("passed") and not r["ours"]),
                         "outside_authors_passing": sorted({heads[r["implementation"]]["author"] for r in rows if r.get("passed") and not r["ours"]}),
                         "refereed_passed": sum(1 for r in rows if r.get("passed") and r.get("scored_by") == "board"),
                         "not_run": sum(1 for r in rows if r.get("status") != "ran")}}
    if ledger is not None:
        board["ledger_vlc"] = ledger
    board = fit(clean(tidy(compact(board))))
    board["board_sha256"] = hashlib.sha256(canonical({k: v for k, v in board.items() if k != "board_sha256"}).encode()).hexdigest()
    os.makedirs(a.out, exist_ok=True)
    hist = update_history(prev, board)
    with open(os.path.join(a.out, "board.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(board, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    with open(os.path.join(a.out, "history.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(hist, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    os.makedirs(os.path.join(a.out, "badges"), exist_ok=True)
    for iid, b in badges(board).items():
        with open(os.path.join(a.out, "badges", iid + ".json"), "w", encoding="utf-8") as f:
            f.write(json.dumps(b, sort_keys=True) + "\n")
    with open(os.path.join(a.out, "BOARD.md"), "w", encoding="utf-8") as f:
        f.write(to_md(board, hist))
    s = board["summary"]
    print("TSUNAGI: %d/%d runs reproduced every expectation (%d refereed by the board, %d outside this project, authors: %s); %d not run; board %s"
          % (s["passed"], s["runs"], s["refereed_passed"], s["outside_passed"], ", ".join(s["outside_authors_passing"]) or "none", s["not_run"], board["board_sha256"][:16]))
    if diff:
        if diff.get("status") == "ran":
            print("differential: %d fresh bundles, %d implementations (%s), agree on %d, disagree on %d"
                  % (diff["bundles"], len(diff["implementations"]), ", ".join(diff["implementations"]), diff["agree"], len(diff["disagreements"])))
        else:
            print("differential: not run: " + diff["reason"])
    if ledger is not None:
        print(LEDGER_VLC.summary(ledger))
    return 0


if __name__ == "__main__":
    sys.exit(main())
