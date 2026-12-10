// test/paths_ceiling.test.mjs (2026-12-10)
// GET /paths read the newest 400 entries only and did not say so: from 2026-11-30 (entry 406) the only anchored path,
// entry 6, was outside them and the answer was {"paths": []}. GET /agreement/pending listed one KV page (1000 keys) and
// did not follow the cursor. Runs on the LIVE worker (src/worker.js) with a mock KV whose list() pages at 1000 keys as
// Cloudflare's does. No network.
//
// GET /resume?format=md did not carry the JSON's scan (which entries were read).
//
// Run: node test/paths_ceiling.test.mjs
import crypto from "node:crypto";
import { loadWorker, mockKV } from "./load.mjs";

const ORIGIN = "https://ledger.horizonshield.dev";
const worker = await loadWorker("src/worker.js");
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; console.log("ok   " + name); } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 500) : "")); } };
globalThis.fetch = async () => new Response("not found", { status: 404 });

let BULK = "ok";
function paged(b) {
  return { ...b,
    get: async (k, o) => {
      if (!Array.isArray(k)) return b.get(k, o);
      if (BULK === "throws") throw new Error("bulk get failed");
      if (k.length > 100) throw new Error("400: too many keys");
      const vals = await Promise.all(k.map((x) => b.get(x)));
      return new Map(k.map((x, i) => [x, vals[i] === undefined ? null : vals[i]]));
    },
    list: async (opt = {}) => {
      const all = (await b.list({ prefix: opt.prefix })).keys.map((x) => x.name).sort();
      const start = opt.cursor ? Number(opt.cursor) : 0;
      const lim = Math.min(opt.limit || 1000, 1000);
      const keys = all.slice(start, start + lim).map((name) => ({ name }));
      const done = start + lim >= all.length;
      return { keys, list_complete: done, cursor: done ? undefined : String(start + lim) };
    } };
}
function plain(n) {
  const rc = "plain record " + n;
  return { n, work: "w", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ots_status: "confirmed", bitcoin_block: 970000 + n };
}
function pathEntry(n) {
  const rec = { schema: "jidec-path-v1", base: "https://example.org", purpose: "p" + n, verdict: { ok: true }, nodes: [{ n: 0 }], assertions: [] };
  const rc = JSON.stringify(rec);
  return { n, work: "path", claim_sha256: sha(rc), record_canonical: rc, schema: "v0", ots_status: "confirmed", bitcoin_block: 970000 + n };
}
let env;
function seed(seq, pathNs, extra = []) {
  const put = [["seq", String(seq)]];
  const P = new Set(pathNs);
  for (let n = 1; n <= seq; n++) put.push(["entry:" + n, JSON.stringify(P.has(n) ? pathEntry(n) : plain(n))]);
  for (const x of extra) put.push(x);
  env = { LEDGER: paged(mockKV(put).binding), LEDGER_ADMIN_TOKEN: "t".repeat(64) };
}
const get = async (path) => {
  const r = await worker.fetch(new Request(ORIGIN + path), env, { waitUntil: () => {} });
  return { status: r.status, j: await r.json() };
};

// P1: the case of 2026-11-30: 485 entries, the only path is entry 6
seed(485, [6]);
let r = await get("/paths");
t("P1 entry 6 is listed although it is older than the newest 400", r.status === 200 && r.j.paths.length === 1 && r.j.paths[0].n === 6, r.j);
t("P1 scan says every entry was read", r.j.scan && r.j.scan.complete === true && r.j.scan.entries_read.from_n === 1 && r.j.scan.entries_read.to_n === 485 && r.j.scan.does_not_establish.length === 0, r.j.scan);

// P2: a ledger of 300 entries: the same rows as before (the newest 400 cover it)
seed(300, [5, 120, 299]);
r = await get("/paths");
t("P2 newest first, all three", JSON.stringify(r.j.paths.map((x) => x.n)) === "[299,120,5]", r.j.paths);
t("P2 complete", r.j.scan.complete === true && r.j.scan.entries_read.from_n === 1, r.j.scan);
const keysP2 = Object.keys(r.j.paths[0]).sort().join(",");
t("P2 a row has the same fields as before", keysP2 === "bitcoin_block,n,ots_status,path_id,purpose,url,verdict", keysP2);

// P3: more than 100 paths: the list stops at 100 and says so
const many = []; for (let n = 50; n <= 700; n += 5) many.push(n);
seed(720, many);
r = await get("/paths");
t("P3 100 rows, the newest", r.j.paths.length === 100 && r.j.paths[0].n === 700 && r.j.paths[99].n === 700 - 99 * 5, r.j.paths.map((x) => x.n).slice(-3));
t("P3 scan says it stopped, and where", r.j.scan.complete === false && r.j.scan.entries_read.from_n === 205 && r.j.scan.does_not_establish.length === 1, r.j.scan);

// P4: 100 paths inside the newest 400: older entries are not read, scan says not complete
const inside = []; for (let n = 900; n > 800; n--) inside.push(n);
seed(900, inside.concat([3]));
r = await get("/paths");
t("P4 100 rows from the newest, entry 3 not reached and said so", r.j.paths.length === 100 && !r.j.paths.some((x) => x.n === 3) && r.j.scan.complete === false && r.j.scan.entries_read.from_n === 801, r.j.scan);

// P5: the bulk read fails: one get a key, the same answer
BULK = "throws";
seed(485, [6]);
r = await get("/paths");
t("P5 bulk fails: entry 6 still listed", r.status === 200 && r.j.paths.length === 1 && r.j.paths[0].n === 6 && r.j.scan.complete === true, r.j);
BULK = "ok";

// P6: an entry that merely mentions jidec-path-v1 in its text is not a path
seed(485, []);
const e7 = plain(7); e7.record_canonical = "this text mentions jidec-path-v1 but is not one"; e7.claim_sha256 = sha(e7.record_canonical);
seed(485, [], [["entry:7", JSON.stringify(e7)]]);
r = await get("/paths");
t("P6 a mention is not a path", r.j.paths.length === 0 && r.j.scan.complete === true, r.j);

// P7: empty ledger
seed(0, []);
r = await get("/paths");
t("P7 empty ledger", r.j.paths.length === 0 && r.j.scan.complete === true && r.j.scan.seq === 0, r.j);

// A1: /agreement/pending with 1500 queued records: every one is counted (one list() page is 1000)
const pend = [];
for (let i = 0; i < 1500; i++) {
  const c = sha("pending " + i);
  pend.push(["agr:pending:" + c, JSON.stringify({ canonical_sha256: c, report: { record_schema: "a2a-agreement-v1.1", verdict: "accepted" }, submitted_at: "2026-12-10T00:00:00Z" })]);
}
seed(10, [], pend);
r = await get("/agreement/pending");
t("A1 1500 pending records counted, not 1000", r.status === 200 && r.j.count === 1500 && r.j.pending.length === 1500, { count: r.j.count });

// M1: /resume?format=md says which entries were read (the JSON's scan); before, the page did not
seed(485, []);
{
  const rr = await worker.fetch(new Request(ORIGIN + "/resume?format=md&endpoint=" + encodeURIComponent("https://example.org/")), env, { waitUntil: () => {} });
  const md = await rr.text();
  t("M1 the page has an entries read section", rr.status === 200 && md.includes("## entries read") && md.includes("ledger seq 485   complete false"), md.slice(0, 600));
  t("M1 measurements from entries 86 to 485, agreements from 1 to 485", md.includes("measurements read from entries 86 to 485") && md.includes("agreements and admissions read from entries 1 to 485"), md.slice(0, 900));
  t("M1 the measurements heading says only the entries read", md.includes("## measurements, ascending ledger entry (only the entries read, above)"));
}

console.log(`\npaths_ceiling: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
