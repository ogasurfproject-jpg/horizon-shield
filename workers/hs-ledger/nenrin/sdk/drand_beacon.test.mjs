// drand_beacon.mjs on the shared vectors (../drand-beacon-v0/vectors.json) with the vendored BLS12-381, and on the
// OCTA sample day as a record file. Offline. The Python twin's reports are compared byte for byte by
// sdk-python/tests/test_drand_beacon.py.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import * as D from "./drand_beacon.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VDIR = path.join(HERE, "..", "drand-beacon-v0");
const vectors = JSON.parse(readFileSync(path.join(VDIR, "vectors.json"), "utf8"));
const prev = readFileSync(path.join(VDIR, "previous_signature_6746005.txt"), "ascii").trim();
let fails = 0;
const ck = (name, ok) => { console.log((ok ? "ok   " : "FAIL ") + name); if (!ok) fails += 1; };

const r = D.runVectors(vectors);
for (const l of r.lines) if (l.startsWith("FAIL")) console.log(l);
ck(`the shared vectors with the vendored BLS: ${r.passed}/${r.total}`, r.passed === 20 && r.total === 20);

const c0 = vectors.cases[0];
ck("drand's chain hash of the default network is the record's", D.chainHash(JSON.parse(c0.chain_info_json)) === c0.beacon.chain_hash);
const noBls = D.check(c0.beacon, JSON.parse(c0.chain_info_json), c0.previous_signature, null);
ck("without BLS the signature is never said to hold", noBls.ok === false && noBls.signature_valid === null &&
  noBls.problems.includes("signature_not_checked:install nenrin-verify[drand]"));
ck("canonical() sorts keys and leaves no spaces", D.canonical({ b: [1, { d: null, c: true }], a: "x" }) === '{"a":"x","b":[1,{"c":true,"d":null}]}');

const t = mkdtempSync(path.join(tmpdir(), "drand-"));
try {
  const rec = path.join(t, "journal.jsonl"), info = path.join(t, "info.json");
  writeFileSync(rec, JSON.stringify({ class: "EPOCH_START", beacon: c0.beacon }) + "\n" + JSON.stringify({ class: "END" }) + "\n");
  writeFileSync(info, JSON.stringify(JSON.parse(c0.chain_info_json)));
  const out = JSON.parse(execFileSync(process.execPath, [path.join(HERE, "drand_beacon.mjs"), rec, "--chain-info", info, "--previous-signature", prev], { encoding: "utf8" }));
  ck("the CLI on the OCTA sample day: ok, signature valid, both controls rejected", out.ok === true && out.signature_valid === true &&
    out.controls.next_round_rejected === true && out.controls.altered_previous_rejected === true);
  let code = 0;
  try { execFileSync(process.execPath, [path.join(HERE, "drand_beacon.mjs"), rec, "--chain-info", info], { encoding: "utf8" }); } catch (e) { code = e.status; }
  ck("the CLI without a previous signature exits 1", code === 1);
} finally {
  rmSync(t, { recursive: true, force: true });
}
console.log(fails ? `${fails} failed` : "ALL PASS");
process.exitCode = fails ? 1 : 0;
