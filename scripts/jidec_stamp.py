#!/usr/bin/env python3
"""
JIDEC auto-stamper — run by GitHub Actions on a cron.
Pulls pending ledger entries, OpenTimestamps-stamps them (Bitcoin), and pushes
the .ots proofs back. Idempotent: safe to run every hour.

Flow per entry:
  unstamped -> `ots stamp` -> store .ots as status "pending"
  pending   -> `ots upgrade` -> if a Bitcoin attestation is present, store as "confirmed"
Env:
  LEDGER_URL          e.g. https://hs-ledger.oga-surf-project.workers.dev
  LEDGER_ADMIN_TOKEN  the ledger admin token (GitHub repo secret)

2026-09-18: error handling hardened (logic unchanged). api() now surfaces the HTTP
status and body on failure, and one bad entry no longer aborts the whole batch; the
job still exits non-zero (fail-closed) if the pending fetch fails or any entry errors,
so a real problem stays red in CI and the log names the exact cause.

2026-10-12: a proof can carry more than one Bitcoin attestation (one per calendar that
got it into a block). The entry now records the earliest block, not whichever one
`ots info` happens to print first: entry 86's .ots carries 971024 and 971047 and was
recorded as 971047. The earliest attestation is the tightest bound on when the bytes
existed, and it is what invinoveritas's slot-log index and our checkers name.

2026-10-19: a stamp that makes no progress is red. Before this, a calendar that never
returned an .ots, or an entry that never reached a Bitcoin block, left every run green
while the entry stayed unstamped or pending for good. Now the run fails when an entry it
could not move is unstamped for more than UNSTAMPED_HOURS after it was created, or
pending for more than PENDING_HOURS after it was stamped (created, if no stamp time).

2026-11-05: the pending fetch is tried up to three times, 10 and 30 seconds apart, but
only when the ledger did not answer in time or answered 5xx. The 19:17 UTC run of
2026-11-04 failed on one read timeout and the entries waited an hour for the next run.
Any other failure (4xx, a refused connection, a name that does not resolve, a body that
is not JSON) still stops the run at once, and three timeouts in a row are still red.

2026-12-08: the pending fetch waits up to PENDING_TIMEOUT (240 s) a try, and the run prints how
long the fetch took. GET /ledger/pending reads every entry of the ledger one KV read after
another: at 460 entries the stamp step took 42 to 59 s on the runs that passed, and the runs
of 2026-12-07 15:17 and 16:17 UTC timed out three times at 60 s each, so nothing was stamped
or upgraded for two hours. Every other ledger call keeps its 60 s. The ledger's own fix (the
pending list read in bulk, as GET /resume and GET /ledger/head already read) is separate.
2026-12-21: the day's batches are stamped together, in one submission. The settlement of
2026-12-19 came out as a deviation (admission_after_execution): the admission's batch (entry
545, written 00:30 UTC) was anchored at 980864 and the execution's batch (entry 548, 00:45 UTC)
at 980863. Each entry was stamped on its own, by different runs: 545 by the hourly job on the
operator's Mac at about 00:44, whose stamps did not reach the alice calendar, and 548 by this
workflow at 01:04, which did. alice put 548 into an earlier block than bob put 545. A run now
stamps every unstamped entry with one `ots stamp`, so the entries of a run share every calendar
attestation and the same block, and it does not stamp between 00:25 and 00:55 UTC, while the
ledger writes the day's batches (00:30 and 00:45), so those are stamped by the same run.
Upgrading pending proofs is unchanged and still runs in that window.
2026-12-21, later: the check of 2026-10-19 never ran. GET /ledger/pending answers n, claim_sha256, record_canonical and
ots_status for each entry, and no times, so stalled() had nothing to count from and passed every entry: an entry stuck
unstamped or pending would have left every run green. The test entries carried created_at, which the ledger never sent.
A run now reads the times of each entry it could not move from the public GET /ledger/{n}?format=json (no key is sent),
if that entry has the claim_sha256 the pending list gave. An entry whose wait still cannot be told (the read failed, the
entry is not the one named, or it has no readable time) makes the run red, as a late one does. No ledger deploy is needed.
"""
import os, re, sys, json, time, socket, base64, subprocess, urllib.request, urllib.error, datetime

_op = urllib.request.build_opener()
_op.addheaders = [("User-Agent", "hs-ledger-stamper/1.0 (+github-actions)")]
urllib.request.install_opener(_op)


def _need(name):
    v = os.environ.get(name)
    if not v or not v.strip():
        sys.stderr.write("missing required env %s (set it in the workflow or repo secrets)\n" % name)
        sys.exit(2)
    return v.strip()


LEDGER_URL = _need("LEDGER_URL").rstrip("/")
TOKEN = _need("LEDGER_ADMIN_TOKEN")


class ApiError(RuntimeError):
    """A ledger call that failed. retryable is True only for a timeout or an HTTP 5xx."""

    def __init__(self, msg, code=None, retryable=False):
        super().__init__(msg)
        self.code = code
        self.retryable = retryable


def api(path, method="GET", body=None, timeout=60, key=True):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(LEDGER_URL + path, data=data, method=method)
    if key:
        req.add_header("X-Ledger-Key", TOKEN)
    if data:
        req.add_header("content-type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as ex:
        detail = ""
        try:
            detail = ex.read().decode("utf-8", "replace")[:300]
        except Exception:
            pass
        raise ApiError("%s %s -> HTTP %s %s" % (method, path, ex.code, detail), ex.code, 500 <= ex.code <= 599)
    except urllib.error.URLError as ex:
        raise ApiError("%s %s -> network error: %s" % (method, path, ex.reason), None, isinstance(ex.reason, (TimeoutError, socket.timeout)))
    except (TimeoutError, socket.timeout) as ex:
        raise ApiError("%s %s -> %s" % (method, path, ex or "timed out"), None, True)


PENDING_WAITS = (10, 30)
PENDING_TIMEOUT = 240


def _get_pending(path):
    return api(path, timeout=PENDING_TIMEOUT)


def _retrying(call, sleep, waits, what):
    """call(); on a timeout or a 5xx, wait and try again (len(waits) + 1 tries in all). Any other error is raised at once."""
    tries = len(waits) + 1
    for i in range(tries):
        try:
            return call()
        except ApiError as ex:
            if not ex.retryable or i == tries - 1:
                raise
            print(f"{what} {i + 1}/{tries} failed ({ex}); trying again in {waits[i]} s")
            sleep(waits[i])


def fetch_pending(get=None, sleep=time.sleep, waits=PENDING_WAITS):
    """GET /ledger/pending; on a timeout or a 5xx, wait and try again (len(waits) + 1 tries in all)."""
    get = get or _get_pending
    return _retrying(lambda: get("/ledger/pending"), sleep, waits, "pending fetch").get("pending", [])


def _get_entry(path):
    return api(path, key=False)


def earliest_bitcoin_height(info):
    """The lowest block height among the BitcoinBlockHeaderAttestation lines of `ots info`, or None."""
    heights = [int(h) for h in re.findall(r"BitcoinBlockHeaderAttestation\((\d+)\)", info or "")]
    return min(heights) if heights else None


UNSTAMPED_HOURS = 6
PENDING_HOURS = 48


def _ts(v):
    try:
        return datetime.datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except Exception:
        return None


def _since(e):
    """When an entry's wait began: created, for an unstamped entry; stamped (created, if no stamp time), for a pending one."""
    st = e.get("ots_status")
    if st == "unstamped":
        return _ts(e.get("created_at"))
    if st == "pending":
        return _ts(e.get("stamped_at")) or _ts(e.get("created_at"))
    return None


def waited(e, now):
    """Hours an unstamped or pending entry has waited, or None when its time is missing or unreadable."""
    t = _since(e)
    if t is None:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=datetime.timezone.utc)
    return (now - t).total_seconds() / 3600


def stalled(entries, moved, now):
    """Entries this run could not move that have waited too long: [(n, status, hours)]."""
    out = []
    for e in entries:
        if not isinstance(e, dict) or e.get("n") in moved:
            continue
        st = e.get("ots_status")
        lim = UNSTAMPED_HOURS if st == "unstamped" else PENDING_HOURS if st == "pending" else None
        hours = waited(e, now) if lim is not None else None
        if hours is not None and hours > lim:
            out.append((e.get("n"), st, round(hours, 1)))
    return out


def fill_times(entries, moved, get=None, sleep=time.sleep, waits=PENDING_WAITS):
    """GET /ledger/pending carries no times. For each unstamped or pending entry this run could not move whose time is
    missing or unreadable, read the entry from the public GET /ledger/{n}?format=json and take its created_at and
    stamped_at, if it is the entry the pending list named (the same n and claim_sha256). The entries are changed in place.
    Returns [(n, why)] for the entries whose wait still cannot be told; the run does not pass those."""
    get = get or _get_entry
    out = []
    for e in entries:
        if not isinstance(e, dict) or e.get("n") in moved or e.get("ots_status") not in ("unstamped", "pending"):
            continue
        if _since(e) is not None:
            continue
        n = e.get("n")
        try:
            full = _retrying(lambda n=n: get(f"/ledger/{n}?format=json"), sleep, waits, f"[{n}] entry read")
        except Exception as ex:
            out.append((n, f"the entry could not be read ({ex})"))
            continue
        if not isinstance(full, dict) or full.get("n") != n or full.get("claim_sha256") != e.get("claim_sha256"):
            out.append((n, "the entry read is not the one the pending list named"))
            continue
        for k in ("created_at", "stamped_at"):
            if full.get(k) is not None:
                e[k] = full[k]
        if _since(e) is None:
            out.append((n, "the entry has no readable created_at" + (" or stamped_at" if e.get("ots_status") == "pending" else "")))
    return out


# 2026-12-21. The ledger writes the day's batches at 00:30 and 00:45 UTC. A run inside this window
# does not stamp, so the batches of one day are stamped together by the next run after it.
HOLD_FROM_MIN = 25   # 00:25 UTC
HOLD_TO_MIN = 55     # 00:55 UTC


def in_batch_window(now):
    """True while the ledger is still writing the day's batches (00:25 to 00:55 UTC): do not stamp yet."""
    m = now.hour * 60 + now.minute
    return HOLD_FROM_MIN <= m < HOLD_TO_MIN


def split_pending(entries, now):
    """(to_stamp, to_upgrade, held): unstamped entries are stamped together, unless the run is inside the
    batch window, when they are held for the next run; every other entry goes to the upgrade path as before."""
    unstamped = [e for e in entries if isinstance(e, dict) and e.get("ots_status") == "unstamped"]
    rest = [e for e in entries if not (isinstance(e, dict) and e.get("ots_status") == "unstamped")]
    if in_batch_window(now):
        return [], rest, unstamped
    return unstamped, rest, []


def calendars_of(info):
    """The calendars an `ots info` names, pending or not, in the order printed, without repeats."""
    out = []
    for u in re.findall(r"PendingAttestation\('([^']+)'\)", info or ""):
        if u not in out:
            out.append(u)
    return out


def stamp_together(entries, runner=None, post=None):
    """Stamp every entry in one `ots stamp` call: one submission per calendar for all of them, so they carry
    the same calendar attestations and reach Bitcoin in the same blocks. Returns the set of entries stored
    as pending; an entry whose .ots was not written is left unstamped for the next run."""
    runner = runner or run
    post = post or api
    files = []
    for e in entries:
        n = e["n"]
        fn = f"claim_{n}.txt"
        with open(fn, "w", encoding="utf-8", newline="") as f:
            f.write(e["record_canonical"])  # exact bytes -> sha256 == claim_sha256
        if os.path.exists(fn + ".ots"):
            os.remove(fn + ".ots")
        files.append((n, fn))
    if not files:
        return set()
    r = runner(["ots", "stamp"] + [fn for _, fn in files])
    print(f"stamp {len(files)} entr{'y' if len(files) == 1 else 'ies'} together ({', '.join(str(n) for n, _ in files)}) rc={r.returncode} {(r.stderr or '').strip()[:160]}")
    moved = set()
    for n, fn in files:
        ots = fn + ".ots"
        if not os.path.exists(ots):
            print(f"[{n}] stamp produced no .ots — will retry next run")
            continue
        cals = calendars_of(runner(["ots", "info", ots]).stdout)
        b64 = base64.b64encode(open(ots, "rb").read()).decode()
        post(f"/ledger/{n}/ots", "POST", {"ots_base64": b64, "status": "pending"})
        print(f"[{n}] -> stored PENDING (one submission with the run's other entries; calendars: {', '.join(cals) or 'none named'})")
        moved.add(n)
    return moved


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def block_time(height):
    try:
        h = urllib.request.urlopen(f"https://blockstream.info/api/block-height/{height}", timeout=30).read().decode().strip()
        meta = json.loads(urllib.request.urlopen(f"https://blockstream.info/api/block/{h}", timeout=30).read().decode())
        return datetime.datetime.utcfromtimestamp(meta["timestamp"]).strftime("%Y-%m-%d %H:%M UTC")
    except Exception:
        return None


def stamp_one(e):
    """Process one pending entry. Returns 1 if it changed the entry, else 0. Raises on hard error."""
    n = e["n"]
    fn = f"claim_{n}.txt"
    ots = fn + ".ots"
    with open(fn, "w", encoding="utf-8", newline="") as f:
        f.write(e["record_canonical"])  # exact bytes -> sha256 == claim_sha256

    if e["ots_status"] == "unstamped":
        if os.path.exists(ots):
            os.remove(ots)
        r = run(["ots", "stamp", fn])
        print(f"[{n}] stamp rc={r.returncode} {r.stderr.strip()[:160]}")
        if os.path.exists(ots):
            b64 = base64.b64encode(open(ots, "rb").read()).decode()
            api(f"/ledger/{n}/ots", "POST", {"ots_base64": b64, "status": "pending"})
            print(f"[{n}] -> stored PENDING (submitted to calendars)")
            return 1
        print(f"[{n}] stamp produced no .ots — will retry next run")
        return 0

    # pending -> pull current .ots, try to upgrade to a Bitcoin attestation
    try:
        raw = urllib.request.urlopen(f"{LEDGER_URL}/ledger/{n}/ots", timeout=30).read()
        open(ots, "wb").write(raw)
    except Exception as ex:
        print(f"[{n}] could not fetch existing .ots: {ex}")
        return 0
    up = run(["ots", "upgrade", ots])
    print(f"[{n}] upgrade rc={up.returncode} {(up.stderr or up.stdout).strip()[:160]}")
    info = run(["ots", "info", ots]).stdout
    height = earliest_bitcoin_height(info)
    if height is not None:
        b64 = base64.b64encode(open(ots, "rb").read()).decode()
        api(f"/ledger/{n}/ots", "POST", {"ots_base64": b64, "status": "confirmed", "bitcoin_block": height, "block_time": block_time(height)})
        print(f"[{n}] -> CONFIRMED at Bitcoin block {height}")
        return 1
    print(f"[{n}] still pending — no Bitcoin attestation yet (normal for the first ~1-2h)")
    return 0


def main():
    t0 = time.monotonic()
    try:
        pending = fetch_pending()
    except Exception as ex:
        sys.stderr.write(f"cannot fetch pending entries after {time.monotonic() - t0:.0f} s: {ex}\n")
        sys.exit(1)
    print(f"pending entries: {len(pending)} (fetched in {time.monotonic() - t0:.1f} s)")
    changed = 0
    errors = []
    moved = set()
    to_stamp, to_upgrade, held = split_pending(pending, datetime.datetime.now(datetime.timezone.utc))
    if held:
        print(f"{len(held)} unstamped entr{'y' if len(held) == 1 else 'ies'} ({', '.join(str(e.get('n')) for e in held)}) held: "
              "the ledger writes the day's batches at 00:30 and 00:45 UTC, and they are stamped together after 00:55")
    if to_stamp:
        try:
            got = stamp_together(to_stamp)
            changed += len(got)
            moved |= got
        except Exception as ex:
            errors.extend(e.get("n") for e in to_stamp)
            print(f"[{', '.join(str(e.get('n')) for e in to_stamp)}] ERROR while stamping together: {ex}")
    for e in to_upgrade:
        n = e.get("n") if isinstance(e, dict) else None
        try:
            c = stamp_one(e)
            changed += c
            if c:
                moved.add(n)
        except Exception as ex:
            errors.append(n)
            print(f"[{n}] ERROR: {ex}")
    print(f"done. updated {changed} entr{'y' if changed==1 else 'ies'}; {len(errors)} error(s).")
    skip = moved | set(errors)
    unknown = fill_times(pending, skip)
    now = datetime.datetime.now(datetime.timezone.utc)
    for e in pending:
        h = waited(e, now) if isinstance(e, dict) and e.get("n") not in skip else None
        if h is not None:
            print(f"[{e.get('n')}] {e.get('ots_status')} for {h:.1f} hours (limit {UNSTAMPED_HOURS if e.get('ots_status') == 'unstamped' else PENDING_HOURS})")
    late = stalled(pending, skip, now)
    for n, st, h in late:
        print(f"[{n}] STALLED: {st} for {h} hours (limit {UNSTAMPED_HOURS if st == 'unstamped' else PENDING_HOURS})")
    for n, why in unknown:
        print(f"[{n}] WAIT UNKNOWN: {why}, so how long it has waited cannot be told")
    if errors:
        sys.stderr.write("failed entries: %s\n" % ", ".join(str(n) for n in errors))
        sys.exit(1)
    if late:
        sys.stderr.write("stalled entries: %s\n" % ", ".join(str(n) for n, _, _ in late))
        sys.exit(1)
    if unknown:
        sys.stderr.write("entries whose wait cannot be told: %s\n" % ", ".join(str(n) for n, _ in unknown))
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        print("FATAL:", e, file=sys.stderr)
        sys.exit(1)
