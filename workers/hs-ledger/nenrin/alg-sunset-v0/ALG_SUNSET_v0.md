# alg-sunset-v0.2: what a signature is worth after its algorithm has a date

Status: draft for discussion in issue 240. Nothing in the ledger uses it yet.

## The question

A record is signed under an algorithm. Some day that algorithm is given a date D: from D on, anyone can produce a signature
that verifies under any key. A reader who opens the record after D needs one answer: does the signature still say who
signed?

## The rule

A policy names algorithms and may give each a date `distrusted_from`.

1. A signature under an algorithm the policy does not name is `not-attributable`. It cannot be checked at all, so this
   comes before rule 2.
2. A signature that does not verify is `invalid`, at any time, anchored or not.
3. A signature under an algorithm with no date, or read before its date, `counts`.
4. A signature under an algorithm read at or after its date counts only by an anchor (`counts-by-anchor`), and only if all
   of this holds:
   - the anchor's path holds (the caller checks it: for OpenTimestamps, the hash path to a Bitcoin block header);
   - the anchor covers the record together with its signature (`record-with-signature`). An anchor of the message alone
     (`message-only`) is not enough: a forger can sign old bytes after the date. An anchor of the signature value alone
     (`signature-only`) is not enough either: after the date the same value may be made to fit another message;
   - the block's time plus two hours is before D. A block's time may lag the true time (it need only exceed the median
     of the previous 11 blocks), so a block mined after D can show a time before D. Two hours covers the usual lag. A
     stricter reader can ask for more.
   Otherwise it is `not-attributable`.
5. A record with several signatures takes the best answer among them, except that one signature under a named algorithm
   that does not verify makes the record `invalid`. A broken co-signature is not skipped.
6. Reading. A case has `evaluated_at` (a time), a `policy` whose `algorithms` name at least one algorithm, and
   `signatures` (a list of at least one). A time is `YYYY-MM-DDThh:mm:ssZ` in ASCII digits, two digits each, a real
   calendar day, the year from 1970 to 9999, no second 60. A policy entry has `distrusted_from` (a time or null). A
   signature has `alg` (text) and `verifies` (true or false), and may leave `anchors` (a list) out. An anchor has
   `path_holds` (true or false), `covers` (one of the three words in rule 4) and `block_time` (a time). The whole policy
   and every anchor of every signature are read before anything is decided: a case not of this form, or one policy entry,
   signature or anchor not of this form, is `malformed`, also when the answer would not have needed it. A well-formed
   anchor whose path does not hold is ignored.

Rule 4 here is rule 4 of `workers/hs-verify-gate/ext/KEY_HISTORY_v1.md` (a revoked key counts only for bytes shown to have existed
before the compromise), applied to a whole algorithm instead of one key, with the point about what the anchor must cover
written out.

## What it does not cover

- The anchor's own hash function getting a date. That needs the hash tree renewal of RFC 4998, section 5, and is not in v0.
- Miners working together to hold block times back by more than the margin.
- Who sets the date. The policy is an input. Two readers with different policies may give different answers, and each
  answer names the policy's date.
- Confidentiality. This is about signatures only.

## Files

- `alg_sunset.py` and `alg_sunset.mjs`: the rule, written twice. Neither does any cryptography.
- `vectors.json`: 44 cases with the expected answer written by hand (`make_vectors.py`).
- `mutate_check.py`: fourteen wrong versions of the rule. Each is caught by at least one case.

    python3 -I alg_sunset.py vectors.json     # SAME 44 / 44
    node alg_sunset.mjs vectors.json          # SAME 44 / 44
    python3 -I mutate_check.py                # MUTANTS_ALL_CAUGHT

## Changes from v0 and v0.1

v0.2: a second round of breaking found that the two implementations read times differently (digits outside ASCII in one,
years below 100 in the other, which changed an answer and not only its shape). Times are now pinned in rule 6. Our own comparison of the two implementations on generated inputs then found one more: an
algorithm named `__proto__` lost its date in the JavaScript one.
A third round found no input on which the two differ. It found a case note that named two rules the wrong way round, and
that rule 6 did not say what form a case, a policy entry, a signature and an anchor take. Both are corrected.

v0.1:

Found by a second reader trying to break v0: six inputs on which the two implementations gave different answers (times
with one digit, a policy read lazily, anchors read lazily), the anchor must cover the record with its signature and not
the signature value alone, and the reason for the margin was written the wrong way round.

## Prior work

RFC 4998 (Evidence Record Syntax, 2007) renews timestamps and hash trees so that evidence outlives its algorithms. This
rule is narrower: it only says what a reader concludes from one record, its signatures and its anchors under a dated
policy, so that different implementations can be scored on the same cases.
