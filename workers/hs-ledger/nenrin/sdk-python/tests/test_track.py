"""nenrin-track from the package: the vectors give the reports track.py wrote, byte for byte."""
import json
import os
import shutil

import pytest

from nenrin_verify import track_cli


def test_track_selftest_from_the_package(capsys):
    assert track_cli.selftest() == 0
    assert "=== 10 / 10 (nenrin-track-v0) ===" in capsys.readouterr().out


@pytest.mark.parametrize("what,change", [
    ("entry_not_json", lambda b: b[:-9]),
    ("entry_not_json", lambda b: b"\xef\xbb\xbf" + b),
    ("entry_too_deep", lambda b: b'{"_":' + b"[" * 200 + b"]" * 200 + b"," + b[1:]),
    ("entry_name_twice", lambda b: b.replace(b'"bitcoin_block":', b'"bitcoin_block":1,"bitcoin_block":', 1)),
    ("record_name_twice", lambda b: b.replace(b'{\\"', b'{\\"schema\\":\\"x\\",\\"', 1)),
    ("entry_outside", lambda b: b'{"_":' + b"1" * 4300 + b"," + b[1:]),
    ("entry_outside", lambda b: b'{"_":' + b"1" * 4301 + b"," + b[1:]),
    ("record_outside", lambda b: b.replace(b'{\\"', b'{\\"_\\":1.5,\\"', 1)),
])
def test_a_ledger_entry_that_cannot_be_read_is_a_problem(tmp_path, what, change):
    T = track_cli.load()
    d = tmp_path / "mirror"
    shutil.copytree(os.path.join(track_cli.TRACK_DIR, "vectors", "01_one_history"), d)
    pins = T.parse_pins(["%s@%s" % (v, k) for k, v in json.load(open(d / "pins.json")).items()])
    assert T.track(str(d), pins)["problems"] == []
    p = d / "ledger" / "102.json"
    b = change(p.read_bytes())
    assert b != p.read_bytes()
    p.write_bytes(b)
    rep = T.track(str(d), pins)
    assert rep["problems"] == [{"ledger_entry": 102, "what": what}] and rep["verdict"] == "incomplete"
    assert T.main(["--dir", str(d)]) == 0   # the report in words
