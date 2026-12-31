#!/usr/bin/env python3
"""A clone has to hold the bytes that were committed, on every system.

    python3 tools/ci/clone_bytes.py            the files of this checkout, against the blobs git holds for them
    python3 tools/ci/clone_bytes.py --clone    the same for new clones of this commit, made with the settings that rewrite line endings

Git for Windows is installed with core.autocrlf=true: a clone there gets CRLF in every text file. Corpora, expected answers and
vectors are pinned here by sha256, so each of them would then fail its pin although nobody changed it. `.gitattributes` says
`* -text`, which turns the rewriting off in every clone, whatever the settings of the person who clones.

Exit 0 when every file has its committed bytes, 1 when one does not. Nothing is fetched.
"""
import hashlib
import os
import subprocess
import sys
import tempfile

SETTINGS = [["core.autocrlf=true"], ["core.autocrlf=input"], ["core.autocrlf=false", "core.eol=crlf"]]


def git(*args, cwd):
    return subprocess.run(["git", *args], cwd=cwd, check=True, stdout=subprocess.PIPE).stdout


def differ(root):
    """(files compared, names whose bytes on disk are not the committed bytes). Links and submodules are not files here."""
    names, bad = 0, []
    for line in git("ls-tree", "-r", "-z", "HEAD", cwd=root).split(b"\0"):
        if not line:
            continue
        meta, name = line.split(b"\t", 1)
        mode, _, blob = meta.split(b" ")
        if mode not in (b"100644", b"100755"):
            continue
        names += 1
        path = os.path.join(root, *os.fsdecode(name).split("/"))
        try:
            with open(path, "rb") as f:
                body = f.read()
        except OSError:
            bad.append(os.fsdecode(name) + " (cannot be read)")
            continue
        if hashlib.new("sha1" if len(blob) == 40 else "sha256", b"blob %d\0" % len(body) + body).hexdigest().encode() != blob:
            bad.append(os.fsdecode(name))
    return names, bad


def say(what, names, bad):
    print("%s: %d files, %d with other bytes%s" % (what, names, len(bad), "" if not bad else ": " + ", ".join(bad[:5]) + (" ..." if len(bad) > 5 else "")))
    return names == 0 or bool(bad)


def main(args):
    if args not in ([], ["--clone"]):
        print(__doc__)
        return 2
    root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    if not args:
        return 1 if say("this checkout", *differ(root)) else 0
    wrong = False
    for settings in SETTINGS:
        with tempfile.TemporaryDirectory() as tmp:
            to = os.path.join(tmp, "clone")
            git("clone", "-q", *[x for s in settings for x in ("-c", s)], root, to, cwd=tmp)
            wrong |= say("a clone with " + " and ".join(settings), *differ(to))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
