# TASUKI: the walk of one paid call, link by link (tasuki-walk v0)

Status: a description of what `nenrin-verify tasuki` (workers/hs-ledger/nenrin/sdk-python/src/nenrin_verify/tasuki.py)
does today. It adds no behaviour. Where this text and that code differ, the code is what runs; the difference is a fault
of this text, to be written here. Vectors: vectors/tasuki-walk-v1.json.

## 1. What it is

One paid call of the SEKI door leaves records in several places, each kept by another party or process: the admission
record at the ledger, the FURUI check in a runner's day, the day record and its ledger batch, the execution at the
agreement intake, the store's day file, the final settlement, the ledger batches and their OpenTimestamps proofs, and
witness answers. The walk starts from one admission record and asks, for each handoff (a link), one thing: does the later
record name the earlier one by its digest, and do the digests recompute.

Each link ends in one of three states:

- holds: the later record names the earlier one and every digest asked recomputes;
- missing: a named field is absent, a digest does not match, a signature does not verify, or a record that must be served
  is not;
- not_yet: the walk is early: a day not closed, a batch not made, a proof not confirmed, a settlement not final, a view
  chunk not written, a witness answer not given.

A link that cannot be walked because an earlier link does not hold takes that earlier link's state and names it in
`follows`; only links with `follows` null are causes.

Everything the walk reads is a record of this project or of its relying party; what is outside is Bitcoin (through
OpenTimestamps proofs and, for the settlement, block headers), the witnesses' signatures and the relying party's key.

## 2. Input and output

Input: `record_sha256`, 64 lowercase hex characters, the sha256 of the admission record's bytes (the key under which the
ledger serves it); and the instant of the walk, `now` (UTC, to the second; by default the clock).

Output: a JSON object, schema `nenrin-tasuki-walk-v0`:

- `record_sha256`, `walked_at` (now as `YYYY-MM-DDTHH:MM:SSZ`);
- `links`: the eleven links in this order, each `{link, state, why, digests, follows}`:
  `adm->check`, `check->day`, `day->entry`, `adm->entry`, `adm->exec`, `exec->result`, `exec->entry`, `exec->settle`,
  `settle->recompute`, `entry->ots`, `day->witness`;
- `verdict`: missing if any link is missing, else not_yet if any is not_yet, else holds;
- `causes`: the names of the links whose state is not holds and whose `follows` is null, in link order;
- `facts`: what was read of the admission (below);
- `does_not_establish`: the five sentences of section 9.

`why` is a sentence for a person and `digests` the digests the link compared; neither is part of the comparison of two
implementations (section 10).

Exit codes of the command: 0 every link holds; 3 none missing and some not_yet; 1 a link is missing; 2 usage or network
error.

## 3. Reading

Network: GET only, no redirects, JSON accepted, at most 8 MiB an answer, to these hosts only: ledger.horizonshield.dev
(LEDGER), furui.horizonshield.dev (FURUI), agreement.horizonshield.dev (AGREEMENT), raw.githubusercontent.com under
`https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/` only (RAW), and the host of the relying
party's key_url once it is known (section 4). Every URL is asked at most once in one walk; a second use reads the first
answer. A JSON answer is read with the reader of the furui-day check (furui_day parse_json: valid UTF-8, no NaN or
Infinity; of two equal keys the last one wins, as JSON.parse does); an answer that is not such JSON reads as no object.
Except for the ledger's admission answer (read whatever its status: its bytes must hash to record_sha256) and the 404 of a
runner's leaf 0 (its `error`, section 5), a field is read only from a 200 answer; a field of an answer with another status
is absent. A network failure (no answer at all, a host not allowed) ends the walk with exit 2; an HTTP
status is an answer.

Paths used below: RUNS = RAW + `workers/hs-ledger/nenrin/seki-heartbeat/runs/`, CHUNKS = RAW +
`workers/hs-ledger/nenrin/seki-heartbeat/view-chunks/`.

Constants: a runner day D closes at 00:47 UTC of D+1 (DAY_CLOSE). The ledger's daily batches of a day are made by 01:05
UTC of the next day (BATCH_DONE). View chunks hold 1000 headers each, from the contract's lower bound (CHUNK). At most 256
leaves of one runner day are read (LEAF_SCAN). At most 200 ledger entries are read back from the head (ENTRY_SCAN). The
store's responsible day of a call is the UTC day of its instant less 6 hours (DAY_SHIFT).

The ledger's entries (used by `exec->entry` and `day->witness`): GET LEDGER `/ledger/head`; its `n` (an integer >= 1) is the
head (otherwise a network error). Entries are read from the head downward, GET LEDGER `/ledger/<i>?format=json`, each an
object with `created_at` in the ISO form (otherwise a network error); the ISO form here and below is
`YYYY-MM-DDTHH:MM:SS` with an optional fraction of 1 to 6 digits and `Z`, read to the second (the fraction dropped); its `record_canonical`, when a string that parses as
a JSON object, is the entry's batch. Reading for "since t" goes on while the lowest entry read was created at or after t,
and stops after 200 entries (the list is then incomplete). The entries read are kept for the rest of the walk.

## 4. The admission

GET LEDGER `/admission/<record_sha256>`. Its `record_canonical` must be a string whose sha256 (UTF-8) is record_sha256;
otherwise `adm->check`, `adm->entry` and `adm->exec` are missing ("the ledger does not serve the admission as bytes that
hash to it"), and every other link follows: `check->day`, `day->entry`, `day->witness` follow `adm->check`;
`exec->result`, `exec->entry`, `exec->settle`, `settle->recompute` follow `adm->exec`; `entry->ots` follows `adm->entry`.
The walk ends.

The record is read with the admission verifier's strict reader (admission_verify_v0 read_record: duplicate keys and
nesting past its limit refused). If it is not a JSON object, or the ledger's answer has no `submitted_at` in the ISO form,
the same three links are missing with that reason and the walk ends as above. `t` is `submitted_at` to the second.

The admission_sha256 is the verifier's admission_sha256 of the record (the sha256 of the bytes the relying party signs;
not record_sha256).

Refusal: with rp = the record's `relying_party` (an object, else empty), dom = rp.domain, ku = rp.key_url:
- the host of ku must equal dom lowercased; otherwise refused = "admission_refused: signer_not_on_own_domain". The host
  is read as the admission verifier reads it (admission_verify_v0 _host): ku must begin `https://`, then the host of the
  characters A-Z a-z 0-9 . - only, then an optional `:` and ASCII digits, then `/`; the host is lowercased. Any other ku
  has no host;
- else the host is allowed and ku is read; the answer must be 200 and an object whose `public_key_ed25519_b64` is a
  string; otherwise refused = "admission_refused: the key_url answered http <s> without public_key_ed25519_b64";
- else the verifier's verify_admission(record, key) runs; `facts.admission` = {verdict, refusals, key_url}; a verdict
  other than accepted gives refused = "admission_refused: " + refusals joined by commas.

`facts`: record_sha256, admission_sha256, submitted_at (t), decision, rules_version (rules.version), ledger_admission_sha256
(the ledger answer's report.admission_sha256), admission (above, or null when the key was not read).

The links are then walked in this order: the FURUI links, `adm->entry`, the execution links, `exec->entry`, the
settlement links, `entry->ots`, `day->witness`.

## 5. The FURUI links: adm->check, check->day, day->entry

If refused: `adm->check` is missing with the refusal; `check->day` and `day->entry` follow it.

The checks the admission names:
- with `content` not an object: missing, "no_content_block (rules.version …)";
- rules.version "0.5" with `content.checks` a list: each entry with `why` "ok" is a check; its `key_id` must be
  `runner-<d>`, d one ASCII digit, with a runner the furui-day check knows (1 or 2; so `runner-01` is not runner 1) and
  its `check_sha256` 64 lowercase hex, else missing ("a
  check of <key_id> that no runner day can hold"); no such entry: missing, "no check of checks[] read as an answer";
- otherwise `content.check_sha256` (64 lowercase hex) is one check of runner 1; else missing, "no content.check_sha256".

The days looked at are the UTC day of t and the UTC day of t less 10 minutes (one or two days, ascending). For each check
and each day: if now is before the day's close, the day is waited for. Otherwise the runner's leaves are read: GET FURUI
`<runner path><day>/leaf/0` (runner 1 `/furui/day/`, runner 2 `/furui2/day/`):
- 404 with `error` "day_open": GET `<day>/status`; when it answers 200 with `day` that day and `status.state` "empty" the
  day is read with no leaves; otherwise the day is waited for;
- not 200, or no integer `n` >= 1: the day is missing for that check ("leaf_http_<s>" or "leaf_without_n");
- else leaves 0 to min(n, 256) - 1 (leaf 0 already read); a leaf holds the check when its envelope has the closed shape of
  the furui-day check for that runner (envelope_problem none) and the sha256 of the musubi canonical form of its `check`
  is the check's check_sha256.

Per check: exactly one leaf over the days holding it gives that leaf; more than one: missing ("<k> leaves hold the check");
none, with a day waited for: not_yet; none otherwise: missing ("no leaf of … holds the check").

For the one leaf, the furui-day check runs on (day, leaf, runner) (the six steps envelope_shape, leaf_sha256, audit_path,
signature, runner_key, bitcoin_anchor of `nenrin-verify furui-day`, with its facts record_sha256, root, n, ledger_entry,
bitcoin_block, merkle_root):
- `adm->check` for this check: missing if envelope_shape or leaf_sha256 is not ok; else holds;
- `check->day`: missing if any of audit_path, signature, runner_key failed; else not_yet if any is not_yet; else holds, and
  the day (day, record_sha256, root, n) is found;
- `day->entry`: when ledger_entry is null: not_yet if bitcoin_anchor is not_yet, else missing; otherwise holds, and the
  entry (ledger_entry) goes to `entry->ots` with the state of bitcoin_anchor (ok holds, not_yet not_yet, else missing).

Each link's state is the worst over the checks (missing, then not_yet, then holds). If `adm->check` does not hold,
`check->day` and `day->entry` follow it; if `check->day` does not hold, `day->entry` follows it.

## 6. adm->entry

If refused: missing with the refusal. Else, from the ledger's admission answer: unless `status` is "anchored" and
`ledger_entry` an integer >= 1, not_yet ("the ledger says <status>"). Else the furui-day anchor reading of that entry for
the record (GET LEDGER `/ledger/<n>?format=json`: 200 and an object; `claim_sha256` = sha256 of its `record_canonical`;
the batch, schema `nenrin-agreement-batch-v1`, lists a record with `canonical_sha256` = record_sha256 and `record_schema`
"a2a-admission-v0"). If that batch part fails: missing. Else holds, and the entry goes to `entry->ots` with the anchor
part's state: confirmed (`ots_status` "confirmed", `bitcoin_block` an integer >= 1, a `block_time`), the proof read (GET
`/ledger/<n>/ots`, 200, parsed), its digest the entry's claim, a Bitcoin attestation at the entry's block: holds; not
confirmed: not_yet; any other: missing.

## 7. The execution links: adm->exec, exec->result, exec->entry

`adm->exec`:
- refused: missing with the refusal;
- decision not "admit": missing ("the admission is not an admit");
- the store's day file: for the days (t less 6 hours) and t (UTC days, ascending), GET RUNS `<day>/RUN.json`; the first
  whose `calls` (a list) has exactly one row with `record_sha256` = record_sha256 and no `scene` (absent, or a value
  that is false in Python: null, false, 0, "", [], {}) gives (day, RUN, call).
  None: not_yet when now is less than 24 hours after t, else missing;
- the call's `execution_sha256` must be 64 lowercase hex, else missing;
- GET AGREEMENT `/execution/<xs>`: 200 and bytes whose sha256 is xs, else missing;
- the execution (schema `a2a-execution-v0`) `admission_ref` must have exactly one entry with `admission_sha256` = the
  admission_sha256, else missing; that entry's `executed.nonce` must be the record's `action_ref.nonce`, else missing;
- otherwise holds.

`exec->result` follows `adm->exec` unless it holds; then holds if the execution's `nenrin_ref` is 64 lowercase hex and equals
the call's `report_sha256`, else missing. The report's bytes are not read.

`exec->entry` follows `adm->exec` unless it holds. The entries since t less 10 minutes are read (section 3). A batch lists
the execution when its schema is `nenrin-agreement-batch-v1` and a row has (`sha` = xs and `kind` "execution") or
(`canonical_sha256` = xs and `record_schema` "a2a-execution-v0"). Exactly one entry: its `claim_sha256` must be the sha256
of its `record_canonical` (else missing), then holds, and the entry goes to `entry->ots` with the OpenTimestamps reading of
section 8 (without the block time). More than one: missing. None: not_yet when now is before 01:05 UTC of the day after t's
UTC day; else missing (incomplete reading or none listed).

## 8. The settlement links: exec->settle, settle->recompute

Both follow (`exec->settle` follows `adm->exec`, `settle->recompute` follows `exec->settle`) unless `adm->exec` holds.

`exec->settle`, for the call's day d:
- GET RUNS `<d>/SETTLED.json`: 404, or 200 with an object whose `status` is other than "final": not_yet; not 200, not
  an object, or no 64 hex `settlement_sha256`: missing;
- GET RUNS `<d>/settlement.json`: 200 with sha256 = settlement_sha256, else missing;
- GET RUNS `<d>/execution_<service>.anchored.json` (service: the call's `service`); it and settlement.json must read with
  contract_v0 parse_strict as objects, else missing;
- the anchored execution without its `anchor` key, in contract_v0 canonical form, must hash to xs; the settlement's
  `authoritative_event_set` must list exactly once an entry `kind` "execution" whose `sha256` is the canonical sha256 of
  the whole anchored execution; its `admission_gate.admissions_read` must have an entry with `admission_sha256` = the
  admission_sha256, `decision` "admit" and `record_sha256` = that anchored sha256; any failing: missing; else holds.

`settle->recompute` follows `exec->settle` unless it holds. Then, with S = SETTLED.json:
- the version: the first word of S.settle must be `v1.<k>`, k 1 to 3 ASCII digits, and settle_v1_<k> a module this
  package carries; else missing;
- the contract: the store's contracts are known by contract_sha256 (for `hs-seki-demo`:
  d9599ee00f4aacbd7a8325c91a9123d3ac7d72ba0e9d9961082cfeee2569af44 at RAW
  `workers/hs-ledger/nenrin/musubi-v0/seki_demo_v2/contract.json`,
  e1fa47a049a94fd725efafa0a1d603e51a16158c58d2638d4c9052c1329109c8 at RAW
  `workers/hs-ledger/nenrin/musubi-v0/run0003/contract.json`); only the one the day file names (RUN `store`,
  `contract_sha256`) is read, and its contract_v0 contract_sha256 must be that value; else missing;
- the view: S.view.from must be the contract's lower_bound.height and S.view.to an integer >= it; else missing;
- the chunks: the starts lo, lo+1000, … up to view.to; the last chunk is read first (GET CHUNKS `<a>-<a+999>.json`); a 404
  of any chunk is not_yet ("a chunk is written when its 1000 headers are final"); a chunk that is not a 200 answer of an
  object whose `headers` is a list of 1000 is missing (a bare list of 1000 headers is missing); the headers (objects with
  an integer `height` <= view.to) of all chunks are the view;
- the anchored admissions: for every call of RUN without `scene`, GET RUNS `<d>/admission_<service>.anchored.json`, each
  read by parse_strict; any not served: missing;
- the recomputation: settle_v1_<k>(contract, [anchored execution], view, admissions, relying_keys {dom: key}) in
  contract_v0 canonical form must be byte for byte settlement.json: holds, else missing. When k is not 20, settle v1.20 is
  run too and whether it gives the same verdict, status and deviations is written beside (not part of the state).

## 9. entry->ots and day->witness

`entry->ots`: when any entries were found (by `day->entry`, `adm->entry`, `exec->entry`), the worst of their states;
otherwise it follows the first of `day->entry`, `adm->entry`, `exec->entry` that does not hold (else `adm->entry`). The
OpenTimestamps reading of an entry (for `exec->entry`): `ots_status` "confirmed" and `bitcoin_block` an integer >= 1, else
not_yet; GET `/ledger/<n>/ots` 200, else missing; the proof parses, else missing; its digest is the entry's claim_sha256,
else missing; it has a Bitcoin attestation at the entry's block, else missing; holds.

`day->witness` follows `check->day` unless it holds. For each day found (one per check whose `check->day` holds): the
witness records are gathered by the rows that name them, a row being an object whose `purpose` is
`furui-day-v0: <day>` and whose `sha` is 64 lowercase hex: the rows of GET LEDGER `/witness/pending` (`pending[]`, a 200
answer) and of the ledger entries since 00:00 UTC of D+1 whose batch schema is `nenrin-witness-batch-v1` (`records[]`).
Each sha is read once (GET LEDGER `/witness/<sha>`, a 200 object; with `status` "anchored" its `record` is the intake
record, otherwise the answer itself is); only an intake record with `signed` true and a `signed_domain` counts. In it:
`public_key_ed25519_b64` (the key the intake checked, 32 bytes), `record_canonical` (a JSON object, the witness record)
and `signature_ed25519_b64` (64 bytes). The witness record's `answer` must be a `witness-answer-v0` of kind `furui-day`;
when its `day_sha256` is another day record's it is counted beside and is neither good nor bad. Otherwise it is good when:
`answer.witness` and `answer.signature` are objects, `answer.signature.alg` is "ed25519", both key_id are
`ed25519:<first 16 hex of sha256 of the key>`, `answer.signature.sig` verifies over `witness-answer-v0\n` + the musubi
canonical form of the answer without `signature`, `signature_ed25519_b64` verifies over record_canonical, the witness
record's `commitment` (not the answer's) is day_sha256, and the answer's `root` and `n` are the day record's; any other
answer for this day record is bad. Per day: missing when one is bad, holds when one is good, else not_yet; the link is the
worst over the days.

The five sentences of `does_not_establish`:
1. A chain that holds shows that each handoff left a record that names the one before it; it does not show that any judgment in it was right.
2. The admission names a salted commitment to the content, not the content: the walk does not show which content the check read.
3. The report's bytes are named by their sha256 and are not read: the walk does not show what the report says.
4. not_yet is a wait for a time or a later record, not a finding either way.
5. The relying party's key is the one its key_url serves at the time of the walk.

## 10. Two implementations agree when

For each case of the vectors, with the case's answers and its now: the same verdict, exit code, causes, and for each link
in order the same state and the same `follows`. `why` and `digests` are not compared.

## 11. What the vectors cannot carry

A case is a closed world of answers. Not in vectors/tasuki-walk-v1.json: a walk whose settle->recompute holds or is missing
by the recomputation (it needs the store's view chunks, written later than the frozen world, and settle v1.x, which only
the Python package carries); the network error (exit 2) and the host allow-list; the clock (every case names now); a
witness answer (the frozen world has none for a furui day, and one cannot be made without a witness's key); a record that
differs from the two real ones (its sha256 is the key of every other answer, so a changed key_url, key_id or rules
version is a new record that no ledger answer of the frozen world serves).

## 12. Where this text was wrong (FROM_TEAM_791)

The first version of this text was used to write a second implementation (tasuki.mjs) without reading tasuki.py. Where
the text was silent or wrong, the second implementation read it otherwise; each place is now written above: the JSON
reader (last key wins, not refused), the 200 rule for fields, the ISO form, the host of key_url, the key_url's 200, the
runner digit, the status of an empty day, the falsy scene, SETTLED.json that is not an object, the settle version's
digits, the full contract sha256s, the shape of a view chunk, and the fields of a witness answer. Three of them are vectors now (1107-key-url-404,
1107-scene-null, 1106-last-chunk-a-bare-list).
