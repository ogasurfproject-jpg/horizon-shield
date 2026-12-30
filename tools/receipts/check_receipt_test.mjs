// tools/receipts/check_receipt_test.mjs: check_receipt.mjs offline (2026-12-17). Run: node tools/receipts/check_receipt_test.mjs
// Uses the published day copies in ops/receipts and the kept ledger entries in workers/hs-ledger/nenrin/survive-v0/kept.
// 2026-12-30: a day is anchored at 01:37 UTC and the ledger is copied into kept/ at 03:17 UTC. In between, index.json names an
// entry that is newer than every kept one, and this test was red. The bytes of such an entry are made again from the day's copy
// (batchBytes, as anchor_day.mjs sent them), and they still have to have the SHA-256 that index.json gives. An entry that is
// missing although a later one is kept stays an error.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { batchBytes } from "./anchor_day.mjs";
import { checkRecord, checkLink, V2, PTKA_DECLARATION_BLOCK } from "./check_receipt.mjs";

let n = 0, bad = 0;
const ok = (c, m) => { n++; console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
const root = new URL("../../", import.meta.url);
const J = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
const sha = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

const KEPT = "workers/hs-ledger/nenrin/survive-v0/kept/ledger/";
const newest = Math.max(...readdirSync(new URL(KEPT, root)).map((f) => Number(/^(\d+)\.json$/.exec(f)?.[1] ?? 0)));
const entryOf = (n, day, copy) => {
  if (n <= newest) return J(KEPT + n + ".json");
  const raw = batchBytes(day, copy.receipts.map((x) => x.sha));
  return { n, record_canonical: raw, claim_sha256: sha(raw), ots_status: "pending", bitcoin_block: null };
};
const index = J("ops/receipts/index.json");
const days = Object.keys(index.days).sort();
let recs = 0, linkok = 0, blocks = [], waiting = 0, last = null;
const good = { v1: 0, v2: 0 };
for (const day of days) {
  const copy = J("ops/receipts/" + day + ".json");
  const entry = entryOf(index.days[day].ledger_entry, day, copy);
  for (const x of copy.receipts) {
    recs++;
    const r = checkRecord(x.record);
    if (r.ok && r.version in good) good[r.version]++;
    const l = checkLink(x.record, index, entry);
    if (l.ok) linkok++;
    if (l.block !== null) blocks.push(l.block);
    else if (entry.ots_status === "pending" && entry.bitcoin_block === null) waiting++; // the day's entry waits for its first Bitcoin block, for some hours after 10:38 JST
    last = { record: x.record, entry };
  }
}
ok(recs > 0 && good.v1 + good.v2 === recs, "every published receipt is a v1 or v2 record that passes every check of its version (v1 " + good.v1 + ", v2 " + good.v2 + ", of " + recs + ")");
ok(linkok === recs, "every published receipt is listed by the ledger entry that index.json names for its day (" + linkok + "/" + recs + ")");
ok(blocks.length > 0 && blocks.length + waiting === recs && blocks.every((b) => b !== PTKA_DECLARATION_BLOCK), "no published receipt's own anchor block is " + PTKA_DECLARATION_BLOCK + " (" + blocks.length + " have a block, " + waiting + " wait for theirs)");
const link = (more) => checkLink(last.record, index, { ...last.entry, ...more });
ok(link({ ots_status: "pending", bitcoin_block: 981916 }).block === null && link({ ots_status: "confirmed", bitcoin_block: null }).block === null && link({ ots_status: "confirmed", bitcoin_block: 981916 }).block === 981916, "a block is read only from an entry that is confirmed and names one");

const claim = { work: "w", unit: "u", fair_min: 1, fair_avg: 2, fair_max: 3, source: "HORIZON SHIELD souba-db", issued_at: "2026-12-20T00:00:00.000Z" };
const h = sha(JSON.stringify(claim));
const anchor = { in_this_receipt: false, why: "x", steps: ["1. x"] };
const v2 = { schema: V2, claim, claim_sha256: h, issued_at: claim.issued_at, protocol_declaration_block: 949356, bitcoin_block: 949356, bitcoin_block_meaning: "m", receipt_anchor: anchor };
ok(checkRecord(v2).ok && checkRecord(v2).version === "v2", "a v2 record with the kept bitcoin_block passes");
const { bitcoin_block, bitcoin_block_meaning, ...v2late } = v2;
ok(checkRecord(v2late).ok, "a v2 record without bitcoin_block (issued after the transition) passes");
ok(!checkRecord({ ...v2, bitcoin_block: 973208 }).ok, "a v2 record whose bitcoin_block differs from protocol_declaration_block fails");
ok(!checkRecord({ ...v2, bitcoin_block_meaning: undefined }).ok, "a v2 record that keeps bitcoin_block without its meaning fails");
ok(!checkRecord({ ...v2, receipt_anchor: { ...anchor, in_this_receipt: true } }).ok, "a v2 record that claims to hold its own anchor fails");
ok(!checkRecord({ ...v2, claim: { ...claim, fair_max: 4 } }).ok, "a v2 record whose claim was changed fails");
ok(!checkRecord({ ...v2, schema: "hs-fair-price-receipt-v3" }).ok, "an unknown schema fails");
const e166 = J("workers/hs-ledger/nenrin/survive-v0/kept/ledger/166.json");
ok(!checkLink(v2, index, e166).ok, "a receipt from a day that index.json does not list has no link");
console.log(bad ? bad + " FAIL / " + n : "ALL PASS (" + n + ")");
process.exit(bad ? 1 : 0);
