#!/usr/bin/env python3
"""List every way a source tree names a GitHub issue, pull request or discussion.

  python3 -I tools/attribution/github_refs.py TREE          one line per thread, most often named first
  python3 -I tools/attribution/github_refs.py TREE --json   the same as JSON, with the files
  python3 -I tools/attribution/github_refs.py --selftest

A thread can be named in four forms, and a search for links finds only the first:
  link       https://github.com/OWNER/REPO/issues/N (pull, discussions, org discussions), with its comment number
  full       OWNER/REPO#N
  repo       REPO#N (the owner is not written); with a space, REPO #N, only when the tree names REPO in one of the two
             forms above, because "entry #2" and "see #26" look the same
  word       issue #N, pull request #N, discussion #N, PR #N (the repository is not written)
A number alone (#N) is not listed: it is also a colour, a heading or a row. It is a lead for a person.
What this cannot find: a thread the tree does not name at all. For those, read GitHub's own list of issues and pull
requests by author, and the messages of the commits (docs/attribution/HS-ATTRIBUTION-INVENTORY-v2.md, section 6).
Standard library only. Reads files, runs nothing, uses no network.
"""
import collections, json, os, re, sys

LINK = re.compile(r"github\.com/(?!orgs/)([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/(?:issues|pull|discussions)/(\d+)"
                  r"(?:#(?:issuecomment-|discussioncomment-|discussion_r|pullrequestreview-)(\d+))?")
ORG = re.compile(r"github\.com/orgs/([A-Za-z0-9_.-]+)/discussions/(\d+)")
FULL = re.compile(r"(?<![\w/.-])([A-Za-z0-9][A-Za-z0-9_-]{1,38})/([A-Za-z0-9_.-]{1,60})\s?#(\d{1,6})\b")
REPO = re.compile(r"(?<![\w/.-])([A-Za-z][A-Za-z0-9_.-]{2,60})(\s?)#(\d{1,6})\b")
WORD = re.compile(r"\b(issues?|PRs?|pull requests?|discussions?)\s?#(\d{1,6})\b", re.I)
NOT_A_REPO = re.compile(r"(?i)issues?|prs?|requests?|discussions?")


def texts(root):
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d != ".git")
        for name in sorted(files):
            path = os.path.join(folder, name)
            if os.path.islink(path):
                continue
            try:
                with open(path, encoding="utf-8") as f:
                    yield os.path.relpath(path, root), f.read()
            except (UnicodeDecodeError, OSError):
                continue


def names_in(text):
    """The repository names this text writes with their owner."""
    return {m[2].lower() for r in (LINK, FULL) for m in r.finditer(text)}


def refs_in(text, names=()):
    """(repository, number, form, comment) for each reference in one text. A repository not written is '?'."""
    out = [("%s/%s" % (m[1].lower(), m[2].lower()), int(m[3]), "link", m[4]) for m in LINK.finditer(text)]
    out += [("orgs/" + m[1].lower(), int(m[2]), "link", None) for m in ORG.finditer(text)]
    out += [("%s/%s" % (m[1].lower(), m[2].lower()), int(m[3]), "full", None) for m in FULL.finditer(text)]
    out += [(m[1].lower(), int(m[3]), "repo", None) for m in REPO.finditer(text)
            if not NOT_A_REPO.fullmatch(m[1]) and (not m[2] or m[1].lower() in names)]
    out += [("?", int(m[2]), "word", None) for m in WORD.finditer(text)]
    return out


def scan(root):
    kept, names, seen, count = [], set(), {}, 0
    for path, text in texts(root):
        count += 1
        if "#" in text or "github.com" in text:
            kept.append((path, text))
            names |= names_in(text)
    for path, text in kept:
        for repo, number, form, comment in refs_in(text, names):
            t = seen.setdefault((repo, number), {"forms": collections.Counter(), "files": set(), "comments": set()})
            t["forms"][form] += 1
            t["files"].add(path)
            if comment:
                t["comments"].add(comment)
    rows = [{"repository": k[0], "number": k[1], "forms": dict(sorted(v["forms"].items())), "files": sorted(v["files"]),
             "comments": sorted(v["comments"], key=int)} for k, v in seen.items()]
    rows.sort(key=lambda r: (-sum(r["forms"].values()), r["repository"], r["number"]))
    return {"files_read": count, "threads": rows}


def selftest():
    cases = [
        ("see https://github.com/a/b.c/issues/12#issuecomment-99 now", [("a/b.c", 12, "link", "99")]),
        ("https://github.com/A/B/pull/7", [("a/b", 7, "link", None)]),
        ("https://github.com/orgs/x/discussions/3", [("orgs/x", 3, "link", None)]),
        ("reported on horizon-shield#26.", [("horizon-shield", 26, "repo", None)]),
        ("reported on horizon-shield #26.", [("horizon-shield", 26, "repo", None)]),
        ("owner/name#5", [("owner/name", 5, "full", None)]),
        ("raised on issue #52 (2026)", [("?", 52, "word", None)]),
        ("Pull request #38 and PR #40", [("?", 38, "word", None), ("?", 40, "word", None)]),
        ("color: #123456; see #26; entry #2", []),
        ("https://github.com/a/b/blob/main/x.md#L10", []),
    ]
    bad = 0
    for text, want in cases:
        got = refs_in(text, {"horizon-shield"})
        if got != want:
            bad += 1
            print("FAIL %r: %r, wanted %r" % (text, got, want))
    print("github_refs: %d of %d cases pass" % (len(cases) - bad, len(cases)))
    return 1 if bad else 0


def main(argv):
    if argv == ["--selftest"]:
        return selftest()
    if not argv or not os.path.isdir(argv[0]) or argv[1:] not in ([], ["--json"]):
        print(__doc__, file=sys.stderr)
        return 2
    found = scan(argv[0])
    if argv[1:]:
        json.dump(found, sys.stdout, indent=1)
        print()
    else:
        print("%d text files read, %d threads named" % (found["files_read"], len(found["threads"])))
        for r in found["threads"]:
            forms = ", ".join("%s %d" % f for f in r["forms"].items())
            print("%s#%d\t%s\t%d files, first %s" % (r["repository"], r["number"], forms, len(r["files"]), r["files"][0]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
