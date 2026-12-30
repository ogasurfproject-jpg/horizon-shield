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
| `log/observations/<day>.json` | what each page answered that day and which of the keys it named, stamped with OpenTimestamps (`<day>.json.ots`) |
| `log/documents/<sha256>` | the bytes as served, once per digest |
| `log/keys.json` | per page and key: the first and last day it was named, and on how many days |

A new witness is in the list on the day after its first record. A page in [`LEAVE_OUT.json`](LEAVE_OUT.json) is not read:
its owner asked for that. The first day is 30 December 2026.

## Checking a record

```
node check.mjs --record ../survive-v0/kept/objects/<sha256 of the record>
```

Offline. It takes the signer and the key from the record, and the time from the ledger entry that lists it. The time that a
signer writes into a record is not used: somebody who holds an old key can write any time. The answer is one of these:

| Answer | Meaning |
|---|---|
| `served_then` (exit 0) | The host named the key when the record was filed: between the first and the last sight, or at most seven days after it (`--window-days`). |
| `served_later` | The record was filed before the first look. The host still named the key when it was looked at. |
| `served_before` | The last sight is more than seven days before the record was filed, so the key may have been gone by then. |
| `never_seen` | No look found this key on this page. |

All records from before 30 December 2026 can only get `served_later` or `never_seen`. For them the intake's own check at the time
of filing is what there is.

The signature is a separate question: `npx nenrin-verify`.

## What it does not show

* That the key was not stolen, or who was at the keyboard.
* Anything about a day on which nobody looked. The days are counted, so a gap is visible.
* That the page was the same for everybody. The looks come from GitHub's runners, over TLS.
* Independence. The observer is this project, and it can't be its own second pair of eyes. Whoever wants to be one runs
  the same file from an account of their own; the two logs can be compared by `document_sha256`:

  ```
  node observe.mjs --out my-log
  ```

Tests: `node witness_keys.test.mjs`, 8, no network. A page may name its key as JSON of any shape, as a JWK, in a DID
document, in hex, or as one OpenSSH line.
