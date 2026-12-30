// check.mjs : did the signer's own host name the key that signed this record, at the time it was filed? Offline, from log/keys.json.
//   node check.mjs --record ../survive-v0/kept/objects/<sha256> [--window-days 7] [--index log/keys.json | --from-days log]
//   node check.mjs --key-url URL --key BASE64 --at 2026-12-30T00:00:00Z
// The time of a record is the time of the ledger entry that lists it, not the time the signer wrote into it: somebody who
// holds an old key can write any time. A signer is somebody whose signature over these bytes holds; a record that only quotes
// a key names nobody. --from-days reads the kept pages again instead of believing keys.json. Exit 0: the host named the key
// then. 1: it cannot be said (the code says why). 2: nothing to check, or a question that cannot be read.
import { createPublicKey, verify } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexOfDays, pairsIn, servedKey, sha256, smallOrder } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const stop = (m) => { console.error(m); process.exit(2); };
const opt = {}; for (let i = 2; i < process.argv.length; i += 2) {
  const k = process.argv[i].replace(/^--/, ""); const v = process.argv[i + 1];
  if (!["record", "key-url", "key", "at", "window-days", "index", "from-days"].includes(k) || !process.argv[i].startsWith("--") || v === undefined || k in opt) stop("not understood: " + process.argv[i] + " (see the head of this file)");
  opt[k] = v;
}
const windowDays = /^\d{1,5}$/.test(opt["window-days"] ?? "7") ? Number(opt["window-days"] ?? "7") : stop("--window-days is a number of days, 0 or more");
const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

let asks = []; let filed = ""; let all = true;
if (opt.record) {
  const f = path.resolve(opt.record).replace(/\.sig\.json$/, ""); const e = entryOf(path.join(path.dirname(f), "..", "ledger"), path.basename(f));
  if (!e) stop("no ledger entry beside this record lists it, so there is no time but its own");
  if (!existsSync(f)) stop("the bytes of the record are not here: " + f);
  const { problem, signers } = signersOf(f); if (problem) stop(problem);
  filed = "  filed " + e.created_at + " in entry " + e.n + (e.bitcoin_block ? ", Bitcoin block " + e.bitcoin_block : "");
  for (const s of signers) if (s.signed === true) asks.push({ key_url: s.key_url, key: s.key, at: e.created_at }); else { all = false; console.log("no    " + s.signed + "  " + s.key_url + filed); }
} else if (opt["key-url"] && opt.key && opt.at) asks = [{ key_url: opt["key-url"], key: opt.key, at: opt.at }];
if (!asks.length && all) stop("no signer with a key_url, a key and a signature in what was given (see the head of this file)");

/** The first ledger entry that lists the record: its sha256 is a whole value under "records" there, not a piece of a text that somebody else wrote. */
function entryOf(dir, sha) {
  if (!/^[0-9a-f]{64}$/.test(sha) || !existsSync(dir)) return null;
  const n = readdirSync(dir).filter((x) => /^\d+\.json$/.test(x)).map((x) => parseInt(x, 10)).sort((a, b) => a - b).find((x) => { const s = readFileSync(path.join(dir, x + ".json"), "utf8"); return s.includes(sha) && lists(JSON.parse(s), sha); });
  return n === undefined ? null : read(path.join(dir, n + ".json"));
}
function lists(e, sha) {
  let c = null; try { c = JSON.parse(e.record_canonical); } catch { /* an entry of the first form has no canonical text */ }
  return [e.records, c && c.records].some((r) => Array.isArray(r) && r.some((x) => x === sha || (x && typeof x === "object" && Object.values(x).includes(sha)))) || e.claim_sha256 === sha;
}
/** Who signed these bytes. One signer in <sha256>.sig.json over the bytes themselves, or the parties of an a2a contract or agreement over the record without its signatures. */
function signersOf(f) {
  const bytes = readFileSync(f); const sha = path.basename(f); const o = read(f); const sig = existsSync(f + ".sig.json") ? read(f + ".sig.json") : null; const signers = [];
  const holds = (key, msg, s) => { if (smallOrder(key)) return "key_of_small_order"; try { return verify(null, msg, createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key, "base64")]), format: "der", type: "spki" }), Buffer.from(s, "base64")); } catch { return false; } };
  const parties = o && Array.isArray(o.parties) && Array.isArray(o.signatures) && typeof o.schema === "string"; let body = null;
  if (parties) { const { signatures, ...rest } = o; body = Buffer.from((o.schema === "a2a-agreement-v1" ? "" : o.schema + "\n") + canonical(rest)); }
  if (sha256(bytes) !== sha && !(body && sha256(body) === sha)) return { problem: "the bytes in this file are not the record of this name: their sha256 is " + sha256(bytes) };
  const push = (x, signed) => { for (const p of pairsIn([{ key_url: x.key_url, public_key_ed25519_b64: x.public_key_ed25519_b64 }])) signers.push({ ...p, signed: signed(p.key) }); };
  if (sig) push(sig, (key) => (typeof sig.signature_ed25519_b64 !== "string" ? "signature_not_kept" : holds(key, bytes, sig.signature_ed25519_b64) || "signature_does_not_hold"));
  if (parties) for (const p of o.parties) if (p && typeof p === "object") push(p, (key) => o.signatures.some((s) => s && typeof s.signature === "string" && holds(key, body, s.signature) === true) || (smallOrder(key) ? "key_of_small_order" : "signature_does_not_hold"));
  return { signers };
}
/** Sorted members, no spaces, UTF-8: what the parties of a contract signed. */
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (!v || typeof v !== "object") return JSON.stringify(v);
  return "{" + Object.keys(v).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}

const problems = []; let index; try { index = opt["from-days"] ? indexOfDays(opt["from-days"], asks, { problems }) : JSON.parse(readFileSync(opt.index ?? path.join(HERE, "log", "keys.json"), "utf8")).pages; } catch (e) { stop("the index cannot be read: " + e.message); }
for (const p of problems) console.error("not believed: " + p);
for (const a of asks) {
  let r; try { r = servedKey({ index, ...a, windowDays }); } catch (e) { stop(e.message); }
  if (r.code === "at_not_a_time") stop("--at is a time with its zone, such as 2026-12-30T00:00:00Z");
  all &&= r.ok; console.log((r.ok ? "ok    " : "no    ") + r.code + "  " + a.key_url + (r.first_seen ? "  named from " + r.first_seen + " to " + r.last_seen + ", " + r.days + " day" + (r.days === 1 ? "" : "s") : "") + (r.nobody_looked_days ? " (nobody looked for " + r.nobody_looked_days + " days around then)" : "") + (filed || "  at " + a.at));
}
process.exit(all ? 0 : 1);
