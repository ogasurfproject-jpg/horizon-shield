# Log witness: where the log stood, hour by hour

hs-gateway writes every request that reaches its guarded stores into a log (`hs-coverage-log-v1`, `GET /seki/log`). Each
line names the line before it by SHA-256, and the head of a closed UTC day goes on the public ledger the day after. The log
says itself what that leaves open:

> the log's owner keeps this storage and can rewrite a day until its head is closed and put on the public ledger

Up to thirty-one hours lie between a call and that moment. This directory brings it down to about one.

Every hour a runner of GitHub reads the logs of the open day and of the day before (`.github/workflows/log-witness.yml`).
GitHub starts its own hourly schedules only a few times a day, so `workers/hs-cron-dispatch` starts this one at :53 (since
2026-12-30), and the schedule stays as the late fallback.
When a log has a new line, or a day has closed, it writes one file on the branch `records/log-witness`: for each log the
number and the SHA-256 of its last line. The run signs that file with its own identity, and the signature stands in the
public Rekor log within a minute. Every later reading looks for the same lines again.

| If the owner of the log | then |
| --- | --- |
| changes a line that was read, takes a call out, or puts one in before it | the line of that number has another SHA-256: `REWRITTEN` |
| adds a line later under an earlier time | the line says that it was written before a reading that did not see it |
| adds a line after the day was closed | the day has more lines than when it was closed |
| stops serving a log that was read | the reading says so |
| takes a kept file out of the series | the next file no longer names the file before it, and the entry in Rekor stays |

The run then turns red once, and the file it writes keeps the lines as they were served at that moment.

## Check it yourself

```
git clone --single-branch --branch records/log-witness https://github.com/ogasurfproject-jpg/horizon-shield log-witness-records
git clone --depth 1 https://github.com/ogasurfproject-jpg/horizon-shield
pip install cryptography
python3 horizon-shield/workers/hs-ledger/nenrin/log-witness-v0/log_witness.py check log-witness-records/log-witness
```

`check` reads the chain of the kept files and what each signature names (these bytes, this workflow on `main`, a runner of
GitHub, the time in Rekor), then asks the gateway for the logs as they are now and looks for every line the files name. The
certificate chain of a signature is checked by GitHub's program:

```
gh attestation verify <file> -R ogasurfproject-jpg/horizon-shield --bundle <file>.sigstore.json \
  --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/log-witness.yml --source-ref refs/heads/main \
  --deny-self-hosted-runners
```

`python3 log_witness.py --selftest` needs no network: it takes the log of a recorded day, changes it in each of the ways
above, writes the chain again so that it holds, and the reading has to notice.

## What it does not show

- **A call that was never written.** The log cannot say what it does not hold. Only the caller has evidence of that.
- **A change made before the first reading.** That is about an hour, and longer when GitHub starts the run late. GitHub's list
  of the runs shows when each one started.
- **That a line is true.** The readings hold the gateway to one history. What the lines say is held against the agent's own
  account and the door's signed records in `../seki-heartbeat/accounts.py`.
- **That we did not switch it off.** The workflow is ours, and so is the Worker that starts it on time. An hour without a reading can be seen in GitHub's list of the
  runs, and `read` looks at every day that it has not seen closed, however long the gap was.
- **The end of the series.** When the newest files are taken away, nothing in the files that are left says so. Each run prints the
  name and the SHA-256 of the file it wrote in GitHub's log of the run, which we cannot edit.

## The file

Canonical JSON (keys sorted, no spaces) and one newline, `log-witness/<UTC day>/<HHMMSS>.json`:

| member | |
| --- | --- |
| `schema` | `hs-log-witness-v0` |
| `read_at` | the runner's clock before it asked for the first line |
| `gateway` | where it asked |
| `previous_sha256` | the SHA-256 of the file before this one, `null` in the first |
| `logs` | for each store and day: `closed`, `n` (how many lines), `record_sha256` (the last line, `null` when there is none) |
| `run` | the run of GitHub Actions, and the commit of the code |
| `differs`, `served` | only when something is wrong: what, and the lines as they were served |
