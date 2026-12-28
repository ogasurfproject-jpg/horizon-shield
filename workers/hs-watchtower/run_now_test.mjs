/* hs-watchtower の /run-now(2026-12-28): 鍵が置かれていない時も開けない。ネットワーク無し。

   node workers/hs-watchtower/run_now_test.mjs
*/
import W from "./src/worker.js";
let fail = 0, checks = 0, asked = 0, wrote = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };
globalThis.fetch = async () => { asked++; return new Response("{}", { status: 200 }); };
const st = { bind: () => st, run: async () => { wrote++; return {}; }, all: async () => ({ results: [] }), first: async () => null };
const DB = { prepare: () => st, batch: async (x) => { wrote += x.length; return []; } };
const go = async (env, h) => { asked = wrote = 0; const r = await W.fetch(new Request("https://watchtower.test.invalid/run-now", { headers: h || {} }), { DB, ...env }, { waitUntil() {} }); return { status: r.status, asked, wrote }; };
let r = await go({}); check("鍵が無い時は 503 で、何も見に行かず、何も書かない", r.status === 503 && r.asked === 0 && r.wrote === 0, r);
r = await go({}, { "X-Run-Now-Token": "undefined" }); check("鍵が無い時は、見出しを付けても開かない", r.status === 503 && r.asked === 0, r);
r = await go({ RUN_NOW_TOKEN: "example-not-a-secret" }, { "X-Run-Now-Token": "wrong" }); check("鍵が違うと 403", r.status === 403 && r.asked === 0, r);
r = await go({ RUN_NOW_TOKEN: "example-not-a-secret" }, { "X-Run-Now-Token": "example-not-a-secret" }); check("鍵が合えば、前と同じに見に行く", r.status === 200 && r.asked > 0, r);
const h = await W.fetch(new Request("https://watchtower.test.invalid/health"), { DB }, { waitUntil() {} }); check("/health は前と同じ", h.status === 200);
console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
