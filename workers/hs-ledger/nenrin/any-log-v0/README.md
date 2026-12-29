# Any log: let somebody outside hold it to what it was

A company that runs AI agents keeps a log of what they did. When a customer, an auditor or a regulator asks whether that log
was changed afterwards, the answer comes from the company that keeps it. This directory lets it come from somebody else, and
the somebody else never sees the log.

`any_log.py` is one file, Python 3.9 or later, nothing to install. It works for every log that has one record a line in files
that only grow: the actions of an agent, an export of an audit log, the records of a gateway.

```
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/any-log-v0/any_log.py
```

## Three roles

**The owner** runs this as often as the log should be held, for example every hour:

```
python3 any_log.py head --state .any-log --origin example.com/agent-actions  actions-2026-12.jsonl
```

It reads the new lines and adds one line to `.any-log/heads.jsonl`: how many lines there are, one hash over all of them, and a
proof that the lines of the head before are still the beginning of the log. Put that file where the witness can read it. It
holds counts, times and hashes. `.any-log/salt` stays with the owner; without it nobody can try guesses against the hashes.

**The witness** is anybody the reader of the log trusts more than its owner: the customer, the auditor, a third party, or
several of them.

```
python3 any_log.py witness --kept kept  https://example.com/heads.jsonl
```

It checks each new head against the last one it kept. A log that was changed, cut or begun again has no proof to give, and
the witness says so. In a repository on GitHub, the workflow below also gets every kept file a signature with a public time.

**The auditor**, on the owner's machine, with the log and the witness's files:

```
python3 any_log.py audit --state .any-log --kept kept  actions-2026-12.jsonl
a line between 41208 and 41390 is not what it was when the witness read the log at 2026-12-29T14:37:04Z (00000093.json)
```

## Show one record and nothing else

```
python3 any_log.py show --state .any-log --line 41300  actions-2026-12.jsonl > shown.json
python3 any_log.py check-line --kept kept shown.json          # whoever got shown.json
line 41300 of example.com/agent-actions, as the log stood when the witness read it at 2026-12-29T15:37:09Z
```

`shown.json` holds the one record, its key and a few hashes. It says nothing about any other record.

## The witness on GitHub

```yaml
name: any-log witness
on:
  schedule: [{ cron: "37 * * * *" }]
  workflow_dispatch:
permissions: { contents: write, id-token: write, attestations: write }
concurrency: { group: any-log-witness }
jobs:
  read:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - id: read
        run: |
          set +e
          python3 any_log.py witness --kept kept "https://example.com/heads.jsonl" | tee out.txt; rc=${PIPESTATUS[0]}
          echo "file=$(sed -n 's/^written=//p' out.txt)" >> "$GITHUB_OUTPUT"; echo "rc=$rc" >> "$GITHUB_OUTPUT"; rm out.txt
      - if: steps.read.outputs.file != ''
        uses: actions/attest@v4
        with: { subject-path: "kept/${{ steps.read.outputs.file }}" }
      - if: steps.read.outputs.file != ''
        run: |
          git config user.name "any-log witness"; git config user.email "witness@users.noreply.github.com"
          git add kept && git commit -m "kept/${{ steps.read.outputs.file }}" && git push
      - if: steps.read.outputs.rc != '0'
        run: exit 1
```

## What it does not show

- **That a record is true.** It shows that the record was there, in these bytes, when the witness read the log.
- **A record that was never written.** Only whoever the record is about can have evidence of that.
- **A change made before the first head that holds the line.** An hour, when both run every hour.
- **That the owner's `at` is right.** The time to go by is the witness's `read_at`, and better the time in the signature.
- How many records a log has can be read from the heads. When that is a secret, let one line of the log stand for a day.

## How it is made

The tree is the Merkle tree of Certificate Transparency (RFC 6962 and RFC 9162), and the test makes the roots that CT's own code
has been tested with. Nothing about that idea is ours: browsers have relied on it since 2013, and public witnesses of such logs
exist (C2SP `tlog-witness`). What is added is small. An entry is HMAC-SHA256 of the line under a key made from the salt and the
line's number, so the hashes give nothing away and one record can be shown alone. And the three roles are one file.

The complete nodes are kept on disk in `.any-log/tree`, so a head or a proof reads a few dozen nodes however long the log is. A
run that is broken off is taken up by the next one.

`any_log_test.py` needs no network. It compares every root and every proof up to 70 lines with the definition in the RFC, changes
the log in each way its owner could, with the heads kept as they were and with the heads made again, and breaks a run off at
each of its writes.
