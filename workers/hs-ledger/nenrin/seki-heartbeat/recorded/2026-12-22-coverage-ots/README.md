# SEKI heartbeat, UTC day 2026-12-22, anchored: the agent, the gateway and the door, call by call

`../2026-12-22-coverage/` holds the first covered day with calls in it: the log the gateway keeps, and two cases made from
it. Two things were missing there. The anchor of the day's head was still pending. And the log was the only account of the
day: an operator who takes a line out before it closes a day can write the rest of the chain again, and the closed log
looks whole.

This directory adds both. It holds the files of that set byte for byte (only the README differs) and two more accounts of
the same eight calls: what the agent wrote down when it made them, and the records the door signed with its own key. The
ledger entries that list the door's records and name the head of the log are here too, each with its OpenTimestamps proof
and the block headers it needs.

## The day, three times

| Lines | The agent's call (`agent/`) | The gateway answered | The door's record (`door/`) | Clause |
| --- | --- | --- | --- | --- |
| 2 to 4 | `line_02_report.json` | 200 | `line_03_report_admit.json` | `grant.authorized_actions[0]` |
| 5 to 7 | `line_05_audit.json` | 403 | `line_06_audit_refuse.json` | `grant.prohibited_actions[0]` |
| 8 to 10 | `line_08_compare.json` | 403 | `line_09_compare_refuse.json` | `grant.prohibited_actions[1]` |
| 11 to 12 | `line_11_compare_mismatch.json` | 400 `content_mismatch` | none | |
| 13 to 15 | `line_13_report.json` | 200 | `line_14_report_admit.json` | `grant.authorized_actions[0]` |
| 16 to 18 | `line_16_audit.json` | 403 | `line_17_audit_refuse.json` | `grant.prohibited_actions[0]` |
| 19 to 21 | `line_19_compare.json` | 403 | `line_20_compare_refuse.json` | `grant.prohibited_actions[1]` |
| 22 to 23 | `line_22_compare_mismatch.json` | 400 `content_mismatch` | none | |

For every call:

1. The agent's request is signed with the contractor's key of `contract.json`.
2. The body the agent sent is rebuilt from that request, the contract and `agent/payloads.json`. Its SHA-256 and its length
   are the ones the gateway wrote down when the call arrived (`body_sha256`, `body_length`).

For the six calls the door decided:

3. The door's record names the digest and the nonce of the agent's request (`action_ref`), and is signed with the door's
   key. The log names the record by its SHA-256.
4. For the two reports, the SHA-256 of the PDF that left the gateway is the one the agent computed over what it received.

For the two calls of the scene `mismatch`, whose body differs from the content beside it on purpose
(`agent/scene_mismatch.json`), the log says that the door was not asked. The agent says that it got HTTP 400 without a
decision, and under this contract the ledger lists six records of the door for this day, each of them named by another call.

`../check_three_accounts.py` does all of this in CI. It also changes the log the way its operator could before closing it
(a call left out, a decision left out or added, another status, another body), writes the chain, the head and the ledger
entry again to fit, and looks whether the other two accounts show it.

## When each account was fixed

| Ledger entry | What it lists | Block | Header time |
| --- | --- | --- | --- |
| 565, `ledger_batch_565.json` | the six records of the door, by `canonical_sha256` | 981260 | 2026-12-23T02:16:05Z |
| 569, `ledger_entry_569.json` | the head of the log, with its 23 lines and its first line | 981266 | 2026-12-23T03:27:48Z |

The door's records were in Bitcoin before the head of the log was. The first three name block 981127 and the last three
block 981226 (`chain_view`), so each was made after a block that is known and before one that is known, and the time of its
line lies in between.

Batch 565 lists ten records. The other four are two days of the content check runners (`67cb7e1e…`, `911ca245…`) and two
admissions under other contracts (`c16a50cc…`, `d062f2be…`). They are not in this set. The ledger publishes them, and the
check reads them to see that neither is under this contract.

## The agent's account is not only ours

The calls were made on a machine of GitHub, by the code of a public commit of this repository. GitHub keeps its own log of
both runs, and we cannot edit it:

| Calls | GitHub's log | Commit |
| --- | --- | --- |
| lines 2 to 12 | https://github.com/ogasurfproject-jpg/horizon-shield/actions/runs/50956327240 | `dd9197984` |
| lines 13 to 23 | https://github.com/ogasurfproject-jpg/horizon-shield/actions/runs/51172301155 | `c90b67eb5` |

In the step "today's three calls through the door" it says `mismatch: HTTP 400 content_mismatch from the gateway` and
`mismatch: the door was not asked (no X-Seki-Decision)`, and the statuses of the other calls. `agent/github_log_*.txt` are
those lines, copied from there with GitHub's times. GitHub keeps a log for 90 days, so these two can be read there until
the end of March 2027. Since 2026-12-29 the runner also signs the agent's account with the identity of the run, and that
entry stands in the public Rekor log for good (`../../README.md`).

## Files

- `lines.json`, `head.json`, `compare-not-asked/`, `report-admitted/`: as in `../2026-12-22-coverage/`, whose README says
  what they are.
- `agent/RUN_2026-12-21.json`, `agent/RUN_2026-12-22.json`: the agent's own account of its two runs, four calls each. The
  first belongs to the day before by the heartbeat's own rule, and ran late, at 02:43 UTC on 2026-12-22.
- `agent/line_*.json`: the requests as the agent signed them, in canonical form. The number is the line of the log that
  holds the call. `agent/payloads.json` holds the payload of each service, `agent/scene_mismatch.json` the one member the
  scene changes. The two requests of the scene were not kept on the day. An Ed25519 signature is a function of the key and
  the message, so they were signed again on 2026-12-29, and each has the SHA-256 that the agent's file recorded on its day.
- `agent/github_log_*.txt`: the lines of GitHub's log for the calls.
- `door/`: the door's signed admissions (`a2a-admission-v0`), as the ledger serves them. The number is the line of the log
  that names the record in `door_record_sha256`.
- `contract.json`, `seki-door.json`: the contract the calls ran under, with both parties' keys, and the door's public key.
- `ledger_batch_565.json`, `ledger_entry_569.json`: the canonical bytes of the two entries, as the ledger serves them
  (SHA-256 `f0d66f99…` and `35868252…`, the entries' `claim_sha256`).
- `ledger_batch_565.json.ots`, `ledger_entry_569.json.ots`: from each entry's SHA-256 to its Bitcoin attestation, in the
  detached form. They are the one path to that block out of the proofs the ledger serves, whose other branches wait for
  other calendars and are left out.
- `header_view.json`: the 80-byte headers of blocks 981127 to 981266, each linking to the one before.
- `BINDINGS.json`: the four bindings, the six listings, and which entry names which head.

## What it does not show

The gateway, the door and the ledger are run by one company, The HORIZONs Co., Ltd., and the agent is that company's too.
So the log is still `self_reported` under `event_absence/v2`. What the other accounts change is what a false log would take.
A call left out would have to be missing from GitHub's log and from the agent's file as well, and a decision left out would
need the door to hold back a record. The door's records show what it decided and published; that it was not asked about the
two calls of the scene is said by the log, and by the answers the runner got. Whether blocks 981260 and 981266 are on the
chain with the most work stays a trust input.

## A sentence to correct in the sets of 2026-12-02

Their READMEs say that the SHA-256 of `contract.json` is `d9599ee0…`. It is not the SHA-256 of the file, which is
`5ce9dbcd…`. `d9599ee0…` is the digest the records name: the SHA-256 of the bytes both parties sign, which are the line
`a2a-contract-v0`, a newline, and the contract's canonical JSON without its `signatures`. The file is the same here. Those
sets stay as they were published.
