"""This project's reader of a TRACE registry anchor: TR-ANC-002, the inclusion of a claim in an anchored batch.

    python3 hs_trace_anchor.py <claim.json> <receipt.json> <entry.json>    (prints pass or fail and why; exit 0 or 1)

Written from TRACE Registry Anchor Format v1 (agentrust-io/trace-spec, spec/registry-anchor-v1.md at commit e349f18f,
CC BY 4.0), sections 1 to 3, 5.1 and 6, with the Python standard library only. It shares no code with TRACE's own
conformance suite (trace-tests) or with the JavaScript cross-check beside TRACE's vectors.

tr_anc_002(claim, receipt, entry) answers ("pass", why) when the receipt proves that the exact claim object, signature
included, is a leaf of the batch whose root the registry entry commits to, and ("fail", why) otherwise. Section 5.1: any
failure, a wrong root, a leftover sn, a malformed hash or an out-of-range index, means the claim is not proven included,
and there is no partial success. What it reads, in order:

1. The registry entry, which the verifier holds (section 6): an object with ts (ISO-8601 UTC with Z), merkle_root
   (sha256: and 64 lowercase hex digits), leaf_count (an integer of at least 1, not a boolean), producer and batch_id
   (strings), as section 4 requires. Other fields are ignored.
2. The receipt: an object with leaf_index (an integer of at least 0, not a boolean) and audit_path (a list of hashes of
   the same form). Where it carries its own merkle_root or leaf_count, each must equal the entry's (section 6).
3. The claim's canonical bytes (section 1): the claim must be an object holding only strings, integers from
   -9007199254740991 to 9007199254740991, booleans, nulls, arrays and objects, with no unpaired surrogate; keys are sorted
   by code point and the bytes are ASCII, escaped as the section says.
4. The verification algorithm of section 5.1, step by step, against the entry's merkle_root and leaf_count.

It does not check the claim's signature (section 5.2), the rest of the record's conformance, which entry the record's
transparency value names (section 6 says that link is not yet defined), or the registry's append-only property
(section 4).

registry_batch_inclusion(data) answers (True, why) or (False, why) for one batch_inclusion input of the TRACE registry's
portable verifier corpus (agentrust-io/trace-registry, conformance/verifier-v1.json and its README, at commit 7eab4ee4): a
decoded claim, leaf_index, leaf_count, audit_path and root, each hash as 64 lowercase hex digits with no sha256: prefix, and
canonicalization_id, the anchor-leaf construction the input declares. The registry registers two (its docs/anchor-format.md).
sorted-key is section 1 above, and the leaf is section 2 over the claim's canonical bytes. as-transmitted is the exact bytes
the producer sent, given as raw_hex, and the leaf is section 2's prefix over those bytes unchanged; this reader also requires
them to be one UTF-8 JSON value, with no member name used twice and no non-finite number, that reads as the very claim
handed with them (a boolean is not a number and an integer is not a float), so that what is proven included is that claim.
A raw_hex beside sorted-key is not part of that leaf and is not read. Any other construction, or none declared, is refused.
The replay is section 5.1's, against the root and count the input gives. It checks no signature, the same as above.
"""
import hashlib
import json
import re
import sys
from datetime import datetime

SAFE = 9007199254740991
HASH = re.compile(r"sha256:[0-9a-f]{64}")
BARE = re.compile(r"[0-9a-f]{64}")
RAW = re.compile(r"(?:[0-9a-fA-F]{2})+")
TS = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z")
SHORT = {0x22: '\\"', 0x5C: "\\\\", 0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r"}


class Refused(Exception):
    """The input is outside the profile or the form the specification gives: not proven included."""


def _string(s):
    out = ['"']
    for ch in s:
        c = ord(ch)
        if c in SHORT:
            out.append(SHORT[c])
        elif 0x20 <= c <= 0x7E:
            out.append(ch)
        elif 0xD800 <= c <= 0xDFFF:
            raise Refused("an unpaired surrogate U+%04X is outside the profile (section 1)" % c)
        elif c <= 0xFFFF:
            out.append("\\u%04x" % c)
        else:
            v = c - 0x10000
            out.append("\\u%04x\\u%04x" % (0xD800 + (v >> 10), 0xDC00 + (v & 0x3FF)))
    out.append('"')
    return "".join(out)


def _value(v):
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, int):
        if not -SAFE <= v <= SAFE:
            raise Refused("the integer %d is outside the safe-integer range (section 1)" % v)
        return str(v)
    if isinstance(v, float):
        raise Refused("a number that is not an integer is outside the profile (section 1)")
    if isinstance(v, str):
        return _string(v)
    if isinstance(v, list):
        return "[" + ",".join(_value(x) for x in v) + "]"
    if isinstance(v, dict):
        for k in v:
            if not isinstance(k, str):
                raise Refused("an object key that is not a string")
        return "{" + ",".join(_string(k) + ":" + _value(v[k]) for k in sorted(v)) + "}"
    raise Refused("a value of type %s is outside the profile (section 1)" % type(v).__name__)


def canonical_claim_bytes(claim):
    """Section 1: the canonical JSON of the whole claim object, as ASCII bytes. Refused outside the profile."""
    if not isinstance(claim, dict):
        raise Refused("the claim is not a JSON object (section 1)")
    return _value(claim).encode("ascii")


def leaf_hash(claim):
    """Section 2: SHA-256(0x00 || canonical_claim_bytes)."""
    return hashlib.sha256(b"\x00" + canonical_claim_bytes(claim)).digest()


def node_hash(left, right):
    """Section 3: SHA-256(0x01 || left || right)."""
    return hashlib.sha256(b"\x01" + left + right).digest()


def decode_hash(v, what):
    if not isinstance(v, str) or not HASH.fullmatch(v):
        raise Refused("%s is not sha256: and 64 lowercase hex digits" % what)
    return bytes.fromhex(v[7:])


def _integer(v, what, least):
    if not isinstance(v, int) or isinstance(v, bool):
        raise Refused("%s is not an integer" % what)
    if v < least:
        raise Refused("%s is less than %d" % (what, least))
    return v


def read_entry(entry):
    """Section 4: (merkle_root bytes, leaf_count) of the registry entry the verifier holds."""
    if not isinstance(entry, dict):
        raise Refused("no registry entry is held to check against (section 6)")
    ts = entry.get("ts")
    if not isinstance(ts, str) or not TS.fullmatch(ts):
        raise Refused("the entry's ts is not an ISO-8601 UTC time with Z (section 4)")
    try:
        datetime.strptime(ts[:19], "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        raise Refused("the entry's ts is not a valid time (section 4)") from None
    root = decode_hash(entry.get("merkle_root"), "the entry's merkle_root")
    count = _integer(entry.get("leaf_count"), "the entry's leaf_count", 1)
    for k in ("producer", "batch_id"):
        if not isinstance(entry.get(k), str):
            raise Refused("the entry's %s is not a string (section 4)" % k)
    return root, count


def read_receipt(receipt, root, count):
    """Section 5 and 6: (leaf_index, audit path as bytes). A root or count the receipt carries must be the entry's."""
    if not isinstance(receipt, dict):
        raise Refused("there is no inclusion proof (section 5)")
    index = _integer(receipt.get("leaf_index"), "leaf_index", 0)
    path = receipt.get("audit_path")
    if not isinstance(path, list):
        raise Refused("audit_path is not a list (section 5)")
    path = [decode_hash(p, "audit_path[%d]" % i) for i, p in enumerate(path)]
    if "merkle_root" in receipt and decode_hash(receipt["merkle_root"], "the receipt's merkle_root") != root:
        raise Refused("the receipt's merkle_root is not the entry's (section 6)")
    if "leaf_count" in receipt and _integer(receipt["leaf_count"], "the receipt's leaf_count", 1) != count:
        raise Refused("the receipt's leaf_count is not the entry's (section 6)")
    return index, path


def replay(leaf, index, path, count, root):
    """Section 5.1, steps 1 to 4. True only when the path leads from the leaf to the root with sn at 0."""
    if index >= count:                       # step 1
        return False
    r, fn, sn = leaf, index, count - 1       # step 2
    for p in path:                           # step 3
        if sn == 0:                          # 3a: the path is too long
            return False
        if fn % 2 == 1 or fn == sn:          # 3b
            r = node_hash(p, r)
            if fn % 2 == 0:                  # fn == sn: right-edge promotion
                while not (fn % 2 == 1 or fn == 0):
                    fn >>= 1
                    sn >>= 1
        else:
            r = node_hash(r, p)
        fn >>= 1                             # 3c
        sn >>= 1
    return sn == 0 and r == root             # step 4


def tr_anc_002(claim, receipt, entry):
    """("pass", why) when the claim is proven included in the batch the entry commits to, else ("fail", why)."""
    if not isinstance(receipt, dict):
        return "fail", "there is no inclusion proof (section 5)"
    try:
        root, count = read_entry(entry)
        index, path = read_receipt(receipt, root, count)
        if index >= count:
            return "fail", "leaf_index %d is not below leaf_count %d (section 5.1, step 1)" % (index, count)
        leaf = leaf_hash(claim)
    except Refused as e:
        return "fail", str(e)
    if replay(leaf, index, path, count, root):
        return "pass", "the audit path leads from the claim's leaf to the entry's root (section 5.1)"
    return "fail", "the audit path does not lead from the claim's leaf to the entry's root (section 5.1)"


def _bare_hash(v, what):
    if not isinstance(v, str) or not BARE.fullmatch(v):
        raise Refused("%s is not 64 lowercase hex digits" % what)
    return bytes.fromhex(v)


def _once(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise Refused("the transmitted bytes use the member name %r twice in one object" % k)
        out[k] = v
    return out


def _no_constant(token):
    raise Refused("the transmitted bytes hold the non-finite constant %s" % token)


def _finite(token):
    v = float(token)
    if v in (float("inf"), float("-inf")):
        raise Refused("the transmitted bytes hold a number too large to be finite: %s" % token[:40])
    return v


def _same(a, b):
    """The same JSON value, type for type: a boolean is not a number, and an integer is not a float."""
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
    return a == b


def transmitted_bytes(claim, raw_hex):
    """The registry's as-transmitted construction: the producer's exact bytes, unchanged. Refused unless they read as one
    UTF-8 JSON value, no member name twice, that is the claim handed with them."""
    if not isinstance(raw_hex, str) or not RAW.fullmatch(raw_hex):
        raise Refused("raw_hex is not the transmitted bytes as pairs of hex digits")
    raw = bytes.fromhex(raw_hex)
    try:
        parsed = json.loads(raw.decode("utf-8"), object_pairs_hook=_once, parse_constant=_no_constant, parse_float=_finite)
    except (UnicodeDecodeError, ValueError) as e:
        raise Refused("the transmitted bytes are not one UTF-8 JSON value: %s" % str(e)[:120]) from None
    if not _same(parsed, claim):
        raise Refused("the transmitted bytes do not read as the claim handed with them")
    return raw


def registry_batch_inclusion(data):
    """(True, why) when one batch_inclusion input of the registry's portable corpus proves its claim included under the
    root it gives, else (False, why)."""
    if not isinstance(data, dict):
        return False, "the input is not a JSON object"
    cid = data.get("canonicalization_id")
    try:
        claim = data.get("claim")
        if not isinstance(claim, dict):
            raise Refused("the claim is not a JSON object (section 1)")
        index = _integer(data.get("leaf_index"), "leaf_index", 0)
        count = _integer(data.get("leaf_count"), "leaf_count", 1)
        root = _bare_hash(data.get("root"), "root")
        path = data.get("audit_path")
        if not isinstance(path, list):
            raise Refused("audit_path is not a list (section 5)")
        path = [_bare_hash(p, "audit_path[%d]" % i) for i, p in enumerate(path)]
        if cid == "sorted-key":
            preimage = canonical_claim_bytes(claim)
        elif cid == "as-transmitted":
            preimage = transmitted_bytes(claim, data.get("raw_hex"))
        else:
            raise Refused("canonicalization_id is neither sorted-key nor as-transmitted, the registry's two anchor-leaf "
                          "constructions")
    except Refused as e:
        return False, str(e)
    except RecursionError:
        return False, "the claim is nested too deeply to read"
    if index >= count:
        return False, "leaf_index %d is not below leaf_count %d (section 5.1, step 1)" % (index, count)
    leaf = hashlib.sha256(b"\x00" + preimage).digest()
    if replay(leaf, index, path, count, root):
        return True, "the audit path leads from the claim's %s leaf to the root (section 5.1)" % cid
    return False, "the audit path does not lead from the claim's %s leaf to the root (section 5.1)" % cid


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    claim, receipt, entry = (json.load(open(p, encoding="utf-8")) for p in argv)
    status, why = tr_anc_002(claim, receipt, entry)
    print("%s: %s" % (status, why))
    return 0 if status == "pass" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
