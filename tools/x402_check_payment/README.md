# check-payment-v0: seven EIP-3009 payments, settled and reviewed, offline

The cases are the author's: [babyblueviper1/invinoveritas, `examples/payment-receipt/check-payment-cases` at d860b8dc](https://github.com/babyblueviper1/invinoveritas/tree/d860b8dc0e539dc7c9a888e2600196a94804ad4c/examples/payment-receipt/check-payment-cases)
(2026-12-06). Each is one EIP-3009 payment on Base: the transaction hash, every RPC answer the author's
`check_payment.py` reads for it as recorded on 2026-12-06 (`rpc.json`, written with `--record`, replayed with `--replay`),
and where the case has them the verdict that reviewed the payment and the buyer's bound args. The author asked for them as
a TSUNAGI corpus, with a live-RPC reading, if any, scored as a separate row so that a node outage never reads as a
disagreement.

This directory is that corpus and HORIZON SHIELD's own reader of it.

| file | what it is |
|---|---|
| `reader.py` | this project's reader of the payment and its verdict, Python standard library only. The hashes, RFC 8785, NIP-01 and BIP-340 are `tools/x402_receipt/reader.py`'s; the two event topics are computed here from their signatures with Keccak-256. It shares no code with the author's `check_payment.py`, takes the same command line and prints the same two lines. `--selftest`: known values |
| `source/` | the seven cases, `cases.json` and the author's `LICENSE`, byte for byte, each pinned by sha256 in `build_corpus.py` (`source/README.md`) |
| `build_corpus.py` | builds `tools/tsunagi/expected/check-payment-v0.json` from `source/`; `--check` rebuilds it and compares, byte for byte |

## The cases

| case | settled | reviewed | what it holds |
|---|---|---|---|
| `accept-onesource-reviewed-with-args` | VERIFIED | VERIFIED | a real OneSource purchase, its verdict and the buyer's bound args |
| `accept-variable-price-reviewed` | VERIFIED | VERIFIED | a real Synap402 per-request payment and its verdict |
| `accept-unreviewed-random-payment` | VERIFIED | NOT REVIEWED | a live EIP-3009 payment on Base that settled with no verdict |
| `refuse-verdict-of-another-payment` | VERIFIED | INVALID | the OneSource verdict presented for the Synap402 payment |
| `refuse-untrusted-key` | VERIFIED | INVALID | the same verdict content signed again under a valid key that is not the published verdict key |
| `refuse-one-byte-changed-in-verdict` | VERIFIED | INVALID | one byte of the verdict content changed, id and signature kept |
| `refuse-bound-args-edited` | VERIFIED | INVALID | the bound args with the amount edited |

The answer of every case is `reader.py`'s, and the build stops unless it is the answer the author wrote in the case's
`expected.json` and unless each case built to be refused is refused for the reason it is aimed at (`AIMED` in
`build_corpus.py`). They agree on all seven. `expected.json` is not given to checkers: the batch carries only the case's
inputs.

Where the reader reads more strictly than `check_payment.py` (it changes no answer here):

- SETTLED: the recorded receipt must be the receipt of `--tx`, carry exactly one AuthorizationUsed and exactly one Transfer
  from the authorizer on the same token (`check_payment.py` takes the first of each), and the recorded block must be the
  receipt's block.
- REVIEWED, with bound args: the settlement block must also lie inside the bound validity window (`valid_after` <
  block time < `valid_before`, as EIP-3009 itself requires); `check_payment.py`'s docstring names validity among the
  things it checks against the chain, and its code compares payer, payee, amount, token and chain.

## Running a checker on the cases

The board refers to the corpus as parse `batch_payment_referee` (`tools/tsunagi/payment_corpus.py`): it writes each case's
inputs, and the checker answers settled and reviewed. A checker with `check_payment.py`'s command line runs through
`tools/tsunagi/adapters/check_payment_batch.py`, which runs it unchanged from where it is, with the case's files in a
temporary directory, as `--tx <tx.txt> --replay rpc.json --offline [--verdict verdict.json] [--args args.json]`, and reads
its SETTLED and REVIEWED lines (and checks the exit code agrees with them).

In your own CI, with the reusable workflow pinned to a commit of this repository:

    jobs:
      vectors:
        uses: ogasurfproject-jpg/horizon-shield/.github/workflows/tsunagi-conformance.yml@<full commit sha>
        with:
          corpus: check-payment-v0
          command: python3 -I {board}/adapters/check_payment_batch.py {in} {out}
          working-directory: examples/payment-receipt
          sparse-checkout: |
            /examples/payment-receipt/

On your machine, from a clone of this repository:

    python3 tools/tsunagi/ci_run.py --corpus check-payment-v0 --impl-dir /path/to/your/checkout \
      --cwd examples/payment-receipt --command "python3 -I {board}/adapters/check_payment_batch.py {in} {out}"

## What a pass shows, and what it does not

A pass shows that the checker, at that commit, gives both answers the outside reader gives on each of the seven cases,
offline, from the recorded RPC answers. It does not show that it reaches them for the same reason, that the recorded
answers are what the chain says today (they were recorded once, from one public node), anything about payments the cases
do not hold, or that a verdict's freshness beacon names a real block: the claim that the authorization was signed after
the verdict existed rests on the decision_ref preimage holding something nobody knew before the verdict, which neither
checker verifies here.
