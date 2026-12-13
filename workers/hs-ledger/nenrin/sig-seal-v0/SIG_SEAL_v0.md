# sig-seal-v0.1: one hash over a record and its signature together

Status: draft for discussion in issue 240. Nothing in the ledger writes it yet.

## Why

Some of our batches anchor the hash of a record and serve its signature beside it. The anchor then shows that the record
existed, and shows nothing about when the signature existed. alg-sunset asks that an anchor cover the record together
with its signature. A seal line does that without changing the bytes of any existing batch.

## The key id and the seal

    key_id = alg ":" hex( SHA-256( raw public key bytes ) )
    seal   = SHA-256( "nenrin-signature-seal-v1" 0x00  L(record) record  L(alg) alg  L(key_id) key_id  L(signature) signature )

`L(x)` is the length of `x` in bytes, as 8 bytes, big endian. `record` is the exact bytes the signature was made over.
`alg` is a short ASCII name: a lowercase letter or digit, then up to 31 lowercase letters, digits or hyphens.
`signature` is the raw signature bytes.

The key id is never a name. A name can be served with another key later, and once an algorithm has a date, a key can be
made to fit an old signature. A line that named its signer by a domain would then answer `covered` for that new key.
Binding the hash of the key bytes closes that.

A seal line is a JSON object with exactly four members, all lowercase hex where hex is used:

    {"record_sha256": "<64 hex>", "alg": "...", "key_id": "<alg>:<64 hex>", "seal_sha256": "<64 hex>"}

Lines go into an entry of their own, anchored like every entry. One line per signature. A record signed by two parties
has two lines.

## What a reader concludes

The reader gives the line, and as lowercase hex of even length and not empty: the record, the public key and the
signature it holds, and the algorithm name.

- `covered`: the line's four values are the ones these bytes give.
- `another-record`: the line is about other record bytes.
- `another-signer`: the same record under another algorithm name or another key.
- `another-signature`: the same record and signer, and a seal these bytes do not give.
- `malformed`: the line or the inputs are not of the shape above. An empty record, key or signature is malformed.

A line that answers `covered`, in an entry whose anchor path holds, is an anchor with `covers` equal to
`record-with-signature` in alg-sunset. The line does not say the signature verifies. That is still the verifier's work.

## What it does not do

- It does not make a signature that was never anchored old. A backfill line says the signature existed by the backfill
  block, not by the day the record was written.
- It does not hide anything. The line carries hashes only, and the signature is served where it is served today.
- The lengths and the tag are a second fence. With the record hash, algorithm and key id written out in the line and
  compared first, the only part left free is the signature.

## Changes from v0

A second reader broke v0: the key id was text, so a name could stand for any later key. It is now the hash of the key
bytes. Hex and algorithm names are pinned (v0 let one implementation read hex with spaces in it), and an empty record is
malformed.

## Files

`sig_seal.py`, `sig_seal.mjs` (written twice, standard library only), `vectors.json` (36 cases, answers by hand,
`make_vectors.py` pins the first key id and seal as text), `mutate_check.py` (thirteen wrong versions, each caught).

    python3 -I sig_seal.py vectors.json     # SAME 36 / 36
    node sig_seal.mjs vectors.json          # SAME 36 / 36
    python3 -I mutate_check.py              # MUTANTS_ALL_CAUGHT
