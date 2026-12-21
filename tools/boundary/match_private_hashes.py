#!/usr/bin/env python3
"""Names of private paths, matched by hash. Reads tracked paths on stdin, one per line, and prints one line per path
that a rule in private_hashes.txt names. Exit 1 if any path matched, 0 if none.

    git ls-files | python3 -I tools/boundary/match_private_hashes.py tools/boundary/private_hashes.txt

Exit 0: no path matched. Exit 1: a path matched. Exit 2: the rules or the input could not be read (the caller must
refuse, not pass).

A rule line is: KIND LENGTH SHA256 [SUFFIX ...]. The hash is SHA-256 of "hs-boundary-v1" + NUL + the name. LENGTH is the
name's length in characters, so a prefix or substring rule hashes only pieces of that length.
  seg      a path segment equal to the name (a directory anywhere, or the file name)
  dir      a directory segment equal to the name (not the last segment)
  dirpair  two consecutive directory segments "a/b" equal to the name
  name     the file name (last segment) equal to the name
  prefix   the file name starts with the name and ends with one of the SUFFIXes
  contains the file name contains the name
The hashes keep the names out of the public tree. They do not keep a guessed name secret: anyone who suspects a name
can hash it and compare. The names were also in this file's history before 2026-12-22.
"""
import hashlib, sys

TAG = b"hs-boundary-v1\x00"


def h(s):
    return hashlib.sha256(TAG + s.encode("utf-8")).hexdigest()


def load(path):
    rules = []
    for raw in open(path, encoding="utf-8"):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        kind, n, digest, sufs = parts[0], int(parts[1]), parts[2], tuple(parts[3:])
        if kind not in {"seg", "dir", "dirpair", "name", "prefix", "contains"} or len(digest) != 64 or n < 1:
            raise ValueError("bad rule: %s" % line)
        rules.append((kind, n, digest, sufs))
    return rules


def hits(path, rules):
    segs = path.split("/")
    dirs, base = segs[:-1], segs[-1]
    out = []
    for kind, n, digest, sufs in rules:
        if kind == "seg":
            ok = any(len(s) == n and h(s) == digest for s in segs)
        elif kind == "dir":
            ok = any(len(s) == n and h(s) == digest for s in dirs)
        elif kind == "dirpair":
            ok = any(len(a) + 1 + len(b) == n and h(a + "/" + b) == digest for a, b in zip(dirs, dirs[1:]))
        elif kind == "name":
            ok = len(base) == n and h(base) == digest
        elif kind == "prefix":
            ok = len(base) >= n and (not sufs or base.endswith(sufs)) and h(base[:n]) == digest
        else:
            ok = any(h(base[i:i + n]) == digest for i in range(0, len(base) - n + 1))
        if ok:
            out.append("%s %s" % (kind, digest[:8]))
    return out


def main():
    try:
        rules = load(sys.argv[1])
        if not rules:
            raise ValueError("no rules in %s" % sys.argv[1])
    except Exception as e:  # unreadable or malformed rules: the caller refuses
        print("named private path rules unreadable: %s" % e, file=sys.stderr)
        return 2
    found = 0
    for p in filter(None, (l.rstrip("\n") for l in sys.stdin)):
        for r in hits(p, rules):
            print("private path tracked: %s  (rule %s)" % (p, r))
            found = 1
    return found


if __name__ == "__main__":
    sys.exit(main())
