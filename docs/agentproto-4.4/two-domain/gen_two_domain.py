#!/usr/bin/env python3
"""Make the records of the two-domain case, byte for byte. Run it and compare with git: nothing should change.

    python3 two-domain/gen_two_domain.py

Two screening domains each sign with a key they serve themselves. Both keys are example keys: each seed is the sha256
of a published line ("agentproto-4.4 example key: " and the domain's host name), so anyone can sign with them. A
signature here shows that a record was not changed after it was made, not who made it.

This writes only inside two-domain/. The records, keys and expected readings of the first part of the example are not
touched.
"""
import base64
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from check import digest, ed25519_public, ed25519_sign, signed_bytes  # noqa: E402

HOSTS = ("screening-a.example", "screening-b.example")
ORIGIN = {h: "https://" + h for h in HOSTS}
SEED = {h: hashlib.sha256(("agentproto-4.4 example key: " + h).encode("ascii")).digest() for h in HOSTS}
A, B = ORIGIN["screening-a.example"], ORIGIN["screening-b.example"]
LISTING = "L-1042"


def sign(record, signer, key_host):
    """Sign with the key of key_host. The signature names signer, which is not always the key's own origin."""
    record = dict(record)
    record["signatures"] = [{"signer": signer, "alg": "ed25519", "sig": base64.b64encode(ed25519_sign(SEED[key_host], signed_bytes(record))).decode("ascii")}]
    return record


def write(rel, obj):
    path = os.path.join(HERE, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(obj, indent=2, ensure_ascii=False) + "\n")
    return rel


def dialog(origin, local_id, step, candidates, continues):
    return {
        "schema": "example-dialog-v0",
        "origin": origin,
        "local_id": local_id,
        "listing": LISTING,
        "step": step,
        "candidates": candidates,
        "continues": continues,
    }


def main():
    files = []
    # What each domain serves at its own origin. Here they are files; a reader would fetch them from the origin.
    for h in HOSTS:
        files.append(write("served/%s.json" % h, {
            "origin": ORIGIN[h],
            "served_at": ORIGIN[h] + "/.well-known/agentproto-example-key.json",
            "public_key_ed25519_b64": base64.b64encode(ed25519_public(SEED[h])).decode("ascii"),
            "note": "Example key. The seed is sha256(\"agentproto-4.4 example key: %s\"), published in gen_two_domain.py, so anyone can sign with it." % h,
        }))

    # Two screening dialogs, one in each domain. Each domain keeps its local ids unique inside itself, and both
    # happen to use dlg-7.
    a_screen = sign(dialog(A, "dlg-7", "screening", ["C-17", "C-23"], None), A, "screening-a.example")
    b_screen = sign(dialog(B, "dlg-7", "screening", ["C-31"], None), B, "screening-b.example")
    files.append(write("dialogs/A-screening.json", a_screen))
    files.append(write("dialogs/B-screening.json", b_screen))

    # A record that states origin B in its signed bytes and names B as signer, but is signed with A's key.
    claims_b = sign(dialog(B, "dlg-9", "screening", ["C-17"], None), B, "screening-a.example")
    files.append(write("dialogs/claims-B-signed-by-A.json", claims_b))

    # Domain A continues a screening dialog with an interview dialog, named three ways.
    files.append(write("continued/by-origin.json", sign(dialog(
        A, "dlg-8", "interview", ["C-17"], {"origin": A, "dialog_sha256": digest(a_screen)}), A, "screening-a.example")))
    files.append(write("continued/by-local-id.json", sign(dialog(
        A, "dlg-10", "interview", ["C-17"], {"local_id": "dlg-7"}), A, "screening-a.example")))
    files.append(write("continued/origin-not-its-key.json", sign(dialog(
        A, "dlg-11", "interview", ["C-17"], {"origin": B, "dialog_sha256": digest(claims_b)}), A, "screening-a.example")))

    files.append(write("expected.json", {"cases": [
        {"continued": "continued/by-origin.json", "verdict": "tied",
         "why": ["named_by_origin_and_sha256", "signed_by_that_origin"], "dialogs": ["dialogs/A-screening.json"]},
        {"continued": "continued/by-local-id.json", "verdict": "cannot be determined",
         "why": ["named_by_local_id_only", "not_bound_to_an_origin"], "dialogs": ["dialogs/A-screening.json", "dialogs/B-screening.json"]},
        {"continued": "continued/origin-not-its-key.json", "verdict": "fail",
         "why": ["named_by_origin_and_sha256", "not_signed_by_that_origin"], "dialogs": ["dialogs/claims-B-signed-by-A.json"]},
    ]}))

    with open(os.path.join(HERE, "MANIFEST.sha256"), "w", encoding="ascii", newline="\n") as f:
        for rel in files:
            with open(os.path.join(HERE, rel), "rb") as g:
                f.write("%s  %s\n" % (hashlib.sha256(g.read()).hexdigest(), rel))
    print("wrote %d files and MANIFEST.sha256" % len(files))


if __name__ == "__main__":
    main()
