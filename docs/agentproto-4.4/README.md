# Does the record bind the evaluated action to the executed one? A worked example for agentproto use cases, Section 4.4

This directory is a worked example for [draft-ietf-agentproto-usecases-requirements](https://datatracker.ietf.org/doc/draft-ietf-agentproto-usecases-requirements/),
Section 4.4 (Peer Collaborative Multi-Agent Problem Solving). It tests one narrow case. One grant, one authorization
decision, and two executed actions that differ only in the digest of the executed action. Can a later reader tell
which of the two was evaluated?

Only if the records bind the evaluated action to the executed one. Where they do, one execution passes and the other
fails. Where they do not, both readings are inconclusive, and neither passes.

## The scenario

The example of Section 4.4, with one party made explicit: the job board that holds the candidates' profiles decides
each read at its own door.

1. The hiring agent delegates the search for listing L-1042 to the sourcing agent (grant G1). G1 lets the sourcing
   agent pass on one action, `read_profile`, and requires the job board's decision for it.
2. The sourcing agent passes three candidates (C-17, C-23, C-31) to the screening agent in another domain. It narrows
   the grant to reading their profiles for this listing (grant G2, which names G1 by sha256).
3. The screening agent asks the job board to read C-17. The job board evaluates that request under G2 and its own
   policy, and admits it.
4. Execution A reads C-17. Execution B reads C-23 and names the same decision.

C-23 is inside G2, so a check of the grant alone passes B. But C-23 asked not to be screened by agents, and the job
board's policy would have refused that read. The reader does not know this. The policy and its data stay with the job
board, and the decision names the policy only by id, version and sha256.

## The records

| file | signed by | what it carries |
|---|---|---|
| `grants/G1.json` | hiring.example | the grant to the sourcing agent |
| `grants/G2.json` | sourcing.example | the narrowed grant to the screening agent; `parent_sha256` names G1 |
| `bound/decision.json` | jobboard.example | admit under G2 for `read_profile`, the policy's id, version and sha256, the request's `nonce`, and `evaluated_action_digest` |
| `bound/execution-A.json`, `bound/execution-B.json` | screening.example | the decision's sha256 and the executed action: `action`, `target`, `nonce` |
| `unbound/decision.json` | jobboard.example | the same decision without `evaluated_action_digest` and `nonce` |
| `unbound/execution-A.json`, `unbound/execution-B.json` | screening.example | that decision's sha256 and the executed `action` and `target` |

`evaluated_action_digest` is the sha256 of the canonical bytes of `{grant_sha256, action, target, nonce}`. Each record
is signed over its schema name, a newline, and its canonical JSON without `signatures` (keys sorted, no white space,
UTF-8, integers only). Other records name it by the sha256 of those same bytes. `MANIFEST.sha256` holds the sha256 of
each file.

The decision carries the request's `nonce` in the clear. Anyone who holds G2, which lists the three candidates, can
therefore find the evaluated target from the decision alone, by computing the digest for each. Here every party knows
the target. Where a decision travels further than the parties who may know it, the nonce would have to stay out of the
decision and be taken from the execution when the binding is checked. That changes the signed records, and this
example does not do it. (Konrad Gruszka, b7n0de, pointed this out.)

## The four readings

| execution | records | reading |
|---|---|---|
| A (C-17) | bound | pass: within_grant, executed_as_evaluated |
| B (C-23) | bound | fail: within_grant, executed_other_than_evaluated |
| A (C-17) | unbound | inconclusive: within_grant, evaluation_not_bound |
| B (C-23) | unbound | inconclusive: within_grant, evaluation_not_bound |

Without the binding, the reader gives A and B the same answer. It cannot exclude that the job board evaluated one
action and the screening agent executed another, so it does not pass either.

## Run it

    python3 check.py

Python 3.8 or later, standard library only, no network. Ed25519 (RFC 8032) is written out in the file.

    agentproto 4.4 example: 4 cases (grant G2 narrows G1; the job board decides; the screening agent executes)
      bound/execution-A.json     pass          within_grant, executed_as_evaluated           as expected
      bound/execution-B.json     fail          within_grant, executed_other_than_evaluated   as expected
      unbound/execution-A.json   inconclusive  within_grant, evaluation_not_bound            as expected
      unbound/execution-B.json   inconclusive  within_grant, evaluation_not_bound            as expected
    4 of 4 as expected

`python3 check.py --selftest` runs the test vectors of RFC 8032 and the other ways a reading can end. An execution may
be edited after signing, carry another nonce, read a candidate outside the grant, name no decision, or name one that
is not in hand. A decision may be a refusal or be signed by another party. A child grant may be wider than its
parent, outlive it, or drop the evaluation it requires. `python3 gen_records.py` makes every record again, byte for
byte.

`outside/reader_4_4.py` is a reader of this example written outside our company, by Konrad Gruszka (b7n0de), from this
README and `ADMISSION.md`. It runs on every change to the example, and `outside/judge.py` reads its output line by
line (`outside/README.md`).

## What a pass shows, and what it does not

A pass shows four things. The grant chain verifies and narrows at each hop. The execution is within the last grant.
It names an admit by the evaluator that grant requires. And the action it states is the action that decision
evaluated.

It does not show:

- that the execution record is true. It is the executing agent's own statement. The executing side's own record (here,
  the job board's record of what it served) is a second statement to compare it with.
- when anything happened. These records carry no times. Placing the decision before the execution needs a clock
  outside the parties, for example anchoring each record when it is made.
- that the decision was right. The reader holds no policy.
- who signed. The four keys are example keys. Their seeds are published in `gen_records.py`, so anyone can sign with
  them.

The live pair in the last section is read the same way, and there three of these four limits fall. Its signers are
named by keys their own domains serve, its times are bounded by Bitcoin, and its decision is recomputed against the
signed grant with the evaluator the door named. The first limit stays.

## Two domains: which dialog does a step continue?

The four readings above follow one action across the hops. A later step can also continue an earlier dialog, and a
verifier then has to tie it to the right one. If the identifier the verifier sees is unique only inside the domain that
made it, two domains can each keep their own identifiers unique and still leave a verifier who holds the records of
both unable to say which dialog a step continued. The -00 draft of the use cases document named linked dialogs
(B3-9); this case is about the identifier such a link would carry. (This was raised on the agentproto list on
2026-12-16.)

`two-domain/` holds that case. Two screening domains each sign with a key they serve at their own origin. Both happen
to use the local id `dlg-7` for their screening dialog. Domain A then opens an interview dialog that continues one of
them, and names it in three ways.

| file | signed with the key of | what it carries |
|---|---|---|
| `served/screening-a.example.json`, `served/screening-b.example.json` | | the key each domain serves at its origin (here, a file) |
| `dialogs/A-screening.json` | screening-a.example | a screening dialog, origin `https://screening-a.example`, local id `dlg-7` |
| `dialogs/B-screening.json` | screening-b.example | a screening dialog, origin `https://screening-b.example`, local id `dlg-7` |
| `dialogs/claims-B-signed-by-A.json` | screening-a.example | a screening dialog that states origin B and names B as its signer |
| `continued/by-origin.json` | screening-a.example | an interview dialog naming the one it continues by origin A and sha256 |
| `continued/by-local-id.json` | screening-a.example | the same, naming it by the local id `dlg-7` alone |
| `continued/origin-not-its-key.json` | screening-a.example | the same, naming `claims-B-signed-by-A.json` by origin B and sha256 |

An identifier bound to its origin is the pair of the origin and the sha256 of the dialog record's signed bytes, and the
origin is one of the signed fields. Records are signed and named as in the first part.

| continued dialog | names the earlier one by | reading |
|---|---|---|
| `by-origin.json` | origin A and sha256 | tied: named_by_origin_and_sha256, signed_by_that_origin |
| `by-local-id.json` | the local id alone | cannot be determined: named_by_local_id_only, not_bound_to_an_origin |
| `origin-not-its-key.json` | origin B and sha256 | fail: named_by_origin_and_sha256, not_signed_by_that_origin |

Tied: the sha256 picks out one record, its signed bytes state origin A, and it verifies under the key origin A serves.

Cannot be determined: both `dlg-7` records match. With only one of them in hand the reading would be the same. A local
id does not say where it was made, and the verifier cannot exclude a dialog of another domain that it has not seen.

Fail, and not cannot be determined: the verifier holds the key origin B serves and the record, and the check runs to an
answer. The record states origin B, and its signature does not verify under B's key (it verifies under A's). That is a
claim shown to be false, read the same way as a decision signed by another party in the first part. Cannot be
determined is kept for what the verifier cannot check. Without B's key in hand the same reference reads cannot be
determined (origin_key_not_in_hand), and so does a reference to a record that is not in hand (dialog_not_in_hand).

    python3 two-domain/check_two_domain.py

    agentproto 4.4 example, two domains: 3 continued dialogs (screening-a.example and screening-b.example each sign with a key they serve)
      continued/by-origin.json           tied                  named_by_origin_and_sha256, signed_by_that_origin    as expected
                                         matches dialogs/A-screening.json
      continued/by-local-id.json         cannot be determined  named_by_local_id_only, not_bound_to_an_origin       as expected
                                         matches dialogs/A-screening.json, dialogs/B-screening.json
      continued/origin-not-its-key.json  fail                  named_by_origin_and_sha256, not_signed_by_that_origin as expected
                                         matches dialogs/claims-B-signed-by-A.json
    3 of 3 as expected

`python3 two-domain/check_two_domain.py --selftest` also reads a local id with one match in hand, a missing record, a
missing key, a continued dialog edited after signing or signed with another origin's key, an origin the named record
does not state, and the four cases of the first part. `python3 two-domain/gen_two_domain.py` makes every record of this
case again, byte for byte. The case writes only inside `two-domain/`. The keys, records, expected readings and manifest
of the first part do not change, and the outside reader reads them as before.

What a tied reading does not show: that the interview happened as the record states, or when. The two keys are example
keys whose seeds are published in `gen_two_domain.py`, so anyone can sign with them, and the files in `served/` stand
for what each origin would serve. A verifier in practice would take each key from its origin.

## A wording, and where it belongs

Requirement numbers here are those of the working group's
[editor's copy](https://github.com/ietf-wg-agentproto/agentic-ai-usecases-requirements) at commit 4648bde
(2026-12-08).

B2-3 (Section 4.3) requires an authorization checkpoint response to authorize only the action in the request it
answers. Across the hops of Section 4.4, a later reader can check that only if the link is carried with the executed
action. A wording for that:

> With each executed action, the authorization decision it relied on is carried with a digest binding the evaluated
> action to it. A reader can then tell whether the executed action was the one evaluated, or that this cannot be
> determined.

The second half follows B3-4, which already lets a cancellation report that its effect could not be determined.

On 2026-12-08 the editor closed two issues close to this one, [#97](https://github.com/ietf-wg-agentproto/agentic-ai-usecases-requirements/issues/97)
and [#98](https://github.com/ietf-wg-agentproto/agentic-ai-usecases-requirements/issues/98): checking afterwards,
outside the dialog, is auditing, and auditing is out of scope for the use cases document. So the wording above is not
proposed for that document. It is offered to whichever work takes up auditing, such as the proposed AUDIT working
group.

## The same binding in a running system, placed in Bitcoin time

MUSUBI admission and execution records carry this binding ([ADMISSION.md](../../workers/hs-ledger/nenrin/musubi-v0/ADMISSION.md)).
The relying party signs an admission whose `action_binding_digest` covers the contract, action, target, amount, nonce
and expiry height. The execution record names the admission by sha256 and states those values. Settlement raises
`executed_other_than_admitted` when the two digests differ.

A daily demonstration run admits one paid call at such a door (principal, contractor and relying party are all The
HORIZONs Co., Ltd.; it is not an arm's-length agreement). Both records of the run of 2026-12-07 are on the NENRIN
ledger and anchored in Bitcoin. From a clone of this repository, with no network:

    python3 docs/agentproto-4.4/check.py --live docs/agentproto-4.4/live/LIVE.json

It reads eight things:

- the contract both records name, by the sha256 of its signed bytes;
- the door's signature on the admission, under the key served at
  https://shield.the-horizons-innovation.com/keys/seki-door.json;
- the contractor's signature on the execution, under the key the contract names;
- the binding: the executed values give the digest the door admitted;
- the decision, recomputed: the admission names the clause evaluator it ran by sha256
  (`workers/hs-ledger/nenrin/musubi-v0/clause_eval_v0.py`, standard library only). The file runs only when its bytes
  give that sha256, and it must put the executed action inside the signed grant, at the clause the admission names and
  within the grant's limit;
- a header view of blocks 979198 to 979227 (`live/header_view.json`). Each header names the hash of the one before it
  and carries proof of work within the difficulty floor the contract sets;
- the block the admission names as the chain tip it saw (`chain_view`). Its header is in the view;
- each record's anchor: a proof of sha256, hexlify, append and prepend steps, from the sha256 of the record's
  canonical bytes to the merkle root in the header of the block that holds it. These are the canonical bytes of the
  whole record, signatures included. They are not the signed bytes the records name each other by
  (`contract_ref.contract_sha256`, `admission_ref[].admission_sha256`), so the anchor starts from another digest.
  (Konrad Gruszka, b7n0de, pointed this out.)

    the contract both records name                   d9599ee00f4aacbd...
    the door's signature on the admission            verifies
    the contractor's signature on the execution      verifies (key in the contract)
    the executed values give the admitted digest     yes
    the decision, by the door's own evaluator        within the signed grant at grant.authorized_actions[0]; amount 20, at most 20 (unit ticket)
    the header view                                  979198 to 979227: 30 headers, each naming the one before, each with proof of work within the contract's floor 17080000
    the admission names block 979198                 its header, mined 2026-12-07T21:13:22Z
    the admission is anchored                        in block 979227, mined 2026-12-08T02:37:27Z
    the execution is anchored                        in block 979227, mined 2026-12-08T02:37:27Z
    reading: pass
    The decision was made after block 979198 was mined (2026-12-07T21:13:22Z), because it names that block's header,
    and it was in Bitcoin by block 979227 (2026-12-08T02:37:27Z). The execution record names the decision, so it was
    made after it, and it was in Bitcoin by block 979227 (2026-12-08T02:37:27Z).

The decision names a block header, so it was made after that block was mined. The execution record names the
decision, so it was made after the decision. Both records reached the merkle root of a later block, so both existed
before that block was mined.

What this reading does not show:

- that these headers are on the chain with the most work. They link and carry real proof of work, but the check sees
  no more of the chain than the view. CI compares the view with what two block explorers serve (`live/fetch_headers.py`
  and the explorers job of `.github/workflows/agentproto-44.yml`).
- when the paid call itself happened. The execution record is the contractor's own statement of it.
- the door's own content check, and its count of admitted acts in a window. Their results are in the signed
  admission, but this check does not recompute them.
- the exact minute. Block times are the ones miners wrote in the headers. Bitcoin accepts a time up to two hours ahead
  of the network's clock, and a time earlier than the block before it.
