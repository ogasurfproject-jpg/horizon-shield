# Published witness answers

An outside witness recomputes one of our day records on their own and signs what they got (the procedure is
`../PROCEDURE.md`). The answers here were sent to us, and their witnesses agreed to have them published. Each is kept
exactly as sent, unedited and not reformatted, beside:

* the day record it answers, as the ledger serves it (the bytes whose SHA-256 is the answer's `day_sha256`), and
* a copy of the key document the witness's `key_url` served when we checked the answer.

`INDEX.json` lists each answer with the SHA-256 of all three files, when we received it and when the witness agreed to
its publication.

| Day | Kind | Witness | key_id | Day record | Ledger entry |
|---|---|---|---|---|---|
| 2026-11-17 | furui-day | b7n0de.com | `ed25519:99a854447cd44158` | `b8d56e21…db7f`, n 6, root `bdd0959f…0abc` | 345 (anchored in Bitcoin) |

## Check

Offline, against the copies kept here:

    python3 -I -B check_answers.py

It checks the SHA-256 of every file, verifies each answer with `../witness_answer_v0.py` (shape, the key in the key
document, `key_id`, the Ed25519 signature), checks that the day record beside it carries the answer's `day_sha256`,
`day`, `n` and `root`, and then runs three controls per answer that have to fail. CI runs it in core tests.

Against the witness's key as it is served today:

    python3 -I -B ../witness_answer_v0.py verify furui-day/2026-11-17/b7n0de.com.json --fetch

The day record itself (its runner's signature, its leaves, its anchor) is checked as `../../furui-check-day-v0/VERIFY.md`
describes; `INDEX.json` gives the address the ledger serves it at and its ledger entry.

## What an answer says, and what it does not

An answer says that its witness, from where it stood, recomputed the listed steps for the listed leaves and got the
day record's hash, count and root. Its `limits` lines, in the witness's own words, say what it does not establish. A
signature shows who signed, not that the recomputation was right. The answer for 2026-11-17 was recomputed on
2026-11-18, before the day record went into an anchored ledger batch, so it carries no `bitcoin_anchor` step; entry 345
anchored the record afterwards.
