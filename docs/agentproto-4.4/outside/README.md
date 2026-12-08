# An outside reader of the Section 4.4 example

`reader_4_4.py` is a reader of this example written outside our company, by Konrad Gruszka (b7n0de), from the README
and `ADMISSION.md` alone. It reads the four cases and the live pair with its own canonical bytes and digests, and
Ed25519 from pyca/cryptography. He sent it on 2026-12-08 under the MIT licence. It is kept here byte for byte as he
sent it, licence notice included:

    sha256  ac1d84f0746e1de83bf85a5759972a097daf4c9924c92264ecbbaa26b80d37f8  reader_4_4.py

The `outside-reader` job of `.github/workflows/agentproto-44.yml` runs it on every change to the example, with
Python 3.12 and pyca/cryptography 46.0.7, after checking that sha256. It runs with a read-only token and no secrets.

The reader exits 0 whatever it finds and reports each check on its own line, so the job does not take its exit status
as the result. `judge.py` reads the output and requires every line the example should give: the manifest, the four
keys, the grant chain, the four cases, the counter-checks (the evaluated digest belongs to C-17 alone, and a changed
target breaks the signature of execution A), and for the live pair the contract digest, the admission's decision,
each signature, the binding, the nonce, the header view, and each anchor starting from the canonical record with its
signatures rather than from the signed bytes. `judge_test.py` checks `judge.py` on outputs written in the reader's own
line formats.

What the reader does not do, as its author lists it: it checks each area the README lists for the daily run without
reproducing every step of `check.py`, and does not recompute the decision with `clause_eval_v0.py`. It does not run
`check.py`, `gen_records.py` or `fetch_headers.py`. It takes the door's key from the example's own files, without
fetching it from the domain. It checks the contract signatures against the keys in the contract itself. It does not
establish that the headers are on the chain with the most work.
