#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""any_log_test.py: any_log.py against the published test tree of Certificate Transparency, against a second way of making the
same tree, and against an owner who changes the log. No network."""
import contextlib
import hashlib
import io
import json
import os
import random
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import any_log as A  # noqa: E402

bad = count = 0


def say(ok, text, detail=""):
    global bad, count
    count += 1
    bad += not ok
    print("%s  %s%s" % ("ok  " if ok else "FAIL", text, "" if ok else "   " + str(detail)[:400]))


def naive(entries):
    """The definition in RFC 6962, 2.1, word for word."""
    if not entries:
        return hashlib.sha256(b"").digest()
    if len(entries) == 1:
        return hashlib.sha256(b"\0" + entries[0]).digest()
    k = 1
    while k * 2 < len(entries):
        k *= 2
    return hashlib.sha256(b"\1" + naive(entries[:k]) + naive(entries[k:])).digest()


def tree_of(d, entries):
    t = A.Tree(d, 0)
    for e in entries:
        t.add(e)
    return t


# the eight leaves and the roots that the Certificate Transparency code has tested itself with since 2012
CT = [bytes.fromhex(x) for x in ("", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f")]
CT_ROOTS = ("6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d", "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
            "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77", "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
            "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4", "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
            "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c", "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328")

with tempfile.TemporaryDirectory() as d:
    t = tree_of(os.path.join(d, "ct"), CT)
    say(tuple(t.root(0, n).hex() for n in range(1, 9)) == CT_ROOTS, "the eight roots of the Certificate Transparency test tree")
    t.close()
    N = 70
    entries = [os.urandom(random.randrange(40)) for _ in range(N)]
    t = tree_of(os.path.join(d, "t"), entries)
    roots = [naive(entries[:n]) for n in range(N + 1)]
    say(all(t.root(0, n) == roots[n] for n in range(N + 1)), "every root up to %d lines is the definition's" % N)
    good = wrong = 0
    for n in range(N + 1):
        for m in range(n + 1):
            p = t.consistency(m, n)
            good += A.consistent(m, roots[m], n, roots[n], p)
            for q, rm, rn in ((p[:-1], roots[m], roots[n]) if p else (p + [os.urandom(32)], roots[m], roots[n]), (p + [os.urandom(32)], roots[m], roots[n]),
                              ([os.urandom(32)] + p[1:], roots[m], roots[n]) if p else (p, roots[m], os.urandom(32)) if m else (p, os.urandom(32), roots[n]),
                              (p, os.urandom(32), roots[n]), (p, roots[m], os.urandom(32)) if m else (p, os.urandom(32), roots[n])):
                wrong += A.consistent(m, rm, n, rn, q)
    say(good == (N + 1) * (N + 2) // 2 and wrong == 0, "all %d consistency proofs hold, and none of them with a hash changed, left out or added" % good, wrong)
    good = wrong = 0
    for n in range(1, N + 1):
        for i in range(n):
            p = t.inclusion(i, n)
            good += A.included(i, n, entries[i], roots[n], p)
            wrong += A.included(i, n, entries[i] + b"x", roots[n], p) + A.included(i, n, entries[i], roots[n], p + [os.urandom(32)]) \
                + (n > 1 and A.included((i + 1) % n, n, entries[i], roots[n], p)) + (len(p) > 0 and A.included(i, n, entries[i], roots[n], p[:-1]))
    say(good == N * (N + 1) // 2 and wrong == 0, "all %d inclusion proofs hold, and none for another line, another number or another proof" % good, wrong)
    t.close()


class World:
    """An owner's log in one directory, the witness's files in another."""

    def __init__(self, d, name="log"):
        self.d, self.state, self.kept = d, os.path.join(d, name + ".state"), os.path.join(d, name + ".kept")
        self.files = [os.path.join(d, name + ".1")]
        open(self.files[0], "wb").close()
        self.clock = 1_800_000_000

    def write(self, *lines, end=b"\n"):
        with open(self.files[-1], "ab") as f:
            f.write(b"\n".join(x if isinstance(x, bytes) else x.encode() for x in lines) + end)

    def head(self):
        self.clock += 3600
        return A.head(self.state, "example.com/agent", self.files, self.clock)

    def see(self, source=None):
        self.clock += 60
        return A.witness(self.kept, source or os.path.join(self.state, "heads.jsonl"), self.clock)

    def audit(self, files=None):
        return A.audit(self.state, self.kept, files or self.files)


def fails(call, want):
    try:
        call()
    except A.Wrong as e:
        return want in str(e)
    return False


with tempfile.TemporaryDirectory() as d:
    w = World(d)
    w.write("a", "b", "c")
    w.head()
    first = w.see()
    w.write("d", "", "日本語の行", b"\xff\xfe not utf-8", "c")
    w.write("half a line", end=b"")
    h = w.head()
    say(first[0] == 0 and h["size"] == 8 and h["from"] == 3 and w.see()[0] == 0, "a log that grows: a line without an end waits")
    w.write(" and the rest")
    w.files.append(os.path.join(d, "log.2"))
    w.write("in the second file")
    h = w.head()
    say(h["size"] == 10 and w.head() is None and w.see()[0] == 0 and w.see()[1] is None, "a second file, no new line, and nothing kept when nothing is new")
    rc, text = w.audit()
    say(rc == 0 and text == ["the first 10 lines are the lines the witness held, in 3 heads from 2027-01-15T09:01:00Z to 2027-01-15T12:03:00Z"], "the audit of the honest log", text)
    say(len(open(os.path.join(w.kept, "00000001.json")).read().splitlines()) == 1 and "half a line" not in open(os.path.join(w.state, "heads.jsonl"), encoding="utf-8").read(), "nothing of the log is in the heads")

    # one record, shown to somebody who has nothing but it and the witness's files
    for n, want in ((1, "a"), (6, "日本語の行"), (9, "half a line and the rest"), (10, "in the second file")):
        shown = json.loads(json.dumps(A.show(w.state, n, w.files)))
        rc, text = A.check_line(w.kept, shown)
        say(rc == 0 and shown["record"] == want and text[0].startswith("line %d of example.com/agent" % n), "line %d shown alone and checked" % n, text)
    shown = json.loads(json.dumps(A.show(w.state, 7, w.files), ensure_ascii=True))
    say(A.check_line(w.kept, shown)[0] == 0, "a line that is not UTF-8, too")
    say(A.check_line(w.kept, dict(shown, record="x"))[0] == 1 and A.check_line(w.kept, dict(shown, line=6))[0] == 1
        and A.check_line(w.kept, dict(shown, size=9))[0] == 1 and A.check_line(w.kept, dict(shown, key="0" * 64))[0] == 1, "another record, number, size or key is refused")
    a, b = (A.show(w.state, n, w.files) for n in (3, 8))
    say(a["record"] == b["record"] == "c" and A.entry_of(bytes.fromhex(a["key"]), b"c") != A.entry_of(bytes.fromhex(b["key"]), b"c"),
        "two equal lines have different hashes, so a guess cannot be tried")
    salt = open(os.path.join(w.state, "salt"), "rb").read()
    say(len(salt) == 32 and os.stat(os.path.join(w.state, "salt")).st_mode & 0o77 == 0, "the salt is the owner's alone")

    # an owner who changes the log, and keeps the heads as they were: the audit
    whole = [open(f, "rb").read() for f in w.files]

    def changed(how):
        out = []
        for i, body in enumerate(how(list(whole))):
            p = os.path.join(d, "changed.%d" % (i + 1))
            with open(p, "wb") as f:
                f.write(body)
            out.append(p)
        return w.audit(out)
    for text, how, want in (
            ("a line changed", lambda x: [x[0].replace(b"b\n", b"B\n", 1), x[1]], "a line between 1 and 3 is not what it was when the witness read the log at 2027-01-15T09:01:00Z"),
            ("a line taken out", lambda x: [x[0].replace(b"d\n", b"", 1), x[1]], "a line between 4 and 8"),
            ("a line put in", lambda x: [x[0].replace(b"d\n", b"d\nD\n", 1), x[1]], "a line between 4 and 8"),
            ("two lines exchanged", lambda x: [x[0].replace(b"a\nb\n", b"b\na\n", 1), x[1]], "a line between 1 and 3"),
            ("the end cut off", lambda x: [x[0], b""], "the log has 9 lines, and the witness saw 10"),
            ("the last line changed", lambda x: [x[0], x[1].upper()], "a line between 9 and 10")):
        rc, got = changed(how)
        say(rc == 1 and any(want in g for g in got), "%s: %s" % (text, got[0]), got)
    w.write("a line nobody has witnessed yet")
    say(w.audit()[0] == 0, "a line behind the last head is no difference")

    # an owner who makes the heads again to fit the changed log: the witness
    def again(change, name):
        o = World(d, name)
        lines = [x for body in whole for x in body.split(b"\n")[:-1]]
        o.write(*change(lines)[:3])
        o.head()
        o.write(*change(lines)[3:])
        o.head()
        with open(os.path.join(o.state, "heads.jsonl"), encoding="utf-8") as f:
            return f.read()

    def seen(text, name):
        p = os.path.join(d, name)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return w.see(p)
    before = len(os.listdir(w.kept))
    rc, name, text = seen(again(lambda x: [b"A"] + x[1:], "n1"), "h1")
    say(rc == 1 and "no longer has the head of 10 lines" in text[0], "a log begun again with one line changed: %s" % text[0])
    kept = json.loads(open(os.path.join(w.kept, name), encoding="utf-8").read())
    say("served" in kept and seen(again(lambda x: [b"A"] + x[1:], "n1b"), "h1")[1:] == (None, ["DIFFERS, as before: " + kept["differs"]]), "what was served is kept, and said once")
    honest = open(os.path.join(w.state, "heads.jsonl"), encoding="utf-8").read()
    rc, name, text = seen(honest, "h2")
    say(rc == 0 and name is None, "the honest heads again: nothing new")
    say(w.audit()[0] == 1, "and the audit still says that a changed log was shown")
    fake = json.loads(honest.splitlines()[-1])
    for text, change in (("a head without its proof", dict(proof=[])), ("a head that says it follows another", dict(**{"from": 8})), ("a head of fewer lines", dict(size=5)),
                         ("a head with another root", dict(root="0" * 64)), ("a head of another log", dict(origin="example.com/other"))):
        new = dict(fake, **{"from": 10, "size": 11, "proof": fake["proof"]}, **{k: v for k, v in change.items() if k not in ("from", "size", "proof")})
        new.update(change)
        rc, name, got = seen(honest + A.canonical(new) + "\n", "h3")
        say(rc == 1, "%s: %s" % (text, got[0][:110]))
    rc, name, got = seen("{}\n", "h4")
    say(rc == 1 and "is not a head" in got[0], "something else at the address")
    say(fails(lambda: w.see(os.path.join(d, "nothing")), "cannot be read") and fails(lambda: w.see("http://127.0.0.1/heads.jsonl"), "over https"), "an address that does not answer is not a difference")
    os.unlink(os.path.join(w.kept, "00000002.json"))
    say(fails(lambda: w.audit(), "is not the next of the kept files"), "a kept file taken away")

with tempfile.TemporaryDirectory() as d:
    w = World(d)
    w.write("a", "b", "c")
    w.head()
    say(fails(lambda: A.head(w.state, "another", w.files), "is of the log") and fails(lambda: A.head(w.state, "example.com/agent", []), "in the order of the log"), "a state is used for its own log and files only")
    w.write("d")
    # broken off at each place: the next run ends at the same head as if nothing had happened
    real, results = A.write, set()
    for stop in (0, 1, 2):
        o = World(d, "s%d" % stop)
        o.write("a", "b", "c")
        o.head()
        o.see()
        o.write("d", "e")
        calls = []

        def broken(path, text):
            calls.append(path)
            if len(calls) > stop:
                raise KeyboardInterrupt
            real(path, text)
        A.write = broken
        try:
            o.head()
        except KeyboardInterrupt:
            pass
        A.write = real
        o.write("f")
        h = o.head()
        results.add((h["size"], o.see()[0], o.audit()[0]))
    say(results == {(6, 0, 0)}, "a run broken off before, between and after its two writes", results)
    open(os.path.join(w.state, "lock"), "w").close()
    say(fails(w.head, "another run holds"), "two runs at once")
    os.unlink(os.path.join(w.state, "lock"))
    with open(w.files[0], "wb") as f:
        f.write(b"a\n")
    say(fails(w.head, "is shorter than"), "the owner's own file cut short is said at once")
    with contextlib.redirect_stderr(io.StringIO()) as err, contextlib.redirect_stdout(io.StringIO()) as out:
        codes = [A.main(x) for x in (["head", "--state", w.state, "--origin", "example.com/agent", w.files[0]], ["witness", "--kept", w.kept, os.path.join(w.state, "heads.jsonl")],
                                     ["audit", "--state", w.state, "--kept", w.kept, w.files[0]])]
    say(codes == [2, 0, 1] and "written=00000001.json" in out.getvalue(), "the exit codes of the command", (codes, out.getvalue(), err.getvalue()))

    big, n, begun = World(d, "big"), 20000, time.time()
    big.write(*("%d %s" % (i, "x" * 100) for i in range(n)))
    big.head()
    big.see()
    big.write("one more")
    t0 = time.time()
    h = big.head()
    say(h["size"] == n + 1 and len(h["proof"]) < 20 and big.see()[0] == 0 and big.audit()[0] == 0,
        "%d lines; the proof of the next head has %d hashes (%.1f s in all, %.3f s for the last head)" % (n, len(h["proof"]), time.time() - begun, time.time() - t0))

print("ANY_LOG_OK (%d)" % count if not bad else "%d of %d FAILED" % (bad, count))
sys.exit(1 if bad else 0)
