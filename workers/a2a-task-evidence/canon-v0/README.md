# a2a-task-evidence-canon-v0

Vectors for the serialization the A2A Task Evidence proposal (a2aproject/A2A issue 2576) has not fixed yet. Its
reference implementation derived the `evidenceId` as the SHA-256 of a sorted-key, compact JSON text written with
`ensure_ascii` until 2026-12-16, when action-state-group/capsule-evidence#691 (commit `e81057b`) changed it to RFC 8785
and pinned seven cases of this set (TE-01..03, M-01..03 and the published vector's own id) in its
`test_canonicalization.py`; the draft's section 12 asks a profile to fix Unicode, numbers and map ordering and to show
it with cross-binding vectors. Until a profile does, a vector set that carried only one answer could not tell a binding
which rule it implemented, so this one carries every candidate.

`vectors.json` holds nine vectors. Each input is serialized eight ways, the combinations of three independent choices
written out in `canon.py`:

| choice | one side | other side |
|---|---|---|
| escaping | `ascii-lower`: every character outside U+0020..U+007E, DEL (U+007F) included, as `\uXXXX`, lower case hex, surrogate pairs above U+FFFF, but for the short escapes below | `utf8`: only `"`, `\` and the characters below U+0020 escaped, everything else, DEL included, its UTF-8 bytes |
| numbers | `python-repr`: a value written 1.0 stays 1.0 | `ecmascript`: Number.prototype.toString, so 1.0 is 1 |
| order | `code-point`: member names by Unicode code point | `utf16`: by UTF-16 code unit |

Both escapings write `"` and `\` as `\"` and `\\`, and U+0008, U+0009, U+000A, U+000C and U+000D in their short forms `\b`, `\t`,
`\n`, `\f` and `\r`; the other characters below U+0020 are `\u00XX`, lower case hex. No whitespace is written. The seven
serialized vectors hold none of these characters, so a binding that writes `\u0009` for a tab places the same way
here and differs on a text with a tab in it.

For every vector, `outputs` lists each distinct result once: the bytes (`canonical_utf8_hex`), their SHA-256, the forms
that give them, and the named rules among those forms. Four rules are named:

| name | form | what it is |
|---|---|---|
| `reference` | ascii-lower / python-repr / code-point | `canonical_json_digest` of the reference implementation before `e81057b` (2026-12-16); from that commit it gives the `rfc8785` output |
| `rfc8785` | utf8 / ecmascript / utf16 | RFC 8785, the JSON Canonicalization Scheme |
| `codepoint-ascii-integer` | ascii-lower / ecmascript / code-point | the rule of AER-1's chain entry digest (Section 7.1 of draft-zambo-aer1-26) as its author describes it in the issue, on the integral numbers these vectors hold; the draft's metadata block (Section 3.1) carries strings only, so the integer form arises only in the chain entry's seq |
| `python-utf8` | utf8 / python-repr / code-point | `json.dumps(..., sort_keys=True, separators=(',', ':'), ensure_ascii=False)` |

## The vectors

| id | construction | what changes | outputs |
|---|---|---|---|
| TE-00 | evidenceId | the payload as published, ASCII only | 1: `44539bed…`, the published evidenceId, under every form |
| TE-01 | evidenceId | the artifact is named 見積書 (Japanese for estimate) | 2: `0d88e500…` (ascii-lower), `fe45cf90…` (utf8) |
| TE-02 | evidenceId | `transcript[0].sequence` carried as 0.0 | 2: `3ca0a13a…` (python-repr), `44539bed…` (ecmascript) |
| TE-03 | evidenceId | both changes | 4, one per escaping and numbers pair |
| M-01 | minimal | `{"artifact":"見積書"}` | 2: `aafd7239…`, `5f7b075b…` |
| M-02 | minimal | `{"seq":1.0}` | 2: `156e8f01…`, `b41e95c4…` |
| M-03 | minimal | members named U+E001 and U+10000 | 4: order times escaping |
| CB-01 | carried bytes | bytes in no canonical form, hashed as carried | confirms; every re-serialization differs |
| CB-02 | carried bytes | claimed digest over NFC, bytes carried in NFD | does not confirm; normalizing first would |

The TE vectors change one value of the reference implementation's positive vector at a time. Their member names are
the payload's fixed ASCII names, so order cannot split them: it splits only a construction that hashes an object whose
member names a caller chooses, which M-03 shows. The carried-bytes vectors are for a construction that keeps the exact
bytes it hashed and never re-serializes them, as AER-1 does for its output commitment.

## How to read your binding

Parse `input_text`, serialize it the way your binding does, take the SHA-256 and find it under `outputs`. The forms
listed there are the choices your binding is consistent with; across TE-03 and M-03 they narrow to one. A digest that is
not listed means a choice outside these three, or a different input. For a carried-bytes vector, hash
`carried_utf8_hex` as it is and compare with `claimed_sha256`; `expect` says what a verifier that neither re-serializes
nor normalizes reports.

`check_vectors.py` does the placing for a report: `--report R --as NAME` scores the answers in R against a named rule
and prints the forms every answer is consistent with.

## How the numbers are checked

- `gen_vectors.py --check` regenerates the set; `check_vectors.py` recomputes every output from its input under every
  form and refuses changed copies (a byte of an output, two outputs' forms swapped, a carried-bytes verdict flipped,
  an RFC 8785 report scored as the reference). Python standard library only, written here.
- `.github/workflows/a2a-task-evidence-canon.yml` runs, in GitHub Actions, two RFC 8785 implementations written
  elsewhere: Trail of Bits' `rfc8785` 0.1.4 (PyPI) and Samuel Erdtman's `canonicalize` 5.1.0 (npm). Each must give the
  `rfc8785` output on every vector.
- The same workflow runs the reference implementation from its own repository three times: at the commit the vectors
  were taken from, `canonical_json_digest` must give the `reference` output on every vector; at `e81057b` and at the
  head of its default branch, the `rfc8785` output. Each time `verify_evidence_bundle`, on a bundle presenting each
  output's digest as the `evidenceId`, must report `contentBinding` PASS for that output and FAIL for every other. The
  change first showed here on 2026-12-17, in the job at the head (capsule-evidence at `70493af`): on all seven
  serialized vectors the `reference` output was gone and the `rfc8785` output was there, with `contentBinding` PASS for
  it alone.
- Brennan Zambo (zambodotdev), the author of AER-1, recomputed all nine cases from the draft text with a serializer
  written from the draft rather than from this set's code: every output of the seven serialized vectors, each with
  exactly the forms listed for it, the AER-1 form on `codepoint-ascii-integer` in all seven, and CB-01 and CB-02 as
  `expect` says ([his comment in the issue](https://github.com/a2aproject/A2A/issues/2576#issuecomment-7480814179)).
- Every night the TSUNAGI board (`tools/tsunagi`) runs the reference implementation at the head of its default branch
  on the corpus `a2a-task-evidence-canon-v0/rfc8785` (on `/reference`, 7/7 every night from 2026-12-07 to 2026-12-15;
  from 2026-12-16 its row wrote no answers, because the board's setup did not install the `rfc8785` library the new
  code imports; see the row's note), and the serializers of AER-1's two conformance runners
  (zambodotdev/aer-1, `conformance.py` and `conformance.js`), also at the head of their branch, on
  `a2a-task-evidence-canon-v0/codepoint-ascii-integer`, beside this project's own row on all three corpora. The
  corpora, `tools/tsunagi/expected/a2a-task-evidence-canon-v0-{reference,rfc8785,codepoint-ascii-integer}.json`, are
  written by `gen_vectors.py` from `vectors.json` and pinned in `run_board.py`. Another binding can be scored on the
  corpus of its own rule the same way, as a row on the board or with `tools/tsunagi/ci_run.py` in its own CI.

## Source and license

The TE inputs are derived from `evidenceBundle.taskEvidencePayload` of
`examples/a2a-task-evidence/vectors/positive_vector.json` in action-state-group/capsule-emit at
`daff26e1776bec3919c90a32fe41c22d9a9b5f5d` (file SHA-256 `a4dbf66c…`), Apache-2.0; see NOTICE. The rule named
`codepoint-ascii-integer` is as its author described it in the issue; no AER-1 code was run to write it. This set
does not say which rule a profile should pick.
