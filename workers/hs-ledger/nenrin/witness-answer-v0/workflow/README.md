# A nightly witness, run from your own repository

`furui-witness-nightly.yml` is for an outside witness who wants the steps in PROCEDURE.md ("A FURUI day record") to run by themselves every night. Copy it into `.github/workflows/` of a repository you own. It is not run from this repository.

What it does once a day (02:23 UTC, or by hand for a chosen day):

1. Takes `witness_answer_v0.py` from this repository at a pinned commit and checks its sha256, and installs `nenrin-verify` at a pinned version.
2. Recomputes every leaf of yesterday's FURUI day record with `nenrin-verify furui-day`, from the public runner and ledger only. If any leaf fails, it stops and signs nothing.
3. Builds the answer with your public key, signs the preimage with openssl, checks the answer against the key your `key_url` serves (`verify --fetch`), then signs the intake record and POSTs it to `https://ledger.horizonshield.dev/witness`. The run prints the address where anyone can read it back.

What you set: the secret `WITNESS_KEY_PEM` (your Ed25519 private key, PKCS#8 PEM) and the variables `WITNESS_NAME` and `WITNESS_KEY_URL` (an https URL on your own domain or `<you>.github.io`). The workflow asks for no permissions (`permissions: {}`), checks out nothing and uses no third-party action. The key is written only to the runner's temp folder with mode 600 and removed at the end of the step.

The two `limits` lines are a starting point. Change them to your own words: they are what your signature says the answer does not establish.

Checked here: the signing half (build, openssl signature, `verify` against a key document, the intake body) with a throwaway key and leaf outputs in the `nenrin-furui-check-v1` shape. Not checked here: the first real run against the live runner and ledger. That is your first run, and if it fails, please tell us in an issue.
