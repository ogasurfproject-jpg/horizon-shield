#!/usr/bin/env python3
"""Fetch the Bitcoin block headers of a height range from two public block explorers and print them as a header view.

    python3 fetch_headers.py --from 979198 --to 979227 [--out header_view.json] [--compare header_view.json]

Each 80 byte header is rebuilt from the explorer's fields (version, previous hash, merkle root, time, bits, nonce) and
must hash to the block id the explorer gave. Both explorers (blockstream.info and mempool.space, Esplora APIs) are read
independently, and every header must be byte identical between them. Nothing is sent but block heights.

check.py does not trust this file or the explorers: it checks the links between the headers and the proof of work of
each one itself. This file is how the header view in this directory was made, and how CI compares it with what the
explorers serve today (--compare exits 1 on any difference).

Python 3.8 or later, standard library only. It needs the network, unlike check.py.
"""
import argparse
import hashlib
import json
import struct
import sys
import time
import urllib.request

SOURCES = (("blockstream", "https://blockstream.info/api"), ("mempool", "https://mempool.space/api"))
UA = "horizon-shield-agentproto-4.4-headers/1 (+https://github.com/ogasurfproject-jpg/horizon-shield)"
MAX_SPAN = 2016


def sha256d(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def header_from_fields(b):
    for k in ("version", "timestamp", "bits", "nonce"):
        if isinstance(b.get(k), bool) or not isinstance(b.get(k), int):
            raise ValueError("field %s missing or not an integer" % k)
    for k in ("previousblockhash", "merkle_root", "id"):
        v = b.get(k)
        if not (isinstance(v, str) and len(v) == 64 and all(c in "0123456789abcdef" for c in v)):
            raise ValueError("field %s missing or not 64 lowercase hex" % k)
    return (struct.pack("<i", b["version"]) + bytes.fromhex(b["previousblockhash"])[::-1] +
            bytes.fromhex(b["merkle_root"])[::-1] + struct.pack("<III", b["timestamp"], b["bits"], b["nonce"]))


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8")
        except OSError as e:
            if i == tries - 1:
                raise RuntimeError("%s: %s" % (url, e))
            time.sleep(2 * (i + 1))
    raise RuntimeError("unreachable")


def fetch(base, lo, hi):
    out, h = {}, hi
    while h >= lo:
        page = json.loads(get("%s/blocks/%d" % (base, h)))
        if not isinstance(page, list) or not page:
            raise RuntimeError("%s returned no blocks at %d" % (base, h))
        for b in page:
            bh = b.get("height")
            if isinstance(bh, bool) or not isinstance(bh, int) or bh < lo or bh > hi or bh in out:
                continue
            raw = header_from_fields(b)
            if sha256d(raw)[::-1].hex() != b["id"]:
                raise RuntimeError("%s: the header rebuilt at %d does not hash to the id it gave" % (base, bh))
            out[bh] = raw
        nxt = min(x["height"] for x in page if isinstance(x.get("height"), int)) - 1
        if nxt >= h:
            raise RuntimeError("%s: pagination did not move below %d" % (base, h))
        h = nxt
    missing = [x for x in range(lo, hi + 1) if x not in out]
    if missing:
        raise RuntimeError("%s: missing heights %s" % (base, missing[:5]))
    return out


def view(lo, hi):
    got = {name: fetch(base, lo, hi) for name, base in SOURCES}
    for h in range(lo, hi + 1):
        if len({got[name][h] for name, _ in SOURCES}) != 1:
            raise RuntimeError("the explorers disagree at height %d" % h)
    return {
        "note": "Bitcoin block headers %d to %d, rebuilt from the fields of two block explorers (blockstream.info and "
                "mempool.space), each checked against the block id it gave and identical between the two. check.py "
                "checks the links and the proof of work itself." % (lo, hi),
        "headers": [{"height": h, "hex": got[SOURCES[0][0]][h].hex()} for h in range(lo, hi + 1)],
    }


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--from", dest="lo", type=int, required=True)
    ap.add_argument("--to", dest="hi", type=int, required=True)
    ap.add_argument("--out", help="write the view here (otherwise it is printed)")
    ap.add_argument("--compare", help="a header view file that must hold exactly these headers")
    a = ap.parse_args(argv)
    if a.lo < 0 or a.hi < a.lo or a.hi - a.lo + 1 > MAX_SPAN:
        ap.error("the range must be 1 to %d heights" % MAX_SPAN)
    v = view(a.lo, a.hi)
    text = json.dumps(v, indent=1) + "\n"
    if a.out:
        with open(a.out, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    if a.compare:
        with open(a.compare, encoding="utf-8") as f:
            held = json.load(f)
        if held.get("headers") != v["headers"]:
            print("DIFFERENT: %s does not hold the headers the explorers serve" % a.compare, file=sys.stderr)
            return 1
        print("SAME: %s holds the %d headers both explorers serve" % (a.compare, len(v["headers"])), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
