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
- On the board set, seven faults (F3, F4, F4b, F6a, F6c, F7, F10) are killed by a single fixture each. One fixture is enough for a kill, and one fixture is also all that stands between that fault and a passing implementation.
- The ceiling of adequacy-v0 holds unchanged: the 13 faults were declared by the side that wrote the corpora, a kill shows only that one fixture's outcome moves under that one substitution, rules nobody declared are not measured, and the TRACE corpora (trace-intake, trace-bind, trace-span) are read by another checker and are not covered here.

## Later the same day: conformance-v0/pinned joins the board

The JavaScript reference, the Go port and the PyPI port each reproduce all 30 fixtures of conformance-v0/pinned through the board's own adapters, so the corpus was put on the board for those three (and vendored into the PyPI package, so that nenrin-tsunagi scores it offline as the board does). The set called `board` in `run_adequacy_v1.py` is now the seven corpora the board runs (109 fixtures), which kill 13 of 13; the six-corpus set measured above is kept as `board-before-pinned`. The two runs in `board/` and `with-pinned/` are the ones of the measurement above, made at the commit named there, when `board` still meant the six corpora.

## Rerun

    python3 -I run_adequacy_v1.py --set board --out board --no-tool --expect expect.json
    python3 -I run_adequacy_v1.py --set board-before-pinned --out before --no-tool --expect expect.json

`expect.json` holds what each set kills. `.github/workflows/tsunagi-adequacy.yml` runs the board set every night and on every change to the corpora or to the Python port, and is red when a run has no score or when a fault listed as killed survives.
