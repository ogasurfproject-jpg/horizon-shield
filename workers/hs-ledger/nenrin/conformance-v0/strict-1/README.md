# conformance-v0/strict-1: delegation_rules strict-1

The 26 bundles here pin provenance-v0/VERIFIER.md section 5A (verifier_version 0.2.0): the key itself (strict-1, null,
and values no verifier knows, refused with unknown_delegation_rules), (a) party identifiers (party_id_missing), (b) party
continuity (party_gap) and (c) object and array verdicts compared by canonical form. Each bundle carries its own
delegation_rules; expected.json holds the signature the reference gives (pin_expected.py, npm and PyPI agreeing).
../make_strict1.mjs builds them with fixed keys and times, byte for byte. Not part of the conformance condition at the top
of VERIFIER.md; a check you can run.

## The published bundles under strict-1

Without delegation_rules, all 160 published bundles below give the signature they always gave. Asked for strict-1
(the bundle with delegation_rules "strict-1" added; s13_g9_bundle_not_object is a number and cannot carry the key, so it
is read as before), 46 of them give another signature. Most of interop-v0.2 uses a two-hop chain whose second hop does
not continue the first by party, which v0 does not check; strict-1 refuses it with party_gap.

| corpus | bundles | changed under strict-1 |
|---|---|---|
| interop-v0 | 5 | 0 |
| interop-v0.1 | 13 | 0 |
| conformance-v0/pinned | 45 | 3 |
| conformance-v0/pinned-s28 | 27 | 2 |
| interop-v0.2/edge | 36 | 32 |
| interop-v0.2/action-presence | 9 | 9 |
| interop-v0.3/survivors | 9 | 0 |
| interop-v0.3/own-proto | 7 | 0 |
| interop-v0.4/second-kill | 9 | 0 |
| total | 160 | 46 |

| bundle | verdict | refusals added | reasons (strict-1) | other changes |
|---|---|---|---|---|
| conformance-v0/pinned/s02_r1_witness_and_to_missing_nosig | refused -> refused | delegation_chain_broken | delegation_observation_invalid(party_id_missing), delegation_chain_broken(party_gap) | - |
| conformance-v0/pinned/s02_r1_witness_missing_from_null_nosig | accepted -> refused | delegation_observation_invalid | delegation_observation_invalid(party_id_missing) | - |
| conformance-v0/pinned/s12_r4_object_vs_object | accepted -> accepted | - | - | finding witness_disagreement |
| conformance-v0/pinned-s28/s28_r3_party_gap | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| conformance-v0/pinned-s28/s28_r4_object_verdict_dup | accepted -> accepted | - | - | finding witness_disagreement |
| interop-v0.2/edge/evidence_empty_array | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/evidence_empty_object | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/evidence_zero | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/grant_key_not_object | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/intent_key_not_object | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/key_identity_noncanonical_signbit | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/key_identity_small_order | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/key_mixed_order | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/key_order8_small_order | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/outcome_not_object | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/receipt_key_not_object | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/receipts_element_not_object | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/require_signatures_false | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/require_signatures_zero | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/seq_duplicate_same_verdict | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_canonical_ok | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_missing_padding | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_noncanonical_trailing_bits | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_trailing_newline | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_urlsafe_alphabet | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/sig_whitespace | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_fraction_truncation_ok | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_hour_24 | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_impossible_day | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_lowercase_tz | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_offset | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_real_day_ok | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_second_60 | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_trailing_newline | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/ts_year_zero | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/unknown_bundle_keys | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/edge/verdict_missing_is_distinct | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_empty_object_accepted | accepted -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_empty_string | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_false | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_missing | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_null | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/action_zero | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/intent_action_missing | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/intent_action_null | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
| interop-v0.2/action-presence/intent_action_zero | refused -> refused | delegation_chain_broken | delegation_chain_broken(party_gap) | - |
