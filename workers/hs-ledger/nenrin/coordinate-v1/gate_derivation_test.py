#!/usr/bin/env python3
"""
gate_derivation.py against the verdicts the gate really gave, and against planted changes. Offline.

Run: python3 gate_derivation_test.py
"""

import copy
import contextlib
import hashlib
import io
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gate_derivation as gd  # noqa: E402
import instant_coordinate as ic  # noqa: E402

RECORDS = os.path.join(HERE, "..", "evidence-v0", "records")
WINDOWS = os.path.join(HERE, "gate_windows.json")
HEADERS = [os.path.join(HERE, "localheaders_p2p.bin"), os.path.join(HERE, "localheaders_p2p.manifest.json")]
ok_n, ng = 0, []


def t(name, cond, info=""):
    global ok_n
    if cond:
        ok_n += 1
    else:
        ng.append(name)
        print("  NG  %s  %s" % (name, str(info)[:400]))


def run(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        rc = gd.main(list(argv))
    return rc, out.getvalue(), err.getvalue()


# --- every verdict in the mirror ---------------------------------------------------------------------------
windows = gd.read_json(WINDOWS)["windows"]
by = {w["window_id"]: w for w in windows}
rc, out, err = run("--records", RECORDS, "--windows", WINDOWS)
last = out.strip().splitlines()[-1]
print("  " + last)
# New records may be of a window that is not in gate_windows.json yet (rc 2): that is not a false one.
t("every verdict in the mirror recomputes, none is false", rc in (0, 2) and ", false 0," in last, out[-900:] + err)
t("at least the 1,323 of 2026-12-31 were recomputed", int(last.split("recomputed ")[1].split(",")[0]) >= 1323, last)
rc, out, err = run("--records", RECORDS, "--windows", WINDOWS, "--headers", *HEADERS)
line = [x for x in out.splitlines() if x.startswith("chain ")]
t("with the header file: the blocks inside it are in the verified chain", rc in (0, 2) and line and int(line[0].split()[2]) >= 126 and "false 0" in line[0], line)

# --- the windows themselves --------------------------------------------------------------------------------
t("the windows: each salt gives its commitment, no salt and no window twice",
  all(gd.commitment(w["salt"]) == w["commitment"] for w in windows) and len({w["salt"] for w in windows}) == len(windows) == len(by))

# --- planted changes ---------------------------------------------------------------------------------------
chain = gd.load_chain(*HEADERS)
pick = None
for d, _s, fs in sorted(os.walk(RECORDS)):
    for f in sorted(fs):
        if len(f) == 69:
            v = gd.read_json(os.path.join(d, f))
            c = v.get("coordinate_derivation") or {}
            tried = (((v.get("checks") or {}).get("determinism") or {}).get("detail") or {}).get("tried") or []
            if c.get("window_id") == "w2958" and c.get("tool_count", 0) >= 3 and len(tried) >= 1 and pick is None:
                pick = v
assert pick is not None, "no verdict of w2958 with three tools"
base = gd.check(pick, by["w2958"], chain)
t("the verdict the changes are planted in is good, with every check carried", base["ok"] and all(x is True for x in base["checks"].values()), base)


def planted(name, want, f):
    v, w = copy.deepcopy(pick), copy.deepcopy(by["w2958"])
    f(v, w)
    try:
        r = gd.check(v, w, chain)
        got = sorted(k for k, x in r["checks"].items() if x is False)
        t("planted: " + name, got == sorted(want) and r["ok"] is (not want), (got, r["why"]))
    except (gd.Unreadable, gd.CannotTell) as e:
        t("planted: " + name, want == type(e).__name__, (type(e).__name__, str(e)))


C = lambda v: v["coordinate_derivation"]
# the list the gate derives over (and gate_derivation.py reads): callable_tools when the verdict has it, else tools
TOOLS = lambda v: (lambda d: d["callable_tools"] if isinstance(d.get("callable_tools"), list) else d["tools"])(v["checks"]["mcp_endpoint"]["detail"])
planted("another day", ["day"], lambda v, w: C(v).update(day_in_window=(C(v)["day_in_window"] + 1) % 7))
planted("another commitment", ["commitment"], lambda v, w: C(v).update(salt_commitment="0" * 64))


def other_salt(v, w):
    w["salt"] = by["w2959"]["salt"]
    s2 = gd.seed(w["salt"], "w2958", C(v)["beacon"]["block_hash"])
    C(v)["day_in_window"] = (gd.day_in_window(s2, v["endpoint"], "w2958") + 1) % 7
    v["checks"]["determinism"]["detail"]["tried"] = [{"tool": gd.tool_order(s2, v["endpoint"], "w2958", TOOLS(v))[-1]}]


def block_of_their_own(v, w):
    C(v)["beacon"]["block_hash"] = w["beacon"]["block_hash"] = "0" * 63 + "1"
    s2 = gd.seed(w["salt"], "w2958", "0" * 63 + "1")
    C(v)["day_in_window"] = gd.day_in_window(s2, v["endpoint"], "w2958")
    v["checks"]["determinism"]["detail"]["tried"] = [{"tool": gd.tool_order(s2, v["endpoint"], "w2958", TOOLS(v))[0]}]


def other_endpoint(v, w):
    s2 = gd.seed(w["salt"], "w2958", C(v)["beacon"]["block_hash"])
    v["endpoint"] = next(e for e in ("https://other%d.example/mcp" % i for i in range(99)) if gd.day_in_window(s2, e, "w2958") != C(v)["day_in_window"]
                         and gd.tool_order(s2, e, "w2958", TOOLS(v))[0] != v["checks"]["determinism"]["detail"]["tried"][0]["tool"])


planted("another salt on the page", ["commitment", "day", "order"], other_salt)
planted("another endpoint in the same verdict", ["day", "order"], other_endpoint)
planted("the page and the verdict agree on a block of their own: only the headers can tell", ["chain"], block_of_their_own)
planted("the time is moved to the next window", ["window"], lambda v, w: v.update(checked_at="2026-09-17T00:00:00.000Z"))
planted("the block is one the page does not name", ["block"], lambda v, w: w["beacon"].update(block_hash="0" * 64))
planted("the block is older than the salt", ["block"], lambda v, w: C(v).update(salt_created_at="2026-09-11T00:00:00.000Z"))
planted("the block's time is not the chain's", ["chain"], lambda v, w: C(v)["beacon"].update(block_time="2026-09-10T16:59:36.000Z"))
planted("a tool is renamed", ["names_digest", "order"], lambda v, w: TOOLS(v).__setitem__(TOOLS(v).index(v["checks"]["determinism"]["detail"]["tried"][0]["tool"]), "renamed"))
planted("the tools in another order: the same", [], lambda v, w: TOOLS(v).reverse())
planted("tool_count is wrong", ["names_digest"], lambda v, w: C(v).update(tool_count=C(v)["tool_count"] + 1))
planted("a tool listed twice", ["names_digest"], lambda v, w: TOOLS(v).append(TOOLS(v)[0]))
planted("it says it tried another tool first", ["order"], lambda v, w: v["checks"]["determinism"]["detail"]["tried"].insert(0, {"tool": gd.tool_order(gd.seed(w["salt"], "w2958", C(v)["beacon"]["block_hash"]), v["endpoint"], "w2958", TOOLS(v))[-1]}))
planted("0.4.28's field, right", [], lambda v, w: C(v).update(tool_names_sha256=ic.tool_names_sha256(TOOLS(v))))
planted("0.4.28's field, wrong", ["names_digest"], lambda v, w: C(v).update(tool_names_sha256=C(v)["tool_set_sha256"]))
planted("no tools listed: not a false one", [], lambda v, w: v["checks"]["mcp_endpoint"]["detail"].pop("tools"))
planted("the salt is not public yet", "CannotTell", lambda v, w: w.update(salt=None))
planted("made on the legacy rule", "CannotTell", lambda v, w: C(v).update(derived=False))
planted("no derivation at all", "CannotTell", lambda v, w: v.pop("coordinate_derivation"))
planted("another schema", "CannotTell", lambda v, w: C(v).update(schema="nenrin-instant-v2"))
planted("the page of another window", "Unreadable", lambda v, w: w.update(window_id="w2959"))
for name, f in {"a window id with a newline": lambda v, w: (C(v).update(window_id="w2958\n"), w.update(window_id="w2958\n")), "a window id in other digits": lambda v, w: (C(v).update(window_id="w２９５８"), w.update(window_id="w２９５８")),
                "a salt in capitals": lambda v, w: w.update(salt=w["salt"].upper()), "a day that is true": lambda v, w: C(v).update(day_in_window=True), "a height that is text": lambda v, w: C(v)["beacon"].update(height="966383"),
                "a time without Z": lambda v, w: v.update(checked_at="2026-09-13T18:00:00.000"), "the 31st of September": lambda v, w: v.update(checked_at="2026-09-31T18:00:00.000Z"), "a time in other digits": lambda v, w: v.update(checked_at=v["checked_at"].replace("2026", "２０２６")), "no endpoint": lambda v, w: v.pop("endpoint")}.items():
    planted(name, "Unreadable", f)

# --- names JavaScript and Python could read apart ----------------------------------------------------------
s = "11" * 32
odd = ["b", "a b", "\U0001F600", "ｚ", "\ud800x", "é"]
o = gd.tool_order(s, "https://e.example/mcp", "w2958", odd + [""] + [5])
t("odd names: all of them once, in an order that does not hang on the order given", sorted(o, key=repr) == sorted(odd, key=repr) and o == gd.tool_order(s, "https://e.example/mcp", "w2958", list(reversed(odd))))
# pinned with the gate's own toolOrder and dueOffset (nenrin_instant.js, node 22) for the same input
t("pinned from the gate's own code: the order and the day", hashlib.sha256(json.dumps(o).encode()).hexdigest() == "8fde9cae51f1567a4e3e438e6a5692e0c50c17f6cc149e9c8915da3190e3642c" and gd.day_in_window(s, "https://e.example/mcp", "w2958") == 4, (json.dumps(o), hashlib.sha256(json.dumps(o).encode()).hexdigest(), gd.day_in_window(s, "https://e.example/mcp", "w2958")))

# --- the command -------------------------------------------------------------------------------------------
with tempfile.TemporaryDirectory() as d:
    def put(name, text):
        p = os.path.join(d, name)
        with open(p, "wb") as h:
            h.write(text if isinstance(text, bytes) else text.encode("utf-8"))
        return p
    V, W = put("v.json", json.dumps(pick)), put("w.json", json.dumps(by["w2958"]))
    t("one verdict and one window page: 0", run(V, W)[0] == 0)
    bad = copy.deepcopy(pick); C(bad)["day_in_window"] = (C(bad)["day_in_window"] + 1) % 7
    t("a changed one: 1", run(put("bad.json", json.dumps(bad)), W)[0] == 1)
    t("the window is still open: 2", run(V, put("open.json", json.dumps(dict(by["w2958"], salt=None))))[0] == 2)
    text = json.dumps(pick)
    t("a name twice in one object: 3", run(put("two.json", text[:-1] + ', "endpoint": "https://x.example/mcp"}'), W)[0] == 3)
    t("a __proto__ name is a name like any other", run(put("proto.json", text[:-1] + ', "__proto__": {"endpoint": "x"}}'), W)[0] == 0)
    for name, b in (("NaN", b'{"a": NaN}'), ("not JSON", b"{"), ("not UTF-8", b'{"a": "\xff"}'), ("a list", b"[]"), ("too deep", b"[" * 200000)):
        t(name + ": 3, no traceback", run(put("x.json", b), W)[0] == 3)
    t("no such file: 3", run(os.path.join(d, "none.json"), W)[0] == 3)
    t("no arguments, or half of a pair: 3", run()[0] == 3 and run("--records", d)[0] == 3 and run(V, W, "--headers", "x")[0] == 3)
    raw = json.dumps(pick).encode()
    os.mkdir(os.path.join(d, "r"))
    put(os.path.join("r", "0" * 64 + ".json"), raw)
    t("a record under a name that is not its sha256: 1", run("--records", os.path.join(d, "r"), "--windows", WINDOWS)[0] == 1)
    m = json.load(open(HEADERS[1])); hb = bytearray(open(HEADERS[0], "rb").read()); hb[80 * 100 + 40] ^= 1
    m["sha256"] = hashlib.sha256(bytes(hb)).hexdigest()
    t("a header file with one bit turned: refused, 3", run(V, W, "--headers", put("h.bin", bytes(hb)), put("h.json", json.dumps(m)))[0] == 3)

print("%s %d/%d (gate_derivation: a verdict's day and tools recompute from the revealed salt)" % ("PASS" if not ng else "FAIL", ok_n, ok_n + len(ng)))
sys.exit(1 if ng else 0)
