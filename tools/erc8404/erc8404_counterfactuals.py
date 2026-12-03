#!/usr/bin/env python3
"""erc8404_counterfactuals.py: every rule of rvr-canonical-json-v0 has a case in the corpus that a reader breaking it fails.

ERC-8404 asks a profile's conformance controls for "at least one counterfactual demonstrating that the evaluator can fail
for the intended semantic reason". This file holds the corpus the board scores against to the same standard. It builds
readers of its own, unrelated to rvr_reader.py: one keeps every rule (Python's json module, with hooks that refuse
numbers, duplicate keys and lone surrogates, and a writer of the ERC's escape table), and each of the others breaks
exactly one rule. The first must reproduce every case, and each of the others must fail exactly the cases named for its
rule, no more and no fewer. A corpus that let a broken reader through, or failed a reader for the wrong reason, stops here.

    python3 -I erc8404_counterfactuals.py      against tools/tsunagi/expected/erc8404-rvr-canonical-json-v0.json
"""
import json
import os
import sys
import unicodedata

BS = chr(92)  # the backslash, spelled so that nothing between this file and Python can turn an escape into a character
NAMED = {0x22: BS + '"', 0x5C: BS + BS, 0x08: BS + "b", 0x09: BS + "t", 0x0A: BS + "n", 0x0C: BS + "f", 0x0D: BS + "r"}


class Refused(ValueError):
    pass


def _spell(ch):
    """The ERC's escape table."""
    o = ord(ch)
    if o in NAMED:
        return NAMED[o]
    if o < 0x20:
        return BS + "u%04x" % o
    return ch


def _spell_upper(ch):
    o = ord(ch)
    return BS + "u%04X" % o if o < 0x20 and o not in NAMED else _spell(ch)


def _spell_solidus(ch):
    return BS + "/" if ch == "/" else _spell(ch)


def _spell_separators(ch):
    return BS + "u%04x" % ord(ch) if ch in (chr(0x2028), chr(0x2029)) else _spell(ch)


def _dedup(a):
    out = []
    for x in a:
        if x not in out:
            out.append(x)
    return out


def reader(numbers=False, duplicates=False, surrogates=False, lenient=False, refuse_u_escapes=False, nfc=False,
           order=None, arrays=None, spell=_spell, separators=(",", ":"), encode_twice=False):
    """A reader of the ERC's rules with at most one of them broken: the keyword that names it."""

    def no_number(*_):
        raise Refused("a JSON number")

    def pairs(ps):
        d = {}
        for k, v in ps:
            if k in d and not duplicates:
                raise Refused("a duplicate key after decoding")
            d[k] = v
        return d

    def check(v):
        if isinstance(v, str):
            if not surrogates and any(0xD800 <= ord(c) <= 0xDFFF for c in v):
                raise Refused("a lone surrogate")
        elif isinstance(v, list):
            for x in v:
                check(x)
        elif isinstance(v, dict):
            for k, x in v.items():
                check(k)
                check(x)

    def text_of(s):
        return '"' + "".join(spell(c) for c in (unicodedata.normalize("NFC", s) if nfc else s)) + '"'

    def write(v):
        if v is None:
            return "null"
        if v is True:
            return "true"
        if v is False:
            return "false"
        if isinstance(v, str):
            return text_of(v)
        if isinstance(v, (int, float)):
            return json.dumps(v)
        if isinstance(v, list):
            return "[" + separators[0].join(write(x) for x in (arrays(v) if arrays else v)) + "]"
        if isinstance(v, dict):
            return "{" + separators[0].join(text_of(k) + separators[1] + write(v[k]) for k in sorted(v, key=order)) + "}"
        raise Refused("a value outside the domain")

    def read(text):
        if refuse_u_escapes and BS + "u" in text:
            raise Refused("an escape this reader does not take")
        if lenient:
            text = text.replace(",}", "}").replace(",]", "]")
        hooks = {"object_pairs_hook": pairs, "parse_constant": no_number}
        if not numbers:
            hooks["parse_int"] = hooks["parse_float"] = no_number
        try:
            v = json.loads(text, **hooks)
        except json.JSONDecodeError:
            raise Refused("invalid JSON") from None
        check(v)
        out = write(v).encode("utf-8", "surrogatepass")
        return out.decode("latin-1").encode("utf-8") if encode_twice else out

    return read


def controls(cases):
    """(what the reader does, the rule it breaks, the reader, the cases it must fail)."""
    raw = {k: bytes.fromhex(v["canonical_hex"]) for k, v in cases.items() if "canonical_hex" in v}
    return [
        ("keeps every rule", "none", reader(), []),
        ("takes JSON numbers", "JSON numbers are forbidden", reader(numbers=True),
         ["reject-number-in-array", "reject-number-member"]),
        ("keeps the last of two equal keys", "rule 1, duplicate keys after decoding", reader(duplicates=True),
         ["reject-duplicate-key", "reject-duplicate-key-after-decoding"]),
        ("passes lone surrogates through", "rule 2, lone surrogates", reader(surrogates=True),
         ["reject-high-surrogate-then-letter", "reject-lone-high-surrogate", "reject-lone-low-surrogate"]),
        ("normalises strings to NFC", "rule 3, no normalization", reader(nfc=True), ["string-decomposed-e-acute"]),
        ("sorts arrays", "rule 6, array order", reader(arrays=lambda a: sorted(a, key=lambda x: json.dumps(x, sort_keys=True))),
         ["array-order-aba", "literals-null-true-false"]),
        ("drops repeated array elements", "rule 6, duplicates kept", reader(arrays=_dedup), ["array-order-aab", "array-order-aba"]),
        ("orders keys by UTF-16 code units", "rule 7, scalar value order", reader(order=lambda k: k.encode("utf-16-be")),
         ["order-scalar-not-utf16"]),
        ("writes a space after commas and colons", "rule 8, no whitespace", reader(separators=(", ", ": ")),
         sorted(k for k, b in raw.items() if b"," in b or b":" in b)),
        ("encodes the UTF-8 twice", "rule 9, UTF-8 exactly once", reader(encode_twice=True),
         sorted(k for k, b in raw.items() if any(x >= 0x80 for x in b))),
        ("escapes the solidus", "the solidus is literal", reader(spell=_spell_solidus),
         ["escape-1-key", "escape-1-value", "identity-evidenceSetDigest", "identity-evidenceSetDigest-loose"]),
        ("escapes U+2028 and U+2029", "the line and paragraph separators are literal", reader(spell=_spell_separators),
         ["escape-3-key", "escape-3-value", "table-u2028-u2029-escaped", "table-u2028-u2029-literal"]),
        ("writes the hex of a control escape in upper case", "two lowercase hexadecimal digits", reader(spell=_spell_upper),
         ["escape-5-key", "escape-5-value"]),
        ("refuses the six-character escapes in its input", "strict parsing decodes escapes (RFC 8259 section 7)",
         reader(refuse_u_escapes=True),
         sorted(["escape-%d-%s" % (i, w) for i in range(2, 7) for w in ("key", "value")]
                + ["order-scalar-not-utf16", "table-u2028-u2029-escaped"])),
        ("takes a trailing comma", "strict parsing rejects invalid JSON syntax", reader(lenient=True), ["reject-trailing-comma"]),
    ]


def answers(read, batch):
    out = {}
    for c in batch:
        try:
            out[c["name"]] = {"canonical_hex": read(c["input"]).hex()}
        except Refused as e:
            out[c["name"]] = {"rejected": True, "why": str(e)}
    return out


def failing(cases, ans):
    bad = []
    for k, want in cases.items():
        a = ans.get(k) or {}
        ok = a.get("rejected") is True if "rejected" in want else a.get("canonical_hex") == want["canonical_hex"]
        if not ok:
            bad.append(k)
    return sorted(bad)


def run(t, cases, batch, score=None):
    """t(name, ok) once per reader. With score (the board's score_canonical), the answers are scored as the board scores
    them; without it, they are compared here."""
    for what, rule, read, want in controls(cases):
        ans = answers(read, batch)
        if score is None:
            got = failing(cases, ans)
        else:
            got = sorted(k for k, v in score(cases, ans, len(cases))["per_vector"].items() if not v["ok"])
        if not want:
            t("counterfactuals: a reader that %s reproduces all %d cases" % (what, len(cases)), got == [])
        else:
            names = ", ".join(want) if len(want) <= 4 else "%s and %d more" % (", ".join(want[:3]), len(want) - 3)
            t("counterfactuals: a reader that %s (%s) fails exactly %d: %s" % (what, rule, len(want), names),
              got == sorted(want) and len(want) > 0)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "tsunagi", "expected", "erc8404-rvr-canonical-json-v0.json")
    C = json.load(open(path, encoding="utf-8"))
    cases = {c["name"]: c["expect"] for c in C["cases"]}
    batch = [{"name": c["name"], "input": c["input"]} for c in C["cases"]]
    fail = [0]

    def t(name, ok):
        print(("ok   " if ok else "NG   ") + name)
        fail[0] += not ok

    run(t, cases, batch)
    print("counterfactuals: %s" % ("ALL PASS" if not fail[0] else "FAIL %d" % fail[0]))
    return 1 if fail[0] else 0


if __name__ == "__main__":
    sys.exit(main())
