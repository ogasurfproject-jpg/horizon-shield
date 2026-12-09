# This project's TRACE readers

## The anchor reader

`hs_trace_anchor.py` answers TR-ANC-002 for a TRACE Trust Record: whether a claim is proven included in the batch whose
root a registry entry commits to. It is written from TRACE Registry Anchor Format v1 (`spec/registry-anchor-v1.md` in
[agentrust-io/trace-spec](https://github.com/agentrust-io/trace-spec) at commit e349f18f, CC BY 4.0), sections 1 to 3,
5.1 and 6, with the Python standard library only, and shares no code with TRACE's conformance suite (`trace-tests`) or
with the JavaScript cross-check beside TRACE's vectors.

```sh
python3 hs_trace_anchor.py claim.json receipt.json entry.json    # prints pass or fail and why; exit 0 or 1
python3 -I hs_trace_anchor_test.py                                # the checks below, offline
```

What it reads, in order: the registry entry the verifier holds (section 4: `ts`, `merkle_root`, `leaf_count`, `producer`,
`batch_id`); the receipt (`leaf_index`, `audit_path`, and, where the receipt carries them, a `merkle_root` and `leaf_count`
that must be the entry's, section 6); the claim's canonical bytes (section 1, with the profile's refusals: a claim that is
not an object, a number that is not an integer, an integer past 2^53-1, an unpaired surrogate); then the algorithm of
section 5.1, step by step. Any failure is a fail; there is no partial success.

What it does not check: the claim's signature (section 5.2), the rest of a record's conformance, which entry a record's
`transparency` value names (section 6 says that link is not yet defined), and the registry's append-only property
(section 4).

`registry_batch_inclusion(input)` reads one `batch_inclusion` input of the TRACE registry's portable verifier corpus
(`conformance/verifier-v1.json` in [agentrust-io/trace-registry](https://github.com/agentrust-io/trace-registry) at
7eab4ee4, with its README): the claim, `leaf_index`, `leaf_count`, `audit_path` and `root`, each hash as 64 lowercase hex
digits with no `sha256:` prefix, and `canonicalization_id`, the anchor-leaf construction the input declares. The registry
registers two (its `docs/anchor-format.md`): `sorted-key` is section 1 above, and `as-transmitted` is the exact bytes the
producer sent (`raw_hex`), hashed unchanged, which this reader also requires to read as the very claim handed with them
(one UTF-8 JSON value, no member name twice, a boolean not a number, an integer not a float). Any other construction, or
none, is refused, and the replay is section 5.1's.

On the TSUNAGI board it is the row `hs-trace-anchor-reader`: on TRACE's 27 anchor inclusion vectors
(`trace-anchor-inclusion-v1`), beside TRACE's own check (`agentrust-trace-tests`) and the TRACE registry's verifier
(`agentrust-trace-verify`), and on the registry corpus's 16 batch inclusion cases
(`trace-registry-verifier-v1/batch_inclusion`), beside the registry's own adapter. The board compares each pair case by
case.

`hs_trace_anchor_test.py` checks it against those 27 vectors, rebuilds the positive vectors' roots and paths with a tree of
its own (the recursive split of RFC 6962), checks section 1's escaping rule by rule and against Python's `json.dumps` on 600
random claims, and runs section 5.1 on every leaf of every tree from 1 to 40 leaves, each proof changed one way at a time.
Then it checks the registry's 16 batch inclusion cases, rebuilds their two- and three-leaf trees, and changes the
transmitted bytes and the inputs one way at a time.

## The signature reader

`hs_trace_signature.py` checks a TRACE record's embedded signature and the TRACE registry's producer-key check. It is
written from TRACE v0.2 (`spec/trace-v0.2.md` at e349f18f), section 3.2.2, from RFC 8785 (JCS), RFC 8032 (Ed25519) and
RFC 4648, and from the registry's producer-key schema (`schema/producer-key.schema.json`) and the corpus's README
(agentrust-io/trace-registry at 7eab4ee4), with the Python standard library only: JCS and Ed25519 verification are written
in the file, and it shares no code with `trace-verify` or `trace-tests`.

```sh
python3 hs_trace_signature.py claim.json producer-key.json    # prints accepted or refused and why; exit 0 or 1
python3 -I hs_trace_signature_test.py                          # the checks below, offline
```

`registry_producer_signature(input)` reads one `producer_signature` input of the registry's corpus: the claim must name the
selected `producer_id` as its `producer` and carry a `signature` string; exactly one registered key must have that
`producer_id`, an Ed25519 OKP JWK whose `x` is the canonical unpadded base64url of 32 bytes; the signature must be the
canonical unpadded base64url of 64 bytes; and it must verify under RFC 8032 section 5.1.7 over the JCS form of the claim
without `signature`. JCS refuses what section 3.2.2 refuses: an integer outside -(2^53-1) to 2^53-1, a number that is not
an integer, an unpaired surrogate. It does not check freshness (`iat`), revocation (section 3.2.3), a key's
`active_since`, or whether a registered key belongs to who it says.

`record_signature(record)` checks a record's embedded signature under the key the record itself carries in `cnf.jwk`,
which must be a public Ed25519 OKP JWK (one carrying private key material is refused), over the JCS form of the record
without `signature`. Whether that key is the producer's is not its question; `registry_producer_signature` is the check
against a registered key.

On the TSUNAGI board it is the row `hs-trace-signature-reader`, on the registry corpus's 4 producer signature cases
(`trace-registry-verifier-v1/producer_signature`), beside the registry's own adapter, and on TRACE's 4 canonicalization
vectors (`trace-canonicalization-v1`), beside TRACE's own TR-SIG check; the board compares each pair case by case.

`hs_trace_signature_test.py` checks Ed25519 against RFC 8032's tests 1 to 3, each changed one way at a time (S plus the
group order included), JCS against the rules above, base64url's canonical form, and the registry's 4 cases with inputs
changed one way at a time. It checks TRACE's 4 canonicalization records: each verifies under its `cnf.jwk`, the bytes of
each `json.dumps` form the vector names differ from its JCS bytes and do not verify, and each record changed one way is
refused. Where `rfc8785` and `cryptography` are installed, as in the board's jobs, it also compares JCS
bytes with `rfc8785` on 1000 random objects and Ed25519 verdicts with `cryptography` on 100 random keys.

## The policy reader

`hs_trace_policy.py` answers TR-POL-003: does the policy bundle a TRACE record cites at `policy.policy_uri` hash to the
digest `policy.bundle_hash` declares? It is written from TRACE v0.2 (`spec/trace-v0.2.md` at e349f18f, section 3.3 step 5
and section 4.3), the claim schema's policy block (`schema/trace-claim.json`), RFC 3986, and the README of TRACE's
policy-resolution vectors, with the Python standard library only. It shares no code with `trace-tests`; TRACE's
`tr_pol.py` was opened only after the reader gave the 13 statuses, to write the board's adapter for it.

```sh
python3 hs_trace_policy.py record.json --policy-dir DIR [--expected-policy-hash sha256:...]   # pass, fail, skip or unverified
python3 -I hs_trace_policy_test.py                                                            # the checks below, offline
```

In order: no `policy_uri` is skip; a `bundle_hash` that is not `sha256:` and 64 or `sha384:` and 96 lowercase hex digits,
or a `policy_uri` that is not an absolute URI (a scheme, then only the characters RFC 3986 allows) is fail, with no
resolver at all; the verifier's expected policy hash in the same algorithm as `bundle_hash` is compared before any
resolver; with no resolver the rest is skip; a URI the manifest does not route, or a route to a file that is not there,
is unverified; then the bundle's bytes are hashed and compared, and an expected hash in the other algorithm is compared
over the same bytes. The manifest (`resolutions.json`) is checked for form when it loads (string to string, relative,
no `..`), and a missing file is found only when it is read.

On the TSUNAGI board it is the row `hs-trace-policy-reader`, on TRACE's 13 policy-resolution vectors
(`trace-policy-resolution-v1`), beside TRACE's own TR-POL-003 check (`agentrust-trace-tests`); the board compares the two
case by case.

`hs_trace_policy_test.py` checks the 13 vectors, that the declared digests are the digests of the pinned bundles, and each
rule on inputs changed one way at a time: the digest's last hex digit, its form and algorithm, the URI's scheme and
characters, both ways a bundle cannot be read, the run with no resolver, the expected hash in either algorithm, the
manifest's form, and the command line.

## The checkpoint reader

`hs_trace_checkpoint.py` checks the TRACE registry's MMR checkpoints: an MMR inclusion proof, an MMR consistency proof, and
a checkpoint's signature under a pinned key. The MMR is written from the MMR profile the registry builds on
(`draft-bryce-cose-receipts-mmr-profile-03`, now `draft-ietf-scitt-receipts-mmr-profile`) as
`draft-mih-scitt-checkpointed-local-log-02` and its known-answer vectors use it: node positions, `index_height`, `peaks`,
`included_root`, a leaf's value SHA-256(0x00 || body_digest), and every interior node SHA-256(be64(index + 1) || left ||
right). The checkpoint and the proofs' shapes come from the registry's `docs/mmr-checkpoint.md` and
`schema/registry-entry.schema.json`, what the key signs from `docs/evidence/witness-2026-09-07/README.md` (the ASCII
lowercase SHA-256 hex digest of sorted-key compact JSON over `v`, `kind`, `log_id`, `mmr_size`, `root`, `prev_size`,
`prev_root`, `key_id` and `timestamp`), and the corpus from its README (agentrust-io/trace-registry at 7eab4ee4).
`trace-verify`'s `src/trace_verify/_mmr.py` and `_checkpoint.py` were read beside them, and are the only source for two
constructions the documents leave unwritten:

- the root bags the peaks right to left (`docs/mmr-checkpoint.md` names it `root_from_peaks`): while two or more remain,
  the rightmost R and the one before it L become SHA-256(R || L); an empty MMR's root is 32 zero bytes;
- the signing body's JSON writes strings as Python's `json.dumps` does by default, everything outside U+0020 to U+007E as
  `\u` escapes, so a `log_id` outside ASCII is signed in its escaped form, not as the raw UTF-8 that RFC 8785 would write.

The key signs the 64 hex characters as ASCII bytes, not the body and not the 32-byte digest. The reader uses the Python
standard library only, takes its Ed25519 from `hs_trace_signature.py` beside it, and shares no code with `trace-verify`.

```sh
python3 hs_trace_checkpoint.py case.json    # one corpus case, {"operation", "input"}; accepted or refused and why; exit 0 or 1
python3 -I hs_trace_checkpoint_test.py      # the checks below, offline
```

`registry_mmr_inclusion(input)`, `registry_mmr_consistency(input)` and `registry_checkpoint_signature(input)` each read one
input of that operation. Inclusion needs a complete MMR size, a leaf index below its leaf count, a proof with exactly the
registry's members whose witness climbs from the leaf to its peak, one sibling per level, and peaks on either side that bag
with the reached peak to the root. Consistency needs both sizes complete, old peaks and new peaks that bag to the two
roots, and a path from each old peak to the new peak above it. A checkpoint must be what the schema's `mmr_checkpoint`
allows (all ten members, no others but `consistency_proof`, lowercase hex), its `key_id` must be the pinned
`trusted_key_id`, and its signature must verify as above. It does not check a checkpoint's place in a chain, whether
`mmr_size` is a complete size, or whether the pinned key is the registry's. Outside the corpus it is stricter than
`trace-verify` where the documents say more: sizes up to 2^64 - 1 (the be64 position) where `trace-verify` stops below
2^50, the schema's lowercase hex where `bytes.fromhex` also takes upper case, and a checkpoint without `prev_root` or with
other members refused.

On the TSUNAGI board it is the row `hs-trace-checkpoint-reader`, on the registry corpus's 3 `mmr_inclusion`,
2 `mmr_consistency` and 3 `checkpoint_signature` cases, beside the registry's own adapter, and the board compares the two
case by case. With the anchor reader on `batch_inclusion` and the signature reader on `producer_signature`, every group of
the registry's corpus has a reader written by a different author beside the registry's own.

`hs_trace_checkpoint_test.py` rebuilds the 21-entry log of the CLL -02 known-answer vectors, which are generated from the
draft text and not from an implementation (`action-state-group/checkpointed-local-log` at 43300c3c, copied by the registry
into `tests/fixtures/cll-02/`), from the conventions they state, and checks that its 39 node values and its 22 sizes'
commitments hash to the vectors' own; with `CLL02_VECTORS` set to the file's path it also compares them node by node and
reads the vectors' two consistency proofs with `included_root`. It checks `index_height`, `peaks` and complete sizes against
a stack-of-peaks construction up to 1000 leaves; accepts all 231 inclusion proofs and all 253 consistency proofs of the
21-leaf log and refuses each of them changed one way at a time; reads the registry's 8 cases; compares the signing body
with `json.dumps` on 2000 random `log_id`s; and signs checkpoints itself (RFC 8032 section 5.1.6), refusing a signature over
the body written as raw UTF-8, over the body itself or over the 32-byte digest. Where `cryptography` is installed, as in
the board's jobs, its keys and signatures must be the same bytes as `cryptography`'s from the same seeds.
