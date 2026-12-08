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

## What the use cases document could carry

Requirement numbers here are those of the working group's
[editor's copy](https://github.com/ietf-wg-agentproto/agentic-ai-usecases-requirements) at commit 4648bde
(2026-12-08).

B2-3 (Section 4.3) requires an authorization checkpoint response to authorize only the action in the request it
answers. Across the hops of Section 4.4, a later reader can check that only if the protocol carries the link. One
possible wording for Section 4.4:

> The protocol is required to carry, with each executed action, the authorization decision it relied on and a digest
> binding the evaluated action to it. A reader can then tell whether the executed action was the one evaluated, or
> that this cannot be determined.

The second half follows B3-4, which already lets a cancellation report that its effect could not be determined.

## The same binding in a running system

MUSUBI admission and execution records carry this binding ([ADMISSION.md](../../workers/hs-ledger/nenrin/musubi-v0/ADMISSION.md)).
The relying party signs an admission whose `action_binding_digest` covers the contract, action, target, amount, nonce
and expiry height. The execution record names the admission by sha256 and states those values. Settlement raises
`executed_other_than_admitted` when the two digests differ.

A daily demonstration run admits one paid call at such a door (principal, contractor and relying party are all The
HORIZONs Co., Ltd.; it is not an arm's-length agreement). From a clone of this repository, for the run of 2026-12-07:

    R=workers/hs-ledger/nenrin/seki-heartbeat/runs/2026-12-07
    python3 docs/agentproto-4.4/check.py --musubi $R/admission_report.json $R/execution_report.json \
      --key wbWKQTE9F1A2ixJzzhqfpITrU7GhDr9G2ri5YYGvCTE=

The key is the door's, served at https://shield.the-horizons-innovation.com/keys/seki-door.json. The reading is pass:
the door's signature verifies, and the digest recomputed from the executed values is the one the door admitted.
