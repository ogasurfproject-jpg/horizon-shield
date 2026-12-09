#!/usr/bin/env python3
"""Generate two proposed additions to the s3-unknown-fields group, as a request from
ogasurfproject-jpg on a2aproject/A2A#2122 (2026-12-08):

  1. an unknown field as the ONLY difference between two signatures
     (the existing pairs differ by three legacy v0.3 keys at once, so a verifier could
     match them for the wrong reason: "legacy fields" rather than "fields outside the schema");
  2. an unknown leaf three levels down (object -> array -> object), which separates a
     verifier that drops unknown keys only at the top level or only in known messages.

Each case is a twin pair, signed over each of the two forms, so the pair's signed preimages
differ in exactly one leaf and nothing else.

Run: python3 make_vectors.py   (writes the four vectors here, idempotently, and prints the readings)
"""
import copy
import hashlib
import json
import os
import sys

import refsign as R

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get("VECTOR_OUT", HERE)  # in place by default: this directory is the proposal

# The corpus' own 1.0-shaped base card (a2a-card-sign-v01), without the v0.3 legacy keys.
BASE = {
    "name": "Interop Probe",
    "description": "Probe card for cross-SDK signature checks",
    "version": "1.0.0",
    "supportedInterfaces": [
        {"url": "https://example.com/a2a/v1", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}
    ],
    "capabilities": {"streaming": True, "pushNotifications": False},
    "defaultInputModes": ["text/plain"],
    "defaultOutputModes": ["text/plain"],
    "skills": [{"id": "probe", "name": "Probe", "description": "Answers a probe", "tags": ["probe"]}],
}

TYPE_NAMES = {"FLOAT": float, "INT": int, "NUMBER": float, "STRING": str}


def drop(obj, path):
    """Return a copy of obj with the leaf at `path` removed. Path items are keys or indices."""
    o = copy.deepcopy(obj)
    *parents, leaf = path
    cur = o
    for p in parents:
        cur = cur[p]
    if isinstance(leaf, int):
        del cur[leaf]
    else:
        cur.pop(leaf, None)
    return o


def make(case_id, what, card, signed_paths, rationale):
    """signed_paths: list of (suffix, path-to-drop or None) -> one file per signed form."""
    files = []
    for suffix, path in signed_paths:
        signed_form = copy.deepcopy(card) if path is None else drop(card, path)
        sig = R.sign_card(card, signed_form)
        served = copy.deepcopy(card)
        served["signatures"] = [sig]
        canon = R.jcs(signed_form)
        retain = path is None  # signed over the served form (unknown field retained)
        doc = {
            "id": case_id + suffix,
            "clause": "a2a-spec-8.4.1",
            "spec_ref": "https://a2a-protocol.org/latest/specification/#841-canonicalization-requirements",
            "layer": "signature",
            "axis": "unknown-fields",
            "case": what[0],
            "what": what[1],
            "disposition": "MUST-ACCEPT under accept_under, MUST-REJECT under reject_under",
            "accept_under": ["unknown-retain"] if retain else ["unknown-exclude"],
            "reject_under": ["unknown-exclude", "unknown-reject"] if retain else ["unknown-retain", "unknown-reject"],
            "signer": "reference (ES256, RFC 6979)",
            "rationale": rationale,
            "canonical_utf8_hex": canon.hex(),
            "canonical_sha256": hashlib.sha256(canon).hexdigest(),
            "served_card": served,
        }
        files.append(doc)
    return files


def main():
    os.makedirs(OUT, exist_ok=True)
    written = []

    # --- 1. one unknown top-level leaf, nothing else ---------------
    card_a = copy.deepcopy(BASE)
    card_a["x-lease"] = "lease-2"
    a = make(
        "S3-G-014",
        ("single_unknown_top_level",
         "x-lease, one unknown top-level string, on a card whose only other keys are all in the schema"),
        card_a,
        [("", None), ("E", ("x-lease",))],
        "The served card carries one field outside the AgentCard schema. Both signatures are over the same "
        "JSON except for that single leaf: the base form (signature suffix '') covers it, the exclude form "
        "(suffix 'E') does not. Nothing else in the two preimages differs, so a verifier that matches one and "
        "not the other is looking at schema membership rather than at the legacy v0.3 keys S3-001/S3-002 pair on.",
    )

    # --- 2. unknown leaf three levels down -------------------------
    card_b = copy.deepcopy(BASE)
    card_b["capabilities"]["extensions"] = [
        {"uri": "https://example.com/ext/probe", "x-ext-note": "depth-3"}
    ]
    b = make(
        "S3-G-016",
        ("unknown_three_levels_down",
         "capabilities.extensions[0].x-ext-note (object -> array -> object, out of schema at depth 3)"),
        card_b,
        [("", None), ("E", ("capabilities", "extensions", 0, "x-ext-note"))],
        "The unknown leaf sits under capabilities -> extensions (a defined repeated message) -> element. Its "
        "parent message is in the schema, its grandparent is in the schema, and only the key is not, so a "
        "verifier that drops unknown keys at the top level, or only outside known messages, keeps this one and "
        "matches the base form. The exclude form drops the single leaf and keeps the extension element with its "
        "in-schema uri, so the pair differs in one leaf at depth 3 and nothing else.",
    )

    for doc in a + b:
        p = os.path.join(OUT, doc["id"] + ".json")
        json.dump(doc, open(p, "w"), indent=2, sort_keys=True)
        written.append(doc)

    print(f"{'id':12} {'signed form':28} {'bytes':>5}  sha256[:16]       accept_under")
    for doc in written:
        form = "served (unknown-retain)" if doc["accept_under"] == ["unknown-retain"] else "exclude (unknown-exclude)"
        print(f"{doc['id']:12} {form:28} {len(doc['canonical_utf8_hex']) // 2:5}  "
              f"{doc['canonical_sha256'][:16]}  {','.join(doc['accept_under'])}")

    # --- what actually differs between the two signatures of a pair ---
    print("\nleaf delta between the two signed preimages of each pair:")
    for pair in ((written[0], written[1]), (written[2], written[3])):
        c1 = json.loads(bytes.fromhex(pair[0]["canonical_utf8_hex"]).decode())
        c2 = json.loads(bytes.fromhex(pair[1]["canonical_utf8_hex"]).decode())
        d1, d2 = R.jcs(c1), R.jcs(c2)

        def walk(o, pre=""):
            out = {}
            if isinstance(o, dict):
                for k, v in o.items():
                    out.update(walk(v, f"{pre}/{k}" if pre else k))
            elif isinstance(o, list):
                for i, v in enumerate(o):
                    out.update(walk(v, f"{pre}[{i}]"))
            else:
                out[pre] = repr(o)
            return out

        l1, l2 = walk(c1), walk(c2)
        print(f"  {pair[0]['id']} vs {pair[1]['id']}: only_in_served={sorted(set(l1) - set(l2))} "
              f"only_in_exclude={sorted(set(l2) - set(l1))} bytes {len(d1)} vs {len(d2)}")

    print(f"\nwrote {len(written)} files to {OUT}")


if __name__ == "__main__":
    sys.exit(main())
