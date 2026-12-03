#!/usr/bin/env python3
"""Offline tests for survive.py. No network: explorers are mocked, the copy is built on disk.

One case uses a real proof: fixtures/ledger66.ots is the OpenTimestamps proof of JIDEC ledger entry 66
(claim 0c3bebf7...), and the two merkle roots below are the ones blockstream.info and mempool.space both
served for blocks 969240 and 969244 on 2026-09-30. The rest are synthetic ledgers that break one thing each.
"""
import io, json, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import survive as S
from opentimestamps.core.timestamp import Timestamp, DetachedTimestampFile
from opentimestamps.core.op import OpAppend, OpSHA256
from opentimestamps.core.notary import BitcoinBlockHeaderAttestation, PendingAttestation
from opentimestamps.core.serialize import BytesSerializationContext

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

    print("14. an explorer that refuses is asked again, and a failure says what each explorer answered (2026-12-03)")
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
        fl = Flaky(roots, always={"mempool.space"})
        r = run(d, fl)
        f = r["anchors"]["failed"]
        ok("an explorer that keeps refusing leaves the 4 entries failed, not confirmed by one explorer alone",
           r["anchors"]["confirmed"] == 0 and len(f) == 4
           and all(x["why"] == "merkle_root_not_confirmed_by_both_explorers" for x in f), r["anchors"])
        ok("each failure says what each explorer answered for each height and which root the proof needed",
           all(x["answers"][str(h)]["mempool.space"] == "error: HTTPError 429"
               and x["answers"][str(h)]["blockstream.info"] == x["want"][str(h)] for x in f for h in x["heights"]), f)
        ok("the refusing explorer was asked %d times for each of the 4 heights" % S.EXPLORER_TRIES,
           sum(1 for u in fl.asked if "mempool.space" in u) == 4 * S.EXPLORER_TRIES, len(fl.asked))
        spent, S._retry_spent[0] = S._retry_spent[0], S.EXPLORER_RETRY_BUDGET
        S.EXPLORER_WAITS = (1, 1)
        fl = Flaky(roots, always={"mempool.space"})
        r = run(d, fl)
        S._retry_spent[0] = spent
        ok("with the retry budget spent, a refusing explorer is asked once per height and nothing waits",
           sum(1 for u in fl.asked if "mempool.space" in u) == 4 and len(r["anchors"]["failed"]) == 4, len(fl.asked))
    finally:
        S.EXPLORER_WAITS = waits
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(("=== NG %d / %d ===" % (fails, ran)) if fails else ("survive-v0 全%d件 通過" % ran))
sys.exit(1 if fails else 0)
