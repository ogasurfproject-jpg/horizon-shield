"""TSUNAGI bridge for YORIAI's Python reference implementation (github.com/ogasurfproject-jpg/yoriai, python/).

    python3 yoriai_batch.py <YORIAI checkout> <in.json> <out.json>

Reads a batch the board wrote (tools/tsunagi/yoriai_corpus.py), calls YORIAI's own functions the way its vectors/check_*.py
do, and writes {vector name: {"value": ...}} or {"error": ...} for every vector. It judges nothing: the board compares.
"""
import hashlib
import json
import os
import sys


def main(impl, inp, outp):
    sys.path.insert(0, os.path.join(os.path.abspath(impl), "python"))
    b = json.load(open(inp, encoding="utf-8"))
    out = {}

    def put(name, f):
        try:
            out[name] = {"value": f()}
        except Exception as e:  # an exception is that vector's answer, not the run's end
            out[name] = {"error": "%s: %s" % (type(e).__name__, str(e)[:200])}

    corpus = b["corpus"]
    if corpus in ("yoriai-measure-v2", "yoriai-measure-v2-0.16.5"):
        import yoriai_measure as ym
        for v in b["vectors"]:
            put(v["id"], lambda v=v: ym.measure(v["input"]))
    elif corpus in ("yoriai-log-v1", "yoriai-log-v1-0.16.2", "yoriai-log-v1-0.16.5", "yoriai-log-v1-0.16.6"):
        import afterai_core as ac
        import yoriai_log as yl
        real = [a["address"].lower() for a in b["real_attestors"]["attestors"]]   # what yoriai_witness.load_attestors gives
        for v in b["canonical"]:
            def canon(v=v):
                c = yl.canonical(v["value"])
                return {"canonical": c.decode("utf-8"), "sha256": yl.sha256(c).hex()}
            put(v["id"], canon)
        cm = b["commitment"]

        def commitment():
            norm = yl.normalized_input(cm["input"])
            return {"normalized": norm, "input_commitment": yl.commitment(cm["salt"], norm)}
        put(cm["id"], commitment)
        t = b["tree"]
        leaves = [yl.leaf_hash(x) for x in t["bodies"]]
        put(t["leaf_hashes"], lambda: [x.hex() for x in leaves])
        for v in t["roots"]:
            put(v["id"], lambda v=v: yl.mth(leaves[:v["size"]]).hex())
        for v in t["inclusion"]:
            put(v["id"], lambda v=v: {
                "path": [x.hex() for x in yl.inclusion_path(v["index"], leaves[:v["size"]])],
                "verifies": bool(yl.verify_inclusion(v["index"], v["size"], leaves[v["index"]],
                                                     [bytes.fromhex(x) for x in v["path"]], bytes.fromhex(v["root"])))})
        for v in t["consistency"]:
            put(v["id"], lambda v=v: {
                "proof": [x.hex() for x in yl.consistency_proof(v["first"], leaves[:v["second"]])],
                "verifies": bool(yl.verify_consistency(v["first"], v["second"], bytes.fromhex(v["first_root"]),
                                                       bytes.fromhex(v["second_root"]), [bytes.fromhex(x) for x in v["proof"]]))})
        nodes, at = {}, {}
        get = lambda lv, i: nodes[(lv, i)]  # noqa: E731
        try:
            for pos, leaf in enumerate(leaves):   # the tree over stored nodes, one leaf at a time, as the service builds it
                for level, idx, h in yl.appended_nodes(pos, leaf, get):
                    nodes[(level, idx)] = h
                at[pos + 1] = yl.root_at(pos + 1, get).hex()
        except Exception as e:
            at["error"] = "%s: %s" % (type(e).__name__, str(e)[:200])

        def node_root(v):
            if v["size"] in at:
                return at[v["size"]]
            raise RuntimeError(at.get("error", "no root at size %d" % v["size"]))
        for v in t["nodes_roots"]:
            put(v["id"], lambda v=v: node_root(v))
        for v in t["nodes_inclusion"]:
            put(v["id"], lambda v=v: [x.hex() for x in yl.inclusion_path_at(v["index"], v["size"], get)])
        for v in t["nodes_consistency"]:
            put(v["id"], lambda v=v: [x.hex() for x in yl.consistency_proof_at(v["first"], v["second"], get)])
        for v in b["receipts"]:
            att = real if v["attestors"] == "real" else v["attestors"]
            # from v0.16.6: "real" is the enclaves of the attestors file, with their roots, as vectors/check_log_python.py
            # loads them (yoriai_witness.load_enclaves); an older checkout's check_receipt takes no enclaves
            enc = (b["real_enclaves"],) if v.get("enclaves") == "real" else ()
            put(v["id"], lambda v=v, att=att, enc=enc: [[n, ok] for n, ok, _ in yl.check_receipt(v["receipt"], v["key"], v["request"],
                                                                                                v["answer"], None, att, *enc)])
        o = b["ots"]
        for v in o["real"]:
            def real_ots(v=v):
                data = ac.unb64(v["ots"])
                d, n = yl.ots_parse_file(data)
                return {"digest": d.hex(), "walk": [[k, w, m.hex()] for k, w, m in yl.ots_walk(n)],
                        "same_bytes": yl.ots_file(d, n) == data}
            put(v["id"], real_ots)

        def joined():
            dig = bytes.fromhex(o["calendar"]["digest"])
            node = yl.ots_new(dig)
            for a in o["calendar"]["answers"]:
                yl.ots_merge(node, yl.ots_calendar_answer(ac.unb64(a), dig))
            return ac.b64(yl.ots_file(dig, node))
        put(o["calendar"]["id"], joined)

        def upgraded():
            up = o["upgrade"]
            d, n = yl.ots_parse_file(ac.unb64(up["pending"]))
            yl.ots_upgrade(n, lambda url: ac.unb64(up["calendars_answer"][url]) if url in up["calendars_answer"] else None)
            return {"ots": ac.b64(yl.ots_file(d, n)), "walk": [[k, w, m.hex()] for k, w, m in yl.ots_walk(n)]}
        put(o["upgrade"]["id"], upgraded)
        s = b["signatures"]
        seed = bytes.fromhex(s["seed_hex"])
        put(s["head_id"], lambda: {"sig": yl.sign(seed, yl.head_payload(s["head"])),
                                   "verifies": bool(yl.check_sig(yl.head_payload(s["head"]), s["head_sig"], s["public_key"])[0])})
        put(s["receipt_id"], lambda: {"sig": yl.sign(seed, yl.receipt_payload(s["receipt"])),
                                      "verifies": bool(yl.check_sig(yl.receipt_payload(s["receipt"]), s["receipt_sig"],
                                                                    s["public_key"])[0])})
        for v in b.get("publications", []):   # in the vector file from v0.16.2 on, as vectors/check_log_python.py calls it
            put(v["id"], lambda v=v: [[n, ok] for n, ok, _ in yl.check_publication(v["publication"], v["proof"], v["key"])])
    elif corpus in ("yoriai-witness-v1", "yoriai-witness-v1-0.16.5", "yoriai-witness-v1-0.16.6", "yoriai-witness-v1-0.16.7"):
        import yoriai_witness as yw
        real = [a["address"].lower() for a in b["real_attestors"]["attestors"]]
        test = [b["test_attestor"]]
        for v in b["keccak256"]:
            put(v["id"], lambda v=v: "0x" + yw.keccak256(bytes.fromhex(v["input"][2:])).hex())
        for v in b["recover"]:
            def recover(v=v):
                try:
                    return yw.recover_address(yw.eip191_digest(v["message"]), bytes.fromhex(v["signature"][2:]))
                except Exception:   # the check reads a signature it cannot recover as no address
                    return None
            put(v["id"], recover)
        for v in b["jcs"]:
            put(v["id"], lambda v=v: yw.jcs(v["value"]))
        for v in b["cases"]:
            att = real if v["attestors"] == "real" else test
            put(v["id"], lambda v=v, att=att: [[n, ok] for n, ok, _ in yw.check_witness(v["record"], att, v["expect"],
                                                                                       v["endpoints"])["checks"]])
        for v in b["reports"]:
            att = test if v["attestors"] == "test" else (real if v["attestors"] == "real" else v["attestors"])
            put(v["id"], lambda v=v, att=att: yw.witness_report(v["witnesses"], v["votes"], att, v["endpoints"]))

        # from v0.16.6, as vectors/check_witness_python.py calls them: the service witnessed (WITNESS.md, section 12), then
        # attestors in an enclave (section 13). The board hands each record with the attestors and enclave entries the
        # check gives it.
        def service(v, **kw):
            res = yw.check_service_witness(v["record"], v["attestors"], endpoint=v["endpoint"], **kw)
            return {"checks": [[n, ok] for n, ok, _ in res["checks"]], "finding": res["finding"]}
        for v in b.get("service", []):
            put(v["id"], lambda v=v: service(v))
        for v in b.get("sha2", []):   # the check computes the SHA-2 known answers with Python's hashlib
            put(v["id"], lambda v=v: hashlib.new(v["alg"], bytes.fromhex(v["input"])).hexdigest())

        def pss(v):
            import yoriai_enclave as ye
            return ye.rsa_pss_verify(int(v["n"], 16), int(v["e"], 16), v["alg"], bytes.fromhex(v["message"]),
                                     bytes.fromhex(v["signature"]), v["salt"])
        for v in b.get("pss", []):
            put(v["id"], lambda v=v: pss(v))

        def enclave(v):
            if v["kind"] == "service":
                return service(v, enclaves=v["enclaves"])
            res = yw.check_witness(v["record"], v["attestors"], v["expect"], v["endpoints"], enclaves=v["enclaves"])
            return [[n, ok] for n, ok, _ in res["checks"]]
        for v in b.get("enclave", []):
            put(v["id"], lambda v=v: enclave(v))
    elif corpus in ("yoriai-select-v1", "yoriai-select-v1-0.16.5"):
        import yoriai_select as ys
        for v in b["vectors"]:
            put(v["id"], lambda v=v: ys.select(v["input"]))
    elif corpus in ("yoriai-convert-v1", "yoriai-convert-v1-0.16.4", "yoriai-convert-v1-0.16.5"):
        import yoriai_convert as ycv
        for v in b["vectors"]:
            def convert(v=v):
                o = v["options"]
                try:
                    if v["format"] == "promptfoo":
                        return {"result": ycv.from_promptfoo(v["input"], o.get("question_var"))}
                    if v["format"] == "deepeval":   # from v0.16.4 (yoriai-convert-v1-0.16.4)
                        return {"result": ycv.from_deepeval(v["input"])}
                    return {"result": ycv.from_inspect(v["input"], o.get("scorers"))}
                except ValueError as e:   # the conversion's own refusal: its text is that vector's answer (vectors/check_convert_python.py)
                    return {"error": str(e)}
            put(v["id"], convert)
    else:
        raise SystemExit("unknown corpus %r" % corpus)
    with open(outp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__.strip().splitlines()[2].strip())
    main(*sys.argv[1:])
