#!/usr/bin/env python3
"""jidec_stamp_test: the block an entry records is the earliest Bitcoin attestation in the proof (2026-10-12, entry 86); the pending fetch retries only a timeout or a 5xx (2026-11-05); the pending fetch waits up to 240 s a try and every other ledger call 60 s (2026-12-08); the entries of a run are stamped together, in one submission, and not while the ledger writes the day's batches (2026-12-21, the settlement of 2026-12-19); the wait of an entry is counted from times read from the public entry, because the pending list carries none, and a wait that cannot be told is red (2026-12-21)."""
import os, sys
os.environ.setdefault("LEDGER_URL", "https://ledger.invalid")
os.environ.setdefault("LEDGER_ADMIN_TOKEN", "test")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jidec_stamp as J  # noqa: E402

INFO_86 = """File sha256 hash: 2cf03de3edea266bddbc39fdd0a3e046f2d181cb8828a82d4b691ac8495744ba
Timestamp:
append 1a2b
sha256
 -> append 3c4d
    sha256
    verify BitcoinBlockHeaderAttestation(971047)
 -> append 5e6f
    sha256
    verify BitcoinBlockHeaderAttestation(971024)
 -> verify PendingAttestation('https://finney.calendar.eternitywall.com')
"""
checks = [
    ("two attestations, later printed first: the earliest (971024) is recorded", J.earliest_bitcoin_height(INFO_86) == 971024),
    ("one attestation: that one", J.earliest_bitcoin_height("verify BitcoinBlockHeaderAttestation(970852)") == 970852),
    ("pending only: None, so the entry stays pending", J.earliest_bitcoin_height("verify PendingAttestation('https://a.pool.opentimestamps.org')") is None),
    ("empty or missing output: None", J.earliest_bitcoin_height("") is None and J.earliest_bitcoin_height(None) is None),
]
import datetime  # noqa: E402
NOW = datetime.datetime(2026, 10, 19, 12, 0, tzinfo=datetime.timezone.utc)
E = [{"n": 1, "ots_status": "unstamped", "created_at": "2026-10-19T09:00:00Z"},
     {"n": 2, "ots_status": "unstamped", "created_at": "2026-10-19T03:00:00.000Z"},
     {"n": 3, "ots_status": "pending", "created_at": "2026-10-16T00:00:00Z", "stamped_at": "2026-10-18T00:00:00Z"},
     {"n": 4, "ots_status": "pending", "created_at": "2026-10-16T00:00:00Z", "stamped_at": "2026-10-17T00:00:00Z"},
     {"n": 5, "ots_status": "pending", "created_at": "2026-10-16T00:00:00Z"},
     {"n": 6, "ots_status": "confirmed", "created_at": "2026-10-01T00:00:00Z"},
     {"n": 7, "ots_status": "unstamped", "created_at": "not a time"}]
checks += [
    ("stalled: unstamped 9 h and pending 60 h are late; 3 h, 36 h, confirmed and an unreadable time are not",
     [n for n, _, _ in J.stalled(E, set(), NOW)] == [2, 4, 5]),
    ("stalled: an entry this run moved is not late, whatever its age", [n for n, _, _ in J.stalled(E, {2, 4, 5}, NOW)] == []),
]
import socket, urllib.error, urllib.request  # noqa: E402


def fake_get(seq, calls):
    def get(path):
        calls.append(path)
        x = seq.pop(0)
        if isinstance(x, Exception):
            raise x
        return x
    return get


def pend(seq, waits=(10, 30)):
    calls, slept = [], []
    try:
        r = J.fetch_pending(fake_get(list(seq), calls), slept.append, waits)
    except J.ApiError as ex:
        r = ex
    return r, len(calls), slept


T = J.ApiError("GET /ledger/pending -> The read operation timed out", None, True)
OK = {"pending": [{"n": 9}]}
r1 = pend([T, T, OK])
r2 = pend([J.ApiError("GET /ledger/pending -> HTTP 503 ", 503, True), OK])
r3 = pend([T, T, T, OK])
r4 = pend([J.ApiError("GET /ledger/pending -> HTTP 401 ", 401, False), OK])
r5 = pend([J.ApiError("GET /ledger/pending -> network error: [Errno -2] Name or service not known", None, False), OK])
checks += [
    ("pending fetch: two timeouts then an answer, the answer is used after waits of 10 and 30 s",
     r1 == ([{"n": 9}], 3, [10, 30])),
    ("pending fetch: a 503 then an answer, one wait of 10 s", r2 == ([{"n": 9}], 2, [10])),
    ("pending fetch: three timeouts are still a failure, and no fourth try",
     isinstance(r3[0], J.ApiError) and r3[1:] == (3, [10, 30])),
    ("pending fetch: a 401 stops at once (no wait, no second try)", isinstance(r4[0], J.ApiError) and r4[1:] == (1, [])),
    ("pending fetch: a name that does not resolve stops at once", isinstance(r5[0], J.ApiError) and r5[1:] == (1, [])),
]
try:
    pend([ValueError("not JSON"), OK])
    r6ok = False
except ValueError:
    r6ok = True
checks.append(("pending fetch: an error that is not a ledger call error (a body that is not JSON) is not retried", r6ok))


def api_with(exc):
    real = urllib.request.urlopen

    def boom(*a, **k):
        raise exc
    urllib.request.urlopen = boom
    try:
        J.api("/ledger/pending")
    except J.ApiError as ex:
        return ex.retryable, ex.code, str(ex)
    finally:
        urllib.request.urlopen = real
    return None


def http_error(code):
    return urllib.error.HTTPError("https://ledger.invalid/ledger/pending", code, "x", {}, None)


a1 = api_with(TimeoutError("The read operation timed out"))
a2 = api_with(socket.timeout("timed out"))
a3 = api_with(urllib.error.URLError(socket.timeout("timed out")))
a4 = api_with(http_error(502))
a5 = api_with(http_error(401))
a6 = api_with(urllib.error.URLError(ConnectionRefusedError(61, "Connection refused")))
checks += [
    ("api: a read timeout (the 2026-11-04 19:17 UTC failure) is a retryable ledger error with the same words",
     a1 is not None and a1[0] is True and "The read operation timed out" in a1[2]),
    ("api: socket.timeout and a URLError around a timeout are retryable", a2 is not None and a2[0] is True and a3 is not None and a3[0] is True),
    ("api: HTTP 502 is retryable and keeps its code", a4 is not None and a4[:2] == (True, 502) and "HTTP 502" in a4[2]),
    ("api: HTTP 401 and a refused connection are not retryable",
     a5 is not None and a5[:2] == (False, 401) and a6 is not None and a6[0] is False and "network error" in a6[2]),
    ("the waits are 10 and 30 s, three tries in all", J.PENDING_WAITS == (10, 30)),
]


def timeout_of(call):
    """The timeout urlopen was given for one call of J.api (or of the default pending fetch)."""
    seen = []
    real = urllib.request.urlopen

    class R:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"pending": []}'

    def fake(req, timeout=None):
        seen.append(timeout)
        return R()
    urllib.request.urlopen = fake
    try:
        call()
    finally:
        urllib.request.urlopen = real
    return seen


checks += [
    ("the pending fetch waits up to 240 s a try (2026-12-07 15:17 and 16:17 UTC: three 60 s timeouts at 460 entries)",
     J.PENDING_TIMEOUT == 240 and timeout_of(lambda: J.fetch_pending()) == [240]),
    ("every other ledger call keeps 60 s", timeout_of(lambda: J.api("/ledger/1/ots", "POST", {"x": 1})) == [60] and timeout_of(lambda: J.api("/ledger/pending")) == [60]),
]
# 2026-12-21. The settlement of 2026-12-19: the admission's batch (545, 00:30 UTC) and the execution's batch
# (548, 00:45 UTC) were stamped on their own, by different runs, and the execution reached an earlier block.
import tempfile  # noqa: E402


def at(h, m):
    return datetime.datetime(2026, 12, 21, h, m, tzinfo=datetime.timezone.utc)


checks += [
    ("batch window: 00:24 and 00:55 stamp, 00:25, 00:30, 00:45 and 00:54 hold, other hours stamp",
     [J.in_batch_window(at(0, m)) for m in (24, 25, 30, 45, 54, 55)] == [False, True, True, True, True, False]
     and not J.in_batch_window(at(1, 17)) and not J.in_batch_window(at(12, 30)) and not J.in_batch_window(at(23, 59))),
]
P = [{"n": 550, "ots_status": "unstamped", "record_canonical": "a"}, {"n": 549, "ots_status": "pending", "record_canonical": "b"},
     {"n": 551, "ots_status": "unstamped", "record_canonical": "c"}, "not a dict"]
s1, u1, h1 = J.split_pending(P, at(1, 17))
s2, u2, h2 = J.split_pending(P, at(0, 44))
checks += [
    ("split: at 01:17 both unstamped entries are stamped, the pending one and the odd item go to the upgrade path",
     [e["n"] for e in s1] == [550, 551] and u1 == [P[1], P[3]] and h1 == []),
    ("split: at 00:44 (the Mac job's minute) nothing is stamped, the unstamped are held, upgrades go on",
     s2 == [] and [e["n"] for e in h2] == [550, 551] and u2 == [P[1], P[3]]),
]
INFO_NEW = """File sha256 hash: 00
Timestamp:
append 11
sha256
 -> append 22
    sha256
    verify PendingAttestation('https://alice.btc.calendar.opentimestamps.org')
 -> verify PendingAttestation('https://bob.btc.calendar.opentimestamps.org')
 -> verify PendingAttestation('https://alice.btc.calendar.opentimestamps.org')
"""
checks.append(("calendars named by ots info, in order, once each",
               J.calendars_of(INFO_NEW) == ["https://alice.btc.calendar.opentimestamps.org", "https://bob.btc.calendar.opentimestamps.org"]
               and J.calendars_of("") == [] and J.calendars_of(None) == []))


class Done:
    def __init__(self, rc=0, out="", err=""):
        self.returncode, self.stdout, self.stderr = rc, out, err


def together(entries, write_for):
    """Run stamp_together in a fresh directory with a fake `ots`: `stamp` writes .ots only for the claim files
    in write_for. Returns (the ots commands, the posts, moved, the bytes each claim file got)."""
    cmds, posts = [], []
    d = tempfile.mkdtemp()
    old = os.getcwd()
    os.chdir(d)
    try:
        open("claim_551.txt.ots", "wb").write(b"stale")

        def runner(cmd):
            cmds.append(cmd)
            if cmd[:2] == ["ots", "stamp"]:
                for fn in cmd[2:]:
                    if fn in write_for:
                        open(fn + ".ots", "wb").write(("ots of " + fn).encode())
                return Done(0, "", "Submitting to remote calendar https://a.pool.opentimestamps.org")
            return Done(0, INFO_NEW)
        moved = J.stamp_together(entries, runner, lambda path, method, body: posts.append((path, method, body)))
        claims = {e["n"]: open("claim_%d.txt" % e["n"], encoding="utf-8").read() for e in entries}
    finally:
        os.chdir(old)
    return cmds, posts, moved, claims


E2 = [{"n": 550, "ots_status": "unstamped", "record_canonical": "{\"a\":1}"},
      {"n": 551, "ots_status": "unstamped", "record_canonical": "{\"b\":\"\u00e9\"}"}]
c1, p1, m1, k1 = together(E2, {"claim_550.txt", "claim_551.txt"})
stamps = [c for c in c1 if c[:2] == ["ots", "stamp"]]
c2, p2, m2, _ = together(E2, {"claim_550.txt"})
c3, p3, m3, _ = together([], set())
checks += [
    ("together: one `ots stamp` for all the entries of the run, with every claim file",
     stamps == [["ots", "stamp", "claim_550.txt", "claim_551.txt"]]),
    ("together: each claim file holds the record's exact bytes", k1 == {550: "{\"a\":1}", 551: "{\"b\":\"\u00e9\"}"}),
    ("together: every .ots written is stored as pending, the stale .ots of 551 was not sent",
     [(p, m, b["status"]) for p, m, b in p1] == [("/ledger/550/ots", "POST", "pending"), ("/ledger/551/ots", "POST", "pending")]
     and p1[1][2]["ots_base64"] == J.base64.b64encode(b"ots of claim_551.txt").decode() and m1 == {550, 551}),
    ("together: an entry whose .ots was not written is not stored and not moved (the next run stamps it)",
     [p for p, _, _ in p2] == ["/ledger/550/ots"] and m2 == {550}),
    ("together: no entries, no `ots` call and nothing stored", c3 == [] and p3 == [] and m3 == set()),
]

# 2026-12-21, later. GET /ledger/pending carries no times, so the check of 2026-10-19 never ran: the test entries above
# carried created_at, which the ledger never sent. These entries have only the keys the ledger's pending answer has,
# read from the worker's source, so the test data cannot drift from what the ledger sends again.
import io, re, contextlib  # noqa: E402
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "workers", "hs-ledger", "src", "worker.js")
src = open(WORKER, encoding="utf-8").read()
blk = src[src.index('p === "/ledger/pending"'):]
push = re.search(r"out\.push\(\{([^}]*)\}\)", blk[:blk.index("return json({ pending")])
PKEYS = [k.split(":")[0].strip() for k in push.group(1).split(",")] if push else []
checks.append(("the ledger's pending answer, read from the worker: n, claim_sha256, record_canonical and ots_status",
               sorted(PKEYS) == ["claim_sha256", "n", "ots_status", "record_canonical"]))
FULL = {
    601: {"n": 601, "claim_sha256": "s601", "ots_status": "unstamped", "created_at": "2026-10-19T09:00:00.000Z", "stamped_at": None},
    602: {"n": 602, "claim_sha256": "s602", "ots_status": "unstamped", "created_at": "2026-10-19T03:00:00.000Z", "stamped_at": None},
    603: {"n": 603, "claim_sha256": "s603", "ots_status": "pending", "created_at": "2026-10-16T00:00:00.000Z", "stamped_at": "2026-10-18T00:00:00.000Z"},
    604: {"n": 604, "claim_sha256": "s604", "ots_status": "pending", "created_at": "2026-10-16T00:00:00.000Z", "stamped_at": "2026-10-17T00:00:00.000Z"},
    605: {"n": 605, "claim_sha256": "s605", "ots_status": "pending", "created_at": "2026-10-16T00:00:00.000Z", "stamped_at": None},
    606: {"n": 606, "claim_sha256": "s606", "ots_status": "confirmed", "created_at": "2026-10-01T00:00:00.000Z", "stamped_at": "2026-10-01T02:00:00.000Z"},
}
for k, v in FULL.items():
    v["record_canonical"] = "rec %d" % k


def as_pending(ns):
    """The entries as GET /ledger/pending gives them: only the keys the worker puts in its answer."""
    return [{k: FULL[n][k] for k in PKEYS if k in FULL[n]} for n in ns]


def reader(answers, calls):
    """A fake public entry read: answers maps n to a dict, or to an exception to raise, or to a list of them in turn."""
    def get(path):
        calls.append(path)
        n = int(re.match(r"^/ledger/(\d+)\?format=json$", path).group(1))
        a = answers[n]
        if isinstance(a, list):
            a = a.pop(0)
        if isinstance(a, Exception):
            raise a
        return dict(a)
    return get


R = as_pending([601, 602, 603, 604, 605, 606])
calls = []
u_all = J.fill_times(R, set(), reader(FULL, calls), lambda s: None)
if "created_at" not in PKEYS and "stamped_at" not in PKEYS:
    hole = J.stalled(as_pending([602, 604, 605]), set(), NOW) == []
else:
    hole = True
checks += [
    ("the hole: with only the pending list's keys, stalled() alone finds nothing late, however old", hole),
    ("times: every unstamped or pending entry is read from the public entry, the confirmed one is not",
     calls == ["/ledger/%d?format=json" % n for n in (601, 602, 603, 604, 605)] and u_all == []),
    ("times: after the read, unstamped 9 h and pending 60 h (from the stamp, else from the record) are late; 3 h and 36 h are not",
     [n for n, _, _ in J.stalled(R, set(), NOW)] == [602, 604, 605]),
]
calls = []
R2 = as_pending([602, 604])
u2 = J.fill_times(R2, {602, 604}, reader(FULL, calls), lambda s: None)
calls3 = []
R3 = [dict(e, created_at="2026-10-19T09:00:00Z") for e in as_pending([601])] + ["not a dict"]
u3 = J.fill_times(R3, set(), reader(FULL, calls3), lambda s: None)
checks += [
    ("times: an entry this run moved is not read", calls == [] and u2 == []),
    ("times: an entry whose time came with it is not read again, and an odd item is passed over", calls3 == [] and u3 == []),
]


def unknown_of(answer, n=602, waits=(10, 30)):
    calls, slept = [], []
    e = as_pending([n])
    u = J.fill_times(e, set(), reader({n: answer}, calls), slept.append, waits)
    return u, len(calls), slept, e[0]


bad_sha = dict(FULL[602], claim_sha256="other")
bad_n = dict(FULL[602], n=612)
no_time = {k: v for k, v in FULL[602].items() if k != "created_at"}
junk_time = dict(FULL[602], created_at="not a time")
pend_none = dict(FULL[605], created_at=None)
k1 = unknown_of(J.ApiError("GET /ledger/602?format=json -> HTTP 404 ", 404, False))
k2 = unknown_of(bad_sha)
k3 = unknown_of(bad_n)
k4 = unknown_of(no_time)
k5 = unknown_of(junk_time)
k6 = unknown_of(pend_none, 605)
k7 = unknown_of([J.ApiError("GET /ledger/602?format=json -> The read operation timed out", None, True), FULL[602]])
k8 = unknown_of([J.ApiError("t", None, True)] * 3)
checks += [
    ("unknown: a read that fails (404) is not passed, and is not tried again", [n for n, _ in k1[0]] == [602] and "could not be read" in k1[0][0][1] and k1[1:3] == (1, [])),
    ("unknown: an entry with another claim_sha256 is not the one named, and its times are not taken",
     [n for n, _ in k2[0]] == [602] and "not the one" in k2[0][0][1] and "created_at" not in k2[3]),
    ("unknown: an entry with another n is not the one named", [n for n, _ in k3[0]] == [602] and "not the one" in k3[0][0][1]),
    ("unknown: an entry with no created_at, or one that is not a time, cannot be told",
     [n for n, _ in k4[0]] == [602] and "no readable created_at" in k4[0][0][1] and [n for n, _ in k5[0]] == [602]),
    ("unknown: a pending entry with neither stamped_at nor created_at cannot be told", [n for n, _ in k6[0]] == [605] and "or stamped_at" in k6[0][0][1]),
    ("times: a read that times out once is tried again after 10 s, and its time is taken", k7[0] == [] and k7[1:3] == (2, [10]) and k7[3].get("created_at") == FULL[602]["created_at"]),
    ("unknown: three timeouts are not passed, and there is no fourth try", [n for n, _ in k8[0]] == [602] and k8[1:3] == (3, [10, 30])),
]


def headers_of(call):
    """The headers urlopen was given for one call."""
    seen = []
    real = urllib.request.urlopen

    class R_:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"pending": []}'

    def fake(req, timeout=None):
        seen.append({k.lower(): v for k, v in req.header_items()})
        return R_()
    urllib.request.urlopen = fake
    try:
        call()
    finally:
        urllib.request.urlopen = real
    return seen


h_pub = headers_of(lambda: J._get_entry("/ledger/602?format=json"))
h_pend = headers_of(lambda: J.api("/ledger/pending"))
checks.append(("the public entry read sends no ledger key; the pending fetch still does",
               len(h_pub) == 1 and "x-ledger-key" not in h_pub[0] and len(h_pend) == 1 and h_pend[0].get("x-ledger-key") == "test"))


def run_main(entries, answers):
    """main() with the ledger faked: the pending list, no change by stamp_one, and the public entry read."""
    saved = (J.fetch_pending, J.stamp_one, J._get_entry)
    J.fetch_pending = lambda: [dict(e) for e in entries]
    J.stamp_one = lambda e: 0
    J._get_entry = reader(answers, [])
    out, err = io.StringIO(), io.StringIO()
    code = 0
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            J.main()
    except SystemExit as ex:
        code = ex.code
    finally:
        J.fetch_pending, J.stamp_one, J._get_entry = saved
    return code, out.getvalue(), err.getvalue()


def ago(hours):
    t = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    return t.strftime("%Y-%m-%dT%H:%M:%S.000Z")


P_OLD = {"n": 704, "claim_sha256": "s704", "record_canonical": "r", "ots_status": "pending"}
m1 = run_main([P_OLD], {704: {"n": 704, "claim_sha256": "s704", "created_at": ago(80), "stamped_at": ago(60)}})
m2 = run_main([P_OLD], {704: J.ApiError("GET /ledger/704?format=json -> HTTP 404 ", 404, False)})
m3 = run_main([P_OLD], {704: {"n": 704, "claim_sha256": "s704", "created_at": ago(3), "stamped_at": ago(1)}})
m4 = run_main([], {})
checks += [
    ("run: a pending entry stamped 60 h ago, given as the ledger gives it, makes the run red as stalled",
     m1[0] == 1 and "[704] STALLED: pending for 60.0 hours" in m1[1] and "stalled entries: 704" in m1[2]),
    ("run: an entry whose wait cannot be told makes the run red",
     m2[0] == 1 and "[704] WAIT UNKNOWN" in m2[1] and "entries whose wait cannot be told: 704" in m2[2]),
    ("run: a pending entry stamped an hour ago passes, and its wait is printed",
     m3[0] == 0 and "[704] pending for 1.0 hours (limit 48)" in m3[1] and m3[2] == ""),
    ("run: nothing pending passes", m4[0] == 0 and "pending entries: 0" in m4[1]),
]

bad = [n for n, ok in checks if not ok]
for n, ok in checks:
    print(("ok    " if ok else "FAIL  ") + n)
print("\n%d/%d passed" % (len(checks) - len(bad), len(checks)))
sys.exit(1 if bad else 0)
