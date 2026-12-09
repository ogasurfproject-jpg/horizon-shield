"""This project's reader of TR-POL-003: does the policy bundle a TRACE record cites hash to the digest it declares?

    python3 hs_trace_policy.py <record.json> [--policy-dir DIR] [--expected-policy-hash sha256:...]
        prints pass, fail, skip or unverified and why; exit 0 for pass or skip, 1 otherwise

Written from TRACE v0.2 (agentrust-io/trace-spec, spec/trace-v0.2.md at commit e349f18f, CC BY 4.0), section 3.3 step 5
and section 4.3 (the policy claim), from the claim schema's policy block (schema/trace-claim.json at the same commit:
bundle_hash is sha256: and 64 or sha384: and 96 lowercase hex digits, policy_uri is a string of format uri), and from the
README of TRACE's policy-resolution vectors (conformance/tests/vectors/policy-resolution/README.md at the same commit),
with the Python standard library only. It shares no code with trace-tests.

What it answers, in order, for one record:

1. No policy object, or no policy_uri in it: skip, unless a verifier's expected hash in the same algorithm as bundle_hash
   differs from it (then fail, as in step 3). Nothing is cited, so nothing is resolved.
2. A defect the record carries on its face, found with no resolver at all (the README's "malformed references are found
   offline"): a bundle_hash that is not sha256:<64 hex> or sha384:<96 hex>, or a policy_uri that is not an absolute URI
   in the sense of RFC 3986 section 4.3: a scheme, then ":", then only characters RFC 3986 allows (unreserved, reserved,
   and "%" followed by two hex digits). A relative reference and a raw space are both fail.
3. The verifier's expected policy hash, when one is given (verifier context, never read from the record; section 3.3
   step 5): in the same algorithm as bundle_hash it is compared with bundle_hash before any resolver, and a difference is
   fail. In another algorithm it is compared over the resolved bytes in step 5.
4. With no resolver: skip (the comparison was not attempted; nothing about the record is wrong). With one: the bundle at
   policy_uri is read. A URI the resolver has no route for, or a route to a file that is not there, is unverified (the
   README's tier 0: the comparison did not happen).
5. The resolved bytes are hashed with bundle_hash's algorithm and compared with it: a difference is fail. Then, if an
   expected hash in the other algorithm was given, the same bytes are hashed with its algorithm and compared: fail on a
   difference. Otherwise pass.

dir_resolver(root) reads root/resolutions.json, the manifest of cited URI to relative path, and checks its form when it
loads (an object, string to string, relative paths with no "..", no absolute path, no backslash); whether a mapped file
is there is found only when it is read, as the README says.
"""
import hashlib
import json
import os
import re
import sys

ALGS = {"sha256": 64, "sha384": 96}
DIGEST = re.compile(r"^(sha256):([0-9a-f]{64})$|^(sha384):([0-9a-f]{96})$")
SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.\-]*:")
URI_CHARS = re.compile(r"^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$")


class Unresolvable(Exception):
    """The bundle could not be read: no route for the URI, or no file at the route."""


def parse_digest(v):
    """(algorithm, hex) for a well formed digest, else None."""
    m = DIGEST.match(v) if isinstance(v, str) else None
    if not m:
        return None
    return (m.group(1), m.group(2)) if m.group(1) else (m.group(3), m.group(4))


def uri_defect(u):
    """Why a policy_uri is not an absolute URI, or None when it is one."""
    if not isinstance(u, str) or not u:
        return "policy_uri is not a non-empty string"
    if not URI_CHARS.match(u):
        bad = next((c for c in u if not re.match(r"[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]", c)), None)
        return "policy_uri carries a character a URI cannot hold (%r)" % bad if bad else "policy_uri has a % not followed by two hex digits"
    if not SCHEME.match(u):
        return "policy_uri is a relative reference, not an absolute URI: it has no scheme"
    return None


def tr_pol_003(record, resolve=None, expected_policy_hash=None):
    """(status, why) with status one of "pass", "fail", "skip" and "unverified"."""
    pol = record.get("policy") if isinstance(record, dict) else None
    exp = None
    if expected_policy_hash is not None:
        exp = parse_digest(expected_policy_hash)
        if exp is None:
            raise ValueError("the expected policy hash is not sha256:<64 hex> or sha384:<96 hex>")
    if not isinstance(pol, dict) or "policy_uri" not in pol:
        declared = parse_digest(pol.get("bundle_hash")) if isinstance(pol, dict) else None
        if exp and declared and exp[0] == declared[0] and exp[1] != declared[1]:
            return "fail", "bundle_hash is not the policy the verifier expects"
        return "skip", "no policy_uri is declared, so there is nothing to resolve"
    declared = parse_digest(pol.get("bundle_hash"))
    if declared is None:
        return "fail", "bundle_hash is not sha256:<64 lowercase hex> or sha384:<96 lowercase hex>"
    why = uri_defect(pol["policy_uri"])
    if why:
        return "fail", why
    if exp and exp[0] == declared[0] and exp[1] != declared[1]:
        return "fail", "bundle_hash is not the policy the verifier expects"
    if resolve is None:
        return "skip", "no resolver was given, so the bundle was not read"
    try:
        data = resolve(pol["policy_uri"])
    except Unresolvable as e:
        return "unverified", "the bundle could not be read, so nothing was compared: %s" % e
    if hashlib.new(declared[0], data).hexdigest() != declared[1]:
        return "fail", "the bundle at policy_uri does not hash to bundle_hash"
    if exp and exp[0] != declared[0] and hashlib.new(exp[0], data).hexdigest() != exp[1]:
        return "fail", "the bundle at policy_uri is not the policy the verifier expects"
    return "pass", "the bundle at policy_uri hashes to bundle_hash" + (" and is the policy the verifier expects" if exp else "")


def load_manifest(text):
    """The manifest's mapping, checked for form only: an object of string to string, each a relative path without ".."."""
    m = json.loads(text)
    if not isinstance(m, dict):
        raise ValueError("resolutions.json is not an object")
    for k, v in m.items():
        if not isinstance(k, str) or not isinstance(v, str) or not v:
            raise ValueError("resolutions.json maps something other than a string to a string")
        parts = v.split("/")
        if v.startswith("/") or "\\" in v or ".." in parts or re.match(r"^[A-Za-z]:", v):
            raise ValueError("resolutions.json maps %r to a path that is not relative inside its folder" % k)
    return m


def dir_resolver(root):
    """A resolver over a policy directory: root/resolutions.json and the files it maps to."""
    with open(os.path.join(root, "resolutions.json"), encoding="utf-8") as f:
        m = load_manifest(f.read())

    def resolve(uri):
        if uri not in m:
            raise Unresolvable("no route for %s" % uri)
        p = os.path.join(root, *m[uri].split("/"))
        try:
            with open(p, "rb") as f:
                return f.read()
        except OSError:
            raise Unresolvable("%s maps to %s, which is not there" % (uri, m[uri]))
    return resolve


def main(argv):
    args, pdir, exp = list(argv), None, None
    if "--policy-dir" in args:
        i = args.index("--policy-dir")
        pdir = args[i + 1]
        del args[i:i + 2]
    if "--expected-policy-hash" in args:
        i = args.index("--expected-policy-hash")
        exp = args[i + 1]
        del args[i:i + 2]
    if len(args) != 1:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    with open(args[0], encoding="utf-8") as f:
        rec = json.load(f)
    rec = rec.get("record", rec) if isinstance(rec, dict) else rec
    st, why = tr_pol_003(rec, dir_resolver(pdir) if pdir else None, exp)
    print("%s: %s" % (st, why))
    return 0 if st in ("pass", "skip") else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
