#!/usr/bin/env node
// tools/receipts/anchor_day.mjs: anchor one UTC day of HORIZON SHIELD fair-price receipts in the JIDEC ledger (2026-10-19).
//
// A fair-price receipt (verify_fair_price, create_ap2_fairness_attestation) is a claim whose SHA-256 anyone can
// recompute, kept by hs-mcp at https://mcp.horizonshield.dev/ledger/<sha>. Until now nothing outside that server said
// when a receipt existed, so its issued_at rested on the issuer's word. This reads the day's list from
// GET /ledger/day/<date>, fetches every receipt and recomputes SHA-256(JSON.stringify(claim)), keeps a copy of the
// receipts in ops/receipts/<date>.json, and appends one ledger entry whose bytes list every receipt that recomputed:
//   {"schema":"hs-fair-price-receipt-batch-v1","date":...,"count":n,"store":...,"records":[{"sha":...},...],"note":...}
// The ledger's stamping run takes that entry to Bitcoin, which bounds every listed receipt from above.
//
//   node tools/receipts/anchor_day.mjs [--date YYYY-MM-DD] [--append] [--out ops/receipts]
// Default date: yesterday (UTC). --append needs LEDGER_URL and LEDGER_ADMIN_TOKEN in the environment.
// Exit 0: done (or a day with no receipts). Exit 1: the list could not be read, a receipt did not recompute, or the
// append failed. A read failure is never written down as "no receipts".
//
//   node tools/receipts/anchor_day.mjs --catch-up [--append] [--out ops/receipts] [--streak-prev P --streak-out O]
// 2026-12-22. A day whose list could not be read, or whose append failed, was red once and then left: the next run
// anchored only its own yesterday, and the missed day waited for someone to run --date by hand. --catch-up (the
// workflow's daily run) takes the CATCH_UP_DAYS days up to yesterday, oldest first, and anchors each one that has no
// entry in index.json yet. A day with a copy and no receipt that recomputed is done (its refusals were reported on its
// day). A day already copied is never copied again with other bytes: when the store now serves another list for it,
// that is a finding and nothing is appended. Days are re-read, not remembered, so a day with no receipts costs one GET.
// A day that could not be read or appended (the store or the ledger did not answer) is owed: a ::warning::, and the
// next run tries it again. Red (exit 1) when a receipt does not recompute or a copy would change (at once, as before),
// when runs have owed a day for RED_RUNS runs running, or when an owed day is on its last automatic try. The count of
// runs travels in a small artifact (--streak-prev, --streak-out); a run that finds none starts from 0.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

export const STORE = "https://mcp.horizonshield.dev/ledger/";
export const BATCH_SCHEMA = "hs-fair-price-receipt-batch-v1";
const UA = "hs-receipt-anchor/1 (+https://github.com/ogasurfproject-jpg/horizon-shield/tree/main/tools/receipts)";
export const sha256 = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

export function yesterday(now = new Date()) { return new Date(now.getTime() - 86400000).toISOString().slice(0, 10); }

// 7 days: a store or ledger outage over a weekend, or a week in which nobody looks, is taken back without a hand. A
// receipt anchored a week late is still bounded by Bitcoin, only less tightly (the bound is the entry's block, and the
// entry is later); past a week the late anchor says little more than a hand-run --date would, and someone should look.
// 3 runs: the job runs once a day (01:37 UTC dispatch, the schedule as a late fallback), so three days running owing a
// day is not a passing outage, and four days are still left to fix it before the oldest owed day leaves the window.
export const CATCH_UP_DAYS = 7, RED_RUNS = 3;
export const STREAK_SCHEMA = "hs-receipt-anchor-streak-v0";

// The days to look at, oldest first: CATCH_UP_DAYS days ending yesterday (UTC).
export function catchUpDays(now = new Date(), n = CATCH_UP_DAYS) {
  const y = Date.parse(yesterday(now) + "T00:00:00Z");
  return Array.from({ length: n }, (_x, i) => new Date(y - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
}

// prev: the previous run's state or null; owed: days this run could not finish; days: this run's window (oldest first).
// -> { state, level: "ok" | "warning" | "error", lines }
export function nextStreak(prev, owed, days) {
  let n = prev && prev.schema === STREAK_SCHEMA && Number.isInteger(prev.runs) && prev.runs >= 0 ? prev.runs : 0;
  if (!owed.length) return { state: { schema: STREAK_SCHEMA, runs: 0, owed: [] }, level: "ok", lines: n ? ["every day in the window is anchored or has no receipts (after " + n + " runs that owed one)"] : [] };
  n += 1;
  const last = owed.filter((d) => d === days[0]);
  const lines = [];
  let level = "warning";
  if (n >= RED_RUNS) { level = "error"; lines.push("::error::" + n + " runs running could not anchor every day; owed now: " + owed.join(", ")); }
  if (last.length) { level = "error"; lines.push("::error::" + last[0] + " is on its last automatic try (" + CATCH_UP_DAYS + " days); run the workflow by hand with date=" + last[0] + " when the store and the ledger answer"); }
  if (level === "warning") lines.push("::warning::owed: " + owed.join(", ") + " (the store or the ledger did not answer); the next run tries again; red at " + RED_RUNS + " runs running");
  return { state: { schema: STREAK_SCHEMA, runs: n, owed }, level, lines };
}

export async function collect(date, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl(STORE + "day/" + date, { headers: { "user-agent": UA, accept: "application/json" } });
  if (r.status !== 200) throw new Error("GET " + STORE + "day/" + date + " answered " + r.status);
  const day = await r.json();
  if (!day || day.schema !== "hs-fair-price-receipt-day-v1" || day.date !== date || !Array.isArray(day.receipts)) throw new Error("the day list is not an hs-fair-price-receipt-day-v1 for " + date);
  if (day.complete !== true) throw new Error("the day list says it is not complete");
  const good = [], refused = [];
  for (const h of [...new Set(day.receipts)].sort()) {
    if (!/^[0-9a-f]{64}$/.test(h)) { refused.push({ sha: h, why: "not a sha256" }); continue; }
    const g = await fetchImpl(STORE + h, { headers: { "user-agent": UA, accept: "application/json" } });
    if (g.status !== 200) { refused.push({ sha: h, why: "the store answered " + g.status }); continue; }
    let rec;
    try { rec = await g.json(); } catch (_e) { refused.push({ sha: h, why: "not JSON" }); continue; }
    if (!rec || typeof rec.claim !== "object" || rec.claim === null) { refused.push({ sha: h, why: "no claim" }); continue; }
    if (sha256(JSON.stringify(rec.claim)) !== h) { refused.push({ sha: h, why: "SHA-256(JSON.stringify(claim)) does not match" }); continue; }
    if (String(rec.claim.issued_at || "").slice(0, 10) !== date) { refused.push({ sha: h, why: "issued_at is not on " + date }); continue; }
    good.push({ sha: h, record: rec });
  }
  return { good, refused };
}

export function batchBytes(date, shas) {
  return JSON.stringify({ schema: BATCH_SCHEMA, date, count: shas.length, store: STORE, records: shas.map((sha) => ({ sha })),
    note: "Each sha is the SHA-256(JSON.stringify(claim)) of a HORIZON SHIELD fair-price receipt issued on this UTC day, served at store + sha and copied in horizon-shield ops/receipts/<date>.json. This entry's Bitcoin anchor bounds every listed receipt from above. It says the receipt existed; it does not say the price is right." });
}

// One day: list, recompute, copy, append. -> { day, state: "none" | "anchored" | "done" | "owed" | "copy_differs", refused, why }
// state "owed": the list could not be read or the append failed (try again later). Never throws for those.
// keepCopy: when true (catch-up), a copy already kept for the day is not written over with other bytes.
export async function anchorOne(date, { out, append, fetchImpl = globalThis.fetch, post = globalThis.fetch, env = process.env, keepCopy = false, log = console.log }) {
  let good, refused;
  try { ({ good, refused } = await collect(date, fetchImpl)); }
  catch (e) { return { day: date, state: "owed", refused: [], why: "the list could not be read: " + (e && e.message || e) }; }
  log(date + ": " + good.length + " receipts recompute, " + refused.length + " refused");
  for (const x of refused) log("  refused " + x.sha + ": " + x.why);
  if (!good.length && !refused.length) { log("no receipts on " + date + "; nothing to anchor"); return { day: date, state: "none", refused }; }
  mkdirSync(out, { recursive: true });
  const copy = { schema: "hs-fair-price-receipt-day-copy-v1", date, store: STORE, count: good.length, receipts: good, refused };
  const bytes = JSON.stringify(copy, null, 1) + "\n";
  const cp = join(out, date + ".json");
  if (keepCopy && existsSync(cp) && readFileSync(cp, "utf8") !== bytes) {
    return { day: date, state: "copy_differs", refused, why: cp + " is kept already and the store now serves another list for " + date + "; nothing appended, the copy is not rewritten" };
  }
  writeFileSync(cp, bytes);
  if (!good.length || !append) return { day: date, state: "done", refused };
  const url = (env.LEDGER_URL || "").replace(/\/$/, ""), tok = (env.LEDGER_ADMIN_TOKEN || "").trim();
  if (!url || !tok) return { day: date, state: "owed", refused, why: "--append needs LEDGER_URL and LEDGER_ADMIN_TOKEN" };
  const rcanon = batchBytes(date, good.map((x) => x.sha));
  const claim = sha256(rcanon);
  let r, j;
  try {
    r = await post(url + "/ledger/append", { method: "POST", headers: { "content-type": "application/json", "x-ledger-key": tok, "user-agent": UA },
      body: JSON.stringify({ work: "HORIZON SHIELD fair-price receipts " + date + " (" + good.length + ")", claim_sha256: claim, record_canonical: rcanon }) });
    j = await r.json().catch(() => null);
  } catch (e) { return { day: date, state: "owed", refused, why: "append failed: " + (e && e.message || e) }; }
  if (!(r.status === 201 || r.status === 200) || !j || j.n == null) return { day: date, state: "owed", refused, why: "append failed: HTTP " + r.status + " " + JSON.stringify(j).slice(0, 300) };
  log("anchored as ledger entry " + j.n + (j.dedup ? " (already there)" : "") + ", claim " + claim);
  const ip = join(out, "index.json");
  const idx = existsSync(ip) ? JSON.parse(readFileSync(ip, "utf8")) : { schema: "hs-fair-price-receipt-index-v1", days: {} };
  idx.days[date] = { ledger_entry: j.n, claim_sha256: claim, count: good.length };
  writeFileSync(ip, JSON.stringify(idx, null, 1) + "\n");
  return { day: date, state: "anchored", refused };
}

// The days of the window that still need a look: no entry in index.json, and not a kept copy with no receipt that
// recomputed (that day's refusals were reported on its day).
export function daysToTry(days, out) {
  const ip = join(out, "index.json");
  const idx = existsSync(ip) ? JSON.parse(readFileSync(ip, "utf8")) : { days: {} };
  return days.filter((d) => {
    if (idx.days && idx.days[d]) return false;
    const cp = join(out, d + ".json");
    if (!existsSync(cp)) return true;
    try { return JSON.parse(readFileSync(cp, "utf8")).count !== 0; } catch (_e) { return true; }
  });
}

// --catch-up: -> { rc, owed, findings, lines, state }
export async function catchUp({ out, append, now = new Date(), prev = null, fetchImpl, post, env, log = console.log }) {
  const days = catchUpDays(now);
  const todo = daysToTry(days, out);
  log("catch-up " + days[0] + " to " + days[days.length - 1] + ": " + (todo.length ? "looking at " + todo.join(", ") : "every day is anchored"));
  const owed = [], findings = [];
  for (const d of todo) {
    const r = await anchorOne(d, { out, append, fetchImpl, post, env, keepCopy: true, log });
    if (r.state === "owed") { owed.push(d); log("  owed " + d + ": " + r.why); }
    if (r.state === "copy_differs") findings.push("::error::" + r.why);
    if (r.refused.length) findings.push("::error::" + d + ": " + r.refused.length + " receipt(s) refused (see above)");
  }
  const st = nextStreak(prev, owed, days);
  const lines = findings.concat(st.lines);
  return { rc: findings.length || st.level === "error" ? 1 : 0, owed, findings, lines, state: st.state };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const out = opt("--out", "ops/receipts");
  if (args.includes("--catch-up")) {
    const pp = opt("--streak-prev"), po = opt("--streak-out");
    let prev = null;
    if (pp && existsSync(pp)) { try { prev = JSON.parse(readFileSync(pp, "utf8")); } catch (e) { console.log("::warning::the previous count cannot be read; starting from 0"); } }
    else console.log("no count from an earlier run; starting from 0");
    const r = await catchUp({ out, append: args.includes("--append"), prev });
    for (const l of r.lines) console.log(l);
    if (po) { mkdirSync(dirname(po), { recursive: true }); writeFileSync(po, JSON.stringify(r.state) + "\n"); }
    return r.rc;
  }
  const date = opt("--date", yesterday());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error("bad --date"); process.exit(1); }
  const r = await anchorOne(date, { out, append: args.includes("--append") });
  if (r.state === "owed") { console.error(r.why.startsWith("the list") ? "FAIL: " + r.why.replace(/^the list could not be read: /, "") : r.why); return 1; }
  return r.refused.length ? 1 : 0;
}

if (import.meta.url === "file://" + process.argv[1]) main().then((c) => process.exit(c), (e) => { console.error("FAIL: " + (e && e.message || e)); process.exit(1); });
