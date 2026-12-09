"""This project's reader of a TRACE record's embedded signature, and of the TRACE registry's producer-key check.

    python3 hs_trace_signature.py <claim.json> <producer-key.json>    (prints accepted or refused and why; exit 0 or 1)

Written from TRACE v0.2 (agentrust-io/trace-spec, spec/trace-v0.2.md at commit e349f18f, CC BY 4.0), section 3.2.2, with
the Python standard library only: the embedded signature is the record's top-level "signature" member, the canonical
unpadded base64url (RFC 4648 section 3.5) of an Ed25519 signature (EdDSA, RFC 8032) over the RFC 8785 (JCS) canonical
form of the record with that member absent, encoded as UTF-8. And from the TRACE registry's producer-key format
(agentrust-io/trace-registry at 7eab4ee4, schema/producer-key.schema.json, and conformance/README.md): a registered key
maps a producer_id to an Ed25519 public key as an OKP JWK whose x is the unpadded base64url of 32 bytes, and the
producer a record names must be the one selected. It shares no code with trace-verify or trace-tests.

record_signature(record) answers (True, why) or (False, why) for one record's embedded signature under the key the record
carries in cnf.jwk, which must be a public OKP Ed25519 JWK; it is what the board's TRACE canonicalization group asks.

registry_producer_signature(data) answers (True, why) or (False, why) for one producer_signature input of the registry's
portable verifier corpus: a decoded claim, the selected producer_id, and registered_keys, a list of producer-key entries.
What it requires, in order:

1. The claim is an object whose "producer" is the selected producer_id and whose "signature" is a string.
2. Exactly one registered entry has that producer_id; its key_type is "Ed25519" and its public_key_jwk has kty "OKP",
   crv "Ed25519" and an x that is the canonical unpadded base64url of 32 bytes.
3. The signature is the canonical unpadded base64url of 64 bytes.
4. The JCS form of the claim without "signature": object members sorted by UTF-16 code units, no whitespace, strings
   with only the escapes RFC 8259 section 7 requires (U+0022, U+005C and U+0000 to U+001F, the last as the two-character
   escapes where JSON has them and as lowercase \\u00xx otherwise), integers from -9007199254740991 to 9007199254740991.
   A number that is not an integer, an integer outside that range (section 3.2.2 says such a record MUST be rejected) and
   an unpaired surrogate are refused.
5. Ed25519 verification as RFC 8032 section 5.1.7 gives it: A and R decode as points, S is below the group order L, and
   [S]B = R + [k]A with k = SHA-512(R || A || message) mod L.

It does not check freshness (iat), the record's other content, a key's active_since, revocation (section 3.2.3), or
whether a registered key belongs to who it says.
"""
import base64
import hashlib
import json
import re
import sys

SAFE = 9007199254740991
B64URL = re.compile(r"[A-Za-z0-9_-]*")
ESC = {0x22: '\\"', 0x5C: "\\\\", 0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r"}


class Refused(Exception):
    """The input is outside what the documents above define: not accepted."""


# RFC 8785: the canonical form

def _jcs_string(s):
    out = ['"']
    for ch in s:
        c = ord(ch)
        if 0xD800 <= c <= 0xDFFF:
            raise Refused("an unpaired surrogate U+%04X has no UTF-8 form (RFC 8785 section 3.2.2.2)" % c)
        if c in ESC:
            out.append(ESC[c])
        elif c < 0x20:
            out.append("\\u%04x" % c)
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _jcs(v):
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, int):
        if not -SAFE <= v <= SAFE:
            raise Refused("the integer %d is outside -(2^53-1) to 2^53-1 (TRACE v0.2 section 3.2.2)" % v)
        return str(v)
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            raise Refused("a number that is not finite")
        if v.is_integer() and -SAFE <= v <= SAFE:
            return str(int(v))   # section 3.2.2: an integer is decided by its value, not by how it is written
        raise Refused("a number that is not an integer in the safe range (TRACE v0.2 section 3.2.2)")
    if isinstance(v, str):
        return _jcs_string(v)
    if isinstance(v, list):
        return "[" + ",".join(_jcs(x) for x in v) + "]"
    if isinstance(v, dict):
        for k in v:
            if not isinstance(k, str):
                raise Refused("an object key that is not a string")
        keys = sorted(v, key=lambda k: _utf16_units(k))
        return "{" + ",".join(_jcs_string(k) + ":" + _jcs(v[k]) for k in keys) + "}"
    raise Refused("a value of type %s has no JSON form" % type(v).__name__)


def _utf16_units(s):
    for ch in s:
        if 0xD800 <= ord(ch) <= 0xDFFF:
            raise Refused("an unpaired surrogate in an object key")
    b = s.encode("utf-16-be")
    return [int.from_bytes(b[i:i + 2], "big") for i in range(0, len(b), 2)]


def jcs_bytes(value):
    """RFC 8785: the canonical JSON of value, as UTF-8 bytes. Refused outside TRACE v0.2's profile."""
    return _jcs(value).encode("utf-8")


def b64url_decode(s, size, what):
    """The bytes of a canonical unpadded base64url string (RFC 4648 section 3.5), which must be size bytes long."""
    if not isinstance(s, str) or not B64URL.fullmatch(s) or len(s) % 4 == 1:
        raise Refused("%s is not unpadded base64url" % what)
    raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    if base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=") != s:
        raise Refused("%s is not the canonical base64url of its bytes (unused trailing bits are not zero)" % what)
    if len(raw) != size:
        raise Refused("%s is %d bytes, not %d" % (what, len(raw), size))
    return raw


# RFC 8032: Ed25519 verification, section 5.1.7, over the twisted Edwards curve in extended coordinates

P = 2 ** 255 - 19
L = 2 ** 252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P
SQRT_M1 = pow(2, (P - 1) // 4, P)


def _recover_x(y, sign):
    if y >= P:
        return None
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * SQRT_M1 % P
    if (x * x - x2) % P:
        return None
    if (x & 1) != sign:
        x = P - x
    return x


_BY = 4 * pow(5, P - 2, P) % P
_BX = _recover_x(_BY, 0)
BASE = (_BX, _BY, 1, _BX * _BY % P)
IDENTITY = (0, 1, 1, 0)


def _add(p1, p2):
    a = (p1[1] - p1[0]) * (p2[1] - p2[0]) % P
    b = (p1[1] + p1[0]) * (p2[1] + p2[0]) % P
    c = 2 * p1[3] * p2[3] * D % P
    d = 2 * p1[2] * p2[2] % P
    e, f, g, h = b - a, d - c, d + c, b + a
    return (e * f % P, g * h % P, f * g % P, e * h % P)


def _mul(s, pt):
    q = IDENTITY
    while s > 0:
        if s & 1:
            q = _add(q, pt)
        pt = _add(pt, pt)
        s >>= 1
    return q


def _equal(p1, p2):
    return (p1[0] * p2[2] - p2[0] * p1[2]) % P == 0 and (p1[1] * p2[2] - p2[1] * p1[2]) % P == 0


def _decode_point(b):
    y = int.from_bytes(b, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % P)


def ed25519_verify(public, message, signature):
    """RFC 8032 section 5.1.7: True when signature is a valid Ed25519 signature of message under public (32 bytes)."""
    if len(public) != 32 or len(signature) != 64:
        return False
    a = _decode_point(public)
    r = _decode_point(signature[:32])
    if a is None or r is None:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= L:
        return False
    k = int.from_bytes(hashlib.sha512(signature[:32] + public + message).digest(), "little") % L
    return _equal(_mul(s, BASE), _add(r, _mul(k, a)))


def registry_producer_signature(data):
    """(True, why) when the claim's embedded signature verifies under the one key registered for the selected producer,
    and the claim names that producer; else (False, why)."""
    if not isinstance(data, dict):
        return False, "the input is not a JSON object"
    try:
        claim, pid, keys = data.get("claim"), data.get("producer_id"), data.get("registered_keys")
        if not isinstance(claim, dict):
            raise Refused("the claim is not a JSON object")
        if not isinstance(pid, str) or claim.get("producer") != pid:
            raise Refused("the claim's producer is not the selected producer_id")
        if not isinstance(claim.get("signature"), str):
            raise Refused("the claim carries no embedded signature string (TRACE v0.2 section 3.2.2)")
        if not isinstance(keys, list):
            raise Refused("registered_keys is not a list")
        mine = [k for k in keys if isinstance(k, dict) and k.get("producer_id") == pid]
        if len(mine) != 1:
            raise Refused("%d registered keys have the producer_id %r, not exactly one" % (len(mine), pid))
        key = mine[0]
        jwk = key.get("public_key_jwk")
        if key.get("key_type") != "Ed25519" or not isinstance(jwk, dict) or jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519":
            raise Refused("the registered key is not an Ed25519 OKP JWK")
        public = b64url_decode(jwk.get("x"), 32, "the key's x")
        signature = b64url_decode(claim["signature"], 64, "the signature")
        message = jcs_bytes({k: v for k, v in claim.items() if k != "signature"})
    except Refused as e:
        return False, str(e)
    except RecursionError:
        return False, "the claim is nested too deeply to read"
    if ed25519_verify(public, message, signature):
        return True, "the signature verifies over the JCS form of the claim under the producer's registered key"
    return False, "the signature does not verify over the JCS form of the claim under the producer's registered key"


PRIVATE_JWK = ("d", "p", "q", "dp", "dq", "qi", "oth", "k")


def record_signature(record):
    """(True, why) when a TRACE record's embedded signature verifies under the key the record itself carries, cnf.jwk
    (TRACE v0.2 section 3.2.2), over the JCS form of the record without "signature"; else (False, why). The key must be a
    public OKP Ed25519 JWK: a JWK carrying private key material is refused. Whether the key is the producer's is not checked here; registry_producer_signature() is the check against a registered key."""
    if not isinstance(record, dict):
        return False, "the record is not a JSON object"
    try:
        cnf = record.get("cnf")
        jwk = cnf.get("jwk") if isinstance(cnf, dict) else None
        if not isinstance(jwk, dict):
            raise Refused("the record carries no key in cnf.jwk")
        if any(k in jwk for k in PRIVATE_JWK):
            raise Refused("cnf.jwk carries private key material")
        if jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519":
            raise Refused("cnf.jwk is not an Ed25519 OKP JWK")
        if not isinstance(record.get("signature"), str):
            raise Refused("the record carries no embedded signature string (TRACE v0.2 section 3.2.2)")
        public = b64url_decode(jwk.get("x"), 32, "cnf.jwk.x")
        signature = b64url_decode(record["signature"], 64, "the signature")
        message = jcs_bytes({k: v for k, v in record.items() if k != "signature"})
    except Refused as e:
        return False, str(e)
    except RecursionError:
        return False, "the record is nested too deeply to read"
    if ed25519_verify(public, message, signature):
        return True, "the signature verifies over the JCS form of the record under its cnf.jwk"
    return False, "the signature does not verify over the JCS form of the record under its cnf.jwk"


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    claim, key = (json.load(open(p, encoding="utf-8")) for p in argv)
    ok, why = registry_producer_signature({"claim": claim, "producer_id": key.get("producer_id") if isinstance(key, dict) else None,
                                            "registered_keys": [key]})
    print("%s: %s" % ("accepted" if ok else "refused", why))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
