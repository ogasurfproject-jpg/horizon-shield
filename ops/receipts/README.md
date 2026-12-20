# ops/receipts

Copies of the HORIZON SHIELD fair-price receipts, one file per UTC day, and the JIDEC ledger entry that anchors each day.

- `<date>.json` (`hs-fair-price-receipt-day-copy-v1`): every receipt that hs-mcp issued on that UTC day and that recomputed, as served at `https://mcp.horizonshield.dev/ledger/<claim_sha256>`. Written by `tools/receipts/anchor_day.mjs` (`.github/workflows/receipt-anchor.yml`).
- `index.json` (`hs-fair-price-receipt-index-v1`): for each day, the ledger entry number (`ledger_entry`), the SHA-256 of that entry's bytes (`claim_sha256`) and the number of receipts.

These files are never rewritten. Changing a byte would change the hashes that the ledger entries and their proofs commit to.

## 949356 is not the anchor of these receipts

Every v1 receipt (no `schema` member, the form of every receipt issued before v2) carries `"bitcoin_block": 949356`. That number is the Bitcoin block that anchors the PTKA protocol declaration (declaration SHA-256 `596da30ba4ca731f21efaa1c4a6537290e996e0f039cbe57704de1674e4a0282`). It is the same in every receipt, whatever day the receipt was issued. It does not say that the receipt was anchored in block 949356, and none of the receipts copied here was.

A receipt's own anchor is the ledger entry that lists its day. That entry is stamped after the receipt is issued, so the block is never written into the receipt. For the days copied up to 2026-12-10:

| day (UTC) | receipts | ledger entry | Bitcoin block of the entry |
|---|---|---|---|
| 2026-10-25 | 1 | 166 | 973208 |
| 2026-11-08 | 1 | 278 | 975121 |
| 2026-11-15 | 1 | 333 | 976057 |
| 2026-11-19 | 10 | 354 | 976667 |
| 2026-11-20 | 1 | 360 | 976829 |
| 2026-11-29 | 2 | 411 | 978143 |
| 2026-11-30 | 1 | 417 | 978273 |
| 2026-12-04 | 1 | 445 | 978825 |
| 2026-12-07 | 2 | 467 | 979227 |
| 2026-12-10 | 1 | 492 | 979630 |

The block column is the `bitcoin_block` of each entry in the kept copies under `workers/hs-ledger/nenrin/survive-v0/kept/ledger/`. It is the lowest Bitcoin height that the entry's OpenTimestamps proof attests to (some proofs also carry a later height from a second calendar). Check it yourself rather than trusting this table.

## How to find a receipt's own anchor

1. Take the UTC day of `claim.issued_at`.
2. Read `days[<day>].ledger_entry` (n) and `days[<day>].claim_sha256` in `index.json`. The job runs at about 01:37 UTC the next day; until then the day is not listed. Receipts issued before 2026-10-19 are in no entry.
3. `curl -s 'https://ledger.horizonshield.dev/ledger/<n>?format=raw' > entry.raw` and check that `shasum -a 256 entry.raw` equals that `claim_sha256`, and that the receipt's `claim_sha256` is one of `records[].sha` in `entry.raw`.
4. `curl -s 'https://ledger.horizonshield.dev/ledger/<n>?format=json'`: when `ots_status` is `confirmed`, `bitcoin_block` is the block of the entry. The proof is at `https://ledger.horizonshield.dev/ledger/<n>/ots`: `ots verify -f entry.raw <proof file>`.
5. That block bounds the receipt from above: the receipt existed before it. It does not say when the receipt was issued, and it does not say that the price is right.

`node tools/receipts/check_receipt.mjs ops/receipts/<day>.json --index ops/receipts/index.json --entry <saved entry JSON>` runs steps 2 and 3 offline on a saved entry. It does not check the OpenTimestamps proof.

## Receipt record versions

- v1 (no `schema` member): `claim`, `claim_sha256`, `bitcoin_block` (always 949356, the PTKA declaration block), `issued_at`. Every receipt copied up to 2026-12-10 is v1.
- v2 (`"schema": "hs-fair-price-receipt-v2"`): `claim`, `claim_sha256`, `issued_at`, `protocol_declaration_block` (949356, the same number under its real meaning) and `receipt_anchor` (the steps above). Receipts issued up to 2027-01-31 also keep `bitcoin_block` with the same value and `bitcoin_block_meaning` beside it, for readers of v1. Later receipts do not carry `bitcoin_block`.

In both versions the hash is `SHA-256(JSON.stringify(claim))`, and the claim has not changed.
