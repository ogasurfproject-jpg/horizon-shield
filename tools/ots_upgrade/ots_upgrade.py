#!/usr/bin/env python3
"""ots-upgrade: the pending OpenTimestamps proofs of files kept in this repository, upgraded once Bitcoin has confirmed them.

Some files here carry a detached proof next to them (<file>.ots): a Yakumo store's verification record, the early
claims at the root, the commitment of a musubi settle-core blind run. `ots stamp` writes a proof that holds only the
calendars' promises (pending attestations). Once a calendar's commitment is mined, `ots upgrade` fetches the path from
the file's digest to a Bitcoin block header. Until 2026-12-03 no job upgraded these files after their day, so a reader
who ran `ots verify` on them got "pending". .github/workflows/ots-upgrade.yml runs this once a day:

  select    lists the proofs under PATHS that stamp the current bytes of their file and hold no Bitcoin attestation
            yet, and keeps each one's bytes aside before `ots upgrade` (opentimestamps-client) runs on it.
  check     looks at each selected proof after `ots upgrade`. Unchanged bytes are still pending and stay as they were.
            Changed bytes are kept only when the proof still stamps the same digest, that digest is the sha256 of the
            current bytes of its file, and its lowest Bitcoin attestation reaches the merkle root of the block header
            at that height as served by both mempool.space and blockstream.info (the two name the same block, serve
            the same header, the header hashes to that block and meets its own bits). Any other change is put back.
            One line per kept proof goes to the history file.
  verify    for a reader: each named proof against the current bytes of its file and the header served by both
            explorers (exit 0 when every one is anchored).
  selftest  made up proofs and explorers, no network.

A proof that already holds a Bitcoin attestation is never selected again, so a kept proof does not change after the
day of its upgrade. Proofs elsewhere are left to their own jobs or kept pending on purpose: the copy of the ledger
under survive-v0/kept (the survive drill copies the ledger as served), the issuer key observations (issuer-keys.yml
upgrades its own), test vectors and fixtures.

Standard library only. Exit codes: 0 done (also when a proof stays pending, or an explorer did not answer and the
proof was put back to be tried the next day), 2 usage or an unreadable list, 3 at least one upgraded proof failed its
check and was put back (every other proof was handled).

2026-12-22. An explorer that answered HTTP 429 (too many requests) or 5xx (busy, down) was a "fail": exit 3 and a red
run for an explorer being busy, while a timeout was already "not_yet". 429 and 5xx are now "not_yet" too: the proof is
put back and tried the next day. An explorer that answers 200 with another block or another header, or 404, is still a
failure. Days running on which a proof was put back because an explorer did not answer are counted (streak): a
::warning:: at once, red from RED_AT days running. The count goes from run to run in a small artifact.

  python3 -I -B tools/ots_upgrade/ots_upgrade.py select --list LIST --keep DIR
  python3 -I -B tools/ots_upgrade/ots_upgrade.py check --list LIST --keep DIR --history ots-upgrade/history.jsonl [--counts FILE]
  python3 -I -B tools/ots_upgrade/ots_upgrade.py streak --prev PREV.json --out NEXT.json [--counts FILE]
  python3 -I -B tools/ots_upgrade/ots_upgrade.py verify yakumo/no002/verification-record.json.ots
  python3 -I -B tools/ots_upgrade/ots_upgrade.py selftest
"""
import datetime
import fnmatch
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

PATHS = (
    "yakumo/*/verification-record.json.ots",
    "claim_*.txt.ots",
    "workers/hs-ledger/nenrin/musubi-v0/settle-core-blind-*/COMMITMENT.txt.ots",
)
NEVER = ("/fixtures/", "/vectors/", "/test/", "/tests/", "survive-v0/kept/", "issuer-keys-v0/", "witness-keys-v0/")
EXPLORERS = (("mempool.space", "https://mempool.space/api"), ("blockstream.info", "https://blockstream.info/api"))
UA = "hs-ots-upgrade/1 (+https://github.com/ogasurfproject-jpg/horizon-shield/tree/main/tools/ots_upgrade)"
SCHEMA = "ots-upgrade-v1"
H64 = re.compile(r"[0-9a-f]{64}")
H160 = re.compile(r"[0-9a-f]{160}")


class Bad(ValueError):
    pass


# ---- OpenTimestamps reader, the code of musubi-v0/anchor_compose.py read_ots (as copied into tools/outward) ----
OTS_MAGIC = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94"
TAG_BITCOIN = bytes.fromhex("0588960d73d71901")
TAG_PENDING = bytes.fromhex("83dfe30d2ef90c8e")
UNARY = {0x08: "sha256", 0xf3: "hexlify", 0x02: "sha1", 0x03: "ripemd160", 0xf2: "reverse", 0x67: "keccak256"}
BINARY = {0xf0: "append", 0xf1: "prepend"}
OTS_DEPTH = 256


class _R:
    def __init__(self, b):
        self.b, self.i = b, 0

    def byte(self):
        if self.i >= len(self.b):
            raise Bad("ots: file ends inside the proof")
        self.i += 1
        return self.b[self.i - 1]

    def take(self, n):
        if self.i + n > len(self.b):
            raise Bad("ots: file ends inside the proof")
        self.i += n
        return self.b[self.i - n:self.i]

    def varuint(self):
        v, shift = 0, 0
        while True:
            c = self.byte()
            v |= (c & 0x7f) << shift
            if not c & 0x80:
                return v
            shift += 7
            if shift > 63:
                raise Bad("ots: varuint too long")

    def varbytes(self, maxlen):
        n = self.varuint()
        if n > maxlen:
            raise Bad("ots: operand of %d bytes over the %d byte limit" % (n, maxlen))
        return self.take(n)


def _ots_apply(name, arg, msg):
    if name == "sha256":
        return hashlib.sha256(msg).digest()
    if name == "hexlify":
        return msg.hex().encode("ascii")
    if name == "append":
        return msg + arg
    if name == "prepend":
        return arg + msg
    if name == "sha1":
        return hashlib.sha1(msg).digest()
    if name == "reverse":
        return msg[::-1]
    if name == "ripemd160":
        try:
            return hashlib.new("ripemd160", msg).digest()
        except ValueError:
            return None
    return None


def _ots_node(r, msg, out, depth):
    if depth > OTS_DEPTH:
        raise Bad("ots: proof deeper than %d" % OTS_DEPTH)

    def one(tag):
        if tag == 0x00:
            atag = r.take(8)
            payload = r.varbytes(8192)
            item = {"msg": msg}
            if atag == TAG_BITCOIN:
                pr = _R(payload)
                item.update(kind="bitcoin", height=pr.varuint())
                if pr.i != len(payload):
                    raise Bad("ots: bitcoin attestation payload has trailing bytes")
            elif atag == TAG_PENDING:
                pr = _R(payload)
                item.update(kind="pending", uri=pr.varbytes(1000).decode("ascii", "replace"))
            else:
                item.update(kind="other")
            out.append(item)
            return
        if tag in UNARY:
            name, arg = UNARY[tag], None
        elif tag in BINARY:
            name, arg = BINARY[tag], r.varbytes(4096)
        else:
            raise Bad("ots: unknown operation tag 0x%02x" % tag)
        nxt = _ots_apply(name, arg, msg) if msg is not None else None
        if nxt is not None and len(nxt) > 4096:
            raise Bad("ots: intermediate result over 4096 bytes")
        _ots_node(r, nxt, out, depth + 1)
    tag = r.byte()
    while tag == 0xff:
        one(r.byte())
        tag = r.byte()
    one(tag)


def read_ots(data):
    """a detached .ots -> (file digest, attestations [{kind, height|uri, msg}])"""
    r = _R(data)
    if r.take(len(OTS_MAGIC)) != OTS_MAGIC:
        raise Bad("ots: missing the OpenTimestamps header magic")
    if r.varuint() != 1:
        raise Bad("ots: unsupported major version")
    if r.byte() != 0x08:
        raise Bad("ots: only sha256 file digests are read")
    digest = r.take(32)
    out = []
    _ots_node(r, digest, out, 0)
    if r.i != len(data):
        raise Bad("ots: %d bytes after the proof" % (len(data) - r.i))
    return digest, out


def bitcoin_atts(atts):
    return [a for a in atts if a.get("kind") == "bitcoin" and a.get("msg") is not None and len(a["msg"]) == 32]


# ---- the Bitcoin header at the attested height, from two explorers (as tools/outward/outward_witness.py) ----
def _sha256d(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def bits_target(bits):
    exp, mant = bits >> 24, bits & 0x007FFFFF
    if bits & 0x00800000 or mant == 0 or exp > 32:
        return None
    return mant << (8 * (exp - 3)) if exp >= 3 else mant >> (8 * (3 - exp))


def _busy(status):
    """HTTP 429 or 5xx: the explorer is busy or down, not wrong (2026-12-22)"""
    return status == 429 or (isinstance(status, int) and 500 <= status <= 599)


def bitcoin_header(height, merkle_internal, get, explorers=EXPLORERS):
    """-> (state, why, {block_height, block_hash}). state ok, fail, or not_yet (an explorer did not answer, or answered
    429 or 5xx)."""
    hashes, headers = [], []
    for name, base in explorers:
        s, b = get(base + "/block-height/%d" % height)
        if s is None:
            return "not_yet", "%s did not answer for height %d" % (name, height), None
        if _busy(s):
            return "not_yet", "%s answered http %s for height %d" % (name, s, height), None
        if s != 200:
            return "fail", "%s answered http %s for height %d" % (name, s, height), None
        t = b.decode("latin-1").strip()
        if not H64.fullmatch(t):
            return "fail", name + " did not answer a block hash", None
        s, b = get(base + "/block/" + t + "/header")
        if s is None:
            return "not_yet", "%s did not answer the header of %s" % (name, t), None
        if _busy(s):
            return "not_yet", "%s answered http %s for the header of %s" % (name, s, t), None
        x = b.decode("latin-1").strip() if s == 200 else ""
        if not H160.fullmatch(x):
            return "fail", name + " did not serve an 80 byte header", None
        hashes.append(t)
        headers.append(x)
    if hashes[0] != hashes[1]:
        return "fail", "the explorers name different blocks at height %d" % height, None
    if headers[0] != headers[1]:
        return "fail", "the explorers serve different headers", None
    hb = bytes.fromhex(headers[0])
    bh = _sha256d(hb)[::-1].hex()
    if bh != hashes[0]:
        return "fail", "the header does not hash to the named block", None
    target = bits_target(int.from_bytes(hb[72:76], "little"))
    if target is None or int(bh, 16) > target:
        return "fail", "the header hash does not meet its own bits", None
    if hb[36:68] != merkle_internal:
        return "fail", "the header's merkle root is not the one the proof reaches", None
    return "ok", "", {"block_height": height, "block_hash": bh}


# 2026-12-03. The first run sat in the check step until the job's 20 minutes ran out, with no line in the log (the
# output went to a file that is written at the end). Now every request asks for any type, waits at most 20 seconds and
# is tried twice; the whole check has a deadline after which the proofs not yet checked are put back for the next day;
# and every line is printed as it happens.
HTTP_TIMEOUT = 20
CHECK_DEADLINE = 480


def http_get(url, tries=2, wait=3):
    """(status, body) or (None, None) when the host did not answer after the tries"""
    for i in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        try:
            with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
                return resp.status, resp.read(1 << 16)
        except urllib.error.HTTPError as e:
            return e.code, b""
        except (urllib.error.URLError, OSError):
            if i + 1 < tries:
                time.sleep(wait)
    return None, None


# ---- which proofs ----
def in_paths(path):
    if any(n in "/" + path for n in NEVER):
        return False
    parts = path.split("/")
    for pat in PATHS:
        pp = pat.split("/")
        if len(pp) == len(parts) and all(fnmatch.fnmatchcase(a, b) for a, b in zip(parts, pp)):
            return True
    return False


def tracked_ots(root):
    out = subprocess.run(["git", "-C", root, "ls-files", "-z", "--", "*.ots"], capture_output=True, check=True).stdout
    return sorted(p for p in out.decode("utf-8").split("\0") if p)


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for blk in iter(lambda: fh.read(1 << 20), b""):
            h.update(blk)
    return h.hexdigest()


def judge(root, path):
    """-> (state, note) for one tracked proof: selected, already, stale, no_file, unreadable"""
    full = os.path.join(root, path)
    target = full[:-len(".ots")]
    try:
        with open(full, "rb") as fh:
            digest, atts = read_ots(fh.read())
    except (OSError, Bad) as e:
        return "unreadable", str(e)
    if not os.path.isfile(target) or os.path.islink(target):
        return "no_file", "the stamped file is not here"
    if sha256_file(target) != digest.hex():
        return "stale", "the proof stamps %s, the file is %s" % (digest.hex()[:16], sha256_file(target)[:16])
    if bitcoin_atts(atts):
        return "already", "holds a Bitcoin attestation (height %d)" % min(a["height"] for a in bitcoin_atts(atts))
    return "selected", "pending at %d calendar(s)" % sum(1 for a in atts if a.get("kind") == "pending")


def keep_path(keep, path):
    return os.path.join(keep, path.replace("/", "%2F"))


def cmd_select(root, list_file, keep, paths=None):
    paths = tracked_ots(root) if paths is None else paths
    sel, rows = [], []
    for p in paths:
        if not in_paths(p):
            continue
        state, note = judge(root, p)
        rows.append((p, state, note))
        if state == "selected":
            sel.append(p)
    os.makedirs(keep, mode=0o700, exist_ok=True)
    for p in sel:
        with open(os.path.join(root, p), "rb") as fh:
            b = fh.read()
        with open(keep_path(keep, p), "xb") as fh:
            fh.write(b)
    with open(list_file, "w", encoding="utf-8") as fh:
        fh.write("".join(p + "\n" for p in sel))
    for p, state, note in rows:
        print("%-10s %s  (%s)" % (state, p, note))
    print("OTS_UPGRADE_SELECT %d of %d proofs under the paths" % (len(sel), len(rows)))
    return sel, rows


def read_list(list_file):
    with open(list_file, encoding="utf-8") as fh:
        paths = [l.rstrip("\n") for l in fh if l.strip()]
    for p in paths:
        if not in_paths(p) or p.startswith("/") or ".." in p.split("/"):
            raise Bad("the list names a path outside the paths: %r" % p)
    return paths


def cmd_check(root, list_file, keep, history, get=http_get, day=None, explorers=EXPLORERS, deadline=None, counts_out=None):
    day = day or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    paths = read_list(list_file)
    t0 = time.monotonic()
    deadline = CHECK_DEADLINE if deadline is None else deadline
    counts = {"kept": 0, "pending": 0, "put_back": 0, "failed": 0}
    no_answer = 0   # proofs put back because an explorer did not answer (counted for the streak, 2026-12-22)
    lines = []
    for p in paths:
        full = os.path.join(root, p)
        with open(keep_path(keep, p), "rb") as fh:
            before = fh.read()
        try:
            with open(full, "rb") as fh:
                after = fh.read()
        except OSError as e:
            after = None
            why = "the proof cannot be read after the upgrade (%s)" % type(e).__name__
        if after == before:
            counts["pending"] += 1
            print("pending    %s  (no Bitcoin attestation from the calendars yet)" % p, flush=True)
            continue
        state, why0, anchor = "fail", "", None
        if after is not None:
            try:
                d0, _ = read_ots(before)
                d1, atts = read_ots(after)
                btc = bitcoin_atts(atts)
                fsha = sha256_file(full[:-len(".ots")])
                if d1 != d0:
                    why0 = "the upgraded proof stamps %s, not %s" % (d1.hex()[:16], d0.hex()[:16])
                elif fsha != d1.hex():
                    why0 = "the file is %s, the proof stamps %s" % (fsha[:16], d1.hex()[:16])
                elif not btc:
                    state, why0 = "not_yet", "changed, but holds no Bitcoin attestation"
                elif time.monotonic() - t0 > deadline:
                    state, why0 = "not_yet", "the check ran past its %d seconds before this proof" % deadline
                else:
                    low = min(btc, key=lambda a: a["height"])
                    print("asking    %s  (Bitcoin block %d, %s)" % (p, low["height"], " and ".join(n for n, _ in explorers)), flush=True)
                    state, why0, anchor = bitcoin_header(low["height"], low["msg"], get, explorers)
                    if state == "not_yet":
                        no_answer += 1
            except (Bad, OSError) as e:
                why0 = str(e)
        else:
            why0 = why
        if state == "ok":
            counts["kept"] += 1
            lines.append(json.dumps({
                "schema": SCHEMA, "day": day, "path": p, "file_sha256": d1.hex(),
                "proof_sha256_before": hashlib.sha256(before).hexdigest(),
                "proof_sha256_after": hashlib.sha256(after).hexdigest(),
                "bitcoin": anchor, "explorers": [n for n, _ in explorers],
            }, sort_keys=True, separators=(",", ":")))
            print("kept       %s  (Bitcoin block %d %s, the same header from %s)" % (
                p, anchor["block_height"], anchor["block_hash"][:16], " and ".join(n for n, _ in explorers)), flush=True)
            continue
        with open(full, "wb") as fh:
            fh.write(before)
        if state == "not_yet":
            counts["put_back"] += 1
            print("put back   %s  (%s; tried again the next day)" % (p, why0), flush=True)
        else:
            counts["failed"] += 1
            print("FAILED     %s  (%s; the proof was put back as it was)" % (p, why0), flush=True)
    if lines:
        os.makedirs(os.path.dirname(history) or ".", exist_ok=True)
        with open(history, "a", encoding="utf-8") as fh:
            fh.write("".join(l + "\n" for l in lines))
    print("OTS_UPGRADE_CHECK kept %(kept)d, pending %(pending)d, put back %(put_back)d, failed %(failed)d" % counts
          + (" (%d put back because an explorer did not answer)" % no_answer if no_answer else ""))
    if counts_out:
        with open(counts_out, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(dict(counts, no_answer=no_answer, day=day), sort_keys=True) + "\n")
    return counts


# 3 days: a proof put back is asked again the next day and loses nothing (its Bitcoin attestation does not expire, a
# reader only sees "pending" for longer), and mempool.space and blockstream.info both busy or down for a day happens
# (blockstream answered 429 to the survive drill on 12-03 and 12-04). Three days running is no longer that. The job
# runs once a day, so from then on it is red once a day while it lasts.
RED_AT = 3
STREAK_SCHEMA = "ots-upgrade-streak-v0"


def next_streak(prev, no_answer, day):
    """-> (state to keep, "ok" | "warning" | "error", line). A day counts when a proof was put back because an
    explorer did not answer; a day with none (all kept, all pending at the calendars, or nothing to check) resets."""
    n = prev.get("days") if isinstance(prev, dict) and prev.get("schema") == STREAK_SCHEMA else 0
    n = n if isinstance(n, int) and not isinstance(n, bool) and n >= 0 else 0
    since = prev.get("since") if n and isinstance(prev, dict) else None
    if isinstance(prev, dict) and prev.get("day") == day and n:
        n, since = n - 1, (since if n > 1 else None)   # a second run of the same UTC day counts that day once
    if not no_answer:
        return {"schema": STREAK_SCHEMA, "days": 0, "since": None, "day": day}, "ok", \
               "no proof was put back because of an explorer" + (" (after %d days running)" % n if n else "")
    n += 1
    since = since or day
    keep = {"schema": STREAK_SCHEMA, "days": n, "since": since, "day": day}
    if n >= RED_AT:
        return keep, "error", ("::error::for %d days running (since %s) a proof was put back because an explorer did not answer "
                               "(%d today)" % (n, since, no_answer))
    return keep, "warning", ("::warning::%d proof%s put back because an explorer did not answer (429, 5xx or no answer); tried "
                             "again tomorrow; day %d running, red at %d" % (no_answer, "" if no_answer == 1 else "s", n, RED_AT))


def cmd_streak(prev_path, out, counts_path, day=None):
    day = day or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    prev = None
    if prev_path and os.path.exists(prev_path):
        try:
            with open(prev_path, encoding="utf-8") as fh:
                prev = json.load(fh)
        except (OSError, ValueError) as e:
            print("::warning::the previous count cannot be read (%s); starting from 0" % type(e).__name__)
    else:
        print("no count from an earlier run; starting from 0")
    no_answer = 0
    if counts_path and os.path.exists(counts_path):
        try:
            with open(counts_path, encoding="utf-8") as fh:
                no_answer = int(json.load(fh).get("no_answer") or 0)
        except (OSError, ValueError, TypeError, AttributeError) as e:
            print("::warning::the check's counts cannot be read (%s); counted as no answer" % type(e).__name__)
            no_answer = 1
    state, level, line = next_streak(prev, no_answer, day)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(state, sort_keys=True) + "\n")
    print(line)
    return 1 if level == "error" else 0


# ---- self test: made up proofs and explorers, no network ----
def _vu(n):
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _vb(b):
    return _vu(len(b)) + b


def _pending(uri):
    return b"\x00" + TAG_PENDING + _vb(_vb(uri.encode("ascii")))


def _bitcoin(height):
    return b"\x00" + TAG_BITCOIN + _vb(_vu(height))


def _ots(digest, tree):
    return OTS_MAGIC + _vu(1) + b"\x08" + digest + tree


def _fake_chain(merkle, height):
    """an 80 byte header whose merkle root is merkle and whose hash meets bits 0x207fffff"""
    for nonce in range(1 << 20):
        h = (b"\x00\x00\x00\x20" + b"\x11" * 32 + merkle + (1700000000).to_bytes(4, "little")
             + (0x207fffff).to_bytes(4, "little") + nonce.to_bytes(4, "little"))
        bh = _sha256d(h)[::-1].hex()
        if int(bh, 16) <= bits_target(0x207fffff):
            return h, bh
    raise AssertionError("no nonce")


def selftest():
    fails, n = [], [0]

    def ok(cond, what):
        n[0] += 1
        if not cond:
            fails.append(what)

    with tempfile.TemporaryDirectory() as td:
        root = os.path.join(td, "repo")
        keep = os.path.join(td, "keep")
        os.makedirs(os.path.join(root, "yakumo/no009"))
        os.makedirs(os.path.join(root, "yakumo/no008"))
        os.makedirs(os.path.join(root, "yakumo/no007"))
        os.makedirs(os.path.join(root, "docs/anchored-claim/vectors/inputs"))
        os.makedirs(os.path.join(root, "workers/hs-ledger/nenrin/survive-v0/kept/ledger"))
        files = {"yakumo/no009/verification-record.json": b'{"store":"no009"}\n',
                 "yakumo/no008/verification-record.json": b'{"store":"no008"}\n',
                 "yakumo/no007/verification-record.json": b'{"store":"no007"}\n',
                 "claim_77.txt": b"claim 77\n", "claim_78.txt": b"claim 78\n"}
        for p, b in files.items():
            with open(os.path.join(root, p), "wb") as fh:
                fh.write(b)
        dig = {p: hashlib.sha256(b).digest() for p, b in files.items()}
        nonce = b"\x5a" * 16

        def pend_tree(d):  # digest -> append(nonce) -> sha256 -> two calendars
            return b"\xf0" + _vb(nonce) + b"\x08" + b"\xff" + _pending("https://a.example") + _pending("https://b.example")

        def done_tree(prefix, height):  # the pending ones kept, and a path to a Bitcoin attestation
            return (b"\xf0" + _vb(nonce) + b"\x08" + b"\xff" + _pending("https://a.example") + b"\xff" + _pending("https://b.example")
                    + b"\xf1" + _vb(prefix) + b"\x08" + _bitcoin(height))

        def msg_at(d, prefix):
            return hashlib.sha256(prefix + hashlib.sha256(d + nonce).digest()).digest()

        def w(p, b):
            with open(os.path.join(root, p), "wb") as fh:
                fh.write(b)
        w("yakumo/no009/verification-record.json.ots", _ots(dig["yakumo/no009/verification-record.json"], pend_tree(None)))
        w("yakumo/no008/verification-record.json.ots", _ots(dig["yakumo/no008/verification-record.json"], pend_tree(None)))
        w("yakumo/no007/verification-record.json.ots", _ots(hashlib.sha256(b"older bytes").digest(), pend_tree(None)))
        w("claim_77.txt.ots", _ots(dig["claim_77.txt"], done_tree(b"\x01" * 32, 900001)))
        w("claim_78.txt.ots", _ots(dig["claim_78.txt"], pend_tree(None)))
        w("claim_79.txt.ots", _ots(hashlib.sha256(b"gone").digest(), pend_tree(None)))
        w("docs/anchored-claim/vectors/inputs/E1_pending.ots", _ots(hashlib.sha256(b"v").digest(), pend_tree(None)))
        w("workers/hs-ledger/nenrin/survive-v0/kept/ledger/1.ots", _ots(hashlib.sha256(b"l").digest(), pend_tree(None)))
        w("yakumo/no009/other.json.ots", _ots(hashlib.sha256(b"o").digest(), pend_tree(None)))
        tracked = sorted(["yakumo/no009/verification-record.json.ots", "yakumo/no008/verification-record.json.ots",
                          "yakumo/no007/verification-record.json.ots", "claim_77.txt.ots", "claim_78.txt.ots",
                          "claim_79.txt.ots", "docs/anchored-claim/vectors/inputs/E1_pending.ots",
                          "workers/hs-ledger/nenrin/survive-v0/kept/ledger/1.ots", "yakumo/no009/other.json.ots"])
        lst = os.path.join(td, "pending.txt")
        sel, rows = cmd_select(root, lst, keep, paths=tracked)
        st = {p: s for p, s, _ in rows}
        ok(sel == ["claim_78.txt.ots", "yakumo/no008/verification-record.json.ots", "yakumo/no009/verification-record.json.ots"],
           "select: the three pending proofs of current bytes (%s)" % sel)
        ok(st.get("claim_77.txt.ots") == "already", "select: a proof with a Bitcoin attestation is not selected again")
        ok(st.get("yakumo/no007/verification-record.json.ots") == "stale", "select: a proof of older bytes is stale")
        ok(st.get("claim_79.txt.ots") == "no_file", "select: a proof without its file is left")
        ok("docs/anchored-claim/vectors/inputs/E1_pending.ots" not in st, "select: test vectors are never considered")
        ok("workers/hs-ledger/nenrin/survive-v0/kept/ledger/1.ots" not in st, "select: the survive copy is never considered")
        ok("yakumo/no009/other.json.ots" not in st, "select: only the named file kinds")

        # the upgrade: no009 gets a good path, no008 a path to a header the explorers do not serve, claim_78 nothing
        p9, p8 = "yakumo/no009/verification-record.json", "yakumo/no008/verification-record.json"
        pre9, pre8 = b"\x02" * 32, b"\x03" * 32
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        w(p8 + ".ots", _ots(dig[p8], done_tree(pre8, 900011)))
        h9, bh9 = _fake_chain(msg_at(dig[p9], pre9), 900010)
        h8, bh8 = _fake_chain(b"\x44" * 32, 900011)

        def mk_get(served, down=False, other=None):
            def get(url):
                if down:
                    return None, None
                for i, (name, base) in enumerate(EXPLORERS):
                    if not url.startswith(base):
                        continue
                    srv = other if (other is not None and i == 1) else served
                    for height, (hdr, bh) in srv.items():
                        if url == base + "/block-height/%d" % height:
                            return 200, bh.encode()
                        if url == base + "/block/" + bh + "/header":
                            return 200, hdr.hex().encode()
                return 404, b""
            return get

        hist = os.path.join(td, "repo", "ots-upgrade", "history.jsonl")
        c = cmd_check(root, lst, keep, hist, get=mk_get({900010: (h9, bh9), 900011: (h8, bh8)}), day="2026-12-03")
        ok(c == {"kept": 1, "pending": 1, "put_back": 0, "failed": 1}, "check: one kept, one pending, one failed (%s)" % c)
        ok(open(os.path.join(root, p8 + ".ots"), "rb").read() == open(keep_path(keep, p8 + ".ots"), "rb").read(),
           "check: a proof whose header does not match is put back as it was")
        hl = [json.loads(l) for l in open(hist, encoding="utf-8")]
        ok(len(hl) == 1 and hl[0]["path"] == p9 + ".ots" and hl[0]["bitcoin"] == {"block_height": 900010, "block_hash": bh9}
           and hl[0]["file_sha256"] == dig[p9].hex() and hl[0]["schema"] == SCHEMA, "check: one history line for the kept proof")
        ok(judge(root, p9 + ".ots")[0] == "already", "check: the kept proof is not selected the next day")

        # explorers down: put back, not a failure; explorers that disagree: a failure
        w(p9 + ".ots", open(keep_path(keep, p9 + ".ots"), "rb").read())
        os.remove(hist)
        lst2 = os.path.join(td, "p2.txt")
        with open(lst2, "w", encoding="utf-8") as fh:
            fh.write(p9 + ".ots\n")
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        c = cmd_check(root, lst2, keep, hist, get=mk_get({}, down=True), day="2026-12-03")
        ok(c["put_back"] == 1 and c["failed"] == 0 and not os.path.exists(hist), "check: explorers down put the proof back")
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        asked = []
        c = cmd_check(root, lst2, keep, hist, get=lambda u: asked.append(u) or (None, None), day="2026-12-03", deadline=-1)
        ok(c["put_back"] == 1 and c["failed"] == 0 and not asked and judge(root, p9 + ".ots")[0] == "selected",
           "check: past the deadline a proof is put back without asking the explorers")
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        h9b, bh9b = _fake_chain(b"\x55" * 32, 900010)
        c = cmd_check(root, lst2, keep, hist, get=mk_get({900010: (h9, bh9)}, other={900010: (h9b, bh9b)}), day="2026-12-03")
        ok(c["failed"] == 1, "check: explorers naming different blocks fail")
        # a changed digest fails
        w(p9 + ".ots", _ots(hashlib.sha256(b"else").digest(), done_tree(pre9, 900010)))
        c = cmd_check(root, lst2, keep, hist, get=mk_get({900010: (h9, bh9)}), day="2026-12-03")
        ok(c["failed"] == 1 and judge(root, p9 + ".ots")[0] == "selected", "check: a proof of another digest fails and is put back")
        # changed without a Bitcoin attestation: put back, not a failure
        w(p9 + ".ots", _ots(dig[p9], pend_tree(None) + b""))  # same bytes as before -> pending
        c = cmd_check(root, lst2, keep, hist, get=mk_get({}), day="2026-12-03")
        ok(c["pending"] == 1, "check: unchanged bytes are pending")
        w(p9 + ".ots", _ots(dig[p9], b"\xf0" + _vb(nonce) + b"\x08" + _pending("https://c.example")))
        c = cmd_check(root, lst2, keep, hist, get=mk_get({}), day="2026-12-03")
        ok(c["put_back"] == 1 and c["failed"] == 0, "check: changed without a Bitcoin attestation is put back")
        # 2026-12-22: 429 and 5xx are an explorer that did not answer (put back, counted), not a failure
        for code, where in ((429, "/block-height/"), (503, "/header"), (500, "/block-height/"), (502, "/header")):
            w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
            good = mk_get({900010: (h9, bh9)})
            busy = (lambda code, where, good: lambda u: (code, b"busy") if (u.startswith(EXPLORERS[1][1]) and where in u) else good(u))(code, where, good)
            cpath = os.path.join(td, "counts.json")
            c = cmd_check(root, lst2, keep, hist, get=busy, day="2026-12-03", counts_out=cpath)
            cj = json.load(open(cpath, encoding="utf-8"))
            ok(c["put_back"] == 1 and c["failed"] == 0 and cj["no_answer"] == 1 and judge(root, p9 + ".ots")[0] == "selected",
               "check: blockstream answering %d at %s puts the proof back, not a failure (%s)" % (code, where, c))
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        c = cmd_check(root, lst2, keep, hist, get=lambda u: (404, b"") if u.startswith(EXPLORERS[1][1]) else mk_get({900010: (h9, bh9)})(u),
                      day="2026-12-03", counts_out=cpath)
        ok(c["failed"] == 1 and json.load(open(cpath))["no_answer"] == 0, "check: 404 for a height is still a failure, not counted as no answer")
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        c = cmd_check(root, lst2, keep, hist, get=mk_get({}, down=True), day="2026-12-03", counts_out=cpath)
        ok(json.load(open(cpath))["no_answer"] == 1, "check: explorers that do not answer at all are counted as no answer")
        # the streak, day by day, as the workflow chains it through an artifact
        sd = os.path.join(td, "streak")
        prevp, nextp, cnt = os.path.join(sd, "prev.json"), os.path.join(sd, "next.json"), os.path.join(sd, "counts.json")
        os.makedirs(sd)

        def day_run(day, no_answer, counts=True):
            if counts:
                with open(cnt, "w", encoding="utf-8") as fh:
                    fh.write(json.dumps({"no_answer": no_answer}))
            elif os.path.exists(cnt):
                os.remove(cnt)
            rc = cmd_streak(prevp, nextp, cnt, day=day)
            os.replace(nextp, prevp)
            return rc, json.load(open(prevp))
        rc1 = day_run("2026-12-20", 2)
        rc1b = day_run("2026-12-20", 1)
        rc2 = day_run("2026-12-21", 1)
        rc3 = day_run("2026-12-22", 1)
        rc4 = day_run("2026-12-23", 1)
        ok(rc1[0] == 0 and rc1[1]["days"] == 1 and rc1b[1]["days"] == 1 and rc2[0] == 0 and rc2[1]["days"] == 2,
           "streak: days 1 and 2 with a proof put back are warnings; a second run the same day counts the day once (%s %s)" % (rc1b, rc2))
        ok(rc3[0] == 1 and rc3[1]["days"] == RED_AT == 3 and rc3[1]["since"] == "2026-12-20" and rc4[0] == 1,
           "streak: day %d running is red, and the next day too (%s)" % (RED_AT, rc3))
        rc5 = day_run("2026-12-24", 0, counts=False)
        ok(rc5[0] == 0 and rc5[1]["days"] == 0, "streak: a day with nothing to check (no counts file) resets (%s)" % (rc5,))
        rc6 = day_run("2026-12-25", 1)
        ok(rc6[0] == 0 and rc6[1]["days"] == 1, "streak: after a reset, one day is a warning again (%s)" % (rc6,))
        with open(prevp, "w") as fh:
            fh.write("{")
        rc7 = day_run("2026-12-26", 1)
        ok(rc7[0] == 0 and rc7[1]["days"] == 1, "streak: an unreadable earlier count starts from 0 (%s)" % (rc7,))
        # the list cannot name a path outside the paths
        with open(lst2, "w", encoding="utf-8") as fh:
            fh.write("../etc/passwd.ots\n")
        try:
            read_list(lst2)
            ok(False, "check: a list naming a path outside the paths is refused")
        except Bad:
            pass
        # verify, for a reader: the kept proof is anchored, a pending one is not
        w(p9 + ".ots", _ots(dig[p9], done_tree(pre9, 900010)))
        ok(cmd_verify([os.path.join(root, p9 + ".ots")], get=mk_get({900010: (h9, bh9)})) == 0, "verify: an anchored proof")
        ok(cmd_verify([os.path.join(root, "claim_78.txt.ots")], get=mk_get({})) == 1, "verify: a pending proof is not anchored")
        # reader
        for bad, what in ((b"x" + OTS_MAGIC[1:] + _vu(1) + b"\x08" + b"\x00" * 32 + _bitcoin(1), "magic"),
                          (_ots(b"\x00" * 32, _bitcoin(1)) + b"\x00", "trailing bytes")):
            try:
                read_ots(bad)
                ok(False, "reader: refuses " + what)
            except Bad:
                pass
        ok(bits_target(0x1d00ffff) == 0xffff << 208, "bits: the genesis target")
    for f in fails:
        print("FAIL " + f)
    print("SELF-TEST %s (%d checks, %d failed)" % ("PASSED" if not fails else "FAILED", n[0], len(fails)))
    return 0 if not fails else 1


def cmd_verify(paths, get=http_get):
    """for a reader: each proof against its file and the header served by both explorers. 0 all anchored, 1 not"""
    bad = 0
    for full in paths:
        try:
            with open(full, "rb") as fh:
                d, atts = read_ots(fh.read())
            fsha = sha256_file(full[:-len(".ots")]) if full.endswith(".ots") else None
        except (Bad, OSError) as e:
            print("unreadable %s  (%s)" % (full, e))
            bad += 1
            continue
        if fsha != d.hex():
            print("mismatch   %s  (the proof stamps %s, the file is %s)" % (full, d.hex()[:16], (fsha or "not here")[:16]))
            bad += 1
            continue
        btc = bitcoin_atts(atts)
        if not btc:
            print("pending    %s  (no Bitcoin attestation)" % full)
            bad += 1
            continue
        low = min(btc, key=lambda a: a["height"])
        state, why, anchor = bitcoin_header(low["height"], low["msg"], get)
        if state == "ok":
            print("anchored   %s  (Bitcoin block %d %s, the same header from %s)" % (
                full, anchor["block_height"], anchor["block_hash"], " and ".join(n for n, _ in EXPLORERS)))
        else:
            print("%-10s %s  (%s)" % (state, full, why))
            bad += 1
    return 0 if not bad else 1


def main(argv):
    if len(argv) >= 1 and argv[0] == "selftest":
        return selftest()
    if len(argv) >= 2 and argv[0] == "verify":
        return cmd_verify(argv[1:])
    args = {}
    if not argv or argv[0] not in ("select", "check", "streak"):
        print("usage: ots_upgrade.py select|check --list LIST --keep DIR [--history FILE] [--root DIR] [--day YYYY-MM-DD] [--counts FILE], "
              "streak --prev FILE --out FILE [--counts FILE] [--day YYYY-MM-DD], or selftest", file=sys.stderr)
        return 2
    it = iter(argv[1:])
    for a in it:
        if a not in ("--list", "--keep", "--history", "--root", "--day", "--counts", "--prev", "--out"):
            print("unknown argument %s" % a, file=sys.stderr)
            return 2
        args[a[2:]] = next(it, None)
    root = args.get("root") or "."
    if argv[0] == "streak":
        if not args.get("out"):
            print("--out is needed", file=sys.stderr)
            return 2
        return cmd_streak(args.get("prev"), args["out"], args.get("counts"), day=args.get("day"))
    if not args.get("list") or not args.get("keep"):
        print("--list and --keep are needed", file=sys.stderr)
        return 2
    if argv[0] == "select":
        cmd_select(root, args["list"], args["keep"])
        return 0
    if not args.get("history"):
        print("--history is needed", file=sys.stderr)
        return 2
    try:
        c = cmd_check(root, args["list"], args["keep"], args["history"], day=args.get("day"), counts_out=args.get("counts"))
    except (Bad, OSError) as e:
        print("the list cannot be read: %s" % e, file=sys.stderr)
        return 2
    return 3 if c["failed"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
