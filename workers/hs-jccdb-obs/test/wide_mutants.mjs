// hs-jccdb-obs: each plausible wrong build of the wide-word read must be caught by test/wide.test.mjs (2026-12-25). Offline.
//   node test/wide_mutants.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
const test = new URL("./wide.test.mjs", import.meta.url).pathname;
const MUTANTS = {
  "does not look at the width": ["  if (!w.fts) return false;\n  const r = await db.prepare", "  if (w.fts || !w.fts) return false;\n  const r = await db.prepare"],
  "scans with LIKE (matches words that only contain it)": ['sql.push("(" + HAY + " GLOB ? OR " + HAY + " GLOB ?)"); binds.push(t + "*", "*[^a-z0-9]" + t + "*");', 'sql.push("(" + HAY + " LIKE ? OR " + HAY + " LIKE ?)"); binds.push(t + "%", "%" + t + "%");'],
  "ignores the narrowing (always FTS5 first)": ['w = g || f.period || a.source_id ? scanOf(w) : crossOf(w);', 'w = crossOf(w);'],
  "no hint": ['function narrowHint(t) {\n  return', 'function narrowHint(t) {\n  return undefined; return'],
  "the wide page is sorted, not in rid order": ['order: "f.rowid", wide: "cross"', 'order: "o.layer, o.item_name", wide: "cross"'],
  "threshold 5,000,000 (never wide)": ["const WIDE_ROWS = 50000;", "const WIDE_ROWS = 5000000;"],
};
const dir = mkdtempSync(path.join(tmpdir(), "obs-mutants-"));
let missed = 0;
for (const [name, [from, to]] of Object.entries(MUTANTS)) {
  if (src.split(from).length !== 2) { console.log("CANNOT MAKE  " + name); missed++; continue; }
  const file = path.join(dir, name.replace(/\W+/g, "_") + ".mjs");
  writeFileSync(file, src.replace(from, to));
  const r = spawnSync(process.execPath, [test], { env: { ...process.env, WORKER: file }, encoding: "utf8" });
  const caught = r.status !== 0;
  if (!caught) missed++;
  console.log((caught ? "CAUGHT  " : "MISSED  ") + name + (caught ? "  (" + ((r.stdout.match(/^FAIL .*/m) || [""])[0]).slice(5, 100) + ")" : ""));
}
rmSync(dir, { recursive: true, force: true });
console.log(missed ? missed + " wrong builds not caught" : "every wrong build is caught");
process.exit(missed ? 1 : 0);
