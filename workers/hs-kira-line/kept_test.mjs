/* hs-kira-line v32: 届かなかった 1 通を消さない。大賀さんへの知らせでお客さまの通数を減らさない。プランが落ちたらその日に気付く。
   ネットワークには出ない。本物の worker を、KV・fetch・時計を差し替えて動かす。文は作った物だけ。

   KL_WORKER=../orig/worker.js node kept_test.mjs   → v31 では NG が出る
   node kept_test.mjs                               → すべて通過
*/
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.KL_WORKER ? path.resolve(HERE, process.env.KL_WORKER) : path.join(HERE, "src", "worker.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hskl-kept-"));
fs.copyFileSync(SRC, path.join(TMP, "worker.mjs"));
const W = (await import(path.join(TMP, "worker.mjs"))).default;
console.log("試す対象: " + SRC);

let fail = 0, checks = 0;
function check(label, cond, detail) {
  checks++;
  console.log((cond ? "  ok   " : "  NG   ") + label + (detail !== undefined && !cond ? "  → " + String(detail).slice(0, 300) : ""));
  if (!cond) fail++;
}
const realNow = Date.now.bind(Date);
let clock = 0;
Date.now = () => clock || realNow();
const T0 = Date.UTC(2026, 11, 24, 0, 0, 0);   // 12-24 09:00 JST

const SECRET = "s";
const OWNER = "U" + "c".repeat(32);
const CU = "U" + "7".repeat(32);
const CU2 = "U" + "6".repeat(32);
function makeEnv(opt) {
  const kv = new Map();
  const o = opt || {};
  return {
    LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: OWNER, ANTHROPIC_API_KEY: "test-not-a-key", KIRA_EST_WAIT_MS: "5", KIRA_SET_WAIT_MS: "5",
    _kv: kv,
    SEEN_STORE: {
      get: async (k) => { if (o.failGet && o.failGet(k)) throw new Error("kv down"); return kv.has(k) ? kv.get(k) : null; },
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
      list: async (q) => { const p = (q && q.prefix) || ""; if (o.failList && o.failList(p)) throw new Error("kv down"); return { keys: [...kv.keys()].filter((k) => k.startsWith(p)).map((name) => ({ name })) }; },
    },
  };
}
const sign = (body) => crypto.createHmac("sha256", SECRET).update(body).digest("base64");
async function send(env, events) {
  const body = JSON.stringify({ events });
  const waits = [];
  await W.fetch(new Request("https://x/webhook", { method: "POST", headers: { "content-type": "application/json", "x-line-signature": sign(body) }, body }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
const cron = async (env, c) => { const w = []; await W.scheduled(c ? { cron: c } : {}, env, { waitUntil: (p) => w.push(p) }); await Promise.all(w); };
const health = async (env) => (await W.fetch(new Request("https://x/health"), env, { waitUntil: () => {} })).json();

let calls = [], line = {}, quota = { type: "limited", value: 5000 }, used = 100, chat = "ご相談ありがとうございます。";
globalThis.fetch = async (url, init) => {
  const u = String(url);
  let body = null; try { body = JSON.parse((init && init.body) || "null"); } catch (_e) { body = null; }
  calls.push({ url: u, body, at: clock });
  if (u.includes("api.anthropic.com")) return new Response(JSON.stringify({ content: [{ type: "text", text: chat }] }), { status: 200 });
  if (u.includes("/message/reply")) return line.reply ? new Response(JSON.stringify({ message: line.reply[1] }), { status: line.reply[0] }) : new Response("{}", { status: 200 });
  if (u.includes("/message/push")) {
    const per = line.push && (line.push[body && body.to] || line.push["*"]);
    return per ? new Response(JSON.stringify({ message: per[1] }), { status: per[0] }) : new Response("{}", { status: 200 });
  }
  if (u.endsWith("/message/quota")) return new Response(JSON.stringify(quota), { status: 200 });
  if (u.endsWith("/message/quota/consumption")) return new Response(JSON.stringify({ totalUsage: used }), { status: 200 });
  return new Response("{}", { status: 200 });
};
const reset = () => { calls = []; line = {}; };
const replies = () => calls.filter((c) => c.url.includes("/message/reply"));
const pushesTo = (uid) => calls.filter((c) => c.url.includes("/message/push") && c.body && c.body.to === uid);
const texts = (c) => (c.body.messages || []).map((m) => m.text || "");
let n = 0;
const text = (uid, t) => ({ type: "message", replyToken: "rt" + (++n), source: { type: "user", userId: uid }, message: { type: "text", id: "m" + n, text: t } });
const LIMIT = [429, "You have reached your monthly limit."];
const keptKeys = (env, uid) => [...env._kv.keys()].filter((k) => k.startsWith("undeliv:" + (uid || "")));
const ownerQ = (env) => [...env._kv.keys()].filter((k) => k.startsWith("ownerq:")).map((k) => env._kv.get(k)).join("\n");
// 見積書の結果を、お客さまに届かない形で作る(push が上限で断られる。返信の口は無い)。
async function keepResult(env, uid, at, body) {
  clock = at;
  env._kv.set("estrec:" + uid, JSON.stringify({ received: [{ at: at - 60000, label: "写真" }], state: "reading" }));
  line = { push: { "*": LIMIT } };
  // 速報の文を作るのは estRead だが、ここでは控えの形だけを作る: 友だち追加のあいさつ(返信の口が無い時の push)を使う。
  await send(env, [{ type: "follow", source: { type: "user", userId: uid } }]);
}

console.log("\n1) あいさつは返信で送る(月の通数を使わない)");
{
  const env = makeEnv(); reset(); clock = T0;
  await send(env, [{ type: "follow", replyToken: "rt_f", source: { type: "user", userId: CU } }]);
  check("返信で送った", replies().length === 1 && /はじめまして/.test(texts(replies()[0])[0] || ""));
  check("push は使っていない", pushesTo(CU).length === 0, pushesTo(CU).length);
}

console.log("\n2) 返信の口が無く push が上限で断られた: 控えに置き、次にお客さまが書いた時の返信で先に渡す");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  check("控えが 1 通ある", keptKeys(env, CU).length === 1, keptKeys(env, CU).length);
  reset(); clock = T0 + 5 * 3600e3;
  await send(env, [text(CU, "こんにちは")]);
  const m = replies()[0] ? texts(replies()[0]) : [];
  check("返信は 1 回で、2 通(控え + 今の返事)", replies().length === 1 && m.length === 2, JSON.stringify(m.map((x) => x.slice(0, 20))));
  check("控えが先、頭におわびと時刻", /12\/24 09:00 にお送りするはずだったご連絡です/.test(m[0] || "") && /はじめまして/.test(m[0] || ""), (m[0] || "").slice(0, 80));
  check("届いたので控えは消えた", keptKeys(env, CU).length === 0);
  reset(); await send(env, [text(CU, "もう一つ")]);
  check("同じ物を 2 度送らない", replies().length === 1 && texts(replies()[0]).length === 1);
}

console.log("\n3) 返信が断られたら、控えは残す");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  reset(); clock = T0 + 3600e3; line = { reply: [400, "Invalid reply token"] };
  await send(env, [text(CU, "こんにちは")]);
  check("控えは残っている", keptKeys(env, CU).length === 1, keptKeys(env, CU).length);
}

console.log("\n4) 毎時: 上限の月でなければ、控えを push で送り直す。送れたら消す。2 度送らない");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  env._kv.delete("kira_push_blocked");   // 12-25 に払い直してプランが戻った、とする
  reset(); clock = T0 + 2 * 3600e3; quota = { type: "limited", value: 5000 }; used = 300;
  await cron(env);
  const p = pushesTo(CU);
  check("1 回 push した(おわび付き)", p.length === 1 && /にお送りするはずだったご連絡です/.test(texts(p[0])[0] || ""), p.length);
  check("送れたので消えた", keptKeys(env, CU).length === 0);
  reset(); clock += 3600e3; await cron(env);
  check("次の時間には送らない", pushesTo(CU).length === 0);
}

console.log("\n5) 上限の月の間は、毎時の送り直しで push しない");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  reset(); clock = T0 + 3600e3; quota = { type: "limited", value: 200 }; used = 200;
  await cron(env);
  check("push しない", pushesTo(CU).length === 0, pushesTo(CU).length);
  check("控えは残る", keptKeys(env, CU).length === 1);
}

console.log("\n6) 7 日より古い控えは、お客さまへ送らず、大賀さんに一度だけ知らせる。「未達」の一覧には残る");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  env._kv.delete("kira_push_blocked");
  reset(); clock = T0 + 8 * 24 * 3600e3; quota = { type: "limited", value: 5000 }; used = 10;
  await cron(env);
  check("お客さまへは控えを送らない(追客の文は別)", !pushesTo(CU).some((c) => /はじめまして|お送りするはずだった/.test(texts(c).join(""))), pushesTo(CU).map((c) => texts(c).join("").slice(0, 20)).join(" | "));
  check("大賀さんに知らせた", pushesTo(OWNER).some((c) => /7 日より前の、届いていない文/.test(texts(c)[0])));
  reset(); clock += 3600e3; await cron(env);
  check("2 度は知らせない", !pushesTo(OWNER).some((c) => /7 日より前/.test(texts(c)[0])));
  reset(); await send(env, [text(CU, "こんにちは")]);
  check("お客さまが書いても、古い控えは返信に付けない", replies().length === 1 && texts(replies()[0]).length === 1);
  reset(); await send(env, [text(OWNER, "未達")]);
  const t = replies()[0] ? texts(replies()[0]).join("\n") : "";
  check("「未達」の一覧に、7 日より前の印つきで出る", /届いていない文\(控え\) 1 通、1 人/.test(t) && /7 日より前。送りません/.test(t), t.slice(0, 120));
}

console.log("\n7) 通数の残りが 20% を切ったら、急がない知らせは貯め、大賀さんが何か送った時の返信でまとめて渡す");
{
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("kira_line_quota", JSON.stringify({ at: "x", month: "2026-12", type: "limited", limit: 200, used: 170 }));
  await W.fetch(new Request("https://x/diagnosis", { method: "POST", body: JSON.stringify({ kouji_type: "外壁塗装", prefecture: "神奈川", amount: "1200000" }) }), env, { waitUntil: async (p) => { await p; } });
  await new Promise((r) => setTimeout(r, 20));
  check("大賀さんへ push しない", pushesTo(OWNER).length === 0, pushesTo(OWNER).length);
  check("知らせは貯まった", /診断フォーム問い合わせ/.test(ownerQ(env)));
  reset(); await send(env, [text(OWNER, "おはよう")]);
  const m = replies()[0] ? texts(replies()[0]) : [];
  check("大賀さんへの返信の先頭に、貯まった知らせ", /届いていなかった知らせ 1 件/.test(m[0] || "") && /診断フォーム問い合わせ/.test(m[0] || ""), (m[0] || "").slice(0, 80));
  check("渡したので消えた", ownerQ(env) === "");
}

console.log("\n8) 通数に余裕がある時は、これまでどおり push で知らせる");
{
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("kira_line_quota", JSON.stringify({ at: "x", month: "2026-12", type: "limited", limit: 5000, used: 100 }));
  await W.fetch(new Request("https://x/diagnosis", { method: "POST", body: JSON.stringify({ kouji_type: "屋根" }) }), env, { waitUntil: async (p) => { await p; } });
  await new Promise((r) => setTimeout(r, 20));
  check("push した", pushesTo(OWNER).length === 1);
}

console.log("\n9) プランが下がった(5,000 → 200): その時間のうちに 1 回だけ知らせる。/health に出す");
{
  const env = makeEnv(); reset(); clock = Date.UTC(2026, 11, 1, 0, 0, 0);
  env._kv.set("kira_line_quota", JSON.stringify({ at: "2026-11-30T23:00:00Z", month: "2026-11", type: "limited", limit: 5000, used: 4100 }));
  quota = { type: "limited", value: 200 }; used = 0;
  await cron(env);
  const p = pushesTo(OWNER).filter((c) => /プランが下がりました/.test(texts(c)[0]));
  check("1 通知らせた", p.length === 1, p.length);
  check("知らせに 5000 通 → 200 通と、見る場所", p[0] && /5,000 通から 200 通/.test(texts(p[0])[0]) && /利用と請求/.test(texts(p[0])[0]));
  reset(); clock += 3600e3; await cron(env);
  check("次の時間には知らせない", !pushesTo(OWNER).some((c) => /プランが下がりました/.test(texts(c)[0])));
  const h = await health(env);
  check("/health line_plan_drop に from 5000 と to 200", h.line_plan_drop && h.line_plan_drop.from === 5000 && h.line_plan_drop.to === 200, JSON.stringify(h.line_plan_drop));
}

console.log("\n10) プランが下がった知らせも push が断られたら、貯めて次の返信で渡す");
{
  const env = makeEnv(); reset(); clock = Date.UTC(2026, 11, 1, 0, 0, 0);
  env._kv.set("kira_line_quota", JSON.stringify({ at: "x", month: "2026-11", type: "limited", limit: 5000, used: 10 }));
  quota = { type: "limited", value: 200 }; used = 200; line = { push: { "*": LIMIT } };
  await cron(env);
  check("貯まった", /プランが下がりました/.test(ownerQ(env)));
}

console.log("\n11) 受け取った記録があるのに AI が「受け取れていない」と書いたら、記録に沿った文に差し替える");
{
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("estrec:" + CU, JSON.stringify({ received: [{ at: T0 - 3600e3, label: "写真" }], state: "sent", state_at: T0 - 3000e3 }));
  chat = "写真が届いていないようです。もう一度お送りいただけますか?";
  await send(env, [text(CU, "写メ送りました")]);
  const t = replies()[0] ? texts(replies()[0]).join("\n") : "";
  check("差し替えた", !/届いていない|もう一度/.test(t) && /12\/24 08:00 に受け取っています/.test(t), t.slice(0, 100));
  const sys = (calls.filter((c) => c.url.includes("api.anthropic.com")).slice(-1)[0] || { body: {} }).body.system || "";
  check("モデルに記録と今の状態を渡した", /12\/24 08:00 写真を受け取った/.test(sys) && /お送り済み/.test(sys));
}

console.log("\n12) 記録を読めない時は、無いと言わず「確かめます」");
{
  const env = makeEnv({ failGet: (k) => k.startsWith("estrec:") }); reset(); clock = T0;
  chat = "写真が受け取れていないようです。もう一度送ってください。";
  await send(env, [text(CU2, "写真送りましたよね")]);
  const t = replies()[0] ? texts(replies()[0]).join("\n") : "";
  check("「確かめます」に差し替えた", /こちらで確かめます/.test(t) && !/受け取れていない/.test(t), t.slice(0, 100));
}

console.log("\n13) 記録の無いお客さまの返事は、差し替えない");
{
  const env = makeEnv(); reset(); clock = T0;
  chat = "見積書の全ページを写真で送ってください。";
  await send(env, [text(CU2, "見積もりが高い気がします")]);
  const t = replies()[0] ? texts(replies()[0]).join("\n") : "";
  check("AI の文のまま", /全ページを写真で送ってください/.test(t), t.slice(0, 80));
}

console.log("\n14) 控えの一覧を読めない時は、返信に何も付けず、何も消さない");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  const env2 = Object.assign({}, env, { SEEN_STORE: Object.assign({}, env.SEEN_STORE, { list: async () => { throw new Error("kv down"); } }) });
  reset(); clock = T0 + 3600e3; chat = "はい。";
  await send(env2, [text(CU, "こんにちは")]);
  check("返信は今の返事だけ", replies().length === 1 && texts(replies()[0]).length === 1);
  check("控えは残る", keptKeys(env, CU).length === 1);
  const h = await health(env2);
  check("/health は読めないと言う(0 と言わない)", h.line_undelivered === "unreadable", JSON.stringify(h.line_undelivered));
}

console.log("\n15) 1 回の返信は 5 通まで: 控えが多ければ 4 通まで付け、残りは次に");
{
  const env = makeEnv(); reset(); clock = T0;
  for (let i = 0; i < 5; i++) env._kv.set("undeliv:" + CU + ":" + String(T0 - 1000 * (10 - i)).padStart(14, "0") + "-a" + i, JSON.stringify({ at: T0 - 1000 * (10 - i), where: "x", topic: "", messages: [{ type: "text", text: "控え " + i }] }));
  chat = "はい。";
  await send(env, [text(CU, "こんにちは")]);
  const m = replies()[0] ? texts(replies()[0]) : [];
  check("5 通(控え 4 + 今の返事)、古い順", m.length === 5 && m[0] === "控え 0" && m[3] === "控え 3" && m[4] === "はい。", JSON.stringify(m));
  check("残り 1 通は次に", keptKeys(env, CU).length === 1);
}

console.log("\n15b) 「人が返す」の相手には、KIRA の控えを返信にも毎時にも付けない");
{
  const env = makeEnv(); reset();
  await keepResult(env, CU, T0);
  env._kv.delete("kira_push_blocked");
  env._kv.set("human:" + CU, JSON.stringify({ since: 1, by: "owner" }));
  reset(); clock = T0 + 3600e3; quota = { type: "limited", value: 5000 }; used = 10;
  await send(env, [text(CU, "こんにちは")]);
  await cron(env);
  check("返信にも push にも控えを付けない", !replies().concat(pushesTo(CU)).some((c) => /はじめまして/.test(texts(c).join(""))));
  check("控えは残る(「未達」に出る)", keptKeys(env, CU).length === 1);
}

console.log("\n16) 「未達」が無い時は、無いと言う");
{
  const env = makeEnv(); reset(); clock = T0;
  await send(env, [text(OWNER, "未達")]);
  const t = replies()[0] ? texts(replies()[0]).join("\n") : "";
  check("無いと言う", /届いていない文\(控え\)はありません/.test(t), t.slice(0, 80));
}

console.log("\n17) /health の版と欄");
{
  const env = makeEnv();
  const h = await health(env);
  check("version は v32-kept-20261225", h.version === "v32-kept-20261225", h.version);
  check("line_undelivered と owner_waiting と line_plan_drop がある", JSON.stringify(h.line_undelivered) === JSON.stringify({ items: 0, people: 0, oldest: null }) && h.owner_waiting && h.owner_waiting.items === 0 && h.line_plan_drop === null, JSON.stringify(h));
}

const EXPECT = 42;
console.log("\n確かめた数: " + checks + " (最低 " + EXPECT + ")");
if (checks < EXPECT) { console.log("  NG   試験がまるごと走っていません。"); fail++; }
console.log(fail ? "控えと知らせ: " + fail + " 件 NG" : "控えと知らせ すべて通過");
process.exit(fail ? 1 : 0);
