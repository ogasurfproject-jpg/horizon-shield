"""The MHW-0 corpus on the TSUNAGI board (parse "batch_mhw_referee"): the mutual head witness between two ledgers.

MHW-0 (draft 0.1, babyblueviper1/preaction-governance-conformance, examples/mutual-head-witness) checks two logs that
hold each other's chain heads: log A (invinoveritas) holds log B's (this project's NENRIN ledger) served head as signed
Nostr events, and log B holds A's signed head events inside its own chained entries.

The corpus is not kept in this repository, because it holds the window's bytes. In each run the board takes the author's
repository at the pinned commit (git fetch of that one commit, or the directory TSUNAGI_MHW_SOURCE names, a checkout of
it), builds the corpus in memory with tools/mhw0/build_corpus.py, and uses it only when its sha256 is the one pinned
below. Kept here: the pin only (repository, commit, the corpus's sha256). The corpus holds the example's three data files,
its peers.json and A's signed collision declaration once, the repository's MIT licence, and for each of the draft's ten
vectors the lines the case changes, drops or adds, with the failed ids the vector expects.

The batch (@in) is a JSON array [{"name", "files": {file name: its text}}], each case's window whole, and nothing about
the answer. The answer file (@out) is one JSON object keyed by case name; each value is {"fails": [check ids]} (empty when
the window passes) or {"error": "<why>"}. The board compares the set of ids with the vectors' exactly: a missing case, an
error, an id too many or too few, and an extra case count against the implementation.

What a pass shows: that this reader, at this commit, fails each case on exactly the checks the draft's vectors name, on
this window, offline once the corpus is built. Not that the draft's rules are right, nor anything about a window the
corpus does not hold. The fine ids are the ones the draft's SPEC.md table lists.
"""
import hashlib
import importlib.util
import json
import os
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CORPORA = {"mhw-0-b8868ae": 10}
PINS = {"mhw-0-b8868ae": {
    "repo": "https://github.com/babyblueviper1/preaction-governance-conformance.git",
    "commit": "b8868aed38669dd709bd286c53ad621dd60c9d11",
    "path": "examples/mutual-head-witness",
    "corpus_sha256": "c4b29cf9cd0854c0f31c2cf1d74b91d2d4cd72ec530ee73edaee9928bb6fd91a"}}
SOURCE_ENV = "TSUNAGI_MHW_SOURCE"
SCHEMA = "hs-tsunagi-mhw-corpus-v1"
DATA = ("jidec_entries_400_505.jsonl", "invinoveritas_holds_of_jidec.jsonl", "invinoveritas_chain_281_561.jsonl",
        "peers.json", "log_a_declaration_checkpoint_448.event.json")
IDS_KEPT = 40


def _builder():
    spec = importlib.util.spec_from_file_location("tsunagi_mhw_build",
                                                  os.path.join(HERE, "..", "mhw0", "build_corpus.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _git(*args):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    return subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], check=True, capture_output=True,
                          text=True, env=env, timeout=300).stdout.strip()


def build(name):
    """The corpus's bytes, built now from the author's repository at the pinned commit. ValueError when the source
    cannot be taken, a pinned file does not hold, or the corpus is not the pinned one."""
    pin = PINS[name]
    with tempfile.TemporaryDirectory() as tmp:
        src = os.environ.get(SOURCE_ENV)
        if not src:
            src = os.path.join(tmp, "src")
            try:
                _git("init", "-q", src)
                _git("-C", src, "fetch", "-q", "--depth", "1", pin["repo"], pin["commit"])
                _git("-C", src, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD")
                head = _git("-C", src, "rev-parse", "HEAD")
            except (OSError, subprocess.SubprocessError) as e:
                raise ValueError("the author's repository could not be taken at %s: %s" % (pin["commit"][:8],
                                                                                         type(e).__name__))
            if head != pin["commit"]:
                raise ValueError("the fetched commit is %s, not the pinned %s" % (head[:8], pin["commit"][:8]))
        try:
            data = _builder().build(os.path.join(src, pin["path"]), pin["commit"])
        except (OSError, ValueError, KeyError) as e:
            raise ValueError("the corpus could not be built from the source: %s" % str(e)[:160])
    if hashlib.sha256(data).hexdigest() != pin["corpus_sha256"]:
        raise ValueError("the corpus built from the source does not match its pinned sha256")
    return data


_BUILT = {}


def read_pinned(name):
    if name not in _BUILT:
        _BUILT[name] = json.loads(build(name).decode("ascii"))
    return _BUILT[name]


def _lines(text):
    return [x for x in text.split("\n") if x.strip()]


def window(base, edit):
    """A case's files: the base files with the case's edits (set, then drop, then add), each line ended by a newline."""
    out = {}
    for f in DATA:
        ls = _lines(base[f])
        e = edit.get(f, {})
        if set(e) - {"set", "drop", "add"}:
            raise ValueError("an edit of %s has other keys than set, drop and add" % f)
        for i, line in e.get("set", {}).items():
            ls[int(i)] = line
        drop = set(e.get("drop", []))
        ls = [x for i, x in enumerate(ls) if i not in drop] + list(e.get("add", []))
        out[f] = "".join(x + "\n" for x in ls)
    return out


def load(name):
    """(cases {name: sorted ids}, batch [{name, files}]). The batch carries no answer."""
    C = read_pinned(name)
    if C.get("corpus") != name or C.get("schema") != SCHEMA or set(C.get("base", {})) != set(DATA):
        raise ValueError("the pinned file is not the corpus %s" % name)
    cases, batch = {}, []
    for c in C["cases"]:
        if c["name"] in cases:
            raise ValueError("%s names a case twice" % name)
        want = c["expect_fail"]
        if not isinstance(want, list) or not all(isinstance(x, str) for x in want) or want != sorted(set(want)) \
                or set(c["edits"]) - set(DATA):
            raise ValueError("%s: case %s is malformed" % (name, c["name"]))
        cases[c["name"]] = tuple(want)
        batch.append({"name": c["name"], "files": window(C["base"], c["edits"])})
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch


def _answer(a):
    """(sorted ids, None) for a well-formed answer, otherwise (None, what is wrong with it)."""
    if not isinstance(a, dict):
        return None, ("missing" if a is None else "not an answer object")
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if set(a) != {"fails"} or not isinstance(a["fails"], list) or not all(isinstance(x, str) for x in a["fails"]):
        return None, "not {\"fails\": [check ids]}"
    return tuple(sorted(set(a["fails"]))), None


def _word(ids):
    return ", ".join(ids[:IDS_KEPT]) if ids else "pass"


def score(name, cases, result, total):
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got, why = _answer(result.get(k) if ok_out else None)
        good = got is not None and got == want
        n += good
        e = {"ok": good, "result": None if got is None else _word(got), "reason": None, "want": _word(want)}
        if got is None:
            e["problem"] = why
        per[k] = e
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board"}
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by case name"
    return out
