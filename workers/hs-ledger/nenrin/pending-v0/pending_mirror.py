#!/usr/bin/env python3
"""pending-v0: copy records the ledger has accepted but not yet batched, out of Cloudflare, every hour.

Why: a witness walk or an agreement filed to ledger.horizonshield.dev lives only in Cloudflare KV until the
daily batch at 00:30 UTC puts it in a ledger entry (after which mirror-v0 and survive-v0 copy it). That window
is up to a day. This script reads the public pending lists, fetches each pending record exactly as served,
and writes the served bytes to snapshots/<kind>/<sha>.json in this public repository. It needs no key.

What a snapshot shows: these bytes were served under this name before the batch, and the git commit dates them.
What it does not show: that the record is true, or that its name is the right digest of its canonical form.
That check happens when the record is batched: mirror-v0 verifies batch objects against the digests the batch names.

  python3 pending_mirror.py --out <dir> [--base https://ledger.horizonshield.dev]
Exit 0 when every list was read (new snapshots or none), 1 when a list or a record could not be read.

  python3 pending_mirror.py streak --prev <previous streak.json> --out <streak.json> --rc <exit code of the copy>
The workflow's word on a run (2026-12-22). Until then the copy ran under `| tee` without pipefail, so a ledger that did
not answer left the run green and nobody was told. A run that could not read (exit 1) is now counted: a ::warning:: at
once, red (exit 1) when RED_AT runs running could not read, and after that red again only every RED_EVERY runs, so an
outage of a day sends two failure mails, not twenty-four. A record that was not read this hour is read the next hour
(it stays pending until the 00:30 UTC batch, and mirror-v0 copies it after that), so a few lost hours lose nothing for
good. The count travels from run to run in a small artifact; a run that finds none starts again from 0. Any other exit
code of the copy (2: refused base, a crash) is red at once and does not touch the count.
"""
import hashlib, json, os, re, sys, time, urllib.request

BASE = "https://ledger.horizonshield.dev"
KINDS = {"witness": ("/witness/pending", "sha", "/witness/%s"),
         "agreement": ("/agreement/pending", "canonical_sha256", "/agreement/%s")}
HEX64 = re.compile(r"^[0-9a-f]{64}$")

def get(url, timeout=30):
    req = urllib.request.Request(url, headers={"user-agent": "hs-pending-mirror/0.1 (+https://github.com/ogasurfproject-jpg/horizon-shield)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()

def main(argv):
    out = argv[argv.index("--out") + 1] if "--out" in argv else "snapshots_root"
    base = (argv[argv.index("--base") + 1] if "--base" in argv else BASE).rstrip("/")
    if not (base.startswith("https://") or base.startswith("http://127.0.0.1")):
        print("refusing a non https base:", base); return 2
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    log, failed, new = [], 0, 0
    for kind, (list_path, key, rec_path) in KINDS.items():
        try:
            st, body = get(base + list_path)
            items = json.loads(body).get("pending", [])
        except Exception as e:
            print(f"LIST   {kind}: could not read {list_path}: {e}"); failed += 1; continue
        print(f"LIST   {kind}: {len(items)} pending")
        for it in items:
            sha = str(it.get(key) or "").lower()
            if not HEX64.match(sha):
                print(f"SKIP   {kind}: not a sha256 name: {sha[:80]!r}"); continue
            d = os.path.join(out, "snapshots", kind)
            path = os.path.join(d, sha + ".json")
            if os.path.exists(path):
                continue
            try:
                st, raw = get(base + rec_path % sha)
            except Exception as e:
                print(f"RECORD {kind} {sha[:12]}: could not read: {e}"); failed += 1; continue
            os.makedirs(d, exist_ok=True)
            with open(path, "wb") as f:
                f.write(raw)
            served = hashlib.sha256(raw).hexdigest()
            log.append({"kind": kind, "name": sha, "fetched_at": now, "url": base + rec_path % sha,
                        "served_bytes_sha256": served, "bytes": len(raw)})
            new += 1
            print(f"NEW    {kind} {sha[:12]} ({len(raw)} bytes, served sha256 {served[:12]})")
    if log:
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "log.jsonl"), "a", encoding="utf-8") as f:
            for row in log:
                f.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")
    print(f"DONE   {new} new snapshot(s), {failed} read failure(s), at {now}")
    return 1 if failed else 0

# 6 runs: the job is here to shrink the time a pending record lives only in Cloudflare KV from up to a day to an hour.
# Six hours without a copy still keeps that time to a quarter of a day, and a GitHub runner or Cloudflare that cannot
# be reached for an hour or two is a passing thing; six hours running is not. The dispatch comes every hour at :53, so
# six runs are about six hours. After the first red, once every 24 runs (about a day) while it lasts.
RED_AT, RED_EVERY = 6, 24
STREAK_SCHEMA = "pending-mirror-streak-v0"


def next_streak(prev, rc, now):
    """-> (state to keep, "ok" | "warning" | "error" | "other", line). prev is the previous run's state or None."""
    n = prev.get("failed_runs") if isinstance(prev, dict) and prev.get("schema") == STREAK_SCHEMA else 0
    n = n if isinstance(n, int) and not isinstance(n, bool) and n >= 0 else 0
    since = prev.get("since") if n and isinstance(prev, dict) else None
    keep = {"schema": STREAK_SCHEMA, "failed_runs": n, "since": since, "at": now}
    if rc == 0:
        line = "every list and record was read" + (" (after %d runs that could not read, since %s)" % (n, since) if n else "")
        return dict(keep, failed_runs=0, since=None), "ok", line
    if rc != 1:
        return keep, "other", "::error::the copy ended with exit %s (not a read failure); red now, the count of failed reads stays %d" % (rc, n)
    n += 1
    since = since or now
    keep = dict(keep, failed_runs=n, since=since)
    if n == RED_AT or (n > RED_AT and (n - RED_AT) % RED_EVERY == 0):
        return keep, "error", "::error::the ledger could not be read for %d runs running (since %s); pending records may be only in Cloudflare KV" % (n, since)
    nxt = RED_AT if n < RED_AT else n + RED_EVERY - (n - RED_AT) % RED_EVERY
    return keep, "warning", "::warning::the ledger could not be read (%d run%s running, since %s); the next hour reads it again; red at %d" % (
        n, "" if n == 1 else "s", since, nxt)


def main_streak(argv):
    def opt(k):
        return argv[argv.index(k) + 1] if k in argv and argv.index(k) + 1 < len(argv) else None
    prev_path, out, rc = opt("--prev"), opt("--out"), opt("--rc")
    if not out:
        print("streak: --out is needed"); return 2
    prev = None
    if prev_path and os.path.exists(prev_path):
        try:
            with open(prev_path, encoding="utf-8") as f:
                prev = json.load(f)
        except (OSError, ValueError) as e:
            print("::warning::the previous count cannot be read (%s); starting from 0" % type(e).__name__)
    else:
        print("no count from an earlier run; starting from 0")
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        code = int(rc)
    except (TypeError, ValueError):
        code = None
    if code is None:
        state, level, line = (prev if isinstance(prev, dict) and prev.get("schema") == STREAK_SCHEMA else
                              {"schema": STREAK_SCHEMA, "failed_runs": 0, "since": None, "at": now}), "ok", \
                             "the copy did not run (exit %r); the count is carried as it was" % rc
    else:
        state, level, line = next_streak(prev, code, now)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps(state, sort_keys=True) + "\n")
    print(line)
    return 1 if level in ("error", "other") else 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "streak":
        sys.exit(main_streak(sys.argv[2:]))
    sys.exit(main(sys.argv))
