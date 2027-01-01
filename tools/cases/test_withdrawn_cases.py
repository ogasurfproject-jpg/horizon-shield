#!/usr/bin/env python3
"""The withdrawn cases stay withdrawn (1 January 2027).

    python3 -I -B tools/cases/test_withdrawn_cases.py [ROOT]

Until that day this site published 20 overcharge diagnoses as real cases. No original document shows that they were real, so
the pages say that they were withdrawn, and nothing else may point to them as real. This test reads every public page and text
file and fails when one of the case ids or phrases in withdrawn.json comes back, when a withdrawn page shows anything but the
notice, or when a site map lists one. Standard library only; reads files, sends nothing."""
import json
import os
import re
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
NOT_PUBLIC = {".git", ".github", "tools", "workers", "ops", "data", "node_modules", "line-broadcast", "note-post", "paint-monitor",
              "yahoo-monitor", "_public"}
MAPS = ("sitemap.xml", "sitemap-google.xml", "sitemap-archive.xml")
NOTICE = re.compile(r"取り下げました|withdrew|withdrawn")
AMOUNT = re.compile(r"[0-9],[0-9]{3}|[0-9]+万円|¥|\$[0-9]|[0-9]%")


def public_files(root):
    for d, ds, fs in os.walk(root):
        rel = os.path.relpath(d, root)
        if rel == ".":
            ds[:] = [x for x in ds if x not in NOT_PUBLIC]
        for f in fs:
            if f.endswith((".html", ".txt", ".md")):
                yield os.path.normpath(os.path.join(rel, f)).replace(os.sep, "/")


def faults(root, w):
    out = []
    cases = ["%s/%s/index.html" % (w["case_dir"], i) for i in w["ids"]]
    down = set(w["pages"]) | set(cases)
    for f in sorted(down):
        p = os.path.join(root, f)
        if not os.path.isfile(p):
            out.append("%s: the notice is gone" % f)
            continue
        s = open(p, encoding="utf-8").read()
        body = s[s.find("<body"):]
        if not NOTICE.search(body):
            out.append("%s: no notice" % f)
        if not re.search(r'<meta name="robots" content="noindex', s):
            out.append("%s: can be indexed" % f)
        if AMOUNT.search(re.sub(r"<script.*?</script>", "", body, flags=re.S)):
            out.append("%s: carries an amount or a rate again" % f)
    may = set(w["may_name_them"])
    for f in public_files(root):
        if f in down or f.startswith(w["case_dir"] + "/") or f in may or f in ("seo_urls_snapshot.txt",):
            continue
        s = open(os.path.join(root, f), encoding="utf-8", errors="replace").read()
        out += ["%s: case id %s" % (f, i) for i in w["ids"] if i in s]
        out += ["%s: %r" % (f, x) for x in w["phrases"] if x in s]
    for m in MAPS:
        p = os.path.join(root, m)
        s = open(p, encoding="utf-8").read() if os.path.isfile(p) else ""
        out += ["%s lists %s" % (m, f) for f in sorted(down) if "/" + re.sub(r"index\.html$", "", f) + "</loc>" in s]
    return out


def selftest(w):
    """Each kind of fault is planted once in a small tree, and has to be found."""
    good = '<html><head><meta name="robots" content="noindex,follow"></head><body>取り下げました</body></html>'
    plants = {
        "a page that shows a case": ("aeo/x.html", "<p>%s</p>" % w["ids"][0]),
        "a page that links to the list": ("souba/y/index.html", '<a href="/jireishuu.html">x</a>'),
        "a withdrawn page with its amounts back": (w["pages"][0], good.replace("取り下げました", "取り下げました 218万円")),
        "a withdrawn page that can be indexed": (w["pages"][1], "<body>withdrawn</body>"),
        "a withdrawn page without its notice": (w["pages"][2], good.replace("取り下げました", "")),
        "a site map that lists one": ("sitemap.xml", "<loc>https://x/jireishuu.html</loc>"),
    }
    missed = []
    for name, plant in [("nothing", None)] + sorted(plants.items()):
        root = tempfile.mkdtemp()
        try:
            files = {f: good for f in w["pages"] + ["%s/%s/index.html" % (w["case_dir"], i) for i in w["ids"]]}
            files["index.html"] = "<html><body>souba</body></html>"
            if plant:
                files[plant[0]] = plant[1]
            for f, s in files.items():
                os.makedirs(os.path.dirname(os.path.join(root, f)) or root, exist_ok=True)
                with open(os.path.join(root, f), "w", encoding="utf-8") as h:
                    h.write(s)
            if bool(faults(root, w)) != bool(plant):
                missed.append(name)
        finally:
            shutil.rmtree(root)
    return missed


def main(argv):
    root = os.path.abspath(argv[1]) if len(argv) > 1 else os.path.dirname(os.path.dirname(HERE))
    with open(os.path.join(HERE, "withdrawn.json"), encoding="utf-8") as h:
        w = json.load(h)
    missed = selftest(w)
    for m in missed:
        print("SELFTEST missed: " + m)
    bad = faults(root, w)
    for b in bad[:60]:
        print("FAIL " + b)
    print("withdrawn cases: %d faults, selftest %s" % (len(bad), "missed %d" % len(missed) if missed else "ok"))
    return 1 if bad or missed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
