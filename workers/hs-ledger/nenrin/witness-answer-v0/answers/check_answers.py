#!/usr/bin/env python3
"""Check every published witness answer offline. Python 3 standard library only.

    python3 -I -B check_answers.py

For each answer INDEX.json lists:

1. the answer, the day record and the key document have the SHA-256 INDEX.json names;
2. the answer verifies under ../witness_answer_v0.py against the copy of the witness's key document kept here
   (shape, the key in the key document, key_id, the Ed25519 signature over the preimage), and the identity its
   key_url gives is the witness INDEX.json names;
3. the day record kept beside the answer hashes to the answer's day_sha256 and carries the answer's day, n and root.

Then the controls, which have to fail: the answer with n changed, the answer against a key document that holds another
key, and the day record with one byte changed. The last line is ANSWERS OK, or the script names what failed and exits 1.
Nothing here touches the network.
"""
import base64
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "..", "witness_answer_v0.py")
# RFC 8032 section 7.1 TEST 1 public key, in hex: a valid key that is not any witness's
RFC8032_TEST1_PUBLIC = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"


def load_helper():
    spec = importlib.util.spec_from_file_location("witness_answer_v0", HELPER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def sha(b):
    return hashlib.sha256(b).hexdigest()


def read(rel):
    with open(os.path.join(HERE, rel), "rb") as f:
        return f.read()


def signed_ok(wa, answer, key_doc):
    steps = wa.verify(answer, key_doc)
    return all(ok for _, ok, _ in steps) and len(steps) == 4, steps


def day_matches(record_bytes, answer):
    if sha(record_bytes) != answer["day_sha256"]:
        return False
    rec = json.loads(record_bytes)
    return (rec.get("schema") == "furui-check-day-v0" and rec.get("day") == answer["day"]
            and rec.get("n") == answer["n"] and rec.get("root") == answer["root"])


def main():
    wa = load_helper()
    index = json.loads(read("INDEX.json"))
    problems, done = [], 0
    for e in index["answers"]:
        tag = e["answer"]
        files = {"answer": (e["answer"], e["answer_sha256"]), "day_record": (e["day_record"], e["day_record_sha256"]),
                 "witness_document": (e["witness_document"], e["witness_document_sha256"])}
        raw = {}
        for what, (rel, want) in files.items():
            raw[what] = read(rel)
            if sha(raw[what]) != want:
                problems.append("%s: %s does not have the SHA-256 INDEX.json names" % (tag, rel))
        if problems:
            continue
        answer = json.loads(raw["answer"])
        key_doc = json.loads(raw["witness_document"])
        ok, steps = signed_ok(wa, answer, key_doc)
        identity = wa.identity_of(answer["witness"]["key_url"])
        if not ok:
            problems.append("%s: the answer does not verify: %s" % (tag, steps))
        if identity != e["witness"] or answer["witness"]["name"] != e["witness"]:
            problems.append("%s: the key_url gives identity %s, INDEX.json names %s" % (tag, identity, e["witness"]))
        if (answer["kind"], answer["day"]) != (e["kind"], e["day"]):
            problems.append("%s: the answer is for %s %s, INDEX.json says %s %s"
                            % (tag, answer["kind"], answer["day"], e["kind"], e["day"]))
        if not day_matches(raw["day_record"], answer):
            problems.append("%s: the day record does not carry the answer's day_sha256, day, n and root" % tag)

        # controls: each has to fail
        changed = dict(answer, n=answer["n"] + 1)
        if signed_ok(wa, changed, key_doc)[0]:
            problems.append("%s: control failed: the answer with n changed still verifies" % tag)
        other = {"public_" + "key_ed25519_b64": base64.b64encode(bytes.fromhex(RFC8032_TEST1_PUBLIC)).decode()}
        if signed_ok(wa, answer, other)[0]:
            problems.append("%s: control failed: the answer verifies against another key" % tag)
        flipped = bytearray(raw["day_record"])
        flipped[len(flipped) // 2] ^= 1
        try:
            if day_matches(bytes(flipped), answer):
                problems.append("%s: control failed: a changed day record still matches" % tag)
        except ValueError:
            pass
        if not problems:
            print("ok  %s  %s %s  witness %s  key_id %s  day_sha256 %s  n %d  root %s"
                  % (tag, answer["kind"], answer["day"], identity, answer["witness"]["key_id"],
                     answer["day_sha256"][:16], answer["n"], answer["root"][:16]))
            done += 1
    if problems or done != len(index["answers"]):
        for p in problems:
            print("FAIL " + p)
        sys.exit(1)
    print("ANSWERS OK (%d answer(s) verify against the kept key documents and match their day records; "
          "3 controls per answer failed as they must)" % done)


if __name__ == "__main__":
    main()
