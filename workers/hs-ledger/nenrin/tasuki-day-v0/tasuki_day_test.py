#!/usr/bin/env python3
"""Test of tasuki_day.py and tasuki_day_verify.py against fake endpoints and a fake Rekor on 127.0.0.1.

Usage: python3 -I -B tasuki_day_test.py <dir of tasuki_day.py> <new work dir>
Nothing leaves this machine: the fake server listens on 127.0.0.1 only and the tools are given its base URLs. The
Sigstore bundles here are made by this test in the form GitHub's attest action writes (certificate with the Fulcio
extensions, DSSE envelope, Rekor entry); they carry no real signature, and the verifier does not check signatures.
"""
import base64
import hashlib
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading

TOOLS, WORK = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
os.makedirs(WORK)
MAKE = os.path.join(TOOLS, "tasuki_day.py")
VER = os.path.join(TOOLS, "tasuki_day_verify.py")
OTS_MAGIC = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94"
REPO = "ogasurfproject-jpg/horizon-shield"
WSHA, CSHA = "a1" * 20, "c3" * 20

STATE = {"down": set(), "rows_empty": set(), "redirect": set(), "check_day": None, "check_prev_day": None, "not_closed": False,
         "head_garbage": False, "rekor": {}, "rekor_body_override": {}}


def h64(s):
    return hashlib.sha256(s.encode()).hexdigest()


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, obj, extra=None, ctype="application/json"):
        b = json.dumps(obj).encode() if not isinstance(obj, bytes) else obj
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        p = self.path
        name = p.split("?")[0]
        for key in STATE["down"]:
            if name.startswith(key):
                return self.send(503, {"error": "down"})
        for key in STATE["redirect"]:
            if name.startswith(key):
                return self.send(302, b"", {"Location": "http://127.0.0.1:1/elsewhere"})
        if name == "/gw/seki/log":
            return self.send(200, {"schema": "hs-coverage-log-v1", "stores": ["hs-seki-demo", "hs-seki-rows"], "effective_from": "2026-12-21",
                                   "started_at": "2026-12-20T13:28:48.148Z",
                                   "code": {"files": {"src/index.js": h64("i")}, "deploy": {"version_id": "17eabc72-x", "version_timestamp": "2026-12-20T13:28:44Z"}}})
        if name == "/gw/seki/log/head":
            q = dict(x.split("=", 1) for x in p.split("?", 1)[1].split("&"))
            s, d = q["store"], q["day"]
            if s in STATE["rows_empty"]:
                return self.send(200, {"schema": "hs-coverage-log-v1", "store": s, "utc_day": d, "closed": not STATE["not_closed"], "records": 0, "head": None,
                                       "declaration_sha256": None, "coverage": "declared", "first_at": None, "last_at": None})
            return self.send(200, {"schema": "hs-coverage-log-v1", "store": s, "utc_day": d, "closed": not STATE["not_closed"], "records": 3, "head": h64(s + d),
                                   "declaration_sha256": h64("decl" + s + d), "coverage": "declared", "first_at": d + "T00:00:01Z", "last_at": d + "T23:00:00Z"})
        if name == "/gw/seki":
            cd, pd = STATE["check_day"], STATE["check_prev_day"]
            call = lambda d: {"day": d, "ok": True, "record_sha256": h64("rec" + d), "chain_view_retry": None}
            return self.send(200, {"schema": "seki-door-policy-v0",
                                   "build": {"schema": "seki-door-build-v0", "door_commit": "580c9e59" * 5, "config_sha256": h64("cfg"), "horizon_shield_commit": "bb0585d4" * 5, "test_build": False, "evaluator_sha256": h64("ev"), "public_files": []},
                                   "furui": {"check_call": call(cd), "check_call_prev": call(pd), "canary_call": call(cd), "canary_call_prev": call(pd), "canary_call_runner2": call(cd), "canary_call_runner2_prev": call(pd)}})
        if name in ("/r1/health", "/r2/furui2/health"):
            w = "r1" if name.startswith("/r1") else "r2"
            return self.send(200, {"ok": True, "runner": w, "rules_sha256": h64("rules" + w),
                                   "build": {"schema": "hs-build-info-v1", "worker": w, "bundle": w + ".mjs", "bundle_sha256": h64("b" + w), "commit": "3270be2a" * 5, "esbuild": "0.28.2", "config_sha256": h64("c" + w)}})
        if name == "/led/ledger/head":
            if STATE["head_garbage"]:
                return self.send(200, b"<html>busy</html>")
            return self.send(200, {"n": 549, "head": h64("head"), "entry_sha256": h64("entry")})
        if name == "/raw/rekor-heads.jsonl":
            return self.send(200, b'{"day":"2026-11-20","integrated_time":1795174000,"rekor_log_index":4020000000}\n'
                                  b'{"day":"2026-11-21","head_sha256":"' + h64("h").encode() + b'","integrated_time":1795261087,"rekor_log_index":4032852326,"rekor_uuid":"x"}\n', ctype="text/plain")
        if name == "/rekor/api/v1/log/entries":
            li = int(p.split("logIndex=", 1)[1])
            e = STATE["rekor"].get(li)
            if e is None:
                return self.send(404, {"code": 404, "message": "not found"})
            e = dict(e, **STATE["rekor_body_override"].get(li, {}))
            return self.send(200, {"uuid%d" % li: e})
        return self.send(404, {"error": "not found"})


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_address[1]
EP = os.path.join(WORK, "endpoints.json")
json.dump({"gateway": base + "/gw", "runner-1": base + "/r1", "runner-2": base + "/r2/furui2", "ledger": base + "/led",
           "manual_rekor": base + "/raw/rekor-heads.jsonl"}, open(EP, "w"))
SER = os.path.join(WORK, "series")
results = []
RUN = {"id": 1000}


def genv(run_id, attempt=1, event="schedule"):
    e = dict(os.environ)
    e.update(GITHUB_REPOSITORY=REPO, GITHUB_RUN_ID=str(run_id), GITHUB_RUN_ATTEMPT=str(attempt), GITHUB_EVENT_NAME=event,
             GITHUB_SHA=CSHA, GITHUB_WORKFLOW_SHA=WSHA, GITHUB_WORKFLOW_REF=REPO + "/.github/workflows/tasuki-day.yml@refs/heads/main")
    return e


def run(args, env=None):
    r = subprocess.run([sys.executable, "-I", "-B"] + args, capture_output=True, text=True, timeout=120, env=env)
    return r.returncode, r.stdout + r.stderr


def mk(day, now, first="2026-12-21", ser=SER, event="schedule", final=False):
    RUN["id"] += 1
    return run([MAKE, "--day", day, "--out", ser, "--first-day", first, "--endpoints", EP, "--now", now, "--pause", "0"] + (["--final"] if final else []), env=genv(RUN["id"], event=event))


def ver(ser=SER, loop=True, day=None, rekor=False):
    a = [VER, ser] + (["--allow-loopback"] if loop else []) + (["--day", day] if day else []) + (["--rekor", "--rekor-url", base + "/rekor"] if rekor else [])
    rc, out = run(a)
    try:
        j = json.loads(out)
    except Exception:
        j = None
    return rc, j, out


def ok(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("ok  " if cond else "NG  ") + name + ("" if cond else "  :: " + detail[:700]))


def rec(day, ser=SER):
    return json.load(open(os.path.join(ser, day + ".json")))


def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def fake_ots(day, ser=SER, suf=".ots", digest=None):
    d = bytes.fromhex(digest or sha(os.path.join(ser, day + ".json")))
    open(os.path.join(ser, day + ".json" + suf), "wb").write(OTS_MAGIC + b"\x01\x08" + d + b"\xf0\x10" + b"\x00" * 16)


# DER builders for a certificate that carries the Fulcio extensions
def tlv(tag, content):
    n = len(content)
    if n < 0x80:
        ln = bytes([n])
    else:
        k = (n.bit_length() + 7) // 8
        ln = bytes([0x80 | k]) + n.to_bytes(k, "big")
    return bytes([tag]) + ln + content


def oid(s):
    a = [int(x) for x in s.split(".")]
    out = bytes([a[0] * 40 + a[1]])
    for v in a[2:]:
        b = [v & 0x7F]
        v >>= 7
        while v:
            b.append(0x80 | (v & 0x7F))
            v >>= 7
        out += bytes(reversed(b))
    return out


FUL = {"issuer": 8, "buildSignerURI": 9, "buildSignerDigest": 10, "runnerEnvironment": 11, "sourceRepositoryURI": 12,
       "sourceRepositoryDigest": 13, "sourceRepositoryRef": 14, "buildConfigURI": 18, "buildConfigDigest": 19, "buildTrigger": 20, "runInvocationURI": 21}


def cert(fields):
    exts = b"".join(tlv(0x30, tlv(0x06, oid("1.3.6.1.4.1.57264.1.%d" % FUL[k])) + tlv(0x04, tlv(0x0C, v.encode()))) for k, v in fields.items())
    exts = tlv(0x30, tlv(0x06, oid("2.5.29.15")) + tlv(0x01, b"\xff") + tlv(0x04, tlv(0x03, b"\x07\x80"))) + exts
    tbs = tlv(0x30, tlv(0xA0, tlv(0x02, b"\x02")) + tlv(0x02, b"\x01\x23") + tlv(0x30, tlv(0x06, oid("1.2.840.10045.4.3.3")))
              + tlv(0x30, b"") + tlv(0x30, tlv(0x17, b"261222003000Z") + tlv(0x17, b"261222004000Z")) + tlv(0x30, b"")
              + tlv(0x30, tlv(0x30, tlv(0x06, oid("1.2.840.10045.2.1"))) + tlv(0x03, b"\x00\x04" + b"\x01" * 64)) + tlv(0xA3, tlv(0x30, exts)))
    return tlv(0x30, tbs + tlv(0x30, tlv(0x06, oid("1.2.840.10045.4.3.3"))) + tlv(0x03, b"\x00" + b"\x30\x06\x02\x01\x01\x02\x01\x01"))


def bundle(days, run_id, attempt=1, event="schedule", ser=SER, li=None, it=None, over=None, subj_over=None, body_hash_over=None, other_cert=False):
    """A bundle as the attest action writes it, over the records of the given days, made in run run_id."""
    run_uri = "https://github.com/%s/actions/runs/%s/attempts/%s" % (REPO, run_id, attempt)
    wf = "https://github.com/%s/.github/workflows/tasuki-day.yml@refs/heads/main" % REPO
    f = {"issuer": "https://token.actions.githubusercontent.com", "buildSignerURI": wf, "buildSignerDigest": WSHA, "runnerEnvironment": "github-hosted",
         "sourceRepositoryURI": "https://github.com/" + REPO, "sourceRepositoryDigest": CSHA, "sourceRepositoryRef": "refs/heads/main",
         "buildConfigURI": wf, "buildConfigDigest": WSHA, "buildTrigger": event, "runInvocationURI": run_uri}
    f.update(over or {})
    subj = [{"name": d + ".json", "digest": {"sha256": sha(os.path.join(ser, d + ".json"))}} for d in days]
    if subj_over:
        subj = subj_over(subj)
    st = {"_type": "https://in-toto.io/Statement/v1", "subject": subj, "predicateType": "https://slsa.dev/provenance/v1",
          "predicate": {"buildDefinition": {"buildType": "https://actions.github.io/buildtypes/workflow/v1",
                                            "externalParameters": {"workflow": {"path": ".github/workflows/tasuki-day.yml", "ref": "refs/heads/main", "repository": "https://github.com/" + REPO}}},
                        "runDetails": {"builder": {"id": wf}, "metadata": {"invocationId": run_uri}}}}
    payload = json.dumps(st, separators=(",", ":")).encode()
    der = cert(f)
    vder = cert(dict(f, runInvocationURI=run_uri + "0")) if other_cert else der
    pem = "-----BEGIN CERTIFICATE-----\n" + base64.b64encode(vder).decode() + "\n-----END CERTIFICATE-----\n"
    body = {"apiVersion": "0.0.1", "kind": "dsse", "spec": {"envelopeHash": {"algorithm": "sha256", "value": h64("env")},
            "payloadHash": {"algorithm": "sha256", "value": body_hash_over or hashlib.sha256(payload).hexdigest()},
            "signatures": [{"signature": "MEUC", "verifier": base64.b64encode(pem.encode()).decode()}]}}
    cb = base64.b64encode(json.dumps(body, separators=(",", ":")).encode()).decode()
    li = li if li is not None else 4300000000 + run_id
    if it is None:
        import datetime
        ra = json.load(open(os.path.join(ser, days[0] + ".json")))["read_at"]
        it = int(datetime.datetime.strptime(ra, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()) + 60
    STATE["rekor"][li] = {"body": cb, "integratedTime": it, "logIndex": li, "logID": "c0d2", "verification": {}}
    return {"mediaType": "application/vnd.dev.sigstore.bundle.v0.3+json",
            "verificationMaterial": {"certificate": {"rawBytes": base64.b64encode(der).decode()},
                                     "tlogEntries": [{"logIndex": str(li), "logId": {"keyId": "wNI9"}, "kindVersion": {"kind": "dsse", "version": "0.0.1"},
                                                      "integratedTime": str(it), "canonicalizedBody": cb}], "timestampVerificationData": {}},
            "dsseEnvelope": {"payload": base64.b64encode(payload).decode(), "payloadType": "application/vnd.in-toto+json", "signatures": [{"sig": "MEUC"}]}}


def attest(days, ser=SER, **kw):
    r = rec(days[0], ser)
    b = bundle(days, int(r["read_by"]["run_id"]), int(r["read_by"]["run_attempt"]), r["read_by"]["event"], ser=ser, **kw)
    for d in days:
        open(os.path.join(ser, d + ".json.sigstore.json"), "w").write(json.dumps(b))
    return b


def anchor(day, ser=SER):
    fake_ots(day, ser)
    attest([day], ser)


# T1 first day, normal
STATE.update(check_day="2026-12-21", check_prev_day="2026-12-20")
rc, out = mk("2026-12-21", "2026-12-22T00:30:00Z")
ok("T1 first day is made (exit 0)", rc == 0, out)
r = rec("2026-12-21")
ok("T1 prev_day is the first of the series", r["prev_day"] == {"utc_day": None, "sha256": None, "why": "the first day of the series"}, json.dumps(r["prev_day"]))
ok("T1 every layer read", all(v["read"] for v in r["layers"].values()), json.dumps({k: v["why"] for k, v in r["layers"].items()}))
ok("T1 gateway heads per store", [s["head"] for s in r["layers"]["gateway"]["stores"]] == [h64("hs-seki-demo2026-12-21"), h64("hs-seki-rows2026-12-21")], out)
ok("T1 door check_call is of the day", r["layers"]["door"]["check_call"]["day"] == "2026-12-21")
ok("T1 ledger head and entry_sha256", r["layers"]["ledger"]["n"] == 549 and r["layers"]["ledger"]["entry_sha256"] == h64("entry"))
ok("T1 runner builds", r["layers"]["runner-2"]["build"]["bundle_sha256"] == h64("br2"))
ok("T1 file is canonical plus newline", open(os.path.join(SER, "2026-12-21.json"), "rb").read().endswith(b"}\n"))
ok("T1 read_by names the run, attempt, event, commit and workflow sha", r["read_by"]["run_id"] == "1001" and r["read_by"]["run_attempt"] == "1" and r["read_by"]["event"] == "schedule" and r["read_by"]["workflow_sha"] == WSHA and r["read_by"]["commit"] == CSHA, json.dumps(r["read_by"]))
ok("T1 anchors: prev_day_rekor of the first day is null with its why", r["anchors"]["prev_day_rekor"] == {"utc_day": None, "log_index": None, "integrated_time": None, "why": "the first day of the series"}, json.dumps(r["anchors"]))
ok("T1 anchors: the last day of the manual Rekor heads is 2026-11-21, logIndex 4032852326", r["anchors"]["manual_rekor_last"]["day"] == "2026-11-21" and r["anchors"]["manual_rekor_last"]["rekor_log_index"] == 4032852326 and r["anchors"]["manual_rekor_last"]["integrated_time"] == 1795261087, json.dumps(r["anchors"]))
rc, j, out = ver()
ok("T1 verify without .ots and bundle is not_yet (exit 3)", rc == 3 and j and j["days"][0]["why"] == ["no .ots yet", "no Sigstore bundle (the attestation failed or was not made)"], out)
anchor("2026-12-21")
rc, j, out = ver()
ok("T1 verify with .ots and the run's bundle holds (exit 0)", rc == 0 and j["verdict"] == "holds" and j["days"][0]["rekor"]["log_index"] == 4300001001, out)
rc, j, out = ver(rekor=True)
ok("T1 verify --rekor reads the public entry (fake) and holds", rc == 0 and j["days"][0]["rekor"].get("rekor_read") is True, out)
rc, j, out = ver(loop=False)
ok("T1 verify without --allow-loopback refuses the loopback reads (exit 1)", rc == 1 and "host that is not allowed" in out, out)

# T2 same day twice
before = sha(os.path.join(SER, "2026-12-21.json"))
rc, out = mk("2026-12-21", "2026-12-22T05:00:00Z")
ok("T2 same day twice is refused (exit 4) and the file is unchanged", rc == 4 and sha(os.path.join(SER, "2026-12-21.json")) == before, out)

# T3 gateway down on the next day; door check rolled to _prev; the Rekor entry of the day before is carried
STATE.update(down={"/gw/seki/log"}, check_day="2026-12-23", check_prev_day="2026-12-22")
rc, out = mk("2026-12-22", "2026-12-23T04:00:00Z")
ok("T3 a layer not read and not the last try: exit 7, nothing written, the layer and its why are printed",
   rc == 7 and not os.path.exists(os.path.join(SER, "2026-12-22.json")) and "gateway: not read (GET /seki/log: http 503)" in out, out)
rc, out = mk("2026-12-22", "2026-12-24T00:30:00Z")
ok("T3 the second try, still not the last: exit 7 and nothing written", rc == 7 and not os.path.exists(os.path.join(SER, "2026-12-22.json")), out)
rc, out = mk("2026-12-22", "2026-12-23T04:00:00Z", final=True)
ok("T3 the last try (--final) makes the day with the gateway down (exit 8, the layer named)", rc == 8 and "made on the last try with a layer not read (gateway)" in out, out)
r = rec("2026-12-22")
g = r["layers"]["gateway"]
ok("T3 gateway read false with why http 503", g["read"] is False and g["why"] == "GET /seki/log: http 503" and g["stores"] == [], json.dumps(g))
ok("T3 the 503 was tried twice and both are in reads", sum(1 for x in r["reads"] if x["url"].endswith("/gw/seki/log") and x["http"] == 503) == 2, json.dumps(r["reads"]))
ok("T3 door check_call is taken from check_call_prev of the day", r["layers"]["door"]["check_call"]["day"] == "2026-12-22")
ok("T3 prev_day is the sha256 of 12-21", r["prev_day"] == {"utc_day": "2026-12-21", "sha256": before, "why": None}, json.dumps(r["prev_day"]))
ok("T3 anchors.prev_day_rekor is the Rekor entry of 12-21's bundle (read_at + 60 s)", r["anchors"]["prev_day_rekor"] == {"utc_day": "2026-12-21", "log_index": 4300001001, "integrated_time": 1797899460, "why": None}, json.dumps(r["anchors"]))
anchor("2026-12-22")
rc, j, out = ver()
ok("T3 verify two days holds", rc == 0 and [d["state"] for d in j["days"]] == ["holds", "holds"], out)

# T4 a store with no line that day; the attest of that day fails (no bundle)
STATE.update(down=set(), rows_empty={"hs-seki-rows"}, check_day="2026-12-23", check_prev_day="2026-12-22")
rc, out = mk("2026-12-23", "2026-12-24T00:30:00Z")
r = rec("2026-12-23")
rows = r["layers"]["gateway"]["stores"][1]
ok("T4 store with records 0 is read with head null and its why", rc == 0 and rows["read"] and rows["records"] == 0 and rows["head"] is None and rows["why"] == "no line for this day (records 0, head null)", json.dumps(rows))
ok("T4 gateway layer still read true", r["layers"]["gateway"]["read"] is True)
fake_ots("2026-12-23")

# T5 a missing day (12-24 not made), 12-25 made: gap
STATE.update(rows_empty=set(), check_day="2026-12-26", check_prev_day="2026-12-25")
rc, out = mk("2026-12-25", "2026-12-26T00:31:00Z")
r = rec("2026-12-25")
ok("T5 day after a gap has prev sha256 null and its why", rc == 0 and r["prev_day"] == {"utc_day": "2026-12-24", "sha256": None, "why": "the record of the day before is not in the series"}, json.dumps(r["prev_day"]))
ok("T5 door check_call is the one of the day", r["layers"]["door"]["check_call"] is not None and r["layers"]["door"]["check_call"]["day"] == "2026-12-25")
anchor("2026-12-25")
rc, j, out = ver()
ok("T5 verify: the gap day and the day whose attest failed are not_yet, others hold (exit 3)", rc == 3 and [d["state"] for d in j["days"]] == ["holds", "holds", "not_yet", "not_yet"]
   and "no Sigstore bundle (the attestation failed or was not made)" in j["days"][2]["why"], out)

# T6 door call not of the day; the day before (12-25) has a bundle
STATE.update(check_day="2026-12-28", check_prev_day="2026-12-27")
rc, out = mk("2026-12-26", "2026-12-28T05:00:00Z")
r = rec("2026-12-26")
ok("T6 door calls not of the day are null with calls_why", rc == 0 and r["layers"]["door"]["check_call"] is None and "check_call" in r["layers"]["door"]["calls_why"], json.dumps(r["layers"]["door"]))

# T7 every endpoint down: nothing written
STATE.update(down={"/gw", "/r1", "/r2", "/led", "/raw"})
rc, out = mk("2026-12-27", "2026-12-28T00:30:00Z")
ok("T7 nothing answered: exit 6 and no file", rc == 6 and not os.path.exists(os.path.join(SER, "2026-12-27.json")), out)
STATE.update(down=set())

# T8 day not closed
rc, out = mk("2026-12-28", "2026-12-28T23:59:59Z")
ok("T8 day not closed: exit 2 and no file", rc == 2 and not os.path.exists(os.path.join(SER, "2026-12-28.json")), out)

# T9 before the first day
rc, out = mk("2026-12-20", "2026-12-21T00:30:00Z")
ok("T9 day before the first day: exit 5 and no file", rc == 5 and not os.path.exists(os.path.join(SER, "2026-12-20.json")), out)

# T10 ledger head is not JSON; redirect not followed; the manual Rekor heads are down
STATE.update(head_garbage=True, redirect={"/r1"}, down={"/raw"})
rc, out = mk("2026-12-27", "2026-12-28T00:30:00Z")
ok("T10 two layers not read, not the last try: exit 7 and nothing written", rc == 7 and not os.path.exists(os.path.join(SER, "2026-12-27.json")), out)
rc, out = mk("2026-12-27", "2026-12-28T00:30:00Z", final=True)
r = rec("2026-12-27")
ok("T10 ledger head not JSON: read false", rc == 8 and "(ledger, runner-1)" in out and r["layers"]["ledger"]["read"] is False and "not JSON" in r["layers"]["ledger"]["why"], json.dumps(r["layers"]["ledger"]))
ok("T10 a redirect is not followed (http 302)", r["layers"]["runner-1"]["read"] is False and "302" in r["layers"]["runner-1"]["why"], json.dumps(r["layers"]["runner-1"]))
ok("T10 manual Rekor heads down: null with its why", r["anchors"]["manual_rekor_last"]["day"] is None and r["anchors"]["manual_rekor_last"]["why"] == "GET rekor-heads.jsonl: http 503", json.dumps(r["anchors"]))
ok("T10 the day before (12-26) had no bundle: prev_day_rekor null with its why", r["anchors"]["prev_day_rekor"]["log_index"] is None and "no Sigstore bundle" in r["anchors"]["prev_day_rekor"]["why"], json.dumps(r["anchors"]))
STATE.update(head_garbage=False, redirect=set(), down=set())
anchor("2026-12-26")
anchor("2026-12-27")
rc, j, out = ver()
st = {d["utc_day"]: d for d in j["days"]}
ok("T10 verify: 6 days, the gap day and 12-23 not_yet, the rest hold; 12-27 notes the bundle of 12-26 made after it was read",
   rc == 3 and [d["state"] for d in j["days"]] == ["holds", "holds", "not_yet", "not_yet", "holds", "holds"] and st["2026-12-27"]["notes"], out)

# T11 the upgraded proof is checked too
fake_ots("2026-12-21", suf=".ots.upgraded")
rc, j, out = ver(day="2026-12-21")
ok("T11 an upgraded proof over the record holds", rc == 0, out)
fake_ots("2026-12-21", suf=".ots.upgraded", digest="00" * 32)
rc, j, out = ver(day="2026-12-21")
ok("T11 an upgraded proof over another digest is missing", rc == 1 and "not over the record" in out, out)
fake_ots("2026-12-21", suf=".ots.upgraded")


def copyser(tag):
    ser2 = os.path.join(WORK, "c_%s_%d" % (tag, len(results)))
    shutil.copytree(SER, ser2)
    return ser2


def tamper(day, f):
    ser2 = copyser("tamper")
    p = os.path.join(ser2, day + ".json")
    b = bytearray(open(p, "rb").read())
    f(b)
    open(p, "wb").write(bytes(b))
    return ser2


def flip_hex_in_head(b):
    i = b.index(b'"head":"') + 8
    b[i] = ord("0") if b[i] != ord("0") else ord("1")


# T12 one byte changed
ser2 = tamper("2026-12-21", flip_hex_in_head)
rc, j, out = ver(ser=ser2)
st = {d["utc_day"]: d for d in j["days"]} if j else {}
ok("T12 one hex in a head of 12-21 changed: 12-21 missing by its .ots and its Sigstore statement", rc == 1 and st["2026-12-21"]["state"] == "missing" and any("not over the record" in w for w in st["2026-12-21"]["why"]) and any("does not list 2026-12-21.json" in w for w in st["2026-12-21"]["why"]), out)
ok("T12 and 12-22 is missing (prev_day.sha256 no longer matches)", st["2026-12-22"]["state"] == "missing" and any("prev_day.sha256 is not" in w for w in st["2026-12-22"]["why"]), out)
ser2 = tamper("2026-12-23", lambda b: b.__setitem__(slice(len(b) - 1, len(b)), b" "))
rc, j, out = ver(ser=ser2, day="2026-12-23")
ok("T12 the last newline changed to a space: missing (not canonical)", rc == 1 and "not the canonical form" in out, out)
ser2 = tamper("2026-12-22", lambda b: b.__setitem__(slice(1, 1), b" "))
rc, j, out = ver(ser=ser2, day="2026-12-22")
ok("T12 one space added: missing", rc == 1, out)
ser2 = tamper("2026-12-25", lambda b: b.__setitem__(slice(len(b) - 2, len(b) - 1), b',"x":1}'))
rc, j, out = ver(ser=ser2, day="2026-12-25")
ok("T12 a key added: missing", rc == 1, out)

# T13 a field changed and the bytes made canonical again
ser2 = copyser("forge")
r = rec("2026-12-26", ser2)
r["layers"]["ledger"]["n"] = 550
open(os.path.join(ser2, "2026-12-26.json"), "wb").write((json.dumps(r, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode())
rc, j, out = ver(ser=ser2)
st = {d["utc_day"]: d for d in j["days"]}
ok("T13 a field changed and made canonical again: the day is missing by its .ots and bundle, the next by prev_day", st["2026-12-26"]["state"] == "missing" and st["2026-12-27"]["state"] == "missing", out)

# T14 an .ots that is not a proof
ser2 = copyser("notots")
open(os.path.join(ser2, "2026-12-23.json.ots"), "wb").write(b"hello")
rc, j, out = ver(ser=ser2, day="2026-12-23")
ok("T14 an .ots file that is not a proof: missing", rc == 1 and "not an OpenTimestamps" in out, out)

# T15 prev says first of the series but the day before is here
ser2 = copyser("first_lie")
rc, out = run([MAKE, "--day", "2026-12-28", "--out", ser2, "--first-day", "2026-12-28", "--endpoints", EP, "--now", "2026-12-29T00:30:00Z", "--pause", "0"], env=genv(5000))
rc2, j, out2 = ver(ser=ser2, day="2026-12-28")
ok("T15 a record that calls itself first while the day before is here: missing", rc == 0 and rc2 == 1 and "says first of the series" in out2, out + out2)


# R: the Sigstore bundle is bound to the run that made the record
def rcase(name, day, expect, **kw):
    ser2 = copyser("r")
    r = rec(day, ser2)
    b = bundle([day], kw.pop("run_id", int(r["read_by"]["run_id"])), kw.pop("attempt", int(r["read_by"]["run_attempt"])), kw.pop("event", r["read_by"]["event"]), ser=ser2, **kw)
    open(os.path.join(ser2, day + ".json.sigstore.json"), "w").write(json.dumps(b))
    rc, j, out = ver(ser=ser2, day=day)
    ok(name, rc == 1 and expect in out, out)


rcase("R1 a bundle from another run of the same workflow and commit: refused (certificate: runInvocationURI)", "2026-12-25", "certificate: runInvocationURI", run_id=999)
rcase("R2 a bundle from attempt 2 of the run: refused", "2026-12-25", "runInvocationURI", attempt=2)
rcase("R3 a bundle from another workflow file: refused", "2026-12-25", "certificate: buildConfigURI,buildSignerURI",
      over={"buildSignerURI": "https://github.com/%s/.github/workflows/other.yml@refs/heads/main" % REPO, "buildConfigURI": "https://github.com/%s/.github/workflows/other.yml@refs/heads/main" % REPO})
rcase("R4 a bundle from another commit: refused", "2026-12-25", "certificate: buildConfigDigest,buildSignerDigest,sourceRepositoryDigest",
      over={"buildSignerDigest": "b2" * 20, "buildConfigDigest": "b2" * 20, "sourceRepositoryDigest": "b2" * 20})
rcase("R5 a bundle from a self-hosted runner: refused", "2026-12-25", "certificate: runnerEnvironment", over={"runnerEnvironment": "self-hosted"})
rcase("R6 a bundle made on another event: refused", "2026-12-25", "certificate: buildTrigger", over={"buildTrigger": "push"})
rcase("R7 a bundle from another ref: refused", "2026-12-25", "sourceRepositoryRef", over={"sourceRepositoryRef": "refs/heads/records/tasuki"})


def onechar(subj):
    s = subj[0]["digest"]["sha256"]
    subj[0]["digest"]["sha256"] = ("0" if s[0] != "0" else "1") + s[1:]
    return subj


rcase("R8 the statement's sha256 with one character changed: refused", "2026-12-25", "does not list 2026-12-25.json", subj_over=onechar)
rcase("R9 the statement names another file: refused", "2026-12-25", "does not list 2026-12-25.json", subj_over=lambda s: [dict(s[0], name="2026-12-26.json")])
rcase("R10 the Rekor entry hashes another statement: refused", "2026-12-25", "does not hash this statement", body_hash_over="00" * 32)
rcase("R11 the Rekor entry carries another certificate: refused", "2026-12-25", "carries another certificate", other_cert=True)
rcase("R12 entered in Rekor before the record was read: refused", "2026-12-25", "integrated before the record was read", it=1790000000)

# R13 the public Rekor entry (fake) differs from the bundle's; and Rekor not answering
ser2 = copyser("rk")
b = attest(["2026-12-25"], ser=ser2)
li = int(b["verificationMaterial"]["tlogEntries"][0]["logIndex"])
STATE["rekor_body_override"][li] = {"integratedTime": 1}
rc, j, out = ver(ser=ser2, day="2026-12-25", rekor=True)
ok("R13 the public Rekor entry is not the bundle's: refused", rc == 1 and "the public Rekor entry at logIndex" in out, out)
STATE["rekor_body_override"].clear()
STATE["rekor"].pop(li)
rc, j, out = ver(ser=ser2, day="2026-12-25", rekor=True)
ok("R14 Rekor has no entry at the logIndex: exit 2", rc == 2, out)

# R15 the next record's prev_day_rekor changed and made canonical again
ser2 = copyser("prk")
r = rec("2026-12-22", ser2)
r["anchors"]["prev_day_rekor"]["log_index"] += 1
open(os.path.join(ser2, "2026-12-22.json"), "wb").write((json.dumps(r, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode())
rc, j, out = ver(ser=ser2, day="2026-12-22")
ok("R15 prev_day_rekor that is not the bundle of the day before: missing", rc == 1 and "anchors.prev_day_rekor is not the Rekor entry" in out, out)

# R16 a record made on a push event cannot carry a bundle that verifies
ser2 = os.path.join(WORK, "push_event")
rc, out = mk("2026-12-21", "2026-12-22T00:30:00Z", ser=ser2, event="push")
anchor("2026-12-21", ser=ser2)
rc2, j, out2 = ver(ser=ser2)
ok("R16 a record whose read_by event is push: its bundle is refused", rc == 0 and rc2 == 1 and "read_by does not name a run" in out2, out + out2)

# T16 usage
rc, out = run([MAKE, "--day", "2026-12-32", "--out", SER])
ok("T16 a bad day is a usage error (exit 2)", rc == 2, out)
rc, j, out = ver(ser=os.path.join(WORK, "nothing_here"))
ok("T16 verify of a dir that is not there: exit 2", rc == 2, out)

# T17 the tools use nothing but the standard library
for t in (MAKE, VER):
    src = open(t).read()
    imps = sorted({l.split()[1].split(".")[0] for l in src.splitlines() if l.startswith(("import ", "from "))})
    std = {"argparse", "base64", "datetime", "hashlib", "json", "os", "re", "sys", "time", "urllib"}
    ok("T17 %s imports only %s" % (os.path.basename(t), ",".join(imps)), set(imps) <= std, ",".join(imps))

srv.shutdown()
n_ok = sum(1 for _, c in results if c)
print("RESULT %d ok, %d NG, of %d" % (n_ok, len(results) - n_ok, len(results)))
sys.exit(0 if n_ok == len(results) else 1)
