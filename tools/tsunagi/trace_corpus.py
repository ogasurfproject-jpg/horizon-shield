"""TRACE's corpora on the TSUNAGI board (parse "batch_trace_referee"): TRACE's anchor inclusion vectors,
trace-anchor-inclusion-v1, the TRACE registry's portable verifier corpus, trace-registry-verifier-v1, one group for each
of its five operations, TRACE's canonicalization vectors, trace-canonicalization-v1, TRACE's policy-resolution vectors,
trace-policy-resolution-v1, and real MMR proofs over this project's NENRIN ledger in the registry's shapes,
nenrin-cll-proofs-v1, one group for each of its two operations.

trace-anchor-inclusion-v1. The board scores this itself. It reads the 27 numbered vector files of TRACE's conformance suite,
conformance/tests/vectors/anchor-inclusion/ in github.com/agentrust-io/trace-spec at commit
e349f18f20b09e18fca9e6c64e2e3b3e5e989e66 (Apache-2.0), copied byte for byte into expected/trace-anchor-inclusion-v1/ and
each pinned by sha256 below. Each file holds a claim, a receipt and the TR-ANC-002 status TRACE expects for it, "pass" or
"fail" (Registry Anchor Format v1, section 5.1): 9 pass, and 18 fail, each of those naming a passing twin it was changed
from. The expectations are TRACE's own, made by the generator beside the vectors; the board adds none.

The batch (@in) hands each vector what TRACE's own test (conformance/tests/test_anchor_vectors.py) hands tr_anc.check: the
claim, the receipt, and a registry entry that agrees with the receipt by construction (the receipt's merkle_root and
leaf_count, with the test's fixed ts, producer and batch_id), or null where the receipt carries no root and count. So the
binding of receipt to entry holds and the replay of section 5.1 is what is measured, as the vectors' README says. The
expected status is not in the batch. The answer file (@out) is one JSON object keyed by vector name; each value is
{"value": "pass"} or {"value": "fail"}, or {"error": "<why>"}. A vector is named as TRACE's test names it (its "name").

What a pass shows: that this code, at this commit, gives TR-ANC-002 the status TRACE's vectors give on each of the 27. Not
a whole-record Level 2 verdict, not a signature check (the vectors' signatures are opaque strings), and not the registry's
append-only property: the vectors' README says the same of them.

trace-registry-verifier-v1/<operation>. The board scores this itself too. It reads conformance/verifier-v1.json in
github.com/agentrust-io/trace-registry at commit 7eab4ee465fa791c17a488d7baccc49d141df85f, copied byte for byte into
expected/trace-registry-verifier-v1/ and pinned by sha256 below: 28 cases in the format agentrust-verifier-corpus-v1, each an
operation, an input and the outcome the registry expects, accepted (true) or refused (false). Five operations, each with
accepted and refused cases: batch_inclusion 16 (claims under both of the registry's anchor-leaf constructions, sorted-key and
as-transmitted), producer_signature 4, mmr_inclusion 3, mmr_consistency 2 and checkpoint_signature 3. The expectations are
the registry's own; the board adds none. Each operation is its own group, so that a reader of some of the operations is
scored on those alone. The repository is licensed in two parts, Apache-2.0 for its code and CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/) for its data, schemas and documentation, and conformance/ is named in
neither part, so the copy is credited under both: AgenTrust Contributors, unchanged.

The batch (@in) hands each case of the group what the registry's own runner (tools/run_verifier_corpus.py) hands an adapter
on standard input: its id, operation and input, and no expectation. The answer file (@out) is one JSON object keyed by case
id; each value is {"value": true} (accepted) or {"value": false} (refused), a JSON Boolean and nothing else, or
{"error": "<why>"}.

What a pass shows: that this code, at this commit, accepts and refuses each case of that operation as the registry's corpus
expects. The corpus's README calls it a bounded regression corpus: not a new normative format, a full independent oracle, a
conformance level, or complete TRACE, certificate or registry-history verification. A pass shows no more than that.

trace-canonicalization-v1. The board scores this itself as well. It reads the 4 vector files of TRACE's conformance suite,
conformance/tests/vectors/canonicalization/ in github.com/agentrust-io/trace-spec at commit
e349f18f20b09e18fca9e6c64e2e3b3e5e989e66 (Apache-2.0), the same commit as the anchor vectors, copied byte for byte into
expected/trace-canonicalization-v1/ and each pinned by sha256 below. Each file holds a signed TRACE record, the TR-SIG
status TRACE expects for it (expected_tr_sig, "PASS" for all 4) and diverges_under, the ad-hoc serializers (json.dumps with
sort_keys and the separators and ensure_ascii TRACE's test names) whose bytes the signature does not verify over. TRACE v0.2
section 3.2.2 says the signature is over the RFC 8785 form, and these records sit where RFC 8785 and those serializers give
different bytes: values outside ASCII, outside the Basic Multilingual Plane, and member names whose UTF-16 order is not
their code point order, at the top and nested. TRACE's own test (conformance/tests/test_canonicalization_boundary.py) holds
each to both: it verifies over the RFC 8785 bytes, and not over the bytes of each form it names. The expectations are
TRACE's own; the board adds none.

The batch (@in) hands each vector its record and nothing else: not the expected status and not diverges_under. The answer
file (@out) is one JSON object keyed by vector name; each value is {"value": "pass"} or {"value": "fail"}, the status the
implementation gives the record's embedded signature under the key the record carries (cnf.jwk), or {"error": "<why>"}.

What a pass shows: that this code, at this commit, verifies the embedded signature of each of the 4 records over the bytes
TRACE says the producer signed. With every expectation a pass, a reader that accepts every signature would pass too; the
boundary half (that the ad-hoc forms do not verify) is held by TRACE's test and by this project's reader's own test, not by
this group. Not a whole-record verdict: no freshness, policy, key registration or revocation is checked.

trace-policy-resolution-v1. The board scores this itself too. It reads the data files of TRACE's conformance suite,
conformance/tests/vectors/policy-resolution/ in github.com/agentrust-io/trace-spec at commit
e349f18f20b09e18fca9e6c64e2e3b3e5e989e66 (Apache-2.0), the same commit as the other TRACE vectors: the 13 numbered vector
files, the 4 policy bundles under policies/ and the manifest resolutions.json, 18 files and 34,526 bytes, copied byte for
byte into expected/trace-policy-resolution-v1/ and each pinned by sha256 below. Its README and its generator are not
copied, and nothing of them runs here. Each vector holds a record and the status TRACE expects for its TR-POL-003
finding: does the policy bundle the record cites at policy.policy_uri hash to the digest policy.bundle_hash declares?
The four statuses are pass, fail, skip (nothing cited) and unverified (the bundle could not be read). Two vectors, 12 and
13, are run with an expected policy hash, which the vector records beside the record (context.expected_policy_hash) and
TRACE's runner takes from the verifier, never from the record. The expectations are TRACE's own; the board adds none.

The batch (@in) hands each vector its record and its expected policy hash, or null, and hands once the policy directory
those records cite: the manifest and the 4 bundles, each file's exact bytes in base64 under its relative path. The two
holes are TRACE's own: the URI vector 05 cites is not in the manifest, and the file the manifest gives for vector 11's URI
is not among the bundles. The expected status is not in the batch. The answer file (@out) is one JSON object keyed by
vector name; each value is {"value": "pass"}, {"value": "fail"}, {"value": "skip"} or {"value": "unverified"}, or
{"error": "<why>"}.

What a pass shows: that this code, at this commit, gives TR-POL-003 the status TRACE's vectors give on each of the 13,
resolving the bundles from the directory the batch hands it. Nothing here fetches over a network, as the vectors' README
says of them, and nothing about the rest of a record's conformance is measured.

nenrin-cll-proofs-v1/<operation>. The board scores this itself as well. Unlike the groups above it is this project's own
data: real proofs over the NENRIN ledger, so that readers written by others check this project's ledger every night.
expected/nenrin-cll-proofs-v1/cases.json (pinned by sha256 below) holds 26 cases made by tools/nenrin_cll/board_cases.py
from the first 478 entries of workers/hs-ledger/nenrin/survive-v0/kept/export.jsonl, which it pins by the SHA-256 of
those lines and the 478th entry_sha256, so the cases stay as they are when the export grows. The MMR is the one
draft-mih-scitt-checkpointed-local-log-02 uses (leaf = SHA-256(0x00 || entry_sha256)). mmr_inclusion has 14 cases and
mmr_consistency 12: 13 real proofs expected true, and each of them changed in one place, expected false. Each case is in
the TRACE registry corpus's shape, {"id", "operation", "input", "expected"} with a "note" saying what it is, so the
batch (@in) and the answer file (@out) are the registry corpus's: id, operation and input in, a JSON Boolean out.

What a pass shows: that this code, at this commit, accepts the ledger's real proofs and refuses each changed one, as made
by this project's own tool. The expectations are this project's, not a third party's; what an outside reader adds is
that code this project did not write agrees with them.
"""
import base64
import hashlib
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
          "path": "conformance/tests/vectors/anchor-inclusion", "license": "Apache-2.0"}
DIR = os.path.join(HERE, "expected", "trace-anchor-inclusion-v1")
# (sha256, file): the hash first, so that no line reads as a name followed by a secret
PINNED = (
    ("de7f316bf07599f54ddd41accaad731cc59a6af9e42a962a61eb5cbc4d699e88", "01-tree-1-index-0.json"),
    ("2f3375095da18277cb58656e9469c8ff307db1c86cc92dae6dbb6fc819c80ad1", "02-tree-2-index-0.json"),
    ("01615ce21f1ea7f86bdb2922761246a3dec6c19f4150ec524d92b6011b9ad4bf", "03-tree-2-index-1.json"),
    ("6df208d560af98d206a715bc3e59be480f3ff924a442b49cf063f79b1d32548c", "04-tree-3-index-2.json"),
    ("c684f9113d0c17bf12582c4c76e536d953f6ede3a7dbe4d7258f7ff90984916b", "05-tree-5-index-0.json"),
    ("fa30c74fff9ed67fb3438d4f6d327f6dcc209792b02f9f4b4ee0903da3b5f10c", "06-tree-5-index-3.json"),
    ("a373daa2859a55be120bd50f71c5ebc977be93117202c7acd308415de0127d79", "07-tree-5-index-4.json"),
    ("6fb586d9adbc9ec4004f603c73c31a9383cceb5b50e97e3ff02f82fb739a4499", "08-tree-9-index-8.json"),
    ("d2b044a8561de1327db754b3b230fd1032fb9c0e8928f503895a1940f86d04d0", "09-unicode-codepoint-order.json"),
    ("f7cc2cc80b67037dad4293fcf94e5ff0190288691fd1f9f4f319d57587470f49", "10-changed-subject.json"),
    ("9db86e1ed75dfc21c8fd1f7977beabf33f4345ec0c7eae05d9239f6d3ecdaccf", "11-changed-signature.json"),
    ("62696613e3c235243c4f191aec073914564817f58bde52c80a1de266f59da712", "12-wrong-root.json"),
    ("1d55cdf416d842eed3a115bac8c9e823345c41230fabe9f3b9f68a89cd358713", "13-wrong-index.json"),
    ("182b4766c61c17506d5d0a47774a07f968de0ca71c153ef0424c3f201db6d071", "14-reversed-path.json"),
    ("cbeea27b929da2e70535be81cbcdf32e14b978120485a3aef99aaa3d6a6e08f6", "15-short-path.json"),
    ("e5f71b46e283c8f71f05f5e18b6abb9645f4640f04753fa2671cc34b3b164786", "16-long-path.json"),
    ("9b0cad03dce2f299feccdbe2a93e0a1f75f18d86998794889f3ddc678ded4ae1", "17-out-of-range-index.json"),
    ("cbc715285aa6e07b60a9ea03ecefe95abccd3b24c574efdaa4ea9ca5c3324490", "18-negative-index.json"),
    ("67df934a347fed4495062d052b0594626d87baf93a16f7f0e51d81b5d3a3db22", "19-boolean-index.json"),
    ("c4eb23acf5f0baaa9751a33062cd5c3a0ff4f96185ebce26bc9342be4f371d48", "20-empty-tree.json"),
    ("17ef89cc807cea2f972d3495fa05c532aeb2ae74a6755dacb0065b39fec63358", "21-boolean-count.json"),
    ("55930fc9de373bcad8b086ce8d2b9a7fc3a3ccbfe48a103124ef51168555b73a", "22-malformed-sibling.json"),
    ("db0cb16e01676d5a96d71340f2acd67d80a3a4abddd513ead9a9cd9cebbe934b", "23-missing-receipt.json"),
    ("bac3ad7000152d6d9aa0de52a28da4f2e864ce24a2f7639e13b740434cd7182e", "24-utf8-leaf.json"),
    ("2abee53d73ae7a2bb3033e2aa56bd42c6901a14d499cc6f4d3c338d398e429f6", "25-missing-leaf-prefix.json"),
    ("cab720cfab5d816863958e057a1aca751574667317ee621cbd2963391548ea17", "26-duplicated-odd-leaf.json"),
    ("c84e44da51cc8637df5af16fbeb39cb9d94f78829c630c30ca96381dfbc1a4d0", "27-utf16-key-order.json"),
)
FILES = {f: sha for sha, f in PINNED}
STATUSES = ("pass", "fail")
# The registry entry TRACE's test builds from a receipt (test_anchor_vectors.py, _entry_matching): its merkle_root and
# leaf_count with these three fixed fields.
ENTRY_FIXED = {"ts": "2026-10-15T00:00:00Z", "producer": "anchor-vectors/1.0.0", "batch_id": "anchor-vectors"}

REGISTRY = "trace-registry-verifier-v1"
REGISTRY_SOURCE = {"repo": "agentrust-io/trace-registry", "commit": "7eab4ee465fa791c17a488d7baccc49d141df85f",
                   "path": "conformance/verifier-v1.json",
                   "license": "Apache-2.0 and CC BY 4.0, the repository's two parts; conformance/ is named in neither",
                   "copyright": "AgenTrust Contributors"}
REGISTRY_DIR = os.path.join(HERE, "expected", REGISTRY)
REGISTRY_FILE = "verifier-v1.json"
REGISTRY_PIN = "0f50fe28b95197084d8b0b241a7d3904a8da449cf3a4e0d0a429decd4305a7e7"
# The cases of each operation. The registry's runner refuses a corpus that does not hold these five operations, 28 cases,
# and both outcomes for each operation; the board refuses its copy the same way, and by its pin.
OPERATIONS = {"batch_inclusion": 16, "producer_signature": 4, "mmr_inclusion": 3, "mmr_consistency": 2,
              "checkpoint_signature": 3}
CANON = "trace-canonicalization-v1"
CANON_SOURCE = {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
                "path": "conformance/tests/vectors/canonicalization", "license": "Apache-2.0"}
CANON_DIR = os.path.join(HERE, "expected", CANON)
CANON_PINNED = (
    ("43e2d76ab67f944b5f57d583e4e084f12c0598c0e5d7963bd74816f619d87154", "01-non-ascii-values.json"),
    ("bdc3d511dd2941e9a2dbdae7199403dec317d4b1e5415b17982dda8b1b86cd12", "02-non-bmp-values.json"),
    ("22b68288c2db09b31f91fac70a4ce9aa03b44668589a5401b7a0674f30827b4c", "03-utf16-key-order.json"),
    ("7ae2634497d7306a56ad5657de484bcbfa28b3dbcb11cf63afec4245e47b0b2a", "04-utf16-key-order-nested.json"),
)
CANON_FILES = {f: sha for sha, f in CANON_PINNED}
# The ad-hoc serializers TRACE's test (test_canonicalization_boundary.py, AD_HOC) names, which diverges_under draws from.
AD_HOC = ("sort_keys_default", "sort_keys_compact", "sort_keys_compact_utf8")
POLICY = "trace-policy-resolution-v1"
POLICY_SOURCE = {"repo": "agentrust-io/trace-spec", "commit": "e349f18f20b09e18fca9e6c64e2e3b3e5e989e66",
                 "path": "conformance/tests/vectors/policy-resolution", "license": "Apache-2.0"}
POLICY_DIR = os.path.join(HERE, "expected", POLICY)
POLICY_PINNED = (
    ("108357db0edf74e03329b16ab26f6a37f7c2a52214a295143ae255b44316acfe", "01-no-policy-uri.json"),
    ("3b1228fc534d1e0f9fd888e6c77a15672f64ba7255eb09067c702edb94dadf6d", "02-resolved-and-matches.json"),
    ("5e15b7f4ec642cafc67605d286a81414201286e663786900a1f7fad236893193", "03-digest-mismatch-minimal-mutation.json"),
    ("8182e4869b5caa85ac345a3536a691ba3c9f51eb9bac6698047ffc019a565e1e", "04-digest-mismatch-different-object.json"),
    ("6010ecc13d49931b90d32b2cde2e6a3f74a1630d76e2d67f39d07e8d6b16b9c8", "05-referent-unreachable-no-route.json"),
    ("ae8311ee3605081b4f4d62fc273ff9c3122dda4a240bf9a2fe56cd642a4e62f6", "06-resolved-and-matches-sha384.json"),
    ("bbb850139c42b8c21bf265c7ac115e292d54666ac655c47e8f2652f75f47dd98", "07-digest-bound-to-other-referent.json"),
    ("c423272d3d64d971d6b2a3a98b2c62caf0595861377f70022a3ebfe00fe443b2", "08-policy-uri-is-a-relative-reference.json"),
    ("0d66d191357a99509b9dba3d94e3dbd8f71fcad5c4f52ecd76d54fb344910c44", "09-sha384-bound-to-other-referent.json"),
    ("aa9bbd7d406d82918dc8151b935ffc331ab84f9d8fd876a544ef9e4b02ed25b8", "10-policy-uri-carries-a-space.json"),
    ("085c30f5bafc4cd16c7981cf51cf87ac35c035cba523861bfb47ac45e8561ba1", "11-referent-unreachable-route-fails.json"),
    ("b6ea50ee109bb2a3d7708d06c76ed52bff60fed09e76bb261500480605da8b4f", "12-expected-policy-matches.json"),
    ("a913aabe302a65e3f4b1146dbb7db9376c16e3050b9abe43b2e94f63912881f0", "13-expected-policy-differs.json"),
    ("d8764863e75e702ff64e53951eb3d005a84858979598f7f0bda11fc901416adc", "policies/policy-bundle-base.json"),
    ("1248932d38677845463158e5b93b7d1e3f78b1fffdef6d23e25c1d2926d5e3d5", "policies/policy-bundle-onebyte.json"),
    ("9dd48a5dc2efc67c3873a38c95aae17bc49345b48d09e6629f177ac0a5ff79cc", "policies/policy-bundle-other.json"),
    ("23905737177574be26e1212264b88ffe81e06e99aab1fe6115ebbb2e9205109c", "policies/policy-bundle-unrelated.json"),
    ("9cf20786bfc16e5e0fe9a0b26253a13c0c5e4f917ae08d922fdbc3e6bca76d1d", "resolutions.json"),
)
POLICY_FILES = {f: sha for sha, f in POLICY_PINNED}
POLICY_STATUSES = ("pass", "fail", "skip", "unverified")
CORPORA = {"trace-anchor-inclusion-v1": 27}
CORPORA.update({"%s/%s" % (REGISTRY, op): n for op, n in OPERATIONS.items()})
CORPORA[CANON] = 4
NCLL = "nenrin-cll-proofs-v1"
NCLL_DIR = os.path.join(HERE, "expected", NCLL)
NCLL_FILE = "cases.json"
NCLL_PIN = "e0d103eff7da3fbe82f78a1d6b65abe39394022081390e4e8c70c6dea7759085"
NCLL_SOURCE = {"repo": "ogasurfproject-jpg/horizon-shield", "made_by": "tools/nenrin_cll/board_cases.py",
               "from": "workers/hs-ledger/nenrin/survive-v0/kept/export.jsonl, its first 478 entries", "license": "this repository's"}
NCLL_OPERATIONS = {"mmr_inclusion": 14, "mmr_consistency": 12}
CORPORA.update({"%s/%s" % (NCLL, op): n for op, n in NCLL_OPERATIONS.items()})
CORPORA[POLICY] = 13


def is_registry(name):
    return name.startswith(REGISTRY + "/")


def is_ncll(name):
    return name.startswith(NCLL + "/")


def _load_ncll(name):
    op = name[len(NCLL) + 1:]
    if sorted(os.listdir(NCLL_DIR)) != [NCLL_FILE]:
        raise ValueError("expected/%s holds other files than %s" % (NCLL, NCLL_FILE))
    raw = open(os.path.join(NCLL_DIR, NCLL_FILE), "rb").read()
    if hashlib.sha256(raw).hexdigest() != NCLL_PIN:
        raise ValueError("tools/tsunagi/expected/%s/%s does not match its pinned sha256" % (NCLL, NCLL_FILE))
    corpus = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_no_constant)
    if not isinstance(corpus, dict) or corpus.get("format") != NCLL or not isinstance(corpus.get("cases"), list):
        raise ValueError("%s is not the %s corpus" % (NCLL_FILE, NCLL))
    ids, outcomes = set(), {}
    for c in corpus["cases"]:
        if (not isinstance(c, dict) or set(c) != {"id", "operation", "input", "expected", "note"} or not isinstance(c["id"], str)
                or c["id"] in ids or c["operation"] not in NCLL_OPERATIONS or type(c["expected"]) is not bool):
            raise ValueError("%s holds a case that is not an id used once, one of the two operations, an input, a note and "
                             "an expected true or false" % NCLL_FILE)
        ids.add(c["id"])
        outcomes.setdefault(c["operation"], []).append(c["expected"])
    if ({k: len(v) for k, v in outcomes.items()} != NCLL_OPERATIONS
            or any(v.count(True) != v.count(False) for v in outcomes.values())):
        raise ValueError("%s does not hold the 26 cases, as many refused as accepted in each operation" % NCLL_FILE)
    mine = [c for c in corpus["cases"] if c["operation"] == op]
    return {c["id"]: c["expected"] for c in mine}, {
        "schema": "tsunagi-trace-registry-batch-v1", "corpus": name, "source": NCLL_SOURCE,
        "cases": [{"id": c["id"], "operation": c["operation"], "input": c["input"]} for c in mine]}


def read_pinned(fname):
    raw = open(os.path.join(DIR, fname), "rb").read()
    if hashlib.sha256(raw).hexdigest() != FILES[fname]:
        raise ValueError("tools/tsunagi/expected/trace-anchor-inclusion-v1/%s does not match its pinned sha256" % fname)
    return json.loads(raw.decode("utf-8"))


def read_canon(fname):
    raw = open(os.path.join(CANON_DIR, fname), "rb").read()
    if hashlib.sha256(raw).hexdigest() != CANON_FILES[fname]:
        raise ValueError("tools/tsunagi/expected/%s/%s does not match its pinned sha256" % (CANON, fname))
    return json.loads(raw.decode("utf-8"))


def _load_canon():
    present = sorted(f for f in os.listdir(CANON_DIR) if f.endswith(".json"))
    if present != sorted(CANON_FILES):
        raise ValueError("expected/%s holds other files than the 4 pinned ones" % CANON)
    cases, vectors = {}, []
    for fname in sorted(CANON_FILES):
        v = read_canon(fname)
        nm = v.get("name")
        if not isinstance(nm, str) or nm in cases:
            raise ValueError("%s: no name, or a name used twice" % fname)
        want = v.get("expected_tr_sig")
        div = v.get("diverges_under")
        if (want not in ("PASS", "FAIL") or not isinstance(v.get("record"), dict) or not isinstance(div, list) or not div
                or not set(div) <= set(AD_HOC)):
            raise ValueError("%s is not a record, an expected TR-SIG status and the serializers it diverges under" % fname)
        cases[nm] = want.lower()
        vectors.append({"id": nm, "record": v["record"]})
    return cases, {"schema": "tsunagi-trace-canonicalization-batch-v1", "corpus": CANON, "source": CANON_SOURCE,
                   "vectors": vectors}


def read_policy_file(rel):
    raw = open(os.path.join(POLICY_DIR, *rel.split("/")), "rb").read()
    if hashlib.sha256(raw).hexdigest() != POLICY_FILES[rel]:
        raise ValueError("tools/tsunagi/expected/%s/%s does not match its pinned sha256" % (POLICY, rel))
    return raw


def _load_policy():
    present = sorted(os.path.relpath(os.path.join(dp, f), POLICY_DIR).replace(os.sep, "/")
                     for dp, _, fs in os.walk(POLICY_DIR) for f in fs)
    if present != sorted(POLICY_FILES):
        raise ValueError("expected/%s holds other files than the 18 pinned ones" % POLICY)
    raw = {rel: read_policy_file(rel) for rel in sorted(POLICY_FILES)}
    cases, vectors = {}, []
    for rel in sorted(r for r in raw if re.match(r"^[0-9]{2}-.*\.json$", r)):
        v = json.loads(raw[rel].decode("utf-8"))
        nm = v.get("name")
        if not isinstance(nm, str) or nm in cases:
            raise ValueError("%s: no name, or a name used twice" % rel)
        want = (v.get("expected") or {}).get("tr_pol_003")
        ctx = v.get("context")
        if want not in POLICY_STATUSES or not isinstance(v.get("record"), dict) or not isinstance(ctx, dict):
            raise ValueError("%s is not a record, its context and an expected TR-POL-003 status" % rel)
        cases[nm] = want
        vectors.append({"id": nm, "record": v["record"], "expected_policy_hash": ctx.get("expected_policy_hash")})
    pdir = {rel: base64.b64encode(raw[rel]).decode("ascii") for rel in sorted(raw) if not re.match(r"^[0-9]{2}-", rel)}
    return cases, {"schema": "tsunagi-trace-policy-batch-v1", "corpus": POLICY, "source": POLICY_SOURCE,
                   "policy_dir": pdir, "vectors": vectors}


def _unique(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("%s uses the JSON member name %r twice in one object" % (REGISTRY_FILE, k))
        out[k] = v
    return out


def _no_constant(token):
    raise ValueError("%s holds the non-finite JSON constant %s" % (REGISTRY_FILE, token))


def read_registry():
    """The registry's corpus, from the pinned copy: refused if its bytes are not the pinned ones, or if one object uses a
    member name twice, which plain JSON readers resolve differently."""
    raw = open(os.path.join(REGISTRY_DIR, REGISTRY_FILE), "rb").read()
    if hashlib.sha256(raw).hexdigest() != REGISTRY_PIN:
        raise ValueError("tools/tsunagi/expected/%s/%s does not match its pinned sha256" % (REGISTRY, REGISTRY_FILE))
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_no_constant)


def entry_matching(receipt):
    """The registry entry whose root and count the receipt carries, or None, as TRACE's test builds it."""
    if not isinstance(receipt, dict) or not {"merkle_root", "leaf_count"} <= set(receipt):
        return None
    return {"ts": ENTRY_FIXED["ts"], "merkle_root": receipt["merkle_root"], "leaf_count": receipt["leaf_count"],
            "producer": ENTRY_FIXED["producer"], "batch_id": ENTRY_FIXED["batch_id"]}


def _load_registry(name):
    op = name[len(REGISTRY) + 1:]
    if sorted(os.listdir(REGISTRY_DIR)) != [REGISTRY_FILE]:
        raise ValueError("expected/%s holds other files than %s" % (REGISTRY, REGISTRY_FILE))
    corpus = read_registry()
    if (not isinstance(corpus, dict) or corpus.get("format") != "agentrust-verifier-corpus-v1"
            or not isinstance(corpus.get("cases"), list)):
        raise ValueError("%s is not a corpus in the format agentrust-verifier-corpus-v1" % REGISTRY_FILE)
    ids, outcomes = set(), {}
    for c in corpus["cases"]:
        if (not isinstance(c, dict) or set(c) != {"id", "operation", "input", "expected"} or not isinstance(c["id"], str)
                or c["id"] in ids or not isinstance(c["operation"], str) or c["operation"] not in OPERATIONS
                or type(c["expected"]) is not bool):
            raise ValueError("%s holds a case that is not an id used once, one of the five operations, an input and an "
                             "expected true or false" % REGISTRY_FILE)
        ids.add(c["id"])
        outcomes.setdefault(c["operation"], []).append(c["expected"])
    if ({k: len(v) for k, v in outcomes.items()} != OPERATIONS
            or any(set(v) != {True, False} for v in outcomes.values())):
        raise ValueError("%s does not hold the 28 cases of five operations, each accepted and refused, it is pinned with"
                         % REGISTRY_FILE)
    mine = [c for c in corpus["cases"] if c["operation"] == op]
    cases = {c["id"]: c["expected"] for c in mine}
    return cases, {"schema": "tsunagi-trace-registry-batch-v1", "corpus": name, "source": REGISTRY_SOURCE,
                   "cases": [{"id": c["id"], "operation": c["operation"], "input": c["input"]} for c in mine]}


def load(name):
    """(cases {vector name or case id: the expected answer}, batch). The batch carries no expected answer."""
    if name not in CORPORA:
        raise ValueError("no corpus %r" % name)
    if is_registry(name):
        cases, batch = _load_registry(name)
        if len(cases) != CORPORA[name]:
            raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
        return cases, batch
    if is_ncll(name):
        cases, batch = _load_ncll(name)
        if len(cases) != CORPORA[name]:
            raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
        return cases, batch
    if name == POLICY:
        cases, batch = _load_policy()
        if len(cases) != CORPORA[name]:
            raise ValueError("%s holds %d vectors, not %d" % (name, len(cases), CORPORA[name]))
        return cases, batch
    if name == CANON:
        cases, batch = _load_canon()
        if len(cases) != CORPORA[name]:
            raise ValueError("%s holds %d vectors, not %d" % (name, len(cases), CORPORA[name]))
        return cases, batch
    present = sorted(f for f in os.listdir(DIR) if f.endswith(".json"))
    if present != sorted(FILES):
        raise ValueError("expected/trace-anchor-inclusion-v1 holds other files than the 27 pinned ones")
    cases, vectors = {}, []
    for fname in sorted(FILES):
        v = read_pinned(fname)
        nm = v.get("name")
        if not isinstance(nm, str) or nm in cases:
            raise ValueError("%s: no name, or a name used twice" % fname)
        want = (v.get("expected") or {}).get("tr_anc_002")
        if want not in STATUSES or "receipt" not in v or not isinstance(v.get("claim"), dict):
            raise ValueError("%s is not a claim, a receipt and an expected TR-ANC-002 status" % fname)
        cases[nm] = want
        vectors.append({"id": nm, "claim": v["claim"], "receipt": v["receipt"], "entry": entry_matching(v["receipt"])})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d vectors, not %d" % (name, len(cases), CORPORA[name]))
    return cases, {"schema": "tsunagi-trace-anchor-batch-v1", "corpus": name, "source": SOURCE, "vectors": vectors}


def score(name, cases, result, total):
    """Compare every answer with the expected one: TRACE's TR-ANC-002 status for the anchor vectors, its TR-SIG status for
    the canonicalization vectors and its TR-POL-003 status for the policy-resolution vectors, the registry's true or false for
    its corpus. A missing case, an error, an answer of any other shape or type (for the registry, 1 and "true"
    are not true) and an extra case count against the implementation."""
    registry = is_registry(name) or is_ncll(name)
    statuses = POLICY_STATUSES if name == POLICY else STATUSES
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        a = result.get(k) if ok_out else None
        e = {"ok": False, "result": None, "reason": None, "want": want}
        if (isinstance(a, dict) and set(a) == {"value"}
                and (type(a["value"]) is bool if registry else isinstance(a["value"], str) and a["value"] in statuses)):
            e["result"] = a["value"]
            e["ok"] = a["value"] == want
        elif isinstance(a, dict) and "error" in a:
            e["problem"] = "error: " + str(a["error"])[:200]
        elif isinstance(a, dict) and set(a) == {"value"}:
            e["problem"] = (("an answer that is not a JSON Boolean: " if registry else "a status that is neither pass nor fail: "
                             if statuses == STATUSES else "a status that is not one of %s: " % ", ".join(statuses))
                            + json.dumps(a["value"], ensure_ascii=False)[:80])
        else:
            e["problem"] = "missing" if a is None else "neither {value} alone nor {error}"
        n += e["ok"]
        per[k] = e
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by " + ("case id" if registry else "vector name")
    return out
