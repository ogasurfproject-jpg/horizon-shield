# The open store: be the agent

hs-gateway keeps a log of every request that reaches its guarded stores (`hs-coverage-log-v1`, `GET /seki/log`). Whoever
runs a log can leave a call out before the day is closed and write the rest of the chain again, and the closed log looks
whole. At our own stores the agent, the gateway and the door are all ours, so catching that would take our own files.

At `hs-seki-open` the agent is you. No account, no token, one file:

```
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/open-store-v0/open_call.mjs
node open_call.mjs call read          # Node 20 or later; writes open-call_<day>_<nonce>.json
node open_call.mjs call write
node open_call.mjs check open-call_*.json      # at once, and again after 00:00 UTC
```

`read` is allowed by the store's contract and `write` is prohibited by it, so one call brings an admit and the other a
refusal. Neither runs anything. Before the program asks the door it works out from the contract what the door has to decide,
and writes that into your file (`expected`). A signed decision that differs from it is a problem.

## What you hold after a call

| In your file | Signed by | What it fixes |
| --- | --- | --- |
| the door's record (`record_canonical`) | the door's key | its decision about your request, named by your nonce and by the digest of the action |
| the gateway's answer and its receipt | the gateway's key | the time, the SHA-256 of your request and of the answer |
| `log.request_record_sha256`, in that answer | the gateway's key | the line of the log your request was written in before the door was asked |
| `log.heads`, in that answer | the gateway's key | the last line, at that moment, of the log of every guarded store, for this UTC day and the one before |

Every line of a log names the line before it. So `log.heads` fixes all the lines written until your call, at the stores you
cannot call too. If one of them is changed, added or left out afterwards, every line behind it changes, and the line your
file names is no longer there. One call by one outsider does this for every store, up to that moment.

`check` reads the logs, recomputes the chains, looks for your request, compares the decision and the answer with yours, and
looks for each line of `log.heads`. It does this on the open day too, minutes after the call. Once the day is over it also
compares the head with the one in the day's record on the ledger. When something is missing it says so and exits 1. Then your file is the evidence: anyone can check the two signatures in it
without you and without us.

## Every day, from your own repository

```yaml
name: open call
on:
  schedule: [{ cron: "40 13 * * *" }]     # any hour; the later in the UTC day, the more lines your call fixes
  workflow_dispatch:
permissions:
  contents: write
jobs:
  call:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: |
          node open_call.mjs call read --out calls && node open_call.mjs call write --out calls
          files=$(ls calls/open-call_"$(date -u -d yesterday +%F)"_*.json 2>/dev/null || true)
          [ -z "$files" ] || node open_call.mjs check $files
          git config user.name "open call" && git config user.email "open-call@users.noreply.github.com"
          git add calls && git commit -m "open call" && git push
```

Your repository then holds the calls, and GitHub's log of the run holds the time they were made at.

## What is kept, and the limits

- Of what you send, the gateway keeps the SHA-256 and the length. The door keeps its signed record, which holds your nonce
  and no part of your text. `GET /seki/record/<sha256>` gives it to anyone who has its name. Your address is counted in
  memory for the day and is written nowhere.
- A UTC day takes 300 calls, and 12 from one address. A call over that is answered 429, signed, and is not in the log.
- The door's records of this store are not listed on the ledger one by one. The head of the day's log is, and the log names
  each of them.

## What it does not show

- A call by you says nothing about calls made after it. Those lines are fixed when a runner of GitHub next reads the logs,
  which it does every hour (`../log-witness-v0/`), and then when the day's head is on the ledger and in Bitcoin.
- That a decision was right is something your program works out, not something the log says. It can do so here because this
  contract leaves the door nothing of its own to weigh. At a store with a content check the door can be stricter than the
  contract for a reason nobody outside can make again.
- Who you are. The contractor's key of this store's contract is made from a public label (`sha256("seki-open-v0:agent")`),
  so that anyone can sign under it. The program puts the SHA-256 of 32 random bytes into your request and keeps the bytes in
  your file (`mark_hex`). Whoever can show them made the call.
- A gateway that never answers you leaves you nothing signed. You can see that at the time.

## Files

- `open_call.mjs`: the program. It holds the contract and the two public keys, and needs nothing beside it.
- `contract.json`: the store's contract (`a2a-contract-v0`, SHA-256 of the signed bytes `77929287…`).
  Its two keys are in it and made from public labels, so you can make them again yourself. Nothing here reads the two
  addresses it names for them (`key_url`); they are not served yet.
- `open_call.test.mjs`, `fixtures/day.json`: five calls and the closed log of their day, made with the gateway's and the
  door's own code under keys made for the test. The test changes the log the way its operator could, and the caller must see it.
