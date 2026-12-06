# The two files of the cases that changed at b2f7257

Copied byte for byte from [babyblueviper1/invinoveritas@b2f7257](https://github.com/babyblueviper1/invinoveritas/tree/b2f72579c396d9018ac7a8bc73105637df90a78c/examples/payment-receipt/check-payment-cases)
(2026-12-06), Apache-2.0, (c) babyblueviper1 (`../source/LICENSE`, the same bytes at both commits).

Between d860b8dc (`../source/`, check-payment-v0) and b2f7257, two files of the cases changed and nothing else in them:

| file | change |
|---|---|
| `cases.json` | the corpus is named check-payment-v1; the seven cases are the same |
| `accept-variable-price-reviewed/expected.json` | reviewed is UNSCOPED, not VERIFIED: the verdict came first, but no bound args are given, so nothing shows it was for these terms (the author's rule since 7d7acd8) |

Every other file of check-payment-v1, the transaction hashes, the recorded RPC answers, the verdicts, the bound args and the
other six expected answers, is the same bytes as in `../source/`, and `../build_corpus.py` pins each one by sha256 for both
corpora. This README is the only file here that is not the author's.
