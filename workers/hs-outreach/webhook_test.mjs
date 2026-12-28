/* hs-outreach の /webhook/resend(2026-12-28): 鍵が置かれていない時も開けない。ネットワーク無し: 本物の worker を、KV を差し替えて動かす。

   node workers/hs-outreach/webhook_test.mjs
*/
import W from "./src/outreach.js";
let fail = 0, checks = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };
const makeEnv = (extra) => { const kv = new Map(); return Object.assign({ kv, OUTREACH_DATA: { get: async (k) => (kv.has(k) ? kv.get(k) : null), put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async () => ({ keys: [] }) } }, extra || {}); };
const bounce = (i) => JSON.stringify({ type: "email.bounced", data: { to: [`a${i}@example.invalid`] } });
const post = async (env, q, i = 0) => (await W.fetch(new Request("https://outreach.test.invalid/webhook/resend" + q, { method: "POST", body: bounce(i) }), env, { waitUntil() {} })).status;
const SECRET = "example-not-a-secret";

let env = makeEnv();
const got = []; for (let i = 0; i < 8; i++) got.push(await post(env, "", i));
check("鍵が無い時: 8 通とも 503、抑制にも状態にも何も書かれない", got.every((x) => x === 503) && env.kv.size === 0, { got, keys: [...env.kv.keys()] });
check("鍵が無い時は、s= を付けても開かない", (await post(env, "?s=undefined")) === 503 && (await post(env, "?s=")) === 503 && env.kv.size === 0);
env = makeEnv({ WEBHOOK_SECRET: SECRET });
check("鍵が違うと 401", (await post(env, "?s=wrong")) === 401 && (await post(env, "")) === 401 && env.kv.size === 0);
check("鍵が合えば、前と同じに抑制する", (await post(env, "?s=" + SECRET)) === 200 && [...env.kv.keys()].some((k) => k.startsWith("supp:")) && JSON.parse(env.kv.get("state")).bounces === 1, [...env.kv]);
for (let i = 1; i < 8; i++) await post(env, "?s=" + SECRET, i);
check("本物の 8 件で止まるのも、前と同じ", JSON.parse(env.kv.get("state")).paused === true);

console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
