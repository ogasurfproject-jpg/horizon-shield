#!/usr/bin/env python3
"""Check a series of tasuki-day v0 records from their public bytes.

Usage: tasuki_day_verify.py DIR [--day YYYY-MM-DD] [--rekor] [--rekor-url URL] [--allow-loopback]

DIR holds <day>.json and, when made, <day>.json.ots, <day>.json.ots.upgraded and <day>.json.sigstore.json (for
example a clone of the branch records/tasuki). Standard library only. Nothing is fetched unless --rekor is given; then
the Rekor entry named in each bundle is read with one GET from the public Rekor API and compared with the bundle.

For each day it says holds, missing or not_yet, as tasuki-walk v0 does for a link:

- missing: the bytes are not the canonical form of themselves, the file name is not its utc_day, a field is not of the
  form TASUKI_DAY_v0.md gives, prev_day.sha256 is not the sha256 of the day before while that file is here, a read went
  to a host that is not allowed, an .ots file is not over the sha256 of the record, or the Sigstore bundle is not this
  record's: its statement does not name <day>.json with the record's sha256, its certificate does not name the run, the
  attempt, the workflow file and ref, the commit, a GitHub-hosted runner and the event the record says made it, its
  Rekor entry does not hash the same statement or carries another certificate, it was entered before the record was
  read, or (with --rekor) the public Rekor entry at its logIndex is not the entry in the bundle;
- not_yet: none missing, and the day has no OpenTimestamps proof or no Sigstore bundle yet, or the day before is not
  here to compare;
- holds: otherwise.

What it does not check: the Bitcoin attestation inside the .ots (run `ots verify`), and the signatures of the bundle
(the DSSE signature, the certificate chain to the Sigstore root, Rekor's signed entry timestamp): run
`gh attestation verify` for those, then this tool for the run, which gh's flags do not bind.

Exit codes: 0 every day holds; 3 none missing and some not_yet; 1 some missing; 2 usage error or a Rekor GET failed.
"""
import base64
import datetime
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

SCHEMA = "nenrin-tasuki-day-v0"
LAYERS = {"gateway", "door", "runner-1", "runner-2", "ledger"}
TOP = {"schema", "utc_day", "range", "read_at", "read_by", "prev_day", "anchors", "layers", "reads", "does_not_establish"}
ALLOWED_HOSTS = {"hs-gateway.oga-surf-project.workers.dev", "furui.horizonshield.dev", "ledger.horizonshield.dev"}
RAW_HOST, RAW_PREFIX = "raw.githubusercontent.com", "/ogasurfproject-jpg/horizon-shield/main/"
REPO = "ogasurfproject-jpg/horizon-shield"
WORKFLOW = ".github/workflows/tasuki-day.yml"
REF = "refs/heads/main"
EVENTS = {"schedule", "workflow_dispatch"}
REKOR = "https://rekor.sigstore.dev"
OTS_MAGIC = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94"
NAME = re.compile(r"^(20[0-9]{2}-[0-9]{2}-[0-9]{2})\.json$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
HEX40 = re.compile(r"^[0-9a-f]{40}$")
ISOZ = re.compile(r"^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$")
# Fulcio certificate extensions (OID 1.3.6.1.4.1.57264.1.<n>), as GitHub Actions certificates carry them.
FULCIO = {8: "issuer", 9: "buildSignerURI", 10: "buildSignerDigest", 11: "runnerEnvironment", 12: "sourceRepositoryURI",
          13: "sourceRepositoryDigest", 14: "sourceRepositoryRef", 18: "buildConfigURI", 19: "buildConfigDigest",
          20: "buildTrigger", 21: "runInvocationURI"}


def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _no_constant(name):
    raise ValueError(name)


def _no_dup(pairs):
    d = {}
    for k, v in pairs:
        if k in d:
            raise ValueError("duplicate key " + k)
        d[k] = v
    return d


def ots_digest(b):
    """The sha256 digest an OpenTimestamps detached proof is over, or None when the header is not that form."""
    if not b.startswith(OTS_MAGIC):
        return None
    i = len(OTS_MAGIC)
    if len(b) < i + 2 + 32 or b[i] != 0x01 or b[i + 1] != 0x08:
        return None
    return b[i + 2:i + 34].hex()


def _der(b, i):
    tag = b[i]
    n = b[i + 1]
    j = i + 2
    if n & 0x80:
        k = n & 0x7F
        if k == 0 or k > 4:
            raise ValueError("DER length")
        n = int.from_bytes(b[j:j + k], "big")
        j += k
    if j + n > len(b):
        raise ValueError("DER past the end")
    return tag, j, j + n


def _children(b, s, e):
    out, i = [], s
    while i < e:
        t, cs, ce = _der(b, i)
        out.append((t, cs, ce))
        i = ce
    return out


def _oid(b):
    a = [b[0] // 40, b[0] % 40]
    v = 0
    for x in b[1:]:
        v = (v << 7) | (x & 0x7F)
        if not x & 0x80:
            a.append(v)
            v = 0
    return ".".join(map(str, a))


def fulcio_fields(der):
    """The Fulcio extensions of an X.509 certificate (DER), by their names in FULCIO."""
    t, s, e = _der(der, 0)
    tbs = _children(der, s, e)[0]
    out = {}
    for t, cs, ce in _children(der, tbs[1], tbs[2]):
        if t != 0xA3:
            continue
        _, ss, se = _der(der, cs)
        for _, es, ee in _children(der, ss, se):
            parts = _children(der, es, ee)
            oid = _oid(der[parts[0][1]:parts[0][2]])
            val = der[parts[-1][1]:parts[-1][2]]
            m = re.fullmatch(r"1\.3\.6\.1\.4\.1\.57264\.1\.([0-9]+)", oid)
            if not m or int(m.group(1)) not in FULCIO:
                continue
            if val and val[0] == 0x0C:
                _, vs, ve = _der(val, 0)
                val = val[vs:ve]
            out[FULCIO[int(m.group(1))]] = val.decode("utf-8")
    return out


def read_bundle(path):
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
    if not (isinstance(d, dict) and "dsseEnvelope" in d):
        raise ValueError("not a Sigstore bundle")
    return d


def rekor_get(base, log_index, allow_loopback):
    url = "%s/api/v1/log/entries?logIndex=%d" % (base.rstrip("/"), log_index)
    u = urllib.parse.urlsplit(url)
    if not ((u.scheme == "https" and u.hostname == "rekor.sigstore.dev") or (allow_loopback and u.scheme == "http" and u.hostname == "127.0.0.1")):
        raise ValueError("Rekor host not allowed")

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a):
            return None

    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "tasuki-day-verify/0"})
    with urllib.request.build_opener(NoRedirect).open(req, timeout=30) as r:
        d = json.loads(r.read(4 * 1024 * 1024).decode("utf-8"))
    if not (isinstance(d, dict) and len(d) == 1):
        raise ValueError("the Rekor answer is not one entry")
    return list(d.values())[0]


def check_bundle(day, rec, sha, b, rekor):
    """Return (bad, facts). rekor is the public Rekor entry at the bundle's logIndex, or None when not read."""
    bad = []
    rb = rec.get("read_by") if isinstance(rec.get("read_by"), dict) else {}
    rid, att, ev, wsha, csha, repo = (rb.get(k) for k in ("run_id", "run_attempt", "event", "workflow_sha", "commit", "repository"))
    if not (repo == REPO and str(rid or "").isdigit() and str(att or "").isdigit() and ev in EVENTS and HEX40.match(str(wsha)) and HEX40.match(str(csha))):
        return ["sigstore: read_by does not name a run of %s (run_id, run_attempt, event, workflow_sha, commit)" % REPO], {}
    run_uri = "https://github.com/%s/actions/runs/%s/attempts/%s" % (REPO, rid, att)
    wf_uri = "https://github.com/%s/%s@%s" % (REPO, WORKFLOW, REF)
    want = {"runInvocationURI": run_uri, "buildSignerURI": wf_uri, "buildConfigURI": wf_uri, "buildSignerDigest": wsha,
            "buildConfigDigest": wsha, "sourceRepositoryURI": "https://github.com/" + REPO, "sourceRepositoryDigest": csha,
            "sourceRepositoryRef": REF, "runnerEnvironment": "github-hosted", "buildTrigger": ev,
            "issuer": "https://token.actions.githubusercontent.com"}
    try:
        env = b["dsseEnvelope"]
        payload = base64.b64decode(env["payload"])
        st = json.loads(payload.decode("utf-8"))
        cert = base64.b64decode(b["verificationMaterial"]["certificate"]["rawBytes"])
        tl = b["verificationMaterial"]["tlogEntries"][0]
        li, it = int(tl["logIndex"]), int(tl["integratedTime"])
        body = json.loads(base64.b64decode(tl["canonicalizedBody"]).decode("utf-8"))
        fields = fulcio_fields(cert)
    except Exception as e:
        return ["sigstore: the bundle cannot be read (%s)" % type(e).__name__], {}
    facts = {"log_index": li, "integrated_time": it}
    diff = sorted(k for k in want if fields.get(k) != want[k])
    if diff:
        bad.append("sigstore: certificate: " + ",".join(diff))
    if env.get("payloadType") != "application/vnd.in-toto+json" or st.get("_type") != "https://in-toto.io/Statement/v1":
        bad.append("sigstore: the envelope is not an in-toto statement")
    if not any(isinstance(s, dict) and s.get("name") == day + ".json" and (s.get("digest") or {}).get("sha256") == sha for s in st.get("subject") or []):
        bad.append("sigstore: the statement does not list %s.json with the record's sha256" % day)
    if st.get("predicateType") != "https://slsa.dev/provenance/v1":
        bad.append("sigstore: predicateType is not SLSA provenance v1")
    pr = st.get("predicate") if isinstance(st.get("predicate"), dict) else {}
    wfp = ((pr.get("buildDefinition") or {}).get("externalParameters") or {}).get("workflow") or {}
    inv = ((pr.get("runDetails") or {}).get("metadata") or {}).get("invocationId")
    if wfp.get("path") != WORKFLOW or wfp.get("ref") != REF or inv != run_uri:
        bad.append("sigstore: the provenance does not name this workflow, ref and run")
    spec = body.get("spec") if isinstance(body, dict) else None
    try:
        ok_body = body.get("kind") == "dsse" and spec["payloadHash"]["algorithm"] == "sha256" and spec["payloadHash"]["value"] == hashlib.sha256(payload).hexdigest()
        pem = base64.b64decode(spec["signatures"][0]["verifier"]).decode("ascii")
        ok_cert = base64.b64decode("".join(l for l in pem.splitlines() if "-----" not in l)) == cert
    except Exception:
        ok_body = ok_cert = False
    if not ok_body:
        bad.append("sigstore: the Rekor entry in the bundle does not hash this statement")
    if not ok_cert:
        bad.append("sigstore: the Rekor entry in the bundle carries another certificate")
    ra = rec.get("read_at")
    if isinstance(ra, str) and ISOZ.match(ra):
        t = int(datetime.datetime.strptime(ra, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp())
        if it < t:
            bad.append("sigstore: the Rekor entry was integrated before the record was read")
    if rekor is not None:
        if not (rekor.get("logIndex") == li and rekor.get("integratedTime") == it and rekor.get("body") == tl["canonicalizedBody"]):
            bad.append("sigstore: the public Rekor entry at logIndex %d is not the entry in the bundle" % li)
        else:
            facts["rekor_read"] = True
    return bad, facts


def check_one(dir_, day, raw, allow_loopback, rekor_base):
    bad, early, notes = [], [], []
    try:
        s = raw.decode("ascii")
        obj = json.loads(s, parse_constant=_no_constant, object_pairs_hook=_no_dup)
    except Exception as e:
        return ["not ASCII JSON without duplicate keys (%s)" % type(e).__name__], [], [], None, {}
    if not isinstance(obj, dict):
        return ["not a JSON object"], [], [], None, {}
    if (canon(obj) + "\n").encode("ascii") != raw:
        bad.append("the bytes are not the canonical form of the record plus one newline")
    if set(obj) != TOP:
        bad.append("the top keys are not those of %s" % SCHEMA)
    if obj.get("schema") != SCHEMA:
        bad.append("schema is not " + SCHEMA)
    if obj.get("utc_day") != day:
        bad.append("utc_day is not the day of the file name")
    d = datetime.date.fromisoformat(day)
    nd = (d + datetime.timedelta(days=1)).isoformat()
    pd = (d - datetime.timedelta(days=1)).isoformat()
    if obj.get("range") != {"from": day + "T00:00:00Z", "until": nd + "T00:00:00Z"}:
        bad.append("range is not the UTC day")
    ra = obj.get("read_at")
    if not (isinstance(ra, str) and ISOZ.match(ra) and ra >= nd + "T00:00:00Z"):
        bad.append("read_at is not an instant after the day closed")
    lay = obj.get("layers")
    if not (isinstance(lay, dict) and set(lay) == LAYERS and all(isinstance(v, dict) and isinstance(v.get("read"), bool) for v in lay.values())):
        bad.append("layers are not the five layers, each with read true or false")
    else:
        led = lay["ledger"]
        if led["read"] and not (isinstance(led.get("n"), int) and HEX64.match(str(led.get("head"))) and HEX64.match(str(led.get("entry_sha256")))):
            bad.append("the ledger layer is read but has no n, head and entry_sha256")
        for row in lay["gateway"].get("stores") or []:
            if isinstance(row, dict) and row.get("read") and row.get("head") is not None and not HEX64.match(str(row.get("head"))):
                bad.append("gateway store %s: head is not 64 hex" % row.get("store"))
    reads = obj.get("reads")
    if not isinstance(reads, list) or not reads:
        bad.append("reads is not a list of the reads")
    else:
        for r in reads:
            u = urllib.parse.urlsplit(str((r or {}).get("url")))
            ok = (u.scheme == "https" and u.port is None and (u.hostname in ALLOWED_HOSTS or (u.hostname == RAW_HOST and u.path.startswith(RAW_PREFIX) and ".." not in u.path))) \
                or (allow_loopback and u.scheme == "http" and u.hostname == "127.0.0.1")
            if not ok:
                bad.append("a read went to a host that is not allowed: %s" % (r or {}).get("url"))
                break
    pv = obj.get("prev_day")
    if not (isinstance(pv, dict) and set(pv) == {"utc_day", "sha256", "why"}):
        bad.append("prev_day is not {utc_day, sha256, why}")
    else:
        if pv["utc_day"] is None:
            if pv["sha256"] is not None:
                bad.append("prev_day has a sha256 but no day")
            elif os.path.isfile(os.path.join(dir_, pd + ".json")):
                bad.append("prev_day says first of the series, but the record of %s is here" % pd)
        elif pv["utc_day"] != pd:
            bad.append("prev_day is not the day before")
        else:
            p = os.path.join(dir_, pd + ".json")
            here = os.path.isfile(p)
            if pv["sha256"] is None:
                if here:
                    bad.append("prev_day.sha256 is null, but the record of %s is here" % pd)
                else:
                    early.append("the record of the day before was not made (a gap)")
            elif not HEX64.match(str(pv["sha256"])):
                bad.append("prev_day.sha256 is not 64 hex")
            elif not here:
                early.append("the record of the day before is not here to compare")
            else:
                with open(p, "rb") as f:
                    if hashlib.sha256(f.read()).hexdigest() != pv["sha256"]:
                        bad.append("prev_day.sha256 is not the sha256 of the record of %s" % pd)
    an = obj.get("anchors")
    pr = an.get("prev_day_rekor") if isinstance(an, dict) else None
    mr = an.get("manual_rekor_last") if isinstance(an, dict) else None
    if not (isinstance(an, dict) and set(an) == {"prev_day_rekor", "manual_rekor_last"} and isinstance(pr, dict)
            and set(pr) == {"utc_day", "log_index", "integrated_time", "why"} and isinstance(mr, dict)
            and set(mr) == {"url", "day", "rekor_log_index", "integrated_time", "why"}):
        bad.append("anchors are not {prev_day_rekor, manual_rekor_last} of the form TASUKI_DAY_v0.md gives")
    elif pr["log_index"] is not None:
        bp = os.path.join(dir_, pd + ".json.sigstore.json")
        if not os.path.isfile(bp):
            early.append("the Sigstore bundle of the day before is not here to compare")
        else:
            try:
                t = read_bundle(bp)["verificationMaterial"]["tlogEntries"][0]
                same = int(t["logIndex"]) == pr["log_index"] and int(t["integratedTime"]) == pr["integrated_time"]
            except Exception:
                same = False
            if not same:
                bad.append("anchors.prev_day_rekor is not the Rekor entry of the bundle of %s" % pd)
    elif os.path.isfile(os.path.join(dir_, pd + ".json.sigstore.json")):
        notes.append("the day before has a bundle, made after this record was read (%s)" % pr["why"])
    sha = hashlib.sha256(raw).hexdigest()
    seen = False
    for suf in (".ots", ".ots.upgraded"):
        p = os.path.join(dir_, day + ".json" + suf)
        if os.path.isfile(p):
            seen = True
            with open(p, "rb") as f:
                dg = ots_digest(f.read())
            if dg is None:
                bad.append("%s is not an OpenTimestamps sha256 proof" % (day + ".json" + suf))
            elif dg != sha:
                bad.append("%s is over %s, not over the record %s" % (day + ".json" + suf, dg[:16], sha[:16]))
    if not seen:
        early.append("no .ots yet")
    facts = {}
    bp = os.path.join(dir_, day + ".json.sigstore.json")
    if not os.path.isfile(bp):
        early.append("no Sigstore bundle (the attestation failed or was not made)")
    else:
        try:
            b = read_bundle(bp)
        except Exception as e:
            bad.append("sigstore: the bundle cannot be read (%s)" % type(e).__name__)
            b = None
        if b is not None:
            rk = None
            if rekor_base:
                li = int(b["verificationMaterial"]["tlogEntries"][0]["logIndex"])
                rk = rekor_get(rekor_base, li, allow_loopback)
            bb, facts = check_bundle(day, obj, sha, b, rk)
            bad += bb
    return bad, early, notes, sha, facts


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="check tasuki-day v0 records from their bytes")
    ap.add_argument("dir")
    ap.add_argument("--day", default=None)
    ap.add_argument("--rekor", action="store_true", help="read each bundle's entry from the public Rekor API (GET) and compare")
    ap.add_argument("--rekor-url", default=REKOR, help="tests only: another Rekor base (http only to 127.0.0.1 with --allow-loopback)")
    ap.add_argument("--allow-loopback", action="store_true", help="tests only: accept reads from http://127.0.0.1")
    a = ap.parse_args(argv)
    if not os.path.isdir(a.dir):
        print("usage: DIR is not a directory", file=sys.stderr)
        return 2
    days = sorted(m.group(1) for m in (NAME.match(n) for n in os.listdir(a.dir)) if m)
    if a.day:
        if a.day not in days:
            print("usage: no record of %s in %s" % (a.day, a.dir), file=sys.stderr)
            return 2
        days = [a.day]
    if not days:
        print("usage: no record in %s" % a.dir, file=sys.stderr)
        return 2
    out, any_bad, any_early = [], False, False
    for day in days:
        try:
            datetime.date.fromisoformat(day)
        except ValueError:
            out.append({"utc_day": day, "state": "missing", "sha256": None, "why": ["the file name is not a date"], "notes": [], "rekor": {}})
            any_bad = True
            continue
        with open(os.path.join(a.dir, day + ".json"), "rb") as f:
            raw = f.read()
        try:
            bad, early, notes, sha, facts = check_one(a.dir, day, raw, a.allow_loopback, a.rekor_url if a.rekor else None)
        except (OSError, ValueError, urllib.error.URLError) as e:
            print("the Rekor GET for %s failed: %s" % (day, type(e).__name__), file=sys.stderr)
            return 2
        st = "missing" if bad else ("not_yet" if early else "holds")
        any_bad |= bool(bad)
        any_early |= bool(early) and not bad
        out.append({"utc_day": day, "state": st, "sha256": sha, "why": bad + early, "notes": notes, "rekor": facts})
    verdict = "missing" if any_bad else ("not_yet" if any_early else "holds")
    print(json.dumps({"schema": "nenrin-tasuki-day-verify-v0", "verdict": verdict, "days": out}, indent=1, sort_keys=True))
    return {"holds": 0, "not_yet": 3, "missing": 1}[verdict]


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
