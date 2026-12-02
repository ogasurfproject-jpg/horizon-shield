#!/usr/bin/env python3
"""peer_head.py: a peer ledger's own signed head, held in the NENRIN ledger, and the check that reads it (2026-12-02).

Two ledgers that each keep a hash chain can hold each other to their history. Each takes the other's signed head at
intervals and keeps it in its own chain. If a peer later shows a different head for an entry it has already signed,
its own signature, kept in a chain it does not control and under a Bitcoin anchor it cannot move, shows the change.

invinoveritas (the verdict ledger at api.babyblueviper.com/ledger) signs each chain head as a Nostr event (kind 30078,
tag schema invinoveritas.ledger_chain_head.v1) with a BIP-340 key and posts it to public relays. It also signs the end
marker our /ledger/head serves. This tool is our side of that exchange:

  record       build a nenrin-peer-head-batch-v1 record from event files taken from relays (the bytes as served),
               and the body POST /ledger/append takes
  check-event  check one event file: its NIP-01 id, its BIP-340 signature against a pinned key, and the head fields
  check-entry  read one NENRIN ledger entry and check every head it holds (one GET, then offline)
  --selftest   BIP-340 vectors, the first head recorded (invinoveritas entry 281), and controls that have to fail

What a check that passes says, and no more: the key signed this head for this entry, and the ledger entry holding the
event existed by the time its Bitcoin anchor shows. It does not say the peer's entries are true, and it is not a score.

Standard library only. BIP-340 verification is written out below from the specification, so the check needs no
package; --selftest runs it against vectors from the BIP's test-vectors.csv.
"""

import argparse
import datetime
import hashlib
import json
import os
import sys
import urllib.request

RECORD_SCHEMA = "nenrin-peer-head-batch-v1"
LEDGER = "https://ledger.horizonshield.dev"
# A product User-Agent: the edge in front of the ledger refuses urllib's default (Python-urllib/<ver>).
UA = "nenrin-peer-head/1 (+https://github.com/ogasurfproject-jpg/horizon-shield/tree/main/tools/peer_head)"
HERE = os.path.dirname(os.path.abspath(__file__))
PEERS_FILE = os.path.join(HERE, "peers.json")
EVENT_KEYS = ("content", "created_at", "id", "kind", "pubkey", "sig", "tags")
HEAD_KEYS = ("chain", "entry", "event", "event_created_at", "event_id", "event_sha256", "head_hash", "head_schema",
             "peer", "prev_head_hash", "served_by", "signer", "taken_at")
HEAD_KEYS_EXTENDS = tuple(sorted(HEAD_KEYS + ("extends",)))
NOTE = ("Each head is a peer ledger's own signed chain head, kept as the relays in served_by returned it, byte for "
        "byte (event). To check: event_sha256 is the SHA-256 of the event bytes; event_id is the SHA-256 of the NIP-01 "
        "serialization [0,pubkey,created_at,kind,tags,content]; the BIP-340 signature over event_id verifies against "
        "signer (the peer's x-only public key); entry, head_hash, prev_head_hash and chain are the ones in the event's "
        "content. This entry's Bitcoin anchor bounds the time by which the peer had signed that head. It does not say "
        "the peer's entries are true. If the peer ever signs a different head for the same entry, the two signed "
        "events side by side show it.")
CHECK = ("python3 tools/peer_head/peer_head.py check-entry --entry <this entry's n> "
         "(github.com/ogasurfproject-jpg/horizon-shield, standard library only)")


class CheckError(Exception):
    pass


# ---------------------------------------------------------------- BIP-340 (verification only)
_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F
_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
_G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
      0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)


def _add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and a[1] != b[1]:
        return None
    if a == b:
        lam = 3 * a[0] * a[0] * pow(2 * a[1], _P - 2, _P) % _P
    else:
        lam = (b[1] - a[1]) * pow(b[0] - a[0], _P - 2, _P) % _P
    x = (lam * lam - a[0] - b[0]) % _P
    return (x, (lam * (a[0] - x) - a[1]) % _P)


def _mul(pt, k):
    r = None
    for i in range(256):
        if (k >> i) & 1:
            r = _add(r, pt)
        pt = _add(pt, pt)
    return r


def _tagged(tag, msg):
    t = hashlib.sha256(tag.encode()).digest()
    return hashlib.sha256(t + t + msg).digest()


def _lift_x(x):
    if x >= _P:
        return None
    c = (pow(x, 3, _P) + 7) % _P
    y = pow(c, (_P + 1) // 4, _P)
    if y * y % _P != c:
        return None
    return (x, y if y % 2 == 0 else _P - y)


def bip340_verify(msg, pubkey, sig):
    """BIP-340 Verify(pk, m, sig) for a 32-byte message, as the BIP writes it."""
    if len(msg) != 32 or len(pubkey) != 32 or len(sig) != 64:
        return False
    pt = _lift_x(int.from_bytes(pubkey, "big"))
    r = int.from_bytes(sig[:32], "big")
    s = int.from_bytes(sig[32:], "big")
    if pt is None or r >= _P or s >= _N:
        return False
    e = int.from_bytes(_tagged("BIP0340/challenge", sig[:32] + pubkey + msg), "big") % _N
    big_r = _add(_mul(_G, s), _mul(pt, _N - e))
    return big_r is not None and big_r[1] % 2 == 0 and big_r[0] == r


# ---------------------------------------------------------------- NIP-01
_BS = chr(92)
_NIP01_ESCAPE = {0x0A: _BS + "n", 0x22: _BS + '"', 0x5C: _BS + _BS, 0x0D: _BS + "r", 0x09: _BS + "t",
                 0x08: _BS + "b", 0x0C: _BS + "f"}


def _nip01_str(s):
    return '"' + "".join(_NIP01_ESCAPE.get(ord(c), c) for c in s) + '"'


def nip01_id(ev):
    """sha256 of [0,pubkey,created_at,kind,tags,content], UTF-8, no whitespace, NIP-01's seven escapes and no other."""
    tags = "[" + ",".join("[" + ",".join(_nip01_str(v) for v in t) + "]" for t in ev["tags"]) + "]"
    s = "[0," + _nip01_str(ev["pubkey"]) + "," + str(ev["created_at"]) + "," + str(ev["kind"]) + "," + tags + "," \
        + _nip01_str(ev["content"]) + "]"
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def _strict_pairs(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise CheckError("duplicate key in JSON: " + repr(k))
        out[k] = v
    return out


def _no_constant(name):
    raise CheckError("non-finite number in JSON: " + name)


def strict_loads(text):
    try:
        return json.loads(text, object_pairs_hook=_strict_pairs, parse_constant=_no_constant)
    except CheckError:
        raise
    except ValueError as e:
        raise CheckError("not JSON: " + str(e)[:120])


def _is_hex(s, n):
    return isinstance(s, str) and len(s) == n and all(c in "0123456789abcdef" for c in s)


def _is_uint(v):
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def parse_event(raw):
    """raw: the event's bytes as a relay served them. -> the event as a dict, or CheckError."""
    if not isinstance(raw, (bytes, bytearray)):
        raise CheckError("event bytes expected")
    try:
        text = bytes(raw).decode("utf-8")
    except UnicodeDecodeError:
        raise CheckError("event bytes are not UTF-8")
    ev = strict_loads(text)
    if not isinstance(ev, dict) or tuple(sorted(ev)) != EVENT_KEYS:
        raise CheckError("an event has exactly the keys " + ", ".join(EVENT_KEYS))
    if not (_is_hex(ev["id"], 64) and _is_hex(ev["pubkey"], 64) and _is_hex(ev["sig"], 128)):
        raise CheckError("id, pubkey and sig are lower-case hex of 64, 64 and 128 characters")
    if not (_is_uint(ev["created_at"]) and _is_uint(ev["kind"])):
        raise CheckError("created_at and kind are non-negative integers")
    if not isinstance(ev["content"], str):
        raise CheckError("content is a string")
    if not (isinstance(ev["tags"], list) and all(isinstance(t, list) and all(isinstance(v, str) for v in t)
                                                 for t in ev["tags"])):
        raise CheckError("tags are lists of strings")
    return ev


# ---------------------------------------------------------------- a peer's chain rule
# How a peer links each head to the one before, under the name peers.json pins it by. invinoveritas writes its rule on
# its /ledger page: head_hash = sha256(content_hash + '|' + prev_head_hash), lower-case hex.
CHAIN_RULES = {
    "sha256(content_hash|prev_head_hash)": lambda c, p: hashlib.sha256((c + "|" + p).encode("ascii")).hexdigest(),
}
EXTENDS_KEYS = ("content_hashes", "entry", "head_hash")


def chain_rule(name):
    if name not in CHAIN_RULES:
        raise CheckError("unknown chain rule " + repr(name))
    return CHAIN_RULES[name]


def fold(rule, head_hash, content_hashes):
    for c in content_hashes:
        head_hash = rule(c, head_hash)
    return head_hash


def check_extends(rule, ext, got):
    """ext = {entry, head_hash, content_hashes}: an earlier head of the same peer, and the content hash of every entry
    after it up to this one. Folding them with the peer's chain rule has to give this head's head_hash, so this head,
    which the peer signed, commits to a chain that runs through the earlier one."""
    if not isinstance(ext, dict) or tuple(sorted(ext)) != EXTENDS_KEYS:
        raise CheckError("extends has exactly the keys " + ", ".join(EXTENDS_KEYS))
    cs = ext["content_hashes"]
    if not (_is_uint(ext["entry"]) and ext["entry"] < got["entry"] and _is_hex(ext["head_hash"], 64)
            and isinstance(cs, list) and len(cs) == got["entry"] - ext["entry"] and all(_is_hex(c, 64) for c in cs)):
        raise CheckError("extends names an earlier entry, its head_hash, and one content hash for each entry since")
    if cs[-1] != got["content_hash"]:
        raise CheckError("the last content hash in extends is not this head's own")
    if fold(rule, ext["head_hash"], cs) != got["head_hash"]:
        raise CheckError("this head does not extend entry " + str(ext["entry"]) + " (" + ext["head_hash"][:8]
                         + ") by the peer's chain rule")


def check_event(raw, key, head_schema, rule_name=None):
    """-> the head the event signs ({entry, head_hash, prev_head_hash, chain}, plus the event's id and created_at, and
    content_hash when the peer's chain rule is given, which the head_hash then has to follow)."""
    ev = parse_event(raw)
    if ev["pubkey"] != key:
        raise CheckError("pubkey " + ev["pubkey"][:8] + " is not the pinned key " + key[:8])
    eid = nip01_id(ev)
    if eid != ev["id"]:
        raise CheckError("id does not recompute (NIP-01): served " + ev["id"][:8] + ", recomputed " + eid[:8])
    if not bip340_verify(bytes.fromhex(eid), bytes.fromhex(key), bytes.fromhex(ev["sig"])):
        raise CheckError("BIP-340 signature does not verify against " + key[:8])
    if ["schema", head_schema] not in ev["tags"]:
        raise CheckError("the event has no tag [schema, " + head_schema + "]")
    c = strict_loads(ev["content"])
    if not isinstance(c, dict) or c.get("schema") != head_schema:
        raise CheckError("content is not a " + head_schema + " object")
    if not (_is_uint(c.get("entry")) and _is_hex(c.get("head_hash"), 64) and _is_hex(c.get("prev_head_hash"), 64)
            and isinstance(c.get("chain"), str)):
        raise CheckError("content needs entry, head_hash, prev_head_hash and chain")
    out = {"entry": c["entry"], "head_hash": c["head_hash"], "prev_head_hash": c["prev_head_hash"],
           "chain": c["chain"], "event_id": eid, "event_created_at": ev["created_at"]}
    if rule_name is not None:
        rule = chain_rule(rule_name)
        if not _is_hex(c.get("content_hash"), 64):
            raise CheckError("the peer's chain rule needs content_hash in the head")
        if rule(c["content_hash"], c["prev_head_hash"]) != c["head_hash"]:
            raise CheckError("head_hash does not follow the peer's chain rule from content_hash and prev_head_hash")
        out["content_hash"] = c["content_hash"]
    return out


# ---------------------------------------------------------------- the record
def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def load_peers(path=PEERS_FILE):
    with open(path, "rb") as f:
        peers = strict_loads(f.read().decode("utf-8")).get("peers")
    if not isinstance(peers, dict) or not peers:
        raise CheckError("peers.json: no peers")
    for name, p in peers.items():
        if not (isinstance(p, dict) and _is_hex(p.get("signer"), 64) and isinstance(p.get("head_schema"), str)):
            raise CheckError("peers.json: " + name + " needs signer (64 hex) and head_schema")
    return peers


def _head_types_ok(h):
    return (isinstance(h["peer"], str) and _is_hex(h["signer"], 64) and isinstance(h["head_schema"], str)
            and isinstance(h["chain"], str) and _is_uint(h["entry"]) and _is_hex(h["head_hash"], 64)
            and _is_hex(h["prev_head_hash"], 64) and _is_hex(h["event_id"], 64) and _is_uint(h["event_created_at"])
            and _is_hex(h["event_sha256"], 64) and isinstance(h["event"], str) and isinstance(h["taken_at"], str)
            and isinstance(h["served_by"], list) and h["served_by"] and all(isinstance(u, str) for u in h["served_by"]))


def make_head(peer, pin, raw, served_by, taken_at, extends=None):
    got = check_event(raw, pin["signer"], pin["head_schema"], pin.get("chain_rule"))
    if pin.get("chain") and got["chain"] != pin["chain"]:
        raise CheckError("the event names chain " + got["chain"] + ", pinned " + pin["chain"])
    if not served_by or any(not (isinstance(u, str) and u.startswith("wss://")) for u in served_by):
        raise CheckError("served_by lists the relays (wss://) that returned these bytes")
    head = {"peer": peer, "signer": pin["signer"], "head_schema": pin["head_schema"], "chain": got["chain"],
            "entry": got["entry"], "head_hash": got["head_hash"], "prev_head_hash": got["prev_head_hash"],
            "event_id": got["event_id"], "event_created_at": got["event_created_at"],
            "event_sha256": hashlib.sha256(raw).hexdigest(), "event": bytes(raw).decode("utf-8"),
            "served_by": sorted(set(served_by)), "taken_at": taken_at}
    if extends is not None:
        if not pin.get("chain_rule"):
            raise CheckError("extends needs the peer's chain rule")
        check_extends(chain_rule(pin["chain_rule"]), extends, got)
        head["extends"] = extends
    return head


def make_record(date, heads):
    return {"schema": RECORD_SCHEMA, "date": date, "count": len(heads), "heads": heads, "note": NOTE, "check": CHECK}


def append_body(record):
    rc = canon(record)
    names = ", ".join(h["peer"] + " " + str(h["entry"]) for h in record["heads"])
    work = "NENRIN peer heads " + record["date"] + " (" + str(record["count"]) + "): " + names
    return {"claim_sha256": hashlib.sha256(rc.encode("utf-8")).hexdigest(), "record_canonical": rc, "work": work}


def check_record(record_canonical, claim_sha256=None, peers=None, expect_key=None, copies=None):
    """-> list of checked heads. CheckError on the first thing that does not hold."""
    if claim_sha256 is not None and hashlib.sha256(record_canonical.encode("utf-8")).hexdigest() != claim_sha256:
        raise CheckError("claim_sha256 is not the SHA-256 of record_canonical")
    rec = strict_loads(record_canonical)
    if not isinstance(rec, dict) or rec.get("schema") != RECORD_SCHEMA:
        raise CheckError("not a " + RECORD_SCHEMA + " record")
    if canon(rec) != record_canonical:
        raise CheckError("record_canonical is not in canonical form (sorted keys, no spaces, ASCII)")
    heads = rec.get("heads")
    if not isinstance(heads, list) or not heads or rec.get("count") != len(heads):
        raise CheckError("count is the number of heads, and there is at least one")
    out = []
    for i, h in enumerate(heads):
        where = "head " + str(i) + ": "
        if not isinstance(h, dict) or tuple(sorted(h)) not in (HEAD_KEYS, HEAD_KEYS_EXTENDS):
            raise CheckError(where + "a head has exactly the keys " + ", ".join(HEAD_KEYS) + ", and may have extends")
        if not _head_types_ok(h):
            raise CheckError(where + "a field has the wrong type or form")
        if peers is not None and h["peer"] in peers and peers[h["peer"]]["signer"] != h["signer"]:
            raise CheckError(where + "signer is not the one pinned for " + h["peer"] + " in peers.json")
        if expect_key is not None and h["signer"] != expect_key:
            raise CheckError(where + "signer " + h["signer"][:8] + " is not the expected " + expect_key[:8])
        raw = h["event"].encode("utf-8")
        if hashlib.sha256(raw).hexdigest() != h["event_sha256"]:
            raise CheckError(where + "event_sha256 is not the SHA-256 of the event bytes")
        rule_name = peers[h["peer"]].get("chain_rule") if peers is not None and h["peer"] in peers else None
        try:
            got = check_event(raw, h["signer"], h["head_schema"], rule_name)
            if "extends" in h:
                if rule_name is None:
                    raise CheckError("extends can be checked only with the peer's chain rule, pinned in peers.json")
                check_extends(chain_rule(rule_name), h["extends"], got)
        except CheckError as e:
            raise CheckError(where + str(e))
        for k in ("entry", "head_hash", "prev_head_hash", "chain", "event_id", "event_created_at"):
            if got[k] != h[k]:
                raise CheckError(where + k + " differs from the event")
        if copies is not None and h["event_id"] in copies and copies[h["event_id"]] != raw:
            raise CheckError(where + "the copy you took from a relay is not byte for byte the bytes held here")
        out.append(h)
    return out


# ---------------------------------------------------------------- commands
def _utc(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def cmd_check_entry(a):
    url = a.ledger.rstrip("/") + "/ledger/" + str(a.entry) + "?format=json"
    req = urllib.request.Request(url, headers={"accept": "application/json", "user-agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            entry = strict_loads(r.read().decode("utf-8"))
    except (OSError, UnicodeDecodeError) as e:
        raise CheckError("could not read " + url + ": " + str(e)[:160])
    if not isinstance(entry, dict) or not isinstance(entry.get("record_canonical"), str) \
            or not _is_hex(entry.get("claim_sha256"), 64):
        raise CheckError("entry " + str(a.entry) + " has no record_canonical and claim_sha256")
    copies = {}
    for path in a.event_file or []:
        with open(path, "rb") as f:
            raw = f.read()
        copies[parse_event(raw)["id"]] = raw
    heads = check_record(entry["record_canonical"], entry["claim_sha256"], load_peers(), a.expect_key, copies)
    print("NENRIN entry " + str(a.entry) + " (" + url + ")")
    print("  claim_sha256 " + entry["claim_sha256"] + " recomputes from record_canonical")
    for h in heads:
        print("  " + h["peer"] + " entry " + str(h["entry"]) + " head_hash " + h["head_hash"])
        print("    event " + h["event_id"] + " signed " + _utc(h["event_created_at"]) + ", BIP-340 OK against "
              + h["signer"])
        print("    event_sha256 " + h["event_sha256"] + " (" + str(len(h["event"].encode("utf-8"))) + " bytes, as "
              + ", ".join(h["served_by"]) + " served them at " + h["taken_at"] + ")")
        if h["event_id"] in copies:
            print("    your relay copy is byte for byte the same")
        if "extends" in h:
            x = h["extends"]
            print("    extends entry " + str(x["entry"]) + " (head_hash " + x["head_hash"] + "): "
                  + str(len(x["content_hashes"])) + " content hashes fold to this head_hash by the peer's chain rule")
    anchored = entry.get("ots_status") == "confirmed"
    if anchored:
        print("  anchored: Bitcoin block " + str(entry.get("bitcoin_block")) + " (" + str(entry.get("block_time"))
              + "); the heads above were signed by then")
    else:
        print("  not anchored yet (ots_status " + str(entry.get("ots_status")) + "); the signatures hold already, the "
              "time bound comes with the anchor")
    print("PEER HEAD OK")
    return 0


def cmd_check_event(a):
    with open(a.file, "rb") as f:
        raw = f.read()
    got = check_event(raw, a.key, a.head_schema)
    print("event " + got["event_id"] + " signed " + _utc(got["event_created_at"]) + ", BIP-340 OK against " + a.key)
    print("  entry " + str(got["entry"]) + " head_hash " + got["head_hash"] + " prev " + got["prev_head_hash"])
    print("  event_sha256 " + hashlib.sha256(raw).hexdigest() + " (" + str(len(raw)) + " bytes)")
    print("EVENT OK")
    return 0


def cmd_record(a):
    peers = load_peers()
    if a.peer not in peers:
        raise CheckError("peer " + a.peer + " is not pinned in peers.json")
    heads = []
    for path in a.event_file:
        with open(path, "rb") as f:
            heads.append(make_head(a.peer, peers[a.peer], f.read(), a.served_by, a.taken_at))
    body = append_body(make_record(a.date, heads))
    check_record(body["record_canonical"], body["claim_sha256"], peers)
    data = json.dumps(body, ensure_ascii=True, indent=1) + "\n"
    with open(a.out, "w", encoding="ascii", newline="\n") as f:
        f.write(data)
    print("wrote " + a.out + " sha256 " + hashlib.sha256(data.encode("ascii")).hexdigest())
    print("claim_sha256 " + body["claim_sha256"] + " work " + body["work"])
    return 0


# ---------------------------------------------------------------- self test
BIP340_VECTORS = [
    # index, public key, message, signature, result (BIP-340 test-vectors.csv)
    (0, "F9308A019258C31049344F85F89D5229B531C845836F99B08601F113BCE036F9",
     "0000000000000000000000000000000000000000000000000000000000000000",
     "E907831F80848D1069A5371B402410364BDF1C5F8307B0084C55F1CE2DCA8215"
     "25F66A4A85EA8B71E482A74F382D2CE5EBEEE8FDB2172F477DF4900D310536C0", True),
    (1, "DFF1D77F2A671C5F36183726DB2341BE58FEAE1DA2DECED843240F7B502BA659",
     "243F6A8885A308D313198A2E03707344A4093822299F31D0082EFA98EC4E6C89",
     "6896BD60EEAE296DB48A229FF71DFE071BDE413E6D43F917DC8DCF8C78DE3341"
     "8906D11AC976ABCCB20B091292BFF4EA897EFCB639EA871CFA95F6DE339E4B0A", True),
]


def _test_sign(msg, sk):
    """BIP-340 signing (aux 32 zero bytes), for the self tests only: their secret keys are small made-up numbers."""
    pt = _mul(_G, sk)
    d = sk if pt[1] % 2 == 0 else _N - sk
    t = (d ^ int.from_bytes(_tagged("BIP0340/aux", bytes(32)), "big")).to_bytes(32, "big")
    k0 = int.from_bytes(_tagged("BIP0340/nonce", t + pt[0].to_bytes(32, "big") + msg), "big") % _N
    big_r = _mul(_G, k0)
    k = k0 if big_r[1] % 2 == 0 else _N - k0
    e = int.from_bytes(_tagged("BIP0340/challenge", big_r[0].to_bytes(32, "big") + pt[0].to_bytes(32, "big")
                               + msg), "big") % _N
    return big_r[0].to_bytes(32, "big") + ((k + e * d) % _N).to_bytes(32, "big")


def _test_key(sk=3):
    return _mul(_G, sk)[0].to_bytes(32, "big").hex()


def _test_event(content, tags, sk=3, created_at=1795943967, kind=30078):
    """An event signed with a made-up test key, serialized as relays commonly do (sorted keys, no spaces)."""
    ev = {"content": json.dumps(content, separators=(",", ":"), ensure_ascii=False), "created_at": created_at,
          "kind": kind, "pubkey": _test_key(sk), "tags": tags}
    ev["id"] = nip01_id(ev)
    ev["sig"] = _test_sign(bytes.fromhex(ev["id"]), sk).hex()
    return json.dumps(ev, sort_keys=True, separators=(",", ":")).encode("utf-8")


def selftest():
    fails = []
    count = [0]

    def ok(name, cond):
        count[0] += 1
        if not cond:
            fails.append(name)

    def raises(name, fn):
        count[0] += 1
        try:
            fn()
        except CheckError:
            return
        fails.append(name + " (did not fail)")

    try:
        _selftest_body(ok, raises)
    except Exception as e:  # a check that should have passed raised instead
        fails.append("stopped on " + type(e).__name__ + ": " + str(e)[:160])
    n = count[0]
    if fails:
        for f in fails:
            print("FAIL " + f)
        print(str(len(fails)) + " of " + str(n) + " checks failed")
        return 1
    print("selftest: " + str(n) + " checks, ALL PASS")
    return 0


def _selftest_body(ok, raises):
    bs = chr(92)
    s = 'a"b' + bs + "c" + chr(10) + chr(13) + chr(9) + chr(8) + chr(12) + chr(0xE9) + chr(1) + chr(0x2028) + "/"
    want = ('"a' + bs + '"b' + bs + bs + "c" + bs + "n" + bs + "r" + bs + "t" + bs + "b" + bs + "f" + chr(0xE9)
            + chr(1) + chr(0x2028) + '/"')
    ok("NIP-01 escapes those seven characters and no others", _nip01_str(s) == want)

    for i, pk, m, sig, want in BIP340_VECTORS:
        ok("bip340 vector " + str(i), bip340_verify(bytes.fromhex(m), bytes.fromhex(pk), bytes.fromhex(sig)) is want)
        bad = bytearray(bytes.fromhex(sig))
        bad[63] ^= 1
        ok("bip340 vector " + str(i) + " with one bit of s flipped", not bip340_verify(bytes.fromhex(m),
                                                                                      bytes.fromhex(pk), bytes(bad)))
        ok("bip340 vector " + str(i) + " on another message",
           not bip340_verify(bytes(31) + b"\x01", bytes.fromhex(pk), bytes.fromhex(sig)))
    pk0, m0, sig0 = (bytes.fromhex(BIP340_VECTORS[0][j]) for j in (1, 2, 3))
    ok("bip340 another key", not bip340_verify(m0, bytes.fromhex(BIP340_VECTORS[1][1]), sig0))
    ok("bip340 s = n", not bip340_verify(m0, pk0, sig0[:32] + _N.to_bytes(32, "big")))
    ok("bip340 r = p", not bip340_verify(m0, pk0, _P.to_bytes(32, "big") + sig0[32:]))
    ok("bip340 key = p", not bip340_verify(m0, _P.to_bytes(32, "big"), sig0))
    off = next(x for x in range(1, 100) if _lift_x(x) is None)
    ok("bip340 key off the curve", not bip340_verify(m0, off.to_bytes(32, "big"), sig0))

    with open(os.path.join(HERE, "fixtures", "invinoveritas_281.json"), "rb") as f:
        fx = strict_loads(f.read().decode("utf-8"))
    raw = fx["event"].encode("utf-8")
    ok("fixture sha256", hashlib.sha256(raw).hexdigest() == fx["event_sha256"])
    peers = load_peers()
    pin = peers["invinoveritas"]
    got = check_event(raw, pin["signer"], pin["head_schema"])
    ok("281 entry", got["entry"] == 281)
    ok("281 head_hash", got["head_hash"] == "1659a3bdc027ac296c86d3aeed638371fe9c5de5639a49552aa1f626a7e7ad8c")
    ok("281 prev", got["prev_head_hash"] == "0427440107732f589e4bbceae42ae2a41456cca3e52b34b71f409902296d668e")
    ok("281 id", got["event_id"] == "7206f1679cc35f8f9373cd9d8edd54d0baceeb004c08d68639ad2ca4600dbd9d")

    head = make_head("invinoveritas", pin, raw, fx["served_by"], fx["taken_at"])
    body = append_body(make_record("2026-12-02", [head]))
    ok("record checks", len(check_record(body["record_canonical"], body["claim_sha256"], peers,
                                         pin["signer"])) == 1)
    ok("record with the relay copy", len(check_record(body["record_canonical"], None, peers, None,
                                                      {head["event_id"]: raw})) == 1)
    ok("work", body["work"] == "NENRIN peer heads 2026-12-02 (1): invinoveritas 281")

    # controls: each one changes one thing, and the check has to say no
    text = raw.decode("utf-8")
    raises("content changed by one character", lambda: check_event(text.replace("281", "282", 1).encode(),
                                                                    pin["signer"], pin["head_schema"]))
    raises("another pinned key", lambda: check_event(raw, BIP340_VECTORS[1][1].lower(), pin["head_schema"]))
    sig_at = text.index('"sig":"') + 7
    flip = text[:sig_at] + ("0" if text[sig_at] != "0" else "1") + text[sig_at + 1:]
    raises("signature changed", lambda: check_event(flip.encode(), pin["signer"], pin["head_schema"]))
    raises("another head schema", lambda: check_event(raw, pin["signer"], "invinoveritas.ledger_heartbeat.v1"))
    raises("duplicate key", lambda: check_event(("{" + '"kind":30078,' + text[1:]).encode(), pin["signer"],
                                                pin["head_schema"]))
    raises("not UTF-8", lambda: check_event(raw + b"\xff", pin["signer"], pin["head_schema"]))
    raises("extra field", lambda: check_event(("{" + '"x":1,' + text[1:]).encode(), pin["signer"],
                                              pin["head_schema"]))

    def mutated(fn):
        rec = json.loads(body["record_canonical"])
        fn(rec)
        return canon(rec)

    raises("claim_sha256 of other bytes", lambda: check_record(body["record_canonical"], "0" * 64, peers))
    raises("not canonical", lambda: check_record(json.dumps(json.loads(body["record_canonical"])), None, peers))
    raises("count", lambda: check_record(mutated(lambda r: r.update(count=2)), None, peers))
    raises("head_hash in the record differs", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(head_hash="0" * 64)), None, peers))
    raises("entry in the record differs", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(entry=282)), None, peers))
    raises("event_sha256 differs", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(event_sha256="0" * 64)), None, peers))
    raises("event bytes changed", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(event=r["heads"][0]["event"].replace(":30078", ": 30078"))), None,
        peers))
    raises("key not the pinned one", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(signer=BIP340_VECTORS[1][1].lower())), None, peers))
    raises("expected key", lambda: check_record(body["record_canonical"], None, peers, "0" * 64))
    raises("a relay copy that differs", lambda: check_record(body["record_canonical"], None, peers, None,
                                                             {head["event_id"]: raw.replace(b",", b", ", 1)}))
    raises("another schema", lambda: check_record(mutated(lambda r: r.update(schema="nenrin-peer-head-v0")), None,
                                                  peers))
    raises("a head field missing", lambda: check_record(mutated(lambda r: r["heads"][0].pop("taken_at")), None,
                                                        peers))
    raises("served_by not relays", lambda: make_head("invinoveritas", pin, raw, ["https://x"], fx["taken_at"]))

    raises("a head field of the wrong type", lambda: check_record(
        mutated(lambda r: r["heads"][0].update(served_by="wss://nos.lol")), None, peers))

    # Events made here with a test key (secret key 3, BIP-340 vector 0), so that each control below can be refused by
    # one rule alone: the signature on them is good, only the rule under test is broken.
    test_sign = _test_sign

    ok("test signer reproduces BIP-340 vector 0", test_sign(m0, 3) == sig0)

    def sign_with_nonce(msg, sk, k):  # BIP-340 signing without making R's y even, to build a signature with odd R
        pt = _mul(_G, sk)
        d = sk if pt[1] % 2 == 0 else _N - sk
        big_r = _mul(_G, k)
        e = int.from_bytes(_tagged("BIP0340/challenge", big_r[0].to_bytes(32, "big") + pt[0].to_bytes(32, "big")
                                   + msg), "big") % _N
        return big_r, big_r[0].to_bytes(32, "big") + ((k + e * d) % _N).to_bytes(32, "big")

    k_even = next(k for k in range(1, 50) if _mul(_G, k)[1] % 2 == 0)
    k_odd = next(k for k in range(1, 50) if _mul(_G, k)[1] % 2 == 1)
    ok("a signature whose R has even y verifies", bip340_verify(m0, pk0, sign_with_nonce(m0, 3, k_even)[1]))
    ok("a signature whose R has odd y does not", not bip340_verify(m0, pk0, sign_with_nonce(m0, 3, k_odd)[1]))
    k3 = BIP340_VECTORS[0][1].lower()
    head_content = json.loads(json.loads(text)["content"])

    def forge(content, tags, pubkey_field=k3):
        ev = {"content": json.dumps(content, separators=(",", ":"), ensure_ascii=False), "created_at": 1795943967,
              "kind": 30078,
              "pubkey": pubkey_field, "tags": tags}
        ev["id"] = nip01_id(ev)
        ev["sig"] = test_sign(bytes.fromhex(ev["id"]), 3).hex()
        return json.dumps(ev, sort_keys=True, separators=(",", ":")).encode("utf-8")

    good_tags = [["schema", pin["head_schema"]]]
    ok("a test-key event checks against the test key", check_event(forge(head_content, good_tags), k3,
                                                                   pin["head_schema"])["entry"] == 281)
    raises("no [schema, ...] tag", lambda: check_event(forge(head_content, [["t", "proof"]]), k3, pin["head_schema"]))
    raises("pubkey field is not the signing key", lambda: check_event(
        forge(head_content, good_tags, BIP340_VECTORS[1][1].lower()), k3, pin["head_schema"]))
    raises("tag says head, content says another schema", lambda: check_event(
        forge(dict(head_content, schema="invinoveritas.ledger_heartbeat.v1"), good_tags), k3, pin["head_schema"]))
    ev_ok = json.loads(forge(head_content, good_tags).decode("utf-8"))
    raises("id field is not the id the event recomputes to", lambda: check_event(json.dumps(
        dict(ev_ok, id="f" * 64), sort_keys=True, separators=(",", ":")).encode("utf-8"), k3, pin["head_schema"]))
    ev_y = json.loads(forge(dict(head_content, chain=head_content["chain"] + chr(0xFF)), good_tags).decode("utf-8"))
    ok("an event with U+00FF in its content checks as UTF-8", check_event(json.dumps(
        ev_y, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8"), k3,
        pin["head_schema"])["entry"] == 281)
    raises("the same event in Latin-1 bytes", lambda: check_event(json.dumps(
        ev_y, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("latin-1"), k3, pin["head_schema"]))
    other = dict(head_content, head_hash="0" * 64)
    fake = make_head("invinoveritas", {"signer": k3, "head_schema": pin["head_schema"]}, forge(other, good_tags),
                     fx["served_by"], fx["taken_at"])
    fake_body = append_body(make_record("2026-12-02", [fake]))
    ok("a test-key record checks when nothing is pinned", len(check_record(fake_body["record_canonical"])) == 1)
    raises("another key speaking as a pinned peer", lambda: check_record(fake_body["record_canonical"], None, peers))

    # the peer's chain rule, and a head that extends an earlier one
    rule_name = pin["chain_rule"]
    rule = chain_rule(rule_name)
    ok("281 follows the peer's chain rule", check_event(raw, pin["signer"], pin["head_schema"], rule_name)[
        "content_hash"] == head_content["content_hash"])
    raises("a head that does not follow the chain rule", lambda: check_event(
        forge(other, good_tags), k3, pin["head_schema"], rule_name))
    raises("an unknown chain rule", lambda: check_event(raw, pin["signer"], pin["head_schema"], "sha1(x)"))
    raises("the chain rule needs content_hash", lambda: check_event(forge(
        {k: v for k, v in head_content.items() if k != "content_hash"}, good_tags), k3, pin["head_schema"], rule_name))
    ext1 = {"entry": 280, "head_hash": head_content["prev_head_hash"], "content_hashes": [head_content["content_hash"]]}
    b_ext = append_body(make_record("2026-12-02", [make_head("invinoveritas", pin, raw, fx["served_by"],
                                                             fx["taken_at"], ext1)]))
    ok("281 extends 280 by one content hash", len(check_record(b_ext["record_canonical"], None, peers)) == 1)
    raises("extends is not checked without the chain rule", lambda: check_record(b_ext["record_canonical"]))

    def head_ext(ext, p=pin, name="invinoveritas", event=raw):
        return make_head(name, p, event, fx["served_by"], fx["taken_at"], ext)

    raises("extends from another head at 280", lambda: head_ext(dict(ext1, head_hash="0" * 64)))
    raises("extends with a count that does not match", lambda: head_ext(dict(ext1, entry=279)))
    raises("extends from an entry that is not earlier", lambda: head_ext(dict(ext1, entry=281, content_hashes=[])))
    raises("extends whose last content hash is not the head's", lambda: head_ext(dict(ext1, content_hashes=["0" * 64])))
    tpin = {"signer": k3, "head_schema": pin["head_schema"], "chain_rule": rule_name}
    cs = [hashlib.sha256(("c" + str(i)).encode()).hexdigest() for i in (11, 12, 13)]
    hh = ["9" * 64]
    for c in cs:
        hh.append(rule(c, hh[-1]))
    e13 = forge({"chain": "test", "content_hash": cs[2], "entry": 13, "head_hash": hh[3], "prev_head_hash": hh[2],
                 "schema": pin["head_schema"]}, good_tags)
    h13 = head_ext({"entry": 10, "head_hash": hh[0], "content_hashes": cs}, tpin, "testpeer", e13)
    ok("13 extends 10 by three content hashes", len(check_record(append_body(make_record("2026-12-02", [h13]))[
        "record_canonical"], None, {"testpeer": tpin})) == 1)
    raises("13 does not extend another head at 10", lambda: head_ext(
        {"entry": 10, "head_hash": "8" * 64, "content_hashes": cs}, tpin, "testpeer", e13))
    raises("13 with the content hash of 12 changed", lambda: head_ext(
        {"entry": 10, "head_hash": hh[0], "content_hashes": [cs[0], "7" * 64, cs[2]]}, tpin, "testpeer", e13))


def main(argv):
    ap = argparse.ArgumentParser(description="A peer ledger's signed head in the NENRIN ledger, and its check.")
    ap.add_argument("--selftest", action="store_true")
    sub = ap.add_subparsers(dest="cmd")
    ce = sub.add_parser("check-entry", help="check every head a NENRIN ledger entry holds")
    ce.add_argument("--entry", type=int, required=True)
    ce.add_argument("--ledger", default=LEDGER)
    ce.add_argument("--expect-key", help="the peer key you expect (64 hex), for instance your own")
    ce.add_argument("--event-file", action="append", help="an event you took from a relay yourself, to compare bytes")
    cv = sub.add_parser("check-event", help="check one event file against a key")
    cv.add_argument("file")
    cv.add_argument("--key", required=True)
    cv.add_argument("--head-schema", default="invinoveritas.ledger_chain_head.v1")
    rc = sub.add_parser("record", help="build the record and the POST /ledger/append body")
    rc.add_argument("--peer", required=True)
    rc.add_argument("--date", required=True)
    rc.add_argument("--taken-at", required=True)
    rc.add_argument("--served-by", action="append", required=True)
    rc.add_argument("--out", required=True)
    rc.add_argument("event_file", nargs="+")
    a = ap.parse_args(argv)
    try:
        if a.selftest:
            return selftest()
        if a.cmd == "check-entry":
            return cmd_check_entry(a)
        if a.cmd == "check-event":
            return cmd_check_event(a)
        if a.cmd == "record":
            return cmd_record(a)
    except CheckError as e:
        print("NOT OK: " + str(e))
        return 1
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
