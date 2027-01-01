"""count_registry.py against a fake registry on 127.0.0.1, offline (2026-12-22).

A count that reached the end is written to data/ and exits 0. A count cut short (a page that does not answer) is not
written to data/: it goes to SURVEY_INCOMPLETE_OUT and exits 3, so the last complete count stays the current one.
"""
import http.server, json, os, subprocess, sys, tempfile, threading

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = {"fail_page2": False}
META = {"io.modelcontextprotocol.registry/official": {"status": "active", "publishedAt": "2026-12-01T00:00:00Z"}}


# addresses with a made-up key in them, and ones that only look like it
KEYED = ["https://s4.example.com/p/a?token=" + "ab1" * 8, "https://s5.example.com/mcp?x=1&API_KEY=" + "9f" * 10, "https://u:" + "p" * 4 + "@s6.example.com/mcp"]
PLAIN = ["https://s7.example.com/mcp?tools=" + "a1_b2" * 6, "https://s8.example.com/mcp?token=YOUR_TOKEN_1234567890", "https://s9.example.com/mcp?key=short1"]


def server(n):
    u = {2: ["https://s2.example.com/mcp"] + KEYED + PLAIN}.get(n, ["https://s%d.example.com/mcp" % n])
    return {"name": "x.example/s%d" % n, "remotes": [{"type": "streamable-http", "url": x} for x in u]}


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/robots.txt":
            self.send_response(404); self.end_headers(); return
        if "cursor=c2" in self.path:
            if STATE["fail_page2"]:
                self.send_response(503); self.end_headers(); return
            body = {"servers": [{"server": server(3), "_meta": META}], "metadata": {}}
        else:
            body = {"servers": [{"server": server(1), "_meta": META}, {"server": server(2), "_meta": META}], "metadata": {"nextCursor": "c2"}}
        b = json.dumps(body).encode()
        self.send_response(200); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)


def run(base, out, inc):
    env = dict(os.environ, SURVEY_REGISTRY_BASE_TEST=base, SURVEY_OUT=out, SURVEY_INCOMPLETE_OUT=inc)
    r = subprocess.run([sys.executable, "-I", "-B", os.path.join(HERE, "count_registry.py")], env=env, capture_output=True, text=True, timeout=120)
    return r.returncode, r.stdout + r.stderr


def main():
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % s.server_address[1]
    bad = 0

    def check(name, cond, detail=""):
        nonlocal bad
        bad += not cond
        print(("ok   " if cond else "FAIL ") + name + ("" if cond else "  " + detail[-400:]))

    with tempfile.TemporaryDirectory() as t:
        out, inc = os.path.join(t, "data"), os.path.join(t, "inc")
        rc, o = run(base, out, inc)
        files = sorted(os.listdir(out))
        rec = json.load(open(os.path.join(out, [f for f in files if f.startswith("survey0_v4_2")][0]))) if files else {}
        check("a count that reached the end exits 0 and is written to data/", rc == 0 and rec.get("complete") is True and len(files) == 3, o + repr(files))
        want = sorted(["https://s%d.example.com/mcp" % n for n in (1, 2, 3)] + PLAIN)
        lst = [f for f in files if "endpoints_active" in f]
        got = open(os.path.join(out, lst[0]), encoding="utf-8").read().split("\n")[:-1] if lst else []
        check("its endpoint list has the active endpoints, and its number is the list's", got == want and rec.get("https_endpoints_active") == len(want), json.dumps(rec)[:300])
        check("an address that carries a key is left out of the list and of the output, and counted",
              rec.get("endpoints_left_out_a_key_in_the_address") == len(KEYED) and not any(k in o + json.dumps(rec) for k in KEYED), json.dumps(rec)[:300])
        check("nothing goes to the incomplete place", not os.path.exists(inc), repr(os.listdir(inc)) if os.path.exists(inc) else "")
        for f in files:
            os.unlink(os.path.join(out, f))
        STATE["fail_page2"] = True
        rc, o = run(base, out, inc)
        check("a count cut short exits 3", rc == 3, o)
        check("a count cut short writes nothing to data/", os.listdir(out) == [], repr(os.listdir(out)))
        ifs = sorted(os.listdir(inc)) if os.path.exists(inc) else []
        irec = json.load(open(os.path.join(inc, [f for f in ifs if f.startswith("survey0_v4_2")][0]))) if ifs else {}
        check("it is kept apart with complete false and its stop reason", irec.get("complete") is False and "fetch failed on page 2" in (irec.get("stop_reason") or "") and len(ifs) == 3, o + repr(ifs))
    s.shutdown()
    print("\n%s" % ("all passed" if not bad else "%d failed" % bad))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
