// hs-ccdb-mcp: each plausible wrong build must be caught by test/ccdb.test.mjs (2026-12-25). Offline.
//   node test/mutants.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
const test = new URL("./ccdb.test.mjs", import.meta.url).pathname;
const MUTANTS = {
  "keeps failures too": ['  if (res.isError || sc.error) {\n    return toolText(', '  if (res.isError || sc.error) {\n    if (key) { try { await theCache().put(key, new Response(JSON.stringify({ read_at: new Date().toISOString(), sc: { ...sc, fetch_failed: sc.fetch_failed === true } }))); } catch (e) {} }\n    return toolText('],
  "key keeps the order of the arguments": ['new TextEncoder().encode(canon(args || {}))', 'new TextEncoder().encode(JSON.stringify(args || {}))'],
  "GET /mcp answers 200": ['url.pathname === "/mcp" ? 405 : 200', '200'],
  "read_at inside a kept answer": ['          return toolText(kept.sc);', '          return toolText({ ...kept.sc, read_at: kept.read_at });'],
  "no x-answer-read-at header": ['          if (meta) meta.readAt = kept.read_at;', '          void meta;'],
  "the header on a batch too": ['      const outs = (await Promise.all(body.map((m) => handle(m, env, ctx, url.host)))).filter(Boolean);\n      return outs.length ? json(outs) :',
    '      const bm = {};\n      const outs = (await Promise.all(body.map((m) => handle(m, env, ctx, url.host, bm)))).filter(Boolean);\n      return outs.length ? json(outs, 200, bm.readAt ? { "x-answer-read-at": bm.readAt } : {}) :'],
  "no cache at all": ['const theCache = () => (typeof caches !== "undefined" && caches && caches.default) || null;', 'const theCache = () => null;'],
  "kept for a day": ['const CACHE_SECONDS = 21600;', 'const CACHE_SECONDS = 86400;'],
};
const dir = mkdtempSync(path.join(tmpdir(), "ccdb-mutants-"));
let missed = 0;
for (const [name, [from, to]] of Object.entries(MUTANTS)) {
  if (src.split(from).length !== 2) { console.log("CANNOT MAKE  " + name + " (the text to change is not found once)"); missed++; continue; }
  const file = path.join(dir, name.replace(/\W+/g, "_") + ".mjs");
  writeFileSync(file, src.replace(from, to));
  const r = spawnSync(process.execPath, [test], { env: { ...process.env, WORKER: file }, encoding: "utf8" });
  const caught = r.status !== 0;
  if (!caught) missed++;
  console.log((caught ? "CAUGHT  " : "MISSED  ") + name + (caught ? "  (" + (r.stdout.match(/^FAIL .*/m) || [""])[0].slice(6, 90) + ")" : ""));
}
rmSync(dir, { recursive: true, force: true });
console.log(missed ? missed + " wrong builds not caught" : "every wrong build is caught");
process.exit(missed ? 1 : 0);
