# The FURUI day record of 2026-11-03, as agent-evidence-vectors keeps it

`bytes/` is the corpus member `horizon-furui-day-2026-11-03` of probityai/agent-evidence-vectors, byte for byte as its
releases 0.39.0 to 0.41.0 hold it under `corpora/vectors-recorded/sets/horizon-furui-day-2026-11-03/bytes/`: the two
leaf envelopes of the content check runner's day record of 2026-11-03, as the runner served them on 2026-11-10, the
last day it kept them, and the runner key file. `LICENSE` is the set's own. `day-record.json` is that day record's
canonical bytes as the ledger serves them (sha256 `280f70f3688bdc18f3a5f8f735889f30d4a52be8e394c98601a160fcaf229f3f`,
ledger entry 250).

The occurrence-binding workflow runs two checks on them, with the corpus at the version pinned in
`.github/requirements/agent-evidence-vectors.txt`:

1. `agent-evidence-vectors recorded check bytes --member horizon-furui-day-2026-11-03`: these are the bytes the member
   pins.
2. `python ../furui_day_root_check.py .`: the day record hashes to the digest each leaf names, and each leaf's audit
   path rebuilds the root the day record states, with nothing but SHA-256.

Neither checks the runner's Ed25519 signatures or the Bitcoin anchor of entry 250, and neither shows that the check
recorded in a leaf was right.
