// hs-jccdb-obs: a word that matches more than 50,000 US rows (2026-12-25). Offline, node:sqlite in memory.
// The same worker is also run with its width check answered "0 rows" (the read before this change), and the two answers are
// compared: the counts are always the same; narrowed by a period or a source, the rows are the same too; not narrowed, only
// the order of the rows, order_note and the one added sentence may differ.
//   node test/wide.test.mjs          (WORKER=<path> runs it on another build; test/mutants.mjs uses it)
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
const here = path.dirname(new URL(import.meta.url).pathname);
const W = await import(process.env.WORKER ? "file://" + process.env.WORKER : "../src/worker.js");
let pass = 0, fail = 0;
const ok = (c, m, x = "") => { if (c) pass++; else { fail++; console.log("FAIL " + m + (x ? "  <<< " + String(x).slice(0, 200) : "")); } };

const schema = (db) => {
  db.exec(fs.readFileSync(path.join(here, "../schema/0001_init.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(here, "../schema/0003_obs3.sql"), "utf8"));
};
const us = new DatabaseSync(":memory:"), jp = new DatabaseSync(":memory:");
schema(us); schema(jp);
us.exec("CREATE VIRTUAL TABLE obs2_fts USING fts5(item_name, spec, category, content='obs2', content_rowid='rid', detail=none, columnsize=0, tokenize='unicode61')");
const ins = us.prepare("INSERT INTO obs2 (rid, obs_id, country, layer, category, item_name, spec, unit, geo_level, geo_code, geo_name, price, currency, price_basis, price_status, period, source_id, period_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
const LAYERS = ["labor", "material", "work", "equipment"];
let rid = 0;
const row = (name, spec, i, src, period) => { rid++; ins.run(rid, rid.toString(16).padStart(16, "0"), "US", LAYERS[i % 4], "Test", name, spec, "EA", "state", i % 3 ? "48" : "06", i % 3 ? "Texas" : "California",
  i % 5 ? 100 + (i % 97) : null, "USD", "unit_price", i % 5 ? "public_domain" : "not_published", period, src, period + "-01-01"); };
us.exec("BEGIN");
for (let i = 0; i < 50050; i++) row("Widetestword part " + (i % 700), i % 2 ? "spec " + i : null, i, i % 10 ? "src-a" : "src-b", i % 4 ? "2024" : "2025");
for (let i = 0; i < 40; i++) row("Prewidetestword lookalike " + i, null, i, "src-b", "2025");    // FTS5 does not match these; LIKE '%widetestword%' would
for (let i = 0; i < 120; i++) row("Narrowword item " + i, null, i, "src-a", "2025");
us.exec("COMMIT");
us.exec("INSERT INTO obs2_fts(obs2_fts) VALUES('rebuild')");
const built = JSON.stringify({ fts: true, obs2_fingerprint_sha256: "t" });
us.prepare("INSERT INTO meta VALUES ('built_v3', ?), ('built_v3_fts', ?)").run(built, built);
jp.prepare("INSERT INTO meta VALUES ('built_v3', ?)").run(JSON.stringify({ fts: false }));
for (const s of ["src-a", "src-b"]) us.prepare("INSERT INTO sources2 (source_id, country, title, publisher, url, retrieved_at, license, values_copied, body) VALUES (?, 'US', ?, 'test', 'https://example.org/', '2026-01-01', 'public domain', 1, '{}')").run(s, s);

let LOG = [];
const mk = (db, narrowAll) => ({ prepare(sql) { let args = []; const st = { bind: (...a) => { args = a; return st; },
  first: async () => { LOG.push(sql); if (narrowAll && /LIMIT 50001/.test(sql)) return { n: 0 }; return db.prepare(sql).get(...args) ?? null; },
  all: async () => { LOG.push(sql); return { results: db.prepare(sql).all(...args) }; } }; return st; } });
const envNow = { DB: mk(jp), DB_US: mk(us) }, envBefore = { DB: mk(jp), DB_US: mk(us, true) };
const call = async (env, tool, args) => { LOG = []; const out = await W.callTool(env, tool, args, { internal: true }); return { out, sql: LOG }; };
const ftsCount = (q, extra = "", binds = []) => us.prepare("SELECT COUNT(*) AS n FROM obs2_fts f JOIN obs2 o ON o.rid = f.rowid WHERE f.obs2_fts MATCH ?" + extra).get(q, ...binds).n;
const drop = (o, ks) => { const x = { ...o }; for (const k of ks) delete x[k]; return x; };

// 1. a wide word, nothing else narrowing it: FTS5 first, the page in rid order
for (const tool of ["jccdb_us_prices", "jccdb_observations"]) {
  const args = tool === "jccdb_observations" ? { country: "US", query: "widetestword", limit: 25, offset: 40 } : { query: "widetestword", limit: 25, offset: 40 };
  const now = await call(envNow, tool, args), before = await call(envBefore, tool, args);
  const n = ftsCount('"widetestword"*');
  ok(now.out.matched === n && before.out.matched === n, tool + ": wide word, matched is the FTS5 count (" + n + ")", now.out.matched + " / " + before.out.matched);
  ok(JSON.stringify(now.out.by_layer) === JSON.stringify(before.out.by_layer) && JSON.stringify(now.out.by_status) === JSON.stringify(before.out.by_status), tool + ": by_layer and by_status as before");
  ok(now.sql.some((s) => /LIMIT 50001/.test(s)), tool + ": the width is looked at first (LIMIT 50001)");
  ok(now.sql.filter((s) => /COUNT\(\*\)/.test(s) && !/LIMIT 50001/.test(s)).every((s) => /obs2_fts f CROSS JOIN obs2 o/.test(s) && !/rid IN \(SELECT rowid FROM obs2_fts/.test(s)), tool + ": the count reads FTS5 first (CROSS JOIN), not rid IN (SELECT ...)");
  ok(now.sql.some((s) => /^SELECT o\.rid FROM obs2_fts f CROSS JOIN obs2 o .* ORDER BY f\.rowid LIMIT/.test(s)), tool + ": the page is read in rid order from FTS5");
  const rids = now.out.rows.map((r) => r.obs_id);
  ok(rids.length === 25 && rids.every((x, i) => i === 0 || x > rids[i - 1]) && now.out.next_offset === 65, tool + ": 25 rows in rid order, next_offset 65", JSON.stringify(rids.slice(0, 3)));
  ok(typeof now.out.order_note === "string" && /Broad query/.test(now.out.order_note), tool + ": order_note says the rows are not sorted");
  ok(typeof now.out.narrow_hint === "string" && /layer/.test(now.out.narrow_hint) && /state/.test(now.out.narrow_hint) && /50,000/.test(now.out.narrow_hint) && /[ぁ-ん]/.test(now.out.narrow_hint), tool + ": narrow_hint names layer, state and another word, in Japanese and English");
  ok(before.out.narrow_hint === undefined, tool + ": the read before this change has no hint (the test's own check)");
}
// 2. wide, narrowed by a period or a source: no FTS5, the same rows in the same order as the FTS5 read
for (const [tool, args] of [["jccdb_us_prices", { query: "widetestword", period: "2025" }], ["jccdb_us_prices", { query: "widetestword", source_id: "src-b", offset: 30 }],
  ["jccdb_observations", { country: "US", query: "widetestword", period: "2025" }], ["jccdb_observations", { country: "US", query: "widetestword", source_id: "src-b" }]]) {
  const now = await call(envNow, tool, args), before = await call(envBefore, tool, args);
  const tag = tool + " " + JSON.stringify(args);
  ok(now.out.matched === before.out.matched && now.out.matched > 0, tag + ": the same count", now.out.matched + " / " + before.out.matched);
  ok(JSON.stringify(now.out.rows) === JSON.stringify(before.out.rows) && now.out.rows.length > 0, tag + ": the same rows in the same order");
  ok(JSON.stringify(drop(now.out, ["search", "narrow_hint"])) === JSON.stringify(drop(before.out, ["search", "narrow_hint"])), tag + ": the rest of the answer is the same");
  ok(now.out.search.US === "word_scan" && !now.sql.some((s) => /obs2_fts MATCH/.test(s) && !/LIMIT 50001/.test(s)), tag + ": mode word_scan, FTS5 is not read past the width check");
  ok(!now.out.rows.some((r) => /^Prewidetestword/.test(r.item_name)), tag + ": a word that only contains it (Prewidetestword) is not matched, as in FTS5");
}
// 3. a narrow word: the same answer, byte for byte
for (const [tool, args] of [["jccdb_us_prices", { query: "narrowword" }], ["jccdb_us_prices", { query: "narrowword", offset: 30, period: "2025" }], ["jccdb_observations", { country: "US", query: "narrowword" }], ["jccdb_search_items", { query: "narrowword" }]]) {
  const now = await call(envNow, tool, args), before = await call(envBefore, tool, args);
  ok(JSON.stringify(now.out) === JSON.stringify(before.out) && now.out.narrow_hint === undefined, tool + " " + JSON.stringify(args) + ": a narrow word, the answer is unchanged");
}
// 4. search_items: the counts by layer for a wide word come from the FTS5-first read
const si = await call(envNow, "jccdb_search_items", { query: "widetestword" }), siB = await call(envBefore, "jccdb_search_items", { query: "widetestword" });
ok(JSON.stringify(si.out.observations_by_layer) === JSON.stringify(siB.out.observations_by_layer) && si.out.observations_available === ftsCount('"widetestword"*'), "search_items: wide word, the counts by layer as before");
ok(typeof si.out.narrow_hint === "string" && si.sql.some((s) => /obs2_fts f CROSS JOIN obs2 o/.test(s)), "search_items: the wide count reads FTS5 first, and says how to narrow");
console.log(fail ? `hs-jccdb-obs wide: ${fail} FAIL, ${pass} pass` : `hs-jccdb-obs wide: ALL PASS (${pass})`);
process.exit(fail ? 1 : 0);
