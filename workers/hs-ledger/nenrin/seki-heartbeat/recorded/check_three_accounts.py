#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_three_accounts.py: read three accounts of the UTC day 2026-12-22 against each other.

The set 2026-12-22-coverage holds one account of the day, the gateway's log. 2026-12-22-coverage-ots adds the other two:
what the agent wrote down when it made the calls (agent/), and the records the door signed with its own key (door/). It
also holds the ledger entries that put the door's records and the log's head in Bitcoin. This file checks:

  the log      its lines are a hash chain from 64 zeros to the head in head.json, and ledger_entry_569.json names that
               head, that number of lines and that first line for that store and day, exactly once. The files that both
               sets hold are the same bytes;
  the agent    the calls the agent says it made are the request lines of the log, one for one and in order. Service,
               status, error, decision, tickets, the door's record and the digest of a report that came back are the same
               on both sides, and no line of the log is left over;
  the request  each of the eight calls is here as the agent signed it. The signature is the contractor's under
               contract.json, and the body rebuilt from the signed request has the digest and the length the gateway
               wrote down when it arrived;
  the runner   the lines GitHub's own log of the two runs has for the calls (agent/github_log_*.txt, copied from there) give
               the same statuses, and for the scene mismatch that the door was not asked;
  the door     each record is accepted by our admission verifier (nenrin/musubi-v0/admission_verify_v0.py) under the key
               in seki-door.json and the contract, names the digest and the nonce of the agent's signed request, and names
               a block of header_view.json that came before the line. Every door line has its record and every record has
               its line. The ledger batch lists ten records: six are the ones here, and the other four, which this
               repository holds among the objects of nenrin/survive-v0/kept, are not under this contract.

Then changed copies must draw a problem, so a pass here is not vacuous. Most of them change the log the way its operator
could before closing it: with the chain, the head and the ledger entry written again to fit. The proofs and the block
headers themselves are checked by check_recorded_sets.py, with the agent-evidence-vectors recorded check. Runs in CI
(.github/workflows/recorded-sets.yml, job absence). Needs `cryptography`. Exit 0 when all of it holds.
"""
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NENRIN = HERE.parent.parent
sys.path.insert(0, str(NENRIN / "musubi-v0"))
from admission_verify_v0 import action_digest, request_signed, verify_admission_text  # noqa: E402
from contract_v0 import contract_sha256  # noqa: E402

ONE, TWO = HERE / "2026-12-22-coverage", HERE / "2026-12-22-coverage-ots"
KEPT = NENRIN / "survive-v0" / "kept" / "objects"
RUNS = ("agent/RUN_2026-12-21.json", "agent/RUN_2026-12-22.json")
BATCH, BATCH_BLOCK, ENTRY = "ledger_batch_565.json", 981260, "ledger_entry_569.json"
# the four records of the batch that are not in the set: two days of the content check runners, and two admissions
OTHERS = {
    "67cb7e1ebd": "furui-check-day-v0", "911ca2459e": "furui-check-day-v0",
    "c16a50cc2c": "a2a-admission-v0", "d062f2be19": "a2a-admission-v0",
}
SLACK = 7200            # seconds a time may follow the block that anchors it, or come before the block it names


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def canonical(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def read(directory):
    return {p.relative_to(directory).as_posix(): p.read_bytes() for p in sorted(directory.rglob("*")) if p.is_file()}


def when(text):
    return datetime.datetime.strptime(text, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc).timestamp()


def log_problems(files):
    """The chain of the lines, the head, and the ledger entry that names it."""
    out, previous = [], "0" * 64
    body, head = json.loads(files["lines.json"]), json.loads(files["head.json"])
    lines = [json.loads(t) for t in body["lines"]]
    for i, (text, line) in enumerate(zip(body["lines"], lines), 1):
        rest = {k: v for k, v in line.items() if k != "record_sha256"}
        if canonical(line) != text or line["n"] != i or line["prev_record_sha256"] != previous \
                or sha256(canonical(rest).encode()) != line["record_sha256"]:
            out.append("line %d is not the next of the chain" % i)
        previous = line["record_sha256"]
    if (head["head"], head["records"], head["declaration_sha256"]) != (previous, len(lines), lines[0]["record_sha256"]):
        out.append("the lines do not end at the head")
    named = [h for h in json.loads(files[ENTRY])["heads"] if h["store"] == head["store"] and h["utc_day"] == head["utc_day"]]
    want = {k: head[k] for k in ("declaration_sha256", "head", "records", "store", "utc_day")}
    if named != [want] or body["store"] != head["store"] or body["utc_day"] != head["utc_day"] or head["closed"] is not True:
        out.append("the ledger entry does not name this head for this store and day")
    return out, lines


def in_order(o, *keys):
    return {k: o[k] for k in keys}


def body_of(service, request, contract, payloads, note=None):
    """The bytes the agent sent: the payload, and beside it the signed request, the contract and the payload again. The
    kept request is canonical JSON, so its members go back into the order in which the agent wrote them. The scene mismatch
    sends another note in the payload than in the copy beside it."""
    b = request["action_binding"]
    r = {"contract_ref": in_order(request["contract_ref"], "contract_id", "contract_sha256"),
         "action": in_order(request["action"], "action", "target", "amount"), "nonce": request["nonce"],
         "expiry_height": request["expiry_height"], "approvals": request["approvals"], "requester": request["requester"],
         "action_binding": dict(in_order(b, "type", "canonicalization", "preimage_profile"), digest=in_order(b["digest"], "alg", "value")),
         "signatures": [in_order(s, "role", "sig_b64") for s in request["signatures"]]}
    seki = {"action_request": r, "presentation": [{"adapter": "musubi-native", "material": {"contract": contract}}],
            "content": dict(payloads[service])}
    body = dict(payloads[service], seki=seki)
    return json.dumps(dict(body, note=note) if note else body).encode()


def agent_problems(files, lines, contract):
    """The agent's calls against the request lines, and what the log says came back against what the agent got."""
    out, used = [], {1}
    payloads, note = json.loads(files["agent/payloads.json"]), json.loads(files["agent/scene_mismatch.json"])["note"]
    calls = [c for name in RUNS for c in json.loads(files[name])["calls"]]
    requests = [x for x in lines if x["kind"] == "request"]
    if len(calls) != len(requests):
        out.append("the agent made %d calls and the log has %d" % (len(calls), len(requests)))
    for call, line in zip(calls, requests):
        n = line["n"]
        about = [x for x in lines if x.get("request_record_sha256") == line["record_sha256"]]
        doors, answers = [x for x in about if x["kind"] == "door"], [x for x in about if x["kind"] == "answer"]
        used.update([n] + [x["n"] for x in about])
        if len(doors) > 1 or len(answers) != 1:
            out.append("line %d has %d door lines and %d answers" % (n, len(doors), len(answers)))
            continue
        door, answer = (doors or [{}])[0], answers[0]
        says = {"service": call["service"], "status": call["status"], "error": call.get("error"), "decision": call.get("decision"),
                "the door's record": call.get("record_sha256"), "the admission": call.get("admission_sha256"),
                "tickets": int(call.get("tickets_spent") or 0)}        # the agent keeps the text of a header
        logged = {"service": line["service"], "status": answer["status"], "error": answer["error"], "decision": door.get("decision"),
                  "the door's record": door.get("door_record_sha256"), "the admission": door.get("admission_sha256"),
                  "tickets": answer["tickets_spent"] or 0}
        if "report_sha256" in call:
            says["the report"], logged["the report"] = call["report_sha256"], answer["body_sha256"]
        out += ["line %d and the agent differ on %s" % (n, k) for k in says if says[k] != logged[k]]
        scene = call.get("scene") == "mismatch"
        kept = files.get("agent/line_%02d_%s%s.json" % (n, line["service"], "_mismatch" if scene else ""))
        if kept is None:
            out.append("the agent's signed request of line %d is not here" % n)
            continue
        request = json.loads(kept)
        if sha256(kept) != call["request_sha256"] or request["nonce"] != call["nonce"] or not request_signed(contract, request):
            out.append("the request of line %d is not the one the agent signed" % n)
        body = body_of(call["service"], request, contract, payloads, note if scene else None)
        if (sha256(body), len(body)) != (line["body_sha256"], line["body_length"]):
            out.append("the body of line %d is not the one the agent sent" % n)
        if scene:
            continue
        record = json.loads(files.get(door_file(line, door), b"{}"))
        if record.get("action_ref") != {"action_binding_digest": action_digest(contract_sha256(contract), request), "nonce": request["nonce"]}:
            out.append("the door's record for line %d does not name the agent's request" % n)
    return out + ["line %d belongs to no call of the agent" % x["n"] for x in lines if x["n"] not in used]


def runner_problems(files):
    """GitHub's own log of the two runs against the agent's account."""
    out = []
    for name in RUNS:
        said = [x[29:].strip() for x in files[name.replace("RUN_", "github_log_").replace(".json", ".txt")].decode("utf-8").splitlines()]
        want = []
        for c in json.loads(files[name])["calls"]:
            if c.get("scene") == "mismatch":
                want.append("mismatch: HTTP %d %s from the gateway" % (c["status"], c["error"]))
                want += [] if c["decision"] else ["mismatch: nothing was spent", "mismatch: the door was not asked (no X-Seki-Decision)"]
            else:
                want.append("%s: HTTP %d" % (c["service"], c["status"]))
        got = [x[5:] for x in said if x.startswith("ok   ")]
        out += ["GitHub's log of %s does not say: %s" % (name[-15:-5], w) for w in want if w not in got]
        if any(x.startswith("NG   ") for x in said):
            out.append("GitHub's log of %s has a check that failed" % name[-15:-5])
    return out


def door_file(line, door):
    return "door/line_%02d_%s_%s.json" % (door.get("n", 0), line["service"], door.get("decision"))


def clause_action(contract, clause):
    """The action a clause such as grant.prohibited_actions[1] names in the contract; None when it names none."""
    m = re.match(r"^grant\.(authorized_actions|prohibited_actions)\[([0-9]+)\]\Z", clause or "")
    actions = contract["grant"][m.group(1)] if m else []
    return actions[int(m.group(2))] if m and int(m.group(2)) < len(actions) else None


def door_problems(files, lines, contract):
    """The door's own records against the door lines of the log, the batch and the blocks."""
    out, key = [], json.loads(files["seki-door.json"])["public_key_ed25519_b64"]
    headers = {r["height"]: bytes.fromhex(r["hex"]) for r in json.loads(files["header_view.json"])["headers"]}
    block_time = {h: int.from_bytes(b[68:72], "little") for h, b in headers.items()}
    listed = [r["canonical_sha256"] for r in json.loads(files[BATCH])["records"]]
    records = {sha256(b): (name, b) for name, b in files.items() if name.startswith("door/")}
    by_record = {x["record_sha256"]: x for x in lines}
    door_lines = [x for x in lines if x["kind"] == "door"]
    for digest, (name, body) in records.items():
        verdict = verify_admission_text(body.decode("utf-8"), key, contract)
        if verdict["verdict"] != "accepted":
            out.append("%s is refused: %s" % (name, " ".join(verdict["refusals"])))
        mine = [x for x in door_lines if x["door_record_sha256"] == digest]
        if len(mine) != 1:
            out.append("the door signed %s and %d lines of the log name it" % (name, len(mine)))
            continue
        if listed.count(digest) != 1:
            out.append("%s is not listed once in the batch" % name)
        record, line = json.loads(body), mine[0]
        if record["decision"] != line["decision"]:
            out.append("%s and line %d give different decisions" % (name, line["n"]))
        if clause_action(contract, record["clause"]) != by_record.get(line["request_record_sha256"], {}).get("service"):
            out.append("%s is about another action than the call it answers" % name)
        seen = record["chain_view"]
        if seen["height"] not in headers or sha256(headers[seen["height"]]) != seen["header_sha256"]:
            out.append("%s names a block that is not in the header view" % name)
        elif not block_time[seen["height"]] - SLACK <= when(line["at"]) <= block_time[BATCH_BLOCK] + SLACK:
            out.append("the time of line %d is not between the block its record names and the block of the batch" % line["n"])
    out += ["line %d says that the door decided, and there is no record of it" % x["n"] for x in door_lines
            if x["door_record_sha256"] not in records]
    rest = [d for d in listed if d not in records]
    if sorted(d[:10] for d in rest) != sorted(OTHERS):
        out.append("the batch does not list the six records and the four known others")
    return out, rest


def problems(files):
    contract = json.loads(files["contract.json"])
    out, lines = log_problems(files)
    more, rest = door_problems(files, lines, contract)
    return out + agent_problems(files, lines, contract) + runner_problems(files) + more, rest, contract


def rewritten(files, change):
    """The set with its lines changed, and the chain, the head and the ledger entry written again to fit, as an operator
    who edits the log before closing it could do. Only the other two accounts are left to disagree."""
    lines = [json.loads(t) for t in json.loads(files["lines.json"])["lines"]]
    change(lines)
    previous, new = "0" * 64, {}
    for i, line in enumerate(lines, 1):
        old = line["record_sha256"]
        line.update(n=i, prev_record_sha256=previous)
        if "request_record_sha256" in line:
            line["request_record_sha256"] = new.get(line["request_record_sha256"], line["request_record_sha256"])
        previous = line["record_sha256"] = sha256(canonical({k: v for k, v in line.items() if k != "record_sha256"}).encode())
        new[old] = previous
    head = dict(json.loads(files["head.json"]), head=previous, records=len(lines))
    entry = json.loads(files[ENTRY])
    for h in entry["heads"]:
        if h["store"] == head["store"]:
            h.update(head=previous, records=len(lines))
    body = dict(json.loads(files["lines.json"]), lines=[canonical(x) for x in lines])
    return dict(files, **{"lines.json": json.dumps(body).encode(), "head.json": json.dumps(head).encode(),
                          ENTRY: canonical(entry).encode()})


def main():
    failed = False

    def say(ok, text):
        nonlocal failed
        failed = failed or not ok
        print("%s  %s" % ("ok  " if ok else "FAIL", text))

    first, files = read(ONE), read(TWO)
    shared = sorted(set(first) - {"README.md", "SHA256SUMS"})
    say(len(shared) == 8 and all(files.get(n) == first[n] for n in shared), "the %d files both sets hold are the same bytes" % len(shared))

    found, rest, contract = problems(files)
    lines = [json.loads(t) for t in json.loads(files["lines.json"])["lines"]]
    say(not found, "%d calls of the agent, %d request lines, %d door lines, %d records signed by the door%s" % (
        sum(len(json.loads(files[n])["calls"]) for n in RUNS), sum(x["kind"] == "request" for x in lines),
        sum(x["kind"] == "door" for x in lines), sum(n.startswith("door/") for n in files), "".join("; " + p for p in found)))
    mine = contract_sha256(contract)
    for digest in rest:
        body = (KEPT / digest).read_bytes()
        record = json.loads(body)
        say(sha256(body) == digest and record["schema"] == OTHERS.get(digest[:10])
            and (record.get("contract_ref") or {}).get("contract_sha256") != mine,
            "%s of the same batch is %s and not under this contract" % (digest[:10], record["schema"]))

    def cut(*numbers):
        def change(ls):
            for n in sorted(numbers, reverse=True):
                del ls[n - 1]
        return change

    def put(n, **members):
        def change(ls):
            ls[n - 1].update(members)
        return change

    def door_for_22(ls):
        ls.insert(22, dict(ls[19], door_record_sha256=sha256(b"never signed"), request_record_sha256=ls[21]["record_sha256"]))

    record, run = "door/line_20_compare_refuse.json", RUNS[1]
    entry = json.loads(files[ENTRY])
    entry["heads"].append(dict(entry["heads"][0], head="0" * 64))
    told = json.loads(files[run])
    told["calls"][3]["status"] = 402
    signed = json.loads(files["agent/line_19_compare.json"])
    signed["action"]["amount"] = 5
    changed = {
        "a log that leaves out the whole call of line 22": (rewritten(files, cut(22, 23)), "the agent made 8 calls and the log has 7"),
        "a log that leaves out the door's decision on the call of line 19": (rewritten(files, cut(20)), "0 lines of the log name it"),
        "a log that says the door decided on the call of line 22": (rewritten(files, door_for_22), "there is no record of it"),
        "a log that turns the door's refusal of line 20 into an admission":
            (rewritten(files, put(20, decision="admit")), "different decisions"),
        "a log that says the call of line 22 was answered 402": (rewritten(files, put(23, status=402)), "differ on status"),
        "a log that says the call of line 19 was a report": (rewritten(files, put(19, service="report")), "differ on service"),
        "a log that names another body for the call of line 19":
            (rewritten(files, put(19, body_sha256=sha256(b"another"))), "is not the one the agent sent"),
        "a log that names another body for the call of line 22":
            (rewritten(files, put(22, body_sha256=sha256(b"another"))), "the body of line 22 is not the one the agent sent"),
        "a log and an agent that both say the call of line 22 was answered 402":
            (dict(rewritten(files, put(23, status=402)), **{run: json.dumps(told).encode()}), "GitHub's log of 2026-12-22 does not say"),
        "a log that names another report than the one the agent got":
            (rewritten(files, put(15, body_sha256=sha256(b"another"))), "differ on the report"),
        "a log that moves the door's decision of line 20 past the block of the batch":
            (rewritten(files, put(20, at="2026-12-23T09:00:00.000Z")), "is not between"),
        "a line changed and nothing written again":
            (dict(files, **{"lines.json": files["lines.json"].replace(b"21:20:58.", b"21:20:59.", 1)}), "not the next of the chain"),
        "the door's record of line 20 held back": ({n: b for n, b in files.items() if n != record}, "there is no record of it"),
        "the door's record of line 20 with its decision changed":
            (dict(files, **{record: files[record].replace(b'"decision":"refuse"', b'"decision":"admit"', 1)}), "bad_signature"),
        "an agent that says the call of line 22 was answered 402": (dict(files, **{run: json.dumps(told).encode()}), "differ on status"),
        "a request of the agent with another amount":
            (dict(files, **{"agent/line_19_compare.json": canonical(signed).encode()}), "is not the one the agent signed"),
        "a ledger entry that names two heads for the day": (dict(files, **{ENTRY: canonical(entry).encode()}), "does not name this head"),
        "a header view with another block in the place of the one the door named":
            (dict(files, **{"header_view.json": files["header_view.json"].replace(b"981226", b"981999", 1)}), "not in the header view"),
    }
    for text, (copy, want) in changed.items():
        found = problems(copy)[0]
        hit = [p for p in found if want in p]
        say(copy != files and bool(hit), "%s: %s" % (text, hit[0] if hit else "NOT NOTICED %s" % found[:2]))

    print("THREE_ACCOUNTS_OK" if not failed else "THREE_ACCOUNTS_FAILED")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
