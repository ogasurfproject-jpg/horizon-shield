#!/usr/bin/env python3
"""The BLS12-381 code drand_beacon.mjs uses, vendored from npm so that nenrin-verify keeps no dependencies.

    python3 -I vendor_noble.py --tarballs DIR      write vendor/noble/ from curves-1.9.7.tgz and hashes-1.8.0.tgz in DIR
    python3 -I vendor_noble.py --check DIR         exit 1 unless vendor/noble/ is what those tarballs give
    python3 -I vendor_noble.py --fetch DIR         GET the two tarballs from registry.npmjs.org into DIR (CI)

The tarballs must have the sha512 npm published for them (PACKAGES). Only the files bls12-381.js reaches by import are
taken, from each package's esm/ directory, with each package's LICENSE (MIT). The edits: an import of
"@noble/hashes/<x>" becomes the relative path of the vendored file, since the package is not installed; and the
comment edits in COMMENT_EDITS (a usage example's private key in bls12-381.js). VENDORED.json
names every file with the sha256 of the original and of the vendored bytes, and the edit made.
"""
import base64, hashlib, io, json, os, re, sys, tarfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PACKAGES = {
    "curves": {"name": "@noble/curves", "version": "1.9.7", "license": "MIT",
               "tarball": "https://registry.npmjs.org/@noble/curves/-/curves-1.9.7.tgz",
               "integrity": "sha512-gbKGcRUYIjA3/zCCNaWDciTMFI0dCkvou3TL8Zmy5Nc7sJ47a0jtOeZoTaMxkuqRo9cRhjOdZJXegxYE5FN/xw==",
               "repository": "https://github.com/paulmillr/noble-curves"},
    "hashes": {"name": "@noble/hashes", "version": "1.8.0", "license": "MIT",
               "tarball": "https://registry.npmjs.org/@noble/hashes/-/hashes-1.8.0.tgz",
               "integrity": "sha512-jCs9ldd7NwzpgXDIf6P3+NrHh9/sD6CQdxHyjQI+h/6rDNo88ypBxxz45UDuZHz9r3tNz7N/VInSVoVdtXEI4A==",
               "repository": "https://github.com/paulmillr/noble-hashes"},
}
ENTRY = ("curves", "bls12-381.js")
# Edits besides the import paths: (package, file) -> [(pattern of the one line, its replacement, why)]. Comments only.
# The original line is recorded by sha256, not quoted, so that this file and VENDORED.json carry no key either.
COMMENT_EDITS = {
    ("curves", "esm/bls12-381.js"): [(
        r" \* const privateKey = '[0-9a-f]{64}';",
        " * const privateKey = '<32 bytes as hex>';",
        "the usage example in a comment carries a 64-hex private key, which the repository's secret scan would stop on")],
}
IMPORT = re.compile(r'''((?:^|\n)\s*(?:import|export)\s[^;]*?from\s*)(['"])([^'"]+)\2|((?:^|\n)\s*import\s*)(['"])([^'"]+)\5''')


def dirname(pkg):
    return "%s-%s" % (pkg, PACKAGES[pkg]["version"])


def tarball(d, pkg):
    p = os.path.join(d, dirname(pkg) + ".tgz")
    b = open(p, "rb").read()
    got = "sha512-" + base64.b64encode(hashlib.sha512(b).digest()).decode()
    if got != PACKAGES[pkg]["integrity"]:
        raise SystemExit("%s does not have the integrity npm published (%s)" % (p, got))
    t = tarfile.open(fileobj=io.BytesIO(b), mode="r:gz")
    return {m.name[len("package/"):]: t.extractfile(m).read() for m in t.getmembers() if m.isfile() and m.name.startswith("package/")}


def strip_comments(src):
    src = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), src, flags=re.S)
    return "\n".join("" if l.lstrip().startswith("//") else l for l in src.split("\n"))


def resolve_hashes(files, spec):
    """'@noble/hashes/<x>' -> the esm path the package's exports name"""
    ex = json.loads(files["hashes"]["package.json"])["exports"]
    key = "./" + spec[len("@noble/hashes/"):]
    t = ex.get(key) or ex.get(key + ".js")
    t = t.get("import") or t.get("default") if isinstance(t, dict) else t
    if not (isinstance(t, str) and t.startswith("./esm/")):
        raise SystemExit("cannot resolve %s" % spec)
    return t[len("./"):]


def build(d):
    files = {pkg: tarball(d, pkg) for pkg in PACKAGES}
    out, record, todo, seen = {}, [], [(ENTRY[0], "esm/" + ENTRY[1])], set()
    while todo:
        pkg, rel = todo.pop()
        if (pkg, rel) in seen:
            continue
        seen.add((pkg, rel))
        orig = files[pkg][rel]
        src = orig.decode("utf-8")
        live = strip_comments(src)
        edits, new = [], src
        for m in IMPORT.finditer(live):
            spec = m.group(3) or m.group(6)
            if spec.startswith("@noble/hashes/"):
                target = resolve_hashes(files, spec)
                todo.append(("hashes", target))
                here = os.path.dirname(os.path.join(dirname(pkg), rel))
                relpath = os.path.relpath(os.path.join(dirname("hashes"), target), here)
                if not relpath.startswith("."):
                    relpath = "./" + relpath
                q = m.group(2) or m.group(5)
                old_s, new_s = q + spec + q, q + relpath + q
                if new.count(old_s) < 1 and new.count(new_s) < 1:
                    raise SystemExit("import %s not found in %s" % (spec, rel))
                new = new.replace(old_s, new_s)
                if {"from": spec, "to": relpath} not in edits:
                    edits.append({"from": spec, "to": relpath})
            elif spec.startswith("."):
                todo.append((pkg, os.path.normpath(os.path.join(os.path.dirname(rel), spec))))
            else:
                raise SystemExit("%s imports %s, which is not vendored" % (rel, spec))
        for pat, rep, why in COMMENT_EDITS.get((pkg, rel), []):
            hits = [l for l in new.split("\n") if re.fullmatch(pat, l)]
            if len(hits) != 1:
                raise SystemExit("comment to edit not found once in %s" % rel)
            new = new.replace(hits[0], rep)
            edits.append({"from_sha256": hashlib.sha256(hits[0].encode("utf-8")).hexdigest(), "to": rep.strip(), "why": why})
        b = new.encode("utf-8")
        path = os.path.join(dirname(pkg), rel)
        out[path] = b
        record.append({"path": path, "package": PACKAGES[pkg]["name"], "version": PACKAGES[pkg]["version"],
                       "source": "package/" + rel, "sha256_original": hashlib.sha256(orig).hexdigest(),
                       "sha256_vendored": hashlib.sha256(b).hexdigest(), "edits": sorted(edits, key=lambda e: e.get("from", ""))})
    for pkg in PACKAGES:
        lic = files[pkg]["LICENSE"]
        out[os.path.join(dirname(pkg), "LICENSE")] = lic
        record.append({"path": os.path.join(dirname(pkg), "LICENSE"), "package": PACKAGES[pkg]["name"],
                       "version": PACKAGES[pkg]["version"], "source": "package/LICENSE",
                       "sha256_original": hashlib.sha256(lic).hexdigest(), "sha256_vendored": hashlib.sha256(lic).hexdigest(),
                       "edits": []})
    v = {"schema": "nenrin-verify-js-vendored-v0", "why": "BLS12-381 for drand_beacon.mjs, so that the package keeps no "
         "dependencies. Taken from the npm tarballs below, checked against the integrity npm published; only the files "
         "bls12-381.js reaches by import, and the edits named per file (import paths, and one usage example's key in a comment).",
         "packages": [dict(PACKAGES[p], directory=dirname(p)) for p in PACKAGES],
         "files": sorted(record, key=lambda r: r["path"])}
    out["VENDORED.json"] = (json.dumps(v, indent=1, sort_keys=True) + "\n").encode()
    return out


def tree():
    have = {}
    for root, _, fs in os.walk(HERE):
        for f in fs:
            p = os.path.relpath(os.path.join(root, f), HERE)
            if p != os.path.basename(__file__):
                have[p] = open(os.path.join(root, f), "rb").read()
    return have


def main(a):
    if len(a) == 2 and a[0] == "--fetch":
        os.makedirs(a[1], exist_ok=True)
        for pkg, p in PACKAGES.items():
            with urllib.request.urlopen(p["tarball"], timeout=60) as r:
                open(os.path.join(a[1], dirname(pkg) + ".tgz"), "wb").write(r.read())
        for pkg in PACKAGES:
            tarball(a[1], pkg)
        print("fetched both tarballs; integrity holds")
        return 0
    if len(a) == 2 and a[0] == "--check":
        want, have = build(a[1]), tree()
        bad = sorted(set(want) ^ set(have)) + sorted(p for p in want if p in have and want[p] != have[p])
        print("vendor/noble is what the tarballs give (%d files)" % len(want) if not bad else "vendor/noble differs: %s" % bad)
        return 0 if not bad else 1
    if len(a) == 2 and a[0] == "--tarballs":
        for p, b in build(a[1]).items():
            q = os.path.join(HERE, p)
            os.makedirs(os.path.dirname(q), exist_ok=True)
            with open(q + ".tmp", "wb") as f:
                f.write(b)
            os.replace(q + ".tmp", q)
        print("wrote vendor/noble")
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
