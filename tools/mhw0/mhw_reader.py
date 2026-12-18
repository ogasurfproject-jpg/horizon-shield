#!/usr/bin/env python3
"""mhw_reader.py: a second reader of MHW-0, the mutual head witness between two hash-chained logs (draft 0.1), written
from the draft's SPEC.md and peers.json. Standard library only; BIP-340 verification and the NIP-01 event id come from
tools/peer_head/peer_head.py.

  mhw_reader.py check <dir>           the failed check ids for one window, one per line; exit 0 when none. <dir> is the
                                      draft's example directory (peers.json, data/) or a directory holding the same files
  mhw_reader.py batch <in> <out>      the TSUNAGI board's batch (tools/tsunagi/mhw_corpus.py): [{"name", "files"}] in,
                                      {"<name>": {"fails": [ids]}} out

A window is log B's entries as served (jidec_entries_400_505.jsonl), log A's signed events holding B's head
(invinoveritas_holds_of_jidec.jsonl), A's chain rows (invinoveritas_chain_281_561.jsonl), peers.json, and the collision
declarations peers.json names under A.declaration_files (each file one signed event). Files are found by base name.

How this reader reads the draft (0.1 settles what draft 0 left open):
  - B3: B's chain is recomputed forward from the hold with the lowest n (the anchor), which is not itself checked.
  - L2 and M1 are range checks only: L2, n is not below the earliest hold of B; M1, n is not above the latest hold of B.
    Whether B's chain matches the heads A held is B3 alone.
  - C1: each direction, every UTC day from the day of its first hold through the day of its last hold.
  - D: a declaration counts only if its NIP-01 id, BIP-340 signature and key are A's (A_DECLARATION_ID, _SIG, _KEY), its
    record hashes (sorted keys, no spaces, ASCII) to its record_sha256 and to the event's sha256 tag
    (A_DECLARATION_CONTENT), and that hash is A's chained content_hash for the entry the event's entry tag names
    (A_DECLARATION_NOT_IN_CHAIN). A collision is allowed only where a declaration that counts lists it.
History: the draft 0 reading was written from SPEC.md and vectors.json before the author's checker was read. The changes
for draft 0.1 were written from the 0.1 SPEC.md and peers.json; the author's checker had been read by then, to compare
answers, and no code was taken from it. Keys, chain id and schemas are still constants here, the values peers.json gives.
"""
import datetime
import hashlib
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
A_KEY = "6786e18a864893a900bd9858e650f67ccc3513f248fed374b591e2ff6922fbb7"
A_CHAIN = "invinoveritas-verdict-ledger:api.babyblueviper.com/ledger"
A_HEAD_SCHEMA = "invinoveritas.ledger_chain_head.v1"
A_HOLD_SCHEMA = "invinoveritas.witnessed_claim.v1"
B_HEAD_SCHEMA = "jidec-head-v1"
B_HOLD_RECORD = "nenrin-peer-head-batch-v1"
FILES = {"b": "jidec_entries_400_505.jsonl", "a_holds": "invinoveritas_holds_of_jidec.jsonl",
         "a_chain": "invinoveritas_chain_281_561.jsonl", "peers": "peers.json"}


def _peer_head():
    spec = importlib.util.spec_from_file_location("peer_head", os.path.join(HERE, "..", "peer_head", "peer_head.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ph = _peer_head()


def sha(s):
    return hashlib.sha256(s if isinstance(s, bytes) else s.encode("utf-8")).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def day(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).date()


def iso_ts(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def b_entry_sha(e, prev):
    o = {"n": e["n"], "claim_sha256": e["claim_sha256"], "prev_entry_sha256": prev}
    if e.get("schema") is not None:
        o["schema"] = e["schema"]
    if e.get("created_at") is not None:
        o["created_at"] = e["created_at"]
    return sha(canon(o))


def b_marker(n, head):
    return sha(canon({"n": n, "schema": B_HEAD_SCHEMA, "prev_entry_sha256": head, "head": head}))


def signed_by(ev, key):
    try:
        return (ph.nip01_id(ev) == ev["id"] and ev["pubkey"] == key
                and ph.bip340_verify(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"])))
    except (KeyError, TypeError, ValueError):
        return False


def window(texts):
    """{file name: text} -> the window, parsed."""
    rows = lambda k: [json.loads(x) for x in texts.get(FILES[k], "").splitlines() if x.strip()]  # noqa: E731
    b = {}
    for r in rows("b"):
        b[r["n"]] = json.loads(r["served_bytes"])
    peers = json.loads(texts[FILES["peers"]]) if texts.get(FILES["peers"]) else {}
    decls = []
    for f in (peers.get("A") or {}).get("declaration_files", []):
        decls.append(json.loads(texts[os.path.basename(f)]))
    return {"b": b, "a_holds": rows("a_holds"), "a_chain": rows("a_chain"), "declarations": decls}


def declared(decls, a_rows, F):
    """Check D on each declaration; -> the entry numbers declared by the ones that count."""
    out = set()
    for k, ev in enumerate(decls):
        bad = []
        try:
            if ph.nip01_id(ev) != ev["id"]:
                bad.append("A_DECLARATION_ID")
        except (KeyError, TypeError, ValueError):
            bad.append("A_DECLARATION_ID")
        try:
            if not ph.bip340_verify(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"])):
                bad.append("A_DECLARATION_SIG")
        except (KeyError, TypeError, ValueError):
            bad.append("A_DECLARATION_SIG")
        if ev.get("pubkey") != A_KEY:
            bad.append("A_DECLARATION_KEY")
        tags = {t[0]: t[1] for t in ev.get("tags", []) if isinstance(t, list) and len(t) > 1}
        rec, h = None, None
        try:
            c = json.loads(ev["content"])
            rec = c["record"]
            h = sha(canon(rec))
            if h != c.get("record_sha256") or h != tags.get("sha256"):
                bad.append("A_DECLARATION_CONTENT")
        except (KeyError, TypeError, ValueError):
            bad.append("A_DECLARATION_CONTENT")
        try:
            n = int(tags.get("entry"))
        except (TypeError, ValueError):
            n = None
        if h is None or n is None or not any(r["content_hash"] == h for r in a_rows.get(n, [])):
            bad.append("A_DECLARATION_NOT_IN_CHAIN")
        for cid in bad:
            F(cid, "declaration %d" % k)
        if not bad and isinstance(rec, dict):
            out |= {x["entry"] for x in rec.get("collisions", []) if isinstance(x, dict) and isinstance(x.get("entry"), int)}
    return out


def check(d):
    """-> {(check id, where)}"""
    fails = set()
    F = lambda cid, where: fails.add((cid, str(where)))  # noqa: E731
    B, AH, AC = d["b"], d["a_holds"], d["a_chain"]
    # direction B to A: A holds B's head as a signed event
    holds = []
    for i, ev in enumerate(AH):
        if ph.nip01_id(ev) != ev["id"]:
            F("B1_ID", i)
        if not ph.bip340_verify(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"])):
            F("B1_SIG", i)
        if ev["pubkey"] != A_KEY:
            F("B1_KEY", i)
        c = json.loads(ev["content"])
        if c.get("schema") != A_HOLD_SCHEMA or ["schema", A_HOLD_SCHEMA] not in ev["tags"]:
            F("B1_SCHEMA", i)
        body = c["body"]
        if sha(body) != c["body_hash"]:
            F("B2_BODY_HASH", i)
        hb = json.loads(body)
        if (hb.get("schema") != B_HEAD_SCHEMA or hb.get("prev_entry_sha256") != hb.get("head")
                or hb.get("entry_sha256") != b_marker(hb["n"], hb["head"])):
            F("B2_MARKER", i)
        holds.append((i, hb["n"], hb["head"], ev["created_at"]))
    holds.sort(key=lambda h: (h[1], h[3]))
    run, top = {}, None
    if holds:
        n0, prev = holds[0][1], holds[0][2]
        run[n0] = prev
        n = n0 + 1
        while n in B:
            prev = b_entry_sha(B[n], prev)
            run[n] = prev
            n += 1
        for i, n, head, _ in holds[1:]:
            if n not in run:
                F("B3_OUT_OF_RANGE", i)
            elif run[n] != head:
                F("B3_POSITION", i)
        for i, n, head, ts in holds:
            if n in B and B[n].get("created_at") and ts < iso_ts(B[n]["created_at"]):
                F("B4_ORDER", i)
        top = max(n for _, n, _, _ in holds)
    # direction A to B: B holds A's signed head inside its own chained entries
    a_rows = {}
    for r in AC:
        a_rows.setdefault(r["entry"], []).append(r)
    b_days, a_days = set(), {day(h[3]) for h in holds}
    for n in sorted(B):
        e = B[n]
        try:
            rec = json.loads(e["record_canonical"])
        except (KeyError, TypeError, ValueError):
            continue
        if not isinstance(rec, dict) or rec.get("schema") != B_HOLD_RECORD:
            continue
        if sha(e["record_canonical"]) != e["claim_sha256"]:
            F("L1_CLAIM", n)
        if top is None or n < holds[0][1]:
            F("L2_OUT_OF_RANGE", n)
        elif n > top:
            F("M1_NOT_YET_ANCHORED", n)
        b_days.add(day(iso_ts(e["created_at"])))
        for j, h in enumerate(rec["heads"]):
            ev = json.loads(h["event"])
            where = "%d.%d" % (n, j)
            if ph.nip01_id(ev) != ev["id"]:
                F("L3_ID", where)
            if not ph.bip340_verify(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"])):
                F("L3_SIG", where)
            if ev["pubkey"] != A_KEY:
                F("L3_KEY", where)
            if ev["kind"] != 30078 or ["schema", A_HEAD_SCHEMA] not in ev["tags"]:
                F("L3_SCHEMA", where)
            c = json.loads(ev["content"])
            if c.get("chain") != A_CHAIN:
                F("L4_CHAIN", where)
            if sha(c["content_hash"] + "|" + c["prev_head_hash"]) != c["head_hash"]:
                F("L4_RECOMPUTE", where)
            if h["entry"] != c["entry"]:
                F("L4_CLAIMED_ENTRY", where)
            if not any(r["head_hash"] == c["head_hash"] for r in a_rows.get(c["entry"], [])):
                F("L4_NOT_IN_A_CHAIN", where)
            if iso_ts(e["created_at"]) < ev["created_at"]:
                F("L5_ORDER", where)
    # cadence, each direction: every UTC day from its first hold's day through its last hold's day
    if a_days | b_days:
        for name, days in (("B to A", a_days), ("A to B", b_days)):
            if not days:
                F("C1_MISSED_DAY", name)
                continue
            dd = min(days)
            while dd <= max(days):
                if dd not in days:
                    F("C1_MISSED_DAY", "%s %s" % (name, dd))
                dd += datetime.timedelta(days=1)
    # the held log's own continuity; collisions only where a declaration that counts lists them (check D)
    allowed = declared(d.get("declarations", []), a_rows, F)
    if a_rows:
        first = min(a_rows)
        for n, rs in a_rows.items():
            for r in rs:
                if sha(r["content_hash"] + "|" + r["prev_head_hash"]) != r["head_hash"]:
                    F("A_CHAIN_RECOMPUTE", n)
                if n > first and not any(p["head_hash"] == r["prev_head_hash"] for p in a_rows.get(n - 1, [])):
                    F("A_CHAIN_LINK", n)
            if len({r["head_hash"] for r in rs}) > 1 and n not in allowed:
                F("A_UNDECLARED_COLLISION", n)
    return fails


def ids(fails):
    return sorted({c for c, _ in fails})


def main(argv):
    if len(argv) == 2 and argv[0] == "check":
        texts = {}
        for sub in (argv[1], os.path.join(argv[1], "data")):
            if os.path.isdir(sub):
                for f in sorted(os.listdir(sub)):
                    p = os.path.join(sub, f)
                    if os.path.isfile(p) and (f.endswith(".jsonl") or f.endswith(".json")):
                        with open(p, encoding="utf-8") as fh:
                            texts.setdefault(f, fh.read())
        got = check(window(texts))
        for cid, where in sorted(got):
            print(cid + "  " + where)
        print("fails: " + (", ".join(ids(got)) or "none"))
        return 1 if got else 0
    if len(argv) == 3 and argv[0] == "batch":
        with open(argv[1], encoding="utf-8") as f:
            batch = json.load(f)
        out = {}
        for case in batch:
            try:
                out[case["name"]] = {"fails": ids(check(window(case["files"])))}
            except Exception as e:  # a window this reader cannot read is an answer too
                out[case["name"]] = {"error": type(e).__name__ + ": " + str(e)[:160]}
        with open(argv[2], "w", encoding="utf-8") as f:
            json.dump(out, f, sort_keys=True)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
