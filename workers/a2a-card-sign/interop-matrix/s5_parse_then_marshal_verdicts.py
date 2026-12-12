"""Write the verdicts of a verifier that re-serializes, for group s5 of a2a-card-sign-v01, from MANIFEST.json alone.

  python3 s5_parse_then_marshal_verdicts.py vectors/a2a-card-sign-v01 > verdicts_20261212/synthetic-parse-then-marshal.json

The verifier accepts a vector when the cover its signature is over is the parse then marshal cover recorded for that
input (MANIFEST.json, s5_go_observed, as kuangmi-bit reported it on a2aproject/A2A#2122). The file is synthetic: it is
derived from recorded covers, and no SDK is run. No dependencies.
"""
import json, os, re, sys

corpus = sys.argv[1]
man = json.load(open(os.path.join(corpus, "MANIFEST.json"), encoding="utf-8"))
ptm = [c.split("/")[1] for c in man["s5_go_observed"]["parse_then_marshal"]]
verdicts = {}
for v in man["vectors"]:
    doc = json.load(open(os.path.join(corpus, v["path"]), encoding="utf-8"))
    if doc.get("axis") != "presence":
        continue
    n = int(re.match(r"input_(\d)_", doc["case"]).group(1))
    verdicts[doc["id"]] = doc["canonical_sha256"].startswith(ptm[n - 1])
json.dump({"name": "synthetic parse then marshal (from recorded covers, no SDK run)", "verdicts": verdicts}, sys.stdout, indent=1)
sys.stdout.write("\n")
