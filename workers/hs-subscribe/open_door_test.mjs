/* hs-subscribe (2026-12-28): 誰でも LINE へ試しの知らせを出せた GET /test を外した。2 回目の登録で、最初に登録した日が消えない。
   ネットワーク無し: 本物の worker を、KV と fetch を差し替えて動かす。

   node workers/hs-subscribe/open_door_test.mjs
*/
import W from "./src/worker.js";
let fail = 0, checks = 0, lines = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };
globalThis.fetch = async (u) => { if (String(u).includes("api.line.me")) lines++; return new Response("{}", { status: 200 }); };
const kv = new Map();
const env = { LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: "Uowner", SUBSCRIBERS: { get: async (k) => (kv.has(k) ? kv.get(k) : null), put: async (k, v) => { kv.set(k, v); } } };
const t = await W.fetch(new Request("https://subscribe.test.invalid/test"), env);
const body = await t.text();
check("GET /test は閉じている(405)", t.status === 405, t.status);
check("LINE へ何も出ず、設定の有無も教えない", lines === 0 && !/TOKEN_SET|TO_SET/.test(body), body);
const post = async (name) => (await W.fetch(new Request("https://subscribe.test.invalid/", { method: "POST", headers: { "content-type": "application/json", Origin: "https://shield.the-horizons-innovation.com" }, body: JSON.stringify({ email: "member@example.invalid", name, lang: "jp" }) }), env)).status;
const K = "subscriber:jp:member@example.invalid";
check("1 回目の登録", (await post("A")) === 200 && !!JSON.parse(kv.get(K)).created_at);
kv.set(K, JSON.stringify({ ...JSON.parse(kv.get(K)), created_at: "2026-06-01T00:00:00.000Z" }));
check("2 回目の登録でも、最初に登録した日が残る", (await post("B")) === 200 && JSON.parse(kv.get(K)).created_at === "2026-06-01T00:00:00.000Z" && JSON.parse(kv.get(K)).name === "B", kv.get(K));
check("人数は 1 のまま", kv.get("count:jp") === "1", kv.get("count:jp"));
kv.set(K, "not json");
check("前の記録が壊れていても、登録はできる", (await post("C")) === 200 && JSON.parse(kv.get(K)).name === "C");
console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
