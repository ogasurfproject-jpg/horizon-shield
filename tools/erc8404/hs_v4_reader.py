#!/usr/bin/env python3
"""hs_v4_reader.py: HORIZON SHIELD's reader of the bounded subject in the ERC-8404 V4 candidate's lab, written from the
candidate's text (ERC8404_CANDIDATE_V4.md at pipavlo82/recomputable-verification-receipts 20227d88, "Recomputation
procedure", steps 1 to 10 and the report paragraph) without the lab's model code.

The lab defines a small profile and an illustrative report contract. This reader takes them as given: the shapes of a
row of VECTORS.json, the manifest {bootstrap, dependencies, schemaRoles, evaluator}, the verification specification
{dialects, rawOriginalDigest, deliveryEvidenceDigest}, the SHA256_EQUALS evaluator, the minLength constraint, and the
report's field and reason names. What it decides from the candidate's text is the order and disposition of every check.

Where the text and the lab's model are known to read differently, this reader follows the text:

  - Step 4b resolves the dialect of each applicable schema RESOURCE. A schema document can hold embedded resources (a
    subschema with "$id"). Their own "$schema" is a declaration for that resource, and one without "$schema" inherits
    the dialect of the resource around it. A role binding applies to the document's root resource.
  - "Conflicting declarations for the same resource" is read across documents: two documents that identify the same
    resource ("$id") under different dialects contradict each other, and that is decided before any unsupported dialect.
  - A "$schema" outside a resource root (allowed nowhere in the 2020-12 dialect) is read as a malformed declaration,
    decided in step 4b. The candidate does not say this; it is this reader's proposal, marked in its vectors.
  - Dialect identifiers are compared as exact strings, with no URI normalization.
  - Resource identifiers are not. Each "$id" is resolved against the base URI of the resource around it (RFC 3986
    section 5.2) and compared in normal form (6.2.2 and 6.2.3, an IRI mapped as in RFC 3987 section 3.1, and an empty
    fragment dropped as 2020-12 core 8.2.1 allows). A URN is compared by URN-equivalence instead (RFC 8141 section
    3.1): "urn" and the namespace identifier in lower case and percent-encodings in upper case, with no octet decoded
    and the r-, q- and f-components left out. The lab gives no retrieval URI, so a "$id" with no scheme above it is
    compared within its own schema role only. Version 1 compared the literal string, which could report one relative
    spelling under two bases as a collision and miss one resource spelled two ways; version 2 decoded percent-encoded
    octets in a URN and accepted a port that is not a number; version 3 accepted, under the scheme urn, a string that is
    not a URN, such as one ending in "?=" (each reported by the V4 lab's author on 2026-12-05).
  - A "$id" that is not a string, is not a URI-reference (a port must be digits), is under the scheme urn and not a URN
    by the grammar of RFC 8141 section 2, or has a non-empty fragment is read as a malformed resource identifier, decided
    in step 4b (2020-12 core 8.2.1, RFC 3986 section 3.2.3, RFC 8141 section 2; proposal).
  - A binding that names no applicable schema role is read as a malformed binding (proposal).

Standard library only, plus rvr_reader.py from the same repository for rvr-canonical-json-v0.

    python3 -I hs_v4_reader.py VECTORS.json            one report per row, as {"id": ..., "reportHex": ..., "trace": [...]}
"""
import hashlib
import json
import os
import re
import sys
from decimal import Decimal

sys.path.insert(0, os.environ.get("HS_RVR_READER_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)))))
from rvr_reader import Rejected, _Parser, _canon  # noqa: E402  (HORIZON SHIELD's own rvr-canonical-json-v0 reader)

KNOWN_DIALECT = "https://json-schema.org/draft/2020-12/schema"
OUTCOME_REASON = {"VERIFIED": "rvr.v0.digest_match", "REFUTED": "rvr.v0.digest_mismatch",
                  "UNVERIFIABLE": "rvr.v0.required_evidence_unavailable"}
RECEIPT_KEYS = {"claimDigest", "evidenceSetDigest", "verificationProfileDigest", "resultDigest", "outcome", "reasonCode"}
DIGEST_KEYS = ("claimDigest", "evidenceSetDigest", "verificationProfileDigest", "resultDigest")
GATE, HOLD, EVAL_FAIL = "GATE_REJECTED", "CANNOT_RECOMPUTE", "EVALUATION_FAILED"
STATUS = ("REPRODUCED", "DIVERGED", HOLD)
URI = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*:\S+")
HEX64 = re.compile(r"[0-9a-f]{64}")
# 2020-12 keywords whose values are subschemas (by shape), used to walk a resource in the one supported dialect.
ONE = ("additionalProperties", "contains", "else", "if", "items", "not", "propertyNames", "then",
       "unevaluatedItems", "unevaluatedProperties")
MANY = ("allOf", "anyOf", "oneOf", "prefixItems")
NAMED = ("$defs", "dependentSchemas", "patternProperties", "properties")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def canon(value):
    return _canon(value).encode("utf-8")


def is_pin(v):
    return isinstance(v, str) and HEX64.fullmatch(v) is not None


def from_hex(h):
    return None if h is None else bytes.fromhex(h)


def identity_json(data):
    """Strict rvr-canonical-json-v0 input: UTF-8, no BOM, no numbers, no duplicate keys, no lone surrogates."""
    try:
        return _Parser(bytes(data).decode("utf-8")).parse()
    except (UnicodeDecodeError, Rejected, RecursionError):
        raise ValueError("identity ingress")


def dependency_json(data):
    """JSON dependency ingress of the candidate: exact bytes already pinned; UTF-8 without BOM, duplicate decoded keys
    and lone surrogates refused, numbers kept exact."""
    if data.startswith(b"\xef\xbb\xbf"):
        raise ValueError("BOM")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("not UTF-8")

    def members(pairs):
        out = {}
        for k, v in pairs:
            if k in out:
                raise ValueError("duplicate key")
            out[k] = v
        return out

    def refuse(_):
        raise ValueError("non-finite number")

    value = json.loads(text, object_pairs_hook=members, parse_int=Decimal, parse_float=Decimal, parse_constant=refuse)

    def scalars(v):
        if isinstance(v, str):
            v.encode("utf-8")  # a lone surrogate cannot be encoded
        elif isinstance(v, list):
            for x in v:
                scalars(x)
        elif isinstance(v, dict):
            for k, x in v.items():
                scalars(k)
                scalars(x)
    try:
        scalars(value)
    except UnicodeEncodeError:
        raise ValueError("lone surrogate")
    return value


def usable_locator(d):
    return isinstance(d, dict) and isinstance(d.get("id"), str) and d["id"] != "" and d.get("status") in ("PRESENT", "UNAVAILABLE")


def result_shape_ok(r):
    if not isinstance(r, dict) or set(r) != {"schema", "evaluation", "outcome", "reasonCode"}:
        return False
    e = r["evaluation"]
    if r["schema"] != "rvr.canonical-result.v0" or not isinstance(e, dict):
        return False
    if set(e) != {"evidenceMember", "expectedDigest", "operation", "observedDigest"}:
        return False
    if not isinstance(e["evidenceMember"], str) or e["operation"] != "SHA256_EQUALS" or not is_pin(e["expectedDigest"]):
        return False
    if e["observedDigest"] is not None and not is_pin(e["observedDigest"]):
        return False
    return r["outcome"] in OUTCOME_REASON and r["reasonCode"] == OUTCOME_REASON[r["outcome"]]


def projections_agree(receipt, result):
    return receipt["outcome"] == result["outcome"] and receipt["reasonCode"] == result["reasonCode"]


# Schema resource identifiers. A "$id" is a URI-reference: it is resolved against the base URI of the resource around it
# (RFC 3986 section 5.2) and compared in normal form (sections 6.2.2 and 6.2.3), never as the string written.
_PARTS = re.compile(r"(?:([^:/?#]+):)?(?://([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?", re.S)
_SCHEME = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*")
_ALLOWED = re.compile(r"(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*")
_UNRESERVED = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
_DEFAULT_PORT = {"http": "80", "https": "443", "ws": "80", "wss": "443"}
ROLE_BASE = "x-hs-schema-role://role/"  # stands in for the retrieval URI the lab does not give; never compared as a URI


def uri_parts(u):
    scheme, authority, path, query, fragment = _PARTS.fullmatch(u).groups()
    return scheme, authority, path, query, fragment


def uri_join(scheme, authority, path, query, fragment):
    return ((scheme + ":" if scheme is not None else "") + ("//" + authority if authority is not None else "") + path
            + ("?" + query if query is not None else "") + ("#" + fragment if fragment is not None else ""))


def remove_dot_segments(path):
    """RFC 3986 section 5.2.4."""
    rest, out = path, []
    while rest:
        if rest.startswith("../"):
            rest = rest[3:]
        elif rest.startswith("./"):
            rest = rest[2:]
        elif rest.startswith("/./"):
            rest = "/" + rest[3:]
        elif rest == "/.":
            rest = "/"
        elif rest.startswith("/../") or rest == "/..":
            rest = "/" + rest[4:]
            if out:
                out.pop()
        elif rest in (".", ".."):
            rest = ""
        else:
            cut = rest.find("/", 1 if rest.startswith("/") else 0)
            out.append(rest if cut < 0 else rest[:cut])
            rest = "" if cut < 0 else rest[cut:]
    return "".join(out)


def uri_resolve(base, reference):
    """RFC 3986 section 5.2.2 (strict), for any scheme; base must have a scheme. An absolute URN is returned as written:
    RFC 8141 gives it no dot segments to remove."""
    bs, ba, bp, bq, _ = uri_parts(base)
    rs, ra, rp, rq, rf = uri_parts(reference)
    if rs is not None and rs.lower() == "urn":
        return reference
    if rs is not None:
        return uri_join(rs, ra, remove_dot_segments(rp), rq, rf)
    if ra is not None:
        return uri_join(bs, ra, remove_dot_segments(rp), rq, rf)
    if rp == "":
        return uri_join(bs, ba, bp, rq if rq is not None else bq, rf)
    if rp.startswith("/"):
        return uri_join(bs, ba, remove_dot_segments(rp), rq, rf)
    merged = "/" + rp if ba is not None and bp == "" else bp[:bp.rfind("/") + 1] + rp
    return uri_join(bs, ba, remove_dot_segments(merged), rq, rf)


def iri_to_uri(s):
    """RFC 3987 section 3.1: characters outside ASCII become their UTF-8 octets, percent-encoded."""
    return "".join(c if ord(c) < 128 else "".join("%%%02X" % b for b in c.encode("utf-8")) for c in s)


def _pct_normal(s):
    """RFC 3986 section 6.2.2.2: hex digits upper case, unreserved characters decoded."""
    out, i = [], 0
    while i < len(s):
        if s[i] == "%":
            c = chr(int(s[i + 1:i + 3], 16))
            out.append(c if c in _UNRESERVED else "%" + s[i + 1:i + 3].upper())
            i += 3
        else:
            out.append(s[i])
            i += 1
    return "".join(out)


def _lower_outside_pct(s):
    return re.sub(r"%[0-9A-F]{2}|[^%]+", lambda m: m.group(0) if m.group(0).startswith("%") else m.group(0).lower(), s)


def urn_normal(path):
    """RFC 8141 section 3.1, URN-equivalence: "urn" and the NID in lower case, the hex digits of a percent-encoding in
    upper case, and nothing else. A percent-encoded octet is not decoded, and the r-, q- and f-components do not count."""
    nid, colon, nss = path.partition(":")
    return "urn:" + (nid.lower() + colon if colon else "") + re.sub(r"%[0-9A-Fa-f]{2}", lambda m: m.group(0).upper(),
                                                                     nss if colon else nid)


def uri_normal(u):
    """RFC 3986 section 6.2.2 (case, percent-encoding, dot segments) and 6.2.3 for http, https, ws and wss (default
    port, empty path), with an empty fragment dropped, since a "$id" with an empty fragment names the same resource
    (JSON Schema 2020-12 core, section 8.2.1). A URN is compared as RFC 8141 section 3.1 says instead (urn_normal)."""
    scheme, authority, path, query, fragment = uri_parts(u)
    scheme = scheme.lower() if scheme is not None else None
    if scheme == "urn":
        return urn_normal(path)
    if authority is not None:
        userinfo, at, hostport = authority.rpartition("@")
        if hostport.startswith("["):
            close = hostport.find("]")
            host, port = hostport[:close + 1], hostport[close + 1:]
        else:
            colon = hostport.rfind(":")
            host, port = (hostport, "") if colon < 0 else (hostport[:colon], hostport[colon:])
        host = _lower_outside_pct(_pct_normal(host))
        port = "" if port in (":", ":" + _DEFAULT_PORT.get(scheme, "-")) else port
        authority = _pct_normal(userinfo) + at + host + port
    path = remove_dot_segments(_pct_normal(path)) if scheme is not None else _pct_normal(path)
    if scheme in _DEFAULT_PORT and authority is not None and path == "":
        path = "/"
    query = _pct_normal(query) if query is not None else None
    fragment = _pct_normal(fragment) if fragment else None
    return uri_join(scheme, authority, path, query, fragment)


_PCHAR = r"(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})"
_URN_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]:" + _PCHAR + r"(?:" + _PCHAR + r"|/)*")
_URN_COMPONENT = re.compile(_PCHAR + r"(?:" + _PCHAR + r"|[/?])*")


def urn_well_formed(authority, path, query):
    """RFC 8141 section 2: namestring = "urn" ":" NID ":" NSS [ "?+" r-component ] [ "?=" q-component ] (the fragment is
    looked at by the caller). NID is 2 to 32 letters, digits and hyphens that begins and ends with a letter or digit; NSS
    is one pchar and then pchar or "/"; an r-component and a q-component are each one pchar and then pchar, "/" or "?",
    so "?=" or "?+" with nothing after it is not a URN, and neither is a "?" followed by anything else. The r-component
    ends at the first "?=" (section 2.3.1)."""
    if authority is not None or not _URN_NAME.fullmatch(path):
        return False
    if query is None:
        return True
    if query.startswith("+"):
        r, sep, q = query[1:].partition("?=")
        return bool(_URN_COMPONENT.fullmatch(r)) and (not sep or bool(_URN_COMPONENT.fullmatch(q)))
    return query.startswith("=") and bool(_URN_COMPONENT.fullmatch(query[1:]))


def resource_reference(value):
    """A "$id" as a URI-reference, or None when it cannot identify a schema resource: not a string, not a URI-reference
    once mapped from an IRI, or with a non-empty fragment (2020-12 core 8.2.1). The last two are this reader's proposal."""
    if not isinstance(value, str):
        return None
    u = iri_to_uri(value)
    if not _ALLOWED.fullmatch(u):
        return None
    scheme, authority, path, query, fragment = uri_parts(u)
    if scheme is not None and not _SCHEME.fullmatch(scheme):
        return None
    if fragment:
        return None
    if scheme is not None and scheme.lower() == "urn" and not urn_well_formed(authority, path, query):
        return None  # RFC 8141 section 2: not a URN
    if any(c in (path + (query or "")) for c in "[]"):
        return None  # brackets only delimit an IP literal in the authority
    if authority is not None:
        hostport = authority.rpartition("@")[2]
        if "[" in authority or "]" in authority:
            if not re.fullmatch(r"\[[0-9A-Za-z:.%_~\-]+\](?::[0-9]*)?", hostport):
                return None
        elif ":" in hostport and not re.fullmatch(r"[0-9]*", hostport.rpartition(":")[2]):
            return None  # RFC 3986 section 3.2.3: port = *DIGIT
    return u


class Stop(Exception):
    def __init__(self, disposition, reason):
        super().__init__(reason)
        self.disposition, self.reason = disposition, reason


def resources(document, outer_dialect, problems, role):
    """The schema resources of one document, as (identity, dialect or None, declared, node), walking embedded
    resources in the supported dialect only. A misplaced or malformed declaration or identifier is recorded in problems.

    The identity of a resource is its "$id" resolved against the base URI of the resource around it and normalized:
    ("uri", absolute URI) once some "$id" on the way down has a scheme. The lab gives no retrieval URI, so above that
    the base is unknown and the identity is ("role", role, path under a stand-in base): a relative "$id" is compared
    within its own schema role only, and never aliases a resource of another role."""
    found = []

    def declared_dialect(node):
        if not isinstance(node, dict) or "$schema" not in node:
            return None, False
        v = node["$schema"]
        if not isinstance(v, str) or not URI.fullmatch(v):
            problems.append("malformed declaration")
            return None, True
        return v, True

    def identity(node, base, anchored):
        """(identity, base, anchored) for a node that may carry "$id"; the base of a malformed one is left as it was."""
        if not isinstance(node, dict) or "$id" not in node:
            return None, base, anchored
        ref = resource_reference(node["$id"])
        if ref is None:
            problems.append("malformed resource identifier")
            return None, base, anchored
        target = uri_resolve(base, ref)
        anchored = anchored or uri_parts(ref)[0] is not None
        normal = uri_normal(target)
        return (("uri", normal) if anchored else ("role", role, normal)), target, anchored

    def walk(node, dialect, at_root, base, anchored):
        if not isinstance(node, dict):
            return
        is_resource = at_root or isinstance(node.get("$id"), str)
        if is_resource and not at_root:
            own, declared = declared_dialect(node)
            here = own if declared else dialect
            key, base, anchored = identity(node, base, anchored)
            found.append((key, here, declared, node))
            dialect = here
        elif not is_resource and "$id" in node:
            problems.append("malformed resource identifier")  # a "$id" that is not a string (proposal)
        if not is_resource and "$schema" in node:
            problems.append("declaration outside a resource root")
        if dialect != KNOWN_DIALECT:
            return  # an unsupported dialect's keywords are not interpreted here
        for k in ONE:
            if k in node:
                walk(node[k], dialect, False, base, anchored)
        for k in MANY:
            if isinstance(node.get(k), list):
                for x in node[k]:
                    walk(x, dialect, False, base, anchored)
        for k in NAMED:
            if isinstance(node.get(k), dict):
                for x in node[k].values():
                    walk(x, dialect, False, base, anchored)

    root_key, root_base, root_anchored = (("role", role, uri_normal(ROLE_BASE)), ROLE_BASE, False)
    if isinstance(document, dict) and "$id" in document:
        key, base, anchored = identity(document, ROLE_BASE, False)
        if key is not None:
            root_key, root_base, root_anchored = key, base, anchored
    found.append((root_key, outer_dialect, None, document))
    walk(document, outer_dialect, True, root_base, root_anchored)
    return found


def evaluate(row):
    trace = []
    st = {"raw": "NOT_PERFORMED", "checks": "NOT_REACHED", "ran": False}

    def report(disposition, reason, result=None):
        rep = {"reason": reason, "evaluationPerformed": st["ran"], "rawOriginal": st["raw"], "originalChecks": st["checks"]}
        rep["status" if disposition in STATUS else "disposition"] = disposition
        if disposition == "DIVERGED":
            rep["candidateOutcome"], rep["candidateReason"] = result["outcome"], result["reasonCode"]
        return {"id": row.get("id"), "reportHex": canon(rep).hex(),
                "resultHex": None if result is None else canon(result).hex(), "trace": trace}

    try:
        # Step 1. The receipt's generic shape, the independently trusted bootstrap, the manifest's envelope.
        trace.append("receipt")
        try:
            receipt = identity_json(from_hex(row["receipt"]))
        except ValueError:
            raise Stop(GATE, "RECEIPT_INVALID")
        if (not isinstance(receipt, dict) or set(receipt) != RECEIPT_KEYS or not all(is_pin(receipt[k]) for k in DIGEST_KEYS)
                or not isinstance(receipt["outcome"], str) or receipt["outcome"] not in OUTCOME_REASON
                or not isinstance(receipt["reasonCode"], str)):
            raise Stop(GATE, "RECEIPT_INVALID")
        trace.append("bootstrap")
        boot = from_hex(row.get("bootstrapBytes"))
        trusted = row.get("trustedPin")
        if (row.get("bootstrapSource") not in ("independent-cache", "independent-resolver") or not is_pin(trusted)
                or boot is None or sha(boot) != trusted or row.get("bootstrapUsable", True) is not True
                or row.get("manifest") is None):
            raise Stop(HOLD, "BOOTSTRAP_UNAVAILABLE")
        trace.append("manifest")
        try:
            manifest = identity_json(from_hex(row["manifest"]))
        except ValueError:
            raise Stop(GATE, "PROFILE_SCHEMA_INVALID")
        deps_pins = manifest.get("dependencies") if isinstance(manifest, dict) else None
        if (not isinstance(manifest, dict) or set(manifest) != {"bootstrap", "dependencies", "schemaRoles", "evaluator"}
                or not isinstance(deps_pins, dict) or not isinstance(manifest["schemaRoles"], list)
                or not isinstance(manifest["evaluator"], str) or not is_pin(manifest["bootstrap"])
                or not all(is_pin(v) for v in deps_pins.values()) or deps_pins.get("bootstrap") != manifest["bootstrap"]
                or "spec" not in deps_pins
                or not all(isinstance(r, str) and r in deps_pins for r in manifest["schemaRoles"])):
            raise Stop(GATE, "PROFILE_SCHEMA_INVALID")
        # Step 2. The selected profile's identity, then agreement of the manifest's bootstrap pin with the trusted one.
        trace.append("profile-identity")
        if sha(canon(manifest)) != receipt["verificationProfileDigest"]:
            raise Stop(GATE, "SELECTED_PROFILE_DIGEST_MISMATCH")
        trace.append("bootstrap-agreement")
        if manifest["bootstrap"] != trusted:
            raise Stop(GATE, "BOOTSTRAP_PIN_MISMATCH")
        # Step 3. Every required dependency resolved and pinned, then candidate payload availability.
        trace.append("dependency-pins")
        given = {k: from_hex(v) for k, v in (row.get("deps") or {}).items()}
        missing = [k for k in deps_pins if given.get(k) is None]
        wrong = [k for k, pin in deps_pins.items() if given.get(k) is not None and sha(given[k]) != pin]
        if missing and wrong and row.get("reportOptIn") is True:
            raise Stop(HOLD, "REPORT_DEPENDENCY_PIN")  # the opted-in contract's selection inside one stage
        if missing:
            raise Stop(HOLD, "DEPENDENCY_UNAVAILABLE")
        if wrong:
            raise Stop(HOLD, "DEPENDENCY_DIGEST_MISMATCH")
        trace.append("descriptors")
        members = row.get("members")
        payloads = {k: from_hex(v) for k, v in (row.get("payloads") or {}).items()}
        enumerable = isinstance(members, list) and all(usable_locator(d) for d in members)
        if enumerable and any(d["status"] == "PRESENT" and payloads.get(d["id"]) is None for d in members):
            raise Stop(HOLD, "PRESENT_PAYLOAD_UNAVAILABLE")
        # Step 4. Profile capability first.
        trace.append("profile-capability")
        if row.get("capability") is not True or manifest["evaluator"] != "sha256-equals":
            raise Stop(HOLD, "UNSUPPORTED_PROFILE")
        # 4a. Decode every applicable authenticated schema document before any unsupported-dialect disposition.
        trace.append("schema-ingress")
        try:
            spec = dependency_json(given["spec"])
            documents = [(role, dependency_json(given[role])) for role in manifest["schemaRoles"]]
        except ValueError:
            raise Stop(GATE, "AUTHENTICATED_SCHEMA_INVALID")
        if (not isinstance(spec, dict) or not isinstance(spec.get("dialects"), dict)
                or any(spec.get(k) is not None and not is_pin(spec.get(k)) for k in ("rawOriginalDigest", "deliveryEvidenceDigest"))):
            raise Stop(GATE, "AUTHENTICATED_SCHEMA_INVALID")
        # 4b. Every resource's dialect, every invalid, unresolved or contradictory declaration or binding first.
        trace.append("dialect-bindings")
        bindings = spec["dialects"]
        problems = []
        if any(role not in manifest["schemaRoles"] for role in bindings):
            problems.append("binding names no applicable schema role")
        by_uri = {}
        all_dialects = []
        for role, document in documents:
            root_declared = isinstance(document, dict) and "$schema" in document
            root_value = document.get("$schema") if root_declared else None
            bound = bindings.get(role)
            if role in bindings and (not isinstance(bound, str) or not URI.fullmatch(bound)):
                problems.append("malformed binding")
            if root_declared:
                if not isinstance(root_value, str) or not URI.fullmatch(root_value):
                    problems.append("malformed declaration")
                    root_dialect = None
                elif role in bindings and root_value != bound:
                    problems.append("declaration and binding disagree")
                    root_dialect = None
                else:
                    root_dialect = root_value
            elif role in bindings and isinstance(bound, str) and URI.fullmatch(bound):
                root_dialect = bound
            else:
                problems.append("unresolved dialect")
                root_dialect = None
            if root_dialect is None:
                continue
            for key, dialect, _declared, node in resources(document, root_dialect, problems, role):
                all_dialects.append(dialect)
                if key is not None:
                    seen = by_uri.setdefault(key, [])
                    seen.append((dialect, canon_any(node)))
        for uri, entries in by_uri.items():
            if len({d for d, _ in entries}) > 1:
                problems.append("contradictory dialects for one resource")
            elif len({c for _, c in entries}) > 1:
                problems.append("one resource identifier for different content")
        if problems:
            raise Stop(GATE, "SCHEMA_DIALECT_INVALID")
        trace.append("dialect-capabilities")
        if any(d != KNOWN_DIALECT for d in all_dialects):
            raise Stop(HOLD, "UNSUPPORTED_DIALECT")
        if row.get("exactNumeric") is not True:
            raise Stop(HOLD, "NUMERIC_CAPABILITY_UNAVAILABLE")
        # 4c. Schemas under their dialects and the profile's constraint, then the receipt under the profile.
        trace.append("constraints")
        minima = [d.get("minLength", Decimal(0)) if isinstance(d, dict) else None for _, d in documents]
        if any(not isinstance(n, Decimal) or n < 0 or n != n.to_integral_value() for n in minima):
            raise Stop(GATE, "AUTHENTICATED_SCHEMA_INVALID")
        if any(n > len(manifest["evaluator"]) for n in minima):
            raise Stop(GATE, "PROFILE_CONSTRAINTS_INVALID")
        trace.append("receipt-profile")
        if receipt["reasonCode"] not in OUTCOME_REASON.values():
            raise Stop(GATE, "RECEIPT_PROFILE_INVALID")
        # 4d. A supplied original representation, the profile's raw and delivery requirements.
        trace.append("original")
        supplied = from_hex(row.get("originalHex"))
        raw_pin = spec.get("rawOriginalDigest")
        if supplied is None and raw_pin is not None:
            raise Stop(HOLD, "ORIGINAL_REPRESENTATION_REQUIRED")
        if supplied is not None:
            st["checks"] = "FAILED"
            try:
                original = identity_json(supplied)
            except ValueError:
                st["raw"] = "INGRESS_REJECTED"
                raise Stop(GATE, "ORIGINAL_SCHEMA_INVALID")
            st["raw"] = "INGRESS_PASSED"
            if raw_pin is not None and sha(supplied) != raw_pin:
                raise Stop(GATE, "ORIGINAL_RAW_DIGEST_MISMATCH")
            if not result_shape_ok(original):
                raise Stop(GATE, "ORIGINAL_SCHEMA_INVALID")
            if sha(canon(original)) != receipt["resultDigest"]:
                raise Stop(GATE, "ORIGINAL_RESULT_DIGEST_MISMATCH")
            if not projections_agree(receipt, original):
                raise Stop(GATE, "ORIGINAL_PROJECTION_MISMATCH")
            st["checks"] = "SUPPLIED_VALIDATED"
        delivery_pin = spec.get("deliveryEvidenceDigest")
        if delivery_pin is not None:
            delivery = from_hex(row.get("deliveryEvidenceHex"))
            if delivery is None:
                raise Stop(HOLD, "ORIGINAL_DELIVERY_EVIDENCE_REQUIRED")
            if sha(delivery) != delivery_pin:
                raise Stop(GATE, "ORIGINAL_DELIVERY_EVIDENCE_INVALID")
        # Step 5. Candidate claim and evidence closure.
        trace.append("candidate-closure")
        claim = row.get("claim")
        if not enumerable or len({d["id"] for d in members}) != len(members):
            raise Stop(GATE, "CLOSURE_INVALID")
        present = {d["id"] for d in members if d["status"] == "PRESENT"}
        if (not isinstance(claim, dict) or not any(d["id"] == claim.get("evidenceMember") for d in members)
                or set(payloads) != present
                or any(set(d) != ({"id", "status", "byteLength", "digest"} if d["status"] == "PRESENT" else {"id", "status"})
                       for d in members)):
            raise Stop(GATE, "CLOSURE_INVALID")
        for d in members:
            if d["status"] == "PRESENT":
                data = payloads[d["id"]]
                if str(len(data)) != d["byteLength"] or sha(data) != d["digest"]:
                    raise Stop(GATE, "PAYLOAD_IDENTITY_MISMATCH")
        # Steps 6 to 8. Identities, evaluation, the candidate result under the canonical-result contract.
        trace.append("evaluate")
        st["ran"] = True
        evidence = payloads.get(claim["evidenceMember"])
        observed = None if evidence is None else sha(evidence)
        outcome = "UNVERIFIABLE" if observed is None else ("VERIFIED" if observed == claim.get("expectedDigest") else "REFUTED")
        if row.get("fault") == "result-shape":
            candidate = {}
        else:
            candidate = {"schema": "rvr.canonical-result.v0", "evaluation": dict(claim, observedDigest=observed),
                         "outcome": outcome, "reasonCode": OUTCOME_REASON[outcome]}
        trace.append("candidate-result")
        if not result_shape_ok(candidate):
            raise Stop(EVAL_FAIL, "CANDIDATE_RESULT_INVALID")
        candidate_bytes = canon(candidate)
        # Step 9. The committed result: a supplied original was validated in 4d; an absent one meets the candidate here.
        trace.append("result-comparison")
        match = sha(candidate_bytes) == receipt["resultDigest"]
        if supplied is None and not match:
            st["checks"] = "NO_MATCHING_WITNESS"
            return report("DIVERGED", "RESULT_DIGEST_DIVERGED_ORIGINAL_UNVALIDATED", candidate)
        if supplied is None:
            trace.append("reconstructed-checks")
            witness = identity_json(candidate_bytes)
            if not result_shape_ok(witness) or not projections_agree(receipt, witness):
                st["checks"] = "FAILED"
                raise Stop(GATE, "ORIGINAL_PROJECTION_MISMATCH")
            st["checks"] = "MATCHING_WITNESS_VALIDATED"
        # Step 10. All four identities.
        trace.append("final-identities")
        if (match and sha(canon(claim)) == receipt["claimDigest"] and sha(canon(members)) == receipt["evidenceSetDigest"]):
            return report("REPRODUCED", "IDENTICAL", candidate)
        return report("DIVERGED", "IDENTITY_DIVERGED", candidate)
    except Stop as s:
        return report(s.disposition, s.reason)


def canon_any(node):
    """A comparable spelling of a schema node, numbers included (schema documents are not identity-bearing)."""
    return json.dumps(node, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def main(argv):
    if len(argv) != 1:
        print(__doc__.strip().splitlines()[-1].strip())
        return 2
    rows = json.load(open(argv[0], encoding="utf-8"))
    print(json.dumps([evaluate(r) for r in rows], separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
