"""Every command of the package refuses a file it cannot read (not there, empty, cut short, not JSON, not UTF-8 without a
BOM) with exit 4 and two lines on stderr, before it checks anything (nenrin-verify 0.13.0), and the reader gives the shared byte forms the answers in
sdk-go/nenrinverify/testdata/byte_boundary_refusals.json."""
import contextlib
import io
import json
import os

import pytest

from nenrin_verify import a2a_recorder, cli, musubi, policy, trace, trace_pin, tsunagi
from nenrin_verify import read_json_file as R

TEXT = '{"cases":[],"note":"probe A","records":[]}'
FORMS = {
    "utf8_bom": b"\xef\xbb\xbf" + TEXT.encode(),
    "utf16le_bom": b"\xff\xfe" + TEXT.encode("utf-16-le"),
    "utf16le": TEXT.encode("utf-16-le"),
    "utf16be_bom": b"\xfe\xff" + TEXT.encode("utf-16-be"),
    "bad_byte": TEXT.encode().replace(b"A", b"\xe9"),
    "empty": b"",
    "cut_short": TEXT.encode()[:20],
    "two_texts": (TEXT + "\n" + TEXT + "\n").encode(),
    "not_there": None,
}
CMDS = [
    ("nenrin-verify", cli.main, ["F"]),
    ("nenrin-verify", cli.main, ["--sha", "F"]),
    ("nenrin-verify", cli.main, ["furui-vectors", "F"]),
    ("nenrin-verify", cli.main, ["drand-beacon", "F", "--chain-info", "G"]),
    ("nenrin-verify", cli.main, ["drand-beacon", "G", "--chain-info", "F"]),
    ("nenrin-verify", cli.main, ["drand-vectors", "F"]),
    ("tsugi-verify", cli.tsugi_main, ["F"]),
    ("tsugi-verify", cli.tsugi_main, ["G", "--pool", "F", "--q", "2"]),
    ("nenrin-agreement-verify", cli.agreement_main, ["F"]),
    ("nenrin-agreement-verify", cli.agreement_main, ["G", "--keys", "F"]),
    ("nenrin-tsunagi", tsunagi.main, ["score", "nenrin-interop-v0", "F"]),
    ("nenrin-trace-verify", trace.main, ["intake", "F"]),
    ("nenrin-trace-verify", trace.main, ["bind", "F"]),
    ("nenrin-trace-verify", trace.main, ["--batch", "intake", "F", "O"]),
    ("nenrin-trace-pin", trace_pin.main, ["F"]),
    ("nenrin-policy", policy.main, ["F"]),
    ("nenrin-policy", policy.main, ["G", "--rule", "F"]),
    ("nenrin-a2a-record", a2a_recorder.main, ["verify", "F"]),
    ("musubi-verify", musubi.main, ["contract_v0", "--verify", "F"]),
]


@pytest.mark.parametrize("form", sorted(FORMS))
@pytest.mark.parametrize("prog,fn,argv", CMDS, ids=[" ".join([c[0]] + c[2]) for c in CMDS])
def test_refused_with_exit_4(tmp_path, form, prog, fn, argv):
    if form == "two_texts" and argv[:2] == ["drand-beacon", "F"]:
        pytest.skip("a drand record may be JSON lines")
    f, g, o = tmp_path / (form + ".json"), tmp_path / "plain.json", tmp_path / "o.json"
    if FORMS[form] is not None:
        f.write_bytes(FORMS[form])
    g.write_text(TEXT, encoding="utf-8")
    args = [str(f) if a == "F" else str(g) if a == "G" else str(o) if a == "O" else a for a in argv]
    err, out = io.StringIO(), io.StringIO()
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
        code = fn(args)
    lines = err.getvalue().split("\n")
    assert code == 4, err.getvalue()
    assert out.getvalue() == ""
    assert lines[0].startswith(prog + ": could not read " + str(f) + ": ") and lines[0].endswith(". Nothing was checked.")
    assert lines[1].startswith(prog + ": fix: ") and lines[2] == ""


def test_shared_byte_forms():
    here = os.path.dirname(os.path.abspath(__file__))
    p = os.path.join(here, "..", "..", "sdk-go", "nenrinverify", "testdata", "byte_boundary_refusals.json")
    if not os.path.exists(p):
        pytest.skip("not in the repository")
    doc = json.load(open(p, encoding="utf-8"))
    assert (len(doc["cases"]), len(doc["json_cases"])) == (19, 31)
    for c in doc["cases"] + doc["json_cases"]:
        b = bytes.fromhex(c["hex"])
        s = R.sniff(b) if c in doc["cases"] else R.sniff(b) or R.json_form(b)
        if c["readable"]:
            assert s is None, c["name"]
        else:
            assert s == (c["kind"], c["form"]), c["name"]
            assert R.refusal_lines("PROG", "FILE", s[0], s[1]) == c["lines"], c["name"]


def test_a_path_that_cannot_be_opened(tmp_path):
    for p, want in ((tmp_path / "none.json", "there is no such file"), (tmp_path, "it is a directory")):
        with pytest.raises(R.UnreadableFile) as e:
            R.read_checked_bytes(str(p))
        assert (e.value.kind, e.value.form) == ("no_file", want)


def test_json_lines_where_a_command_takes_them(tmp_path):
    p = tmp_path / "log.jsonl"
    p.write_bytes((TEXT + "\n" + TEXT + "\n").encode())
    assert R.read_checked_bytes(str(p), "lines") == p.read_bytes()
    with pytest.raises(R.UnreadableFile):
        R.read_checked_bytes(str(p))
    p.write_bytes(TEXT.encode()[:20] + b"\n" + TEXT.encode())
    assert R.read_checked_bytes(str(p), "bytes") == p.read_bytes()
    with pytest.raises(R.UnreadableFile):
        R.read_checked_bytes(str(p), "lines")


@pytest.mark.parametrize("prog,fn,argv", [
    ("nenrin-trace-verify", trace.main, ["bind", "G"]),
    ("nenrin-trace-verify", trace.main, ["--batch", "intake", "G", "O"]),
    ("nenrin-policy", policy.main, ["G", "--rule", "G"]),
    ("", cli.agreement_main, ["G", "--keys", "G"]),
])
def test_json_of_another_shape_is_an_input_error(tmp_path, prog, fn, argv):
    """Exit 2, not 1: 1 is a verdict, and none was reached."""
    g = tmp_path / "plain.json"
    g.write_text(TEXT, encoding="utf-8")
    err, out = io.StringIO(), io.StringIO()
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
        code = fn([str(g) if a == "G" else str(tmp_path / "o.json") if a == "O" else a for a in argv])
    assert code == 2 and out.getvalue() == "" and err.getvalue().startswith(prog)
