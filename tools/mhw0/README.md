# MHW-0: a second reader, and the board's corpus

MHW-0 is a draft of a mutual head witness between two ledgers, written by the author of invinoveritas
(babyblueviper1/preaction-governance-conformance, `examples/mutual-head-witness`, draft 0.1 at commit b8868ae). Log A
(invinoveritas) holds the head log B (this project's NENRIN ledger) serves, as signed Nostr events; log B holds A's signed
head events inside its own chained entries (`tools/peer_head`). The draft's checker, `check_mhw.py`, reads one window of
both and fails it on the draft's checks (B1 to B4, L1 to L5, C1, M1, A's own continuity, and D, A's collision
declarations).

| File | What it is |
| --- | --- |
| `mhw_reader.py` | A second reader. Draft 0 was read from the draft's SPEC.md and vectors alone, before `check_mhw.py` was read; the changes for draft 0.1 from the 0.1 SPEC.md and peers.json, with no code taken from `check_mhw.py`. Standard library only. `check <dir>` reads one window; `batch <in> <out>` answers the board. |
| `build_corpus.py` | Builds the board's corpus from the draft's example at one commit: its data files, peers.json and the collision declarations peers.json names. The corpus holds both ledgers' entries as served, so it is not kept in this repository: the board builds it in each run and checks it against the sha256 pinned in `tools/tsunagi/mhw_corpus.py`. |

Draft 0.1 settles what draft 0 left open, and the reader follows it: L2 and M1 are range checks only (chain agreement is
B3 alone), C1 runs from each direction's first hold to its last, and every fine id is in the draft's table. The reader
takes the declared collisions only from the declarations peers.json names, and counts one only if it passes check D
(A's key, the record's hash, and that hash inside A's chain). On the draft's ten vectors it reports the same ids as the
author's checker, case by case.

## On the board

`tools/tsunagi/mhw_corpus.py` referees it (parse `batch_mhw_referee`): it takes the author's repository at the pinned
commit, builds the corpus, and hands each case's window whole, without the answer;
`{"<case>": {"fails": [ids]}}` back; the set of ids compared with the vectors'. Two rows: this reader, and the author's
`check_mhw.py` pinned to the commit the corpus was built from (adapter `tools/tsunagi/adapters/mhw_check_batch.py`).

What a green cell shows: that this code failed each case on exactly the ids the draft's vectors name, on this window,
offline. Not that the draft's rules are right, that the window is all there is, or that a relay still serves the events.
