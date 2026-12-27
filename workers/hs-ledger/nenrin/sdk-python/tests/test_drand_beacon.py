"""drand_beacon: the shared vectors (drand-beacon-v0/vectors.json), with an oracle everywhere and with real BLS where
py_ecc is installed; the JavaScript twin's reports byte for byte; the CLI on the OCTA sample day.

CI sets NENRIN_DRAND_REQUIRED=1 after installing tools/drand-requirements.txt, and NENRIN_NOBLE_TARBALLS to a directory
holding the two npm tarballs: then nothing here is skipped."""
import json, os, shutil, subprocess, sys, tempfile

import pytest

from nenrin_verify import drand_beacon as D

HERE = os.path.dirname(os.path.abspath(__file__))
VDIR = os.path.normpath(os.path.join(HERE, "..", "..", "drand-beacon-v0"))
SDK = os.path.normpath(os.path.join(HERE, "..", "..", "sdk"))
REQUIRED = os.environ.get("NENRIN_DRAND_REQUIRED") == "1"


def vectors():
    with open(os.path.join(VDIR, "vectors.json"), encoding="utf-8") as f:
        return json.load(f)


def previous():
    with open(os.path.join(VDIR, "previous_signature_6746005.txt"), encoding="ascii") as f:
        return f.read().strip()


def oracle():
    v = vectors()
    B, I = v["cases"][0]["beacon"], json.loads(v["cases"][0]["chain_info_json"])
    real = (bytes.fromhex(I["public_key"]), D.message(bytes.fromhex(previous()), B["round"]), bytes.fromhex(B["signature"]))
    return lambda p, m, s: (p, m, s) == real


def need(what, present):
    if not present:
        if REQUIRED:
            pytest.fail("%s is required here (NENRIN_DRAND_REQUIRED=1) and is missing" % what)
        pytest.skip("%s not available" % what)


def test_vectors_are_what_make_vectors_writes():
    r = subprocess.run([sys.executable, "-I", os.path.join(VDIR, "make_vectors.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_vectors_with_oracle():
    passed, total, lines = D.run_vectors(vectors(), oracle())
    assert (passed, total) == (20, 20), "\n".join(lines)


def test_chain_hash_of_the_default_network():
    # drand's chain.Info.Hash of /info is the chain hash the record carries: the public key is the record's
    c = vectors()["cases"][0]
    assert D.chain_hash(json.loads(c["chain_info_json"])) == c["beacon"]["chain_hash"] == "8990e7a9aaed2ffed73dbd7092123d6f289930540d7651336225dc172e51b2ce"


def test_without_bls_the_signature_is_never_said_to_hold():
    c = vectors()["cases"][0]
    rep = D.check(c["beacon"], json.loads(c["chain_info_json"]), c["previous_signature"], None)
    assert rep["ok"] is False and rep["signature_checked"] is False and rep["signature_valid"] is None
    assert "signature_not_checked:install nenrin-verify[drand]" in rep["problems"]


def test_vectors_with_py_ecc():
    v = D.py_ecc_verify()
    need("py_ecc (pip install 'nenrin-verify[drand]')", v is not None)
    passed, total, lines = D.run_vectors(vectors(), v)
    assert (passed, total) == (20, 20), "\n".join(lines)


def test_javascript_twin_gives_the_same_reports_byte_for_byte():
    v = D.py_ecc_verify()
    need("py_ecc", v is not None)
    need("node", shutil.which("node") is not None)
    r = subprocess.run(["node", os.path.join(SDK, "drand_beacon.mjs"), "vectors", os.path.join(VDIR, "vectors.json"), "--reports"],
                       capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stderr
    js = r.stdout.splitlines()
    py = ["%s\t%s" % (c["name"], D.canonical(D.check(c["beacon"], json.loads(c["chain_info_json"]), c.get("previous_signature"), v)))
          for c in vectors()["cases"]]
    assert js == py


def test_vendored_noble_is_what_the_npm_tarballs_give():
    d = os.environ.get("NENRIN_NOBLE_TARBALLS")
    need("the two npm tarballs (NENRIN_NOBLE_TARBALLS)", bool(d))
    r = subprocess.run([sys.executable, "-I", os.path.join(SDK, "vendor", "noble", "vendor_noble.py"), "--check", d],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_cli_on_the_octa_sample_day():
    c = vectors()["cases"][0]
    with tempfile.TemporaryDirectory() as t:
        rec, info = os.path.join(t, "journal.jsonl"), os.path.join(t, "info.json")
        with open(rec, "w", encoding="utf-8") as f:
            f.write(json.dumps({"class": "EPOCH_START", "beacon": c["beacon"]}) + "\n" + json.dumps({"class": "END"}) + "\n")
        with open(info, "w", encoding="utf-8") as f:
            json.dump(json.loads(c["chain_info_json"]), f)
        r = subprocess.run([sys.executable, "-m", "nenrin_verify.cli", "drand-beacon", rec, "--chain-info", info,
                            "--previous-signature", previous()], capture_output=True, text=True)
        rep = json.loads(r.stdout)
        if D.py_ecc_verify() is None:
            assert r.returncode == 3 and rep["ok"] is False and rep["signature_checked"] is False
        else:
            assert r.returncode == 0 and rep["ok"] is True and rep["signature_valid"] is True
        assert rep["chain_hash"]["matches"] and rep["round_time"]["matches"] and rep["randomness_is_sha256_of_signature"]
        bad = os.path.join(t, "bad.jsonl")
        with open(bad, "w", encoding="utf-8") as f:
            f.write("not json\n")
        r = subprocess.run([sys.executable, "-m", "nenrin_verify.cli", "drand-beacon", bad, "--chain-info", info,
                            "--previous-signature", previous()], capture_output=True, text=True)
        # not JSON at all: the file could not be read, and nothing was checked (exit 4, not a verdict)
        assert r.returncode == 4 and r.stdout == "" and "Nothing was checked." in r.stderr
        with open(bad, "w", encoding="utf-8") as f:
            f.write(json.dumps({"class": "END"}) + "\n")
        r = subprocess.run([sys.executable, "-m", "nenrin_verify.cli", "drand-beacon", bad, "--chain-info", info,
                            "--previous-signature", previous()], capture_output=True, text=True)
        assert r.returncode == 1 and json.loads(r.stdout)["problems"][0] == "record_has_no_beacon"
