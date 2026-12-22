// health.mjs : did today's observation see every issuer (2026-12-22, see issuerHealth in issuer_keys.mjs).
//   node health.mjs --dir workers/hs-ledger/nenrin/issuer-keys-v0/log/observations [--github-output "$GITHUB_OUTPUT"]
// Prints one line per issuer that did not answer today (::warning::, or ::error:: when it is RED_DAYS days running) and
// writes complete=true|false and red=true|false to --github-output. Always exits 0, so the day's file is still
// recorded; the workflow's last step turns the run red when red=true. Reads the files only, no network.
import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import path from "node:path";
import { issuerHealth, RED_DAYS } from "./issuer_keys.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const dir = arg("dir");
if (!dir) { console.error("--dir is needed"); process.exit(2); }
const days = [];
for (const f of readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
  try { const j = JSON.parse(readFileSync(path.join(dir, f), "utf8")); days.push({ day: f.slice(0, 10), observations: j.observations }); }
  catch (e) { console.log("::warning::" + f + " cannot be read (" + (e && e.message || e) + "); left out of the count"); }
}
const h = issuerHealth(days);
for (const name of h.missing) {
  const n = h.streaks[name];
  console.log((h.red.includes(name) ? "::error::" : "::warning::") + name + " was not observed on " + h.day +
    (n > 1 ? " (" + n + " days running)" : "") + (h.red.includes(name) ? "" : "; red when " + RED_DAYS + " days running"));
}
if (h.complete) console.log(h.day + ": every issuer observed; the day is stamped");
else console.log(h.day + ": not every issuer observed; the day is not stamped, so a later run today can observe it again");
const out = arg("github-output");
if (out) appendFileSync(out, "complete=" + h.complete + "\nred=" + (h.red.length > 0) + "\n");
