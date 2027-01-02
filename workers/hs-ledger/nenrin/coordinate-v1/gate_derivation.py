#!/usr/bin/env python3
"""
Recompute, offline, how the deployed gate chose the day and the tools of one verdict.

    python3 gate_derivation.py VERDICT.json WINDOW.json [--headers HEADERS.bin MANIFEST.json]
    python3 gate_derivation.py --records DIR --windows gate_windows.json [--headers ...]

VERDICT.json  a verdict as the gate gave it, for example a file under evidence-v0/records/
WINDOW.json   what GET https://gate.horizonshield.dev/nenrin/window/<window_id> answers once the window has closed
              (the salt is in it from then on). gate_windows.json here holds the closed windows, by window_id.
HEADERS       a header file checked by localheaders.py. With it, the Bitcoin block is looked up in a chain whose
              proof of work was verified on this machine. Without it, the block is taken as the verdict names it.

No network. Python's standard library only.

instant_coordinate.py beside this file is the reference written before the gate had the rule. It describes the same
idea (a salt committed to first, a block, an HMAC), not the same bytes: it derives a minute of a day and joins with NUL.
The gate derives one day of a seven day window and an order of the tools, and joins with one space. This file is the
gate's form (workers/hs-verify-gate/src/nenrin_instant.js), written from its text, so a verdict can be recomputed
without running any of the gate's code.

What is recomputed:
    commitment    sha256("nenrin-instant-salt-v1:" + salt) is the salt_commitment in the verdict
    window        checked_at lies inside window_id (seven days, opening Thursday 00:00 UTC)
    block         the block named in the verdict is the one the window page names, and its time is not before the salt's
    chain         (with --headers) the hash and the time of that height, in the verified chain
    day           HMAC(seed, "nenrin-instant-v1 day <endpoint> <window_id>"), first 32 bits, mod 7
    names_digest  tool_set_sha256, tool_names_sha256 (0.4.28 on) and tool_count, from the tools the verdict derived over
    order         the tools it tried are the first ones of the derived order
Each is true, false, or null (the verdict does not carry what is needed: no tools were listed, none was tried).
measured_on_derived_day is information, not a check: the gate measures its paid and own rows daily, and on request.

Exit: 0 nothing is false, 1 something is false, 2 it cannot be told (the salt is not public yet, or the verdict was
made without a derivation), 3 the input cannot be read.
"""

import hashlib
import hmac
import json
import os
import re
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import instant_coordinate as ic  # noqa: E402

SCHEMA = "nenrin-instant-v1"
WINDOW_DAYS = 7
HEX64 = re.compile(r"[0-9a-f]{64}\Z")
WID = re.compile(r"w(0|[1-9][0-9]{0,8})\Z")
CHECKS = ("commitment", "window", "block", "chain", "day", "names_digest", "order")


class Unreadable(Exception):
    pass


class CannotTell(Exception):
    pass


def _no_twice(pairs):
    d = {}
    for k, v in pairs:
        if k in d:
            raise Unreadable("the name %s stands twice in one object" % json.dumps(k))
        d[k] = v
    return d


def _no_constant(name):
    raise Unreadable("%s is not JSON" % name)


def read_json(path):
    try:
        with open(path, "rb") as f:
            return json.loads(f.read().decode("utf-8"), object_pairs_hook=_no_twice, parse_constant=_no_constant)
    except Unreadable as e:
        raise Unreadable("%s: %s" % (path, e))
    except (OSError, ValueError, RecursionError) as e:
        raise Unreadable("%s: %s" % (path, type(e).__name__))


def _utf8(s):
    """The bytes a JavaScript TextEncoder gives: a lone surrogate becomes U+FFFD."""
    return s.encode("utf-16-be", "surrogatepass").decode("utf-16-be", "replace").encode("utf-8")


def _hmac(key_hex, *parts):
    return hmac.new(bytes.fromhex(key_hex), _utf8(" ".join(parts)), hashlib.sha256).hexdigest()


def _time(s):
    """An RFC 3339 instant in UTC, as the gate writes it, in milliseconds."""
    m = re.match(r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{3}))?Z\Z", s if isinstance(s, str) else "", re.ASCII)
    if not m:
        return None
    try:
        t = datetime.strptime(m.group(1), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return int(t.timestamp()) * 1000 + int(m.group(2) or 0)


def commitment(salt):
    return hashlib.sha256(("nenrin-instant-salt-v1:" + salt).encode("ascii")).hexdigest()


def seed(salt, window_id, block_hash):
    return _hmac(salt, SCHEMA, "seed", window_id, block_hash)


def day_in_window(seed_hex, endpoint, window_id):
    return int(_hmac(seed_hex, SCHEMA, "day", endpoint, window_id)[:8], 16) % WINDOW_DAYS


def tool_order(seed_hex, endpoint, window_id, names):
    names = [n for n in names if isinstance(n, str) and n]
    names.sort(key=lambda n: n.encode("utf-16-be", "surrogatepass"))
    return sorted(names, key=lambda n: _hmac(seed_hex, SCHEMA, "tool", endpoint, window_id, n))


def _dict(v):
    return v if isinstance(v, dict) else {}


def check(verdict, window, chain=None):
    """chain: {height: {"hash", "time"}} from a verified header file, or None. Returns the result as a dict."""
    if not isinstance(verdict, dict) or not isinstance(verdict.get("endpoint"), str) or not verdict["endpoint"]:
        raise Unreadable("not a verdict (no endpoint)")
    c = verdict.get("coordinate_derivation")
    if not isinstance(c, dict):
        raise CannotTell("the verdict carries no coordinate_derivation")
    if c.get("derived") is not True:
        raise CannotTell("the verdict was made without a derivation, and says so")
    if c.get("schema") != SCHEMA:
        raise CannotTell("another schema: %s" % json.dumps(c.get("schema")))
    wid, b = c.get("window_id"), _dict(c.get("beacon"))
    if not isinstance(wid, str) or not WID.match(wid):
        raise Unreadable("window_id is not w and a number")
    if not isinstance(b.get("block_hash"), str) or not HEX64.match(b["block_hash"]) or type(b.get("height")) is not int:
        raise Unreadable("the verdict names no block")
    if type(c.get("day_in_window")) is not int:
        raise Unreadable("day_in_window is not a whole number")
    if not isinstance(window, dict) or window.get("window_id") != wid:
        raise Unreadable("the window page is not that of %s" % wid)
    salt = window.get("salt")
    if salt is None:
        raise CannotTell("the salt of %s is not public yet (the window has to close first)" % wid)
    if not isinstance(salt, str) or not HEX64.match(salt):
        raise Unreadable("the salt is not 64 hex characters")

    out, why = dict.fromkeys(CHECKS), []

    def put(name, ok, reason):
        out[name] = bool(ok)
        if not ok:
            why.append(reason)

    put("commitment", commitment(salt) == c.get("salt_commitment"), "the revealed salt does not give the salt_commitment in the verdict")

    at, made, btime = _time(verdict.get("checked_at")), _time(c.get("salt_created_at")), _time(b.get("block_time"))
    if at is None or made is None or btime is None:
        raise Unreadable("checked_at, salt_created_at or block_time is not a UTC time")
    day_no = at // 86400000
    put("window", "w%d" % (day_no // WINDOW_DAYS) == wid, "checked_at is not inside %s" % wid)

    wb = _dict(window.get("beacon"))
    same = wb.get("height") == b["height"] and wb.get("block_hash") == b["block_hash"]
    put("block", same and btime >= made, "the window page names another block" if not same else "the block is older than the salt")
    if chain is not None:
        h = chain.get(b["height"])
        if h is None:
            why.append("note: height %d is outside the header file" % b["height"])
        else:
            put("chain", h["hash"] == b["block_hash"] and h["time"] * 1000 == btime, "the verified chain has another block (or another time) at height %d" % b["height"])

    s = seed(salt, wid, b["block_hash"])
    day = day_in_window(s, verdict["endpoint"], wid)
    put("day", day == c["day_in_window"], "the derived day is %d, the verdict says %d" % (day, c["day_in_window"]))

    checks = _dict(verdict.get("checks"))
    detail = _dict(_dict(checks.get("mcp_endpoint")).get("detail"))
    # The gate derives over detail.callable_tools (names that are not empty after trim, with an inputSchema object,
    # the first 50 in tools/list order); detail.tools is only the first 50 names as listed. Verdicts that carry no
    # callable_tools are read from detail.tools, as before.
    tools = detail.get("callable_tools") if isinstance(detail.get("callable_tools"), list) else detail.get("tools")
    if isinstance(tools, list):
        names = [n for n in tools if isinstance(n, str) and n]
        try:
            good = ic.tool_set_sha256_gate(tools) == c.get("tool_set_sha256") and len(names) == c.get("tool_count")
            if "tool_names_sha256" in c:
                good = good and ic.tool_names_sha256(tools) == c["tool_names_sha256"]
            put("names_digest", good, "the digests of the tool names (or tool_count) do not come from the tools listed")
        except ValueError:
            put("names_digest", False, "a tool name is listed twice")
        tried = _dict(_dict(checks.get("determinism")).get("detail")).get("tried")
        if isinstance(tried, list) and tried:
            got = [_dict(t).get("tool") for t in tried]
            put("order", got == tool_order(s, verdict["endpoint"], wid, names)[:len(got)], "the tools it tried are not the first ones of the derived order")

    return {"endpoint": verdict["endpoint"], "checked_at": verdict["checked_at"], "window_id": wid, "checks": out,
            "derived_day": day, "measured_on_derived_day": day_no % WINDOW_DAYS == day, "why": why,
            "ok": not any(v is False for v in out.values())}


def load_chain(bin_path, manifest_path):
    import localheaders as lh
    try:
        with open(manifest_path, encoding="utf-8") as f:
            m = json.load(f)
        src, rep = lh.load_source(bin_path, manifest_path, lh.MAINNET, now=m.get("synced_at"))
    except (OSError, ValueError, KeyError) as e:
        raise Unreadable("header file: %s" % type(e).__name__)
    if src is None:
        raise Unreadable("header file refused: %s" % rep.get("refused"))
    return {h["height"]: {"hash": h["hash"], "time": h["time"]} for h in rep["headers"]}


def main(argv):
    a, chain, records, windows = list(argv), None, None, None

    def take(flag, n):
        if flag not in a:
            return None
        i = a.index(flag)
        v = a[i + 1:i + 1 + n]
        if len(v) != n:
            raise Unreadable("%s takes %d value(s)" % (flag, n))
        del a[i:i + 1 + n]
        return v

    try:
        h = take("--headers", 2)
        r, w = take("--records", 1), take("--windows", 1)
        if (r is None) != (w is None) or len(a) != (2 if r is None else 0):
            print(__doc__.strip(), file=sys.stderr)
            return 3
        if h:
            chain = load_chain(*h)
        if r is None:
            try:
                res = check(read_json(a[0]), read_json(a[1]), chain)
            except CannotTell as e:
                print("cannot tell: %s" % e)
                return 2
            print(json.dumps(res, indent=1, ensure_ascii=True))
            return 0 if res["ok"] else 1
        records, windows = r[0], read_json(w[0])
        by = {x.get("window_id"): x for x in _dict(windows).get("windows", []) if isinstance(x, dict)}
        # A record is a file named by its own sha256. Anything else in the directory (a manifest) is not one.
        files = sorted(os.path.join(d, f) for d, _s, fs in os.walk(records) for f in fs if re.match(r"[0-9a-f]{64}\.json\Z", f))
        if not files:
            raise Unreadable("no record (<sha256>.json) under %s" % records)
        n = {k: [0, 0, 0] for k in CHECKS}
        bad = skipped = on_day = done = 0
        for f in files:
            v = read_json(f)
            with open(f, "rb") as h:
                named = hashlib.sha256(h.read()).hexdigest() == os.path.basename(f)[:64]
            wid = _dict(_dict(v).get("coordinate_derivation")).get("window_id")
            try:
                if wid not in by and isinstance(wid, str):
                    raise CannotTell("%s is not in the windows file" % wid)
                res = check(v, by.get(wid), chain)
            except CannotTell as e:
                skipped += 1
                print("cannot tell  %s: %s" % (os.path.relpath(f, records), e))
                continue
            if not named:
                res["ok"] = False
                res["why"].append("the file is not the one its name says (sha256)")
            done += 1
            on_day += res["measured_on_derived_day"]
            for k, x in res["checks"].items():
                n[k][0 if x else 2 if x is None else 1] += 1
            if not res["ok"]:
                bad += 1
                print("FALSE  %s: %s" % (os.path.relpath(f, records), "; ".join(res["why"])))
        for k in CHECKS:
            print("%-13s true %5d   false %d   not carried %d" % (k, n[k][0], n[k][1], n[k][2]))
        print("verdicts %d, recomputed %d, false %d, cannot tell %d; measured on their derived day %d (the others are daily rows or were asked for)"
              % (len(files), done, bad, skipped, on_day))
        return 1 if bad else 2 if skipped else 0
    except Unreadable as e:
        print("cannot read: %s" % e, file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
