#!/usr/bin/env python3
"""Unpack an implementation's published zip for a TSUNAGI row, only if it is the zip pinned in the row.

    python3 -I -B zip_unpack.py <zip, relative to the row's cwd> <sha256> <dir>      (run as a row's setup)

The zip must have exactly the sha256 given (the one its author publishes), or nothing is unpacked and the setup fails,
so the row is not run on other bytes. Every member is written under <dir>; a member with an absolute path, a ".."
segment, a drive or a symbolic link stops the setup. If <dir> exists already (a reused clone), every member must be
there with the same bytes, or the setup fails. Nothing in the zip is run here.
"""
import hashlib
import os
import stat
import sys
import zipfile


def main():
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    path, pin, dest = sys.argv[1:]
    raw = open(path, "rb").read()
    got = hashlib.sha256(raw).hexdigest()
    if got != pin:
        raise SystemExit("%s has sha256 %s, pinned %s" % (path, got, pin))
    root = os.path.realpath(dest)
    with zipfile.ZipFile(path) as z:
        targets = []
        for info in z.infolist():
            name = info.filename
            parts = name.replace("\\", "/").split("/")
            if name.startswith(("/", "\\")) or ":" in parts[0] or ".." in parts:
                raise SystemExit("unsafe member name %r" % name)
            if stat.S_ISLNK(info.external_attr >> 16):
                raise SystemExit("symbolic link member %r" % name)
            target = os.path.realpath(os.path.join(root, *parts))
            if target != root and not target.startswith(root + os.sep):
                raise SystemExit("member %r leaves %s" % (name, dest))
            targets.append((info, target))
        if os.path.exists(root):
            for info, target in targets:
                if not info.is_dir() and (not os.path.isfile(target) or open(target, "rb").read() != z.read(info)):
                    raise SystemExit("%s exists and %s differs from the zip" % (dest, info.filename))
            print("%s already holds the %d members of %s (sha256 %s)" % (dest, len(targets), path, got))
            return 0
        os.makedirs(root)
        z.extractall(root)
    print("unpacked %d members of %s (sha256 %s) into %s" % (len(targets), path, got, dest))
    return 0


if __name__ == "__main__":
    sys.exit(main())
