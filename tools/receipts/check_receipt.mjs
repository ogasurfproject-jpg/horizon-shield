#!/usr/bin/env node
// tools/receipts/check_receipt.mjs: check one HORIZON SHIELD fair-price receipt offline, v1 or v2 (2026-12-17).
//
// A receipt is the JSON that https://mcp.horizonshield.dev/ledger/<claim_sha256> serves, or one entry of
// ops/receipts/<date>.json (its "record"). Both record versions carry claim and claim_sha256, and the hash is
// SHA-256(JSON.stringify(claim)).
//   v1 (no "schema" member; every receipt issued before v2): carries bitcoin_block: 949356. That number is the Bitcoin block
//      that anchors the PTKA protocol declaration. It is NOT the anchor of the receipt.
//   v2 ("schema": "hs-fair-price-receipt-v2"): carries protocol_declaration_block (the same 949356) and receipt_anchor,
//      which says how to find the receipt's own anchor. Receipts issued up to 2027-01-31 also keep bitcoin_block with
//      the same value and bitcoin_block_meaning beside it.
// A receipt's own anchor is the JIDEC ledger entry that lists its UTC day (ops/receipts/index.json). Give that entry
// (the JSON of https://ledger.horizonshield.dev/ledger/<n>?format=json, saved to a file) to check the link too.
//
//   node tools/receipts/check_receipt.mjs <receipt.json> [--index ops/receipts/index.json --entry <n>.json]
// receipt.json may be a single record or a day copy (every record in it is checked).
// Exit 0: every check passed. Exit 1: a check failed. Exit 2: bad usage or unreadable input.
// The OpenTimestamps proof itself is not checked here (use the OpenTimestamps client on the entry's raw bytes).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const PTKA_DECLARATION_BLOCK = 949356;
export const V2 = "hs-fair-price-receipt-v2";
export const BATCH_SCHEMA = "hs-fair-price-receipt-batch-v1";
const sha256 = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

export function checkRecord(rec) {
  const out = { version: null, checks: [], notes: [] };
  const ck = (ok, what) => out.checks.push({ ok: !!ok, what });
  if (!rec || typeof rec !== "object" || typeof rec.claim !== "object" || rec.claim === null) { ck(false, "the record has a claim object"); return out; }
  out.version = rec.schema === undefined ? "v1" : rec.schema === V2 ? "v2" : "unknown";
  ck(out.version !== "unknown", "the record version is v1 (no schema) or " + V2 + " (got " + JSON.stringify(rec.schema) + ")");
  const h = sha256(JSON.stringify(rec.claim));
  ck(typeof rec.claim_sha256 === "string" && h === rec.claim_sha256, "SHA-256(JSON.stringify(claim)) equals claim_sha256");
  if (rec.issued_at !== undefined) ck(rec.issued_at === rec.claim.issued_at, "issued_at equals claim.issued_at");
  if (out.version === "v1") {
    if (rec.bitcoin_block !== undefined) {
      ck(rec.bitcoin_block === PTKA_DECLARATION_BLOCK, "bitcoin_block is the PTKA declaration block " + PTKA_DECLARATION_BLOCK);
      out.notes.push("bitcoin_block " + rec.bitcoin_block + " is the block of the PTKA protocol declaration, not of this receipt");
    }
  }
  if (out.version === "v2") {
    ck(rec.protocol_declaration_block === PTKA_DECLARATION_BLOCK, "protocol_declaration_block is " + PTKA_DECLARATION_BLOCK);
    if (rec.bitcoin_block !== undefined) {
      ck(rec.bitcoin_block === rec.protocol_declaration_block && typeof rec.bitcoin_block_meaning === "string", "a kept bitcoin_block equals protocol_declaration_block and has bitcoin_block_meaning beside it");
    }
    const a = rec.receipt_anchor;
    ck(a && a.in_this_receipt === false && Array.isArray(a.steps) && a.steps.length > 0, "receipt_anchor says the receipt's own anchor is not in the receipt and how to find it");
  }
  out.ok = out.checks.every((c) => c.ok);
  return out;
}

export function checkLink(rec, index, entry) {
  const out = { checks: [], block: null };
  const ck = (ok, what) => out.checks.push({ ok: !!ok, what });
  const day = String(rec && rec.claim && rec.claim.issued_at || "").slice(0, 10);
  const d = index && index.days && index.days[day];
  ck(!!d, "index.json lists the receipt's UTC day " + day);
  if (!d) return out;
  ck(entry && entry.n === d.ledger_entry, "the entry is number " + d.ledger_entry + " (index.json)");
  const raw = entry && typeof entry.record_canonical === "string" ? entry.record_canonical : "";
  ck(sha256(raw) === d.claim_sha256 && entry.claim_sha256 === d.claim_sha256, "SHA-256 of the entry's bytes equals the claim_sha256 in index.json and in the entry");
  let b = null;
  try { b = JSON.parse(raw); } catch (_e) { b = null; }
  ck(b && b.schema === BATCH_SCHEMA && b.date === day, "the entry is a " + BATCH_SCHEMA + " for " + day);
  ck(b && Array.isArray(b.records) && b.records.some((r) => r && r.sha === rec.claim_sha256), "the entry lists this receipt's claim_sha256");
  if (entry && entry.ots_status === "confirmed" && Number.isInteger(entry.bitcoin_block)) out.block = entry.bitcoin_block;
  out.ok = out.checks.every((c) => c.ok);
  return out;
}

function main(argv) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const file = argv[0];
  if (!file || file.startsWith("--")) { console.error("usage: check_receipt.mjs <receipt.json> [--index index.json --entry n.json]"); return 2; }
  let doc, index, entry;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
    if (opt("--index")) index = JSON.parse(readFileSync(opt("--index"), "utf8"));
    if (opt("--entry")) entry = JSON.parse(readFileSync(opt("--entry"), "utf8"));
  } catch (e) { console.error("cannot read input: " + (e && e.message || e)); return 2; }
  if (!!index !== !!entry) { console.error("--index and --entry go together"); return 2; }
  const recs = doc && Array.isArray(doc.receipts) ? doc.receipts.map((x) => x.record) : [doc];
  let bad = 0;
  for (const rec of recs) {
    const r = checkRecord(rec);
    console.log("receipt " + (rec && rec.claim_sha256) + " (" + r.version + ")");
    for (const c of r.checks) { console.log("  " + (c.ok ? "ok   " : "FAIL ") + c.what); if (!c.ok) bad++; }
    for (const n of r.notes) console.log("  note " + n);
    if (index) {
      const l = checkLink(rec, index, entry);
      for (const c of l.checks) { console.log("  " + (c.ok ? "ok   " : "FAIL ") + c.what); if (!c.ok) bad++; }
      console.log("  anchor: " + (l.block === null ? "the entry is not confirmed in this copy" : "Bitcoin block " + l.block + " (the block of ledger entry " + entry.n + ", which bounds this receipt from above)"));
    } else {
      console.log("  anchor: not checked (give --index and --entry)");
    }
  }
  console.log(bad ? bad + " FAIL" : "ALL PASS (" + recs.length + " receipts)");
  return bad ? 1 : 0;
}

if (import.meta.url === "file://" + process.argv[1]) process.exit(main(process.argv.slice(2)));
