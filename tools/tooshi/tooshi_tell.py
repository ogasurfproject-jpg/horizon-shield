"""tooshi_tell.py: tell a red TOOSHI day, once. Run by .github/workflows/tooshi-daily.yml after tooshi_daily.py.

    python3 -I -B tools/tooshi/tooshi_tell.py issue --result tooshi_result.json --body tooshi_body.md --out tooshi_issue.txt
        GITHUB_TOKEN and GITHUB_REPOSITORY from the job. A red day opens one issue (label tooshi, title "TOOSHI red <day>",
        the same shape as bot-watch): when the day has an issue already (label tooshi, or tooshi-red from before
        2026-11-06), a later run of the same day that is red in a check not named in it yet adds a comment, otherwise
        nothing. The issue and every comment end with a marker that names the red checks. Writes "<action> #<number>"
        (opened, commented or already_told with the issue's number; not_red alone) to --out and prints
        "TOOSHI_ISSUE <action> #<number> <title>".
    python3 -I -B tools/tooshi/tooshi_tell.py mail --result tooshi_result.json --issue-action "opened #285" [--state-out F]
        RESEND_API_KEY from the job (the repository secret; absent, it says so and sends nothing). One mail per red day:
        only the run that opened the day's issue sends it. From contact@the-horizons-innovation.com to the owner, subject
        "TOOSHI red <day>", one line per red check: its id and the first line of its reason, cut at 160 characters. No
        key, no message body and nothing about a person is in it (13 writes only a worker, a time and a place).
        Prints "TOOSHI_MAIL sent", "TOOSHI_MAIL not_sent: <why>" or "TOOSHI_MAIL failed: <why>".
        2026-12-22: a mail that did not go out (Resend refused or did not answer, or the run that opened the day's issue
        has no RESEND_API_KEY) used to end in exit 1 under continue-on-error, so the run stayed green and the day's mail
        was lost in silence. Now it is written on the day's issue as one comment (with GITHUB_TOKEN and
        GITHUB_REPOSITORY from the job, the same issue the issue command opened) ending in the marker
        <!-- tooshi-mail: not_delivered <day> -->. Exit 0 with a ::warning:: the first time. Exit 1 when the red day
        before it (the latest earlier day with an issue) has that marker too, that is MAIL_RED_AFTER (2) red days in a
        row whose mail did not go out; exit 1 also when the comment cannot be written (then nothing tells it).
        2026-12-23: the mail route was never made (RESEND_API_KEY has not been set since 2026-11-06), and the rule above
        failed the run on every second red day for a route that does not exist, so a "Run failed" mail came every day.
        It also lost a race: the comment looked the day's issue up again by its title in the issue list, a few seconds
        after the issue step opened it, and the list did not have it yet (run 51243619132). Now:
          - the issue's number comes from --issue-action ("opened #285", written by the issue command); the list is read
            only when the number is missing, again up to 3 times a few seconds apart;
          - no RESEND_API_KEY: the mail route is not configured, not broken. The day's issue, opened by this run, is the
            day's notice. Nothing is written on the issue, exit 0 with a ::warning::, and the state not_configured goes to
            --state-out, from where the workflow writes "mail: not configured" in the run summary and in the day file
            (tooshi_publish.py write --mail, so tooshi/latest.json has it too);
          - RESEND_API_KEY is set and the mail did not go out: as on 2026-12-22 (state not_delivered); a red day before it
            counts only when its own mail did not go out with the key set (a comment that names the missing key, written
            2026-12-22 and 2026-12-23, does not count);
          - the issue cannot be told (no number and not in the list, no token, a comment refused): exit 1 at once
            (state not_told), on the first day.
        --state-out gets one line: "<state> #<number>" with state sent, not_configured, not_delivered or not_told, or an
        empty line when this run does not send the day's mail (another run of the day opened the issue).    python3 -I -B tools/tooshi/tooshi_tell.py --selftest
Standard library only; the self test opens no socket.
"""
import json, os, re, sys, time, urllib.error, urllib.request

LABEL = "tooshi"
OLD_LABEL = "tooshi-red"
API = "https://api.github.com"
RESEND = "https://api.resend.com/emails"
MAIL_FROM = "TOOSHI <contact@the-horizons-innovation.com>"
MAIL_TO = "thehorizon.nnovation@icloud.com"
MARK = re.compile(r"<!-- tooshi-evidence: ([^>]*) -->")
UA = "tooshi-tell/0.1"
NO_KEY = "RESEND_API_KEY is not set for this workflow"
MAIL_MARK = re.compile(r"<!-- tooshi-mail: not_delivered ")
MAIL_RED_AFTER = 2
ACTION = re.compile(r"^(opened|commented|already_told|not_red)(?: #?(\d+))?$")
LOOKUPS = 3


def red_of(res):
    return [x for x in res.get("checks", []) if isinstance(x, dict) and x.get("state") == "red"]


def title_of(res):
    return "TOOSHI red " + str(res.get("checked_at", ""))[:10]


def marker(res):
    return "<!-- tooshi-evidence: %s %s -->" % (str(res.get("checked_at", ""))[:10], " ".join(x["id"] for x in red_of(res)))


def marked(texts):
    s = set()
    for t in texts:
        for m in MARK.finditer(str(t or "")):
            s.update(m.group(1).split()[1:])
    return s


def one_line(s, n=160):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s if len(s) <= n else s[: n - 3] + "..."


def tell_issue(res, body, repo, api, send):
    """(action, number): one issue per red day, a comment when a later run of the day is red in a check not named yet"""
    reds = red_of(res)
    if not reds:
        return "not_red", None
    title = title_of(res)
    try:
        send("POST", "/repos/%s/labels" % repo, {"name": LABEL, "color": "b60205", "description": "TOOSHI: a day with a red check (one issue per day)"})
    except RuntimeError as e:
        if " 422" not in str(e):
            raise
    found = []
    for lb in (LABEL, OLD_LABEL):
        found += [i for i in (api("/repos/%s/issues?labels=%s&state=all&per_page=100" % (repo, lb)) or []) if isinstance(i, dict) and not i.get("pull_request") and i.get("title") == title]
    text = body.rstrip("\n") + "\n\n" + marker(res) + "\n"
    if not found:
        made = send("POST", "/repos/%s/issues" % repo, {"title": title, "body": text, "labels": [LABEL]})
        return "opened", (made or {}).get("number")
    it = sorted(found, key=lambda i: i.get("number") or 0)[0]
    comments = api("/repos/%s/issues/%s/comments?per_page=100" % (repo, it["number"])) or []
    seen = marked([it.get("body")] + [x.get("body") for x in comments if isinstance(x, dict)])
    fresh = [x["id"] for x in reds if x["id"] not in seen]
    if not fresh:
        return "already_told", it["number"]
    send("POST", "/repos/%s/issues/%s/comments" % (repo, it["number"]), {"body": "The same day is red again, now also in %s.\n\n%s" % (", ".join(fresh), text)})
    return "commented", it["number"]


def parse_action(text):
    """("opened", 285) from "opened #285"; (text, None) when it is not that shape (then it is not "opened")"""
    m = ACTION.match(str(text or "").strip())
    if not m:
        return str(text or "").strip(), None
    return m.group(1), (int(m.group(2)) if m.group(2) else None)


def mail_text(res):
    lines = ["TOOSHI %s: red" % str(res.get("checked_at", ""))[:10], ""]
    lines += ["%s: %s" % (x["id"], one_line(x.get("why"))) for x in red_of(res)]
    return "\n".join(lines) + "\n"


def tell_mail(res, action, key, post):
    if action != "opened":
        return "not_sent", "the day's issue was %s by this run, so the day's mail went out with the run that opened it" % action
    if not red_of(res):
        return "not_sent", "no red check"
    if not key:
        return "not_sent", NO_KEY
    s, j = post(RESEND, {"from": MAIL_FROM, "to": [MAIL_TO], "subject": title_of(res), "text": mail_text(res)}, key)
    if s in (200, 201, 202) and isinstance(j, dict) and j.get("id"):
        return "sent", "Resend accepted it"
    return "failed", "Resend answered http %s" % s


def red_issues(repo, api):
    """the first issue of each red day, by title"""
    issues = [i for i in (api("/repos/%s/issues?labels=%s&state=all&per_page=100" % (repo, LABEL)) or [])
              if isinstance(i, dict) and not i.get("pull_request") and str(i.get("title", "")).startswith("TOOSHI red ")]
    first = {}
    for i in sorted(issues, key=lambda i: i.get("number") or 0):
        first.setdefault(i.get("title"), i)
    return first


def day_issue(res, num, repo, api, sleep):
    """the number of the day's issue: the one the issue command wrote, else looked up in the list (up to LOOKUPS reads,
    a few seconds apart, because an issue opened seconds ago may not be listed yet)"""
    if num:
        return num
    title = title_of(res)
    for k in range(LOOKUPS):
        if k:
            sleep(3 * k)
        first = red_issues(repo, api)
        if title in first:
            return first[title]["number"]
    raise RuntimeError("the day's issue (%s) was not found after %d reads of the list" % (title, LOOKUPS))


def undelivered_with_key(texts):
    """a mail-trouble comment of a day whose mail did not go out with RESEND_API_KEY set (one that names the missing key
    tells of a route never made, 2026-12-22 and 2026-12-23, and does not count)"""
    return any(MAIL_MARK.search(str(t or "")) and NO_KEY not in str(t or "") for t in texts)


def tell_mail_trouble(res, why, repo, api, send, need=MAIL_RED_AFTER, num=None, sleep=time.sleep):
    """(in_a_row, number): one comment on the day's issue saying its mail did not go out, and how many red days in a row,
    this one included, had a mail that did not go out with the key set (counted back over the earlier days' issues, at
    most need)"""
    title = title_of(res)
    day = str(res.get("checked_at", ""))[:10]
    num = day_issue(res, num, repo, api, sleep)
    send("POST", "/repos/%s/issues/%s/comments" % (repo, num), {"body": (
        "The mail for this red day did not go out (%s). This issue is where the day is told; the run log has the rest.\n\n"
        "<!-- tooshi-mail: not_delivered %s -->\n") % (one_line(why), day)})
    n = 1
    first = red_issues(repo, api) if need > 1 else {}
    for t in sorted((t for t in first if t < title), reverse=True)[: max(need - 1, 0)]:
        it = first[t]
        cs = api("/repos/%s/issues/%s/comments?per_page=100" % (repo, it["number"])) or []
        if undelivered_with_key([it.get("body")] + [x.get("body") for x in cs if isinstance(x, dict)]):
            n += 1
        else:
            break
    return n, num


def mail_and_tell(res, action, key, post, gh=None, repo=None, sleep=time.sleep):
    """(exit code, lines to print, state): the mail, and when it did not go out, how the day is told. state is
    "<sent|not_configured|not_delivered|not_told> #<number>", or "" when this run does not send the day's mail"""
    action, num = parse_action(action)
    st, why = tell_mail(res, action, key, post)
    lines = ["TOOSHI_MAIL %s: %s" % (st, why)]
    if st == "sent":
        return 0, lines + ["mail: sent"], "sent" + (" #%s" % num if num else "")
    if not (st == "failed" or (st == "not_sent" and why == NO_KEY)):
        return 0, lines, ""
    if not gh or not repo:
        lines.append("::error::the day's mail did not go out (%s), and GITHUB_TOKEN or GITHUB_REPOSITORY is missing, so the issue was not told either" % why)
        return 1, lines + ["mail: not told"], "not_told"
    if st == "not_sent":
        try:
            num = day_issue(res, num, repo, gh[0], sleep)
        except (RuntimeError, OSError, ValueError) as e:
            lines.append("::error::no mail route is configured (%s), and the day's issue that would tell the day was not found: %s" % (why, e))
            return 1, lines + ["mail: not told"], "not_told"
        lines.append("mail: not configured (RESEND_API_KEY is not set); the day's issue #%s, opened by this run, is the day's notice" % num)
        lines.append("::warning::mail: not configured. The red day is told by issue #%s and tooshi/latest.json only; set RESEND_API_KEY to add the mail" % num)
        return 0, lines, "not_configured #%s" % num
    try:
        n, num = tell_mail_trouble(res, why, repo, gh[0], gh[1], num=num, sleep=sleep)
    except (RuntimeError, OSError, ValueError) as e:
        lines.append("::error::the day's mail did not go out (%s), and the issue could not be told: %s" % (why, e))
        return 1, lines + ["mail: not told"], "not_told"
    lines.append("TOOSHI_MAIL_TOLD #%s: not delivered, %d red day(s) in a row" % (num, n))
    lines.append("mail: not delivered (RESEND_API_KEY is set; %s); told on issue #%s" % (why, num))
    if n >= MAIL_RED_AFTER:
        lines.append("::error::the mail of a red day did not go out %d red days in a row (now: %s); see issue #%s" % (n, why, num))
        return 1, lines, "not_delivered #%s" % num
    lines.append("::warning::the day's mail did not go out (%s); it is written on issue #%s. Again on the next red day fails the run" % (why, num))
    return 0, lines, "not_delivered #%s" % num


def _gh(token):
    hd = {"authorization": "Bearer " + token, "accept": "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": UA}

    def call(method, path, obj=None):
        req = urllib.request.Request(API + path, data=None if obj is None else json.dumps(obj).encode("utf-8"), method=method, headers=dict(hd, **({"content-type": "application/json"} if obj is not None else {})))
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                t = r.read().decode("utf-8")
                return json.loads(t) if t else None
        except urllib.error.HTTPError as e:
            raise RuntimeError("%s %s answered %d" % (method, path, e.code))
    return (lambda path: call("GET", path)), call


def _post(url, obj, key):
    req = urllib.request.Request(url, data=json.dumps(obj).encode("utf-8"), method="POST", headers={"authorization": "Bearer " + key, "content-type": "application/json", "user-agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "null")
    except urllib.error.HTTPError as e:
        return e.code, None
    except (urllib.error.URLError, OSError, ValueError) as e:
        return type(e).__name__, None


def selftest():
    cases = []
    res = {"checked_at": "2026-11-07T04:05:00Z", "verdict": "red", "checks": [
        {"id": "11_main_ci", "state": "red", "why": "a push run on main failed: horizon-shield: public-boundary, job boundary, commit 6a65cef5 (failure)"},
        {"id": "13_line_delivery", "state": "red", "why": "a LINE send failed: hs-kira-line at 2026-11-07T01:12:13Z in followup_touch\nsecond line"},
        {"id": "5_door_runner", "state": "ok", "why": "fine"}]}

    class GH:
        def __init__(self, issues=None):
            self.issues, self.comments, self.calls = list(issues or []), {}, []

        def api(self, path):
            self.calls.append(("GET", path))
            m = re.match(r"^/repos/o/r/issues\?labels=([a-z-]+)&", path)
            if m:
                return [i for i in self.issues if m.group(1) in i["labels"]]
            m = re.match(r"^/repos/o/r/issues/(\d+)/comments", path)
            return [{"body": b} for b in self.comments.get(int(m.group(1)), [])] if m else None

        def send(self, method, path, obj):
            self.calls.append((method, path))
            if path.endswith("/labels"):
                raise RuntimeError("POST /labels answered 422")
            if path.endswith("/issues"):
                n = 40 + len(self.issues)
                self.issues.append({"number": n, "title": obj["title"], "body": obj["body"], "labels": obj["labels"]})
                return {"number": n}
            n = int(re.search(r"/issues/(\d+)/comments", path).group(1))
            self.comments.setdefault(n, []).append(obj["body"])
            return {}
    g = GH()
    a1 = tell_issue(res, "TOOSHI 2026-11-07: red\n", "o/r", g.api, g.send)
    cases.append(("a red day with no issue: one is opened with the label tooshi and a marker naming the red checks",
                  (a1, g.issues[0]["labels"], g.issues[0]["body"].endswith("<!-- tooshi-evidence: 2026-11-07 11_main_ci 13_line_delivery -->\n")), (("opened", 40), ["tooshi"], True)))
    a2 = tell_issue(res, "again\n", "o/r", g.api, g.send)
    cases.append(("the second run of the same day, red in the same checks: nothing new is written", (a2, len(g.issues), dict(g.comments)), (("already_told", 40), 1, {})))
    res3 = dict(res, checks=res["checks"] + [{"id": "15_recovery_fresh", "state": "red", "why": "x"}])
    a3 = tell_issue(res3, "third\n", "o/r", g.api, g.send)
    cases.append(("a later run of the day, red in a check not named yet: one comment naming it", (a3, len(g.comments[40]), "now also in 15_recovery_fresh" in g.comments[40][0]), (("commented", 40), 1, True)))
    cases.append(("after the comment the same run again: nothing", tell_issue(res3, "x", "o/r", g.api, g.send), ("already_told", 40)))
    g2 = GH([{"number": 7, "title": "TOOSHI red 2026-11-07", "body": "old", "labels": ["tooshi-red"]}])
    cases.append(("an issue of the day under the old label tooshi-red is found, not opened twice", (tell_issue(res, "b", "o/r", g2.api, g2.send)[1], len(g2.issues)), (7, 1)))
    g3 = GH([{"number": 8, "title": "TOOSHI red 2026-11-06", "body": "", "labels": ["tooshi"]}])
    cases.append(("another day's issue does not count", tell_issue(res, "b", "o/r", g3.api, g3.send), ("opened", 41)))
    g4 = GH()
    cases.append(("a day without red: no call at all", (tell_issue(dict(res, checks=[res["checks"][2]]), "b", "o/r", g4.api, g4.send), g4.calls), (("not_red", None), [])))
    sent = []

    def post(url, obj, key):
        sent.append((url, obj, key))
        return 200, {"id": "m1"}
    r1 = tell_mail(res, "opened", "k", post)
    u, o, k = sent[0]
    cases.append(("the run that opened the issue sends one mail to the owner from contact@, subject TOOSHI red <day>",
                  (r1[0], u, o["from"], o["to"], o["subject"]), ("sent", RESEND, MAIL_FROM, [MAIL_TO], "TOOSHI red 2026-11-07")))
    cases.append(("the mail has the red checks' ids and one line each, nothing else",
                  o["text"], "TOOSHI 2026-11-07: red\n\n11_main_ci: a push run on main failed: horizon-shield: public-boundary, job boundary, commit 6a65cef5 (failure)\n13_line_delivery: a LINE send failed: hs-kira-line at 2026-11-07T01:12:13Z in followup_touch second line\n"))
    seen_k = []
    tell_mail(res, "opened", "rk_TESTKEY_0123", lambda u, o, k: (seen_k.append((json.dumps(o), k)) or (200, {"id": "m2"})))
    cases.append(("the key goes only to the request header, never into the mail", ("rk_TESTKEY" in seen_k[0][0], seen_k[0][1]), (False, "rk_TESTKEY_0123")))
    cases.append(("a reason longer than 160 characters is cut", len(one_line("x" * 400)), 160))
    cases.append(("a run that commented or found the day told sends no mail", (tell_mail(res, "commented", "k", post)[0], tell_mail(res, "already_told", "k", post)[0], len(sent)), ("not_sent", "not_sent", 1)))
    cases.append(("no RESEND_API_KEY: not sent, and it says why", tell_mail(res, "opened", "", post), ("not_sent", "RESEND_API_KEY is not set for this workflow")))
    cases.append(("Resend refuses: failed with its http status", tell_mail(res, "opened", "k", lambda u, o, k: (403, {"message": "x"})), ("failed", "Resend answered http 403")))
    # 2026-12-22: a mail that did not go out is told on the day's issue; two red days in a row fail the run
    refuse = lambda u, o, k: (403, {"message": "x"})
    noanswer = lambda u, o, k: ("URLError", None)
    naps = []
    nap = naps.append
    g5 = GH()
    tell_issue(res, "b\n", "o/r", g5.api, g5.send)
    rc5, ln5, st5 = mail_and_tell(res, "opened #40", "k", refuse, (g5.api, g5.send), "o/r", nap)
    c5 = g5.comments.get(40, [""])[0]
    cases.append(("Resend refuses on a red day with no earlier red day: one comment on the day's issue, a warning, exit 0",
                  (rc5, len(g5.comments.get(40, [])), "<!-- tooshi-mail: not_delivered 2026-11-07 -->" in c5, any(x.startswith("::warning::") for x in ln5), st5),
                  (0, 1, True, True, "not_delivered #40")))
    cases.append(("the mail comment carries no evidence marker, so the checks the issue has told stay the same", marked([c5]), set()))
    cases.append(("the next run of the same day finds the checks told already (the mail comment does not count as one)",
                  tell_issue(res, "again\n", "o/r", g5.api, g5.send), ("already_told", 40)))
    resB = dict(res, checked_at="2026-11-09T04:05:00Z")
    tell_issue(resB, "b\n", "o/r", g5.api, g5.send)
    rcB, lnB, stB = mail_and_tell(resB, "opened #41", "k", noanswer, (g5.api, g5.send), "o/r", nap)
    cases.append(("the next red day (11-09; 11-08 was not red), Resend does not answer: 2 red days in a row, exit 1 with ::error::",
                  (rcB, any(x.startswith("::error::") and "2 red days in a row" in x for x in lnB), stB), (1, True, "not_delivered #41")))
    g6 = GH([{"number": 30, "title": "TOOSHI red 2026-11-06", "body": "old <!-- tooshi-evidence: 2026-11-06 x -->", "labels": ["tooshi"]}])
    tell_issue(res, "b\n", "o/r", g6.api, g6.send)
    cases.append(("the red day before had its mail delivered (no marker): this failure is the first in a row, exit 0",
                  mail_and_tell(res, "opened #41", "k", refuse, (g6.api, g6.send), "o/r", nap)[0], 0))
    g8 = GH()
    cases.append(("a run that only commented on the day's issue sends no mail, writes nothing more, and leaves the state empty",
                  (mail_and_tell(res, "commented #40", "k", refuse, (g8.api, g8.send), "o/r", nap), list(g8.calls)), ((0, ["TOOSHI_MAIL not_sent: the day's issue was commented by this run, so the day's mail went out with the run that opened it"], ""), [])))
    cases.append(("the mail went out: nothing is written on the issue", (mail_and_tell(res, "opened #40", "k", post, (g8.api, g8.send), "o/r", nap)[0::2], list(g8.calls)), ((0, "sent #40"), [])))
    cases.append(("no token or repository to tell the issue: exit 1", mail_and_tell(res, "opened #40", "k", refuse, None, None, nap)[0::2], (1, "not_told")))
    g9 = GH()
    tell_issue(res, "b\n", "o/r", g9.api, g9.send)
    mail_and_tell(res, "opened #40", "rk_TESTKEY_0123", lambda u, o, k: (500, None), (g9.api, g9.send), "o/r", nap)
    cases.append(("the key never goes into the issue comment", "rk_TESTKEY" in json.dumps(g9.comments), False))
    # 2026-12-23: the number from the issue command, not the list (run 51243619132), and no key is a route not made
    cases.append(("the issue command's action is read with its number",
                  [parse_action(x) for x in ("opened #285", "opened 285", "opened", "already_told #7", "not_red", "opened #x")],
                  [("opened", 285), ("opened", 285), ("opened", None), ("already_told", 7), ("not_red", None), ("opened #x", None)]))
    cases.append(("an action that is not of that shape is not opened: no mail", tell_mail(res, parse_action("opened #x")[0], "k", post)[0], "not_sent"))

    class Lag(GH):
        """the issue list leaves out the issues opened by this run for the first `lag` reads (GitHub's list is a few seconds behind)"""
        def __init__(self, issues=None, lag=99):
            GH.__init__(self, issues)
            self.lag, self.reads, self.base = lag, 0, len(self.issues)

        def api(self, path):
            if "/issues?labels=" in path:
                self.reads += 1
            out = GH.api(self, path)
            if "/issues?labels=" in path and self.reads <= self.lag:
                out = out[: self.base] if isinstance(out, list) else out
            return out
    g10 = Lag()
    tell_issue(res, "b\n", "o/r", g10.api, g10.send)
    g10.reads = 0
    rc10, ln10, st10 = mail_and_tell(res, "opened #40", "k", refuse, (g10.api, g10.send), "o/r", nap)
    cases.append(("the race of run 51243619132: the list does not have the issue yet, the number from the issue command is used, the comment is written",
                  (rc10, len(g10.comments.get(40, [])), st10), (0, 1, "not_delivered #40")))
    del naps[:]
    g11 = Lag(lag=1)
    tell_issue(res, "b\n", "o/r", g11.api, g11.send)
    g11.reads = 0
    rc11 = mail_and_tell(res, "opened", "k", refuse, (g11.api, g11.send), "o/r", nap)
    cases.append(("no number from the issue command: the list is read again after a short wait and the issue is found",
                  (rc11[0], rc11[2], len(g11.comments.get(40, [])), list(naps)), (0, "not_delivered #40", 1, [3])))
    del naps[:]
    g12 = Lag()
    tell_issue(res, "b\n", "o/r", g12.api, g12.send)
    g12.reads = 0
    rc12 = mail_and_tell(res, "opened", "k", refuse, (g12.api, g12.send), "o/r", nap)
    cases.append(("no number and never in the list: 3 reads, exit 1 on the first day with ::error::",
                  (rc12[0], rc12[2], g12.reads, list(naps), any(x.startswith("::error::") for x in rc12[1])), (1, "not_told", 3, [3, 6], True)))
    g13 = GH()
    tell_issue(res, "b\n", "o/r", g13.api, g13.send)
    n_sent = len(sent)
    rc13, ln13, st13 = mail_and_tell(res, "opened #40", "", post, (g13.api, g13.send), "o/r", nap)
    cases.append(("no RESEND_API_KEY: not configured; the issue this run opened is the notice; nothing is written on it, exit 0, a warning, mail: not configured",
                  (rc13, st13, g13.comments, "mail: not configured (RESEND_API_KEY is not set); the day's issue #40, opened by this run, is the day's notice" in ln13,
                   any(x.startswith("::warning::mail: not configured") for x in ln13), len(sent) - n_sent), (0, "not_configured #40", {}, True, True, 0)))
    tell_issue(resB, "b\n", "o/r", g13.api, g13.send)
    cases.append(("no RESEND_API_KEY two red days in a row (11-07, 11-09): the run is not failed either day",
                  mail_and_tell(resB, "opened #41", "", post, (g13.api, g13.send), "o/r", nap)[0::2], (0, "not_configured #41")))
    g14 = Lag()
    tell_issue(res, "b\n", "o/r", g14.api, g14.send)
    g14.reads = 0
    cases.append(("no RESEND_API_KEY, no number, and the issue not in the list: nothing tells the day, exit 1 on the first day",
                  mail_and_tell(res, "opened", "", post, (g14.api, g14.send), "o/r", nap)[0::2], (1, "not_told")))
    cases.append(("no RESEND_API_KEY and no token: exit 1", mail_and_tell(res, "opened #40", "", post, None, None, nap)[0::2], (1, "not_told")))
    g15 = GH([{"number": 281, "title": "TOOSHI red 2026-11-06", "body": "b <!-- tooshi-evidence: 2026-11-06 x -->", "labels": ["tooshi"]}])
    g15.comments[281] = ["The mail for this red day did not go out (RESEND_API_KEY is not set for this workflow). This issue is where the day is told; the run log has the rest.\n\n<!-- tooshi-mail: not_delivered 2026-11-06 -->\n"]
    tell_issue(res, "b\n", "o/r", g15.api, g15.send)
    cases.append(("the key is set and Resend refuses; the red day before had no key (its comment names the missing key): the first in a row, exit 0",
                  mail_and_tell(res, "opened #41", "k", refuse, (g15.api, g15.send), "o/r", nap)[0::2], (0, "not_delivered #41")))
    g16 = GH([{"number": 281, "title": "TOOSHI red 2026-11-06", "body": "b", "labels": ["tooshi"]}])
    g16.comments[281] = ["The mail for this red day did not go out (Resend answered http 403). This issue is where the day is told; the run log has the rest.\n\n<!-- tooshi-mail: not_delivered 2026-11-06 -->\n"]
    tell_issue(res, "b\n", "o/r", g16.api, g16.send)
    cases.append(("the key is set and Resend refuses two red days in a row: exit 1, as on 2026-12-22",
                  mail_and_tell(res, "opened #41", "k", refuse, (g16.api, g16.send), "o/r", nap)[0::2], (1, "not_delivered #41")))
    bad = [n for n, got, want in cases if got != want]
    for n, got, want in cases:
        print(("  ok   " if got == want else "  NG   ") + n + ("" if got == want else " (got %r, want %r)" % (got, want)))
    print("tooshi_tell selftest %d / %d %s" % (len(cases) - len(bad), len(cases), "all green" if not bad else "NG"))
    return 1 if bad else 0


def main(argv):
    if argv == ["--selftest"]:
        return selftest()
    if not argv or argv[0] not in ("issue", "mail"):
        print(__doc__)
        return 2
    a = dict(zip(argv[1::2], argv[2::2]))
    try:
        res = json.load(open(a["--result"], encoding="utf-8"))
    except (KeyError, OSError, ValueError) as e:
        print("tooshi_tell: --result could not be read (%s)" % type(e).__name__)
        return 2
    if argv[0] == "issue":
        repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
        if not repo or not token or "--body" not in a:
            print("tooshi_tell issue: GITHUB_REPOSITORY, GITHUB_TOKEN and --body are required")
            return 2
        api, send = _gh(token)
        action, num = tell_issue(res, open(a["--body"], encoding="utf-8").read(), repo, api, send)
        if a.get("--out"):
            open(a["--out"], "w", encoding="utf-8").write(action + (" #%s" % num if num else "") + "\n")
        print("TOOSHI_ISSUE %s #%s %s" % (action, num, title_of(res)))
        return 0
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    rc, lines, state = mail_and_tell(res, a.get("--issue-action", "").strip(), os.environ.get("RESEND_API_KEY", "").strip(), _post,
                                     _gh(token) if token else None, repo)
    print("\n".join(lines))
    if a.get("--state-out"):
        open(a["--state-out"], "w", encoding="utf-8").write(state + "\n")
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
