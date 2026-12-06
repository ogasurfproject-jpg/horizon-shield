# interop-v0.4/second-kill: a second vector for every fault the board killed with one fixture only

Nine provenance bundles, each with the verdict signature (VERIFIER.md section 4: verdict, sorted refusal codes,
sorted finding codes) a conforming verifier must return. TSUNAGI name: `nenrin-interop-v0.4-second-kill`.

## Why

adequacy-v1 (`../../conformance-v0/adequacy-v1/REPORT.md`) measured the 13 declared faults of
`../../conformance-v0/adequacy-v0/mutations.json` on the corpora the TSUNAGI board runs. With conformance-v0/pinned on
the board, all 13 are killed, but six of them by one fixture each, all of interop-v0.3/survivors: F3 (p02), F4b (p07),
F6a (p03), F6c (p05), F7 (p06) and F10 (p08). One fixture is enough for a kill, and one fixture is also all that
stood between each of those faults and a passing implementation. Each vector here kills one of them again, from a
side the first one does not touch, so that no declared fault rests on a single fixture.

## The vectors

Validly signed records (the same three test parties as interop-v0.3/survivors), no observations. All findings are
evidence_bound_unchecked and no_delegation_observations.

| Vector | Changed | Expected (conforming) | Kills | The side the first killer did not touch |
|---|---|---|---|---|
| k00_base | nothing | accepted | none | the clean pair the receipt-side vectors change in one place |
| k00b_base_with_intent | a clean intent added | accepted | none | the clean pair with an intent, which k02 and k07 change in one place |
| k01_forged_second_receipt_set_aside | a second receipt that names the authorized provider but is signed with the caller's key, one second after not_after | accepted | F3 (and F2) | p02 refuses a grant signed by the wrong party. Here the valid pair must be accepted: step 2b sets the forged receipt aside and 2d does not count it. A verifier that tries the key of every party takes the forged receipt as signed, checks it at step 2a and refuses the valid pair |
| k02_intent_declared_after_not_after | the intent's declared_at one second after not_after | refused: preflight_invalid | F4, F4b | p07 tests executed_at; this tests declared_at at step 3 |
| k03_grant_ref_absent | the grant carries no grant_ref | refused: execution_invalid, execution_unreconciled | F6a | p03 replaces grant_ref with another value; a verifier that recomputes it only when present passes p03's shape of check here |
| k04_receipt_grant_ref_upper_case | the receipt names this grant's grant_ref in upper case hex | refused: execution_invalid, execution_unreconciled | F6c | p05 names another grant; this names the same one in other letters, so the binding must compare the exact string |
| k05_executed_at_31_september | executed_at 2026-09-31T00:30:00Z, window 2026-10-01T00:00:00Z to 01:00:00Z | refused: execution_invalid | F7 | p06 writes hour 24; this writes a day that is not on the calendar. Date.parse rolls it over to 1 October, inside the window |
| k06_not_before_31_september | the grant's not_before 2026-09-31T00:00:00Z | refused: execution_invalid | F7 | the same rule on the grant's own bound rather than on executed_at |
| k07_intent_from_unauthorized_provider | the intent is validly signed by a provider other than grant.provider_id | refused: preflight_invalid | F10 | p08 has the receipt from another provider; this has the intent from one (step 3) |

In k03 and k04 the reconciliation step (2d) refuses on its own as well, so the fault is killed through the pair
check's code (execution_invalid disappears), as with p03 and p05. That code is part of the pinned signature.

## Where they come from

`make_second_kill.py` writes `fixtures/*.json` and `expected.json`. Its keys come from the same public labels as the
proposals of adequacy-v0 (sha256 of a label is the Ed25519 seed) and Ed25519 is deterministic, so running it again
writes the same bytes. No key material is stored; the keys are test keys and protect nothing. The intended
signatures in it were written from VERIFIER.md by hand, then checked, not copied from a verifier run.

## What was checked before freezing

- The JS reference (`node run_second_kill.mjs`), the Go port (`go run ./cmd/nenrin-verify-go --corpus
  ../interop-v0.4/second-kill` in `../../sdk-go`) and the Python port (the unmutated baseline of `run_adequacy_v1.py`)
  each give 9/9 of these signatures. The verifiers were not changed for this corpus.
- `run_adequacy_v1.py --set board` (the eight corpora the board runs, this one included, 118 fixtures): 13 of 13
  declared faults killed, both controls hold, and every fault is killed by at least two fixtures (F3 2, F4 3, F4b 2,
  F6a 2, F6c 2, F7 3, F10 2). Without this corpus (`--set board-before-second-kill`, 109 fixtures) the same six are
  killed by one fixture each. `expect.json` now holds the floor of two for the board set, so the nightly run is red if
  a fault ever falls back to a single fixture.

## How to read this (the claim ceiling)

- These vectors kill the faults declared in `mutations.json`, nothing more. Those faults were written by the same side
  that wrote the corpora; a rule nobody declared is invisible to this measurement.
- A second kill does not prove a verifier correct. It shows that two fixtures, built from different sides of the
  rule, each move under the substitution. A different way of getting the same rule wrong may still pass every frozen
  vector.
- The faults were applied to the Python port. That the same vectors separate the same faults in other
  implementations is likely (they pin the outcome of a rule, not of a code path) but was not measured.

## Run

    node run_second_kill.mjs                                              # the JS reference
    npx nenrin-tsunagi run nenrin-interop-v0.4-second-kill -- "<your verifier> {in} {out}"
    nenrin-tsunagi run nenrin-interop-v0.4-second-kill -- "<your verifier> {in} {out}"   # PyPI nenrin-verify
    (cd ../../sdk-go && go run ./cmd/nenrin-verify-go --corpus ../interop-v0.4/second-kill)
    sha256sum -c SHA256SUMS
