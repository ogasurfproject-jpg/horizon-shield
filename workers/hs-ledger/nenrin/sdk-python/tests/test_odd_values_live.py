"""Every value of real records replaced by odd ones, and a member added to every object: the Python command and the npm command
have to print the same report and end with the same code (0.14.0). Written after 5,000 digits in the place of a name ended
the Python nenrin-verify in a traceback, and after a member named "__proto__" was lost by the JavaScript readers, so that a
signature still verified with it added. Needs the repository and Node."""
import contextlib
import io
import json
import os
import random
import re
import shutil
import subprocess
import sys

import pytest

from nenrin_verify import cli, trace

NENRIN = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SDK = os.path.join(NENRIN, "sdk")
pytestmark = [pytest.mark.skipif(not os.path.isdir(os.path.join(NENRIN, "interop-v0.4")), reason="needs the repository's fixtures"),
              pytest.mark.skipif(not shutil.which("node"), reason="needs node")]
D = "9" * 5000
ODD = [D, "-" + D, "1" * 640, "1e400", "-0.0", "9007199254740993", "5e-324", "1.5", '"%s"' % D, '"https://%s/x"' % D, '"https://a.example:%s443/x"' % ("0" * 5000),
       '""', r'"\u0000"', r'"\ud800"', r'"e\u0301"', r'"\u0661"', '"2026-02-29T24:00:00Z"', '"AAAA===="', "true", "null", "[]", "{}", "[[1],[null]]",
       '{"__proto__":1,"toString":"y","2":1,"10":2,"-1":3,"%s":4}' % D, '{"length":3,"0":"a"}']
TOKEN = re.compile(r'"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]')


def _text(*path):
    with open(os.path.join(NENRIN, *path), encoding="utf-8") as f:
        return f.read()


def _drand():
    c = json.loads(_text("drand-beacon-v0", "vectors.json"))["cases"][0]
    return json.dumps({"beacon": c["beacon"]}), c["chain_info_json"]


def _keys():
    return json.dumps({"https://a.example/k": {"public_key_ed25519_b64": "A" * 43 + "="}, "https://b.example/k": "A" * 43 + "="})


# name: the text that is changed, the Python command, the npm file, the arguments (F: the changed file, G: another text)
JOBS = {
    "nenrin-verify": (lambda: _text("interop-v0.4", "second-kill", "fixtures", "k00b_base_with_intent.json"), cli.main, "nenrin_verify.mjs", ["F"], None),
    "nenrin-verify strict-1": (lambda: _text("conformance-v0", "strict-1", "fixtures", "st1_base.json"), cli.main, "nenrin_verify.mjs", ["F"], None),
    "nenrin-agreement-verify": (lambda: _text("agreement-v0", "first_agreement_record.json"), cli.agreement_main, "agreement_cli.mjs", ["F"], None),
    "its --keys": (_keys, cli.agreement_main, "agreement_cli.mjs", ["G", "--keys", "F"], lambda: _text("agreement-v0", "first_agreement_record.json")),
    "tsugi-verify": (lambda: _text("recovery-v0", "live_draw_20261027", "chain.json"), cli.tsugi_main, "tsugi_verify.mjs", ["F"], None),
    "nenrin-trace-verify bind": (lambda: _text("trace-bind-v0", "fixtures", "bound_iat_300s_after_act.json"), trace.main, "trace_verify.mjs", ["bind", "F"], None),
    "drand-beacon": (lambda: _drand()[0], cli.main, "drand_beacon.mjs", ["F", "--chain-info", "G"], lambda: _drand()[1]),
    "its --chain-info": (lambda: _drand()[1], cli.main, "drand_beacon.mjs", ["G", "--chain-info", "F"], lambda: _drand()[0]),
}


def changed(text, seed, n):
    """n texts with one value replaced, and for every object one with a member "__proto__" put first."""
    tok = list(TOKEN.finditer(text))
    vals = [m.span() for i, m in enumerate(tok) if m.group()[0] not in "{}[]:," and not (i + 1 < len(tok) and tok[i + 1].group() == ":")]
    out = [("as it is", text)]
    rnd = random.Random(seed)
    for a, b in (rnd.choice(vals) for _ in range(n)):
        v = rnd.choice(ODD)
        out.append(("%d %s" % (a, v[:40]), text[:a] + v + text[b:]))
    for m in tok:
        if m.group() == "{":
            rest = text[m.end():]
            out.append(("%d __proto__" % m.start(), text[:m.end()] + '"__proto__":{"a":1}' + ("" if rest.lstrip().startswith("}") else ",") + rest))
    return out


def python(fn, argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        try:
            code = fn(argv)
        except SystemExit as e:
            code = e.code
    return code, out.getvalue().replace("nenrin-verify-py", "nenrin-verify")


def node(file, argv):
    p = subprocess.run(["node", os.path.join(SDK, file)] + argv, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return p.returncode, p.stdout


@pytest.mark.parametrize("name", list(JOBS))
def test_same_report_for_odd_values(tmp_path, name):
    text, fn, file, argv, other = JOBS[name]
    f, g = tmp_path / "f.json", tmp_path / "g.json"
    if other:
        g.write_text(other(), encoding="utf-8")
    argv = [str({"F": f, "G": g}[a]) if a in ("F", "G") else a for a in argv]
    apart = []
    for label, t in changed(text(), name, 40):
        f.write_text(t, encoding="utf-8")
        py, js = python(fn, (["drand-beacon"] if file == "drand_beacon.mjs" else []) + argv), node(file, argv)
        if py != js:
            apart.append((label, py[0], js[0]))
    assert not apart


def test_a_bundle_inside_a_member_is_no_bundle(tmp_path):
    """Object.assign takes a member named "__proto__" for what the object inherits: this file was accepted (up to npm 0.12.1, PyPI
    0.13.1 and Go v0.7.1), and nothing outside that member said what was accepted."""
    b = _text("interop-v0.4", "second-kill", "fixtures", "k00b_base_with_intent.json")
    f = tmp_path / "f.json"
    for t, code in ((b, 0), ('{"__proto__":%s}' % b, 1)):
        f.write_text(t, encoding="utf-8")
        assert python(cli.main, [str(f)]) == node("nenrin_verify.mjs", [str(f)])
        assert python(cli.main, [str(f)])[0] == code


def test_a_member_added_to_a_signed_record_is_seen(tmp_path):
    b = json.loads(_text("trace-bind-v0", "fixtures", "bound_iat_300s_after_act.json"))
    f = tmp_path / "f.json"
    f.write_text(json.dumps(b), encoding="utf-8")
    assert node("trace_verify.mjs", ["bind", str(f)])[0] == 0
    f.write_text(json.dumps(dict(b, trace="HERE")).replace('"HERE"', '{"__proto__":{"a":1},' + json.dumps(b["trace"])[1:]), encoding="utf-8")
    code, out = node("trace_verify.mjs", ["bind", str(f)])
    assert code == 1 and "trace:signature_invalid" in out
    # intake looks at the signature alone: up to npm 0.12.1 it called this record pinnable
    for t, want in ((json.dumps(b["trace"]), 0), ('{"__proto__":{"a":1},' + json.dumps(b["trace"])[1:], 1)):
        f.write_text(t, encoding="utf-8")
        argv = ["intake", str(f), "--now", str(b["trace"]["iat"] + 60)]
        assert node("trace_verify.mjs", argv)[0] == python(trace.main, argv)[0] == want
    r = _text("agreement-v0", "first_agreement_record.json")
    f.write_text('{"__proto__":{"a":1},' + r.lstrip()[1:], encoding="utf-8")
    code, out = node("agreement_cli.mjs", [str(f)])
    assert code == 1 and "signature_invalid" in out


def test_a_long_report_reaches_the_next_program(tmp_path):
    """process.exit() dropped what the pipe had not taken: a report was cut at 64 KB."""
    b = json.loads(_text("interop-v0.4", "second-kill", "fixtures", "k00b_base_with_intent.json"))
    b["task_id"] = "x" * 300000
    f = tmp_path / "f.json"
    f.write_text(json.dumps(b), encoding="utf-8")
    p = subprocess.run("node %s %s | (sleep 1; cat)" % (os.path.join(SDK, "nenrin_verify.mjs"), f), shell=True, capture_output=True, text=True)
    assert json.loads(p.stdout)["task_id"] == b["task_id"]


@pytest.mark.skipif(not hasattr(sys, "get_int_max_str_digits"), reason="this Python has no limit")
@pytest.mark.parametrize("limit", ["640", "4300", "0"])
def test_the_limit_a_python_is_given_changes_nothing(tmp_path, limit):
    r = _text("agreement-v0", "first_agreement_record.json")
    f = tmp_path / "f.json"
    for n, code in ((640, 1), (641, 4), (4301, 4)):
        f.write_text('{"n":' + "9" * n + "," + r.lstrip()[1:], encoding="utf-8")
        p = subprocess.run([sys.executable, "-c", "import sys\nfrom nenrin_verify.cli import agreement_main as m\nsys.exit(m())", str(f)],
                           capture_output=True, text=True, env=dict(os.environ, PYTHONINTMAXSTRDIGITS=limit))
        assert (p.returncode, p.stdout) == node("agreement_cli.mjs", [str(f)])
        assert p.returncode == code
