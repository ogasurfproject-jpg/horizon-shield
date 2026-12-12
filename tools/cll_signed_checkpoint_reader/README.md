# An independent reader of the CLL signed checkpoint

Five small Python programs that read the two vector sets named in
[checkpointed-local-log issue 272](https://github.com/action-state-group/checkpointed-local-log/issues/272)
and say, case by case, whether they reach the answer the vectors expect.

They were written from texts only: draft-mih-scitt-checkpointed-local-log-03, RFC 8032, RFC 8949, RFC 9052, RFC 9162,
RFC 9679, RFC 9964, the MMR profile's `included_root`, and the README files and JSON of the vector sets. Nothing is imported
from the checkpointed-local-log repository and none of its code was run or read (its generate scripts, reference verifiers
and the implementations in go, python, rust and ts).

## What was run

Vector set commit: `ed8cd5e00550d0aeab17df09888857c30074584b` of action-state-group/checkpointed-local-log.

| Program | Vector file | Cases | Same as the vector |
|---|---|---|---|
| `sig03_check.py` | cll-03-signature-vectors/vectors.json | 26 | 26 |
| `ed_check.py` | checkpoint-conformance-vectors/ed25519-vectors.json | 54 raw, 14 COSE | 54, 14 |
| `cp_check.py` | checkpoint-conformance-vectors/vectors.json, cose-vectors.json | 2, 2 | 2, 2 |
| `rc_check.py` | checkpoint-conformance-vectors/receipt-vectors.json | 90 | 90 |
| `oc_check.py` | checkpoint-conformance-vectors/outcome-vectors.json | 537, and 2 + 10 | 537, and 2 + 10 |

The output of each run is in `runs/`. The 8 `entry_hashes` of outcome-vectors.json were not checked: the set does not say
how the witness entry hash is made.

## How to run

```
python3 -m pip install cryptography dilithium-py
git clone https://github.com/action-state-group/checkpointed-local-log && git -C checkpointed-local-log checkout ed8cd5e00550d0aeab17df09888857c30074584b
V=checkpointed-local-log
python3 -I sig03_check.py $V/cll-03-signature-vectors/vectors.json
python3 -I ed_check.py    $V/checkpoint-conformance-vectors/ed25519-vectors.json
python3 -I cp_check.py    $V/checkpoint-conformance-vectors
python3 -I rc_check.py    $V/checkpoint-conformance-vectors/receipt-vectors.json
python3 -I oc_check.py    $V/checkpoint-conformance-vectors/outcome-vectors.json -v
```

Run with Python 3.13, cryptography 50.0.1 (OpenSSL 4.0.2) and dilithium-py 1.5.1. CBOR and the Ed25519 arithmetic are in
the programs themselves. `cp_check.py`, `rc_check.py` and `oc_check.py` load `ed_check.py` and `sig03_check.py` from their
own directory.

## What these numbers do and do not say

- **The second set is not in the wire form of draft -03.** Its statements carry `commitment` as a CBOR array of node values
  and `consistency_proof` as a map (`size_a`, `size_b`, `old_peaks`, `witness`, `new_peaks`), the form the draft's
  Implementation Status calls the form of -01. Read by check 4 of "Checking a Checkpoint" as -03 words it, none of the 60
  statements that a case expects to be `verified` passes. `oc_check.py` reads the older form.
- **How the older consistency proof is read here is our own reading**, stated in `consistency()` of `oc_check.py`. No text we
  read defines that map.
- **Seven readings were taken from the vectors, not from a text**: what a level of nesting is, that the limit of 10,000 is
  on the sum of elements and entries, that a NaN is accepted only as `0x7e00`, why a `crit` that repeats one label ten
  thousand times is refused, that `iss`, `sub` and the content type must not start with U+FEFF, that the leaf under a
  receipt is `SHA-256(0x00 || entry hash)`, and that the outer tag 18 is not a level. The first run of the outcome set gave
  522 of 537.
- **ed25519-vectors.json pins a stricter Ed25519 rule than the draft states.** `ed_check.py` decides every case three
  ways: with the rule of the file's note (54 and 14), with RFC 8032 Section 5.1.7 as written (45 and 6), and with OpenSSL
  (41 and 2).
- A run that agrees with a vector says the program reached the same answer on that case. It does not say the program is a
  complete verifier, and it is not a statement about the four implementations.

## Files

`SHA256SUMS` lists every file here. The five programs are the bytes whose SHA-256 the run records on issue 272 name.

AI assistance: the programs were written and run with Claude (Anthropic), working from the texts under our direction.
