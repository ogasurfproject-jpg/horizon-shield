# Implementations, as the TSUNAGI board last ran them

For specification authors. One section per corpus, with every implementation the board ran against it and a block of plain text you can paste into an Implementation Status section of an Internet-Draft (RFC 7942) or a Test Cases section of an EIP. Everything here is read from one board run, named below; nothing is added by hand.

- Board run: measured 2026-12-18T18:59:47Z, board.json sha256 `3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444`
- Cases as in this repository at commit `57edccb3f2d1e598b7a5192320755523c62c2201`
- This report: implementation_report.json, report_sha256 `dc98da2ea0cca5c75b729448e64c01c14c0a8dcc05f47c8084b06b70d9f3829f`
- Rows: 186, of which 186 reproduced every case and 0 did not run; outside authors: Poke-nushi (VATE maintainer), a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK), a2aproject (the official A2A JS SDK, @a2a-js/sdk), a2aproject (the official A2A Python SDK), action-state-group, agentrust-io, astrogilda, Probity AI, babyblueviper1, kuangmi-bit, luiksksk, pipavlo82, zambodotdev

What a row establishes: that this code, at this commit, reproduced these cases on that run, scored as the row says. What it does not: that the cases cover the specification, that the code is correct elsewhere, or that the specification is right. A failing row, or one that did not run, is listed as it is.

Regenerate from any board.json:

    python3 tools/tsunagi/implementation_report.py --board ops/tsunagi/board.json \
        --implementations tools/tsunagi/implementations.json --out /tmp/report

| corpus | cases | implementations | outside this project | every row reproduced |
|---|---|---|---|---|
| nenrin-interop-v0 | 5 | 5 | babyblueviper1, kuangmi-bit | yes |
| nenrin-interop-v0.1 | 13 | 5 | babyblueviper1, kuangmi-bit | yes |
| nenrin-interop-v0.2-edge | 36 | 5 | babyblueviper1, kuangmi-bit | yes |
| nenrin-interop-v0.2-action-presence | 9 | 5 | astrogilda, Probity AI, kuangmi-bit | yes |
| nenrin-interop-v0.3-survivors | 9 | 4 | babyblueviper1 | yes |
| nenrin-interop-v0.3-own-proto | 7 | 4 | babyblueviper1 | yes |
| nenrin-conformance-v0-pinned | 45 | 3 | none | yes |
| nenrin-interop-v0.4-second-kill | 9 | 3 | none | yes |
| nenrin-trace-intake-v0 | 28 | 5 | luiksksk | yes |
| nenrin-trace-bind-v0 | 28 | 3 | none | yes |
| nenrin-trace-span-v0 | 16 | 3 | none | yes |
| musubi-approval-v2 | 9 | 2 | babyblueviper1 | yes |
| a2a-card-sign-v01/s3-unknown-fields (unknown-retain) | 13 | 1 | astrogilda, Probity AI | yes |
| a2a-card-sign-v01/s4-dual-name | 5 | 1 | astrogilda, Probity AI | yes |
| a2a-card-sign-v01/s0-control | [5, 10, 11] | 4 | a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK), a2aproject (the official A2A JS SDK, @a2a-js/sdk), a2aproject (the official A2A Python SDK) | yes |
| a2a-card-sign-v01/s3-unknown-fields | 13 | 3 | a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK), a2aproject (the official A2A Python SDK) | yes |
| a2a-card-sign-v01/s3-unknown-isolated | 4 | 3 | a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK), a2aproject (the official A2A Python SDK) | yes |
| vate-nenrin-s3-crosswalk-v0 | 3 | 1 | Poke-nushi (VATE maintainer) | yes |
| erc8404-rvr-canonical-json-v0 | 38 | 3 | pipavlo82 | yes |
| erc8404-v4-lab-v0 | 109 | 3 | pipavlo82 | yes |
| yoriai-measure-v2 | 111 | 8 | none | yes |
| yoriai-log-v1 | 424 | 2 | none | yes |
| yoriai-witness-v1 | 72 | 8 | none | yes |
| yoriai-log-v1-0.16.2 | 438 | 6 | none | yes |
| yoriai-select-v1 | 51 | 6 | none | yes |
| yoriai-convert-v1 | 31 | 2 | none | yes |
| yoriai-convert-v1-0.16.4 | 45 | 2 | none | yes |
| yoriai-measure-v2-0.16.5 | 120 | 6 | none | yes |
| yoriai-log-v1-0.16.5 | 452 | 2 | none | yes |
| yoriai-witness-v1-0.16.5 | 73 | 2 | none | yes |
| yoriai-select-v1-0.16.5 | 54 | 6 | none | yes |
| yoriai-convert-v1-0.16.5 | 47 | 6 | none | yes |
| yoriai-log-v1-0.16.6 | 454 | 4 | none | yes |
| yoriai-witness-v1-0.16.6 | 217 | 2 | none | yes |
| yoriai-witness-v1-0.16.7 | 233 | 2 | none | yes |
| x402-delivered-resource-v0 | 12 | 2 | babyblueviper1 | yes |
| x402-delivered-resource-v1 | 14 | 2 | babyblueviper1 | yes |
| check-payment-v0 | 7 | 2 | babyblueviper1 | yes |
| check-payment-v1 | 9 | 2 | babyblueviper1 | yes |
| nenrin-tasuki-walk-v1 | 20 | 2 | none | yes |
| a2a-task-evidence-canon-v0/reference | 7 | 1 | none | yes |
| a2a-task-evidence-canon-v0/rfc8785 | 7 | 2 | action-state-group | yes |
| a2a-task-evidence-canon-v0/codepoint-ascii-integer | 7 | 3 | zambodotdev | yes |
| trace-anchor-inclusion-v1 | 27 | 3 | agentrust-io | yes |
| trace-canonicalization-v1 | 4 | 3 | agentrust-io | yes |
| trace-policy-resolution-v1 | 13 | 2 | agentrust-io | yes |
| trace-registry-verifier-v1/batch_inclusion | 16 | 2 | agentrust-io | yes |
| trace-registry-verifier-v1/producer_signature | 4 | 2 | agentrust-io | yes |
| trace-registry-verifier-v1/mmr_inclusion | 3 | 2 | agentrust-io | yes |
| trace-registry-verifier-v1/mmr_consistency | 2 | 2 | agentrust-io | yes |
| trace-registry-verifier-v1/checkpoint_signature | 3 | 2 | agentrust-io | yes |
| nenrin-cll-proofs-v1/mmr_inclusion | 14 | 2 | agentrust-io | yes |
| nenrin-cll-proofs-v1/mmr_consistency | 12 | 2 | agentrust-io | yes |
| cll-03-signature-v1 | 26 | 1 | none | yes |
| cll-checkpoint-conformance-pre03-v1/ed25519-raw | 54 | 1 | none | yes |
| cll-checkpoint-conformance-pre03-v1/ed25519-cose | 14 | 1 | none | yes |
| cll-checkpoint-conformance-pre03-v1/receipt | 90 | 1 | none | yes |
| cll-checkpoint-conformance-pre03-v1/outcome | 537 | 1 | none | yes |
| mhw-0-b8868ae | 10 | 2 | babyblueviper1 | yes |

## nenrin-interop-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 5 of 5 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 5 of 5 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 5 of 5 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the implementation | 5 of 5 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the board | 5 of 5 |
| babyblueviper1-nenrin-cleanroom | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 5 of 5 |

Text to paste:

```text
Implementations of nenrin-interop-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

5 implementations ran against the 5 cases, and all 5 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by babyblueviper1 and kuangmi-bit.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

o  kuangmi-bit-nenrin-independent-verifiers
   Maintained by: kuangmi-bit
   Code: https://github.com/kuangmi-bit/nenrin-independent-verifiers
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation (the author's statement in the repository README)
   Tested at: commit f2c9a5dddd23205536854df17fd74eccb3d31ce1 (its default branch head that night)
   Result: all 5 cases reproduced, as the implementation reported it
   Result: all 5 cases reproduced, scored by the board

o  babyblueviper1-nenrin-cleanroom
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation or any other NENRIN verifier (the author's statement in examples/nenrin-cleanroom-verifier/README.md)
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and kuangmi-bit-nenrin-independent-verifiers: 5 of 5 cases give the same answer
   hs-nenrin-reference and babyblueviper1-nenrin-cleanroom: 5 of 5 cases give the same answer
   kuangmi-bit-nenrin-independent-verifiers and babyblueviper1-nenrin-cleanroom: 5 of 5 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 13 of 13 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 13 of 13 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 13 of 13 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the implementation | 13 of 13 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the board | 13 of 13 |
| babyblueviper1-nenrin-cleanroom | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 13 of 13 |

Text to paste:

```text
Implementations of nenrin-interop-v0.1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

5 implementations ran against the 13 cases, and all 5 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by babyblueviper1 and kuangmi-bit.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  kuangmi-bit-nenrin-independent-verifiers
   Maintained by: kuangmi-bit
   Code: https://github.com/kuangmi-bit/nenrin-independent-verifiers
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation (the author's statement in the repository README)
   Tested at: commit f2c9a5dddd23205536854df17fd74eccb3d31ce1 (its default branch head that night)
   Result: all 13 cases reproduced, as the implementation reported it
   Result: all 13 cases reproduced, scored by the board

o  babyblueviper1-nenrin-cleanroom
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation or any other NENRIN verifier (the author's statement in examples/nenrin-cleanroom-verifier/README.md)
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and kuangmi-bit-nenrin-independent-verifiers: 13 of 13 cases give the same answer
   hs-nenrin-reference and babyblueviper1-nenrin-cleanroom: 13 of 13 cases give the same answer
   kuangmi-bit-nenrin-independent-verifiers and babyblueviper1-nenrin-cleanroom: 13 of 13 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.2-edge

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 36 of 36 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 36 of 36 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 36 of 36 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the implementation | 36 of 36 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the board | 36 of 36 |
| babyblueviper1-nenrin-cleanroom | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 36 of 36 |

Text to paste:

```text
Implementations of nenrin-interop-v0.2-edge, as the TSUNAGI board ran them on 2026-12-18 (UTC)

5 implementations ran against the 36 cases, and all 5 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by babyblueviper1 and kuangmi-bit.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 36 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 36 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 36 cases reproduced, scored by the board

o  kuangmi-bit-nenrin-independent-verifiers
   Maintained by: kuangmi-bit
   Code: https://github.com/kuangmi-bit/nenrin-independent-verifiers
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation (the author's statement in the repository README)
   Tested at: commit f2c9a5dddd23205536854df17fd74eccb3d31ce1 (its default branch head that night)
   Result: all 36 cases reproduced, as the implementation reported it
   Result: all 36 cases reproduced, scored by the board

o  babyblueviper1-nenrin-cleanroom
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation or any other NENRIN verifier (the author's statement in examples/nenrin-cleanroom-verifier/README.md)
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 36 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and kuangmi-bit-nenrin-independent-verifiers: 36 of 36 cases give the same answer
   hs-nenrin-go and kuangmi-bit-nenrin-independent-verifiers: 36 of 36 cases give the same answer
   hs-nenrin-reference and babyblueviper1-nenrin-cleanroom: 36 of 36 cases give the same answer
   kuangmi-bit-nenrin-independent-verifiers and babyblueviper1-nenrin-cleanroom: 36 of 36 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.2-action-presence

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 9 of 9 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the implementation | 9 of 9 |
| kuangmi-bit-nenrin-independent-verifiers | kuangmi-bit | Python | MIT | `f2c9a5dddd23` | the board | 9 of 9 |
| agent-evidence-atlas-action-presence | astrogilda, Probity AI | Python | Apache-2.0 | `495aab8005f7` | the board | 9 of 9 |

Text to paste:

```text
Implementations of nenrin-interop-v0.2-action-presence, as the TSUNAGI board ran them on 2026-12-18 (UTC)

5 implementations ran against the 9 cases, and all 5 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by astrogilda, Probity AI and kuangmi-bit.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  kuangmi-bit-nenrin-independent-verifiers
   Maintained by: kuangmi-bit
   Code: https://github.com/kuangmi-bit/nenrin-independent-verifiers
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation (the author's statement in the repository README)
   Tested at: commit f2c9a5dddd23205536854df17fd74eccb3d31ce1 (its default branch head that night)
   Result: all 9 cases reproduced, as the implementation reported it
   Result: all 9 cases reproduced, scored by the board

o  agent-evidence-atlas-action-presence
   Maintained by: astrogilda, Probity AI
   Code: https://github.com/probityai/agent-evidence-atlas
   Language: Python; licence Apache-2.0
   Tested at: commit 495aab8005f7506f115c791e612785f8b98a071c (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and kuangmi-bit-nenrin-independent-verifiers: 9 of 9 cases give the same answer
   hs-nenrin-go and kuangmi-bit-nenrin-independent-verifiers: 9 of 9 cases give the same answer
   hs-nenrin-reference and agent-evidence-atlas-action-presence: 9 of 9 cases give the same answer
   kuangmi-bit-nenrin-independent-verifiers and agent-evidence-atlas-action-presence: 9 of 9 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.3-survivors

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 9 of 9 |
| babyblueviper1-nenrin-cleanroom | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 9 of 9 |

Text to paste:

```text
Implementations of nenrin-interop-v0.3-survivors, as the TSUNAGI board ran them on 2026-12-18 (UTC)

4 implementations ran against the 9 cases, and all 4 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  babyblueviper1-nenrin-cleanroom
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation or any other NENRIN verifier (the author's statement in examples/nenrin-cleanroom-verifier/README.md)
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and babyblueviper1-nenrin-cleanroom: 9 of 9 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.3-own-proto

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 7 of 7 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 7 of 7 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 7 of 7 |
| babyblueviper1-nenrin-cleanroom | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 7 of 7 |

Text to paste:

```text
Implementations of nenrin-interop-v0.3-own-proto, as the TSUNAGI board ran them on 2026-12-18 (UTC)

4 implementations ran against the 7 cases, and all 4 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  babyblueviper1-nenrin-cleanroom
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Written from: VERIFIER.md alone, without reading the reference implementation or any other NENRIN verifier (the author's statement in examples/nenrin-cleanroom-verifier/README.md)
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and babyblueviper1-nenrin-cleanroom: 7 of 7 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-conformance-v0-pinned

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 45 of 45 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 45 of 45 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 45 of 45 |

Text to paste:

```text
Implementations of nenrin-conformance-v0-pinned, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 45 cases, and all 3 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 45 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 45 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 45 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-interop-v0.4-second-kill

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 9 of 9 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 9 of 9 |

Text to paste:

```text
Implementations of nenrin-interop-v0.4-second-kill, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 9 cases, and all 3 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-trace-intake-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 28 of 28 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 28 of 28 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 28 of 28 |
| hs-ledger-trace-pin | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 28 of 28 |
| luiksksk-nenrin-trace-intake-cleanroom | luiksksk | JavaScript | MIT | `0016e8e4bb22` | the board | 28 of 28 |

Text to paste:

```text
Implementations of nenrin-trace-intake-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

5 implementations ran against the 28 cases, and all 5 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by luiksksk.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  hs-ledger-trace-pin
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  luiksksk-nenrin-trace-intake-cleanroom
   Maintained by: luiksksk
   Code: https://github.com/luiksksk/nenrin-trace-intake-cleanroom
   Language: JavaScript; licence MIT
   Written from: workers/hs-ledger/nenrin/trace-bind-v0/SPEC.md section 2 alone; no existing JS, Python, or Go verifier consulted
   Tested at: commit 0016e8e4bb226788e124c70f2a07796a9f503712 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-nenrin-reference and luiksksk-nenrin-trace-intake-cleanroom: 28 of 28 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-trace-bind-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 28 of 28 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 28 of 28 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 28 of 28 |

Text to paste:

```text
Implementations of nenrin-trace-bind-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 28 cases, and all 3 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 28 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-trace-span-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-nenrin-reference | ogasurfproject-jpg (this project) | JavaScript |  | `57edccb3f2d1` | the board | 16 of 16 |
| hs-nenrin-go | ogasurfproject-jpg (this project) | Go |  | `57edccb3f2d1` | the board | 16 of 16 |
| hs-nenrin-pypi | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 16 of 16 |

Text to paste:

```text
Implementations of nenrin-trace-span-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 16 cases, and all 3 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-nenrin-reference
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 16 cases reproduced, scored by the board

o  hs-nenrin-go
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Go
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 16 cases reproduced, scored by the board

o  hs-nenrin-pypi
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 16 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## musubi-approval-v2

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| babyblueviper1-approval-v2 | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the implementation | 9 of 9 |
| babyblueviper1-approval-v2 | babyblueviper1 | Python | MIT | `1b4a44794dbc` | the board | 9 of 9 |
| hs-settle-v1.10-approval | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the implementation | 9 of 9 |
| hs-settle-v1.10-approval | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 9 of 9 |

Text to paste:

```text
Implementations of musubi-approval-v2, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 9 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  babyblueviper1-approval-v2
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Tested at: commit 1b4a44794dbcd71677e8a8418edd63ed0fd12659 (its default branch head that night)
   Result: all 9 cases reproduced, as the implementation reported it
   Result: all 9 cases reproduced, scored by the board

o  hs-settle-v1.10-approval
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, as the implementation reported it
   Result: all 9 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   babyblueviper1-approval-v2 and hs-settle-v1.10-approval: 9 of 9 cases give the same answer
   babyblueviper1-approval-v2 and hs-settle-v1.10-approval: 9 of 9 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-card-sign-v01/s3-unknown-fields (unknown-retain)

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| probity-a2a-card-readers | astrogilda, Probity AI | Python | Apache-2.0 | `639890903d75` | the implementation | 13 of 13 |
| probity-a2a-card-readers | astrogilda, Probity AI | Python | Apache-2.0 | `639890903d75` | the board | 13 of 13 |

Text to paste:

```text
Implementations of a2a-card-sign-v01/s3-unknown-fields (unknown-retain), as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 13 cases, and it reproduced every case.
It is maintained outside HORIZON SHIELD, by astrogilda, Probity AI.

o  probity-a2a-card-readers
   Maintained by: astrogilda, Probity AI
   Code: https://github.com/probityai/agent-evidence-vectors
   Language: Python; licence Apache-2.0
   Tested at: commit 639890903d75cd7fe9816f95fb65f7ad5c91e2f1 (its default branch head that night)
   Result: all 13 cases reproduced, as the implementation reported it
   Result: all 13 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-card-sign-v01/s4-dual-name

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| probity-a2a-card-readers | astrogilda, Probity AI | Python | Apache-2.0 | `639890903d75` | the implementation | 5 of 5 |
| probity-a2a-card-readers | astrogilda, Probity AI | Python | Apache-2.0 | `639890903d75` | the board | 5 of 5 |

Text to paste:

```text
Implementations of a2a-card-sign-v01/s4-dual-name, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 5 cases, and it reproduced every case.
It is maintained outside HORIZON SHIELD, by astrogilda, Probity AI.

o  probity-a2a-card-readers
   Maintained by: astrogilda, Probity AI
   Code: https://github.com/probityai/agent-evidence-vectors
   Language: Python; licence Apache-2.0
   Tested at: commit 639890903d75cd7fe9816f95fb65f7ad5c91e2f1 (its default branch head that night)
   Result: all 5 cases reproduced, as the implementation reported it
   Result: all 5 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-card-sign-v01/s0-control

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| a2aproject-a2a-python | a2aproject (the official A2A Python SDK) | Python | Apache-2.0 | `a8e12763ce86` | the implementation | 10 of 10 |
| a2aproject-a2a-python | a2aproject (the official A2A Python SDK) | Python | Apache-2.0 | `a8e12763ce86` | the board | 5 of 5 |
| a2aproject-a2a-dotnet | a2aproject (the official A2A .NET SDK) | C# | Apache-2.0 | `de125120119e` | the implementation | 11 of 11 |
| a2aproject-a2a-dotnet | a2aproject (the official A2A .NET SDK) | C# | Apache-2.0 | `de125120119e` | the board | 5 of 5 |
| a2aproject-a2a-js | a2aproject (the official A2A JS SDK, @a2a-js/sdk) | TypeScript | Apache-2.0 | `e324a1c57ebe` | the board | 5 of 5 |
| a2aproject-a2a-go | a2aproject (the official A2A Go SDK) | Go | Apache-2.0 | `1f826801fc88` | the board | 5 of 5 |

Text to paste:

```text
Implementations of a2a-card-sign-v01/s0-control, as the TSUNAGI board ran them on 2026-12-18 (UTC)

4 implementations ran against the 5 / 10 / 11 cases, and all 4 reproduced every case.
All of them are maintained outside HORIZON SHIELD, by a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK), a2aproject (the official A2A JS SDK, @a2a-js/sdk) and a2aproject (the official A2A Python SDK).

o  a2aproject-a2a-python
   Maintained by: a2aproject (the official A2A Python SDK)
   Code: https://github.com/a2aproject/a2a-python
   Language: Python; licence Apache-2.0
   Tested at: commit a8e12763ce8648797b93b217226457c49218fd97 (its default branch head that night)
   Result: all 10 cases reproduced, as the implementation reported it
   Result: all 5 cases reproduced, scored by the board

o  a2aproject-a2a-dotnet
   Maintained by: a2aproject (the official A2A .NET SDK)
   Code: https://github.com/a2aproject/a2a-dotnet
   Language: C#; licence Apache-2.0
   Tested at: commit de125120119e4a2ef70a6df0f58d5f87d00e2968 (its default branch head that night)
   Result: all 11 cases reproduced, as the implementation reported it
   Result: all 5 cases reproduced, scored by the board

o  a2aproject-a2a-js
   Maintained by: a2aproject (the official A2A JS SDK, @a2a-js/sdk)
   Code: https://github.com/a2aproject/a2a-js
   Language: TypeScript; licence Apache-2.0
   Tested at: commit e324a1c57ebedc0eda1d66871883cb9959ed1dc4 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

o  a2aproject-a2a-go
   Maintained by: a2aproject (the official A2A Go SDK)
   Code: https://github.com/a2aproject/a2a-go
   Language: Go; licence Apache-2.0
   Tested at: commit 1f826801fc882c45a65dc83cc4f0e1253dfb8206 (its default branch head that night)
   Result: all 5 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   a2aproject-a2a-python and a2aproject-a2a-dotnet: 5 of 5 cases give the same answer
   a2aproject-a2a-python and a2aproject-a2a-js: 5 of 5 cases give the same answer
   a2aproject-a2a-python and a2aproject-a2a-go: 5 of 5 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-card-sign-v01/s3-unknown-fields

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| a2aproject-a2a-python | a2aproject (the official A2A Python SDK) | Python | Apache-2.0 | `a8e12763ce86` | the board | 13 of 13 |
| a2aproject-a2a-dotnet | a2aproject (the official A2A .NET SDK) | C# | Apache-2.0 | `de125120119e` | the board | 13 of 13 |
| a2aproject-a2a-go | a2aproject (the official A2A Go SDK) | Go | Apache-2.0 | `1f826801fc88` | the board | 13 of 13 |

Text to paste:

```text
Implementations of a2a-card-sign-v01/s3-unknown-fields, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 13 cases, and all 3 reproduced every case.
All of them are maintained outside HORIZON SHIELD, by a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK) and a2aproject (the official A2A Python SDK).

o  a2aproject-a2a-python
   Maintained by: a2aproject (the official A2A Python SDK)
   Code: https://github.com/a2aproject/a2a-python
   Language: Python; licence Apache-2.0
   Tested at: commit a8e12763ce8648797b93b217226457c49218fd97 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  a2aproject-a2a-dotnet
   Maintained by: a2aproject (the official A2A .NET SDK)
   Code: https://github.com/a2aproject/a2a-dotnet
   Language: C#; licence Apache-2.0
   Tested at: commit de125120119e4a2ef70a6df0f58d5f87d00e2968 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  a2aproject-a2a-go
   Maintained by: a2aproject (the official A2A Go SDK)
   Code: https://github.com/a2aproject/a2a-go
   Language: Go; licence Apache-2.0
   Tested at: commit 1f826801fc882c45a65dc83cc4f0e1253dfb8206 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-card-sign-v01/s3-unknown-isolated

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| a2aproject-a2a-python | a2aproject (the official A2A Python SDK) | Python | Apache-2.0 | `a8e12763ce86` | the board | 4 of 4 |
| a2aproject-a2a-dotnet | a2aproject (the official A2A .NET SDK) | C# | Apache-2.0 | `de125120119e` | the board | 4 of 4 |
| a2aproject-a2a-go | a2aproject (the official A2A Go SDK) | Go | Apache-2.0 | `1f826801fc88` | the board | 4 of 4 |

Text to paste:

```text
Implementations of a2a-card-sign-v01/s3-unknown-isolated, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 4 cases, and all 3 reproduced every case.
All of them are maintained outside HORIZON SHIELD, by a2aproject (the official A2A .NET SDK), a2aproject (the official A2A Go SDK) and a2aproject (the official A2A Python SDK).

o  a2aproject-a2a-python
   Maintained by: a2aproject (the official A2A Python SDK)
   Code: https://github.com/a2aproject/a2a-python
   Language: Python; licence Apache-2.0
   Tested at: commit a8e12763ce8648797b93b217226457c49218fd97 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

o  a2aproject-a2a-dotnet
   Maintained by: a2aproject (the official A2A .NET SDK)
   Code: https://github.com/a2aproject/a2a-dotnet
   Language: C#; licence Apache-2.0
   Tested at: commit de125120119e4a2ef70a6df0f58d5f87d00e2968 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

o  a2aproject-a2a-go
   Maintained by: a2aproject (the official A2A Go SDK)
   Code: https://github.com/a2aproject/a2a-go
   Language: Go; licence Apache-2.0
   Tested at: commit 1f826801fc882c45a65dc83cc4f0e1253dfb8206 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## vate-nenrin-s3-crosswalk-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| poke-nushi-vate-nenrin-s3-crosswalk | Poke-nushi (VATE maintainer) | Python | Apache-2.0 | `79a9f91a468b` pinned | the board | 3 of 3 (saved reports) |
| poke-nushi-vate-nenrin-s3-crosswalk | Poke-nushi (VATE maintainer) | Python | Apache-2.0 | `79a9f91a468b` pinned | the board | 3 of 3 |

Text to paste:

```text
Implementations of vate-nenrin-s3-crosswalk-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 3 cases, and it reproduced every case.
It is maintained outside HORIZON SHIELD, by Poke-nushi (VATE maintainer).

o  poke-nushi-vate-nenrin-s3-crosswalk
   Maintained by: Poke-nushi (VATE maintainer)
   Code: https://github.com/Poke-nushi/Verifiable-Agent-Trust-Envelope
   Language: Python; licence Apache-2.0
   Tested at: commit 79a9f91a468be6ef238697baafb5dfe3927a365b (pinned as agreed with its author)
   Result: all 3 cases reproduced, scored by the board, from the reports the author saved
   Result: all 3 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## erc8404-rvr-canonical-json-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-rvr-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 38 of 38 |
| pipavlo82-rvr-v0-python | pipavlo82 | Python | Apache-2.0 | `b46c9b8d08f6` pinned | the board | 38 of 38 |
| pipavlo82-rvr-v0-typescript | pipavlo82 | TypeScript (Bun 1.3.14) | Apache-2.0 | `b46c9b8d08f6` pinned | the board | 38 of 38 |

Text to paste:

```text
Implementations of erc8404-rvr-canonical-json-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 38 cases, and all 3 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by pipavlo82.

o  hs-rvr-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the text of ERC-8404 (ethereum/ERCs 1924c292 on 2026-12-01, followed to 9952d15e on 2026-12-02), without its reference code
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 38 cases reproduced, scored by the board

o  pipavlo82-rvr-v0-python
   Maintained by: pipavlo82
   Code: https://github.com/pipavlo82/recomputable-verification-receipts
   Language: Python; licence Apache-2.0
   Tested at: commit b46c9b8d08f65fb8884074a793ac4f7ae59f9fa3 (pinned as agreed with its author)
   Result: all 38 cases reproduced, scored by the board

o  pipavlo82-rvr-v0-typescript
   Maintained by: pipavlo82
   Code: https://github.com/pipavlo82/recomputable-verification-receipts
   Language: TypeScript (Bun 1.3.14); licence Apache-2.0
   Tested at: commit b46c9b8d08f65fb8884074a793ac4f7ae59f9fa3 (pinned as agreed with its author)
   Result: all 38 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-rvr-reader and pipavlo82-rvr-v0-python: 38 of 38 cases give the same answer
   hs-rvr-reader and pipavlo82-rvr-v0-typescript: 38 of 38 cases give the same answer
   pipavlo82-rvr-v0-python and pipavlo82-rvr-v0-typescript: 38 of 38 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## erc8404-v4-lab-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| pipavlo82-erc8404-v4-lab-python | pipavlo82 | Python | Apache-2.0 | `20227d884145` pinned | the board | 109 of 109 |
| pipavlo82-erc8404-v4-lab-typescript | pipavlo82 | TypeScript (Bun 1.3.14) | Apache-2.0 | `20227d884145` pinned | the board | 109 of 109 |
| hs-erc8404-v4-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 109 of 109 |

Text to paste:

```text
Implementations of erc8404-v4-lab-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 109 cases, and all 3 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by pipavlo82.

o  pipavlo82-erc8404-v4-lab-python
   Maintained by: pipavlo82
   Code: https://github.com/pipavlo82/recomputable-verification-receipts
   Language: Python; licence Apache-2.0
   Tested at: commit 20227d884145cae1547898bcf2c10de6406bec4f (pinned as agreed with its author)
   Result: all 109 cases reproduced, scored by the board

o  pipavlo82-erc8404-v4-lab-typescript
   Maintained by: pipavlo82
   Code: https://github.com/pipavlo82/recomputable-verification-receipts
   Language: TypeScript (Bun 1.3.14); licence Apache-2.0
   Tested at: commit 20227d884145cae1547898bcf2c10de6406bec4f (pinned as agreed with its author)
   Result: all 109 cases reproduced, scored by the board

o  hs-erc8404-v4-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the text of the ERC-8404 V4 candidate (ERC8404_CANDIDATE_V4.md at pipavlo82/recomputable-verification-receipts 20227d88: the recomputation procedure, steps 1 to 10, and the report paragraph), without the lab's model code
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 109 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   pipavlo82-erc8404-v4-lab-python and pipavlo82-erc8404-v4-lab-typescript: 109 of 109 cases give the same answer
   hs-erc8404-v4-reader and pipavlo82-erc8404-v4-lab-python: 109 of 109 cases give the same answer
   hs-erc8404-v4-reader and pipavlo82-erc8404-v4-lab-typescript: 109 of 109 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-measure-v2

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `ee6069c12ca2` pinned | the board | 111 of 111 |
| yoriai-js | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `ee6069c12ca2` pinned | the board | 111 of 111 |
| yoriai-python-0.16.2 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `299e481ee94f` pinned | the board | 111 of 111 |
| yoriai-js-0.16.2 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `299e481ee94f` pinned | the board | 111 of 111 |
| yoriai-python-0.16.3 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `e032452cc3d3` pinned | the board | 111 of 111 |
| yoriai-js-0.16.3 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `e032452cc3d3` pinned | the board | 111 of 111 |
| yoriai-python-0.16.4 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `c06aafac43e2` pinned | the board | 111 of 111 |
| yoriai-js-0.16.4 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `c06aafac43e2` pinned | the board | 111 of 111 |

Text to paste:

```text
Implementations of yoriai-measure-v2, as the TSUNAGI board ran them on 2026-12-18 (UTC)

8 implementations ran against the 111 cases, and all 8 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-js
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-python-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-js-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-python-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-js-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-python-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

o  yoriai-js-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 111 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python and yoriai-js: 111 of 111 cases give the same answer
   yoriai-python-0.16.2 and yoriai-js-0.16.2: 111 of 111 cases give the same answer
   yoriai-python-0.16.3 and yoriai-js-0.16.3: 111 of 111 cases give the same answer
   yoriai-python-0.16.4 and yoriai-js-0.16.4: 111 of 111 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-log-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `ee6069c12ca2` pinned | the board | 424 of 424 |
| yoriai-js | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `ee6069c12ca2` pinned | the board | 424 of 424 |

Text to paste:

```text
Implementations of yoriai-log-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 424 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 424 cases reproduced, scored by the board

o  yoriai-js
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 424 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python and yoriai-js: 424 of 424 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-witness-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `ee6069c12ca2` pinned | the board | 72 of 72 |
| yoriai-js | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `ee6069c12ca2` pinned | the board | 72 of 72 |
| yoriai-python-0.16.2 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `299e481ee94f` pinned | the board | 72 of 72 |
| yoriai-js-0.16.2 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `299e481ee94f` pinned | the board | 72 of 72 |
| yoriai-python-0.16.3 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `e032452cc3d3` pinned | the board | 72 of 72 |
| yoriai-js-0.16.3 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `e032452cc3d3` pinned | the board | 72 of 72 |
| yoriai-python-0.16.4 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `c06aafac43e2` pinned | the board | 72 of 72 |
| yoriai-js-0.16.4 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `c06aafac43e2` pinned | the board | 72 of 72 |

Text to paste:

```text
Implementations of yoriai-witness-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

8 implementations ran against the 72 cases, and all 8 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-js
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit ee6069c12ca282e74f321222f0f256af1cd2587d (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-python-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-js-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-python-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-js-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-python-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

o  yoriai-js-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 72 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python and yoriai-js: 72 of 72 cases give the same answer
   yoriai-python-0.16.2 and yoriai-js-0.16.2: 72 of 72 cases give the same answer
   yoriai-python-0.16.3 and yoriai-js-0.16.3: 72 of 72 cases give the same answer
   yoriai-python-0.16.4 and yoriai-js-0.16.4: 72 of 72 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-log-v1-0.16.2

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.2 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `299e481ee94f` pinned | the board | 438 of 438 |
| yoriai-js-0.16.2 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `299e481ee94f` pinned | the board | 438 of 438 |
| yoriai-python-0.16.3 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `e032452cc3d3` pinned | the board | 438 of 438 |
| yoriai-js-0.16.3 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `e032452cc3d3` pinned | the board | 438 of 438 |
| yoriai-python-0.16.4 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `c06aafac43e2` pinned | the board | 438 of 438 |
| yoriai-js-0.16.4 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `c06aafac43e2` pinned | the board | 438 of 438 |

Text to paste:

```text
Implementations of yoriai-log-v1-0.16.2, as the TSUNAGI board ran them on 2026-12-18 (UTC)

6 implementations ran against the 438 cases, and all 6 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

o  yoriai-js-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

o  yoriai-python-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

o  yoriai-js-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

o  yoriai-python-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

o  yoriai-js-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 438 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python-0.16.2 and yoriai-js-0.16.2: 438 of 438 cases give the same answer
   yoriai-python-0.16.3 and yoriai-js-0.16.3: 438 of 438 cases give the same answer
   yoriai-python-0.16.4 and yoriai-js-0.16.4: 438 of 438 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-select-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.2 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `299e481ee94f` pinned | the board | 51 of 51 |
| yoriai-js-0.16.2 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `299e481ee94f` pinned | the board | 51 of 51 |
| yoriai-python-0.16.3 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `e032452cc3d3` pinned | the board | 51 of 51 |
| yoriai-js-0.16.3 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `e032452cc3d3` pinned | the board | 51 of 51 |
| yoriai-python-0.16.4 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `c06aafac43e2` pinned | the board | 51 of 51 |
| yoriai-js-0.16.4 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `c06aafac43e2` pinned | the board | 51 of 51 |

Text to paste:

```text
Implementations of yoriai-select-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

6 implementations ran against the 51 cases, and all 6 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

o  yoriai-js-0.16.2
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 299e481ee94f8237b04d4d362154cbb8c71a8eb0 (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

o  yoriai-python-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

o  yoriai-js-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

o  yoriai-python-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

o  yoriai-js-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 51 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python-0.16.2 and yoriai-js-0.16.2: 51 of 51 cases give the same answer
   yoriai-python-0.16.3 and yoriai-js-0.16.3: 51 of 51 cases give the same answer
   yoriai-python-0.16.4 and yoriai-js-0.16.4: 51 of 51 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-convert-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.3 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `e032452cc3d3` pinned | the board | 31 of 31 |
| yoriai-js-0.16.3 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `e032452cc3d3` pinned | the board | 31 of 31 |

Text to paste:

```text
Implementations of yoriai-convert-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 31 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 31 cases reproduced, scored by the board

o  yoriai-js-0.16.3
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit e032452cc3d30a567d2c6d41fe95c41a17b4af7c (pinned as agreed with its author)
   Result: all 31 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python-0.16.3 and yoriai-js-0.16.3: 31 of 31 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-convert-v1-0.16.4

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.4 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `c06aafac43e2` pinned | the board | 45 of 45 |
| yoriai-js-0.16.4 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `c06aafac43e2` pinned | the board | 45 of 45 |

Text to paste:

```text
Implementations of yoriai-convert-v1-0.16.4, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 45 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 45 cases reproduced, scored by the board

o  yoriai-js-0.16.4
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit c06aafac43e2a2026f89dac6d1aba92b009a502e (pinned as agreed with its author)
   Result: all 45 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   yoriai-python-0.16.4 and yoriai-js-0.16.4: 45 of 45 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-measure-v2-0.16.5

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.5 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `40099852e478` pinned | the board | 120 of 120 |
| yoriai-js-0.16.5 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `40099852e478` pinned | the board | 120 of 120 |
| yoriai-python-0.16.6 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `2c5aeba387eb` pinned | the board | 120 of 120 |
| yoriai-js-0.16.6 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `2c5aeba387eb` pinned | the board | 120 of 120 |
| yoriai-python-0.16.7 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 120 of 120 |
| yoriai-js-0.16.7 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 120 of 120 |

Text to paste:

```text
Implementations of yoriai-measure-v2-0.16.5, as the TSUNAGI board ran them on 2026-12-18 (UTC)

6 implementations ran against the 120 cases, and all 6 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

o  yoriai-js-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

o  yoriai-python-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

o  yoriai-js-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

o  yoriai-python-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

o  yoriai-js-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 120 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-log-v1-0.16.5

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.5 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `40099852e478` pinned | the board | 452 of 452 |
| yoriai-js-0.16.5 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `40099852e478` pinned | the board | 452 of 452 |

Text to paste:

```text
Implementations of yoriai-log-v1-0.16.5, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 452 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 452 cases reproduced, scored by the board

o  yoriai-js-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 452 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-witness-v1-0.16.5

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.5 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `40099852e478` pinned | the board | 73 of 73 |
| yoriai-js-0.16.5 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `40099852e478` pinned | the board | 73 of 73 |

Text to paste:

```text
Implementations of yoriai-witness-v1-0.16.5, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 73 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 73 cases reproduced, scored by the board

o  yoriai-js-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 73 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-select-v1-0.16.5

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.5 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `40099852e478` pinned | the board | 54 of 54 |
| yoriai-js-0.16.5 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `40099852e478` pinned | the board | 54 of 54 |
| yoriai-python-0.16.6 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `2c5aeba387eb` pinned | the board | 54 of 54 |
| yoriai-js-0.16.6 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `2c5aeba387eb` pinned | the board | 54 of 54 |
| yoriai-python-0.16.7 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 54 of 54 |
| yoriai-js-0.16.7 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 54 of 54 |

Text to paste:

```text
Implementations of yoriai-select-v1-0.16.5, as the TSUNAGI board ran them on 2026-12-18 (UTC)

6 implementations ran against the 54 cases, and all 6 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

o  yoriai-js-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

o  yoriai-python-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

o  yoriai-js-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

o  yoriai-python-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

o  yoriai-js-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 54 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-convert-v1-0.16.5

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.5 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `40099852e478` pinned | the board | 47 of 47 |
| yoriai-js-0.16.5 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `40099852e478` pinned | the board | 47 of 47 |
| yoriai-python-0.16.6 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `2c5aeba387eb` pinned | the board | 47 of 47 |
| yoriai-js-0.16.6 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `2c5aeba387eb` pinned | the board | 47 of 47 |
| yoriai-python-0.16.7 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 47 of 47 |
| yoriai-js-0.16.7 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 47 of 47 |

Text to paste:

```text
Implementations of yoriai-convert-v1-0.16.5, as the TSUNAGI board ran them on 2026-12-18 (UTC)

6 implementations ran against the 47 cases, and all 6 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

o  yoriai-js-0.16.5
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 40099852e478b700f37bdfa9a761c04a84ca6ff6 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

o  yoriai-python-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

o  yoriai-js-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

o  yoriai-python-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

o  yoriai-js-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 47 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-log-v1-0.16.6

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.6 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `2c5aeba387eb` pinned | the board | 454 of 454 |
| yoriai-js-0.16.6 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `2c5aeba387eb` pinned | the board | 454 of 454 |
| yoriai-python-0.16.7 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 454 of 454 |
| yoriai-js-0.16.7 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 454 of 454 |

Text to paste:

```text
Implementations of yoriai-log-v1-0.16.6, as the TSUNAGI board ran them on 2026-12-18 (UTC)

4 implementations ran against the 454 cases, and all 4 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 454 cases reproduced, scored by the board

o  yoriai-js-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 454 cases reproduced, scored by the board

o  yoriai-python-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 454 cases reproduced, scored by the board

o  yoriai-js-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 454 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-witness-v1-0.16.6

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.6 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `2c5aeba387eb` pinned | the board | 217 of 217 |
| yoriai-js-0.16.6 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `2c5aeba387eb` pinned | the board | 217 of 217 |

Text to paste:

```text
Implementations of yoriai-witness-v1-0.16.6, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 217 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 217 cases reproduced, scored by the board

o  yoriai-js-0.16.6
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 2c5aeba387eb840176d1f9da01c71e6b14bba5b0 (pinned as agreed with its author)
   Result: all 217 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## yoriai-witness-v1-0.16.7

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| yoriai-python-0.16.7 | ogasurfproject-jpg (this project) | Python | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 233 of 233 |
| yoriai-js-0.16.7 | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) | Apache-2.0 | `5ae8a0de1ee7` pinned | the board | 233 of 233 |

Text to paste:

```text
Implementations of yoriai-witness-v1-0.16.7, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 233 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  yoriai-python-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: Python; licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 233 cases reproduced, scored by the board

o  yoriai-js-0.16.7
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/yoriai
   Language: JavaScript (Node 20 or later); licence Apache-2.0
   Tested at: commit 5ae8a0de1ee7819096595f89029cb470629df016 (pinned as agreed with its author)
   Result: all 233 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## x402-delivered-resource-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-x402-receipt-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 12 of 12 |
| babyblueviper1-invinoveritas-receipt-check | babyblueviper1 | Python | Apache-2.0 | `8ca106ce87fb` | the board | 12 of 12 |

Text to paste:

```text
Implementations of x402-delivered-resource-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 12 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-x402-receipt-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the receipt's five files, their README and the author's published key (babyblueviper1/invinoveritas 358ece05); it shares no code with the author's check.py
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 12 cases reproduced, scored by the board

o  babyblueviper1-invinoveritas-receipt-check
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/invinoveritas
   Language: Python; licence Apache-2.0
   Tested at: commit 8ca106ce87fb3be602e79a1f21833aa886800cad (its default branch head that night)
   Result: all 12 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-x402-receipt-reader and babyblueviper1-invinoveritas-receipt-check: 12 of 12 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## x402-delivered-resource-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-x402-receipt-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 14 of 14 |
| babyblueviper1-invinoveritas-receipt-check | babyblueviper1 | Python | Apache-2.0 | `8ca106ce87fb` | the board | 14 of 14 |

Text to paste:

```text
Implementations of x402-delivered-resource-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 14 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-x402-receipt-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the receipt's five files, their README and the author's published key (babyblueviper1/invinoveritas 358ece05); it shares no code with the author's check.py
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 14 cases reproduced, scored by the board

o  babyblueviper1-invinoveritas-receipt-check
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/invinoveritas
   Language: Python; licence Apache-2.0
   Tested at: commit 8ca106ce87fb3be602e79a1f21833aa886800cad (its default branch head that night)
   Result: all 14 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-x402-receipt-reader and babyblueviper1-invinoveritas-receipt-check: 14 of 14 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## check-payment-v0

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-x402-check-payment-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 7 of 7 |
| babyblueviper1-invinoveritas-check-payment-d860b8d | babyblueviper1 | Python | Apache-2.0 | `d860b8dc0e53` pinned | the board | 7 of 7 |

Text to paste:

```text
Implementations of check-payment-v0, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 7 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-x402-check-payment-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the seven cases, their README and the docstring of check_payment.py (babyblueviper1/invinoveritas d860b8dc; the v1 rule from the cases' README and expected.json at b2f7257); it shares no code with the author's check_payment.py
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  babyblueviper1-invinoveritas-check-payment-d860b8d
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/invinoveritas
   Language: Python; licence Apache-2.0
   Tested at: commit d860b8dc0e539dc7c9a888e2600196a94804ad4c (pinned as agreed with its author)
   Result: all 7 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-x402-check-payment-reader and babyblueviper1-invinoveritas-check-payment-d860b8d: 7 of 7 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## check-payment-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-x402-check-payment-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 9 of 9 |
| babyblueviper1-invinoveritas-check-payment | babyblueviper1 | Python | Apache-2.0 | `8ca106ce87fb` | the board | 9 of 9 |

Text to paste:

```text
Implementations of check-payment-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 9 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-x402-check-payment-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the seven cases, their README and the docstring of check_payment.py (babyblueviper1/invinoveritas d860b8dc; the v1 rule from the cases' README and expected.json at b2f7257); it shares no code with the author's check_payment.py
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

o  babyblueviper1-invinoveritas-check-payment
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/invinoveritas
   Language: Python; licence Apache-2.0
   Tested at: commit 8ca106ce87fb3be602e79a1f21833aa886800cad (its default branch head that night)
   Result: all 9 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-x402-check-payment-reader and babyblueviper1-invinoveritas-check-payment: 9 of 9 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-tasuki-walk-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-tasuki-python | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 20 of 20 |
| hs-tasuki-js | ogasurfproject-jpg (this project) | JavaScript (Node 20 or later) |  | `57edccb3f2d1` | the board | 20 of 20 |

Text to paste:

```text
Implementations of nenrin-tasuki-walk-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 20 cases, and all 2 reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-tasuki-python
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 20 cases reproduced, scored by the board

o  hs-tasuki-js
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: JavaScript (Node 20 or later)
   Written from: TASUKI.md and vectors/tasuki-walk-v1.json, without reading nenrin_verify/tasuki.py (FROM_TEAM_791)
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 20 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-task-evidence-canon-v0/reference

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-a2a-task-evidence-canon | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 7 of 7 |

Text to paste:

```text
Implementations of a2a-task-evidence-canon-v0/reference, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 7 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-a2a-task-evidence-canon
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the reference implementation's canonical_json_digest (capsule-emit daff26e1, examples/a2a-task-evidence/evidence_extension.py) and RFC 8785 sections 3.2.2 and 3.2.3; for codepoint-ascii-integer, the rule as the author of AER-1 described it (draft-zambo-aer1-26 Section 7.1)
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-task-evidence-canon-v0/rfc8785

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-a2a-task-evidence-canon | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 7 of 7 |
| action-state-group-capsule-emit-task-evidence | action-state-group | Python | Apache-2.0 | `d3c6fdb78d1d` | the board | 7 of 7 |

Text to paste:

```text
Implementations of a2a-task-evidence-canon-v0/rfc8785, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 7 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by action-state-group.

o  hs-a2a-task-evidence-canon
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the reference implementation's canonical_json_digest (capsule-emit daff26e1, examples/a2a-task-evidence/evidence_extension.py) and RFC 8785 sections 3.2.2 and 3.2.3; for codepoint-ascii-integer, the rule as the author of AER-1 described it (draft-zambo-aer1-26 Section 7.1)
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  action-state-group-capsule-emit-task-evidence
   Maintained by: action-state-group
   Code: https://github.com/action-state-group/capsule-evidence
   Language: Python; licence Apache-2.0
   Tested at: commit d3c6fdb78d1d14770f82ebca24a693823c165849 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-a2a-task-evidence-canon and action-state-group-capsule-emit-task-evidence: 7 of 7 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## a2a-task-evidence-canon-v0/codepoint-ascii-integer

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-a2a-task-evidence-canon | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 7 of 7 |
| zambodotdev-aer-1-python | zambodotdev | Python | MIT | `997a4277420e` | the board | 7 of 7 |
| zambodotdev-aer-1-js | zambodotdev | JavaScript | MIT | `997a4277420e` | the board | 7 of 7 |

Text to paste:

```text
Implementations of a2a-task-evidence-canon-v0/codepoint-ascii-integer, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 7 cases, and all 3 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by zambodotdev.

o  hs-a2a-task-evidence-canon
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the reference implementation's canonical_json_digest (capsule-emit daff26e1, examples/a2a-task-evidence/evidence_extension.py) and RFC 8785 sections 3.2.2 and 3.2.3; for codepoint-ascii-integer, the rule as the author of AER-1 described it (draft-zambo-aer1-26 Section 7.1)
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  zambodotdev-aer-1-python
   Maintained by: zambodotdev
   Code: https://github.com/zambodotdev/aer-1
   Language: Python; licence MIT
   Tested at: commit 997a4277420e0eee59fe7ec1a4d2cca32c83f2f0 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

o  zambodotdev-aer-1-js
   Maintained by: zambodotdev
   Code: https://github.com/zambodotdev/aer-1
   Language: JavaScript; licence MIT
   Tested at: commit 997a4277420e0eee59fe7ec1a4d2cca32c83f2f0 (its default branch head that night)
   Result: all 7 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   hs-a2a-task-evidence-canon and zambodotdev-aer-1-python: 7 of 7 cases give the same answer
   zambodotdev-aer-1-python and zambodotdev-aer-1-js: 7 of 7 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-anchor-inclusion-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-tests | agentrust-io | Python | Apache-2.0 | `86063caf005b` | the board | 27 of 27 |
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 27 of 27 |
| hs-trace-anchor-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 27 of 27 |

Text to paste:

```text
Implementations of trace-anchor-inclusion-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 27 cases, and all 3 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-tests
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-spec
   Language: Python; licence Apache-2.0
   Tested at: commit 86063caf005b17c8f5e0c6ff32bd83bf37867cdf (its default branch head that night)
   Result: all 27 cases reproduced, scored by the board

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 27 cases reproduced, scored by the board

o  hs-trace-anchor-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: TRACE Registry Anchor Format v1 (agentrust-io/trace-spec, spec/registry-anchor-v1.md at e349f18f, sections 1 to 3, 5.1 and 6) and the vectors; for the registry's corpus, also the registry's docs/anchor-format.md on its two anchor-leaf constructions and the corpus's README (agentrust-io/trace-registry at 7eab4ee4), with trace-verify's verify_inclusion read beside them for the as-transmitted construction. It shares no code with trace-tests, with trace-verify or with the JavaScript cross-check beside the vectors
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 27 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-tests and hs-trace-anchor-reader: 27 of 27 cases give the same answer
   agentrust-trace-verify and hs-trace-anchor-reader: 27 of 27 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-canonicalization-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-tests | agentrust-io | Python | Apache-2.0 | `86063caf005b` | the board | 4 of 4 |
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 4 of 4 |
| hs-trace-signature-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 4 of 4 |

Text to paste:

```text
Implementations of trace-canonicalization-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

3 implementations ran against the 4 cases, and all 3 reproduced every case.
2 of them are maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-tests
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-spec
   Language: Python; licence Apache-2.0
   Tested at: commit 86063caf005b17c8f5e0c6ff32bd83bf37867cdf (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

o  hs-trace-signature-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: TRACE v0.2 (agentrust-io/trace-spec, spec/trace-v0.2.md at e349f18f, section 3.2.2), RFC 8785, RFC 8032 and RFC 4648, and the TRACE registry's producer-key schema and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); it shares no code with trace-verify or trace-tests
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-tests and hs-trace-signature-reader: 4 of 4 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-policy-resolution-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-tests | agentrust-io | Python | Apache-2.0 | `86063caf005b` | the board | 13 of 13 |
| hs-trace-policy-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 13 of 13 |

Text to paste:

```text
Implementations of trace-policy-resolution-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 13 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-tests
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-spec
   Language: Python; licence Apache-2.0
   Tested at: commit 86063caf005b17c8f5e0c6ff32bd83bf37867cdf (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

o  hs-trace-policy-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: TRACE v0.2 (agentrust-io/trace-spec, spec/trace-v0.2.md at e349f18f, section 3.3 step 5 and section 4.3), the claim schema's policy block (schema/trace-claim.json at e349f18f: the bundle_hash pattern and policy_uri of format uri), RFC 3986 for the absolute URI and its characters, and the README of the policy-resolution vectors (conformance/tests/vectors/policy-resolution/README.md at e349f18f); trace-tests' tr_pol.py was opened only after the reader gave the 13 statuses, to write the board's adapter for it, and the reader shares no code with trace-tests
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 13 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-tests and hs-trace-policy-reader: 13 of 13 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-registry-verifier-v1/batch_inclusion

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 16 of 16 |
| hs-trace-anchor-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 16 of 16 |

Text to paste:

```text
Implementations of trace-registry-verifier-v1/batch_inclusion, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 16 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 16 cases reproduced, scored by the board

o  hs-trace-anchor-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: TRACE Registry Anchor Format v1 (agentrust-io/trace-spec, spec/registry-anchor-v1.md at e349f18f, sections 1 to 3, 5.1 and 6) and the vectors; for the registry's corpus, also the registry's docs/anchor-format.md on its two anchor-leaf constructions and the corpus's README (agentrust-io/trace-registry at 7eab4ee4), with trace-verify's verify_inclusion read beside them for the as-transmitted construction. It shares no code with trace-tests, with trace-verify or with the JavaScript cross-check beside the vectors
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 16 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-anchor-reader: 16 of 16 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-registry-verifier-v1/producer_signature

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 4 of 4 |
| hs-trace-signature-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 4 of 4 |

Text to paste:

```text
Implementations of trace-registry-verifier-v1/producer_signature, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 4 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

o  hs-trace-signature-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: TRACE v0.2 (agentrust-io/trace-spec, spec/trace-v0.2.md at e349f18f, section 3.2.2), RFC 8785, RFC 8032 and RFC 4648, and the TRACE registry's producer-key schema and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); it shares no code with trace-verify or trace-tests
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 4 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-signature-reader: 4 of 4 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-registry-verifier-v1/mmr_inclusion

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 3 of 3 |
| hs-trace-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 3 of 3 |

Text to paste:

```text
Implementations of trace-registry-verifier-v1/mmr_inclusion, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 3 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 3 cases reproduced, scored by the board

o  hs-trace-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the MMR profile (draft-bryce-cose-receipts-mmr-profile-03, now draft-ietf-scitt-receipts-mmr-profile) as draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it, for positions, heights, peaks, included_root, the leaf value and the interior hash; the TRACE registry's docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint and the proofs, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of sorted-key compact JSON over nine members), and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them, and are the only source for two constructions the documents leave unwritten: the bagging of the peaks into one root, and how the signing body's JSON writes characters outside ASCII. It shares no code with trace-verify
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 3 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-checkpoint-reader: 3 of 3 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-registry-verifier-v1/mmr_consistency

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 2 of 2 |
| hs-trace-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 2 of 2 |

Text to paste:

```text
Implementations of trace-registry-verifier-v1/mmr_consistency, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 2 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 2 cases reproduced, scored by the board

o  hs-trace-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the MMR profile (draft-bryce-cose-receipts-mmr-profile-03, now draft-ietf-scitt-receipts-mmr-profile) as draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it, for positions, heights, peaks, included_root, the leaf value and the interior hash; the TRACE registry's docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint and the proofs, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of sorted-key compact JSON over nine members), and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them, and are the only source for two constructions the documents leave unwritten: the bagging of the peaks into one root, and how the signing body's JSON writes characters outside ASCII. It shares no code with trace-verify
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 2 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-checkpoint-reader: 2 of 2 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## trace-registry-verifier-v1/checkpoint_signature

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 3 of 3 |
| hs-trace-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 3 of 3 |

Text to paste:

```text
Implementations of trace-registry-verifier-v1/checkpoint_signature, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 3 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 3 cases reproduced, scored by the board

o  hs-trace-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the MMR profile (draft-bryce-cose-receipts-mmr-profile-03, now draft-ietf-scitt-receipts-mmr-profile) as draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it, for positions, heights, peaks, included_root, the leaf value and the interior hash; the TRACE registry's docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint and the proofs, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of sorted-key compact JSON over nine members), and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them, and are the only source for two constructions the documents leave unwritten: the bagging of the peaks into one root, and how the signing body's JSON writes characters outside ASCII. It shares no code with trace-verify
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 3 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-checkpoint-reader: 3 of 3 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-cll-proofs-v1/mmr_inclusion

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 14 of 14 |
| hs-trace-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 14 of 14 |

Text to paste:

```text
Implementations of nenrin-cll-proofs-v1/mmr_inclusion, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 14 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 14 cases reproduced, scored by the board

o  hs-trace-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the MMR profile (draft-bryce-cose-receipts-mmr-profile-03, now draft-ietf-scitt-receipts-mmr-profile) as draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it, for positions, heights, peaks, included_root, the leaf value and the interior hash; the TRACE registry's docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint and the proofs, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of sorted-key compact JSON over nine members), and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them, and are the only source for two constructions the documents leave unwritten: the bagging of the peaks into one root, and how the signing body's JSON writes characters outside ASCII. It shares no code with trace-verify
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 14 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-checkpoint-reader: 14 of 14 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## nenrin-cll-proofs-v1/mmr_consistency

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| agentrust-trace-verify | agentrust-io | Python | Apache-2.0 | `093dfab2fd87` | the board | 12 of 12 |
| hs-trace-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 12 of 12 |

Text to paste:

```text
Implementations of nenrin-cll-proofs-v1/mmr_consistency, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 12 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by agentrust-io.

o  agentrust-trace-verify
   Maintained by: agentrust-io
   Code: https://github.com/agentrust-io/trace-registry
   Language: Python; licence Apache-2.0
   Tested at: commit 093dfab2fd8727e2ebc034e28b7aaadec09f50e3 (its default branch head that night)
   Result: all 12 cases reproduced, scored by the board

o  hs-trace-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: the MMR profile (draft-bryce-cose-receipts-mmr-profile-03, now draft-ietf-scitt-receipts-mmr-profile) as draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it, for positions, heights, peaks, included_root, the leaf value and the interior hash; the TRACE registry's docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint and the proofs, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of sorted-key compact JSON over nine members), and the corpus's README (agentrust-io/trace-registry at 7eab4ee4); trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them, and are the only source for two constructions the documents leave unwritten: the bagging of the peaks into one root, and how the signing body's JSON writes characters outside ASCII. It shares no code with trace-verify
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 12 cases reproduced, scored by the board

Compared case by case between implementations by different people:
   agentrust-trace-verify and hs-trace-checkpoint-reader: 12 of 12 cases give the same answer

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## cll-03-signature-v1

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-cll-signed-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 26 of 26 |

Text to paste:

```text
Implementations of cll-03-signature-v1, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 26 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-cll-signed-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, the MMR profile's included_root, and the README files and JSON of the two vector sets; nothing was imported from the checkpointed-local-log repository and none of its code was run or read
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 26 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## cll-checkpoint-conformance-pre03-v1/ed25519-raw

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-cll-signed-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 54 of 54 |

Text to paste:

```text
Implementations of cll-checkpoint-conformance-pre03-v1/ed25519-raw, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 54 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-cll-signed-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, the MMR profile's included_root, and the README files and JSON of the two vector sets; nothing was imported from the checkpointed-local-log repository and none of its code was run or read
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 54 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## cll-checkpoint-conformance-pre03-v1/ed25519-cose

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-cll-signed-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 14 of 14 |

Text to paste:

```text
Implementations of cll-checkpoint-conformance-pre03-v1/ed25519-cose, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 14 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-cll-signed-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, the MMR profile's included_root, and the README files and JSON of the two vector sets; nothing was imported from the checkpointed-local-log repository and none of its code was run or read
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 14 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## cll-checkpoint-conformance-pre03-v1/receipt

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-cll-signed-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 90 of 90 |

Text to paste:

```text
Implementations of cll-checkpoint-conformance-pre03-v1/receipt, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 90 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-cll-signed-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, the MMR profile's included_root, and the README files and JSON of the two vector sets; nothing was imported from the checkpointed-local-log repository and none of its code was run or read
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 90 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## cll-checkpoint-conformance-pre03-v1/outcome

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-cll-signed-checkpoint-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 537 of 537 |

Text to paste:

```text
Implementations of cll-checkpoint-conformance-pre03-v1/outcome, as the TSUNAGI board ran them on 2026-12-18 (UTC)

1 implementation ran against the 537 cases, and it reproduced every case.
All of them are maintained by HORIZON SHIELD; no outside implementation has run against these cases yet.

o  hs-cll-signed-checkpoint-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, the MMR profile's included_root, and the README files and JSON of the two vector sets; nothing was imported from the checkpointed-local-log repository and none of its code was run or read
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 537 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```

## mhw-0-b8868ae

| implementation | maintained by | language | licence | commit | scored by | result |
|---|---|---|---|---|---|---|
| hs-mhw0-reader | ogasurfproject-jpg (this project) | Python |  | `57edccb3f2d1` | the board | 10 of 10 |
| babyblueviper1-mhw0-check | babyblueviper1 | Python | MIT | `b8868aed3866` pinned | the board | 10 of 10 |

Text to paste:

```text
Implementations of mhw-0-b8868ae, as the TSUNAGI board ran them on 2026-12-18 (UTC)

2 implementations ran against the 10 cases, and all 2 reproduced every case.
1 of them is maintained outside HORIZON SHIELD, by babyblueviper1.

o  hs-mhw0-reader
   Maintained by: ogasurfproject-jpg (HORIZON SHIELD)
   Code: https://github.com/ogasurfproject-jpg/horizon-shield (this repository)
   Language: Python
   Written from: draft 0: the draft's SPEC.md and vectors.json alone, before check_mhw.py was read. Draft 0.1: the 0.1 SPEC.md (which lists every fine id) and peers.json; check_mhw.py had been read by then to compare answers, and no code was taken from it
   Tested at: commit 57edccb3f2d1e598b7a5192320755523c62c2201 (its default branch head that night)
   Result: all 10 cases reproduced, scored by the board

o  babyblueviper1-mhw0-check
   Maintained by: babyblueviper1
   Code: https://github.com/babyblueviper1/preaction-governance-conformance
   Language: Python; licence MIT
   Tested at: commit b8868aed38669dd709bd286c53ad621dd60c9d11 (pinned as agreed with its author)
   Result: all 10 cases reproduced, scored by the board

Source: TSUNAGI, https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/tsunagi/IMPLEMENTATIONS.md
Board run measured 2026-12-18T18:59:47Z, board.json sha256 3695fd0c710bd17939d273714e9b869a0189f0634c010d21c502dec56a32f444;
cases as in ogasurfproject-jpg/horizon-shield at commit 57edccb3f2d1e598b7a5192320755523c62c2201.
A result shows that the code at that commit reproduced these cases on that run.
It does not show that the cases cover the specification, or that the code is
correct beyond them.
```
