#!/usr/bin/env python3
"""Which tapes the scoring job may replay: each implementation's record from its own job, and nothing else.

Nightly, every registered implementation runs in a job of its own (run_board.py --record), named "impl (<id>)". That
job prints its tape into its own log: TSUNAGI_TAPE_PART <id> <i>/<n> <base64 of the gzip'd tape, in pieces>, then one
line TSUNAGI_TAPE <id> <sha256 of the tape>. Code an implementation runs can reach anything in its own job, and it may
be able to create, overwrite or delete artifacts of the run under any name; so no tape travels as an artifact. It
cannot write another job's log. A tape is replayed only when:
  - this run has exactly one job named "impl (<id>)" (the names come from the workflow and the plan's ids);
  - that job's own log, as GitHub serves it, holds exactly one TSUNAGI_TAPE sha256 for <id> and one complete, unambiguous
    set of TSUNAGI_TAPE_PART lines for <id>;
  - the parts decode, decompress to at most MAX_TAPE bytes, and the bytes have that sha256.
A tape that fails any of these is left out, and the board reads its implementation as not run, with the reason.
Lines that one job prints about another implementation are never read: only an implementation's own job speaks for it.

Inputs (the workflow fetches them with the run's read-only token, actions: read):
  --ids FILE    the plan's ids (ids.json)
  --jobs FILE   one line per job of this run: id, name, status, conclusion, tab separated
                (gh api .../actions/runs/RUN/jobs?filter=latest --paginate --jq '.jobs[] | [...] | @tsv')
  --logs DIR    <job id>.txt: each impl job's log
  --out DIR     the tapes that passed, as <id>.json, and _refused.json: {id: why}
  --min-share F when fewer than this share of the implementations have a record that passes, the gate ends red
                (exit 2) and the board is not scored: a failure that large is the run's (logs that could not be read),
                and keeping a board that reads most rows as not run would end every streak for it. The board already
                kept stays, and the late fallback run tries again.
"""
import argparse, base64, binascii, hashlib, json, os, re, sys, zlib

SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,120}")
PREFIX = r"^\ufeff?(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z )?"
LINE = re.compile(PREFIX + r"TSUNAGI_TAPE ([A-Za-z0-9._-]{1,120}) ([0-9a-f]{64})\r?$")
PART = re.compile(PREFIX + r"TSUNAGI_TAPE_PART ([A-Za-z0-9._-]{1,120}) ([0-9]{1,7})/([0-9]{1,7}) ([A-Za-z0-9+/=]{0,4096})\r?$")
LARGE = re.compile(PREFIX + r"TSUNAGI_TAPE_TOO_LARGE ([A-Za-z0-9._-]{1,120}) ([0-9]{1,12})\r?$")
MAX_TAPE = 64 << 20
MAX_LOG = 256 << 20


def read_jobs(path):
    jobs = []
    try:
        lines = open(path, encoding="utf-8").read().splitlines()
    except OSError:
        return jobs
    for line in lines:
        parts = line.split("\t")
        if len(parts) >= 2 and parts[0].isdigit():
            jobs.append({"id": parts[0], "name": parts[1], "status": parts[2] if len(parts) > 2 else "",
                         "conclusion": parts[3] if len(parts) > 3 else ""})
    return jobs


def read_log(log_path, iid):
    """What the job log at log_path says about iid: (shas, parts {n: {i: chunk}}, conflicting, too_large), or None when
    the log cannot be read."""
    try:
        if os.path.getsize(log_path) > MAX_LOG:
            return None
        text = open(log_path, encoding="utf-8", errors="replace").read()
    except OSError:
        return None
    shas, parts, conflict, large = set(), {}, False, False
    for line in text.splitlines():
        m = PART.match(line)
        if m and m.group(1) == iid:
            i, n = int(m.group(2)), int(m.group(3))
            if not 1 <= i <= n:
                conflict = True
                continue
            got = parts.setdefault(n, {})
            if i in got and got[i] != m.group(4):
                conflict = True
            got[i] = m.group(4)
            continue
        m = LINE.match(line)
        if m and m.group(1) == iid:
            shas.add(m.group(2))
            continue
        m = LARGE.match(line)
        if m and m.group(1) == iid:
            large = True
    return shas, parts, conflict, large


def rebuild(parts):
    """The tape's bytes from one complete set of parts, or (None, why)."""
    if len(parts) != 1:
        return None, ("its job printed its record more than once, differently" if parts else "its job printed no record")
    (n, got), = parts.items()
    if sorted(got) != list(range(1, n + 1)):
        return None, "its job's log holds %d of the %d parts of its record" % (len(got), n)
    try:
        gz = base64.b64decode("".join(got[i] for i in range(1, n + 1)), validate=True)
        d = zlib.decompressobj(16 + zlib.MAX_WBITS)
        raw = d.decompress(gz, MAX_TAPE + 1)
        if len(raw) > MAX_TAPE or d.unconsumed_tail:
            return None, "its record is larger than the board reads"
        if not d.eof:
            return None, "its record is cut short"
    except (binascii.Error, ValueError, zlib.error):
        return None, "its record does not decode"
    return raw, None


def gate(ids, jobs, logs_dir, out_dir):
    """-> (passed ids, {id: why}); writes each passing tape to out_dir/<id>.json."""
    os.makedirs(out_dir, exist_ok=True)
    ok, refused = [], {}
    for iid in ids:
        if not SAFE_ID.fullmatch(iid):
            refused[iid] = "not an implementation id"; continue
        own = [j for j in jobs if j["name"] == "impl (%s)" % iid]
        if len(own) != 1:
            refused[iid] = "this run has %s job named for it" % ("no" if not own else "more than one"); continue
        job = own[0]
        seen = read_log(os.path.join(logs_dir, job["id"] + ".txt"), iid)
        if seen is None:
            refused[iid] = "its job's log could not be read"; continue
        shas, parts, conflict, large = seen
        if large:
            refused[iid] = "its record is larger than the board reads"; continue
        if not shas:
            refused[iid] = "its job (%s) printed no record" % (job["conclusion"] or job["status"] or "no conclusion"); continue
        if len(shas) != 1:
            refused[iid] = "its job printed more than one record"; continue
        if conflict:
            refused[iid] = "its job printed its record more than once, differently"; continue
        raw, why = rebuild(parts)
        if raw is None:
            refused[iid] = why; continue
        if hashlib.sha256(raw).hexdigest() != next(iter(shas)):
            refused[iid] = "the record in its job's log is not the one its job named"; continue
        with open(os.path.join(out_dir, iid + ".json"), "wb") as f:
            f.write(raw)
        ok.append(iid)
    with open(os.path.join(out_dir, "_refused.json"), "w", encoding="utf-8") as f:
        f.write(json.dumps(refused, sort_keys=True, indent=1) + "\n")
    return ok, refused


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ids", required=True)
    ap.add_argument("--jobs", required=True)
    ap.add_argument("--logs", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--min-share", type=float, default=0.0)
    a = ap.parse_args(argv)
    ids = json.load(open(a.ids, encoding="utf-8"))
    if not (isinstance(ids, list) and all(isinstance(i, str) for i in ids)):
        print("tape gate: --ids is not a list of ids")
        return 1
    ok, refused = gate(ids, read_jobs(a.jobs), a.logs, a.out)
    print("tape gate: %d of %d implementations' records rebuilt from their own job's log%s"
          % (len(ok), len(ids), "".join("; %s: %s" % (k, v) for k, v in sorted(refused.items()))))
    if ids and len(ok) < a.min_share * len(ids):
        print("tape gate: fewer than %d%% of the implementations have a record; the board is not scored from this run, "
              "and the board already kept stays as it was" % round(a.min_share * 100))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
