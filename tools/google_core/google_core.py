#!/usr/bin/env python3
"""The pages Google is shown on shield.the-horizons-innovation.com (2026-12-03).

  google_core.py build [ROOT]      write sitemap-google.xml from core.json
  google_core.py check [ROOT]      fail when a core page is missing, not indexable for Google, has a canonical to
                                   another URL, is left out of Googlebot's crawl by robots.txt, or when
                                   sitemap-google.xml does not list exactly the core pages; report (not fail) the
                                   content pages that Google can still index outside the core (--strict fails on them)
  google_core.py selftest

core.json holds the list. Content pages outside it carry <meta name="googlebot" content="noindex"> (the page gate
allows exactly that from v1.5.0) or are left out of Googlebot's crawl in robots.txt. Other search engines and AI
crawlers are not affected by either. Standard library only; reads files, sends nothing.
"""
import json
import os
import re
import sys
import tempfile
from urllib.parse import quote, unquote

BASE = "https://shield.the-horizons-innovation.com"
HERE = os.path.dirname(os.path.abspath(__file__))
SITEMAP = "sitemap-google.xml"
KEEP_DIRS = ("/yakumo/", "/care/")          # member pages: their own rules and windows
CONTENT_DIRS = ("/qa/", "/aeo/", "/faq/", "/blog/", "/souba/")
NOT_PUBLISHED = ("tools/", "workers/", ".github/", "ops/", "line-broadcast/", "note-post/", "paint-monitor/",
                 "yahoo-monitor/", "data/jccdb-obs-v2/", "node_modules/", "_public/", ".git/")

META_RE = re.compile(r"<meta\s[^>]*>", re.I)
ATTR_RE = re.compile(r"""([a-zA-Z_:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))""")
LINK_RE = re.compile(r"<link\s[^>]*>", re.I)
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)


def load_core(root):
    with open(os.path.join(root, "tools", "google_core", "core.json"), encoding="utf-8") as fh:
        core = json.load(fh).get("core")
    if not isinstance(core, list) or not core:
        raise SystemExit("core.json: core must be a non-empty list")
    bad = [u for u in core if not isinstance(u, str) or not u.startswith("/") or "%" in u or "?" in u or "#" in u]
    if bad:
        raise SystemExit("core.json: paths must start with / and be written undecoded: %r" % bad[:3])
    if len(set(core)) != len(core):
        raise SystemExit("core.json: a path is listed twice")
    return core


def file_of(root, path):
    rel = path[1:]
    if rel == "" or rel.endswith("/"):
        rel += "index.html"
    return os.path.join(root, rel)


def path_of(rel):
    rel = rel.replace(os.sep, "/")
    if rel == "index.html":
        return "/"
    if rel.endswith("/index.html"):
        return "/" + rel[: -len("index.html")]
    return "/" + rel


def enc(path):
    return quote(path, safe="/-._~!$&'()*+,;=:@")


def attrs(tag):
    out = {}
    for m in ATTR_RE.finditer(tag):
        v = m.group(3) if m.group(3) is not None else (m.group(4) if m.group(4) is not None else m.group(5))
        out[m.group(1).lower()] = v
    return out


def head_of(html):
    html = COMMENT_RE.sub(" ", html)
    i = html.lower().find("</head>")
    return html if i < 0 else html[:i]


def robots_state(html):
    """(noindex for every crawler, noindex for Googlebot only, canonical hrefs)"""
    head = head_of(html)
    generic = google = False
    for t in META_RE.findall(head):
        a = attrs(t)
        name = (a.get("name") or "").strip().lower()
        val = (a.get("content") or "").lower()
        if name in ("robots", "googlebot") and re.search(r"noindex|(?<![a-z])none(?![a-z])", val):
            if name == "robots":
                generic = True
            else:
                google = True
    canon = [attrs(t).get("href", "") for t in LINK_RE.findall(head) if "canonical" in (attrs(t).get("rel") or "").lower().split()]
    return generic, google, canon


# robots.txt, the way Google reads it (RFC 9309 and Google's notes): the group that names the agent, else *;
# the longest matching rule wins, and allow wins a tie; * matches any run of characters and $ ends the path.
def robots_groups(text):
    groups, cur, last_was_agent = [], None, False
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        k, v = k.strip().lower(), v.strip()
        if k == "user-agent":
            if not last_was_agent:
                cur = {"agents": [], "rules": []}
                groups.append(cur)
            cur["agents"].append(v.lower())
            last_was_agent = True
        elif k in ("allow", "disallow"):
            last_was_agent = False
            if cur is not None:
                cur["rules"].append((k, v))
        else:
            last_was_agent = False
    return groups


def rules_for(groups, agent):
    agent = agent.lower()
    named = [g for g in groups if agent in g["agents"]]
    if named:
        return [r for g in named for r in g["rules"]]
    return [r for g in groups if "*" in g["agents"] for r in g["rules"]]


def _norm_pattern(p):
    # percent-encode what a URL would carry encoded, keep * and $ and existing escapes
    return re.sub(r"%[0-9a-fA-F]{2}", lambda m: m.group(0).upper(), quote(p, safe="/-._~!$&'()*+,;=:@%"))


def rule_matches(pattern, path):
    if pattern == "":
        return False
    pat = _norm_pattern(pattern)
    anchored = pat.endswith("$")
    if anchored:
        pat = pat[:-1]
    rx = "^" + ".*".join(re.escape(part) for part in pat.split("*")) + ("$" if anchored else "")
    return re.match(rx, path) is not None


def allowed(rules, path):
    """path is the URL path, percent-encoded."""
    best = None
    for kind, pat in rules:
        if rule_matches(pat, path):
            key = (len(_norm_pattern(pat)), kind == "allow")
            if best is None or key > best[0]:
                best = (key, kind)
    return best is None or best[1] == "allow"


def published_pages(root):
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if d not in (".git", "node_modules"))
        for f in sorted(fn):
            if not f.endswith(".html"):
                continue
            rel = os.path.relpath(os.path.join(dp, f), root).replace(os.sep, "/")
            if rel.startswith(NOT_PUBLISHED):
                continue
            yield rel


def sitemap_paths(root, name=SITEMAP):
    p = os.path.join(root, name)
    if not os.path.exists(p):
        return None
    locs = re.findall(r"<loc>([^<]+)</loc>", open(p, encoding="utf-8").read())
    return [unquote(u[len(BASE):]) if u.startswith(BASE) else u for u in locs]


def lastmods(root):
    out = {}
    for name in ("sitemap.xml", "sitemap-archive.xml"):
        p = os.path.join(root, name)
        if not os.path.exists(p):
            continue
        for block in re.findall(r"<url>(.*?)</url>", open(p, encoding="utf-8").read(), re.S):
            loc = re.search(r"<loc>([^<]+)</loc>", block)
            lm = re.search(r"<lastmod>([^<]+)</lastmod>", block)
            if loc and lm and loc.group(1).startswith(BASE):
                out.setdefault(unquote(loc.group(1)[len(BASE):]), lm.group(1).strip())
    return out


DATE_RE = re.compile(r'"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})')


def build(root):
    """lastmod: the newest of the page's JSON-LD dateModified and its lastmod in sitemap.xml / sitemap-archive.xml."""
    core = load_core(root)
    lm = lastmods(root)
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             "<!-- The pages Google is shown (tools/google_core/core.json). Submitted in Search Console only. -->",
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    dated = 0
    for u in core:
        f = file_of(root, u)
        dates = DATE_RE.findall(open(f, encoding="utf-8", errors="replace").read()) if os.path.exists(f) else []
        if u in lm and re.fullmatch(r"\d{4}-\d{2}-\d{2}", lm[u][:10]):
            dates.append(lm[u][:10])
        d = max(dates) if dates else None
        dated += d is not None
        lines.append("  <url><loc>%s%s</loc>%s</url>" % (BASE, enc(u), ("<lastmod>%s</lastmod>" % d) if d else ""))
    lines.append("</urlset>")
    data = "\n".join(lines) + "\n"
    with open(os.path.join(root, SITEMAP), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(data)
    print("wrote %s: %d pages, %d with lastmod" % (SITEMAP, len(core), dated))
    return 0


def check(root, strict=False, out=print):
    core = load_core(root)
    errs = []
    rtxt = os.path.join(root, "robots.txt")
    groups = robots_groups(open(rtxt, encoding="utf-8").read()) if os.path.exists(rtxt) else []
    g_rules = rules_for(groups, "googlebot")
    for u in core:
        f = file_of(root, u)
        if not os.path.exists(f):
            errs.append("core page missing: %s" % u)
            continue
        generic, google, canon = robots_state(open(f, encoding="utf-8", errors="replace").read())
        if generic or google:
            errs.append("core page carries noindex: %s" % u)
        if len(canon) > 1:
            errs.append("core page has %d canonicals: %s" % (len(canon), u))
        elif canon and unquote(canon[0]) != BASE + u:
            errs.append("core page's canonical is another URL: %s -> %s" % (u, canon[0][:80]))
        if not allowed(g_rules, enc(u)):
            errs.append("robots.txt leaves a core page out of Googlebot's crawl: %s" % u)
    sm = sitemap_paths(root)
    if sm is None:
        errs.append("%s is missing (google_core.py build)" % SITEMAP)
    elif sorted(sm) != sorted(core):
        extra, miss = sorted(set(sm) - set(core)), sorted(set(core) - set(sm))
        errs.append("%s does not list exactly the core pages (extra %s, missing %s)" % (SITEMAP, extra[:3], miss[:3]))
    elif len(sm) != len(set(sm)):
        errs.append("%s lists a page twice" % SITEMAP)
    open_pages, hidden, blocked = [], 0, 0
    coreset = set(core)
    for rel in published_pages(root):
        u = path_of(rel)
        if u in coreset or u.startswith(KEEP_DIRS) or re.fullmatch(r"/google[0-9a-f]+\.html", u):
            continue   # the Search Console ownership file is not a page
        generic, google, _ = robots_state(open(os.path.join(root, rel), encoding="utf-8", errors="replace").read())
        if generic:
            continue
        if google:
            hidden += 1
        elif not allowed(g_rules, enc(u)):
            blocked += 1
        else:
            open_pages.append(u)
    content_open = [u for u in open_pages if u.startswith(CONTENT_DIRS)]
    out("core %d; outside it: googlebot noindex %d, out of Googlebot's crawl %d, still open to Google %d (content %d)" % (
        len(core), hidden, blocked, len(open_pages), len(content_open)))
    for u in open_pages[:20]:
        out("  open to Google: %s" % u)
    if strict and open_pages:
        errs.append("%d pages outside the core are still open to Google" % len(open_pages))
    for e in errs:
        out("NG " + e)
    out("GOOGLE_CORE %s" % ("ok" if not errs else "NG"))
    return 0 if not errs else 1


def selftest():
    n = [0, 0]

    def ok(name, cond):
        n[0] += 1
        if cond:
            n[1] += 1
        else:
            print("FAIL", name)

    # robots matching, from Google's documented examples
    g = robots_groups("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /\nDisallow: /blog/\nAllow: /blog/keep.html\n"
                      "Disallow: /*.php$\nDisallow: /fish*\nDisallow: /souba/x-check/\n")
    r = rules_for(g, "Googlebot")
    ok("googlebot group chosen", ("allow", "/") in r and ("disallow", "/") not in r)
    ok("root allowed", allowed(r, "/"))
    ok("dir blocked", not allowed(r, "/blog/a.html"))
    ok("longer allow wins", allowed(r, "/blog/keep.html"))
    ok("$ anchors", not allowed(r, "/a/b.php") and allowed(r, "/a/b.php5"))
    ok("* matches", not allowed(r, "/fish.html") and not allowed(r, "/fishheads/x"))
    ok("prefix is not a sibling", allowed(r, "/souba/x/") and not allowed(r, "/souba/x-check/"))
    ok("other agent gets *", not allowed(rules_for(g, "bingbot"), "/"))
    g2 = robots_groups("User-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /a/\n")
    ok("one group, two agents", not allowed(rules_for(g2, "bingbot"), "/a/x") and not allowed(rules_for(g2, "googlebot"), "/a/x"))
    g3 = robots_groups("User-agent: Googlebot\nDisallow: /aeo/%E5%A4%96.html\nDisallow: /aeo/外2.html\n")
    r3 = rules_for(g3, "googlebot")
    ok("encoded rule matches encoded path", not allowed(r3, enc("/aeo/外.html")))
    ok("raw rule matches encoded path", not allowed(r3, enc("/aeo/外2.html")))
    ok("tie: allow wins", allowed([("disallow", "/p"), ("allow", "/p")], "/p"))
    # page states
    ok("robots noindex", robots_state('<head><meta name="robots" content="noindex"></head>')[0])
    ok("googlebot noindex", robots_state("<head><meta content='noindex' name='googlebot'></head>")[1])
    ok("comment ignored", robots_state('<head><!-- <meta name="robots" content="noindex"> --></head>') == (False, False, []))
    ok("body ignored", robots_state('<head></head><meta name="robots" content="noindex">') == (False, False, []))
    ok("path_of", path_of("index.html") == "/" and path_of("souba/a/index.html") == "/souba/a/" and path_of("aeo/x.html") == "/aeo/x.html")
    # end to end on a made-up site
    with tempfile.TemporaryDirectory() as t:
        def put(rel, s):
            p = os.path.join(t, rel)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "w", encoding="utf-8").write(s)

        def page(u, extra=""):
            return '<html><head><meta name="robots" content="index,follow">%s<link rel="canonical" href="%s%s"></head></html>' % (extra, BASE, u)

        put("tools/google_core/core.json", json.dumps({"core": ["/", "/souba/a/", "/aeo/外.html"]}, ensure_ascii=False))
        put("index.html", page("/"))
        put("souba/a/index.html", page("/souba/a/"))
        put("aeo/外.html", page("/aeo/%E5%A4%96.html"))
        put("souba/b/index.html", page("/souba/b/", '<meta name="googlebot" content="noindex">'))
        put("blog/x.html", page("/blog/x.html"))
        put("faq/open/index.html", page("/faq/open/"))
        put("yakumo/s/index.html", page("/yakumo/s/"))
        put("robots.txt", "User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nAllow: /\nDisallow: /blog/\n")
        build(t)
        lines = []
        ok("clean site passes", check(t, out=lines.append) == 0)
        ok("report counts", any("googlebot noindex 1, out of Googlebot's crawl 1, still open to Google 1 (content 1)" in l for l in lines))
        ok("strict fails on the open page", check(t, strict=True, out=lambda s: None) == 1)
        sm = open(os.path.join(t, SITEMAP), encoding="utf-8").read()
        ok("sitemap encodes", "/aeo/%E5%A4%96.html" in sm and sm.count("<url>") == 3)
        put("robots.txt", "User-agent: Googlebot\nDisallow: /souba/\n")
        ok("core blocked by robots fails", check(t, out=lambda s: None) == 1)
        put("robots.txt", "User-agent: *\nDisallow: /souba/\n\nUser-agent: Googlebot\nAllow: /\n")
        ok("only the Googlebot group counts", check(t, out=lambda s: None) == 0)
        put("souba/a/index.html", page("/souba/a/", '<meta name="googlebot" content="noindex">'))
        ok("core with googlebot noindex fails", check(t, out=lambda s: None) == 1)
        put("souba/a/index.html", page("/souba/b/"))
        ok("core with another canonical fails", check(t, out=lambda s: None) == 1)
        put("souba/a/index.html", page("/souba/a/"))
        open(os.path.join(t, SITEMAP), "a", encoding="utf-8").write("<url><loc>%s/blog/x.html</loc></url>\n" % BASE)
        ok("sitemap with another page fails", check(t, out=lambda s: None) == 1)
        os.remove(os.path.join(t, "souba", "a", "index.html"))
        build(t)
        ok("missing core page fails", check(t, out=lambda s: None) == 1)
    print("selftest: %d / %d" % (n[1], n[0]))
    print("SELFTEST ok" if n[0] == n[1] else "SELFTEST NG")
    return 0 if n[0] == n[1] else 1


def main(argv):
    if not argv or argv[0] not in ("build", "check", "selftest"):
        print(__doc__)
        return 2
    if argv[0] == "selftest":
        return selftest()
    rest = [a for a in argv[1:] if not a.startswith("--")]
    root = os.path.abspath(rest[0] if rest else os.path.join(HERE, "..", ".."))
    if argv[0] == "build":
        return build(root)
    return check(root, strict="--strict" in argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
