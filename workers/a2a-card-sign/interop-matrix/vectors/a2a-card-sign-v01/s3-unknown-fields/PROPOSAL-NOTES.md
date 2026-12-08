# s3 supplement: two cases asked for on a2aproject/A2A#2122 (folded)

Two cases the pre-supplement `s3-unknown-fields` group did not isolate. Folded into that
group on 2026-12-09 on the request in a2aproject/A2A#2122: the four vectors sit beside this
note, `MANIFEST.json` counts them (`unknown_fields` 13 → 17, `total` 44 → 48), and
`make_vectors.py` rebuilds them byte for byte in place (`JCS_BIN=<jcsc> python3 make_vectors.py`;
`jcsc` is gowebpki/jcs built as a stdin→stdout filter).

## Why these two

- The existing pairs (`S3-001` / `S3-002` and the rest) move **three** legacy v0.3 keys at
  once (`url`, `protocolVersion`, `preferredTransport`). A verifier could match them for
  the wrong reason — "these are the old 0.3 keys" rather than "these are fields outside
  the schema".
- `S3-007` places an unknown key inside a repeated element, but only one container below
  the top. A verifier that drops unknown keys at the top level, or only outside known
  message types, is not separated by it.

## The two cases (each a twin pair)

| id | case | signed form | bytes | sha256 | accept_under |
|---|---|---|---|---|---|
| `S3-G-014` | `single_unknown_top_level` | served (retain) | 454 | `ab5eb96ff1a3cc0d…` | `unknown-retain` |
| `S3-G-014E` | same card | exclude | 434 | `d2988a6544f23a9f…` | `unknown-exclude` |
| `S3-G-016` | `unknown_three_levels_down` | served (retain) | 512 | `e5631e4c44859c1c…` | `unknown-retain` |
| `S3-G-016E` | same card | exclude | 489 | `9cc8e6ec41c5e158…` | `unknown-exclude` |

`S3-G-014` is the 1.0-shaped base card plus `"x-lease": "lease-2"` — one unknown top-level
string, everything else in schema, so the two signed preimages differ in exactly
`x-lease` and nothing else.

`S3-G-016` is the same base card plus `capabilities.extensions[0] = {"uri": "…", "x-ext-note": "depth-3"}`.
The unknown leaf sits under object → array → object: parent in schema, grandparent in
schema, only the key is not. The exclude form drops the single leaf and keeps the
extension element with its in-schema `uri`, so again the pair differs in one leaf.

Leaf deltas, computed rather than asserted:

    S3-G-014  vs S3-G-014E : only_in_served=['x-lease']                           454 vs 434 bytes
    S3-G-016  vs S3-G-016E : only_in_served=['capabilities/extensions[0]/x-ext-note']  512 vs 489 bytes

`S3-G-014E`'s canonical bytes are byte-identical to the base card the current group signs
(sha256 `d2988a6544f23a9f…`), which is the expected result and a small check that the
generator is not inventing a form.

## Signatures

Same published test key (`testkey_jwks.json`, kid `hs-interop-test-v1`), same reference
signer: ES256 over the JWS signing input `protected || '.' || b64url(JCS)`, RFC 6979
deterministic k. Before generating anything, the signer was run against `S3-001`: it
reproduces that vector's `canonical_utf8_hex` byte for byte, its `protected` header, and
its signature byte for byte.

Both scripts here are pure Python except for one thing: RFC 8785 bytes come from
`gowebpki/jcs` v1.0.1 — the corpus' own listed oracle — built as a stdin→stdout filter and
named by `JCS_BIN`. Regeneration is idempotent; re-running it reproduces the four files
byte for byte.

    (cd .../jcs-go && go build -o jcs .)          # or any binary that canonicalises stdin
    JCS_BIN=$PWD/.../jcs python3 refsign.py --selftest \
        ../../a2a-card-sign-v01/s3-unknown-fields/S3-001.json
    JCS_BIN=$PWD/.../jcs python3 make_vectors.py  # rewrites the four vectors in place

`refsign.py --selftest` expects a vector signed over its served form, which is why it is
pointed at `S3-001` rather than at an `…E` file here: the `E` half of each pair is signed
over the exclude form, so its signature is not supposed to match the served bytes.

## What a2a-go does with them

Measured with the `go-shapes` adapter next door (`a2a-go/v2` at `1f826801fc88`):

| | served bytes (resolution path) | parse then marshal |
|---|---|---|
| `S3-G-014` | accept | reject |
| `S3-G-014E` | reject | accept |
| `S3-G-016` | accept | reject |
| `S3-G-016E` | reject | accept |

Each pair splits 1/1 between the two caller shapes, which is the point: with these two
cases a nightly column cannot report one reading as "what Go does" without saying which
bytes it handed the verifier.

## Folding them in

Add the four files to `vectors/a2a-card-sign-v01/s3-unknown-fields/`, add their paths to
`MANIFEST.json`'s `vectors` list, and raise `counts.unknown_fields` from 13 to 17 (and
`counts.total` by 4). `score.py` needs no change: it selects the group by
`"axis": "unknown-fields"` and derives expectations from `accept_under` / `reject_under`.
No existing vector, byte or digest is touched — in particular the pairs the group already
has stay as they are, so any published per-vector result for them still holds.
