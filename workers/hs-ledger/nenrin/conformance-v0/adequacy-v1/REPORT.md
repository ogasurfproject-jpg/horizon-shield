# adequacy-v1: the same measurement, on the corpora the TSUNAGI board runs

Measured 2026-12-06 on horizon-shield `b7c7d2648cfca4e04b3634b8897f2b0f6caf6e7b` by `run_adequacy_v1.py`, which loads `../adequacy-v0/run_adequacy.py` unchanged (sha256 `765551a4a12477e1fe2bc995158ac86a69a42864d3a9d78b7a44d26df26b61d9`) and changes only the list of corpora. The faults and controls are those of adequacy-v0 (`../adequacy-v0/mutations.json`, sha256 `b3a37e7c01941b5931beb68f70d8d644a50309f2a587b3bb3ccb9b18df5998c5`); the checker is the Python port, `sdk-python/src/nenrin_verify/provenance.py` (sha256 `18f656001a20fea5576b05e8bf59e27f3cdc2eaef3365cc720373dc964b3f3cf`, identical to the commit above). Nothing in the frozen corpora was changed. These two runs are the cross check alone (`--no-tool`); the workflow runs the tool adequacy-v0 used on a manual run.

## Result

| set | corpora | fixtures | faults killed | survived | controls |
|---|---|---|---|---|---|
| board | interop-v0, interop-v0.1, interop-v0.2/edge, interop-v0.2/action-presence, interop-v0.3/survivors, interop-v0.3/own-proto: the six provenance corpora the TSUNAGI board runs every night | 79 | 12 of 13 | F9 | hold (the positive control moves 64 fixtures, the inert control none) |
| with-pinned | the six and conformance-v0/pinned, which the board does not run | 109 | 13 of 13 | none | hold (77 and none) |

adequacy-v0 (2026-10-13, five corpora including conformance-v0/pinned, 93 fixtures) killed 5 of the 13. The faults it reported as survivors are now killed by interop-v0.3/survivors and interop-v0.3/own-proto, which the board has run since 2026-10-13 and 2026-10-15.

| fault | board set | fixtures that kill it (board set) | with-pinned |
|---|---|---|---|
| F1 grant signature check removed | killed | 4 | killed |
| F2 receipt signature check removed | killed | 14 | killed |
| F3 wrong key accepted | killed | 1 | killed |
| F4 validity window check removed | killed | 1 | killed (2) |
| F4b not_after bound ignored | killed | 1 | killed |
| F5 action match removed | killed | 8 | killed (9) |
| F6a grant_ref recompute removed | killed | 1 | killed |
| F6b receipt_id recompute removed | killed | 3 | killed |
| F6c receipt.grant_ref binding removed | killed | 1 | killed |
| F7 strict RFC3339 UTC check removed | killed | 1 | killed |
| F8 incomplete pair accepted | killed | 3 | killed (4) |
| F9 action_binding comparison removed | survived | 0 | killed (3) |
| F10 executor authorization (E3) removed | killed | 1 | killed |

The fixture ids for every row are in `board/report.json` and `with-pinned/report.json`.

## What is still thin

- F9 is killed only by three fixtures of conformance-v0/pinned (`s03_abind_upper_grant`, `s03_abind_upper_receipt`, `s03_abind_upper_intent`), which the board does not run. A second implementation that skips the action_binding comparison would pass every corpus on the board tonight.
- On the board set, seven faults (F3, F4, F4b, F6a, F6c, F7, F10) are killed by a single fixture each. One fixture is enough for a kill, and one fixture is also all that stands between that fault and a passing implementation. (Closed later the same day: see the last two sections.)
- The ceiling of adequacy-v0 holds unchanged: the 13 faults were declared by the side that wrote the corpora, a kill shows only that one fixture's outcome moves under that one substitution, rules nobody declared are not measured, and the TRACE corpora (trace-intake, trace-bind, trace-span) are read by another checker and are not covered here.

## Later the same day: conformance-v0/pinned joins the board

The JavaScript reference, the Go port and the PyPI port each reproduce all 30 fixtures of conformance-v0/pinned through the board's own adapters, so the corpus was put on the board for those three (and vendored into the PyPI package, so that nenrin-tsunagi scores it offline as the board does). The set called `board` in `run_adequacy_v1.py` is now the seven corpora the board runs (109 fixtures), which kill 13 of 13; the six-corpus set measured above is kept as `board-before-pinned`. The two runs in `board/` and `with-pinned/` are the ones of the measurement above, made at the commit named there, when `board` still meant the six corpora.

## Later the same day: interop-v0.4/second-kill joins the board, and no fault rests on one fixture

With pinned on the board, six faults were still killed by one fixture each, all of interop-v0.3/survivors: F3 (p02), F4b (p07), F6a (p03), F6c (p05), F7 (p06) and F10 (p08). (F4 has two since pinned joined: p07 and s04_window_inverted.) `../../interop-v0.4/second-kill/` adds a second vector for each, built from a side the first one does not touch, and two clean controls:

| fault | first killer | second killer (interop-v0.4/second-kill) | the other side |
|---|---|---|---|
| F3 wrong key accepted | p02, a grant signed by the provider (refused) | k01, a valid pair and a forged second receipt signed by the caller under the provider's name, outside the window (accepted: 2b sets it aside) | a verifier that tries every party's key refuses a valid pair because of a forged record |
| F4b not_after ignored | p07, executed_at after not_after | k02, the intent's declared_at after not_after | step 3 instead of step 2a |
| F6a grant_ref recompute removed | p03, grant_ref replaced | k03, grant_ref absent | a check that runs only when the field is present |
| F6c receipt binding removed | p05, another grant's ref | k04, this grant's ref in upper case hex | an exact string, not the same value in other letters |
| F7 strict timestamp removed | p06, hour 24 | k05, 31 September in executed_at; k06, 31 September in the grant's not_before | a day not on the calendar, and the grant's own bound |
| F10 executor authorization removed | p08, the receipt from another provider | k07, the intent from another provider | step 3 instead of step 2a |

The JavaScript reference, the Go port and the PyPI port each reproduce 9 of 9 of its signatures, and it is on the board for those three (and vendored into the PyPI package). Measured again (`with-second-kill/`): the set `board` is now the eight corpora the board runs (118 fixtures); it kills 13 of 13, both controls hold, the unmutated port reproduces all 118 signatures, and every fault is killed by at least two fixtures (F1 4, F2 15, F3 2, F4 3, F4b 2, F5 9, F6a 2, F6b 3, F6c 2, F7 3, F8 4, F9 3, F10 2). The seven-corpus set is kept as `board-before-second-kill` (13 of 13, the six faults above at one fixture each). `expect.json` now carries `min_killing_fixtures: 2` for the board set, so the nightly run is red if any fault falls back to a single fixture; with that floor, the seven-corpus set fails with exactly those six (F3, F4b, F6a, F6c, F7, F10).

What this does not change: the faults are still the 13 the corpus side declared, a second kill shows that two fixtures move under the substitution and not that a verifier is correct, and the TRACE corpora are still outside this measurement.

## 2026-12-07: conformance-v0/pinned grows to 45 bundles

A blind run on 2026-12-07, a verifier written from VERIFIER.md alone, found readings the text left open (its notes G1
to G16) and one fail-open: with `require_signatures` false, a grant that names no provider was accepted when one
receipt answered it. VERIFIER.md now settles those readings, the fail-open is closed in verifier_version 0.1.8, and 15
bundles `s13_*` freeze them in conformance-v0/pinned (45 bundles, 30 before). Measured again with the set `board`
(133 fixtures, 118 before): 13 of 13 killed, none survived or silent, both controls hold, and the unmutated port
reproduces all 133 signatures. Two faults gain killers from the new bundles: F1 (grant signature check removed) gains
s13_g13_caller_did_fragment and s13_g15_bad_caller_sig_extra_receipt (6 in all), and F10 (executor authorization
removed) gains s13_g7_provider_equal_objects_nosig (3 in all). Every other fault keeps the killers above.

The reports saved in `board/`, `with-pinned/` and `with-second-kill/` are those of 2026-12-06, with the 30 pinned
bundles. The sets `board` and `board-before-second-kill` read the corpus as it is now, so a rerun counts 133 and 124.

## Rerun

    python3 -I run_adequacy_v1.py --set board --out with-second-kill --no-tool --expect expect.json
    python3 -I run_adequacy_v1.py --set board-before-second-kill --out with-pinned --no-tool --expect expect.json
    python3 -I run_adequacy_v1.py --set board-before-pinned --out before --no-tool --expect expect.json

`expect.json` holds what each set kills, and for the board set the least number of fixtures each fault must be killed by. `.github/workflows/tsunagi-adequacy.yml` runs the board set every night and on every change to the corpora or to the Python port, and is red when a run has no score, when a fault listed as killed survives, or when one is killed by fewer fixtures than the floor.
