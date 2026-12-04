# dr_check 0.3.0: readings added for revision -13 (R-23 to R-27)

Written from the text of -13 and steps 1 to 5 of Section 5 of draft-gruszka-signed-evaluation-receipts-05, before any
expected result of the -13 package was opened. R-1 to R-22 of 0.2.1 stand.

- R-23 (3.12, a request without E). The text: "A request for this check that supplies no E is incomplete; the verifier
  gives no result for this check", and the check "runs after step 10 of Section 3.2 and the checks of the requested
  case have passed". Read: the receipt checks run first; a failure there is that failure; when they pass, the result
  of the call is "no result" with the step "3.12 incomplete invocation", the receipt verification recorded as pass.
  The other reading (result pass, with the 3.12 check alone marked no result) is not taken, because a check that was
  asked for gave no result.
- R-24 (3.11.6.2, the approver assertion asked under another case). "The check belongs to Case 1 and is not asked for
  under another case." Read as R-9 reads the approver signature: not run, and written down as not run.
- R-25 (3.1, unpaired surrogates). The rule is applied to every JSON value this checker parses with its strict parser:
  receipt payload bytes, approval record bytes, client data, the audit context, a consumption state, and the receipt
  object and payload bytes of [SER]. In the first check of 3.5 a citation whose approval record does not parse gives
  no identity and is listed as not counted. The trust policy is read as before (its format is not in the text).
- R-26 ([SER] steps 1 to 5). A value deeper than 64 fails step 1 (or 4 for B) here rather than being reported as a
  resource-limit error of Section 8 of [SER]; no vector of the package reaches it. Numbers in B are serialized as
  IEEE 754 doubles, so an integer that a double cannot hold exactly makes B differ from its serialization (step 5).
- R-27 (3.11.6.2, the passkey key). The text asks for a point on P-256 and names no encoding of the key input. The
  checker takes the SEC 1 encoding, uncompressed (65 bytes) or compressed (33 bytes), as the package gives it; any
  other byte string is not a point and fails check 6.
