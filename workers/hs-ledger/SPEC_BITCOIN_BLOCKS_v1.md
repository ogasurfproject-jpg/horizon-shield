# Every Bitcoin block an entry's proof reaches (`bitcoin_blocks`, v1)

Status: served by hs-ledger from the deploy that carries `src/ots_blocks.mjs`. This document is not anchored yet.

## Why

An OpenTimestamps proof is submitted to several calendars, and each calendar commits it in its own Bitcoin transaction. So one proof can hold more than one Bitcoin attestation, each in a different block. The ledger kept one block per entry, `bitcoin_block`, written by the stamping run when the proof was upgraded, and the entry page, `?format=json` and the MCP tool `nenrin_ledger_entry` showed that one only.

Entry 583 is the case that was found: its proof (2,949 bytes, sha256 `53c556ef76d5c96872c101b174bb437aeef3058e81d238a2cd0dea159899ad93`) reaches block 981555 and block 981559, and the ledger named 981555 only. An outside reader found the second one (NOSAI discussion #14, 2026-12-27).

## The fields

`GET /ledger/{n}?format=json` (and `GET /ledger/{n}` with `Accept: application/json`) serves the stored entry as before and adds four fields after it:

| field | type | meaning |
|---|---|---|
| `bitcoin_blocks` | array of integers, or `null` | the height of every Bitcoin attestation in the proof, each height once, smallest first. `[]` when the proof holds no Bitcoin attestation yet (pending). `null` when the ledger holds no proof for the entry, or the proof cannot be read. |
| `bitcoin_blocks_attestations` | integer, or `null` | how many Bitcoin attestations the proof holds. Two attestations at one height count two, and the height is listed once in `bitcoin_blocks`. |
| `bitcoin_blocks_pending` | integer, or `null` | how many calendar (pending) attestations the proof still holds. A proof can keep a calendar's pending attestation after that calendar's Bitcoin attestation has been merged in (entry 583 holds 4, one for each calendar, beside its 2 blocks), so this is not the number of calendars still waiting. While it is above 0, upgrading the proof against those calendars can add blocks to `bitcoin_blocks`; it does not have to. |
| `bitcoin_blocks_error` | string, only when present | why the proof could not be read: `ots_truncated`, `ots_trailing`, `ots_header`, `ots_version`, `ots_unknown_op`, `ots_varuint`, `ots_too_long`, `ots_too_deep`, `ots_attestation`, `ots_base64`, or `ots_digest_is_not_claim_sha256` (the proof's file digest is not a SHA-256 equal to `claim_sha256`). The other three fields are then `null`. |

Example, entry 583:

```
"bitcoin_block": 981555,
"block_time": "2026-12-25 13:26 UTC",
...
"bitcoin_blocks": [981555, 981559],
"bitcoin_blocks_attestations": 2,
"bitcoin_blocks_pending": 4
```

The same four fields are in `GET /verify/{n}` (the recipe `jidec_how_to_verify` returns), whose step 2 says the proof may hold more than one attestation. The entry page lists the blocks under the status. `nenrin_ledger_entry` of the JIDEC MCP server returns the ledger's JSON as it is, so it carries them with no change on its side.

## What did not change

- `bitcoin_block` and `block_time` are served exactly as stored. Readers that use them (nenrin-verify's anchor step, among others) read the same values as before.
- `bitcoin_block` is the block the stamping run recorded. In most entries it is the earliest block in the proof, but not in all: in the kept copy of the ledger read on 2026-12-27 (entries 1 to 589), 18 confirmed entries, all between 9 and 87, record a later block than the earliest in their proof (entry 9 records 959784; its proof reaches 959782, 959784 and 959785). The earliest is `bitcoin_blocks[0]`. Nothing stored is rewritten; the page says so where the two differ.
- `/ledger`, `/ledger/export.jsonl`, `/cite`, `/paths` and the other routes are unchanged.

## How the list is made, and what it does not establish

The ledger reads the proof bytes it serves at `GET /ledger/{n}/ots`, at the time of the request, walks the timestamp tree and collects the attestations (`src/ots_blocks.mjs`). It does not compute the commitments and does not ask Bitcoin. So `bitcoin_blocks` says which heights the proof names. It does not say that the proof is valid or that those blocks commit to it. Each block is a separate upper bound on the time the bytes existed.

Check it yourself:

```
curl -s "https://ledger.horizonshield.dev/ledger/583?format=raw" > claim_583.txt
curl -s "https://ledger.horizonshield.dev/ledger/583/ots" > claim_583.txt.ots
ots info claim_583.txt.ots      # lists every attestation, with its height
ots verify claim_583.txt.ots    # checks them against your Bitcoin node
```

`ots info` prints one `verify BitcoinBlockHeaderAttestation(<height>)` line for each Bitcoin attestation; the set of heights is `bitcoin_blocks`.

## Tests

`test/bitcoin_blocks.test.mjs`: entry 583 (two blocks, the proof the ledger served on 2026-12-27), 162 (one block), 584 (pending, as kept on 2026-12-26, then the same entry's proof as served on 2026-12-27 after the stamping run upgraded it: 981628 and 981632), 9 (the recorded block is not the earliest), an entry with no proof, a proof upgraded twice through `POST /ledger/{n}/ots` (0, then 1, then 2 blocks, the second upgrade adding an earlier block), two attestations at one height, proofs that cannot be read, a `jidec-claim-v1` recipe and its markdown, agreement with nenrin-verify's `otsParse`, and `nenrin_ledger_entry` through the JIDEC MCP worker.
