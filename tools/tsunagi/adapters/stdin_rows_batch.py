#!/usr/bin/env python3
"""Run a model that reads a JSON array of rows on standard input and prints one answer per row, in order, as a JSON
array (the ERC-8404 V4 lab's model.py and model.ts do), and write the board's answer file keyed by row id.

    python3 -I -B stdin_rows_batch.py [--cwd DIR] IN OUT -- COMMAND [ARG...]

IN is the board's batch: the rows, in the bytes the lab's replay hands its models. COMMAND runs once, unchanged, in DIR
(default: the current directory) with those bytes on standard input. As the lab's own replay requires, it must exit 0,
write nothing to standard error, and print a JSON array with one {"reportHex", "resultHex", "trace"} per row. Each answer
is written to OUT under its row's id, as printed; nothing is decided here. Otherwise every row gets {"error": "<why>"},
so the board scores the run as not reproduced instead of guessing, and this exits non-zero.
"""
import json
import os
import subprocess
import sys

TIMEOUT = 600


def main(argv):
    cwd = None
    if argv[:1] == ["--cwd"]:
        cwd, argv = argv[1], argv[2:]
    if len(argv) < 4 or argv[2] != "--":
        print(__doc__, file=sys.stderr)
        return 2
    path_in, path_out, cmd = argv[0], argv[1], argv[3:]
    data = open(path_in, "rb").read()
    ids = [row["id"] for row in json.loads(data)]
    why = None
    try:
        p = subprocess.run(cmd, cwd=cwd, input=data, capture_output=True, timeout=TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as e:
        p, why = None, "the model did not run: %s" % e.__class__.__name__
    answers = None
    if p is not None:
        if p.returncode or p.stderr:
            why = "exit %d, standard error: %s" % (p.returncode, p.stderr.decode("utf-8", "replace").strip()[-200:])
        else:
            try:
                answers = json.loads(p.stdout)
            except ValueError:
                why = "standard output is not JSON"
            if answers is not None and (not isinstance(answers, list) or len(answers) != len(ids)):
                answers, why = None, "standard output is not one answer per row"
    out = dict(zip(ids, answers)) if answers is not None else {i: {"error": why} for i in ids}
    with open(path_out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    if why:
        print(why, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
