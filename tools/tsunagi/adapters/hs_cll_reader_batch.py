#!/usr/bin/env python3
"""TSUNAGI adapter for this project's independent reader of the CLL signed checkpoint (parse "batch_cll_referee"):
the five programs of tools/cll_signed_checkpoint_reader, on the board's CLL corpora (cll_corpus.py).

    python3 -I -B hs_cll_reader_batch.py IN OUT

It loads the programs by path, after checking that each one it uses is the bytes whose sha256 the run records on
checkpointed-local-log issue 272 name (the pins below, also in the reader's SHA256SUMS), and calls them the way their own
main does on each case of the batch: sig03_check.verify for the signature set, ed_check.verify with the stricter rule of
the ed25519 file's note for the two ed25519 groups (for a COSE case, over the Sig_structure of its protected header and
payload, with the kid as the key, as ed_check's main does), rc_check.verify_receipt with the outer tag not counted as a
level and the RFC 9162 leaf rule (the reading its README states) for the receipts, and oc_check.outcome for the
outcomes. It writes {"<case>": {"value": ...}} per case, or {"error": "..."} when a program raises something other than
its own refusal. It decides nothing: the board's referee (cll_corpus.py) compares.

The programs need cryptography (with ML-DSA) and dilithium-py. The board's row installs them at pinned versions in a
virtual environment of their own, tsunagi-hs-cll-venv in the system's temporary directory, outside every directory the
board guards; this adapter runs itself again with that environment's Python when it is started with another.
"""
import base64
import hashlib
import importlib.util
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
READER = os.path.abspath(os.path.join(HERE, "..", "..", "cll_signed_checkpoint_reader"))
# (sha256, file): the hash first, so that no line reads as a name followed by a secret
PINNED = (
    ("6ebcdd543a66f01c08ea324726bad9e3fb2b6e57d4355d4a61e38d543552388a", "sig03_check.py"),
    ("f38d456c99d0c842c2cc084a2a3da244d5617dcb65b68c7ffb0dd279d545ccbd", "ed_check.py"),
    ("fe9c3d5c5c0c192536a3203658a943ee52558704688c4cbaec29a225c7471599", "rc_check.py"),
    ("eb77e55f2472d523ca396670e00589e932a50d8a0dbd8e482ef03b0bf4c3fdbb", "oc_check.py"),
)
VENV = os.path.join(tempfile.gettempdir(), "tsunagi-hs-cll-venv")
SIG03 = "cll-03-signature-v1"
PRE03 = "cll-checkpoint-conformance-pre03-v1"


def load(name):
    for sha, f in PINNED:
        raw = open(os.path.join(READER, f), "rb").read()
        if hashlib.sha256(raw).hexdigest() != sha:
            raise SystemExit("tools/cll_signed_checkpoint_reader/%s is not the pinned bytes (%s)" % (f, sha[:16]))
    spec = importlib.util.spec_from_file_location(name, os.path.join(READER, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(src, dst):
    batch = json.load(open(src, encoding="utf-8"))
    corpus = batch["corpus"]
    out = {}
    if corpus == SIG03:
        s3 = load("sig03_check")
        for c in batch["cases"]:
            try:
                out[c["id"]] = {"value": s3.verify(c, batch["payloads"])[0]}
            except Exception as e:
                out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, e)}
    elif corpus in (PRE03 + "/ed25519-raw", PRE03 + "/ed25519-cose"):
        ed = load("ed_check")
        for c in batch["cases"]:
            try:
                if corpus.endswith("-raw"):
                    ok = ed.verify(bytes.fromhex(c["public_key_hex"]), bytes.fromhex(c["message_hex"]),
                                   bytes.fromhex(c["signature_hex"]), True)
                else:
                    top, _ = ed.dec(bytes.fromhex(c["cose_hex"]))
                    prot_b, _, payload, sig = top[2]
                    prot, _ = ed.dec(prot_b)
                    ok = ed.verify(prot[4], ed.tbs(prot_b, payload), sig, True)
                out[c["id"]] = {"value": ok}
            except Exception as e:
                out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, e)}
    elif corpus == PRE03 + "/receipt":
        rc = load("rc_check")
        rc.TAGLEVEL = 0
        auth, eh = bytes.fromhex(batch["authority_public_key_hex"]), bytes.fromhex(batch["entry_hash_hex"])
        for c in batch["cases"]:
            try:
                ok = rc.verify_receipt(base64.b64decode(c["receipt_b64"]), auth, eh, c["tree_size"], c["leaf_index"], "rfc9162")
            except rc.Bad:
                ok = False
            except Exception as e:
                out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, e)}
                continue
            out[c["id"]] = {"value": ok}
    elif corpus == PRE03 + "/outcome":
        oc = load("oc_check")
        for c in batch["cases"]:
            try:
                out[c["id"]] = {"value": oc.outcome(bytes.fromhex(c["statement_hex"]), c["keys"])[0]}
            except Exception as e:
                out[c["id"]] = {"error": "%s: %s" % (type(e).__name__, e)}
    else:
        raise SystemExit("not a CLL corpus: %r" % corpus)
    json.dump(out, open(dst, "w", encoding="utf-8"), indent=1, sort_keys=True)
    return 0


if __name__ == "__main__":
    if os.path.realpath(sys.prefix) != os.path.realpath(VENV):
        py = os.path.join(VENV, "bin", "python")
        if not os.path.exists(py):
            raise SystemExit("no virtual environment at %s: the row's setup makes it" % VENV)
        os.execv(py, [py, "-I", "-B", os.path.abspath(__file__)] + sys.argv[1:])
    sys.exit(main(sys.argv[1], sys.argv[2]))
