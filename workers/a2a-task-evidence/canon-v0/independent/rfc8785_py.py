# SPDX-License-Identifier: Apache-2.0
"""Trail of Bits' rfc8785 (PyPI, pinned in the workflow) on every vector that has outputs: the canonical bytes of the
parsed input. Runs in GitHub Actions only.

    python3 -I rfc8785_py.py vectors.json report.json
"""
import json
import sys

import rfc8785


def main(vectors_path, out_path):
    doc = json.load(open(vectors_path, encoding="utf-8"))
    rep = {"implementation": "rfc8785 %s (Python)" % getattr(rfc8785, "__version__", "?"), "answers": {}}
    for v in doc["vectors"]:
        if "outputs" not in v:
            continue
        try:
            rep["answers"][v["id"]] = {"canonical_utf8_hex": rfc8785.dumps(json.loads(v["input_text"])).hex()}
        except Exception as e:  # noqa: BLE001 - a refusal is an answer
            rep["answers"][v["id"]] = {"refused": "%s: %s" % (type(e).__name__, e)}
    json.dump(rep, open(out_path, "w", encoding="utf-8"), indent=1)
    print("wrote", out_path)


if __name__ == "__main__":
    main(*sys.argv[1:3])
