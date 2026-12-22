// tools/receipts/anchor_day_test.mjs: the receipt anchor job offline (2026-10-19). Run: node tools/receipts/anchor_day_test.mjs
import { collect, batchBytes, sha256, STORE, yesterday, catchUpDays, catchUp, anchorOne, nextStreak, CATCH_UP_DAYS, RED_RUNS, STREAK_SCHEMA } from "./anchor_day.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
let n = 0, bad = 0;
const ok = (c, m) => { n++; console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
const D = "2026-10-20";
const claim = (w) => ({ work: w, unit: "㎡", fair_min: 1, fair_avg: 2, fair_max: 3, source: "HORIZON SHIELD souba-db", issued_at: D + "T01:02:03.000Z" });
const c1 = claim("a"), c2 = claim("b"), c3 = { ...claim("c"), issued_at: "2026-10-19T23:59:59.000Z" };
const h1 = sha256(JSON.stringify(c1)), h2 = sha256(JSON.stringify(c2)), h3 = sha256(JSON.stringify(c3));
const tampered = "f".repeat(64);
const store = { [h1]: { claim: c1 }, [h2]: { claim: c2 }, [h3]: { claim: c3 }, [tampered]: { claim: c1 } };
const fake = (day) => async (u) => {
  if (u === STORE + "day/" + D) return new Response(JSON.stringify(day), { status: 200 });
  const h = u.slice(STORE.length);
  return store[h] ? new Response(JSON.stringify(store[h]), { status: 200 }) : new Response("{}", { status: 404 });
};
const dayOf = (list, extra) => ({ schema: "hs-fair-price-receipt-day-v1", date: D, complete: true, receipts: list, ...(extra || {}) });
let r = await collect(D, fake(dayOf([h2, h1, h1])));
ok(r.good.map((x) => x.sha).join() === [h1, h2].sort().join() && !r.refused.length, "the day's receipts recompute, duplicates collapse, sorted");
r = await collect(D, fake(dayOf([h1, tampered, h3, "0".repeat(64)])));
ok(r.good.length === 1 && r.refused.length === 3, "a claim that does not recompute, one issued on another day, and one the store does not have are refused, not anchored");
let threw = false;
try { await collect(D, fake(dayOf([h1], { complete: false }))); } catch (_e) { threw = true; }
ok(threw, "an incomplete list is an error, not a smaller day");
threw = false;
try { await collect(D, async () => new Response("down", { status: 503 })); } catch (_e) { threw = true; }
ok(threw, "a list that cannot be read is an error, never an empty day");
const b = JSON.parse(batchBytes(D, [h1, h2]));
ok(b.schema === "hs-fair-price-receipt-batch-v1" && b.count === 2 && b.records[1].sha === h2 && batchBytes(D, [h1, h2]) === batchBytes(D, [h1, h2]), "the batch lists each receipt as records[i].sha, the same bytes every time");
ok(yesterday(new Date("2026-10-21T00:30:00Z")) === "2026-10-20", "the default day is yesterday in UTC");

// 2026-12-22: --catch-up. A day missed (store or ledger down) is taken back by a later run; red only when it lasts.
const NOW = new Date("2026-12-22T01:37:00Z");
const W = catchUpDays(NOW);
ok(W.length === CATCH_UP_DAYS && CATCH_UP_DAYS === 7 && W[0] === "2026-12-15" && W[6] === "2026-12-21", "catch-up: the 7 days ending yesterday, oldest first (" + W.join(",") + ")");
const claimOn = (d, w) => ({ work: w, unit: "㎡", fair_min: 1, fair_avg: 2, fair_max: 3, source: "HORIZON SHIELD souba-db", issued_at: d + "T05:00:00.000Z" });
const world = () => {
  const recs = {}, lists = {};
  const put = (d, w) => { const c = claimOn(d, w), h = sha256(JSON.stringify(c)); recs[h] = { claim: c }; (lists[d] = lists[d] || []).push(h); return h; };
  const st = { up: true, ledgerUp: true, posts: [], gets: [] };
  st.fetchImpl = async (u) => {
    st.gets.push(u);
    if (!st.up) throw new Error("fetch failed");
    if (u.startsWith(STORE + "day/")) { const d = u.slice((STORE + "day/").length); return new Response(JSON.stringify({ schema: "hs-fair-price-receipt-day-v1", date: d, complete: true, receipts: lists[d] || [] }), { status: 200 }); }
    const h = u.slice(STORE.length);
    return recs[h] ? new Response(JSON.stringify(recs[h]), { status: 200 }) : new Response("{}", { status: 404 });
  };
  st.post = async (u, init) => {
    if (!st.ledgerUp) return new Response("busy", { status: 503 });
    const b = JSON.parse(init.body); st.posts.push(b);
    return new Response(JSON.stringify({ n: 900 + st.posts.length }), { status: 201 });
  };
  st.env = { LEDGER_URL: "https://ledger.example", LEDGER_ADMIN_TOKEN: "t" };
  return { put, st, recs, lists };
};
const tmpRoot = mkdtempSync(join(tmpdir(), "receipt-catchup-"));
const quiet = () => {};
try {
  const out = join(tmpRoot, "r1");
  mkdirSync(out);
  const { put, st } = world();
  const hOld = put("2026-12-16", "a"); put("2026-12-20", "b"); put("2026-12-21", "c");
  writeFileSync(join(out, "index.json"), JSON.stringify({ schema: "hs-fair-price-receipt-index-v1", days: { "2026-12-15": { ledger_entry: 1, claim_sha256: "x", count: 1 } } }, null, 1) + "\n");
  // run 1: the store is down: every day not yet anchored is owed, a warning, exit 0
  st.up = false;
  let r = await catchUp({ out, append: true, now: NOW, prev: null, fetchImpl: st.fetchImpl, post: st.post, env: st.env, log: quiet });
  ok(r.rc === 0 && r.owed.join() === W.slice(1).join() && r.state.runs === 1 && r.lines.some((l) => l.startsWith("::warning::owed: ")) && !st.posts.length,
     "catch-up: store down, one run: the 6 unanchored days are owed, a warning, exit 0 (" + r.owed.length + ")");
  ok(!st.gets.some((u) => u.endsWith("day/2026-12-15")), "catch-up: a day in index.json is not asked again");
  // run 2: still down -> warning; run 3: red
  r = await catchUp({ out, append: true, now: NOW, prev: r.state, fetchImpl: st.fetchImpl, post: st.post, env: st.env, log: quiet });
  ok(r.rc === 0 && r.state.runs === 2, "catch-up: two runs running owing days: still a warning");
  const r3 = await catchUp({ out, append: true, now: NOW, prev: r.state, fetchImpl: st.fetchImpl, post: st.post, env: st.env, log: quiet });
  ok(r3.rc === 1 && r3.state.runs === RED_RUNS && RED_RUNS === 3 && r3.lines.some((l) => l.startsWith("::error::3 runs running")), "catch-up: " + RED_RUNS + " runs running: red");
  // the store is back: the missed days are anchored, oldest first, the empty ones cost one GET and leave nothing
  st.up = true;
  r = await catchUp({ out, append: true, now: NOW, prev: r3.state, fetchImpl: st.fetchImpl, post: st.post, env: st.env, log: quiet });
  const idx = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
  ok(r.rc === 0 && r.state.runs === 0 && st.posts.map((b) => JSON.parse(b.record_canonical).date).join() === "2026-12-16,2026-12-20,2026-12-21"
     && idx.days["2026-12-16"].ledger_entry === 901 && idx.days["2026-12-15"].ledger_entry === 1 && !existsSync(join(out, "2026-12-17.json")),
     "catch-up: store back: the three days with receipts are anchored oldest first, empty days leave no file, the count resets");
  ok(JSON.parse(readFileSync(join(out, "2026-12-16.json"), "utf8")).receipts[0].sha === hOld, "catch-up: the late day's copy holds its receipt");
  // the next run: nothing left to do but empty days
  const before = st.posts.length;
  r = await catchUp({ out, append: true, now: NOW, prev: r.state, fetchImpl: st.fetchImpl, post: st.post, env: st.env, log: quiet });
  ok(r.rc === 0 && st.posts.length === before, "catch-up: a run after that appends nothing again");

  // the ledger refuses the append: the copy is kept, the day is owed, and the next run appends the same bytes
  const out2 = join(tmpRoot, "r2"); mkdirSync(out2);
  const w2 = world(); w2.put("2026-12-21", "d");
  w2.st.ledgerUp = false;
  r = await catchUp({ out: out2, append: true, now: NOW, prev: null, fetchImpl: w2.st.fetchImpl, post: w2.st.post, env: w2.st.env, log: quiet });
  const kept = readFileSync(join(out2, "2026-12-21.json"), "utf8");
  ok(r.rc === 0 && r.owed.join() === "2026-12-21" && !existsSync(join(out2, "index.json")), "catch-up: the ledger answers 503: the day is copied and owed, a warning");
  w2.st.ledgerUp = true;
  r = await catchUp({ out: out2, append: true, now: NOW, prev: r.state, fetchImpl: w2.st.fetchImpl, post: w2.st.post, env: w2.st.env, log: quiet });
  ok(r.rc === 0 && JSON.parse(readFileSync(join(out2, "index.json"), "utf8")).days["2026-12-21"] && readFileSync(join(out2, "2026-12-21.json"), "utf8") === kept,
     "catch-up: the ledger back: the same copy, now in index.json");

  // a kept copy is never rewritten with other bytes: the store now lists another receipt for that day
  const out3 = join(tmpRoot, "r3"); mkdirSync(out3);
  const w3 = world(); w3.put("2026-12-20", "e");
  w3.st.ledgerUp = false;
  await catchUp({ out: out3, append: true, now: NOW, prev: null, fetchImpl: w3.st.fetchImpl, post: w3.st.post, env: w3.st.env, log: quiet });
  const k3 = readFileSync(join(out3, "2026-12-20.json"), "utf8");
  w3.put("2026-12-20", "f"); w3.st.ledgerUp = true;
  r = await catchUp({ out: out3, append: true, now: NOW, prev: null, fetchImpl: w3.st.fetchImpl, post: w3.st.post, env: w3.st.env, log: quiet });
  ok(r.rc === 1 && readFileSync(join(out3, "2026-12-20.json"), "utf8") === k3 && !w3.st.posts.length && r.findings.some((l) => l.includes("not rewritten")),
     "catch-up: a kept copy the store now contradicts is a finding (red); not rewritten, nothing appended");

  // a day whose every receipt was refused is done (reported on its day), not asked again every day
  const out4 = join(tmpRoot, "r4"); mkdirSync(out4);
  writeFileSync(join(out4, "2026-12-19.json"), JSON.stringify({ schema: "hs-fair-price-receipt-day-copy-v1", date: "2026-12-19", count: 0, receipts: [], refused: [{ sha: "f".repeat(64), why: "x" }] }));
  const w4 = world();
  r = await catchUp({ out: out4, append: true, now: NOW, prev: null, fetchImpl: w4.st.fetchImpl, post: w4.st.post, env: w4.st.env, log: quiet });
  ok(r.rc === 0 && !w4.st.gets.some((u) => u.endsWith("day/2026-12-19")), "catch-up: a kept day with no receipt that recomputed is not asked again");

  // the oldest day of the window owed: its last automatic try, red at once
  const s1 = nextStreak(null, [W[0], W[3]], W);
  ok(s1.level === "error" && s1.state.runs === 1 && s1.lines.some((l) => l.includes(W[0] + " is on its last automatic try")), "streak: the oldest day owed is red on the first run");
  const s2 = nextStreak({ schema: STREAK_SCHEMA, runs: 7, owed: [W[3]] }, [], W);
  ok(s2.level === "ok" && s2.state.runs === 0 && s2.lines[0].includes("after 7 runs"), "streak: a run that owes nothing resets");
  ok(nextStreak({ schema: "other", runs: 9 }, [W[4]], W).state.runs === 1, "streak: a count of another schema is not trusted");

  // --date (a run by hand) is as before: a list that cannot be read is owed, and main turns that into exit 1
  const a1 = await anchorOne("2026-12-18", { out: join(tmpRoot, "r5"), append: true, fetchImpl: async () => new Response("down", { status: 503 }), post: st.post, env: st.env, log: quiet });
  ok(a1.state === "owed" && /answered 503/.test(a1.why), "by hand: a list that cannot be read is owed, never an empty day");
} finally { rmSync(tmpRoot, { recursive: true, force: true }); }
console.log(bad ? bad + " FAIL / " + n : "ALL PASS (" + n + ")");
process.exit(bad ? 1 : 0);
