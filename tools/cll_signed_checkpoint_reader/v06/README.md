# The CLL signed checkpoint reader, v06: draft -06

This folder is the reader of the parent folder brought to
draft-mih-scitt-checkpointed-local-log-06. The five programs of the parent folder and its `SHA256SUMS` are unchanged: they
are the bytes whose SHA-256 the run records on
[checkpointed-local-log issue 272](https://github.com/action-state-group/checkpointed-local-log/issues/272) name.

Written from texts only: draft -06 (`spec/draft-mih-scitt-checkpointed-local-log-06.md`, sha256 `c8e298da...` at the commit
named below; the reader of 27 December was written from `51cecc7b...`),
draft-ietf-scitt-receipts-mmr-profile-01, RFC 8032, RFC 8949, RFC 9052, RFC 9162, RFC 9679, RFC 9964, and the README files
and JSON of the vector sets. Nothing is imported from the checkpointed-local-log repository and none of its code was run or
read (its generate scripts, reference verifiers and the four implementations).

## What changed from v1, and why

| Program | -06 text | v1 | v06 |
|---|---|---|---|
| `sig03_check.py` | "Ed25519 verification": for -19 and -8, reject a public key or an R that is not a canonical encoding or is of small order, and an S that is not less than L; check the cofactorless equation | Ed25519 through OpenSSL, which accepts a small-order public key | the strict rule of `ed_check.py`. `test_v06.py` builds a signature with no private key (public key and R the identity point, S = 0): v1 accepts it, v06 refuses it. The same with a key of order 8 |
| `sig03_check.py` | "Checking a Checkpoint", checks 1, 2, 4 and 8 | signature rules only, and `main()` stopped on a payload that is not deterministic | the checks after the signature rules, with N = 48 under the CNSA 2.0 profile; the run no longer stops |
| `oc_check.py` | "A verifier that also reads the form of -01 does so outside this document, and MUST NOT report such a checkpoint as verified under it" | read the -01 form only (`commitment` an array of peaks, a map-shaped proof) | reads the -05 and -06 form (`commitment` the peaks concatenated, check 4; `consistency_proof` the MMR profile's proof, check 8). A statement of the -01 form is answered `earlier-form`, never `verified` |
| `oc_check.py` | "A verifier MUST NOT reject a checkpoint for the characters in `iss` or `sub`, and compares them byte for byte" | refused a leading U+FEFF | refuses no character; a key list entry covers a statement only when its log identity is the same bytes |
| `oc_check.py` | "MUST accept ... at most 65,536 bytes in which the protected header, the payload and the unprotected header each nest at most 16 arrays, maps and tags, the outer tag 18 not counted, and each hold at most 10,000 array elements and map entries" | refused every tag; no depth limit on the protected header; no depth or count limit on the unprotected header, where it refused tags, simple values and integers outside int64 | the three limits in each of the three parts, a tag counted as a level and read as a value. Past a limit the statement is refused, which -06 allows (MAY) |
| `rc_check.py` | (receipts: the set's README) | `alg` -8 only | `alg` -8 or -19, as the README says; Ed25519 strict as in v1 |
| `ed_check.py` | the Ed25519 rule above | the same arithmetic | unchanged arithmetic, now cited to -06 |
| `cp_check.py` | checks 4 and 8 | | adds checks 4 and 8 to each statement: `cose_hex` passes, `pre02_cose_hex` (the -01 form) fails check 4 |

## What changed on 28 December

Draft -06 is still being written. Between `010c2645` and `41f58504` its text gained three rules, and the vector sets gained
`encoding-vectors.json` (62 cases) and 12 outcome cases.

| -06 text | The reader of 27 December | Now |
|---|---|---|
| "An integer that major type 0 or 1 can carry is not written as a bignum, and a bignum has no leading zero byte" | accepted both | refuses both, in the protected header, the payload, the unprotected header and `consistency_proof` |
| "`iss` and `sub` MUST each be a non-empty text string" | accepted a statement in which both are empty | refuses it |
| "`issued_at` MUST be a `date-time` ... with an upper-case `T` ..., an upper-case `Z`, a `time-second` of 00 to 59 ..., and a year from 0000 to 9999" | `oc_check.py` had the rule from the set's README; `sig03_check.py` did not look at `issued_at` | one function, used by both |

The reader of 27 December gives the expected answer on 55 of the 62 encoding cases and on 1011 of the 1017 outcome cases. All
13 differences come from the first two rows.

While writing the tests for the third row we found a mistake of our own: the pattern for `issued_at` used `\d`, which in
Python takes the digits of every script, so a year in full-width digits was read as a date. v1 has the same mistake. It is
fixed here, and a test holds it.

`mmr06.py` holds the MMR arithmetic of checks 3, 4 and 8, from the python blocks of the MMR profile (`included_root`,
`consistent_roots`, `leaf_count`, `mmr_size_for_leaf_count`), with SHA-256 or SHA-384.

Where -06 says nothing, v06 keeps the rule of the set's README, as v1 did: the outcome names `earlier-form` and
`claims-not-deterministic`, a tagged `cadence` refused, labels 5, 6, 7, 9, 11 and
12, `typ`, `crit`, integers outside int64 and simple values other than false, true and null in the protected header,
`log_size` below 2^50, a content type starting with U+FEFF, and `sub` equal to `iss` (the -01 form may use `iss#log_size`).

## What was run

Vector set commit: `41f585041cb61c959cb25e6137732aa3e092a97a` of action-state-group/checkpointed-local-log.

| Program | Vector file (sha256) | Cases | v06 same as the vector | v1 same as the vector |
|---|---|---|---|---|
| `sig03_check.py` | cll-03-signature-vectors/vectors.json (`f8c8bee6`) | 31 | 31 | 26 |
| `ed_check.py` | checkpoint-conformance-vectors/ed25519-vectors.json (`d0b9ae71`) | 54 raw, 14 COSE | 54, 14 | 54, 14 |
| `cp_check.py` | vectors.json (`e7d2813e`), cose-vectors.json (`54ca8908`) | 2, 2 | 2, 2 | 2, 2 |
| `rc_check.py` | receipt-vectors.json (`c39fd5cb`) | 95 | 95 | 94 |
| `oc_check.py` | outcome-vectors.json (`e6b88db6`) | 1017, and 2 + 10 | 1017, and 2 + 10 | 620, and 2 + 10 |
| `oc_check.py` | encoding-vectors.json (`34a04325`) | 62 | 62 | v1 does not read this form |

The output of each run is in `runs/` (`_20261228`). Python 3.10, cryptography 50.0.1, dilithium-py 1.5.1. The files
`_20261227` are the runs of the day before, at `010c264513c6088fc828afcd3c9c1830befa7410`, where the outcome set had 1005
cases and v1 reached 614 of them.

## Tests

`test_v06.py` runs five of the sets above (ed25519, cll-03, outcome, encoding, receipt) and 108 more tests, each naming the
-06 text it holds the reader to: the forged signatures, `iss` and `sub` with U+FEFF and with a decomposed accent against a composed key, the limits in each part (16
levels, 15 tags, 10,000 items, 6,000 in each of the three parts at once, 65,536 bytes), the -01 form, check 4 and check 8 on
the set's own consistency proof and on two tamperings of it, bignums in each part, empty `iss` and `sub`, and 17 forms of
`issued_at`. Tests of what v06 does past a limit are marked MAY: they check
our choice, not a requirement. Three tests show the holes of v1 that -06 names. 113 of 113 pass (`runs/TEST_OUTPUT_20261228.txt`).

Each fix was taken back one at a time (18 mutants: the OpenSSL Ed25519, no small-order check, no checkpoint checks, U+FEFF
refused, tags refused, the v1 rules for the unprotected header, a tag not counted as a level, one item count for all three
parts, the -01 form reported verified, no -06 form, no check 8, no `claims-not-deterministic`, an encoded empty array as
`prev_commitment`, a tagged `cadence` accepted, no depth limit on the protected header, receipt `alg` -8 only, no path length
check in `consistent_roots`, Unicode normalization of the log identity). Every mutant makes at least one test fail. On 28
December the same was done with 18 mutants of the new rules (no leading-zero rule, no range rule, only one of the tags 2 and 3,
the range one byte too short and one too long, tag 2 around an integer, each half of the empty `iss` and `sub` rule, `issued_at`
not read by either program, digits of every script, a leap second, each year limit, a newline after the time): all 18 fail at
least one test.

## How to run

```
python3 -m pip install cryptography dilithium-py
git clone https://github.com/action-state-group/checkpointed-local-log && git -C checkpointed-local-log checkout 41f585041cb61c959cb25e6137732aa3e092a97a
V=checkpointed-local-log
python3 -I sig03_check.py $V/cll-03-signature-vectors/vectors.json
python3 -I ed_check.py    $V/checkpoint-conformance-vectors/ed25519-vectors.json
python3 -I cp_check.py    $V/checkpoint-conformance-vectors
python3 -I rc_check.py    $V/checkpoint-conformance-vectors/receipt-vectors.json
python3 -I oc_check.py    $V/checkpoint-conformance-vectors/outcome-vectors.json -v
python3 -I oc_check.py    $V/checkpoint-conformance-vectors/encoding-vectors.json -v
python3 -I test_v06.py    $V
```

The programs load their siblings in this folder; `test_v06.py` also loads v1 from the parent folder to show its holes.

## What these numbers do and do not say

- A run that agrees with a vector says the program reached the same answer on that case. It does not say the program is a
  complete verifier, and it is not a statement about the four implementations.
- The outcome set pins no case for a tag in the protected header. v06 reads one in a label it does not know, because -06
  counts tags in the protected header's nesting; the set's README says the libraries take no tag there.
- -06 makes no check of `sub` against `iss`. The set refuses a `sub` of the form `iss#log_size` in the current form, and v06
  refuses every `sub` that is not `iss` there; no case has another `sub`.
- An empty array or map as a 17th level: the README says the libraries accept it; v06 refuses it (-06: MAY reject). No case
  pins it.
- `sig03_check.py` reads what its set needs: it refuses any tag, float or simple value in the payload. `oc_check.py` is the
  one to use for a checkpoint of any content.
- The two files `earlier-form-statements.json` and `mldsa-unordered-header.json` of the folder are not read.

## Files

`SHA256SUMS` lists every file here.
