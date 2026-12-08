#!/usr/bin/env python3
"""Which tapes the scoring job may replay: each implementation's record from its own job, and nothing else.

Nightly, every registered implementation runs in a job of its own (run_board.py --record), named "impl (<id>)", and
that job ends by printing one line, TSUNAGI_TAPE <id> <sha256 of the tape>, then hands the tape over as the artifact
tape-<id>. Code an implementation runs can reach anything in its own job, and it may be able to upload, or overwrite,
an artifact under any name. It cannot write another job's log. So a tape is replayed only when:
  - this run has exactly one job named "impl (<id>)" (the names come from the workflow and the plan's ids);
  - that job's own log, as GitHub serves it, holds exactly one TSUNAGI_TAPE line for <id>;
  - the bytes handed over as tape-<id> have that sha256, and are no larger than MAX_TAPE.
A tape that fails any of these is left out, and the board reads its implementation as not run, with the reason.
Lines that one job prints about another implementation are never read: only an implementation's own job speaks for it.

Inputs (the workflow fetches them with the run's read-only token, actions: read):
  --ids FILE    the plan's ids (ids.json)
  --jobs FILE   one line per job of this run: id, name, status, conclusion, tab separated
                (gh api .../actions/runs/RUN/jobs?filter=latest --paginate --jq '.jobs[] | [...] | @tsv')
  --logs DIR    <job id>.txt: each impl job's log
  --tapes DIR   the downloaded artifacts: tape-<id>/<id>.json
  --out DIR     the tapes that passed, as <id>.json, and _refused.json: {id: why}
  --min-share F when fewer than this share of the implementations have a record that passes, the gate ends red
                (exit 2) and the board is not scored: a failure that large is the run's (logs or artifacts that
                could not be read), and keeping a board that reads most rows as not run would end every streak for it.
                The board already kept stays, and the late fallback run tries again.
"""
import argparse, hashlib, json, os, re, sys

SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,120}")
LINE = re.compile(r"^\ufeff?(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z )?TSUNAGI_TAPE ([A-Za-z0-9._-]{1,120}) ([0-9a-f]{64})\r?$")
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


def printed(log_path, iid):
    """The distinct tape sha256s that the job log at log_path prints for iid; None when the log cannot be read."""
    try:
        if os.path.getsize(log_path) > MAX_LOG:
            return None
        text = open(log_path, encoding="utf-8", errors="replace").read()
    except OSError:
        return None
    return {m.group(2) for m in map(LINE.match, text.splitlines()) if m and m.group(1) == iid}


def gate(ids, jobs, logs_dir, tapes_dir, out_dir):
    """-> (passed ids, {id: why}); copies each passing tape to out_dir/<id>.json."""
    os.makedirs(out_dir, exist_ok=True)
    ok, refused = [], {}
    for iid in ids:
        if not SAFE_ID.fullmatch(iid):
            refused[iid] = "not an implementation id"; continue
        own = [j for j in jobs if j["name"] == "impl (%s)" % iid]
        if len(own) != 1:
            refused[iid] = "this run has %s job named for it" % ("no" if not own else "more than one"); continue
        job = own[0]
        shas = printed(os.path.join(logs_dir, job["id"] + ".txt"), iid)
        if shas is None:
            refused[iid] = "its job's log could not be read"; continue
        if len(shas) != 1:
            refused[iid] = ("its job (%s) printed no record" % (job["conclusion"] or job["status"] or "no conclusion")
                            if not shas else "its job printed more than one record"); continue
        want = next(iter(shas))
        path = os.path.join(tapes_dir, "tape-" + iid, iid + ".json")
        try:
            if os.path.getsize(path) > MAX_TAPE:
                refused[iid] = "its record is larger than the board reads"; continue
            raw = open(path, "rb").read()
        except OSError:
            refused[iid] = "its record was not handed over"; continue
        if hashlib.sha256(raw).hexdigest() != want:
            refused[iid] = "the record handed over is not the one its job printed"; continue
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
    ap.add_argument("--tapes", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--min-share", type=float, default=0.0)
    a = ap.parse_args(argv)
    ids = json.load(open(a.ids, encoding="utf-8"))
    if not (isinstance(ids, list) and all(isinstance(i, str) for i in ids)):
        print("tape gate: --ids is not a list of ids")
        return 1
    ok, refused = gate(ids, read_jobs(a.jobs), a.logs, a.tapes, a.out)
    print("tape gate: %d of %d implementations' records match what their own job printed%s"
          % (len(ok), len(ids), "".join("; %s: %s" % (k, v) for k, v in sorted(refused.items()))))
    if ids and len(ok) < a.min_share * len(ids):
        print("tape gate: fewer than %d%% of the implementations have a record; the board is not scored from this run, "
              "and the board already kept stays as it was" % round(a.min_share * 100))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
