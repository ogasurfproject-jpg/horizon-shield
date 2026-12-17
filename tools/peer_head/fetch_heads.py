#!/usr/bin/env python3
"""fetch_heads.py: each pinned peer's newest signed head, taken from its relays, for the daily record (2026-12-02).

The daily job (.github/workflows/peer-head-anchor.yml) runs this, appends what it writes to the NENRIN ledger, and keeps
a copy in ops/peer_heads/. For each peer in peers.json it asks every pinned relay for the peer's events of the pinned
kind and author. It keeps a frame only when the event object can be cut out of it byte for byte (["EVENT","<sub>",
then the object, then "]"), checks each event with peer_head.check_event, and counts a head only when at least two
relays served it with the same bytes.

It writes the POST /ledger/append body (--out) when there is something to record:
  - the peer's highest entry, when it is above the highest entry recorded for that peer (ops/peer_heads/index.json);
  - every signed head that contradicts another one: two heads of the same peer for the same entry with different
    head_hash, both seen today or one seen today against one recorded before. Then it exits 3 after writing, so the
    run is red and somebody looks.
With the peer's chain rule pinned, the newest head carries extends (the content hashes of every entry since the last
recorded head, which fold to it) when the relays hold every head in between; a newest head whose chain does not run
through the last recorded head is a contradiction too (a fork).
When a peer's head has not moved since the last one recorded, the job holds that same signed head again, once a
UTC day (2026-12-17): the same event bytes, taken from two relays or more today, with today's taken_at and served_by.
So a day the peer's head stood still is a row in the ledger, and a day nobody looked is not. The record stays
nenrin-peer-head-batch-v1: such a head has the same event_id as one an earlier entry holds, and that is how a reader
tells it apart. ops/peer_heads/index.json keeps the first entry that held each head, and held_on: {date: entry}.
Exit 0 with no file when there is nothing to record (the peer's head already held today). Exit 1 when a pinned peer could not be read from two relays.

  fetch_heads.py take --out body.json [--index ops/peer_heads/index.json] [--date YYYY-MM-DD]
  fetch_heads.py note --body body.json --n <ledger entry> [--index ops/peer_heads/index.json]
  fetch_heads.py --selftest

Needs websockets (pinned in the workflow) for take; note and the self test need nothing outside the standard library.
"""

import argparse
import asyncio
import datetime
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
INDEX = os.path.join(HERE, "..", "..", "ops", "peer_heads", "index.json")
SUB = "peer-head"
MIN_RELAYS = 2
PAGE = 500  # events asked for in one REQ; relays may answer fewer
MAX_PAGES = 12
LOOKBACK = 7 * 86400  # how far back the first take for a peer reaches, in seconds
MARGIN = 3600


def _load_peer_head():
    spec = importlib.util.spec_from_file_location("peer_head", os.path.join(HERE, "peer_head.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ph = _load_peer_head()


def cut_event(frame):
    """The event object's bytes as the relay sent them; None if the frame is not exactly ["EVENT","peer-head",{...}]."""
    prefix = '["EVENT","' + SUB + '",'
    if not (frame.startswith(prefix) and frame.endswith("]")):
        return None
    raw = frame[len(prefix):-1]
    return raw.encode("utf-8") if raw.startswith("{") and raw.endswith("}") else None


async def query(url, flt, timeout=20):
    import websockets  # only take needs it
    frames = []
    async with websockets.connect(url, open_timeout=timeout, close_timeout=5, max_size=1 << 22) as ws:
        await ws.send(json.dumps(["REQ", SUB, flt], separators=(",", ":")))
        while True:
            m = await asyncio.wait_for(ws.recv(), timeout)
            if not isinstance(m, str):
                continue
            if m.startswith('["EOSE"') or m.startswith('["CLOSED"'):
                break
            frames.append(m)
        await ws.send(json.dumps(["CLOSE", SUB], separators=(",", ":")))
    return frames


async def query_pages(url, flt, since, ask=None):
    """Every event the relay holds for flt from since to now, newest first, one page (REQ) at a time: each next page
    asks until the oldest created_at seen so far, and the paging stops when a page brings nothing new or reaches
    since. A peer that posts many other events between two heads would otherwise push the older heads out of one
    page. ask is query, or a stand-in in the self test."""
    ask = ask or query
    frames, seen, until = [], set(), None
    for _ in range(MAX_PAGES):
        f = dict(flt, since=since, limit=PAGE)
        if until is not None:
            f["until"] = until
        new, oldest = 0, None
        for m in await ask(url, f):
            try:
                ev = json.loads(m)[2]
                eid, ca = ev["id"], ev["created_at"]
            except Exception:
                continue
            if eid in seen:
                continue
            seen.add(eid)
            frames.append(m)
            new += 1
            if isinstance(ca, int) and (oldest is None or ca < oldest):
                oldest = ca
        if new == 0 or oldest is None or oldest <= since:
            break
        until = oldest
    return frames


async def take_frames(relays, flt, since, ask=None):
    async def one(u):
        try:
            return u, await query_pages(u, flt, since, ask), None
        except Exception as e:  # a relay that does not answer is counted, not fatal
            return u, [], type(e).__name__ + ": " + str(e)[:120]
    return await asyncio.gather(*(one(u) for u in relays))


def heads_from_frames(peer, pin, per_relay):
    """per_relay: [(relay, [frames], error or None)] -> (heads served identically by MIN_RELAYS or more, notes, and
    every head that checks, from any relay, by entry and head_hash: the links between recorded heads)."""
    seen = {}  # (event_id, bytes) -> set of relays
    signed = {}  # entry -> {head_hash: what check_event returned}
    notes = []
    for url, frames, err in per_relay:
        if err:
            notes.append(url + ": " + err)
        for f in frames:
            raw = cut_event(f)
            if raw is None:
                continue
            try:
                got = ph.check_event(raw, pin["signer"], pin["head_schema"], pin.get("chain_rule"))
            except ph.CheckError:
                continue  # not a head of this peer (other schemas, other keys): not ours to judge here
            if pin.get("chain") and got["chain"] != pin["chain"]:
                continue
            seen.setdefault((got["event_id"], raw), set()).add(url)
            signed.setdefault(got["entry"], {})[got["head_hash"]] = got
    heads = []
    for (eid, raw), urls in seen.items():
        if len(urls) >= MIN_RELAYS:
            heads.append((raw, sorted(urls)))
    return heads, notes, signed


def link(top, last_entry, last_hash, signed):
    """Walk back from the newest head to the last one recorded, each step to the head whose head_hash is the step's
    prev_head_hash. -> ("linked", extends) | ("gap", entry missing) | ("fork", head_hash the walk reached instead)."""
    cs = []
    want = top["head_hash"]
    for e in range(top["entry"], last_entry, -1):
        got = signed.get(e, {}).get(want)
        if got is None or "content_hash" not in got:
            return "gap", e
        cs.insert(0, got["content_hash"])
        want = got["prev_head_hash"]
    if want != last_hash:
        return "fork", want
    return "linked", {"entry": last_entry, "head_hash": last_hash, "content_hashes": cs}


def select(peer, pin, heads, recorded, taken_at, known_ids=frozenset(), signed=None):
    """heads: [(raw, relays)] -> (head dicts to record, new contradictions, what linking the newest head found).
    recorded: {entry: head_hash} from the index; known_ids: event ids the ledger holds already (recorded heads and
    recorded contradictions), never again. With the peer's chain rule pinned and signed (from heads_from_frames), the
    newest head carries extends when every head between it and the last one recorded is on the relays, and a newest
    head whose chain does not run through the last one recorded is a contradiction (a fork)."""
    by_raw = {raw: relays for raw, relays in heads}
    made = [ph.make_head(peer, pin, raw, relays, taken_at) for raw, relays in heads]
    by_entry = {}
    for h in made:
        by_entry.setdefault(h["entry"], {})[h["head_hash"]] = h
    contradictions = []
    keep = {}
    for entry, hs in by_entry.items():
        before = recorded.get(str(entry))
        if len(hs) > 1 or (before is not None and any(hh != before for hh in hs)):
            new = [h for hh, h in hs.items() if hh != before and h["event_id"] not in known_ids]
            if new:
                contradictions.append(entry)
                for h in new:
                    keep[h["event_id"]] = h
    last = max((int(k) for k in recorded), default=-1)
    linked = None
    if made:
        top = max(made, key=lambda h: (h["entry"], h["event_created_at"]))
        if top["entry"] > last and top["event_id"] not in known_ids:
            if pin.get("chain_rule") and signed is not None and last >= 0:
                linked = link(top, last, recorded[str(last)], signed)
                if linked[0] == "linked":
                    raw = top["event"].encode("utf-8")
                    top = ph.make_head(peer, pin, raw, by_raw[raw], taken_at, linked[1])
                elif linked[0] == "fork":
                    contradictions.append(last)
            keep[top["event_id"]] = top
    out = sorted(keep.values(), key=lambda h: (h["entry"], h["event_id"]))
    return out, sorted(set(contradictions)), linked


def unchanged(peer, pin, heads, peer_index, date, taken_at):
    """The newest recorded head again, when the relays still serve that same event and nothing has been held for this
    peer today. None otherwise."""
    if date in peer_index.get("held_on", {}):
        return None
    rows = peer_index.get("heads", {})
    if not rows:
        return None
    last = max(rows, key=int)
    for raw, relays in heads:
        h = ph.make_head(peer, pin, raw, relays, taken_at)
        if str(h["entry"]) == last and h["event_id"] == rows[last]["event_id"] and h["head_hash"] == rows[last]["head_hash"]:
            return h
    return None


def known_event_ids(peer_index):
    ids = {row["event_id"] for row in peer_index.get("heads", {}).values()}
    for rows in peer_index.get("contradicted", {}).values():
        ids.update(row["event_id"] for row in rows)
    return frozenset(ids)


def load_index(path):
    if not os.path.exists(path):
        return {"peers": {}}
    with open(path, "rb") as f:
        return ph.strict_loads(f.read().decode("utf-8"))


def write_json(path, obj):
    data = json.dumps(obj, ensure_ascii=True, indent=1, sort_keys=True) + "\n"
    with open(path, "w", encoding="ascii", newline="\n") as f:
        f.write(data)
    return hashlib.sha256(data.encode("ascii")).hexdigest()


def cmd_take(a, frames_for=None):
    peers = ph.load_peers()
    index = load_index(a.index)
    now = datetime.datetime.now(datetime.timezone.utc)
    taken_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    date = a.date or now.strftime("%Y-%m-%d")
    all_heads, all_contra, unread = [], [], []
    for peer in sorted(peers):
        pin = peers[peer]
        mine = index.get("peers", {}).get(peer, {})
        flt = {"kinds": [pin.get("kind", 30078)], "authors": [pin["signer"]]}
        since = max((row.get("event_created_at", 0) for row in mine.get("heads", {}).values()), default=0)
        since = since - MARGIN if since else int(now.timestamp()) - LOOKBACK
        per_relay = frames_for(peer, pin, flt) if frames_for else asyncio.run(take_frames(pin["relays"], flt, since))
        answered = sum(1 for _, frames, err in per_relay if not err)
        heads, notes, signed = heads_from_frames(peer, pin, per_relay)
        for n in notes:
            print("  " + peer + " " + n)
        if answered < MIN_RELAYS:
            unread.append(peer)
            print(peer + ": only " + str(answered) + " relays answered")
            continue
        recorded = {k: v["head_hash"] for k, v in mine.get("heads", {}).items()}
        chosen, contra, linked = select(peer, pin, heads, recorded, taken_at, known_event_ids(mine), signed)
        same = None
        if not chosen and not contra:
            same = unchanged(peer, pin, heads, mine, date, taken_at)
            if same is not None:
                chosen = [same]
        what = ", ".join(str(h["entry"]) for h in chosen) or "nothing new"
        if same is not None:
            what = str(same["entry"]) + " again (unchanged since it was recorded at ledger entry "
            what += str(mine["heads"][str(same["entry"])]["n"]) + ")"
        elif not chosen and date in mine.get("held_on", {}):
            what = "nothing new (already held today)"
        print(peer + ": " + str(len(heads)) + " heads served alike by " + str(MIN_RELAYS) + " or more relays; "
              + "recording " + what)
        if linked is not None:
            how, x = linked
            if how == "linked":
                print("  the newest head extends entry " + str(x["entry"]) + " by " + str(len(x["content_hashes"]))
                      + " content hashes, folded by the peer's chain rule (kept as extends)")
            elif how == "gap":
                print("  not linked to the last recorded head: no head for entry " + str(x) + " on the relays")
            else:
                print("CONTRADICTION: " + peer + "'s newest head does not run through the head recorded at entry "
                      + max(recorded, key=int) + "; walking back reaches " + x[:16] + " there")
        for e in contra:
            if linked is None or linked[0] != "fork" or e != int(max(recorded, key=int)):
                print("CONTRADICTION: " + peer + " signed more than one head for entry " + str(e))
        all_heads += chosen
        all_contra += [(peer, e) for e in contra]
    if all_heads:
        body = ph.append_body(ph.make_record(date, all_heads))
        ph.check_record(body["record_canonical"], body["claim_sha256"], peers)
        sha = write_json(a.out, body)
        print("wrote " + a.out + " sha256 " + sha + " claim_sha256 " + body["claim_sha256"])
    if all_contra:
        return 3
    if unread:
        return 1
    return 0


def cmd_note(a):
    with open(a.body, "rb") as f:
        body = ph.strict_loads(f.read().decode("utf-8"))
    heads = ph.check_record(body["record_canonical"], body["claim_sha256"], ph.load_peers())
    date = json.loads(body["record_canonical"])["date"]
    index = load_index(a.index)
    for h in heads:
        peer = index.setdefault("peers", {}).setdefault(h["peer"], {})
        peer.setdefault("held_on", {})[date] = a.n
        slot = peer.setdefault("heads", {})
        key = str(h["entry"])
        row = {"head_hash": h["head_hash"], "event_id": h["event_id"], "event_created_at": h["event_created_at"],
               "n": a.n}
        if key in slot and slot[key]["head_hash"] != h["head_hash"]:
            peer.setdefault("contradicted", {}).setdefault(key, []).append(row)  # the first one recorded stays
            continue
        if key in slot:
            continue  # the same head held again on a quiet day: the first entry that held it stays
        slot[key] = row
    os.makedirs(os.path.dirname(os.path.abspath(a.index)), exist_ok=True)
    write_json(a.index, index)
    print("noted " + str(len(heads)) + " heads at ledger entry " + str(a.n) + " in " + a.index)
    return 0


# ---------------------------------------------------------------- self test (no network: frames are made here)
def selftest():
    fails, count = [], [0]

    def ok(name, cond):
        count[0] += 1
        if not cond:
            fails.append(name)

    try:
        _selftest_body(ok)
    except Exception as e:  # a check that should have passed raised instead
        fails.append("stopped on " + type(e).__name__ + ": " + str(e)[:160])
    n = count[0]
    if fails:
        for f in fails:
            print("FAIL " + f)
        print(str(len(fails)) + " of " + str(n) + " checks failed")
        return 1
    print("selftest: " + str(n) + " checks, ALL PASS")
    return 0


def _selftest_body(ok):
    import tempfile
    peers = ph.load_peers()
    pin = dict(peers["invinoveritas"])
    with open(os.path.join(HERE, "fixtures", "invinoveritas_281.json"), "rb") as f:
        fx = ph.strict_loads(f.read().decode("utf-8"))
    ev281 = fx["event"]
    frame = '["EVENT","' + SUB + '",' + ev281 + "]"
    other = '["EVENT","' + SUB + '",' + ev281.replace(":30078,", ":30078 ,") + "]"  # not the bytes, same event
    spaced = '[ "EVENT","' + SUB + '",' + ev281 + "]"
    ok("cut_event takes the object as sent", cut_event(frame) == ev281.encode("utf-8"))
    ok("cut_event refuses a frame it cannot cut exactly", cut_event(spaced) is None)
    ok("cut_event refuses another subscription's frame", cut_event(frame.replace(SUB, SUB[:-1] + "X", 1)) is None)
    R = ["wss://a.example", "wss://b.example", "wss://c.example"]

    two = [(R[0], [frame], None), (R[1], [frame], None), (R[2], [], "TimeoutError: x")]
    heads, notes, signed = heads_from_frames("invinoveritas", pin, two)
    ok("two relays alike make a head", len(heads) == 1 and heads[0][1] == R[:2])
    ok("a relay that did not answer is noted", len(notes) == 1)
    one = [(R[0], [frame], None), (R[1], [other], None)]
    ok("one relay alone does not", heads_from_frames("invinoveritas", pin, one)[0] == [])

    chosen, contra, _ = select("invinoveritas", pin, heads, {}, "2026-12-02T00:00:00Z")
    ok("new peer: the head is recorded", [h["entry"] for h in chosen] == [281] and contra == [])
    chosen, contra, _ = select("invinoveritas", pin, heads, {"281": fx_head_hash(ev281)}, "2026-12-02T00:00:00Z")
    ok("already recorded: nothing new", chosen == [] and contra == [])
    chosen, contra, _ = select("invinoveritas", pin, heads, {"281": "0" * 64}, "2026-12-02T00:00:00Z")
    ok("recorded before with another head_hash: a contradiction, recorded", [h["entry"] for h in chosen] == [281]
       and contra == [281])
    chosen, contra, _ = select("invinoveritas", pin, heads, {"290": "1" * 64}, "2026-12-02T00:00:00Z")
    ok("older than the newest recorded: nothing new", chosen == [] and contra == [])

    # linking the newest head to the last one recorded, on a chain made here with a test key
    rule = ph.chain_rule(pin["chain_rule"])
    tpin = {"signer": ph._test_key(3), "head_schema": pin["head_schema"], "chain_rule": pin["chain_rule"],
            "chain": "test"}
    cs = {e: hashlib.sha256(("c" + str(e)).encode()).hexdigest() for e in (11, 12, 13, 14)}
    hh = {10: "9" * 64}
    for e in (11, 12, 13, 14):
        hh[e] = rule(cs[e], hh[e - 1])

    def tframe(e, content_hash=None):
        c = {"chain": "test", "content_hash": content_hash or cs[e], "entry": e, "head_hash": hh[e],
             "prev_head_hash": hh[e - 1], "schema": pin["head_schema"]}
        if content_hash:
            c["head_hash"] = rule(content_hash, hh[e - 1])
        ev = ph._test_event(c, [["schema", pin["head_schema"]]], created_at=1795943967 + e)
        return '["EVENT","' + SUB + '",' + ev.decode("utf-8") + "]"

    full = [(R[0], [tframe(e) for e in (11, 12, 13, 14)], None), (R[1], [tframe(14)], None)]
    th, _, ts = heads_from_frames("testpeer", tpin, full)
    ok("only the head two relays served alike is kept", len(th) == 1)
    chosen, contra, linked = select("testpeer", tpin, th, {"10": hh[10]}, "2026-12-02T00:00:00Z", frozenset(), ts)
    ok("14 extends the recorded 10 by four content hashes", linked[0] == "linked" and contra == []
       and chosen[0]["extends"]["content_hashes"] == [cs[e] for e in (11, 12, 13, 14)])
    ok("the record with extends checks", len(ph.check_record(ph.append_body(ph.make_record("2026-12-02", chosen))[
        "record_canonical"], None, {"testpeer": tpin})) == 1)
    gap = [(R[0], [tframe(e) for e in (11, 13, 14)], None), (R[1], [tframe(14)], None)]
    th2, _, ts2 = heads_from_frames("testpeer", tpin, gap)
    chosen, contra, linked = select("testpeer", tpin, th2, {"10": hh[10]}, "2026-12-02T00:00:00Z", frozenset(), ts2)
    ok("a head missing on the relays: recorded, without extends", linked == ("gap", 12) and contra == []
       and "extends" not in chosen[0])
    chosen, contra, linked = select("testpeer", tpin, th, {"10": "8" * 64}, "2026-12-02T00:00:00Z", frozenset(), ts)
    ok("a newest head whose chain does not run through the recorded 10 is a contradiction", linked[0] == "fork"
       and contra == [10] and [h["entry"] for h in chosen] == [14])
    # paging back through a relay that answers a few events at a time
    evs = [{"id": "%064x" % i, "created_at": 100 + i} for i in range(10)]

    def small_relay(cap, honours_until=True):
        async def ask(url, f):
            got = [e for e in evs if e["created_at"] >= f["since"]
                   and (not honours_until or "until" not in f or e["created_at"] <= f["until"])]
            got.sort(key=lambda e: -e["created_at"])
            return ['["EVENT","' + SUB + '",' + json.dumps(e) + "]" for e in got[:cap]]
        return ask

    def paged(cap, since, honours_until=True):
        fr = asyncio.run(query_pages("wss://x.example", {"kinds": [30078]}, since, small_relay(cap, honours_until)))
        return sorted(json.loads(m)[2]["created_at"] for m in fr)

    ok("paging collects every event from since to now, three at a time", paged(3, 100) == list(range(100, 110)))
    ok("paging stops at since", paged(3, 105) == list(range(105, 110)))
    ok("a relay that ignores until gives one page, and the paging stops", paged(3, 100, False) == [107, 108, 109])
    swapped = [(R[0], [tframe(11), tframe(12, cs[11]), tframe(13), tframe(14)], None), (R[1], [tframe(14)], None)]
    th3, _, ts3 = heads_from_frames("testpeer", tpin, swapped)
    chosen, contra, linked = select("testpeer", tpin, th3, {"10": hh[10]}, "2026-12-02T00:00:00Z", frozenset(), ts3)
    ok("a step whose head_hash is not the next one's prev is not a link", linked == ("gap", 12))

    def frames_for(peer, p, flt):
        ok("the filter asks for the pinned kind and author",
           flt["kinds"] == [30078] and flt["authors"] == [p["signer"]])
        return two

    with tempfile.TemporaryDirectory() as d:
        a = argparse.Namespace(out=os.path.join(d, "body.json"), index=os.path.join(d, "index.json"), date="2026-12-02")
        ok("take writes the body", cmd_take(a, frames_for) == 0 and os.path.exists(a.out))
        with open(a.out, "rb") as f:
            body = json.loads(f.read().decode("ascii"))
        ok("the body checks", len(ph.check_record(body["record_canonical"], body["claim_sha256"], peers)) == 1)
        ok("note keeps the entry", cmd_note(argparse.Namespace(body=a.out, n=423, index=a.index)) == 0)
        with open(a.index, "rb") as f:
            idx = json.loads(f.read().decode("ascii"))
        ok("index holds 281 at 423", idx["peers"]["invinoveritas"]["heads"]["281"]["n"] == 423)
        os.remove(a.out)
        ok("a second take the same day finds nothing new", cmd_take(a, frames_for) == 0 and not os.path.exists(a.out))
        idx["peers"]["invinoveritas"]["heads"]["281"].update(head_hash="0" * 64, event_id="e" * 64)
        write_json(a.index, idx)
        ok("a contradiction makes the run red (3) and writes the body", cmd_take(a, frames_for) == 3
           and os.path.exists(a.out))
        ok("note keeps the contradicting head beside the first", cmd_note(argparse.Namespace(
            body=a.out, n=424, index=a.index)) == 0)
        with open(a.index, "rb") as f:
            idx = json.loads(f.read().decode("ascii"))
        mine = idx["peers"]["invinoveritas"]
        ok("the first head recorded stays", mine["heads"]["281"]["head_hash"] == "0" * 64)
        ok("the second is kept as contradicted", mine["contradicted"]["281"][0]["n"] == 424)
        os.remove(a.out)
        ok("a contradiction already in the ledger is not appended again", cmd_take(a, frames_for) == 0
           and not os.path.exists(a.out))
        ok("too few relays answering is red (1)", cmd_take(a, lambda *x: [(R[0], [frame], None),
                                                                           (R[1], [], "OSError: x")]) == 1)

    # a quiet day (2026-12-17): the head has not moved, so the same signed head is held again, once a UTC day
    with tempfile.TemporaryDirectory() as d:
        out, index = os.path.join(d, "body.json"), os.path.join(d, "index.json")
        day = lambda date: argparse.Namespace(out=out, index=index, date=date)
        cmd_take(day("2026-12-02"), frames_for)
        cmd_note(argparse.Namespace(body=out, n=423, index=index))
        os.remove(out)
        ok("the day it was recorded, nothing more", cmd_take(day("2026-12-02"), frames_for) == 0
           and not os.path.exists(out))
        ok("a quiet day holds the recorded head again", cmd_take(day("2026-12-03"), frames_for) == 0
           and os.path.exists(out))
        with open(out, "rb") as f:
            body = json.loads(f.read().decode("ascii"))
        held = ph.check_record(body["record_canonical"], body["claim_sha256"], peers)
        ok("it is a plain nenrin-peer-head-batch-v1 record with the same signed event, taken today", len(held) == 1
           and held[0]["event"] == ev281 and held[0]["event_id"] == json.loads(ev281)["id"] and "extends" not in held[0]
           and json.loads(body["record_canonical"])["date"] == "2026-12-03")
        ok("note keeps it", cmd_note(argparse.Namespace(body=out, n=430, index=index)) == 0)
        with open(index, "rb") as f:
            mine = json.loads(f.read().decode("ascii"))["peers"]["invinoveritas"]
        ok("the first entry that held it stays, held_on names both days", mine["heads"]["281"]["n"] == 423
           and mine["held_on"] == {"2026-12-02": 423, "2026-12-03": 430} and "contradicted" not in mine)
        os.remove(out)
        ok("a second take on the quiet day finds nothing", cmd_take(day("2026-12-03"), frames_for) == 0
           and not os.path.exists(out))
        ok("a quiet day the relays cannot be read holds nothing and is red (1)", cmd_take(day("2026-12-04"), lambda *x: [
            (R[0], [frame], None), (R[1], [], "OSError: x")]) == 1 and not os.path.exists(out))
    rows = {"heads": {"14": {"event_id": "e" * 64, "head_hash": hh[14], "n": 9}}}
    ok("not the same event as the one recorded: not held as unchanged", unchanged("testpeer", tpin, th, rows,
       "2026-12-03", "2026-12-03T00:00:00Z") is None)
    rows["heads"]["14"]["event_id"] = json.loads(th[0][0])["id"]
    ok("the same event: held as unchanged", unchanged("testpeer", tpin, th, rows, "2026-12-03",
       "2026-12-03T00:00:00Z")["event_id"] == rows["heads"]["14"]["event_id"])
    rows["held_on"] = {"2026-12-03": 10}
    ok("already held today: not again", unchanged("testpeer", tpin, th, rows, "2026-12-03", "x") is None)
    rows["heads"]["15"] = {"event_id": "f" * 64, "head_hash": "1" * 64, "n": 11}
    del rows["held_on"]
    ok("only the newest recorded head is held again", unchanged("testpeer", tpin, th, rows, "2026-12-03", "x") is None)


def fx_head_hash(raw):
    return json.loads(json.loads(raw)["content"])["head_hash"]


def main(argv):
    ap = argparse.ArgumentParser(description="Each pinned peer's newest signed head, from its relays.")
    ap.add_argument("--selftest", action="store_true")
    sub = ap.add_subparsers(dest="cmd")
    t = sub.add_parser("take")
    t.add_argument("--out", required=True)
    t.add_argument("--index", default=INDEX)
    t.add_argument("--date")
    n = sub.add_parser("note")
    n.add_argument("--body", required=True)
    n.add_argument("--n", type=int, required=True)
    n.add_argument("--index", default=INDEX)
    a = ap.parse_args(argv)
    try:
        if a.selftest:
            return selftest()
        if a.cmd == "take":
            return cmd_take(a)
        if a.cmd == "note":
            return cmd_note(a)
    except ph.CheckError as e:
        print("NOT OK: " + str(e))
        return 1
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
