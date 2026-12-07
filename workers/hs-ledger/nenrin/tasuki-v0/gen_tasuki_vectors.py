# gen_tasuki_vectors.py (Team, 2026-12-06, TEAM_LINE_790): vectors/tasuki-walk-v1.json, the walk of one paid call in a
# form no language owns. The answers are the frozen real world of tests/fixtures/tasuki_real_20261108.json (36 URLs, as
# the public answered on 2026-11-08); each case is a record sha256, an instant (now), the URLs it answers otherwise
# ("over": a URL to an answer, or null for 404 not_found), and what the walk must give: each link's state and whether it
# follows an earlier link (follows), the causes, the verdict and the exit code. The cases are the whole walks of
# tests/test_tasuki.py (the same changes to the same answers), run here by nenrin_verify.tasuki; each is checked against
# the assertion its test makes before it is written.
#   python3 -I gen_tasuki_vectors.py <sdk-python dir> <out file>
import base64, copy, hashlib, json, os, sys

sdk, out = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.join(sdk, "src"))
from nenrin_verify import tasuki as T          # noqa: E402
from nenrin_verify import furui_day as F       # noqa: E402

FIX = os.path.join(sdk, "tests", "fixtures", "tasuki_real_20261108.json")
REAL = json.load(open(FIX, encoding="utf-8"))
NOW = REAL["captured_at"]
R1107 = "44ee1e0206c2e26ab3d7fb805b5d5bff4d476959e71e1a290079eec955398097"
R1106 = "05190272dead70a220af89a22c828897b386a10f1a7453483a3b2cbef863c5ed"
NF = (404, b'{"error":"not_found"}')


def body(a):
    assert "repo_file" not in a
    return base64.b64decode(a["body_b64"]) if "body_b64" in a else a["body"].encode("utf-8")


def ans(b, status=200):
    try:
        return {"status": status, "body": b.decode("utf-8")}
    except UnicodeDecodeError:
        return {"status": status, "body_b64": base64.b64encode(b).decode()}


def getter(over):
    def get(url):
        if url in over:
            o = over[url]
            return NF if o is None else (o["status"], body(o))
        a = REAL["answers"].get(url)
        return NF if a is None else (a["status"], body(a))
    return get


def aj(url):
    return json.loads(body(REAL["answers"][url]))


def walk(sha, over, now=NOW):
    return T.walk(sha, getter(over), T._when(now))


def L(res, k):
    return [x for x in res["links"] if x["link"] == k][0]


cases = []


def case(name, about, sha, over=None, now=NOW, check=None):
    over = over or {}
    res = walk(sha, over, now)
    if check:
        assert check(res), name
    cases.append({"name": name, "about": about, "record_sha256": sha, "now": now, "over": over,
                  "expect": {"verdict": res["verdict"], "exit": T.EXIT[res["verdict"]], "causes": res["causes"],
                             "links": [[x["link"], x["state"], x["follows"]] for x in res["links"]]}})
    return res


# the frozen walks
r7 = case("frozen-1107", "the heartbeat's report call of 2026-11-07 as the public answered on 2026-11-08", R1107,
          check=lambda r: json.dumps(r, sort_keys=True) == json.dumps(REAL["results"][R1107], sort_keys=True))
r6 = case("frozen-1106", "the heartbeat's report call of 2026-11-06 (rules 0.4 with no content block; its view chunk not written yet)", R1106,
          check=lambda r: json.dumps(r, sort_keys=True) == json.dumps(REAL["results"][R1106], sort_keys=True))
# the day not closed
t = T._when(REAL["results"][R1107]["facts"]["submitted_at"])
case("1107-before-day-close", "the walk at 23:59 UTC of the day of the call: the runner day closes at 00:47 UTC the next day", R1107,
     now=t.replace(hour=23, minute=59).strftime("%Y-%m-%dT%H:%M:%SZ"), check=lambda r: L(r, "adm->check")["state"] == "not_yet")
# another key at the relying party's key_url
ku = REAL["results"][R1107]["facts"]["admission"]["key_url"]
other = base64.b64encode(hashlib.sha256(b"another key").digest()).decode()
case("1107-another-key", "the relying party's key_url serves another key: the admission is refused (bad_signature)", R1107,
     {ku: ans(json.dumps({"public_key_ed25519_b64": other}).encode())},
     check=lambda r: all(L(r, k)["state"] == "missing" for k in ("adm->check", "adm->entry", "adm->exec")))
# the key_url answers 404 with a key in its body (FROM_TEAM_791: the key is read from a 200 only)
case("1107-key-url-404", "the relying party's key_url answers 404 with the key in its body: the key is read only from a 200 answer", R1107,
     {ku: ans(body(REAL["answers"][ku]), 404)}, check=lambda r: L(r, "adm->check")["state"] == "missing")
# the call's row carries scene null (FROM_TEAM_791: a row is the call when scene is absent or falsy)
d7 = L(r7, "adm->exec")["digests"]["run_day"]
ur7 = T.RAW_RUNS + d7 + "/RUN.json"
r = aj(ur7)
for k in r["calls"]:
    if k.get("record_sha256") == R1107:
        k["scene"] = None
case("1107-scene-null", "the call's row in the store's day file carries scene null: a row with scene absent or falsy is the call", R1107,
     {ur7: ans(json.dumps(r).encode())}, check=lambda r: L(r, "adm->exec")["state"] == "holds")
# the ledger's bytes do not hash to the record sha256
u = T.LEDGER + "/admission/" + R1107
a = aj(u)
a["record_canonical"] = a["record_canonical"].replace('"decision":"admit"', '"decision":"admit" ', 1)
case("1107-ledger-bytes-changed", "the ledger serves the admission as bytes that do not hash to the record sha256", R1107,
     {u: ans(json.dumps(a).encode())}, check=lambda r: all(x["state"] == "missing" for x in r["links"]))
# the admission still pending at the ledger
a = aj(u)
a.update(status="pending_anchor", ledger_entry=None)
case("1107-admission-pending", "the ledger says pending_anchor: the admission is not in an anchored batch yet", R1107,
     {u: ans(json.dumps(a).encode())}, check=lambda r: L(r, "adm->entry")["state"] == "not_yet")
for tag, sha, res0 in (("1107", R1107, r7), ("1106", R1106, r6)):
    xs = L(res0, "adm->exec")["digests"]["execution_sha256"]
    ue = T.AGREEMENT + "/execution/" + xs
    case(tag + "-execution-bytes-changed", "the agreement intake serves the execution with one byte more", sha,
         {ue: ans(body(REAL["answers"][ue]) + b" ")}, check=lambda r: L(r, "adm->exec")["state"] == "missing")
    case(tag + "-execution-not-served", "the agreement intake does not serve the execution", sha, {ue: None},
         check=lambda r: L(r, "adm->exec")["state"] == "missing" and all(L(r, k)["follows"] for k in ("exec->result", "exec->entry", "exec->settle", "settle->recompute")))
    d = L(res0, "adm->exec")["digests"]["run_day"]
    ur = T.RAW_RUNS + d + "/RUN.json"
    r = aj(ur)
    for k in r["calls"]:
        if k.get("record_sha256") == sha:
            k["report_sha256"] = "00" * 32
    case(tag + "-nenrin-ref-not-the-report", "the store's day file names another report_sha256 for the call", sha,
         {ur: ans(json.dumps(r).encode())}, check=lambda r: L(r, "exec->result")["state"] == "missing" and L(r, "adm->exec")["state"] == "holds")
# the settlement of 2026-11-06
us = T.RAW_RUNS + "2026-11-06/settlement.json"
case("1106-settlement-changed", "settlement.json is not the bytes SETTLED.json names", R1106, {us: ans(body(REAL["answers"][us]) + b"\n")},
     check=lambda r: L(r, "exec->settle")["state"] == "missing" and L(r, "settle->recompute")["follows"] == "exec->settle")
case("1106-not-settled-yet", "SETTLED.json is not there yet", R1106, {T.RAW_RUNS + "2026-11-06/SETTLED.json": None},
     check=lambda r: L(r, "exec->settle")["state"] == "not_yet")
# the view chunks (FROM_TEAM_791: a chunk is an object whose headers is a list of 1000)
uc = T.RAW_CHUNKS + "974715-975714.json"
hd = [{"height": 974715 + i} for i in range(1000)]
case("1106-last-chunk-a-bare-list", "the last view chunk is a bare list of 1000 headers, not an object with headers: missing", R1106,
     {uc: ans(json.dumps(hd).encode())}, check=lambda r: L(r, "settle->recompute")["state"] == "missing")
case("1106-first-chunk-not-written", "the last view chunk is written and the first is not: not_yet", R1106,
     {uc: ans(json.dumps({"headers": hd}).encode())}, check=lambda r: L(r, "settle->recompute")["state"] == "not_yet")
# the entries' anchors
held = [e for e in (L(r6, "entry->ots")["digests"].get("entries") or []) if e["state"] == "holds"]
n = held[0]["entry"]
ul = T.LEDGER + "/ledger/%d?format=json" % n
e = aj(ul)
e["ots_status"] = "pending"
case("1106-entry-unconfirmed", "a ledger entry found is not confirmed in Bitcoin yet", R1106, {ul: ans(json.dumps(e).encode())},
     check=lambda r: L(r, "entry->ots")["state"] == "not_yet")
uo = T.LEDGER + "/ledger/%d/ots" % n
b = bytearray(body(REAL["answers"][uo]))
b[len(F.OTS_MAGIC) + 2] ^= 1
case("1106-proof-for-other-bytes", "the OpenTimestamps proof commits other bytes (one bit of the stamped digest)", R1106, {uo: ans(bytes(b))},
     check=lambda r: L(r, "entry->ots")["state"] == "missing")

doc = {"schema": "nenrin-tasuki-walk-vectors-v1",
       "about": ("The walk of one paid call (TASUKI.md), in no language's form. answers: URL -> {status, body (UTF-8) or body_b64}. "
                 "Each case answers the URLs of over instead (null: 404 with body {\"error\":\"not_found\"}); a URL in neither is 404 "
                 "with that body. now is the instant of the walk (UTC). expect.links: [link, state, follows] in the order of the "
                 "walk's eleven links. Made by gen_tasuki_vectors.py from tests/fixtures/tasuki_real_20261108.json and the whole "
                 "walks of tests/test_tasuki.py, run by nenrin_verify.tasuki."),
       "links": T.LINKS, "exit": T.EXIT, "answers": REAL["answers"], "cases": cases}
s = json.dumps(doc, ensure_ascii=False, sort_keys=True, indent=1) + "\n"
open(out, "x", encoding="utf-8").write(s)
print("%d cases, %s" % (len(cases), hashlib.sha256(s.encode()).hexdigest()))
