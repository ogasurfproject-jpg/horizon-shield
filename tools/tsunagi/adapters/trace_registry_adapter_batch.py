#!/usr/bin/env python3
"""TSUNAGI batch adapter for the TRACE registry's own adapter for its portable verifier corpus (parse
"batch_trace_referee").

    python3 -I -B trace_registry_adapter_batch.py <trace-registry checkout> <in.json> <out.json>

Reads a group of the registry's corpus as the board writes it (tools/tsunagi/trace_corpus.py). For each case it runs the
checkout's own adapter, tools/conformance_adapter.py, once, from the checkout's root as the corpus's README runs it, with the
interpreter's environment variables and user site ignored, and hands it on standard input what the registry's own runner
(tools/run_verifier_corpus.py) hands it: json.dumps({"id", "operation", "input"}), with no expectation. It reads the reply as
that runner does: exactly {"id": <the same id>, "accepted": <a JSON Boolean>}, nothing else, no member name used twice. That
Boolean is the answer, {"value": true} or {"value": false}. A non-zero exit, a reply of any other shape, or no exit within 20
seconds (the runner allows five; a shared CI machine can be slower) is that case's {"error": ...}, never a refusal, as the
corpus's README says of crashes and malformed output. It judges nothing else: the board compares every answer with the
corpus.
"""
import json
import os
import subprocess
import sys

TIMEOUT = 20


def _once(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("the reply uses the member name %r twice" % k)
        out[k] = v
    return out


def _no_constant(token):
    raise ValueError("the reply holds the non-finite constant %s" % token)


def reply(case_id, stdout):
    """The adapter's verdict, or ValueError for a reply the registry's runner would not take."""
    r = json.loads(stdout, object_pairs_hook=_once, parse_constant=_no_constant)
    if not isinstance(r, dict) or set(r) != {"id", "accepted"} or r["id"] != case_id or type(r["accepted"]) is not bool:
        raise ValueError("the reply is not exactly {\"id\": %s, \"accepted\": true or false}" % json.dumps(case_id))
    return r["accepted"]


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[3].strip(), file=sys.stderr)
        return 2
    impl, inp, outp = argv
    root = os.path.abspath(impl)
    cmd = [sys.executable, "-E", "-s", "-B", os.path.join("tools", "conformance_adapter.py")]
    out = {}
    for c in json.load(open(inp, encoding="utf-8"))["cases"]:
        request = json.dumps({"id": c["id"], "operation": c["operation"], "input": c["input"]})
        try:
            p = subprocess.run(cmd, cwd=root, input=request, capture_output=True, text=True, timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            out[c["id"]] = {"error": "no exit within %d seconds" % TIMEOUT}
            continue
        if p.returncode != 0:
            out[c["id"]] = {"error": "exit %d: %s" % (p.returncode, (p.stderr or p.stdout).strip()[-200:])}
            continue
        try:
            out[c["id"]] = {"value": reply(c["id"], p.stdout)}
        except ValueError as e:
            out[c["id"]] = {"error": "%s (%s)" % (str(e)[:160], p.stdout.strip()[:80])}
    with open(outp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
