#!/usr/bin/env python3
"""season.py: says on every page that names a national energy-saving subsidy which year's programme is over.

    season.py <repo_root> [--write] [--hold pages.txt]     what would change (or change it)
    season.py <repo_root> --check [--hold pages.txt]       exit 1 when a page names a programme and lacks the notice
    season.py selftest

The dates come from data/subsidy-season.json (each with the official page it was read from), never from this file.
For each page that names a programme (KEYS) in its text:
 1. one box (data-gen="subsidy-season-v1") before the first h2 after the price table (no table: before the first h2)
 2. in the FAQ, an answer that names a programme gets one sentence more, in the JSON-LD and in the visible answer alike
A page that only cites a programme in a list of sources is not touched. A second run changes nothing.
--hold: a text file with one path a line; those pages are left alone and named.
"""
import html
import json
import os
import re
import subprocess
import sys

KEYS = re.compile(r"窓リノベ|みらいエコ|給湯省エネ|住宅省エネ20\d\d|子育てエコホーム")
GEN = 'data-gen="subsidy-season-v1"'
LD = re.compile(r'(<script[^>]*type="application/ld\+json"[^>]*>)([\s\S]*?)(</script>)')
ANSWER = re.compile(r'("acceptedAnswer"\s*:\s*\{[^{}]*?"text"\s*:\s*")((?:[^"\\]|\\.)*)(")')
SKIP = ("data/", "tools/", "workers/", "souba-v2/", "note-post/", "yakumo/mirai/")


def jday(s):
    y, m, d = (int(x) for x in s.split("-"))
    return "%d年%d月%d日" % (y, m, d)


def sentence(f):
    c, n = f["closed"], f["next"]
    return ("国の省エネ補助金のうち2026年の事業は、%sで交付申請の受付が終わりました。2027年の事業は予算案の段階で、%s以降に着手し%s以降に完了する工事が対象の予定です。"
            % (jday(c["applications_until"]), jday(n["work_starts_on_or_after"]), jday(n["work_completed_on_or_after"])))


def box(f):
    c, n = f["closed"], f["next"]
    a = lambda s: '<a href="%s" rel="noopener" style="color:#1a2744;">%s</a>' % (html.escape(s["url"], True), html.escape(s["name"]))
    return ('<div %s style="border:1px solid #d8d4c8;border-left:4px solid #1a2744;background:#fff;color:#1f2937;padding:14px 16px;margin:0 0 22px;font-size:14px;line-height:1.9;text-align:left;">'
            '<strong>国の省エネ補助金は、年で入れ替わりました(%s確認)</strong><br>'
            '%sは、%sで交付申請の受付が終わりました。このページで2026年以前の事業について書いた額と条件は、終わった制度のものです。<br>'
            '2027年の事業は、国の予算案に入った段階です。%s以降に着手し、%s以降に完了する工事が対象の予定で、予算が国会で成立することが前提です。この予定では、3月までに終わる工事は対象に入りません。契約と工期を決める前に、国のページで確かめてください。<br>'
            '<span style="font-size:12px;">2027年: %s / 2026年: %s</span></div>\n'
            % (GEN, jday(f["checked_at"]), "、".join(c["programmes"]), jday(c["applications_until"]),
               jday(n["work_starts_on_or_after"]), jday(n["work_completed_on_or_after"]),
               "、".join(a(s) for s in n["sources"]), "、".join(a(s) for s in c["sources"])))


def strip_generated(s):
    return re.sub(r"<div " + re.escape(GEN) + r"[\s\S]*?</div>\n?", "", s)


def visible(s):
    s = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>|<!--[\s\S]*?-->", " ", s)
    s = re.sub(r"<li[^>]*>[^<]*(?:出典|出所)[^<]*</li>", " ", s)
    return html.unescape(re.sub(r"<[^>]+>", "", s))


def names_programme(s):
    """True when the page's own text (not a source line) names a programme"""
    s = strip_generated(s)
    for sen in re.split(r"(?<=[。\n])", visible(s)):
        if KEYS.search(sen) and not re.search(r"出典|公式発表|積算資料", sen):
            return True
    return any(KEYS.search(m.group(2)) for b in LD.findall(s) for m in ANSWER.finditer(b[1]))


def place(s, b):
    """before the first h2 after the first price table; without a table, before the first h2; without an h2, after the h1"""
    k = s.find("<body")
    if k < 0:
        return None
    h2 = re.compile(r"<h2[ >]")
    t = s.find("</table>", k)
    m = (h2.search(s, t) if t >= 0 else None) or h2.search(s, k)
    if m:
        return s[:m.start()] + b + s[m.start():]
    m = re.compile(r"</h1>").search(s, k)
    return None if not m else s[:m.end()] + "\n" + b + s[m.end():]


def faq(s, sen, notes):
    """the sentence at the end of every FAQ answer that names a programme, in the JSON-LD and in its visible twin"""
    twins = []

    def ld(m):
        def ans(a):
            t = json.loads('"' + a.group(2) + '"')
            if not KEYS.search(t) or sen in t:
                return a.group(0)
            twins.append(t)
            head, src, tail = a.group(2).partition(" 出典：")
            return a.group(1) + head + sen + src + tail + a.group(3)
        return m.group(1) + ANSWER.sub(ans, m.group(2)) + m.group(3)
    s = LD.sub(ld, s)
    for t in twins:
        done = False
        for form in (t, html.escape(t, False), re.sub(r"\s*出典：.*$", "", t)):
            for end in ("</p>", "</div>", "</dd>", "</span>", "</li>", "</td>"):
                x = form + end
                if s.count(x) >= 1:
                    s = s.replace(x, form + sen + end)
                    done = True
                    break
            if done:
                break
        if not done:
            notes.append("no visible twin: " + t[:60])
    return s


def one(s, f):
    notes = []
    s0 = strip_generated(s)
    if not names_programme(s0):
        return s, notes
    s1 = faq(s0, sentence(f), notes)
    s2 = place(s1, box(f))
    if s2 is None:
        notes.append("no place for the box")
        return s, notes
    return s2, notes


def pages(root):
    out = subprocess.run(["git", "-C", root, "-c", "core.quotepath=false", "ls-files", "-z", "--", "*.html"], capture_output=True, check=True).stdout
    return [p for p in out.decode("utf-8").split("\0") if p and not p.startswith(SKIP)]


def run(root, write=False, check=False, hold=()):
    f = json.load(open(os.path.join(root, "data/subsidy-season.json"), encoding="utf-8"))
    changed = missing = held = 0
    for p in pages(root):
        fp = os.path.join(root, p)
        s = open(fp, encoding="utf-8", newline="").read()
        if not KEYS.search(s):
            continue
        t, notes = one(s, f)
        if p in hold:
            if t != s:
                held += 1
                print("held     ", p)
            continue
        for n in notes:
            print("note     ", p, n)
        if check:
            if names_programme(s) and GEN not in s:
                missing += 1
                print("NG       ", p, "names a programme and has no notice")
            continue
        if t != s:
            changed += 1
            print("changes  ", p)
            if write:
                with open(fp, "w", encoding="utf-8", newline="") as w:
                    w.write(t)
    print("SUBSIDY_SEASON %s changed %d missing %d held %d" % ("NG" if missing else "ok", changed, missing, held))
    return 1 if missing else 0


def selftest():
    f = {"checked_at": "2027-01-01",
         "closed": {"programmes": ["先進的窓リノベ2026事業"], "applications_until": "2026-12-31", "sources": [{"name": "a", "url": "https://example.jp/a"}]},
         "next": {"work_starts_on_or_after": "2026-12-25", "work_completed_on_or_after": "2027-04-01", "sources": [{"name": "b", "url": "https://example.jp/b?x=1&y=2"}]}}
    ld = '<script type="application/ld+json">{"@type":"Question","name":"q","acceptedAnswer":{"@type":"Answer","text":"%s"}}</script>'
    ans = "先進的窓リノベ2026事業の対象です。"
    page = "<html><head>" + ld % ans + "</head><body><h1>t</h1><p>x</p><h2>y</h2><p class=\"a\">" + ans + "</p></body></html>"
    one1, notes = one(page, f)
    bad = []
    ok = lambda name, c: None if c else bad.append(name)
    ok("box before the first h2", one1.index(GEN) < one1.index("<h2>") and one1.index("<p>x</p>") < one1.index(GEN))
    ok("sentence in both", one1.count(sentence(f)) == 2 and not notes)
    ok("json still parses", json.loads(LD.search(one1).group(2))["acceptedAnswer"]["text"].endswith("予定です。"))
    ok("second run changes nothing", one(one1, f)[0] == one1)
    ok("dates from the data", "2026年12月25日" in one1 and "2027年4月1日" in one1)
    ok("url escaped", "x=1&amp;y=2" in one1)
    none = "<body><h1>t</h1><h2>y</h2><p>屋根の塗装です。</p></body>"
    tab = page.replace("<h2>y</h2>", "<h2>y</h2><table><tr><td>1</td></tr></table><h2>z</h2>")
    ok("the price table stays first", one(tab, f)[0].index("</table>") < one(tab, f)[0].index(GEN) < one(tab, f)[0].index("<h2>z"))
    ok("other pages untouched", one(none, f)[0] == none)
    src = "<body><h1>t</h1><h2>y</h2><ul><li>出典: みらいエコ住宅2026事業 浴室断熱改修</li></ul></body>"
    ok("a source line is not a statement", one(src, f)[0] == src)
    g = dict(f, checked_at="2027-02-03")
    ok("a new date replaces the box", one(one1, g)[0].count(GEN) == 1 and "2027年2月3日" in one(one1, g)[0])
    notwin = page.replace('<p class="a">' + ans + "</p>", "")
    ok("a missing twin is said", one(notwin, f)[1])
    cited = page.replace(ans + '"', ans + ' 出典：DB → https://example.jp"')
    ok("the sentence stands before a source line", (sentence(f) + " 出典：DB") in one(cited, f)[0] and one(cited, f)[0].count(sentence(f)) == 2)
    for b in bad:
        print("NG", b)
    print("SELFTEST ok" if not bad else "SELFTEST NG")
    return 1 if bad else 0


if __name__ == "__main__":
    if sys.argv[1:] == ["selftest"]:
        sys.exit(selftest())
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    a = sys.argv[1:]
    h = set()
    if "--hold" in a:
        h = {x.strip() for x in open(a[a.index("--hold") + 1], encoding="utf-8") if x.strip()}
    sys.exit(run(a[0], "--write" in a, "--check" in a, h))
