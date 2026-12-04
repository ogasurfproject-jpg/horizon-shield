# dr_check 0.4.0: one reading changed for revision -14 (R-28)

Written from the text of -14 (Section 3.12, Section 3.11.6.2 and the list of changes from -13 in Appendix C), read
on the Datatracker on 4 December 2026, before any expected result of the corrected -13 test package (SHA-256
bafec66f7d357a8d317e2bea30795598fade438c6b88a839c002a7aac200a8df) was opened. R-1 to R-22 and R-24 to R-27 stand.

- R-28 (3.12, a request without E; replaces R-23). -14 says that such a request is incomplete as a whole, that the
  verifier refuses it before any step of Section 3.2, and that it reports no result for the requested case either.
  Read: when the check of Section 3.12 is asked for and no E is supplied, no step of Section 3.2 and no check of the
  case runs; the result of the call is "no result" with the step "3.12 incomplete invocation", and the receipt
  verification is recorded as not run. Under 0.3.0 (R-23) the checks of the case ran first and a failure there was
  reported as that failure; only a request whose checks passed gave no result. Where a Case 3 request also lacks the
  outcome receipt, the refusal of R-20 is named first; both give no result.
- R-27 (3.11.6.2, the passkey key) stands. -14 says that the document does not fix how a trust policy encodes the
  passkey key, and that the test package and its verifier take the uncompressed form of 65 bytes. The checker still
  takes the SEC 1 encoding, uncompressed (65 bytes) or compressed (33 bytes).
