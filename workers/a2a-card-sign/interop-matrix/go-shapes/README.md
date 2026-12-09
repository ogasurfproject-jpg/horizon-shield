# Go: both readings through one public API

`a2a-go` does not choose between `unknown-retain` and `unknown-exclude` in a flag. It
canonicalizes whatever bytes it is handed, and there are two places a caller can hand it
bytes:

| column | how the verifier is called | file |
|---|---|---|
| `go-served-bytes` | `Verifier.Verify(ctx, <the served JSON>, sig)` — what `a2aclient/agentcard.Resolver.parseCard` does (`resolver.go`, the call that passes `body`) | `go-served-bytes.json` |
| `go-parsed-card` | parse the served JSON into `a2a.AgentCard`, `json.Marshal` it, then verify | `go-parsed-card.json` |

The first is the path the SDK takes on its own; the second is reachable through the same
public API and is what a caller gets if it re-serializes a card before verifying. Nothing
errors or warns when the two disagree, and on the `s3-unknown-fields` group they disagree
on every vector.

Pinned: `github.com/a2aproject/a2a-go/v2 v2.9.1-0.20261207153336-1f826801fc88`
(`main` @ `1f826801fc88`, 2026-12-07). Key resolution is local: the JWKS file is served
to the SDK's own `JWKSKeyResolver` through a stub transport, so the run needs no network
and no account.

## Run

    go build -o go-shapes .
    ./go-shapes --corpus ../vectors/a2a-card-sign-v01 --jwks ../testkey_jwks.json --out out
    python3 ../score.py ../vectors/a2a-card-sign-v01 out/go-served-bytes.json out/go-parsed-card.json

`--corpus` takes a corpus root (it reads `MANIFEST.json`) or any directory of vector
JSON. The two output files are in the shape `score.py` already reads, so no scoring code
changes are needed.

## Result on the s3 group (13 vectors, 2026-12-08)

    verifier                            unknown-retain   unknown-exclude  unknown-reject
    a2a-go served bytes (resolution p   13/13 fa=0       1/13 fa=5        7/13 fa=6
    a2a-go parse then marshal           1/13 fa=7        13/13 fa=0       5/13 fa=8

Since 2026-12-09 the corpus also holds `s3-unknown-isolated`, four cards on the same axis
(by kuangmi-bit, from a2aproject/A2A#2122), so `score.py`'s s3 table counts 17. On those 17,
with a2a-go at `1f826801fc88` (run 48186519153):

    verifier                            unknown-retain   unknown-exclude  unknown-reject
    a2a-go served bytes (resolution p   17/17 fa=0       1/17 fa=7        9/17 fa=8
    a2a-go parse then marshal           1/17 fa=9        17/17 fa=0       7/17 fa=10

Each of the two new pairs splits 1/1 between the two columns.

Byte identity was checked separately before trusting these verdicts: the served-bytes
column reproduces the corpus' published `canonical_utf8_hex` on all five retain-signed
vectors, and the parsed column reproduces it on all eight exclude-signed vectors,
including `S3-D-012` and `S3-D-013`.

The leaf delta between the two columns on the s3 group is exactly the schema-external
leaves and nothing else — `url` / `protocolVersion` / `preferredTransport`,
`provider/legalEntity`, `compensation.model` + `compensation.disclosedAt`,
`skills[0].costHint`, and `x-reserved: []` (a key with no leaf, which is why `S3-009`
moves by 16 bytes with an empty leaf diff). No default-valued field is added or dropped
by the round trip on these cards.

## What this establishes, and what it does not

- Establishes: this SDK accepts both readings through its public API; the shipped
  resolution path is the served-bytes one; the round trip is not a no-op on cards that
  carry out-of-schema fields.
- Does not establish: which reading §8.4.1 should settle on. If the wording settles on
  exclude, the change lives in what the resolver hands the verifier (or in a step that
  canonicalizes from the parsed card), not in a verifier flag.
- One SDK at one commit, one corpus, one key. `go-parsed-card` is not a path the SDK
  takes internally; it is measured because it is reachable and it produces the opposite
  verdict.
