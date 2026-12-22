# TASUKI DAY: one closed UTC day, across the layers, in one record (tasuki-day v0)

Section 0 says what a record does not establish; read it before relying on any step below.

## Check one day yourself (five steps)

Each step is one command you can type now. Under each, what it tells you when it does not match. The first record is
of 2026-12-21 and is made at 2026-12-22 00:30 UTC or later; example values for it are added here after it exists.

1. Fetch the record, its proof and its Sigstore bundle.

   ```
   D=2026-12-21
   B=https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/refs/heads/records/tasuki/tasuki-day
   curl -fsS -O "$B/$D.json" -O "$B/$D.json.ots" -O "$B/$D.json.sigstore.json"
   ```

   If not: a 404 on `$D.json` means no record was made for that day (a missed run, a day before 2026-12-21, or a day for which no endpoint answered on any of its three tries). A 404 on
   the `.ots` or the `.sigstore.json` alone means that anchor failed that day; the record says so in the next day's
   `anchors.prev_day_rekor.why`.

2. Take the sha256 of the record and compare it with what the next day's record holds.

   ```
   shasum -a 256 "$D.json"
   N=$(python3 -c 'import datetime,sys; print(datetime.date.fromisoformat(sys.argv[1]) + datetime.timedelta(days=1))' "$D")
   curl -fsS "$B/$N.json" | python3 -c 'import json,sys; print(json.load(sys.stdin)["prev_day"]["sha256"])'
   ```

   If not: the two values differ when the record you hold is not the one the next run read, so one of them was changed
   after the next day was read. No next record yet is a day still at the head of the chain.

3. Check the OpenTimestamps proof (`pip install opentimestamps-client`).

   ```
   ots verify -f "$D.json" "$D.json.ots"
   ```

   If not: "File does not match original" means the proof is over other bytes. "Pending confirmation" means Bitcoin has
   not confirmed it yet: wait for `$D.json.ots.upgraded` (a day or so) and check that one.

4. Check the Sigstore attestation in the public Rekor log, and that it was made by the run that made the record.

   ```
   gh attestation verify "$D.json" -R ogasurfproject-jpg/horizon-shield \
     --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/tasuki-day.yml --source-ref refs/heads/main \
     --deny-self-hosted-runners
   python3 tasuki_day_verify.py . --day "$D" --rekor
   ```

   Without gh, the second command alone reads the entry from the public Rekor API
   (`https://rekor.sigstore.dev/api/v1/log/entries?logIndex=<n>`, one GET) and compares it with the bundle; it does not
   check signatures. If not: "certificate: runInvocationURI" means the attestation is from another run than the one named
   in the record's `read_by`; "does not list <day>.json" means it is over other bytes; "not the entry in the bundle"
   means the public log holds something else at that index. gh's flags bind the workflow, the branch and the runner,
   not the run; the run is bound by the second command.

5. Check the whole chain at once.

   ```
   git clone -q --depth 1 --branch records/tasuki --single-branch https://github.com/ogasurfproject-jpg/horizon-shield.git tasuki-records
   python3 tasuki_day_verify.py tasuki-records/tasuki-day --rekor
   ```

   If not: each day is `holds`, `not_yet` (a proof not yet made or confirmed, an anchor that failed, or a gap before it)
   or `missing` (bytes that do not match their chain, their proof or their run), and `why` names the check.

`tasuki_day_verify.py` is `workers/hs-ledger/nenrin/tasuki-day-v0/tasuki_day_verify.py` on main, standard library only:
`curl -fsSO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/tasuki-day-v0/tasuki_day_verify.py`.

## 0. What this does not establish

Read this first. A tasuki-day record:

- does not show that any answer in it is true. Every endpoint it reads (the gateway, the SEKI door, the FURUI runners,
  the NENRIN ledger) is run by the operator. The record keeps what each one answered when it was read.
- does not show that the reader was independent of the operator in what it was told. The GitHub Actions runner that
  makes the record keeps the answers it got at `read_at` and checks nothing behind them. What it adds is that the
  operator's own servers do not write the record, and that the record is fixed in public bytes the same day.
- does not show that the day happened as the answers say. A layer can answer what it wants for a day until its own head
  is anchored. The record fixes only what was served at `read_at`.
- does not show more than existence by a time. The OpenTimestamps proof shows the record's bytes existed by the time of
  its Bitcoin block, and the Sigstore entry in the public Rekor log shows that the workflow run named in its certificate
  signed those bytes by the entry's integrated time. Neither says anything of their being correct or complete.
- does not mean, by a null field or a missing day, that nothing happened. A null field means the endpoint did not
  answer as expected when read, and `why` says how. A missing day means no record was made for it.

Every record carries these five points, in short sentences, as `does_not_establish`.

## 1. What it is

tasuki-walk v0 (`workers/hs-ledger/nenrin/tasuki-v0/TASUKI.md`) walks one paid call link by link. A tasuki-day record
is the other direction: once a UTC day has closed, it reads the public head of each layer for that day and closes them
into one canonical JSON record, which names the record of the day before by its sha256, is stamped with OpenTimestamps
and is attested with Sigstore (an entry in the public Rekor log). Two clocks outside the operator, Bitcoin and Rekor,
then date each record, and no person has to act each day.

What this adds over one layer anchoring its own head: the heads of several layers for one day are bound in one record,
the record is made and kept outside the operator's servers, and the daily records form one chain. A past day of that
chain cannot be made later, because its proof would carry a later Bitcoin block and a later Rekor entry.

## 2. Where

- Spec and tools on main: `workers/hs-ledger/nenrin/tasuki-day-v0/` (this file, `tasuki_day.py`, `tasuki_day_verify.py`,
  `tasuki_day_test.py`). Workflow: `.github/workflows/tasuki-day.yml`.
- Records on the branch `records/tasuki`, directory `tasuki-day/`: `<day>.json`, `<day>.json.ots`, once Bitcoin has
  confirmed it `<day>.json.ots.upgraded`, and the Sigstore bundle `<day>.json.sigstore.json`. The branch is not main, so the daily push does not run the main CI or the
  Pages build. A push with the workflow token starts no other workflow.
- The first day of the series is 2026-12-21 (UTC). Its record is made at 2026-12-22 00:30 UTC or later.

## 3. Reading

GET only, no redirects followed, JSON accepted, at most 8 MiB an answer, 30 s a request, to these hosts only:
`hs-gateway.oga-surf-project.workers.dev`, `furui.horizonshield.dev`, `ledger.horizonshield.dev`, and
`raw.githubusercontent.com` under `/ogasurfproject-jpg/horizon-shield/main/` only (for `rekor-heads/rekor-heads.jsonl`),
over https.
A request without an answer, or with a 5xx answer, is tried once more after 10 s. Every try is kept in `reads` with its
URL, HTTP status, byte length and the sha256 of the answer's bytes.

| Layer | GET | Kept |
|---|---|---|
| `gateway` | `/seki/log` | `schema`, `effective_from`, `started_at`, `code.files` as `code_files`, `code.deploy.version_id` and `version_timestamp` |
| `gateway` | `/seki/log/head?store=<s>&day=<day>` for each store `/seki/log` lists | per store: `closed`, `records`, `head`, `declaration_sha256`, `coverage`, `first_at`, `last_at` |
| `door` | `/seki` (on the gateway host) | `build`: `schema`, `door_commit`, `config_sha256`, `horizon_shield_commit`, `test_build`, `evaluator_sha256`; `check_call`, `canary_call`, `canary_call_runner2`: the object of that name or of `<name>_prev` whose `day` is the record's day, as served (it carries `chain_view_retry`), else null with `calls_why` |
| `runner-1` | `furui.horizonshield.dev/health` | `runner`, `rules_sha256`, `build`: `schema`, `worker`, `bundle`, `bundle_sha256`, `commit`, `esbuild`, `config_sha256` |
| `runner-2` | `furui.horizonshield.dev/furui2/health` | as runner-1 |
| `ledger` | `ledger.horizonshield.dev/ledger/head` | `n`, `head`, `entry_sha256` (the end marker's hash, the one to hold) |

Each layer has `read` (true when its fields were read) and `why` (null, or a sentence). A store whose day had no line
has `read` true, `records` 0, `head` null and `why` "no line for this day (records 0, head null)".

The runner and ledger layers are read at `read_at`, not at the end of the day: they say what was served then.

## 4. The record

One JSON object, schema `nenrin-tasuki-day-v0`, with exactly these keys:

- `schema`, `utc_day` (`YYYY-MM-DD`), `range` (`from` the day at 00:00:00Z, `until` the next day at 00:00:00Z);
- `read_at` (`YYYY-MM-DDTHH:MM:SSZ`, at or after `range.until`);
- `read_by`: `repository`, `run_id`, `run_attempt`, `event`, `commit`, `workflow_sha`, `workflow_ref` from the
  runner's environment (GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_EVENT_NAME, GITHUB_SHA,
  GITHUB_WORKFLOW_SHA, GITHUB_WORKFLOW_REF), or null. The Sigstore certificate of the day must name the same run;
- `prev_day`: `{utc_day, sha256, why}`. For the first day of the series all three are null but `why`, "the first day of
  the series". Otherwise `utc_day` is the day before and `sha256` is the sha256 of that day's record file, or null with
  why "the record of the day before is not in the series";
- `anchors`: `prev_day_rekor` `{utc_day, log_index, integrated_time, why}`, the Rekor entry of the day before's bundle
  (null with why when the day before has no bundle: its attestation failed, it was not made, or it is the first day),
  so the chain names both clocks; and `manual_rekor_last` `{url, day, rekor_log_index, integrated_time, why}`, the last
  line of `rekor-heads/rekor-heads.jsonl` on main (a daily Rekor entry of the ledger head that was made by hand and
  stopped; its last day is shown so the gap is not hidden);
- `layers`: `gateway`, `door`, `runner-1`, `runner-2`, `ledger` (section 3);
- `reads` (section 3); `does_not_establish` (section 0).

The file `<day>.json` is the canonical text of the record plus one newline (`\n`). Canonical text:
`json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=True)`, the same canon as the NENRIN ledger. The
record's sha256 is the sha256 of the whole file, newline included. That is the value the next day's `prev_day.sha256`
holds and the digest the `.ots` proof is over.

## 5. Making

`tasuki_day.py --day <day> --out <dir> --first-day 2026-12-21 [--final]`. Exit 0 made; 4 the day is already in the
series (nothing written: a day is never made twice); 5 the day is before the first day; 6 no endpoint answered 200
(nothing written, so a later run can make the day); 7 a layer was not read and this is not the last try (nothing
written, so a later run can read every layer); 8 made on the last try (`--final`) with a layer not read, that layer
null with its why; 2 usage, or the day is not closed yet.

The workflow runs at 00:30 UTC and makes, oldest first, the closed days of the last three that are not yet in the series.
Each day is tried by the runs of the three days after it, and the oldest of the three is its last try. Before the last
try a day with a layer not read is not made and the run stays green with a warning; on the last try it is made with that
layer null and its why, and the run is red. Since 2026-12-22; the record's form is unchanged.
GitHub's schedule can be late; a late record says so by its `read_at`, and its door calls may then be null. It stamps
every record that has no `.ots`, and for each `.ots` without an `.ots.upgraded` it upgrades a copy; the copy is kept as
`<day>.json.ots.upgraded` only when it holds a Bitcoin attestation. The stamped `.ots` is never rewritten. It then
verifies the whole series and pushes only when the series verifies.

Between making and stamping, it attests the records it made in that run with GitHub's attest action (pinned by commit,
`actions/attest@1e69f48a`, v4.2.2): one SLSA provenance statement whose subjects are the new `<day>.json` files with
their sha256, signed with a short-lived Sigstore certificate that names the repository, the workflow file and ref, the
commit, the run and its attempt, the event and the runner, and entered in the public Rekor log. The bundle is kept as
`<day>.json.sigstore.json`. When the attestation fails, the record is still pushed, without a bundle, and the next
day's `anchors.prev_day_rekor` is null with why. The workflow's permissions are `contents: write`, `id-token: write` and
`attestations: write`; no key or secret of the operator is used.

## 6. Checking, from the public bytes only

The steps at the top of this file. `tasuki_day_verify.py` fetches nothing unless `--rekor` is given (then one GET to
the public Rekor API per bundle). For each day it answers, in the words of tasuki-walk v0:

- missing: the file is not the canonical text of itself plus one newline, its name is not its `utc_day`, a key or a
  form is not as section 4 gives, `prev_day.sha256` is not the sha256 of the day before while that file is there, a
  record calls itself the first while the day before is there, a read went to a host not in section 3, or an `.ots` or
  `.ots.upgraded` file is not an OpenTimestamps sha256 proof over the record's sha256, or the Sigstore bundle is not
  this record's: its statement does not list `<day>.json` with the record's sha256, its certificate does not name the
  run and attempt, the workflow file and ref, the commit, a GitHub-hosted runner and the event in `read_by`, its Rekor
  entry does not hash the statement or carries another certificate, it was entered before `read_at`, `--rekor` finds
  another entry at its index, or the next day's `anchors.prev_day_rekor` is not its entry;
- not_yet: none missing, and the day has no OpenTimestamps proof or no Sigstore bundle, or the day before is not there
  to compare (a gap);
- holds: otherwise.

Exit 0 every day holds; 3 none missing and some not_yet; 1 some missing; 2 usage or a Rekor GET failed. The Bitcoin
attestation inside the proof is checked by `ots verify`, and the signatures of the bundle (DSSE, the certificate chain,
Rekor's signed entry timestamp) by `gh attestation verify`, not by this tool. This tool binds the bundle to the run,
which gh's flags do not.

To compare a layer's own anchor with a record: the ledger's `entry_sha256` of a day can be compared with the head a
stamped ledger batch carries, and the gateway's per store `head` with the coverage log's own lines
(`GET /seki/log/lines`). This record does not replace those; it holds what each answered on the day.

## 7. Names shared with tasuki-walk v0

- `holds`, `missing`, `not_yet` mean what they mean in tasuki-walk v0, applied to a day record instead of a link.
- `does_not_establish` is a list of sentences, as in the walk's output.
- sha256 values are 64 lowercase hex. A record is keyed by the sha256 of its bytes, as a witness row is keyed by the
  sha256 of its `record_canonical` bytes.
- The canon is the ledger's canon (section 4). A later version that puts a tasuki-day record on the NENRIN ledger can
  then give its `claim_sha256` as the sha256 of these same bytes.

## 8. Not in v0

- The record does not read the coverage log's lines, only the heads. Reading and chaining the lines is the coverage
  log's own check.
- No signature of the operator or of a witness. The only signature is the Sigstore one of the Actions run. A later
  version can add witnesses that sign the record's sha256.
- The heads are not put on the NENRIN ledger by this workflow; that is a step the operator takes, and it is not
  automated here.
