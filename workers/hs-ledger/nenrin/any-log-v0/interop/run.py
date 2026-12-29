#!/usr/bin/env python3
"""any_log_c2sp.py against the witnesses other people run.

    python3 run.py       needs on PATH: litewitness, witnessctl, liteagent (filippo.io/torchwood), omniwitness, generate_keys
                         (github.com/transparency-dev/witness), check (./check, on torchwood's library), ssh-keygen

Four witnesses are started on this machine, two of each program, one with an Ed25519 key and one with an ML-DSA-44 key each.
A log grows before them, one record of it is checked by torchwood's reader and by ours, and then the log is changed."""
import base64
import hashlib
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import any_log as log              # noqa: E402
import any_log_c2sp as c           # noqa: E402

ORIGIN = "log.example/agent-actions"
W = tempfile.mkdtemp()
running, bad = [], []


def run(*a, **k):
    r = subprocess.run(a, cwd=W, capture_output=True, text=True, **k)
    if r.returncode:
        raise SystemExit("%s: exit %d\n%s%s" % (" ".join(a[:3]), r.returncode, r.stdout[-2000:], r.stderr[-2000:]))
    return r.stdout + r.stderr


def start(name, *a):
    out = open(os.path.join(W, name + ".log"), "w")
    running.append((name, subprocess.Popen(a, cwd=W, stdout=out, stderr=subprocess.STDOUT)))


def said(name):
    with open(os.path.join(W, name + ".log"), encoding="utf-8", errors="replace") as f:
        return f.read()


def until(what, f):
    for _ in range(150):
        try:
            v = f()
        except (OSError, AttributeError):
            v = None
        if v:
            return v
        time.sleep(0.2)
    raise SystemExit("%s: not there after 30 s\n%s" % (what, "\n".join("== %s\n%s" % (n, said(n)[-1500:]) for n, _p in running)))


def answers(port):
    """A POST that is no request: whatever comes back, somebody listens."""
    try:
        urllib.request.urlopen(urllib.request.Request("http://localhost:%d/add-checkpoint" % port, data=b"x"), timeout=2)
    except urllib.error.HTTPError:
        return True
    return True


def path(name):
    return os.path.join(W, name)


def write(name, text):
    with open(path(name), "w", encoding="utf-8", newline="") as f:
        f.write(text)
    return path(name)


def check(what, ok, more=""):
    print("%s   %s" % ("ok " if ok else "BAD", what))
    if not ok:
        bad.append(what)
        print(more)


def lite(name, kind, port, own):
    if kind == "ed25519":
        run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", name, "-f", path(name + ".pem"))
        finger = run("ssh-keygen", "-l", "-f", path(name + ".pem.pub")).split()[1]
    else:
        finger = re.search(r"SHA256:[A-Za-z0-9+/]{43}", run("witnessctl", "gen-witness-key", "-name", "lite.example/" + name, "-key-file", path(name + ".pem"))).group(0)
    run("witnessctl", "add-log", "-db", path(name + ".db"), "-origin", ORIGIN)
    run("witnessctl", "add-key", "-db", path(name + ".db"), "-origin", ORIGIN, "-key", own)
    start(name + "-agent", "liteagent", "-listen", path(name + ".sock"), "-key-file", path(name + ".pem"))
    until(name + "'s agent", lambda: os.path.exists(path(name + ".sock")))
    start(name, "litewitness", "-db", path(name + ".db"), "-ssh-agent", path(name + ".sock"), "-name", "lite.example/" + name, "-key", finger, "-listen", "localhost:%d" % port)
    return until(name + "'s key", lambda: re.search(r'vkeys="?([^"\s]+)', said(name)).group(1))


def omni(name, kind, port, own):
    run("generate_keys", "--origin", "omni.example/" + name, "--out_priv", path(name + ".sec"), "--out_pub", path(name + ".pub"), *(["--mldsa"] if kind == "mldsa" else []))
    logs = write(name + ".yaml", "Logs:\n  - Origin: %s\n    PublicKey: %s\n    URL: http://localhost:1/\n" % (ORIGIN, own))
    start(name, "omniwitness", "--listen", "localhost:%d" % port, "--metrics_listen", "", "--db_file", path(name + ".db"), "--private_key_path", path(name + ".sec"),
          "--additional_logs", logs, "--logtostderr")
    with open(path(name + ".pub"), encoding="utf-8") as f:
        return f.read().strip()


def grow(file, a, b):
    with open(file, "a", encoding="utf-8") as f:
        f.write("".join('{"n":%d,"tool":"read"}\n' % n for n in range(a, b)))


def foreign(policy, proof, record_key, record):
    r = subprocess.run(["check", policy, proof, log.entry_of(record_key, record).hex()], capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def main():
    file, state = path("actions.jsonl"), path("s")
    grow(file, 1, 301)
    log.head(state, ORIGIN, [file])
    own = c.own_key(state, ORIGIN, make=True)[1].text
    keys = [("LE", lite("le", "ed25519", 7381, own), 7381), ("LM", lite("lm", "mldsa", 7382, own), 7382),
            ("OE", omni("oe", "ed25519", 7383, own), 7383), ("OM", omni("om", "mldsa", 7384, own), 7384)]
    for name, _key, port in keys:
        until(name, lambda: answers(port))
    text = "log %s\n%sgroup all4 all LE LM OE OM\nquorum all4\n" % (own, "".join("witness %s %s http://localhost:%d\n" % k for k in keys))
    policy = write("policy", text)
    kinds = [k.kind for k, _u in c.Policy(text.encode()).witnesses.values()]
    check("two witnesses with Ed25519 and two with ML-DSA-44", kinds == [4, 6, 4, 6], str(kinds))
    at = 301
    for n in (0, 1, 7, 212, 1000):
        grow(file, at, at + n)
        at += n
        log.head(state, ORIGIN, [file])
        rc, out = c.cosign(state, c.Policy(text.encode()))
        check("%d lines: all four sign, and we check each signature" % (at - 1), rc == 0, "\n".join(out))
    os.unlink(os.path.join(state, "witnesses.json"))
    rc, out = c.cosign(state, c.Policy(text.encode()))
    check("asked with a size that is not theirs, each tells its own (409), and all four sign", rc == 0, "\n".join(out))
    for number in (1, 300, 301, at - 1):
        proof = c.prove(state, number, [file])
        _o, _n, record, times = c.verify(c.Policy(text.encode()), proof)
        where, extra = write("%d.tlog-proof" % number, proof), base64.b64decode(proof.split("\n")[1][6:])
        rc, out = foreign(policy, where, extra[:32], record)
        check("line %d: torchwood's reader takes the proof, and so does ours" % number, rc == 0 and out.split() == ["GOOD", extra.hex()] and len(times) == 4, out)
        rc, out = foreign(policy, where, extra[:32], record + b" ")
        check("line %d: another record under the same proof is refused" % number, rc == 1 and "REFUSED" in out, out)
    second = "log %s\n%s" % (c.vkey("log.example/another", c.ED25519, c.ed25519_public(b"2" * 32)), text)
    c.verify(c.Policy(second.encode()), proof)
    rc, out = foreign(write("policy2", second), where, extra[:32], record)
    print("note  a policy that names two logs, and tlog-policy takes a head signed by any one of them: we take the proof, torchwood %s" % ("too" if rc == 0 else "does not (%s)" % out.strip()))
    other, changed = path("s2"), path("changed.jsonl")
    with open(file, encoding="utf-8") as f, open(changed, "w", encoding="utf-8") as g:
        g.write(f.read().replace('"n":77,"tool":"read"', '"n":77,"tool":"list"'))
    grow(changed, at, at + 3)
    log.head(other, ORIGIN, [changed])
    for n in ("note.key", "witnesses.json"):
        with open(os.path.join(state, n), "rb") as f, open(os.path.join(other, n), "wb") as g:
            g.write(f.read())
    rc, out = c.cosign(other, c.Policy(text.encode()))
    check("one record changed and the heads made again: none of the four signs", rc == 1 and sum("it answered 422" in x for x in out) == 4, "\n".join(out))
    for n in ("litewitness", "omniwitness"):
        print("%s sha256 %s" % (n, hashlib.sha256(open(run("which", n).strip(), "rb").read()).hexdigest()))


try:
    main()
finally:
    for _n, p in reversed(running):
        p.terminate()
    for n, p in running:
        p.wait(20)
        if bad:
            print("== %s\n%s" % (n, said(n)[-3000:]))
print("INTEROP_%s" % ("BAD: %d" % len(bad) if bad else "OK"))
sys.exit(1 if bad else 0)
