#!/usr/bin/env python3
"""TSUNAGI plan: what every job of one nightly run shares, made once before any implementation's code runs.

The nightly board runs each registered implementation in a job of its own and scores them all in a job where no
implementation's code runs (run_board.py --record and --replay). Those jobs must read the same things:
  - ids:   every registered implementation, one job each (the matrix);
  - heads: the commit each row with a repository runs, its pin or else its default branch head now (git ls-remote),
           so a row and a row that reads its vectors see the same commit, and the board names the commit this run
           resolved, never one an implementation's job names for itself;
  - gen:   the differential's fresh signed bundles, made here by the generator in this repository.
They are written as this job's outputs (--github-output). A job output is fixed when the job ends: no later job, and no
code an implementation runs in its own job, can change what the other jobs read. gen travels gzip-compressed and
base64-encoded, with the sha256 of its bytes.

--unpack DIR, in a later job, writes them back as files (ids.json, heads.json, gen.json) from the environment
(PLAN_IDS, PLAN_HEADS, PLAN_GEN, PLAN_GEN_SHA256), and the ledger's row too when LEDGER_ROW is set, after checking
each sha256 it was given. --pack NAME FILE prints FILE as an output line pair NAME=..., NAME_sha256=....

The score job hands the keep job the board the same way, as job outputs, because code an implementation runs may be
able to delete artifacts of the run, never change a job output. One environment variable holds at most 128 KiB on Linux
(MAX_ARG_STRLEN), and the board is larger than that, so --pack NAME FILE --parts K cuts it into the outputs NAME_1 to
NAME_K of at most PART_CHARS characters each, and --unpack-parts NAME FILE --parts K joins them back from the
environment (NAME_1 ... NAME_K, NAME_SHA256) after checking the sha256. A board that needs more than K parts is not put
in the outputs at all (every part empty), and the keep job reads it from the score job's artifact instead.
"""
import argparse, base64, gzip, hashlib, importlib.util, json, os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SAFE_ID = re.compile(r"[A-Za-z0-9._-]{1,120}")
HEX40 = re.compile(r"[0-9a-f]{40}")
HEX64 = re.compile(r"[0-9a-f]{64}")
REPO = re.compile(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?")
# One output part, read back as one environment variable (Linux holds at most 131072 bytes in one). GitHub allows a job
# at most 1 MB of outputs, its size approximated in UTF-16, so each base64 character counts two bytes: six parts of
# 80,000 characters are 960,000 bytes, with room for the job's other outputs.
PART_CHARS = 80000
MAX_PARTS = 16


def _run_board():
    spec = importlib.util.spec_from_file_location("tsunagi_run_board", os.path.join(HERE, "run_board.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def pack(raw):
    """Bytes as one output line: gzip, then base64 (no newline), and the sha256 of the bytes themselves."""
    return base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode("ascii"), hashlib.sha256(raw).hexdigest()


def unpack(text, sha, limit=32 << 20):
    """The bytes back from pack(): None unless they decode and their sha256 is sha."""
    if not (isinstance(text, str) and text and isinstance(sha, str) and HEX64.fullmatch(sha)):
        return None
    try:
        raw = gzip.decompress(base64.b64decode(text, validate=True))
    except (ValueError, OSError, EOFError):
        return None
    if len(raw) > limit or hashlib.sha256(raw).hexdigest() != sha:
        return None
    return raw


def pack_parts(raw, parts, size=PART_CHARS):
    """Bytes as `parts` output values of at most `size` characters each (pack(), cut in order, the unused ones empty), and
    the sha256 of the bytes; every value empty and no sha256 when they need more than `parts` of them."""
    text, sha = pack(raw)
    if len(text) > parts * size:
        return [""] * parts, ""
    cut = [text[i:i + size] for i in range(0, len(text), size)]
    return cut + [""] * (parts - len(cut)), sha


def unpack_parts(values, sha, limit=64 << 20):
    """The bytes back from pack_parts(): the values up to the first empty one, joined in order. None when there are none,
    when a value after an empty one is set (a part went missing), or when they do not decode to bytes with that sha256."""
    values = list(values)
    n = next((i for i, v in enumerate(values) if not v), len(values))
    if n == 0 or any(values[n:]):
        return None
    return unpack("".join(values[:n]), sha, limit)


def ls_remote(repo, timeout=120):
    """(commit, None) for the remote's HEAD, or (None, why not). git only lists refs here; nothing of the repo runs."""
    if not REPO.fullmatch(repo or ""):
        return None, "not a github.com repository URL"
    try:
        p = subprocess.run(["git", "ls-remote", repo, "HEAD"], capture_output=True, text=True, timeout=timeout,
                           env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    except subprocess.TimeoutExpired:
        return None, "git ls-remote timed out after %ds" % timeout
    except OSError as x:
        return None, "git ls-remote could not run: %s" % type(x).__name__
    for line in p.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) == 2 and parts[1] == "HEAD" and HEX40.fullmatch(parts[0]):
            return parts[0], None
    return None, (p.stderr or p.stdout or "no HEAD listed").strip()[-200:]


def heads_of(spec, resolve=ls_remote):
    out = {}
    for impl in spec["implementations"]:
        if not impl.get("repo"):
            continue
        if impl.get("pin"):
            out[impl["id"]] = impl["pin"]
            continue
        commit, err = resolve(impl["repo"])
        out[impl["id"]] = commit if commit else {"error": err}
    return out


def generate(spec, rb):
    """The differential's fresh bundles as bytes: the generator's JSON list, or {"error": ...} when it failed."""
    d = spec.get("differential")
    if not d:
        return json.dumps({"error": "no differential is registered"}).encode()
    g = d["generator"]
    with tempfile.TemporaryDirectory(prefix="tsunagi-gen-") as t:
        gen = os.path.join(t, "gen.json")
        code, out, err, _ = rb.sh([rb.expand(x, None, rb.HERE, {}, {"@gen": gen}) for x in g["cmd"]],
                                  cwd=rb.expand(g["cwd"], None, rb.HERE, {}))
        try:
            raw = open(gen, "rb").read()
            batch = json.loads(raw.decode("utf-8"))
        except (OSError, ValueError):
            return json.dumps({"error": "the generator failed (exit %d): %s" % (code, rb.plain(err or out))}).encode()
    if not isinstance(batch, list) or not all(isinstance(c, dict) and isinstance(c.get("name"), str) for c in batch):
        return json.dumps({"error": "the generator wrote something that is not a list of named cases"}).encode()
    return raw


def plan(spec, rb, resolve=ls_remote):
    ids = [i["id"] for i in spec["implementations"]]
    bad = [i for i in ids if not SAFE_ID.fullmatch(i)]
    if bad or len(set(ids)) != len(ids):
        raise SystemExit("plan: implementation ids must be unique and [A-Za-z0-9._-]: %r" % bad)
    heads = heads_of(spec, resolve)
    gen = generate(spec, rb)
    return ids, heads, gen


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--implementations", default=os.path.join(HERE, "implementations.json"))
    ap.add_argument("--github-output", metavar="FILE", help="append ids, heads, gen and gen_sha256 to FILE (GITHUB_OUTPUT)")
    ap.add_argument("--unpack", metavar="DIR", help="write ids.json, heads.json, gen.json (and ledger-row.json) from the environment")
    ap.add_argument("--pack", nargs=2, metavar=("NAME", "FILE"), help="print FILE as the output lines NAME=... and NAME_sha256=...")
    ap.add_argument("--parts", type=int, metavar="K",
                    help="with --pack: print NAME_1 ... NAME_K and NAME_sha256 instead; with --unpack-parts: read that many")
    ap.add_argument("--unpack-parts", nargs=2, metavar=("NAME", "FILE"),
                    help="write FILE from the environment's NAME_1 ... NAME_K and NAME_SHA256 (exit 3 when they are empty)")
    a = ap.parse_args(argv)
    if a.parts is not None and not 1 <= a.parts <= MAX_PARTS:
        ap.error("--parts: 1 to %d" % MAX_PARTS)
    if a.pack:
        name, path = a.pack
        if not re.fullmatch(r"[a-z_]{1,40}", name):
            ap.error("--pack: NAME is [a-z_]")
        try:
            raw = open(path, "rb").read()
        except OSError:
            raw = None
        if a.parts is None:
            if raw is None:
                print("%s=\n%s_sha256=" % (name, name))
                return 0
            text, sha = pack(raw)
            print("%s=%s\n%s_sha256=%s" % (name, text, name, sha))
            return 0
        values, sha = pack_parts(raw, a.parts) if raw is not None else ([""] * a.parts, "")
        if raw is not None and not sha:
            sys.stderr.write("%s: %d bytes need more than %d parts of %d characters, so they are not in the outputs\n"
                             % (name, len(raw), a.parts, PART_CHARS))
        print("\n".join("%s_%d=%s" % (name, i + 1, v) for i, v in enumerate(values)) + "\n%s_sha256=%s" % (name, sha))
        return 0
    if a.unpack_parts:
        name, path = a.unpack_parts
        if not re.fullmatch(r"[a-z_]{1,40}", name) or a.parts is None:
            ap.error("--unpack-parts: NAME is [a-z_], and --parts is given")
        env = name.upper()
        values = [os.environ.get("%s_%d" % (env, i + 1), "") for i in range(a.parts)]
        if not any(values):
            print("%s: not in the outputs" % name)
            return 3
        raw = unpack_parts(values, os.environ.get(env + "_SHA256", ""))
        if raw is None:
            print("%s: the outputs do not rebuild bytes with the sha256 they came with" % name)
            return 1
        with open(path, "wb") as f:
            f.write(raw)
        print("%s: %d bytes from %d parts, sha256 %s" % (name, len(raw), sum(1 for v in values if v), os.environ[env + "_SHA256"][:16]))
        return 0
    if a.unpack:
        os.makedirs(a.unpack, exist_ok=True)
        ok = True
        try:
            ids = json.loads(os.environ.get("PLAN_IDS", ""))
            heads = json.loads(os.environ.get("PLAN_HEADS", ""))
        except ValueError:
            ids = heads = None
        if not (isinstance(ids, list) and all(isinstance(i, str) and SAFE_ID.fullmatch(i) for i in ids) and isinstance(heads, dict)):
            print("plan: the ids or heads from the plan job are not readable")
            return 1
        for name, obj in (("ids.json", ids), ("heads.json", heads)):
            with open(os.path.join(a.unpack, name), "w", encoding="utf-8") as f:
                f.write(json.dumps(obj, sort_keys=True) + "\n")
        gen = unpack(os.environ.get("PLAN_GEN"), os.environ.get("PLAN_GEN_SHA256"))
        if gen is None:
            print("plan: the fresh bundles from the plan job do not match their sha256")
            ok = False
        else:
            with open(os.path.join(a.unpack, "gen.json"), "wb") as f:
                f.write(gen)
        if "LEDGER_ROW" in os.environ:
            row = unpack(os.environ.get("LEDGER_ROW"), os.environ.get("LEDGER_ROW_SHA256"))
            if row is None:
                print("plan: no ledger row from the ledger's own job (or it does not match its sha256)")
            else:
                with open(os.path.join(a.unpack, "ledger-row.json"), "wb") as f:
                    f.write(row)
        print("plan: %d implementations, %d heads, gen %s" % (len(ids), len(heads), os.environ.get("PLAN_GEN_SHA256", "")[:16]))
        return 0 if ok else 1
    spec = json.load(open(a.implementations, encoding="utf-8"))
    rb = _run_board()
    ids, heads, gen = plan(spec, rb)
    gen_text, gen_sha = pack(gen)
    lines = ["ids=" + json.dumps(ids, separators=(",", ":")),
             "heads=" + json.dumps(heads, sort_keys=True, separators=(",", ":")),
             "gen=" + gen_text, "gen_sha256=" + gen_sha]
    if a.github_output:
        with open(a.github_output, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    errors = {k: v["error"] for k, v in heads.items() if isinstance(v, dict)}
    print("TSUNAGI plan: %d implementations, one job each; %d commits resolved%s; fresh bundles %s (%d bytes)"
          % (len(ids), len(heads) - len(errors), "".join("; %s: %s" % (k, rb.plain(v, 200)) for k, v in sorted(errors.items())),
             gen_sha[:16], len(gen)))
    if gen.startswith(b"{"):
        print("differential: " + rb.plain(json.loads(gen).get("error", ""), 300))
    return 0


if __name__ == "__main__":
    sys.exit(main())
