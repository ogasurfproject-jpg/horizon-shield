# x402-delivered-resource-v0 and -v1: a receipt, and the copies a checker must refuse

The receipt is one real purchase from an outside x402 seller on Base, governed by a signed verdict and closed by a signed
receipt: [babyblueviper1/invinoveritas, `examples/payment-receipt/delivered-resource`](https://github.com/babyblueviper1/invinoveritas/tree/main/examples/payment-receipt/delivered-resource).
Its author asked for an outside read; the read is [babyblueviper1/invinoveritas#10](https://github.com/babyblueviper1/invinoveritas/issues/10)
(2026-12-04). The author fixed every point the same day and asked for the cases to run in their CI "with your workflow":
"A reader we don't maintain grading every change to `check.py` is exactly the check this needs."

This directory is that reader and those cases.

| file | what it is |
|---|---|
| `reader.py` | HORIZON SHIELD's reader of the receipt, Python standard library only (RFC 8785, NIP-01, BIP-340, Keccak-256, EIP-712 and secp256k1 recovery written here). It shares no code with the author's `check.py`. `python3 -I reader.py source` reads the recorded files: 29 checks, all pass. `--selftest`: known values |
| `source/` | the five files as recorded and the author's published key, byte for byte, each pinned by sha256 (`source/README.md`) |
| `build_corpus.py` | builds `tools/tsunagi/expected/x402-delivered-resource-v0.json` and `-v1.json` from `source/`; `--check` rebuilds both and compares, byte for byte |

## The cases

Twelve in v0: the recorded files, which a checker must accept, and eleven copies changed one way each, which it must refuse. The
answer of each is `reader.py`'s, and the build stops unless the reader refuses each copy for the reason it is aimed at.

| case | what changed | aimed at |
|---|---|---|
| `recorded` | nothing | |
| `delivered-body-one-character` | the block number in `delivered_body.json`, 0x194a093 to 0x194a094 | output_hash |
| `offer-amount-changed` | the offer's amount, 1000 to 1001 | terms_hash |
| `authorization-nonce-not-the-decision-ref` | the last hex digit of the EIP-3009 nonce | nonce = decision_ref |
| `verdict-content-edited` | the verdict word in the signed content, approve_with_concerns to approve | the verdict event's id (#10, 1) |
| `verdict-id-recomputed-signature-not` | the signed content's summary_hash, with the event id recomputed over it | the verdict event's signature (#10, 1) |
| `bound-resource-moved-with-the-offer` | the bound resource_url and the offer's URL, both to another endpoint | the signed args hash (#10, 2) |
| `bound-window-moved-with-the-authorization` | the bound valid_before and the authorization's validBefore, both an hour later | the signed args hash (#10, 2) |
| `unsigned-receipt-not-the-signed-one` | a denial code in the unsigned `response.receipt` only | the unsigned copy against the signed content (#10, 3) |
| `signed-receipt-with-a-denial-code` | a denial code in the signed receipt (signed again under the test key) | no denial code (#10, 3) |
| `decision-ref-not-its-preimage` | decision_ref replaced, and every place that names it follows (both events signed again) | decision_ref recomputed (#10, 4) |
| `offer-network-not-the-bound-chain` | the offer's network, eip155:8453 to eip155:1, and every hash of the offer recomputed (both events signed again) | network and asset against the bound chain and token (#10, smaller points) |

Where a change touches signed content, the event is signed again under a test key made from a public label
(`TEST_LABEL` in `build_corpus.py`), so a checker that does not pin the author's key still has to find the change itself.
Each case keeps the reader's full list of failed checks (`reader_failed`), so a refusal can be read.

## v1: two more cases

`x402-delivered-resource-v1` is v0, byte for byte, and two more cases, built the same way under the same test key. They
were proposed on 2026-12-05 and kept out of v0, because the author's `check.py` at 358ece05 did not test what they change
and whether it should was the author's call. The author chose to test both (`check.py` at cbf7e6ad, 2026-12-05: the
published key is pinned, and the EIP-3009 signer is recovered offline) and asked for them as v1:

- `signed-end-to-end-under-another-key`: both events signed again under the test key, which the content names wherever it
  names the key. Only a comparison with the key the author publishes for pinning (`keys/governance-pubkey.json`) finds it.
- `authorization-signature-not-the-payer`: one byte of the EIP-3009 signature changed, so the EIP-712 signature no longer
  recovers the payer. Offline, only a check of that signature finds it (with `--rpc`, the chain's AuthorizationUsed does).

`python3 -I build_corpus.py --proposed DIR` still writes these two, one directory each. v0 stays as it is for a workflow
pinned to it; to take v1, move the pin and name `x402-delivered-resource-v1`.

## Running a checker on the cases

The board refers to the corpus as parse `batch_receipt_referee` (`tools/tsunagi/receipt_corpus.py`): it writes each case's
five files, and the checker answers accepted or refused. A checker that reads the files from its own directory, as the
author's `check.py` does, runs through `tools/tsunagi/adapters/receipt_dir_batch.py`, which runs it unchanged, offline, in
a copy of its directory per case: exit 0 is accepted, 1 refused, an exception an error.

In your own CI, with the reusable workflow pinned to a commit of this repository:

    jobs:
      vectors:
        uses: ogasurfproject-jpg/horizon-shield/.github/workflows/tsunagi-conformance.yml@<full commit sha>
        with:
          corpus: x402-delivered-resource-v1
          command: python3 -I {board}/adapters/receipt_dir_batch.py {in} {out}
          working-directory: examples/payment-receipt/delivered-resource
          sparse-checkout: |
            /examples/payment-receipt/delivered-resource/

On your machine, from a clone of this repository:

    python3 tools/tsunagi/ci_run.py --corpus x402-delivered-resource-v1 --impl-dir /path/to/your/checkout \
      --cwd examples/payment-receipt/delivered-resource --command "python3 -I {board}/adapters/receipt_dir_batch.py {in} {out}"

## What a pass shows, and what it does not

A pass shows that the checker, at that commit, accepts the recorded receipt and refuses each changed copy, as the outside
reader does. It does not show that it refuses for the same reason, that it would refuse a change no case makes, or
anything the receipt itself does not show: whether the delivered bytes are a correct answer, whether the seller sent them,
or anything on chain. The corpus is public, so a checker could be written to the answers; the cases are a regression check
for the properties the README claims, not a secret test.
