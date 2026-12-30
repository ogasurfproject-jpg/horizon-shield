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
| `log/observations/<day>.json` | what each page answered that day and what it said of each key: `names`, `does_not_name`, `earlier` for a key it lists as replaced, retired or revoked, or `unclear`. `no_page` when the host answered without a page. Stamped with OpenTimestamps (`<day>.json.ots`) |
| `log/documents/<sha256>` | the bytes as served, once per digest |
| `log/keys.json` | per page and key: the days it was named, and the days the page answered without it. Made again from the two above at every look, never added to by hand |

A page that has moved is written down with its new address and is not followed. A new witness is in the list on the day after its first record. A page in [`LEAVE_OUT.json`](LEAVE_OUT.json) is not read:
its owner asked for that. The first day is 30 December 2026.

## What counts as naming a key

A page names a key when the reader ([`page_says.mjs`](page_says.mjs)) knows every word that stands beside the key, and none
of them puts it aside. One member, one word or one date that it does not know, and the page is `unclear`. The bytes are
kept, so somebody can read them. The reading goes into [`READ_BY_HAND.json`](READ_BY_HAND.json) under the digest of the
document, with the reason, and holds for that document only: when one byte changes, the page has to be read again. A reading by
hand cannot undo a word that the reader knows ("revoked", a last day that has passed).

On the first day the reader read the pages of all ten outside addresses by itself. Eight pages of our own carry a sentence
about the key, and those were read by hand.

## Checking a record

```
node check.mjs --record ../survive-v0/kept/objects/<sha256 of the record>
```

Offline. A look at which nobody answered, or the host was in trouble (408, 425, 429, 5xx), shows nothing and is not counted. The seven days run from the end of the
UTC day of the last sight. It checks that the file is the record of that name and that the signature holds, takes the signer from the
signature, and the time from the ledger entry that lists the record. The time that a signer writes into a record is not
used: somebody who holds an old key can write any time. The answer is one of these:

| Answer | Meaning |
|---|---|
| `served_then` (exit 0) | The page named the key at the last look before the record was filed and at the next look after it. When there has been no later look, the last one may be at most seven days old (`--window-days`). |
| `changed_around_then` | The page named the key at the look before the record and not at the look after it. It changed in between, and the looks do not say on which side of the record. |
| `served_later` | The record was filed before the first look that found the key. |
| `no_page_then` | At a look between the last sight before the record and the next sight after it, the host answered without a page: 404, 410, 401, or a move. |
| `page_to_be_read` | At such a look the key stood beside something the reader does not know. The day's file gives the digest of the document. |
| `served_before` | The last look before the record did not find the key any more. Or it did, but more than seven days before the record, and nobody has looked since. |
| `named_as_earlier` | No look found the key in use. The page lists it among the keys it no longer uses. |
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

Tests, no network: `node witness_keys.test.mjs` (18), `node witness_keys.attack.test.mjs` (19) and
`node witness_keys.attack2.test.mjs` (18). A page may name its key as
JSON of any shape, as a JWK, in a DID document, in hex, as one OpenSSH line, or in a PEM block.

## Corrections

The first version, in use for a few hours on 30 December 2026, had sixteen holes. Our own reviewers found them the same day,
and `witness_keys.attack.test.mjs` holds one test for each (W1 to W16). The two that mattered most: a key that a page listed
as revoked was read as named by that page, and a key that had gone and come back was `served_then` for the days on which it
had been gone. The one day that had been written by then reads the same with both versions.

The second version closed the sixteen, and the same reviewers found eighteen more in it that evening (X1 to X18 in
`witness_keys.attack2.test.mjs`). Ten of them had one cause: a list of words that put a key aside has no end. The third version is the other way round, as
described above, and one of its tests puts 31 phrases, in 18 languages, in 28 places of a page each. The other eight: a page that
answered 404 for days counted as days on which nobody looked; an entry without hours counted from the midnight of its first day; a
day whose bytes were missing was believed; the time of a record could come from an earlier ledger entry that only quoted its
digest; a key of small order counted as a signer; and three ways in which one bad run of the daily job could leave a wrong day on
file. The one day that had been written by then reads the same with all three versions.
