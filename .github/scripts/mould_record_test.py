#!/usr/bin/env python3
"""mould_record.py without the network: a fake gate, a fake clock and fake issues."""
import json, os, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mould_record as m

bad = count = 0


def check(what, got, want):
    global bad, count
    count += 1
    if got != want:
        bad += 1
        print("FAIL %s\n  got  %r\n  want %r" % (what, got, want))


def gate(codes):
    """A gate that answers with each code in turn, and keeps how often it was asked and slept."""
    seen = {"asked": [], "slept": [], "slow": 0}

    def send(issue):
        seen["asked"].append(issue)
        c = codes[min(len(seen["asked"]), len(codes)) - 1]
        return c, json.dumps({"id": "mould-gh-%d" % issue} if c in (201, 409) else {"error": "x"}).encode()
    return send, seen


def bot(text):
    return {"user": {"login": m.BOT}, "body": text}


os.chdir(tempfile.mkdtemp(prefix="mould-test-"))

# asking: turned away seven times, then let through, as on 2026-12-25
send, seen = gate([503] * 7 + [201])
check("let through on the eighth try", m.ask(11, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), 201)
check("asked eight times", len(seen["asked"]), 8)
check("two minutes between tries", seen["slept"], [120] * 7)
check("the answer is kept", m.load()["id"], "mould-gh-11")

send, seen = gate([502, 504, 0, 201])
check("502, 504 and no answer are asked again", (m.ask(5, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), len(seen["asked"])), (201, 4))

send, seen = gate([503])
check("gives up after forty minutes", (m.ask(5, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), len(seen["asked"]), sum(seen["slept"])), (503, 21, 2400))

send, seen = gate([0])
seen["slow"] = 45                       # every try waits the whole 45 seconds and gets no answer
check("forty minutes by the clock, not by the count", (m.ask(5, send, seen["slept"].append, lambda: sum(seen["slept"]) + 45 * len(seen["asked"])),
      len(seen["asked"]), sum(seen["slept"]) + 45 * len(seen["asked"]) <= 2400 + 45), (0, 15, True))

for c in (201, 409, 422, 400, 500, 404):
    send, seen = gate([c, 201])
    check("%d is not asked again" % c, (m.ask(5, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), len(seen["asked"]), seen["slept"]), (c, 1, []))

# the reply
for c in (0, 502, 503, 504):
    b = m.body(c, {})
    check("%s: we run it again, the author is not asked" % c,
          ("we will run it again from here" in b, "re-apply" in b.lower(), m.MARK in b), (True, False, True))
check("503 names the anonymous rate limit", "anonymous rate limit" in m.body(503, {}), True)
check("no answer is said as such", "it returned no response" in m.body(0, {}), True)
check("a recorded issue does not carry the mark", m.MARK in m.body(201, {"id": "mould-gh-1"}), False)
check("500 is not marked to be asked again", m.MARK in m.body(500, {"error": "kv"}), False)

# which issues the sweep picks up
old503 = ("Not recorded, and not partially recorded. The gate reads GitHub without a token and hit the anonymous rate "
          "limit. Re-apply the `mould-record` label in a few minutes and it will try again. Nothing you wrote was lost.")
old502 = "Not recorded. The gate returned 502 and the failure is on our side, not in what you wrote."
old500 = "Not recorded. The gate returned 500 and the failure is on our side, not in what you wrote."
cases = {
    "no comments": ([], False),
    "the new reply": ([bot(m.body(503, {}))], True),
    "the old 503 reply, twice": ([bot(old503), bot(old503)], True),
    "the old 502 reply": ([bot(old502)], True),
    "the old 500 reply": ([bot(old500)], False),
    "recorded after a 503": ([bot(old503), bot(m.body(201, {"id": "mould-gh-13"}))], False),
    "recorded, then a second run turned away": ([bot("Recorded as `mould-gh-7`."), bot(old503)], False),
    "a 409 reply before": ([bot(m.body(409, {"id": "mould-gh-12"})), bot(old503)], False),
    "a person wrote after it": ([bot(old503), {"user": {"login": "someone"}, "body": "recorded by hand"}], False),
    "the same words from a person": ([{"user": {"login": "someone"}, "body": old503}], False),
}
for what, (comments, want) in cases.items():
    check("left: " + what, m.left(comments), want)

# the sweep, on the issues as they stood on 2026-12-25
issues = {6: [bot("Recorded as `mould-gh-6`.")], 7: [bot("Recorded as `mould-gh-7`."), bot(old503)],
          11: [bot(old502), bot(old503), {"user": {"login": "someone"}, "body": "recorded today"}],
          14: [bot(old503), bot(old503)], 15: [bot(m.body(0, {}))]}


def api(path):
    if "/comments" in path:
        return issues[int(path.split("/issues/")[1].split("/")[0])]
    return [{"number": n} for n in issues] + [{"number": 99, "pull_request": {}}]


said = []
send, seen = gate([201])
check("sweep answers", m.sweep(api, lambda n: m.ask(n, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), said.append), 0)
check("sweep asks only 14 and 15", (seen["asked"], said), ([14, 15], [14, 15]))
check("sweep writes the gate's answer", "Recorded as `mould-gh-15`." in open(m.OUT, encoding="utf-8").read(), True)

said = []
send, seen = gate([409, 503])
issues[7] = [bot(old503)]
check("sweep stops when the gate is still out of reach", m.sweep(api, lambda n: m.ask(n, send, seen["slept"].append, lambda: sum(seen["slept"]) + seen["slow"] * len(seen["asked"])), said.append), 1)
check("and adds no comment there", (said, seen["asked"][:2]), ([7], [7, 14]))

# the step itself
os.environ.pop("GITHUB_OUTPUT", None)
check("no other arguments", m.main(["ask", "x"]), 2)

print("mould_record: %d of %d checks pass" % (count - bad, count))
sys.exit(1 if bad else 0)
