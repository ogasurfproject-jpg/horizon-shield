"""watch_state.py: read the watch-state records on the interop-watch issue and decide the run.
Used by .github/workflows/interop-matrix-watch.yml (step "Latest versions, and the issue that keeps the record").

    gh issue view N --json comments --jq '[.comments[] | select(.body | contains("<!-- watch-state ")) | {body, createdAt}]' \
      | python3 watch_state.py --now-versions "a2a-sdk X|@a2a-js/sdk Y|a2a-go main Z" [--force true] [--now 2026-12-22T21:23:00Z]
    python3 watch_state.py --selftest

Prints key=value lines for $GITHUB_OUTPUT:
  last        the versions of the last record that was measured (watch.py's record, or "measured": true)
  run         yes when the versions now differ from last, or force; no otherwise
  fails       how many records at the end of the issue are "measured": false (a run that could not measure)
  fail_since  createdAt of the first of those records (empty when fails is 0)
  fail_age_h  whole hours from fail_since to now (empty when fails is 0)
  repeat      yes when the last record is "measured": false on the versions now: the run measures them again,
              and if it cannot, it does not write the same "could not be measured" comment twice
  red         yes when a run that cannot measure now should fail: the measurement has not been made for
              RED_AFTER_H hours or more (with the daily cron, the second day in a row). One day's failure
              (a network blip at go get or pip, an upstream commit that does not build for a few hours) is
              a ::warning only.

2026-12-22: before this, a "measured": false record was taken as the last measured versions, so a version that could not
be measured once (go build, go get or pip failed) was never measured again, and the run stayed green.
Standard library only.
"""
import datetime, json, re, sys

RED_AFTER_H = 20
STATE = re.compile(r"<!-- watch-state (\{.*\}) -->")


def versions_of(state):
    v = state.get("versions") or {}
    try:
        return "|".join([v["a2a-python"], v["a2a-js"], v["a2a-go"]])
    except (KeyError, TypeError):
        return None


def parse_time(s):
    try:
        return datetime.datetime.strptime(str(s)[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


def records(items):
    """[(state, createdAt)] in issue order, only the comments whose watch-state parses"""
    out = []
    for it in items or []:
        body = it.get("body") if isinstance(it, dict) else it
        m = STATE.search(str(body or ""))
        if not m:
            continue
        try:
            st = json.loads(m.group(1))
        except ValueError:
            continue
        if isinstance(st, dict) and versions_of(st):
            out.append((st, it.get("createdAt") if isinstance(it, dict) else None))
    return out


def decide(items, now_versions, now, force=False):
    recs = records(items)
    last = ""
    for st, _ in reversed(recs):
        if st.get("measured", True) is not False:
            last = versions_of(st)
            break
    trail = []
    for st, at in reversed(recs):
        if st.get("measured", True) is not False:
            break
        trail.append((st, at))
    trail.reverse()
    fails = len(trail)
    since = trail[0][1] if trail else None
    t0 = parse_time(since) if since else None
    age = int((now - t0).total_seconds() // 3600) if t0 else None
    repeat = bool(trail) and versions_of(trail[-1][0]) == now_versions
    run = force or now_versions != last
    # a record whose time cannot be read counts as old: the run fails rather than stays green on a guess
    red = bool(trail) and (age is None or age >= RED_AFTER_H)
    return {"last": last, "run": "yes" if run else "no", "fails": str(fails), "fail_since": since or "",
            "fail_age_h": "" if age is None else str(age), "repeat": "yes" if repeat else "no", "red": "yes" if red else "no"}


def selftest():
    V1 = "a2a-sdk 1.0|@a2a-js/sdk 1.0|a2a-go main aaaaaaaa"
    V2 = "a2a-sdk 1.1|@a2a-js/sdk 1.0|a2a-go main aaaaaaaa"
    V3 = "a2a-sdk 1.1|@a2a-js/sdk 1.0|a2a-go main bbbbbbbb"

    def rec(v, measured=None, at="2026-12-20T21:30:00Z"):
        p, j, g = v.split("|")
        st = {"versions": {"a2a-python": p, "a2a-js": j, "a2a-go": g}}
        if measured is not None:
            st["measured"] = measured
        return {"body": "### x\n\n<!-- watch-state " + json.dumps(st) + " -->\nRun: y", "createdAt": at}
    now = parse_time("2026-12-21T21:30:00Z")
    cases = [
        ("no record yet: measure", decide([], V1, now)["run"], "yes"),
        ("the last record was measured on the same versions: nothing to do",
         decide([rec(V1)], V1, now), {"last": V1, "run": "no", "fails": "0", "fail_since": "", "fail_age_h": "", "repeat": "no", "red": "no"}),
        ("measured: true counts as measured", decide([rec(V1, True)], V1, now)["run"], "no"),
        ("a new version: measure", decide([rec(V1)], V2, now)["run"], "yes"),
        ("force measures the same versions", decide([rec(V1)], V1, now, force=True)["run"], "yes"),
        ("the bug of 2026-12-22: the last record could not measure V2, V2 is still the newest: measure it again",
         decide([rec(V1), rec(V2, False)], V2, now)["run"], "yes"),
        ("the same, and the failed record is 24 h old: this run is the second day, red if it cannot measure",
         {k: decide([rec(V1), rec(V2, False)], V2, now)[k] for k in ("fails", "fail_age_h", "repeat", "red")},
         {"fails": "1", "fail_age_h": "24", "repeat": "yes", "red": "yes"}),
        ("a failed record 3 h old (a dispatch the same day): a warning only",
         decide([rec(V1), rec(V2, False, "2026-12-21T18:30:00Z")], V2, now)["red"], "no"),
        ("19 h is not yet red, 20 h is (a late cron the day before does not make the next one red early)",
         (decide([rec(V2, False, "2026-12-21T02:30:00Z")], V2, now)["red"], decide([rec(V2, False, "2026-12-21T01:30:00Z")], V2, now)["red"]), ("no", "yes")),
        ("V2 failed, then V3 failed on a new commit, V3 is still the newest: the streak counts from the first failure, and V3 is a repeat",
         {k: decide([rec(V1), rec(V2, False, "2026-12-19T21:30:00Z"), rec(V3, False, "2026-12-20T21:30:00Z")], V3, now)[k] for k in ("last", "run", "fails", "fail_since", "repeat", "red")},
         {"last": V1, "run": "yes", "fails": "2", "fail_since": "2026-12-19T21:30:00Z", "repeat": "yes", "red": "yes"}),
        ("a measured record after failures ends the streak",
         {k: decide([rec(V2, False), rec(V2)], V2, now)[k] for k in ("run", "fails", "red")}, {"run": "no", "fails": "0", "red": "no"}),
        ("the versions went back to the last measured ones: nothing to do, the old failure stays on record",
         decide([rec(V1), rec(V2, False)], V1, now)["run"], "no"),
        ("comments without a parsable watch-state are skipped",
         decide([{"body": "hello"}, {"body": "<!-- watch-state {bad -->"}, rec(V1)], V1, now)["run"], "no"),
        ("a failed record without a time counts as old (red), not as fresh",
         decide([{"body": rec(V2, False)["body"]}], V2, now)["red"], "yes"),
    ]
    bad = [n for n, got, want in cases if got != want]
    for n, got, want in cases:
        print(("  ok   " if got == want else "  NG   ") + n + ("" if got == want else " (got %r, want %r)" % (got, want)))
    print("watch_state selftest %d / %d %s" % (len(cases) - len(bad), len(cases), "all green" if not bad else "NG"))
    return 1 if bad else 0


def main(argv):
    if argv == ["--selftest"]:
        return selftest()
    a = dict(zip(argv[0::2], argv[1::2]))
    if "--now-versions" not in a:
        print(__doc__)
        return 2
    now = parse_time(a["--now"]) if a.get("--now") else datetime.datetime.now(datetime.timezone.utc)
    raw = sys.stdin.read().strip()
    try:
        items = json.loads(raw) if raw else []
    except ValueError:
        print("watch_state: the comments are not JSON", file=sys.stderr)
        return 2
    for k, v in decide(items, a["--now-versions"], now, a.get("--force") == "true").items():
        print("%s=%s" % (k, v))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
