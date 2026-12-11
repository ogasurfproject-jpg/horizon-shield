// node test/list_paths_scan.test.mjs : jidec_list_paths says "absent" only when /paths read every entry (2026-12-10).
// Before, /paths read the newest 400 entries without saying so, and this tool answered "holds no anchored paths".
// Against a mock ledger (no network).
import worker from "../src/worker.js";
let n = 0, bad = 0;
const ok = (c, m) => { if (c) n++; else { bad++; console.error("FAIL:", m); } };
let PATHS;
const env = { LEDGER_SVC: { fetch: async (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/paths") return new Response(JSON.stringify(PATHS), { status: 200 });
  return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
} } };
async function call(name, args) {
  const r = await worker.fetch(new Request("https://jidec.horizonshield.dev/mcp", { method: "POST", headers: { "content-type": "application/json", origin: "https://claude.ai" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} } }) }), env);
  return (await r.json()).result;
}
const text = (res) => JSON.stringify(res);
const row = { n: 6, path_id: "a".repeat(64), purpose: "p", verdict: { ok: true }, ots_status: "confirmed", bitcoin_block: 1, url: "u" };

PATHS = { paths: [] };   // the answer of before the fix: no scan
let r = await call("jidec_list_paths");
ok(r.isError === true && !text(r).includes("holds no anchored paths"), "no scan, no paths: an error, never absent " + text(r).slice(0, 300));

PATHS = { paths: [], scan: { seq: 485, entries_read: { from_n: 1, to_n: 485 }, limit: 100, complete: true, does_not_establish: [] } };
r = await call("jidec_list_paths");
ok(!r.isError && text(r).includes("absent") && text(r).includes("read every entry"), "complete scan, no paths: absent " + text(r).slice(0, 300));

PATHS = { paths: [], scan: { seq: 900, entries_read: { from_n: 801, to_n: 900 }, limit: 100, complete: false, does_not_establish: ["x"] } };
r = await call("jidec_list_paths");
ok(r.isError === true, "incomplete scan, no paths: an error " + text(r).slice(0, 300));

PATHS = { paths: [row], scan: { seq: 485, entries_read: { from_n: 1, to_n: 485 }, limit: 100, complete: true, does_not_establish: [] } };
r = await call("jidec_list_paths");
ok(!r.isError && text(r).includes('\\"count\\":1') || text(r).includes('"count":1'), "one path, complete " + text(r).slice(0, 300));

PATHS = { paths: [row], scan: { seq: 900, entries_read: { from_n: 205, to_n: 900 }, limit: 100, complete: false, does_not_establish: ["x"] } };
r = await call("jidec_list_paths");
ok(!r.isError && text(r).includes("Not every anchored path is listed"), "paths, incomplete: listed and said so " + text(r).slice(0, 300));

PATHS = { paths: [row] };   // an old ledger with paths and no scan: the rows still come, marked not complete
r = await call("jidec_list_paths");
ok(!r.isError && text(r).includes("Not every anchored path may be listed"), "paths, no scan: listed, not called complete " + text(r).slice(0, 300));

console.log(bad ? `list_paths_scan: ${bad} FAIL` : `list_paths_scan: ALL PASS (${n})`);
process.exit(bad ? 1 : 0);
