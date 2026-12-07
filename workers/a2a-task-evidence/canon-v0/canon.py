# SPDX-License-Identifier: Apache-2.0
"""The serializations the vectors in this folder are built from, written from their descriptions with the Python
standard library only. A serialization here is three independent choices:

  escaping   ascii-lower  every character outside U+0020..U+007E is written as \\uXXXX in lower case hex, a
                          character above U+FFFF as its surrogate pair; the short escapes \\b \\t \\n \\f \\r, \\" and
                          \\\\ (what Python's json.dumps writes with ensure_ascii=True)
             utf8         only '"', '\\' and characters below U+0020 are escaped (the same short escapes, others
                          \\u00XX in lower case hex); everything else is its UTF-8 bytes (RFC 8785 section 3.2.2.2)
  numbers    python-repr  an integer is its decimal digits; a non-integer number is Python's float repr, so a value
                          written 1.0 stays 1.0 (what json.dumps writes)
             ecmascript   the number as ECMAScript's Number.prototype.toString writes it, so 1.0 is 1
                          (RFC 8785 section 3.2.2.3)
  order      code-point   object members sorted by the Unicode code points of their names
             utf16        sorted by the UTF-16 code units of their names (RFC 8785 section 3.2.3)

No whitespace is written. NaN, infinities, integers outside the IEEE 754 double range and strings holding a lone
surrogate are refused: no vector in this folder holds one.
"""
import json
from decimal import Decimal

ESCAPINGS = ("ascii-lower", "utf8")
NUMBERS = ("python-repr", "ecmascript")
ORDERS = ("code-point", "utf16")
SHORT = {0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r", 0x22: '\\"', 0x5C: "\\\\"}


def form_name(escaping, numbers, order):
    return "%s/%s/%s" % (escaping, numbers, order)


def all_forms():
    return [(e, n, o) for e in ESCAPINGS for n in NUMBERS for o in ORDERS]


def _string(s, escaping):
    out = ['"']
    for ch in s:
        c = ord(ch)
        if 0xD800 <= c <= 0xDFFF:
            raise ValueError("a lone surrogate is refused")
        if c in SHORT:
            out.append(SHORT[c])
        elif c < 0x20:
            out.append("\\u%04x" % c)
        elif escaping == "ascii-lower" and c > 0x7E:
            if c > 0xFFFF:
                v = c - 0x10000
                out.append("\\u%04x\\u%04x" % (0xD800 + (v >> 10), 0xDC00 + (v & 0x3FF)))
            else:
                out.append("\\u%04x" % c)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _ecmascript(x):
    """Number.prototype.toString for a finite double (ECMA-262 Number::toString, radix 10), from the shortest
    round-trip digits Python's repr gives."""
    if x == 0:
        return "0"
    if x < 0:
        return "-" + _ecmascript(-x)
    sign, digits, exp = Decimal(repr(x)).as_tuple()
    d = "".join(map(str, digits)).rstrip("0") or "0"
    k = len(d)
    n = exp + len(digits)          # value = 0.d * 10**n
    if k <= n <= 21:
        return d + "0" * (n - k)
    if 0 < n <= 21:
        return d[:n] + "." + d[n:]
    if -6 < n <= 0:
        return "0." + "0" * (-n) + d
    e = n - 1
    return d[0] + ("." + d[1:] if k > 1 else "") + "e" + ("+" if e >= 0 else "-") + str(abs(e))


def _number(v, numbers):
    if isinstance(v, bool):
        raise TypeError("not a number")
    if isinstance(v, int):
        if abs(v) > 2 ** 53:
            raise ValueError("an integer outside the exactly representable double range is refused")
        return str(v)
    if v != v or v in (float("inf"), float("-inf")):
        raise ValueError("NaN and infinities are refused")
    if numbers == "python-repr":
        return float.__repr__(v)
    return _ecmascript(v)


def serialize(value, escaping, numbers, order):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return _number(value, numbers)
    if isinstance(value, str):
        return _string(value, escaping)
    if isinstance(value, list):
        return "[" + ",".join(serialize(x, escaping, numbers, order) for x in value) + "]"
    if isinstance(value, dict):
        if order == "code-point":
            keys = sorted(value)
        else:
            keys = sorted(value, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
        return "{" + ",".join(_string(k, escaping) + ":" + serialize(value[k], escaping, numbers, order)
                              for k in keys) + "}"
    raise TypeError("not a JSON value: %r" % type(value))


def parse(text):
    """The input JSON text as a value: integers stay integers and 1.0 stays a float, duplicate member names are
    refused."""
    def pairs(items):
        d = {}
        for k, v in items:
            if k in d:
                raise ValueError("duplicate member name %r" % k)
            d[k] = v
        return d
    return json.loads(text, object_pairs_hook=pairs)


def canonical_bytes(text, escaping, numbers, order):
    return serialize(parse(text), escaping, numbers, order).encode("utf-8")
