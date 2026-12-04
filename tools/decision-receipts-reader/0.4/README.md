# dr_check 0.4.0

dr_check reads draft-gruszka-audit-decision-receipts-14. On the 661 vectors of the test package that Appendix A.5
of -14 names, all 661 agree on result and step and 0 disagree: 650 name the same step, and 11 name step n of
Section 3.2 where the package names step n of Appendix B.3, which Appendix B.5 says is the same step.

To what 0.2.1 checks (Sections 3.2 to 3.5, 3.8, 3.10, 3.11, Section 4 and the COSE_Sign1 binding of Appendix B),
0.3.0 adds what -13 adds: the rule on unpaired surrogates in Section 3.1, the member sequence and the reason code
not_assessable of Section 3.8, the approver assertion made with a passkey of Section 3.11.6, and the check of a
cited evaluation receipt of Section 3.12 with steps 1 to 5 of Section 5 of draft-gruszka-signed-evaluation-receipts-05
that it applies. 0.4.0 changes one reading of 0.3.0 to follow -14 and nothing else. Both were written from the text
of the drafts only and share no code with the verifier in the author's test package.

The readers of -06 (dr_check 0.1.1, in the directory above) and of -11 (dr_check 0.2.1, in `../0.2/`) are not
changed.

## Files

- `dr_check.py`: the reader, 0.4.0. Python 3 with the `cryptography` package (Ed25519 and P-256); the counts below
  were made with Python 3.13.18 and cryptography 50.0.2. It opens no network connection.
- `dr_check_0.3.0.py`: the reader for -13 as it was frozen before any expected file of the -13 package was opened,
  kept for the record.
- `READINGS-03.md`: the places where the text of -13 reads two ways (R-23 to R-27) and the reading taken at each.
  R-1 to R-22 are in `../0.2/READINGS.md` and stand.
- `READINGS-04.md`: the one reading 0.4.0 changes to follow -14 (R-28, which replaces R-23), and why R-27 stands.
- `make_inputs.py`: writes the inputs of the 661 vectors from the verifier calls of the test package (the 617 of
  -11 and the 44 in `added-13/inputs-13.json`): for each vector its name, the input file it comes from, its verifier
  call, and the SHA-256 (from `MANIFEST.sha256` of the package) of every file the call reads. It opens no expected
  result.
- `count.py`: compares the verdicts with the expected files of the test package, `added-13/expected-13.json`
  among them.

The test package is not copied here; it belongs to the draft's author. Take it from the address in Appendix A.5 of
-14 and check its SHA-256 against the value given there:
`bafec66f7d357a8d317e2bea30795598fade438c6b88a839c002a7aac200a8df`.

## Run

```sh
python3 -m pip install cryptography
python3 -I -B dr_check.py --selftest
python3 -I -B make_inputs.py <package_dir> inputs-13.json
python3 -I -B dr_check.py inputs-13.json <package_dir> out
python3 -I -B count.py <package_dir> out/gruszka13_verdicts.json
```

`--selftest` runs 170 small checks built from the values printed in Appendix A of -11 and in the text of -13, from
RFC 6979 A.2.5 and RFC 4648, and from receipts built in the test itself. `dr_check.py` runs each verifier call the inputs file names, writes
`out/gruszka13_verdicts.json` (one result and step per vector) and prints its SHA-256. It does not open the expected
files.

On the package above, the verdicts file of 0.4.0 has SHA-256
`2417160fcffde8c491dbe70d8d0b2ac39582966ae688d7e93f83f2ea0f6df716` (661 vectors: fail 565, invalid input 16, no
result 6, pass 62, refused 12), and that of 0.3.0 has SHA-256
`888fcf857fcacef3e389ff0e1777a4aa4c6a18bd38a51fd9b9d928e22e4b80fd`. Both were frozen on 4 December 2026 at
15:03:28 UTC, before any expected file of this package was opened. `count.py` prints the same for both:

- agree on result and step: 650 / 661.
- agree by Appendix B.5: 11, the same 11 decision receipts in the COSE_Sign1 binding as for -11.
- agree in all: 661 / 661.
- disagree: 0.

## 0.3.0 and the first -13 package

0.3.0 was run on the package that -13 named (SHA-256
`232b4610229eb997ba175098ff8d273a5058293d9f9f478c1eb0c5004b1f27c5`), and its verdicts were frozen on 3 December
2026 at 13:02:05 UTC, before `added-13/expected-13.json` was opened. Its verdicts file has SHA-256
`d26041d261b97016da93c5ff0887168cac355f8e1d9d5deab4d853400e9d4c49`. Counted as above it gave 649 agree on result
and step, the same 11 by Appendix B.5, and 1 disagree: EV3, a request for the check of Section 3.12 without the
evaluation receipt. dr_check gave no result for it; that package's text for EV3 said the same, but its expected
class was input-invalid. The package that -14 names carries no-result for EV3, and with it the count is 661 / 661.
The 617 vectors carried over from -11 give the same result and step as with 0.2.1.

## 0.3.0 and 0.4.0

-14 says that a request for the check of Section 3.12 that supplies no E is incomplete as a whole: the verifier
refuses it before any step of Section 3.2 and reports no result for the requested case either. 0.3.0 read -13 the
other way (R-23): it ran the checks of the case first, reported a failure there as that failure, and gave no result
only when they passed. 0.4.0 follows -14 (R-28). A Case 3 request without the outcome receipt was already refused
before any step of Section 3.2 (R-20 of 0.2.1), as -14 now also says.

On this package the two give the same result and step on every vector: EV3 is the only request without E, and its
receipt passes the checks of its case. A request without E whose receipt fails a step of Section 3.2 would tell them
apart.

On the passkey key, -14 says that the document does not fix how a trust policy encodes it and that the test package
takes the uncompressed form of 65 bytes. dr_check takes the SEC 1 encoding, uncompressed (65 bytes) or compressed
(33 bytes) (R-27).

## What it does not check

- The Signed Statements and SCITT Receipts of Appendix A.4.
- The proofbundle commands and exit codes recorded in the package.
- The wording of a failure: `count.py` compares the result and the step, not the reason text.

## License

MIT, see `../LICENSE`.
