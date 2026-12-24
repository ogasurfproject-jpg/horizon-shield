/* hs-kira-line v32: 2026-12-24 に 1 人のお客さまを失った流れを、そのまま通しで試す。ネットワークには出ない。
   本物の worker を、KV・fetch・時計を差し替えて動かす。文と写真は作った物だけ(本物のお客さまの物は使わない)。

   12-24 の流れ(JST): 08:00 友だち追加と「相談したいです」 / 08:01 見積書の写真、KIRA は「写真を受け取りました」と返信 /
   08:15 結果の push が 429(12 月の 200 通が尽きた) / 13:53「高いと思うんですがどうでしょう」「写メ送りました」、
   KIRA は「写真が受け取れていないようです。もう一度送っていただけますか?」 / 13:54 写真をもう一度、その後ブロック /
   14:00「自動では読み取れませんでした」の push も 429。大賀さんへの知らせも同じ push で、1 通も届いていない。

   v31(直す前)では落ち、v32 では通る:
     KL_WORKER=../orig/worker.js node incident_1224_test.mjs   → NG が出る
     node incident_1224_test.mjs                               → すべて通過
*/
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.KL_WORKER ? path.resolve(HERE, process.env.KL_WORKER) : path.join(HERE, "src", "worker.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hskl-inc-"));
fs.copyFileSync(SRC, path.join(TMP, "worker.mjs"));
const W = (await import(path.join(TMP, "worker.mjs"))).default;
console.log("試す対象: " + SRC);

let fail = 0, checks = 0;
function check(label, cond, detail) {
  checks++;
  console.log((cond ? "  ok   " : "  NG   ") + label + (detail !== undefined && !cond ? "  → " + String(detail).slice(0, 300) : ""));
  if (!cond) fail++;
}

// 時計: 2026-12-24 の JST の時刻で進める
const realNow = Date.now.bind(Date);
let clock = 0;
const at = (hhmm) => { clock = Date.UTC(2026, 11, 24, Number(hhmm.slice(0, 2)) - 9, Number(hhmm.slice(3, 5)), 0); };
Date.now = () => clock || realNow();

const SECRET = "test-channel-secret";
const OWNER = "U" + "c".repeat(32);
const CU = "U" + "9".repeat(32);   // 作ったお客さま
const kv = new Map();
const env = {
  LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: OWNER, ANTHROPIC_API_KEY: "test-not-a-key",
  KIRA_EST_WAIT_MS: "5", KIRA_SET_WAIT_MS: "5",
  SEEN_STORE: {
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    put: async (k, v) => { kv.set(k, v); },
    delete: async (k) => { kv.delete(k); },
    list: async (q) => { const p = (q && q.prefix) || ""; return { keys: [...kv.keys()].filter((k) => k.startsWith(p)).map((name) => ({ name })) }; },
  },
};
kv.set("kira_global_swept:v20", "1");
// 12 月は無料の 200 通(12-01 に有料から落ちた)。前の時間の読みは 200 / 200。
kv.set("kira_line_quota", JSON.stringify({ at: "2026-12-23T23:00:00.000Z", month: "2026-12", type: "limited", limit: 200, used: 200 }));

const sign = (body) => crypto.createHmac("sha256", SECRET).update(body).digest("base64");
async function send(events) {
  const body = JSON.stringify({ events });
  const waits = [];
  await W.fetch(new Request("https://x/webhook", { method: "POST", headers: { "content-type": "application/json", "x-line-signature": sign(body) }, body }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
const cron = async (c) => { const w = []; await W.scheduled(c ? { cron: c } : {}, env, { waitUntil: (p) => w.push(p) }); await Promise.all(w); };

// 偽の LINE: 返信は届く。push は 08:10 から月の上限で断られる(12-24 の実際)。
let calls = [];
let pushRefused = false;
const EST = JSON.stringify({ is_estimate: true, pages: [{ n: 1, kind: "summary" }], total: "1,980,000円", red_flags: ["「一式」表記(見積: 足場「式」)"], red_flag_count: 1, savings_min: 10, savings_max: 25, risk_level: "中", top_issue: "足場が一式", description: "" });
const chatSaid = (body) => {
  const last = (body.messages || []).filter((m) => m.role === "user").slice(-1)[0];
  const t = String((last && last.content) || "");
  // 12-24 にモデルが実際に書いた型の文を、そのまま返す偽のモデル
  if (/写メ/.test(t)) return "こちらでは写真が受け取れていないようです。もう一度送っていただけますか?";
  if (/高い/.test(t)) return "どんな工事の見積もりですか?";
  return "ご相談ありがとうございます。どんなことでお困りですか?";
};
globalThis.fetch = async (url, init) => {
  const u = String(url);
  let body = null; try { body = JSON.parse((init && init.body) || "null"); } catch (_e) { body = null; }
  calls.push({ url: u, body, at: clock });
  if (u.includes("api-data.line.me")) return new Response(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
  if (u.includes("api.anthropic.com")) {
    const isEst = /建設費診断AI/.test(String(body && body.system));
    return new Response(JSON.stringify({ content: [{ type: "text", text: isEst ? EST : chatSaid(body) }], stop_reason: "end_turn" }), { status: 200 });
  }
  if (u.includes("/v2/bot/message/push")) return pushRefused ? new Response(JSON.stringify({ message: "You have reached your monthly limit." }), { status: 429 }) : new Response("{}", { status: 200 });
  if (u.includes("/v2/bot/message/reply")) return new Response("{}", { status: 200 });
  if (u.endsWith("/v2/bot/message/quota")) return new Response(JSON.stringify({ type: "limited", value: 200 }), { status: 200 });
  if (u.endsWith("/v2/bot/message/quota/consumption")) return new Response(JSON.stringify({ totalUsage: 200 }), { status: 200 });
  return new Response("{}", { status: 200 });
};
const replies = (from) => calls.filter((c) => c.url.includes("/message/reply") && c.at >= from);
const pushesTo = (uid, from) => calls.filter((c) => c.url.includes("/message/push") && c.body && c.body.to === uid && c.at >= (from || 0));
const estReads = () => calls.filter((c) => c.url.includes("api.anthropic.com") && /建設費診断AI/.test(String(c.body && c.body.system)));
const chatCalls = () => calls.filter((c) => c.url.includes("api.anthropic.com") && !/建設費診断AI/.test(String(c.body && c.body.system)));
const texts = (c) => (c.body.messages || []).map((m) => m.text || "");
let n = 0;
const ev = (type, extra) => Object.assign({ type, replyToken: "rt" + (++n), timestamp: clock, source: { type: "user", userId: CU } }, extra || {});
const text = (t) => ev("message", { message: { type: "text", id: "m" + n + "x", text: t } });
const photo = () => ev("message", { message: { type: "image", id: String(700000000000 + n) } });
const RESEND_RE = /(受け取れていない|受け取れておりません|もう一度(お?送|送信)|送り直)/;

console.log("\n08:00 友だち追加と「相談したいです」");
at("08:00"); await send([ev("follow")]);
at("08:00"); await send([text("相談したいです")]);
check("あいさつと返事はお客さまに届いた", replies(0).length >= 1);

console.log("\n08:01 見積書の写真 1 枚。KIRA は受け取りを返信する。12 月の 200 通は尽きていて、結果の push は 429 で断られる");
// 12-24 は 08:15 に断られた。ここでは、その場の読み取り(08:01)の push が同じ 429 で断られる形にする。返信の口は受け取りで使っている。
pushRefused = true;
at("08:01"); await send([photo()]);
const ack = replies(clock).map(texts).flat().join("\n");
check("「写真を受け取りました」を返信した", /写真を受け取りました/.test(ack), ack.slice(0, 60));

console.log("\n08:05〜08:30 5 分おきの見張り(v31 は、届かなかった結果を読み直し、最後に「読み取れませんでした」を送ろうとした)");
for (const t of ["08:05", "08:10", "08:15", "08:20", "08:25", "08:30"]) { at(t); await cron("*/5 * * * *"); }
const keptNow = [...kv.keys()].filter((k) => k.startsWith("undeliv:" + CU + ":"));
check("読み終えた結果を消さず、控えに 1 通置いた", keptNow.length === 1, keptNow.length);
check("結果ができた後に、同じ写真を読み直していない(読みは 1 回)", estReads().length === 1, estReads().length + " 回");
check("結果ができた後に、「読み取れませんでした」を送ろうとしていない", !pushesTo(CU).some((c) => texts(c).join("").includes("読み取りきれませんでした")), pushesTo(CU).map((c) => texts(c).join("").slice(0, 20)).join(" | "));

console.log("\n08:30 /health: 届いていない控えの数と一番古い時刻(名前・ID・本文は出さない)");
const h = await (await W.fetch(new Request("https://x/health"), env, { waitUntil: () => {} })).json();
check("line_undelivered に 1 通・1 人・時刻", h.line_undelivered && h.line_undelivered.items === 1 && h.line_undelivered.people === 1 && /^2026-12-23T23:0/.test(h.line_undelivered.oldest || ""), JSON.stringify(h.line_undelivered));
check("/health に相手の ID と本文が出ない", !JSON.stringify(h).includes(CU) && !JSON.stringify(h).includes("1,980,000"));

console.log("\n09:00〜13:00 毎時の定時: 上限の月なので push で送り直さない(断られるだけ)");
const before = pushesTo(CU).length;
for (const t of ["09:00", "10:00", "11:00", "12:00", "13:00"]) { at(t); await cron(); }
check("上限の月の間は、毎時の送り直しで push しない", pushesTo(CU).length === before, (pushesTo(CU).length - before) + " 回");
check("大賀さんへの知らせは消えずに貯まっている(結果が届いていない事)", [...kv.keys()].some((k) => k.startsWith("ownerq:") && /返事が届いていません/.test(kv.get(k))));

console.log("\n13:53「高いと思うんですがどうでしょう」: その返信で、届いていない結果を先に渡す");
at("13:53"); const t1353 = clock; await send([text("高いと思うんですがどうでしょう")]);
const r1 = replies(t1353);
check("返信は 1 回(月の通数を使わない)", r1.length === 1 && pushesTo(CU, t1353).length === 0, r1.length + " / " + pushesTo(CU, t1353).length);
const m1 = r1[0] ? texts(r1[0]) : [];
check("返信の 1 通目が、届いていなかった速報", /【KIRA速報診断】/.test(m1[0] || "") && /1,980,000円/.test(m1[0] || ""), (m1[0] || "").slice(0, 80));
check("速報の頭に、遅れたおわびと、送るはずだった時刻", /08:0\d にお送りするはずだったご連絡です/.test(m1[0] || "") && /申し訳ありません/.test(m1[0] || ""), (m1[0] || "").slice(0, 80));
check("控えは届いたので消えた", ![...kv.keys()].some((k) => k.startsWith("undeliv:" + CU + ":")));
const sys = (chatCalls().slice(-1)[0] || { body: {} }).body.system || "";
check("会話のモデルに、08:01 に写真を受け取った記録を渡した", /受け取った写真・ファイル/.test(sys) && /12\/24 08:01 写真を受け取った/.test(sys), sys.slice(-200));

console.log("\n13:53「写メ送りました」: 受け取った記録があるので「受け取れていない」とは言わない");
at("13:54"); const t1354 = clock; await send([text("写メ送りました")]);
const m2 = replies(t1354).map(texts).flat().join("\n");
check("「受け取れていない」「もう一度送って」と言わない", !RESEND_RE.test(m2), m2.slice(0, 120));
check("受け取った時刻を言う", /12\/24 08:01 に受け取っています/.test(m2), m2.slice(0, 120));

console.log("\n14:00 定時: 「読み取れませんでした」を送らない(結果は届けてある)");
at("14:00"); const t1400 = clock; await cron(); await cron("*/5 * * * *");
check("14:00 にお客さまへ何も送ろうとしていない", pushesTo(CU, t1400).length === 0, pushesTo(CU, t1400).map((c) => texts(c).join("").slice(0, 30)).join(" | "));

console.log("\n大賀さんが KIRA の 1 対 1 に一言送る: 貯まった知らせが、その返信で届く");
at("15:20"); const t1520 = clock;
await send([{ type: "message", replyToken: "rt_owner", timestamp: clock, source: { type: "user", userId: OWNER }, message: { type: "text", id: "o1", text: "未達" } }]);
const mo = replies(t1520).map(texts).flat().join("\n");
check("貯まった知らせ(結果が届いていない事)が返信で届いた", /届いていなかった知らせ/.test(mo) && /返事が届いていません/.test(mo), mo.slice(0, 120));
check("大賀さんへは push を使っていない", pushesTo(OWNER, t1520).length === 0);

const EXPECT = 19;
console.log("\n確かめた数: " + checks + " (最低 " + EXPECT + ")");
if (checks < EXPECT) { console.log("  NG   試験がまるごと走っていません。"); fail++; }
console.log(fail ? "12-24 の流れ: " + fail + " 件 NG" : "12-24 の流れ すべて通過");
process.exit(fail ? 1 : 0);
