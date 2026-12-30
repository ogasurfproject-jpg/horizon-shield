# SEKI heartbeat

The first SEKI door stands in front of HORIZON SHIELD's own paid tool, hs-gateway `/report`, for the store
`hs-seki-demo`, under the demonstration contract `../musubi-v0/run0003/contract.json`. Principal, agent and door are all
The HORIZONs Co., Ltd., and the contract says so. A door exercised only on the day it was built proves little, so it is
exercised every day, and every day is settled.

| file | what it is |
|---|---|
| `heartbeat.py` | `run`: the agent's three calls of the day (report admitted, audit over its limit refused, compare prohibited refused), each with a fresh nonce; every record checked under the key `keys/seki-door.json` publishes and found on the ledger. `settle`: every earlier day whose ledger batch Bitcoin has confirmed, settled with settle v1.20 (v1.12 must agree on the verdict; v1.15 before admission v0.5, with the same answers on every day it settled). `--selftest` runs offline. `open-days`: the days not run as expected that settle cannot read and no person has closed; the workflow runs it after the day's calls, so such a day no longer holds back the next day's run (it held back 2026-12-16) and still turns the run red |
| `runs/<day>/` (the UTC day the run is for: six hours before it started; until 2026-10-24 it was the date it started, see heartbeat.py responsible_day) | `RUN.json`, the signed requests, the door's records, the execution record; once settled, the anchored records, `settlement.json` and `SETTLED.json` (verdict, view, ledger entries, how to recompute) |
| `runs/README.md` | one line per day |
| `view-chunks/` | final Bitcoin headers from the contract's checkpoint, 1000 per file, written once and never rewritten; the whole view is checked under the contract's rules on every run |

The workflow is `.github/workflows/seki-heartbeat.yml`, daily at 21:17 UTC (GitHub starts scheduled runs hours late on
some days), so the records usually reach the ledger before its 00:30 UTC batch. It uses only the agent's key (an Actions secret) and the store's gateway token. The door's key
stays in Cloudflare. The pilot's tickets carry no monetary value.

A day needs 70 tickets in the store before its first call: 20 for the report, which are spent, and then 50, because the
gateway asks the door only when the balance covers the price of the call, and compare costs 50 even though the door
refuses it and nothing is spent. With fewer, `run` stops before any call, spends nothing and writes nothing, and the day
shows as missed. With a week or less left it prints a notice. The operator grants the tickets (2026-12-02: 40 were left,
compare was answered 402 insufficient_tickets and never reached the door, so that day is recorded NOT as expected).

Since 2026-11-07 every call also carries its payload as `seki.content`. Where the door's policy requires the content
check (FURUI) for `hs-seki-demo`, the door sends that content to its runner itself and the admission carries the
content block built from the runner's signed envelope; a caller cannot bring its own envelope. `heartbeat.py run` reads
the door's policy once from `GET /seki` before the calls and makes no call when it cannot. While the check is not
required the reasons must match exactly, as before. When it is required, the report must be admitted with
`within_grant` (and may add `content_off_topic`) and its record must name a checked content block
(`content.checked`, a 64 hex `content.check_sha256`); audit and compare must be refused with their own reason, and may
add only `content_` reasons. `RUN.json` says `door_furui_required` for the run and each call, and each call's
`content_check_sha256` when its record names one.

The chain tip a request names and the headers a settlement needs come from two block explorers that must give the same
headers byte for byte. Since 2026-12-22 there is a third one (`SOURCES` in `heartbeat.py`: blockstream.info,
mempool.space, then mempool.emzy.de), asked only when one of the first two gives no answer. The run of 2026-12-21
(21:17 UTC) had made no call because the machine GitHub gave it could not reach mempool.space at all. An explorer that
answers with headers that do not hash to their ids, skips a height, or differs from the other one is still an error: it
is not replaced and not outvoted. With fewer than two answers the question is asked again after 60 seconds, at most twice
in one process. An explorer that gave no answer is asked last from then on in the same process.

## The door's daily check call, through the whole chain (since 2026-11-03)

The chain has five names: the content check (FURUI) reads a request, the door (SEKI) admits it with a signed admission,
the contract and its settlement (MUSUBI) say whether what ran was within the grant, the public ledger (NENRIN) holds every
record and anchors it in Bitcoin, and the endpoint's Resume lists what is anchored. TOOSHI checks the chain every day, and
TSUGI draws outside witnesses by lot.

Once a day at 03:47 UTC the door sends one fixed request to its check store under the check contract
(`check-contract.json`, contract_sha256 `d8f28e81288f45d2fcc07f00532f19b67aeeb9b2873ee5a496cc88adb8e50580`): one action,
check, with an amount of 0. Its two keys are made from public labels (`keys/seki-check-principal.json`,
`keys/seki-check-agent.json`), so anyone can recompute them. `check_loop.py` carries that call through MUSUBI:

| step | where | by |
|---|---|---|
| the content check of the request | the runner's signed envelope, in the day's root on the ledger | the runner, at the call |
| the admission (version 0.4, admit, within_grant) | `https://ledger.horizonshield.dev/admission/<sha>` and the door's `/seki/record/<sha>` | the door, at the call |
| the contract on file | `https://agreement.horizonshield.dev/contract/d8f28e81...` | `check_loop.py file`, once |
| the execution record naming the admission | `https://agreement.horizonshield.dev/execution/<sha>` | `check_loop.py file`, the same day at 21:17 UTC |
| the settlement (settle v1.19, within_grant, final) | `check-runs/<day>/settlement.json` and `SETTLED.json` | `check_loop.py settle`, once Bitcoin has confirmed both records |

`check-runs/index.json` lists every day; TOOSHI reads it. A day filed and still unsettled 72 hours later fails the run.
Recompute a settled day from `check-runs/<day>/` as `SETTLED.json` says (`recompute`).

## The deviations of 2026-10-19 and 2026-10-20

2026-10-19 settled as `deviation` under the clause `admission_after_execution`, final, and 2026-10-20 will settle the
same way once entry 129 is confirmed (it cannot reach a block at or below 972237). The verdicts stand. The door did sign
each admission before the call ran (the admission names chain height 972086 on 10/19 and 972233 on 10/20, and the
execution record names the admission's sha256), but the settlement has to show the order through Bitcoin, and it
cannot: on both days the execution's batch reached Bitcoin before the admission's.

The two records go to two pools cut at two times. The ledger batches admissions at 00:30 UTC; the MUSUBI intake batches
executions at 00:45 UTC.

| day | calls | admission batch | execution batch | why |
|---|---|---|---|---|
| 2026-10-19 | 01:14 UTC (the 21:17 run started four hours late) | entry 123, 10/20 00:30, block 972237 | entry 120, 10/19 11:38, block 972141 | the intake was cut by hand at 11:38 UTC to settle 10/13 to 10/18 sooner, while this day's admission still waited for 00:30 |
| 2026-10-20 | 00:30:1x UTC (three hours late) | entry 129, 10/21 00:30 | entry 126, 10/20 00:45, block 972237 | the calls landed between the two cuts |

Since 2026-10-21 a run that starts between 00:20 and 00:55 UTC waits until 00:55 before the calls (`window_wait`,
self test [10]), and the intake is not cut by hand while an admission of the same day waits for the ledger's batch: cut
the ledger's pool first, or not at all.

## A day whose run was not as expected (since 2026-12-05)

Until 2026-12-05 `settle` skipped such a day as a whole. On 2026-12-02 the report was admitted, ran and spent its 20
tickets, the audit was refused, and compare was answered HTTP 402 by the gateway with 40 tickets left, under its price
of 50, so it never reached the door. The day was NOT as expected because of compare alone, so the paid report was
settled by no file; only TOOSHI 17 (paid_call_chain) saw it. Now such a day is settled from the door's records it holds.
Only a call the gateway answered before asking the door may be left out: HTTP 402, no decision, no record of the door,
no execution record, and a balance before the call under its price. The gateway also answers 402 after the door admitted
a call, when spending the tickets fails, with no decision or record either, so the balance is what tells the two apart:
`balance_before` in `RUN.json` less the `tickets_spent` of the calls before it (2026-12-02: 60 less 20, so 40, under
compare's 50). The rest is settled as on any day, and `SETTLED.json` then also says `run_result`, `calls_settled` and
`calls_not_in_settlement` (with those numbers); the index adds "(the run was not as expected)". Any other call without
the door's record (no answer, an answer whose record `RUN.json` does not hold, or a 402 whose price the balance covered
or whose balance or price `RUN.json` does not give) may have been admitted and paid, so it is an error, and so is a call
that spent tickets but lacks the door's record or an execution record, an execution record on a call without the door's
record, or an execution record of another call than the report: settle cannot read that day, the run is red, the error
names the answer each such call got, and the index says "a person has to look" until a person does. A day where no call
ran is still skipped, since nothing was spent. One case would go the other way: a ticket top-up in the middle of a run
(only the operator can make one) makes the balance worked out from `RUN.json` too low, so a 402 after an admission could
then be left out; a top-up should wait until the day's run is over. (The rules that only a 402 answered before the door
may be left out, and that the balance shows it, came from the Team's two reviews of the change, 2026-12-05.)

A day whose records can never all reach a ledger batch is closed by a person with `UNSETTLED.json` in the day's folder
(schema `seki-heartbeat-unsettled-v0`: `why`, what was spent, what was checked and when, and how to reopen it). `settle`
skips it and the index shows "not settled, closed by a person". One day is closed so: 2026-11-12, the first run under
`seki_demo_v2`. As `contract_on_file` in `heartbeat.py` records, the agreement intake refused the new contract (422
`grant_key_unknown`), the calls were made anyway, and the execution record of the admitted report was then refused
(409 `contract_not_filed`), so it is in no batch and the day could only wait for it for ever. 2026-11-14 ran no call
(the door escalated the report, HTTP 403, and refused audit and compare), so there is nothing to settle.

## Recompute a settled day

From `runs/<date>/`, with Python 3 and `cryptography`:

    python3 ../../../musubi-v0/header_view_fetch.py --contract ../../../musubi-v0/run0003/contract.json --out view.json --to <view.to in SETTLED.json>
    python3 ../../../musubi-v0/settle_v1_20.py --settle ../../../musubi-v0/run0003/contract.json \
      --event execution_report.anchored.json \
      --admission admission_report.anchored.json --admission admission_audit.anchored.json --admission admission_compare.anchored.json \
      --relying-key shield.the-horizons-innovation.com=<public_key_ed25519_b64 from keys/seki-door.json> \
      --view view.json --out /tmp/settlement.json
    shasum -a 256 /tmp/settlement.json

The hash must equal `settlement_sha256` in `SETTLED.json`. Use the settle that `SETTLED.json` names: a day it says
`v1.15` was written by `settle_v1_15.py` (with the same arguments), and its bytes are that file's; settle v1.20 gives the
same verdict, status and deviations for it, in other bytes. Each anchored record's anchor can be checked on its own with
`../../../musubi-v0/anchor_compose.py` against the ledger entry named in `SETTLED.json` (`/ledger/<n>?format=raw` and
`/ledger/<n>/ots`).

## Three accounts of a closed day (since 2026-12-29)

`accounts.py` reads each closed UTC day three times over: from the agent's runs in `runs/`, from the gateway's coverage log
(`GET /seki/log/lines`), and from the records the door signed. The three must agree call by call. For a call the door
decided, the agent's signed request, the body that arrived at the gateway, the door's signed record and the ledger's batch
are tied to each other by digests and signatures; for a call the gateway refused before the door, the log says that the
door was not asked, the agent says that it got no decision, and the ledger lists no record of the door that no call names.
The day's tasuki-day record (branch `records/tasuki`) must name the same head of the log.

The daily run does this for every closed day of the last two weeks that is not written yet. `accounts/<day>.json` holds
the result with the lines and the head of the log as they were served. A day that differs turns the run red once.

```
python3 accounts.py --selftest          # no network: the recorded day 2026-12-22 and changed copies of it
python3 accounts.py check --day 2026-12-22 --out /tmp/accounts
```

The gateway, the door and the ledger are run by one company. The agent is that company's too, but its account is not
written on the company's machines. GitHub's runner makes the calls with the code of a public commit, and since 2026-12-29
it signs `RUN.json` right after them with the identity of the run (`RUN.json.sigstore.json`, an entry in the public Rekor
log). The certificate names the commit of the code that ran, and that code is public. An account changed or written
later has no such signature, also when we are the ones who change it:

```
gh attestation verify runs/<day>/RUN.json -R ogasurfproject-jpg/horizon-shield \
  --bundle runs/<day>/RUN.json.sigstore.json \
  --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/seki-heartbeat.yml --source-ref refs/heads/main \
  --deny-self-hosted-runners
```

For the days before, GitHub's own log of each run holds the same statuses for as long as GitHub keeps it (90 days), and we
cannot edit it. `recorded/2026-12-22-coverage-ots/` holds one day whole, with its anchors.

The request of the scene `mismatch` was not kept before 2026-12-29. An Ed25519 signature is a function of the key and the
message, so the fifty requests from 2026-11-08 to 2026-12-28 were signed again (`heartbeat.py rebuild-scene`), and each has
the SHA-256 that `RUN.json` recorded on its day. They are in `runs/<day>/request_mismatch.json`.

Each decision of the door is also made again from the agent's signed request, the signed contract and
`../musubi-v0/clause_eval_v0.py`, and nothing else (since 2026-12-29). Settlement reads only what was executed, so before
that nobody checked a refusal: a door that refuses what the contract allows would have been seen by no program. Where the
door is stricter than the contract it has to name a reason of its own (its content check, its exposure count). Those
reasons cannot be made again by anyone outside, so they are listed one by one:

```
python3 accounts.py decisions           # no network: every decision in runs/
```

On 2026-12-29 that was 229 decisions of 77 days (74 admit, 153 refuse, 2 escalate). All 229 are what the contract gives,
and five of them carry a reason of the door's own content check.

The log can still be changed between a call and the reading of the closed day. `../log-witness-v0/` reads it every hour for
that reason.

Since 2026-12-30 the run also makes one call at the [open store](../open-store-v0/), where anyone can be the agent. The
gateway signs in its answer the last line of every guarded store's log at that moment. The answer is kept in `open-calls/`,
and the next day's run looks for the call and for each of those lines in the closed logs. A line that is no longer there
turns the run red.

## What this does not establish

That anyone outside uses the door. It is our own door, our own agent and our own contract, exercised on a schedule.
What it does establish is narrower and checkable: on each day listed, the door gave these answers to these signed
requests, the answers were on the public ledger before Bitcoin confirmed them, and the settlement recomputes.
