"""This project's reader of the TRACE registry's MMR checkpoints: MMR inclusion and consistency proofs, and a checkpoint's
signature under a pinned key.

    python3 hs_trace_checkpoint.py <case.json>    (prints accepted or refused and why; exit 0 or 1)

case.json is one case of the registry's portable verifier corpus: an object with "operation" and "input". Written with
the Python standard library only. The MMR comes from the MMR profile the registry builds on,
draft-bryce-cose-receipts-mmr-profile-03 (since adopted as draft-ietf-scitt-receipts-mmr-profile), as
draft-mih-scitt-checkpointed-local-log-02 and its known-answer vectors use it: the nodes sit in one array in the order
they are added, a node's height comes from the bits of its position (index_height), a complete MMR's peaks from its
size (peaks), the leaf with leaf index e sits at array index 2e - popcount(e), and a node's peak is recomputed from the
node's value and its sibling path (included_root); a leaf's value is SHA-256(0x00 || body_digest) and every interior
node is SHA-256(be64(index + 1) || left || right). What the registry adds comes from agentrust-io/trace-registry at
7eab4ee4: docs/mmr-checkpoint.md and schema/registry-entry.schema.json for the checkpoint's members and the proofs'
shapes, docs/evidence/witness-2026-09-07/README.md for what the key signs (the ASCII lowercase SHA-256 hex digest of
sorted-key compact JSON over v, kind, log_id, mmr_size, root, prev_size, prev_root, key_id and timestamp), and
conformance/README.md for the corpus. trace-verify's src/trace_verify/_mmr.py and _checkpoint.py were read beside them,
and are the only source for two constructions the documents leave unwritten:

- the root is the peaks bagged right to left (docs/mmr-checkpoint.md names it root_from_peaks): while two or more
  remain, the rightmost R and the one before it L are replaced by SHA-256(R || L); the root of an empty MMR is 32 zero
  bytes;
- the signing body's JSON writes strings as Python's json.dumps does by default: \\" and \\\\, the short escapes \\b \\f
  \\n \\r \\t, every other character outside U+0020 to U+007E as \\u and four lowercase hex digits, and a character
  above U+FFFF as its UTF-16 surrogate pair. So a log_id outside ASCII is signed in its escaped form, not as the raw
  UTF-8 that RFC 8785 would write.

The key signs the 64 hex characters as ASCII bytes: not the body, and not the 32-byte digest. The reader shares no code
with trace-verify. Its Ed25519 is this project's, in hs_trace_signature.py beside it (RFC 8032 section 5.1.7).

registry_mmr_inclusion(data), registry_mmr_consistency(data) and registry_checkpoint_signature(data) each answer
(True, why) or (False, why) for one input of that operation in the registry's portable verifier corpus. What each
requires, in order:

mmr_inclusion: root and body_digest are 64 lowercase hex characters; size and leaf_index are JSON integers, not
booleans; the proof is an object with exactly v, kind, size, leaf_index, witness, peaks_left and peaks_right, v is 1,
kind is "inclusion", its size and leaf_index are the input's, and its three lists hold 64 lowercase hex characters each;
size is a complete MMR size below 2^64 (the node that would come next is a leaf) and leaf_index is below its leaf
count; the witness has one sibling per level from the leaf to the peak above it, peaks_left holds the peaks to the left
of that peak and peaks_right those to its right; and bagging peaks_left, the peak the leaf's path reaches, and
peaks_right gives root.

mmr_consistency: old_root and new_root are 64 lowercase hex characters; old_size and new_size are JSON integers with
old_size <= new_size; the proof is an object with exactly v, kind, size_a, size_b, old_peaks, witness and new_peaks, v
is 1, kind is "consistency", size_a and size_b are the input's sizes, old_peaks and new_peaks are lists and witness a
list of lists of 64 lowercase hex characters; both sizes are complete MMR sizes below 2^64; old_peaks has one value per
peak of old_size, new_peaks one per peak of new_size, and witness one path per old peak; old_peaks bag to old_root and
new_peaks to new_root; and each old peak's path, one sibling per level from that peak to the new peak above it, reaches
the value new_peaks gives for that new peak.

checkpoint_signature: the checkpoint is an object that schema/registry-entry.schema.json's mmr_checkpoint allows: all
ten of v, kind, log_id, mmr_size, root, prev_size, prev_root, key_id, timestamp and signature, no other member but
consistency_proof, v 1, kind "mmr_checkpoint", log_id a non-empty string, mmr_size an integer from 1, prev_size from 0,
root and key_id 64 lowercase hex characters, prev_root empty or 64 of them, timestamp of the schema's pattern, signature
128 lowercase hex characters, and a consistency_proof, when there is one, of the schema's shape; key_id is the pinned
trusted_key_id, as the same string; and the signature verifies under key_id as above.

It does not check a checkpoint's place in a chain (prev_size and prev_root against the checkpoint before it, a
consistency proof's math between the two, a change of key), whether mmr_size is a complete size, the timestamp's date,
or whether the pinned key is the registry's. Where it differs from trace-verify on inputs outside the corpus, it is
where the documents above say more: trace-verify reads sizes below 2^50 and this reader below 2^64, the limit of the
be64 position; trace-verify reads hex digests and keys with bytes.fromhex, which also takes upper case and spaces, and
this reader takes the schema's lower case only; and trace-verify reads a checkpoint without prev_root or with members
the schema does not have, which this reader refuses.
"""
import hashlib
import importlib.util
import json
import os
import re
import sys

HEX64 = re.compile(r"[0-9a-f]{64}")
HEX128 = re.compile(r"[0-9a-f]{128}")
TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z")
LIMIT = 1 << 64                     # a position is written as 8 bytes, big-endian: index + 1 stays below 2^64
CHECKPOINT = ("v", "kind", "log_id", "mmr_size", "root", "prev_size", "prev_root", "key_id", "timestamp", "signature")
SIGNED = CHECKPOINT[:-1]            # signing_body: every member but signature (and consistency_proof)
INCLUSION = {"v", "kind", "size", "leaf_index", "witness", "peaks_left", "peaks_right"}
CONSISTENCY = {"v", "kind", "size_a", "size_b", "old_peaks", "witness", "new_peaks"}
SHORT = {"\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t", '"': '\\"', "\\": "\\\\"}


class Refused(Exception):
    """The input is not what the documents above accept."""


def _signature_module():
    """hs_trace_signature.py loaded by path: under -I this file's directory is not on sys.path."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hs_trace_signature.py")
    spec = importlib.util.spec_from_file_location("hs_trace_signature", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_SIG = _signature_module()


# what the inputs are made of

def _int(v, what, low=0):
    if type(v) is not int:
        raise Refused("%s is not a JSON integer" % what)
    if v < low:
        raise Refused("%s is below %d" % (what, low))
    return v


def _digest(v, what):
    if not isinstance(v, str) or not HEX64.fullmatch(v):
        raise Refused("%s is not 64 lowercase hex characters" % what)
    return bytes.fromhex(v)


def _digests(v, what):
    if not isinstance(v, list):
        raise Refused("%s is not a list" % what)
    return [_digest(x, "%s[%d]" % (what, n)) for n, x in enumerate(v)]


def _object(v, what, members=None):
    if not isinstance(v, dict):
        raise Refused("%s is not an object" % what)
    if members is not None and set(v) != members:
        raise Refused("%s does not have exactly the members %s" % (what, ", ".join(sorted(members))))
    return v


def _need(data, members):
    _object(data, "the input")
    missing = [m for m in members if m not in data]
    if missing:
        raise Refused("the input has no %s" % ", ".join(missing))


# the MMR profile: positions and heights

def index_height(i):
    """The height of the node at array index i, 0 for a leaf (the profile's index_height)."""
    pos = i + 1
    while pos & (pos + 1):                          # until pos is all ones in binary
        pos -= (1 << (pos.bit_length() - 1)) - 1    # step to the same place in the left mountain
    return pos.bit_length() - 1


def complete(size):
    """An MMR of size nodes is complete when the node that would come next is a leaf."""
    return 0 <= size < LIMIT and index_height(size) == 0


def peaks(size):
    """The array indices of the peaks of a complete MMR of size nodes, highest (leftmost) first (the profile's peaks)."""
    out, end, s = [], 0, size
    while s:
        top = (1 << ((s + 1).bit_length() - 1)) - 1   # the largest 2^h - 1 nodes that fit
        end += top
        out.append(end - 1)
        s -= top
    return out


def leaf_count(size):
    return sum(1 << index_height(p) for p in peaks(size))


def leaf_position(e):
    """The array index of the leaf with leaf index e."""
    return 2 * e - bin(e).count("1")


# hashing

def _sha256(*parts):
    return hashlib.sha256(b"".join(parts)).digest()


def interior(index, left, right):
    """The interior node at array index index: SHA-256(be64(index + 1) || left || right)."""
    return _sha256((index + 1).to_bytes(8, "big"), left, right)


def leaf_value(body_digest):
    return _sha256(b"\x00", body_digest)


def bag(values):
    """The registry's root: the peaks bagged right to left, 32 zero bytes when there are none."""
    vals = list(values)
    if not vals:
        return bytes(32)
    while len(vals) > 1:
        right = vals.pop()
        left = vals.pop()
        vals.append(_sha256(right, left))
    return vals[0]


def included_root(i, value, path):
    """The profile's included_root: climb from the node at index i, one sibling per step; return (value, index) reached."""
    g = index_height(i)
    for sibling in path:
        if index_height(i + 1) > g:     # i is a right child: its parent comes next
            i += 1
            value = interior(i, sibling, value)
        else:                           # i is a left child: its parent comes after its sibling's 2^(g+1) - 1 nodes
            i += 2 << g
            value = interior(i, value, sibling)
        g += 1
    return value, i


def _peak_above(i, tops):
    """The place in tops (a complete MMR's peaks) of the peak whose mountain holds index i."""
    return next(n for n, top in enumerate(tops) if top >= i)


def _complete(size, what):
    if not complete(size):
        raise Refused("%s %d is not a complete MMR size below 2^64" % (what, size))


# mmr_inclusion

def registry_mmr_inclusion(data):
    try:
        return _inclusion(data)
    except Refused as e:
        return False, str(e)


def _inclusion(data):
    _need(data, ("root", "size", "leaf_index", "body_digest", "proof"))
    root = _digest(data["root"], "root")
    size = _int(data["size"], "size")
    e = _int(data["leaf_index"], "leaf_index")
    body = _digest(data["body_digest"], "body_digest")
    p = _object(data["proof"], "the proof", INCLUSION)
    if type(p["v"]) is not int or p["v"] != 1 or p["kind"] != "inclusion":
        raise Refused("the proof is not v 1 of kind inclusion")
    if type(p["size"]) is not int or p["size"] != size or type(p["leaf_index"]) is not int or p["leaf_index"] != e:
        raise Refused("the proof's size and leaf_index are not the input's")
    witness = _digests(p["witness"], "witness")
    left = _digests(p["peaks_left"], "peaks_left")
    right = _digests(p["peaks_right"], "peaks_right")
    _complete(size, "size")
    if e >= leaf_count(size):
        raise Refused("leaf %d is not among the %d leaves of an MMR of size %d" % (e, leaf_count(size), size))
    i = leaf_position(e)
    tops = peaks(size)
    k = _peak_above(i, tops)
    if len(witness) != index_height(tops[k]):
        raise Refused("the witness has %d siblings; the leaf's peak is %d levels above it" % (len(witness), index_height(tops[k])))
    if len(left) != k or len(right) != len(tops) - k - 1:
        raise Refused("the proof has %d peaks left and %d right of the leaf's; size %d has %d and %d"
                      % (len(left), len(right), size, k, len(tops) - k - 1))
    value, reached = included_root(i, leaf_value(body), witness)
    if reached != tops[k]:
        raise Refused("the path ends at index %d, not at the peak %d" % (reached, tops[k]))
    if bag(left + [value] + right) != root:
        raise Refused("the peaks, with the one the leaf's path reaches, do not bag to root")
    return True, "leaf %d's path reaches its peak at index %d and the peaks bag to root" % (e, tops[k])


# mmr_consistency

def _consistency_proof(p, what):
    """A consistency proof of the shape docs/mmr-checkpoint.md and the schema give: (size_a, size_b, old, witness, new)."""
    _object(p, what, CONSISTENCY)
    if type(p["v"]) is not int or p["v"] != 1 or p["kind"] != "consistency":
        raise Refused("%s is not v 1 of kind consistency" % what)
    a = _int(p["size_a"], what + "'s size_a")
    b = _int(p["size_b"], what + "'s size_b")
    old = _digests(p["old_peaks"], "old_peaks")
    new = _digests(p["new_peaks"], "new_peaks")
    if not isinstance(p["witness"], list):
        raise Refused("witness is not a list")
    witness = [_digests(w, "witness[%d]" % n) for n, w in enumerate(p["witness"])]
    return a, b, old, witness, new


def registry_mmr_consistency(data):
    try:
        return _consistency(data)
    except Refused as e:
        return False, str(e)


def _consistency(data):
    _need(data, ("old_root", "old_size", "new_root", "new_size", "proof"))
    old_root = _digest(data["old_root"], "old_root")
    new_root = _digest(data["new_root"], "new_root")
    a = _int(data["old_size"], "old_size")
    b = _int(data["new_size"], "new_size")
    if b < a:
        raise Refused("new_size %d is below old_size %d" % (b, a))
    pa, pb, old, witness, new = _consistency_proof(data["proof"], "the proof")
    if (pa, pb) != (a, b):
        raise Refused("the proof is for sizes %d and %d, not %d and %d" % (pa, pb, a, b))
    _complete(a, "old_size")
    _complete(b, "new_size")
    old_tops, new_tops = peaks(a), peaks(b)
    if len(old) != len(old_tops) or len(witness) != len(old_tops) or len(new) != len(new_tops):
        raise Refused("the proof has %d old peaks, %d paths and %d new peaks; sizes %d and %d have %d and %d peaks"
                      % (len(old), len(witness), len(new), a, b, len(old_tops), len(new_tops)))
    if bag(old) != old_root:
        raise Refused("old_peaks do not bag to old_root")
    if bag(new) != new_root:
        raise Refused("new_peaks do not bag to new_root")
    for j, q in enumerate(old_tops):
        k = _peak_above(q, new_tops)
        if len(witness[j]) != index_height(new_tops[k]) - index_height(q):
            raise Refused("old peak %d's path has %d siblings; the new peak above it is %d levels up"
                          % (j, len(witness[j]), index_height(new_tops[k]) - index_height(q)))
        value, reached = included_root(q, old[j], witness[j])
        if reached != new_tops[k] or value != new[k]:
            raise Refused("old peak %d's path does not reach new peak %d" % (j, k))
    return True, "each of the %d old peaks reaches its new peak, and both peak lists bag to their roots" % len(old_tops)


# checkpoint_signature

def _json_string(s):
    """A string as Python's json.dumps writes it by default (ensure_ascii)."""
    out = ['"']
    for ch in s:
        c = ord(ch)
        if ch in SHORT:
            out.append(SHORT[ch])
        elif 0x20 <= c <= 0x7E:
            out.append(ch)
        elif c > 0xFFFF:
            c -= 0x10000
            out.append("\\u%04x\\u%04x" % (0xD800 | (c >> 10), 0xDC00 | (c & 0x3FF)))
        else:
            out.append("\\u%04x" % c)
    out.append('"')
    return "".join(out)


def signing_body(checkpoint):
    """The checkpoint's signed members as sorted-key, compact JSON; the members are integers and strings."""
    return "{" + ",".join(_json_string(k) + ":" + (str(v) if type(v) is int else _json_string(v))
                          for k, v in sorted((k, checkpoint[k]) for k in SIGNED)) + "}"


def signed_message(checkpoint):
    """What the key signs: the hex text of SHA-256 of the signing body, as ASCII bytes."""
    return hashlib.sha256(signing_body(checkpoint).encode("ascii")).hexdigest().encode("ascii")


def _checkpoint(cp):
    _object(cp, "the checkpoint")
    missing = [m for m in CHECKPOINT if m not in cp]
    if missing:
        raise Refused("the checkpoint has no %s" % ", ".join(missing))
    extra = sorted(set(cp) - set(CHECKPOINT) - {"consistency_proof"})
    if extra:
        raise Refused("the schema allows the checkpoint no member %s" % ", ".join(extra))
    if type(cp["v"]) is not int or cp["v"] != 1 or cp["kind"] != "mmr_checkpoint":
        raise Refused("the checkpoint is not v 1 of kind mmr_checkpoint")
    if not isinstance(cp["log_id"], str) or not cp["log_id"]:
        raise Refused("log_id is not a non-empty string")
    _int(cp["mmr_size"], "mmr_size", 1)
    _int(cp["prev_size"], "prev_size", 0)
    _digest(cp["root"], "root")
    if cp["prev_root"] != "":
        _digest(cp["prev_root"], "prev_root")
    _digest(cp["key_id"], "key_id")
    if not isinstance(cp["timestamp"], str) or not TIMESTAMP.fullmatch(cp["timestamp"]):
        raise Refused("timestamp is not of the schema's form")
    if not isinstance(cp["signature"], str) or not HEX128.fullmatch(cp["signature"]):
        raise Refused("signature is not 128 lowercase hex characters")
    if "consistency_proof" in cp:
        _consistency_proof(cp["consistency_proof"], "consistency_proof")


def registry_checkpoint_signature(data):
    try:
        _need(data, ("checkpoint", "trusted_key_id"))
        cp = data["checkpoint"]
        _checkpoint(cp)
        if cp["key_id"] != data["trusted_key_id"]:
            raise Refused("key_id is not the pinned trusted_key_id")
        if not _SIG.ed25519_verify(bytes.fromhex(cp["key_id"]), signed_message(cp), bytes.fromhex(cp["signature"])):
            raise Refused("the signature does not verify under key_id over the hex of SHA-256 of the signing body")
        return True, "the pinned key signed this checkpoint's signing body"
    except Refused as e:
        return False, str(e)


READERS = {"mmr_inclusion": registry_mmr_inclusion, "mmr_consistency": registry_mmr_consistency,
           "checkpoint_signature": registry_checkpoint_signature}


def main(argv):
    if len(argv) != 1:
        print(__doc__.strip().splitlines()[3].strip(), file=sys.stderr)
        return 2
    case = json.load(open(argv[0], encoding="utf-8"))
    if not isinstance(case, dict) or case.get("operation") not in READERS:
        print("this reader reads the operations %s" % ", ".join(READERS), file=sys.stderr)
        return 2
    ok, why = READERS[case["operation"]](case.get("input"))
    print("%s: %s" % ("accepted" if ok else "refused", why))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
