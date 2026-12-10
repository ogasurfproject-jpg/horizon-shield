"""4c (resume_complete): the Resume of an endpoint lists every anchored agreement and admission the ledger holds for its
host, not only those in the newest entries.

Why (2026-12-10): GET /resume read the newest 400 ledger entries and did not say so. From 2026-12-06 agreement batches
older than that window dropped out of agreements[] and admissions[] one by one (entry 83's contract on 2026-12-10, nine
admissions of entries 80 and 85), and checks 4 and 4b did not see it: both look at a record of the last days.

What it reads (GET only): the Resume of the endpoint, /ledger/head for seq, every ledger entry whose record is an
agreement batch (nenrin-agreement-batch-v1), and, only for a batch row the Resume does not name, that record by its sha
(/agreement/{sha}, /admission/{sha}) to see whose it is. It holds the Resume to the batches:
  a. scan.agreements_read covers entries 1 to seq (the Resume says it read every entry for agreements);
  b. every intake row (kind contract or agreement) whose parties cover the host is in agreements[] or not_counted;
  c. every other pool record whose parties cover the host is in agreements[] or not_counted;
  d. every a2a-admission-v0 row whose relying party covers the host is in admissions[] or not_counted;
  ("covers": the host is the domain or under it, as the Resume reads it.)
  e. the sentinels (records in old entries, chosen because they are old) are listed: SENTINELS.
Red when any fails. Unreachable endpoints are red (the day's one issue and one mail carry it, as for every check).
Before COUNTED_FROM it is a dormant notice (not counted), with what it found in facts.would_be.

  python3 -I resume_complete.py --selftest
  python3 -I resume_complete.py --live [ENDPOINT]      read-only, prints the check as JSON
"""
import concurrent.futures, datetime, json, sys, urllib.parse, urllib.request

LEDGER = "https://ledger.horizonshield.dev"
ENDPOINT = "https://shield.the-horizons-innovation.com/"
HOST = "shield.the-horizons-innovation.com"
# records in old entries, listed every day: entry 83's contract (the one that dropped on 2026-12-10) and one admission
# of entry 80 (dropped the same day)
SENTINELS = {
    "agreements": ["e1fa47a049a94fd725efafa0a1d603e51a16158c58d2638d4c9052c1329109c8"],
    "admissions": ["381d4ec9b5cc5b24c47277e0982f19899744e6e0b9b5d9dc10244666011f4c6e"],
}
CID = "4c_resume_complete"
# until this time a Resume without scan.agreements_read is the Resume of before the fix (PR #226): the check is a notice
# (dormant), not red. From it on, such a Resume is red. Move it if the deploy of the fix moves.
COUNTED_FROM = datetime.datetime(2026, 12, 12, 0, 0, tzinfo=datetime.timezone.utc)
WORKERS = 8   # entries read at once
INTAKE_KINDS = ("contract", "agreement")
SKIP = ("a2a-admission-v0", "a2a-revocation-v0", "furui-check-day-v0")


def covers(host, d):
    """the Resume's rule: a record of d is read on the endpoint host when host is d or under d"""
    d = d.lower()
    return host == d or host.endswith("." + d)


class Unreachable(Exception):
    pass


def c(state, why, **facts):
    return {"id": CID, "state": state, "why": why, "facts": facts}


def _rec(x):
    """the record a /admission/{sha} or /agreement/{sha} answer carries (record_canonical), or {}"""
    try:
        r = json.loads(x.get("record_canonical") or "")
    except (ValueError, TypeError):
        return {}
    return r if isinstance(r, dict) else {}


def check(get, endpoint=ENDPOINT, host=HOST, sentinels=SENTINELS, now=None):
    """get(url) gives (status, parsed JSON) or raises an exception named Unreachable (this module's or tooshi_daily's).
    Before COUNTED_FROM (a run with now) the check is dormant: a notice whose facts carry what it found (would_be)."""
    r = _check(get, endpoint, host, sentinels)
    if now is not None and now < COUNTED_FROM:
        return c("notice", "dormant: counted from %s, after the fix that reads every entry is deployed; today it found: %s %s"
                 % (COUNTED_FROM.strftime("%Y-%m-%dT%H:%MZ"), r["state"], r["why"]), dormant=True, would_be=r["state"], **r["facts"])
    return r


def _check(get, endpoint, host, sentinels):
    try:
        s, r = get(LEDGER + "/resume?endpoint=" + urllib.parse.quote(endpoint, safe=""))
        if s != 200 or not isinstance(r, dict):
            return c("red", "the Resume of %s answered http %s" % (endpoint, s))
        scan = r.get("scan") if isinstance(r.get("scan"), dict) else {}
        ar = scan.get("agreements_read")
        rseq = scan.get("seq")
        hs, head = get(LEDGER + "/ledger/head")
        seq = head.get("n") if hs == 200 and isinstance(head, dict) else None
        if not isinstance(seq, int):
            return c("red", "/ledger/head answered http %s without n" % hs)
        # a. the Resume says it read every entry for agreements (its own seq; the head may have moved by one since)
        if not (isinstance(ar, dict) and ar.get("from_n") == 1 and isinstance(rseq, int) and ar.get("to_n") == rseq):
            return c("red", "the Resume does not say it read every entry for agreements (scan.agreements_read %s, scan.seq %s)" % (json.dumps(ar), rseq), seq=seq)
        agr = {x.get("record_sha256") for x in r.get("agreements") or [] if isinstance(x, dict)}
        adm = {x.get("record_sha256") for x in r.get("admissions") or [] if isinstance(x, dict)}
        nc = {x.get("record_sha256") for x in r.get("not_counted") or [] if isinstance(x, dict)}
        missing, looked, batches = [], 0, 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS) as ex:
            got = list(ex.map(lambda n: get(LEDGER + "/ledger/%d?format=json" % n), range(1, rseq + 1)))
        for n, (es, e) in zip(range(1, rseq + 1), got):
            if es != 200 or not isinstance(e, dict):
                return c("red", "ledger entry %d answered http %s" % (n, es), seq=seq)
            rc = e.get("record_canonical")
            if not isinstance(rc, str) or "nenrin-agreement-batch-v1" not in rc:
                continue
            try:
                b = json.loads(rc)
            except ValueError:
                continue
            if not (isinstance(b, dict) and b.get("schema") == "nenrin-agreement-batch-v1" and isinstance(b.get("records"), list)):
                continue
            if e.get("ots_status") != "confirmed":
                continue   # not anchored in Bitcoin yet: the Resume names such rows as not anchored, not as agreements
            batches += 1
            for row in b["records"]:
                if not isinstance(row, dict):
                    continue
                if isinstance(row.get("sha"), str) and not isinstance(row.get("canonical_sha256"), str):
                    # a row the agreement intake wrote: the Resume reads kinds contract and agreement (resume-v1/intake_rows.mjs)
                    sha = row["sha"].lower()
                    if row.get("kind") in INTAKE_KINDS and any(covers(host, d) for d in (row.get("parties") or []) if isinstance(d, str)) \
                            and sha not in agr and sha not in nc:
                        missing.append({"n": n, "kind": row["kind"], "record_sha256": sha})
                    continue
                cs = row.get("canonical_sha256")
                sch = row.get("record_schema")
                if not isinstance(cs, str) or cs in agr or cs in adm or cs in nc:
                    continue
                if sch in SKIP:
                    if sch != "a2a-admission-v0":
                        continue
                    looked += 1
                    xs, x = get(LEDGER + "/admission/" + cs)
                    if xs != 200 or not isinstance(x, dict):
                        return c("red", "the admission %s of entry %d answered http %s" % (cs[:16], n, xs), seq=seq)
                    rp = (_rec(x).get("relying_party") or {}).get("domain")
                    if isinstance(rp, str) and covers(host, rp):
                        missing.append({"n": n, "kind": "admission", "record_sha256": cs})
                else:
                    # any other record in the pool is read as an agreement when its parties name the host (worker.js (a2))
                    looked += 1
                    xs, x = get(LEDGER + "/agreement/" + cs)
                    if xs != 200 or not isinstance(x, dict):
                        return c("red", "the agreement %s of entry %d answered http %s" % (cs[:16], n, xs), seq=seq)
                    doms = {str(g.get("domain")).lower() for g in (_rec(x).get("parties") or []) if isinstance(g, dict) and isinstance(g.get("domain"), str)}
                    if any(covers(host, d) for d in doms):
                        missing.append({"n": n, "kind": "agreement", "record_sha256": cs})
        sent = [s_ for s_ in sentinels.get("agreements", []) if s_ not in agr] + [s_ for s_ in sentinels.get("admissions", []) if s_ not in adm]
        facts = {"seq": seq, "resume_seq": rseq, "batches_read": batches, "rows_looked_up": looked, "agreements": len(agr), "admissions": len(adm),
                 "missing": missing[:20], "missing_count": len(missing), "sentinels_missing": sent}
        if missing or sent:
            return c("red", "the Resume of %s leaves out %d anchored record(s) of %s that the ledger holds%s" % (
                endpoint, len(missing), host, (" and %d sentinel(s)" % len(sent)) if sent else ""), **facts)
        return c("ok", "every anchored contract, agreement and admission of %s in entries 1 to %d is in the Resume of %s (listed or named in not_counted); the sentinels are listed" % (host, rseq, endpoint), **facts)
    except Exception as e:   # noqa: BLE001  a check never stops the run
        if type(e).__name__ == "Unreachable":
            return c("red", "an endpoint did not answer: " + str(e))
        return c("red", "an answer did not have its shape: %s" % type(e).__name__)


def live_get(url):
    req = urllib.request.Request(url, headers={"accept": "application/json", "user-agent": "tooshi-resume-complete"})
    try:
        with urllib.request.urlopen(req, timeout=30) as x:
            return x.status, json.loads(x.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise Unreachable("%s: %s" % (url, e))


def selftest():
    H = lambda ch: ch * 64
    CON83, CON132, ADM80, ADM_OTHER, AGR48, AGR_OURS = H("a"), H("b"), H("c"), H("d"), H("e"), H("7")
    def batch(n, rows, ots="confirmed"):
        return {"n": n, "ots_status": ots, "record_canonical": json.dumps({"schema": "nenrin-agreement-batch-v1", "records": rows})}
    def world(resume, seq=6, extra_entries=None):
        ents = {1: {"n": 1, "ots_status": "confirmed", "record_canonical": "plain"},
                2: batch(2, [{"sha": CON83, "kind": "contract", "parties": ["the-horizons-innovation.com", HOST]}]),
                3: batch(3, [{"canonical_sha256": ADM80, "record_schema": "a2a-admission-v0"}, {"canonical_sha256": ADM_OTHER, "record_schema": "a2a-admission-v0"}]),
                4: batch(4, [{"canonical_sha256": AGR48, "record_schema": "a2a-agreement-v1.1"}]),
                5: batch(5, [{"sha": CON132, "kind": "contract", "parties": [HOST]}, {"sha": H("f"), "kind": "execution", "parties": [HOST]}]),
                6: {"n": 6, "ots_status": "confirmed", "record_canonical": "this mentions nenrin-agreement-batch-v1 only"}}
        ents.update(extra_entries or {})
        w = {LEDGER + "/ledger/head": (200, {"n": seq})}
        for n, e in ents.items():
            w[LEDGER + "/ledger/%d?format=json" % n] = (200, e)
        rc = lambda o: {"canonical_sha256": "x", "status": "anchored", "record_canonical": json.dumps(o)}
        w[LEDGER + "/admission/" + ADM80] = (200, rc({"schema": "a2a-admission-v0", "relying_party": {"domain": HOST}}))
        w[LEDGER + "/admission/" + ADM_OTHER] = (200, rc({"schema": "a2a-admission-v0", "relying_party": {"domain": "other.example"}}))
        w[LEDGER + "/agreement/" + AGR48] = (200, rc({"schema": "a2a-agreement-v1.1", "parties": [{"domain": "horizonshield.dev"}, {"domain": "api.example"}]}))
        w[LEDGER + "/agreement/" + AGR_OURS] = (200, rc({"schema": "a2a-agreement-v1.1", "parties": [{"domain": HOST}, {"domain": "api.example"}]}))
        w[LEDGER + "/resume?endpoint=" + urllib.parse.quote(ENDPOINT, safe="")] = (200, resume)
        def get(u):
            if u not in w:
                return 404, None
            return w[u]
        return get
    S = {"agreements": [CON83], "admissions": [ADM80]}
    good = {"agreements": [{"record_sha256": CON83}, {"record_sha256": CON132}], "admissions": [{"record_sha256": ADM80}], "not_counted": [],
            "scan": {"seq": 6, "agreements_read": {"from_n": 1, "to_n": 6}}}
    cases = []
    r = check(world(good), sentinels=S); cases.append(("all listed: ok", r["state"], "ok"))
    cases.append(("the other host's admission and agreement are not counted against this host", r["facts"]["missing_count"], 0))
    old = dict(good, scan={"seq": 6, "entries_read": 6, "ceiling": 400})
    part = dict(good, scan={"seq": 6, "agreements_read": {"from_n": 3, "to_n": 6}})
    no83 = dict(good, agreements=[{"record_sha256": CON132}])
    r = check(world(old), sentinels=S); cases.append(("the Resume of before the fix (no agreements_read): red", r["state"], "red"))
    early, late = COUNTED_FROM - datetime.timedelta(hours=1), COUNTED_FROM + datetime.timedelta(hours=1)
    r = check(world(old), sentinels=S, now=early); cases.append(("before COUNTED_FROM, the Resume of before the fix: a dormant notice", (r["state"], r["facts"].get("dormant")), ("notice", True)))
    r = check(world(old), sentinels=S, now=late); cases.append(("from COUNTED_FROM, the Resume of before the fix: red", r["state"], "red"))
    r = check(world(no83), sentinels=S, now=early); cases.append(("before COUNTED_FROM, a Resume leaving out 83: a notice whose facts say red", (r["state"], r["facts"].get("would_be"), r["facts"].get("missing_count")), ("notice", "red", 1)))
    r = check(world(no83), sentinels=S, now=late); cases.append(("from COUNTED_FROM, a Resume leaving out 83: red", r["state"], "red"))
    class Unreachable(Exception):   # tooshi_daily's own class, same name
        pass
    def down2(u):
        raise Unreachable(u)
    r = check(down2, sentinels=S); cases.append(("tooshi_daily's Unreachable: red, an endpoint did not answer", (r["state"], r["why"].startswith("an endpoint did not answer")), ("red", True)))
    r = check(world(part), sentinels=S); cases.append(("agreements_read from 3: red", r["state"], "red"))
    no83 = dict(good, agreements=[{"record_sha256": CON132}])
    r = check(world(no83), sentinels=S); cases.append(("entry 83's contract left out: red, named", (r["state"], r["facts"]["missing"][0]["record_sha256"] if r["facts"].get("missing") else None, r["facts"]["sentinels_missing"]), ("red", CON83, [CON83])))
    nc83 = dict(no83, not_counted=[{"record_sha256": CON83, "why": "attribution_withheld"}])
    r = check(world(nc83), sentinels={"agreements": [], "admissions": [ADM80]}); cases.append(("a contract named in not_counted is accounted for: ok", r["state"], "ok"))
    no80 = dict(good, admissions=[])
    r = check(world(no80), sentinels={"agreements": [CON83], "admissions": []}); cases.append(("an admission of the host left out: red", (r["state"], r["facts"]["missing_count"]), ("red", 1)))
    r = check(world(dict(good, scan={"seq": 7, "agreements_read": {"from_n": 1, "to_n": 7}}), seq=7,
                    extra_entries={7: batch(7, [{"canonical_sha256": AGR_OURS, "record_schema": "a2a-agreement-v1.1"}])}), sentinels=S)
    cases.append(("an a2a agreement naming the host as a party, left out: red", (r["state"], r["facts"]["missing_count"]), ("red", 1)))
    pend = dict(good)
    r = check(world(pend, seq=7, extra_entries={7: batch(7, [{"sha": H("9"), "kind": "contract", "parties": [HOST]}], ots="pending")}), sentinels=S)
    cases.append(("a batch not yet confirmed is not required (the Resume's own seq 6 bounds the read too)", r["state"], "ok"))
    def down(u):
        raise Unreachable(u)
    r = check(down, sentinels=S); cases.append(("the ledger does not answer: red", r["state"], "red"))
    bad = 0
    for name, got, want in cases:
        ok = got == want
        bad += not ok
        print(("ok   " if ok else "NG   ") + name + ("" if ok else "   got %r want %r" % (got, want)))
    print("resume_complete selftest: %d of %d" % (len(cases) - bad, len(cases)))
    return bad


if __name__ == "__main__":
    if sys.argv[1:2] == ["--selftest"]:
        sys.exit(1 if selftest() else 0)
    if sys.argv[1:2] == ["--live"]:
        ep = sys.argv[2] if len(sys.argv) > 2 else ENDPOINT
        host = urllib.parse.urlparse(ep).hostname
        print(json.dumps(check(live_get, ep, host), indent=1))
        sys.exit(0)
    print(__doc__)
