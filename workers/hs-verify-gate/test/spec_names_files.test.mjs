// spec_names_files.test.mjs (0.4.28): a file that GET /spec names together with a sha256 is that file.
// Until 0.4.27 /spec gave the sha256 of an earlier text of an addendum, and nothing here looked.
// Run: node test/spec_names_files.test.mjs   (in workers/hs-verify-gate, in a checkout of the repository)
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/worker.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const res = await worker.fetch(new Request("https://gate.test.invalid/spec"), {}, { waitUntil() {}, passThroughOnException() {} });
const text = await res.text();
const NAMED = /((?:workers|ops|tools|docs|papers|data)\/[A-Za-z0-9_.\/-]+\.[a-z]{2,5}), sha256 ([0-9a-f]{64})/g;
let n = 0, bad = 0;
for (const [, file, sha] of text.matchAll(NAMED)) {
  n++;
  let got;
  try { got = createHash("sha256").update(readFileSync(path.join(ROOT, file))).digest("hex"); } catch (e) { got = String(e.code || e); }
  if (got !== sha) { bad++; console.log("  NG  " + file + "\n      /spec says " + sha + "\n      the file is " + got); }
}
if (res.status !== 200 || n < 2) { bad++; console.log("  NG  /spec answered " + res.status + " and names " + n + " files with a sha256 (at least 2 expected)"); }
console.log("=== " + (bad ? "NG " + bad : n + " / " + n + " 合格") + " (/spec が sha256 と一緒に名指す file) ===");
process.exit(bad ? 1 : 0);
