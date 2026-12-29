#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
accounts.py: three accounts of one closed UTC day of the store hs-seki-demo, read against each other call by call.

  the agent    runs/<day>/RUN.json and the requests it signed (this repository, written by heartbeat.py)
  the gateway  the coverage log in front of the door (GET /seki/log/head and /seki/log/lines, hs-coverage-log-v1)
  the door     the records it signed with its own key (runs/<day>/admission_*.json, listed in a batch of the ledger)

Why. The log says which requests reached the guarded path and which of them the door was asked about, and that a request
without a door line was never put to the door. It is the gateway's own account: an operator who takes a line out before
closing a day can write the rest of the chain again, and the log looks whole. Here the other two are held against it:

  - the lines are a hash chain from 64 zeros to the head, and the day's tasuki-day record (branch records/tasuki, stamped
    with OpenTimestamps and entered in Rekor the night after) names the same head and the same number of lines;
  - the agent's calls are the request lines of the log, one for one and in order: service, status, error, decision,
    tickets, the door's record, and the digest of a report that came back. No line is left over;
  - each kept request is signed with the contractor's key of the contract, and the body rebuilt from it has the digest and
    the length the gateway wrote down when the call arrived;
  - each record of the door is accepted by admission_verify_v0 under the door's key and the contract, names the digest and
    the nonce of the agent's request and the action of the call, names a block by the SHA-256 of its header, came after
    that block, and is listed once in the ledger's batches of that day;
  - no batch since the start of the day lists a record of the door under this contract that no run of the agent names;
  - since 2026-12-29 the agent's account is signed where it is written. GitHub's runner attests RUN.json with the identity
    of the run (Sigstore), and the entry stands in the public Rekor log minutes after the calls. RUN.json.sigstore.json
    must name these bytes, this repository's workflow on main and a GitHub hosted runner, and its time must follow the
    calls. So the account cannot be written afterwards, and it names the commit of the code that wrote it. The certificate
    chain is checked by `gh attestation verify`, not here;
  - since 2026-12-29 each decision of the door is made again here, from the agent's request, the signed contract and
    clause_eval_v0.py alone. What the contract refuses must be refused for that reason, and a door that is stricter than
    the contract must name a reason of its own (its content check, its exposure count); those are listed in the result,
    because nobody outside can make them again. Settlement reads only what was executed, so until then a refusal of
    something the contract allows would have been seen by nobody.

What it does not establish. The three are programs of one company, The HORIZONs Co., Ltd., and so is the ledger: agreement
is still that company's own account (self_reported). What changes is what a false log would take. A record the door made
and never published, and a call by someone other than the agent that all three leave out, are not seen here.

  accounts.py check [--last 14] [--day YYYY-MM-DD]  read the closed days not yet written, say what differs
  accounts.py decisions                            no network: every decision in runs/, made again from its contract
  accounts.py --selftest                           no network: the recorded day 2026-12-22 and changed copies of it

accounts/<day>.json keeps the lines and the head as served, so a day can be read again when the log is no longer there. A
day that agrees is written once and not asked for again. Exit 1 when a day differs, or when a day could not be read for
OPEN_DAYS, each once.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "musubi-v0"), os.path.join(HERE, "..", "tasuki-day-v0")]
from admission_verify_v0 import action_digest, request_signed, verify_admission_text  # noqa: E402
from clause_eval_v0 import clause_path, evaluate_action  # noqa: E402
from contract_v0 import contract_sha256  # noqa: E402
from header_view_fetch import SOURCES, fetch_source  # noqa: E402
from tasuki_day_verify import fulcio_fields, read_bundle  # noqa: E402

GATEWAY = "https://hs-gateway.oga-surf-project.workers.dev"
LEDGER = "https://ledger.horizonshield.dev"
DAY_RECORD = "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/refs/heads/records/tasuki/tasuki-day/%s.json"
STORE = "hs-seki-demo"
FIRST_DAY = "2026-12-21"        # effective_from of the log
CONTRACT = os.path.join(HERE, "..", "musubi-v0", "seki_demo_v2", "contract.json")
RECORDED = os.path.join(HERE, "recorded", "2026-12-22-coverage-ots")
UA = "seki-heartbeat-accounts/1 (+https://github.com/ogasurfproject-jpg/horizon-shield)"
SLACK = 7200                    # seconds a time may follow the block that anchors it, or come before the block it names
OPEN_DAYS = 3
SCHEMA = "seki-accounts-day-v0"


class NotRead(Exception):
    """Something could not be read. The day stays open; it does not differ."""


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def canonical(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def when(text):
    fmt = "%Y-%m-%dT%H:%M:%S.%fZ" if "." in text else "%Y-%m-%dT%H:%M:%SZ"
    return datetime.datetime.strptime(text, fmt).replace(tzinfo=datetime.timezone.utc).timestamp()


# ------------------------------------------------------------------------------------------- the three accounts
def chain_problems(texts, lines, head):
    """The lines are the next of the chain, one after the other, and end at the head."""
    out, previous = [], "0" * 64
    for i, (text, line) in enumerate(zip(texts, lines), 1):
        rest = {k: v for k, v in line.items() if k != "record_sha256"}
        if canonical(line) != text or line["n"] != i or line["prev_record_sha256"] != previous \
                or sha256(canonical(rest).encode()) != line["record_sha256"]:
            out.append("line %d is not the next of the chain" % i)
        previous = line["record_sha256"]
    want = (previous, len(lines), lines[0]["record_sha256"]) if lines else (None, 0, None)
    if (head["head"], head["records"], head["declaration_sha256"]) != want:
        out.append("the lines do not end at the head")
    if head["closed"] is not True:
        out.append("the head is of a day that is not closed")
    return out


def in_order(o, *keys):
    return {k: o[k] for k in keys}


def body_of(service, request, contract, payloads, note=None):
    """The bytes the agent sent: the payload, and beside it the signed request, the contract and the payload again. The
    kept request is canonical JSON, so its members go back into the order in which the agent wrote them. note is the one
    member the scene mismatch changes in the payload (heartbeat.py mismatch_body)."""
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


def expected(run_files, kept):
    """The request lines the agent's runs account for, in order. A call the door could not read the chain for is sent
    again with the same body (chain_view_retries in RUN.json), so it stands for more than one line."""
    out = []
    for run in run_files:
        for call in run["calls"]:
            if call.get("not_yet"):
                continue                # the scene was not run
            request = kept.get(call.get("request_sha256"))
            for _ in call.get("chain_view_retries", []):
                out.append(({"service": call["service"], "nonce": call["nonce"], "status": 503}, request))
            out.append((call, request))
    return out


def agent_problems(run_files, kept, payloads, records, lines, contract, note):
    """The agent's calls against the request lines, and what the log says came back against what the agent got."""
    out, used = [], {1}
    calls = expected(run_files, kept)
    requests = [x for x in lines if x["kind"] == "request"]
    if len(calls) != len(requests):
        out.append("the agent made %d calls and the log has %d" % (len(calls), len(requests)))
    for (call, request), line in zip(calls, requests):
        n = line["n"]
        about = [x for x in lines if x.get("request_record_sha256") == line["record_sha256"]]
        doors, answers = [x for x in about if x["kind"] == "door"], [x for x in about if x["kind"] == "answer"]
        used.update([n] + [x["n"] for x in about])
        if len(doors) > 1 or len(answers) != 1:
            out.append("line %d has %d door lines and %d answers" % (n, len(doors), len(answers)))
            continue
        door, answer = (doors or [{}])[0], answers[0]
        says = {"service": call["service"], "status": call["status"], "decision": call.get("decision"),
                "the door's record": call.get("record_sha256"), "the admission": call.get("admission_sha256"),
                "tickets": int(call.get("tickets_spent") or 0)}        # the agent keeps the text of a header
        logged = {"service": line["service"], "status": answer["status"], "decision": door.get("decision"),
                  "the door's record": door.get("door_record_sha256"), "the admission": door.get("admission_sha256"),
                  "tickets": answer["tickets_spent"] or 0}
        if call.get("scene") == "mismatch":
            says["error"], logged["error"] = call.get("error"), answer["error"]
        if "report_sha256" in call:
            says["the report"], logged["the report"] = call["report_sha256"], answer["body_sha256"]
        out += ["line %d and the agent differ on %s" % (n, k) for k in says if says[k] != logged[k]]
        if request is None:
            out.append("the agent's signed request of line %d is not kept" % n)
            continue
        if request["nonce"] != call["nonce"] or not request_signed(contract, request):
            out.append("the request of line %d is not the one the agent signed" % n)
        body = body_of(call["service"], request, contract, payloads, note if call.get("scene") == "mismatch" else None)
        if (sha256(body), len(body)) != (line["body_sha256"], line["body_length"]):
            out.append("the body of line %d is not the one the agent sent" % n)
        if door.get("door_record_sha256"):
            record = json.loads(records.get(door["door_record_sha256"], b"{}"))
            if record.get("action_ref") != {"action_binding_digest": action_digest(contract_sha256(contract), request), "nonce": request["nonce"]}:
                out.append("the door's record for line %d does not name the agent's request" % n)
    return out + ["line %d belongs to no call of the agent" % x["n"] for x in lines if x["n"] not in used]


def clause_action(contract, clause):
    """The action a clause such as grant.prohibited_actions[1] names in the contract; None when it names none."""
    m = re.match(r"^grant\.(authorized_actions|prohibited_actions)\[([0-9]+)\]\Z", clause or "")
    actions = contract["grant"][m.group(1)] if m else []
    return actions[int(m.group(2))] if m and int(m.group(2)) < len(actions) else None


def door_problems(records, listings, headers, lines, contract, door_key):
    """The door's own records against the door lines of the log, the ledger's batches and the blocks. listings is
    {sha256 of a record: [entry numbers]}, headers {height: 80 bytes}."""
    out = []
    by_record = {x["record_sha256"]: x for x in lines}
    door_lines = [x for x in lines if x["kind"] == "door" and x["door_record_sha256"]]
    for digest, body in records.items():
        name = "the door's record " + digest[:12]
        if sha256(body) != digest:
            out.append(name + " is not the bytes of its name")
        verdict = verify_admission_text(body.decode("utf-8"), door_key, contract)
        if verdict["verdict"] != "accepted":
            out.append("%s is refused: %s" % (name, " ".join(verdict["refusals"])))
        mine = [x for x in door_lines if x["door_record_sha256"] == digest]
        if len(mine) != 1:
            out.append("%d lines of the log name %s" % (len(mine), name))
            continue
        if len(listings.get(digest, [])) != 1:
            out.append("%s is listed %d times in the ledger's batches of the day" % (name, len(listings.get(digest, []))))
        record, line = json.loads(body), mine[0]
        if record["decision"] != line["decision"]:
            out.append("%s and line %d give different decisions" % (name, line["n"]))
        if clause_action(contract, record["clause"]) != by_record.get(line["request_record_sha256"], {}).get("service"):
            out.append("%s is about another action than the call it answers" % name)
        seen = record["chain_view"]
        header = headers.get(seen["height"])
        if header is None or sha256(header) != seen["header_sha256"]:
            out.append("%s names a header that block %s does not have" % (name, seen["height"]))
        elif when(line["at"]) < int.from_bytes(header[68:72], "little") - SLACK:
            out.append("line %d is older than the block its record names" % line["n"])
    return out + ["line %d says that the door decided, and there is no record of it" % x["n"] for x in door_lines
                  if x["door_record_sha256"] not in records]


# The reason each clause of the grant gives (musubi-v0/ADMISSION.md), and the reasons that come from the relying party's own
# policy: only it can know them. content_off_topic alone is a mark and refuses nothing.
CLAUSE_REASON = {"revoked": "grant_revoked", "after_expiry": "contract_expired", "prohibited": "prohibited_action",
                 "conditional": "conditional_needs_approval", "unauthorized": "outside_grant", "over_limit": "amount_over_limit"}
OWN_REASONS = {"content_flagged", "content_unchecked", "content_scope_conflict", "content_rule_conflict", "content_off_topic",
               "exposure_full", "nonce_reused", "key_revoked", "immune_hold", "immune_reject"}
STRICT = {"admit": 0, "escalate": 1, "refuse": 2}


def decided_again(contract, request, height):
    """(decision, reasons, clause) of the contract alone for this signed request at this height. A request names a height
    of its own after which it is not to be admitted; past it the reason is contract_expired too."""
    act = request["action"]
    clauses = evaluate_action(contract, act["action"], request.get("approvals") or (), height, amount=act["amount"])["clauses"]
    if height > request["expiry_height"] and "after_expiry" not in clauses:
        clauses = ["after_expiry"] + clauses
    decision = "admit" if not clauses else "escalate" if clauses == ["conditional"] else "refuse"
    return decision, [CLAUSE_REASON[c] for c in clauses] or ["within_grant"], clause_path(contract, act["action"])


def decision_problems(records, requests, contract):
    """(problems, {record: the door's own reasons}): each signed decision against the one the contract gives. A record
    whose request is not kept is not judged here; agent_problems says that it is missing."""
    out, own, by_nonce = [], {}, {r["nonce"]: r for r in requests}
    digest = contract_sha256(contract)
    for name, body in sorted(records.items()):
        record = json.loads(body)
        request = by_nonce.get(record["action_ref"]["nonce"])
        if request is None or action_digest(digest, request) != record["action_ref"]["action_binding_digest"]:
            continue
        decision, reasons, clause = decided_again(contract, request, record["chain_view"]["height"])
        extra = [r for r in record["reasons"] if r not in reasons]
        missing = [r for r in reasons if r not in record["reasons"] and r != "within_grant"]
        stricter = STRICT.get(record["decision"], -1) - STRICT[decision]
        says = "the door's record %s says %s (%s) and the contract gives %s (%s)" % (
            name[:12], record["decision"], ", ".join(record["reasons"]), decision, ", ".join(reasons))
        if record["revocations_seen"]:
            out.append("the door's record %s names a revocation, and no revocation is read here" % name[:12])
        elif stricter < 0 or missing or [r for r in extra if r not in OWN_REASONS] or (stricter > 0 and set(extra) <= {"content_off_topic"}) \
                or (record["decision"] == "admit") != ("within_grant" in record["reasons"]):
            out.append(says)
        if record["clause"] != clause:
            out.append("the door's record %s names the clause %s and the contract has %s for this action" % (name[:12], record["clause"], clause))
        if extra:
            own[name] = extra
    return out, own


REPO = "https://github.com/ogasurfproject-jpg/horizon-shield"
WORKFLOW = REPO + "/.github/workflows/seki-heartbeat.yml@refs/heads/main"
ATTEST_WITHIN = 3 * 3600        # seconds from the start of the run to its entry in Rekor


def attested(run_bytes, ran_at, bundle, workflow=WORKFLOW, name="RUN.json"):
    """(problems, facts) of the bundle GitHub's runner made of a RUN.json: which run signed these bytes, and when.
    ../log-witness-v0 reads its own files with it, under another workflow and name."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    try:
        env, tlog = bundle["dsseEnvelope"], bundle["verificationMaterial"]["tlogEntries"][0]
        payload, kind = base64.b64decode(env["payload"]), env["payloadType"].encode()
        der = base64.b64decode(bundle["verificationMaterial"]["certificate"]["rawBytes"])
        named, statement = fulcio_fields(der), json.loads(payload)
        entry = json.loads(base64.b64decode(tlog["canonicalizedBody"]))["spec"]
        pem = base64.b64decode(entry["signatures"][0]["verifier"]).decode("ascii")
        logged = base64.b64decode("".join(x for x in pem.splitlines() if "-----" not in x))
        at, signature = int(tlog["integratedTime"]), base64.b64decode(env["signatures"][0]["sig"])
        digests = [s["digest"]["sha256"] for s in statement["subject"] if s["name"] == name]
    except (KeyError, IndexError, TypeError, ValueError) as e:
        return ["the attestation of the agent's account cannot be read (%s)" % type(e).__name__], None
    out = []
    want = {"issuer": "https://token.actions.githubusercontent.com", "runnerEnvironment": "github-hosted",
            "sourceRepositoryURI": REPO, "buildConfigURI": workflow, "buildSignerURI": workflow}
    out += ["the attestation names another %s" % k for k in want if named.get(k) != want[k]]
    if digests != [sha256(run_bytes)]:
        out.append("the attestation is about other bytes than the agent's account")
    if entry["payloadHash"] != {"algorithm": "sha256", "value": sha256(payload)} or logged != der:
        out.append("the attestation is not the one in its Rekor entry")
    try:
        x509.load_der_x509_certificate(der).public_key().verify(
            signature, b"DSSEv1 %d %s %d %s" % (len(kind), kind, len(payload), payload), ec.ECDSA(hashes.SHA256()))
    except Exception:
        out.append("the attestation is not signed with the key of its certificate")
    if not 0 <= at - when(ran_at) <= ATTEST_WITHIN:
        out.append("the attestation was not entered in Rekor within %d hours of the calls" % (ATTEST_WITHIN // 3600))
    return out, {"run": named.get("runInvocationURI"), "commit": named.get("sourceRepositoryDigest"), "rekor_log_index": int(tlog["logIndex"]),
                 "entered_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at))}


def attestations(names, root):
    """({run: what its bundle says, or None when it has none}, problems) of these runs."""
    facts, out = {}, []
    for name in names:
        path = os.path.join(root, name, "RUN.json")
        facts[name] = None
        if os.path.isfile(path + ".sigstore.json"):
            with open(path, "rb") as f:
                body = f.read()
            found, facts[name] = attested(body, json.loads(body)["ran_at"], read_bundle(path + ".sigstore.json"))
            out += ["%s: %s" % (name, p) for p in found]
    return facts, out


# ------------------------------------------------------------------------------------------- reading one day
def http_get(url, tries=3, wait=8):
    """The body of a public GET, or None for 404. Asked again on anything else; NotRead when it does not answer."""
    why = ""
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"user-agent": UA}), timeout=40) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            why = "HTTP %d" % e.code
        except Exception as e:
            why = type(e).__name__
        if i + 1 < tries:
            time.sleep(wait)
    raise NotRead("%s: %s" % (url, why))


def get_json(get, url):
    body = get(url)
    if body is None:
        raise NotRead("%s: HTTP 404" % url)
    try:
        return json.loads(body), body
    except ValueError:
        raise NotRead("%s: not JSON" % url)


def read_log(day, get):
    """(texts of the lines, the head) of the store's day, as the gateway serves them."""
    head, _ = get_json(get, "%s/seki/log/head?store=%s&day=%s" % (GATEWAY, STORE, day))
    texts, after = [], 0
    while True:
        page, _ = get_json(get, "%s/seki/log/lines?store=%s&day=%s&after=%d&limit=1000" % (GATEWAY, STORE, day, after))
        texts += page["lines"]
        if not page.get("next") or not page["lines"]:
            return texts, head
        after = json.loads(page["lines"][-1])["n"]


def day_record_problems(day, head, get):
    """(problems, sha256 of the day's tasuki-day record): the record names the head this day has now."""
    body = get(DAY_RECORD % day)
    if body is None:
        raise NotRead("there is no tasuki-day record of %s yet" % day)
    stores = [s for s in json.loads(body)["layers"]["gateway"]["stores"] if s["store"] == STORE]
    same = len(stores) == 1 and all(stores[0].get(k) == head.get(k) for k in ("closed", "head", "records", "declaration_sha256"))
    return ([] if same else ["the tasuki-day record of the day names another head of the log"]), sha256(body)


def runs_of(day, root):
    """The agent's runs that began in this UTC day, oldest first: [(name, RUN.json)]."""
    out = []
    for name in sorted(os.listdir(root)):
        path = os.path.join(root, name, "RUN.json")
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                run = json.load(f)
            if (run.get("ran_at") or "")[:10] == day and run.get("store") == STORE:
                out.append((name, run))
    return sorted(out, key=lambda x: x[1]["ran_at"])


def kept_files(names, root):
    """({sha256: signed request}, {sha256: bytes of the door's record}) of these runs."""
    kept, records = {}, {}
    for name in names:
        for f in sorted(os.listdir(os.path.join(root, name))):
            with open(os.path.join(root, name, f), "rb") as g:
                body = g.read()
            if re.match(r"^request_[a-z]+\.json\Z", f):
                kept[sha256(body)] = json.loads(body)
            elif re.match(r"^admission_[a-z]+\.json\Z", f):
                records[sha256(body)] = body
    return kept, records


def read_batches(day, get, most=400):
    """{sha256 of an admission: [entry numbers]} over the ledger's batches made since the day began, newest first."""
    start = when(day + "T00:00:00Z")
    top, _ = get_json(get, LEDGER + "/ledger/head")
    out = {}
    for n in range(top["n"], max(0, top["n"] - most), -1):
        body = get("%s/ledger/%d?format=raw" % (LEDGER, n))
        try:
            entry = json.loads(body) if body else {}
        except ValueError:
            continue                    # an entry that is not JSON lists no record
        if not isinstance(entry, dict) or not isinstance(entry.get("anchored_at"), str):
            continue
        if when(entry["anchored_at"]) < start:
            return out
        for row in entry.get("records") or []:
            if isinstance(row, dict) and row.get("record_schema") == "a2a-admission-v0":
                out.setdefault(row["canonical_sha256"], []).append(n)
    raise NotRead("the ledger's entries of %s were not reached within %d entries" % (day, most))


def unnamed_problems(listings, known, contract_digest, get):
    """Records of the door under this contract that the ledger lists since the day began and that no run names."""
    out = []
    for digest, entries in listings.items():
        if digest in known:
            continue
        answer, _ = get_json(get, "%s/admission/%s" % (LEDGER, digest))
        text = answer.get("record_canonical") or ""
        if sha256(text.encode("utf-8")) != digest:
            raise NotRead("the ledger's admission %s is not the bytes of its name" % digest[:12])
        if (json.loads(text).get("contract_ref") or {}).get("contract_sha256") == contract_digest:
            out.append("the ledger lists %s of the door in entry %s, and no run of the agent names it" % (digest[:12], entries))
    return out


def headers_of(records, root, get):
    """{height: 80 bytes} of the blocks these records name. This repository holds full thousands (view-chunks); a newer
    block is asked of an explorer. The record states the SHA-256 of the header, so one explorer that gives these bytes is
    enough; one that gives others is passed over, and a block nobody gives leaves the day open."""
    named = {}
    for body in records.values():
        seen = json.loads(body)["chain_view"]
        named.setdefault(seen["height"], set()).add(seen["header_sha256"])
    out = {}
    for name in sorted(os.listdir(root)):
        m = re.match(r"^([0-9]+)-([0-9]+)\.json\Z", name)
        if m and any(int(m.group(1)) <= h <= int(m.group(2)) for h in named):
            with open(os.path.join(root, name), encoding="utf-8") as f:
                out.update({r["height"]: bytes.fromhex(r["hex"]) for r in json.load(f)["headers"] if r["height"] in named})
    for height in sorted(set(named) - set(out)):
        got, why = {}, []
        for source, base in SOURCES.items():
            try:
                got[source] = fetch_source(base, height, height, lambda url: (get(url) or b"").decode("utf-8"))[height]
            except Exception as e:
                why.append("%s: %s" % (source, str(e)[:120]))
                continue
            if sha256(got[source]) in named[height]:
                break
        if not got:
            raise NotRead("no explorer gave the header of block %d (%s)" % (height, "; ".join(why)))
        out[height] = next((h for h in got.values() if sha256(h) in named[height]), next(iter(got.values())))
    return out


def read_day(day, get=http_get, runs=None, chunks=None):
    """The result of one closed day, as written to accounts/<day>.json."""
    runs, chunks = runs or os.path.join(HERE, "runs"), chunks or os.path.join(HERE, "view-chunks")
    from heartbeat import MISMATCH_NOTE, PAYLOAD
    with open(CONTRACT, encoding="utf-8") as f:
        contract = json.load(f)
    with open(os.path.join(RECORDED, "seki-door.json"), encoding="utf-8") as f:
        door_key = json.load(f)["public_key_ed25519_b64"]
    digest = contract_sha256(contract)
    texts, head = read_log(day, get)
    lines = [json.loads(t) for t in texts]
    found = chain_problems(texts, lines, head)
    more, record_sha256 = day_record_problems(day, head, get)
    found += more
    mine = runs_of(day, runs)
    result = {"schema": SCHEMA, "utc_day": day, "store": STORE, "read_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
              "contract_sha256": digest, "tasuki_day_sha256": record_sha256, "runs": [n for n, _ in mine], "head": head, "lines": texts}
    late = [n for n, r in mine if r["ran_at"][11:16] >= "23:30"]
    if late or any(r.get("contract_sha256") != digest for _n, r in mine):
        why = "the run %s may have gone past midnight" % late[0] if late else "a run is under another contract"
        return dict(result, result="not_compared", problems=[why])
    kept, records = kept_files([n for n, _ in mine], runs)
    listings = read_batches(day, get)
    known = {c.get("record_sha256") for n in os.listdir(runs) if os.path.isfile(os.path.join(runs, n, "RUN.json"))
             for c in json.load(open(os.path.join(runs, n, "RUN.json"), encoding="utf-8"))["calls"]}
    headers = headers_of(records, chunks, get)
    signed, more = attestations([n for n, _ in mine], runs)
    found += more
    found += agent_problems([r for _n, r in mine], kept, PAYLOAD, records, lines, contract, MISMATCH_NOTE)
    found += door_problems(records, listings, headers, lines, contract, door_key)
    found += unnamed_problems(listings, known, digest, get)
    more, own = decision_problems(records, kept.values(), contract)
    found += more
    return dict(result, calls=sum(len(r["calls"]) for _n, r in mine), request_lines=sum(x["kind"] == "request" for x in lines),
                door_records={d: listings.get(d, []) for d in sorted(records)},
                headers={str(h): headers[h].hex() for h in sorted(headers)}, agent_attested=signed,
                own_reasons=own, result="differ" if found else "agree", problems=found)


def closed_days(last, now):
    today = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).date()
    days = [(today - datetime.timedelta(days=i)).isoformat() for i in range(last, 0, -1)]
    return [d for d in days if d >= FIRST_DAY]


def once(get):
    """get, asked once for each address in one run: the days share the ledger's entries."""
    kept = {}

    def ask(url):
        if url not in kept:
            kept[url] = get(url)
        return kept[url]
    return ask


def write(path, result):
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(result, indent=1, ensure_ascii=False) + "\n")


def check(days, out, get=http_get, now=None, **where):
    """Read these closed days. A day is written once it agrees. One that differs, or that could not be read OPEN_DAYS after
    it began, is an error once; it is read again while it is among the days."""
    now, bad, get = time.time() if now is None else now, 0, once(get)
    os.makedirs(out, exist_ok=True)
    for day in days:
        path = os.path.join(out, day + ".json")
        old = json.load(open(path, encoding="utf-8")) if os.path.isfile(path) else None
        if old and old["result"] in ("agree", "not_compared"):
            print("%s: %s (read %s)" % (day, old["result"], old["read_at"]))
            continue
        try:
            new = read_day(day, get, **where)
        except NotRead as e:
            age = int((now - when(day + "T00:00:00Z")) // 86400)
            print("%s: not read, %s" % (day, e))
            if age >= OPEN_DAYS and not old:
                write(path, {"schema": SCHEMA, "utc_day": day, "store": STORE, "read_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                             "result": "not_read", "problems": [str(e)]})
                print("::error::%s is %d days old and could not be read" % (day, age))
                bad = 1
            continue
        print("%s: %s, %d calls, %d request lines, %d records of the door%s" % (
            day, new["result"], new.get("calls", 0), new.get("request_lines", 0), len(new.get("door_records", {})),
            "".join("\n  " + p for p in new["problems"])))
        if old and old["problems"] == new["problems"]:
            continue                    # said before, and nothing new
        write(path, new)
        if new["result"] == "differ":
            print("::error::%s: the three accounts differ" % day)
            bad = 1
    return bad


def decisions(root):
    """Every decision of the door that runs/ holds, made again from the contract it names: (exit code, what to print)."""
    from heartbeat import CONTRACT_PATHS
    contracts = {}
    for path in CONTRACT_PATHS:
        with open(path, encoding="utf-8") as f:
            contract = json.load(f)
        contracts[contract_sha256(contract)] = contract
    out, count, days, alone = [], {}, 0, []
    for name in sorted(os.listdir(root)):
        if not os.path.isfile(os.path.join(root, name, "RUN.json")):
            continue
        kept, records = kept_files([name], root)
        nonces, days = {r["nonce"] for r in kept.values()}, days + 1
        for digest, body in records.items():
            record = json.loads(body)
            contract = contracts.get(record["contract_ref"]["contract_sha256"])
            if contract is None or record["action_ref"]["nonce"] not in nonces:
                out.append("%s: the contract or the request of the record %s is not here" % (name, digest[:12]))
                continue
            problems, own = decision_problems({digest: body}, kept.values(), contract)
            out += ["%s: %s" % (name, p) for p in problems]
            count[record["decision"]] = count.get(record["decision"], 0) + 1
            alone += ["%s %s: %s, %s" % (name, record["decision"], digest[:12], ", ".join(r)) for r in own.values()]
    say = ["%d decisions of %d days made again from their contracts: %s" % (sum(count.values()), days, ", ".join("%s %d" % x for x in sorted(count.items())))]
    say += ["%d of them name a reason of the door's own policy, which cannot be made again here:" % len(alone)] + ["  " + x for x in alone]
    return (1 if out else 0), say + (["DIFFERS  " + x for x in out] or ["DECISIONS_OK"])


# ------------------------------------------------------------------------------------------- the offline test
def selftest():
    """The recorded day 2026-12-22, served by a fake network, and changed copies of it."""
    import contextlib
    import io
    import shutil
    import tempfile
    day, bad, real_check = "2026-12-22", 0, globals()["check"]

    def say(ok, text):
        nonlocal bad
        bad += not ok
        print("%s  %s" % ("ok  " if ok else "FAIL", text))

    def load(*path):
        with open(os.path.join(*path), "rb") as f:
            return f.read()

    kept = os.path.join(HERE, "..", "survive-v0", "kept")
    served, head = json.loads(load(RECORDED, "lines.json"))["lines"], json.loads(load(RECORDED, "head.json"))
    raw = {n: load(kept, "ledger", "%d.raw" % n) for n in range(540, 572)}

    def forged(change):
        """(texts, head) of the log with its lines changed and everything after written again to fit."""
        lines, previous, new = [json.loads(t) for t in served], "0" * 64, {}
        change(lines)
        for i, line in enumerate(lines, 1):
            old = line["record_sha256"]
            line.update(n=i, prev_record_sha256=previous)
            if "request_record_sha256" in line:
                line["request_record_sha256"] = new.get(line["request_record_sha256"], line["request_record_sha256"])
            previous = line["record_sha256"] = sha256(canonical({k: v for k, v in line.items() if k != "record_sha256"}).encode())
            new[old] = previous
        return [canonical(x) for x in lines], dict(head, head=previous, records=len(lines))

    def network(texts=served, top=head, named=None, entries=raw, gone=()):
        asked = []

        def get(url):
            asked.append(url)
            if any(g in url for g in gone):
                return None
            if "/seki/log/head?" in url:
                return json.dumps(top).encode()
            if "/seki/log/lines?" in url:
                after = int(re.search(r"after=([0-9]+)", url).group(1))
                page = texts[after:after + 10]
                return json.dumps({"lines": page, "next": after + 10 if after + 10 < len(texts) else None}).encode()
            if "/tasuki-day/" in url:
                return json.dumps({"layers": {"gateway": {"stores": [dict(named or top)]}}}).encode()
            if url.endswith("/ledger/head"):
                return json.dumps({"n": max(entries)}).encode()
            m = re.search(r"/ledger/([0-9]+)\?format=raw", url)
            if m:
                return entries[int(m.group(1))]
            return json.dumps({"record_canonical": load(kept, "objects", url.rsplit("/", 1)[1]).decode("utf-8")}).encode()
        get.asked = asked
        return get

    with tempfile.TemporaryDirectory() as td:
        runs = os.path.join(td, "runs")
        for d in ("2026-12-21", "2026-12-22"):
            shutil.copytree(os.path.join(HERE, "runs", d), os.path.join(runs, d))

        def read(get, where=runs):
            return read_day(day, get, runs=where)

        r = read(network())
        say(r["result"] == "agree" and (r["calls"], r["request_lines"], len(r["door_records"])) == (8, 8, 6)
            and all(v == [565] for v in r["door_records"].values()) and r["lines"] == served, "the recorded day agrees: %s" % r["problems"])

        def cut(*numbers):
            def change(ls):
                for n in sorted(numbers, reverse=True):
                    del ls[n - 1]
            return change

        def put(n, **members):
            return lambda ls: ls[n - 1].update(members)

        def door_for_22(ls):
            ls.insert(22, dict(ls[19], door_record_sha256=sha256(b"never signed"), request_record_sha256=ls[21]["record_sha256"]))

        for text, change, want in (
                ("a log that leaves out a whole call", cut(22, 23), "the agent made 8 calls and the log has 7"),
                ("a log that leaves out a decision of the door", cut(20), "0 lines of the log name the door's record"),
                ("a log that adds a decision the door did not make", door_for_22, "there is no record of it"),
                ("a log with another decision", put(20, decision="admit"), "give different decisions"),
                ("a log with another status", put(23, status=402), "differ on status"),
                ("a log with another error for the scene", put(23, error="insufficient_tickets"), "differ on error"),
                ("a log with another body", put(19, body_sha256=sha256(b"another")), "is not the one the agent sent"),
                ("a log with another body for the scene", put(22, body_sha256=sha256(b"another")), "the body of line 22 is not the one the agent sent"),
                ("a log with another report", put(15, body_sha256=sha256(b"another")), "differ on the report"),
                ("a log with a time before the block the record names", put(20, at="2026-12-22T09:00:00.000Z"), "is older than the block"),
                ("a log with a request nobody made", lambda ls: ls.extend([dict(ls[21], at="2026-12-22T23:00:00.000Z")]), "the agent made 8 calls and the log has 9")):
            texts, top = forged(change)
            found = read(network(texts, top))["problems"]
            hit = [p for p in found if want in p]
            say(bool(hit), "%s: %s" % (text, hit[0] if hit else "NOT NOTICED %s" % found[:2]))

        texts, top = forged(put(23, balance=1))
        found = read(network(texts, top, named=head))["problems"]
        say(found == ["the tasuki-day record of the day names another head of the log"], "a log changed after the day was recorded: %s" % found)
        found = read(network(served[:-1] + [served[-1].replace("21:20:58", "21:20:59")]))["problems"]
        say("line 23 is not the next of the chain" in found, "a line changed and nothing written again: %s" % found[:1])

        # the ledger lists a record of the door under this contract that no run names (the runs of 2026-12-21 are not here)
        only = os.path.join(td, "only")
        shutil.copytree(os.path.join(runs, "2026-12-22"), os.path.join(only, "2026-12-22"))
        found = read(network(), only)["problems"]
        say(sum("no run of the agent names it" in p for p in found) == 3, "records of the door that no run names: 3 of them")
        # and one listed twice
        twice = dict(raw)
        twice[572] = raw[565]
        found = read(network(entries=twice))["problems"]
        say(sum("is listed 2 times" in p for p in found) == 6, "a batch listed twice is noticed")

        # a call the door could not read the chain for: the same body again, one more request line and a 503
        again = os.path.join(td, "again")
        shutil.copytree(runs, again)
        path = os.path.join(again, "2026-12-22", "RUN.json")
        run = json.loads(load(path))
        run["calls"][0]["chain_view_retries"] = [{"at": "2026-12-22T21:20:14Z", "why": "test"}]
        with open(path, "w", encoding="utf-8") as f:
            json.dump(run, f)

        def one_more(ls):
            q = dict(ls[12], record_sha256=sha256(b"first try"))
            a = dict(ls[14], request_record_sha256=q["record_sha256"], status=503, error="chain_view_unavailable", tickets_spent=None,
                     admission_sha256=None, body_sha256=sha256(b"503"), record_sha256=sha256(b"first answer"))
            ls[12:12] = [q, a]
        r = read(network(*forged(one_more)), again)
        say(r["result"] == "agree", "a call sent again after a 503 agrees: %s" % r["problems"])
        r = read(network(*forged(one_more)))
        say(r["result"] == "differ", "the same log without the agent's word for the first try does not")

        # each decision made again from the contract: a door that signs another one is seen, also when every signature holds
        requests, records = kept_files(["2026-12-22"], runs)
        with open(CONTRACT, encoding="utf-8") as f:
            contract = json.load(f)
        say(decision_problems(records, requests.values(), contract) == ([], {}), "the six decisions of the day are the contract's")

        def signs(service, **members):
            path = "admission_%s.json" % service
            record = dict(json.loads(load(runs, "2026-12-22", path)), **members)
            return decision_problems({"f" * 64: json.dumps(record).encode()}, requests.values(), contract)
        for text, got, want in (
                ("a refusal of what the contract allows, with a reason of the contract", signs("report", decision="refuse", reasons=["outside_grant"]), True),
                ("a refusal of what the contract allows, with no reason but the grant", signs("report", decision="refuse"), True),
                ("a refusal that names only a mark", signs("report", decision="refuse", reasons=["content_off_topic"]), True),
                ("an admission of what the contract prohibits", signs("compare", decision="admit", reasons=["within_grant"]), True),
                ("a refusal for another reason than the contract's", signs("compare", reasons=["contract_expired"]), True),
                ("a refusal that names another clause", signs("compare", clause="grant.prohibited_actions[0]"), True),
                ("a refusal because the request is past its own height", signs("report", decision="refuse", reasons=["contract_expired"], chain_view={
                    "height": max(r["expiry_height"] for r in requests.values()) + 1, "header_sha256": "0" * 64}), False),
                ("the same refusal before that height", signs("report", decision="refuse", reasons=["contract_expired"]), True),
                ("a refusal by the door's own content check", signs("report", decision="refuse", reasons=["content_flagged"]), False)):
            say(bool(got[0]) == want and got[1] == ({"f" * 64: ["content_flagged"]} if "own content check" in text else got[1] if want else {}),
                "%s: %s" % (text, got[0][:1] or ("listed as the door's own" if got[1] else "the contract's")))

        # the scene's request, kept since 2026-12-29: its body is rebuilt too (signed here with a key of the test)
        from heartbeat import MISMATCH_NOTE, PAYLOAD
        request = json.loads(load(RECORDED, "agent", "line_19_compare.json"))
        with open(CONTRACT, encoding="utf-8") as f:
            contract = json.load(f)
        body = json.loads(body_of("compare", request, contract, PAYLOAD, MISMATCH_NOTE))
        say(body["note"] == MISMATCH_NOTE and body["seki"]["content"] == PAYLOAD["compare"] and list(body) == ["note", "seki"],
            "the body of the scene mismatch differs from its content in the note only")

        # a block newer than the full thousands the repository holds is asked of the explorers
        empty = os.path.join(td, "chunks")
        os.makedirs(empty)
        view = {h["height"]: bytes.fromhex(h["hex"]) for h in json.loads(load(RECORDED, "header_view.json"))["headers"]}

        def fields(h, **other):
            b = view[h]
            f = {"height": h, "version": int.from_bytes(b[:4], "little", signed=True), "previousblockhash": b[4:36][::-1].hex(),
                 "merkle_root": b[36:68][::-1].hex(), "timestamp": int.from_bytes(b[68:72], "little"),
                 "bits": int.from_bytes(b[72:76], "little"), "nonce": int.from_bytes(b[76:], "little")}
            f["id"] = hashlib.sha256(hashlib.sha256(b).digest()).digest()[::-1].hex()
            return dict(f, **other)

        def explorers(first, second):
            ledger = network()

            def get(url):
                m = re.search(r"/api/blocks/([0-9]+)\Z", url)
                if not m:
                    return ledger(url)
                answer = (first if url.startswith(SOURCES["blockstream"]) else second)(int(m.group(1)))
                if answer is None:
                    raise NotRead("test: no answer")
                return json.dumps([answer]).encode()
            return get
        right, down = fields, lambda h: None

        def another(h):
            return dict(fields(h + 1), height=h)        # the header of the next block under this height
        for text, get, want in (("one explorer that does not answer", explorers(down, right), "agree"),
                                ("one explorer that gives another block", explorers(another, right), "agree"),
                                ("two that give another block", explorers(another, another), "differ")):
            r = read_day(day, get, runs=runs, chunks=empty)
            say(r["result"] == want and sorted(r["headers"]) == ["981127", "981226"], "%s: %s" % (text, r["result"]))
        try:
            read_day(day, explorers(down, down), runs=runs, chunks=empty)
            say(False, "no explorer at all leaves the day open")
        except NotRead as e:
            say("no explorer gave the header of block 981127" in str(e), "no explorer at all leaves the day open")

        # the agent's account signed on GitHub's runner: a real bundle, made by a trial of the step on 2026-12-29
        bundle = read_bundle(os.path.join(HERE, "fixtures", "RUN_2026-12-28.trial.sigstore.json"))
        account, trial = load(HERE, "runs", "2026-12-28", "RUN.json"), REPO + "/.github/workflows/trial-scene.yml@refs/heads/trial/scene"
        begun = "2026-12-29T08:10:00Z"
        bad_bundles = []
        for change in (lambda b: b["dsseEnvelope"].update(payload=base64.b64encode(base64.b64decode(b["dsseEnvelope"]["payload"]).replace(
                           b'"name":"RUN.json"', b'"name": "RUN.json"')).decode()),
                       lambda b: b["dsseEnvelope"]["signatures"][0].update(sig=base64.b64encode(b"0" * 70).decode()),
                       lambda b: b["verificationMaterial"].pop("tlogEntries")):
            copy = json.loads(json.dumps(bundle))
            change(copy)
            bad_bundles.append(attested(account, begun, copy, trial)[0])
        good, facts = attested(account, begun, bundle, trial)
        say(good == [] and facts["run"].endswith("/actions/runs/52478977590/attempts/1") and facts["entered_at"].startswith("2026-12-29T08:"),
            "an account signed on GitHub's runner: %s %s" % (good, facts))
        say(all(bad_bundles), "a statement, a signature or a log entry changed is noticed: %s" % [b[0] for b in bad_bundles])
        say(len(attested(account, begun, bundle)[0]) == 2 and attested(account + b" ", begun, bundle, trial)[0] == ["the attestation is about other bytes than the agent's account"]
            and attested(account, "2026-12-28T21:19:00Z", bundle, trial)[0] == ["the attestation was not entered in Rekor within 3 hours of the calls"],
            "another workflow, other bytes, and an entry long after the calls are noticed")
        shutil.copyfile(os.path.join(HERE, "fixtures", "RUN_2026-12-28.trial.sigstore.json"), os.path.join(again, "2026-12-22", "RUN.json.sigstore.json"))
        found = read(network(*forged(one_more)), again)
        say(found["result"] == "differ" and all("2026-12-22: the attestation" in p for p in found["problems"]), "a bundle of another run beside a day is noticed")

        # check(): written once, asked once; what differs is said once; what cannot be read is open, then an error
        def check(*a, **k):
            with contextlib.redirect_stdout(io.StringIO()):         # its ::error:: lines are not this test's
                return real_check(*a, **k)

        out, noon = os.path.join(td, "accounts"), when("2026-12-23T12:00:00Z")
        get = network()
        first = check([day], out, get, noon, runs=runs)
        asked = len(get.asked)
        say(len(get.asked) == len(set(get.asked)), "one address is asked once in a run")
        say(first == 0 and check([day], out, get, noon, runs=runs) == 0 and len(get.asked) == asked, "a day that agrees is written once and not asked for again")
        os.unlink(os.path.join(out, day + ".json"))
        texts, top = forged(cut(20))
        wrong = network(texts, top)
        say([check([day], out, wrong, noon, runs=runs) for _ in range(2)] == [1, 0], "a day that differs is an error once")
        say(check([day], out, network(), noon, runs=runs) == 0 and json.loads(load(out, day + ".json"))["result"] == "agree", "and is read again while it is among the days")
        os.unlink(os.path.join(out, day + ".json"))
        missing = network(gone=("/tasuki-day/",))
        say(check([day], out, missing, noon, runs=runs) == 0 and not os.listdir(out), "a day whose record is not there yet stays open")
        late = noon + 2 * 86400
        say([check([day], out, missing, late, runs=runs) for _ in range(2)] == [1, 0], "and is an error, once, when it is still open after %d days" % OPEN_DAYS)
        say(check([day], out, network(), late, runs=runs) == 0 and json.loads(load(out, day + ".json"))["result"] == "agree", "and is still read when it can be")
        say(closed_days(3, noon) == ["2026-12-21", "2026-12-22"] and closed_days(1, when("2027-01-01T00:00:00Z")) == ["2026-12-31"], "the closed days")
    print("ACCOUNTS_SELFTEST_OK" if not bad else "ACCOUNTS_SELFTEST_FAILED")
    return 1 if bad else 0


def main():
    ap = argparse.ArgumentParser(description="three accounts of a closed UTC day of the SEKI heartbeat, read against each other")
    ap.add_argument("command", nargs="?", choices=["check", "decisions"])
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--last", type=int, default=14)
    ap.add_argument("--day", action="append", help="this closed day instead of the last ones (may be given more than once)")
    ap.add_argument("--out", default=os.path.join(HERE, "accounts"))
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if a.command == "decisions":
        rc, text = decisions(os.path.join(HERE, "runs"))
        print("\n".join(text))
        return rc
    if a.command != "check":
        ap.error("check, decisions or --selftest")
    return check(a.day or closed_days(a.last, time.time()), a.out)


if __name__ == "__main__":
    sys.exit(main())
