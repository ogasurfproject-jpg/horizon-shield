"""Offline checks of this project's TR-POL-003 reader: python3 -I tools/trace_anchor/hs_trace_policy_test.py

No network. TRACE's 13 policy-resolution vectors (the copy the board pins in
tools/tsunagi/expected/trace-policy-resolution-v1/) give the statuses TRACE expects, resolved from that copy's manifest;
then each rule is checked on inputs changed one way at a time: the digest, its algorithm and form, the URI's scheme and
characters, the resolver's two ways to fail, the expected policy hash in the same and in the other algorithm, and the
manifest's form.
"""
import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FAILS = []
COUNT = [0]


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


p = _load("hs_trace_policy", os.path.join(HERE, "hs_trace_policy.py"))
tc = _load("tsunagi_trace_corpus", os.path.join(HERE, "..", "tsunagi", "trace_corpus.py"))


def check(what, cond):
    COUNT[0] += 1
    print(("ok  " if cond else "NG  ") + what)
    if not cond:
        FAILS.append(what)


def raises(f, *a):
    try:
        f(*a)
        return False
    except (ValueError, p.Unresolvable):
        return True


def with_policy(rec, **kw):
    r = json.loads(json.dumps(rec))
    for k, v in kw.items():
        if v is None:
            r["policy"].pop(k, None)
        else:
            r["policy"][k] = v
    return r


def main():
    cases, batch = tc.load("trace-policy-resolution-v1")
    files = {k: base64.b64decode(v) for k, v in batch["policy_dir"].items()}
    tmp = tempfile.mkdtemp(prefix="hs_trace_policy_test_")
    for rel, data in files.items():
        q = os.path.join(tmp, *rel.split("/"))
        os.makedirs(os.path.dirname(q), exist_ok=True)
        open(q, "wb").write(data)
    res = p.dir_resolver(tmp)
    vec = {v["id"]: v for v in batch["vectors"]}
    got = {k: p.tr_pol_003(v["record"], res, v["expected_policy_hash"]) for k, v in vec.items()}
    check("TRACE's 13 policy-resolution vectors: every status as TRACE expects (3 pass, 7 fail, 1 skip, 2 unverified)",
          all(got[k][0] == w for k, w in cases.items()) and len(cases) == 13)
    check("every answer is (status, why) with a status of the four and a reason",
          all(s in ("pass", "fail", "skip", "unverified") and isinstance(w, str) and w for s, w in got.values()))
    check("no reason quotes the bundle's bytes", all(files["policies/policy-bundle-base.json"].decode()[:40] not in w for _, w in got.values()))

    base = vec["resolved-and-matches"]["record"]
    b384 = vec["resolved-and-matches-sha384"]["record"]
    bh = base["policy"]["bundle_hash"]
    base_bytes = files["policies/policy-bundle-base.json"]
    check("the declared digests are the digests of the pinned bundle bytes (02 in sha256, 06 in sha384)",
          bh == "sha256:" + hashlib.sha256(base_bytes).hexdigest()
          and b384["policy"]["bundle_hash"] == "sha384:" + hashlib.sha384(base_bytes).hexdigest())

    def st(rec, resolve=res, exp=None):
        return p.tr_pol_003(rec, resolve, exp)[0]
    flip = lambda h: h[:-1] + ("0" if h[-1] != "0" else "1")  # noqa: E731
    check("the digest changed in its last hex digit: fail, in sha256 and in sha384",
          st(with_policy(base, bundle_hash=flip(bh))) == "fail" and st(with_policy(b384, bundle_hash=flip(b384["policy"]["bundle_hash"]))) == "fail")
    check("a digest out of form is fail, found before any resolver: capitals, sha512, a short hex, no prefix, not a string",
          all(st(with_policy(base, bundle_hash=v), None) == "fail" for v in
              (bh.upper().replace("SHA256", "sha256"), "sha512:" + "0" * 128, bh[:-2], bh.split(":")[1], 7)))
    uri = base["policy"]["policy_uri"]
    check("a policy_uri out of form is fail with no resolver at all: a space, a tab, a non-ASCII letter, a % without two hex "
          "digits, a quote, no scheme, a scheme-relative //host, the empty string, not a string",
          all(st(with_policy(base, policy_uri=v), None) == "fail" for v in
              (uri.replace("-base", " base"), uri + "\t", uri.replace("bundles", "bündles"), uri + "%2", uri + '"',
               "bundles/policy-bundle-base.json", "//policy.example.org/bundles/policy-bundle-base.json", "", 1)))
    check("well formed absolute URIs pass the form rule: percent-encoding, a query, another scheme",
          all(p.uri_defect(v) is None for v in (uri.replace("-base", "%20base"), uri + "?v=1#x", "urn:example:policy", "file:///p.json")))
    check("a URI the manifest has no route for, and a route to a file that is not there: unverified, each saying which",
          st(with_policy(base, policy_uri="https://policy.example.org/bundles/none.json")) == "unverified"
          and "no route" in p.tr_pol_003(vec["referent-unreachable-no-route"]["record"], res)[1]
          and "not there" in p.tr_pol_003(vec["referent-unreachable-route-fails"]["record"], res)[1])
    check("with no resolver nothing is read: a well formed record is skip, not unverified (05, 11 and 02)",
          all(st(vec[k]["record"], None) == "skip" for k in ("referent-unreachable-no-route", "referent-unreachable-route-fails", "resolved-and-matches")))
    check("a resolver handing other bytes: fail; one handing the right bytes for any URI: pass only where the digest agrees",
          st(base, lambda u: files["policies/policy-bundle-other.json"]) == "fail"
          and st(vec["digest-bound-to-other-referent"]["record"], lambda u: base_bytes) == "pass")
    check("no policy object, or no policy_uri: skip, with or without a resolver",
          st({"iat": 1}) == "skip" and st(with_policy(base, policy_uri=None)) == "skip" and st(with_policy(base, policy_uri=None), None) == "skip")
    other_hash = vec["expected-policy-differs"]["record"]["policy"]["bundle_hash"]
    exp_base = vec["expected-policy-differs"]["expected_policy_hash"]
    check("the expected hash in bundle_hash's algorithm is compared before any resolver: 13 fails with no resolver, 12 skips",
          st(vec["expected-policy-differs"]["record"], None, exp_base) == "fail"
          and st(vec["expected-policy-matches"]["record"], None, exp_base) == "skip")
    check("13 is consistent in itself: without the expectation it passes",
          st(vec["expected-policy-differs"]["record"]) == "pass" and other_hash != exp_base)
    e384 = "sha384:" + hashlib.sha384(base_bytes).hexdigest()
    check("an expected hash in the other algorithm is compared over the resolved bytes: the base bundle passes, another fails, "
          "and with no resolver it is not compared",
          st(base, res, e384) == "pass" and st(vec["expected-policy-differs"]["record"], res, e384) == "fail"
          and st(vec["expected-policy-differs"]["record"], None, e384) == "skip")
    check("with no policy_uri, an expected hash that differs in the same algorithm is fail, one that agrees is skip",
          st(with_policy(base, policy_uri=None), None, other_hash) == "fail" and st(with_policy(base, policy_uri=None), None, bh) == "skip")
    check("vectors run without an expectation keep their status when given their own declared digest as the expectation",
          all(st(v["record"], res, v["record"]["policy"]["bundle_hash"]) == cases[k]
              for k, v in vec.items() if not v["expected_policy_hash"] and p.parse_digest(v["record"].get("policy", {}).get("bundle_hash"))))
    check("an expected hash out of form is refused as an input error, not answered",
          raises(p.tr_pol_003, base, res, "sha256:XYZ") and raises(p.tr_pol_003, base, res, "md5:" + "0" * 32))

    def manifest_refused(text):
        return raises(p.load_manifest, text)
    check("the manifest is checked for form when it loads: an object of string to string, relative, no .., no absolute path",
          all(manifest_refused(t) for t in ("[]", '{"a": 1}', '{"a": ""}', '{"a": "../x"}', '{"a": "p/../../x"}', '{"a": "/etc/x"}',
                                             '{"a": "p\\\\x"}', '{"a": "C:x"}'))
          and p.load_manifest('{"a": "policies/missing.json"}') == {"a": "policies/missing.json"})
    out = io.StringIO()
    recf = os.path.join(tmp, "rec.json")
    json.dump({"record": base}, open(recf, "w"))
    with contextlib.redirect_stdout(out):
        rc1 = p.main([recf, "--policy-dir", tmp])
        rc2 = p.main([recf, "--policy-dir", tmp, "--expected-policy-hash", other_hash])
        rc3 = p.main([recf])
    check("the command line: pass exits 0, fail exits 1, skip without a policy directory exits 0",
          (rc1, rc2, rc3) == (0, 1, 0) and out.getvalue().splitlines()[0].startswith("pass:"))
    print("%d checks, %d failed" % (COUNT[0], len(FAILS)))
    print("HS_TRACE_POLICY_SELFTEST ok" if not FAILS else "HS_TRACE_POLICY_SELFTEST NG")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
