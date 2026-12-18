#!/usr/bin/env python3
"""The two-domain case of the Section 4.4 example: can a verifier who holds the records of two domains tie a continued
dialog to the screening dialog it continues?

    python3 two-domain/check_two_domain.py              read the three continued dialogs and compare with expected.json
    python3 two-domain/check_two_domain.py --selftest

Python 3.8 or later, standard library only, no network. Canonical bytes, digests and Ed25519 are those of check.py.
See the section "Two domains" in README.md.

A reading is tied, fail or cannot be determined, with the reasons that led to it. It never turns "cannot be
determined" into tied.
"""
import argparse
import copy
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from check import digest, ed25519_public, ed25519_verify, b64d, read_json, signed_bytes, signed_by  # noqa: E402

CBD = "cannot be determined"


def load_served(base):
    """{origin: base64 public key} from what each domain serves at its own origin (here, files in served/)."""
    keys = {}
    d = os.path.join(base, "served")
    for name in sorted(os.listdir(d)):
        if name.endswith(".json"):
            doc = read_json(os.path.join(d, name))
            keys[doc["origin"]] = doc["public_key_ed25519_b64"]
    return keys


def load_dialogs(base):
    """{relative path: record} for every dialog record the verifier holds, from both domains."""
    d = os.path.join(base, "dialogs")
    return {"dialogs/" + n: read_json(os.path.join(d, n)) for n in sorted(os.listdir(d)) if n.endswith(".json")}


def read_continued(cont, dialogs, served):
    """One continued dialog, read against the dialog records in hand and the keys the origins serve.
    Returns {verdict, why, dialogs}: dialogs lists the records in hand that the continued dialog's reference matches."""
    def out(verdict, why, found=()):
        return {"verdict": verdict, "why": list(why), "dialogs": sorted(found)}

    try:
        origin = cont.get("origin")
        if origin not in served:
            return out(CBD, ["continued_origin_key_not_in_hand"])
        if not signed_by(cont, origin, served):
            return out("fail", ["continued_unverified"])
        ref = cont.get("continues")
        if not isinstance(ref, dict):
            return out("fail", ["continued_malformed"])

        if set(ref) == {"local_id"}:
            # A local id is unique only inside the domain that made it. However many records in hand carry it, the
            # reference does not say which origin it was born at.
            found = [p for p, d in dialogs.items() if d.get("local_id") == ref["local_id"]]
            return out(CBD, ["named_by_local_id_only", "not_bound_to_an_origin"], found)

        if set(ref) != {"origin", "dialog_sha256"}:
            return out("fail", ["continued_malformed"])
        why = ["named_by_origin_and_sha256"]
        found = [p for p, d in dialogs.items() if digest(d) == ref["dialog_sha256"]]
        if not found:
            return out(CBD, why + ["dialog_not_in_hand"])
        d = dialogs[found[0]]
        if d.get("origin") != ref["origin"]:
            return out("fail", why + ["origin_not_in_signed_bytes"], found)
        if ref["origin"] not in served:
            return out(CBD, why + ["origin_key_not_in_hand"], found)
        if not signed_by(d, ref["origin"], served):
            return out("fail", why + ["not_signed_by_that_origin"], found)
        return out("tied", why + ["signed_by_that_origin"], found)
    except (KeyError, TypeError, ValueError, AttributeError):
        return out("fail", ["malformed"])


def check_manifest(base):
    bad = []
    with open(os.path.join(base, "MANIFEST.sha256"), encoding="ascii") as f:
        for line in f:
            if not line.strip():
                continue
            want, name = line.split(None, 1)
            name = name.strip()
            with open(os.path.join(base, name), "rb") as g:
                got = hashlib.sha256(g.read()).hexdigest()
            if got != want:
                bad.append("%s: sha256 %s, MANIFEST says %s" % (name, got, want))
    return bad


def run_all(base):
    bad = check_manifest(base)
    for b in bad:
        print("MANIFEST: " + b)
    served, dialogs = load_served(base), load_dialogs(base)
    expected = read_json(os.path.join(base, "expected.json"))["cases"]
    print("agentproto 4.4 example, two domains: %d continued dialogs (screening-a.example and screening-b.example each sign with a key they serve)" % len(expected))
    ok = 0
    for case in expected:
        got = read_continued(read_json(os.path.join(base, case["continued"])), dialogs, served)
        same = got == {"verdict": case["verdict"], "why": case["why"], "dialogs": case["dialogs"]}
        ok += same
        print("  %-34s %-21s %-52s %s" % (case["continued"], got["verdict"], ", ".join(got["why"]), "as expected" if same else "NOT AS EXPECTED: " + json.dumps(case)))
        print("  %-34s matches %s" % ("", ", ".join(got["dialogs"]) or "no dialog in hand"))
    print("%d of %d as expected%s" % (ok, len(expected), "" if not bad else "; the MANIFEST does not match"))
    return 0 if ok == len(expected) and not bad else 1


def selftest():
    import base64
    from check import ed25519_sign, load_dir, read_case
    n, bad = 0, []

    def t(name, cond):
        nonlocal n
        n += 1
        if not cond:
            bad.append(name)

    served, dialogs = load_served(HERE), load_dialogs(HERE)
    hosts = {o: o.split("://", 1)[1] for o in served}
    seeds = {o: hashlib.sha256(("agentproto-4.4 example key: " + h).encode("ascii")).digest() for o, h in hosts.items()}
    t("each served key is the key of its published seed", all(base64.b64encode(ed25519_public(seeds[o])).decode() == served[o] for o in served))
    t("two origins serve keys", sorted(served) == ["https://screening-a.example", "https://screening-b.example"])
    A, B = "https://screening-a.example", "https://screening-b.example"

    def resign(rec, origin, signer=None):
        rec = {k: v for k, v in rec.items() if k != "signatures"}
        rec["signatures"] = [{"signer": signer or origin, "alg": "ed25519", "sig": base64.b64encode(ed25519_sign(seeds[origin], signed_bytes(rec))).decode()}]
        return rec

    def cont(name):
        return read_json(os.path.join(HERE, "continued", name))

    for case in read_json(os.path.join(HERE, "expected.json"))["cases"]:
        got = read_continued(read_json(os.path.join(HERE, case["continued"])), dialogs, served)
        t("expected: " + case["continued"], got == {"verdict": case["verdict"], "why": case["why"], "dialogs": case["dialogs"]})

    t("both screening dialogs use the same local id", dialogs["dialogs/A-screening.json"]["local_id"] == dialogs["dialogs/B-screening.json"]["local_id"])

    only_a = {k: v for k, v in dialogs.items() if k != "dialogs/B-screening.json"}
    r = read_continued(cont("by-local-id.json"), only_a, served)
    t("a local id with one match in hand is still not tied", r["verdict"] == CBD and r["dialogs"] == ["dialogs/A-screening.json"])

    r = read_continued(cont("by-local-id.json"), {}, served)
    t("a local id with no match in hand", r["verdict"] == CBD and r["dialogs"] == [])

    no_a = {k: v for k, v in dialogs.items() if k != "dialogs/A-screening.json"}
    t("the named dialog not in hand", read_continued(cont("by-origin.json"), no_a, served)["why"] == ["named_by_origin_and_sha256", "dialog_not_in_hand"])

    only_a_key = {A: served[A]}
    r = read_continued(cont("origin-not-its-key.json"), dialogs, only_a_key)
    t("origin B's key not in hand: cannot be determined, not fail", r["verdict"] == CBD and r["why"] == ["named_by_origin_and_sha256", "origin_key_not_in_hand"])

    forged = dialogs["dialogs/claims-B-signed-by-A.json"]
    pub_a, sig = b64d(served[A]), b64d(forged["signatures"][0]["sig"])
    t("the record that claims origin B verifies under A's key", ed25519_verify(pub_a, signed_bytes(forged), sig))
    t("and not under B's key", not ed25519_verify(b64d(served[B]), signed_bytes(forged), sig))

    e = copy.deepcopy(cont("by-origin.json"))
    e["candidates"] = ["C-23"]
    t("a continued dialog edited after signing", read_continued(e, dialogs, served)["why"] == ["continued_unverified"])

    e = copy.deepcopy(cont("by-origin.json"))
    e["continues"]["origin"] = B
    r = read_continued(resign(e, A), dialogs, served)
    t("an origin the named dialog's signed bytes do not state", r["verdict"] == "fail" and r["why"] == ["named_by_origin_and_sha256", "origin_not_in_signed_bytes"])

    e = resign(cont("by-origin.json"), B, signer=A)
    t("a continued dialog stating origin A, signed with B's key", read_continued(e, dialogs, served)["why"] == ["continued_unverified"])

    e = copy.deepcopy(cont("by-origin.json"))
    e["origin"] = "https://screening-c.example"
    t("a continued dialog from an origin whose key is not in hand", read_continued(e, dialogs, served)["why"] == ["continued_origin_key_not_in_hand"])

    e = copy.deepcopy(cont("by-origin.json"))
    e["continues"] = {"origin": A, "dialog_sha256": e["continues"]["dialog_sha256"], "local_id": "dlg-7"}
    t("a reference with other fields", read_continued(resign(e, A), dialogs, served)["why"] == ["continued_malformed"])

    keys, grants = load_dir(os.path.dirname(HERE))
    base = os.path.dirname(HERE)
    four = read_json(os.path.join(base, "expected.json"))["cases"]
    t("the four cases of the first part read as before", all(
        read_case(grants, read_json(os.path.join(base, c["decision"])), read_json(os.path.join(base, c["execution"])), keys)
        == {"verdict": c["verdict"], "why": c["why"]} for c in four))

    print("selftest (two domains): %d of %d pass%s" % (n - len(bad), n, "" if not bad else "; failed: " + "; ".join(bad)))
    return 0 if not bad else 1


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest()
    return run_all(HERE)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
