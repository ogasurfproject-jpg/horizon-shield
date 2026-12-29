#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
any_log_c2sp.py: put the heads of any_log.py before public witnesses, and show one record that anybody can check offline.

any_log.py lets one party you know hold your log. This file speaks the formats that public witnesses of transparency logs
speak (c2sp.org: signed-note, tlog-checkpoint, tlog-cosignature, tlog-witness, tlog-policy, tlog-proof), so that several
parties who do not know each other can hold it, and so that the programs of others can check what comes out. It lies beside
any_log.py and uses its state. Python 3.9 or later, nothing to install.

  the owner    any_log_c2sp.py key --state DIR                          makes the log's key once, prints its line for a policy
               any_log_c2sp.py cosign --state DIR --policy POLICY       signs the newest head, asks every witness that has an
                 address in POLICY, checks each answer, and writes DIR/checkpoint when the quorum of POLICY has signed
               any_log_c2sp.py prove --state DIR --line N FILE...       writes one record with its proof (a .tlog-proof file)
  anybody      any_log_c2sp.py verify --policy POLICY RECORD.tlog-proof
                 offline: the record, the line it is, and the time at which each witness of POLICY had seen it

A witness never sees a record: it gets a count and a hash. POLICY is a file of tlog-policy: the log, the witnesses and how many
of them it takes. Whoever checks a record writes it, not the owner of the log.

Exit codes: 0 good, 1 it does not hold or the quorum is not there, 2 something could not be read or the command was wrong.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import any_log as log                                                                                             # noqa: E402

Wrong = log.Wrong
ED25519, COSIGN_ED25519, COSIGN_MLDSA44 = 1, 4, 6
DASH = "\u2014 "
PROOF = "c2sp.org/tlog-proof@v1"


class No(Exception):
    """What was given can be read, and it does not hold."""


# ------------------------------------------------------------------------------- Ed25519 (RFC 8032)
P, ORDER = 2**255 - 19, 2**252 + 27742317777372353535851937790883648493
D, SQRT_M1 = -121665 * pow(121666, P - 2, P) % P, pow(2, (P - 1) // 4, P)


def _x(y, sign):
    if y >= P:
        return None
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * SQRT_M1 % P
    if (x * x - x2) % P:
        return None
    return P - x if x & 1 != sign else x


def _add(a, b):
    e, f = (a[1] - a[0]) * (b[1] - b[0]) % P, (a[1] + a[0]) * (b[1] + b[0]) % P
    g, h = 2 * a[3] * b[3] * D % P, 2 * a[2] * b[2] % P
    e, f, g, h = f - e, h - g, h + g, f + e
    return e * f % P, g * h % P, f * g % P, e * h % P


def _mul(s, a):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = _add(q, a)
        a, s = _add(a, a), s >> 1
    return q


def _bytes(a):
    z = pow(a[2], P - 2, P)
    return (a[1] * z % P | (a[0] * z % P & 1) << 255).to_bytes(32, "little")


_BY = 4 * pow(5, P - 2, P) % P
BASE = (_x(_BY, 0), _BY, 1, _x(_BY, 0) * _BY % P)


def _k(*parts):
    return int.from_bytes(hashlib.sha512(b"".join(parts)).digest(), "little") % ORDER


def ed25519_public(seed):
    return _bytes(_mul(_secret(seed)[0], BASE))


def _secret(seed):
    h = hashlib.sha512(seed).digest()
    return int.from_bytes(h[:32], "little") & (1 << 254) - 8 | 1 << 254, h[32:]


def ed25519_sign(seed, message):
    a, prefix = _secret(seed)
    public, r = _bytes(_mul(a, BASE)), _k(prefix, message)
    big_r = _bytes(_mul(r, BASE))
    return big_r + ((r + _k(big_r, public, message) * a) % ORDER).to_bytes(32, "little")


def _point(public):
    y = int.from_bytes(public, "little")
    x, y = _x(y & (1 << 255) - 1, y >> 255), y & (1 << 255) - 1
    return None if x is None else (x, y, 1, x * y % P)


def ed25519_key(public):
    """32 bytes that are a point, and not one of the eight of small order: for those a signature can be made without a secret."""
    a = _point(public)
    return a is not None and _bytes(_mul(8, a)) != _bytes((0, 1, 1, 0))


def ed25519_good(public, message, signature):
    a, s = _point(public), int.from_bytes(signature[32:], "little")
    if a is None or len(signature) != 64 or s >= ORDER:
        return False
    minus_a = (P - a[0], a[1], 1, P - a[3])
    return _bytes(_add(_mul(s, BASE), _mul(_k(signature[:32], public, message), minus_a))) == signature[:32]


# ------------------------------------------------------------------------------- ML-DSA-44, checking only (FIPS 204)
Q, TAU, GAMMA1, GAMMA2, BETA, OMEGA = 8380417, 39, 1 << 17, 95232, 78, 80
ZETAS = [pow(1753, int("{:08b}".format(i)[::-1], 2), Q) for i in range(256)]


def _ntt(a):
    a, m, n = list(a), 0, 128
    while n:
        for start in range(0, 256, 2 * n):
            m += 1
            z = ZETAS[m]
            for j in range(start, start + n):
                t = z * a[j + n] % Q
                a[j], a[j + n] = (a[j] + t) % Q, (a[j] - t) % Q
        n >>= 1
    return a


def _back(a):
    a, m, n = list(a), 256, 1
    while n < 256:
        for start in range(0, 256, 2 * n):
            m -= 1
            z = -ZETAS[m]
            for j in range(start, start + n):
                t = a[j]
                a[j], a[j + n] = (t + a[j + n]) % Q, z * (t - a[j + n]) % Q
        n <<= 1
    return [x * 8347681 % Q for x in a]


def _unpack(b, bits):
    n = int.from_bytes(b, "little")
    return [n >> bits * i & (1 << bits) - 1 for i in range(len(b) * 8 // bits)]


def _expand(seed):
    out, stream, size = [], b"", 0
    while len(out) < 256:
        size += 1008
        stream = hashlib.shake_128(seed).digest(size)
        out = [t for t in (int.from_bytes(stream[i:i + 3], "little") & 0x7FFFFF for i in range(0, size, 3)) if t < Q]
    return out[:256]


def _ball(seed):
    stream = hashlib.shake_256(seed).digest(2048)
    signs, at, c = int.from_bytes(stream[:8], "little"), 8, [0] * 256
    for i in range(256 - TAU, 256):
        while stream[at] > i:
            at += 1
        j, at = stream[at], at + 1
        c[i], c[j], signs = c[j], 1 - 2 * (signs & 1), signs >> 1
    return c


def _hints(b):
    h, at = [set() for _ in range(4)], 0
    for i in range(4):
        end = b[OMEGA + i]
        if not at <= end <= OMEGA or any(b[j] >= b[j + 1] for j in range(at, end - 1)):
            return None
        h[i], at = set(b[at:end]), end
    return None if any(b[at:OMEGA]) else h


def _high(r, hint):
    low = r % (2 * GAMMA2)
    if low > GAMMA2:
        low -= 2 * GAMMA2
    high, low = (0, low - 1) if r - low == Q - 1 else ((r - low) // (2 * GAMMA2), low)
    return (high + (1 if low > 0 else -1)) % 44 if hint else high


def mldsa44_good(public, message, signature):
    if len(public) != 1312 or len(signature) != 2420:
        return False
    rho, c_tilde, hints = public[:32], signature[:32], _hints(signature[32 + 2304:])
    if hints is None:
        return False
    z = [[GAMMA1 - v for v in _unpack(signature[32 + 576 * i:32 + 576 * (i + 1)], 18)] for i in range(4)]
    if any(abs(v) >= GAMMA1 - BETA for p in z for v in p):
        return False
    z, c = [_ntt(p) for p in z], _ntt(_ball(c_tilde))
    mu = hashlib.shake_256(hashlib.shake_256(public).digest(64) + b"\0\0" + message).digest(64)
    w1 = b""
    for i in range(4):
        t1 = _ntt([v << 13 for v in _unpack(public[32 + 320 * i:32 + 320 * (i + 1)], 10)])
        row = [_expand(rho + bytes([j, i])) for j in range(4)]
        w = _back([(sum(row[j][n] * z[j][n] for j in range(4)) - c[n] * t1[n]) % Q for n in range(256)])
        w1 += sum(_high(v, n in hints[i]) << 6 * n for n, v in enumerate(w)).to_bytes(192, "little")
    return hashlib.shake_256(mu + w1).digest(32) == c_tilde


# ------------------------------------------------------------------------------- keys, notes, checkpoints
def b64(b):
    return base64.b64encode(b).decode("ascii")


def unb64(s, what):
    try:
        b = base64.b64decode(s.encode("ascii"), validate=True)
    except ValueError:
        b = None
    if b is None or b64(b) != s:
        raise Wrong("%s is not canonical base64" % what)
    return b


def good_name(name):
    return 0 < len(name.encode("utf-8", "surrogatepass")) <= 255 and not any(c.isspace() or c == "+" or ord(c) < 32 or 0xD800 <= ord(c) < 0xE000 for c in name)


def key_id(name, kind, public):
    return hashlib.sha256(name.encode("utf-8") + b"\n" + bytes([kind]) + public).digest()[:4]


def vkey(name, kind, public):
    return "%s+%s+%s" % (name, key_id(name, kind, public).hex(), b64(bytes([kind]) + public))


class Key:
    """A verifier key: name+id+base64(type, public key)."""

    def __init__(self, text, kinds):
        part = text.split("+", 2)
        if len(part) != 3 or not good_name(part[0]):
            raise Wrong("not a verifier key: %s" % text[:80])
        raw = unb64(part[2], "the key of %s" % part[0])
        self.text, self.name, self.kind, self.public = text, part[0], raw[0] if raw else 0, raw[1:]
        if self.kind not in kinds or len(self.public) != {ED25519: 32, COSIGN_ED25519: 32, COSIGN_MLDSA44: 1312}[self.kind]:
            raise Wrong("the key of %s is of a kind that cannot be used here" % self.name)
        self.id = key_id(self.name, self.kind, self.public)
        if part[1] != self.id.hex():
            raise Wrong("the key of %s does not have the id it names" % self.name)
        if self.kind != COSIGN_MLDSA44 and not ed25519_key(self.public):
            raise Wrong("the key of %s is not a key: no point, or one under which anybody can sign" % self.name)

    def good(self, point, signature):
        """(it holds, the time in it or None)"""
        if self.kind == ED25519:
            return ed25519_good(self.public, point.text, signature), None
        if len(signature) < 8:
            return False, None
        at, signature = struct.unpack(">Q", signature[:8])[0], signature[8:]
        if self.kind == COSIGN_ED25519:
            return ed25519_good(self.public, b"cosignature/v1\ntime %d\n" % at + point.text, signature), at
        name, origin = self.name.encode("utf-8"), point.origin.encode("utf-8")
        signed = b"subtree/v1\n\0" + bytes([len(name)]) + name + struct.pack(">Q", at) + bytes([len(origin)]) + origin \
            + struct.pack(">QQ", 0, point.size) + point.root
        return mldsa44_good(self.public, signed, signature), at


class Checkpoint:
    """origin, size and root of a log, and the signatures under them."""

    def __init__(self, note):
        text, gap, lines = note.rpartition("\n\n")
        if not gap or not lines.endswith("\n") or any(ord(c) < 32 and c != "\n" for c in note):
            raise Wrong("not a signed note")
        body = text.split("\n")
        if len(body) != 3 or not good_name(body[0]) or not re.match(r"^(0|[1-9][0-9]{0,18})\Z", body[1]):
            raise Wrong("not a checkpoint of three lines")
        self.origin, self.size, self.root, self.text = body[0], int(body[1]), unb64(body[2], "the root"), (text + "\n").encode("utf-8")
        if len(self.root) != 32:
            raise Wrong("the root is not 32 bytes")
        self.signatures = signature_lines(lines)

    def by(self, key):
        """(it is signed with key, the time). No when a line says it is and it is not."""
        mine = [s for name, s in self.signatures if name == key.name and s[:4] == key.id]
        if not mine:
            return False, None
        ok, at = key.good(self, mine[0][4:])
        if not ok or len(mine) > 1:
            raise No("the signature of %s does not hold" % key.name)
        return True, at


def signature_lines(text):
    out = []
    for line in text.split("\n")[:-1]:
        part = line.split(" ")
        if len(part) != 3 or part[0] + " " != DASH or not good_name(part[1]):
            raise Wrong("not a signature line")
        raw = unb64(part[2], "a signature")
        if len(raw) < 5:
            raise Wrong("a signature is too short")
        out.append((part[1], raw))
    return out


class Policy:
    """c2sp.org/tlog-policy: which logs, which witnesses, and how many of them it takes."""

    def __init__(self, raw):
        self.logs, self.witnesses, self.groups, self.quorum = [], {}, {}, None
        seen, used = set(), set()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise Wrong("the policy is not UTF-8")
        if any(ord(c) < 32 and c not in "\t\n" or ord(c) == 127 for c in text):
            raise Wrong("the policy has a control character")
        for n, line in enumerate(text.split("\n"), 1):
            word = [w for w in re.split("[ \t]+", line) if w]
            if not word or word[0].startswith("#"):
                continue

            def bad(why):
                return Wrong("line %d of the policy: %s" % (n, why))

            def new(key):
                if key.public in seen:
                    raise bad("a key that was given before")
                seen.add(key.public)
                return key

            def free(name):
                if name == "none" or name in self.witnesses or name in self.groups:
                    raise bad("the name %s is taken" % name)
                return name

            if word[0] == "log" and len(word) in (2, 3):
                self.logs.append(new(Key(word[1], (ED25519, COSIGN_MLDSA44))))
            elif word[0] == "witness" and len(word) in (3, 4):
                self.witnesses[free(word[1])] = (new(Key(word[2], (COSIGN_ED25519, COSIGN_MLDSA44))), word[3] if len(word) == 4 else None)
            elif word[0] == "group" and len(word) >= 4:
                members, k = word[3:], {"all": len(word) - 3, "any": 1}.get(word[2])
                if k is None:
                    if not re.match(r"^[1-9][0-9]{0,3}\Z", word[2]):
                        raise bad("not a number of members: %s" % word[2])
                    k = int(word[2])
                for m in members:
                    if m not in self.witnesses and m not in self.groups or m in used:
                        raise bad("%s cannot be a member" % m)
                    used.add(m)
                if k > len(members):
                    raise bad("more members asked for than there are")
                self.groups[free(word[1])] = (k, members)
            elif word[0] == "quorum" and len(word) == 2 and self.quorum is None:
                if word[1] != "none" and word[1] not in self.witnesses and word[1] not in self.groups:
                    raise bad("%s is not a witness or a group" % word[1])
                self.quorum = word[1]
            else:
                raise bad("cannot be read")
        if self.quorum is None:
            raise Wrong("the policy has no quorum line")

    def reached(self, signed, name=None):
        name = name or self.quorum
        if name == "none":
            return True
        if name in self.groups:
            k, members = self.groups[name]
            return sum(self.reached(signed, m) for m in members) >= k
        return name in signed

    def times(self, point, now=None):
        """{witness: time}. No when no log of the policy signed the checkpoint, or the quorum is not there."""
        if not any(k.name == point.origin and point.by(k)[0] for k in self.logs):
            raise No("the checkpoint is not signed by a log of the policy")
        signed, late = {}, (time.time() if now is None else now) + 300
        for name, (key, _url) in self.witnesses.items():
            ok, at = point.by(key)
            if ok and at <= late:
                signed[name] = at
        if not self.reached(signed):
            raise No("the quorum %s is not there: signed by %s" % (self.quorum, ", ".join(sorted(signed)) or "no witness"))
        return signed


# ------------------------------------------------------------------------------- the owner
def owner(state):
    st = log.read_json(os.path.join(state, "state.json"), "the state")
    if not st["last"]:
        raise Wrong("the log has no head yet")
    if not good_name(st["origin"]):
        raise Wrong("the origin %r cannot stand in a checkpoint: no spaces, no +, at most 255 bytes" % st["origin"])
    return st


def own_key(state, origin, make=False):
    path = os.path.join(state, "note.key")
    if make and not os.path.exists(path):
        with open(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
            f.write(os.urandom(32))
    try:
        with open(path, "rb") as f:
            seed = f.read()
    except OSError:
        raise Wrong("the log has no key yet: any_log_c2sp.py key --state %s" % state)
    if len(seed) != 32:
        raise Wrong("note.key is not 32 bytes")
    return seed, Key(vkey(origin, ED25519, ed25519_public(seed)), (ED25519,))


def post(url, body):
    request = urllib.request.Request(url, data=body, headers={"user-agent": "any-log-c2sp/0", "content-type": "text/plain; charset=utf-8"})
    try:
        with urllib.request.urlopen(request, timeout=40) as r:
            return r.status, r.read(1 << 20).decode("utf-8")
    except urllib.error.HTTPError as e:
        return e.code, e.read(1 << 12).decode("utf-8", "replace")


def ask(point, note, key, url, old, proof, send):
    """(the witness's own signature lines, None) or (None, why not). proof(m): the consistency proof from m lines."""
    for turn in range(2):
        body = "old %d\n%s\n%s" % (old, "".join(b64(h) + "\n" for h in proof(old)), note)
        try:
            code, text = send(url.rstrip("/") + "/add-checkpoint", body.encode("utf-8"))
        except (OSError, ValueError) as e:
            return None, "no answer (%s)" % type(e).__name__
        if code == 409 and turn == 0 and re.match(r"^(0|[1-9][0-9]{0,18})\n?\Z", text):
            old = int(text)
            if old > point.size:
                return None, "it has seen %d lines, and this log has %d" % (old, point.size)
            continue
        if code != 200:
            return None, "it answered %d" % code
        try:
            mine = [(n, s) for n, s in signature_lines(text) if n == key.name and s[:4] == key.id]
            if len(mine) != 1 or not key.good(point, mine[0][1][4:])[0]:
                return None, "its answer does not hold"
        except Wrong as e:
            return None, "its answer cannot be read (%s)" % e
        return "%s%s %s\n" % (DASH, key.name, b64(mine[0][1])), None
    return None, "it named two different sizes"


def cosign(state, policy, send=post):
    """(exit code, what to print)."""
    with log.alone(state):
        st = owner(state)
        seed, key = own_key(state, st["origin"])
        if key.text not in [k.text for k in policy.logs]:
            raise Wrong("the policy does not name this log: log %s" % key.text)
        head = st["last"]
        text = "%s\n%d\n%s\n" % (head["origin"], head["size"], b64(bytes.fromhex(head["root"])))
        note = "%s\n%s%s %s\n" % (text, DASH, key.name, b64(key.id + ed25519_sign(seed, text.encode("utf-8"))))
        point, where = Checkpoint(note), os.path.join(state, "witnesses.json")
        sizes = log.read_json(where, "witnesses.json") if os.path.exists(where) else {}
        tree, out, lines = log.Tree(os.path.join(state, "tree"), st["size"]), [], ""
        for name, (wkey, url) in policy.witnesses.items():
            if not url:
                continue
            line, why = ask(point, note, wkey, url, min(sizes.get(wkey.text, 0), point.size), lambda m: tree.consistency(m, point.size), send)
            out.append("%s: %s" % (name, why or "signed"))
            if line:
                lines += line
                sizes[wkey.text] = point.size
        tree.close()
        log.write(where, json.dumps(sizes, indent=1))
        try:
            policy.times(Checkpoint(note + lines))
        except No as e:
            return 1, out + ["%d lines: %s" % (point.size, e)]
        log.write(os.path.join(state, "checkpoint"), note + lines)
        return 0, out + ["%d lines, %s" % (point.size, os.path.join(state, "checkpoint"))]


def prove(state, number, files):
    """The .tlog-proof of line number (from 1) under DIR/checkpoint. Its extra data: the key of the line, 32 bytes, and the line."""
    st, salt = owner(state), log.salt_of(state)
    try:
        with open(os.path.join(state, "checkpoint"), encoding="utf-8", newline="") as f:
            note = f.read()
    except OSError:
        raise Wrong("no checkpoint yet: any_log_c2sp.py cosign")
    point = Checkpoint(note)
    if not 1 <= number <= point.size:
        raise Wrong("the checkpoint has the lines 1 to %d" % point.size)
    line = next((x for i, x in enumerate(log.all_lines(files), 1) if i == number), None)
    if line is None:
        raise Wrong("the files have no line %d" % number)
    with log.alone(state):
        tree = log.Tree(os.path.join(state, "tree"), st["size"])
        path = tree.inclusion(number - 1, point.size)
        tree.close()
    key = log.line_key(salt, number - 1)
    if not log.included(number - 1, point.size, log.entry_of(key, line), point.root, path):
        raise Wrong("line %d of the files is not the line that was taken in" % number)
    return "%s\nextra %s\nindex %d\n%s\n%s" % (PROOF, b64(key + line), number - 1, "".join(b64(h) + "\n" for h in path), note)


# ------------------------------------------------------------------------------- anybody
def verify(policy, text, now=None):
    """(origin, line number, the record, {witness: time}). No when it does not hold."""
    top, gap, note = text.partition("\n\n")
    line = top.split("\n")
    if not gap or line[0] != PROOF or len(line) < 3 or not line[1].startswith("extra ") or not re.match(r"^index (0|[1-9][0-9]{0,18})\Z", line[2]):
        raise Wrong("not a proof of one record of any_log")
    extra, number = unb64(line[1][6:], "the record"), int(line[2][6:])
    path = [unb64(x, "the proof") for x in line[3:]]
    if len(extra) < 32 or any(len(h) != 32 for h in path):
        raise Wrong("not a proof of one record of any_log")
    point = Checkpoint(note)
    times = policy.times(point, now)
    if not log.included(number, point.size, log.entry_of(extra[:32], extra[32:]), point.root, path):
        raise No("the record is not line %d of the log of the checkpoint" % (number + 1))
    return point.origin, number + 1, extra[32:], times


def main(argv):
    p = argparse.ArgumentParser(description="public witnesses for the heads of any_log.py, and records that anybody can check offline")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("key", "cosign", "prove", "verify"):
        s = sub.add_parser(name)
        if name != "verify":
            s.add_argument("--state", required=True)
        if name in ("cosign", "verify"):
            s.add_argument("--policy", required=True)
        if name == "prove":
            s.add_argument("--line", type=int, required=True)
            s.add_argument("files", nargs="+")
        if name == "verify":
            s.add_argument("proof")
    a = p.parse_args(argv)

    def read(path):
        with open(path, "rb") as f:
            return f.read()
    try:
        if a.cmd == "key":
            print("log " + own_key(a.state, owner(a.state)["origin"], make=True)[1].text)
        elif a.cmd == "cosign":
            rc, text = cosign(a.state, Policy(read(a.policy)))
            print("\n".join(text))
            return rc
        elif a.cmd == "prove":
            sys.stdout.buffer.write(prove(a.state, a.line, a.files).encode("utf-8"))
        else:
            try:
                text = read(a.proof).decode("utf-8")
            except UnicodeDecodeError:
                raise Wrong("the proof is not UTF-8")
            origin, number, record, times = verify(Policy(read(a.policy)), text)
            print("line %d of %s" % (number, origin))
            for name, at in sorted(times.items(), key=lambda x: x[1]):
                print("  %s had seen it at %s" % (name, log.stamp(at)))
            print("  the record: %s" % json.dumps(record.decode("utf-8", "backslashreplace"), ensure_ascii=True))
        return 0
    except No as e:
        print("NO: %s" % e)
        return 1
    except (Wrong, OSError) as e:
        print("any_log_c2sp: %s" % e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
