#!/usr/bin/env python3
"""Ask the gate to record an issue, and turn its reply into a comment for the issue author.

This script holds no credential and sends nothing to the ledger. The workflow
sends the gate one thing, an issue number. The gate reads the issue from GitHub
itself. All this does is ask, read what came back and say it plainly, including
when it came back a failure.

  mould_record.py ask N     ask the gate about issue N; when the gate does not reach GitHub (502, 503, 504)
                            or does not answer, ask again every two minutes for up to forty minutes
  mould_record.py           write comment.md from resp.json and GATE_STATUS
  mould_record.py sweep     once a week: every issue whose last comment is ours and says that the gate was
                            not reached is asked again, and answered when the gate answers

The gate reads GitHub without a token, so it shares an anonymous rate limit and is turned away when GitHub is
busy. On 2026-12-25 it was turned away seven times between 21:02 and 21:04 JST and let through at 21:06. Issue 11
waited four months because the reply asked its author to re-apply the label, and nobody outside can.
"""
import json, os, subprocess, sys, time, urllib.error, urllib.request

STATUS = int(os.environ.get("GATE_STATUS") or 0)
RESP = "resp.json"
OUT = "comment.md"
GATE = "https://gate.horizonshield.dev/mould/from-issue"
REPO = "ogasurfproject-jpg/horizon-shield"
LABEL = "mould-record"
BOT = "github-actions[bot]"
AGAIN = (0, 502, 503, 504)            # the gate did not reach GitHub, or did not answer: ask again
EVERY, FOR = 120, 40 * 60             # every two minutes, for up to forty minutes
MARK = "<!-- mould-record: not reached; asked again from here -->"
# What the replies before 2026-12 said when the gate was not reached. The weekly sweep picks those up too.
OLD = ("Not recorded, and not partially recorded. The gate reads GitHub without a token",
       "Not recorded. The gate returned 502 ", "Not recorded. The gate returned 504 ",
       "Not recorded. The gate returned no response ")
DONE = ("Recorded as `", "This issue already has a record in the ledger")
WHY = {503: "GitHub's anonymous rate limit: the gate reads GitHub without a token and shares that limit",
       502: "GitHub did not answer the gate", 504: "the gate timed out", 0: "the gate did not answer"}


def post(issue):
    req = urllib.request.Request(GATE, data=json.dumps({"issue": issue}).encode(), method="POST",
                                 headers={"content-type": "application/json", "user-agent": "mould-record"})
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:                # no answer at all: DNS, a refused connection, a timeout
        print("no response: %s" % type(e).__name__)
        return 0, b""


def ask(issue, send=post, sleep=time.sleep, clock=time.monotonic, every=EVERY, until=FOR):
    start, i = clock(), 0
    while True:
        i += 1
        code, data = send(issue)
        print("try %d at %s: gate returned %s" % (i, time.strftime("%H:%M:%SZ", time.gmtime()), code or "no response"), flush=True)
        if code not in AGAIN or clock() - start + every > until:      # forty minutes by the clock, however slow the gate
            break
        sleep(every)
    with open(RESP, "wb") as f:
        f.write(data)
    return code


def load():
    try:
        with open(RESP, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def body(status, r):
    if status == 201:
        rid = r.get("id", "")
        empty = not (r.get("searched") or [])
        lines = [
            "Recorded as `%s`." % rid,
            "",
            "```",
            "record_sha256  %s" % r.get("record_sha256", ""),
            "recorded_at    %s" % r.get("recorded_at", ""),
            "gate_commit    %s" % r.get("gate_commit", ""),
            "```",
            "",
            "Read it: https://gate.horizonshield.dev/mould/%s" % rid,
            "It also appears at https://shield.the-horizons-innovation.com/verify-directory/mould/",
            "",
            "Recompute it yourself: remove the `record_sha256` and `recompute_note` fields, "
            "serialise the remainder in the order returned, take the SHA-256, and it must match.",
            "",
            "**What this establishes.** The gate fetched this issue from GitHub itself. Nobody handed "
            "it your words, and no shared write key exists that could have been used to file this under "
            "your name. **What it does not establish:** that the search you describe actually happened. "
            "Nobody checked. The record says so in its own body.",
        ]
        if empty:
            lines += [
                "",
                "Your search list is empty, so the record is published with an empty search list and "
                "carries the marker on the public page. That is the designed outcome, not a rejection. "
                "It is the one thing this ledger exists to make visible.",
            ]
        lines += ["", "The record is append only. Closing this issue does not remove it."]
        return "\n".join(lines)

    if status == 409:
        return ("This issue already has a record in the ledger (`%s`). The ledger is append only, so it "
                "is not rewritten. Editing this issue does not change the record, and that is deliberate: "
                "a record you could revise after the fact would not be worth reading."
                % r.get("id", ""))

    if status == 422:
        return ("Not recorded. The gate reads the label from GitHub, and this issue does not carry the "
                "`mould-record` label. Add the label and it will be read again.")

    if status == 400:
        return ("Not recorded: `%s`\n\nThe assumption field is the only required one. Everything else, "
                "including the search list, may be left empty. Edit the issue, then re-apply the "
                "`mould-record` label to have it read again." % r.get("error", "unknown"))

    if status in AGAIN:
        return ("Not recorded yet, and not partially recorded. The gate could not read this issue from GitHub "
                "(%s; it returned %s). It was asked again every two minutes for forty minutes.\n\n"
                "The failure is on our side, not in what you wrote, and there is nothing for you to do: "
                "we will run it again from here, and a weekly check picks up every issue left like this one. "
                "Nothing you wrote was lost.\n\n%s" % (WHY[status], status or "no response", MARK))

    return ("Not recorded. The gate returned %s and the failure is on our side, not in what you wrote. "
            "Nothing was recorded and nothing was partially recorded.\n\n```\n%s\n```"
            % (status, json.dumps(r, ensure_ascii=False)[:600]))


def left(comments):
    """True when the last comment is ours and says that the gate was not reached, and no reply of ours says that
    the issue is recorded. An issue opened with the label starts two runs (opened, labeled), so a record can be
    followed by a turned-away second run, as on issue 7."""
    ours = [c.get("body") or "" for c in comments if (c.get("user") or {}).get("login") == BOT]
    if not comments or (comments[-1].get("user") or {}).get("login") != BOT:
        return False
    if any(b.startswith(DONE) for b in ours):
        return False
    return MARK in ours[-1] or ours[-1].startswith(OLD)


def gh(*args):
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


def pages(path):
    return [json.loads(line) for line in gh("api", "--paginate", path, "--jq", ".[] | @json").splitlines() if line]


def sweep(api=pages, asker=ask, comment=lambda n: gh("issue", "comment", str(n), "--repo", REPO, "--body-file", OUT)):
    issues = [i for i in api("repos/%s/issues?labels=%s&state=all&per_page=100" % (REPO, LABEL))
              if "pull_request" not in i]
    picked = [i["number"] for i in sorted(issues, key=lambda i: i["number"])
              if left(api("repos/%s/issues/%d/comments?per_page=100" % (REPO, i["number"])))]
    print("issues with the label: %d; left after a gate that was not reached: %s" % (len(issues), picked or "none"))
    for n in picked:
        code = asker(n)
        if code in AGAIN:              # still out of reach; the last comment already says so, so nothing is added
            print("issue %d: the gate is still not reached (%s); stopped here, asked again next week" % (n, code or "no response"))
            return 1
        with open(OUT, "w", encoding="utf-8") as f:
            f.write(body(code, load()))
        comment(n)
        print("issue %d: gate returned %s, answered in the issue" % (n, code))
    return 0


def main(argv):
    if argv[:1] == ["ask"] and len(argv) == 2 and argv[1].isdigit():
        code = ask(int(argv[1]))
        out = os.environ.get("GITHUB_OUTPUT")
        if out:
            with open(out, "a", encoding="utf-8") as f:
                f.write("code=%d\n" % code)
        return 0
    if argv == ["sweep"]:
        return sweep()
    if argv:
        print(__doc__)
        return 2
    r = load()
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(body(STATUS, r))
    print("wrote %s for status %s" % (OUT, STATUS))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
