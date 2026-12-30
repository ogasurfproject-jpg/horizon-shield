#!/usr/bin/env python3
"""ここに置いていない原本を取り、SOURCES.csv の SHA-256 と照らす。同じでない物は置かない。
usage: python3 fetch.py FOLDER"""
import csv
import hashlib
import os
import sys
import urllib.request

here, folder = os.path.dirname(os.path.abspath(__file__)), sys.argv[1]
os.makedirs(folder, exist_ok=True)
bad = 0
for r in csv.DictReader(open(os.path.join(here, "SOURCES.csv"), encoding="utf-8")):
    if r["here"]:
        raw = open(os.path.join(here, "source", r["file"]), "rb").read()
    else:
        path = os.path.join(folder, r["file"])
        try:
            raw = open(path, "rb").read() if os.path.exists(path) else urllib.request.urlopen(r["url"], timeout=60).read()
        except OSError as e:
            print("取れない  %s  %s" % (r["file"], e))
            bad += 1
            continue
    same = hashlib.sha256(raw).hexdigest() == r["sha256"]
    print("%s  %s" % ("同じ    " if same else "違う    ", r["file"]))
    bad += not same
    if same and not r["here"]:
        open(os.path.join(folder, r["file"]), "wb").write(raw)
print("%d 個が同じでない" % bad if bad else "全部同じ")
sys.exit(1 if bad else 0)
