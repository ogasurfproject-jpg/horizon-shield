#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
log_witness.py: read the gateway's coverage logs while their day is still open, and keep where each one stood.

Why. hs-gateway writes every request that reaches its guarded stores into a log (hs-coverage-log-v1, GET /seki/log). Each
line names the line before it, and the head of a closed day goes on the public ledger the day after. The log's own text
says what that leaves open: "the log's owner keeps this storage and can rewrite a day until its head is closed and put on
the public ledger". Up to thirty-one hours lie between a call and that moment.

Here GitHub's runner reads the logs every hour. When a log has a new line, or a day has closed, it writes down the number
and the SHA-256 of the last line of every log, signs that file with the identity of its run, and the signature stands in
the public Rekor log within a minute. From then on every line up to that one is fixed by a log that others run. The next
readings, and the last one after the day is over, look for those lines again.

  log_witness.py read --kept DIR     read today, yesterday and every day not yet seen closed; compare with what is kept;
                                     write DIR/<day>/<HHMMSS>.json when a log has moved. Prints written=<path>
  log_witness.py check DIR [--day D] [--no-network]
                                     anyone: the chain of the kept files, their signatures' names and times, and every
                                     line they name against the logs as they are served now
  log_witness.py --selftest          no network: the recorded log of 2026-12-22 and changed copies of it

Exit. read: 0, also when nothing moved or the gateway did not answer (the next hour reads again; 24 hours without an
answer are an error); 1 when a log no longer holds a line it held. check: 0 or 1, and 2 when something could not be read.

What it does not show. A call that was never written at all: only the caller has evidence of that. A change made before
the first reading after a line was written, so within about an hour, or longer when GitHub starts the run late. And the
runner sees what the gateway shows it: the readings bind the gateway to one history, they do not say that it is true.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
GATEWAY = "https://hs-gateway.oga-surf-project.workers.dev"
SCHEMA = "hs-log-witness-v0"
WORKFLOW = "https://github.com/ogasurfproject-jpg/horizon-shield/.github/workflows/log-witness.yml@refs/heads/main"
UA = "log-witness/0 (+https://github.com/ogasurfproject-jpg/horizon-shield)"
FIRST_DAY = "2026-12-29"
SKEW = 120                      # seconds between the runner's clock and the gateway's
SILENT = 24 * 3600              # no reading for so long is an error
NAME = re.compile(r"^([0-9]{4}-[0-9]{2}-[0-9]{2})/([0-9]{6})\.json\Z")


class NotRead(Exception):
    """The gateway did not answer. Nothing is said about its logs."""


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def canonical(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def when(text):
    fmt = "%Y-%m-%dT%H:%M:%S.%fZ" if "." in text else "%Y-%m-%dT%H:%M:%SZ"
    return datetime.datetime.strptime(text, fmt).replace(tzinfo=datetime.timezone.utc).timestamp()


def stamp(now):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))


# --------------------------------------------------------------------------------------------- the gateway
def http_get(url, tries=3, wait=10):
    """The JSON a public GET answers with; None when it answers 400 or 404 (it does not know this store or day)."""
    why = ""
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"user-agent": UA}), timeout=40) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            why = "HTTP %d" % e.code
        except Exception as e:
            why = type(e).__name__
        if i + 1 < tries:
            time.sleep(wait)
    raise NotRead("%s: %s" % (url, why))


def read_log(get, store, day):
    """(texts of all the lines, closed) of one store's day; None when the gateway does not know it."""
    q, texts, after = "store=%s&day=%s" % (store, day), [], 0
    while True:
        page = get("%s/seki/log/lines?%s&after=%d&limit=1000" % (GATEWAY, q, after))
        if page is None:
            return None
        texts += page["lines"]
        if not page.get("next") or not page["lines"]:
            break
        after = page["next"]
    head = get("%s/seki/log/head?%s" % (GATEWAY, q))     # after the lines: a closed day has no line that is not read above
    return None if head is None else (texts, head["closed"] is True)


# --------------------------------------------------------------------------------------------- one log
def chain(texts):
    """(the parsed lines, what is wrong with the chain). A line that cannot be parsed ends the reading."""
    out, lines, previous = [], [], "0" * 64
    for i, text in enumerate(texts, 1):
        try:
            line = json.loads(text)
            rest = {k: v for k, v in line.items() if k != "record_sha256"}
            good = canonical(line) == text and line["n"] == i and line["prev_record_sha256"] == previous \
                and sha256(canonical(rest).encode()) == line["record_sha256"]
            previous = line["record_sha256"]
        except (ValueError, KeyError, TypeError, AttributeError):
            return lines, out + ["line %d is not a line of the log" % i]
        lines.append(line)
        if not good:
            out.append("line %d is not the next of the chain" % i)
    return lines, out


def against(entry, read_at, lines, closed):
    """What one kept entry, read at read_at, says against the lines served now."""
    n, name = entry["n"], "%s %s" % (entry["store"], entry["utc_day"])
    seen = "at %s line %d of %s was %s" % (read_at, n, name, entry["record_sha256"])
    if n and (len(lines) < n or lines[n - 1]["record_sha256"] != entry["record_sha256"]):
        return ["REWRITTEN: %s, and now %s" % (seen, "it is " + lines[n - 1]["record_sha256"] if len(lines) >= n else "the log has %d lines" % len(lines))]
    out = []
    if entry["closed"] and (len(lines) != n or not closed):
        out.append("%s was closed with %d lines at %s, and now it has %d" % (name, n, read_at, len(lines)))
    elif len(lines) > n and when(lines[n]["at"]) < when(read_at) - SKEW:
        out.append("line %d of %s says that it was written at %s, and at %s the log ended at line %d" % (n + 1, name, lines[n]["at"], read_at, n))
    return out


# --------------------------------------------------------------------------------------------- what is kept
def load(kept):
    """([(name, bytes, witness)] oldest first, what is wrong with their chain)."""
    names = []
    for day in sorted(os.listdir(kept)) if os.path.isdir(kept) else []:
        if os.path.isdir(os.path.join(kept, day)):
            names += ["%s/%s" % (day, f) for f in sorted(os.listdir(os.path.join(kept, day)))]
    out, bad, previous = [], [], None
    for name in [n for n in names if NAME.match(n)]:
        with open(os.path.join(kept, name), "rb") as f:
            body = f.read()
        w = json.loads(body)
        if canonical(w).encode() + b"\n" != body or w.get("schema") != SCHEMA:
            bad.append("%s is not in the form of a witness file" % name)
        if w["previous_sha256"] != previous:
            bad.append("%s does not name the file before it" % name)
        previous = sha256(body)
        out.append((name, body, w))
    return out, bad


def newest(files):
    """{(store, day): the newest kept entry}"""
    return {(e["store"], e["utc_day"]): e for _n, _b, w in files for e in w["logs"]}


def compare(files, logs):
    """Every kept entry about a log that was read now, against it. logs is {(store, day): (lines, closed) or None}."""
    out = []
    for _name, _body, w in files:
        for e in w["logs"]:
            key = (e["store"], e["utc_day"])
            if key in logs:
                out += ["the gateway no longer knows the log of %s on %s" % key] if logs[key] is None else against(e, w["read_at"], *logs[key])
    return sorted(set(out))


def read(kept, get=http_get, now=None, run=None):
    """One reading. (exit code, path of the file written or None, what to print)."""
    now = time.time() if now is None else now
    files, bad = load(kept)
    last = newest(files)
    today = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).date()
    first = [d for d in ((today - datetime.timedelta(days=1)).isoformat(), today.isoformat()) if d >= FIRST_DAY]
    try:
        top = get(GATEWAY + "/seki/log")
        if not top or not isinstance(top.get("stores"), list):
            raise NotRead("%s/seki/log does not list the stores" % GATEWAY)
        wanted = {(s, d) for s in top["stores"] for d in first} | {k for k, e in last.items() if not e["closed"]} \
            | {(e["store"], d) for e in last.values() for d in first}
        served, texts = {}, {}
        for key in sorted(wanted):
            got = read_log(get, *key)
            if got is None:
                served[key] = None
                continue
            lines, wrong = chain(got[0])
            bad += ["%s %s: %s" % (key + (w,)) for w in wrong]
            served[key], texts[key] = (lines, got[1]), got[0]
    except NotRead as e:
        age = now - when(files[-1][2]["read_at"]) if files else 0
        return (1 if age > SILENT else 0), None, ["not read: %s" % e] + (["no reading for %d hours" % (age // 3600)] if age > SILENT else [])
    bad += compare(files, served)
    logs = [{"store": s, "utc_day": d, "closed": served[s, d][1], "n": len(served[s, d][0]),
             "record_sha256": served[s, d][0][-1]["record_sha256"] if served[s, d][0] else None} for s, d in sorted(served) if served[s, d]]
    said = files[-1][2].get("differs", []) if files else []
    if all(last.get((x["store"], x["utc_day"])) == x for x in logs) and (not bad or bad == said):
        return 0, None, ["nothing has moved since " + files[-1][2]["read_at"]] if files else ["there is no log to read"]
    name = "%s/%s.json" % (today.isoformat(), time.strftime("%H%M%S", time.gmtime(now)))
    w = {"schema": SCHEMA, "read_at": stamp(now), "gateway": GATEWAY, "previous_sha256": sha256(files[-1][1]) if files else None,
         "logs": logs, "run": run}
    if bad:
        w["differs"] = bad
        w["served"] = {"%s %s" % k: t for k, t in sorted(texts.items())}    # the evidence: the lines as they are now
    path = os.path.join(kept, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "xb") as f:
        f.write(canonical(w).encode() + b"\n")
    say = ["%s %s: %s line %d%s" % (x["store"], x["utc_day"], "closed at" if x["closed"] else "stands at", x["n"], " " + x["record_sha256"] if x["n"] else "") for x in logs]
    return (1 if bad and bad != said else 0), path, say + bad


def check(kept, day=None, get=http_get):
    """For anyone: (exit code, what to print)."""
    sys.path.insert(0, os.path.join(HERE, "..", "seki-heartbeat"))
    from accounts import attested
    from tasuki_day_verify import read_bundle
    files, bad = load(kept)
    signed, out = 0, []
    for name, body, w in files:
        bundle = os.path.join(kept, name + ".sigstore.json")
        if os.path.isfile(bundle):
            found, facts = attested(body, w["read_at"], read_bundle(bundle), workflow=WORKFLOW, name=os.path.basename(name))
            bad += ["%s: %s" % (name, p) for p in found]
            signed += not found
            out.append("%s  in Rekor at %s, entry %s" % (name, facts["entered_at"], facts["rekor_log_index"]) if facts else name)
        else:
            out.append("%s  has no signature" % name)
        bad += ["%s: %s" % (name, p) for p in w.get("differs", [])]
    out.append("%d files, %d signed by a run of %s" % (len(files), signed, WORKFLOW.split("/", 5)[-1]))
    if get:
        logs, held = {}, 0
        for key in sorted({k for k in newest(files) if day in (None, k[1])}):
            try:
                got = read_log(get, *key)
            except NotRead as e:
                return 2, out + bad + ["not read: %s" % e]
            lines, wrong = chain(got[0]) if got else ([], [])
            bad += ["%s %s: %s" % (key + (x,)) for x in wrong]
            logs[key] = (lines, got[1]) if got else None
            held += len(lines)
        bad += compare(files, logs)
        out.append("%d logs of a day read now, %d lines" % (len(logs), held))
    good = "every line the files name stands where it stood" if get else "the files hold together; the logs were not asked"
    return (1 if bad else 0), out + (["DIFFERS: " + b for b in bad] or [good])


# --------------------------------------------------------------------------------------------- the offline test
def selftest():
    import tempfile
    bad = 0

    def say(ok, text):
        nonlocal bad
        bad += not ok
        print("%s  %s" % ("ok  " if ok else "FAIL", text))

    with open(os.path.join(HERE, "..", "seki-heartbeat", "recorded", "2026-12-22-coverage-ots", "lines.json"), encoding="utf-8") as f:
        real = [t.replace("2026-12-22", "2026-12-29") for t in json.load(f)["lines"]]

    def chained(lines):
        out, previous, new = [], "0" * 64, {}
        for i, line in enumerate(lines, 1):
            line, old = dict(line), line["record_sha256"]
            line.update(n=i, prev_record_sha256=previous)
            if "request_record_sha256" in line:
                line["request_record_sha256"] = new.get(line["request_record_sha256"], line["request_record_sha256"])
            previous = line["record_sha256"] = sha256(canonical({k: v for k, v in line.items() if k != "record_sha256"}).encode())
            new[old] = previous
            out.append(canonical(line))
        return out

    whole = chained([json.loads(t) for t in real])
    store, day = "hs-seki-demo", "2026-12-29"

    def network(texts, closed=False, stores=(store,), known=True, down=False):
        def get(url):
            if down:
                raise NotRead("down")
            if url.endswith("/seki/log"):
                return {"stores": list(stores)}
            q = dict(x.split("=") for x in url.split("?")[1].split("&"))
            if not known:
                return None
            mine = texts if q["day"] == day else []
            if "/head?" in url:
                return {"closed": closed if q["day"] == day else True}
            after = int(q["after"])
            page = mine[after:after + 10]
            return {"lines": page, "next": after + 10 if after + 10 < len(mine) else None}
        return get

    ends = [json.loads(t)["at"] for t in whole]
    noon = when("2026-12-29T12:00:00Z")
    later = when(ends[-1]) + 600
    over = when("2026-12-30T00:37:00Z")

    def story(*readings):
        """The readings one after the other on one directory: the exit code and the lines printed of each."""
        with tempfile.TemporaryDirectory() as d:
            got = [read(d, network(**r[1]), r[0]) for r in readings]
            return got, load(d)

    first = {"texts": whole[:10]}
    mid = when(ends[9]) + 60
    got, (files, wrong) = story((mid, first), (mid + 60, first), (later, {"texts": whole}), (over, {"texts": whole, "closed": True}), (over + 3600, {"texts": whole, "closed": True}))
    say([g[0] for g in got] == [0] * 5 and [bool(g[1]) for g in got] == [True, False, True, True, False] and not wrong,
        "a day read five times: written when a line came and when the day closed, not when nothing moved")
    say([e["n"] for _n, _b, w in files for e in w["logs"] if e["utc_day"] == day] == [10, len(whole), len(whole)] and files[-1][2]["logs"][0]["closed"],
        "the files name line 10, line %d and the closed day" % len(whole))
    got, (files, wrong) = story((noon, {"texts": []}), (noon + 3600, {"texts": []}))
    say([bool(g[1]) for g in got] == [True, False] and files[0][2]["logs"][0]["n"] == 0, "a day without a line is written down as empty once")

    def changed(change):
        lines = [json.loads(t) for t in whole]
        change(lines)
        return chained(lines)

    def without_call(lines):
        del lines[7:10]

    for text, change, want in (
            ("a call taken out of the open day and the chain written again", without_call, "REWRITTEN"),
            ("one number changed in a line and the chain written again", lambda ls: ls[4].update(balance=1), "REWRITTEN"),
            ("a line put in before a line that was read", lambda ls: ls.insert(3, dict(ls[2])), "REWRITTEN")):
        got, _ = story((mid, first), (later, {"texts": changed(change)}), (later + 3600, {"texts": changed(change)}))
        say(got[1][0] == 1 and any(want in x for x in got[1][2]) and got[2][0] == 0 and not got[2][1], "%s: %s" % (text, [x for x in got[1][2] if want in x][:1]))
    got, _ = story((later, {"texts": whole[:20]}), (later + 3600, {"texts": whole}))
    say(got[1][0] == 1 and any("says that it was written at" in x for x in got[1][2]), "a line added later with an earlier time: %s" % got[1][2][-1:])
    got, _ = story((over, {"texts": whole[:20], "closed": True}), (over + 3600, {"texts": whole, "closed": True}))
    say(got[1][0] == 1 and any("was closed with 20 lines" in x for x in got[1][2]), "a line added after the day was closed: %s" % got[1][2][-1:])
    got, _ = story((mid, first), (later, {"texts": whole, "known": False}))
    say(got[1][0] == 1 and any("no longer knows" in x for x in got[1][2]), "a log that is no longer served")
    got, _ = story((mid, first), (later, {"texts": whole, "stores": ()}))
    say(got[1][0] == 0 and got[1][1], "a store the gateway no longer lists is still read")
    got, _ = story((mid, first), (mid + 3600, {"texts": whole, "down": True}), (mid + SILENT + 60, {"texts": whole, "down": True}))
    say([g[0] for g in got] == [0, 0, 1] and not got[1][1], "one hour without an answer is no error, a day is")
    broken = whole[:12] + [whole[12].replace('"n":13', '"n":14')] + whole[13:]
    got, _ = story((later, {"texts": broken}))
    say(got[0][0] == 1 and any("line 13 is not the next" in x for x in got[0][2]), "a chain that does not hold at the first reading")
    with tempfile.TemporaryDirectory() as d:
        read(d, network(**first), mid)
        path = read(d, network(texts=whole), later)[1]
        os.remove(os.path.join(d, load(d)[0][0][0]))
        say(any("does not name the file before it" in x for x in load(d)[1]) and path, "a kept file taken away")
        read_after = read(d, network(texts=whole, closed=True), over)
        say(read_after[0] == 1, "and the next reading says so")
    print("LOG_WITNESS_SELFTEST_OK" if not bad else "%d FAILED" % bad)
    return 1 if bad else 0


def main(argv):
    if argv == ["--selftest"]:
        return selftest()
    p = argparse.ArgumentParser(description="where the gateway's coverage logs stood, hour by hour")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("read")
    r.add_argument("--kept", required=True)
    c = sub.add_parser("check")
    c.add_argument("dir")
    c.add_argument("--day")
    c.add_argument("--no-network", action="store_true")
    a = p.parse_args(argv)
    if a.cmd == "check":
        rc, text = check(a.dir, a.day, None if a.no_network else http_get)
    else:
        env = os.environ.get
        run = {"repository": env("GITHUB_REPOSITORY"), "id": env("GITHUB_RUN_ID"), "attempt": env("GITHUB_RUN_ATTEMPT"), "commit": env("GITHUB_SHA")} if env("GITHUB_RUN_ID") else None
        rc, path, text = read(a.kept, run=run)
        text = text + ["written=" + os.path.relpath(path, a.kept) if path else "written="]
    print("\n".join(text))
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
