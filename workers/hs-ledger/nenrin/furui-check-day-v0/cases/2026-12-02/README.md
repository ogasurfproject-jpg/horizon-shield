# One FURUI day, checked from its public bytes: an accepted version and rejected versions

This folder lets anyone check one day of FURUI check records the way a verifier who holds only hashes would. It needs
Python 3 and nothing else. The day has three parts:
- an RFC 6962 Merkle tree over the day's signed check envelopes;
- a day record that signs the tree's root and the number of leaves;
- an audit path for each leaf.

The day is 2026-12-02 (UTC). It holds 5 leaves. The day record's root is
`ad33f1a9f029723e7f25520137a61283622408900a3f1def2d54d53d0a47e3d5`.

For this case we kept a copy of the 5 envelopes of this one day. The runner's 7 days are unchanged: the runner still
serves each day's leaves for 7 days and then keeps only the day record and its root.

## What is here

| path | what it is |
| --- | --- |
| `raw/day.json` | the day record as the ledger served it on 2026-12-03 at 11:48 UTC: `https://ledger.horizonshield.dev/furui-check-day/0285370dc15f412fb1e0d0b1366b95e86c6de7898e41dcc13d2dcc51843148d4` |
| `raw/leaf0.json` to `raw/leaf4.json` | the five leaves as the runner served them, each with its envelope and audit path: `https://furui.horizonshield.dev/furui/day/2026-12-02/leaf/<i>` |
| `raw/keys.json` | the signing keys the ledger serves: `https://ledger.horizonshield.dev/.well-known/furui-check-keys.json` |
| `refused/<version>/` | the rejected versions, each in the layout of `raw/` (see below) |
| `check_case.py` | the checker. It uses the standard library only, and its own Ed25519 following RFC 8032 section 6, tested on RFC 8032 section 7.1 TEST 1. |
| `EXPECTED.json` | what `check_case.py cases raw` printed when this folder was made |
| `SHA256SUMS` | SHA-256 of every file here except itself, in the form `shasum -a 256 -c` reads |

The files under `raw/` are the bytes exactly as served. The runner served the leaves until 2026-12-09, as it does for
every day.

## Run it

```sh
shasum -a 256 -c SHA256SUMS                  # every line OK
python3 -I -B check_case.py selftest         # RFC 8032 TEST 1 and RFC 6962 tree shapes: SELFTEST ok (0 failed)
python3 -I -B check_case.py check raw        # the day as published: VERDICT accepted
python3 -I -B check_case.py check refused/R2_leaf0_decision_stop   # VERDICT rejected, and the lines marked NG say why
python3 -I -B check_case.py cases raw > mine.json
cmp mine.json EXPECTED.json                  # no output when your run agrees
```

`check_case.py` reads only the files you give it. It never opens the network.

`check DIR` reads `day.json`, `keys.json` and every `leaf<i>.json` in DIR, and checks each leaf at the position its
file name gives (`leaf3.json` at position 3). `write-cases raw OUT` writes the rejected versions again, the same as
`refused/`.

## What is computed

- The day record:
  - `sha256(record_canonical)` is the identifier the ledger serves the record under (`0285370d...`);
  - `record_canonical` is in canonical form;
  - its Ed25519 signature is over `furui-check-day-v0\n` followed by the canonical record without `signatures`,
    checked with the key `runner-1` in `keys.json`.
- Each leaf:
  - `leaf_sha256 = sha256(0x00 || canonical(envelope))`;
  - its audit path folds to the root at its position (RFC 6962; the algorithm of RFC 9162 section 2.1.3.2);
  - the envelope's Ed25519 signature is over `furui-check-signed-v1\n` followed by
    `canonical({schema, check, signer})`.
- The whole day: the RFC 6962 root of all leaves in position order equals the record's root, and their number equals
  the record's `n`.

The canonical form is musubi-canonical-v0, as stated in `workers/hs-ledger/nenrin/provenance-v0/VERIFIER.md`,
section 2:
- integers in the safe range are written as their shortest decimals;
- strings use the escapes `\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t` and lowercase `\u00xx` below U+0020, and every
  other character is written raw;
- object keys are sorted by code point;
- no whitespace is added.

## The versions

Each rejected version changes one thing in `raw/` and keeps every other byte of every file as it is.

| version | what was changed | what fails |
| --- | --- | --- |
| A (`raw/`) | nothing | nothing (accepted) |
| `R1_drop_leaf0` to `R1_drop_leaf4` | one leaf file left out | the count (4 of 5) and the root rebuilt from the remaining leaves. Each remaining leaf's own audit path still reaches the root. |
| `R2_leaf0_decision_stop` | in `leaf0.json`, the envelope's `"decision":"pass"` becomes `"decision":"stop"` (4 bytes; `stop` is one of the words an envelope may carry) | that leaf's hash, the envelope's hash, its audit path, its signature, and the root rebuilt from all leaves |
| `R3_swap_leaf0_leaf1` | the contents of `leaf0.json` and `leaf1.json` swapped | both audit paths at the swapped positions, and the root rebuilt in the new order |

R1 shows why the signed count matters. A holder can still prove that their own leaf is in the set, but the omission
shows only when the leaves are counted against the signed `n` or the root is rebuilt from all of them.

R2 is refused by the hashes and the signature, not by the shape: the changed envelope is still well formed.

## Two checks that decided differently on the same day

Leaves 1 and 2 were checked at the same Bitcoin height (978423), under the same rules digest and the same contract
digest:
- leaf 1's `decision` is `pass` (`stage_reached` 4);
- leaf 2's `decision` is `stop` (`stage_reached` 3).

Both are in the same signed root, so a verifier holding only hashes can show that each decision was recorded. It
cannot learn the content that was checked.

## What this does not establish

- That the day record is anchored in Bitcoin. When these bytes were taken, the ledger answered the record as
  `pending_anchor`, and `check_case.py` does not check the anchor.
- That the envelopes have the closed shape the runner promises. `check_case.py` does not check the shape.
- That the key in `keys.json` was the runner's key at the time. The key document is taken as served.
- That any check was right. A signature says the runner signed the envelope, not that its decision was correct.
- That the five leaves are the only checks the runner made that day. The signed count says what the runner committed
  to; it does not prove that nothing was left out before signing.
