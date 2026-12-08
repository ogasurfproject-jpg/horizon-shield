#!/usr/bin/env python3
"""Offline: what the plan job hands every job of a nightly run (plan_board.py), and how a later job reads it back."""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import plan_board as pb  # noqa: E402

FAILS = []


def t(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    if not ok:
        FAILS.append(name)


rb = pb._run_board()
raw = b'[{"name": "b1", "bundle": {}}]'
text, sha = pb.pack(raw)
t("pack: one line of base64, and the sha256 of the bytes themselves", "\n" not in text and pb.unpack(text, sha) == raw)
t("pack: the same bytes pack the same (no time in the gzip header)", pb.pack(raw) == (text, sha))
t("unpack: bytes that do not match the sha256 they came with are refused", pb.unpack(text, "0" * 64) is None)
t("unpack: not base64, an empty output, or a short sha are refused",
  pb.unpack("@@@", sha) is None and pb.unpack("", sha) is None and pb.unpack(text, sha[:63]) is None)

spec = {"implementations": [{"id": "ours", "repo": None, "runs": []},
                            {"id": "pinned", "repo": "https://github.com/a/b", "pin": "a" * 40, "runs": []},
                            {"id": "head", "repo": "https://github.com/c/d", "runs": []},
                            {"id": "gone", "repo": "https://github.com/e/f", "runs": []}]}
asked = []


def resolve(repo):
    asked.append(repo)
    return ("b" * 40, None) if repo.endswith("/d") else (None, "repository not found")


heads = pb.heads_of(spec, resolve)
t("heads: a pin is the commit, and the remote is not asked", heads["pinned"] == "a" * 40 and "https://github.com/a/b" not in asked)
t("heads: an unpinned row runs its default branch head as the plan read it", heads["head"] == "b" * 40)
t("heads: a head that could not be read is written as an error, not guessed", heads["gone"] == {"error": "repository not found"})
t("heads: a row with no repository has no head here (it is this checkout)", "ours" not in heads)
t("ls-remote: only a github.com repository URL is asked", pb.ls_remote("--upload-pack=x")[1] == "not a github.com repository URL"
  and pb.ls_remote("file:///etc")[1] == "not a github.com repository URL")

with tempfile.TemporaryDirectory(prefix="tsunagi-plan-") as td:
    gen = os.path.join(td, "gen.py")
    with open(gen, "w") as f:
        f.write("import json, sys\njson.dump([{'name': 'b1', 'bundle': {}}], open(sys.argv[1], 'w'))\n")
    out = pb.generate({"differential": {"generator": {"cwd": td, "cmd": [sys.executable, gen, "@gen"]}}}, rb)
    t("generate: the generator's bundles, as it wrote them", json.loads(out) == [{"name": "b1", "bundle": {}}])
    bad = os.path.join(td, "bad.py")
    with open(bad, "w") as f:
        f.write("import sys\nsys.stderr.write('boom|`x`')\nsys.exit(3)\n")
    out = json.loads(pb.generate({"differential": {"generator": {"cwd": td, "cmd": [sys.executable, bad, "@gen"]}}}, rb))
    t("generate: a generator that fails is an error the board shows, plain", out == {"error": "the generator failed (exit 3): boom??x?"})
    notlist = os.path.join(td, "notlist.py")
    with open(notlist, "w") as f:
        f.write("import json, sys\njson.dump({'b1': 1}, open(sys.argv[1], 'w'))\n")
    out = json.loads(pb.generate({"differential": {"generator": {"cwd": td, "cmd": [sys.executable, notlist, "@gen"]}}}, rb))
    t("generate: output that is not a list of named cases is an error, not bundles", "not a list of named cases" in out["error"])
    try:
        pb.plan({"implementations": [{"id": "a b", "runs": []}]}, rb, resolve)
        t("plan: an id that is not [A-Za-z0-9._-] stops the plan", False)
    except SystemExit:
        t("plan: an id that is not [A-Za-z0-9._-] stops the plan", True)
    try:
        pb.plan({"implementations": [{"id": "a", "runs": []}, {"id": "a", "runs": []}]}, rb, resolve)
        t("plan: two rows with one id stop the plan", False)
    except SystemExit:
        t("plan: two rows with one id stop the plan", True)

    gtext, gsha = pb.pack(b'[{"name": "b1", "bundle": {}}]')
    row = b'{"schema": "hs-tsunagi-ledger-vlc-v1", "status": "ran"}\n'
    rtext, rsha = pb.pack(row)
    env = dict(os.environ, PLAN_IDS='["a","b"]', PLAN_HEADS='{"a": "' + "c" * 40 + '"}', PLAN_GEN=gtext, PLAN_GEN_SHA256=gsha,
               LEDGER_ROW=rtext, LEDGER_ROW_SHA256=rsha)
    d = os.path.join(td, "unpacked")
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack", d], env=env, capture_output=True, text=True)
    t("unpack: ids, heads, the fresh bundles and the ledger's row come back as files",
      p.returncode == 0 and json.load(open(os.path.join(d, "ids.json"))) == ["a", "b"]
      and json.load(open(os.path.join(d, "heads.json"))) == {"a": "c" * 40}
      and open(os.path.join(d, "gen.json"), "rb").read() == b'[{"name": "b1", "bundle": {}}]'
      and open(os.path.join(d, "ledger-row.json"), "rb").read() == row)
    d2 = os.path.join(td, "unpacked2")
    env2 = dict(env, PLAN_GEN_SHA256="0" * 64, LEDGER_ROW="", LEDGER_ROW_SHA256="")
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack", d2], env=env2, capture_output=True, text=True)
    t("unpack: bundles that do not match their sha256 end the step red, and are not written",
      p.returncode == 1 and not os.path.exists(os.path.join(d2, "gen.json")))
    t("unpack: no ledger row (the ledger's job failed) is written as none, and is not an error of its own",
      not os.path.exists(os.path.join(d2, "ledger-row.json")) and "no ledger row" in p.stdout)
    env3 = dict(env, PLAN_IDS='["../x"]')
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack", os.path.join(td, "u3")], env=env3,
                       capture_output=True, text=True)
    t("unpack: ids that are not implementation ids are refused", p.returncode == 1)
    rowfile = os.path.join(td, "row.json")
    with open(rowfile, "wb") as f:
        f.write(row)
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--pack", "row", rowfile], capture_output=True, text=True)
    t("pack: --pack prints the output lines a later job unpacks", p.stdout == "row=%s\nrow_sha256=%s\n" % (rtext, rsha))
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--pack", "row", os.path.join(td, "none.json")],
                       capture_output=True, text=True)
    t("pack: a file that is not there packs as empty outputs", p.stdout == "row=\nrow_sha256=\n")

    # The board, from the score job to the keep job, in parts: one environment variable holds at most 128 KiB on Linux.
    big = os.urandom(150000)   # does not compress: about 200000 characters of base64, three parts of 100000 at most
    values, bsha = pb.pack_parts(big, 4)
    t("parts: bytes are cut into parts of at most PART_CHARS characters, in order, the unused ones empty",
      len(values) == 4 and all(len(v) <= pb.PART_CHARS for v in values) and values[-1] == "" and all(values[:2])
      and "".join(values) == pb.pack(big)[0] and bsha == pb.pack(big)[1])
    t("parts: one environment variable can hold every part (128 KiB, with its name)",
      all(len("BOARD_JSON_16=" + v) < 131072 for v in values))
    t("parts: they join back to the same bytes", pb.unpack_parts(values, bsha) == big)
    t("parts: bytes that need more parts than there are go in none of them, with no sha256",
      pb.pack_parts(big, 1) == ([""], ""))
    gap = list(values)
    gap[0] = ""
    t("parts: a part that went missing before one that is set is refused, never joined around",
      pb.unpack_parts(gap, bsha) is None)
    swapped = [values[1], values[0]] + values[2:]
    t("parts: parts out of order are refused (the sha256 of the bytes)", pb.unpack_parts(swapped, bsha) is None)
    t("parts: no parts at all, or a sha256 that is not the bytes', are refused",
      pb.unpack_parts(["", "", "", ""], bsha) is None and pb.unpack_parts(values, "0" * 64) is None)
    bigfile = os.path.join(td, "board.json")
    with open(bigfile, "wb") as f:
        f.write(big)
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--pack", "board_json", bigfile, "--parts", "4"],
                       capture_output=True, text=True)
    outs = dict(line.split("=", 1) for line in p.stdout.splitlines())
    t("pack --parts: prints NAME_1 ... NAME_K and NAME_sha256, one line each",
      p.returncode == 0 and sorted(outs) == ["board_json_1", "board_json_2", "board_json_3", "board_json_4", "board_json_sha256"]
      and [outs["board_json_%d" % i] for i in range(1, 5)] == values and outs["board_json_sha256"] == bsha)
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--pack", "board_json", bigfile, "--parts", "1"],
                       capture_output=True, text=True)
    t("pack --parts: bytes too large for the parts print every part empty, and say so on stderr",
      p.returncode == 0 and p.stdout == "board_json_1=\nboard_json_sha256=\n" and "not in the outputs" in p.stderr)
    kenv = dict(os.environ, **{"BOARD_JSON_%d" % (i + 1): v for i, v in enumerate(values)}, BOARD_JSON_SHA256=bsha)
    back = os.path.join(td, "back.json")
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack-parts", "board_json", back, "--parts", "4"],
                       env=kenv, capture_output=True, text=True)
    t("unpack-parts: the keep job rebuilds the board's bytes from the parts in its environment",
      p.returncode == 0 and open(back, "rb").read() == big)
    back2 = os.path.join(td, "back2.json")
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack-parts", "board_json", back2, "--parts", "4"],
                       env=dict(kenv, BOARD_JSON_SHA256="0" * 64), capture_output=True, text=True)
    t("unpack-parts: parts that do not match their sha256 end with 1 and write nothing",
      p.returncode == 1 and not os.path.exists(back2))
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack-parts", "board_json", back2, "--parts", "4"],
                       env=dict(os.environ, BOARD_JSON_SHA256=""), capture_output=True, text=True)
    t("unpack-parts: no parts (the board was too large for them) end with 3, so the keep job reads the artifact",
      p.returncode == 3 and not os.path.exists(back2))
    p = subprocess.run([sys.executable, os.path.join(HERE, "plan_board.py"), "--unpack-parts", "board_json", back2],
                       env=kenv, capture_output=True, text=True)
    t("unpack-parts: without --parts it is refused", p.returncode == 2 and not os.path.exists(back2))

print()
if FAILS:
    print("FAILED: %d" % len(FAILS))
    sys.exit(1)
print("ALL PASS (tsunagi: what the plan job hands every job of a run)")
