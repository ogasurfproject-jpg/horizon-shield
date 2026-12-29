#!/usr/bin/env python3
"""python3 any_log_c2sp_test.py: no network, nothing to install. The witness below is written from c2sp.org/tlog-witness, not from
any_log_c2sp.py; only the signature arithmetic is shared, and that is held to RFC 8032's vectors and to one signature OpenSSL made."""
import base64
import contextlib
import hashlib
import io
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import any_log as log              # noqa: E402
import any_log_c2sp as c           # noqa: E402

done = 0


def check(what, ok):
    global done
    if not ok:
        raise SystemExit("NOT OK: " + what)
    done += 1
    print("ok   " + what)


def fails(kind, f, *a, **k):
    try:
        f(*a, **k)
    except kind as e:
        return str(e) or "-"
    return ""


# ---- the arithmetic
RFC8032 = [("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"),
           ("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb", "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"),
           ("c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7", "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82",
            "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a")]
v = [[bytes.fromhex(x) for x in t] for t in RFC8032]
check("Ed25519: the three vectors of RFC 8032, 7.1, made and checked", all(c.ed25519_public(s) == p and c.ed25519_sign(s, m) == g and c.ed25519_good(p, m, g) for s, p, m, g in v))
check("Ed25519: a changed message, key or signature, and S + L, are refused",
      not any(c.ed25519_good(p, m + b"x", g) or c.ed25519_good(g[:32], m, g) or c.ed25519_good(p, m, g[:63] + bytes([g[63] ^ 1]))
              or c.ed25519_good(p, m, g[:32] + (int.from_bytes(g[32:], "little") + c.ORDER).to_bytes(32, "little")) for _s, p, m, g in v))
five = c._bytes(c._mul(5, c.BASE)) + (5).to_bytes(32, "little")           # a signature under the identity, made without a secret
le = lambda n: n.to_bytes(32, "little")                                    # noqa: E731
check("Ed25519: a point written in a second way, and a y that is no point, are refused", c.ed25519_good(le(1), b"any", five)
      and not any(c.ed25519_good(x, b"any", five) for x in (le(c.P + 1), le(1 << 255 | 1), le(2))))
check("a key under which anybody can sign is not taken into a policy", all("anybody can sign" in fails(c.Wrong, c.Key, c.vkey("a.example", 4, x), (4,)) for x in (le(1), le(0), le(c.P - 1), le(2))))
key = c.Key("example.com/foo+530d903a+AekyeRrm56hApGFkyQR4ZCbV54Id2LKaANYcrnKv3U2k", (c.ED25519,))
sig = base64.b64decode("Uw2QOkn8srV1yJGh2VYRlL1Tnagv1YEq6TfXppzi2ONncAlTgK7Ztg1ERYNZXsYjOBH3mFXmRKuwHjG1Yu72IneyaQM=")
check("the signed note of the signed-note specification", sig[:4] == key.id and c.ed25519_good(key.public, b"This is an example message.\n", sig[4:]))
with open(os.path.join(HERE, "fixtures", "mldsa44.json"), encoding="utf-8") as f:
    FIX = json.load(f)
mkey, mpoint = c.Key(FIX["vkey"], (c.COSIGN_MLDSA44,)), c.Checkpoint(FIX["checkpoint"])
check("ML-DSA-44: the cosignature OpenSSL made over a checkpoint", mpoint.by(mkey) == (True, FIX["time"]))
raw = next(s for n, s in mpoint.signatures if n == mkey.name)[4:]


def moved(i, bit=1):
    return raw[:i] + bytes([raw[i] ^ bit]) + raw[i + 1:]


check("ML-DSA-44: another time, another c~, z or hint is refused", not any(mkey.good(mpoint, moved(i))[0] for i in (7, 8, 39, 40, 1000, 2343, 2344, 2420, 2427)))


hint = raw[8 + 2336:]
twice = bytes([hint[0]]) + hint[:79] + bytes(x + 1 for x in hint[80:])       # the first hint written two times: the same set
check("ML-DSA-44: the same hints written in another way are refused", hint[80] > 0 and hint[83] < 80 and not mkey.good(mpoint, raw[:8 + 2336] + twice)[0])
noise = [hashlib.shake_256(b"%d" % i).digest(84) for i in range(300)]
check("ML-DSA-44: 300 hint parts of noise are refused, none breaks the reader", not any(mkey.good(mpoint, raw[:8 + 2336] + x)[0] for x in noise))
check("ML-DSA-44: the edges of UseHint", [c._high(r, h) for r, h in ((0, True), (1, True), (c.Q - 1, False), (c.Q - 1, True), (c.GAMMA2, False), (c.GAMMA2 + 1, False))] == [43, 1, 0, 43, 0, 1])


class Other:
    origin, size, root, text = mpoint.origin, mpoint.size + 1, mpoint.root, mpoint.text


check("ML-DSA-44: another size is refused", not mkey.good(Other, raw)[0])


# ---- a witness, from the text of tlog-witness
class Witness:
    def __init__(self, name, at):
        self.name, self.seed, self.at, self.logs, self.mode = name, hashlib.sha256(name.encode()).digest(), at, {}, "good"
        self.vkey = c.vkey(name, 4, c.ed25519_public(self.seed))

    def answer(self, url, body):
        assert url == "https://%s/add-checkpoint" % self.name
        if self.mode == "silent":
            raise OSError("no route")
        text = body.decode("utf-8")
        ask, _, note = text.partition("\n\n")
        lines = ask.split("\n")
        old = int(re.match(r"^old (0|[1-9][0-9]*)$", lines[0]).group(1))
        proof = [base64.b64decode(x, validate=True) for x in lines[1:]]
        assert len(proof) <= 63
        said, _, signatures = note.rpartition("\n\n")
        origin, size, root = said.split("\n")
        size, root = int(size), base64.b64decode(root)
        if origin not in self.logs:
            return 404, ""
        trusted, held, held_root = self.logs[origin]
        good = [s for s in signatures.split("\n")[:-1] if s.split(" ")[1] == origin]
        if len(good) != 1 or not c.ed25519_good(trusted, (said + "\n").encode(), base64.b64decode(good[0].split(" ")[2])[4:]):
            return 403, ""
        if old > size:
            return 400, ""
        if old != held:
            return 409, "%d\n" % held
        if (old == 0 and proof) or (old == size and root != held_root) or (0 < old and not log.consistent(old, held_root, size, root, proof)):
            return 422, ""
        self.logs[origin] = (trusted, size, root)
        self.at += 60
        made = c.ed25519_sign(self.seed, ("cosignature/v1\ntime %d\n%s\n" % (self.at, said)).encode())
        kid = hashlib.sha256(self.name.encode() + b"\n\x04" + c.ed25519_public(self.seed)).digest()[:4]
        if self.mode == "lies":
            made = made[:-1] + bytes([made[-1] ^ 1])
        return 200, "\u2014 %s %s\n" % (self.name, base64.b64encode(kid + self.at.to_bytes(8, "big") + made).decode())


T = 1798500000
one, two, three = (Witness("w%d.example" % i, T + i) for i in (1, 2, 3))
by_url = {"https://%s/add-checkpoint" % w.name: w for w in (one, two, three)}
asked = []


def send(url, body):
    asked.append(url)
    return by_url[url].answer(url, body)


work = tempfile.TemporaryDirectory()
state, path = os.path.join(work.name, "s"), os.path.join(work.name, "a.jsonl")


def grow(n, to=path):
    with open(to, "ab") as g:
        for _ in range(n):
            grow.at += 1
            g.write(b'{"n":%d,"what":"\xe3\x81\x82"}\n' % grow.at)


grow.at = 0
ORIGIN = "example.com/agent-actions"
grow(5)
log.head(state, ORIGIN, [path], T)
check("no key yet: cosign says so", "no key yet" in fails(c.Wrong, c.cosign, state, c.Policy(b"quorum none\n"), send))
_seed, own = c.own_key(state, ORIGIN, make=True)
check("the log's key is made once and only its owner can read it", c.own_key(state, ORIGIN, make=True)[1].text == own.text and os.stat(os.path.join(state, "note.key")).st_mode & 0o77 == 0)
for w in (one, two, three):
    w.logs[ORIGIN] = (own.public, 0, None)
POLICY = "# held by two of three\nlog %s\n" % own.text + "".join("witness W%d %s https://%s/\n" % (i, w.vkey, w.name) for i, w in ((1, one), (2, two), (3, three))) \
    + "group most 2 W1 W2 W3\nquorum most\n"
policy = c.Policy(POLICY.encode())
rc, said = c.cosign(state, policy, send)
check("three witnesses sign the first head", rc == 0 and said[:3] == ["W1: signed", "W2: signed", "W3: signed"])
for n in (1, 2, 5, 19, 64, 3):
    grow(n)
    log.head(state, ORIGIN, [path], T)
    rc, said = c.cosign(state, policy, send)
    if rc or one.logs[ORIGIN][1] != grow.at:
        raise SystemExit("NOT OK: growing to %d: %s" % (grow.at, said))
check("and every head after it, each with its proof from the one before, asked once each", three.logs[ORIGIN][1] == grow.at == 99 and len(asked) == 21)
check("a policy that does not name the log: nobody is asked", "does not name this log" in fails(c.Wrong, c.cosign, state, c.Policy(POLICY.replace(own.text, c.vkey(ORIGIN, 1, c.ed25519_public(b"7" * 32))).encode()), send) and len(asked) == 21)
two.mode = "silent"
grow(4)
log.head(state, ORIGIN, [path], T)
rc, said = c.cosign(state, policy, send)
check("one of three does not answer: the quorum is there", rc == 0 and "W2: no answer" in said[1])
three.mode = "lies"
with open(os.path.join(state, "checkpoint"), encoding="utf-8") as f:
    before = f.read()
grow(4)
log.head(state, ORIGIN, [path], T)
rc, said = c.cosign(state, policy, send)
with open(os.path.join(state, "checkpoint"), encoding="utf-8") as f:
    check("a second gives a signature that does not hold: exit 1, and the checkpoint before stays", rc == 1 and "does not hold" in said[2] and f.read() == before)
two.mode = three.mode = "good"
os.unlink(os.path.join(state, "witnesses.json"))
rc, said = c.cosign(state, policy, send)
check("the owner forgot what each witness has seen: they tell it (409), and all three sign", rc == 0 and said[:3] == ["W1: signed", "W2: signed", "W3: signed"])

# ---- one record, offline
proof = c.prove(state, 42, [path])
origin, number, record, times = c.verify(policy, proof, T + 9000)
check("one record is shown with its line and the time each witness had seen it", (origin, number, record) == (ORIGIN, 42, b'{"n":42,"what":"\xe3\x81\x82"}') and sorted(times) == ["W1", "W2", "W3"])
check("the proof holds no other record", b'"n":41' not in proof.encode() + base64.b64decode(proof.split("\n")[1][6:]) and proof.count('"n"') == 0)
fine, others = 0, proof.index("\n\u2014 " + ORIGIN) + 10 + proof[proof.index("\n\u2014 " + ORIGIN) + 10:].index("\n\u2014 ")
for i in range(len(proof)):
    for ch in ("A", "\n", "") if proof[i] != "A" else ("B", " "):
        if ch == proof[i]:
            continue
        try:
            got = c.verify(policy, proof[:i] + ch + proof[i + 1:], T + 9000)
        except (c.No, c.Wrong):
            continue
        fine += 1
        if got[:3] != (origin, number, record) or i < others:
            raise SystemExit("NOT OK: a changed proof shows something else at %d" % i)
check("every character of it changed, taken out or cut in two: refused, or still the same record (%d times, a witness the quorum does without)" % fine, fine < len(proof))
lines = proof.split("\n")
for i, who in ((-5, "the log"), (-4, "the first witness"), (-2, "the last witness")):
    word = lines[i].split(" ")
    s = base64.b64decode(word[2])
    forged = "\n".join(lines[:i] + [" ".join(word[:2] + [c.b64(s[:-1] + bytes([s[-1] ^ 1]))])] + lines[i + 1:])
    check("a signature of %s with one bit changed: refused, whatever the quorum" % who, "does not hold" in fails(c.No, c.verify, policy, forged, T + 9000))
stolen = c.Policy(("log %s\nquorum none\n" % own.text).encode())
k42, bad = log.line_key(log.salt_of(state), 0), b'{"n":1,"what":"never happened"}'
fake = "%s\nextra %s\nindex 0\n\n%s\n1\n%s\n\n%s\n" % (c.PROOF, c.b64(k42 + bad), ORIGIN, c.b64(log.leaf(log.entry_of(k42, bad))), lines[-5])
check("another record in a tree of its own under the log's old signature is refused", "does not hold" in fails(c.No, c.verify, stolen, fake, T + 9000))
text = "b.example\n%d\n%s\n" % (5, c.b64(b"r" * 32))
check("a log's signature under another log's head does not count", "not signed by a log" in fails(c.No, stolen.times, c.Checkpoint("%s\n\u2014 %s %s\n" % (text, ORIGIN, c.b64(own.id + c.ed25519_sign(_seed, text.encode()))))))
unknown = proof + "\u2014 somebody.example %s\n" % c.b64(c.Key(one.vkey, (4,)).id + b"x" * 72)
check("a line of somebody the policy does not name is passed over, even with a witness's key id", c.verify(policy, unknown, T + 9000)[:3] == (origin, number, record))
short = "\n".join(lines[:-2] + [" ".join(lines[-2].split(" ")[:2] + [c.b64(base64.b64decode(lines[-2].split(" ")[2])[:9])]), ""])
check("a witness's signature of five bytes is refused", "does not hold" in fails(c.No, c.verify, policy, short, T + 9000))
check("extra data too short to hold a key is not read", fails(c.Wrong, c.verify, policy, proof.replace(lines[1], "extra " + c.b64(b"x" * 31)), T + 9000))
check("a line behind the checkpoint cannot be proved yet", "has the lines 1 to 107" in fails(c.Wrong, c.prove, state, 108, [path]) and "has the lines" in fails(c.Wrong, c.prove, state, 0, [path]))
check("a signature from the future is not counted", "is not there" in fails(c.No, c.verify, policy, proof, T - 9000))
check("a policy that names other witnesses refuses it", "is not there" in fails(c.No, c.verify, c.Policy(("log %s\nwitness X %s\nquorum X\n" % (own.text, Witness("x.example", 0).vkey)).encode()), proof, T + 9000))
check("a policy that names another log refuses it", "not signed by a log" in fails(c.No, c.verify, c.Policy(POLICY.replace(own.text, c.vkey(ORIGIN, 1, c.ed25519_public(b"7" * 32))).encode()), proof, T + 9000))
single = c.prove(state, grow.at, [path])
check("the last line too", c.verify(policy, single, T + 9000)[1] == grow.at)

# ---- the owner writes the log again
with open(path, "rb") as f:
    whole = f.read()
other, changed = os.path.join(work.name, "s2"), os.path.join(work.name, "a2.jsonl")
with open(changed, "wb") as f:
    f.write(whole.replace(b'"n":42,', b'"n":43,'))
grow(10, changed)
check("no proof is made for a line that is not the one taken in", "is not the line that was taken in" in fails(c.Wrong, c.prove, state, 42, [changed]))
log.head(other, ORIGIN, [changed], T)
for name in ("note.key", "witnesses.json"):
    with open(os.path.join(state, name), "rb") as f, open(os.path.join(other, name), "wb") as g:
        g.write(f.read())
rc, said = c.cosign(other, policy, send)
check("the log changed and its heads made again: no witness signs", rc == 1 and all("it answered 422" in x for x in said[:3]) and not os.path.exists(os.path.join(other, "checkpoint")))
with open(changed, "wb") as f:
    f.write(b"".join(whole.splitlines(True)[:50]))
third = os.path.join(work.name, "s3")
log.head(third, ORIGIN, [changed], T)
for name in ("note.key", "witnesses.json"):
    with open(os.path.join(state, name), "rb") as f, open(os.path.join(third, name), "wb") as g:
        g.write(f.read())
rc, said = c.cosign(third, policy, send)
check("the log cut: the witnesses have seen more lines than it has", rc == 1 and all("it has seen 107 lines, and this log has 50" in x for x in said[:3]))
with open(os.path.join(third, "note.key"), "wb") as g:
    g.write(b"x" * 31)
check("a key file of 31 bytes is not used", "not 32 bytes" in fails(c.Wrong, c.cosign, third, policy, send))
stranger = c.Policy(POLICY.replace("W1 " + one.vkey, "W1 " + Witness("w9.example", 0).vkey).encode())
by_url["https://w9.example/add-checkpoint"] = one
check("an answer under another key than the policy's is not taken", "does not hold" in c.cosign(state, stranger, lambda u, b: one.answer("https://w1.example/add-checkpoint", b) if "w1" in u else send(u, b))[1][0])

# ---- policies, keys and notes that must not be read
k1, k2 = one.vkey, two.vkey
for what, text in (("no quorum", "witness A %s\n" % k1), ("two quorums", "quorum none\nquorum none\n"), ("a name twice", "witness A %s\nwitness A %s\nquorum A\n" % (k1, k2)),
                   ("a key twice", "witness A %s\nwitness B %s\nquorum A\n" % (k1, k1)), ("a group before its member", "group G any A\nwitness A %s\nquorum G\n" % k1),
                   ("a member of two groups", "witness A %s\ngroup G any A\ngroup H any A\nquorum H\n" % k1), ("three of two", "witness A %s\nwitness B %s\ngroup G 3 A B\nquorum G\n" % (k1, k2)),
                   ("none of them", "witness A %s\ngroup G 0 A\nquorum G\n" % k1), ("none as a name", "witness none %s\nquorum none\n" % k1), ("a log's key for a witness", "witness A %s\nquorum A\n" % own.text),
                   ("a word nobody knows", "wittness A %s\nquorum none\n" % k1), ("a control character", "# \x01\nquorum none\n"), ("a group named like another", "witness A %s\nwitness B %s\ngroup G any A\ngroup G any B\nquorum G\n" % (k1, k2)), ("a key with another id", "witness A %s\nquorum A\n" % re.sub(r"\+[0-9a-f]{8}\+", "+00000000+", k1))):
    check("a policy with %s is not read" % what, fails(c.Wrong, c.Policy, text.encode()))
nested = c.Policy(("witness A %s\nwitness B\t%s\n  witness C %s\ngroup X all A B\ngroup Y any X C\nquorum Y\n" % (k1, k2, three.vkey)).encode())
check("groups in groups", [nested.reached(set(x)) for x in ("", "A", "B", "AB", "C", "AC")] == [False, False, False, True, True, True])
for what, text in (("no name", "+00000000+BA=="), ("no key in it", "a.example+00000000+"), ("a space in its name", c.vkey("a b", 4, own.public)), ("31 bytes", c.vkey("a.example", 4, own.public[:31]))):
    check("a verifier key with %s is not read" % what, fails(c.Wrong, c.Key, text, (4,)))
good = "a.example\n5\n%s\n\n\u2014 a.example %s\n" % (c.b64(b"r" * 32), c.b64(b"k" * 70))
c.Checkpoint(good)
for what, text in (("a size with a zero before it", good.replace("\n5\n", "\n05\n")), ("a fourth line", good.replace("\n\n", "\nmore\n\n", 1)), ("no last newline", good[:-1]), ("a short root", good.replace(c.b64(b"r" * 32), c.b64(b"r" * 31))),
                   ("base64 with a bit left over", good.replace(c.b64(b"r" * 32), c.b64(b"r" * 32)[:-2] + "J=")), ("a carriage return", good.replace("\n5\n", "\n5\r\n")), ("another dash", good.replace("\u2014", "-")),
                   ("a space in its origin", good.replace("a.example\n5", "a example\n5")), ("a signature of nothing", good.replace(c.b64(b"k" * 70), c.b64(b"kkkk")))):
    check("a checkpoint with %s is not read" % what, fails(c.Wrong, c.Checkpoint, text))
twice = c.Checkpoint(before + before.rpartition("\n\n")[2].split("\n")[1] + "\n")
check("one witness's line twice in a note: refused", fails(c.No, policy.times, twice, T + 9000))
for origin in ("with space", "a+b", "", "x" * 256, "tab\there"):
    s9 = os.path.join(work.name, "o%d" % len(origin))
    log.head(s9, origin, [path], T)
    if "cannot stand in a checkpoint" not in fails(c.Wrong, c.owner, s9):
        raise SystemExit("NOT OK: origin %r" % origin)
check("an origin that cannot stand in a checkpoint is refused before a key is made", True)

# ---- the command line
files = {n: os.path.join(work.name, n) for n in ("policy", "p.tlog-proof", "bad.tlog-proof")}
with open(files["policy"], "w", encoding="utf-8") as f:
    f.write(POLICY)
with open(files["p.tlog-proof"], "w", encoding="utf-8", newline="") as f:
    f.write(proof)
with open(files["bad.tlog-proof"], "w", encoding="utf-8", newline="") as f:
    f.write(proof.replace("\nindex 41\n", "\nindex 40\n"))
c.time.time = lambda: T + 9000
out, err = io.StringIO(), io.StringIO()
with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
    codes = [c.main(["verify", "--policy", files["policy"], files[n]]) for n in ("p.tlog-proof", "bad.tlog-proof", "policy")] + [c.main(["key", "--state", state])]
check("verify and key from the command line: 0, 1, 2 and 0", codes == [0, 1, 2, 0] and "line 42 of example.com/agent-actions" in out.getvalue() and "log " + own.text in out.getvalue())
work.cleanup()
print("ANY_LOG_C2SP_OK (%d)" % done)
