# ots-upgrade

Some files in this repository carry a detached OpenTimestamps proof next to them (`<file>.ots`): a Yakumo store's
verification record (`yakumo/<no>/verification-record.json.ots`, linked from `data/yakumo-store-places.json` and from
each store's evidence record), the early claims at the root (`claim_*.txt.ots`), and the commitment of a musubi
settle-core blind run. `ots stamp` writes a proof that holds only the calendars' promises. Once a calendar's commitment
is mined, `ots upgrade` fetches the path from the file's digest to a Bitcoin block header. Until 3 December 2026 no
job upgraded these files after their day, so `ots verify` on them answered "pending".

`.github/workflows/ots-upgrade.yml` now does it once a day (and by hand: Actions, ots-upgrade, Run workflow):

1. `ots_upgrade.py select` lists the proofs under its paths that stamp the current bytes of their file and hold no
   Bitcoin attestation yet, and keeps each one's bytes aside.
2. `ots upgrade` (opentimestamps-client, pinned) runs on each of them. A calendar that does not answer leaves its
   proof pending.
3. `ots_upgrade.py check` keeps an upgraded proof only when it still stamps the same digest, that digest is the
   sha256 of the current bytes of its file, and its lowest Bitcoin attestation reaches the merkle root of the block
   header at that height as served by both mempool.space and blockstream.info (the two name the same block and serve
   the same header, the header hashes to that block and meets its own bits). Any other change is put back as it was.
   A proof that fails this check turns the run red.
4. The kept proofs and one line each in `ots-upgrade/history.jsonl` (schema `ots-upgrade-v1`: the day, the path, the
   file's sha256, the proof's sha256 before and after, the block height and hash, the two explorers) are committed to
   main.

A proof that already holds a Bitcoin attestation is never selected again, so a kept proof does not change after the
day of its upgrade.

Left to their own jobs or kept pending on purpose: the copy of the ledger under
`workers/hs-ledger/nenrin/survive-v0/kept/` (the survive drill copies the ledger as served), the issuer key
observations (`issuer-keys.yml` upgrades its own), test vectors and fixtures (for example
`docs/anchored-claim/vectors/inputs/E250_pending.ots`, pending by design).

## Recheck a kept proof yourself

    ots verify yakumo/no002/verification-record.json.ots

(that asks a Bitcoin node of your own), or, without a node, with the same check the workflow ran:

    python3 -I -B tools/ots_upgrade/ots_upgrade.py verify yakumo/no002/verification-record.json.ots

It reads the proof with the standard library, checks that it stamps the current bytes of the file, and compares the
merkle root its lowest Bitcoin attestation reaches with the header at that height from mempool.space and
blockstream.info. Two explorers agreeing is not Bitcoin consensus; for that, use your own node.

## Run

    python3 -I -B tools/ots_upgrade/ots_upgrade.py selftest
    python3 -I -B tools/ots_upgrade/ots_upgrade.py verify <file>.ots ...
    python3 -I -B tools/ots_upgrade/ots_upgrade.py select --list /tmp/p.txt --keep /tmp/before
    python3 -I -B tools/ots_upgrade/ots_upgrade.py check --list /tmp/p.txt --keep /tmp/before --history ots-upgrade/history.jsonl

Standard library only. The self test uses made up proofs and explorers and no network. Exit codes: 0 done (also when
a proof stays pending, or an explorer did not answer and the proof was put back for the next day), 2 usage or an
unreadable list, 3 an upgraded proof failed its check and was put back.
