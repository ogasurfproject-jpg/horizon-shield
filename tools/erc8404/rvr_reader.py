#!/usr/bin/env python3
"""rvr_reader.py: an independent reader of rvr-canonical-json-v0, the canonical JSON of ERC-8404 (Recomputable
Verification Receipts), written by HORIZON SHIELD from the text of the ERC alone, without its reference code.

History. First written on 2026-12-01 from ethereum/ERCs commit 1924c292, to find where that text left a first
implementer guessing. It found two places: whether escapes in the input are decoded or refused, and in what order the
keys of an object go. The ERC was revised on 2026-12-02 (commit 9952d15e; the copy beside this file, pinned by sha256)
and this reader follows the revised text:

  - strict parsing decodes the escapes of object keys and string values as RFC 8259 section 7 says, and refuses
    invalid JSON, duplicate keys after decoding, JSON numbers and lone surrogates;
  - the output has one spelling per scalar value (the ERC's escape table), no whitespace, the members of an object in
    the Unicode scalar value order of their keys, arrays in their own order, and strings never normalised.

What it is not: a verifier of receipts. It does not check signatures, bootstrap pins, profiles or outcomes. It answers
one question for one JSON text: the canonical bytes, or a refusal and why. Where the ERC is silent this reader is
strict: it refuses a byte order mark and nesting deeper than MAX_DEPTH. Neither is in the corpus the board scores.

    python3 -I rvr_reader.py --selftest     every case the ERC's text gives (erc8404_corpus.py, from the pinned copy)
    python3 -I rvr_reader.py FILE           the canonical bytes of the UTF-8 JSON text in FILE as hex, or why not
"""
import os
import sys

BS = chr(92)  # the backslash, spelled so that nothing between this file and the reader can turn an escape into a character
MAX_DEPTH = 256
_WS = " \t\n\r"
_HEX = frozenset("0123456789abcdefABCDEF")
_SIMPLE = {'"': '"', BS: BS, "/": "/", "b": chr(8), "f": chr(12), "n": chr(10), "r": chr(13), "t": chr(9)}
# The ERC's escape table: the one spelling of each scalar value in canonical output.
_ESCAPE = {0x22: BS + '"', 0x5C: BS + BS, 0x08: BS + "b", 0x09: BS + "t", 0x0A: BS + "n", 0x0C: BS + "f", 0x0D: BS + "r"}


class Rejected(ValueError):
    """The input is outside rvr-canonical-json-v0: invalid JSON, a JSON number, a duplicate key after decoding or a
    lone surrogate (what the ERC says to refuse), or what this reader refuses where the ERC is silent."""


class _Parser:
    def __init__(self, s):
        self.s, self.i, self.n = s, 0, len(s)

    def peek(self):
        if self.i >= self.n:
            raise Rejected("the input ends inside a value")
        return self.s[self.i]

    def ws(self):
        while self.i < self.n and self.s[self.i] in _WS:
            self.i += 1

    def parse(self):
        if self.s.startswith(chr(0xFEFF)):
            raise Rejected("a byte order mark")
        self.ws()
        v = self.value(0)
        self.ws()
        if self.i != self.n:
            raise Rejected("data after the JSON value")
        return v

    def value(self, depth):
        if depth > MAX_DEPTH:
            raise Rejected("nesting deeper than %d" % MAX_DEPTH)
        c = self.peek()
        if c == "{":
            return self.obj(depth)
        if c == "[":
            return self.arr(depth)
        if c == '"':
            return self.string()
        for lit, val in (("true", True), ("false", False), ("null", None)):
            if self.s.startswith(lit, self.i):
                self.i += len(lit)
                return val
        if c in "-0123456789":
            raise Rejected("a JSON number")
        raise Rejected("an unexpected character U+%04X" % ord(c))

    def obj(self, depth):
        self.i += 1
        out = {}
        self.ws()
        if self.peek() == "}":
            self.i += 1
            return out
        while True:
            self.ws()
            if self.peek() != '"':
                raise Rejected("an object key that is not a string")
            k = self.string()
            if k in out:
                raise Rejected("a duplicate object key after decoding")
            self.ws()
            if self.peek() != ":":
                raise Rejected("an object member without a colon")
            self.i += 1
            self.ws()
            out[k] = self.value(depth + 1)
            self.ws()
            c = self.peek()
            if c == ",":
                self.i += 1
                continue
            if c == "}":
                self.i += 1
                return out
            raise Rejected("an object that is not closed")

    def arr(self, depth):
        self.i += 1
        out = []
        self.ws()
        if self.peek() == "]":
            self.i += 1
            return out
        while True:
            self.ws()
            out.append(self.value(depth + 1))
            self.ws()
            c = self.peek()
            if c == ",":
                self.i += 1
                continue
            if c == "]":
                self.i += 1
                return out
            raise Rejected("an array that is not closed")

    def hex4(self):
        h = self.s[self.i:self.i + 4]
        if len(h) != 4 or any(ch not in _HEX for ch in h):
            raise Rejected("an escape without four hexadecimal digits")
        self.i += 4
        return int(h, 16)

    def string(self):
        self.i += 1
        out = []
        while True:
            c = self.peek()
            if c == '"':
                self.i += 1
                return "".join(out)
            o = ord(c)
            if o < 0x20:
                raise Rejected("an unescaped control character in a string")
            if 0xD800 <= o <= 0xDFFF:
                raise Rejected("a lone surrogate")
            if c != BS:
                out.append(c)
                self.i += 1
                continue
            self.i += 1
            e = self.peek()
            if e in _SIMPLE:
                out.append(_SIMPLE[e])
                self.i += 1
                continue
            if e != "u":
                raise Rejected("an escape RFC 8259 does not define")
            self.i += 1
            cp = self.hex4()
            if 0xDC00 <= cp <= 0xDFFF:
                raise Rejected("a lone low surrogate")
            if 0xD800 <= cp <= 0xDBFF:
                if self.s[self.i:self.i + 2] != BS + "u":
                    raise Rejected("a lone high surrogate")
                self.i += 2
                lo = self.hex4()
                if not 0xDC00 <= lo <= 0xDFFF:
                    raise Rejected("a lone high surrogate")
                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00)
            out.append(chr(cp))


def _spell(ch):
    o = ord(ch)
    if o in _ESCAPE:
        return _ESCAPE[o]
    if o < 0x20:
        return BS + "u%04x" % o
    return ch


def _canon(v):
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, str):
        return '"' + "".join(_spell(c) for c in v) + '"'
    if isinstance(v, list):
        return "[" + ",".join(_canon(x) for x in v) + "]"
    if isinstance(v, dict):
        # Python orders strings by code point; with no surrogates in them that is the Unicode scalar value order.
        return "{" + ",".join(_canon(k) + ":" + _canon(v[k]) for k in sorted(v)) + "}"
    raise Rejected("a value outside the domain")


def canonical_bytes(text):
    """The rvr-canonical-json-v0 bytes of one JSON text (a str), or Rejected."""
    if not isinstance(text, str):
        raise TypeError("canonical_bytes takes the JSON text as a str; canonical_bytes_utf8 takes bytes")
    try:
        return _canon(_Parser(text).parse()).encode("utf-8")
    except RecursionError:
        raise Rejected("nesting too deep for this reader") from None


def canonical_bytes_utf8(raw):
    """The same for UTF-8 bytes; bytes that are not UTF-8 are refused."""
    try:
        text = bytes(raw).decode("utf-8")
    except UnicodeDecodeError:
        raise Rejected("bytes that are not UTF-8") from None
    return canonical_bytes(text)


def _selftest():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import erc8404_corpus
    corpus = erc8404_corpus.build()
    good = 0
    for c in corpus["cases"]:
        try:
            got = {"canonical_hex": canonical_bytes(c["input"]).hex()}
        except Rejected as e:
            got = {"rejected": True, "why": str(e)}
        ok = ("rejected" in c["expect"] and got.get("rejected") is True) or (got.get("canonical_hex") == c["expect"].get("canonical_hex"))
        good += ok
        print(("ok   " if ok else "NG   ") + c["name"] + ("" if ok else "   got %s want %s" % (got, c["expect"])))
    print("rvr_reader: %d/%d of the cases ERC-8404 %s gives" % (good, len(corpus["cases"]), corpus["source"]["commit"][:8]))
    return 0 if good == len(corpus["cases"]) else 1


def main(argv):
    if argv[1:] == ["--selftest"]:
        return _selftest()
    if len(argv) != 2:
        print(__doc__)
        return 2
    with open(argv[1], "rb") as f:
        raw = f.read()
    try:
        print(canonical_bytes_utf8(raw).hex())
        return 0
    except Rejected as e:
        print("rejected: " + str(e))
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
