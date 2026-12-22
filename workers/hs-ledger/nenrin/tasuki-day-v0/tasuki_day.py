#!/usr/bin/env python3
"""tasuki-day v0: close one UTC day across the public layers into one canonical JSON record.

Usage: tasuki_day.py --day YYYY-MM-DD --out DIR [--first-day YYYY-MM-DD] [--final] [--endpoints FILE] [--now ISO]

Reads only public GET answers (no key, no secret), writes DIR/<day>.json once, and never writes a day twice.
Standard library only. The record is described in TASUKI_DAY_v0.md.

Exit codes: 0 the record was made; 4 the record of this day is already there (nothing written); 5 the day is before
the first day of the series (nothing written); 6 no source answered (nothing written, run again later); 7 a layer was
not read and this is not the last try (nothing written, a later run makes the day); 8 the record was made on the last
try with a layer not read (the layer is null with its why); 2 usage error or the day is not closed yet.

A day is tried by the runs of the three days after it. Only the last of them (--final) makes a record with a layer that
was not read; the runs before it write nothing for that day, so that a later run can read every layer.
"""
import datetime
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

SCHEMA = "nenrin-tasuki-day-v0"
MAX_BYTES = 8 * 1024 * 1024
TIMEOUT_S = 30

ENDPOINTS = {
    "gateway": "https://hs-gateway.oga-surf-project.workers.dev",
    "runner-1": "https://furui.horizonshield.dev",
    "runner-2": "https://furui.horizonshield.dev/furui2",
    "ledger": "https://ledger.horizonshield.dev",
}
ALLOWED_HOSTS = {"hs-gateway.oga-surf-project.workers.dev", "furui.horizonshield.dev", "ledger.horizonshield.dev"}
RAW_HOST = "raw.githubusercontent.com"
RAW_PREFIX = "/ogasurfproject-jpg/horizon-shield/main/"
MANUAL_REKOR_URL = "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/rekor-heads/rekor-heads.jsonl"

DOES_NOT_ESTABLISH = [
    "that the answers are true: every endpoint read here is run by the operator, and this record keeps what each one answered when it was read",
    "that the runner read the answers independently of the operator: the runner of the workflow keeps the answers it got at read_at and checks nothing behind them",
    "that the day happened as the answers say: a layer can answer for a day what it wants until its own head is anchored; this record fixes only what was served at read_at",
    "anything beyond existence by a time: an OpenTimestamps proof shows the record existed by the time of its Bitcoin block, and a Sigstore Rekor entry shows that the workflow run named in its certificate signed the record by the entry's integrated time; neither shows that it is correct or complete",
    "that a missing record or a null field means nothing happened: a null field means the endpoint did not answer as expected when it was read, and the why says how",
]


def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def record_bytes(rec):
    return (canon(rec) + "\n").encode("ascii")


def sha256_hex(b):
    return hashlib.sha256(b).hexdigest()


def parse_day(s):
    try:
        d = datetime.date.fromisoformat(s)
    except (TypeError, ValueError):
        return None
    return d if d.isoformat() == s else None


def iso_z(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def url_allowed(url, allow_loopback):
    u = urllib.parse.urlsplit(url)
    if u.scheme == "https" and u.hostname in ALLOWED_HOSTS and u.port is None:
        return True
    if u.scheme == "https" and u.hostname == RAW_HOST and u.port is None and u.path.startswith(RAW_PREFIX) and ".." not in u.path:
        return True
    return bool(allow_loopback and u.scheme == "http" and u.hostname == "127.0.0.1")


class Reader:
    def __init__(self, allow_loopback, tries=2, pause_s=10):
        self.allow_loopback = allow_loopback
        self.tries = tries
        self.pause_s = pause_s
        self.reads = []
        self.opener = urllib.request.build_opener(NoRedirect)

    def get_json(self, url):
        """Return (object or None, why or None). Every attempt's outcome is kept in self.reads."""
        body, why = self.get_bytes(url)
        if body is None:
            return None, why
        try:
            obj = json.loads(body.decode("utf-8"), parse_constant=_no_constant)
        except Exception:
            self.reads[-1]["why"] = why = "answer is not JSON"
            return None, why
        if not isinstance(obj, dict):
            self.reads[-1]["why"] = why = "answer is not a JSON object"
            return None, why
        return obj, None

    def get_bytes(self, url):
        """Return (bytes of a 200 answer or None, why or None)."""
        if not url_allowed(url, self.allow_loopback):
            self.reads.append({"url": url, "http": None, "bytes": None, "sha256": None, "why": "host not allowed"})
            return None, "host not allowed"
        why = None
        for attempt in range(self.tries):
            if attempt:
                time.sleep(self.pause_s)
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "tasuki-day/0"})
            status, body = None, None
            try:
                with self.opener.open(req, timeout=TIMEOUT_S) as r:
                    status = r.status
                    body = r.read(MAX_BYTES + 1)
            except urllib.error.HTTPError as e:
                status = e.code
                try:
                    body = e.read(MAX_BYTES + 1)
                except Exception:
                    body = b""
            except Exception as e:  # no answer at all
                why = "no answer: " + type(e).__name__
                self.reads.append({"url": url, "http": None, "bytes": None, "sha256": None, "why": why})
                continue
            entry = {"url": url, "http": status, "bytes": len(body), "sha256": sha256_hex(body), "why": None}
            self.reads.append(entry)
            if len(body) > MAX_BYTES:
                entry["why"] = why = "answer larger than 8 MiB"
                return None, why
            if status != 200:
                entry["why"] = why = "http %d" % status
                if 500 <= status < 600:
                    continue
                return None, why
            return body, None
        return None, why


def _no_constant(name):
    raise ValueError("constant " + name)


def is_hex64(v):
    return isinstance(v, str) and len(v) == 64 and all(c in "0123456789abcdef" for c in v)


def pick(obj, keys):
    return {k: obj.get(k) for k in keys} if isinstance(obj, dict) else None


def read_gateway(rd, base, day):
    out = {"read": False, "why": None, "schema": None, "effective_from": None, "started_at": None,
           "code_files": None, "deploy_version_id": None, "deploy_version_timestamp": None, "stores": []}
    log, why = rd.get_json(base + "/seki/log")
    if log is None:
        out["why"] = "GET /seki/log: " + why
        return out
    out["schema"] = log.get("schema")
    out["effective_from"] = log.get("effective_from")
    out["started_at"] = log.get("started_at")
    code = log.get("code") if isinstance(log.get("code"), dict) else {}
    out["code_files"] = code.get("files") if isinstance(code.get("files"), dict) else None
    dep = code.get("deploy") if isinstance(code.get("deploy"), dict) else {}
    out["deploy_version_id"] = dep.get("version_id")
    out["deploy_version_timestamp"] = dep.get("version_timestamp")
    stores = log.get("stores")
    if not (isinstance(stores, list) and stores and all(isinstance(s, str) and s for s in stores)):
        out["why"] = "GET /seki/log has no list of stores"
        return out
    whys = []
    for s in sorted(stores):
        q = urllib.parse.urlencode({"store": s, "day": day})
        h, w = rd.get_json(base + "/seki/log/head?" + q)
        row = {"store": s, "read": False, "why": None, "closed": None, "records": None, "head": None,
               "declaration_sha256": None, "coverage": None, "first_at": None, "last_at": None}
        if h is None:
            row["why"] = "GET /seki/log/head: " + w
        elif h.get("store") != s or h.get("utc_day") != day:
            row["why"] = "the answer is not this store and day"
        else:
            row.update(pick(h, ["closed", "records", "head", "declaration_sha256", "coverage", "first_at", "last_at"]))
            row["read"] = True
            if h.get("closed") is not True:
                row["why"] = "the day was not closed when it was read"
            elif h.get("records") == 0 and h.get("head") is None:
                row["why"] = "no line for this day (records 0, head null)"
        if row["why"] and not row["read"]:
            whys.append(s + ": " + row["why"])
        out["stores"].append(row)
    out["read"] = not whys
    out["why"] = "; ".join(whys) or None
    return out


CALLS = ("check_call", "canary_call", "canary_call_runner2")


def read_door(rd, base, day):
    out = {"read": False, "why": None, "schema": None, "build": None,
           "check_call": None, "canary_call": None, "canary_call_runner2": None, "calls_why": {}}
    d, why = rd.get_json(base + "/seki")
    if d is None:
        out["why"] = "GET /seki: " + why
        return out
    out["schema"] = d.get("schema")
    b = d.get("build")
    out["build"] = pick(b, ["schema", "door_commit", "config_sha256", "horizon_shield_commit", "test_build", "evaluator_sha256"])
    fu = d.get("furui") if isinstance(d.get("furui"), dict) else {}
    for c in CALLS:
        hit = None
        for k in (c, c + "_prev"):
            v = fu.get(k)
            if isinstance(v, dict) and v.get("day") == day:
                hit = v
                break
        if hit is None:
            out["calls_why"][c] = "neither %s nor %s_prev is of this day when read" % (c, c)
        else:
            out[c] = hit
    out["read"] = out["build"] is not None
    out["why"] = None if out["read"] else "GET /seki has no build"
    return out


def read_runner(rd, base):
    out = {"read": False, "why": None, "runner": None, "rules_sha256": None, "build": None}
    h, why = rd.get_json(base + "/health")
    if h is None:
        out["why"] = "GET /health: " + why
        return out
    out["runner"] = h.get("runner")
    out["rules_sha256"] = h.get("rules_sha256")
    out["build"] = pick(h.get("build"), ["schema", "worker", "bundle", "bundle_sha256", "commit", "esbuild", "config_sha256"])
    out["read"] = out["build"] is not None
    out["why"] = None if out["read"] else "GET /health has no build"
    return out


def read_ledger(rd, base):
    out = {"read": False, "why": None, "n": None, "head": None, "entry_sha256": None}
    h, why = rd.get_json(base + "/ledger/head")
    if h is None:
        out["why"] = "GET /ledger/head: " + why
        return out
    n = h.get("n")
    if not (isinstance(n, int) and not isinstance(n, bool) and n >= 1 and is_hex64(h.get("head")) and is_hex64(h.get("entry_sha256"))):
        out["why"] = "GET /ledger/head has no n, head and entry_sha256"
        return out
    out.update({"read": True, "n": n, "head": h["head"], "entry_sha256": h["entry_sha256"]})
    return out


def read_bundle(path):
    """The Sigstore bundle in a file the attest step wrote: a bundle object, {"bundle": ...}, or a list of {"attestation": {"bundle": ...}}."""
    with open(path, "rb") as f:
        t = f.read().decode("utf-8").strip()
    try:
        d = json.loads(t)
    except ValueError:
        d = json.loads(t.splitlines()[0])
    if isinstance(d, list) and d:
        d = (d[0] or {}).get("attestation", d[0]) if isinstance(d[0], dict) else None
    if isinstance(d, dict) and isinstance(d.get("bundle"), dict):
        d = d["bundle"]
    return d if isinstance(d, dict) and "dsseEnvelope" in d else None


def bundle_subjects(b):
    import base64
    st = json.loads(base64.b64decode(b["dsseEnvelope"]["payload"]).decode("utf-8"))
    return {(s.get("name"), (s.get("digest") or {}).get("sha256")) for s in st.get("subject") or [] if isinstance(s, dict)}


def prev_rekor(out_dir, day, first_day):
    pd = day - datetime.timedelta(days=1)
    row = {"utc_day": pd.isoformat(), "log_index": None, "integrated_time": None, "why": None}
    if first_day is not None and day == first_day:
        row.update(utc_day=None, why="the first day of the series")
        return row
    rp = os.path.join(out_dir, pd.isoformat() + ".json")
    bp = rp + ".sigstore.json"
    if not os.path.isfile(rp):
        row["why"] = "the record of the day before is not in the series"
        return row
    if not os.path.isfile(bp):
        row["why"] = "no Sigstore bundle for the record of the day before (its attestation failed or was not made)"
        return row
    try:
        b = read_bundle(bp)
        with open(rp, "rb") as f:
            sha = sha256_hex(f.read())
        if b is None or (pd.isoformat() + ".json", sha) not in bundle_subjects(b):
            row["why"] = "the bundle of the day before does not name its record with its sha256"
            return row
        t = b["verificationMaterial"]["tlogEntries"][0]
        li, it = int(t["logIndex"]), int(t["integratedTime"])
    except Exception as e:
        row["why"] = "the bundle of the day before cannot be read (%s)" % type(e).__name__
        return row
    row.update(log_index=li, integrated_time=it)
    return row


def manual_rekor(rd, url):
    out = {"url": url, "day": None, "rekor_log_index": None, "integrated_time": None, "why": None}
    body, why = rd.get_bytes(url)
    if body is None:
        out["why"] = "GET rekor-heads.jsonl: " + why
        return out
    try:
        lines = [l for l in body.decode("utf-8").splitlines() if l.strip()]
        last = json.loads(lines[-1], parse_constant=_no_constant)
        out.update(day=last["day"], rekor_log_index=last["rekor_log_index"], integrated_time=last["integrated_time"])
    except Exception as e:
        out["why"] = "the last line of rekor-heads.jsonl cannot be read (%s)" % type(e).__name__
    return out


def prev_link(out_dir, day, first_day):
    pd = day - datetime.timedelta(days=1)
    if first_day is not None and day == first_day:
        return {"utc_day": None, "sha256": None, "why": "the first day of the series"}
    p = os.path.join(out_dir, pd.isoformat() + ".json")
    if not os.path.isfile(p):
        return {"utc_day": pd.isoformat(), "sha256": None, "why": "the record of the day before is not in the series"}
    with open(p, "rb") as f:
        return {"utc_day": pd.isoformat(), "sha256": sha256_hex(f.read()), "why": None}


def make(day, out_dir, first_day, endpoints, now, allow_loopback, pause_s=10):
    rd = Reader(allow_loopback, pause_s=pause_s)
    layers = {
        "gateway": read_gateway(rd, endpoints["gateway"], day.isoformat()),
        "door": read_door(rd, endpoints["gateway"], day.isoformat()),
        "runner-1": read_runner(rd, endpoints["runner-1"]),
        "runner-2": read_runner(rd, endpoints["runner-2"]),
        "ledger": read_ledger(rd, endpoints["ledger"]),
    }
    if not any(r.get("http") == 200 for r in rd.reads):
        return None
    nd = day + datetime.timedelta(days=1)
    rec = {
        "schema": SCHEMA,
        "utc_day": day.isoformat(),
        "range": {"from": day.isoformat() + "T00:00:00Z", "until": nd.isoformat() + "T00:00:00Z"},
        "read_at": iso_z(now),
        "read_by": {k: (os.environ.get(v) or None) for k, v in
                    (("repository", "GITHUB_REPOSITORY"), ("run_id", "GITHUB_RUN_ID"), ("run_attempt", "GITHUB_RUN_ATTEMPT"), ("event", "GITHUB_EVENT_NAME"),
                     ("commit", "GITHUB_SHA"), ("workflow_sha", "GITHUB_WORKFLOW_SHA"), ("workflow_ref", "GITHUB_WORKFLOW_REF"))},
        "prev_day": prev_link(out_dir, day, first_day),
        "anchors": {"prev_day_rekor": prev_rekor(out_dir, day, first_day), "manual_rekor_last": manual_rekor(rd, endpoints.get("manual_rekor", MANUAL_REKOR_URL))},
        "layers": layers,
        "reads": rd.reads,
        "does_not_establish": DOES_NOT_ESTABLISH,
    }
    return rec


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="make the tasuki-day v0 record of one closed UTC day")
    ap.add_argument("--day", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--first-day", default=None)
    ap.add_argument("--endpoints", default=None, help="a JSON file of base URLs (tests only; http only to 127.0.0.1)")
    ap.add_argument("--now", default=None, help="tests only: the instant of the read, YYYY-MM-DDTHH:MM:SSZ")
    ap.add_argument("--pause", type=float, default=10.0, help="seconds between two tries of one URL")
    ap.add_argument("--final", action="store_true", help="the last try for this day: make the record even with a layer not read")
    a = ap.parse_args(argv)
    day = parse_day(a.day)
    first = parse_day(a.first_day) if a.first_day else None
    if day is None or (a.first_day and first is None):
        print("usage: --day and --first-day are YYYY-MM-DD", file=sys.stderr)
        return 2
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    if a.now:
        try:
            now = datetime.datetime.strptime(a.now, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
        except ValueError:
            print("usage: --now is YYYY-MM-DDTHH:MM:SSZ", file=sys.stderr)
            return 2
    endpoints, loop = dict(ENDPOINTS), False
    if a.endpoints:
        with open(a.endpoints, encoding="utf-8") as f:
            endpoints.update(json.load(f))
        loop = True
    close = datetime.datetime.combine(day + datetime.timedelta(days=1), datetime.time(0, 0), datetime.timezone.utc)
    if now < close:
        print("the day %s is not closed until %s; nothing written" % (day, iso_z(close)), file=sys.stderr)
        return 2
    if first and day < first:
        print("the day %s is before the first day %s; nothing written" % (day, first))
        return 5
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, day.isoformat() + ".json")
    if os.path.lexists(path):
        print("the record of %s is already there; not made again" % day)
        return 4
    rec = make(day, a.out, first, endpoints, now, loop, pause_s=a.pause)
    if rec is None:
        print("no source answered 200; nothing written, run again later", file=sys.stderr)
        return 6
    missing = sorted(k for k, v in rec["layers"].items() if not v.get("read"))
    if missing and not a.final:
        for k in missing:
            print("  %s: not read (%s)" % (k, rec["layers"][k].get("why")), file=sys.stderr)
        print("a layer was not read (%s); nothing written for %s, a later run makes it" % (", ".join(missing), day), file=sys.stderr)
        return 7
    b = record_bytes(rec)
    tmp = path + ".tmp%d" % os.getpid()
    with open(tmp, "xb") as f:
        f.write(b)
    if os.path.lexists(path):
        os.unlink(tmp)
        print("the record of %s appeared while reading; not made again" % day)
        return 4
    os.rename(tmp, path)
    print("made %s sha256 %s" % (path, sha256_hex(b)))
    for k, v in rec["layers"].items():
        print("  %s: %s" % (k, "read" if v.get("read") else "not read (%s)" % v.get("why")))
    if missing:
        print("made on the last try with a layer not read (%s)" % ", ".join(missing))
        return 8
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
