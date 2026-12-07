# SPDX-License-Identifier: Apache-2.0
"""Writes vectors.json: variants of the positive vector of the A2A Task Evidence reference implementation, and minimal
inputs, each with its bytes and SHA-256 under every serialization canon.py describes; and, from it, the three corpora
the TSUNAGI board scores bindings on
(tools/tsunagi/expected/a2a-task-evidence-canon-v0-{reference,rfc8785,codepoint-ascii-integer}.json). Python standard
library only.

    python3 gen_vectors.py            # writes the four files
    python3 gen_vectors.py --check    # exits 1 if any of them differs from what this script writes
"""
import copy
import hashlib
import json
import os
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import canon  # noqa: E402

SOURCE = {
    "repository": "https://github.com/action-state-group/capsule-emit",
    "commit": "daff26e1776bec3919c90a32fe41c22d9a9b5f5d",
    "path": "examples/a2a-task-evidence/vectors/positive_vector.json",
    "sha256": "a4dbf66c28d1976cad8ac46dfb7deaeb90d727ec9c81c921b0309b7a5b3c69b4",
    "license": "Apache-2.0",
    "taken": "evidenceBundle.taskEvidencePayload, the value its evidenceId is derived from",
    "evidenceId": "44539bedef5152e23a0771755a894080d5de9df37301dbbaba1269825a519c0e",
    "derivation": "examples/a2a-task-evidence/evidence_extension.py canonical_json_digest at the same commit: "
                  "SHA-256 over json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True)",
}

# evidenceBundle.taskEvidencePayload of the source file, member order as there.
PAYLOAD = {
    "authority": "reference-implementation-server",
    "capturePolicyId": "a2a-server-boundary-v1",
    "contextId": "3e9ff504-0f58-49e2-9d8d-141e41824948",
    "nonEvidenceArtifacts": [
        {"artifactId": "response",
         "contentCommitment": "73c952366f05c772f23228d55f011157a1524ce177ec2bf441f02cc14219ec8f",
         "name": "response"}
    ],
    "sealTime": "2026-09-08T06:04:12.936000+00:00",
    "taskId": "56e99505-caeb-40dd-9865-becfe2077d4d",
    "tenantId": None,
    "terminalState": "TASK_STATE_COMPLETED",
    "transcript": [
        {"messageId": "msg-task-evidence-001",
         "partCommitment": "f9096a204f4ce03bc50a07484a997aa0de398e65346d34234e480c9ef732ebf7",
         "role": "ROLE_USER",
         "sequence": 0}
    ],
}

NAMED = [
    {"name": "reference", "form": canon.form_name("ascii-lower", "python-repr", "code-point"),
     "what": "canonical_json_digest of the reference implementation (source.derivation)"},
    {"name": "rfc8785", "form": canon.form_name("utf8", "ecmascript", "utf16"),
     "what": "RFC 8785, the JSON Canonicalization Scheme"},
    {"name": "codepoint-ascii-integer", "form": canon.form_name("ascii-lower", "ecmascript", "code-point"),
     "what": "member names by code point, ensure_ascii escaping, an integral number in its integer form: the rule "
             "the author of AER-1 describes for that draft's metadata block and chain entry digest, on the integral "
             "numbers these vectors hold (that draft's serializations carry one integer, seq)"},
    {"name": "python-utf8", "form": canon.form_name("utf8", "python-repr", "code-point"),
     "what": "json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False)"},
]


def text_of(value):
    """The input as a JSON text: member order as given, characters as themselves, a float written as Python writes
    it (so 0.0 stays 0.0). The vectors carry this text; each serialization starts from parsing it."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def outputs(text):
    groups = {}
    for e, n, o in canon.all_forms():
        b = canon.canonical_bytes(text, e, n, o)
        groups.setdefault(b, []).append(canon.form_name(e, n, o))
    out = []
    for b, forms in groups.items():
        out.append({"sha256": hashlib.sha256(b).hexdigest(), "canonical_utf8_hex": b.hex(), "forms": forms,
                    "named": [r["name"] for r in NAMED if r["form"] in forms]})
    out.sort(key=lambda x: canon.all_forms().index(tuple(x["forms"][0].split("/"))))
    return out


def variant(path_set):
    p = copy.deepcopy(PAYLOAD)
    for f in path_set:
        f(p)
    return p


def name_jp(p):
    p["nonEvidenceArtifacts"][0]["name"] = "見積書"


def seq_float(p):
    p["transcript"][0]["sequence"] = 0.0


def build():
    vec = []
    te = [
        ("TE-00", [], [], "the payload as published (ASCII only, sequence 0): every form gives the published "
                          "evidenceId"),
        ("TE-01", [name_jp], ["escaping"],
         "nonEvidenceArtifacts[0].name is 見積書 (Japanese for estimate) instead of response"),
        ("TE-02", [seq_float], ["numbers"], "transcript[0].sequence is carried as 0.0 instead of 0"),
        ("TE-03", [name_jp, seq_float], ["escaping", "numbers"], "both changes of TE-01 and TE-02"),
    ]
    for vid, fs, axes, what in te:
        text = text_of(variant(fs))
        vec.append({"id": vid, "construction": "evidenceId", "what_changes": what, "axes": axes,
                    "input_text": text, "input_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                    "outputs": outputs(text)})
    mins = [
        ("M-01", '{"artifact":"見積書"}', ["escaping"], "one member holding three characters above U+007F"),
        ("M-02", '{"seq":1.0}', ["numbers"], "one member holding a number written 1.0"),
        ("M-03", '{"\\ue001":1,"\\ud800\\udc00":2}', ["order", "escaping"],
         "two members named U+E001 and U+10000: code point order puts U+E001 first, UTF-16 code unit order puts "
         "U+10000 (D800 DC00) first"),
    ]
    for vid, text, axes, what in mins:
        vec.append({"id": vid, "construction": "minimal", "what_changes": what, "axes": axes,
                    "input_text": text, "input_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                    "outputs": outputs(text)})
    # Carried bytes: the verifier hashes the bytes the record carries and never re-serializes or normalizes them.
    cb1 = '{"name": "見積書", "sequence": 0.0}'.encode("utf-8")
    nfc = '{"name":"データ"}'
    nfd = unicodedata.normalize("NFD", nfc)
    assert nfd != nfc and unicodedata.normalize("NFC", nfd) == nfc
    cb = [
        ("CB-01", cb1, hashlib.sha256(cb1).hexdigest(), "confirms",
         "carried bytes in no canonical form (spaces after the separators, 0.0): hashing the carried bytes "
         "confirms the claimed digest; a verifier that parses and re-serializes them under any of the forms gets "
         "one of the digests under reserialized and does not"),
        ("CB-02", nfd.encode("utf-8"), hashlib.sha256(nfc.encode("utf-8")).hexdigest(), "does not confirm",
         "the claimed digest is over データ in NFC (U+30C7); the carried bytes hold it in NFD (U+30C6 U+3099): "
         "hashing the carried bytes does not confirm; a verifier that normalizes to NFC before hashing would"),
    ]
    for vid, b, claimed, expect, what in cb:
        resers = {}
        for e, n, o in canon.all_forms():
            r = canon.canonical_bytes(b.decode("utf-8"), e, n, o)
            resers.setdefault(hashlib.sha256(r).hexdigest(), []).append(canon.form_name(e, n, o))
        vec.append({"id": vid, "construction": "carried-bytes", "what_changes": what, "axes": ["normalization"],
                    "carried_utf8_hex": b.hex(), "carried_sha256": hashlib.sha256(b).hexdigest(),
                    "claimed_sha256": claimed, "expect": expect,
                    "reserialized": [{"sha256": h, "forms": f} for h, f in resers.items()]})
    return {
        "corpus": "a2a-task-evidence-canon-v0",
        "what_this_is": "Variants of the positive vector of the A2A Task Evidence reference implementation "
                        "(a2aproject/A2A issue 2576), and minimal inputs, each with its bytes and SHA-256 under "
                        "every combination of three serialization choices, so a binding can see which choices it "
                        "made. It does not pick one: until a profile fixes the serialization of a construction, "
                        "every candidate is carried.",
        "source": SOURCE,
        "forms": {"escaping": list(canon.ESCAPINGS), "numbers": list(canon.NUMBERS), "order": list(canon.ORDERS),
                  "described_in": "canon.py"},
        "named": NAMED,
        "how_to_read": "Parse input_text, serialize it the way your binding does, hash the bytes with SHA-256 and "
                       "find the digest under outputs: its forms are the choices your binding is consistent with. "
                       "Intersect over the vectors. A digest not listed means a choice outside these three axes, "
                       "or a different input. For carried-bytes vectors, hash carried_utf8_hex as it is and compare "
                       "with claimed_sha256; expect says what a verifier that never re-serializes or normalizes "
                       "reports.",
        "vectors": vec,
    }


def render(doc):
    return (json.dumps(doc, ensure_ascii=False, indent=1) + "\n").encode("utf-8")


BOARD_DIR = os.path.join(HERE, "..", "..", "..", "tools", "tsunagi", "expected")
BOARD_RULES = ("reference", "rfc8785", "codepoint-ascii-integer")


def board_corpus(doc, vectors_bytes, rule):
    """The board's canonical corpus for one named rule (tools/tsunagi, parse batch_canonical_referee): every vector that
    has outputs, its input text, and the bytes the rule gives."""
    form = next(r["form"] for r in doc["named"] if r["name"] == rule)
    cases = []
    for v in doc["vectors"]:
        if "outputs" not in v:
            continue
        o = next(o for o in v["outputs"] if form in o["forms"])
        cases.append({"name": v["id"], "input": v["input_text"], "expect": {"canonical_hex": o["canonical_utf8_hex"]},
                      "from": "%s (%s): %s" % (v["id"], v["construction"], v["what_changes"]),
                      "expect_sha256": o["sha256"]})
    return {
        "schema": "hs-tsunagi-canonical-v0",
        "corpus": "a2a-task-evidence-canon-v0/" + rule,
        "profile": "%s (%s)" % (rule, form),
        "what_this_is": "The inputs of a2a-task-evidence-canon-v0 with the bytes the rule %s gives (form %s), taken from "
                        "workers/a2a-task-evidence/canon-v0/vectors.json by its gen_vectors.py. The board gives an "
                        "implementation the cases without their answers, as [{\"name\", \"input\"}], and compares what it "
                        "writes back with expect: {\"canonical_hex\"}. A binding of another rule is not wrong here; it is "
                        "scored against the corpus of its own rule." % (rule, form),
        "answer": {"accepted": {"canonical_hex": "<the canonical UTF-8 bytes, lower case hex>"},
                   "refused": {"rejected": True, "why": "<optional, recorded, not scored>"}},
        "source": {"vectors": "workers/a2a-task-evidence/canon-v0/vectors.json",
                   "vectors_sha256": hashlib.sha256(vectors_bytes).hexdigest(), "taken_from": SOURCE},
        "cases": cases,
    }


def render_board(c):
    return (json.dumps(c, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode("utf-8")


def outputs_to_write():
    doc = build()
    te00 = next(v for v in doc["vectors"] if v["id"] == "TE-00")
    assert [o["sha256"] for o in te00["outputs"]] == [SOURCE["evidenceId"]], "TE-00 must give the published id"
    data = render(doc)
    out = {os.path.join(HERE, "vectors.json"): data}
    for rule in BOARD_RULES:
        out[os.path.normpath(os.path.join(BOARD_DIR, "a2a-task-evidence-canon-v0-%s.json" % rule))] = \
            render_board(board_corpus(doc, data, rule))
    return out


def main():
    files = outputs_to_write()
    if "--check" in sys.argv[1:]:
        bad = 0
        for path, data in files.items():
            try:
                same = open(path, "rb").read() == data
            except OSError:
                same = False
            if not same:
                print("%s differs from what gen_vectors.py writes" % os.path.relpath(path, HERE))
                bad += 1
            else:
                print("%s is what gen_vectors.py writes (%d bytes, sha256 %s)"
                      % (os.path.relpath(path, HERE), len(data), hashlib.sha256(data).hexdigest()))
        return 1 if bad else 0
    for path, data in files.items():
        with open(path, "wb") as f:
            f.write(data)
        print("wrote %s (%d bytes, sha256 %s)" % (os.path.relpath(path, HERE), len(data), hashlib.sha256(data).hexdigest()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
