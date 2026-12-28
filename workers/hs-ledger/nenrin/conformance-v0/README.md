# conformance-v0: keeping the specs, the reference and every reimplementation in agreement

interop-v0 and interop-v0.1 freeze 18 verdict signatures. They cannot show a rule that no frozen bundle reaches.
This directory is the standing check for those rules, built from what the first independent implementation and two
blind reimplementations (one from the specs as they stood, one from provenance-v0/VERIFIER.md) taught us on 2026-10-04.

- gen_edge_bundles.mjs (the adversary): builds freshly signed bundles that reach the deep rules of VERIFIER.md:
  timestamp grammar and window edges, null versus absent, evidence shapes, action_binding, R3/R4 edges, linkage forms,
  preflight. Every bundle is validly signed, so a disagreement on it is a disagreement about rules, never a broken hash.
- pinned/ (45 bundles): the rules the blind triage of 2026-10-12 found unwritten (S1 to S12, 30 bundles), now
  written into VERIFIER.md and frozen here, one validly signed bundle per rule, with pinned/expected.json holding the
  verdict signature the npm and PyPI references both give. make_pinned.mjs built them (fresh keys, so the committed
  bytes are the frozen ones); pin_expected.py writes expected.json and refuses to when the two references disagree.
  The 15 `s13_*` bundles (2026-12-07) are the readings a blind run of that day found the text left open (GAPS G1 to
  G16) and the unsigned open grant, frozen as that run's probes wrote them; some are malformed on purpose (a bundle that is a
  number, a timestamp bound of false). The JS reference, the PyPI port and the Go port give all 45 signatures from
  verifier_version 0.1.8.
- pinned-s28/ (27 bundles, its own expected.json, TSUNAGI corpus nenrin-conformance-v0-pinned-s28): the conformance run
  of 2026-12-28. The observation {} and its variants (hop or conduct missing or null), on which the reference stopped
  with no report before verifier_version 0.1.9; the edge-z candidates the three implementations already agreed on; the
  readings VERIFIER.md section 5 now writes down (GAPS B4 to B14, and a missing bundle task_id against records whose
  task_id is missing); and s28_r3_party_gap, accepted, which freezes the known weakness Party continuity. They are kept
  apart from pinned/ so that a "45/45" written against pinned/ stays true. make_pinned_s28.mjs builds them with fixed
  keys (each from a named seed) and fixed times, so it writes the same bytes on every run; those that only add or break
  an element start from the frozen pinned/fixtures/s00_base.json. The JS reference (npm 0.12.1), the PyPI port (0.13.1),
  the Go port (v0.7.1) and the blind implementation of 2026-12-28 give all 27 the same signature. pin_expected.py
  writes the expected.json of both folders; differential.py runs both.
- strict-1/ (26 bundles, its own expected.json): delegation_rules strict-1 (VERIFIER.md section 5A, verifier_version
  0.2.0). Each bundle carries its own delegation_rules. make_strict1.mjs builds them with fixed keys and times;
  pin_expected.py and differential.py include the folder. strict-1/README.md lists the 46 published bundles whose
  signature changes when strict-1 is asked for.
  Not part of the conformance condition at the top of VERIFIER.md: a check you can run, and a place to send us
  a disagreement.
- differential.py (the judge): runs the frozen corpora, the pinned bundles and the generated bundles through the published JS verifier,
  the PyPI port and any extra implementation (--impl path.py exposing verify(bundle)), and prints every bundle where a
  verdict signature differs from the JS reference. Exit 1 on any disagreement.

A disagreement is triaged by a person, not by the script, into one of three: the spec is silent or ambiguous (fix the
text, add a frozen vector), the reference is wrong (fix it, release), or the other implementation misread a clear rule.

    node gen_edge_bundles.mjs /tmp/edge.json
    python3 differential.py --edge /tmp/edge.json [--impl your_verify.py]

First run (2026-10-04): JS and the PyPI port agree on all 58 bundles. A blind implementation written before
VERIFIER.md section 5 existed differed on 4, each a rule section 5 now pins (fraction truncation, missing action,
missing prev_evidence_id at seq 0). If you implement VERIFIER.md, run your verifier through this and send us every
disagreement.
