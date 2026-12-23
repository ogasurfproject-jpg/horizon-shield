#!/usr/bin/env python3
"""nenrin-survive-v0: rebuild yesterday's ledger history without the operator.

The claim this tests: if The HORIZONs Co., Ltd. and every host it runs disappeared tomorrow, a stranger could
still rebuild the JIDEC ledger from copies held elsewhere and check it against Bitcoin alone.

A claim like that is worth nothing until someone tries it on a schedule and publishes the result. This file is
that attempt. It never talks to an operator host: every URL is checked against a list of operator names and a
short allowlist of custodians and block explorers before any connection is made, and in CI the operator names
are also sinkholed in /etc/hosts and a canary connection must fail.

    python3 survive.py drill --source swh    --out report.json   # copy from Software Heritage (preferred)
    python3 survive.py drill --source github --out report.json   # copy from a GitHub tarball (operator controlled)
    python3 survive.py drill --source dir:/path/to/mirror --out report.json   # your own copy (mirror-v0 layout)
    python3 survive.py precook --out drills/swh-cook-ahead.json   # ask the vault now for the next drill's copy
    python3 survive.py drill --source swh --ahead drills/swh-cook-ahead.json --out report.json
    python3 survive.py save --out drills/swh-save.json   # ask Software Heritage to archive the repository, once a day at most
    python3 survive.py drill --source github --explorer-cache /tmp/answers.json --out report.json   # a second drill of
        # the same run reuses the block roots both explorers served the first one (written there by the first drill)

What is checked, all from the copy plus two public block explorers:
  1. digests: sha256 of every ledger/<n>.raw equals the claim_sha256 of ledger/<n>.json
  2. chain: jidec-chain-v1 is recomputed over entries 1..N from the copy alone, and every stamped head a
     checkpoint or batch carries (ledger_head: n, entry_sha256, marker_sha256) must match the recomputation
  3. anchors: every ledger/<n>.ots is walked with the OpenTimestamps library; each Bitcoin attestation's
     merkle root must equal the block header's, as served by two explorers that must agree with each other.
     An entry whose blocks an explorer did not answer for is listed as unconfirmed: not counted, not a finding.
     0.2.4: when one of the two does not answer for a block, a third, https://mempool.emzy.de/api, is asked in its
     place (see SPARE). Two explorers that answer and differ are a finding, whichever two they are.

Dependencies: Python 3.8+, opentimestamps (pinned in requirements.txt). Nothing else.
"""
import argparse, datetime, email.utils, hashlib, io, json, os, socket, sys, tarfile, time, urllib.error, urllib.parse, urllib.request

SCHEMA = "nenrin-survive-drill-v0"
VERSION = "0.2.5"
# 2026-12-09: the copy this drill reads has to be the one THIS repository keeps. A fork that
# runs the keep job into itself but reads the canonical repository's copy compares two
# different ledgers: entry 469's proof was in the fork's kept/ and not yet in the
# canonical copy, and the drill reported the copy as disagreeing with itself.
REPO_SLUG = os.environ.get("DRILL_REPO", "ogasurfproject-jpg/horizon-shield")
REPO_ORIGIN = "https://github.com/" + REPO_SLUG
KEPT_PATH = "workers/hs-ledger/nenrin/survive-v0/kept"
OPERATOR_SUFFIXES = ("horizonshield.dev", "the-horizons-innovation.com", "oga-surf-project.workers.dev")
ALLOWED_HOSTS = ("archive.softwareheritage.org", "codeload.github.com", "blockstream.info", "mempool.space", "mempool.emzy.de")
EXPLORERS = ("https://blockstream.info/api", "https://mempool.space/api")
# 0.2.4 (2026-12-22). With two explorers and both required, one explorer that did not answer left every entry it did
# not answer for unconfirmed, and the drill was green with a warning (the same shape ots-nightly had until 12-22). The
# rule stays: an entry is confirmed when two explorers serve, for one of its blocks, the merkle root its proof needs,
# and any explorer that answers with another root is a finding, never outvoted. What is new is a third explorer run by
# another operator (ots-nightly and the ledger's door ask it too), asked for a block only when exactly one of the two
# answered: then the one that answered and the spare are the two. It is not asked when both answered (agreeing or
# not), nor when neither did (one answer cannot confirm).
SPARE = "https://mempool.emzy.de/api"
CANARY_HOST = "ledger.horizonshield.dev"
CHAIN_ROOT = "0" * 64
UA = "nenrin-survive-v0/" + VERSION + " (+" + REPO_ORIGIN + ")"


class Refused(Exception):
    pass


def host_of(url):
    return (urllib.parse.urlsplit(url).hostname or "").lower().rstrip(".")


def guard(url):
    """Refuse operator hosts by name, and anything that is not an allowed custodian or explorer."""
    h = host_of(url)
    if not url.startswith("https://"):
        raise Refused("not https: " + url)
    for s in OPERATOR_SUFFIXES:
        if h == s or h.endswith("." + s):
            raise Refused("operator host refused: " + h)
    if h not in ALLOWED_HOSTS:
        raise Refused("host not on the custodian/explorer allowlist: " + h)
    return url


def http_get(url, timeout=60, data=None, method=None):
    guard(url)
    req = urllib.request.Request(url, data=data, method=method, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def sha256hex(b):
    return hashlib.sha256(b).hexdigest()


# ---- canonical form and chain, identical to workers/hs-ledger/src/chain_v1.mjs --------------------------------
def canon(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def chain_body(entry, prev):
    b = {"n": entry["n"], "claim_sha256": entry["claim_sha256"], "prev_entry_sha256": prev}
    if isinstance(entry.get("schema"), str):
        b["schema"] = entry["schema"]
    if isinstance(entry.get("created_at"), str):
        b["created_at"] = entry["created_at"]
    return b


def entry_sha(entry, prev):
    return sha256hex(canon(chain_body(entry, prev)).encode("ascii"))


def marker_sha(n, head):
    return sha256hex(canon({"n": n, "schema": "jidec-head-v1", "prev_entry_sha256": head, "head": head}).encode("ascii"))


# ---- obtaining a copy without the operator --------------------------------------------------------------------
def copy_from_dir(path):
    return os.path.abspath(path), {"custodian": "local", "path": os.path.abspath(path), "operator_controlled": None}


def _extract_subdir(tgz_bytes, want_suffix, dest):
    os.makedirs(dest, exist_ok=True)
    root = None
    with tarfile.open(fileobj=io.BytesIO(tgz_bytes), mode="r:*") as tf:
        for m in tf.getmembers():
            name = m.name.lstrip("./")
            i = name.find(want_suffix)
            if i < 0 or not (m.isfile() or m.isdir()):
                continue
            rel = name[i + len(want_suffix):].lstrip("/")
            if ".." in rel.split("/"):
                continue
            out = os.path.join(dest, rel)
            if m.isdir():
                os.makedirs(out, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, "wb") as f:
                f.write(tf.extractfile(m).read())
            root = dest
    if root is None:
        raise RuntimeError("the archive does not contain " + want_suffix)
    return dest


def copy_from_github(work):
    url = "https://codeload.github.com/%s/tar.gz/refs/heads/main" % REPO_SLUG
    st, body = http_get(url, timeout=180)
    d = _extract_subdir(body, KEPT_PATH, os.path.join(work, "kept"))
    return d, {"custodian": "github", "url": url, "archive_sha256": sha256hex(body),
               "operator_controlled": True,
               "note": "the operator can delete this account; this source proves the copy's form, not its survival"}


SWH_API = "https://archive.softwareheritage.org/api/1"
# 2026-11-04: 48 h and three were too few. The drill of 11/04 saw only the request of 11/03 (still "new"); the
# request of 11/02 was found done at 12:46 UTC that day, at most 49 h after it was asked for, past the 48 h. Four
# days and five requests keep such a copy in reach; the report names its day either way.
AHEAD_MAX_AGE_S = 96 * 3600
AHEAD_KEEP = 5  # precook requests kept in the record (newest first), so a copy that finishes days late is still found


def swh_latest_kept(get=http_get):
    """The kept/ directory of the latest Software Heritage visit of the repository, as a swhid and its provenance."""
    o = urllib.parse.quote(REPO_ORIGIN, safe="")
    st, b = get("%s/origin/%s/visit/latest/?require_snapshot=true" % (SWH_API, o))
    visit = json.loads(b)
    snap_id = visit["snapshot"]
    st, b = get("%s/snapshot/%s/" % (SWH_API, snap_id))
    snap = json.loads(b)
    br = snap["branches"].get("HEAD") or snap["branches"].get("refs/heads/main")
    if br and br.get("target_type") == "alias":
        br = snap["branches"][br["target"]]
    rev = br["target"]
    st, b = get("%s/revision/%s/" % (SWH_API, rev))
    rv = json.loads(b)
    root_dir = rv["directory"]
    st, b = get("%s/directory/%s/%s/" % (SWH_API, root_dir, KEPT_PATH))
    ent = json.loads(b)
    if ent.get("type") != "dir":
        raise RuntimeError("%s is not a directory in the archived revision" % KEPT_PATH)
    return {"visit_date": visit.get("date"), "snapshot": snap_id, "revision": rev,
            "revision_date": rv.get("committer_date") or rv.get("date"), "directory": "swh:1:dir:" + ent["target"]}


BODY_KEEP = 600  # bytes of a vault answer kept in a record, as text


class VaultNotReady(RuntimeError):
    """The vault did not hand over a copy. Carries what each vault call answered, for the report."""
    def __init__(self, msg, trail):
        RuntimeError.__init__(self, msg)
        self.trail = trail


def _vault_call(get, url, data=None, method=None):
    """One vault call. An HTTP error status is returned as (code, body) instead of raised, so its code and body
    reach the record; a network error still raises."""
    try:
        st, b = get(url, data=data, method=method)
    except urllib.error.HTTPError as e:
        try:
            b = e.read() or b""
        except Exception:
            b = b""
        st = e.code
    try:
        info = json.loads(b)
        if not isinstance(info, dict):
            info = {}
    except (TypeError, ValueError):
        info = {}
    ans = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "method": method or "GET", "url": url,
           "http_status": st, "vault_id": info.get("id"), "status": info.get("status"),
           "body": (b or b"")[:BODY_KEEP].decode("utf-8", "replace"), "body_sha256": sha256hex(b or b"")}
    return st, b, info, ans


def _swh_fetch(work, info, cook, get=http_get):
    fu = info.get("fetch_url") or (cook + "raw/")
    if not fu.startswith("https://"):
        fu = "https://archive.softwareheritage.org" + fu
    st, tgz = get(fu, timeout=300)
    d = os.path.join(work, "kept")
    os.makedirs(d, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:*") as tf:
        for m in tf.getmembers():
            parts = m.name.split("/", 1)
            if len(parts) < 2 or not m.isfile() or ".." in parts[1].split("/"):
                continue
            out = os.path.join(d, parts[1])
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, "wb") as f:
                f.write(tf.extractfile(m).read())
    return d, sha256hex(tgz)


AHEAD_FIELDS = ("directory", "requested_at", "visit_date", "snapshot", "revision", "revision_date", "status_at_request", "answer")


def _utc(ts):
    try:
        return time.mktime(time.strptime(ts or "", "%Y-%m-%dT%H:%M:%SZ")) - time.timezone
    except (TypeError, ValueError):
        return None


def _ahead_list(path):
    """The precook requests in a record that are under four days old, newest first, one per directory. A record of
    the 2026-10-30 form (one request, no "recent") is read as a list of one."""
    try:
        with open(path, "rb") as f:
            a = json.loads(f.read())
    except (OSError, ValueError):
        return []
    if not isinstance(a, dict):
        return []
    items = a.get("recent") if isinstance(a.get("recent"), list) else [a]
    out, seen = [], set()
    for it in items:
        if not isinstance(it, dict) or not str(it.get("directory", "")).startswith("swh:1:dir:"):
            continue
        t = _utc(it.get("requested_at"))
        # a request older than four days is not used: a precook that kept failing must not pin the drill to an old copy
        if t is None or time.time() - t > AHEAD_MAX_AGE_S:
            continue
        out.append((t, it))
    out.sort(key=lambda x: -x[0])
    res = []
    for t, it in out:
        if it["directory"] in seen:
            continue
        seen.add(it["directory"])
        res.append(it)
    return res


def _read_ahead(path):
    """The newest usable precook request in a record, or None."""
    lst = _ahead_list(path)
    return lst[0] if lst else None


def _age_any(iso, now):
    """Hours from an ISO 8601 time with an offset (as Software Heritage writes it) to now, or None."""
    if not iso:
        return None
    try:
        d = datetime.datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        if d.tzinfo is None:
            d = d.replace(tzinfo=datetime.timezone.utc)
        return round((now - d.timestamp()) / 3600.0, 1)
    except ValueError:
        return None


def _copy_dates(kind, src, drill_t):
    """What day the copy is from, so a copy asked for on an earlier day is never reported as today's."""
    return {"kind": kind, "directory": src.get("directory"), "precooked_at": src.get("requested_at"),
            "visit_date": src.get("visit_date"), "revision": src.get("revision"), "revision_date": src.get("revision_date"),
            "revision_age_hours": _age_any(src.get("revision_date"), drill_t),
            "is_todays_visit": kind == "latest_visit"}


def copy_from_swh(work, wait_s=1800, ahead=None, get=http_get):  # 2026-10-02: 900 s ran out once while the vault queue was busy
    # 2026-10-30. The vault often had not started cooking within the 30 minutes (status "new", 8 times from 10/02
    # to 10/29). The previous drill asks for the next copy at its end (precook below).
    # 2026-11-03. Every vault call's code, id, status and the head of its body are kept (trail), on success in the
    # provenance and on failure in the report, so a day the vault does not move can be shown from the record alone.
    # 2026-11-04. From 10/29 to 11/03 the vault took more than a day to cook each request, and finished them later
    # (10/29 to 11/01 were done by 11/03). The record now keeps the precook requests of the last two days (four since 11/04). Today's
    # latest visit is asked for first; when it is not done at once, the newest earlier request that is done is used,
    # and the report names the day of that copy (copy.kind "cooked_ahead", precooked_at, revision_date). Only when
    # none is done does the drill wait for today's, as before.
    drill_t = time.time()
    trail = {}
    cands = _ahead_list(ahead) if ahead else []
    ca = {"requested_at": cands[0].get("requested_at"), "used": False, "directory": cands[0]["directory"],
          "candidates": len(cands)} if cands else None
    lk = swh_latest_kept(get)
    trail["directory"] = lk["directory"]
    cook = "%s/vault/flat/%s/" % (SWH_API, lk["directory"])
    st, b, info, trail["post"] = _vault_call(get, cook, data=b"", method="POST")
    if info.get("status") != "done" and cands:
        trail["ahead_get"] = []
        for c in cands:
            if c["directory"] == lk["directory"]:
                continue
            cu = "%s/vault/flat/%s/" % (SWH_API, c["directory"])
            try:
                _st, _b, ci, an = _vault_call(get, cu)
            except Exception as ex:
                ci, an = {}, {"url": cu, "error": "%s: %s" % (type(ex).__name__, str(ex)[:200])}
            trail["ahead_get"].append(an)
            if ci.get("status") == "done" and 200 <= _st < 300:
                d, tsha = _swh_fetch(work, ci, cu, get)
                return d, {"custodian": "software-heritage", "visit_date": c.get("visit_date"), "snapshot": c.get("snapshot"),
                           "revision": c.get("revision"), "directory": c["directory"], "archive_sha256": tsha,
                           "operator_controlled": False,
                           "cooked_ahead": {"requested_at": c.get("requested_at"), "used": True, "candidates": len(cands)},
                           "copy": _copy_dates("cooked_ahead", c, drill_t), "todays_visit": lk, "vault": trail}
    t0 = time.time(); polls = 0
    while True:
        if info.get("status") == "done":
            break
        if not (200 <= st < 300) or info.get("status") == "failed" or time.time() - t0 > wait_s:
            trail["polls"] = polls; trail["waited_s"] = int(time.time() - t0)
            raise VaultNotReady("Software Heritage vault did not finish: " + str(info.get("status") if 200 <= st < 300 else "http %s" % st),
                                dict(trail, cooked_ahead=ca))
        time.sleep(15)
        st, b, info, trail["last_get"] = _vault_call(get, cook)
        polls += 1
        if polls % 8 == 0:
            log("copy: the vault says %s after %d s" % (info.get("status") if 200 <= st < 300 else "http %s" % st, time.time() - t0))
    trail["polls"] = polls; trail["waited_s"] = int(time.time() - t0)
    d, tsha = _swh_fetch(work, info, cook, get)
    prov = {"custodian": "software-heritage", "visit_date": lk["visit_date"], "snapshot": lk["snapshot"],
            "revision": lk["revision"], "directory": lk["directory"], "archive_sha256": tsha, "operator_controlled": False,
            "copy": _copy_dates("latest_visit", lk, drill_t), "vault": trail}
    if ca:
        prov["cooked_ahead"] = ca
    return d, prov


def precook(out, get=http_get):
    """Ask the vault to cook the latest visit's kept/ now, for the next drill. Does not wait. The record keeps this
    request on top (the 2026-10-30 fields, for readers of that form) and, in "recent", up to AHEAD_KEEP requests
    of the last four days, newest first."""
    prev = _ahead_list(out)
    lk = swh_latest_kept(get)
    cook = "%s/vault/flat/%s/" % (SWH_API, lk["directory"])
    st, b, info, ans = _vault_call(get, cook, data=b"", method="POST")
    # 2026-11-03: the answer itself (http code, vault id, the head of the body) is kept, not only its status
    rec = dict(lk, schema="nenrin-survive-precook-v0", requested_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
               status_at_request=info.get("status"), answer=ans)
    core = {k: rec.get(k) for k in AHEAD_FIELDS}
    rec["recent"] = [core] + [{k: p.get(k) for k in AHEAD_FIELDS} for p in prev if p["directory"] != lk["directory"]][:AHEAD_KEEP - 1]
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    return rec


# 0.2.5 (2026-12-23). Two workflows asked Software Heritage to archive this repository every day, each with a bare curl that
# did not say who was asking. From 2026-12-16 every one of those requests got HTTP 403 ("Forbidden access, please respect
# https://www.softwareheritage.org/legal/users-ethical-charter/"), neither step looked at the answer, and the copy stayed at
# 2026-12-15. In the same eight daily runs the vault request of this file (it carries UA, with the repository's address) was
# answered 200 every time. So the request is made here now: one place, once a day at most, saying who asks, with the answer
# kept. After a refusal it is not repeated for a week: a no is not something to knock on every day.
SAVE_EVERY_S = 20 * 3600
SAVE_REFUSED_WAIT_S = 7 * 86400


def save_request(out, get=http_get, now=None):
    """Ask Software Heritage to archive the repository as it is now, and keep what it answered in `out`. Returns (record,
    why it was not asked or None). Not asked again within SAVE_EVERY_S of a request it accepted, nor within
    SAVE_REFUSED_WAIT_S of one it refused (HTTP 4xx, or "rejected"). Anything else (429, 5xx, no answer) is asked again by
    the next run."""
    now = time.time() if now is None else now
    try:
        with open(out, encoding="utf-8") as f:
            prev = json.load(f)
        if not isinstance(prev, dict):
            prev = {}
    except (OSError, ValueError):
        prev = {}
    at = _utc(prev.get("asked_at"))
    age = now - at if at else None
    if age is not None and 0 <= age < SAVE_EVERY_S and prev.get("outcome") == "accepted":
        return prev, "already asked at %s, and accepted" % prev["asked_at"]
    if age is not None and 0 <= age < SAVE_REFUSED_WAIT_S and prev.get("outcome") == "refused":
        return prev, "refused with HTTP %s at %s; asked again a week after that" % ((prev.get("answer") or {}).get("http_status"), prev["asked_at"])
    url = "%s/origin/save/git/url/%s/" % (SWH_API, REPO_ORIGIN)
    try:
        st, b, info, ans = _vault_call(get, url, data=b"", method="POST")
    except (urllib.error.URLError, OSError) as e:
        st, info, ans = None, {}, {"url": url, "method": "POST", "http_status": None, "error": "%s: %s" % (type(e).__name__, str(e)[:200])}
    said = info.get("save_request_status")
    if st is not None and 200 <= st < 300 and said != "rejected":
        outcome = "accepted"
    elif said == "rejected" or (st is not None and 400 <= st < 500 and st != 429):
        outcome = "refused"
    else:
        outcome = "no_answer"
    asked = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))
    ans = {k: v for k, v in ans.items() if k not in ("vault_id", "status")}
    rec = {"schema": "nenrin-survive-save-v0", "origin": REPO_ORIGIN, "asked_at": asked, "outcome": outcome,
           "save_request_id": info.get("id"), "save_request_status": said, "answer": ans,
           "last_accepted_at": asked if outcome == "accepted" else prev.get("last_accepted_at")}
    with open(out, "w", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    return rec, None


# ---- checks -----------------------------------------------------------------------------------------------------
def load_entries(d):
    ld = os.path.join(d, "ledger")
    out = {}
    for name in os.listdir(ld) if os.path.isdir(ld) else []:
        if name.endswith(".json") and name[:-5].isdigit():
            with open(os.path.join(ld, name), "rb") as f:
                out[int(name[:-5])] = json.loads(f.read())
    return out


def check_digests(d, entries):
    ok, bad = 0, []
    for n in sorted(entries):
        p = os.path.join(d, "ledger", "%d.raw" % n)
        if not os.path.exists(p):
            bad.append({"n": n, "why": "raw_missing"}); continue
        with open(p, "rb") as f:
            h = sha256hex(f.read())
        if h != entries[n].get("claim_sha256"):
            bad.append({"n": n, "why": "digest_mismatch", "got": h}); continue
        ok += 1
    return {"ok": ok, "failed": bad}


def find_heads(v, found):
    if isinstance(v, dict):
        lh = v.get("ledger_head")
        if isinstance(lh, dict) and isinstance(lh.get("n"), int) and isinstance(lh.get("entry_sha256"), str):
            found.append(lh)
        for x in v.values():
            find_heads(x, found)
    elif isinstance(v, list):
        for x in v:
            find_heads(x, found)


def check_chain(d, entries):
    heads, top = {}, max(entries) if entries else 0
    prev, broken = CHAIN_ROOT, None
    for n in range(1, top + 1):
        e = entries.get(n)
        if not e or e.get("n") != n or not isinstance(e.get("claim_sha256"), str):
            broken = n; break
        prev = entry_sha(e, prev)
        heads[n] = prev
    stamped, results = [], []
    for n in sorted(entries):
        p = os.path.join(d, "ledger", "%d.raw" % n)
        try:
            with open(p, "rb") as f:
                rec = json.loads(f.read())
        except Exception:
            continue
        found = []
        find_heads(rec, found)
        for lh in found:
            stamped.append((n, lh))
    for carrier, lh in stamped:
        k = lh["n"]
        r = {"carried_by": carrier, "head_n": k}
        if k not in heads:
            r["result"] = "beyond_rebuilt_range"
        elif heads[k] != lh["entry_sha256"]:
            r["result"] = "entry_sha256_mismatch"
        elif isinstance(lh.get("marker_sha256"), str) and lh["marker_sha256"] != marker_sha(k, heads[k]):
            r["result"] = "marker_mismatch"
        else:
            r["result"] = "match"
        results.append(r)
    return {"rebuilt_through": (broken - 1) if broken else top, "broken_at": broken,
            "head": heads.get((broken - 1) if broken else top),
            "stamped_heads": results,
            "stamped_heads_matched": sum(1 for r in results if r["result"] == "match")}


# 2026-12-03: a second drill the same morning had 12 entries (heights 978405 to 978561) fail with
# merkle_root_not_confirmed_by_both_explorers, and the report did not say what either explorer had answered (most likely
# a rate limit after two drills within 30 minutes). An explorer that does not answer is now asked again, after the waits
# below, at most EXPLORER_TRIES times; the waits of one drill add up to at most EXPLORER_RETRY_BUDGET seconds, so an
# explorer that is down costs minutes, not hours. A failed entry says what each explorer answered for each height and
# which merkle root the proof needed.
# 2026-12-04: that was not enough. The drill of 12-04 04:23 UTC failed 19 entries (n 418 to 436): blockstream.info
# answered HTTP 429 for 10 heights, while mempool.space served for every one of them the root the proof needed. The run
# before it (03:17 UTC) never finished: its Software Heritage step ran until the job's 60 minutes were spent, with no
# line in the log to say where. And each drill of a run asked every height again, so the explorers were asked twice for
# the same blocks within minutes. Now one ExplorerSession per drill
#   - spaces its requests to each explorer EXPLORER_GAP seconds apart, each with a timeout of EXPLORER_TIMEOUT,
#   - honours Retry-After on 429 and 503 (up to RETRY_AFTER_MAX seconds, within EXPLORER_RETRY_BUDGET),
#   - asks the heights an explorer did not answer once more at the end, after a cool-down (the second pass),
#   - stops asking after EXPLORER_TIME_BUDGET seconds, so the explorers cannot hold a drill past its step, and
#   - with --explorer-cache, reuses a root that both explorers served, the same, to a drill of the same run within
#     EXPLORER_CACHE_MAX_AGE_S (a block header does not depend on which copy is being checked).
# An entry whose blocks an explorer did not answer for is reported as unconfirmed, with what each explorer answered. It
# is not confirmed (that still takes both explorers) and it is not a finding (nothing disagreed with the copy). An
# explorer that serves a root other than the one the proof needs is a finding, as before.
EXPLORER_TIMEOUT = 20
EXPLORER_GAP = 0.5
EXPLORER_TRIES = 3
EXPLORER_WAITS = (5, 20)
EXPLORER_RETRY_BUDGET = 240
RETRY_AFTER_MAX = 60
EXPLORER_COOLDOWN = 30
EXPLORER_TIME_BUDGET = 900
EXPLORER_CACHE_MAX_AGE_S = 6 * 3600
EXPLORER_CACHE_SCHEMA = "nenrin-survive-explorer-answers-v0"
QUIET = False
_sleep = time.sleep      # the tests put a clock of their own in these two
_clock = time.monotonic


def log(msg):
    """A progress line on stderr, so that a slow step says in the job log where it is."""
    if not QUIET:
        print(time.strftime("%H:%M:%SZ", time.gmtime()) + " " + msg, file=sys.stderr, flush=True)


def _error_text(ex):
    code = getattr(ex, "code", None)
    return "error: " + type(ex).__name__ + ("" if code is None else " %s" % code)


def _is_root(v):
    return isinstance(v, str) and len(v) == 64 and all(c in "0123456789abcdef" for c in v)


def _retry_after(ex):
    """The seconds an HTTP 429 or 503 asks for in Retry-After (a number, or an HTTP date), or None."""
    if getattr(ex, "code", None) not in (429, 503):
        return None
    h = getattr(ex, "headers", None)
    v = h.get("Retry-After") if h is not None else None
    if v is None:
        return None
    v = str(v).strip()
    if v.isdigit():
        return int(v)
    try:
        return max(0, int(email.utils.parsedate_to_datetime(v).timestamp() - time.time()))
    except (TypeError, ValueError, IndexError, OverflowError):
        return None


def _ranges(ns):
    """[418, 419, 420, 431] -> "418 to 420, 431" """
    out, ns = [], sorted(ns)
    i = 0
    while i < len(ns):
        j = i
        while j + 1 < len(ns) and ns[j + 1] == ns[j] + 1:
            j += 1
        out.append(str(ns[i]) if i == j else "%d to %d" % (ns[i], ns[j]))
        i = j + 1
    return ", ".join(out)


class ExplorerSession:
    """The two explorers as one drill asks them: paced, bounded in time, each height asked once and remembered."""

    def __init__(self, get=http_get, cache_path=None):
        self.get, self.cache_path = get, cache_path
        self.answers = {}        # height -> {explorer host: merkle root, or "error: ..."}
        self.last = {}           # explorer host -> clock at its last request
        self.t0 = _clock()
        self.retry_spent, self.retry_after_max = 0.0, 0
        self.requests = self.heights_asked = self.heights_reused = self.second_pass_heights = 0
        self.time_budget_spent = False
        self.rows, self.reusable, self.cache_note = {}, {}, None
        self.spare_asked = set()
        self._load()

    def _load(self):
        if not self.cache_path:
            return
        try:
            with open(self.cache_path, "rb") as f:
                c = json.loads(f.read())
        except FileNotFoundError:
            self.cache_note = "none yet"
            return
        except (OSError, ValueError) as ex:
            self.cache_note = "unreadable, not used (%s)" % type(ex).__name__
            return
        known, now = {host_of(b) for b in EXPLORERS + (SPARE,)}, time.time()
        rows = c.get("heights") if isinstance(c, dict) and c.get("schema") == EXPLORER_CACHE_SCHEMA else None
        for k, row in (rows.items() if isinstance(rows, dict) else []):
            if not (str(k).isdigit() and isinstance(row, dict) and isinstance(row.get("roots"), dict)):
                continue
            t, got = _utc(row.get("at")), row["roots"]
            vals = list(got.values())
            # only a root two explorers served, the same, not long ago, and nothing else in the row; else asked again
            if (t is None or now - t > EXPLORER_CACHE_MAX_AGE_S or not set(got) <= known or len(vals) < 2
                    or not all(_is_root(v) for v in vals) or len(set(vals)) != 1):
                continue
            self.rows[int(k)] = {"at": row["at"], "roots": dict(got)}
            self.reusable[int(k)] = dict(got)
        self.cache_note = "%d heights that two explorers answered for an earlier drill" % len(self.reusable)

    def save(self):
        if not self.cache_path:
            return
        try:
            tmp = self.cache_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"schema": EXPLORER_CACHE_SCHEMA, "heights": {str(h): self.rows[h] for h in sorted(self.rows)}}, f, sort_keys=True)
            os.replace(tmp, self.cache_path)
        except OSError as ex:
            log("explorer answers not saved (%s)" % type(ex).__name__)

    def out_of_time(self):
        if _clock() - self.t0 > EXPLORER_TIME_BUDGET:
            self.time_budget_spent = True
        return self.time_budget_spent

    def _get(self, host, url):
        gap = EXPLORER_GAP - (_clock() - self.last.get(host, float("-inf")))
        if gap > 0:
            _sleep(gap)
        try:
            return self.get(url, timeout=EXPLORER_TIMEOUT)
        finally:
            self.last[host] = _clock()
            self.requests += 1

    def ask(self, base, height, tries=EXPLORER_TRIES):
        """One explorer's merkle root of the block at height, or "error: ..." saying why there is none."""
        host, err = host_of(base), None
        for i in range(tries):
            if self.out_of_time():
                return err or "error: not asked (the explorer time budget of %d s was spent)" % EXPLORER_TIME_BUDGET
            try:
                st, h = self._get(host, "%s/block-height/%d" % (base, height))
                st, b = self._get(host, "%s/block/%s" % (base, h.decode().strip()))
                root = json.loads(b).get("merkle_root")
                root = root.strip().lower() if isinstance(root, str) else root
                return root if _is_root(root) else "error: no merkle_root in the answer"
            except Refused:
                raise
            except Exception as ex:
                err = _error_text(ex)
                wait = EXPLORER_WAITS[min(i, len(EXPLORER_WAITS) - 1)]
                ra = _retry_after(ex)
                if ra is not None:
                    self.retry_after_max = max(self.retry_after_max, ra)
                    wait = max(wait, min(ra, RETRY_AFTER_MAX))
                if i + 1 >= tries or self.retry_spent + wait > EXPLORER_RETRY_BUDGET:
                    break
                self.retry_spent += wait
                _sleep(wait)
        return err

    def roots(self, height):
        """What each explorer serves as the merkle root of the block at height (asked at most once in the first pass)."""
        if height in self.answers:
            return self.answers[height]
        if height in self.reusable:
            self.answers[height] = dict(self.reusable[height])
            self.heights_reused += 1
            return self.answers[height]
        self.answers[height] = {host_of(b): self.ask(b, height) for b in EXPLORERS}
        self._spare(height)
        self.heights_asked += 1
        self._keep(height)
        if self.heights_asked % 100 == 0:
            log("anchors: %d heights asked, %d reused, %d requests, %.0f s" % (self.heights_asked, self.heights_reused, self.requests, _clock() - self.t0))
        return self.answers[height]

    def _spare(self, height, tries=EXPLORER_TRIES):
        """Ask SPARE for this height when exactly one of the two explorers answered with a root (0.2.4)."""
        a = self.answers[height]
        if sum(1 for b in EXPLORERS if _is_root(a.get(host_of(b)))) != 1 or _is_root(a.get(host_of(SPARE))):
            return
        a[host_of(SPARE)] = self.ask(SPARE, height, tries=tries)
        self.spare_asked.add(height)

    def _keep(self, height):
        got = {k: v for k, v in self.answers[height].items() if _is_root(v)}
        if len(got) >= 2 and len(set(got.values())) == 1 and height not in self.rows:
            self.rows[height] = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "roots": got}
            if len(self.rows) % 25 == 0:
                self.save()

    def second_pass(self, heights):
        """Ask once more, after a cool-down, each explorer that did not answer for one of these heights."""
        todo = [h for h in sorted(heights) if any(not _is_root(v) for v in self.answers.get(h, {}).values())]
        if not todo or self.out_of_time():
            return
        cool = min(max(EXPLORER_COOLDOWN, self.retry_after_max), RETRY_AFTER_MAX)
        log("anchors: %d heights without an answer from an explorer; asking them again after %d s" % (len(todo), cool))
        _sleep(cool)
        for h in todo:
            if self.out_of_time():
                break
            for b in EXPLORERS:
                if not _is_root(self.answers[h].get(host_of(b))):
                    self.answers[h][host_of(b)] = self.ask(b, h, tries=2)
            self._spare(h, tries=2)
            self.second_pass_heights += 1
            self._keep(h)

    def report(self):
        return {"heights_asked": self.heights_asked, "heights_reused": self.heights_reused, "requests": self.requests,
                "second_pass_heights": self.second_pass_heights, "retry_waits_s": round(self.retry_spent, 1),
                "retry_after_max_s": self.retry_after_max, "seconds": round(_clock() - self.t0, 1),
                "time_budget_s": EXPLORER_TIME_BUDGET, "time_budget_spent": self.time_budget_spent,
                "earlier_answers": self.cache_note,
                "spare": {"explorer": host_of(SPARE), "asked_for": sorted(self.spare_asked),
                          "answered_for": sorted(h for h in self.spare_asked if _is_root(self.answers.get(h, {}).get(host_of(SPARE))))}}


def _judge(atts, answers):
    """("confirmed", block) for the lowest block for which two explorers answered and every explorer that answered serves
    the root the proof needs; ("finding", None) when an explorer served another root; ("unconfirmed", None) when fewer
    than two answered and nothing disagreed. 0.2.4: the two may be one of EXPLORERS and SPARE (see SPARE)."""
    differs = False
    for h, want in atts:
        roots = answers.get(h)
        if roots is None:
            continue
        vals = [v for v in roots.values() if _is_root(v)]
        if len(vals) >= 2 and all(v == want for v in vals):
            return "confirmed", h
        differs = differs or any(v != want for v in vals)
    return ("finding" if differs else "unconfirmed"), None


FRESH_PROOF_S = 6 * 3600   # 0.2.1: an entry made this recently may have no proof in the copy yet
# 0.2.3 (2026-12-10): a copy older than this is its own finding (copy_too_old), apart from the ledger's findings. A
# rebuilt old copy says nothing about the entries made since; on 12-09 the Software Heritage copy was 38.8 hours old
# and the drill was green on it. The verdict warns when one rebuilt copy is old, and is red when no rebuilt copy is new.
COPY_MAX_AGE_S = 36 * 3600
_wall = time.time           # the drill's wall clock (the tests set their own)


def _iso_ts(iso):
    """Seconds since the epoch of an ISO 8601 time with an offset or Z (as Software Heritage writes it), or None."""
    if not isinstance(iso, str) or not iso:
        return None
    try:
        d = datetime.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        return None
    return d.timestamp()


def copy_time(prov):
    """The time the copy was made, as (seconds, the field it came from), or (None, None).

    0.2.2: copy.revision_date (the commit the copy holds), or copy.visit_date when there is no revision date. A copy
    read straight from the branch (github, a local directory) has no copy time: it is as of the drill."""
    cp = prov.get("copy") if isinstance(prov, dict) else None
    if not isinstance(cp, dict):
        return None, None
    for k in ("revision_date", "visit_date"):
        t = _iso_ts(cp.get(k))
        if t is not None:
            return t, "copy." + k
    return None, None


def _age_s(entry, now):
    """Seconds from the entry's created_at to now, or None when created_at is missing or not a UTC time."""
    ca = entry.get("created_at") if isinstance(entry, dict) else None
    if not isinstance(ca, str) or not ca.endswith("Z"):
        return None
    try:
        t = datetime.datetime.fromisoformat(ca[:-1] + "+00:00").timestamp()
    except ValueError:
        return None
    return now - t


def check_anchors(d, entries, get=http_get, explorer_cache=None, now=None, copy_at=None, copy_basis=None):
    from opentimestamps.core.timestamp import DetachedTimestampFile
    from opentimestamps.core.serialize import StreamDeserializationContext
    from opentimestamps.core.notary import BitcoinBlockHeaderAttestation
    confirmed, pending, failed, unconfirmed, atts, not_yet_kept = [], [], [], [], {}, []
    now = _wall() if now is None else now
    for n in sorted(entries):
        p = os.path.join(d, "ledger", "%d.ots" % n)
        if not os.path.exists(p):
            # 0.2.1: the ledger stamps every hour and the copy keeps the proofs after that, so an entry made in the last
            # six hours can be in the copy before its proof is (on 2026-12-05 the peer heads entry 446 was made at 02:54Z
            # and the drill read the copy at 03:25Z). Such an entry is pending, and listed as not yet kept; an older
            # entry with no proof, or one whose created_at cannot be read, is still a finding.
            # 0.2.2: counted from the time the copy was made, not from the drill. On 2026-12-10 the drill read a copy
            # made on 12-09 at 03:19:42Z; entry 478 was made 25 minutes before that, so the copy could not hold its proof,
            # but counted from the drill it was 24 hours old and became a finding (run 48463260894). An entry made after
            # the copy time (it cannot be in such a copy; kept for a copy whose dates are wrong) is counted from the drill.
            age = _age_s(entries[n], copy_at) if copy_at is not None else None
            if age is None or age < 0:
                age = _age_s(entries[n], now)
            if age is not None and 0 <= age < FRESH_PROOF_S:
                pending.append(n); not_yet_kept.append(n); continue
            failed.append({"n": n, "why": "ots_missing"}); continue
        try:
            with open(p, "rb") as f:
                dtf = DetachedTimestampFile.deserialize(StreamDeserializationContext(f))
        except Exception as ex:
            failed.append({"n": n, "why": "ots_unparsable", "detail": type(ex).__name__}); continue
        if dtf.file_digest.hex() != entries[n].get("claim_sha256"):
            failed.append({"n": n, "why": "ots_digest_is_not_the_claim"}); continue
        btc = [(msg, a) for msg, a in dtf.timestamp.all_attestations() if isinstance(a, BitcoinBlockHeaderAttestation)]
        if not btc:
            pending.append(n); continue
        atts[n] = sorted({(a.height, msg[::-1].hex()) for msg, a in btc})
    ses = ExplorerSession(get, explorer_cache)
    log("anchors: %d entries with a Bitcoin attestation, %d pending; earlier answers: %s" % (len(atts), len(pending), ses.cache_note or "not asked for"))
    for n, at in atts.items():
        for h, want in at:   # lowest block first, up to the first one both explorers confirm
            if _judge([(h, want)], {h: ses.roots(h)})[0] == "confirmed":
                break
    ses.second_pass({h for at in atts.values() if _judge(at, ses.answers)[0] != "confirmed" for h, _ in at})
    for n, at in sorted(atts.items()):
        verdict, block = _judge(at, ses.answers)
        if verdict == "confirmed":
            confirmed.append({"n": n, "block": block}); continue
        row = {"n": n, "heights": sorted({h for h, _ in at}), "answers": {str(h): ses.answers.get(h) for h, _ in at},
               "want": {str(h): w for h, w in at}}
        if verdict == "finding":
            failed.append(dict(row, why="an_explorer_served_another_merkle_root"))
        else:
            unconfirmed.append(dict(row, why="an_explorer_did_not_answer"))
    ses.save()
    failed.sort(key=lambda x: x["n"])
    log("anchors: %d confirmed by two explorers, %d unconfirmed, %d failed, %d pending (%d requests, %.0f s)"
        % (len(confirmed), len(unconfirmed), len(failed), len(pending), ses.requests, _clock() - ses.t0))
    fresh_from = {"basis": copy_basis if copy_at is not None else "drill_clock",
                  "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(copy_at if copy_at is not None else now)),
                  "hours": FRESH_PROOF_S // 3600}
    return {"confirmed": len(confirmed), "pending": pending, "failed": failed, "unconfirmed": unconfirmed, "not_yet_kept": not_yet_kept,
            "fresh_from": fresh_from,
            "first_block": min((c["block"] for c in confirmed), default=None),
            "last_block": max((c["block"] for c in confirmed), default=None),
            "explorers": [host_of(e) for e in EXPLORERS], "asked": ses.report()}


def canary():
    """In a fenced run the operator must be unreachable. Resolution to a sinkhole or a refused connect passes."""
    try:
        infos = socket.getaddrinfo(CANARY_HOST, 443, proto=socket.IPPROTO_TCP)
    except Exception:
        return {"host": CANARY_HOST, "reachable": False, "why": "does_not_resolve"}
    for fam, _, _, _, addr in infos:
        if addr[0] in ("0.0.0.0", "::", "127.0.0.1", "::1"):
            return {"host": CANARY_HOST, "reachable": False, "why": "sinkholed:" + addr[0]}
        try:
            s = socket.create_connection((addr[0], 443), timeout=5); s.close()
            return {"host": CANARY_HOST, "reachable": True, "why": "connected:" + addr[0]}
        except Exception:
            continue
    return {"host": CANARY_HOST, "reachable": False, "why": "connect_failed"}


def drill(source, work, fenced, get=http_get, ahead=None, explorer_cache=None):
    started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    fence = canary() if fenced else {"checked": False}
    if fenced and fence.get("reachable"):
        return {"schema": SCHEMA, "version": VERSION, "drill_at": started, "outcome": "fence_failed", "fence": fence}
    log("copy: asking %s" % source)
    try:
        if source == "swh":
            d, prov = copy_from_swh(work, ahead=ahead) if ahead else copy_from_swh(work)
        elif source == "github":
            d, prov = copy_from_github(work)
        elif source.startswith("dir:"):
            d, prov = copy_from_dir(source[4:])
        else:
            raise SystemExit("unknown --source " + source)
    except Refused:
        raise
    except SystemExit:
        raise
    except Exception as ex:
        # The custodian could not hand over a copy. That is a finding about availability, not about the ledger,
        # and it is reported as such rather than as a crash or as a pass.
        rep = {"schema": SCHEMA, "version": VERSION, "drill_at": started, "outcome": "custodian_unavailable",
               "source": {"requested": source}, "fence": fence,
               # VaultNotReady keeps the old prefix so history.jsonl reads the same from day to day
               "why": "%s: %s" % ("RuntimeError" if isinstance(ex, VaultNotReady) else type(ex).__name__, str(ex)[:300])}
        tr = getattr(ex, "trail", None)
        if isinstance(tr, dict):
            if tr.get("cooked_ahead"):
                rep["source"]["cooked_ahead"] = tr["cooked_ahead"]
            rep["source"]["vault"] = {k: v for k, v in tr.items() if k != "cooked_ahead"}
        rep["report_sha256"] = sha256hex(canon(rep).encode("ascii"))
        return rep
    entries = load_entries(d)
    log("copy: %d entries from %s" % (len(entries), prov.get("custodian") if isinstance(prov, dict) else source))
    dig = check_digests(d, entries)
    ch = check_chain(d, entries)
    cat, cbasis = copy_time(prov)
    an = check_anchors(d, entries, get, explorer_cache=explorer_cache, copy_at=cat, copy_basis=cbasis)
    clean = (not dig["failed"] and ch["broken_at"] is None and not an["failed"]
             and all(r["result"] in ("match", "beyond_rebuilt_range") for r in ch["stamped_heads"]))
    rep = {
        "schema": SCHEMA, "version": VERSION, "drill_at": started,
        "outcome": "rebuilt" if clean and entries else ("empty_copy" if not entries else "findings"),
        "source": prov, "fence": fence,
        "entries": len(entries), "range": [min(entries), max(entries)] if entries else None,
        "digests": dig, "chain": ch, "anchors": an,
        "establishes": [
            "these ledger bytes were rebuilt from the named custodian without connecting to any operator host",
            "every digest, the jidec-chain-v1 head, the stamped heads and the Bitcoin anchors were recomputed from the copy and two public explorers",
        ],
        "does_not_establish": [
            "that any claim in the ledger is true",
            "that the copy is complete past its highest entry; the newest entries may not have reached the custodian yet",
            "that two explorers agreeing is Bitcoin consensus; check headers against your own node for that",
            "anything about entries whose proofs are still pending; they are listed, not counted",
        ],
    }
    if an.get("not_yet_kept"):
        nk = an["not_yet_kept"]
        rep["does_not_establish"].append(
            "that entries %s (%d) have a proof: they were made less than %d hours before %s and the copy holds no proof "
            "for them yet; they are counted as pending" % (_ranges(nk), len(nk), FRESH_PROOF_S // 3600,
                                                           "this drill" if an["fresh_from"]["basis"] == "drill_clock" else
                                                           "the copy was made (%s, %s)" % (an["fresh_from"]["basis"], an["fresh_from"]["at"])))
    if an.get("unconfirmed"):
        un = [x["n"] for x in an["unconfirmed"]]
        rep["does_not_establish"].append(
            "that entries %s (%d) are anchored as their proofs say: an explorer did not answer for their blocks "
            "(anchors.unconfirmed says what each one answered); nothing disagreed with them" % (_ranges(un), len(un)))
    cp = prov.get("copy") if isinstance(prov, dict) else None
    if cp and cat is not None:
        wall = _wall()
        if wall - cat > COPY_MAX_AGE_S:
            rep["copy_too_old"] = {"basis": cbasis, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(cat)),
                                   "hours": round((wall - cat) / 3600.0, 1), "limit_hours": COPY_MAX_AGE_S // 3600}
            rep["does_not_establish"].append(
                "that the ledger as it is now survives: the copy was made %s hours before the drill (%s, %s), over the %d hours "
                "a copy may be old; copy_too_old" % (rep["copy_too_old"]["hours"], cbasis, rep["copy_too_old"]["at"], COPY_MAX_AGE_S // 3600))
    if cp:
        rep["copy"] = cp
        if cp.get("kind") != "latest_visit":
            # 2026-11-04: an earlier day's copy is named as such, never as today's
            rep["does_not_establish"].append(
                "that the copy is today's: it is the copy asked for at %s, of the revision committed at %s (%s hours before the drill); "
                "entries added after that are not in it" % (cp.get("precooked_at"), cp.get("revision_date"), cp.get("revision_age_hours")))
    rep["report_sha256"] = sha256hex(canon(rep).encode("ascii"))
    return rep


def _blind(a):
    """A rebuilt copy that could not confirm one entry with two explorers, though some had Bitcoin attestations."""
    return a.get("outcome") == "rebuilt" and (a.get("confirmed") or 0) == 0 and (a.get("unconfirmed") or 0) > 0


# 0.2.4 (2026-12-22): red also when, for two drills running, at least this share of the entries with a Bitcoin
# attestation was left unconfirmed in every rebuilt copy (no entry confirmed is the case of a share of 1). Every drill
# asks for every entry again, so an entry left unconfirmed one day is confirmed the next day when the explorers answer:
# one day is a warning. With the spare, an entry is unconfirmed only when two of the three explorers did not answer for
# its blocks, so half of them, on two daily drills running (four drills, each with its retries and second pass), is not
# a busy hour; and the drill's claim (a stranger can check the copy against Bitcoin) is then not shown for most of it.
UNCONFIRMED_RED_SHARE = 0.5


def _short(a):
    """A rebuilt copy that left at least UNCONFIRMED_RED_SHARE of its attested entries unconfirmed."""
    c, u = a.get("confirmed") or 0, a.get("unconfirmed") or 0
    return a.get("outcome") == "rebuilt" and isinstance(u, int) and u > 0 and u >= UNCONFIRMED_RED_SHARE * (c + u)


def verdict(drills):
    """The drill workflow's last word on a run, as (exit code, lines). Red (1) when a copy has findings, is empty or
    was not fenced; when no copy could be rebuilt; or, since 2026-12-04, when for two drills running no rebuilt copy
    could confirm one entry with both explorers. Everything else short of a clean rebuild is a warning: a custodian that
    did not hand over a copy, a drill that was stopped, and entries left unconfirmed because an explorer did not answer."""
    reps, lines = {}, []
    for src in ("swh", "github"):
        try:
            with open(os.path.join(drills, "latest-%s.json" % src), "rb") as f:
                reps[src] = json.loads(f.read())
        except FileNotFoundError:
            reps[src] = {"outcome": "no_report"}
        except (OSError, ValueError):
            reps[src] = {"outcome": "unreadable_report"}
    outcomes = {s: r.get("outcome") for s, r in reps.items()}
    lines.append("outcomes: " + json.dumps(outcomes, sort_keys=True))
    red = [s for s, o in outcomes.items() if o in ("findings", "fence_failed", "empty_copy")]
    if red:
        return 1, lines + ["::error::copy problems in: " + ", ".join(red)]
    if "rebuilt" not in outcomes.values():
        return 1, lines + ["::error::no copy could be rebuilt today"]
    # 0.2.3: a rebuilt copy older than COPY_MAX_AGE_S is a finding of its own; red when every rebuilt copy is that old
    old = {s: reps[s].get("copy_too_old") for s, o in outcomes.items() if o == "rebuilt" and isinstance(reps[s].get("copy_too_old"), dict)}
    for s, c in sorted(old.items()):
        lines.append("::warning::%s: copy_too_old: the copy was made %s hours before the drill (over %s)" % (s, c.get("hours"), c.get("limit_hours")))
    if old and len(old) == list(outcomes.values()).count("rebuilt"):
        return 1, lines + ["::error::copy_too_old: every copy rebuilt today is older than %d hours (%s)" % (COPY_MAX_AGE_S // 3600, ", ".join(sorted(old)))]
    today = {}
    for s, o in outcomes.items():
        if o != "rebuilt":
            lines.append("::warning::%s: %s (the other copy rebuilt)" % (s, o))
            continue
        a = reps[s].get("anchors") or {}
        today[s] = {"outcome": o, "confirmed": a.get("confirmed"), "unconfirmed": len(a.get("unconfirmed") or [])}
        if today[s]["unconfirmed"]:
            lines.append("::warning::%s: %d entries unconfirmed (an explorer did not answer for their blocks; nothing disagreed "
                         "with the copy)" % (s, today[s]["unconfirmed"]))
    if all(_short(a) for a in today.values()):
        try:
            with open(os.path.join(drills, "history.jsonl"), encoding="utf-8") as f:
                rows = [json.loads(x) for x in f if x.strip()]
        except (OSError, ValueError):
            rows = []
        # today's rows are the last ones (the summary step writes them first); the row before is the drill before
        before = {s: ([r for r in rows if isinstance(r, dict) and r.get("source") == s][-2:-1] or [{}])[0] for s in today}
        blind = all(_blind(a) for a in today.values())
        what = ("no entry could be confirmed by two explorers" if blind else
                "at least %d%% of the attested entries could not be confirmed by two explorers" % round(UNCONFIRMED_RED_SHARE * 100))
        if all(_short(b) for b in before.values()):
            return 1, lines + ["::error::for two drills running, " + what]
        lines.append("::warning::" + what + " today; red if the next drill cannot either")
    return 0, lines


def main(argv=None):
    ap = argparse.ArgumentParser(prog="survive.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("drill")
    p.add_argument("--source", default="swh", help="swh | github | dir:/path")
    p.add_argument("--out", default="-")
    p.add_argument("--work", default=".survive-work")
    p.add_argument("--fenced", action="store_true", help="require the operator canary to be unreachable")
    p.add_argument("--ahead", default=None, help="swh only: a precook record; its copy is used when the vault has it ready")
    p.add_argument("--explorer-cache", default=None,
                   help="a file of block roots both explorers served to an earlier drill of the same run: read, reused, written")
    q = sub.add_parser("precook")
    q.add_argument("--out", required=True)
    s = sub.add_parser("save", help="ask Software Heritage to archive the repository, once a day at most; the answer is kept")
    s.add_argument("--out", required=True)
    v = sub.add_parser("verdict", help="red or not, for the drill workflow: reads latest-*.json and history.jsonl, writes nothing")
    v.add_argument("--drills", required=True)
    a = ap.parse_args(argv)
    if a.cmd == "verdict":
        rc, lines = verdict(a.drills)
        print("\n".join(lines))
        return rc
    if a.cmd == "save":
        rec, skipped = save_request(a.out)
        line = "Software Heritage save: %s" % ("not asked now: " + skipped if skipped else "%s (http=%s id=%s status=%s)" % (
            rec["outcome"], rec["answer"].get("http_status"), rec["save_request_id"], rec["save_request_status"]))
        print(line if rec.get("outcome") == "accepted" else "::warning::" + line)
        return 0
    if a.cmd == "precook":
        rec = precook(a.out)
        ans = rec.get("answer") or {}
        print("precook %s http=%s vault_id=%s status=%s body=%s" % (rec["directory"], ans.get("http_status"), ans.get("vault_id"),
              rec["status_at_request"], json.dumps(ans.get("body", ""))[:300]), file=sys.stderr)
        return 0
    if a.out != "-":
        # 2026-12-04: a drill that is stopped (its step's time ran out) leaves this, dated, instead of yesterday's report
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(json.dumps({"schema": SCHEMA, "version": VERSION, "drill_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                "outcome": "incomplete", "source": {"requested": a.source},
                                "why": "the drill started and did not finish; a drill that finishes writes its report over this one"},
                               ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    rep = drill(a.source, a.work, a.fenced, ahead=a.ahead, explorer_cache=a.explorer_cache)
    txt = json.dumps(rep, ensure_ascii=False, indent=2, sort_keys=True)
    if a.out == "-":
        print(txt)
    else:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    print("outcome=%s entries=%s confirmed=%s unconfirmed=%s pending=%s" % (rep.get("outcome"), rep.get("entries"),
          (rep.get("anchors") or {}).get("confirmed"), len((rep.get("anchors") or {}).get("unconfirmed") or []),
          len((rep.get("anchors") or {}).get("pending") or [])), file=sys.stderr)
    return 0 if rep.get("outcome") == "rebuilt" else 1


if __name__ == "__main__":
    sys.exit(main())
