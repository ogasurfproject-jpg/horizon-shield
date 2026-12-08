#!/usr/bin/env python3
"""The worked example of section 8.4.1 as the specification states it at a later commit, measured with this corpus's
readings, and recorded in MANIFEST.json without regenerating any vector (the way observe_pinned.py adds a column).

    python3 spec_text_since.py SPEC.md --commit SHA [--date YYYY-MM-DD] [--write]

SPEC.md is a2aproject/A2A docs/specification.md at the commit read. The section's first JSON block is the card as
served, the second the canonical form the section prints. The script gives the bytes and SHA-256 of the printed form
and of three readings of the served card: rule-1-as-written, with the REQUIRED fields and optional-keyword fields that
spec_provenance.required_set names (it refuses a default-valued field whose status it is not given, rather than guess);
served-as-is; and prune-empty. RFC 8785 is applied with the standard library, which is exact for an input of ASCII
keys, strings, booleans, arrays and objects; the script refuses any other input, and when the rfc8785 package is
installed it is used as a second oracle. With --write the result goes to MANIFEST.json under
spec_provenance.text_since. vectors.py rebuilds MANIFEST.json from scratch, so run this again after it.
"""
import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST = os.path.join(HERE, "vectors", "a2a-card-sign-v01", "MANIFEST.json")

# The fields of the worked example whose status matters when they hold a default value, as spec_provenance.required_set
# states them (a2a.proto field_behavior and the optional keyword). Message-typed fields are followed into their type.
REQUIRED = {"AgentCard": {"name", "description", "supportedInterfaces", "version", "capabilities", "defaultInputModes",
                          "defaultOutputModes", "skills"},
            "AgentSkill": {"id", "name", "description", "tags"},
            "AgentInterface": {"url", "protocolBinding"},
            "AgentCapabilities": set()}
OPTIONAL_KEYWORD = {"AgentCapabilities": {"streaming", "pushNotifications"}}
NOT_REQUIRED = {"AgentCapabilities": {"extensions"}, "AgentInterface": {"protocolVersion"}}
MESSAGE = {("AgentCard", "capabilities"): "AgentCapabilities", ("AgentCard", "supportedInterfaces"): "AgentInterface",
           ("AgentCard", "skills"): "AgentSkill"}


def jcs(v):
    def ok(x):
        if isinstance(x, bool) or isinstance(x, str):
            return True
        if isinstance(x, list):
            return all(ok(y) for y in x)
        if isinstance(x, dict):
            return all(isinstance(k, str) and k.isascii() and ok(y) for k, y in x.items())
        return False
    if not ok(v):
        raise ValueError("only ASCII keys, strings, booleans, arrays and objects are canonicalized here")
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def is_default(v):
    return v in ("", False, [], {}) and not (isinstance(v, bool) and v is True)


def rule1(obj, msg):
    out = {}
    for k, v in obj.items():
        child = MESSAGE.get((msg, k))
        if child and isinstance(v, dict):
            v = rule1(v, child)
        elif child and isinstance(v, list):
            v = [rule1(x, child) if isinstance(x, dict) else x for x in v]
        if k in REQUIRED.get(msg, set()) or k in OPTIONAL_KEYWORD.get(msg, set()):
            out[k] = v
        elif is_default(v):
            if k not in NOT_REQUIRED.get(msg, set()):
                raise ValueError("%s.%s holds a default value and its status is not given here" % (msg, k))
        else:
            out[k] = v
    return out


def prune_empty(v, drop_false=False):
    """This corpus's prune-empty: empty strings, arrays and objects removed recursively, false kept. With drop_false,
    false is removed too: the 370-byte form on the new example, which a2aproject/A2A#2122 first listed for a2a-python
    1.2.1 and a2a-js 1.3.0 and withdrew once both SDKs were run on it (each gives the printed form)."""
    gone = ("", [], {}) + ((False,) if drop_false else ())
    if isinstance(v, dict):
        r = {k: prune_empty(x, drop_false) for k, x in v.items()}
        return {k: x for k, x in r.items() if not any(x is g or (type(x) is type(g) and x == g) for g in gone)}
    if isinstance(v, list):
        return [prune_empty(x, drop_false) for x in v]
    return v


def measure(spec_text):
    sec = spec_text[spec_text.index("#### 8.4.1."):spec_text.index("#### 8.4.2.")]
    blocks = re.findall(r"```json\n(.*?)```", sec, re.S)
    if len(blocks) != 2:
        raise ValueError("expected two JSON blocks in section 8.4.1, found %d" % len(blocks))
    served, printed = json.loads(blocks[0]), blocks[1].strip().encode("utf-8")
    forms = {"printed": printed, "rule-1-as-written": jcs(rule1(served, "AgentCard")),
             "served-as-is": jcs(served), "prune-empty": jcs(prune_empty(served)),
             "prune-empty, false removed too": jcs(prune_empty(served, drop_false=True))}
    try:
        import rfc8785
        for name, obj in (("served-as-is", served), ("prune-empty", prune_empty(served)),
                          ("prune-empty, false removed too", prune_empty(served, drop_false=True)),
                          ("rule-1-as-written", rule1(served, "AgentCard"))):
            if rfc8785.dumps(obj) != forms[name]:
                raise ValueError("rfc8785 disagrees on " + name)
        oracle = "standard library and rfc8785 agree"
    except ImportError:
        oracle = "standard library"
    return {k: {"bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()} for k, b in forms.items()}, oracle


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("spec")
    ap.add_argument("--commit", required=True, help="the a2aproject/A2A commit the file was read at")
    ap.add_argument("--date", default="", help="the day it was read, YYYY-MM-DD")
    ap.add_argument("--write", action="store_true", help="record the result in MANIFEST.json")
    a = ap.parse_args(argv)
    raw = open(a.spec, "rb").read()
    blob = hashlib.sha1(b"blob %d\0" % len(raw) + raw).hexdigest()
    forms, oracle = measure(raw.decode("utf-8"))
    for k, v in forms.items():
        print("%-31s %4d bytes  %s" % (k, v["bytes"], v["sha256"]))
    same = forms["rule-1-as-written"] == forms["printed"]
    print("rule-1-as-written gives the printed form: %s (%s)" % ("yes" if same else "no", oracle))
    if not a.write:
        return 0
    m = json.load(open(MANIFEST, encoding="utf-8"))
    m["spec_provenance"]["text_since"] = {
        "change": "a2aproject/A2A#2319 (closing #2318) replaced the section's worked example on 2026-10-12. The worked_example "
                  "sentence above describes the example at 173695755607, which the specification no longer contains.",
        "read_at": "a2aproject/A2A %s, docs/specification.md blob %s%s" % (a.commit[:12], blob[:12], (", read " + a.date) if a.date else ""),
        "worked_example_now": "The new example carries every REQUIRED field, so served scope and descriptor scope give the same "
                              "rule-1 bytes on it. Its forms, measured by spec_text_since.py (%s):" % oracle,
        "forms": forms,
        "rule_1_gives_printed_form": same,
        "prune_empty_note": "This corpus's prune-empty keeps false, so on the new example it gives the printed form. "
                            "S0-002 (signed by a2a-sdk 1.2.1) and S0-003 (signed by @a2a-js/sdk 1.3.0) keep an explicitly-set "
                            "capabilities.pushNotifications false in the canonical bytes those SDKs signed, as this reading "
                            "does. A comment in a2aproject/A2A#2122 first listed 370 bytes for those two SDKs on the new "
                            "example, dropping explicitly-set false as well. On 2026-12-08 its author ran both SDKs on the "
                            "example, got the printed form (431 bytes) from each, and withdrew the 370 row, which had come "
                            "from a model of his own; that form is kept here for comparison. This corpus has not run the "
                            "SDKs on the new example itself.",
        "cases": "The cases of this corpus were made against 173695755607 and are unchanged; S2-WE-011 keeps the pre-#2319 "
                 "example. If the s1 and s2 reading tags are regenerated from the text a2aproject/A2A#2122 settles, "
                 "spec_provenance is re-pinned with them.",
    }
    with open(MANIFEST, "w", encoding="utf-8") as f:
        f.write(json.dumps(m, indent=2, ensure_ascii=False) + "\n")
    print("wrote spec_provenance.text_since to " + os.path.relpath(MANIFEST, HERE))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
