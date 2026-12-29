#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
any_log.py: let somebody outside hold your log to what it was, without showing them the log.

You keep a log: one record a line, in files that only grow (the actions of an AI agent, an export of an audit log, anything).
You can change it, and nobody outside can tell. This file closes that, in three roles. One file, Python 3.9 or later,
nothing to install.

  the owner    any_log.py head --state DIR --origin NAME FILE...
                 reads the new lines and adds one line to DIR/heads.jsonl: how many lines, one hash over all of them, and the
                 proof that the lines of the head before are still the beginning. Put heads.jsonl where the witness can read
                 it. It holds counts, times and hashes and nothing of your log. DIR/salt stays with you.
  the witness  any_log.py witness --kept DIR SOURCE           (SOURCE: a path or an https address of heads.jsonl)
                 checks each new head against the last one it kept, and keeps it. A log that was cut, changed or begun again
                 has no proof, and the witness says so without ever having seen a line.
  the auditor  any_log.py audit --state DIR --kept DIR FILE... (with the log and the salt, on the owner's machine)
                 makes the hash again at every size the witness kept. A difference names the lines it lies in and the time
                 from which on it can be shown.
  one record   any_log.py show --state DIR --line N FILE...   writes the record of one line and its proof
               any_log.py check-line --kept DIR SHOWN.json    anyone: that record was line N when the witness read the log

The tree is the one of RFC 6962 (Certificate Transparency). Each entry of it is HMAC-SHA256(k, line), where k is made from the
salt and the line's number, so that nobody can guess a line from the hashes, and showing one record gives away no other.

Exit codes: 0 good, 1 it differs, 2 something could not be read or the command was wrong.
What it does not show: that a line is true; a record that was never written; a change made before the first head that holds
the line. How often the witness reads is how long that is.
"""
import argparse
import contextlib
import hashlib
import hmac
import json
import os
import re
import sys
import time
import urllib.request

HEAD, KEPT, SHOWN = "any-log-head-v0", "any-log-kept-v0", "any-log-shown-v0"
EMPTY = hashlib.sha256(b"").digest()
HEX = re.compile(r"^[0-9a-f]{64}\Z")


class Wrong(Exception):
    """The input is not what the command needs."""


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def canonical(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def stamp(now=None):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))


# ------------------------------------------------------------------------------- the tree of RFC 6962
def leaf(entry):
    return hashlib.sha256(b"\0" + entry).digest()


def node(left, right):
    return hashlib.sha256(b"\1" + left + right).digest()


def split(n):
    """The largest power of two below n."""
    return 1 << ((n - 1).bit_length() - 1)


class Tree:
    """The complete nodes, one file for each level (level 0 holds the leaves), 32 bytes a node, only ever added to.
    A head and a proof read a few dozen nodes however long the log is."""

    def __init__(self, path, size):
        self.path, self.size, self.files = path, size, {}
        os.makedirs(path, exist_ok=True)
        for name in os.listdir(path):       # what a broken run left behind the last head is cut off
            level = int(name)
            if os.path.getsize(os.path.join(path, name)) < (size >> level) * 32:
                raise Wrong("the state is damaged: level %d of the tree is too short" % level)
            with open(os.path.join(path, name), "r+b") as f:
                f.truncate((size >> level) * 32)

    def file(self, level):
        if level not in self.files:
            self.files[level] = open(os.path.join(self.path, str(level)), "a+b")
        return self.files[level]

    def add(self, entry):
        h, level, at = leaf(entry), 0, self.size
        self.file(0).write(h)
        while at & 1:
            h = node(self.get(level, at - 1), h)
            level, at = level + 1, at >> 1
            self.file(level).write(h)
        self.size += 1

    def get(self, level, index):
        f = self.file(level)
        f.flush()
        f.seek(index * 32)
        return f.read(32)

    def root(self, lo, hi):
        """The hash of the leaves lo to hi, where lo is a multiple of a power of two that is at least hi - lo."""
        n = hi - lo
        if n == 0:
            return EMPTY
        if n & (n - 1) == 0:
            level = n.bit_length() - 1
            return self.get(level, lo >> level)
        k = split(n)
        return node(self.root(lo, lo + k), self.root(lo + k, hi))

    def consistency(self, m, n):
        def sub(m, lo, hi, whole):
            if m == hi - lo:
                return [] if whole else [self.root(lo, hi)]
            k = split(hi - lo)
            if m <= k:
                return sub(m, lo, lo + k, whole) + [self.root(lo + k, hi)]
            return sub(m - k, lo + k, hi, False) + [self.root(lo, lo + k)]
        return sub(m, 0, n, True) if 0 < m < n else []

    def inclusion(self, i, n):
        def sub(i, lo, hi):
            if hi - lo == 1:
                return []
            k = split(hi - lo)
            return sub(i, lo, lo + k) + [self.root(lo + k, hi)] if i < k else sub(i - k, lo + k, hi) + [self.root(lo, lo + k)]
        return sub(i, 0, n)

    def close(self):
        for f in self.files.values():
            f.flush()
            os.fsync(f.fileno())
            f.close()
        self.files = {}


def consistent(m, root_m, n, root_n, proof):
    """RFC 9162, 2.1.4.2: the tree of m leaves is the beginning of the tree of n leaves."""
    if m > n or (m == n and (proof or root_m != root_n)):
        return False
    if m == n:
        return True
    if m == 0:
        return not proof and root_m == EMPTY
    path = ([root_m] if m & (m - 1) == 0 else []) + list(proof)
    if not path:
        return False
    fn, sn = m - 1, n - 1
    while fn & 1:
        fn, sn = fn >> 1, sn >> 1
    fr = sr = path[0]
    for c in path[1:]:
        if sn == 0:
            return False
        if fn & 1 or fn == sn:
            fr, sr = node(c, fr), node(c, sr)
            while fn and not fn & 1:
                fn, sn = fn >> 1, sn >> 1
        else:
            sr = node(sr, c)
        fn, sn = fn >> 1, sn >> 1
    return sn == 0 and fr == root_m and sr == root_n


def included(i, n, entry, root, proof):
    """RFC 9162, 2.1.3.2: entry is leaf i of the tree of n leaves."""
    if not 0 <= i < n:
        return False
    fn, sn, r = i, n - 1, leaf(entry)
    for p in proof:
        if sn == 0:
            return False
        if fn & 1 or fn == sn:
            r = node(p, r)
            while fn and not fn & 1:
                fn, sn = fn >> 1, sn >> 1
        else:
            r = node(r, p)
        fn, sn = fn >> 1, sn >> 1
    return sn == 0 and r == root


# ------------------------------------------------------------------------------- the owner
def line_key(salt, i):
    return hmac.new(salt, b"any-log-v0 line %d" % i, hashlib.sha256).digest()


def entry_of(key, line):
    return hmac.new(key, line, hashlib.sha256).digest()


def read_json(path, what):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        raise Wrong("%s cannot be read (%s)" % (what, e))


def read_heads(text):
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        try:
            h = json.loads(line)
            ok = h["schema"] == HEAD and isinstance(h["origin"], str) and all(type(h[k]) is int and h[k] >= 0 for k in ("size", "from")) \
                and HEX.match(h["root"]) and isinstance(h["at"], str) and len(h["proof"]) <= 130 and all(HEX.match(p) for p in h["proof"])
        except (ValueError, KeyError, TypeError):
            ok = False
        if not ok:
            raise Wrong("line %d of the heads is not a head" % n)
        out.append(h)
    return out


def write(path, text):
    """All of it or nothing."""
    with open(path + ".new", "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".new", path)


@contextlib.contextmanager
def alone(state):
    """One run at a time on one state."""
    path = os.path.join(state, "lock")
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise Wrong("another run holds %s; when there is none, a run was broken off: take the file away" % path)
    try:
        yield
    finally:
        os.close(fd)
        os.unlink(path)


def head(state, origin, files, now=None):
    """Take the new lines in and write the next head. (the head, or None when there is no new line)."""
    os.makedirs(state, mode=0o700, exist_ok=True)
    with alone(state):
        salt_path, where, heads_path = (os.path.join(state, x) for x in ("salt", "state.json", "heads.jsonl"))
        if not os.path.exists(where):
            if os.path.exists(salt_path):
                raise Wrong("%s has a salt and no state.json" % state)
            with open(os.open(salt_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
                f.write(os.urandom(32))
            st = {"origin": origin, "size": 0, "files": [], "offset": 0, "heads": 0, "last": None}
        else:
            st = read_json(where, "the state")
        if st["origin"] != origin:
            raise Wrong("this state is of the log %r" % st["origin"])
        names = [os.path.basename(f) for f in files]
        if len(set(names)) != len(names) or names[:len(st["files"])] != st["files"]:
            raise Wrong("give the files in the order of the log, the ones already read first: %s" % ", ".join(st["files"]))
        with open(salt_path, "rb") as f:
            salt = f.read()
        kept = []
        if os.path.exists(heads_path):
            with open(heads_path, encoding="utf-8") as f:
                kept = f.read().splitlines()
        if st["last"] and len(kept) == st["heads"] - 1:         # broken off after the state was written: write its head now
            kept.append(canonical(st["last"]))
            write(heads_path, "".join(x + "\n" for x in kept))
        if len(kept) != st["heads"] or (kept and kept[-1] != canonical(st["last"])):
            raise Wrong("heads.jsonl is not the one this state wrote")
        before = st["last"] or {"size": 0}
        tree = Tree(os.path.join(state, "tree"), st["size"])
        at, offset = max(0, len(st["files"]) - 1), st["offset"]
        for number in range(at, len(files)):
            offset = offset if number == at else 0
            with open(files[number], "rb") as f:
                if os.fstat(f.fileno()).st_size < offset:
                    raise Wrong("%s is shorter than when it was last read" % files[number])
                f.seek(offset)
                for raw in f:
                    if not raw.endswith(b"\n"):
                        if number < len(files) - 1:
                            raise Wrong("%s ends in the middle of a line and another file comes after it" % files[number])
                        break
                    tree.add(entry_of(line_key(salt, tree.size), raw[:-1]))
                    offset += len(raw)
        new = {"schema": HEAD, "origin": origin, "size": tree.size, "root": tree.root(0, tree.size).hex(), "at": stamp(now),
               "from": before["size"], "proof": [p.hex() for p in tree.consistency(before["size"], tree.size)]}
        tree.close()
        if kept and tree.size == before["size"]:
            return None
        # the state first, with the head in it, then the list: a run broken off between the two loses nothing
        write(where, json.dumps(dict(st, size=tree.size, files=names, offset=offset, heads=len(kept) + 1, last=new)))
        write(heads_path, "".join(x + "\n" for x in kept + [canonical(new)]))
        return new


# ------------------------------------------------------------------------------- the witness
def fetch(source):
    if not re.match(r"^https?://", source):
        try:
            with open(source, encoding="utf-8") as f:
                return f.read()
        except OSError as e:
            raise Wrong("%s cannot be read (%s)" % (source, e))
    if source.startswith("http://"):
        raise Wrong("the heads are read over https")
    try:
        with urllib.request.urlopen(urllib.request.Request(source, headers={"user-agent": "any-log/0"}), timeout=40) as r:
            return r.read(64 << 20).decode("utf-8")
    except Exception as e:
        raise Wrong("%s cannot be read (%s)" % (source, type(e).__name__))


def kept_files(kept):
    """[(name, kept file)], oldest first; Wrong when their chain is broken."""
    out, previous = [], None
    for name in sorted(os.listdir(kept)) if os.path.isdir(kept) else []:
        if not re.match(r"^[0-9]{8}\.json\Z", name):
            continue
        with open(os.path.join(kept, name), "rb") as f:
            body = f.read()
        k = json.loads(body)
        if k.get("schema") != KEPT or k["previous_sha256"] != previous or name != "%08d.json" % (len(out) + 1):
            raise Wrong("%s is not the next of the kept files" % name)
        previous = sha256(body)
        out.append((name, k, previous))
    return out


def next_heads(last, heads):
    """(the heads behind the last kept one, None) or ([], what is wrong). last is None at the first reading."""
    if last is None:
        behind = heads
    else:
        same = [i for i, h in enumerate(heads) if h["size"] == last["size"] and h["root"] == last["root"] and h["origin"] == last["origin"]]
        if not same:
            return [], "the log no longer has the head of %d lines that was read before (%s)" % (last["size"], last["root"])
        behind = heads[same[-1] + 1:]
    before = last or {"size": 0, "root": EMPTY.hex(), "origin": heads[0]["origin"] if heads else ""}
    for h in behind:
        proof = [bytes.fromhex(p) for p in h["proof"]]
        if h["origin"] != before["origin"] or h["from"] != before["size"] or h["size"] <= before["size"] and (last or before["size"]) \
                or not consistent(before["size"], bytes.fromhex(before["root"]), h["size"], bytes.fromhex(h["root"]), proof):
            return [], "the head of %d lines does not prove that the %d lines before it are still there" % (h["size"], before["size"])
        before = h
    return behind, None


def witness(kept, source, now=None, run=None):
    """(exit code, name of the file written or None, what to print)."""
    text = fetch(source)
    files = kept_files(kept)
    last = next((k["heads"][-1] for _n, k, _s in reversed(files) if k["heads"]), None)
    try:
        heads = read_heads(text)
        new, wrong = next_heads(last, heads)
    except Wrong as e:
        new, wrong = [], str(e)
    if not new and not wrong:
        return 0, None, ["nothing new since %s lines" % (last["size"] if last else 0)]
    if wrong and files and files[-1][1].get("differs") == wrong:
        return 1, None, ["DIFFERS, as before: " + wrong]
    k = {"schema": KEPT, "read_at": stamp(now), "source": source if source.startswith("https://") else os.path.basename(source),
         "previous_sha256": files[-1][2] if files else None, "heads": new, "run": run}
    if wrong:
        k.update(differs=wrong, served=text[-65536:])
    name = "%08d.json" % (len(files) + 1)
    os.makedirs(kept, exist_ok=True)
    with open(os.path.join(kept, name), "x", encoding="utf-8") as f:
        f.write(canonical(k) + "\n")
    return (1, name, ["DIFFERS: " + wrong]) if wrong else (0, name, ["%d lines, %s, kept at %s" % (new[-1]["size"], new[-1]["root"], k["read_at"])])


# ------------------------------------------------------------------------------- the auditor, and one record
def all_lines(files):
    for number, path in enumerate(files):
        with open(path, "rb") as f:
            for raw in f:
                if raw.endswith(b"\n"):
                    yield raw[:-1]


def salt_of(state):
    try:
        with open(os.path.join(state, "salt"), "rb") as f:
            salt = f.read()
    except OSError as e:
        raise Wrong("the salt cannot be read (%s)" % e)
    if len(salt) != 32:
        raise Wrong("the salt is not 32 bytes")
    return salt


class Peaks:
    """The hash over a growing list of leaves, in memory: enough to make every root again in one reading."""

    def __init__(self):
        self.size, self.peaks = 0, []

    def add(self, entry):
        h, at = leaf(entry), self.size
        while at & 1:
            h, at = node(self.peaks.pop(), h), at >> 1
        self.peaks.append(h)
        self.size += 1

    def root(self):
        r = None
        for p in reversed(self.peaks):
            r = p if r is None else node(p, r)
        return r or EMPTY


def audit(state, kept, files):
    salt, tree, good, out = salt_of(state), Peaks(), None, []
    seen = [(h, k["read_at"], name) for name, k, _s in kept_files(kept) for h in k["heads"]]
    if not seen:
        raise Wrong("the witness has kept no head yet")
    out += ["%s: the witness read a log that differed: %s" % (name, k["differs"]) for name, k, _s in kept_files(kept) if "differs" in k]
    waiting = list(seen)
    lines = all_lines(files)
    while waiting:
        h, at, name = waiting[0]
        while tree.size < h["size"]:
            line = next(lines, None)
            if line is None:
                break
            tree.add(entry_of(line_key(salt, tree.size), line))
        if tree.size < h["size"]:
            out.append("the log has %d lines, and the witness saw %d at %s (%s)" % (tree.size, h["size"], at, name))
            break
        if tree.root().hex() != h["root"]:
            out.append("a line between %d and %d is not what it was when the witness read the log at %s (%s)" % ((good or 0) + 1, h["size"], at, name))
            break
        good = h["size"]
        waiting.pop(0)
    if out:
        return 1, out
    return 0, ["the first %d lines are the lines the witness held, in %d heads from %s to %s" % (good, len(seen), seen[0][1], seen[-1][1])]


def show(state, number, files):
    """The record of line number (from 1) with its proof under the newest head of the state."""
    st, salt = read_json(os.path.join(state, "state.json"), "the state"), salt_of(state)
    if not 1 <= number <= st["size"]:
        raise Wrong("the newest head has the lines 1 to %d" % st["size"])
    line = next((x for i, x in enumerate(all_lines(files), 1) if i == number), None)
    if line is None:
        raise Wrong("the files have no line %d" % number)
    with alone(state):
        tree = Tree(os.path.join(state, "tree"), st["size"])
        key = line_key(salt, number - 1)
        root, proof = tree.root(0, st["size"]), tree.inclusion(number - 1, st["size"])
        tree.close()
    if not included(number - 1, st["size"], entry_of(key, line), root, proof):
        raise Wrong("line %d of the files is not the line that was taken in" % number)
    return {"schema": SHOWN, "origin": st["origin"], "line": number, "record": line.decode("utf-8", "surrogateescape"), "key": key.hex(),
            "size": st["size"], "root": root.hex(), "proof": [p.hex() for p in proof]}


def check_line(kept, shown):
    try:
        entry = entry_of(bytes.fromhex(shown["key"]), shown["record"].encode("utf-8", "surrogateescape"))
        good = shown["schema"] == SHOWN and included(shown["line"] - 1, shown["size"], entry, bytes.fromhex(shown["root"]), [bytes.fromhex(p) for p in shown["proof"]])
    except (KeyError, TypeError, ValueError, AttributeError):
        raise Wrong("this is not a shown record")
    if not good:
        return 1, ["the record is not line %s of the head it names" % shown["line"]]
    at = [k["read_at"] for _n, k, _s in kept_files(kept) for h in k["heads"] if (h["size"], h["root"], h["origin"]) == (shown["size"], shown["root"], shown["origin"])]
    if not at:
        return 1, ["the witness has not kept the head of %d lines this record names" % shown["size"]]
    return 0, ["line %d of %s, as the log stood when the witness read it at %s" % (shown["line"], shown["origin"], at[0])]


def main(argv):
    p = argparse.ArgumentParser(description="hold a log to what it was, from outside, without seeing it")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("head", "witness", "audit", "show", "check-line"):
        s = sub.add_parser(name)
        if name in ("head", "audit", "show"):
            s.add_argument("--state", required=True)
        if name in ("witness", "audit", "check-line"):
            s.add_argument("--kept", required=True)
        if name == "head":
            s.add_argument("--origin", required=True)
        if name == "show":
            s.add_argument("--line", type=int, required=True)
        s.add_argument(*(["source"] if name == "witness" else ["shown"] if name == "check-line" else ["files"]), **({} if name in ("witness", "check-line") else {"nargs": "+"}))
    a = p.parse_args(argv)
    try:
        if a.cmd == "head":
            h = head(a.state, a.origin, a.files)
            print("%d lines, %s" % (h["size"], h["root"]) if h else "no new line")
            return 0
        if a.cmd == "show":
            print(json.dumps(show(a.state, a.line, a.files), indent=1, ensure_ascii=True))
            return 0
        if a.cmd == "witness":
            env = os.environ.get
            run = {"repository": env("GITHUB_REPOSITORY"), "id": env("GITHUB_RUN_ID"), "attempt": env("GITHUB_RUN_ATTEMPT"), "commit": env("GITHUB_SHA")} if env("GITHUB_RUN_ID") else None
            rc, name, text = witness(a.kept, a.source, run=run)
            text = text + ["written=" + (name or "")]
        elif a.cmd == "audit":
            rc, text = audit(a.state, a.kept, a.files)
        else:
            rc, text = check_line(a.kept, read_json(a.shown, a.shown))
        print("\n".join(text))
        return rc
    except Wrong as e:
        print("any_log: %s" % e, file=sys.stderr)
        return 2
    except OSError as e:
        print("any_log: %s" % e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
