#!/usr/bin/env python3
"""Find what came to a repository from outside, and what an inventory of it left out.

  python3 -I find_contributions.py REPO --own own.json [--commit C] [--record record.json] [--inventory FILE] [--json]
  python3 -I find_contributions.py REPO --own own.json --authors [--record record.json]     who counts as ours, who does not
  python3 -I find_contributions.py --fetch-record OWNER/REPO record.json      the only part that uses the network
  python3 -I find_contributions.py --selftest

REPO is a git clone. Fetch the pull requests into it once, with plain git, no account and no API:
  git fetch origin 'refs/pull/*/head:refs/pull/*/head'

Four sources, each of which sees what the others cannot:
  tree     every form in which a file names a thread (github_refs.py), with the line and the heading above it
  history  the commit messages, and the date of each
  pulls    refs/pull/N/head: who wrote it, and whether its bytes are in the commit, also when nothing names it
  record   who wrote in which thread and when, reviews included, and which threads the text of a pull request names
           (made by --fetch-record; without it, who wrote first is not known)

The rules, all of them mechanical:
  merged    somebody outside wrote a commit of the pull request, or opened it, and what it changed is at the commit
  changed   somebody outside wrote in the thread (a comment, a review, or the thread itself), and later
              a commit of ours names the thread and changes a file, or
              a pull request of ours names it in its text (the thread, one of its comments or a review) and is merged, or
              the thread is a pull request of ours, a commit was added to it after that, and it is merged
  A number without a repository ("#52", "issue #52") is given to a repository by these steps, and the step is printed:
    said here       the same message or paragraph names OWNER/REPO#52, REPO#52 or "REPO issue #52"
    ours            our own thread 52 existed when the line was written: a number alone means the repository it stands in.
                    In a commit message it must also have been alive, that is, somebody had written in it in the days
                    before (known from the record): a commit names a thread while it is alive, and small numbers exist
                    in every repository
    said in the file otherwise: another paragraph of the file names it with one repository
    named beside it otherwise, or after "their" or "his": one other repository stands beside the number
    said elsewhere  otherwise: exactly one other repository has this number in the tree or the history
    ours, quiet     our own thread existed, it was quiet, and nothing points elsewhere
  and if none of them holds, the number is not a thread we can name (--json lists those).
  One thing goes before "ours". When a commit message, or the text of a merged pull request, says "#52" alone, and the lines
  that this commit or pull request changed name the thread 52 of another repository and not ours, then the writer may have
  meant the other one. No match is offered, and the last lines say that a person decides, and between which.
  Not asked: the number in the subject of a merge ("Merge pull request #52", "... (#52)"), which is that pull request
  itself; and, when there is a record, a number in whose thread of ours nobody outside wrote, since no match would be
  offered there anyway.
A repository that was moved or renamed: give its former names in own.json as "former": ["OLD-OWNER/REPO", ...]. A link
to a former name is then read as ours, and not as a thread of another repository.
With --inventory: every thread that a rule finds and the inventory does not list is printed, and the exit status is 1
if there is one. Standard library and git only.
"""
import argparse, bisect, collections, datetime, hashlib, json, os, re, subprocess, sys, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)   # python3 -I leaves the script's own folder out
import github_refs as refs

# ---- read_json_file block: begin. furui_witness.py and find_contributions.py carry this block byte for byte (ops/no_raw_file_read.mjs checks it) ----
UNREADABLE_EXIT = 4

_IN_OUT = 'where in.json is this file: [IO.File]::WriteAllText("$PWD\\out.json", [IO.File]::ReadAllText("$PWD\\in.json"%s))'
FIX = {
    "utf8_bom": "save it as UTF-8 without a BOM (Windows PowerShell 5.1 adds one with -Encoding utf8). In PowerShell, " + _IN_OUT % "",
    "utf16_bom": "save it as UTF-8 without a BOM (Windows PowerShell 5.1 writes UTF-16 with > and Out-File). In PowerShell, " + _IN_OUT % "",
    "utf32_bom": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % "",
    "utf16le": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % ", [Text.Encoding]::Unicode",
    "utf16be": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % ", [Text.Encoding]::BigEndianUnicode",
    "not_utf8": "save it as UTF-8 without a BOM; it may be in a legacy code page (Windows PowerShell 5.1 Set-Content writes one). In Windows PowerShell 5.1, " + _IN_OUT % ", [Text.Encoding]::Default",
    "nul": "save it as UTF-8 text; JSON never holds a NUL byte.",
    "no_file": "check the path.",
    "empty": "the program that was to write it may have stopped early; write it again.",
    "not_json": "it may be cut short, or it may be another file than the one you meant; write it again as one JSON text.",
}


def sniff(b):
    """None when the bytes are readable, else (kind, form) naming what was seen."""
    b = bytes(b)
    if b.startswith(b"\xef\xbb\xbf"):
        return "utf8_bom", "it is UTF-8 with a byte order mark (EF BB BF), not UTF-8 without one"
    if b.startswith(b"\xff\xfe\x00\x00"):
        return "utf32_bom", "it is UTF-32LE with a byte order mark (FF FE 00 00), not UTF-8"
    if b.startswith(b"\x00\x00\xfe\xff"):
        return "utf32_bom", "it is UTF-32BE with a byte order mark (00 00 FE FF), not UTF-8"
    if b.startswith(b"\xff\xfe"):
        return "utf16_bom", "it is UTF-16LE with a byte order mark (FF FE), not UTF-8"
    if b.startswith(b"\xfe\xff"):
        return "utf16_bom", "it is UTF-16BE with a byte order mark (FE FF), not UTF-8"
    z = b.find(b"\x00")
    if z >= 0:
        if len(b) >= 2 and b[0] != 0 and b[1] == 0:
            return "utf16le", "it looks like UTF-16LE without a byte order mark (a NUL after the first byte), not UTF-8"
        if len(b) >= 2 and b[0] == 0 and b[1] != 0:
            return "utf16be", "it looks like UTF-16BE without a byte order mark (a NUL before the first character), not UTF-8"
        return "nul", "it holds a NUL byte at offset %d, which UTF-8 text never does" % z
    try:
        b.decode("utf-8")
    except UnicodeDecodeError as e:
        return "not_utf8", "it is not UTF-8: byte 0x%02X at offset %d does not start a UTF-8 sequence" % (b[e.start], e.start)
    return None


def json_form(b, lines=False):
    """None when readable bytes hold one JSON text, else (kind, form). Only the syntax is looked at: what a command thinks
    of a repeated member name or a large number is the command's own check, and its own answer. With lines=True, JSON
    lines are readable as well when the first line is a JSON text."""
    if not b:
        return "empty", "it is empty"

    def no(x):
        raise ValueError(x)   # NaN and Infinity are not JSON
    text = bytes(b).decode("utf-8")
    for t in (text, text.split("\n", 1)[0]) if lines else (text,):
        try:
            json.loads(t, parse_constant=no, parse_int=len, parse_float=len)
            return None
        except RecursionError:
            return None   # nested deeper than this Python reads: the command says so itself
        except ValueError:
            pass
    return "not_json", "it is UTF-8 text but not JSON"


def cannot_open(path):
    """What to say of a path that could not be opened, in the same words on every system."""
    if os.path.isdir(path):
        return "it is a directory"
    return "it could not be opened" if os.path.exists(path) else "there is no such file"


def refusal_lines(prog, path, kind, form):
    """The two lines a command prints on stderr for a refused file."""
    return "%s: could not read %s: %s. Nothing was checked.\n%s: fix: %s\n" % (prog, path, form, prog, FIX[kind])


# ---- read_json_file block: end ----

def read_checked_bytes(path, json_text=True, prog='find_contributions'):
    """The bytes of a file handed to this tool, after the checks of the block above. A file that is not there, or is not one
    JSON text in UTF-8 without a BOM, prints the two lines and ends the tool with exit 4 (nothing was checked).
    json_text=False is for a file that is not JSON."""
    try:
        with open(path, "rb") as f:
            b = f.read()
    except OSError:
        b, s = None, ("no_file", cannot_open(path))
    else:
        s = sniff(b) or (json_form(b) if json_text else None)
    if s:
        sys.stderr.write(refusal_lines(prog, path, s[0], s[1]))
        raise SystemExit(UNREADABLE_EXIT)
    return b


BARE = re.compile(r"(?<![\w/&#.-])#(\d{1,6})\b(?![-\w])")
MERGE = re.compile(r"^Merge (?:pull request|PR) #(\d+)")
SQUASH = re.compile(r"\(#(\d+)\)\s*$")
HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*#*$")
VERSION = re.compile(r"\bv?\d+\.\d+(?:\.\d+)?\b")
CREDIT = re.compile(r"\b(?:reported|raised|found|filed|asked|noticed|given|sent|shown|suggested|spotted|pointed out|written) "
                    r"(?:here )?by @?([A-Za-z][\w-]{1,38})")
SIDE = re.compile(r"(?<![\w/.-])(?:([A-Za-z0-9][\w-]{1,38})/)?([A-Za-z][\w.-]{2,60}) (?:issues?|discussions?|PRs?|pull requests?) #?(\d{1,6})\b", re.I)
PLACE = re.compile(r"(?<!api\.)github\.com/(?!orgs/|repos/|users/|apps/|settings/|marketplace/)([A-Za-z0-9][\w-]{0,38})/([\w.-]{1,60}?)(?=\.git\b|[/\s)\"'>\]#?,;:]|\.?$|\.\s)", re.M)
TEXT_LIMIT = 4_000_000
QUIET = 7 * 86400
FOUND = ("merged", "changed", "named by a commit")
WAITS = (5, 15, 40, 90)      # seconds between tries when GitHub is only busy (429, 5xx) or cannot be reached


def git(repo, *args, data=None, text=True, ok=(0,)):
    # A partial clone fetches what it lacks, a pack at a time. When the packs pile up, such a fetch can start git's own
    # clean-up in the background, which repacks under the next command and stops it (seen with git 2.50.1). None here.
    r = subprocess.run(["git", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-C", repo] + list(args), input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode not in ok:
        raise SystemExit("git %s: %s" % (args[0], r.stderr.decode("utf-8", "replace").strip()[:300]))
    return r.stdout.decode("utf-8", "replace") if text else r.stdout


def when(s):
    return int(datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())


def credited(text, own):
    """The names that a text credits: "reported by NAME". A name has a capital, a digit or a hyphen."""
    return [w for w in CREDIT.findall(text) if re.search(r"[A-Z0-9_-]", w) and not own.account(w)]


def theirs(n, text):
    """Whether a text calls the number somebody else's: "his pull request #11", "in their issue 5"."""
    return re.search(r"(?i)(?:\b(?:his|her|their|its)|'s) (?:own )?(?:issue|discussion|PR|pull request) #?%d\b" % n, text)


def day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


class Own:
    """Which accounts, names and addresses are the project's own. Addresses are given as sha256, so that the file
    lists none."""
    def __init__(self, d):
        if "/" not in d.get("repository", "") or not d.get("accounts"):
            raise SystemExit("the file for --own needs a repository (OWNER/REPO) and accounts (a list of logins)")
        self.repo = d["repository"].lower()
        self.name = self.repo.split("/")[1]
        self.accounts = {a.lower() for a in d["accounts"]}
        self.mails = set(d.get("emails_sha256", []))
        self.domains = tuple("@" + x.lower() for x in d.get("email_domains", []))
        self.former = {x.lower() for x in d.get("former", [])} - {self.repo}    # names this repository had before it moved

    def canon(self, repo):
        """OWNER/REPO, with a former name of ours read as ours."""
        return self.repo if repo and repo.lower() in self.former else repo

    def account(self, login):
        return login.lower() in self.accounts or login.endswith("[bot]")

    def mail(self, address):
        a = address.lower()
        login = re.fullmatch(r"(?:\d+\+)?([^@]+)@users\.noreply\.github\.com", a)
        return (a.endswith(self.domains) if self.domains else False) or hashlib.sha256(a.encode()).hexdigest() in self.mails \
            or bool(login and self.account(login[1]))


def commits_of(repo, commit):
    """Every commit that leads to the commit, oldest first."""
    raw = git(repo, "log", commit, "--reverse", "--no-renames", "--format=%x01%H%x00%ct%x00%an%x00%ae%x00%P%x00%B%x00", "--name-only")
    out = []
    for c in raw.split("\x01")[1:]:
        sha, t, name, mail, parents, body, files = c.split("\x00")
        out.append({"sha": sha, "time": int(t), "name": name, "mail": mail, "parents": parents.split(), "body": body,
                    "files": [f for f in files.split("\n") if f]})
    return out


def heads_of(repo):
    """(number, sha, author, address, time) of the last commit of every pull request, from refs/pull/N/head alone."""
    rows = [re.match(r"refs/pull/(\d+)/head ([0-9a-f]{40}) (.*?)\0(.*?)\0(\d+)$", line) for line in
            git(repo, "for-each-ref", "--format=%(refname) %(objectname) %(authorname)%00%(authoremail:trim)%00%(authordate:unix)", "refs/pull").splitlines()]
    return [(int(m[1]), m[2], m[3], m[4], int(m[5])) for m in rows if m]


def authors(repo, own, commit="HEAD", record=None):
    """Everybody who wrote a commit or a pull request, one row for each address: (ours or outside, the name, commits,
    pull requests, who opened those, the sha256 of the address). For writing own.json."""
    names, commits, pulls, opened = (collections.defaultdict(collections.Counter) for _ in range(4))
    for row in git(repo, "log", commit, "--format=%an%x00%ae").splitlines():
        name, mail = row.split("\0")
        names[mail][name] += 1
        commits[mail][1] += 1
    for n, _, name, mail, _ in heads_of(repo):
        names[mail][name] += 1
        pulls[mail][1] += 1
        r = (record or {"threads": {}})["threads"].get(str(n))
        opened[mail].update([r["wrote"][0]["by"]] if r else [])
    rows = [("ours" if own.mail(m) else "outside", names[m].most_common(1)[0][0], commits[m][1], pulls[m][1], sorted(opened[m]),
             hashlib.sha256(m.lower().encode()).hexdigest()) for m in names]
    return sorted(rows, key=lambda r: (r[0] == "ours", -r[2] - r[3], r[1], r[5]))


def pulls_of(repo, commit, own, commits, record=None):
    """The pull requests in which somebody outside wrote a commit, or that somebody outside opened (known from the
    record): {number: {...}}. Read from refs/pull/N/head. The last commit alone does not tell: it is often ours, when
    we took main into the branch or added a word before the merge."""
    inside, heads, brought = {c["sha"] for c in commits}, heads_of(repo), {}
    for c in commits:
        for parent in c["parents"][1:]:
            brought.setdefault(parent, c)                # the merge that brought a head in
    wanted, state = {}, {}
    for n, head, name, mail, t in heads:
        rows = [(name, mail, str(t), head, "")]
        if head in brought or head not in inside:        # all that the pull request holds and main did not
            rows = [row.split("\0") for row in
                    git(repo, "log", "--format=%an%x00%ae%x00%ct%x00%H%x00%P", head, "^" + (brought[head]["parents"][0] if head in brought else commit)).splitlines()]
        wrote = collections.Counter(row[0] for row in rows if not own.mail(row[1]))
        r = (record or {"threads": {}})["threads"].get(str(n))
        opener = r["wrote"][0] if r and not own.account(r["wrote"][0]["by"]) and not r["wrote"][0].get("bot") else None
        if not wrote and not opener:
            state[n] = {"ours": True, "merged": None, "added": sorted((int(row[2]), row[3]) for row in rows if len(row[4].split()) < 2)}
            continue
        p = {"ours": False, "head": head, "author": wrote.most_common(1)[0][0] if wrote else opener["by"], "time": t, "merged": None, "how": None}
        state[n] = p
        if head in inside:
            p["merged"], p["how"], p["commit"] = "yes", "its commits are in the history", brought.get(head, {"sha": head})["sha"]
            continue
        base = git(repo, "merge-base", head, commit, ok=(0, 1)).strip()
        if not base:      # its history and ours have no commit in common: nothing to compare its bytes with
            p["how"] = "no history in common with the commit"
            continue
        blobs = set()
        for row in git(repo, "diff-tree", "-r", "--no-commit-id", "--no-renames", "--no-abbrev", "--raw", base, head).splitlines():
            meta, path = row.split("\t", 1)
            blobs.add((path, meta.split()[3]))
        wanted[n] = blobs
    if wanted:   # the same bytes at the same paths in one commit of ours: a squash, a rebase, or a copy
        need = set().union(*wanted.values())
        seen, cur = collections.defaultdict(set), None
        for row in git(repo, "log", commit, "--format=%x01%H", "--raw", "--no-abbrev", "--no-renames").splitlines():
            if row.startswith("\x01"):
                cur = row[1:]
            elif row.startswith(":"):
                meta, path = row.split("\t", 1)
                k = (path.split("\t")[-1], meta.split()[3])
                if k in need:
                    seen[cur].add(k)
        order = {c["sha"]: i for i, c in enumerate(commits)}
        for n, blobs in wanted.items():
            p = state[n]
            later = {c["sha"] for c in commits if c["time"] >= p["time"]}   # what was here before it did not come from it
            named = [c for c in commits if c["sha"] in later and (lambda m: m and int(m[1]) == n)(SQUASH.search(c["body"].split("\n", 1)[0]))]
            whole = sorted((s for s, k in seen.items() if blobs and blobs <= k and s in later), key=order.get)
            if whole:
                p["merged"], p["how"], p["commit"] = "yes", "the same bytes at the same paths in one commit", whole[0]
            elif named:
                p["merged"], p["how"], p["commit"] = "yes", "a commit that carries its number", named[0]["sha"]
    return state, sorted((n, t) for n, _, _, _, t in heads)


def read_tree(repo, commit, skip):
    """(path, text) of every text file at the commit."""
    items = []
    for row in git(repo, "ls-tree", "-r", "-z", commit).split("\0"):
        if row:
            meta, path = row.split("\t", 1)
            mode, kind, sha = meta.split()
            if kind == "blob" and mode != "120000" and not path.startswith(tuple(skip) or ("\0",)):
                items.append((path, sha))
    out = git(repo, "cat-file", "--batch", data="".join(s + "\n" for _, s in items).encode(), text=False)
    at = 0
    for path, sha in items:
        end = out.index(b"\n", at)
        size = int(out[at:end].split()[2])
        body = out[end + 1:end + 1 + size]
        at = end + 2 + size
        if size <= TEXT_LIMIT and b"\0" not in body[:8000]:
            yield path, body.decode("utf-8", "replace")


def paragraph(lines, i):
    """The line and up to two on each side, not past an empty one."""
    a, b = i, i
    while a > max(0, i - 2) and lines[a - 1].strip():
        a -= 1
    while b < min(len(lines) - 1, i + 2) and lines[b + 1].strip():
        b += 1
    return "\n".join(lines[a:b + 1])


class Finder:
    def __init__(self, own, commits, pulls, record, changed=lambda c: c["files"], lines=lambda c: ""):
        self.own, self.commits, self.record, self.changed, self.lines = own, commits, record, changed, lines
        self.pulls = dict(pulls)          # number -> the time its last commit was written
        self.carried, high = [], 0        # (time, the highest number that a merge of ours had carried by then)
        for c in sorted(commits, key=lambda c: c["time"]):
            high = max(high, self.merge_of(c) or 0)
            self.carried.append((c["time"], high))
        self.threads = {}
        self.names, self.owners = {own.name}, {own.repo}
        self.explicit = collections.defaultdict(set)   # number -> the repositories that are written with it
        self.unresolved, self.asked = [], []

    def exists(self, n, t):
        """Whether our own thread n existed at time t. Without the record: True when a merge had already carried a
        number as high, None (it may) when n is a little above the highest, False otherwise. Numbers only grow."""
        if self.record:
            r = self.record["threads"].get(str(n))
            return bool(r) and when(r["at"]) <= t
        i = bisect.bisect_right(self.carried, (t, float("inf")))
        high = self.carried[i - 1][1] if i else 0
        return True if n <= high else None if n <= high + 50 else False

    def merge_of(self, c):
        """The number that a merge wrote into the subject itself: always a pull request of our own repository."""
        subject = c["body"].split("\n", 1)[0]
        m = MERGE.match(subject) or SQUASH.search(subject)
        return int(m[1]) if m and self.pulls.get(int(m[1]), c["time"] + 1) <= c["time"] else None

    def alive(self, n, t):
        """Whether somebody had written in our own thread n in the days before t. None: not known without the record."""
        if not self.record:
            return None
        r = self.record["threads"].get(str(n))
        return any(-3600 <= t - when(w["at"]) <= QUIET for w in r["wrote"]) if r else False

    def full(self, repo):
        """OWNER/REPO for a repository written without its owner. None when no text writes that name with one owner."""
        if "/" in repo:
            return self.own.canon(repo)
        if repo == self.own.name:
            return self.own.repo
        known = {r for r in self.owners if r.split("/")[1] == repo}
        return known.pop() if len(known) == 1 else None

    def learn(self, texts):
        """First pass: which repositories are named with their owner, and which numbers are written with a repository."""
        texts, self.owners = list(texts), {self.own.repo}
        for text in texts:
            for m in list(refs.LINK.finditer(text)) + list(refs.FULL.finditer(text)) + list(PLACE.finditer(text)):
                self.owners.add("%s/%s" % (m[1].lower(), m[2].lower()))
        self.names = {r.split("/")[1] for r in self.owners}
        for text in texts:
            for repo, n in self.said(text):
                self.explicit[n].add(repo)

    def said(self, text):
        """The threads that a text names together with their repository."""
        out = [(self.full(r), n) for r, n, _, _ in refs.refs_in(text, self.names) if r != "?"]
        for m in SIDE.finditer(text):
            out.append((self.full(("%s/%s" % (m[1], m[2]) if m[1] else m[2]).lower()), int(m[3])))
        return [(r, n) for r, n in out if r]

    def beside(self, text):
        """The repositories of others that a text names, with or without a number."""
        low = text.lower()
        near = {"%s/%s" % (m[1], m[2]) for m in PLACE.finditer(low)} | {r for r, _ in self.said(text)}
        near |= {self.full(w) for w in re.findall(r"(?<![\w/.-])[a-z][\w.-]*[\w](?![\w/])", low) if w in self.names and re.search(r"[-\d_]", w)}
        near |= {w for w in re.findall(r"(?<![\w/.-])[a-z0-9][\w-]*/[\w.-]*\w", low) if w in self.owners}
        return {r for r in (self.own.canon(x) for x in near) if r and r != self.own.repo and r.split("/")[0] not in self.own.accounts}

    def give(self, n, t, here, near_text, whole=None):
        """The repository of a number written alone at time t, and the step that says so. here: the threads that the
        message or the paragraph names in full; whole: the ones that the whole file does, when it is a file."""
        said = {r for r, m in here if m == n}
        if len(said) == 1:
            return said.pop(), "said here"
        exists, alive = self.exists(n, t), self.alive(n, t)
        alien = theirs(n, near_text)
        other, near = self.explicit[n] - {self.own.repo}, self.beside(near_text)
        if exists and not alien and (len(near & other) != 1 if whole is not None else alive if self.record else not near):
            return self.own.repo, "ours"
        for pool, step in (({r for r, m in whole or () if m == n} if not alien else set(), "said in the file"), (near & other, "named beside it"), (other if not alien else set(), "said elsewhere"),
                           (near if not other or alien else set(), "named beside it")):
            if len(pool) == 1:
                return pool.pop(), step
        if exists is not False and not alien and (self.record or not near):
            return self.own.repo, "ours, quiet" if self.record else "ours"
        return None, "%d other repositories have this number, %d stand beside it" % (len(other), len(near))

    def meant(self, c, n, where):
        """Whether a number written alone can be taken for ours. Not when the lines that the commit changed name this number
        of another repository and never ours: that is a question for a person, and it is kept in self.asked."""
        if c["sha"] not in self.told:
            self.told[c["sha"]] = self.said(self.lines(c))
        there = {r for r, m in self.told[c["sha"]] if m == n}
        if not there or self.own.repo in there:
            return True
        self.asked.append({"commit": c["sha"][:12], "where": where, "number": n, "ours": "%s#%d" % (self.own.repo, n), "or": ["%s#%d" % (r, n) for r in sorted(there)]})
        return False

    def thread(self, repo, n):
        return self.threads.setdefault((repo, n), {"mentions": [], "commits": [], "texts": [], "links": 0, "credits": collections.Counter()})

    def history(self):
        self.told = {}                    # commit -> the threads that the lines it changed name together with their repository
        for c in self.commits:
            here = self.said(c["body"])
            got = {(r, n): "said here" for r, n in here}
            alone = {int(m[1]) for m in BARE.finditer(c["body"])} | {n for r, n, _, _ in refs.refs_in(c["body"], self.names) if r == "?"}
            carried = self.merge_of(c)
            for n in alone:
                r, step = (self.own.repo, "ours") if n == carried else self.give(n, c["time"], here, c["body"])
                if r == self.own.repo and n != carried and step != "said here" and not self.meant(c, n, "the message of commit " + c["sha"][:8]):
                    continue
                if r:
                    got.setdefault((r, n), step)
                else:
                    self.unresolved.append((c["sha"][:8], n, step))
            who = credited(c["body"], self.own)
            for (r, n), step in got.items():
                th = self.thread(r, n)
                th["commits"].append(dict(c, step=step))
                th["credits"].update(who)
            pr = ((self.record or {"threads": {}})["threads"].get(str(carried)) or {})
            lone = pr.get("alone")                  # the numbers that stood alone in its text (hs-thread-record-v4)
            for r, n, ids, *old in pr.get("names", []):
                r = self.own.canon(r)
                if (r, n) != (self.own.repo, carried):       # what the text of the merged pull request names
                    # v3 kept "alone" as a fourth item of each name; a record made before 2026-12-27 does not say, so it may have
                    alone = old[0] if old else (n in lone) if lone is not None else True
                    if r == self.own.repo and not ids and alone and not self.meant(c, n, "the text of pull request %d" % carried):
                        continue
                    self.thread(r, n)["texts"].append({"pull": carried, "at": when(self.record["threads"][str(carried)]["at"]), "sha": c["sha"],
                                                       "time": c["time"], "files": len(self.changed(c)), "ids": ids})

    def tree(self, files, dated):
        for path, text in files:
            found = refs.refs_in(text, self.names)
            if not found:
                continue
            here, met = self.said(text), set()
            lines = text.split("\n")
            starts = [0]
            for line in lines:
                starts.append(starts[-1] + len(line) + 1)
            heads = [(i, HEADING.match(x)[1]) for i, x in enumerate(lines) if HEADING.match(x)] if path.lower().endswith((".md", ".rst", ".txt")) else []
            for rx in (refs.LINK, refs.FULL, refs.REPO, refs.WORD):
                for m in rx.finditer(text):
                    hit = refs.refs_in(m[0], self.names)
                    if not hit:
                        continue
                    repo, n, form, _ = hit[0]
                    if m.end() in met:
                        continue
                    met.add(m.end())
                    line = bisect.bisect_right(starts, m.start()) - 1
                    step = "said here"
                    if repo == "?":
                        near = paragraph(lines, line)
                        repo, step = self.give(n, dated(path, line + 1, n), self.said(near), near, here)
                        if not repo:
                            self.unresolved.append(("%s:%d" % (path, line + 1), n, step))
                            continue
                    repo = self.full(repo)
                    if not repo:
                        continue
                    above = [h for h in heads if h[0] <= line]
                    th = self.thread(repo, n)
                    th["mentions"].append({"path": path, "line": line + 1, "form": form, "step": step,
                                           "under": above[-1][1] if above else None, "under_line": above[-1][0] + 1 if above else None})
                    th["links"] += form == "link"
                    th["credits"].update(credited(" ".join(lines[line:line + 2]), self.own))


def dater(repo, commit, commits, exists):
    """When a line was written: by git blame, and only if it matters. It does when our thread n did not exist at the
    first commit of the file and did at the last; otherwise the first will do, and no file has to be fetched."""
    span, memo = {}, {}
    for c in commits:
        for path in c["files"]:
            span[path] = (span.get(path, (c["time"],))[0], c["time"])

    def at(path, line, n):
        first, last = span.get(path, (None, None))
        if first is not None and exists(n, first) == exists(n, last):
            return first
        if path not in memo:
            times, by, sha, k = {}, {}, None, 0
            for row in git(repo, "blame", "--porcelain", commit, "--", path).split("\n"):
                m = re.match(r"([0-9a-f]{40}) \d+ (\d+)", row)
                if m:
                    sha, k = m[1], int(m[2])
                elif row.startswith("committer-time "):
                    times[sha] = int(row[15:])
                elif row.startswith("\t"):
                    by[k] = sha
            memo[path] = {k: times[s] for k, s in by.items()}
        return memo[path][line]
    return at


def outside(record, own, n, until):
    """What somebody outside wrote in our own thread n by then: [{by, at, id, review}, ...]."""
    r = (record or {"threads": {}})["threads"].get(str(n))
    return [w for w in r["wrote"] if not own.account(w["by"]) and not w.get("bot") and when(w["at"]) <= until] if r else []


def judge(key, th, pull, record, own, until, taken=None):
    """The verdict, by the two rules. A thread elsewhere is only listed: who wrote first there is not in our record.
    taken: the commit with which our own pull request came into the history."""
    repo, n = key
    if repo != own.repo:
        return "elsewhere", [c["sha"] for c in th["commits"] if c["files"]] + [t["sha"] for t in th["texts"] if t["files"]]
    if pull and pull["merged"]:
        return "merged", [pull["commit"]]
    if pull and pull["ours"] and not record:
        return "ours", []
    wrote = outside(record, own, n, until)
    first = min((when(w["at"]) for w in wrote), default=None)
    if pull and not pull["ours"] and first is None:
        first = pull["time"]
    after = [c["sha"] for c in th["commits"] if c["files"] and (first is not None and c["time"] >= first)]
    if first is not None:
        # a text that names what somebody outside wrote was written after it; one that names the thread alone, when it was opened after it
        ids = {w.get("id") for w in wrote}
        after += [t["sha"] for t in th["texts"] if t["files"] and (ids & set(t["ids"]) or t["at"] >= first)]
        if taken and pull and pull["ours"]:
            later = [sha for t, sha in pull["added"] if t > first]
            after += later + [taken["sha"]] if later else []
    if first is not None and after:
        return "changed", after
    if first is not None:
        return "no commit names it", []
    if record:
        return "nobody outside wrote", []
    return ("named by a commit" if any(c["files"] for c in th["commits"]) else "named"), [c["sha"] for c in th["commits"] if c["files"]]


def entry(th):
    """The mention that stands under a heading with a version or a date: the place where the change is told."""
    m = [x for x in th["mentions"] if x["under"] and (VERSION.search(x["under"]) or re.search(r"\d{4}-\d\d-\d\d", x["under"]))]
    return min(m, key=lambda x: (not re.search(r"(?i)change|release|history", x["path"]), len(x["path"]), x["line"])) if m else None


def run(repo, own, commit="HEAD", record=None, skip=()):
    commit = git(repo, "rev-parse", commit + "^{commit}").strip()
    commits = commits_of(repo, commit)
    pulls, numbers = pulls_of(repo, commit, own, commits, record)
    until = commits[-1]["time"]

    def changed(c):
        """The files that a commit changed. For a merge against its first parent: git log shows none there."""
        return c["files"] or (git(repo, "diff", "--name-only", "--no-renames", c["parents"][0], c["sha"]).splitlines() if len(c["parents"]) > 1 else [])

    def lines(c):
        """The lines that a commit took out or put in, a merge against its first parent."""
        d = git(repo, "diff", "--unified=0", "--no-renames", "--no-color", "--no-ext-diff", c["parents"][0], c["sha"]) if c["parents"] else ""
        return "\n".join(x[1:] for x in d.splitlines() if x[:1] in "+-" and x[:3] not in ("+++", "---"))
    f, taken = Finder(own, commits, numbers, record, changed, lines), {}
    for c in commits:
        taken.setdefault(f.merge_of(c), c)
    files = [(p, t) for p, t in read_tree(repo, commit, skip) if "#" in t or "github.com" in t]
    f.learn([t for _, t in files] + [c["body"] for c in commits])
    f.history()
    f.tree(files, dater(repo, commit, commits, f.exists))
    keys = set(f.threads) | {(own.repo, n) for n, p in pulls.items() if p["merged"]}
    if record:
        keys |= {(own.repo, int(n)) for n, r in record["threads"].items()
                 if any(not own.account(w["by"]) and not w.get("bot") and when(w["at"]) <= until for w in r["wrote"])}
    rows, shas, order = [], {c["sha"]: c for c in commits}, {c["sha"]: i for i, c in enumerate(commits)}
    for key in keys:
        th = f.threads.get(key) or {"mentions": [], "commits": [], "texts": [], "links": 0, "credits": {}}
        p = pulls.get(key[1]) if key[0] == own.repo else None
        verdict, by = judge(key, th, p, record, own, until, taken.get(key[1]) if key[0] == own.repo else None)
        here = {w["id"]: w for w in outside(record, own, key[1], until) if w.get("id")} if key[0] == own.repo else {}
        rows.append({"thread": "%s#%d" % key, "repository": key[0], "number": key[1], "verdict": verdict,
                     "commits": [{"sha": s[:12], "day": day(shas[s]["time"]), "subject": shas[s]["body"].split("\n", 1)[0], "files": len(changed(shas[s]))}
                                 for s in sorted(set(by) & set(shas), key=lambda s: order[s])],
                     "texts": [{"pull": t["pull"], "commit": t["sha"][:12], "names": [{"id": i, "by": here[i]["by"], "review": here[i].get("review")} for i in t["ids"] if i in here]}
                               for t in th["texts"] if t["sha"] in by],
                     "pull": {k: p[k] for k in ("author", "merged", "how")} if p and not p["ours"] else None,
                     "links": th["links"], "mentions": th["mentions"], "credits": dict(th["credits"]), "entry": entry(th)})
    rank = {"merged": 0, "changed": 1, "named by a commit": 2, "named": 3, "no commit names it": 4, "nobody outside wrote": 5, "ours": 6, "elsewhere": 7}
    rows.sort(key=lambda r: (rank[r["verdict"]], not r["credits"], -len(r["mentions"]), r["thread"]))
    return {"commit": commit, "rows": rows, "unresolved": f.unresolved,
            "asked": [q for q in f.asked if not record or outside(record, own, q["number"], until)],      # only where a match would have been offered
            "apart": sorted(n for n, p in pulls.items() if p.get("how") == "no history in common with the commit")}


def listed(text, own):
    """(numbers the inventory lists, numbers it leaves out in words) for our own repository."""
    left = ""
    for m in re.finditer(r"^(#{1,6}) [^\n]*left out[^\n]*\n(.*?)(?=^#{1,6} |\Z)", text, re.S | re.M | re.I):
        left += m[2] if "|" in m[2] else ""
    link = re.compile(r"github\.com/%s/(?:issues|pull)/(\d+)" % re.escape(own.repo), re.I)
    out = {int(x) for x in link.findall(left)}
    for m in re.finditer(r"\b(?:Issues?|Pull requests?)((?:,? ?(?:and )?\d+)+)", left, re.I):
        out |= {int(x) for x in re.findall(r"\d+", m[1])}
    return {int(x) for x in link.findall(text.replace(left, "") if left else text)}, out


def show(r):
    files = len({m["path"] for m in r["mentions"]})
    print("%s  %s%s" % (r["thread"], r["verdict"], ", and the inventory is %s" % r["inventory"] if r.get("inventory") == "silent" else
                        ", although the inventory leaves it out in words" if r.get("inventory") == "left out in words" else ""))
    if r["pull"]:
        print("  pull request by %s%s" % (r["pull"]["author"], ": " + r["pull"]["how"] if r["pull"]["how"] else ""))
    if r["mentions"]:
        print("  named %d times in %d files, %s" % (len(r["mentions"]), files, "%d of them links" % r["links"] if r["links"] else "never by a link"))
        for m in r["mentions"][:12]:
            print("    %s:%d%s" % (m["path"], m["line"], "" if m["step"] == "said here" else "   (%s)" % m["step"]))
    else:
        print("  not named in any file")
    if r["entry"]:
        print("  told in %s:%d, under \"%s\" (line %d)" % (r["entry"]["path"], r["entry"]["line"], r["entry"]["under"], r["entry"]["under_line"]))
    for c in r["commits"][:6]:
        print("  commit %s %s %s (%d files)" % (c["sha"][:8], c["day"], c["subject"][:90], c["files"]))
    for t in r["texts"][:6]:
        print("  the text of pull request %d names %s" % (t["pull"], ", ".join("%s %d by %s" % ("the review" if x["review"] else "the comment", x["id"], x["by"]) for x in t["names"]) or "the thread"))
    if r["credits"]:
        print("  credited there: %s" % ", ".join(sorted(r["credits"])))


def names_of(text, full):
    """The threads that the text of a pull request of FULL names: [[repository, number, [comments and reviews], alone], ...].
    alone: the number stands there without its repository, and nothing else in the text gives it one.
    A number alone (#52) means the repository the text stands in, as GitHub links it, unless the same text says that
    number of one other repository, or calls it somebody else's."""
    full, seen, alone = full.lower(), {}, {int(m[1]) for m in BARE.finditer(text)}
    mine = full.split("/")[1]
    for repo, n, _, c in refs.refs_in(text, {mine}):
        if repo == "?":
            alone.add(n)
        elif "/" in repo or repo == mine:
            seen.setdefault((full if repo == mine else repo, n), set()).update([int(c)] if c else [])
    for n in alone:
        said = {repo for repo, m in seen if m == n}
        if len(said) != 1 and not theirs(n, text):
            seen.setdefault((full, n), None)
    return [[repo, n, sorted(ids or ()), ids is None] for (repo, n), ids in sorted(seen.items())]


def fetch_record(full, path):
    """Who wrote in which thread, and when. No text is kept: numbers, accounts, times, the ids of comments and reviews,
    and for a pull request the threads that its text names."""
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    head = {"accept": "application/vnd.github+json", "user-agent": "find-contributions"}
    if os.environ.get("GITHUB_TOKEN"):
        head["authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]

    gone = []

    def get(url):
        """One answer. When GitHub is only busy (429, 5xx) or cannot be reached, wait and ask again, up to five times."""
        for wait in WAITS + (None,):
            try:
                return urllib.request.urlopen(urllib.request.Request(url, headers=head), timeout=60)
            except urllib.error.HTTPError as e:
                if wait is None or not (e.code == 429 or e.code >= 500):
                    raise
                why = "GitHub answered %d" % e.code
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if wait is None:
                    raise
                why = "GitHub could not be reached (%s)" % e
            print("note: %s for %s, asking again in %d seconds" % (why, url, wait), file=sys.stderr)
            time.sleep(wait)

    def pages(what, gone_ok=False):
        url = "%s/repos/%s/%s%sper_page=100" % (api, full, what, "&" if "?" in what else "?")
        while url:
            try:
                r = get(url)
            except urllib.error.HTTPError as e:
                if gone_ok and e.code == 404:     # listed as a pull request, but GitHub no longer serves it
                    gone.append(what)
                    return
                raise SystemExit("GitHub answered %d for %s. %s" % (e.code, url, e.reason if "authorization" in head else
                                 "Without a token in GITHUB_TOKEN it allows 60 requests an hour"))
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                raise SystemExit("GitHub could not be reached for %s: %s" % (url, e))
            with r:
                yield from json.load(r)
                url = next((m[1] for m in re.finditer(r'<([^>]+)>; rel="(\w+)"', r.headers.get("link") or "") if m[2] == "next"), None)
    who = lambda x: {"by": x["user"]["login"] if x["user"] else "ghost", "at": x["created_at"], **({"bot": True} if x["user"] and x["user"]["type"] == "Bot" else {})}
    threads = {}
    for x in pages("issues?state=all"):
        threads[x["number"]] = {"at": x["created_at"], "pull": "pull_request" in x, "wrote": [who(x)]}
        named = names_of(x["body"] or "", full) if "pull_request" in x else []
        if named:      # three items each, as v2 wrote them, so that a reader of v2 still reads them; which stood alone is apart
            threads[x["number"]]["names"] = [[r, n, ids] for r, n, ids, _ in named]
            threads[x["number"]]["alone"] = sorted({n for r, n, ids, lone in named if lone})
    for what, key in (("issues/comments", "issue_url"), ("pulls/comments", "pull_request_url")):
        for x in pages(what):
            t = threads.get(int(x[key].rsplit("/", 1)[1]))
            if t:
                t["wrote"].append(dict(who(x), id=x["id"]))
    pulls = sorted(n for n, t in threads.items() if t["pull"])
    if "authorization" in head:                  # a review is in none of the lists above: one request for each pull request
        for n in pulls:
            for x in pages("pulls/%d/reviews" % n, gone_ok=True):
                # GitHub makes a review around every comment on a line. One without words of its own says nothing more
                if x.get("submitted_at") and (x["body"] or x["state"] != "COMMENTED"):
                    threads[n]["wrote"].append(dict(who(dict(x, created_at=x["submitted_at"])), id=x["id"], review=x["state"].lower()))
    if gone:
        print("note: GitHub no longer serves %d pull request(s) that its list of issues still shows, so their reviews are not in the record: %s"
              % (len(gone), ", ".join("#" + w.split("/")[1] for w in gone)), file=sys.stderr)
    if pulls and "authorization" not in head:
        print("note: the reviews were not read, because that takes one request for each of the %d pull requests. Give a token in GITHUB_TOKEN to read them" % len(pulls), file=sys.stderr)
    save_record(full, threads, path, not pulls or "authorization" in head)


def save_record(full, threads, path, reviews):
    d = {"schema": "hs-thread-record-v4", "repository": full.lower(), "reviews": reviews, "threads": {str(n): threads[n] for n in sorted(threads)}}
    with open(path, "w", encoding="ascii") as f:
        f.write(json.dumps(d, sort_keys=True, indent=0, ensure_ascii=True) + "\n")


def selftest():
    """A small repository is made with plain git, and every rule has to give the answer that was put there."""
    import contextlib, io, tempfile
    own = Own({"repository": "acme/box", "accounts": ["acme", "Acme-Bot"], "email_domains": ["acme.example"]})
    d0 = 1767225600                                      # 2026-01-01
    at = lambda n: datetime.datetime.fromtimestamp(d0 + n * 86400, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bad, count = 0, 0

    def check(what, got, want):
        nonlocal bad, count
        count += 1
        if got != want:
            bad += 1
            print("FAIL %s\n  got  %r\n  want %r" % (what, got, want))
    with tempfile.TemporaryDirectory() as root:
        def g(*args, n=0, us=True, name="Us"):
            env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
            mail = "us@acme.example" if us else "zed@elsewhere.example"
            for k in ("AUTHOR", "COMMITTER"):
                env.update({"GIT_%s_NAME" % k: name, "GIT_%s_EMAIL" % k: mail, "GIT_%s_DATE" % k: at(n)})
            r = subprocess.run(["git", "-C", root, "-c", "commit.gpgsign=false"] + list(args), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            assert r.returncode == 0, r.stdout.decode()
            return r.stdout.decode().strip()

        def commit(n, files, message, us=True):
            for path, text in files.items():
                with open(os.path.join(root, path), "w", encoding="utf-8") as f:
                    f.write(text)
            g("add", "-A")
            g("commit", "-q", "--allow-empty", "-m", message, n=n, us=us, name="Us" if us else "Zed")

        def pull(number, n, files, us=False, base="main"):
            g("checkout", "-q", "-b", "p%d" % number, base)
            commit(n, files, "work", us)
            g("update-ref", "refs/pull/%d/head" % number, "HEAD")
            g("checkout", "-q", "main")
        g("init", "-q", "-b", "main")
        commit(0, {"a.txt": "a\n", "OLD.md": "See issue #4.\n", "LOG.md": "See issue #5.\n",
                   "README.md": "See https://github.com/other/lib/issues/6, other/tool#5, third/x#5,\nother/lib#2, third/x#8, third/x#903 and https://github.com/misc/kit, beside https://github.com/acme/kit.\n"}, "start")
        pull(1, 1, {"ours.txt": "1\n"}, us=True)
        g("merge", "-q", "--no-ff", "-m", "Merge pull request #1 from acme/p1", "p1", n=1)
        pull(2, 2, {"two.txt": "2\n"})
        commit(2, {"sync.txt": "s\n"}, "sync the reader (#8)")                 # six days before our pull request 8
        g("merge", "-q", "--no-ff", "-m", "Merge pull request #2 from zed/p2", "p2", n=2)
        pull(3, 3, {"three.txt": "3\n"})
        commit(3, {"more.txt": "2\n"}, "more of #2")
        commit(4, {"three.txt": "3\n"}, "take a fix")                         # the same bytes, and no word of where from
        pull(4, 4, {"four.txt": "4\n"})                                       # never taken
        commit(5, {"b.txt": "b\n"}, "follow the change in the library (#6)")  # our thread 6 does not exist yet
        commit(6, {}, "a word of thanks for #4")                              # names it and changes nothing
        commit(7, {"reader.py": "# box#5, reported by Zed-9\n", "CHANGELOG.md": "# Changes\n\n## 0.2.0 (2026-01-08)\n\nThe reader refuses it (box#5).\n"},
               "the reader refuses an empty list (#5)")
        commit(7, {"p.txt": "p\n"}, "port other/lib#5\n\nMore in #5.")         # the same text says whose 5 it is
        pull(8, 8, {"eight.txt": "8\n"})
        commit(8.5, {"eight.txt": "8, and a word\n"}, "eight")
        pull(9, 9, {"n1.txt": "1\n", "n2.txt": "2\n"})
        commit(10, {"n1.txt": "1\n"}, "one of two files")                     # half of it is not all of it
        pull(10, 10, {})                                                      # a pull request that changes nothing
        pull(13, 14, {"eight.txt": "8, and a word\n"}, base=g("rev-list", "-1", "--before=" + at(2.5), "main"))   # our own bytes, given back to us
        commit(11, {}, "a word for other/lib and misc/kit on #10")
        commit(12, {"seven.txt": "7\n"}, "our own plan (#7)")                 # before anybody outside wrote there
        commit(13, {"NOTES.md": "Asked in issue #5.\n\nother/lib said it in their issue #7.\n\nthird/x said it in their issue #6.\n\n"
                                "The same was said at other/tool, in issue #5 there.\n\nSee issue #900.\n\nother/lib stands here alone.\n\n"
                                "other/lib or other/tool, issue #901.\n\nacme/kit, issue #902.\n\nAs they say in their issue #5.\n\nother/tool#5 is another one.\n\nother/lib#903 is far away.\n\nMore on issue #903.\n"}, "notes")
        commit(14, {"LOG.md": "See issue #5.\n\nMore of issue #5.\n"}, "log")   # the first line is older than our thread 5
        for n, hers in ((14, True), (15, False), (16, True), (17, True), (18, False)):   # the last commit is ours: main was taken in before the merge
            g("checkout", "-q", "-b", "p%d" % n, "main")
            commit(15, {"q%d.txt" % n: "q\n"}, "work", us=not hers)
            commit(15.1, {"q%d.txt" % n: "q, and a word\n"}, "a word more")
            g("update-ref", "refs/pull/%d/head" % n, "HEAD")
            g("checkout", "-q", "main")
            if n in (14, 15, 18):
                g("merge", "-q", "--no-ff", "-m", "Merge pull request #%d from zed/p%d" % (n, n), "p%d" % n, n=15.2)
        commit(15.3, {"q16.txt": "q, and a word\n"}, "take the reader")        # 16 as one commit that names nothing; 17 is never taken
        commit(15.4, {"q19.txt": "q\n"}, "straight onto main", us=False)       # no merge commit
        g("update-ref", "refs/pull/19/head", "HEAD")
        g("commit", "-q", "--allow-empty", "-m", "a patch that came by mail", "--author", "Yan <yan@elsewhere.example>", n=15.5)
        commit(40, {"eight.txt": "8, and two words\n"}, "eight (#8)")          # taken a month later, with a change
        commit(60, {"c.txt": "c\n"}, "as other/tool asks, after misc/kit (#5)")   # our thread 5 is quiet for 50 days
        wrote = lambda *w: [{"by": b, "at": at(n)} for b, n in w]
        record = {"threads": {str(n): {"at": w[0]["at"], "wrote": w} for n, w in {
            1: wrote(("acme", 1), ("zed", 30)), 2: wrote(("zed", 2)), 3: wrote(("zed", 3)), 4: wrote(("zed", 4)), 5: wrote(("acme", 5), ("zed", 6)),
            6: wrote(("zed", 6)), 7: wrote(("acme", 6), ("zed", 20)), 8: wrote(("zed", 8)), 9: wrote(("zed", 9)), 10: wrote(("zed", 10)), 13: wrote(("zed", 14)),
            14: wrote(("zed", 15)), 15: wrote(("zed", 15)), 16: wrote(("acme", 15)), 17: wrote(("zed", 15)),
            18: [{"by": "helper", "at": at(15), "bot": True}], 19: wrote(("zed", 15.4)),
            11: wrote(("dep[bot]", 11)), 12: [{"by": "helper", "at": at(11), "bot": True}]}.items()}}
        of = lambda out: {r["number"]: r["verdict"] for r in sorted(out["rows"], key=lambda r: r["number"]) if r["repository"] == own.repo}
        out = run(root, own, "main", record)
        ours = {r["number"]: r for r in out["rows"] if r["repository"] == own.repo}
        check("verdicts", of(out), {1: "no commit names it", 2: "merged", 3: "merged", 4: "no commit names it", 5: "changed", 6: "no commit names it",
                                    7: "no commit names it", 8: "merged", 9: "no commit names it", 10: "no commit names it", 13: "no commit names it",
                                    14: "merged", 15: "merged", 16: "merged", 17: "no commit names it", 18: "nobody outside wrote", 19: "merged"})
        check("whose, when the last commit is ours", [ours[n]["pull"]["author"] for n in (14, 15, 16, 17)], ["Zed", "zed", "Zed", "Zed"])
        check("the commit that brought it", [ours[n]["commits"][0]["subject"] for n in (14, 19)], ["Merge pull request #14 from zed/p14", "straight onto main"])
        check("how", [ours[n]["pull"]["how"] for n in (2, 3, 8)],
              ["its commits are in the history", "the same bytes at the same paths in one commit", "a commit that carries its number"])
        check("a pull request that nothing names", (ours[3]["mentions"], ours[3]["commits"][0]["subject"]), ([], "take a fix"))
        five = ours[5]
        check("the commits of 5", [c["subject"] for c in five["commits"]], ["the reader refuses an empty list (#5)"])
        check("the mentions of 5", [(m["path"], m["line"], m["step"]) for m in five["mentions"]],
              [("CHANGELOG.md", 5, "said here"), ("LOG.md", 3, "ours"), ("NOTES.md", 1, "ours"), ("reader.py", 1, "said here")])
        check("where it is told", (five["entry"]["path"], five["entry"]["under"], five["entry"]["under_line"]), ("CHANGELOG.md", "0.2.0 (2026-01-08)", 3))
        check("who is credited", five["credits"], {"Zed-9": 1})
        check("elsewhere", {r["thread"]: (len(r["mentions"]), len(r["commits"])) for r in out["rows"] if r["verdict"] == "elsewhere"},
              {"other/lib#2": (1, 0), "other/lib#5": (0, 1), "other/lib#6": (1, 1), "other/lib#7": (1, 0), "other/lib#903": (2, 0), "other/tool#5": (3, 1),
               "third/x#5": (1, 0), "third/x#6": (1, 0), "third/x#8": (1, 1), "third/x#903": (1, 0)})
        lost = lambda out: sorted((w if ":" in w else "a commit", n) for w, n, _ in out["unresolved"])
        check("not guessed", lost(out),
              [("LOG.md:1", 5), ("NOTES.md:13", 901), ("NOTES.md:15", 902), ("NOTES.md:17", 5), ("NOTES.md:9", 900), ("OLD.md:1", 4)])
        bare = run(root, own, "main")
        check("without the record", of(bare), {
            1: "ours", 2: "merged", 3: "merged", 4: "no commit names it", 5: "named by a commit", 7: "named by a commit", 8: "merged",
            14: "merged", 15: "ours", 16: "merged", 18: "ours", 19: "merged"})
        check("without the record, not guessed", [x for x in lost(bare) if x[0] == "a commit"], [("a commit", 10)])
        check("without the record, elsewhere", {r["thread"]: len(r["commits"]) for r in bare["rows"] if r["verdict"] == "elsewhere" and r["commits"]},
              {"other/lib#5": 1, "other/lib#6": 1, "other/tool#5": 1, "third/x#8": 1})
        day5 = g("rev-list", "-1", "--before=" + at(5.5), "main")
        sha = lambda mail: hashlib.sha256(mail.encode()).hexdigest()
        check("authors", authors(root, own, "main", record), [("outside", "Zed", 3, 8, ["zed"], sha("zed@elsewhere.example")), ("outside", "Yan", 1, 0, [], sha("yan@elsewhere.example")),
              ("ours", "Us", len(g("rev-list", "--author=us@", "main").split()), 6, ["acme", "helper", "zed"], sha("us@acme.example"))])

        def told(*args, own={"repository": "acme/box", "accounts": ["acme", "Zed"]}, record=None):
            """What main() says on the way, and how it ends."""
            for name, d in (("own", own), ("record", record or {"repository": "acme/box", "reviews": True, "threads": record_threads})):
                with open(os.path.join(root, ".git", name), "w", encoding="utf-8") as f:
                    json.dump(d, f)
            put = lambda a: os.path.join(root, ".git", a[1:]) if a[:1] == "@" else a
            with contextlib.redirect_stderr(io.StringIO()) as err, contextlib.redirect_stdout(io.StringIO()) as out:
                try:
                    end = main([put(a) for a in args] + ["--own", put("@own")])
                except SystemExit as e:
                    end = str(e)
            return end, err.getvalue().split(" ")[:4], len(out.getvalue().splitlines())
        record_threads = record["threads"]
        g("clone", "-q", "--depth", "1", "file://" + root, os.path.join(root, ".git", "shallow"))
        g("clone", "-q", "file://" + root, os.path.join(root, ".git", "bare"))
        check("a name of ours at an address we did not give", told(root, "--record", "@record")[:2], (0, ["note:", "Zed", "is", "one"]))
        check("the list of authors", told(root, "--authors"), (0, [""], 4))
        check("no pull requests in the clone", told("@bare")[:2], (0, ["note:", "this", "clone", "holds"]))
        check("stops", [told(root, *a, **k)[0].split(" ")[:3] for a, k in (
            ((), {"own": {"repository": "acme/box"}}), ((), {"own": {"repository": "box", "accounts": ["acme"]}}),
            (("--record", "@record"), {"record": {"repository": "other/lib", "threads": {}}}))] + [told("@shallow")[0].split(" ")[:5]],
              [["the", "file", "for"]] * 2 + [[os.path.join(root, ".git", "record"), "is", "the"], ["this", "clone", "holds", "only", "the"]])
        check("no clean-up while it reads", [git(root, "config", k).strip() for k in ("gc.auto", "maintenance.auto")], ["0", "false"])
        check("only what was there at the commit", of(run(root, own, day5, record)),
              {1: "nobody outside wrote", 2: "merged", 3: "merged", 4: "no commit names it"})

        # What no commit message says: the text of a later pull request does, or the commits added to ours after somebody wrote in it
        def ours(number, opened, taken, wrote=(), names=(), more=(), main_in=None, squash=False):
            """A pull request of ours, opened on a day and merged on another (None: never), with what was written in it."""
            pull(number, opened, {"r%d.txt" % number: "r\n"}, us=True)
            g("checkout", "-q", "p%d" % number)
            for n in more:
                commit(n, {"r%d.txt" % number: "r%s\n" % n}, "a word more")
            if main_in:
                g("checkout", "-q", "main")
                commit(main_in, {"m%d.txt" % number: "m\n"}, "main goes on")
                g("checkout", "-q", "p%d" % number)
                g("merge", "-q", "--no-ff", "-m", "Merge branch 'main' into p%d" % number, "main", n=main_in)
            g("update-ref", "refs/pull/%d/head" % number, "HEAD")
            g("checkout", "-q", "main")
            if taken and squash:
                g("merge", "-q", "--squash", "p%d" % number, n=taken)
                g("commit", "-q", "-m", "the work (#%d)" % number, n=taken)
            elif taken:
                g("merge", "-q", "--no-ff", "-m", "Merge pull request #%d from acme/p%d" % (number, number), "p%d" % number, n=taken)
            record_threads[str(number)] = {"at": at(opened), "pull": True, "wrote": [{"by": "acme", "at": at(opened)}] + [dict(w, at=at(w["at"])) for w in wrote],
                                           "names": [["acme/box", n, list(ids)] for n, ids in names]}
        said = lambda n, i, by="zed", **k: dict(k, by=by, at=n, id=i)
        ours(20, 70, 70.2, [said(71, 2001, review="commented"), said(71.1, 2002, by="acme")])   # reviewed after the merge
        ours(21, 72, 72.5, names=[(20, [2001, 2002])])                                  # and answered by the next one
        ours(22, 73, 73.2, [said(73.1, 2201)])
        ours(23, 74, 74.5, names=[(22, [])])                                            # names the thread alone
        ours(24, 75.5, 75.6, [said(76, 2401)])
        ours(25, 75, 77, names=[(24, [])])                                              # was opened before anybody wrote there
        ours(26, 78, 78.2, [said(80, 2601, review="changes_requested")])
        ours(27, 79, 81, names=[(26, [2601])])                                          # so was this, and its text names the review
        ours(29, 81.5, 81.6, [said(81.7, 2901)])
        ours(28, 82, None, names=[(29, [2901])])                                        # never merged
        ours(30, 83, 84.5, [said(83.5, 3001)], more=[84])                               # a commit after the comment
        ours(31, 85, 86, [said(85.5, 3101)])                                            # none after it
        ours(32, 87, 88, [said(87.5, 3201)], main_in=87.7)                              # only main taken in
        ours(33, 89, None, [said(89.5, 3301)], more=[89.7])                             # never merged
        ours(34, 90, 91, [said(90.2, 3401, by="helper", bot=True)], more=[90.5])        # a program wrote, no person
        ours(35, 92, 92.1, [said(92.2, 3501, by="Acme-Bot")])
        ours(36, 93, 93.1, names=[(35, [3501])])                                        # our own words
        ours(39, 93.2, 93.3, [said(93.4, 3901, by="acme"), said(93.6, 3902)])
        ours(40, 93.5, 93.7, names=[(39, [3901])])                                      # our own words again, before anybody else's
        ours(37, 94, 94.1, [said(94.2, 3701, review="approved")])
        ours(38, 95, 96, [said(95.2, 3801)], names=[(37, [3701])], more=[95.5], squash=True)   # one commit of all of it
        out = run(root, own, "main", record)
        rows = {r["number"]: r for r in out["rows"] if r["repository"] == own.repo}
        check("a text names it, or commits were added", {n: rows[n]["verdict"] for n in range(20, 41) if n in rows and rows[n]["verdict"] != "nobody outside wrote"}, {
            20: "changed", 22: "changed", 24: "no commit names it", 26: "changed", 29: "no commit names it", 30: "changed", 31: "no commit names it",
            32: "no commit names it", 33: "no commit names it", 37: "changed", 38: "changed", 39: "no commit names it"})
        check("by which commit", [[c["subject"] for c in rows[n]["commits"]] for n in (20, 22, 26, 30, 37, 38)],
              [["Merge pull request #%d from acme/p%d" % (n, n)] for n in (21, 23, 27)] + [["a word more", "Merge pull request #30 from acme/p30"]] + [["the work (#38)"]] * 2)
        check("and its files", [[c["files"] for c in rows[n]["commits"]] for n in (20, 30)], [[1], [1, 1]])
        check("what the text names", [[(t["pull"], [(x["id"], x["by"], x["review"]) for x in t["names"]]) for t in rows[n]["texts"]] for n in (20, 22, 24, 26, 30)],
              [[(21, [(2001, "zed", "commented")])], [(23, [])], [], [(27, [(2601, "zed", "changes_requested")])], []])
        # A number that stands alone, while the lines that were changed name it of another repository (VATE #73, sent by Takao Sato)
        def moved(number, day, files, names, message="work"):
            g("checkout", "-q", "-b", "p%d" % number, "main")
            commit(day, files, message, us=False)
            g("update-ref", "refs/pull/%d/head" % number, "HEAD")
            g("checkout", "-q", "main")
            g("merge", "-q", "--no-ff", "-m", "Merge pull request #%d from zed/p%d" % (number, number), "p%d" % number, n=day + 0.2)
            record_threads[str(number)] = {"at": at(day), "pull": True, "wrote": [{"by": "zed", "at": at(day)}], "names": names}
        for n in (42, 43, 44, 45):
            record_threads[str(n)] = {"at": at(97), "pull": False, "wrote": [{"by": "acme", "at": at(97)}, {"by": "zed", "at": at(97.5), "id": n * 100}]}
        far, near = "https://github.com/old/lib/issues/%d\n", "https://github.com/acme/box/issues/%d\n"
        commit(97.8, {"L.md": far % 42 + far % 43 + far % 45}, "links")
        new = far.replace("old/", "other/")
        moved(46, 98, {"L.md": new % 42 + new % 43 + far % 45}, [["acme/box", 42, [], True], ["acme/box", 43, [], False]])    # 42 alone, 43 with its name
        moved(47, 99, {"L.md": new % 42 + new % 43 + new % 45 + near % 45}, [["acme/box", 45, []]])                            # both stand in the lines
        moved(48, 100, {"M.md": new % 44}, [["acme/box", 44, []]])                                                             # an older record
        moved(49, 101, {"N.md": new % 42}, [["acme/box", 42, [4200], False]])                                                  # names the comment itself
        commit(102, {"O.md": new % 44}, "take what #44 asks")
        commit(103, {"P.md": new % 35}, "nobody outside wrote in #35, so there is nothing to ask")
        out = run(root, own, "main", record)
        rows = {r["number"]: r for r in out["rows"] if r["repository"] == own.repo}
        check("a person decides", [(re.sub(" [0-9a-f]{8}$", "", q["where"]), q["number"], q["or"]) for q in out["asked"]],
              [("the text of pull request 46", 42, ["old/lib#42", "other/lib#42"]), ("the text of pull request 48", 44, ["other/lib#44"]), ("the message of commit", 44, ["other/lib#44"])])
        check("and no match is offered", {n: (rows[n]["verdict"], [t["pull"] for t in rows[n]["texts"]]) for n in (42, 43, 44, 45)},
              {42: ("changed", [49]), 43: ("changed", [46]), 44: ("no commit names it", []), 45: ("changed", [47])})
        # D1: v4 keeps each name in three items, as v2 did, and which numbers stood alone apart. Read the same as v3's fourth item
        def form(keep):
            t = json.loads(json.dumps(record_threads))
            for x in t.values():
                if "names" in x:
                    x["alone"] = sorted({e[1] for e in x["names"] if (e[3] if len(e) > 3 else True)})
                    x["names"] = [e[:3] for e in x["names"]]
                    if not keep:
                        del x["alone"]
            return {"repository": "acme/box", "reviews": True, "threads": t}
        v4, v2 = form(True), form(False)
        check("D1 v4 names have three items, as a reader of v2 unpacks them", all(len(e) == 3 for x in v4["threads"].values() for e in x.get("names", [])), True)
        check("D1 a v4 record is read as the v3 one", (run(root, own, "main", v4)["asked"], run(root, own, "main", v4)["rows"]) == (out["asked"], out["rows"]), True)
        check("D1 a v2 record: a number may have stood alone", [(re.sub(" [0-9a-f]{8}$", "", q["where"]), q["number"]) for q in run(root, own, "main", v2)["asked"]],
              [("the text of pull request 46", 42), ("the text of pull request 46", 43), ("the text of pull request 48", 44), ("the message of commit", 44)])
        with contextlib.redirect_stdout(io.StringIO()) as shown, contextlib.redirect_stderr(io.StringIO()):
            with open(os.path.join(root, ".git", "o"), "w", encoding="utf-8") as f:
                json.dump({"repository": "acme/box", "accounts": ["acme"], "email_domains": ["acme.example"]}, f)
            with open(os.path.join(root, ".git", "r"), "w", encoding="utf-8") as f:
                json.dump({"repository": "acme/box", "reviews": True, "threads": record_threads}, f)
            main([root, "--own", os.path.join(root, ".git", "o"), "--record", os.path.join(root, ".git", "r"), "--commit", "main"])
        check("and it is said", [re.sub(r"commit [0-9a-f]{8} says", "commit X says", x) for x in shown.getvalue().splitlines() if x.startswith("a person")][1:],
              ["a person decides: %s says #44 alone, and the lines it changed name other/lib#44. Is it that one, or acme/box#44?" % w for w in ("the text of pull request 48", "the message of commit X")])
        with contextlib.redirect_stdout(io.StringIO()) as shown:
            for n in (20, 22):
                show(rows[n])
        check("in words", [line.strip() for line in shown.getvalue().splitlines() if "the text of" in line],
              ["the text of pull request 21 names the review 2001 by zed", "the text of pull request 23 names the thread"])
    mine = "https://github.com/Acme/Box/pull/"
    check("what the text of a pull request names", names_of("Answers %s20#pullrequestreview-2001 and %s20#issuecomment-7,\nfixes #5, see issue#6 and Box#8, other/lib#9, lib#3\nand "
          "https://github.com/other/lib/issues/9#issuecomment-70 on step 4." % (mine, mine), "Acme/Box"),
          [["acme/box", 5, [], True], ["acme/box", 6, [], True], ["acme/box", 8, [], False], ["acme/box", 20, [7, 2001], False], ["other/lib", 9, [70], False]])
    check("whose number it is", [names_of(t, "acme/box") for t in ("Asked on other/lib#10. One point of #10.", "The head of his pull request #11.", "Ours is #12, and theirs other/lib#13 and third/x#13, as #13 says.",
          "#14 here and https://github.com/acme/box/pull/14#issuecomment-3.")],
          [[["other/lib", 10, [], False]], [], [["acme/box", 12, [], True], ["acme/box", 13, [], True], ["other/lib", 13, [], False], ["third/x", 13, [], False]],
           [["acme/box", 14, [3], False]]])
    person, app = {"login": "zed", "type": "User"}, {"login": "helper", "type": "Bot"}
    review = lambda i, state, body, user=person, at="2026-01-03T00:00:00Z": {"id": i, "state": state, "body": body, "user": user, "submitted_at": at}
    answers = {"issues?state=all&per_page=100": [{"number": 1, "user": person, "created_at": at(0), "body": "names #2"},
                                                 {"number": 2, "user": {"login": "acme", "type": "User"}, "created_at": at(1), "body": "Fixes #1", "pull_request": {}},
                                                 {"number": 3, "user": None, "created_at": at(1), "body": None, "pull_request": {}}],
               "issues/comments?per_page=100": [{"id": 9, "issue_url": "x/issues/1", "user": person, "created_at": at(2)}], "pulls/comments?per_page=100": [],
               "pulls/2/reviews?per_page=100": [review(11, "COMMENTED", "a word"), review(12, "COMMENTED", ""), review(13, "APPROVED", ""), review(14, "PENDING", "x", at=None),
                                                review(15, "CHANGES_REQUESTED", "no", app)], "pulls/3/reviews?per_page=100": []}

    class Answer(io.BytesIO):
        headers = {}

    def fetched(token, fail=None):
        """fail: {path: [an error to raise, ...]}, raised in turn before the answer is given."""
        asked, was, keep = [], urllib.request.urlopen, dict(os.environ)

        def answer(q, timeout):
            asked.append(q.full_url.split("/Acme/Box/")[1])
            if (fail or {}).get(asked[-1]):
                raise fail[asked[-1]].pop(0)
            return Answer(json.dumps(answers[asked[-1]]).encode())
        urllib.request.urlopen = answer
        os.environ.pop("GITHUB_TOKEN", None)
        os.environ.update({"GITHUB_TOKEN": "t"} if token else {})
        try:
            with tempfile.TemporaryDirectory() as d, contextlib.redirect_stderr(io.StringIO()) as err:
                fetch_record("Acme/Box", os.path.join(d, "r"))
                return json.load(open(os.path.join(d, "r"), encoding="utf-8")), len(asked), err.getvalue().split(",")[0] if fail is None else err.getvalue()
        finally:
            urllib.request.urlopen = was
            os.environ.clear()
            os.environ.update(keep)
    got, asked, note = fetched(True)
    check("the record", (got["repository"], got["reviews"], asked, note, got["threads"]["1"], got["threads"]["2"].get("names"), got["threads"]["3"]["wrote"][0]["by"]),
          ("acme/box", True, 5, "", {"at": at(0), "pull": False, "wrote": [{"by": "zed", "at": at(0)}, {"by": "zed", "at": at(2), "id": 9}]}, [["acme/box", 1, []]], "ghost"))
    check("D1 the record keeps alone apart", (got["threads"]["2"].get("alone"), got["schema"]), ([1], "hs-thread-record-v4"))
    check("its reviews", got["threads"]["2"]["wrote"][1:], [{"by": "zed", "at": "2026-01-03T00:00:00Z", "id": 11, "review": "commented"}, {"by": "zed", "at": "2026-01-03T00:00:00Z", "id": 13, "review": "approved"},
                                                            {"by": "helper", "at": "2026-01-03T00:00:00Z", "bot": True, "id": 15, "review": "changes_requested"}])
    got, asked, note = fetched(False)
    check("without a token", (got["reviews"], asked, note), (False, 3, "note: the reviews were not read"))
    global WAITS
    keep_waits, WAITS = WAITS, (0, 0, 0, 0)
    try:
        err = lambda code: urllib.error.HTTPError("u", code, "x", {}, None)
        def tried(fail):
            try:
                return fetched(True, fail)
            except SystemExit as e:
                return {"threads": {}}, 0, "stopped: %s" % e
        got, asked, note = tried({"pulls/3/reviews?per_page=100": [err(404)]})
        check("D2 a pull request GitHub no longer serves is left out and said", (got["threads"].get("2", {}).get("wrote", [{}, {}])[1].get("id"), "#3" in note and "no longer serves" in note), (11, True))
        got, asked, note = tried({"issues?state=all&per_page=100": [err(503), urllib.error.URLError("down"), err(429)]})
        check("D5 busy or unreachable: asked again", (asked, note.count("asking again"), got["threads"].get("1", {}).get("wrote", [{}])[0].get("by")), (8, 3, "zed"))
        try:
            fetched(True, {"issues?state=all&per_page=100": [err(502)] * 5})
            gave_up = None
        except SystemExit as e:
            gave_up = "502" in str(e)
        check("D5 and gives up after five tries", gave_up, True)
        try:
            fetched(True, {"pulls/2/reviews?per_page=100": [err(404)], "issues/comments?per_page=100": [err(404)]})
            stops = None
        except SystemExit as e:
            stops = "404" in str(e)
        check("D2 a 404 elsewhere still stops", stops, True)
    finally:
        WAITS = keep_waits
    text = ("# I\n\n## 4 Rows\n\nhttps://github.com/acme/box/pull/2 and https://github.com/acme/box/issues/5#issuecomment-1\n\n### 4.5 Read and left out\n\n"
            "| Issues 8 and 9 | x |\n| https://github.com/acme/box/pull/50 | z |\n| Issues 34 and 75, and pull requests 36, 40 and 44 | y |\n\n### 4.6 What version 1 left out, and why\n\nWords about issue 77.\n")
    check("an inventory", tuple(map(sorted, listed(text, own))), ([2, 5], [8, 9, 34, 36, 40, 44, 50, 75]))
    check("own", [own.mail(m) for m in ("Us@acme.example", "7+acme@users.noreply.github.com", "zed@elsewhere.example", "acme@elsewhere.example")], [True, True, False, False])
    check("credits", credited("found by putting it there, reported by kuang-1 and written by Us; raised by Acme-Bot", own), ["kuang-1", "Us"])
    with tempfile.TemporaryDirectory() as root:      # D3 and D4, in a repository of their own
        def h(*args, n=0, us=True):
            env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
            for k in ("AUTHOR", "COMMITTER"):
                env.update({"GIT_%s_NAME" % k: "Us" if us else "Zed", "GIT_%s_EMAIL" % k: "us@acme.example" if us else "zed@elsewhere.example", "GIT_%s_DATE" % k: at(n)})
            return subprocess.run(["git", "-C", root, "-c", "commit.gpgsign=false"] + list(args), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=True)

        def put(n, path, text, message, us=True):
            with open(os.path.join(root, path), "a", encoding="utf-8") as f:
                f.write(text)
            h("add", path)
            h("commit", "-q", "-m", message, n=n, us=us)
        h("init", "-q", "-b", "main")
        put(0, "A.md", "start\n", "start")
        put(10, "A.md", "see https://github.com/old/box/issues/7\n", "take what #7 asks")                 # old/box is our former name
        put(11, "A.md", "see https://github.com/other/lib/issues/8\n", "take what #8 asks")               # a real other repository
        h("checkout", "-q", "--orphan", "lone")                                                           # D3: a pull request with no history in common
        h("rm", "-q", "-r", "--cached", ".")
        put(12, "B.md", "lone\n", "lone", us=False)
        h("update-ref", "refs/pull/9/head", "HEAD")
        h("checkout", "-q", "-f", "main")
        rec = {"repository": "acme/box", "reviews": True, "threads": {str(n): {"at": at(1), "pull": n == 9, "wrote": [{"by": "acme", "at": at(1)}, {"by": "zed", "at": at(9), "id": n}]} for n in (7, 8, 9)}}
        moved_own = Own({"repository": "acme/box", "accounts": ["acme"], "email_domains": ["acme.example"], "former": ["Old/Box"]})
        try:
            got = run(root, moved_own, "main", rec)
        except SystemExit as e:
            got = {"rows": [], "asked": [], "apart": str(e)}
        rows = {r["thread"]: r["verdict"] for r in got["rows"]}
        check("D3 no history in common: not a stop, and said", (got["apart"], rows.get("acme/box#9")), ([9], "no commit names it"))
        with contextlib.redirect_stderr(io.StringIO()) as err, contextlib.redirect_stdout(io.StringIO()):
            with open(os.path.join(root, ".git", "o"), "w", encoding="utf-8") as f:
                json.dump({"repository": "acme/box", "accounts": ["acme"], "email_domains": ["acme.example"], "former": ["old/box"]}, f)
            with open(os.path.join(root, ".git", "r"), "w", encoding="utf-8") as f:
                json.dump(rec, f)
            main([root, "--own", os.path.join(root, ".git", "o"), "--record", os.path.join(root, ".git", "r")])
        check("D3 and the note names it", "#9 share no history" in err.getvalue(), True)
        check("D4 a link to a former name is ours", (rows.get("acme/box#7"), "old/box#7" in rows, [q["number"] for q in got["asked"]]), ("changed", False, [8]))
        got = run(root, Own({"repository": "acme/box", "accounts": ["acme"]}), "main", rec)
        check("D4 without former, the old name is another repository", [q["or"] for q in got["asked"]], [["old/box#7"], ["other/lib#8"]])
    # D6: what is not asked, and the former names, are said where a reader looks
    check("D6 the help says what is not asked", all(w in __doc__ for w in ("Not asked", "Merge pull request #52", "nobody outside wrote", '"former"')), True)
    readme = os.path.join(HERE, "..", "..", "docs", "attribution", "README.md")
    if os.path.exists(readme):
        text = open(readme, encoding="utf-8").read()
        check("D6 the README says it too", all(w in text for w in ("are not asked", "\"former\"", "hs-thread-record-v4", "no history in common")), True)
    print("find_contributions: %d of %d checks pass" % (count - bad, count))
    return 1 if bad else 0


def main(argv):
    if argv[:1] == ["--selftest"]:
        return selftest()
    if argv[:1] == ["--fetch-record"] and len(argv) == 3:
        fetch_record(argv[1], argv[2])
        return 0
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("repo")
    a.add_argument("--own", required=True)
    a.add_argument("--commit", default="HEAD")
    a.add_argument("--record")
    a.add_argument("--inventory")
    a.add_argument("--skip", action="append", default=[], help="a path prefix that is not read")
    a.add_argument("--json", action="store_true")
    a.add_argument("--authors", action="store_true", help="who counts as ours and who does not, by address")
    a = a.parse_args(argv)
    load = lambda p: json.loads(read_checked_bytes(p).decode("utf-8"))   # exit 4 for a file that could not be read
    own, record = Own(load(a.own)), load(a.record) if a.record else None
    if a.record and not (isinstance(record, dict) and isinstance(record.get("repository"), str) and isinstance(record.get("threads"), dict)):
        raise SystemExit("%s is JSON, but not a record that --fetch-record wrote" % a.record)
    if record and record["repository"] != own.repo:
        raise SystemExit("%s is the record of %s, and %s is about %s" % (a.record, record["repository"], a.own, own.repo))
    if record and not record.get("reviews"):
        print("note: %s was made without the reviews, so a review that led to a change is not found. --fetch-record with a token in GITHUB_TOKEN reads them" % a.record, file=sys.stderr)
    if git(a.repo, "rev-parse", "--is-shallow-repository").strip() == "true":
        raise SystemExit("this clone holds only the newest history. First: git fetch --unshallow")
    if not heads_of(a.repo):
        print("note: this clone holds no pull requests, so one that nothing names is not found. git fetch origin 'refs/pull/*/head:refs/pull/*/head' brings them",
              file=sys.stderr)
    if a.authors:
        for side, name, commits, pulls, opened, sha in authors(a.repo, own, a.commit, record):
            print("%-7s  %s  %4d commits, %4d pull requests%s  %s" % (side, sha, commits, pulls, " opened by " + ", ".join(opened) if opened else "", name))
        print("An address of yours that stands as outside: put its sha256 into \"emails_sha256\" of %s" % a.own)
        return 0
    out = run(a.repo, own, a.commit, record, a.skip)
    if out["apart"]:
        print("note: pull request(s) %s share no history with %s, so whether their bytes came in is not read. They are left out of \"merged\""
              % (", ".join("#%d" % n for n in out["apart"]), a.commit), file=sys.stderr)
    rows = out["rows"]
    alike = sorted({r["pull"]["author"] for r in rows if r["pull"] and own.account(r["pull"]["author"])})
    if alike:
        print("note: %s is one of your accounts, and an address used with that name is not in %s, so its pull requests count as outside. --authors lists the addresses"
              % (", ".join(alike), a.own), file=sys.stderr)
    if a.inventory:
        have, left = listed(read_checked_bytes(a.inventory, json_text=False).decode("utf-8"), own)
        for r in rows:
            if r["repository"] == own.repo:
                r["inventory"] = "listed" if r["number"] in have else "left out in words" if r["number"] in left else "silent"
        rows = [r for r in rows if r.get("inventory") in ("silent", "left out in words") and r["verdict"] in FOUND[:2 if a.record else 3]]
        rows.sort(key=lambda r: r["inventory"] != "silent")
    if a.json:
        json.dump(dict(out, rows=rows), sys.stdout, indent=1)
        print()
    else:
        for r in rows:
            if a.inventory or r["verdict"] not in ("elsewhere", "ours", "nobody outside wrote"):
                show(r)
        for q in out["asked"]:
            print("a person decides: %s says #%d alone, and the lines it changed name %s. Is it that one, or %s?" % (q["where"], q["number"], " and ".join(q["or"]), q["ours"]))
        silent = sum(r.get("inventory") == "silent" for r in rows)
        print("%d threads" % len(rows) + (": the inventory is silent on %d and leaves %d out in words" % (silent, len(rows) - silent) if a.inventory else ""))
    return 1 if a.inventory and rows else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
