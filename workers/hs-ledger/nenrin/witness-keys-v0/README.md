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
| `log/observations/<day>.json` | what each page answered that day and what it said of each key: `names`, `does_not_name`, or `earlier` for a key it lists as replaced, retired or revoked. Stamped with OpenTimestamps (`<day>.json.ots`) |
| `log/documents/<sha256>` | the bytes as served, once per digest |
| `log/keys.json` | per page and key: the days it was named, and the days the page answered without it. Made again from the two above at every look, never added to by hand |

A page that has moved is written down with its new address and is not followed. A new witness is in the list on the day after its first record. A page in [`LEAVE_OUT.json`](LEAVE_OUT.json) is not read:
its owner asked for that. The first day is 30 December 2026.

## Checking a record

```
node check.mjs --record ../survive-v0/kept/objects/<sha256 of the record>
```

Offline. It checks that the file is the record of that name and that the signature holds, takes the signer from the
signature, and the time from the ledger entry that lists the record. The time that a signer writes into a record is not
used: somebody who holds an old key can write any time. The answer is one of these:

| Answer | Meaning |
|---|---|
| `served_then` (exit 0) | The page named the key at the last look before the record was filed and at the next look after it. When there has been no later look, the last one may be at most seven days old (`--window-days`). |
| `changed_around_then` | The page named the key at the look before the record and not at the look after it. It changed in between, and the looks do not say on which side of the record. |
| `served_later` | The record was filed before the first look that found the key. |
| `served_before` | The key was gone by then: a look before the record did not find it any more, or the last sight is more than seven days older than the record. |
| `named_as_earlier` | No look found the key in use. The page lists it among the keys it no longer uses. |
| `never_seen` | No look found this key on this page. |
| `signature_not_kept`, `signature_does_not_hold` | The copy of the ledger has no signature for this record, or not one that this key made. The page is not asked about. |

`--from-days log` reads the kept pages again instead of believing `keys.json`. A key that is new to the list is looked up in
the old days too.

No record from before 30 December 2026 can get `served_then`. For them the intake's own check at the time
of filing is what there is.

What the record says, and whether its form is right, is a separate question: `npx nenrin-verify`.

## What it does not show

* That the key was not stolen, or who was at the keyboard.
* Anything about a day on which nobody looked. Two sights far apart with no look between them give `served_then`, and the
  number of days without a look is printed with it.
* What a page means by its words. "Retired", "revoked", "previous", a status or a last day that has passed puts a key aside.
  The words are known in English, Japanese, Chinese, Korean, German, French, Spanish, Portuguese and Italian. A page that
  says it in another way is read as naming the key. The bytes are kept, so a better reader can read the old days again.
* That the page was the same for everybody. The looks come from GitHub's runners, over TLS.
* Independence. The observer is this project, and it can't be its own second pair of eyes. Whoever wants to be one runs
  the same file from an account of their own; the two logs can be compared by `document_sha256`:

  ```
  node observe.mjs --out my-log
  ```

Tests, no network: `node witness_keys.test.mjs` (15) and `node witness_keys.attack.test.mjs` (19). A page may name its key as
JSON of any shape, as a JWK, in a DID document, in hex, as one OpenSSH line, or in a PEM block.

## Corrections

The first version, in use for a few hours on 30 December 2026, had sixteen holes. Our own reviewers found them the same day,
and `witness_keys.attack.test.mjs` holds one test for each (W1 to W16). The two that mattered most: a key that a page listed
as revoked was read as named by that page, and a key that had gone and come back was `served_then` for the days on which it
had been gone. The one day that had been written by then reads the same with both versions.
