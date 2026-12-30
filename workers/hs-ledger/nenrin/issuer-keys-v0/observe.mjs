// observe.mjs : one observation run. Fetches each issuer's discovery document and JWKS, writes
//   <out>/observations/<YYYY-MM-DD>.json   what was fetched today (one file per UTC day; a second run the same day adds what the first did not get)
//   <out>/jwks/<sha256>.json               the raw JWKS bytes, once per distinct digest, checked against the name
//   <out>/keys.json                        every key per issuer: the days it was served and the days it was not, made again from the two above every time
// and prints a summary. Exits 1 when no issuer could be observed, so a run that saw nothing is red, not silent.
//
//   node observe.mjs --out workers/hs-ledger/nenrin/issuer-keys-v0/log [--issuers ISSUERS.json]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { observe, indexOfDays, sameDay, sha256 } from "./issuer_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out", path.join(HERE, "log"));
const issuers = JSON.parse(readFileSync(arg("issuers", path.join(HERE, "ISSUERS.json")), "utf8")).issuers;

async function fetchText(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "nenrin-issuer-keys/0 (+https://github.com/ogasurfproject-jpg/horizon-shield)" }, redirect: "error", signal: AbortSignal.timeout(30_000) });
    return { status: r.status, text: await r.text() };
  } catch (e) {
    return { status: 0, text: "", error: String(e && e.message || e) };
  }
}

const { observations: look, raw } = await observe({ issuers, fetch: fetchText, now: new Date() });
mkdirSync(path.join(out, "observations"), { recursive: true });
mkdirSync(path.join(out, "jwks"), { recursive: true });
for (const [h, text] of Object.entries(raw)) {
  if (sha256(text) !== h) throw new Error("raw JWKS bytes do not match their digest " + h);
  const p = path.join(out, "jwks", h + ".json");
  if (!existsSync(p)) writeFileSync(p, text);
}
const day = look[0].fetched_at.slice(0, 10); const F = path.join(out, "observations", day + ".json");
const observations = existsSync(F) ? sameDay(JSON.parse(readFileSync(F, "utf8")).observations, look) : look;
const file = { kind: "nenrin-issuer-keys-v0", day, observer: "GitHub Actions, " + (process.env.GITHUB_REPOSITORY || "local") + (process.env.GITHUB_RUN_ID ? " run " + process.env.GITHUB_RUN_ID : ""), observations };
writeFileSync(F, JSON.stringify(file, null, 2) + "\n");
writeFileSync(path.join(out, "keys.json"), JSON.stringify({ kind: "nenrin-issuer-keys-index-v0", updated: day, issuers: indexOfDays(out) }, null, 2) + "\n");

const seen = new Set(observations.filter((o) => o.keys).map((o) => o.name)).size; const all = new Set(observations.map((o) => o.name)).size;      // a second look of the day can add a row for the same issuer
for (const o of observations) {
  console.log((o.keys ? "ok    " : "FAIL  ") + o.name.padEnd(16) + (o.keys ? o.keys.length + " keys, jwks sha256 " + o.jwks_sha256.slice(0, 16) : o.error + " (discovery " + o.discovery_status + (o.jwks_status !== undefined ? ", jwks " + o.jwks_status : "") + ")"));
}
console.log(day + ": " + seen + " of " + all + " issuers observed");
process.exit(seen ? 0 : 1);
