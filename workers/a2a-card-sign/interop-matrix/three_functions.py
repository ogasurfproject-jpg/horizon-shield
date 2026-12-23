"""Three functions p, one per reading, and nothing else: do they give the answers of the four SDKs?

For every card of the corpus this program computes JCS(p(card)), verifies the card's signatures over those bytes with the
published test key, and compares the result with what each SDK answered on 23 December 2026
(verdicts_20261223/four_sdks.json, from the run named there). It imports no SDK and uses no network.
Run: python3 three_functions.py   (needs the Python package cryptography; exit code 0 when every answer agrees)
The functions were written after reading the sources of the SDKs: as_written, with the class S, follows the structure of
CanonicalSchema.cs in a2a-dotnet (Apache-2.0) at commit de125120. The table of the schema was then compared, message by message,
with the specification's a2a.proto at commit bdd9c9e (names, REQUIRED and optional of 11 messages).
"""
import base64, json, os, sys
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils

HERE = os.path.dirname(os.path.abspath(__file__))
class S:
    def __init__(s, required=(), optional=(), plain=(), excluded=(), msg=None, rep=None, mapv=None):
        s.required, s.optional, s.excluded, s.mapv = set(required), set(optional), set(excluded), mapv; s.plain = set(plain); s.children = {}; s.messages = set()
        for k, f in (msg or {}).items(): s.children[k] = f; s.messages.add(k)
        for k, f in (rep or {}).items():
            s.children[k] = f
            if k not in s.required: s.plain.add(k)
    def includes(s, k, v):
        if s.mapv is not None: return True
        if k in s.excluded: return False
        if k not in s.required | s.optional | s.messages | s.plain: return True
        if v is None: return False
        return not (k in s.plain and (v is False or v == "" or v == [] or v == {} or (isinstance(v, (int, float)) and not isinstance(v, bool) and v == 0)))
    def child(s, k): return s.mapv() if s.mapv is not None else (s.children[k]() if k in s.children else None)
SL = S(plain=["list"]); SLM = S(mapv=lambda: SL); SR = S(rep={"schemes": lambda: SLM}); IFACE = S(required=["url", "protocolBinding", "protocolVersion"], plain=["tenant"])
PROV = S(required=["url", "organization"]); EXT = S(plain=["uri", "description", "required"], msg={"params": lambda: None}); CAP = S(optional=["streaming", "pushNotifications", "extendedAgentCard"], rep={"extensions": lambda: EXT})
SKILL = S(required=["id", "name", "description", "tags"], plain=["examples", "inputModes", "outputModes"], rep={"securityRequirements": lambda: SR}); MTLS = S(plain=["description"]); APIK = S(required=["location", "name"], plain=["description"]); HTTP = S(required=["scheme"], plain=["description", "bearerFormat"])
SCHEME = S(msg={"apiKeySecurityScheme": lambda: APIK, "httpAuthSecurityScheme": lambda: HTTP, "oauth2SecurityScheme": lambda: None, "openIdConnectSecurityScheme": lambda: None, "mtlsSecurityScheme": lambda: MTLS}); SMAP = S(mapv=lambda: SCHEME)
CARD = S(required=["name", "description", "supportedInterfaces", "version", "capabilities", "defaultInputModes", "defaultOutputModes", "skills"], optional=["documentationUrl", "iconUrl"], excluded=["signatures"], msg={"provider": lambda: PROV, "capabilities": lambda: CAP}, rep={"supportedInterfaces": lambda: IFACE, "securitySchemes": lambda: SMAP, "securityRequirements": lambda: SR, "skills": lambda: SKILL})
def walk(v, sc):
    if isinstance(v, dict): return {k: walk(x, sc.child(k) if sc else None) for k, x in v.items() if sc is None or sc.includes(k, x)}
    if isinstance(v, list): return [walk(x, sc) for x in v]
    return v

# the corpus holds only ASCII strings and Booleans, so sorted keys and compact separators give the RFC 8785 form
jcs = lambda v: json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
b64 = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def keep(card):
    """only the signatures are left out"""
    return {k: v for k, v in card.items() if k != "signatures"}


def as_written(card):
    """rule 1 as written on the served value; members outside the schema stay"""
    return walk(card, CARD)


def known(v, sc):
    if isinstance(v, dict):
        if sc is None: return v
        if sc.mapv is not None: return {k: known(x, sc.mapv()) for k, x in v.items()}
        d = sc.required | sc.optional | sc.messages | sc.plain | set(sc.children)
        return {k: known(x, sc.child(k)) for k, x in v.items() if k in d}
    return [known(x, sc) for x in v] if isinstance(v, list) else v


def strip(v):
    full = lambda y: y is False or y not in ("", [], {}, None)
    if isinstance(v, dict): return {k: y for k, y in ((k, strip(x)) for k, x in v.items()) if full(y)}
    return [y for y in map(strip, v) if full(y)] if isinstance(v, list) else v


def prune(card):
    """members outside the schema are left out, then every empty string, list and object"""
    return strip(known(keep(card), CARD))


def verify(card, p, keys):
    payload = base64.urlsafe_b64encode(jcs(p(card))).rstrip(b"=")
    for s in card.get("signatures", []):
        r = b64(s["signature"])
        try:
            keys[json.loads(b64(s["protected"]))["kid"]].verify(utils.encode_dss_signature(int.from_bytes(r[:32], "big"), int.from_bytes(r[32:], "big")), s["protected"].encode() + b"." + payload, ec.ECDSA(hashes.SHA256()))
            return "admitted"
        except InvalidSignature:
            pass
    return "refused"


def main():
    corpus = os.path.join(HERE, "vectors", "a2a-card-sign-v01")
    sdk = json.load(open(os.path.join(HERE, "verdicts_20261223", "four_sdks.json"), encoding="utf-8"))["cards"]
    cards = {x["id"]: json.load(open(os.path.join(corpus, x["group"], x["id"] + ".json"), encoding="utf-8"))["served_card"] for x in sdk}
    jwks = json.load(open(os.path.join(corpus, "testkey_jwks.json"), encoding="utf-8"))["keys"]
    keys = {k["kid"]: ec.EllipticCurvePublicNumbers(int.from_bytes(b64(k["x"]), "big"), int.from_bytes(b64(k["y"]), "big"), ec.SECP256R1()).public_key() for k in jwks}
    funcs = {"prune": prune, "keep": keep, "as written": as_written}
    own = {"python": "prune", "js": "prune", "go": "keep", "dotnet": "as written"}
    wrong = {(s, f): sum(verify(cards[x["id"]], funcs[f], keys) != x["answers"][s] for x in sdk) for s in own for f in funcs}
    for s in own: print(s, {f: wrong[s, f] for f in funcs}, "own:", own[s])
    same, other = sum(wrong[s, own[s]] for s in own), min(v for (s, f), v in wrong.items() if f != own[s])
    print("answers", len(own) * len(sdk), "different", same, "fewest wrong with another function", other, "of", len(sdk))
    return same != 0


if __name__ == "__main__":
    sys.exit(main())
