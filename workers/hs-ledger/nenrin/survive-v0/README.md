# nenrin-survive-v0: can the history be rebuilt without us?

The claim: if The HORIZONs Co., Ltd. and every host it runs disappeared tomorrow, a stranger could rebuild yesterday's JIDEC ledger from copies held elsewhere and check every entry against Bitcoin alone.

A claim like that is worth nothing until someone tries it on a schedule and publishes what happened. This directory does both. Every day a workflow in this repository runs the drill below from a GitHub runner with the operator's names sinkholed, and commits the report beside this file, whatever it says.

## The drill

    pip install -r requirements.txt
    python3 survive.py drill --source swh --fenced --out report.json

1. **A copy, not from us.** `--source swh` asks Software Heritage for the archived copy of `kept/` (a mirror-v0 copy of the ledger committed here daily) and has it cooked into a tarball. `--source github` takes a GitHub tarball instead; that account is ours, so the report marks it `operator_controlled: true` and it proves the copy's form, not its survival. `--source dir:/path` takes your own copy, for example one made with [mirror-v0](../mirror-v0/BECOME_A_MIRROR.md).
2. **No operator host.** Every URL is checked before any connection: operator names are refused by suffix (`horizonshield.dev`, `the-horizons-innovation.com`, `oga-surf-project.workers.dev`), and anything that is not Software Heritage, the GitHub tarball host or one of two block explorers is refused too. With `--fenced`, a canary connection to `ledger.horizonshield.dev` must fail before the drill starts; in CI those names resolve to 0.0.0.0 and :: (IPv6 too, since 2026-12-04).
3. **Digests.** sha256 of every `ledger/<n>.raw` must equal that entry's `claim_sha256`.
4. **Chain.** jidec-chain-v1 is recomputed over entries 1..N from the copy alone, with the recipe in [`chain_v1.mjs`](../../src/chain_v1.mjs). Every head that a checkpoint or batch carries inside its own anchored bytes (`ledger_head`: n, entry_sha256, marker_sha256) must match the recomputation. A missing entry breaks the walk and is reported where it breaks.
5. **Anchors.** Every `ledger/<n>.ots` is walked with the OpenTimestamps library. A Bitcoin attestation counts only if the merkle root it commits to equals the block header's merkle root as served by both blockstream.info and mempool.space. Proofs that are still pending are listed, never counted. An entry made less than six hours before the copy was made, whose proof the copy does not hold yet, is pending too, and is listed in `anchors.not_yet_kept` (the ledger stamps every hour and the copy keeps the proofs after that; on 2026-12-05 the drill read the copy 31 minutes after an entry was made). The copy's time is `copy.revision_date`, or `copy.visit_date` when there is none; a copy read straight from the branch (github, a local directory) has no copy time and is counted from the drill, as is an entry made after the copy time. `anchors.fresh_from` says which time was used (since 0.2.2: on 2026-12-10 the drill read a Software Heritage copy made the day before, 25 minutes after entry 478, and counting from the drill made that entry a finding). An entry made six hours or more before the copy with no proof, or one whose `created_at` cannot be read, is a finding. A copy made more than 36 hours before the drill is a finding of its own, `copy_too_old` (since 0.2.3; on 2026-12-09 the Software Heritage copy was 38.8 hours old): a rebuilt copy that old says nothing about the entries made since. The workflow warns when one rebuilt copy is that old and is red when every rebuilt copy is. An explorer is asked at a steady pace (one request every half second, a 20 second timeout, Retry-After honoured up to a minute), and a block it did not answer for is asked again after a cool-down; the explorers get 15 minutes per drill at most. An entry whose blocks an explorer still did not answer for is listed in `anchors.unconfirmed` with what each explorer answered: it is not counted as confirmed, and it is not a finding, because nothing disagreed with the copy. An explorer that serves another root is a finding. `anchors.asked` says how many blocks were asked for, how many were reused and how long it took. With `--explorer-cache FILE`, a second drill of the same run reuses the roots both explorers served the first, the same, within six hours (the workflow does this, since the two drills of a run were asking for the same blocks minutes apart).

The report is `nenrin-survive-drill-v0` JSON with `outcome` one of `rebuilt`, `findings`, `custodian_unavailable`, `empty_copy`, `fence_failed` or `incomplete` (written first, and replaced by the report when the drill finishes, so a drill that is stopped says so), the custodian and its snapshot identifiers, the counts, every failure by entry number, `establishes`, `does_not_establish` and its own `report_sha256`.

## If ledger.horizonshield.dev is down: read the kept copy

`kept/` is a full copy of the ledger (every entry as served, its claim bytes and its OpenTimestamps proof), refreshed daily at 03:17 UTC by the keep job of `.github/workflows/survive-drill.yml` and archived by Software Heritage. The same workflow asks Software Heritage once a day to archive the repository (`survive.py save`) and keeps the answer in `drills/swh-save.json`. From 2026-12-16 to 2026-12-23 those requests were refused with HTTP 403 and nothing here noticed, so the archived copy stayed at 2026-12-15; a refusal is now a warning in the run, and it is not repeated for a week. Since 2026-10-09 it also holds the ledger's own `export.jsonl` (one jidec-chain-v1 row per entry, then the head marker) and `head.json` as they were served at that run. It is a second copy at GitHub, still published by the same operator; Software Heritage is the copy the operator does not host.

Check it offline with the standard library only:

    git clone --depth 1 --filter=blob:none --sparse https://github.com/ogasurfproject-jpg/horizon-shield
    cd horizon-shield
    git sparse-checkout set workers/hs-ledger/nenrin/survive-v0 workers/hs-ledger/src
    cd workers/hs-ledger/nenrin/survive-v0
    python3 verify_chain.py --dir kept --export kept/export.jsonl --head kept/head.json

`verify_chain.py` checks that entries run 1..N with no gap, that every `ledger/<n>.raw` hashes to its `claim_sha256`, recomputes the chain with the same recipe as `survive.py` and `src/chain_v1.mjs`, checks every head a stamped checkpoint carries, re-hashes every export row and its `prev_entry_sha256` link and its head marker, and compares the copy's head with `head.json`. It prints the head it recomputed. Exit 0 means no findings.

Two limits. `head.json` is what the operator served on the day of the copy, so it is only as independent as the operator; the stronger comparison is with a head you obtained yourself on an earlier day, or with a head inside a checkpoint whose claim is stamped to Bitcoin (the `stamped heads matched` line, and `survive.py drill --source dir:kept` to check those stamps against block headers, which needs `requirements.txt`). And the copy stops at its last run: entries appended after 03:17 UTC that day are not in it.

Tests, offline, synthetic ledgers (valid, tampered bytes, a consistently rewritten entry, a missing sequence number, a broken prev link, a missing export row, an edited marker, truncation, a live ledger ahead of the copy, a wrong stamped head, and an export built by `chain_v1.mjs` when node is installed):

    python3 verify_chain_test.py

## What it does not establish

That any claim in the ledger is true. That the copy is complete past its highest entry: the newest entries reach the custodian a day or more later. That two explorers agreeing is Bitcoin consensus; check the headers against your own node for that. Anything about pending proofs.

## Where the reports are

`drills/latest-swh.json`, `drills/latest-github.json` and one line per run in `drills/history.jsonl`. A red run is kept, not rerun until it turns green.

The workflow's last step is `python3 survive.py verdict --drills drills`. It is red when a copy has findings, is empty or was not fenced, when no copy could be rebuilt, or when for two drills running no rebuilt copy could confirm a single entry with both explorers. A custodian that did not hand over a copy, a drill that was stopped and entries left unconfirmed are warnings.

## Tests

    python3 survive_test.py

Offline, no network. Synthetic ledgers that break one thing each (a changed byte, a removed entry, a checkpoint that disagrees, explorers that disagree, a proof for other bytes, operator hosts), explorers that refuse, ask for a wait, are busy for a while or run out of time, the answers a second drill reuses, the report a stopped drill leaves, the verdict, one real proof (ledger entry 66, confirmed in blocks 969240 and 969244), and a check that the Python chain recipe gives the same bytes as the ledger's JavaScript.
