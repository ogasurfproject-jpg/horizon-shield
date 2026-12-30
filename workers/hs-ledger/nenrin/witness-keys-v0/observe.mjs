// observe.mjs : one look at the key page of every witness whose record is in the kept copy of the ledger. Writes
//   <out>/observations/<YYYY-MM-DD>.json   what was served today
//   <out>/documents/<sha256>               the bytes, once per distinct digest
//   <out>/keys.json                        per page and key: first_seen, last_seen, days
// A day that is on file with its stamp is left as it is. A host that does not answer is written down and is not an error
// of this project's; exits 1 only when no host at all answered, because then the fault is on this side.
//
//   node observe.mjs [--kept ../survive-v0/kept] [--out log]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, mergeIndex, observe, pairsIn, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out", path.join(HERE, "log")); const kept = arg("kept", path.join(HERE, "..", "survive-v0", "kept"));

const dir = path.join(kept, "objects"); const objects = [];
for (const f of readdirSync(dir)) { if (!/^[0-9a-f]{64}(\.sig\.json)?$/.test(f)) continue; try { objects.push(JSON.parse(readFileSync(path.join(dir, f), "utf8"))); } catch { /* not every object is JSON */ } }
const pairs = pairsIn(objects, JSON.parse(readFileSync(path.join(HERE, "LEAVE_OUT.json"), "utf8"))); if (!pairs.length) { console.error("no signer found in " + dir); process.exit(1); }

async function get(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "nenrin-witness-keys/0 (+https://github.com/ogasurfproject-jpg/horizon-shield)" }, redirect: "error", signal: AbortSignal.timeout(20_000) });
    const parts = []; let n = 0; if (r.body) for await (const c of r.body) { parts.push(c); n += c.length; if (n > MAX_BYTES) break; }
    return { status: r.status, body: Buffer.concat(parts) };
  } catch { return { status: 0, body: Buffer.alloc(0) }; }
}

const now = new Date(); const day = now.toISOString().slice(0, 10); const F = path.join(out, "observations", day + ".json");
if (existsSync(F) && existsSync(F + ".ots")) { console.log(day + " is on file with its stamp; nothing to do"); process.exit(0); }
const { observations, raw } = await observe({ pairs, fetch: get, now });
for (const d of ["observations", "documents"]) mkdirSync(path.join(out, d), { recursive: true });
for (const [h, body] of Object.entries(raw)) { if (sha256(body) !== h) throw new Error("the bytes do not match their digest " + h); const p = path.join(out, "documents", h); if (!existsSync(p)) writeFileSync(p, body); }
writeFileSync(F, JSON.stringify({ kind: "nenrin-witness-keys-v0", day, observer: "GitHub Actions, " + (process.env.GITHUB_REPOSITORY || "local") + (process.env.GITHUB_RUN_ID ? " run " + process.env.GITHUB_RUN_ID : ""), observations }, null, 2) + "\n");
const ip = path.join(out, "keys.json"); const prev = existsSync(ip) ? JSON.parse(readFileSync(ip, "utf8")).pages : {};
writeFileSync(ip, JSON.stringify({ kind: "nenrin-witness-keys-index-v0", updated: day, pages: mergeIndex(prev, observations) }, null, 2) + "\n");

let answered = 0;
for (const o of observations) { if (o.names) answered++; console.log((o.error ? "no    " : o.does_not_name.length ? "part  " : "ok    ") + o.key_url + (o.error ? "  " + o.error + " " + o.status : "  names " + o.names.length + " of " + (o.names.length + o.does_not_name.length))); }
console.log(day + ": " + answered + " of " + observations.length + " pages answered"); process.exit(answered ? 0 : 1);
