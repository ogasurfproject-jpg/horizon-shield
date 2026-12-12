#!/usr/bin/env python3
"""s5-rule1-seven-inputs: the seven input variants of a2aproject/A2A#2122 as a group of the corpus.

kuangmi-bit ran seven variants of the specification's worked example (section 8.4.1, the card as served) through the
official SDKs (issuecomment-7531506944, 2026-12-08, and 7573586789, 2026-12-10) and asked for them as a group
(7573586789: "Yes to the seven inputs as a group"). They differ from one another by the presence of one value only:

  1  as printed                              (the served card of the section)
  2  no capabilities.streaming               (an optional-keyword field absent)
  3  no capabilities.pushNotifications       (an optional-keyword field absent)
  4  description: ""                         (a REQUIRED field at its default)
  5  no description                          (a REQUIRED field absent)
  6  skills: []                              (a REQUIRED repeated field at its default)
  7  no skills                               (a REQUIRED repeated field absent)

Every cover below is computed by this corpus's own code (vectors.py: rule1, prune_empty, served_as_is, canon;
vectors_s2.py: descriptor_scope), not taken from the reports. For each input there is one vector per distinct cover
its readings give, signed over that cover with the corpus's test key (vectors.sign, RFC 6979); accept_under lists the
readings that give that cover. Two more vectors carry, on inputs 2 and 3, the signature over input 1's rule-1 cover:
the cover a parse-then-marshal signer produces for all three (kuangmi-bit's a2a-go column), which no reading of
inputs 2 and 3 gives, so every reading rejects them.

The a2a-go parse -> marshal column is recorded in MANIFEST.json as kuangmi-bit reported it (s5_go_observed), with
its source; it is not recomputed here and is not a reading. The served card is the first JSON block of section 8.4.1
of a2aproject/A2A docs/specification.md at 33e0c1a62d5d, embedded below.

Run from interop-matrix/ with a2a-sdk 1.2.1 and rfc8785 0.1.4 installed (requirements.txt):
  python3 vectors/a2a-card-sign-v01/s5-rule1-seven-inputs/make_vectors.py [--manifest]
Writes the vectors here, idempotently. With --manifest, also writes the group into MANIFEST.json (groups, counts,
vectors, s5_readings, s5_sdk_forms, s5_go_observed, generator_s5); the earlier groups are not touched.
"""
import copy, hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
MATRIX = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, MATRIX)
import matrix as m  # noqa: E402
import vectors as v  # noqa: E402
import vectors_s2 as s2  # noqa: E402
from a2a.types import AgentCard  # noqa: E402

GROUP = "s5-rule1-seven-inputs"
SPEC_REF = v.SPEC_REF
SPEC_AT = "a2aproject/A2A docs/specification.md at 33e0c1a62d5d, section 8.4.1, first JSON block (the card as served)"
SERVED = {
    "name": "Example Agent",
    "description": "An example agent that echoes messages.",
    "supportedInterfaces": [{"url": "https://example.com/a2a/v1", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}],
    "version": "1.0.0",
    "capabilities": {"streaming": False, "pushNotifications": False, "extensions": []},
    "defaultInputModes": ["text/plain"],
    "defaultOutputModes": ["text/plain"],
    "skills": [{"id": "echo", "name": "Echo", "description": "Echoes the input.", "tags": ["echo"]}],
}
READINGS = ["rule-1-as-written", "rule-1-served-scope", "rule-1-descriptor-scope", "rule-1-element-collapse", "prune-empty", "served-as-is"]
INPUTS = [
    ("as_printed", "the card as the section serves it", None),
    ("no_streaming", "capabilities.streaming absent (optional keyword)", ("capabilities", "streaming")),
    ("no_push_notifications", "capabilities.pushNotifications absent (optional keyword)", ("capabilities", "pushNotifications")),
    ("description_empty", "description \"\" (REQUIRED, at its default)", ("description", "")),
    ("no_description", "description absent (REQUIRED)", ("description",)),
    ("skills_empty", "skills [] (REQUIRED repeated, at its default)", ("skills", [])),
    ("no_skills", "skills absent (REQUIRED repeated)", ("skills",)),
]
GO_OBSERVED = {
    "source": ["https://github.com/a2aproject/A2A/issues/2122#issuecomment-7531506944",
               "https://github.com/a2aproject/A2A/issues/2122#issuecomment-7573586789",
               "https://github.com/a2aproject/A2A/issues/2122#issuecomment-7643038953",
               "https://github.com/a2aproject/A2A/issues/2122#issuecomment-7649264348"],
    "by": "kuangmi-bit", "implementation": "a2a-go/v2 at 1f826801 (main), test key of testkey_jwks.json, no network",
    "note": "As reported, not recomputed by this corpus (which does not run outside code; it does not run the Go SDK). The served-bytes column equals this corpus's served-as-is on all seven. parse_then_marshal is not a reading: as a column it equals none of the six. It is what a signer gets by decoding the served card into the SDK's struct and re-encoding it: an absent optional keyword re-emits as its zero value, an absent required string as \"\", an absent required repeated field as null. It therefore joins inputs 1 to 3 and inputs 4 and 5 as it stands, and keeps 6 and 7 apart ([] is 2 bytes, null is 4, hence 354 vs 356). On the inputs whose fields are all present (1, 4 and 6) it gives the rule-1-as-written cover. Where a field is absent it re-emits a value: inputs 2 and 3 get input 1's cover and input 5 gets input 4's, which is also the cover rule-1-descriptor-scope gives for input 5, while input 7 gets a cover (356) that no reading gives for any input. It differs from served-as-is on all seven. prune-empty joins 4 with 5 and 6 with 7; this column joins 1 to 3 and 4 and 5. S5-REJECT-019 and S5-REJECT-020 depend on the same shape: inputs 1, 2 and 3 share one parse_then_marshal cover, so a signer that re-serializes cannot keep them apart; the two vectors make that observable on the verifier side, and every reading rejects them. The explanation of this column is kuangmi-bit's (issuecomment-7643038953, corrected in issuecomment-7649264348: rows 1 and 4 equal rule-1-as-written too, not row 6 alone), who also checked that this record reproduces both columns as measured.",
    "served_bytes": ["447/edded178", "429/a5747c51", "421/b51cfa1d", "409/3d626ff5", "392/2bb8ed28", "370/90907e4e", "358/81c3c47c"],
    "parse_then_marshal": ["431/27aa442d", "431/27aa442d", "431/27aa442d", "393/d4b20207", "393/d4b20207", "354/d399b764", "356/4bc0bbd9"],
}


def variant(path):
    c = copy.deepcopy(SERVED)
    if path is None:
        return c
    if len(path) == 2 and isinstance(path[1], str) and path[0] == "capabilities":
        del c["capabilities"][path[1]]
    elif len(path) == 2:
        c[path[0]] = path[1]
    else:
        del c[path[0]]
    return c


def element_collapse(x):
    """Array elements that become empty under recursive removal are removed; then rule 1 served scope."""
    def strip(y):
        if isinstance(y, dict):
            return {k: strip(w) for k, w in y.items()}
        if isinstance(y, list):
            out = []
            for e in y:
                e2 = strip(e)
                if isinstance(e2, (dict, list)) and v.prune_empty(e2) is None:
                    continue
                out.append(e2)
            return out
        return y
    return v.rule1(strip(x), AgentCard.DESCRIPTOR)


def forms(card):
    r1 = v.canon(v.rule1(card, AgentCard.DESCRIPTOR))
    return {"rule-1-as-written": r1, "rule-1-served-scope": r1,
            "rule-1-descriptor-scope": v.canon(s2.descriptor_scope(card, AgentCard.DESCRIPTOR)),
            "rule-1-element-collapse": v.canon(element_collapse(card)),
            "prune-empty": v.canon(v.prune_empty(card)), "served-as-is": v.canon(v.served_as_is(card))}


def short(b):
    return "%d/%s" % (len(b), hashlib.sha256(b).hexdigest()[:8])


def sdk_form(card):
    """a2a-sdk 1.2.1's own canonical bytes (ParseDict, then signing._canonicalize_agent_card), as matrix.py reads them."""
    return m.py_canon(card, text=True)["text"].encode()


def main():
    priv, _pem, _jwks = m.test_key()
    pub = priv.public_key()
    docs, sdk = [], {}
    cards = [variant(p) for _n, _w, p in INPUTS]
    fs = [forms(c) for c in cards]
    # the facts the group is about, checked before anything is written
    r1 = [f["rule-1-served-scope"] for f in fs]
    assert fs[0]["rule-1-as-written"] == fs[0]["prune-empty"] and short(r1[0]) == "431/27aa442d", "input 1 is not the printed form"
    assert len(set(r1)) == 7, "rule 1 (served scope) does not give seven distinct covers"
    assert len(set(f["served-as-is"] for f in fs)) == 7
    assert fs[3]["prune-empty"] == fs[4]["prune-empty"] and fs[5]["prune-empty"] == fs[6]["prune-empty"]
    assert fs[3]["rule-1-descriptor-scope"] == fs[4]["rule-1-descriptor-scope"] and fs[5]["rule-1-descriptor-scope"] == fs[6]["rule-1-descriptor-scope"]
    assert [short(f["served-as-is"]) for f in fs] == GO_OBSERVED["served_bytes"], "served-as-is differs from a2a-go's served-bytes column"
    for (name, _w, _p), c, f in zip(INPUTS, cards, fs):
        s = sdk_form(c)
        sdk[name] = {"a2a-python-1.2.1": {"equals": "prune-empty" if s == f["prune-empty"] else "neither", "sha256": hashlib.sha256(s).hexdigest(), "len": len(s)}}
        assert s == f["prune-empty"], name + ": a2a-sdk 1.2.1 does not give prune-empty"
    k = 0
    for i, ((name, what, _p), card, f) in enumerate(zip(INPUTS, cards, fs), 1):
        groups = {}
        for r in READINGS:
            groups.setdefault(f[r], []).append(r)
        for payload, acc in sorted(groups.items(), key=lambda kv: READINGS.index(kv[1][0])):
            k += 1
            sig = v.sign(priv, payload)
            assert v.ref_verify(pub, sig, payload)
            rej = [r for r in READINGS if r not in acc]
            docs.append({"id": "S5-%03d" % k, "clause": "a2a-spec-8.4.1", "spec_ref": SPEC_REF, "layer": "signature", "axis": "presence",
                         "case": "input_%d_%s" % (i, name), "what": "input %d of 7: %s" % (i, what),
                         "disposition": "MUST-ACCEPT under accept_under, MUST-REJECT under reject_under",
                         "accept_under": acc, "reject_under": rej, "signer": "reference (ES256, RFC 6979)",
                         "rationale": "Input %d of the seven variants of the section's own example that differ by the presence of one value (a2aproject/A2A#2122). The signature covers the %s form (%s). A verifier that reads the card another way computes another cover and rejects it." % (i, " / ".join(acc), short(payload)),
                         "canonical_utf8_hex": payload.hex(), "canonical_sha256": hashlib.sha256(payload).hexdigest(),
                         "served_card": dict(card, signatures=[sig])})
    for i in (2, 3):
        k += 1
        payload = r1[0]
        sig = v.sign(priv, payload)
        assert v.ref_verify(pub, sig, payload) and payload not in fs[i - 1].values()
        name, what, _p = INPUTS[i - 1]
        docs.append({"id": "S5-REJECT-%03d" % k, "clause": "a2a-spec-8.4.1", "spec_ref": SPEC_REF, "layer": "signature", "axis": "presence",
                     "case": "input_%d_%s_with_input_1_cover" % (i, name), "what": "input %d of 7 (%s) carrying the signature over input 1's rule-1 cover" % (i, what),
                     "disposition": "MUST-REJECT", "accept_under": [], "reject_under": READINGS, "signer": "reference (ES256, RFC 6979)",
                     "rationale": "Input %d differs from input 1 only by one absent optional value. Its signature is the one over input 1's cover (431/27aa442d), which is what a signer that parses the card and serializes it again produces for both (a2a-go parse -> marshal as kuangmi-bit reported it). No reading of input %d gives that cover, so every reading rejects: a card that differs by the presence of one value does not verify against a signature made over the other." % (i, i),
                     "canonical_utf8_hex": payload.hex(), "canonical_sha256": hashlib.sha256(payload).hexdigest(),
                     "served_card": dict(cards[i - 1], signatures=[sig])})
    written = []
    for d in docs:
        p = os.path.join(HERE, d["id"] + ".json")
        data = (json.dumps(d, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode()
        open(p, "wb").write(data)
        written.append({"path": GROUP + "/" + d["id"] + ".json", "sha256": hashlib.sha256(data).hexdigest()})
    print("%-15s %-42s %-60s" % ("id", "case", "accept_under"))
    for d in docs:
        print("%-15s %-42s %s  %s" % (d["id"], d["case"], ",".join(d["accept_under"]) or "-", short(bytes.fromhex(d["canonical_utf8_hex"]))))
    if "--manifest" in sys.argv:
        mp = os.path.join(HERE, "..", "MANIFEST.json")
        man = json.load(open(mp, encoding="utf-8"))
        man["vectors"] = [x for x in man["vectors"] if not x["path"].startswith(GROUP + "/")] + written
        if GROUP not in man["groups"]:
            man["groups"].append(GROUP)
        man["counts"]["presence_seven"] = len(docs)
        man["counts"]["total"] = len(man["vectors"])
        man["s5_readings"] = {"axis": "presence", "inputs": [{"n": i, "case": n, "what": w} for i, (n, w, _p) in enumerate(INPUTS, 1)],
                              "served_card": SPEC_AT, "readings": READINGS,
                              "note": "rule-1-as-written is applied to the card as served, so on inputs 5 and 7 (a REQUIRED field absent) it equals rule-1-served-scope; rule-1-descriptor-scope emits the absent REQUIRED field at its default and so gives input 4's cover for input 5 and input 6's for input 7. rule-1-element-collapse equals rule-1-served-scope here: no array element is empty. Rule 1 (both scopes) separates the seven inputs; prune-empty (a2a-sdk 1.2.1, @a2a-js/sdk 1.3.0) joins 4 with 5 and 6 with 7; descriptor-scope joins the same pairs the other way.",
                              "covers": {r: [short(f[r]) for f in fs] for r in READINGS}}
        man["s5_sdk_forms"] = {"note": "a2a-sdk 1.2.1 run by this corpus on each input (matrix.py py_canon): equal to prune-empty on all seven. @a2a-js/sdk 1.3.0 was not run here; kuangmi-bit reported the same covers as a2a-sdk 1.2.1 (issuecomment-7531506944).", "cases": sdk}
        man["s5_go_observed"] = GO_OBSERVED
        man["generator_s5"] = GROUP + "/make_vectors.py"
        with open(mp, "w", encoding="utf-8") as f:
            json.dump(man, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print("MANIFEST.json: %s with %d vectors, total %d" % (GROUP, len(docs), man["counts"]["total"]))
    print("wrote %d vectors" % len(docs))


if __name__ == "__main__":
    main()
