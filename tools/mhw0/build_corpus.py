#!/usr/bin/env python3
"""build_corpus.py: the TSUNAGI board's MHW-0 corpus, from the draft's own example at one commit.

The corpus is not kept in this repository: it holds the window's bytes (both ledgers' entries as served). The board
builds it in each run from the author's repository at the pinned commit (tools/tsunagi/mhw_corpus.py) and checks the
result against the sha256 pinned there. Run by hand, it writes the corpus to a path you name, to keep elsewhere.

  build_corpus.py <example dir> <commit> <out.json>

<example dir> is examples/mutual-head-witness of babyblueviper1/preaction-governance-conformance checked out at <commit>
(its SHA256SUMS must hold for every file taken); the repository's LICENSE (MIT) two levels up is carried in the corpus
whole, beside the data it covers.

The corpus keeps, once (base), the example's three data files, its peers.json and the collision declarations peers.json
names (A.declaration_files, A's signed events as the example carries them), each under its base name. For each case of the
example's vectors.json it keeps the lines that case changes, drops or adds (edits), with the case's expected failed ids
(expect_fail) as the vectors give them. The mutations are made here from each vector's op and arguments, as this file
reads them; a test key's signature is made with the vector's seed (key = SHA-256 of the seed), so the bytes need not be
the author's, only the case. Before it writes, the build runs tools/mhw0/mhw_reader.py on every case and prints both
answers; it does not refuse a case on which the reader differs: that is what the board is for.
"""
import copy
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mhw_reader as R  # noqa: E402

ph = R.ph
_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
DATA = ("jidec_entries_400_505.jsonl", "invinoveritas_holds_of_jidec.jsonl", "invinoveritas_chain_281_561.jsonl")
PEERS = R.FILES["peers"]
SCHEMA = "hs-tsunagi-mhw-corpus-v1"


def sign(msg, seed):
    """BIP-340 signing with zero aux randomness; the key is SHA-256 of the seed. -> (x-only pubkey hex, signature hex)"""
    sk = int.from_bytes(hashlib.sha256(seed.encode()).digest(), "big") % _N
    P = ph._mul(ph._G, sk)
    d = sk if P[1] % 2 == 0 else _N - sk
    px = P[0].to_bytes(32, "big")
    t = (d ^ int.from_bytes(ph._tagged("BIP0340/aux", bytes(32)), "big")).to_bytes(32, "big")
    k0 = int.from_bytes(ph._tagged("BIP0340/nonce", t + px + msg), "big") % _N
    Rp = ph._mul(ph._G, k0)
    k = k0 if Rp[1] % 2 == 0 else _N - k0
    rx = Rp[0].to_bytes(32, "big")
    e = int.from_bytes(ph._tagged("BIP0340/challenge", rx + px + msg), "big") % _N
    return px.hex(), (rx + ((k + e * d) % _N).to_bytes(32, "big")).hex()


def resign(ev, seed):
    ev["pubkey"] = sign(bytes(32), seed)[0]
    ev["id"] = ph.nip01_id(ev)
    ev["sig"] = sign(bytes.fromhex(ev["id"]), seed)[1]


def compact(o):
    return json.dumps(o, ensure_ascii=False, separators=(",", ":"))


def hold_body(ev):
    return json.loads(json.loads(ev["content"])["body"])


def mutate(rows, m, decl_names):
    """rows: {file: [[original line index or None, row object]]}, changed in place."""
    op = m["op"]
    B, H, C = rows[DATA[0]], rows[DATA[1]], rows[DATA[2]]
    if op in ("b_entry_field", "b_entry_created_at"):
        slot = next(s for s in B if s[1]["n"] == m["n"])
        e = json.loads(slot[1]["served_bytes"])
        if op == "b_entry_created_at":
            e["created_at"] = m["value"].replace("Z", ".000Z") if "." not in m["value"] else m["value"]
        else:
            rec = json.loads(e["record_canonical"])
            h = rec["heads"][0]
            if m["field"] == "event_head_hash":
                ev = json.loads(h["event"])
                c = json.loads(ev["content"])
                c["head_hash"] = m["value"]
                ev["content"] = compact(c)
                h["event"] = compact(ev)
            elif m["field"] == "head_entry":
                h["entry"] = m["value"]
            else:
                raise ValueError("field " + m["field"])
            e["record_canonical"] = R.canon(rec)
            e["claim_sha256"] = R.sha(e["record_canonical"])  # B recomputes its claim hash
        slot[1] = dict(slot[1], served_bytes=compact(e))
    elif op == "a_drop_holds":
        H[:] = [s for s in H if hold_body(s[1])["n"] not in m["ns"]]
    elif op == "a_hold_body_byte":
        ev = H[m["i"]][1]
        c = json.loads(ev["content"])
        if m["from"] not in c["body"]:
            raise ValueError("a_hold_body_byte: the body has no " + m["from"])
        c["body"] = c["body"].replace(m["from"], m["to"], 1)
        ev["content"] = compact(c)
    elif op == "a_hold_resign":
        resign(H[m["i"]][1], m["seed"])
    elif op == "a_hold_claims_other_n":
        ev = H[m["i"]][1]
        donor = hold_body(H[m["donor"]][1])
        c = json.loads(ev["content"])
        hb = json.loads(c["body"])
        hb["head"] = hb["prev_entry_sha256"] = donor["head"]
        hb["entry_sha256"] = R.b_marker(hb["n"], donor["head"])
        c["body"] = json.dumps(hb, indent=2, ensure_ascii=False)
        c["body_hash"] = R.sha(c["body"])
        ev["content"] = compact(c)
        resign(ev, m["seed"])
    elif op == "a_decl_resign":
        resign(rows[decl_names[m["i"]]][0][1], m["seed"])
    elif op == "a_chain_dup":
        n = m["entry"]
        prev = next(s[1] for s in C if s[1]["entry"] == n - 1)["head_hash"]
        ch = R.sha("mhw0-board-dup-%d" % n)
        C.append([None, {"class": "ledger-entry", "entry": n, "type": "dup", "content_hash": ch, "prev_head_hash": prev,
                         "head_hash": R.sha(ch + "|" + prev)}])
    else:
        raise ValueError("unknown op " + op)


def lines_of(text):
    return [x for x in text.split("\n") if x.strip()]


def edits(base_lines, before, after):
    """The edit of one file: {"set": {index: line}, "drop": [index], "add": [line]}, only the keys that are not empty."""
    kept = {s[0]: s[1] for s in after if s[0] is not None}
    e = {"set": {str(i): compact(kept[i]) for i in sorted(kept) if kept[i] != before[i]},
         "drop": [i for i in range(len(base_lines)) if i not in kept],
         "add": [compact(s[1]) for s in after if s[0] is None]}
    return {k: v for k, v in e.items() if v}


def apply(base_text, e):
    """A case's file from the base file and its edit (the board does the same, mhw_corpus.py)."""
    ls = lines_of(base_text)
    for i, line in e.get("set", {}).items():
        ls[int(i)] = line
    drop = set(e.get("drop", []))
    ls = [x for i, x in enumerate(ls) if i not in drop] + list(e.get("add", []))
    return "".join(x + "\n" for x in ls)


def build(ex, commit, report=None):
    """The corpus's bytes, made in memory; nothing is written. ValueError when a source does not hold. report: called
    with one line per case comparing mhw_reader's answer with the vector's (mhw_reader is then run on every case)."""
    sums = {}
    with open(os.path.join(ex, "SHA256SUMS"), encoding="utf-8") as f:
        for line in f:
            h, name = line.split()
            sums[name.lstrip("*")] = h
    peers = json.loads(open(os.path.join(ex, PEERS), encoding="utf-8").read())
    decl_rel = list(peers["A"]["declaration_files"])
    decl_names = [os.path.basename(x) for x in decl_rel]
    taken = [("data/" + n, n) for n in DATA] + [(PEERS, PEERS)] + list(zip(decl_rel, decl_names))
    base, src = {}, {}
    for rel, name in taken + [("vectors.json", None), ("SPEC.md", None), ("check_mhw.py", None)]:
        raw = open(os.path.join(ex, rel), "rb").read()
        src[rel] = hashlib.sha256(raw).hexdigest()
        if sums.get(rel) != src[rel]:
            raise ValueError(rel + " does not match the example's SHA256SUMS")
        if name is not None:
            base[name] = raw.decode("utf-8")
    vec = json.loads(open(os.path.join(ex, "vectors.json"), encoding="utf-8").read())
    lined = list(DATA) + decl_names
    parsed = {f: [[i, json.loads(x)] for i, x in enumerate(lines_of(base[f]))] for f in lined}
    cases = []
    for c in vec["cases"]:
        rows = copy.deepcopy(parsed)
        for m in c["mutations"]:
            mutate(rows, m, decl_names)
        ed = {f: edits(lines_of(base[f]), [r for _, r in parsed[f]], rows[f]) for f in lined}
        ed = {f: e for f, e in ed.items() if e}
        want = sorted(c["expect_fail"])
        if report is not None:
            mine = R.ids(R.check(R.window({f: apply(base[f], ed.get(f, {})) for f in base})))
            report("%-4s expect %s  mhw_reader %s%s" % (c["id"], want, mine, "" if mine == want else "  (differs)"))
        cases.append({"name": c["id"], "what": c.get("what", ""), "mutations": c["mutations"], "edits": ed,
                      "expect_fail": want})
    doc = {"schema": SCHEMA, "corpus": "mhw-0-" + commit[:7],
           "source": {"repo": "https://github.com/babyblueviper1/preaction-governance-conformance", "commit": commit,
                      "path": "examples/mutual-head-witness", "sha256": src, "declaration_files": decl_names},
           "license": open(os.path.join(ex, "..", "..", "LICENSE"), encoding="utf-8").read(),
           "base": base, "cases": cases}
    return (json.dumps(doc, ensure_ascii=True, indent=1, sort_keys=True) + "\n").encode("ascii")


def main(ex, commit, out):
    data = build(ex, commit, print)
    with open(out, "wb") as f:
        f.write(data)
    print("wrote %s sha256 %s (keep it outside this repository: it holds the window's bytes)" % (
        out, hashlib.sha256(data).hexdigest()))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 4:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(*sys.argv[1:]))
