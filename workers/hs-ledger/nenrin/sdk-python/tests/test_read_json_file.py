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
    "repeated_name": b'{"cases":[],"note":"probe A","records":[],"note":"probe B"}',
    "long_number": b'{"cases":[],"note":"probe A","records":[],"n":' + b"9" * 641 + b"}",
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
    ("nenrin-agreement-verify", cli.agreement_main, ["F", "--quiet"]),
    ("nenrin-agreement-verify", cli.agreement_main, ["G", "--keys", "F"]),
    ("nenrin-agreement-verify", cli.agreement_main, ["G", "--keys=F"]),
    ("nenrin-agreement-verify", cli.agreement_main, ["--key", "F", "--now", "2026-12-28T00:00:00Z", "G"]),
    ("nenrin-tsunagi", tsunagi.main, ["score", "nenrin-interop-v0", "F"]),
    ("nenrin-trace-verify", trace.main, ["intake", "F"]),
    ("nenrin-trace-verify", trace.main, ["bind", "F"]),
    ("nenrin-trace-verify", trace.main, ["--batch", "intake", "F", "O"]),
    ("nenrin-trace-pin", trace_pin.main, ["F"]),
    ("nenrin-policy", policy.main, ["F"]),
    ("nenrin-policy", policy.main, ["G", "--rule", "F"]),
    ("nenrin-a2a-record", a2a_recorder.main, ["verify", "F"]),
    ("musubi-verify", musubi.main, ["contract_v0", "--verify", "F"]),
    ("musubi-verify", musubi.main, ["contract_v0", "--verify=F"]),
]


def reads_on(fn, argv):
    """agreement-verify alone reads on when a member is named twice: it has a verdict on such a record, duplicate_json_key."""
    return fn is cli.agreement_main and argv[0] == "F"


@pytest.mark.parametrize("form", sorted(FORMS))
@pytest.mark.parametrize("prog,fn,argv", CMDS, ids=[" ".join([c[0]] + c[2]) for c in CMDS])
def test_refused_with_exit_4(tmp_path, form, prog, fn, argv):
    if form == "two_texts" and argv[:2] == ["drand-beacon", "F"]:
        pytest.skip("a drand record may be JSON lines")
    f, g, o = tmp_path / (form + ".json"), tmp_path / "plain.json", tmp_path / "o.json"
    if FORMS[form] is not None:
        f.write_bytes(FORMS[form])
    g.write_text(TEXT, encoding="utf-8")
    args = [str(f) if a == "F" else str(g) if a == "G" else str(o) if a == "O" else a[:-1] + str(f) if a.endswith("=F") else a for a in argv]
    err, out = io.StringIO(), io.StringIO()
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
        code = fn(args)
    if form == "repeated_name" and reads_on(fn, argv):
        assert code != 4
        return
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


def test_shared_record_cases(tmp_path):
    here = os.path.dirname(os.path.abspath(__file__))
    p = os.path.join(here, "..", "..", "sdk-go", "nenrinverify", "testdata", "byte_boundary_refusals.json")
    if not os.path.exists(p):
        pytest.skip("not in the repository")
    cases = json.load(open(p, encoding="utf-8"))["record_cases"]
    assert len(cases) == 42 and sum(not c["readable"] for c in cases) == 29
    f = tmp_path / "record.json"
    for c in cases:
        f.write_bytes(bytes.fromhex(c["hex"]))
        if c.get("kind") in (None, "repeated_name"):
            assert R.read_checked_bytes(str(f), once=False) == f.read_bytes()
        if c["readable"]:
            assert R.read_checked_bytes(str(f)) == f.read_bytes(), c["name"]
            continue
        with pytest.raises(R.UnreadableFile) as e:
            R.read_checked_bytes(str(f))
        assert (e.value.kind, e.value.form) == (c["kind"], c["form"]), c["name"]
        assert R.refusal_lines("PROG", "FILE", e.value.kind, e.value.form) == c["lines"], c["name"]


@pytest.mark.parametrize("text,refused", [('{"a":1}\n{"a":2}\n', False), ('{"a":1}\n{"b":1,"b":2}\n', "repeated_name"), ('{"a":1,\n"a":2}', "repeated_name"),
                                          ('{"a":1}\n\n \t\r\n{"a":2}', False), ('{"a":1}\n{"a":1,"a":NaN}\n', "not_json"),
                                          ('{"a":1}\n{"n":%s,"a":1,"a":2}\n' % ("9" * 5000), "repeated_name"),
                                          ('{"a":1}\n{"a":1,\n"a":2}\n', "not_json"), ('{"a":1}\n{"a":1,"a":2', "not_json"),
                                          ('{"a":1}\n{"n":%s}\n' % ("9" * 641), "long_number"), ('{"a":1}\n{"n":"%s"}\n' % ("9" * 641), False),
                                          ('{"a":1}\n' + "[" * 201 + "]" * 201, "too_deep")])
def test_json_lines_are_one_text_each(tmp_path, text, refused):
    p = tmp_path / "log.jsonl"
    p.write_text(text, encoding="utf-8")
    if not refused:
        assert R.read_checked_bytes(str(p), "lines") == p.read_bytes()
        return
    with pytest.raises(R.UnreadableFile) as e:
        R.read_checked_bytes(str(p), "lines")
    assert e.value.kind == refused


@pytest.mark.parametrize("argv", [["drand-beacon", "G", "--chain-info=F"], ["drand-beacon", "G", "F", "--chain-info", "G"], ["drand-beacon", "F"]])
def test_a_drand_command_line_that_is_no_use_reads_no_file(tmp_path, argv):
    f, g = tmp_path / "twice.json", tmp_path / "plain.json"
    f.write_bytes(FORMS["repeated_name"])
    g.write_text(TEXT, encoding="utf-8")
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        code = cli.main([a.replace("F", str(f)).replace("G", str(g)) for a in argv])
    assert code == 2 and err.getvalue().startswith("usage: ")


def test_both_files_of_an_agreement_are_looked_at_first(tmp_path):
    rec, keys = tmp_path / "rec.json", tmp_path / "keys.json"
    rec.write_bytes(FORMS["repeated_name"])
    keys.write_text('{"https://a.example/k":"AAAA","https://a.example/k":"BBBB"}', encoding="utf-8")
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        assert cli.agreement_main([str(rec), "--keys", str(keys)]) == 4
    assert "keys.json" in err.getvalue()


@pytest.mark.parametrize("argv", [["--out", "F"], ["--out=F"], ["--ou", "F"]])
@pytest.mark.parametrize("name", ["old", "old.json"])
def test_musubi_does_not_look_at_a_file_it_is_to_write(tmp_path, name, argv):
    f = tmp_path / name
    f.write_bytes(FORMS["repeated_name"])
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        assert musubi.main(["no_such_module"] + [a.replace("F", str(f)) for a in argv]) == 2


def test_musubi_looks_at_files_of_any_name(tmp_path):
    twice, no_json = tmp_path / "terms", tmp_path / "notes"
    lines = tmp_path / "log"
    twice.write_bytes(FORMS["repeated_name"])
    no_json.write_text("[not JSON", encoding="utf-8")
    lines.write_text('1\n{"a":1,"a":2}\n', encoding="utf-8")
    for a, want in ((["--x", str(twice)], True), (["--x=" + str(twice)], True), (["--x", str(no_json)], False),
                    (["--x", str(lines)], False)):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = musubi.main(["no_such_module"] + a)
        assert (code == 4 and "two members named" in err.getvalue()) == want, a


def test_a_result_that_names_a_case_twice_is_no_result(tmp_path):
    p = tmp_path / "out.json"
    p.write_text('{"a":{"verdict":"accepted"},"a":{"verdict":"refused"}}', encoding="utf-8")
    with pytest.raises(ValueError, match="named twice"):
        tsunagi.read_output(str(p))
    p.write_text('{"a":{"verdict":"accepted"},"b":{"verdict":"refused"}}', encoding="utf-8")
    assert sorted(tsunagi.read_output(str(p))) == ["a", "b"]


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
