#!/usr/bin/env python3
"""erc8404_corpus.py: the corpus erc8404-rvr-canonical-json-v0 of TSUNAGI, taken from the text of ERC-8404 itself.

Each case says in "from" which of three it is:

  stated     the ERC's Test Cases section gives this input (or describes it exactly) and its canonical bytes or digest;
  instance   the ERC states the rule for a kind of input (any JSON number is refused; each escape spelling holds in an
             object key as in a string value) and the case is one input of that kind;
  derived    the expected bytes are written out by hand from the output rules the ERC states (members in scalar value
             order without whitespace, arrays in their own order, strings never normalised, escapes decoded on input).

Nothing here comes from an implementation. The build reads the pinned copy of the ERC beside this file, checks every
digest the ERC states against the bytes it states, and stops, saying where, when the text is not what it reads.

    python3 -I erc8404_corpus.py --check   the corpus file in tools/tsunagi/expected is what the pinned ERC text gives
    python3 -I erc8404_corpus.py --write   write it: the first time, and again only when the ERC copy beside this file
                                           and its pin below are replaced together
"""
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ERC_COPY = os.path.join(HERE, "erc-8404_9952d15e.md")
ERC = {
    "repository": "https://github.com/ethereum/ERCs",
    "commit": "9952d15e9791afe661e6e6d2510009d00e14035f",
    "path": "ERCS/erc-8404.md",
    "sha256": "2a3937f28fe36ec3962183608ae7af85e03fbaeb9e011d35603a4d67780b075d",
    "license": "CC0-1.0 (the ERC's own Copyright section)",
    "copy": "tools/erc8404/erc-8404_9952d15e.md",
}
CORPUS = "erc8404-rvr-canonical-json-v0"
OUT = os.path.normpath(os.path.join(HERE, "..", "tsunagi", "expected", CORPUS + ".json"))
BS = chr(92)  # the backslash, spelled so that nothing between this file and Python can turn an escape into a character
WHAT = ("The cases of rvr-canonical-json-v0, the canonical JSON of ERC-8404 (Recomputable Verification Receipts), taken "
        "from the ERC's own text (source). The board gives an implementation the cases without their answers, as "
        "[{\"name\", \"input\"}], and compares what it writes back with expect: {\"canonical_hex\": the canonical UTF-8 "
        "bytes in lower case hex}, or {\"rejected\": true} for an input the ERC says to refuse. from says where each case "
        "comes from (from_kinds). Built by tools/erc8404/erc8404_corpus.py from the pinned copy of the ERC.")
FROM_KINDS = {
    "stated": "the ERC's Test Cases section gives this input, or describes it exactly, and its canonical bytes or digest",
    "instance": "the ERC states the rule for a kind of input and this input is one of that kind",
    "derived": "the expected bytes are written out by hand from the output rules the ERC states",
}


def _hex(s):
    return s.encode("utf-8").hex()


def _sha(b):
    return hashlib.sha256(b).hexdigest()


def _need(cond, what):
    if not cond:
        raise ValueError("the ERC text is not what this builder reads: " + what)


def _loose(v, depth=0):
    """The same JSON with the members of every object in reverse key order and whitespace between everything."""
    pad = "  " * (depth + 1)
    if isinstance(v, dict):
        items = [json.dumps(k, ensure_ascii=False) + " : " + _loose(v[k], depth + 1) for k in sorted(v, reverse=True)]
        return "{\n" + ",\n".join(pad + x for x in items) + "\n" + "  " * depth + "}"
    if isinstance(v, list):
        return "[ " + " , ".join(_loose(x, depth + 1) for x in v) + " ]"
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    raise ValueError("a value other than an object, an array or a string in the identity example")


def build(text=None):
    if text is None:
        raw = open(ERC_COPY, "rb").read()
        _need(_sha(raw) == ERC["sha256"], "the copy beside this file does not match its pinned sha256")
        text = raw.decode("utf-8")
    _need("## Test Cases" in text and "## Security Considerations" in text, "no Test Cases section")
    tc = text.split("## Test Cases", 1)[1].split("## Security Considerations", 1)[0]
    cases = []

    def add(name, inp, expect, frm, digest=None):
        c = {"name": name, "input": inp, "expect": expect, "from": frm}
        if digest:
            c["stated_sha256"] = digest
        cases.append(c)

    # 1. the table of canonical bytes
    part = tc.split("### Canonical bytes", 1)[1].split("The following inputs must be rejected", 1)[0]
    rows = re.findall(r"^\| (.+?) \| (.+?) \| `([0-9a-f]{64})` \|$", part, re.M)
    _need(len(rows) == 3, "the table of canonical bytes does not have three rows")
    (d1, c1, s1), (d2, c2, s2), (d3, c3, s3) = rows
    _need(d1 == "Empty object" and c1 == "`{}`" and _sha(b"{}") == s1, "its row 1")
    add("table-empty-object", "{}", {"canonical_hex": _hex("{}")}, "stated: Test Cases, Canonical bytes, row 1", s1)
    canon2 = '{"a":false,"z":true}'
    _need(d2 == "Object inserted as `z`, then `a`" and c2 == "`" + canon2 + "`" and _sha(canon2.encode()) == s2, "its row 2")
    add("table-object-z-then-a", '{"z":true,"a":false}', {"canonical_hex": _hex(canon2)},
        "stated: Test Cases, Canonical bytes, row 2 (the input written z first, then a)", s2)
    b3 = bytes.fromhex("22e280a8e280a922")
    _need(d3 == "String containing `U+2028 U+2029`" and c3 == "exact bytes `22 e2 80 a8 e2 80 a9 22`" and _sha(b3) == s3, "its row 3")
    add("table-u2028-u2029-literal", '"' + chr(0x2028) + chr(0x2029) + '"', {"canonical_hex": b3.hex()},
        "stated: Test Cases, Canonical bytes, row 3 (the two characters written as they are)", s3)
    add("table-u2028-u2029-escaped", '"' + BS + "u2028" + BS + "u2029" + '"', {"canonical_hex": b3.hex()},
        "derived: row 3 with the two characters escaped; strict parsing decodes escapes (RFC 8259 section 7)", s3)

    # 2. what must be refused
    rej = tc.split("The following inputs must be rejected before identity computation:", 1)[1].split("The following escape", 1)[0]
    _need("- any JSON number;" in rej and "- duplicate decoded object keys;" in rej and "- a lone high or low surrogate." in rej,
          "the list of inputs that must be rejected")
    _need("It MUST reject invalid JSON syntax, duplicate keys after decoding, JSON numbers, and lone surrogates." in text,
          "the strict parsing paragraph")
    R = {"rejected": True}
    add("reject-number-member", '{"a":1}', R, "instance: Test Cases, must be rejected: any JSON number")
    add("reject-number-in-array", '["a",0]', R, "instance: Test Cases, must be rejected: any JSON number")
    add("reject-duplicate-key", '{"a":"x","a":"y"}', R, "instance: Test Cases, must be rejected: duplicate decoded object keys")
    add("reject-duplicate-key-after-decoding", '{"a":"x","' + BS + 'u0061":"y"}', R,
        "instance: Test Cases, must be rejected: duplicate decoded object keys (the second key is the letter a, escaped)")
    add("reject-lone-high-surrogate", '"' + BS + 'ud83d"', R,
        "instance: Test Cases, must be rejected: a lone high or low surrogate (a high one)")
    add("reject-lone-low-surrogate", '"' + BS + 'ude00"', R,
        "instance: Test Cases, must be rejected: a lone high or low surrogate (a low one)")
    add("reject-high-surrogate-then-letter", '"' + BS + "ud83d" + BS + 'u0041"', R,
        "instance: Test Cases, must be rejected: a lone high or low surrogate (a high one, then an escape that is not a low one)")
    add("reject-trailing-comma", '{"a":"x",}', R, "instance: Canonical byte contract, strict parsing MUST reject invalid JSON syntax")
    add("reject-unquoted-key", '{a:"x"}', R, "instance: Canonical byte contract, strict parsing MUST reject invalid JSON syntax")
    add("reject-unclosed-array", '["a"', R, "instance: Canonical byte contract, strict parsing MUST reject invalid JSON syntax")

    # 3. the escape table: each spelling as a string value and as an object key
    esc = tc.split("contributed by Toshikatsu", 1)[1]
    _need("Each input spelling is valid during canonicalization in either an object key or a string value" in esc, "the escape table's note")
    erows = re.findall(r'^\| `(".*?")` \| `([0-9a-f ]+)` \|$', esc, re.M)
    _need(len(erows) == 6, "the escape table does not have six rows")
    for i, (inp, hx) in enumerate(erows, 1):
        h = hx.replace(" ", "")
        add("escape-%d-value" % i, inp, {"canonical_hex": h}, "stated: Test Cases, escape table, row %d (as a string value)" % i)
        add("escape-%d-key" % i, "{" + inp + ":true}", {"canonical_hex": _hex("{") + h + _hex(":true}")},
            "instance: Test Cases, escape table, row %d as an object key (the table's note: each input spelling is valid "
            "in either an object key or a string value)" % i)

    # 4. the key order example
    m = re.search(r"For the input `(\{.*?\})`, scalar order places `U\+FF61` before `U\+1F600`\. The canonical bytes are "
                  r"`([0-9a-f ]+)`\. Their SHA-256 is `([0-9a-f]{64})`\.", esc)
    _need(m is not None, "the key order example")
    ob = bytes.fromhex(m.group(2).replace(" ", ""))
    _need(_sha(ob) == m.group(3), "the key order example's digest")
    add("order-scalar-not-utf16", m.group(1), {"canonical_hex": ob.hex()}, "stated: Test Cases, key order example", m.group(3))

    # 5. arrays keep their order; strings are not normalised
    _need('Arrays `["a","a","b"]` and `["a","b","a"]` must produce different canonical bytes.' in esc, "the array order sentence")
    _need("Strings encoded as precomposed `U+00E9` and decomposed `U+0065 U+0301` must produce different canonical bytes." in esc,
          "the normalisation sentence")
    add("array-order-aab", '["a","a","b"]', {"canonical_hex": _hex('["a","a","b"]')},
        "derived: Test Cases (arrays keep their order) and the canonical output rules")
    add("array-order-aba", '["a","b","a"]', {"canonical_hex": _hex('["a","b","a"]')},
        "derived: Test Cases (arrays keep their order) and the canonical output rules")
    add("string-precomposed-e-acute", '"' + chr(0xE9) + '"', {"canonical_hex": "22c3a922"},
        "derived: Test Cases (no normalisation) and the escape table (every other scalar value as its literal UTF-8)")
    add("string-decomposed-e-acute", '"e' + chr(0x301) + '"', {"canonical_hex": "2265cc8122"},
        "derived: Test Cases (no normalisation) and the escape table (every other scalar value as its literal UTF-8)")

    # 5b. null and the booleans (the Test Cases section has booleans but no null)
    rules = text.split("Canonicalization MUST apply these rules:", 1)[1].split("String encoding MUST", 1)[0]
    for line in ("1. Reject duplicate object keys after JSON string decoding.", "2. Reject lone Unicode surrogate code points.",
                 "3. Apply no Unicode normalization.", "4. Encode null as `null` and booleans as `true` or `false`.",
                 "6. Preserve array order and duplicates.", "7. Sort object keys by ascending Unicode scalar-value sequence.",
                 "8. Emit no insignificant whitespace.", "9. Encode the resulting canonical string exactly once as UTF-8."):
        _need(line in rules, "the rule %s" % line[:2])
    add("literals-null-true-false", "[ null , true , false ]", {"canonical_hex": _hex("[null,true,false]")},
        "derived: Canonical byte contract, rules 4 and 8 (null and the booleans as null, true and false; no whitespace)")

    # 6. the identity example: the claim, the evidence set and the result, and each written loosely
    ie = tc.split("### Identity example", 1)[1].split("### Status separation", 1)[0]
    blocks = re.findall(r"```json\n(.*?)\n```", ie, re.S)
    digests = re.findall(r"Its `(claimDigest|evidenceSetDigest|resultDigest)` is:\n\n```text\n([0-9a-f]{64})\n```", ie)
    _need(len(blocks) == 3 and [d[0] for d in digests] == ["claimDigest", "evidenceSetDigest", "resultDigest"], "the identity example")
    for (label, dg), canon in zip(digests, blocks):
        _need(_sha(canon.encode()) == dg, "the %s of the identity example" % label)
        add("identity-%s" % label, canon, {"canonical_hex": _hex(canon)}, "stated: Test Cases, Identity example (%s)" % label, dg)
        loose = _loose(json.loads(canon))
        _need(loose != canon, "a loose form of the %s that differs" % label)
        add("identity-%s-loose" % label, loose, {"canonical_hex": _hex(canon)},
            "derived: the %s bytes written with every object's members in reverse order and whitespace; the canonical output "
            "rules (scalar value order, no whitespace) give the stated bytes back" % label, dg)
    names = [c["name"] for c in cases]
    _need(len(names) == len(set(names)), "unique case names")
    _need(all(c["from"].split(":", 1)[0] in FROM_KINDS for c in cases), "every case names one of the kinds of from")
    return {"schema": "hs-tsunagi-canonical-v0", "corpus": CORPUS, "profile": "rvr-canonical-json-v0", "source": ERC,
            "what_this_is": WHAT, "from_kinds": FROM_KINDS,
            "answer": {"accepted": {"canonical_hex": "<the canonical UTF-8 bytes, lower case hex>"},
                       "refused": {"rejected": True, "why": "<optional, recorded, not scored>"}},
            "cases": cases}


def serialise(corpus):
    return (json.dumps(corpus, ensure_ascii=True, sort_keys=True, indent=1) + "\n").encode("utf-8")


def main(argv):
    rel = os.path.relpath(OUT, os.path.join(HERE, "..", ".."))
    if argv[1:] == ["--write"]:
        corpus = build()
        data = serialise(corpus)
        with open(OUT, "wb") as f:
            f.write(data)
        print("wrote %s (%d cases, sha256 %s)" % (rel, len(corpus["cases"]), _sha(data)))
        return 0
    if argv[1:] == ["--check"]:
        corpus = build()
        have = open(OUT, "rb").read() if os.path.exists(OUT) else b""
        ok = serialise(corpus) == have
        print(("ok   " if ok else "NG   ") + "%s is what ERC-8404 %s gives (%d cases, sha256 %s)"
              % (rel, ERC["commit"][:8], len(corpus["cases"]), _sha(have)))
        return 0 if ok else 1
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
