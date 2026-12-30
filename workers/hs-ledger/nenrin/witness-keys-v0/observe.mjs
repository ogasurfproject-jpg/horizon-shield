// observe.mjs : one look at the key page of every witness whose record is in the kept copy of the ledger. Writes
//   <out>/observations/<YYYY-MM-DD>.json   what was served today
//   <out>/documents/<sha256>               the bytes, once per distinct digest
//   <out>/keys.json                        per page and key: the days it was named, and the days it was not; made again from the two above every time
// A day that is on file with its stamp is left as it is. A host that does not answer, or has moved, is written down and is not
// an error of this project's. When no host at all answered the fault is on this side: nothing is written, exit 1, and the next
// run of the day looks again. Exit 1 too when a kept file is not what its name says; the day is written all the same.
//
//   node observe.mjs [--kept ../survive-v0/kept] [--out log] [--bytes-only]
//
// --bytes-only: keep the bytes and leave keys.json alone. For a run whose tests failed: today's page is there today only, and
// what it says can be read again when the reader is right.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, byHandIn, indexOfDays, observe, pairsIn, sameDay, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out", path.join(HERE, "log")); const kept = arg("kept", path.join(HERE, "..", "survive-v0", "kept"));

// Who signed: <sha256>.sig.json, or the parties of a record that carries signatures. A page that a record only mentions is not asked.
const dir = path.join(kept, "objects"); const objects = [];
for (const f of readdirSync(dir)) { if (!/^[0-9a-f]{64}(\.sig\.json)?$/.test(f)) continue; try { const o = JSON.parse(readFileSync(path.join(dir, f), "utf8")); if (f.endsWith(".sig.json")) objects.push(o); else if (o && Array.isArray(o.signatures)) objects.push({ parties: o.parties }); } catch { /* not every object is JSON */ } }
const pairs = pairsIn(objects, JSON.parse(readFileSync(path.join(HERE, "LEAVE_OUT.json"), "utf8"))); if (!pairs.length) { console.error("no signer found in " + dir); process.exit(1); }

async function get(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "nenrin-witness-keys/0 (+https://github.com/ogasurfproject-jpg/horizon-shield)" }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (r.status !== 200) { let to; try { const u = new URL(r.headers.get("location") || "", url).href; if (r.headers.get("location") && u.length <= 300) to = u; } catch { /* no address */ } r.body?.cancel().catch(() => {}); return { status: r.status, body: Buffer.alloc(0), moved_to: to }; }      // written down, not followed: another address is another host's word until the witness says so
    const parts = []; let n = 0; if (r.body) for await (const c of r.body) { parts.push(c); n += c.length; if (n > MAX_BYTES) break; }
    return { status: r.status, body: Buffer.concat(parts) };
  } catch { return { status: 0, body: Buffer.alloc(0) }; }
}

const now = new Date(); const day = now.toISOString().slice(0, 10); const F = path.join(out, "observations", day + ".json");
if (existsSync(F) && existsSync(F + ".ots")) { console.log(day + " is on file with its stamp; nothing to do"); process.exit(0); }
const bytesOnly = process.argv.includes("--bytes-only"); const problems = []; const byHand = bytesOnly ? {} : byHandIn(HERE, problems);
const { observations: look, raw } = await observe({ pairs, fetch: get, now, byHand, read: !bytesOnly });
if (!look.some((o) => o.status > 0)) { console.error(day + ": none of " + look.length + " hosts answered, so the fault is on this side; nothing is written, and the next run of the day looks again"); process.exit(1); }
const observations = existsSync(F) ? sameDay(JSON.parse(readFileSync(F, "utf8")).observations, look) : look;
for (const d of ["observations", "documents"]) mkdirSync(path.join(out, d), { recursive: true });
for (const [h, body] of Object.entries(raw)) { if (sha256(body) !== h) throw new Error("the bytes do not match their digest " + h); const p = path.join(out, "documents", h); if (!existsSync(p)) writeFileSync(p, body); }
writeFileSync(F, JSON.stringify({ kind: "nenrin-witness-keys-v0", day, observer: "GitHub Actions, " + (process.env.GITHUB_REPOSITORY || "local") + (process.env.GITHUB_RUN_ID ? " run " + process.env.GITHUB_RUN_ID : ""), observations }, null, 2) + "\n");
if (bytesOnly) console.log("the bytes only: keys.json stays as it was, because the tests of the reader failed");
else writeFileSync(path.join(out, "keys.json"), JSON.stringify({ kind: "nenrin-witness-keys-index-v0", updated: day, pages: indexOfDays(out, pairs, { byHand, problems }) }, null, 2) + "\n");

let answered = 0;
for (const o of observations) {
  if (o.keys) { answered++; console.log("kept  " + o.key_url); continue; }
  if (o.names) answered++; const all = o.names ? ["names", "does_not_name", "earlier", "unclear", "in_address"].reduce((n, m) => n + (o[m] || []).length, 0) : 0;
  console.log((o.error ? "no    " : o.names.length < all ? "part  " : "ok    ") + o.key_url + (o.error ? "  " + o.error + " " + o.status + (o.moved_to ? ", now at " + o.moved_to : "") : "  names " + o.names.length + " of " + all + (o.earlier ? ", " + o.earlier.length + " as an earlier key" : "") + (o.unclear ? ", " + o.unclear.length + " to be read by hand: documents/" + o.document_sha256 + ", then READ_BY_HAND.json" : "")));
}
for (const p of problems) console.error("not believed: " + p);
console.log(day + ": " + answered + " of " + observations.length + " pages answered"); process.exit(answered && !problems.length ? 0 : 1);
