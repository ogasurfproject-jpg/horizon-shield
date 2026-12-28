/* 診断の申し込みの受け口(/diagnosis)(2026-12-28)。ネットワーク無し: 本物の worker を、KV と fetch を差し替えて動かす。
   ブラウザの下調べ(OPTIONS)に答える。鍵の無い受け口なので、回数と長さに上限がある。変な本文では、LINE へ何も出さない。

   node workers/hs-kira-line/diagnosis_door_test.mjs
*/
import W from "./src/worker.js";
let fail = 0, checks = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + String(detail).slice(0, 300) : "")); if (!cond) fail++; };

let pushed = [];
globalThis.fetch = async (u, init) => { if (String(u).includes("api.line.me")) pushed.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); };
const makeEnv = (extra) => {
  const kv = new Map();
  return Object.assign({ LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: "U" + "c".repeat(32),
    SEEN_STORE: { get: async (k) => (kv.has(k) ? kv.get(k) : null), put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async () => ({ keys: [] }) } }, extra || {});
};
const U = "https://hs-kira-line.test.invalid/diagnosis";
async function send(body, { env = makeEnv(), method = "POST", type = "application/json", ip = "203.0.113.5" } = {}) {
  pushed = [];
  const jobs = [];
  const r = await W.fetch(new Request(U, { method, headers: { "Content-Type": type, "cf-connecting-ip": ip }, body: method === "POST" ? body : undefined }), env, { waitUntil: (p) => jobs.push(p) });
  await Promise.all(jobs);
  return { status: r.status, cors: r.headers.get("access-control-allow-origin"), allow: r.headers.get("access-control-allow-headers"), text: await r.text(), pushed: pushed.length, line: pushed[0] ? pushed[0].messages[0].text : "" };
}
const good = { kouji_type: "外壁塗装", prefecture: "千葉県", amount: "1200000", content: "本文", phone: "", timestamp: "2026/12/28", source: "shindan_form" };

console.log("[ブラウザの下調べ]");
const pre = await send(null, { method: "OPTIONS" });
check("OPTIONS に 200 番台で答え、許可の見出しが付く", pre.status >= 200 && pre.status < 300 && pre.cors === "*" && /content-type/i.test(pre.allow || ""), JSON.stringify(pre));
check("OPTIONS では LINE へ何も出ない", pre.pushed === 0);
const get = await W.fetch(new Request(U), makeEnv(), { waitUntil() {} });
check("GET は前のとおり 404", get.status === 404);

console.log("[ふつうの申し込み]");
for (const type of ["application/json", "text/plain;charset=UTF-8"]) {
  const r = await send(JSON.stringify(good), { type });
  check(type + " のどちらでも 1 通出る", r.status === 200 && r.cors === "*" && JSON.parse(r.text).ok === true && r.pushed === 1 && r.line.includes("1,200,000円"), JSON.stringify(r));
}
const none = await send(JSON.stringify({}));
check("空の申し込みは「未記入」と出る(前と同じ)", none.pushed === 1 && none.line.includes("未記入") && !none.line.includes("NaN"), none.line);

console.log("[長さと形]");
const long = await send(JSON.stringify({ ...good, content: "あ".repeat(6000), kouji_type: "x".repeat(500), phone: "0".repeat(400) }));
check("長い欄は切って届ける", long.pushed === 1 && (long.line.match(/あ/g) || []).length === 3000 && !long.line.includes("x".repeat(61)) && !long.line.includes("0".repeat(31)), long.line.length);
const huge = await send(JSON.stringify({ ...good, content: "a".repeat(30000) }));
check("20,000 字を超える本文は 413 で、何も出ない", huge.status === 413 && huge.pushed === 0 && huge.cors === "*", JSON.stringify(huge).slice(0, 200));
const odd = await send(JSON.stringify({ ...good, amount: "12abc" }));
check("数でない金額は「未記入」", odd.pushed === 1 && odd.line.includes("見積金額: 未記入"), odd.line);
for (const b of ["not json", "null", "5", '"x"']) {
  const r = await send(b);
  check("申し込みでない本文(" + b + ")では、何も出ない", r.pushed === 0 && r.status === 200 && JSON.parse(r.text).ok === false, JSON.stringify(r));
}
const obj = await send(JSON.stringify({ ...good, content: { a: 1 }, kouji_type: ["x"] }));
check("欄に物が入っていても落ちない", obj.status === 200 && obj.pushed === 1, JSON.stringify(obj).slice(0, 200));

console.log("[回数]");
const seen = [];
let left = 5;
const env = makeEnv({ DIAG_RL: { limit: async ({ key }) => { seen.push(key); return { success: left-- > 0 }; } } });
let total = 0, last;
for (let i = 0; i < 20; i++) { last = await send(JSON.stringify(good), { env, ip: "198.51.100.7" }); total += last.pushed; }
check("同じ所から 20 回でも、LINE へは上限までしか出ない", total === 5, total);
check("上限を超えた答えは 429 で、頁が読める", last.status === 429 && last.cors === "*" && JSON.parse(last.text).error === "too_many", JSON.stringify(last));
check("数えるのは、送ってきた所ごと", seen.every((k) => k === "diagnosis:198.51.100.7"));
const conf = await import("node:fs").then((m) => m.readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8"));
check("本番の設定に、その上限がある", /"name": "DIAG_RL"/.test(conf));

console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
