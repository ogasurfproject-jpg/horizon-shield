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

On the TSUNAGI board it is the row `hs-trace-anchor-reader`, beside TRACE's own check (`agentrust-trace-tests`), on TRACE's
27 anchor inclusion vectors (`trace-anchor-inclusion-v1`), and the board compares the two row by row.

`hs_trace_anchor_test.py` checks it against those 27 vectors, rebuilds the positive vectors' roots and paths with a tree of
its own (the recursive split of RFC 6962), checks section 1's escaping rule by rule and against Python's `json.dumps` on 600
random claims, and runs section 5.1 on every leaf of every tree from 1 to 40 leaves, each proof changed one way at a time.
