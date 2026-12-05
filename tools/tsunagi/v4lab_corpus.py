"""The ERC-8404 V4 lab on the TSUNAGI board (parse "batch_v4lab_referee"): erc8404-v4-lab-v0.

erc8404-v4-lab-v0 is the lab's own 109 controls: the rows of VECTORS.json in ERC8404_V4_LOCAL_20261204.zip, which the
lab's author publishes at pipavlo82/recomputable-verification-receipts 20227d88 (post-disclosure/consolidated-v4/,
Apache-2.0), each with the report bytes, result bytes and stage trace that the lab's COMBINED_FAILURE_MATRIX.json expects.
The answers are the lab's, not this project's. They are pinned beside this file (expected/erc8404-v4-lab-v0.json, sha256
below), built from the zip by build(), which checks the zip against the sha256 the lab publishes for it, so an
implementation cannot change what it is scored against.

The batch (@in) is the JSON array of the 109 rows, in the bytes the lab's replay hands its models on standard input
(sort_keys, no spaces, UTF-8). The answer file (@out) is one JSON object keyed by row id; each value is
{"reportHex", "resultHex", "trace"} (resultHex may be null), or {"error": "<why>"}. A model that reads the array on
standard input and prints one answer per row, in order, runs through adapters/stdin_rows_batch.py. A row is reproduced
when all three equal the lab's: the report and the result byte for byte, the trace as the same list of stage names.

The report is compared byte for byte because every implementation on this corpus names the lab's report contract
("local illustrative report", the matrix's "format"). The lab calls its reason fields, trace names and evaluation failure
illustrative and its subjects reduced models of one synthetic profile. A pass shows agreement with the lab on these 109
rows, under that contract; it does not show conformance to ERC-8404, nor anything about rows outside them.
"""
import hashlib
import json
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
CORPORA = {"erc8404-v4-lab-v0": 109}
FILES = {"erc8404-v4-lab-v0": ("erc8404-v4-lab-v0.json",
                               "f9c1bc5fc771eafc9c45d601b0234179478371cb4b73f1de97a229be5e263196")}
REPORT_CONTRACT = "local illustrative report"
SOURCE = {
    "repository": "https://github.com/pipavlo82/recomputable-verification-receipts",
    "commit": "20227d884145cae1547898bcf2c10de6406bec4f",
    "path": "post-disclosure/consolidated-v4/ERC8404_V4_LOCAL_20261204.zip",
    "zip_sha256": "5cab5ffa293e54374af05751755875156ac93b6b6bf8059b05c1197fb30f8538",
    "license": "Apache-2.0",
}
ANSWER_KEYS = {"reportHex", "resultHex", "trace"}
HEX = frozenset("0123456789abcdef")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def batch_bytes(rows):
    """The rows as the lab's replay writes them to a model's standard input (vectors.raw)."""
    return json.dumps(rows, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def build(zip_path):
    """The corpus file's bytes, from the lab's zip, refused unless the zip is the one the lab publishes."""
    raw = open(zip_path, "rb").read()
    if sha(raw) != SOURCE["zip_sha256"]:
        raise ValueError("the zip is not ERC8404_V4_LOCAL_20261204.zip as published (sha256 %s)" % sha(raw))
    with zipfile.ZipFile(zip_path) as z:
        vectors_raw, matrix_raw = z.read("VECTORS.json"), z.read("COMBINED_FAILURE_MATRIX.json")
    rows, matrix = json.loads(vectors_raw), json.loads(matrix_raw)
    if matrix.get("format") != REPORT_CONTRACT:
        raise ValueError("the matrix names report contract %r" % matrix.get("format"))
    if [r["id"] for r in rows] != [m["id"] for m in matrix["rows"]] or len(rows) != CORPORA["erc8404-v4-lab-v0"]:
        raise ValueError("VECTORS.json and the matrix do not list the same rows in the same order")
    cases = []
    for row, m in zip(rows, matrix["rows"]):
        want = m["expected"]
        if set(want) != ANSWER_KEYS:
            raise ValueError("row %s: the matrix's expectation is not {reportHex, resultHex, trace}" % row["id"])
        cases.append({"id": row["id"], "obligations": m.get("obligations", []), "row": row, "expected": want})
    corpus = {
        "schema": "hs-tsunagi-v4lab-corpus-v0",
        "corpus": "erc8404-v4-lab-v0",
        "what": "The ERC-8404 V4 lab's 109 controls and their expected reports, results and traces, as the lab publishes them.",
        "source": dict(SOURCE, vectors_sha256=sha(vectors_raw), matrix_sha256=sha(matrix_raw),
                       files=["VECTORS.json", "COMBINED_FAILURE_MATRIX.json"]),
        "report_contract": REPORT_CONTRACT,
        "attribution": "Pavlo (pipavlo82), the ERC-8404 V4 lab: VECTORS.json and COMBINED_FAILURE_MATRIX.json, Apache-2.0. "
                       "Copied unchanged into cases[].row and cases[].expected.",
        "cases": cases,
    }
    return (json.dumps(corpus, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode("utf-8")


def read_pinned(name):
    fn, pin = FILES[name]
    raw = open(os.path.join(HERE, "expected", fn), "rb").read()
    if pin is None or sha(raw) != pin:
        raise ValueError("tools/tsunagi/expected/%s does not match its pinned sha256" % fn)
    return json.loads(raw.decode("utf-8"))


def load(name):
    """(cases {row id: expected}, batch text). The batch carries no answer."""
    C = read_pinned(name)
    if C.get("corpus") != name or C.get("schema") != "hs-tsunagi-v4lab-corpus-v0" or C.get("report_contract") != REPORT_CONTRACT:
        raise ValueError("the pinned file is not the corpus %s" % name)
    cases, rows = {}, []
    for c in C["cases"]:
        if c["id"] in cases or c["row"].get("id") != c["id"] or set(c["expected"]) != ANSWER_KEYS:
            raise ValueError("%s: case %s is malformed" % (name, c["id"]))
        cases[c["id"]] = c["expected"]
        rows.append(c["row"])
    if len(cases) != CORPORA[name]:
        raise ValueError("%s holds %d cases, not %d" % (name, len(cases), CORPORA[name]))
    return cases, batch_bytes(rows).decode("utf-8")


def _hex(v):
    return isinstance(v, str) and len(v) % 2 == 0 and set(v) <= HEX


def _answer(a):
    """The answer {reportHex, resultHex, trace} when well-formed, otherwise (None, what is wrong with it)."""
    if not isinstance(a, dict):
        return None, ("missing" if a is None else "not an answer object")
    if "error" in a:
        return None, "error: " + str(a["error"])[:160]
    if set(a) != ANSWER_KEYS:
        return None, "not {reportHex, resultHex, trace}"
    if not _hex(a["reportHex"]) or not (a["resultHex"] is None or _hex(a["resultHex"])):
        return None, "reportHex or resultHex is not lower-case hex"
    if not isinstance(a["trace"], list) or not all(isinstance(s, str) for s in a["trace"]):
        return None, "trace is not a list of stage names"
    return a, None


def summary(a):
    """What a report says, in one line: its status or disposition, its reason, and the last stage it reached."""
    try:
        rep = json.loads(bytes.fromhex(a["reportHex"]).decode("utf-8"))
        head = "%s %s" % (rep.get("status") or rep.get("disposition"), rep.get("reason"))
    except (ValueError, AttributeError, UnicodeDecodeError):
        head = "unreadable report"
    return "%s @%s" % (head, a["trace"][-1] if a["trace"] else "-")


def score(name, cases, result, total):
    per, n = {}, 0
    ok_out = isinstance(result, dict)
    for k, want in cases.items():
        got, why = _answer(result.get(k) if ok_out else None)
        diff = [] if got is None else [f for f in ("report", "result", "trace")
                                        if got[{"report": "reportHex", "result": "resultHex", "trace": "trace"}[f]]
                                        != want[{"report": "reportHex", "result": "resultHex", "trace": "trace"}[f]]]
        good = got is not None and not diff
        n += good
        e = {"ok": good, "result": None if got is None else summary(got), "reason": None, "want": summary(want)}
        if got is None:
            e["problem"] = why
        elif diff:
            e["differs"] = diff
        per[k] = e
    out = {"reproduced": n, "of": len(cases), "expected_total": total, "per_vector": per, "scored_by": "board",
           "report_contract": REPORT_CONTRACT}
    extra = sorted(set(result) - set(cases))[:20] if ok_out else []
    if extra:
        out["extra_cases"] = extra
    if result is None:
        out["problem"] = "the implementation wrote no readable output file"
    elif not ok_out:
        out["problem"] = "the output file is not a JSON object keyed by row id"
    return out


if __name__ == "__main__":
    import sys
    if len(sys.argv) != 2:
        print("python3 -I tools/tsunagi/v4lab_corpus.py ERC8404_V4_LOCAL_20261204.zip   (writes expected/erc8404-v4-lab-v0.json)")
        sys.exit(2)
    data = build(sys.argv[1])
    with open(os.path.join(HERE, "expected", FILES["erc8404-v4-lab-v0"][0]), "wb") as fh:
        fh.write(data)
    print("expected/%s %d bytes sha256 %s" % (FILES["erc8404-v4-lab-v0"][0], len(data), sha(data)))
