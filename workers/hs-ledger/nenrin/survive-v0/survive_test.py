#!/usr/bin/env python3
"""Offline tests for survive.py. No network: explorers are mocked, the copy is built on disk.

One case uses a real proof: fixtures/ledger66.ots is the OpenTimestamps proof of JIDEC ledger entry 66
(claim 0c3bebf7...), and the two merkle roots below are the ones blockstream.info and mempool.space both
served for blocks 969240 and 969244 on 2026-09-30. The rest are synthetic ledgers that break one thing each.
"""
import io, json, os, shutil, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import survive as S
from opentimestamps.core.timestamp import Timestamp, DetachedTimestampFile
from opentimestamps.core.op import OpAppend, OpSHA256
from opentimestamps.core.notary import BitcoinBlockHeaderAttestation, PendingAttestation
from opentimestamps.core.serialize import BytesSerializationContext

class Clock:
    """A clock of our own for the explorer session: its waits and gaps pass at once and are recorded."""
    def __init__(self):
        self.t, self.slept = 1000.0, []
    def now(self):
        return self.t
    def sleep(self, s):
        self.slept.append(s); self.t += s
CLK = Clock()
S._clock, S._sleep, S.QUIET = CLK.now, CLK.sleep, True

fails = ran = 0
def ok(name, cond, detail=""):
    global fails, ran
    ran += 1
    if not cond:
        fails += 1
        print("  NG  " + name + ("  <- " + str(detail)[:300] if detail != "" else ""))

REAL_CLAIM_66 = "0c3bebf744e5896b6457902dfd355e47ead6fa327f96b226e964acdbe300223e"
REAL_ROOTS = {969240: "33456e83db466c1f7b15f7b54314142dc3b431cf9e0310786b5def5267408b20",
              969244: "54052b87c416d8067de2f09eb509cf47404b07726675014e5714ed4f537a7ceb"}


def make_ots(digest_hex, height=None, pending=False):
    t = Timestamp(bytes.fromhex(digest_hex))
    t2 = t.ops.add(OpAppend(b"\x07\x07")).ops.add(OpSHA256())
    if pending:
        t2.attestations.add(PendingAttestation("https://alice.btc.calendar.opentimestamps.org"))
    else:
        t2.attestations.add(BitcoinBlockHeaderAttestation(height))
    ctx = BytesSerializationContext()
    DetachedTimestampFile(OpSHA256(), t).serialize(ctx)
    return ctx.getbytes(), t2.msg[::-1].hex()


class Explorer:
    def __init__(self, roots, disagree=None):
        self.roots, self.disagree, self.calls = dict(roots), dict(disagree or {}), []
    def __call__(self, url, timeout=60, data=None, method=None):
        S.guard(url)
        self.calls.append(url)
        host = S.host_of(url)
        if "/block-height/" in url:
            h = int(url.rsplit("/", 1)[1])
            return 200, ("hash%d" % h).encode()
        h = int(url.rsplit("hash", 1)[1])
        root = self.disagree.get((host, h), self.roots.get(h, "00" * 32))
        return 200, json.dumps({"merkle_root": root}).encode()


def build_ledger(d, n_entries=5, pending_n=(3,), mutate=None):
    """Entries 1..n-1 are plain claims; the last entry is a checkpoint carrying ledger_head of n-1."""
    os.makedirs(os.path.join(d, "ledger"), exist_ok=True)
    entries, roots, prev = {}, {}, S.CHAIN_ROOT
    heads = {}
    for n in range(1, n_entries + 1):
        if n < n_entries:
            raw = ("claim %d, bytes a stranger can hash é" % n).encode("utf-8")
        else:
            k = n_entries - 1
            lh = {"chain": "jidec-chain-v1", "n": k, "entry_sha256": heads[k], "marker_sha256": S.marker_sha(k, heads[k])}
            if mutate == "bad_checkpoint":
                lh["entry_sha256"] = "f" * 64
            raw = S.canon({"schema": "nenrin-head-checkpoint-v1", "ledger_head": lh}).encode("ascii")
        e = {"n": n, "schema": "v0-plain", "claim_sha256": S.sha256hex(raw), "created_at": "2026-09-%02dT00:00:00Z" % n}
        prev = S.entry_sha(e, prev); heads[n] = prev
        entries[n] = e
        ots, root = make_ots(e["claim_sha256"], height=800000 + n, pending=(n in pending_n))
        if n not in pending_n:
            roots[800000 + n] = root
        with open(os.path.join(d, "ledger", "%d.json" % n), "w") as f: json.dump(e, f)
        with open(os.path.join(d, "ledger", "%d.raw" % n), "wb") as f: f.write(raw)
        with open(os.path.join(d, "ledger", "%d.ots" % n), "wb") as f: f.write(ots)
    return entries, roots, heads


def run(d, explorer):
    return S.drill("dir:" + d, os.path.join(d, ".work"), fenced=False, get=explorer)


tmp = tempfile.mkdtemp(prefix="survive-")
try:
    print("1. honest copy")
    d = os.path.join(tmp, "honest"); _, roots, heads = build_ledger(d)
    r = run(d, Explorer(roots))
    ok("outcome rebuilt", r["outcome"] == "rebuilt", r.get("outcome"))
    ok("5 entries, range 1..5", r["entries"] == 5 and r["range"] == [1, 5])
    ok("all digests ok", r["digests"]["ok"] == 5 and not r["digests"]["failed"])
    ok("chain rebuilt through 5, head equals recomputation", r["chain"]["rebuilt_through"] == 5 and r["chain"]["head"] == heads[5])
    ok("stamped head in the checkpoint matched", r["chain"]["stamped_heads_matched"] == 1)
    ok("4 anchors confirmed by both explorers, entry 3 pending and listed", r["anchors"]["confirmed"] == 4 and r["anchors"]["pending"] == [3], r["anchors"])
    ok("report carries its own sha256", len(r["report_sha256"]) == 64)
    ok("says what it does not establish", any("true" in x for x in r["does_not_establish"]))

    print("2. one byte changed in a claim")
    d = os.path.join(tmp, "tamper"); build_ledger(d)
    with open(os.path.join(d, "ledger", "2.raw"), "ab") as f: f.write(b"!")
    r = run(d, Explorer(build_ledger(os.path.join(tmp, "t2ref"))[1]))
    ok("findings, digest mismatch at 2", r["outcome"] == "findings" and r["digests"]["failed"][0]["n"] == 2, r["digests"])

    print("3. an entry removed from the middle")
    d = os.path.join(tmp, "hole"); _, roots, _ = build_ledger(d)
    os.remove(os.path.join(d, "ledger", "2.json"))
    r = run(d, Explorer(roots))
    ok("chain broken at 2, reported not skipped", r["chain"]["broken_at"] == 2 and r["outcome"] == "findings", r["chain"])

    print("4. a checkpoint whose stamped head disagrees with the rebuilt chain")
    d = os.path.join(tmp, "badcp"); _, roots, _ = build_ledger(d, mutate="bad_checkpoint")
    r = run(d, Explorer(roots))
    ok("stamped head mismatch is a finding", r["outcome"] == "findings" and r["chain"]["stamped_heads"][0]["result"] == "entry_sha256_mismatch", r["chain"])

    print("5. the two explorers disagree about one block")
    d = os.path.join(tmp, "disagree"); _, roots, _ = build_ledger(d)
    r = run(d, Explorer(roots, disagree={("mempool.space", 800001): "ab" * 32}))
    ok("entry 1 not confirmed, named", r["outcome"] == "findings" and r["anchors"]["failed"][0]["n"] == 1, r["anchors"])
    ok("a different root is a finding, not an unanswered explorer",
       r["anchors"]["failed"][0]["why"] == "an_explorer_served_another_merkle_root" and not r["anchors"]["unconfirmed"], r["anchors"])
    r = run(d, Explorer(roots, disagree={("mempool.space", 800001): "ab" * 32, ("blockstream.info", 800001): "ab" * 32}))
    ok("both explorers agreeing on a root the proof does not need is a finding too",
       r["outcome"] == "findings" and r["anchors"]["failed"][0]["n"] == 1, r["anchors"])

    print("6. the proof is for other bytes")
    d = os.path.join(tmp, "wrongots"); _, roots, _ = build_ledger(d)
    shutil.copy(os.path.join(d, "ledger", "1.ots"), os.path.join(d, "ledger", "2.ots"))
    r = run(d, Explorer(roots))
    ok("ots digest is not the claim", any(f["n"] == 2 and f["why"] == "ots_digest_is_not_the_claim" for f in r["anchors"]["failed"]), r["anchors"])

    print("7. the guard")
    for u in ["https://ledger.horizonshield.dev/ledger", "https://gate.horizonshield.dev/x", "https://shield.the-horizons-innovation.com/",
              "https://hs-partner-001-mcp.oga-surf-project.workers.dev/", "https://horizonshield.dev/"]:
        try:
            S.guard(u); ok("refused " + u, False)
        except S.Refused as ex:
            ok("operator host refused: " + S.host_of(u), "operator host" in str(ex))
    for u in ["https://example.com/", "http://mempool.space/api/x", "https://mempool.space.evil.example/api"]:
        try:
            S.guard(u); ok("refused " + u, False)
        except S.Refused:
            ok("not allowlisted or not https: " + u, True)
    try:
        S.http_get("https://ledger.horizonshield.dev/ledger?format=json"); ok("http_get refuses before connecting", False)
    except S.Refused:
        ok("http_get refuses before connecting", True)

    print("8. a real proof: JIDEC entry 66, blocks 969240 and 969244")
    d = os.path.join(tmp, "real"); os.makedirs(os.path.join(d, "ledger"))
    shutil.copy(os.path.join(HERE, "fixtures", "ledger66.ots"), os.path.join(d, "ledger", "66.ots"))
    ent = {66: {"n": 66, "claim_sha256": REAL_CLAIM_66}}
    ex = Explorer(REAL_ROOTS)
    a = S.check_anchors(d, ent, ex)
    ok("real proof confirmed at the lowest block both explorers agree on (969240)", a["confirmed"] == 1 and a["first_block"] == 969240, a)
    ex2 = Explorer(REAL_ROOTS, disagree={("blockstream.info", 969240): "cd" * 32})
    a = S.check_anchors(d, ent, ex2)
    ok("if 969240 is disputed, 969244 still confirms it", a["confirmed"] == 1 and a["first_block"] == 969244, a)
    a = S.check_anchors(d, {66: {"n": 66, "claim_sha256": "0" * 64}}, ex)
    ok("the real proof does not confirm a different claim", a["confirmed"] == 0 and a["failed"][0]["why"] == "ots_digest_is_not_the_claim", a)

    print("9. the chain recipe is byte identical to the ledger's JavaScript (chain_v1.mjs)")
    js = os.environ.get("CHAIN_V1_MJS") or os.path.join(HERE, "..", "..", "src", "chain_v1.mjs")
    if os.path.exists(js):
        es = [{"n": 1, "schema": "v0-plain", "claim_sha256": "a" * 64, "created_at": "2026-09-01T00:00:00Z"},
              {"n": 2, "claim_sha256": "b" * 64},
              {"n": 3, "schema": "café", "claim_sha256": "c" * 64, "created_at": "2026-09-03T00:00:00Z"}]
        prog = ("import {entrySha, markerSha} from %s; const es=%s; let p='0'.repeat(64); const out=[];"
                "for (const e of es){ p = await entrySha(e,p); out.push(p);} out.push(await markerSha(3,p)); console.log(JSON.stringify(out));"
                % (json.dumps("file://" + os.path.abspath(js)), json.dumps(es)))
        res = subprocess.run(["node", "--input-type=module", "-e", prog], capture_output=True, text=True)
        want, p = [], S.CHAIN_ROOT
        for e in es:
            p = S.entry_sha(e, p); want.append(p)
        want.append(S.marker_sha(3, p))
        ok("python and javascript give the same entry and marker hashes", res.returncode == 0 and json.loads(res.stdout) == want, res.stderr or res.stdout)
    else:
        print("  (chain_v1.mjs not found beside this directory; parity check skipped)")

    print("10. a custodian that cannot hand over a copy is reported, not passed and not crashed")
    r = S.drill("dir:" + os.path.join(tmp, "does-not-exist"), os.path.join(tmp, ".w"), fenced=False, get=Explorer({}))
    ok("an empty copy is not a pass", r["outcome"] == "empty_copy", r.get("outcome"))
    orig = S.copy_from_swh
    S.copy_from_swh = lambda work, wait_s=900: (_ for _ in ()).throw(RuntimeError("vault did not finish"))
    r = S.drill("swh", os.path.join(tmp, ".w2"), fenced=False, get=Explorer({}))
    S.copy_from_swh = orig
    ok("custodian_unavailable with the reason", r["outcome"] == "custodian_unavailable" and "vault" in r["why"], r)
    print("11. the copy cooked ahead (2026-10-30: the vault often had not started within 30 minutes)")
    import tarfile, time as _t
    src = os.path.join(tmp, "swhsrc"); build_ledger(src)
    def tgz_of(d, top):
        bio = io.BytesIO()
        with tarfile.open(fileobj=bio, mode="w:gz") as tf:
            for name in sorted(os.listdir(os.path.join(d, "ledger"))):
                tf.add(os.path.join(d, "ledger", name), arcname=top + "/ledger/" + name)
        return bio.getvalue()
    TGZ = tgz_of(src, "swh:1:dir:" + "b" * 40)
    class FakeSWH:
        """latest visit -> kept dir bbbb...; an older dir aaaa... may be cooked already"""
        def __init__(self, status=None):
            self.status = dict(status or {}); self.posts = []; self.calls = []
        def __call__(self, url, timeout=60, data=None, method=None):
            S.guard(url); self.calls.append((method or "GET", url))
            A = S.SWH_API
            if "/visit/latest/" in url: return 200, json.dumps({"snapshot": "s" * 40, "date": "2026-10-29T10:00:00+00:00"}).encode()
            if url == "%s/snapshot/%s/" % (A, "s" * 40): return 200, json.dumps({"branches": {"HEAD": {"target_type": "revision", "target": "r" * 40}}}).encode()
            if url == "%s/revision/%s/" % (A, "r" * 40): return 200, json.dumps({"directory": "d" * 40, "committer_date": "2026-11-03T10:50:00+00:00"}).encode()
            if url.startswith("%s/directory/%s/" % (A, "d" * 40)): return 200, json.dumps({"type": "dir", "target": "b" * 40}).encode()
            if "/vault/flat/" in url and not url.endswith("/raw/"):
                swhid = url.split("/vault/flat/")[1].rstrip("/")
                if method == "POST": self.posts.append(swhid); self.status.setdefault(swhid, "done")
                st = self.status.get(swhid, "new")
                return 200, json.dumps({"status": st, "fetch_url": "/api/1/vault/flat/%s/raw/" % swhid}).encode()
            if url.endswith("/raw/"): return 200, TGZ
            raise AssertionError("unexpected url " + url)
    def ahead_file(swhid, age_s=3600):
        pth = os.path.join(tmp, "ahead-%d.json" % age_s)
        with open(pth, "w") as f:
            json.dump({"schema": "nenrin-survive-precook-v0", "directory": swhid, "visit_date": "2026-10-28T10:00:00+00:00",
                       "snapshot": "o" * 40, "revision": "q" * 40,
                       "requested_at": _t.strftime("%Y-%m-%dT%H:%M:%SZ", _t.gmtime(_t.time() - age_s))}, f)
        return pth
    OLD = "swh:1:dir:" + "a" * 40; NEW = "swh:1:dir:" + "b" * 40
    g = FakeSWH({OLD: "done", NEW: "new"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".a1"), ahead=ahead_file(OLD), get=g)
    ok("a ready copy cooked ahead is used and named", prov["directory"] == OLD and prov["cooked_ahead"]["used"] is True, prov)
    ok("today's is asked for once (2026-11-04: first), and there is no wait", g.posts == [NEW] and prov["vault"].get("polls") is None, (g.posts, prov.get("vault")))
    ok("the copy is the one in the archive", sorted(os.listdir(os.path.join(d, "ledger")))[:2] == ["1.json", "1.ots"], os.listdir(d))
    g = FakeSWH({OLD: "new"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".a2"), ahead=ahead_file(OLD), get=g)
    ok("a copy not ready yet falls back to the latest visit", prov["directory"] == NEW and g.posts == [NEW] and prov["cooked_ahead"]["used"] is False, prov)
    g = FakeSWH({OLD: "done"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".a3"), ahead=ahead_file(OLD, age_s=5 * 86400), get=g)
    ok("a record older than four days is not used", prov["directory"] == NEW and "cooked_ahead" not in prov, prov)
    g = FakeSWH()
    d, prov = S.copy_from_swh(os.path.join(tmp, ".a4"), ahead=os.path.join(tmp, "no-such.json"), get=g)
    ok("no record: the old path, unchanged", prov["directory"] == NEW and g.posts == [NEW] and "cooked_ahead" not in prov, prov)
    g = FakeSWH({NEW: "new"})
    out = os.path.join(tmp, "pre.json"); rec = S.precook(out, get=g)
    on_disk = json.load(open(out))
    ok("precook asks for the latest visit and does not wait", g.posts == [NEW] and rec["status_at_request"] == "new" and on_disk["directory"] == NEW, rec)
    ok("precook record is read back as an ahead record", S._read_ahead(out)["directory"] == NEW)
    print("12. what the vault answered is kept (2026-11-03: status new six days running, the answers were not on record)")
    ans = on_disk.get("answer") or {}
    ok("precook keeps the POST's http code, method and body", ans.get("http_status") == 200 and ans.get("method") == "POST"
       and '"status": "new"' in ans.get("body", "") and len(ans.get("body_sha256", "")) == 64, ans)
    g = FakeSWH({OLD: "new", NEW: "new"})
    try:
        S.copy_from_swh(os.path.join(tmp, ".a5"), wait_s=0, ahead=ahead_file(OLD), get=g); raised = None
    except S.VaultNotReady as ex:
        raised = ex
    ok("a cook that does not finish raises with the trail", raised is not None and raised.trail.get("post", {}).get("status") == "new"
       and raised.trail.get("directory") == NEW and [x.get("status") for x in raised.trail.get("ahead_get", [])] == ["new"]
       and raised.trail.get("cooked_ahead", {}).get("used") is False, getattr(raised, "trail", None))
    orig = S.copy_from_swh
    S.copy_from_swh = lambda work, wait_s=1800, ahead=None, get=None: orig(work, wait_s=0, ahead=ahead, get=g)
    r = S.drill("swh", os.path.join(tmp, ".w5"), fenced=False, get=Explorer({}), ahead=ahead_file(OLD))
    S.copy_from_swh = orig
    ok("the custodian_unavailable report names the directory, the vault's answer and the unused ahead copy",
       r["outcome"] == "custodian_unavailable" and r["why"].startswith("RuntimeError: Software Heritage vault did not finish: new")
       and r["source"]["vault"]["directory"] == NEW and r["source"]["vault"]["post"]["http_status"] == 200
       and r["source"]["cooked_ahead"]["directory"] == OLD and r["source"]["cooked_ahead"]["used"] is False, r)

    print("13. the newest copy that is done, named by its day (2026-11-04: the vault finished each request a day or more late)")
    MID = "swh:1:dir:" + "c" * 40
    def rec_file(name, items):
        pth = os.path.join(tmp, name)
        top = dict(items[0], schema="nenrin-survive-precook-v0", recent=items)
        with open(pth, "w") as f:
            json.dump(top, f)
        return pth
    def item(swhid, age_h, rdate):
        return {"directory": swhid, "requested_at": _t.strftime("%Y-%m-%dT%H:%M:%SZ", _t.gmtime(_t.time() - age_h * 3600)),
                "visit_date": rdate, "snapshot": "o" * 40, "revision": "q" * 40, "revision_date": rdate, "status_at_request": "new"}
    two = rec_file("two.json", [item(MID, 23, "2026-11-02T11:10:00+00:00"), item(OLD, 47, "2026-11-01T10:30:00+00:00")])
    ok("the record of two requests is read newest first", [x["directory"] for x in S._ahead_list(two)] == [MID, OLD], S._ahead_list(two))
    g = FakeSWH({NEW: "new", MID: "done", OLD: "done"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".b1"), ahead=two, get=g)
    ok("today's new, yesterday's done: yesterday's copy is used", prov["directory"] == MID and prov["copy"]["kind"] == "cooked_ahead"
       and prov["copy"]["revision_date"] == "2026-11-02T11:10:00+00:00" and prov["copy"]["is_todays_visit"] is False, prov)
    g = FakeSWH({NEW: "new", MID: "new", OLD: "done"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".b2"), ahead=two, get=g)
    ok("yesterday's new too: the day before's copy is used, and named", prov["directory"] == OLD and prov["copy"]["precooked_at"] == S._ahead_list(two)[1]["requested_at"], prov)
    g = FakeSWH({NEW: "new", MID: "done"})
    REF = build_ledger(os.path.join(tmp, "swhref"))[1]
    orig = S.copy_from_swh
    S.copy_from_swh = lambda work, wait_s=1800, ahead=None, get=None: orig(work, wait_s=0, ahead=ahead, get=g)
    r = S.drill("swh", os.path.join(tmp, ".w6"), fenced=False, get=Explorer(REF), ahead=two)
    S.copy_from_swh = orig
    ok("the drill rebuilds from yesterday's copy and the report gives its day", r["outcome"] == "rebuilt" and r["copy"]["kind"] == "cooked_ahead"
       and r["copy"]["directory"] == MID and r["copy"]["revision_date"] == "2026-11-02T11:10:00+00:00"
       and any("that the copy is today's" in x for x in r["does_not_establish"]), {k: r.get(k) for k in ("outcome", "copy", "does_not_establish")})
    g = FakeSWH({NEW: "new", MID: "new", OLD: "new"})
    S.copy_from_swh = lambda work, wait_s=1800, ahead=None, get=None: orig(work, wait_s=0, ahead=ahead, get=g)
    r = S.drill("swh", os.path.join(tmp, ".w7"), fenced=False, get=Explorer(REF), ahead=two)
    S.copy_from_swh = orig
    ok("all new: custodian_unavailable, the why reads as before, every request's answer is on record",
       r["outcome"] == "custodian_unavailable" and r["why"] == "RuntimeError: Software Heritage vault did not finish: new"
       and [x.get("status") for x in r["source"]["vault"]["ahead_get"]] == ["new", "new"] and r["source"]["cooked_ahead"]["candidates"] == 2, r)
    g = FakeSWH({NEW: "done", MID: "done"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".b3"), ahead=two, get=g)
    ok("today's done at once: today's is used and called today's", prov["directory"] == NEW and prov["copy"]["kind"] == "latest_visit"
       and prov["copy"]["is_todays_visit"] is True and prov["copy"]["revision_date"] == "2026-11-03T10:50:00+00:00", prov)
    stale = rec_file("stale.json", [item(MID, 97, "2026-11-01T11:10:00+00:00")])
    ok("a request older than four days is left out of the list", S._ahead_list(stale) == [], S._ahead_list(stale))
    late = rec_file("late.json", [item(MID, 16, "2026-11-04T11:00:00+00:00"), item(OLD, 64, "2026-11-02T11:40:00+00:00")])
    g = FakeSWH({NEW: "new", MID: "new", OLD: "done"})
    d, prov = S.copy_from_swh(os.path.join(tmp, ".b4"), ahead=late, get=g)
    ok("a request done about two days after it was asked for (11/02) is still in reach at the next morning's drill", prov["directory"] == OLD
       and prov["copy"]["kind"] == "cooked_ahead", prov)
    pre = os.path.join(tmp, "pre_list.json")
    with open(pre, "w") as f:
        json.dump(dict(item(MID, 23, "x"), schema="nenrin-survive-precook-v0"), f)
    rec = S.precook(pre, get=FakeSWH({NEW: "new"}))
    ok("precook on a 2026-10-30 record keeps it under the new request", [x["directory"] for x in rec["recent"]] == [NEW, MID] and rec["directory"] == NEW, rec.get("recent"))
    with open(pre, "w") as f:
        json.dump(dict(item(OLD, 1, "x"), schema="nenrin-survive-precook-v0",
                       recent=[item(OLD, 1, "x"), item(MID, 20, "x"), item("swh:1:dir:" + "e" * 40, 30, "x"), item("swh:1:dir:" + "f" * 40, 40, "x")]), f)
    rec = S.precook(pre, get=FakeSWH({NEW: "new"}))
    ok("precook keeps at most five, newest first", [x["directory"][-1] for x in rec["recent"]] == ["b", "a", "c", "e", "f"], rec.get("recent"))
    with open(pre, "w") as f:
        json.dump(dict(item(OLD, 1, "x"), schema="nenrin-survive-precook-v0",
                       recent=[item(OLD, 1, "x"), item(MID, 20, "x")] + [item("swh:1:dir:" + ch * 40, h, "x") for ch, h in (("e", 30), ("f", 40), ("9", 50))]), f)
    rec = S.precook(pre, get=FakeSWH({NEW: "new"}))
    ok("a sixth request falls out", [x["directory"][-1] for x in rec["recent"]] == ["b", "a", "c", "e", "f"], rec.get("recent"))

    # a fake Software Heritage behind urllib itself (an https handler, no socket), so http_get, the allowlist guard and
    # urllib's own HTTPError for 429 and 500 are the real ones
    import email.message, urllib.request, urllib.response, urllib.parse as _up
    class FakeVaultHTTPS(urllib.request.HTTPSHandler):
        # a subclass of HTTPSHandler, so build_opener leaves the real one out; ordered first besides
        handler_order = 100
        plan = {}; seen = []
        def https_open(self, req):
            u = _up.urlsplit(req.full_url); path = u.path + (("?" + u.query) if u.query else "")
            FakeVaultHTTPS.seen.append((req.get_method(), path))
            code, body = FakeVaultHTTPS.plan.get(path, (404, b'{"exception":"NotFoundExc"}'))
            h = email.message.Message(); h["Content-Type"] = "application/json"; h["Content-Length"] = str(len(body))
            r = urllib.response.addinfourl(io.BytesIO(body), h, req.full_url, code); r.msg = "fake"
            return r
    op = urllib.request.build_opener(FakeVaultHTTPS())
    if any(type(h) is urllib.request.HTTPSHandler for h in op.handlers):
        raise SystemExit("the fake vault would not be the only https handler; stopping before any call")
    urllib.request.install_opener(op)
    try:
        FakeVaultHTTPS.plan = {"/__probe__": (200, b"fake")}
        if urllib.request.urlopen("https://archive.softwareheritage.org/__probe__", timeout=1).read() != b"fake":
            raise SystemExit("the fake vault did not answer the probe; stopping before any call")
        V = "/api/1/vault/flat/%s/" % NEW
        FakeVaultHTTPS.plan = {
            "/api/1/origin/%s/visit/latest/?require_snapshot=true" % _up.quote(S.REPO_ORIGIN, safe=""):
                (200, json.dumps({"snapshot": "s" * 40, "date": "2026-11-03T10:57:30+00:00"}).encode()),
            "/api/1/snapshot/%s/" % ("s" * 40): (200, json.dumps({"branches": {"HEAD": {"target_type": "revision", "target": "r" * 40}}}).encode()),
            "/api/1/revision/%s/" % ("r" * 40): (200, json.dumps({"directory": "d" * 40}).encode()),
            "/api/1/directory/%s/%s/" % ("d" * 40, S.KEPT_PATH): (200, json.dumps({"type": "dir", "target": "b" * 40}).encode()),
            V: (429, b'{"exception":"Throttled","reason":"Request was throttled. Expected available in 60 seconds."}')}
        out2 = os.path.join(tmp, "pre429.json")
        rec = S.precook(out2)
        ok("over urllib, a 429 is kept as code and body, not a crash", rec["answer"]["http_status"] == 429
           and "Throttled" in rec["answer"]["body"] and rec["status_at_request"] is None and json.load(open(out2))["answer"]["http_status"] == 429, rec)
        ok("over urllib, the precook really is a POST to the vault", ("POST", V) in FakeVaultHTTPS.seen, FakeVaultHTTPS.seen)
        FakeVaultHTTPS.plan[V] = (200, json.dumps({"id": 422372118, "status": "new", "swhid": NEW}).encode())
        rec = S.precook(out2)
        ok("over urllib, a 200 keeps the vault id", rec["answer"]["vault_id"] == 422372118 and rec["status_at_request"] == "new", rec)
        FakeVaultHTTPS.plan[V] = (500, b"<html>Internal Server Error</html>")
        try:
            S.copy_from_swh(os.path.join(tmp, ".a6"), wait_s=0); raised = None
        except S.VaultNotReady as ex:
            raised = ex
        ok("over urllib, a 500 on the cook ends the wait with the code in the trail",
           raised is not None and raised.trail["post"]["http_status"] == 500 and "http 500" in str(raised), getattr(raised, "trail", None))
    finally:
        urllib.request.install_opener(None)

    print("14. an explorer that refuses is asked again, and an entry says what each explorer answered (2026-12-03, 12-04)")
    import urllib.error as _ue
    class Flaky(Explorer):
        """refuses with HTTP 429 the first block-height request for each (host, height), or every one for the hosts in always"""
        def __init__(self, roots, always=()):
            super().__init__(roots)
            self.seen, self.always, self.asked = set(), set(always), []
        def __call__(self, url, timeout=60, data=None, method=None):
            S.guard(url)
            host = S.host_of(url)
            if "/block-height/" in url:
                self.asked.append(url)
                key = (host, int(url.rsplit("/", 1)[1]))
                if host in self.always or key not in self.seen:
                    self.seen.add(key)
                    raise _ue.HTTPError(url, 429, "Too Many Requests", None, None)
            return Explorer.__call__(self, url, timeout, data, method)
    waits, S.EXPLORER_WAITS = S.EXPLORER_WAITS, (0, 0)
    try:
        d = os.path.join(tmp, "flaky"); _, roots, _ = build_ledger(d)
        r = run(d, Flaky(roots))
        ok("a 429 the first time is asked again, and the 4 anchors confirm",
           r["anchors"]["confirmed"] == 4 and not r["anchors"]["failed"], r["anchors"])
        # 2026-12-22 (0.2.4): the spare is asked when one of the two does not answer, so it refuses here too
        fl = Flaky(roots, always={"mempool.space", "mempool.emzy.de"})
        r = run(d, fl)
        u = r["anchors"]["unconfirmed"]
        ok("an explorer that keeps refusing leaves the 4 entries unconfirmed: not confirmed by one explorer alone, and not a finding",
           r["anchors"]["confirmed"] == 0 and len(u) == 4 and not r["anchors"]["failed"] and r["outcome"] == "rebuilt"
           and all(x["why"] == "an_explorer_did_not_answer" for x in u), r["anchors"])
        ok("each unconfirmed entry says what each explorer answered for each height and which root the proof needed",
           all(x["answers"][str(h)]["mempool.space"] == "error: HTTPError 429"
               and x["answers"][str(h)]["blockstream.info"] == x["want"][str(h)] for x in u for h in x["heights"]), u)
        ok("the report says which entries it could not confirm, and why",
           any("1 to 2, 4 to 5 (4)" in x and "did not answer" in x for x in r["does_not_establish"]), r["does_not_establish"])
        ok("the refusing explorer was asked %d times for each of the 4 heights, and twice more after the cool-down" % S.EXPLORER_TRIES,
           sum(1 for x in fl.asked if "mempool.space" in x) == 4 * (S.EXPLORER_TRIES + 2), len(fl.asked))
        ok("the second pass is reported", r["anchors"]["asked"]["second_pass_heights"] == 4, r["anchors"]["asked"])
        budget, S.EXPLORER_RETRY_BUDGET = S.EXPLORER_RETRY_BUDGET, 0
        S.EXPLORER_WAITS = (1, 1)
        fl = Flaky(roots, always={"mempool.space", "mempool.emzy.de"}); n0 = len(CLK.slept)
        r = run(d, fl)
        S.EXPLORER_RETRY_BUDGET = budget
        ok("with no retry budget, a refusing explorer is asked once per height in each pass and no retry waits",
           sum(1 for x in fl.asked if "mempool.space" in x) == 8 and len(r["anchors"]["unconfirmed"]) == 4
           and 1 not in CLK.slept[n0:], (len(fl.asked), CLK.slept[n0:][:20]))
    finally:
        S.EXPLORER_WAITS = waits

    print("15. Retry-After is honoured, up to a limit (2026-12-04)")
    import email.message as _em, email.utils as _eu, time as _time
    def h429(after):
        m = _em.Message(); m["Retry-After"] = after; return m
    ok("Retry-After in seconds", S._retry_after(_ue.HTTPError("u", 429, "x", h429("7"), None)) == 7)
    ra = S._retry_after(_ue.HTTPError("u", 503, "x", h429(_eu.formatdate(_time.time() + 30, usegmt=True)), None))
    ok("Retry-After as an HTTP date", ra is not None and 25 <= ra <= 31, ra)
    ok("no Retry-After, or not a 429 or 503: none", S._retry_after(_ue.HTTPError("u", 429, "x", None, None)) is None
       and S._retry_after(_ue.HTTPError("u", 500, "x", h429("7"), None)) is None and S._retry_after(ValueError()) is None)
    class After(Explorer):
        """blockstream refuses the first block-height request for each height with a Retry-After"""
        def __init__(self, roots, after):
            super().__init__(roots); self.after, self.seen = after, set()
        def __call__(self, url, timeout=60, data=None, method=None):
            S.guard(url)
            if "/block-height/" in url and S.host_of(url) == "blockstream.info" and url not in self.seen:
                self.seen.add(url)
                raise _ue.HTTPError(url, 429, "Too Many Requests", h429(self.after), None)
            return Explorer.__call__(self, url, timeout, data, method)
    d = os.path.join(tmp, "after"); _, roots, _ = build_ledger(d)
    n0 = len(CLK.slept); r = run(d, After(roots, "7"))
    ok("a 429 with Retry-After: 7 is waited out (7 s, not the first wait of 5) and the 4 anchors confirm",
       r["anchors"]["confirmed"] == 4 and CLK.slept[n0:].count(7) == 4 and r["anchors"]["asked"]["retry_after_max_s"] == 7, CLK.slept[n0:])
    n0 = len(CLK.slept); r = run(d, After(roots, "3600"))
    ok("a Retry-After of an hour is not waited out: at most %d s, within the retry budget" % S.RETRY_AFTER_MAX,
       max(CLK.slept[n0:]) <= S.RETRY_AFTER_MAX and r["anchors"]["asked"]["retry_waits_s"] <= S.EXPLORER_RETRY_BUDGET, CLK.slept[n0:])

    print("16. requests to one explorer are spaced, each with a short timeout (2026-12-04)")
    class Timed(Explorer):
        def __init__(self, roots):
            super().__init__(roots); self.at, self.timeouts = [], set()
        def __call__(self, url, timeout=60, data=None, method=None):
            self.at.append((S.host_of(url), CLK.t)); self.timeouts.add(timeout)
            return Explorer.__call__(self, url, timeout, data, method)
    d = os.path.join(tmp, "paced"); _, roots, _ = build_ledger(d)
    tm = Timed(roots); run(d, tm)
    gaps = [b[1] - a[1] for host in ("blockstream.info", "mempool.space")
            for a, b in zip([x for x in tm.at if x[0] == host], [x for x in tm.at if x[0] == host][1:])]
    ok("at least %.1f s between two requests to the same explorer" % S.EXPLORER_GAP, gaps and min(gaps) >= S.EXPLORER_GAP - 1e-9, gaps)
    ok("every explorer request has the %d s timeout" % S.EXPLORER_TIMEOUT, tm.timeouts == {S.EXPLORER_TIMEOUT}, tm.timeouts)

    print("17. a second drill of the run reuses the roots both explorers served the first (2026-12-04)")
    d = os.path.join(tmp, "shared"); _, roots, _ = build_ledger(d)
    cache = os.path.join(tmp, "answers.json")
    ex1 = Explorer(roots)
    r1 = S.drill("dir:" + d, os.path.join(d, ".w1"), fenced=False, get=ex1, explorer_cache=cache)
    c = json.load(open(cache))
    ok("the first drill asks the 4 heights and keeps them", r1["anchors"]["confirmed"] == 4 and len(ex1.calls) == 16
       and c["schema"] == S.EXPLORER_CACHE_SCHEMA and sorted(c["heights"]) == ["800001", "800002", "800004", "800005"], (len(ex1.calls), c))
    ex2 = Explorer(roots)
    r2 = S.drill("dir:" + d, os.path.join(d, ".w2"), fenced=False, get=ex2, explorer_cache=cache)
    ok("the second asks no explorer and confirms the same 4", r2["anchors"]["confirmed"] == 4 and ex2.calls == []
       and r2["anchors"]["asked"]["heights_reused"] == 4, (ex2.calls, r2["anchors"]["asked"]))
    ex3 = Explorer(roots, disagree={("mempool.space", 800001): "ab" * 32})
    r3 = S.drill("dir:" + d, os.path.join(d, ".w3"), fenced=False, get=ex3, explorer_cache=cache)
    ok("a reused root still has to be the one the proof needs (the copy is checked again, not the explorers)",
       r3["anchors"]["confirmed"] == 4 and ex3.calls == [], r3["anchors"])
    for name, edit in (("older than %d hours" % (S.EXPLORER_CACHE_MAX_AGE_S // 3600), lambda row: row.update(at="2026-01-01T00:00:00Z")),
                       ("where one explorer had refused", lambda row: row["roots"].update({"mempool.space": "error: HTTPError 429"})),
                       ("where the explorers differed", lambda row: row["roots"].update({"mempool.space": "ab" * 32}))):
        c = json.load(open(cache)); edit(c["heights"]["800001"]); json.dump(c, open(cache, "w"))
        ex4 = Explorer(roots)
        r4 = S.drill("dir:" + d, os.path.join(d, ".w4"), fenced=False, get=ex4, explorer_cache=cache)
        ok("a kept answer %s is asked again" % name, r4["anchors"]["confirmed"] == 4 and len(ex4.calls) == 4
           and all("/800001" in x or "hash800001" in x for x in ex4.calls), ex4.calls)
    json.dump({"schema": "something-else", "heights": json.load(open(cache))["heights"]}, open(cache, "w"))
    ex5 = Explorer(roots)
    r5 = S.drill("dir:" + d, os.path.join(d, ".w5"), fenced=False, get=ex5, explorer_cache=cache)
    ok("a file of another schema is not used", len(ex5.calls) == 16 and r5["anchors"]["confirmed"] == 4, len(ex5.calls))
    open(cache, "w").write("{not json")
    r6 = S.drill("dir:" + d, os.path.join(d, ".w6"), fenced=False, get=Explorer(roots), explorer_cache=cache)
    ok("an unreadable file is said so and the drill goes on", r6["anchors"]["confirmed"] == 4
       and "unreadable" in r6["anchors"]["asked"]["earlier_answers"], r6["anchors"]["asked"])

    print("18. heights an explorer did not answer are asked again after a cool-down (2026-12-04)")
    class Busy(Explorer):
        """blockstream (and, since 0.2.4, the spare) refuses everything until the clock reaches `until`"""
        def __init__(self, roots, until):
            super().__init__(roots); self.until = until
        def __call__(self, url, timeout=60, data=None, method=None):
            S.guard(url)
            if S.host_of(url) in ("blockstream.info", "mempool.emzy.de") and CLK.t < self.until:
                raise _ue.HTTPError(url, 429, "Too Many Requests", None, None)
            return Explorer.__call__(self, url, timeout, data, method)
    waits, S.EXPLORER_WAITS = S.EXPLORER_WAITS, (0, 0)
    try:
        d = os.path.join(tmp, "busy"); _, roots, _ = build_ledger(d)
        r = run(d, Busy(roots, CLK.t + 20))
        ok("blockstream busy for 20 s, the cool-down of %d s outlasts it, and the second pass confirms all 4" % S.EXPLORER_COOLDOWN,
           r["anchors"]["confirmed"] == 4 and not r["anchors"]["unconfirmed"] and r["anchors"]["asked"]["second_pass_heights"] == 4, r["anchors"])
    finally:
        S.EXPLORER_WAITS = waits

    print("19. the explorers cannot hold a drill past its time budget (2026-12-04)")
    tb, S.EXPLORER_TIME_BUDGET = S.EXPLORER_TIME_BUDGET, 1.2
    try:
        d = os.path.join(tmp, "slow"); _, roots, _ = build_ledger(d)
        ex = Explorer(roots); r = run(d, ex)
        a = r["anchors"]
        ok("with the budget spent, the rest are not asked: unconfirmed, not failed, and the report says so",
           a["asked"]["time_budget_spent"] and a["confirmed"] + len(a["unconfirmed"]) == 4 and a["unconfirmed"]
           and not a["failed"] and r["outcome"] == "rebuilt"
           and any("time budget" in str(v) for x in a["unconfirmed"] for v in x["answers"].values()), a)
        ok("and asks fewer than all 16", len(ex.calls) < 16, len(ex.calls))
    finally:
        S.EXPLORER_TIME_BUDGET = tb

    print("20. a drill that is stopped leaves a dated 'incomplete' report, not yesterday's (2026-12-04)")
    d = os.path.join(tmp, "stopped"); _, roots, _ = build_ledger(d)
    out = os.path.join(tmp, "latest.json")
    json.dump({"outcome": "rebuilt", "drill_at": "2026-01-01T00:00:00Z"}, open(out, "w"))
    seen = {}
    orig = S.drill
    def peek(source, work, fenced, get=None, ahead=None, explorer_cache=None):
        seen.update(json.load(open(out)))
        return orig(source, work, fenced, get=Explorer(roots), ahead=ahead, explorer_cache=explorer_cache)
    S.drill = peek
    try:
        rc = S.main(["drill", "--source", "dir:" + d, "--work", os.path.join(tmp, ".w20"), "--out", out])
    finally:
        S.drill = orig
    ok("while the drill runs, the file says incomplete, with today's time",
       seen.get("outcome") == "incomplete" and seen.get("drill_at", "")[:10] == _time.strftime("%Y-%m-%d", _time.gmtime()), seen)
    ok("a drill that finishes writes its report over it", rc == 0 and json.load(open(out))["outcome"] == "rebuilt", rc)
    ok("ranges are written short", S._ranges([418, 419, 420, 431, 433, 434]) == "418 to 420, 431, 433 to 434" and S._ranges([]) == "")

    print("21. the workflow's verdict: red for the copy, a warning for an explorer that did not answer (2026-12-04)")
    def rp(outcome, conf=None, unc=0):
        r = {"outcome": outcome, "drill_at": "2026-12-04T05:00:00Z"}
        if conf is not None:
            r["anchors"] = {"confirmed": conf, "unconfirmed": [{"n": i} for i in range(unc)], "pending": []}
        return r
    def verdict_of(name, swh, gh, before=None):
        dd = os.path.join(tmp, "v-" + name); os.makedirs(dd)
        for src, r in (("swh", swh), ("github", gh)):
            if r is not None:
                open(os.path.join(dd, "latest-%s.json" % src), "w").write(r if isinstance(r, str) else json.dumps(r))
        with open(os.path.join(dd, "history.jsonl"), "w") as f:
            for row in (before or []) + [{"source": s, "outcome": (r or {}).get("outcome") if isinstance(r, dict) else None,
                                          "confirmed": ((r or {}).get("anchors") or {}).get("confirmed") if isinstance(r, dict) else None,
                                          "unconfirmed": len(((r or {}).get("anchors") or {}).get("unconfirmed") or []) if isinstance(r, dict) else 0}
                                         for s, r in (("swh", swh), ("github", gh))]:
                f.write(json.dumps(row) + "\n")
        return S.verdict(dd)
    rc, L = verdict_of("1204", rp("rebuilt", 418), rp("rebuilt", 417, 19))
    ok("12-04 again (19 entries an explorer did not answer for): green, with a warning that names them",
       rc == 0 and any("github: 19 entries unconfirmed" in x for x in L), L)
    rc, L = verdict_of("diff", rp("rebuilt", 418), rp("findings", 417))
    ok("a root other than the proof's (findings): red", rc == 1 and any("copy problems in: github" in x for x in L), L)
    seen_ok = [{"source": "swh", "outcome": "rebuilt", "confirmed": 418}, {"source": "github", "outcome": "rebuilt", "confirmed": 417}]
    rc, L = verdict_of("blind1", rp("rebuilt", 0, 400), rp("rebuilt", 0, 437), seen_ok)
    ok("no entry confirmed by both explorers today, but the drill before could: a warning", rc == 0 and any("red if the next" in x for x in L), L)
    seen_blind = [{"source": "swh", "outcome": "rebuilt", "confirmed": 0, "unconfirmed": 400},
                  {"source": "github", "outcome": "rebuilt", "confirmed": 0, "unconfirmed": 437}]
    rc, L = verdict_of("blind2", rp("rebuilt", 0, 400), rp("rebuilt", 0, 437), seen_blind)
    ok("two drills running with no entry confirmed by both explorers: red", rc == 1 and any("two drills running" in x for x in L), L)
    rc, L = verdict_of("blind3", rp("custodian_unavailable"), rp("rebuilt", 0, 437), [{"source": "github", "outcome": "rebuilt", "confirmed": 0}])
    ok("a row from before 12-04 (no unconfirmed count) is not taken for a blind drill", rc == 0, L)
    rc, L = verdict_of("stopped", rp("incomplete"), rp("rebuilt", 437))
    ok("one drill stopped, the other rebuilt: a warning", rc == 0 and any("swh: incomplete" in x for x in L), L)
    rc, L = verdict_of("stopped2", rp("incomplete"), rp("incomplete"))
    ok("both stopped: red, no copy rebuilt", rc == 1 and any("no copy could be rebuilt" in x for x in L), L)
    rc, L = verdict_of("noreport", None, rp("rebuilt", 437))
    ok("no report from one drill: a warning", rc == 0 and any("swh: no_report" in x for x in L), L)
    rc, L = verdict_of("unread", "{not json", rp("rebuilt", 437))
    ok("an unreadable report: a warning, not a crash", rc == 0 and any("swh: unreadable_report" in x for x in L), L)
    rc, L = verdict_of("empty", rp("empty_copy"), rp("rebuilt", 437))
    ok("an empty copy is still red", rc == 1, L)
    ok("the verdict subcommand returns the same code", S.main(["verdict", "--drills", os.path.join(tmp, "v-blind2")]) == 1
       and S.main(["verdict", "--drills", os.path.join(tmp, "v-1204")]) == 0)

    print("22. an entry made in the last six hours with no proof in the copy yet is pending, not a finding (2026-12-05)")
    import calendar
    ts = lambda s_: calendar.timegm(time.strptime(s_, "%Y-%m-%dT%H:%M:%SZ"))   # noqa: E731
    d = os.path.join(tmp, "fresh"); ent, roots, _ = build_ledger(d, pending_n=())
    os.remove(os.path.join(d, "ledger", "5.ots"))     # entry 5 was made at 2026-09-05T00:00:00Z
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-05T00:30:00Z"))
    ok("made 30 minutes before: pending and listed as not yet kept, no failure", a["failed"] == [] and a["pending"] == [5]
       and a["not_yet_kept"] == [5] and a["confirmed"] == 4, a)
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-05T05:59:59Z"))
    ok("made 5 h 59 min 59 s before: still pending", a["failed"] == [] and a["not_yet_kept"] == [5], a)
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-05T06:00:00Z"))
    ok("made 6 hours before: a finding (ots_missing)", a["failed"] == [{"n": 5, "why": "ots_missing"}] and a["not_yet_kept"] == [], a)
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-04T23:00:00Z"))
    ok("made after the drill's clock: a finding, not pending", a["failed"] == [{"n": 5, "why": "ots_missing"}], a)
    ent2 = dict(ent); ent2[5] = {k: v for k, v in ent[5].items() if k != "created_at"}
    a = S.check_anchors(d, ent2, Explorer(roots), now=ts("2026-09-05T00:30:00Z"))
    ok("no created_at: a finding", a["failed"] == [{"n": 5, "why": "ots_missing"}], a)
    ent3 = dict(ent); ent3[5] = dict(ent[5], created_at="2026-09-05 00:00:00")
    a = S.check_anchors(d, ent3, Explorer(roots), now=ts("2026-09-05T00:30:00Z"))
    ok("a created_at that is not a UTC time with Z: a finding", a["failed"] == [{"n": 5, "why": "ots_missing"}], a)
    os.remove(os.path.join(d, "ledger", "2.ots"))     # entry 2 was made on 2026-09-02, days before
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-05T00:30:00Z"))
    ok("an old entry with no proof is still a finding while the new one is pending", a["failed"] == [{"n": 2, "why": "ots_missing"}]
       and a["not_yet_kept"] == [5], a)
    d = os.path.join(tmp, "fresh2"); ent, roots, _ = build_ledger(d, pending_n=())
    os.remove(os.path.join(d, "ledger", "5.ots"))
    saved_wall = S._wall
    try:
        S._wall = lambda: ts("2026-09-05T00:30:00Z")
        r = run(d, Explorer(roots))
        ok("the drill on that copy: rebuilt, and it says what it does not establish about entry 5", r["outcome"] == "rebuilt"
           and r["anchors"]["not_yet_kept"] == [5] and any("made less than 6 hours before" in x for x in r["does_not_establish"]), r.get("outcome"))
        S._wall = lambda: ts("2026-09-05T07:00:00Z")
        r = run(d, Explorer(roots))
        ok("the same copy seven hours later: findings", r["outcome"] == "findings" and r["anchors"]["failed"][0]["why"] == "ots_missing", r.get("outcome"))
    finally:
        S._wall = saved_wall

    print("23. a copy from an earlier day: an entry with no proof is counted from the copy's time, not the drill's (2026-12-10)")
    d = os.path.join(tmp, "dayold"); ent, roots, _ = build_ledger(d, pending_n=())
    os.remove(os.path.join(d, "ledger", "5.ots"))     # entry 5 was made at 2026-09-05T00:00:00Z
    day_later = ts("2026-09-06T01:00:00Z")
    t1, b1 = S.copy_time({"copy": {"revision_date": "2026-09-05T10:00:00+09:00", "visit_date": "2026-09-05T03:00:00.500000+00:00"}})
    ok("the copy time is copy.revision_date, with its offset", t1 == ts("2026-09-05T01:00:00Z") and b1 == "copy.revision_date", (t1, b1))
    t2, b2 = S.copy_time({"copy": {"revision_date": None, "visit_date": "2026-09-05T03:00:00.500000+00:00"}})
    ok("without a revision date, copy.visit_date", t2 == ts("2026-09-05T03:00:00Z") + 0.5 and b2 == "copy.visit_date", (t2, b2))
    ok("a copy read from the branch has no copy time", S.copy_time({"custodian": "github"}) == (None, None)
       and S.copy_time({"copy": {"revision_date": "not a date"}}) == (None, None))
    a = S.check_anchors(d, ent, Explorer(roots), now=day_later, copy_at=t1, copy_basis=b1)
    ok("a day-old copy made 1 hour after the entry: pending, not a finding", a["failed"] == [] and a["pending"] == [5]
       and a["not_yet_kept"] == [5] and a["fresh_from"] == {"basis": "copy.revision_date", "at": "2026-09-05T01:00:00Z", "hours": 6}, a)
    a = S.check_anchors(d, ent, Explorer(roots), now=day_later, copy_at=ts("2026-09-05T07:00:00Z"), copy_basis="copy.revision_date")
    ok("a day-old copy made 7 hours after the entry: a finding (ots_missing)", a["failed"] == [{"n": 5, "why": "ots_missing"}]
       and a["not_yet_kept"] == [], a)
    a = S.check_anchors(d, ent, Explorer(roots), now=day_later)
    ok("the same day-old copy with no copy time: counted from the drill, a finding as before", a["failed"] == [{"n": 5, "why": "ots_missing"}]
       and a["fresh_from"]["basis"] == "drill_clock", a)
    a = S.check_anchors(d, ent, Explorer(roots), now=ts("2026-09-05T00:30:00Z"), copy_at=ts("2026-09-04T23:00:00Z"), copy_basis="copy.revision_date")
    ok("an entry made after the copy time is counted from the drill: 30 minutes, pending", a["failed"] == [] and a["not_yet_kept"] == [5], a)
    a = S.check_anchors(d, ent, Explorer(roots), now=day_later, copy_at=ts("2026-09-04T23:00:00Z"), copy_basis="copy.revision_date")
    ok("an entry made after the copy time, a day before the drill: a finding", a["failed"] == [{"n": 5, "why": "ots_missing"}], a)
    os.remove(os.path.join(d, "ledger", "2.ots"))     # entry 2 was made on 2026-09-02, days before the copy
    a = S.check_anchors(d, ent, Explorer(roots), now=day_later, copy_at=t1, copy_basis=b1)
    ok("an entry days older than the copy with no proof is still a finding", a["failed"] == [{"n": 2, "why": "ots_missing"}]
       and a["not_yet_kept"] == [5], a)
    ent4 = dict(ent); ent4[5] = dict(ent[5], created_at="2026-12-09T02:55:05.741Z")   # entry 478 of the ledger, 12-10
    a = S.check_anchors(d, {5: ent4[5]}, Explorer(roots), now=ts("2026-12-10T03:20:00Z"),
                        copy_at=S._iso_ts("2026-12-09T03:19:42Z"), copy_basis="copy.revision_date")
    ok("the drill of 2026-12-10 (entry made 02:55:05.741Z, copy 03:19:42Z, drill a day later): pending", a["failed"] == [] and a["pending"] == [5], a)
    d = os.path.join(tmp, "dayold2"); ent, roots, _ = build_ledger(d, pending_n=())
    os.remove(os.path.join(d, "ledger", "5.ots"))
    saved = (S._wall, S.copy_from_dir)
    try:
        S._wall = lambda: day_later
        for rd, outcome in (("2026-09-05T01:00:00Z", "rebuilt"), ("2026-09-05T07:00:00Z", "findings")):
            S.copy_from_dir = lambda path, rd=rd: (os.path.abspath(path), {"custodian": "local", "path": os.path.abspath(path),
                                                   "copy": {"kind": "cooked_ahead", "revision_date": rd, "visit_date": rd,
                                                            "is_todays_visit": False}})
            r = run(d, Explorer(roots))
            ok("the drill on a day-old copy dated %s: %s, and the report says what time it counted from" % (rd, outcome),
               r["outcome"] == outcome and r["anchors"]["fresh_from"]["basis"] == "copy.revision_date"
               and r["anchors"]["fresh_from"]["at"] == rd
               and (outcome == "findings" or any("made less than 6 hours before the copy was made (copy.revision_date, %s)" % rd in x
                                                for x in r["does_not_establish"])), r.get("outcome"))
    finally:
        S._wall, S.copy_from_dir = saved

    # ---- 24. 0.2.3: a copy too old is its own finding (copy_too_old) ----
    d = os.path.join(tmp, "oldcopy"); ent, roots, _ = build_ledger(d, pending_n=())
    saved = (S._wall, S.copy_from_dir)
    try:
        for rd, hrs in (("2026-09-05T01:00:00Z", 23.0), ("2026-09-04T12:00:00Z", 36.0), ("2026-09-04T10:47:00Z", 37.2)):
            S._wall = lambda: ts("2026-09-06T00:00:00Z")
            S.copy_from_dir = lambda path, rd=rd: (os.path.abspath(path), {"custodian": "local", "path": os.path.abspath(path),
                                                   "copy": {"kind": "cooked_ahead", "revision_date": rd, "visit_date": rd,
                                                            "is_todays_visit": False}})
            r = run(d, Explorer(roots))
            too = r.get("copy_too_old")
            want = hrs > 36
            ok("a copy %s hours old: outcome %s, copy_too_old %s" % (hrs, r["outcome"], "set" if want else "not set"),
               r["outcome"] == "rebuilt" and (too is not None) == want
               and (not want or (too["hours"] == hrs and too["limit_hours"] == 36 and too["basis"] == "copy.revision_date"
                                 and any("copy_too_old" in x for x in r["does_not_establish"]))), (r.get("outcome"), too))
        S.copy_from_dir = lambda path: (os.path.abspath(path), {"custodian": "local", "path": os.path.abspath(path)})
        r = run(d, Explorer(roots))
        ok("a copy with no date of its own (github, a directory): no copy_too_old", "copy_too_old" not in r, r.get("copy_too_old"))
    finally:
        S._wall, S.copy_from_dir = saved
    old = dict(rp("rebuilt", 418), copy_too_old={"hours": 38.8, "limit_hours": 36})
    rc, L = verdict_of("old1", old, rp("rebuilt", 437))
    ok("12-09 again (the Software Heritage copy 38.8 h old, GitHub's new): green, with a copy_too_old warning",
       rc == 0 and any("swh: copy_too_old" in x for x in L), L)
    rc, L = verdict_of("old2", old, rp("custodian_unavailable"))
    ok("the only rebuilt copy is too old: red", rc == 1 and any("every copy rebuilt today is older than 36 hours (swh)" in x for x in L), L)
    rc, L = verdict_of("old3", old, dict(rp("rebuilt", 437), copy_too_old={"hours": 40, "limit_hours": 36}))
    ok("both rebuilt copies too old: red", rc == 1 and any("(github, swh)" in x for x in L), L)
    rc, L = verdict_of("old4", rp("findings", 418), old)
    ok("findings still come first", rc == 1 and any("copy problems in: swh" in x for x in L), L)

    print("24. a spare explorer when one of the two does not answer; answers that differ stay findings (2026-12-22, 0.2.4)")
    waits, S.EXPLORER_WAITS = S.EXPLORER_WAITS, (0, 0)
    try:
        d = os.path.join(tmp, "spare"); _, roots, _ = build_ledger(d)
        fl = Flaky(roots, always={"blockstream.info"})
        r = run(d, fl)
        sp = r["anchors"]["asked"]["spare"]
        ok("blockstream down for good: mempool and the spare confirm the 4, nothing unconfirmed",
           r["outcome"] == "rebuilt" and r["anchors"]["confirmed"] == 4 and not r["anchors"]["unconfirmed"] and not r["anchors"]["failed"], r["anchors"])
        ok("the report names the spare and the heights it was asked for and answered",
           sp["explorer"] == "mempool.emzy.de" and sp["asked_for"] == [800001, 800002, 800004, 800005] and sp["answered_for"] == sp["asked_for"], sp)
        ex = Explorer(roots); r = run(d, ex)
        ok("both answer: the spare is not asked", r["anchors"]["confirmed"] == 4 and not any("emzy" in u for u in ex.calls)
           and r["anchors"]["asked"]["spare"]["asked_for"] == [], r["anchors"]["asked"]["spare"])
        class DownAnd(Flaky):
            def __init__(self, roots, always, disagree):
                super().__init__(roots, always); self.disagree = dict(disagree)
        r = run(d, DownAnd(roots, {"blockstream.info"}, {("mempool.emzy.de", 800001): "ab" * 32}))
        f = r["anchors"]["failed"]
        ok("blockstream down and the spare serves another root for 800001: a finding, not outvoted by mempool",
           r["outcome"] == "findings" and [x["n"] for x in f] == [1] and f[0]["why"] == "an_explorer_served_another_merkle_root"
           and f[0]["answers"]["800001"]["mempool.emzy.de"] == "ab" * 32 and r["anchors"]["confirmed"] == 3, r["anchors"])
        ex = Explorer(roots, disagree={("blockstream.info", 800002): "cd" * 32}); r = run(d, ex)
        ok("the two answer and differ: a finding, and the spare is not asked to break the tie",
           r["outcome"] == "findings" and [x["n"] for x in r["anchors"]["failed"]] == [2] and not any("emzy" in u for u in ex.calls), r["anchors"])
        fl = Flaky(roots, always={"blockstream.info", "mempool.space"})
        r = run(d, fl)
        ok("neither of the two answers: the spare is not asked (one answer cannot confirm), the 4 are unconfirmed",
           r["anchors"]["confirmed"] == 0 and len(r["anchors"]["unconfirmed"]) == 4 and not any("emzy" in u for u in fl.asked)
           and r["outcome"] == "rebuilt", r["anchors"])
        fl = Flaky(roots, always={"mempool.space"})
        r = run(d, fl)
        ok("mempool down: blockstream and the spare confirm the 4", r["anchors"]["confirmed"] == 4 and not r["anchors"]["unconfirmed"], r["anchors"])
        class LateSpare(Flaky):
            """blockstream down for good; the spare refuses until the clock reaches `until`"""
            def __init__(self, roots, until):
                super().__init__(roots, {"blockstream.info"}); self.until = until
            def __call__(self, url, timeout=60, data=None, method=None):
                if S.host_of(url) == "mempool.emzy.de" and CLK.t < self.until:
                    raise _ue.HTTPError(url, 503, "busy", None, None)
                return Flaky.__call__(self, url, timeout, data, method)
        r = run(d, LateSpare(roots, CLK.t + 20))
        ok("the spare busy in the first pass is asked again in the second pass and confirms",
           r["anchors"]["confirmed"] == 4 and r["anchors"]["asked"]["second_pass_heights"] == 4, r["anchors"])
    finally:
        S.EXPLORER_WAITS = waits
    for u in ["https://mempool.emzy.de/api/block-height/1"]:
        ok("the spare is on the allowlist (https only)", S.guard(u) == u)
    try:
        S.guard("http://mempool.emzy.de/api/x"); ok("the spare over http is refused", False)
    except S.Refused:
        ok("the spare over http is refused", True)
    # the explorer cache: a root two explorers served, either two, is reused; a row with a third that differs is not
    d = os.path.join(tmp, "spare-cache"); _, roots, _ = build_ledger(d)
    cache = os.path.join(tmp, "answers-spare.json")
    waits, S.EXPLORER_WAITS = S.EXPLORER_WAITS, (0, 0)
    try:
        S.drill("dir:" + d, os.path.join(d, ".w1"), fenced=False, get=Flaky(roots, always={"blockstream.info"}), explorer_cache=cache)
    finally:
        S.EXPLORER_WAITS = waits
    c = json.load(open(cache))
    ok("the cache keeps the roots mempool and the spare served, and not blockstream's error",
       sorted(c["heights"]["800001"]["roots"]) == ["mempool.emzy.de", "mempool.space"], c["heights"].get("800001"))
    ex = Explorer(roots)
    r = S.drill("dir:" + d, os.path.join(d, ".w2"), fenced=False, get=ex, explorer_cache=cache)
    ok("a second drill reuses them and asks no explorer", r["anchors"]["confirmed"] == 4 and ex.calls == [], ex.calls)
    c["heights"]["800001"]["roots"]["blockstream.info"] = "ab" * 32; json.dump(c, open(cache, "w"))
    ex = Explorer(roots)
    r = S.drill("dir:" + d, os.path.join(d, ".w3"), fenced=False, get=ex, explorer_cache=cache)
    ok("a kept row where a third explorer differs is asked again", r["anchors"]["confirmed"] == 4 and len(ex.calls) == 4
       and all("800001" in x for x in ex.calls), ex.calls)
    c["heights"]["800001"]["roots"] = {"mempool.space": c["heights"]["800002"]["roots"]["mempool.space"], "example.org": "00" * 32}
    json.dump(c, open(cache, "w"))
    ex = Explorer(roots)
    S.drill("dir:" + d, os.path.join(d, ".w4"), fenced=False, get=ex, explorer_cache=cache)
    ok("a kept row naming a host that is not an explorer is asked again", len(ex.calls) == 4, ex.calls)

    print("25. many entries unconfirmed: a warning one day, red two drills running (2026-12-22, share %s)" % S.UNCONFIRMED_RED_SHARE)
    half = [{"source": "swh", "outcome": "rebuilt", "confirmed": 200, "unconfirmed": 237},
            {"source": "github", "outcome": "rebuilt", "confirmed": 210, "unconfirmed": 227}]
    rc, L = verdict_of("share1", rp("rebuilt", 200, 237), rp("rebuilt", 210, 227), seen_ok)
    ok("more than half unconfirmed in both copies today, the drill before fine: a warning", rc == 0
       and any("at least 50% of the attested entries" in x and "red if the next" in x for x in L), L)
    rc, L = verdict_of("share2", rp("rebuilt", 200, 237), rp("rebuilt", 210, 227), half)
    ok("more than half unconfirmed two drills running: red", rc == 1 and any("two drills running, at least 50%" in x for x in L), L)
    rc, L = verdict_of("share3", rp("rebuilt", 200, 237), rp("rebuilt", 437, 0), half)
    ok("one copy confirms (nearly) all: not red, the other copy's unconfirmed are a warning", rc == 0 and not any("::error::" in x for x in L)
       and any("swh: 237 entries unconfirmed" in x for x in L), L)
    some = [{"source": "swh", "outcome": "rebuilt", "confirmed": 337, "unconfirmed": 100},
            {"source": "github", "outcome": "rebuilt", "confirmed": 337, "unconfirmed": 100}]
    rc, L = verdict_of("share4", rp("rebuilt", 337, 100), rp("rebuilt", 337, 100), some)
    ok("a quarter unconfirmed two drills running: warnings, not red", rc == 0 and not any("::error::" in x for x in L), L)
    rc, L = verdict_of("share5", rp("rebuilt", 0, 400), rp("rebuilt", 0, 437), half)
    ok("none confirmed today after a day with more than half unconfirmed: red, and it says none", rc == 1
       and any("two drills running, no entry could be confirmed" in x for x in L), L)

    print("26. the request to archive the repository: once a day, under our own name, and what it was answered is kept (2026-12-23, 0.2.5)")
    SV = os.path.join(tmp, "swh-save.json")
    ACC = json.dumps({"id": 2763518, "save_request_status": "accepted", "save_task_status": "pending"}).encode()
    NO = b"<!DOCTYPE html><title>403 Forbidden access, please respect https://www.softwareheritage.org/legal/users-ethical-charter/</title>"
    class FakeSave:
        def __init__(self, *answers): self.answers, self.calls = list(answers), []
        def __call__(self, url, timeout=60, data=None, method=None):
            S.guard(url); self.calls.append((method, url, data)); a = self.answers.pop(0)
            if isinstance(a, Exception): raise a
            if a[0] >= 400: raise urllib.error.HTTPError(url, a[0], "x", {}, io.BytesIO(a[1]))
            return a
    T0 = 1798000000.0; DAY = 86400.0; HOUR = 3600.0
    g = FakeSave((200, ACC)); rec, skipped = S.save_request(SV, get=g, now=T0)
    ok("one POST for this repository, accepted, and the answer is on record", skipped is None and g.calls == [("POST", S.SWH_API + "/origin/save/git/url/" + S.REPO_ORIGIN + "/", b"")]
       and rec["outcome"] == "accepted" and rec["save_request_id"] == 2763518 and rec["answer"]["http_status"] == 200 and json.load(open(SV)) == rec, rec)
    g = FakeSave(); r2, skipped = S.save_request(SV, get=g, now=T0 + 6 * HOUR)
    ok("a second run of the same day asks nothing", g.calls == [] and "already asked" in skipped and r2 == rec, skipped)
    g = FakeSave((403, NO)); rec, skipped = S.save_request(SV, get=g, now=T0 + DAY)
    ok("the next day it asks again; a 403 is refused, with the page's words, and the last accepted day stays", skipped is None and rec["outcome"] == "refused"
       and rec["answer"]["http_status"] == 403 and "ethical-charter" in rec["answer"]["body"] and rec["last_accepted_at"] == S.time.strftime("%Y-%m-%dT%H:%M:%SZ", S.time.gmtime(T0)), rec)
    g = FakeSave(); _, s1 = S.save_request(SV, get=g, now=T0 + 2 * DAY); _, s2 = S.save_request(SV, get=g, now=T0 + 7 * DAY)
    ok("a refusal is not repeated for a week", g.calls == [] and "refused with HTTP 403" in s1 and s2, (s1, s2))
    g = FakeSave((200, ACC)); rec, skipped = S.save_request(SV, get=g, now=T0 + 8 * DAY + 1)
    ok("after a week it asks once more", len(g.calls) == 1 and rec["outcome"] == "accepted", rec)
    for what, a, want in (("a request answered 200 but rejected is refused", (200, json.dumps({"id": 1, "save_request_status": "rejected"}).encode()), "refused"),
                          ("a 429 is no refusal: the next run asks", (429, b"slow"), "no_answer"), ("a 503 is no answer", (503, b""), "no_answer"),
                          ("a network error is no answer, on record", urllib.error.URLError("unreachable"), "no_answer")):
        os.remove(SV); g = FakeSave(a, (200, ACC)); rec, _ = S.save_request(SV, get=g, now=T0); again, sk = S.save_request(SV, get=g, now=T0 + HOUR)
        ok(what, rec["outcome"] == want and ((sk is None and again["outcome"] == "accepted") if want == "no_answer" else sk is not None), (rec, sk))
    for junk in ("not json", "[]", '{"asked_at": "yesterday", "outcome": "refused"}'):
        open(SV, "w").write(junk); g = FakeSave((200, ACC)); rec, sk = S.save_request(SV, get=g, now=T0)
        ok("a record that cannot be read does not stop the request (%s)" % junk[:9], sk is None and len(g.calls) == 1 and rec["outcome"] == "accepted", rec)
    ok("the request says who asks", S.UA.startswith("nenrin-survive-v0/") and S.REPO_ORIGIN in S.UA, S.UA)
    wf = lambda n: open(os.path.join(HERE, "..", "..", "..", "..", ".github", "workflows", n), encoding="utf-8").read()
    if os.path.isdir(os.path.join(HERE, "..", "..", "..", "..", ".github", "workflows")):
        ok("one workflow asks, through this file, and no workflow posts to the save API by itself",
           wf("survive-drill.yml").count("survive.py\" save --out") == 1 and "survive.py" not in wf("evidence-mirror.yml")
           and not any("origin/save" in wf(n) for n in os.listdir(os.path.join(HERE, "..", "..", "..", "..", ".github", "workflows")) if n.endswith((".yml", ".yaml"))))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(("=== NG %d / %d ===" % (fails, ran)) if fails else ("survive-v0 全%d件 通過" % ran))
sys.exit(1 if fails else 0)
