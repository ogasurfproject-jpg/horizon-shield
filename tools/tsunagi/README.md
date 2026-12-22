# TSUNAGI: put your verifier on the board

TSUNAGI (繋, "to connect") runs every registered implementation every night, each cloned from its author's own
repository at the default branch head, against the corpora in this repository. The result is
[`ops/tsunagi/BOARD.md`](../../ops/tsunagi/BOARD.md), with the whole run in `board.json` (sha256 inside),
streaks in `history.json` and a badge per implementation in `badges/`.

Since 2026-12-20 the nightly board runs in its own repository,
[ogasurfproject-jpg/tsunagi](https://github.com/ogasurfproject-jpg/tsunagi), which reads the corpora and reference
code it needs from this repository at a pinned commit. Register there. The board in `ops/tsunagi/` here is the last
one built in this repository and is no longer updated; `.github/workflows/tsunagi-board.yml` can still be run by hand.

What a green cell establishes: that this code, at this commit, reproduced this corpus on this run. What it does not:
that the corpus is right, that the code is correct elsewhere, or anything about who wrote it. A green cell is not an
endorsement, and a red one is written down, never hidden.

In `board.json` each run the board scored keeps its answers case by case (`per_vector`). Since 2026-12-09 a case
answered with exactly the value the corpus expects is written as `{"ok": true}`: that value is the corpus's own, pinned
in this repository, and repeating it for every passing case only added bytes. A case answered otherwise keeps the
answer (`result`) beside the expected value (`want`).

## How a cell is scored

- **Refereed by the board** (`"parse": "batch_referee"`, NENRIN corpora). The board writes the fixtures to one batch
  file, your command writes one verdict signature per fixture, and the board compares each with the frozen
  `expected.json` itself. Your own count is not read. This is the form to use for a new NENRIN verifier.
- **Refereed by the board, approvals** (`"parse": "batch_approval_referee"`, the a2a-approval-v2 vectors). The board
  writes `[{"name", "contract", "approval"}]` without the expected values, your command writes
  `{"<name>": {"result", "reason"}}`, and the board compares each answer exactly with this repository's pinned copy of
  the vectors (`workers/hs-ledger/nenrin/musubi-v0/fixtures/babyblueviper1_approver_v2/vectors.json`, sha256 pinned in
  `run_board.py`), not with the copy in your repository. Self-reported rows for the same corpus stay beside them.
- **Refereed by the board, crosswalks** (`"parse": "crosswalk_findings"`). For a tool that compares two checkers'
  reports rather than verifying a corpus itself. The command writes one comparison report to `@out`; the board reads it
  and compares every finding with an expectations file pinned in this repository
  (`tools/tsunagi/expected/<corpus>.json`, sha256 pinned in `run_board.py`). A case counts only when all of its findings
  match, and the tool's exit code is recorded but is not the result. The first is Poke-nushi's NENRIN and VATE S3
  crosswalk (VATE #84): per case, the NENRIN records it compares must be byte for byte the ones published in
  `workers/hs-ledger/nenrin/vate-s3-v0/records`, CW-01 to CW-11 must have their expected status, each NENRIN verifier
  (npm, PyPI) its expected verdict and refusals, and VATE its expected assessment and `record_linkage` with `retry_authorized: false`. The board records the sha256 of every report it scored, and the nightly run keeps the reports themselves in `reports/` of its 30-day `tsunagi-board` workflow artifact (`--keep-reports`). It has
  two rows, `"mode": "saved"` (the saved reports compared) and `"mode": "rerun"` (the VATE assessor and both NENRIN
  verifiers run again at the versions the crosswalk names), and the board shows which one each cell did.
- **Refereed by the board, canonical bytes** (`"parse": "batch_canonical_referee"`). For an implementation of a
  canonical JSON profile. The board writes `[{"name", "input"}]` (each input a JSON text, without its answer), your
  command writes `{"<name>": {"canonical_hex": "<lower case hex>"}}` or `{"<name>": {"rejected": true}}`, and the board
  compares every answer exactly with a corpus pinned in this repository (`tools/tsunagi/expected/<corpus>.json`, sha256
  pinned in `run_board.py`) and built from the profile's own specification. The first is
  `erc8404-rvr-canonical-json-v0`, the 38 cases of ERC-8404's `rvr-canonical-json-v0` taken from the ERC's text;
  `tools/erc8404/README.md` has the cases, the contract, a row to copy, and the readers that each break one rule and must
  fail exactly the cases for it. Since 2026-12-07 also `a2a-task-evidence-canon-v0/reference` and
  `a2a-task-evidence-canon-v0/rfc8785` (7 cases each): the evidenceId of the A2A Task Evidence proposal, whose
  serialization is not fixed yet, with the bytes each candidate rule gives for the same inputs
  (`workers/a2a-task-evidence/canon-v0`, where `vectors.json` also carries the other forms). Since 2026-12-08 a third,
  `a2a-task-evidence-canon-v0/codepoint-ascii-integer`: the rule of AER-1's Section 7.1, on which the board runs the
  serializers of AER-1's own conformance runners (zambodotdev/aer-1, Python and JavaScript) every night. Score your
  binding on the corpus of the rule it implements.
- **Refereed by the board, YORIAI's vectors** (`"parse": "batch_yoriai_referee"`): `yoriai-measure-v2` (111),
  `yoriai-log-v1` (424) and `yoriai-witness-v1` (72), YORIAI's own conformance vectors (github.com/ogasurfproject-jpg/yoriai,
  `vectors/`), pinned in `tools/tsunagi/expected/yoriai-ee6069c/` with the attestors file, each by sha256, as taken at
  commit `ee6069c1`. The board writes one JSON object (`corpus`, `source`, the inputs) holding what YORIAI's own checks
  hand an implementation, your command writes `{"<vector>": {"value": <what you computed>}}` or
  `{"<vector>": {"error": "..."}}`, and the board compares every value with the pinned one after canonical JSON
  (`tools/tsunagi/yoriai_corpus.py`); `yoriai-measure-v2` by the rule its vector file states (every key of expected except
  the top-level `reading`, numbers as strings with three decimals). Vectors are named as YORIAI's checks name a failure
  (`canonical 3`, `inclusion 2/5`, `receipt: <name>`, `case 12`, `report 3`). The first rows are the reference
  implementations by YORIAI (Yakumo Co., Ltd.), whose representative director also runs this board, in Python and
  JavaScript; they are not independent implementations. They run through `adapters/yoriai_batch.py` and `.mjs`, and
  YORIAI's own `VECTORS_PASS` is YORIAI's check, not the board's cell.
  A second pair of rows, `yoriai-python-0.16.2` and `yoriai-js-0.16.2`, is pinned to the tag `v0.16.2` (commit `299e481e`,
  the tree of the packages yoriai 0.16.2 on PyPI and npm). At that commit `measure-v2.json` and `witness-v1.json` are the
  same bytes as at `ee6069c1`, so those rows run `yoriai-measure-v2` (111) and `yoriai-witness-v1` (72) as they are;
  `log-v1.json` has 14 more vectors, the checks of a published answer (`publication: <name>`), which is
  `yoriai-log-v1-0.16.2` (438); and `select-v1.json` is new, `yoriai-select-v1` (51, `select <k>`), compared by the rule
  its vector file states, the same as measure-v2's. The two changed files are pinned in
  `tools/tsunagi/expected/yoriai-299e481/` with the attestors file, each by sha256; 672 vectors a row. The rows pinned to
  `ee6069c1` and their three corpora are not changed, so a number cited from them stays what it was.
  A third pair of rows, `yoriai-python-0.16.3` and `yoriai-js-0.16.3`, is pinned to the tag `v0.16.3` (commit `e032452c`).
  At that commit the four files above are the same bytes as at `299e481e`, and `convert-v1.json` is new,
  `yoriai-convert-v1` (31, `convert <k>`): the votes read from a promptfoo results file or an Inspect AI eval log. A
  vector's value is the votes or, for the 8 inputs the conversion refuses, the exact text of the error, compared whole.
  The file is pinned in `tools/tsunagi/expected/yoriai-e032452/` by sha256; 703 vectors a row. The rows pinned to
  `ee6069c1` and `299e481e` are not changed.
  A fourth pair of rows, `yoriai-python-0.16.4` and `yoriai-js-0.16.4`, is pinned to the tag `v0.16.4` (commit `c06aafac`,
  the tree of the packages `yoriai` 0.16.4 on PyPI and npm). At that commit the four files of `v0.16.2` are the same bytes,
  and `convert-v1.json` keeps the 31 vectors of `v0.16.3` as its first 31 and adds 14, the votes read from a DeepEval test
  run, 4 of them inputs the conversion refuses: `yoriai-convert-v1-0.16.4` (45), compared as above. The file is pinned in
  `tools/tsunagi/expected/yoriai-c06aafa/` by sha256; 717 vectors a row. The rows pinned to `ee6069c1`, `299e481e` and
  `e032452c` are not changed.
- **Refereed by the board, receipts** (`"parse": "batch_receipt_referee"`): `x402-delivered-resource-v0`, the
  delivered-resource x402 payment receipt of babyblueviper1/invinoveritas as recorded, and eleven copies of it changed one
  way each, and `x402-delivered-resource-v1`, the same and two more copies the receipt's author asked for, pinned in
  `tools/tsunagi/expected/` (sha256 pinned in `receipt_corpus.py`) and built by `tools/x402_receipt/build_corpus.py`. The board writes `[{"name", "files": {file name: its text}}]`, your
  command writes `{"<name>": {"accepted": true or false, "why": [...]}}`, and the board compares `accepted` with the
  corpus, whose answers are HORIZON SHIELD's outside reader's (`tools/x402_receipt/reader.py`), not the receipt author's;
  `why` is recorded, not scored. A checker that reads its files from its own directory runs unchanged through
  `adapters/receipt_dir_batch.py` (exit 0 accepted, 1 refused). `tools/x402_receipt/README.md` has the cases.
- **Refereed by the board, payments** (`"parse": "batch_payment_referee"`): `check-payment-v1` and `check-payment-v0`, seven
  EIP-3009 payments on Base from babyblueviper1/invinoveritas (v1 at b2f7257, v0 at d860b8dc; in v1 a verdict checked
  without the buyer's bound args is reviewed `UNSCOPED`, exit 3, the author's rule since 7d7acd8; since 2026-12-08 v1 also
  holds two refuse cases HORIZON SHIELD derived from the OneSource case with the author's agreement, a settlement at the
  bound `valid_before` and a receipt with two AuthorizationUsed and two Transfer logs, nine in all), each with every RPC
  answer a checker reads for it as recorded and, where
  the case has them, the verdict that reviewed it and the buyer's bound args, pinned in `tools/tsunagi/expected/` (sha256
  pinned in `payment_corpus.py`) and built by `tools/x402_check_payment/build_corpus.py`. The board writes
  `[{"name", "files": {file name: its text}}]`, your command writes `{"<name>": {"settled": ..., "reviewed": ..., "why": [...]}}`,
  and the board compares both answers with the corpus, whose answers are HORIZON SHIELD's outside reader's
  (`tools/x402_check_payment/reader.py`) and agree with the author's own expected answers on the author's cases; `why` is
  recorded, not scored. A
  checker with check_payment.py's command line runs unchanged through `adapters/check_payment_batch.py`, offline, on the
  recorded answers only (`--replay`, `--offline`); `--checker-arg` passes an argument through to the checker (this
  project's reader reads v0 with `--rules=v0`). `tools/x402_check_payment/README.md` has the cases.
- **Refereed by the board, the tasuki walk** (`"parse": "batch_tasuki_referee"`): `nenrin-tasuki-walk-v1`, the walk of one
  paid call of the SEKI door link by link (`workers/hs-ledger/nenrin/tasuki-v0/TASUKI.md`): 20 closed worlds, the public's
  answers of 2026-11-08 and copies changed one way each, in `tasuki-v0/vectors/tasuki-walk-v1.json`, whose sha256 is pinned
  in `tools/tsunagi/expected/nenrin-tasuki-walk-v1.json`. The board writes `[{"name", "record_sha256", "now", "answers"}]`
  (answers: URL to `{status, body or body_b64}`; any other URL is 404 `{"error":"not_found"}`), your command writes
  `{"<name>": {"verdict", "exit", "causes", "links": [[link, state, follows], ...]}}`, and the board compares the four
  fields exactly (`tasuki_corpus.py`). The expectations are this project's own walk's (`nenrin_verify.tasuki`); both rows,
  `hs-tasuki-python` and `hs-tasuki-js` (a second implementation written from TASUKI.md without reading the Python), are
  this project's and are not a pair of independent implementations. TASUKI.md section 11 says what the vectors cannot
  carry (settle->recompute by recomputation, the network, the clock, a witness answer).
- **Refereed by the board, TRACE's anchor inclusion vectors** (`"parse": "batch_trace_referee"`): `trace-anchor-inclusion-v1`,
  the 27 numbered vectors of TRACE's conformance suite (`agentrust-io/trace-spec`, `conformance/tests/vectors/anchor-inclusion`
  at e349f18f, Apache-2.0), copied byte for byte into `tools/tsunagi/expected/trace-anchor-inclusion-v1/` and each pinned by
  its sha256 in `trace_corpus.py`. Each holds a claim, a receipt and the TR-ANC-002 status TRACE expects (Registry Anchor
  Format v1, section 5.1): 9 pass and 18 fail. The board writes `{"vectors": [{"id", "claim", "receipt", "entry"}]}`, with
  the registry entry TRACE's own test builds from the receipt (null where the receipt carries no root and count), your
  command writes `{"<name>": {"value": "pass" | "fail"}}`, and the board compares each status with TRACE's. Three rows:
  `agentrust-trace-tests`, TRACE's own `tr_anc.check` at the head of its default branch; `agentrust-trace-verify`, the TRACE
  registry's verifier (`agentrust-io/trace-registry`, `python -m trace_verify ... --no-verify-signature`, its exit code the
  answer); and `hs-trace-anchor-reader`, this project's reader written from the specification (`tools/trace_anchor/`). The
  board scores the pair of each of TRACE's two with this project's reader.
- **Refereed by the board, the TRACE registry's portable verifier corpus** (`"parse": "batch_trace_referee"`):
  `trace-registry-verifier-v1/<operation>`, the 28 cases of `conformance/verifier-v1.json` in `agentrust-io/trace-registry`
  at 7eab4ee4, copied byte for byte into `tools/tsunagi/expected/trace-registry-verifier-v1/` and pinned by its sha256 in
  `trace_corpus.py` (the repository is licensed in two parts, Apache-2.0 for code and CC BY 4.0 for data, schemas and
  documentation, and names `conformance/` in neither, so the copy is credited under both to AgenTrust Contributors). One group
  per operation: `batch_inclusion` 16, `producer_signature` 4, `mmr_inclusion` 3, `mmr_consistency` 2 and
  `checkpoint_signature` 3, each with accepted and refused cases and the registry's own expectation. The board writes
  `{"cases": [{"id", "operation", "input"}]}`, what the registry's runner hands an adapter, your command writes
  `{"<case id>": {"value": true | false}}` (a JSON Boolean and nothing else), and the board compares each with the registry's.
  `agentrust-trace-verify` runs the registry's own adapter, `tools/conformance_adapter.py`, once per case on all five groups
  (`adapters/trace_registry_adapter_batch.py`, which reads each reply as the registry's runner does).
  `hs-trace-anchor-reader` reads `batch_inclusion` alone, under both of the registry's anchor-leaf constructions,
  `hs-trace-signature-reader` reads `producer_signature` alone (TRACE v0.2 section 3.2.2, with JCS and Ed25519 written in
  the reader), and `hs-trace-checkpoint-reader` reads `mmr_inclusion`, `mmr_consistency` and `checkpoint_signature` (the
  MMR profile the registry builds on, checked against the CLL -02 known-answer vectors, and the registry's documents, with
  `trace-verify`'s code read beside them for the two constructions they leave unwritten: how the peaks are bagged into the
  root, and how the signing body's JSON writes characters outside ASCII). The board scores the registry's
  adapter with each of the three on the groups it reads, so every group has a pair. The corpus's README calls it a bounded
  regression corpus, not a conformance level.
- **Refereed by the board, TRACE's canonicalization vectors** (`"parse": "batch_trace_referee"`): `trace-canonicalization-v1`,
  the 4 vectors of `conformance/tests/vectors/canonicalization` in `agentrust-io/trace-spec` at e349f18f (Apache-2.0), copied
  byte for byte into `tools/tsunagi/expected/trace-canonicalization-v1/` and each pinned by its sha256 in `trace_corpus.py`.
  Each is a signed TRACE record where RFC 8785 and `json.dumps` give different bytes (values outside ASCII and outside the
  Basic Multilingual Plane, member names whose UTF-16 order is not their code point order), with the TR-SIG status TRACE
  expects, a pass for all 4. The board writes `{"vectors": [{"id", "record"}]}`, your command writes
  `{"<name>": {"value": "pass" | "fail"}}` for the record's embedded signature under its `cnf.jwk`, and the board compares
  each with TRACE's. Three rows: `agentrust-trace-tests`, TRACE's own `tr_sig.check` (its TR-SIG-005 finding);
  `agentrust-trace-verify`, the registry's `verify_claim_signature`; and `hs-trace-signature-reader`, this project's reader.
  The board scores the pair of TRACE's check with this project's reader. With every expectation a pass, a cell shows that
  the signatures verify; that the ad-hoc forms do not is held by TRACE's own test and this project's reader's test.
- **Refereed by the board, real MMR proofs over this project's NENRIN ledger** (`"parse": "batch_trace_referee"`):
  `nenrin-cll-proofs-v1/<operation>`, 26 cases made by `tools/nenrin_cll/board_cases.py` from the first 478 entries of the
  ledger's kept export (draft-mih-scitt-checkpointed-local-log-02's MMR), pinned by sha256 in `trace_corpus.py`:
  `mmr_inclusion` 14 and `mmr_consistency` 12, half real proofs expected true and half each changed in one place
  expected false. The cases are in the TRACE registry corpus's shapes, so the batch and the answer are that corpus's.
  `agentrust-trace-verify` (the registry's own adapter) and `hs-trace-checkpoint-reader` read both groups, and the board
  scores the pair. The expectations are this project's; an outside reader's green cell says code this project did not
  write agrees with them.
- **Refereed by the board, TRACE's policy-resolution vectors** (`"parse": "batch_trace_referee"`):
  `trace-policy-resolution-v1`, the 13 vectors of `conformance/tests/vectors/policy-resolution` in `agentrust-io/trace-spec`
  at e349f18f (Apache-2.0) with the 4 policy bundles under `policies/` and the manifest `resolutions.json`, 18 files copied
  byte for byte into `tools/tsunagi/expected/trace-policy-resolution-v1/` and each pinned by its sha256 in `trace_corpus.py`
  (the README and the generator are not copied). Each asks TR-POL-003: does the bundle a record cites at `policy.policy_uri`
  hash to `policy.bundle_hash`? The expected status is one of `pass`, `fail`, `skip` and `unverified`; 12 and 13 are run with
  the verifier's expected policy hash. The board writes `{"policy_dir": {"<path>": "<base64>"}, "vectors": [{"id",
  "record", "expected_policy_hash"}]}`, your command writes `{"<name>": {"value": "<status>"}}`, and the board compares each
  with TRACE's. Two rows: `agentrust-trace-tests`, TRACE's own `tr_pol.check` (its TR-POL-003 finding, resolved through the
  manifest and the bytes on disk as TRACE's test does), and `hs-trace-policy-reader`, this project's reader written from
  TRACE v0.2, the claim schema and the vectors' README (`tools/trace_anchor/hs_trace_policy.py`). The board scores the pair.
  trace-verify has no such check, so the registry's verifier has no row here. Nothing fetches over a network.
- **Refereed by the board, the CLL signed checkpoint** (`"parse": "batch_cll_referee"`): the vector sets of
  [action-state-group/checkpointed-local-log](https://github.com/action-state-group/checkpointed-local-log), the reference
  repository of draft-mih-scitt-checkpointed-local-log, at commit `ed8cd5e0`, copied byte for byte into
  `expected/cll-ed8cd5e/` with the repository's LICENSE-APACHE (Apache-2.0, its license for tests and tooling; Action State
  Group, Inc., unchanged) and each pinned by sha256 in `cll_corpus.py`. `cll-03-signature-v1`: the 26 cases of
  `cll-03-signature-vectors`, draft -03's signature section, each answered `{"value": "<conclusion>"}` with one of `valid`,
  `alg-not-accepted`, `alg-key-mismatch`, `kid-mismatch`, `signature-length` and `signature-invalid`. Four groups of
  `checkpoint-conformance-vectors`, named `cll-checkpoint-conformance-pre03-v1/...` because their statements are in the wire
  form before -03: `ed25519-raw` (54) and `ed25519-cose` (14) under the stricter Ed25519 rule the file's note states,
  `receipt` (90), each answered `{"value": true}` or `{"value": false}`, and `outcome` (537), answered with one of `verified`,
  `signature-invalid`, `no-covering-key` and `malformed`. The batch hands each case its inputs, never its expected answer.
  The first row is this project's reader (`tools/cll_signed_checkpoint_reader`, the programs named on
  checkpointed-local-log issue 272), one reader of one company; a second implementation, from the repository's own four
  or anyone's, can be scored on the same groups in its own CI with the reusable workflow below.
- **Refereed by the board, MHW-0** (`"parse": "batch_mhw_referee"`): the mutual head witness between two ledgers, drafted by
  the author of invinoveritas (babyblueviper1/preaction-governance-conformance, `examples/mutual-head-witness`). The corpus
  `mhw-0-<commit>` holds both ledgers' entries as served, so it is not kept here: in each run the board fetches the
  author's repository at that commit (draft 0.1, b8868ae), `tools/mhw0/build_corpus.py` builds the corpus (the example's
  three data files, its peers.json and A's signed collision declaration once, the repository's MIT licence, and for each
  of the draft's ten vectors the lines the case changes, drops or adds, with the failed ids the vector expects), and the
  board uses it only when its sha256 is the one
  pinned in `mhw_corpus.py`; otherwise both rows are not run. The board writes `[{"name", "files"}]`, each case's window whole,
  your command writes `{"<name>": {"fails": [ids]}}`, and the board compares the set of ids exactly. Two rows: this
  project's reader (`tools/mhw0/mhw_reader.py`, written from the draft's SPEC.md, the reader of one of the two ledgers
  the draft checks) and the draft's own `check_mhw.py` pinned to the commit (adapter `adapters/mhw_check_batch.py`).
- **Refereed by the board, the ERC-8404 V4 lab** (`"parse": "batch_v4lab_referee"`): `erc8404-v4-lab-v0`, the lab's own
  109 controls and the report bytes, result bytes and stage trace its `COMBINED_FAILURE_MATRIX.json` expects for each,
  copied unchanged from `ERC8404_V4_LOCAL_20261204.zip` as the lab's author publishes it
  (pipavlo82/recomputable-verification-receipts 20227d88, Apache-2.0, zip sha256 `5cab5ffa…`) into
  `tools/tsunagi/expected/` (sha256 pinned in `v4lab_corpus.py`, which rebuilds it from the zip). The board writes the rows
  as the lab's replay hands them to its models, your command writes `{"<row id>": {"reportHex", "resultHex", "trace"}}`,
  and the board compares all three with the lab's: the report and result byte for byte, under the lab's report contract
  ("local illustrative report"). A model that reads the rows on standard input and prints one answer per row runs
  through `adapters/stdin_rows_batch.py`; the lab's own Python and TypeScript models do, inside the board's run only,
  after `adapters/zip_unpack.py` has checked the zip's sha256. The lab calls its reasons and trace names illustrative;
  a pass is agreement with the lab on these rows, not conformance to ERC-8404.
  A third row is this project's own reader, written from the candidate's text without the lab's model code
  (`tools/erc8404/hs_v4_reader.py`, through `adapters/hs_v4_reader_batch.py`). Its note in `implementations.json` says
  where it differs in principle from the reading the candidate's author is writing down (it treats every embedded
  resource as applicable, follows no reference, and lets two equal declarations of one identifier stand); none of the
  109 rows shows those differences.
- **Refereed by the board, A2A Agent Card signatures** (`"parse": "a2a_card_readings"`, the groups of
  `a2a-card-sign-v01` in `workers/a2a-card-sign/interop-matrix/vectors`). Your command reads every signed card of one
  group and prints one JSON report, `{"results": [{"id": "<case>", "admitted": true}]}` for a run that declares one
  reading, or `{"id": "<case>", "readings": {"<reading>": {"admitted": false}}}` for a run that declares several (the
  row's `"readings"`: the readings of section 8.4.1 the group names, or `"*"` for a group whose verdicts do not depend on
  the reading, s0-control). The board compares every verdict with this repository's copy of the group (each case's
  `accept_under` and `reject_under`, the group pinned by sha256 in `run_board.py`), not with your copy or your own
  comparison; your report's `passed` is kept as `implementation_says` and is not the result. Where the row names
  `"upstream"`, the frozen copy of the vectors your run reads, each case file there and `testkey_jwks.json` must be
  byte for byte this repository's. An admitted card's `canonical_sha256`, if you give one, must be one of the canonical
  forms the case names. A case missing, answered twice or not in the group, and a verdict that is not `true` or
  `false`, count against the run; an `error` is kept and is not a verdict. The first runs (2026-12-06) are the three
  cells that were scored only by their implementations: Probity's s3 (unknown-retain) and s4 (both dual-name readings)
  readers, whose output already had this shape, and the official A2A Python SDK on s0, through
  `adapters/a2a_sdk_card.py` in the SDK's own environment on this repository's copy of the group. The self-reported runs
  stay beside them. The official .NET SDK, which took the s0 vectors into its own tests by itself, has the same two
  runs: its own interop tests, and `adapters/a2a_dotnet_card` built inside the board's run against the SDK's checkout
  (nothing of the build is written into `tools/tsunagi`), on this repository's copy of s0. The two SDKs are a pair the
  board compares case by case. The official JS and Go SDKs verify signatures but do not run these vectors in their own
  tests, so they have only the run the board scores: the JS SDK built in its own checkout (`npm ci`, `npm run build`)
  and read through `adapters/a2a_js_card.mjs`, and `adapters/a2a_go_card/main.go` copied into the Go SDK's checkout and
  built there with the SDK's own `go.mod`. Both read this repository's copy of s0 and are paired with the Python SDK.
  The official Java SDK carries the signature type but no signer or verifier yet, so it has no row.
- **Self-reported** (`count_line`, `all_pass`, `approval_lines`, `json_results`, `pytest`, `dotnet_test`). The board
  reads the count your command prints (`dotnet_test`: the summary line of `dotnet test`, summed over every test
  assembly and framework, so run one framework). Kept for implementations that registered that way; the board says so
  in the "scored by" column.
- **Tonight's fresh bundles.** The adversary in `workers/hs-ledger/nenrin/conformance-v0` signs a new set of edge
  bundles with new keys on every run. Every implementation listed under `differential` reads the same batch, and the
  board lists each bundle on which any two of them disagree. There is no frozen answer; a disagreement is a finding
  about the spec, the reference or an implementation, and a person triages it.

## What refereeing does and does not stop

The board loads every corpus before any outside code runs, and after each run it checks that the corpora, the
generator and its own tools are byte for byte what they were; a run that changed them is restored and marked not a
pass. That stops a verifier from reporting a count it did not earn. It does not stop a verifier written to the
answers: `expected.json` is public. Tonight's fresh bundles are the check for that, since they are new every run and
have no published answer.

## A scored case does not change under its name

Results outside this repository were scored against the exact bytes of each corpus: authors' own CI through the
reusable workflow, other readers' frozen copies, and copies in other projects' test suites. So a case that is added
or corrected goes into a new group or a new version of the corpus, under a new name, and the cases already scored
stay byte for byte as they were. The board holds this where it can. The A2A Agent Card groups, the approval vectors
and the files under `expected/` are pinned by sha256, in `run_board.py` or in the module that builds each corpus. A
pull request that touches a directory the board guards runs `tsunagi-preview` on the pull request, and one that
touches the A2A Agent Card or VATE vectors also runs the outside conformance jobs; `run_board_test.py` checks that the
preview's paths cover every guarded directory. This is why `a2a-card-sign-v01/s3-unknown-isolated` is a group of its
own.

## The batch contract (any language)

    input  @in   a JSON array      [{"name": "<case>", "bundle": {...}}, ...]
    output @out  a JSON object     {"<case>": {"verdict": "accepted", "refusals": [...], "findings": [...]}, ...}
                                   or {"<case>": {"error": "..."}} for a case you could not evaluate

Codes are compared as sets, as `workers/hs-ledger/nenrin/provenance-v0/VERIFIER.md` section 4 defines the verdict
signature. A missing case, an extra case, an error or any difference counts against you. Exit 0. (This is the NENRIN
contract; the approval, crosswalk and canonical bytes contracts are in the list above.)

## Check yourself first, offline

    pip install nenrin-verify
    nenrin-tsunagi run nenrin-interop-v0.2-edge -- "python3 my_verifier.py {in} {out}"
    nenrin-tsunagi row nenrin-interop-v0.2-edge -- "python3 my_verifier.py {in} {out}"

`run` is the board's referee with the corpora inside the package, so the number you see is the number the board will
show. `row` prints the entry to paste into `implementations.json`. If your verifier is a Python module with
`verify(bundle)`, the board's adapter `tools/tsunagi/adapters/py_module_batch.py <module> @in @out` calls it as is.

With a clone of this repository you can also run the board itself against your working copy, before you push:

    python3 tools/tsunagi/run_board.py --out /tmp/board --only <your-id> --local <your-id>=/path/to/your/checkout

## The ledger, graded by an outside checker

Each night the board also grades this project's own ledger (JIDEC, `ledger.horizonshield.dev`) with a checker this
project did not write: `vlc-check` 1.0.0 of [VLC-1](https://github.com/MattyIceMatrix/vlc-1) (Matthew Moore, MIT),
under the adapter its author wrote for this ledger. `ledger_vlc.py` does it; the row is in `board.json` (`ledger_vlc`,
inside `board_sha256`), one line a night in `history.json`, and a section of BOARD.md.

- Pins: the PyPI wheel by its sha256 (`96cc938b...`) and `conformance.py` inside it by its own, run as
  `python3 -I conformance.py` with nothing installed; the adapter `adapters/jidec-ledger-chained.json` at commit
  `dada2c99`, sha256 `5c6d1c9c...`.
- The head is not read from the export. It is the end-marker hash in the newest `nenrin-head-checkpoint-v1` entry whose
  OpenTimestamps proof is confirmed. The board checks that the proof commits the entry's claim to the block the entry
  names, and that mempool.space and blockstream.info serve the same header for that block (the code of
  `nenrin-verify furui-day --bitcoin-header`).
- The log graded is entries 1..n of the export as served, n being the checkpoint's `ledger_head.n`, then the
  `jidec-head-v1` marker for n: byte for byte the export the ledger serves when it has n entries. Entries after n wait
  for the next checkpoint.
- Two of the spec's Annex A mutations of the same log (`truncate-tail`, `flip-byte`) must grade L0, or the night is not
  ok: a check that cannot fail would be no check.
- Every ledger head written inside the entries is held too. The board reads the last 40 entries as the ledger serves
  them, and below them every entry above the most entries an earlier night that held graded, when that is lower (no
  earlier head reaches there, so an older stamp is what would show a rewrite). On a night with no earlier night that
  held (the first night, or after a gap) it reads every entry. Each must be the
  export's: its record hashes to its claim, and the export carries that claim at that n. The export, recomputed, must
  reach the head that each `nenrin-head-checkpoint-v1` and each `nenrin-witness-batch-v1` entry among them states. An
  older stamp the export no longer reaches shows here even when `history.json` has nothing to compare with. A walk that
  does not read every entry of its range leaves the night not ok.
- The board recomputes the links of the whole export itself, and tonight's export must still reach the head of every
  earlier night in `history.json` that held. A rewrite of entries an earlier stamp covered shows there, even after a
  newer checkpoint was stamped over it. Tonight's checkpoint must also cover at least the entries each of those nights
  graded: a newest confirmed checkpoint that went back is not a night that held.
- Each night keeps the export's sha256, the entry count, the entries graded, the head compared and the grade string. A
  step that could not be done is written as not run, with the reason.
- What a night cannot show: on a night with no earlier night that held, a ledger rewritten whole, every head inside it
  rewritten and stamped again, agrees with itself. The board's own nights from then on, and copies others keep (an
  export someone saved, a head someone holds), are what would show it. The same goes, above the entries the earlier
  nights graded, for a rewrite that rewrote the older stamps there too: the walk holds each older stamp as the ledger
  serves it, and only the used checkpoint's proof is checked.

To redo a night yourself:

    python3 tools/tsunagi/ledger_vlc.py --out /tmp/l     # the export, the cut log, the adapter, the checker's reports
    pip install vlc-check==1.0.0
    vlc-check --log /tmp/l/cut.jsonl --adapter /tmp/l/adapter.json --expect-head <head compared> --json

## For specification authors: the implementation report

[`ops/tsunagi/IMPLEMENTATIONS.md`](../../ops/tsunagi/IMPLEMENTATIONS.md) reads the board the way a specification needs
it: one section per corpus, every implementation the board ran against it, who maintains it, the commit it ran, how it
was scored and what it reproduced, and a block of plain text to paste into an Implementation Status section of an
Internet-Draft ([RFC 7942](https://www.rfc-editor.org/rfc/rfc7942)) or a Test Cases section of an EIP. The same in JSON
is `implementation_report.json`, sealed by its own `report_sha256`. Both are made each night from the board just kept,
by `implementation_report.py`, which reads two JSON files, runs no outside code, and refuses a board whose
`board_sha256` does not match its contents.

The text names the board run it comes from (its board.json sha256) and the commit the cases were taken at, so a reader
can check every line. It says what a pass does not show, and a failing row, or one that did not run, stays in it. If the
report cannot be made one night, the board is still kept and the nightly run ends red.

To make it yourself from any board.json:

    python3 tools/tsunagi/implementation_report.py --board ops/tsunagi/board.json \
        --implementations tools/tsunagi/implementations.json --out /tmp/report

## Run the board's referee in your own CI

Both ways below score your implementation with the board's own code (`run_board.py` on one row: your checkout), at a
commit of this repository you pin, so a pass in your CI is the same kind of fact as a cell of the board.

**The reusable workflow.** In your repository, pinned to a full commit sha of this repository:

    jobs:
      tsunagi:
        uses: ogasurfproject-jpg/horizon-shield/.github/workflows/tsunagi-conformance.yml@<full commit sha>
        with:
          corpus: erc8404-rvr-canonical-json-v0
          command: python3 conformance/reader.py {in} {out}

Inputs: `corpus`, `command` (with `{in}` and `{out}` where the files go, and `{board}` for this repository's
`tools/tsunagi` at the pinned commit when you use one of its adapters; split like a shell and run without one),
`working-directory`, `setup` (a command run first in the same directory, for example `pip install -e .`),
`sparse-checkout` (paths of your repository to check out), `python-version`, `node-version`, `dotnet-version`,
`go-version`, `uv-version`, and for the two kinds below `readings`, `upstream`, `mode` and `records`. Outputs: `passed`,
`reproduced`, `of`, `board-sha256`. The job checks out your repository at the commit under test and, from this one,
only the board's tools and corpora (about 2 MB) at the commit of the workflow you pinned. Its token is read only and it
reads no secret. The result is in the job summary; the job fails unless every case reproduces and your command exits 0.

**Any CI, any runtime.** Check out this repository at a pinned commit and run:

    python3 tools/tsunagi/ci_run.py list
    python3 tools/tsunagi/ci_run.py --corpus <corpus> --command "<your command with {in} and {out}>" --impl-dir <your checkout>

`list` names the corpora a single row can be scored on: the NENRIN corpora, ERC-8404's `rvr-canonical-json-v0`, the three
A2A Task Evidence corpora, the
a2a-approval-v2 vectors, YORIAI's vectors, the x402 delivered-resource receipt, the CLL signed checkpoint groups, the A2A Agent Card signature groups and
the VATE and NENRIN S3 crosswalk. To be on the board every night, and in IMPLEMENTATIONS.md, add your row (below).

**A2A Agent Card signatures** (`a2a-card-sign-v01/s0-control`, `.../s3-unknown-fields`, `.../s3-unknown-isolated`, `.../s4-dual-name`): your command
reads the group's cards from `{vectors}` and the test key from `{key}` (this repository's pinned copies) and prints one
JSON report on standard output; it takes no `{in}` or `{out}`. Name the readings your code follows with `--readings`
(`readings:` in the workflow) for the two s3 groups and s4; s0 and a group named with its reading take theirs by themselves. A verifier
that reads its own frozen copy of a group names it with `--upstream`, and the board checks that copy byte for byte. The
official A2A SDKs' rows on the board are each one such call, and each SDK's own CI can make it on the commit under test
(`tsunagi-conformance-outside.yml` makes all three on a fixed commit of each SDK whenever the reusable workflow,
`ci_run.py` or these adapters change):

    Python  uv-version: "0.8.22"
            setup: uv sync -q --all-extras
            command: uv run -q python -I {board}/adapters/a2a_sdk_card.py {vectors} {key}
    Go      go-version: "1.26.x"
            setup: python3 -I -B {board}/adapters/a2a_go_card/build.py
            command: "{impl}/.tsunagi/a2a_go_card {vectors} {key}"
    .NET    dotnet-version: "10.0.x"
            setup: dotnet build {board}/adapters/a2a_dotnet_card/A2aDotnetCard.csproj -c Release
                   -o {impl}/.tsunagi/a2a_dotnet_card/out -p:ImplDir={impl} -p:TreatWarningsAsErrors=false -nologo -v q
            command: dotnet {impl}/.tsunagi/a2a_dotnet_card/out/A2aDotnetCard.dll {vectors} {key}

(The .NET setup is one line in the workflow file.)

**The VATE and NENRIN S3 crosswalk** (`vate-nenrin-s3-crosswalk-v0`): your command writes its comparison report to
`{out}`; give `--mode saved` or `--mode rerun` and `--records`, where your checkout keeps the NENRIN records it compared.
For both kinds, as on the board, the verdicts and findings are the result and your command's exit code is recorded,
not scored (for the crosswalk, as agreed in VATE #84). `{impl}` is your checkout's root, for a command that needs it.

## Join

Open one pull request that adds your row to `implementations.json`: your public `https` repository, its licence,
the command, the corpus. The pull request runs your row at once (workflow `tsunagi-preview`, read-only token, no
secrets) and shows the result in the job summary. After merge your row is on the next night's board, at your own
commit, in your own repository. To list yourself under tonight's fresh bundles, add an entry under `differential`.

Your badge, for your own README:

    ![TSUNAGI](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/ops/tsunagi/badges/<your-id>.json)

To change your command, rename your row or leave the board, open an issue or a pull request; it is done the same
day. The board runs your default branch head, unless your row sets `"pin"` to a full 40-hex commit sha agreed with you: then it runs exactly that commit, a pin that cannot be fetched is reported as not run (never replaced by the head), and the commit cell is marked pinned. Moving a pin is a separate change you approve. Each run row may also set `"mode"`: `rerun` (the default, the board runs your checker) or `saved` (the board compares reports you saved); board.json records which one each cell did. The board never runs outside code with a write token or a secret. Since 2026-12-08 every row runs in a job of its own, at the commit that night's plan resolved, and the board is scored in a job where no implementation's code runs, from the record your row's own job made (`run_board.py --record` and `--replay`, `tape_gate.py`): no other row's code can change your row's numbers, and if your job leaves no record that matches its own log, your row reads not run, with the reason.

If your CI already runs the board's referee through the reusable workflow, your row may also name `own_ci`: a list of
`{corpus, workflow, board_commit, run, result, named}` (the URL of your workflow file, the full sha of this repository
it pins, one passing run and what it reproduced, the day you named it). BOARD.md links them under "In the authors' own
CI". The board never runs them, and they change no cell.
