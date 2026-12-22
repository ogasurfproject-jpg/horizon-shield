#!/usr/bin/env python3
"""Offline test: a fake ledger on 127.0.0.1. No network beyond loopback."""
import json, os, subprocess, sys, tempfile, threading, hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
A = "a" * 64; B = "b" * 64; C = "c" * 64
BODIES = {"/witness/pending": {"pending": [{"sha": A}, {"sha": "not-hex"}]},
          "/agreement/pending": {"pending": [{"canonical_sha256": B}, {"canonical_sha256": C}]},
          "/witness/" + A: {"status": "pending", "sha": A, "x": 1},
          "/agreement/" + B: {"record": {"y": 2}}}
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        b = BODIES.get(self.path)
        if b is None: self.send_response(404); self.end_headers(); return
        raw = json.dumps(b).encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(raw)
    def log_message(self, *a): pass
srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_port
here = os.path.dirname(os.path.abspath(__file__)); fails = 0
def ok(n, c, detail=""):
    global fails; print(("PASS  " if c else "FAIL  ") + n + ("" if c or not detail else "  <<< %s" % (detail,))); fails += 0 if c else 1
with tempfile.TemporaryDirectory() as t:
    r = subprocess.run([sys.executable, os.path.join(here, "pending_mirror.py"), "--out", t, "--base", base], capture_output=True, text=True)
    ok("a missing record makes the run exit 1", r.returncode == 1)
    ok("witness snapshot written as served", open(os.path.join(t, "snapshots/witness", A + ".json"), "rb").read() == json.dumps(BODIES["/witness/" + A]).encode())
    ok("agreement snapshot written", os.path.exists(os.path.join(t, "snapshots/agreement", B + ".json")))
    ok("a non sha name is skipped", "not a sha256 name" in r.stdout)
    rows = [json.loads(l) for l in open(os.path.join(t, "log.jsonl"))]
    ok("log has 2 rows with served sha256", len(rows) == 2 and rows[0]["served_bytes_sha256"] == hashlib.sha256(json.dumps(BODIES["/witness/" + A]).encode()).hexdigest())
    del BODIES["/agreement/pending"]["pending"][1]
    r2 = subprocess.run([sys.executable, os.path.join(here, "pending_mirror.py"), "--out", t, "--base", base], capture_output=True, text=True)
    ok("second run: nothing new, exit 0", r2.returncode == 0 and "0 new snapshot" in r2.stdout)
    ok("idempotent log", len(open(os.path.join(t, "log.jsonl")).readlines()) == 2)
    r3 = subprocess.run([sys.executable, os.path.join(here, "pending_mirror.py"), "--out", t, "--base", "http://example.com"], capture_output=True, text=True)
    ok("refuses a non https base", r3.returncode == 2)
    # 2026-12-22: a ledger that does not answer makes the copy exit 1 (the workflow used to lose that in | tee)
    BODIES_DOWN = dict(BODIES); BODIES.clear()
    r4 = subprocess.run([sys.executable, os.path.join(here, "pending_mirror.py"), "--out", t, "--base", base], capture_output=True, text=True)
    ok("a ledger that answers 404 for both lists: exit 1, nothing written", r4.returncode == 1 and r4.stdout.count("could not read") == 2
       and len(open(os.path.join(t, "log.jsonl")).readlines()) == 2)
    BODIES.update(BODIES_DOWN)
    # the count of runs running that could not read (streak), as the workflow chains it through an artifact
    sk = os.path.join(t, "streak")
    def streak(rc, prev=True):
        a = [sys.executable, os.path.join(here, "pending_mirror.py"), "streak", "--out", os.path.join(sk, "next.json"), "--rc", str(rc)]
        if prev: a += ["--prev", os.path.join(sk, "streak.json")]
        r = subprocess.run(a, capture_output=True, text=True)
        if os.path.exists(os.path.join(sk, "next.json")): os.replace(os.path.join(sk, "next.json"), os.path.join(sk, "streak.json"))
        return r.returncode, r.stdout, json.load(open(os.path.join(sk, "streak.json")))
    c, o, st = streak(1, prev=False)
    ok("streak: no earlier count, one failed run: a warning, exit 0, count 1", c == 0 and "::warning::" in o and st["failed_runs"] == 1 and "red at 6" in o, o)
    codes = [streak(1)[0] for _ in range(4)]
    ok("streak: runs 2 to 5 that cannot read stay warnings", codes == [0, 0, 0, 0], codes)
    c, o, st = streak(1)
    ok("streak: the 6th run running is red (exit 1)", c == 1 and "::error::" in o and st["failed_runs"] == 6, o)
    codes = [streak(1)[0] for _ in range(23)]
    ok("streak: runs 7 to 29 are warnings again (no mail every hour)", codes == [0] * 23, codes)
    c, o, st = streak(1)
    ok("streak: run 30 (24 after the first red) is red again", c == 1 and st["failed_runs"] == 30, o)
    c, o, st = streak(2)
    ok("streak: exit 2 (refused base) is red at once and leaves the count", c == 1 and st["failed_runs"] == 30, o)
    c, o, st = streak("")
    ok("streak: a copy that did not run carries the count, exit 0", c == 0 and st["failed_runs"] == 30, o)
    c, o, st = streak(0)
    ok("streak: a run that reads everything resets the count", c == 0 and st["failed_runs"] == 0 and st["since"] is None and "after 30 runs" in o, o)
    with open(os.path.join(sk, "streak.json"), "w") as f: f.write("{not json")
    c, o, st = streak(1)
    ok("streak: an unreadable earlier count starts from 0", c == 0 and st["failed_runs"] == 1 and "starting from 0" in o, o)
print("pending-v0: " + ("ALL PASS" if not fails else "%d FAIL" % fails)); sys.exit(1 if fails else 0)
