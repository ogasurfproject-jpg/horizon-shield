#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_recorded_sets.py: run the agent-evidence-vectors recorded check on the SEKI recorded sets kept next to this file.

A recorded set is a directory holding a SHA256SUMS and the files it lists (corpora/vectors-recorded/README.md of
agent-evidence-vectors). For each set named in SETS below:

  - the list must hash to the pin given here, so a file and its list edited together are still caught;
  - every listed file must hash as listed, and nothing may sit in the set unlisted;
  - a set that declares bindings (BINDINGS.json) must have each one hold. The header view is resolved the way the
    corpus generator resolves it: the held rows must link, each to the one before, and each anchor binding is given
    the header held for its height;
  - each listing in BINDINGS.json must hold: the record file's SHA-256 appears exactly once in its batch's records,
    under the field the listing names. This step is this file's own (stdlib JSON); the corpus check does not read it.

Then changed copies must be refused, so a pass here is not vacuous: one byte changed inside ledger_batch_425.json.ots
after the file digest (the path no longer reaches the block's Merkle root) and the anchor bindings moved to the block
before (the proof attests no Merkle root there) must each draw anchor-mismatch, and a record changed by one byte must
no longer be listed in its batch.

The bindings check is agent_evidence_vectors.recorded.check_set, from the package version pinned in
.github/requirements/agent-evidence-vectors.txt; this file runs in CI (.github/workflows/recorded-sets.yml). Exit 0
when every set verifies and every changed copy is refused.
"""
import hashlib
import json
import shutil
import sys
import tempfile
from pathlib import Path

from agent_evidence_vectors.recorded import check_set

HERE = Path(__file__).resolve().parent
SETS = {
    "2026-12-02": "1308708a251d0872082c69d6cfea5d7560c36e0c74dd1a7299894adf0e4da527",
    "2026-12-02-ots": "f92cb294bed4d4efe8f76d248f6b99bebed95af39c193a456169032f4f85da19",
    "2026-12-22-coverage-ots": "1f2490ce68f88c5b0c7285bb8faf7f3b8784bedc8d17d262d7cac0c5b615d23d",
}
BTC = "opentimestamps-bitcoin-header"
PATH_TAIL = "fdab45d367abfba99c07f1d82942101961c728fa095276229e5018ab16fab6d3"


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def block_id(header):
    return hashlib.sha256(hashlib.sha256(header).digest()).digest()[::-1].hex()


def pointer(doc, ptr):
    for token in ptr[1:].split("/"):
        token = token.replace("~1", "/").replace("~0", "~")
        doc = doc[int(token)] if isinstance(doc, list) else doc[token]
    return doc


def declared(set_dir):
    path = set_dir / "BINDINGS.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def resolved_bindings(set_dir, decl):
    """The bindings the set declares, each anchor given the header the view holds for its height."""
    if decl is None:
        return []
    view = decl["headerView"]
    rows = pointer(json.loads((set_dir / view["file"]).read_text(encoding="utf-8")), view["pointer"])
    held, previous = {}, None
    for row in rows:
        header = bytes.fromhex(row["hex"])
        if len(header) != 80 or (previous is not None and header[4:36][::-1].hex() != previous):
            raise SystemExit("%s: the header view does not link at height %s" % (set_dir.name, row["height"]))
        previous = block_id(header)
        held[row["height"]] = {"height": row["height"], "header": row["hex"], "id": previous}
    out = []
    for item in decl["bindings"]:
        binding = dict(item)
        if binding["type"] == BTC:
            height = binding.pop("height")
            if height not in held:
                raise SystemExit("%s: no header held for block %s" % (set_dir.name, height))
            binding["block"] = held[height]
        out.append(binding)
    return out


def listing_problems(set_dir, decl, record_bytes=None):
    """Listings that do not hold: the record's SHA-256 must appear exactly once under the named field."""
    problems = []
    for item in (decl or {}).get("listings", []):
        body = (record_bytes or {}).get(item["record"]) or (set_dir / item["record"]).read_bytes()
        batch = json.loads((set_dir / item["batch"]).read_text(encoding="utf-8"))
        found = [r for r in batch.get("records", []) if isinstance(r, dict) and r.get(item["field"]) == sha256(body)]
        if len(found) != 1:
            problems.append("%s not listed once in %s (%d)" % (item["record"], item["batch"], len(found)))
    return problems


def relist(set_dir):
    """Write a fresh SHA256SUMS for a changed copy; returns the new list's SHA-256."""
    lines = []
    for f in sorted(p.name for p in set_dir.iterdir() if p.is_file() and p.name != "SHA256SUMS"):
        lines.append("%s  ./%s\n" % (sha256((set_dir / f).read_bytes()), f))
    body = "".join(lines).encode()
    (set_dir / "SHA256SUMS").write_bytes(body)
    return sha256(body)


def main():
    failed = False
    for name, pin in SETS.items():
        set_dir = HERE / name
        decl = declared(set_dir)
        bindings = resolved_bindings(set_dir, decl)
        codes = check_set(set_dir, pin, bindings)
        listings = listing_problems(set_dir, decl)
        ok = not codes and not listings
        print("%s: %s, %d bindings, %d listings%s" % (
            name, "verified" if ok else "FAILED", len(bindings), len((decl or {}).get("listings", [])),
            "" if ok else " " + " ".join(codes + listings)))
        failed = failed or not ok

    anchored = HERE / "2026-12-02-ots"
    decl = declared(anchored)
    with tempfile.TemporaryDirectory() as td:
        copy = Path(td) / "2026-12-02-ots"
        shutil.copytree(anchored, copy)
        proof = bytearray((copy / "ledger_batch_425.json.ots").read_bytes())
        at = bytes(proof).rfind(bytes.fromhex(PATH_TAIL))
        if at < 65:
            raise SystemExit("the last prepend of the path was not found after the file digest")
        proof[at] ^= 0x01
        (copy / "ledger_batch_425.json.ots").write_bytes(bytes(proof))
        codes = check_set(copy, relist(copy), resolved_bindings(copy, decl))
        refused = "anchor-mismatch" in codes
        print("changed copy, one byte of a proof's path: %s (%s)" % ("refused" if refused else "NOT REFUSED", " ".join(codes) or "no codes"))
        failed = failed or not refused

    view = json.loads((anchored / "header_view.json").read_text(encoding="utf-8"))
    before = {r["height"]: r["hex"] for r in view["headers"]}[978555]
    moved = []
    for b in resolved_bindings(anchored, decl):
        b = dict(b)
        if b["type"] == BTC:
            b["block"] = {"height": 978555, "header": before, "id": block_id(bytes.fromhex(before))}
        moved.append(b)
    codes = check_set(anchored, SETS["2026-12-02-ots"], moved)
    refused = "anchor-mismatch" in codes
    print("anchor bindings moved to block 978555: %s (%s)" % ("refused" if refused else "NOT REFUSED", " ".join(codes) or "no codes"))
    failed = failed or not refused

    changed = bytearray((anchored / "admission_report.json").read_bytes())
    changed[-2] ^= 0x01
    problems = listing_problems(anchored, decl, {"admission_report.json": bytes(changed)})
    refused = any(p.startswith("admission_report.json not listed") for p in problems)
    print("a record changed by one byte: %s" % ("no longer listed" if refused else "STILL LISTED"))
    failed = failed or not refused

    print("RECORDED_SETS_OK" if not failed else "RECORDED_SETS_FAILED")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
