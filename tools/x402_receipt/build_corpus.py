#!/usr/bin/env python3
"""Build the TSUNAGI corpora x402-delivered-resource-v0 and -v1 from the pinned copy of the delivered-resource receipt.

    python3 -I tools/x402_receipt/build_corpus.py             write tools/tsunagi/expected/x402-delivered-resource-v0.json and -v1.json
    python3 -I tools/x402_receipt/build_corpus.py --check     build both again and compare with those files, byte for byte
    python3 -I tools/x402_receipt/build_corpus.py --proposed DIR
                                                    write the two cases v1 adds to v0, one directory each

v1 is v0 and two more cases, built the same way and under the same test key: the receipt signed end to end under another
key, and one byte of the EIP-3009 signature changed. They were proposed in the read of 2026-12-05 and kept out of v0
because the author's check.py did not test what they change; the author chose to test both (check.py at cbf7e6ad,
2026-12-05) and asked for them as v1. v0 is unchanged, byte for byte, for a workflow still pinned to it.

The corpus is the recorded receipt (source/, byte for byte from babyblueviper1/invinoveritas at 358ece05, Apache-2.0) and
copies of it changed one way each. Each change is aimed at one thing the author's README says the files show, most of
them the four points of the outside read in babyblueviper1/invinoveritas#10 (2026-12-04). The answer of every case
(accepted or refused) is this project's reader's (reader.py), and the build stops unless the reader accepts the recorded
files, refuses every changed copy, and refuses each for the reason the case is aimed at. The reader's full list of failed
checks is kept with each case, so a refusal can be read.

Where a change touches signed content, the event is signed again, under a test key made from a public label (TEST_LABEL),
which anyone can recompute. That key is not the author's, so a checker that pins the author's published key refuses such
a copy for that reason as well; each case is built so that it is also refused without the pin. The copies are written as
the source files are (json.dumps with indent 1, ASCII), and each event's content as it is signed (sorted keys, no
whitespace), so a changed copy differs from the recorded one only where the case says.
"""
import copy
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SOURCE = os.path.join(HERE, "source")
EXPECTED = os.path.join(ROOT, "tools", "tsunagi", "expected")
FROM = {"repository": "https://github.com/babyblueviper1/invinoveritas", "commit": "358ece051c06356f921b4070185882e9b44da3d2",
        "path": "examples/payment-receipt/delivered-resource", "license": "Apache-2.0"}
PINNED = {
    "terms.json": "b05605115f37eb26e8603fa45a8da180c0df21b1c77f5142a718331cf9428570",
    "delivered_body.json": "043a390746789534d9b3c3db5a841cdafab3651f1227809d7dff55ddafb09e4c",
    "verdict.json": "652f62128acb95d481acb04e6d0a9d3d74db2bf1a70d1f289a9f98f32356ffe1",
    "receipt.json": "0152860a0886e13884072a1a4921d514729a0094c74658c0838d4ebd2d1e1624",
    "trace.json": "235c255c488699b03421db0656ec4bb6bc5dfccaceb0bc6c5c50ead59d5750ce",
}
TEST_LABEL = b"TSUNAGI x402-delivered-resource-v0: a test key from a public label, nobody's key"
TEST_KEY = hashlib.sha256(TEST_LABEL).digest()
TEST_AUX = hashlib.sha256(TEST_LABEL + b" (aux)").digest()


def _reader():
    spec = importlib.util.spec_from_file_location("x402_receipt_reader", os.path.join(HERE, "reader.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


R = _reader()
TEST_PUB = R.bip340_pubkey(TEST_KEY).hex()


def dump_file(obj):
    return json.dumps(obj, indent=1, ensure_ascii=True)


def dump_content(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def read_source():
    texts = {}
    for name, pin in PINNED.items():
        raw = open(os.path.join(SOURCE, name), "rb").read()
        if hashlib.sha256(raw).hexdigest() != pin:
            raise SystemExit("source/%s does not match its pinned sha256" % name)
        texts[name] = raw.decode("utf-8")
    for name in ("terms.json", "verdict.json", "receipt.json", "trace.json"):
        if dump_file(json.loads(texts[name])) != texts[name]:
            raise SystemExit("source/%s is not written the way this builder writes a changed copy" % name)
    for ev in (json.loads(texts["verdict.json"])["proof_event"], json.loads(texts["receipt.json"])["response"]["event"]):
        if dump_content(json.loads(ev["content"])) != ev["content"]:
            raise SystemExit("an event's content is not written the way this builder writes a changed one")
    return texts


class Copy:
    """The five files of one case, parsed where they are JSON, with the helpers a change needs."""

    def __init__(self, texts):
        self.body = texts["delivered_body.json"]
        self.terms, self.verdict, self.receipt, self.trace = (json.loads(texts[n]) for n in ("terms.json", "verdict.json", "receipt.json", "trace.json"))

    def step(self, name):
        return [s for s in self.trace if s["step"] == name][0]

    def vcontent(self):
        return json.loads(self.verdict["proof_event"]["content"])

    def rcontent(self):
        return json.loads(self.receipt["response"]["event"]["content"])

    def texts(self):
        return {"terms.json": dump_file(self.terms), "delivered_body.json": self.body, "verdict.json": dump_file(self.verdict),
                "receipt.json": dump_file(self.receipt), "trace.json": dump_file(self.trace)}

    def resign_verdict(self, content):
        """The verdict event with this content, signed again under the test key; every place that repeats the event or
        its id follows it (the receipt's request and facilitator_verdict, trace.json), so only the change remains."""
        old = self.verdict["proof_event"]
        ev = dict(old, pubkey=TEST_PUB, content=dump_content(content))
        ev["id"] = R.nip01_id(ev)
        ev["sig"] = R.bip340_sign(TEST_KEY, bytes.fromhex(ev["id"]), TEST_AUX).hex()
        self.verdict["proof_event"] = ev
        self.receipt["request"]["event"] = copy.deepcopy(ev)
        st = self.step("verdict")
        st["event_id"], st["decision_ref"], st["args_hash"] = ev["id"], content["decision_ref"], content["action_binding_args_hash"]
        return ev

    def resign_receipt(self, content):
        """The receipt event with this content, signed again under the test key; the unsigned copy, content_sha256 and
        trace.json follow it."""
        old = self.receipt["response"]["event"]
        ev = dict(old, pubkey=TEST_PUB, content=dump_content(content))
        ev["id"] = R.nip01_id(ev)
        ev["sig"] = R.bip340_sign(TEST_KEY, bytes.fromhex(ev["id"]), TEST_AUX).hex()
        self.receipt["response"]["event"] = ev
        self.receipt["response"]["receipt"] = copy.deepcopy(content)
        self.receipt["response"]["content_sha256"] = hashlib.sha256(ev["content"].encode("utf-8")).hexdigest()
        self.step("receipt")["event_id"] = ev["id"]
        return ev

    def new_decision_ref(self, vc, rc):
        """decision_ref changed in the verdict's content: the authorization's nonce and every place that names the
        decision follow it, so a checker that only compares them with each other cannot see the change."""
        d = vc["decision_ref"].split(":", 1)[1]
        self.step("authorization_signed")["authorization"]["nonce"] = "0x" + d
        rc["idempotency_key"] = rc["replay_nonce"] = "0x" + d
        rc["facilitator_verdict"]["decision_ref"] = vc["decision_ref"]


def _hex_digit_changed(s):
    return s[:-1] + ("0" if s[-1] != "0" else "1")


def case_recorded(c):
    pass


def case_body(c):
    if c.body.count('"0x194a093"') != 1:
        raise SystemExit("the delivered body is not the recorded one")
    c.body = c.body.replace('"0x194a093"', '"0x194a094"')


def case_offer_amount(c):
    c.terms["accepted"]["amount"] = str(int(c.terms["accepted"]["amount"]) + 1)


def case_nonce(c):
    a = c.step("authorization_signed")["authorization"]
    a["nonce"] = _hex_digit_changed(a["nonce"])


def case_verdict_word(c):
    ev = c.verdict["proof_event"]
    vc = json.loads(ev["content"])
    vc["verdict"] = "approve"
    ev["content"] = dump_content(vc)


def case_verdict_resigned_id(c):
    ev = c.verdict["proof_event"]
    vc = json.loads(ev["content"])
    vc["summary_hash"] = R.sha(b"a summary the reviewer did not sign")
    ev["content"] = dump_content(vc)
    ev["id"] = R.nip01_id(ev)


def case_resource(c):
    url = "https://api.onesource.io/api/chain/gas-price"
    c.verdict["action_binding"]["args"]["resource_url"] = url
    c.terms["resource"]["url"] = url


def case_window(c):
    later = str(int(c.verdict["action_binding"]["args"]["valid_before"]) + 3600)
    c.verdict["action_binding"]["args"]["valid_before"] = later
    c.step("authorization_signed")["authorization"]["validBefore"] = later


def case_unsigned_receipt(c):
    c.receipt["response"]["receipt"]["denial_codes"] = ["payee_mismatch"]


def case_signed_denial(c):
    rc = c.rcontent()
    rc["denial_codes"] = ["payee_mismatch"]
    c.resign_receipt(rc)
    c.step("receipt")["denial_codes"] = ["payee_mismatch"]


def case_decision_ref(c):
    vc, rc = c.vcontent(), c.rcontent()
    vc["decision_ref"] = R.sha(b"a decision_ref that is not the hash of this verdict's preimage")
    c.new_decision_ref(vc, rc)
    ev = c.resign_verdict(vc)
    rc["facilitator_verdict"]["verdict_event_id"] = ev["id"]
    c.resign_receipt(rc)


def case_offer_network(c):
    """The offer moved to another network, and everything that hashes the offer follows it, down to a new decision_ref
    and both events signed again, so that only the comparison of network and asset with the bound chain and token is
    left to catch it."""
    c.terms["accepted"]["network"] = "eip155:1"
    th = R.sha(R.jcs(c.terms["accepted"]).encode("utf-8"))
    c.terms["terms_hash"] = th
    args = c.verdict["action_binding"]["args"]
    args["terms_hash"] = th
    c.receipt["request"]["args"] = copy.deepcopy(args)
    c.receipt["request"]["terms_hash"] = th
    c.step("challenge")["terms_hash"] = th
    vc, rc = c.vcontent(), c.rcontent()
    vc["action_binding_args_hash"] = R.sha(R.jcs(args).encode("utf-8"))
    vc["decision_ref"] = R.sha(R.jcs({k: vc.get(k) for k in vc["decision_ref_preimage_fields"]}).encode("utf-8"))
    c.new_decision_ref(vc, rc)
    ev = c.resign_verdict(vc)
    rc["facilitator_verdict"]["verdict_event_id"] = ev["id"]
    rc["terms_hash"] = th
    c.resign_receipt(rc)


# name, change, what it shows, where it comes from, the reader's check that must refuse it (None: accepted)
CASES = [
    ("recorded", case_recorded, "the five files as recorded", "the fixture", None),
    ("delivered-body-one-character", case_body,
     "one character of delivered_body.json changed (the block number 0x194a093 to 0x194a094)", "the fixture's README",
     "delivery: output_hash is the sha256 of delivered_body.json, and trace.json says the same"),
    ("offer-amount-changed", case_offer_amount,
     "terms.json: the accepted amount 1000 changed to 1001, terms_hash left as recorded", "the fixture's README",
     "offer: terms_hash recomputes from the accepted requirement"),
    ("authorization-nonce-not-the-decision-ref", case_nonce,
     "trace.json: the last hex digit of the EIP-3009 nonce changed", "the fixture's README",
     "authorization: nonce = decision_ref"),
    ("verdict-content-edited", case_verdict_word,
     "verdict.json: the signed content's verdict changed from approve_with_concerns to approve; id and signature as recorded",
     "#10, point 1 (the verdict event was never checked)", "verdict event: NIP-01 id"),
    ("verdict-id-recomputed-signature-not", case_verdict_resigned_id,
     "verdict.json: the signed content's summary_hash changed and the event id recomputed over it; the signature is the "
     "recorded one", "#10, point 1", "verdict event: BIP-340 signature over that id"),
    ("bound-resource-moved-with-the-offer", case_resource,
     "the bound args' resource_url and the offer's resource URL both changed to another endpoint, so they still agree; the "
     "signed action_binding_args_hash is the recorded one", "#10, point 2 (the bound args were not tied to the signed hash)",
     "verdict: signed action_binding_args_hash = sha256(JCS(bound args))"),
    ("bound-window-moved-with-the-authorization", case_window,
     "the bound args' valid_before and the authorization's validBefore both an hour later, so they still agree; the signed "
     "action_binding_args_hash is the recorded one", "#10, point 2", "verdict: signed action_binding_args_hash = sha256(JCS(bound args))"),
    ("unsigned-receipt-not-the-signed-one", case_unsigned_receipt,
     "receipt.json: the unsigned response.receipt carries a denial code the signed content does not",
     "#10, point 3 (the receipt was read from its unsigned copy)",
     "receipt: the unsigned response.receipt is the signed content, and content_sha256 is its hash"),
    ("signed-receipt-with-a-denial-code", case_signed_denial,
     "receipt.json: the signed content carries a denial code (event signed again under the test key; the unsigned copy and "
     "content_sha256 follow it)", "#10, point 3 (no denial code was not checked)", "receipt: no denial"),
    ("decision-ref-not-its-preimage", case_decision_ref,
     "the verdict's decision_ref replaced by a value that is not the hash of its preimage; the nonce, the receipt's "
     "idempotency key and every other place that names it follow it (both events signed again under the test key)",
     "#10, point 4 (decision_ref was not recomputed)", "verdict: decision_ref recomputes from its preimage fields (absent as null)"),
    ("offer-network-not-the-bound-chain", case_offer_network,
     "the offer's network changed to eip155:1 and everything hashed from the offer recomputed down to both events (signed "
     "again under the test key); the bound chain stays eip155:8453", "#10, the smaller points (network and asset against the "
     "bound chain and token)", "bound args: chain and token are the offer's network and asset"),
]


def case_resigned_end_to_end(c):
    """Proposed for a later version: both events signed again under the test key, which their content names wherever it
    names the key. Nothing but a comparison with the author's published key (keys/governance-pubkey.json) catches it."""
    vc, rc = c.vcontent(), c.rcontent()
    vc["verifier_pubkey"] = vc["key_id"] = TEST_PUB
    ev = c.resign_verdict(vc)
    rc["facilitator_verdict"]["verdict_event_id"] = ev["id"]
    rc["verifier_pubkey"] = rc["key_id"] = TEST_PUB
    rc["issuer_key_id"] = "bip340:" + TEST_PUB
    c.resign_receipt(rc)


def case_authorization_signature(c):
    """Proposed for a later version: one byte of the EIP-3009 signature's s changed, so it no longer recovers the payer."""
    st = c.step("authorization_signed")
    sig = st["signature"]
    i = 2 + 64 + 62                                    # the last byte of s
    st["signature"] = sig[:i] + ("00" if sig[i:i + 2] != "00" else "01") + sig[i + 2:]


PROPOSED = [
    ("signed-end-to-end-under-another-key", case_resigned_end_to_end,
     "both events signed again under the test key, which their content names wherever it names the key; everything else as "
     "recorded", "v1: the events' key against keys/governance-pubkey.json (proposed 2026-12-05; check.py tests it since cbf7e6ad)",
     "verdict event: signed by the key the author publishes, which the content names, within its window"),
    ("authorization-signature-not-the-payer", case_authorization_signature,
     "trace.json: one byte of the EIP-3009 signature changed, so the EIP-712 signature no longer recovers the payer",
     "v1: the authorization's signature, offline (proposed 2026-12-05; check.py tests it since cbf7e6ad)",
     "authorization: the EIP-712 signature recovers the payer"),
]

# corpus name: (the cases in their order, what the corpus is)
WHAT_V0 = ("The delivered-resource x402 payment receipt as recorded, and copies of it changed one way each. A checker "
           "of the receipt must accept the recorded files and refuse every changed copy. The answers are those of "
           "HORIZON SHIELD's reader (tools/x402_receipt/reader.py), which the author of the receipt does not maintain.")
VERSIONS = {
    "x402-delivered-resource-v0": (CASES, WHAT_V0),
    "x402-delivered-resource-v1": (CASES + PROPOSED, WHAT_V0 + " v1 is v0 and two more cases, which the author asked for on "
                                   "2026-12-05: the receipt signed end to end under another key, and the EIP-3009 "
                                   "signature changed (check.py tests both since cbf7e6ad)."),
}


def build_case(texts, name, change, what, origin, must):
    c = Copy(texts)
    change(c)
    files = c.texts()
    failed = R.failed({k: (v.encode("utf-8") if k == "delivered_body.json" else json.loads(v)) for k, v in files.items()})
    if must is None and failed:
        raise SystemExit("%s: the reader refuses the recorded files: %s" % (name, failed))
    if must is not None and must not in failed:
        raise SystemExit("%s: the reader does not refuse it for %r (it failed %s)" % (name, must, failed))
    changed = {k: v for k, v in files.items() if v != texts[k]}
    if (must is None) != (not changed):
        raise SystemExit("%s: a case either changes nothing and is accepted, or changes something and is refused" % name)
    return {"name": name, "accepted": must is None, "what": what, "from": origin, "aimed_at": must,
            "reader_failed": failed, "files": changed}


def out_path(name):
    return os.path.join(EXPECTED, name + ".json")


def build(name):
    specs, what = VERSIONS[name]
    texts = read_source()
    cases = [build_case(texts, *spec) for spec in specs]
    if len({c["name"] for c in cases}) != len(cases):
        raise SystemExit("a case name is used twice")
    corpus = {
        "schema": "hs-tsunagi-receipt-corpus-v0",
        "corpus": name,
        "what": what,
        "source": dict(FROM, files=PINNED),
        "built_by": "tools/x402_receipt/build_corpus.py",
        "test_key": {"label": TEST_LABEL.decode(), "seckey": "sha256 of the label", "pubkey": TEST_PUB,
                     "note": "signs the copies whose signed content changed; it is nobody's key"},
        "contract": {
            "in": "a JSON array [{\"name\", \"files\": {file name: its text}}], the five files of each case in full",
            "out": "a JSON object {\"<name>\": {\"accepted\": true or false, \"why\": [optional strings]}} or {\"<name>\": {\"error\": \"...\"}}",
            "scored": "accepted against the corpus's answer, exactly; why is recorded, not scored",
        },
        "files": texts,
        "cases": cases,
    }
    return (json.dumps(corpus, indent=1, ensure_ascii=False, sort_keys=False) + "\n").encode("utf-8")


def main(argv):
    if argv[:1] == ["--proposed"]:
        texts = read_source()
        out = argv[1]
        for spec in PROPOSED:
            case = build_case(texts, *spec)
            d = os.path.join(out, case["name"])
            os.makedirs(d, exist_ok=True)
            for k, v in dict(texts, **case["files"]).items():
                open(os.path.join(d, k), "w", encoding="utf-8", newline="").write(v)
            print("%s: the reader refuses it (%s)" % (case["name"], "; ".join(case["reader_failed"])))
        return 0
    if argv[:1] not in ([], ["--check"]):
        print("usage: build_corpus.py [--check | --proposed DIR]")
        return 2
    bad = 0
    for name in VERSIONS:
        data, out = build(name), out_path(name)
        if argv[:1] == ["--check"]:
            cur = open(out, "rb").read() if os.path.exists(out) else b""
            if cur != data:
                print("%s is not what build_corpus.py builds from source/" % os.path.relpath(out, ROOT))
                bad += 1
                continue
            print("%s: %d cases, sha256 %s, as built" % (os.path.relpath(out, ROOT), len(json.loads(data)["cases"]), hashlib.sha256(data).hexdigest()))
            continue
        with open(out, "wb") as f:
            f.write(data)
        print("wrote %s (%d bytes, sha256 %s)" % (os.path.relpath(out, ROOT), len(data), hashlib.sha256(data).hexdigest()))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
