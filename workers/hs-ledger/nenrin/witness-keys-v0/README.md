# witness-keys-v0

A dated record of which key each witness of the ledger served on its own host.

A signed record in the ledger names its signer by a page on the signer's own host (`key_url`). When the record was filed,
the intake compared the key with that page. The record carries the key, so the signature can be checked for ever. The
other half, "this host served this key", cannot be asked again after the witness has rotated its key, moved, or given up
the domain. Records are kept longer than keys.

Once a day the second job of [`issuer-keys.yml`](../../../../.github/workflows/issuer-keys.yml) reads the signers out of
the [kept copy of the ledger](../survive-v0/kept), fetches each of their key pages once, and writes:

| | |
|---|---|
| `log/observations/<day>.json` | what each page answered that day and what it said of each key: `names`, `does_not_name`, `earlier` for a key it has as retired, revoked or expired, or `unclear`. `no_page` when the host answered without a page. Stamped with OpenTimestamps (`<day>.json.ots`) |
| `log/documents/<sha256>` | the bytes as served, once per digest |
| `log/keys.json` | per page and key: the days it was named, and the days the page answered without it. Made again from the two above at every look, never added to by hand |

A page that has moved is written down with its new address and is not followed. A new witness is in the list on the day after its first record. A page in [`LEAVE_OUT.json`](LEAVE_OUT.json) is not read:
its owner asked for that. The first day is 30 December 2026.

## What counts as naming a key

The reader ([`page_says.mjs`](page_says.mjs)) knows a page with one key and nothing else that it does not know:

* a JSON object without another inside it: one Ed25519 key, and members whose name and value are both in its tables, such as
  `"alg": "ed25519"`, `"status": "active"`, `"revoked": false`, or `"valid_until"` with a day;
* one line: the key alone, `key=...`, or an OpenSSH line without a comment or with the words "witness key";
* one PEM block.

Such a page names its key, or has it as an `earlier` one when a member says so: `"revoked": true`, or a last day that has
passed. It does not name any other key. Every other page is `unclear`, whatever it seems to say: a list of keys, a DID document,
a sentence, a member that is not in the tables, a page in HTML. An unclear page does not say that a key is gone either.

The bytes are kept, so somebody can read an unclear page. The reading goes into [`READ_BY_HAND.json`](READ_BY_HAND.json)
under the digest of the document. It holds for that document at the addresses in `key_url`, and until the day in `until` where
there is one: when one byte changes, the page has to be read again. It says:

* `names`: the keys that the page names as in use; `earlier`: those that it has as no longer in use; `not_here`: keys that were
  looked for and are not on the page. A key in none of the three stays `unclear`;
* `words`: the words on the page that may put a key aside, all of them and no other;
* `ended`: what the page says has ended and is of another key, such as `exp 2025-12-28T00:00:00.000Z` or `active false`;
* `why`: what was read, and `read_on`: when.

This prints the words, and what has ended by now:

```
node -e 'import("./page_says.mjs").then((m) => { const t = require("fs").readFileSync(process.argv[1], "utf8"); console.log(m.asideWords(t), m.ended(t)); })' log/documents/<sha256>
```

The machine does not weigh a reading. It refuses three: one that names a key and leaves a word out; one that names a key on a page
where an end has passed that the reading does not list, so a page that carries its own last day has to be read again after it; and
a `not_here` for a key that the machine can see itself, in any usual spelling. The words are English, and the ends are those of a
JSON page. In a page in another language or another form, nobody but the reader sees them.

On the first day ten pages of others and nine of ours were read. The reader reads seven of the ten by itself. One of the other
three is an OpenSSH line with a mail address, two serve one document with a name for the key, and all nine of ours carry a
sentence about the key. Those eleven documents were read by hand.

## Checking a record

```
node check.mjs --record ../survive-v0/kept/objects/<sha256 of the record>
```

Offline. A look at which nobody answered, the host refused us (401, 403) or was in trouble (408, 429, 5xx), shows nothing and is not counted. A page of more than 64 KB is not read and counts as unclear. The seven days run from the end of the
UTC day of the last sight. It checks that the file is the record of that name and that the signature holds, takes the signer from the
signature, and the time from the ledger entry that lists the record. The time that a signer writes into a record is not
used: somebody who holds an old key can write any time. The answer is one of these:

| Answer | Meaning |
|---|---|
| `served_then` (exit 0) | The page named the key at the last look before the record was filed and at the next look after it. When there has been no later look, the last one may be at most seven days old (`--window-days`). |
| `changed_around_then` | The page named the key at the look before the record and not at the look after it. It changed in between, and the looks do not say on which side of the record. |
| `served_later` | The record was filed before the first look that found the key. |
| `no_page_then` | At a look between the last sight before the record and the next sight after it, the host answered that there is no page: 404, 410, or a move. |
| `page_to_be_read` | At such a look the reader did not understand the page, and nobody has read it yet. The day's file gives the digest of the document. |
| `served_before` | The last look before the record did not find the key any more. Or it did, but more than seven days before the record, and nobody has looked since. |
| `named_as_earlier` | No look found the key in use. The page has it as one that is retired, revoked or expired. |
| `never_seen` | No look found this key on this page. |
| `signature_not_kept`, `signature_does_not_hold`, `key_of_small_order` | The copy of the ledger has no signature for this record, or not one that this key made, or the key is one under which a signature holds over any text. The page is not asked about. |

`--from-days log` reads the kept pages again instead of believing `keys.json`. A key that is new to the list is looked up in
the old days too.

No record from before 30 December 2026 can get `served_then`. For them the intake's own check at the time
of filing is what there is.

What the record says, and whether its form is right, is a separate question: `npx nenrin-verify`.

## What it does not show

* That the key was not stolen, or who was at the keyboard.
* Anything about a day on which nobody looked. Two sights far apart with no look between them give `served_then`. The number
  of days without a look is printed with it, and with `changed_around_then` too.
* What a page means by its words, where a person had to read them. `READ_BY_HAND.json` says what was read and why, and the
  bytes are kept, so anybody can read them again.
* That the page was the same for everybody. The looks come from GitHub's runners, over TLS.
* Independence. The observer is this project, and it can't be its own second pair of eyes. Whoever wants to be one runs
  the same file from an account of their own; the two logs can be compared by `document_sha256`:

  ```
  node observe.mjs --out my-log
  ```

Tests, no network: `node witness_keys.test.mjs` (17), and `witness_keys.attack.test.mjs` (19), `witness_keys.attack2.test.mjs`
(18), `witness_keys.attack3.test.mjs` (19), `witness_keys.attack4.test.mjs` (15),
`witness_keys.attack5.test.mjs` (8) and `witness_keys.attack6.test.mjs` (5) with the holes that were found. A key may
stand there in base64, base64url, hex or multibase, as a JWK, as an OpenSSH line, or in a PEM block.

## Corrections

The first version, in use for a few hours on 30 December 2026, had sixteen holes. Our own reviewers found them the same day,
and `witness_keys.attack.test.mjs` holds one test for each (W1 to W16). The two that mattered most: a key that a page listed
as revoked was read as named by that page, and a key that had gone and come back was `served_then` for the days on which it
had been gone. The one day that had been written by then reads the same with both versions.

The second version closed the sixteen, and the same reviewers found eighteen more in it that evening (X1 to X18). A third
closed those and had eighteen again (Y1 to Y18). A fourth had fifteen (Z1 to Z15). Neither was ever used.

More than half of these fifty-one had one cause: the reader understood too much. The second version knew words that put a key aside,
and words have no end. The third knew the words that may stand beside a key in use, and known words can be put together to say
anything: "used from 2025-01-01 to 2026-11-01". The fourth knew exact forms, one inside the other, and what stands in a list
beside the key was read as speaking of other keys: `["<key>", "revoked"]`. What the witnesses really serve is one object with one
key, or one line. The fifth version read that and nothing else.

The fifth was in the repository for part of a night, and no day was written with it. The reviewers found eight more (V1 to V8). A key
of 43 letters in base58 was read as another key in base64, which happens to one key in seventeen. Ten digits that were a day with its
hour were read as seconds. A reading by hand counted at an address that it was not made for, and after its last day when it said
`earlier`. The other four were again a machine that understands too much, this time beside the person: it looked for the key on the
page, and for words near it, to catch what the person had missed, and a key has more spellings than a program knows. Since the sixth
version the person says what is on the page, and the machine only refuses. Six of the older tests (V3 to V5, Z11, Z12 and Y13) hold
for a simpler reason since then: a reading without its `words` counts for nothing.

The sixth had five more (U1 to U5), and no day was written with it either. The one that mattered: a reading that was right on its day went
on naming the key after the page's own last day had passed. The present version is the seventh.

The others were about looks and records: a page that answered 404 for days, or a page too long to read, counted as days on which
nobody looked; a 404 was dropped when a later look of the same day got an answer; the time of a record could come from an earlier
ledger entry that only quoted its digest; a key of small order counted as a signer; a page of 64 KB made of blank lines could keep
the reader busy for longer than the job may run; one spoilt file could stop or freeze the whole index; and one bad run of the daily
job could leave a wrong day on file. The one day that had been written by then reads the same with all versions, once the pages
that a version does not understand have been read by hand.
