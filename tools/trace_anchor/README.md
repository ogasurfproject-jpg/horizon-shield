# This project's TRACE anchor reader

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
