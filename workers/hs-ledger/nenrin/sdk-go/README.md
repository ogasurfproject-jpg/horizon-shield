# nenrin-verify-go: the NENRIN provenance verifier in Go

A Go port of the provenance verifier in npm and PyPI `nenrin-verify` (verifier_version 0.2.0). Standard library
only, no network, no clock. It reads a NENRIN provenance bundle and returns the verdict signature the reference
returns: the verdict, the set of refusal codes and the set of finding codes, with each refusal's reason.

```sh
go install github.com/ogasurfproject-jpg/horizon-shield/workers/hs-ledger/nenrin/sdk-go/cmd/nenrin-verify-go@latest

nenrin-verify-go bundle.json                      # report; exit 0 accepted, 1 refused, 2 input error
nenrin-verify-go --corpus ../interop-v0           # reproduce a frozen corpus
```

As a library:

```go
import nv "github.com/ogasurfproject-jpg/horizon-shield/workers/hs-ledger/nenrin/sdk-go/nenrinverify"

v, err := nv.ParseJSON(raw)        // JSON.parse semantics: every number a double, duplicate keys last-wins
rep, err := nv.VerifyBundle(v)     // did:key identities resolve offline; err means the reference throws here
sig := rep.Signature()             // {verdict, refusals, findings}
```

## How it is held to the reference

| check | result |
|---|---|
| interop-v0, interop-v0.1, interop-v0.2/edge, interop-v0.2/action-presence, interop-v0.3/survivors, interop-v0.3/own-proto, interop-v0.4/second-kill (`go test ./...`, `--corpus`) | 5/5, 13/13, 36/36, 9/9, 9/9, 7/7, 9/9 |
| musubi-canonical-v0 shared vectors (`../musubi-v0/canonical_vectors.json`) | 9/9, byte for byte |
| `parity/parity.py`: the 31 frozen parity bundles and their mutations (the same set the Python port is held to), the five interop corpora and 40 signed edge bundles from `../conformance-v0/gen_edge_bundles.mjs`, each parsed by JavaScript and Go from the same text | 27,174 inputs, 0 differences (2,352 on which both throw) against `../sdk/nenrin_verify.mjs` on Node 22 (0.2.1; 27,156 with three corpora at 0.2.0) |
| TSUNAGI, every night from this repository (`ops/tsunagi/BOARD.md`) | one row: the five provenance corpora above and the three TRACE corpora |

The pass condition in `parity.py` is strict: both throw, or the same verdict signature and the same refusals as
(code, reason) in the same order.

```sh
go build -o nenrin-verify-go ./cmd/nenrin-verify-go
node ../conformance-v0/gen_edge_bundles.mjs /tmp/edge.json
python3 parity/parity.py ./nenrin-verify-go --edge /tmp/edge.json
```

## Where the claim stops

- **Same author.** This is a second language written from the reference, not an independent implementation. The
  independent ones are listed in `../interop-v0/INTEROP.md`.
- **Verdict signature only.** The reference report also carries `layers`, `establishes`, `does_not_establish`,
  `rules` and `signers`. This port does not reproduce those texts. The verdict and the codes are what
  `../provenance-v0/VERIFIER.md` section 4 defines as the verdict signature.
- **JavaScript semantics are copied, including the odd ones**, because the reference is the contract: a record
  with an own `__proto__` key loses it from its preimage (Object.assign), `hop.seq` keys that are not numbers are
  ordered the way V8's sort orders them, and an input on which the reference throws returns an error here. Fewer
  than 64 non-numeric `hop.seq` keys are reproduced; 64 or more return `ErrNotReproduced` instead of a guess.
- **Ed25519** is Go's `crypto/ed25519` (RFC 8032, cofactorless, S < L), behind the key rule of VERIFIER.md
  section 5 (canonical encoding of a point of the prime-order subgroup). Within that rule it agrees with OpenSSL
  on every corpus and parity input.
- Raw input bytes that are not valid UTF-8 are decoded per maximal subpart, as Node's `readFileSync(path, "utf8")`
  does.

Cite what it was checked against: Oga, T. (2026). NENRIN provenance verifier: normative procedure (VERIFIER.md),
interoperability vectors and reference verifiers. Zenodo. https://doi.org/10.5281/zenodo.23136978

## TRACE (2026-10-09)

`nenrinverify/trace.go` ports the TRACE intake rule, the `nenrin-trace-bind-v0` verifier and the span check of
`../sdk/trace_verify.mjs` (normative text `../trace-bind-v0/SPEC.md`): `CheckTraceRecord`, `VerifyTraceIntake`,
`VerifyTraceBind`, `SpanAttributes`, `CheckSpanAttributes`. `nenrin-verify-go --trace-batch intake|bind|span in out`
is the TSUNAGI batch form. `go test ./...` runs the three corpora (28, 28, 16); the board referees them nightly.

## nenrin-verify furui-day --runner (0.6.0)

```sh
nenrin-verify furui-day 2026-11-10 --leaf 0 --runner 2
```

`furui-day` takes `--runner 1|2` (1 when left out): runner 2 reads runner-2's day tree at `https://furui.horizonshield.dev/furui2/day/`, and wants key_id runner-2 on the day record and on the envelope and runner_id runner-2 on the day record (a runner-1 record may name runner_id runner-1 or leave it out; a record that names another runner is refused at step 5). Without the flag the answers are those of the version before, except that a runner-1 day record that names runner_id runner-1 is now read instead of refused for its shape.
`FuruiOpts.Runner` is the flag in the library. The same answers as the other three ports on
`../furui-check-day-v0/verify_vectors.json`. `PortVersion` became 0.6.0 with it.

## nenrin-verify --bitcoin-header (0.5.0)

```sh
nenrin-verify furui-day 2026-11-03 --leaf 0 --bitcoin-header
nenrin-verify resume-admission https://shield.the-horizons-innovation.com/ <record_sha256> --bitcoin-header
nenrin-verify furui-vectors ../furui-check-day-v0/bitcoin_header_vectors.json
```

`furui-day` and `resume-admission` take `--bitcoin-header`, as npm 0.9.0 and PyPI `nenrin-verify` do: after the
anchor, the block header at the proof's height from mempool.space and blockstream.info (the same block hash and the
same 80 byte header from both, sha256d to that hash, the hash under the target of the header's own bits, the merkle
root the proof commits to). Without the flag nothing changes and no explorer is asked. `FuruiDayWith` and
`ResumeAdmissionWith` take the flag as `FuruiOpts`; `FuruiBitcoinHeader` is the step alone. The same answers as the
Python and JavaScript ports on `bitcoin_header_vectors.json` (`go test ./...` runs them, CI compares the four ports
line by line). `PortVersion` is 0.5.0; the provenance verifier is unchanged. Details: `../furui-check-day-v0/VERIFY.md`.

## nenrin-verify furui-day and resume-admission (0.4.0)

```sh
go install github.com/ogasurfproject-jpg/horizon-shield/workers/hs-ledger/nenrin/sdk-go/cmd/nenrin-verify@latest

nenrin-verify furui-day 2026-11-03 --leaf 0
nenrin-verify resume-admission https://shield.the-horizons-innovation.com/ <record_sha256>
nenrin-verify furui-vectors ../furui-check-day-v0/verify_vectors.json
```

A new command, `cmd/nenrin-verify`, with `nenrinverify/furui.go`: check one leaf of the content check runner's day
(six checks: the envelope's closed shape, the leaf sha256, the RFC 6962 audit path to the day record the ledger
serves, runner-1's Ed25519 signatures, the key in the ledger's keys document inside `from_height`, the ledger batch
entry with its OpenTimestamps proof), or one admissions[] line of a Resume against the ledger. Unlike the provenance
verifier this command reads the network: GET only, only ledger.horizonshield.dev and furui.horizonshield.dev. The
same verdicts as npm and PyPI `nenrin-verify` on the shared vectors (`go test ./...` runs them).
`PortVersion` is 0.4.0; the provenance verifier is unchanged. Details: `../furui-check-day-v0/VERIFY.md`.

The chain these commands sit in has five names: FURUI (篩, the content check runner) → SEKI admission (関の扉, the door that
signs an admission) → MUSUBI settle (結の精算, the settlement of a contract) → NENRIN ledger (年輪の台帳, anchored to
Bitcoin) → Résumé. TOOSHI checks the whole chain every day, and TSUGI (継) calls outside witnesses by a public draw.
`furui-day` checks one FURUI leaf up to the NENRIN ledger and its Bitcoin anchor; `resume-admission` checks one SEKI
admission as the Résumé lists it, back to the ledger.

## 0.8.0 (2026-12-28)

`delegation_rules`, beside `require_signatures`, lets a bundle ask for stricter rules, or the caller with
`--delegation-rules strict-1` on `nenrin-verify-go` or `VerifyBundleRules(bundle, "strict-1")`
(provenance-v0/VERIFIER.md section 5A). Absent or null, every code and every verdict signature is as before, and the
report gains delegation_rules "v0". "strict-1" closes the three known weaknesses of v0: (a) witness_id, hop.from and
hop.to must be non-empty strings (delegation_observation_invalid, reason party_id_missing); (b) each hop.from must
equal the hop.to of an observation its prev_evidence_id names (delegation_chain_broken, reason party_gap); (c) object
and array verdicts are compared by canonical form in R4. Any other value is refused with the new code
unknown_delegation_rules.

Every report carries `delegation_rules` (Report.DelegationRules), "v0" or "strict-1". A verifier from before
verifier_version 0.2.0 ignores the key and applies v0, so a receiver that needs strict-1 must read it. All 160
published bundles give the same signatures as before; under strict-1 46 of them change, listed in
conformance-v0/strict-1/README.md. npm 0.13.0 and PyPI 0.14.0 make the same change.

`nenrin-verify-go <bundle.json>` refuses a file in which one object names a member twice, before any check (exit 4: "one
object in it has two members named "verdict", and another program may read the other one. Nothing was checked."). ParseJSON
keeps the last of the two, as JSON.parse does, so a bundle whose text said "fail" and then "pass" was accepted.
`ReadCheckedFile` holds this check for every file a command is given (`--batch`, `--corpus` and `furui-vectors` as well),
and `RepeatedName` is the check alone. Matthew Moore closed the same hole in his own checker (vlc-1 1.4.22-draft) and told
us of it.

A file nested more than 200 deep is refused in the same way ("it is nested more than 200 deep"), as in Python and
JavaScript. ParseJSON, which was the same as JSON.parse here, returns an error past 10,000: a text of 12 MB, nested
2,000,000 deep, ended the program with a stack overflow, and `recover` does not see one. So is a file that holds a number
with more than 640 digits in a row (`LongNumber`): every Python reads an integer up to there, and not every one a longer.

The file {"__proto__": <a good bundle>} was accepted, as the npm command accepted it, although nothing outside that member says
what was accepted. A member of that name is a member like any other now (`Object` has no `Proto` any more), and the file is
refused.

`nenrin-track-go` lists a ledger entry of your copy that is not one JSON text, is nested too deep, names a member twice or
holds a value it does not take under `problems` (track-v0/README.md). It passed such an entry over without a word, or read the last of the two members.

## 0.7.1 (2026-12-28)

`Verify` reads hop.seq, hop.from, hop.to, conduct.verdict and conduct.detail_ref one way in every rule (R1, R3, R4,
edge_sig, linkage): a hop or conduct that is missing or not a JSON object has every one of its fields missing. Before,
an observation whose hop or conduct was missing or null, such as `{}`, stopped with a TypeError, as the reference did.
Every bundle that had a report keeps its verdict signature, except that an observation whose hop is 0, "" or false no
longer makes witness_disagreement at seq 0 (findings only). VerifierVersion is now 0.1.9. `go test` now also runs
`conformance-v0/pinned` (45 bundles) and `conformance-v0/pinned-s28` (27). npm 0.12.1 and PyPI 0.13.1 do the same.

## 0.7.0 (2026-12-27)

A file the commands are given (`nenrin-verify-go <bundle.json>`, `--batch`, `--trace-batch`, `--corpus <dir>`'s
expected.json, `nenrin-verify furui-vectors`) is read through one function, `nenrinverify.ReadCheckedFile`: the bytes must
be one JSON text in UTF-8 with no byte order mark and no NUL byte. Anything else, a file that is not there, that is empty
or that was cut short included, stops the command before a single check runs, with the same two lines as npm 0.12.0 and PyPI 0.13.0 and exit code 4 ("could not read ... Nothing was checked"). Before, a UTF-8
BOM or UTF-16 was a JSON error with exit 2, the usage code, and a byte that was not UTF-8 inside a string was read
and checked, with a verdict. `go test` runs the 19 byte forms and the 31 forms of JSON text
of testdata/byte_boundary_refusals.json.

## 0.6.2 (2026-12-10, not tagged: there is no sdk-go/v0.6.2 tag, so the Go proxy has no v0.6.2)

`resume-admission` tells "no record" from "not read". When the record is in neither admissions[] nor not_counted, step 2 says `not_listed` only if the Résumé read admissions in every ledger entry: `scan.seq` an integer of 0 or more, and either `scan.agreements_read` an object with `from_n` 1 and `to_n` equal to `scan.seq`, or (a ledger from before that field, `agreements_read` not an object) `scan.entries_read` an integer of `scan.seq` or more. Otherwise step 2 fails with `not_listed_not_every_entry_read`: the record may be in an entry the Résumé did not read. Before, a ledger past the Résumé's 400-entry ceiling gave `not_listed` for a record in an entry it never read. The verdict stays fail either way. The shared vectors (furui-check-day-v0/verify_vectors.json) hold 14 new cases (99 in all); the Python, JavaScript, Go and Java ports give the same answer to each. npm 0.10.2, PyPI 0.11.2 and Java 0.3.1 do the same.

## 0.6.1 (2026-12-07)

Verifier change (VerifierVersion 0.1.8, with npm 0.10.1 and PyPI 0.11.1): with `require_signatures` false, `reconcile`
now asks for a named provider as step 2d of VERIFIER.md does. A grant whose provider_id is null or absent gives
execution_unreconciled, and only receipts whose provider_id equals the grant's are counted; before, an unsigned bundle
with an open grant and one receipt was accepted (fail-open). With signatures required nothing changes.
`--corpus ../conformance-v0/pinned` gives 45/45 (the 30 of 2026-10-12 and 15 `s13_*` from the blind run of 2026-12-07).

## 0.2.2 (2026-10-15)

Verifier change (VerifierVersion 0.1.7, with npm 0.5.3 and PyPI 0.5.5): `without` (the preimage copy) keeps every
own key of the record minus the derived ones, an own `__proto__` key included. It used `assign`, the port of
`Object.assign`, which drops that one key, so a signed grant, receipt or intent with `"__proto__": {...}` added
after signing was accepted (pipavlo82, #29). `go test ./...` and the CI loop also read interop-v0.3/own-proto (7/7).

## 0.2.1 (2026-10-13)

`go test ./...` and the CI's `--corpus` loop now also read interop-v0.2/action-presence (9/9) and
interop-v0.3/survivors (9/9). The second is new: nine vectors frozen from the adequacy-v0 measurement
(`../conformance-v0/adequacy-v0/REPORT.md`), each killing a declared verifier fault the older corpora let survive.
The verifier code is unchanged; only `PortVersion` moved.
