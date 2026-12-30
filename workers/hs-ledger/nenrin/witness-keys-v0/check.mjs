// check.mjs : did the signer's own host name the key that signed this record, at the time it was filed? Offline, from log/keys.json.
//   node check.mjs --record ../survive-v0/kept/objects/<sha256> [--window-days 7] [--index log/keys.json]
//   node check.mjs --key-url URL --key BASE64 --at 2026-12-30T00:00:00Z
// The time of a record is the time of the ledger entry that lists it, not the time the signer wrote into it: somebody who
// holds an old key can write any time. Exit 0: the host named the key then. 1: it cannot be said (the code says why).
// 2: nothing to check. The signature is another question: npx nenrin-verify answers it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pairsIn, servedKey } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const index = JSON.parse(readFileSync(arg("index", path.join(HERE, "log", "keys.json")), "utf8")).pages; const windowDays = Number(arg("window-days", "7"));
let asks = []; let filed = "";
if (arg("record")) {
  const f = path.resolve(arg("record")).replace(/\.sig\.json$/, ""); const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
  const e = entryOf(path.join(path.dirname(f), "..", "ledger"), path.basename(f), read);
  if (e) { filed = "  filed " + e.created_at + " in entry " + e.n + (e.bitcoin_block ? ", Bitcoin block " + e.bitcoin_block : ""); asks = pairsIn([read(f), existsSync(f + ".sig.json") ? read(f + ".sig.json") : null]).map((p) => ({ ...p, at: e.created_at })); }
  else { console.error("no ledger entry beside this record lists it, so there is no time but its own"); process.exit(2); }
} else if (arg("key-url") && arg("key") && arg("at")) asks = [{ key_url: arg("key-url"), key: arg("key"), at: arg("at") }];
if (!asks.length) { console.error("no signer with a key_url and a key in what was given (see the head of this file)"); process.exit(2); }

/** The first ledger entry that lists the record. */
function entryOf(dir, sha, read) {
  if (!/^[0-9a-f]{64}$/.test(sha) || !existsSync(dir)) return null;
  const n = readdirSync(dir).filter((x) => /^\d+\.json$/.test(x)).map((x) => parseInt(x, 10)).sort((a, b) => a - b).find((x) => readFileSync(path.join(dir, x + ".json"), "utf8").includes(sha));
  return n === undefined ? null : read(path.join(dir, n + ".json"));
}

let all = true;
for (const a of asks) { const r = servedKey({ index, ...a, windowDays }); all &&= r.ok; console.log((r.ok ? "ok    " : "no    ") + r.code + "  " + a.key_url + (r.first_seen ? "  named from " + r.first_seen + " to " + r.last_seen + ", " + r.days + " day" + (r.days === 1 ? "" : "s") : "") + (filed || "  at " + a.at)); }
process.exit(all ? 0 : 1);
