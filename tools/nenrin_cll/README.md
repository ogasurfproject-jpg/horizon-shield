# The NENRIN ledger's head as a CLL -02 checkpoint (offline)

`nenrin_cll.py` reads the ledger's public export (`https://ledger.horizonshield.dev/ledger/export.jsonl`). It checks the
export as one chain, then appends each entry's `entry_sha256` to the MMR that draft-mih-scitt-checkpointed-local-log-02
uses: leaf = SHA-256(0x00 || entry_sha256), and interior node = SHA-256(be64(index + 1) || left || right). For any number
of entries it gives three things:

- a checkpoint: the MMR size, the peaks (the -02 accumulator), the commitment digest, and the bagged root the TRACE
  registry's checkpoints carry;
- the inclusion proof of any entry;
- the consistency proof between any two sizes.

The proofs are in the TRACE registry corpus's `mmr_inclusion` and `mmr_consistency` shapes.

    python3 nenrin_cll.py checkpoint  export.jsonl [--entries N]
    python3 nenrin_cll.py inclusion   export.jsonl n [--entries N]
    python3 nenrin_cll.py consistency export.jsonl A B
    python3 nenrin_cll_check.py proof.json            # accepted or refused
    python3 -I nenrin_cll_test.py                     # NENRIN_CLL_TESTS_PASS

Two checkers read every proof, both written apart from the tool:

- `tools/trace_anchor/hs_trace_checkpoint.py`, which already reproduces the CLL -02 known answers;
- `nenrin_cll_check.py`, a minimal checker that walks down each mountain and back up, with no `index_height` and no
  stack.

What the test covers:

- The tool's MMR gives the CLL -02 vectors' 39 node values and 22 commitments.
- The kept export: 1,651 inclusion proofs at 11 sizes and 77 consistency proofs, each accepted by both checkers.
- Each proof changed one way at a time is refused by both.
- A rewritten history is caught by whoever kept an earlier checkpoint.

`board_cases.py` makes the TSUNAGI board's `nenrin-cll-proofs-v1` cases from the kept export's first 478 entries: 13 real
proofs and each changed in one place, in the TRACE registry corpus's shapes (`--write`, `--check`). The cases stay as they
are when the export grows; the board pins them by sha256, and other people's readers of that corpus shape check this
ledger's real proofs every night.

Nothing is signed: a signed checkpoint needs a key, and no key is made here. Nothing here changes the ledger itself; it
reads the public export.
