# Peer heads: another ledger's signed head, held in the NENRIN ledger

Two ledgers that each keep a hash chain can hold each other to their history. Each one takes the other's signed head
at intervals and keeps it in its own chain. If a peer later shows a different head for an entry it has already
signed, its own signature, kept in a chain it does not control and under a Bitcoin anchor it cannot move, shows the
change.

The first peer is invinoveritas, the verdict ledger at `api.babyblueviper.com/ledger`. It signs each chain head as a
Nostr event (kind 30078, tag `schema` = `invinoveritas.ledger_chain_head.v1`) with the BIP-340 key
`6786e18a864893a900bd9858e650f67ccc3513f248fed374b591e2ff6922fbb7` and posts it to public relays. In the other
direction it signs the end marker our `/ledger/head` serves (`entry_sha256`, the hash to hold) and posts that to
relays as `invinoveritas.witnessed_claim.v1`. `/ledger/head` changes with every new entry and carries prose, so
those bytes cannot be fetched again later; since 2026-12-17 `/ledger/head/<n>` serves the same end marker for entry
n in canonical form (keys sorted, no spaces, ASCII, no prose), the same bytes every time once n exists. A peer can
sign those, and anyone can fetch them again to compare.

## What the ledger entry holds

A `nenrin-peer-head-batch-v1` record. Each head in it keeps the event exactly as the relays returned it (`event`, a
string whose UTF-8 bytes are the served bytes), with the relays that served those same bytes (`served_by`) and when
(`taken_at`). The record is canonical JSON (sorted keys, no spaces, ASCII), and the entry's `claim_sha256` is its
SHA-256.

The first head recorded is invinoveritas entry 281 (`head_hash` 1659a3bd...ad8c, prev 04274401...668e, event
7206f167...bd9d). On 2026-12-02 at 10:18 UTC, five relays served it byte for byte the same (877 bytes, SHA-256
3899dfe8...13be): nos.lol, relay.primal.net, offchain.pub, nostr.mom and relay.nostr.net. relay.damus.io did not
have it. `fixtures/invinoveritas_281.json` is a copy.

## Check an entry

```
python3 tools/peer_head/peer_head.py check-entry --entry N
python3 tools/peer_head/peer_head.py check-entry --entry N --expect-key <your key> --event-file <an event you took from a relay>
```

One GET of `https://ledger.horizonshield.dev/ledger/N?format=json`, then offline:

1. `claim_sha256` is the SHA-256 of `record_canonical`, and the record is in canonical form.
2. For each head: `event_sha256` is the SHA-256 of the event bytes. The event has exactly the seven NIP-01 fields.
   Its `id` is the SHA-256 of the NIP-01 serialization `[0,pubkey,created_at,kind,tags,content]`. The BIP-340
   signature over that id verifies against `signer` (the peer's x-only public key), and `signer` is the one pinned
   for that peer in `peers.json`. The event carries the tag `[schema, head_schema]`. Its content names the same
   `entry`, `head_hash`, `prev_head_hash` and `chain` as the record.
   When `peers.json` pins the peer's chain rule (invinoveritas: `head_hash = sha256(content_hash + '|' +
   prev_head_hash)`), the head has to follow it. A head that carries `extends` names an earlier head of the same
   peer and the content hash of every entry since; folding them by the rule has to give this `head_hash`. The peer's
   signature on the newer head then commits to a chain that runs through the earlier one.
3. With `--event-file`, the copy you took from a relay yourself is byte for byte the bytes held here.
4. The entry's OpenTimestamps status is printed. Once it is anchored, the Bitcoin block bounds the time by which the
   peer had signed each head.

The script uses the standard library only. BIP-340 verification is written out in the file from the specification.

## What it does not say

That a peer's entries are true, or that a head is the peer's only head. A signature proves who signed, not that the
statement is right. Two signed heads for the same entry number with different hashes, one of them held here, are
what this record makes possible to show.

## Make a record

```
python3 tools/peer_head/peer_head.py record --peer invinoveritas --date YYYY-MM-DD --taken-at <UTC> \
  --served-by wss://... [--served-by wss://...] --out append_body.json event1.json [event2.json ...]
```

The event files are the bytes a relay returned for the event object (the third element of its `EVENT` frame). The
command refuses an event that does not check, and writes the body `POST /ledger/append` takes
(`claim_sha256`, `record_canonical`, `work`). The append itself needs the ledger's admin token.

`python3 tools/peer_head/peer_head.py --selftest` runs the BIP-340 vectors, the first head, and controls that each
break one rule and have to be refused (CI: core-tests).

## Every day

`.github/workflows/peer-head-anchor.yml` runs `fetch_heads.py take` once a day (02:53 UTC; on a day GitHub does not
start that run, the fallback schedule at 11:29 UTC runs it, and otherwise finds today's successful run and does
nothing). For each pinned peer it
asks every pinned relay for the peer's events, cuts each event object out of its `EVENT` frame byte for byte, and
counts a head only when two relays or more served it with the same bytes and it checks. It records:

- the peer's newest head, when its entry is above the newest one recorded for that peer;
- every pair of signed heads that contradict each other: two heads of the same peer for the same entry with different
  `head_hash`, both from the relays today, or one today against one recorded before. Both go into the ledger and the
  run turns red.

When every head between the newest one and the last one recorded is on the relays, the newest head carries
`extends` (see above): rewriting anything up to the last recorded head would break that fold. When the newest
head's chain does not run through the recorded head, it is recorded and the run turns red (a fork). When a head
in between is missing on the relays, the newest head is recorded without `extends`.

On a day a peer's head has not moved (2026-12-17), the job holds the newest recorded head again: the same signed
event, taken from two relays or more that day, in a plain `nenrin-peer-head-batch-v1` entry. A quiet day is then a row
in the ledger, and a day nobody looked is a missing row; before, both looked the same. Such a head has the same
`event_id` as one an earlier entry holds, which is how a reader tells it apart, and the index keeps the first entry
that held each head and `held_on` (date to entry). It is held once a UTC day; a day a peer cannot be read from two
relays holds nothing and the run is red. The job appends the body, reads the entry back with `check-entry`,
and keeps the body in `ops/peer_heads/<date>-<n>.json` and the entry number in `ops/peer_heads/index.json`
(`fetch_heads.py note`). `fetch_heads.py --selftest` runs the job's rules on frames made in the test, with no network.

## A peer's whole listing, kept as it was taken

`captures/` keeps a peer's full listing when a record or a fixture somewhere else was cut from it. A listing grows
with every new entry, so the exact bytes a fixture names will not be served again. The copy here is those bytes,
unchanged.

| File | What it is |
| --- | --- |
| `captures/invinoveritas_ledger_20261203T120510Z.json` | `GET https://api.babyblueviper.com/ledger`, taken once on 2026-12-03 at 12:05:10 UTC (HTTP 200), byte for byte: 1,152,496 bytes, 303 entries, SHA-256 `7fc577b8170a7367aa19c8cc42ab5f56311442135c8864181071d4a980f5be3b`. |
| `captures/invinoveritas_ledger_20261203T120510Z.json.sha256` | That SHA-256, in the form `sha256sum -c` reads. |

The fixtures for vlc-1 issue 37 in the other direction (invinoveritas's export graded against its own signed head for
entry 281, as ledger entry 423 holds it) take the `chain` block of entries 40 to 303 from this copy. The operator of
invinoveritas agreed to those fixtures. Entry 281's `head_hash` in the copy is `1659a3bd...ad8c`, the first head
recorded above.

```
cd tools/peer_head/captures && sha256sum -c invinoveritas_ledger_20261203T120510Z.json.sha256
```

(`shasum -a 256 -c` on macOS.) CI runs the same check in core-tests.
