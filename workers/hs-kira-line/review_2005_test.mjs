/* hs-kira-line v32: 番人(個人)の読み(2005、2045)で直した所。ネットワークには出ない。文と写真は作った物だけ。
   1. 「受け取れていない」の差し替えは、こちらが写真・ファイルを受け取れていない、と言う文だけ。見積書の中身の「見当たりません」は消さない。
   2. 控えの結果が同じ返信の上に付いた時の文。
   3. 新しい控えと新しい結果は、まだ届いていない別の写真の結果を消さない。
   4. 控えを付けた返信が 400 で断られても、今の返事は届ける。控えは 3 回で付けるのをやめる。
   5. 返信の口が無効の 400 は、控えのせいにしない。まとめて断られた時、受け付けない 1 通が、ほかの控えを道連れにしない。

   node review_2005_test.mjs
*/
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.KL_WORKER ? path.resolve(HERE, process.env.KL_WORKER) : path.join(HERE, "src", "worker.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hskl-rev-"));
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
const CU = "U" + "5".repeat(32);
function makeEnv() {
  const kv = new Map();
  return {
    LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: OWNER, ANTHROPIC_API_KEY: "test-not-a-key", KIRA_EST_WAIT_MS: "5", KIRA_SET_WAIT_MS: "5",
    _kv: kv,
    SEEN_STORE: {
      get: async (k) => (kv.has(k) ? kv.get(k) : null),
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
      list: async (q) => { const p = (q && q.prefix) || ""; return { keys: [...kv.keys()].filter((k) => k.startsWith(p)).map((name) => ({ name })) }; },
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

let calls = [], chat = "はい。", estOut = [], replyRule = null, pushRule = null;
const EST = (total) => JSON.stringify({ is_estimate: true, pages: [{ n: 1, kind: "summary" }], total, red_flags: [], red_flag_count: 0, savings_min: 0, savings_max: 0, risk_level: "低", top_issue: "", description: "" });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  let body = null; try { body = JSON.parse((init && init.body) || "null"); } catch (_e) { body = null; }
  calls.push({ url: u, body });
  if (u.includes("api-data.line.me")) return new Response(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]), { status: 200, headers: { "content-type": "image/jpeg" } });
  if (u.includes("api.anthropic.com")) {
    if (/建設費診断AI/.test(String(body && body.system))) {
      const o = estOut.length > 1 ? estOut.shift() : estOut[0];
      if (!o || o.status) return new Response("{}", { status: (o && o.status) || 500 });
      return new Response(JSON.stringify({ content: [{ type: "text", text: o.text }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ content: [{ type: "text", text: chat }] }), { status: 200 });
  }
  if (u.includes("/message/reply")) { const r = replyRule && replyRule(body); return r ? new Response(JSON.stringify({ message: r[1] }), { status: r[0] }) : new Response("{}", { status: 200 }); }
  if (u.includes("/message/push")) { const r = pushRule && pushRule(body); return r ? new Response(JSON.stringify({ message: r[1] }), { status: r[0] }) : new Response("{}", { status: 200 }); }
  if (u.endsWith("/message/quota")) return new Response(JSON.stringify({ type: "limited", value: 5000 }), { status: 200 });
  if (u.endsWith("/message/quota/consumption")) return new Response(JSON.stringify({ totalUsage: 10 }), { status: 200 });
  return new Response("{}", { status: 200 });
};
const reset = () => { calls = []; replyRule = null; pushRule = null; };
const replies = () => calls.filter((c) => c.url.includes("/message/reply"));
const pushesTo = (uid) => calls.filter((c) => c.url.includes("/message/push") && c.body && c.body.to === uid);
const texts = (c) => (c.body.messages || []).map((m) => m.text || "");
let n = 0;
const text = (uid, t) => ({ type: "message", replyToken: "rt" + (++n), source: { type: "user", userId: uid }, message: { type: "text", id: "m" + n, text: t } });
const photo = (uid) => ({ type: "message", replyToken: "rt" + (++n), source: { type: "user", userId: uid }, message: { type: "image", id: String(800000000000 + n) } });
const LIMIT = [429, "You have reached your monthly limit."];
const keptKeys = (env) => [...env._kv.keys()].filter((k) => k.startsWith("undeliv:" + CU + ":"));
const keptRecs = (env) => keptKeys(env).sort().map((k) => JSON.parse(env._kv.get(k)));
const lastReply = () => { const r = replies().slice(-1)[0]; return r ? texts(r) : []; };
async function say(state, user, ai) {
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("estrec:" + CU, JSON.stringify({ received: [{ at: T0 - 3600e3, label: "写真" }], state, state_at: T0 - 3000e3 }));
  chat = ai;
  await send(env, [text(CU, user)]);
  return lastReply().join("\n");
}

console.log("\n1-a) 見積書の中身の「見当たりません」(KIRA の答え)は差し替えない(結果を送り済みのお客さま)");
for (const ai of ["お見積書を拝見しました。「足場代」の内訳が見当たりません。業者に確認してください。",
  "見積書を確認しました。養生費の項目が見当たりません。", "お写真を拝見しました。塗料の品名が見当たりません。",
  "見積書の明細に、廃材処分費が見つかりません。", "PDF を確認したところ、保証期間の記載が見当たりません。", "写真の 2 枚目に、単価の欄が見つかりません。"]) {
  const t = await say("sent", "この見積もり高いですか", ai);
  check("そのまま: " + ai.slice(0, 24), t === ai, t);
}
console.log("\n1-b) 「見積書に…の記載が見つかりません」の型も差し替えない");
for (const ai of ["見積書に撤去費の記載が見つかりません。別途請求の恐れがあります。", "見積書には諸経費の内訳が見当たりません。",
  "見積書は一式が多く、数量が見当たりません。", "写真は鮮明ですが、足場の面積が見つかりません。", "見積書も拝見しましたが、高圧洗浄の単価が見当たりません。",
  "ファイルを開きましたが、合計金額が見当たりません。", "添付は2ページですが、明細が見つかりません。"]) {
  const t = await say("sent", "どうでしょう", ai);
  check("そのまま: " + ai.slice(0, 24), t === ai, t);
}
console.log("\n1-c) 業者から見積書が届かない、の相談は差し替えない");
for (const [user, ai] of [["業者から見積もりがまだ届きません", "まだ見積書が届いていないのですね。1 週間ほど待って催促してみてください。"],
  ["工務店から見積書が届いていません", "見積書が届いていないのですね。催促しましょう。"], ["会社に頼んだ見積もりが来ない", "見積もりがまだ届いていないようですね。"],
  ["先方から見積りが届かない", "見積書がまだ届いていないなら、電話で確認を。"], ["業者の見積書が遅い", "見積書が届いていないのは不安ですね。"],
  ["業者から PDF の見積もりが届かない", "見積書がまだ届いていないとのこと、業者に連絡を。"]]) {
  const t = await say("sent", user, ai);
  // 業者・会社の語には、前からの「業者チェック」の一言が後ろに付く。AI の文が消えずに先頭にあるかを見る。
  check("そのまま: " + user, t.startsWith(ai) && !/に受け取っています/.test(t), t);
}
console.log("\n1-d) 結果を送った後に、足りないページを頼むのは差し替えない(sent)");
for (const ai of ["足りない写真があれば、もう一度お送りください。", "明細のページがあれば、もう一度お送りください。", "2 ページ目だけ、再度お送りいただけますか。",
  "ぼやけた写真は、送り直していただけると助かります。", "別の見積書があれば、もう一度送ってください。", "表紙以外のページも、再度お送りください。"]) {
  const t = await say("sent", "ほかにありますか", ai);
  check("そのまま: " + ai.slice(0, 24), t === ai, t);
}
console.log("\n1-e) 12-24 の型「写真が受け取れていない」は差し替える");
for (const ai of ["こちらでは写真が受け取れていないようです。もう一度送っていただけますか?", "写真が受け取れておりません。", "画像がまだ受信できていないようです。",
  "こちらでは写メが届いていないようです。", "ファイルが受け取れていません。お手数ですが送り直してください。", "添付が届いておりません。"]) {
  const t = await say("sent", "写メ送りました", ai);
  check("差し替えた: " + ai.slice(0, 24), /12\/24 08:00 に受け取っています/.test(t) && t !== ai, t);
}
console.log("\n1-f) 「写真がまだこちらでは確認できていない」の型も差し替える");
for (const ai of ["写真がまだこちらでは確認できていないようです", "画像はまだこちらで確認できていません。", "写真がこちらでは見当たりません。",
  "PDFがまだ確認できておりません。", "写メがこちらでは見つかりません。", "ファイルはまだ確認できていないようです。"]) {
  const t = await say("sent", "どうなりましたか", ai);
  check("差し替えた: " + ai.slice(0, 24), /に受け取っています/.test(t), t);
}
console.log("\n1-g) お客さまが送ったと言う時の「見積書がまだ届いていない」は差し替える");
for (const [user, ai] of [["さっき送りました", "見積書がまだ届いていないようです"], ["写メ送ったよ", "見積書がまだ届いていません"],
  ["送りました、届きましたか", "見積もりが届いていないようです"], ["写真送った", "見積書はまだ届いていないようです"],
  ["見てくれましたか", "見積書がこちらに届いていないようです"], ["PDF送信しました", "見積りがまだ届いておりません"]]) {
  const t = await say("sent", user, ai);
  check("差し替えた: " + user + " / " + ai.slice(0, 16), /に受け取っています/.test(t), t);
}
console.log("\n1-h) 確認中(reading)の「もう一度送って」は差し替える");
{
  const t = await say("reading", "送りましたけど", "お手数ですが、写真をもう一度お送りください。");
  check("差し替えた(確認中と言う)", /いま中身を確認しています/.test(t), t);
}

console.log("\n1-i) 「〜の写真」がお客さまの送った物でない時と、業者が写真を送ってこない相談は差し替えない");
for (const [user, ai] of [["写真のとおりですが高いですか", "写真を拝見すると、下地の写真が見当たりません。施工前の写真をもらっておくと安心です。"],
  ["工事の写真をくれません", "施工中の写真が届いていないなら、提出を求めてよいです。"], ["業者が写真を送ってこない", "業者からの写真が届いていないのは不安ですね。"],
  ["業者が写真を送ってこない", "写真が届いていないのは不安ですね。"], ["業者に写真を送ったのに返事が無い", "写真が届いていないのかもしれません。電話で確かめてください。"],
  ["口頭で金額だけ言われました", "見積書をいただいていないなら、書面で出してもらいましょう。"], ["保証は", "見積書の保証の欄が見当たりません。"],
  ["どうですか", "見積書は、数量が見当たりません。"], ["どうですか", "見積書は、一式が多く、数量が見当たりません。"], ["どうですか", "写真は、外壁の部分しか見当たりません。"]]) {
  const t = await say("sent", user, ai);
  check("そのまま: " + user + " / " + ai.slice(0, 16), t.startsWith(ai) && !/に受け取っています/.test(t), t);
}
console.log("\n1-j) 業者の見積書を送ったと言う時、結果を聞いている時、「受信が確認できていない」「いただいていない」の型は差し替える");
for (const [user, ai] of [["業者の見積書を写メで送りました", "見積書がまだ届いていないようです。"], ["工務店の見積もり、さっき送ったんですが", "お見積書の写真がまだ届いていないようです。"],
  ["さっき送りました", "お見積書をまだいただいていないようです。"], ["見積もりの返事はまだですか", "まだお見積書をいただいていないようです。お手数ですがお送りください。"],
  ["送ったよ", "写真の受信が確認できていません。"], ["送りました", "お客さまからの写真が届いておりません。"],
  ["送りました", "下地の写真は確認できています。見積書の写真が届いていません。"], ["写メ送りました", "お送りいただいた写真が、こちらでは確認できていません。"],
  ["送りました", "写真は、まだ届いていないようです。"], ["送りました", "写真が、まだこちらのほうでは確認できていません。"],
  ["送りました", "お写真はまだ、こちらの方で受け取れておりません。"]]) {
  const t = await say("sent", user, ai);
  check("差し替えた: " + user + " / " + ai.slice(0, 16), /に受け取っています/.test(t) && !t.includes(ai), t);
}

console.log("\n2) 控えの結果が同じ返信の上に付く時と、付かない時の文");
{
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("estrec:" + CU, JSON.stringify({ received: [{ at: T0 - 3600e3, label: "写真" }], state: "kept", state_at: T0 - 3000e3 }));
  env._kv.set("undeliv:" + CU + ":" + String(T0 - 3000e3).padStart(14, "0") + "-aa", JSON.stringify({ at: T0 - 3000e3, where: "見積書の速報", topic: "est", label: "見積書の写真", messages: [{ type: "text", text: "【KIRA速報診断】テスト" }], tries: 0, state_after: "sent", ids: ["p1"] }));
  chat = "こちらでは写真が受け取れていないようです。";
  await send(env, [text(CU, "写メ送りました")]);
  const m = lastReply();
  check("上に控えの結果、下に「この上のメッセージでお送りしました。遅くなり申し訳ありません。」", m.length === 2 && /【KIRA速報診断】/.test(m[0]) && /確認の結果は、この上のメッセージでお送りしました。遅くなり申し訳ありません。/.test(m[1]), JSON.stringify(m));
  const env2 = makeEnv(); reset();
  env2._kv.set("estrec:" + CU, JSON.stringify({ received: [{ at: T0 - 3600e3, label: "写真" }], state: "kept", state_at: T0 - 3000e3 }));
  await send(env2, [text(CU, "写メ送りました")]);
  const m2 = lastReply();
  check("控えが付かない時は「確認の結果は、このトークにお送りします。」", m2.length === 1 && /確認の結果は、このトークにお送りします。/.test(m2[0]) && !/この上の/.test(m2[0]), JSON.stringify(m2));
}

console.log("\n3) 新しい控えと新しい結果は、まだ届いていない別の写真の結果を消さない");
{
  // 写真 A の結果が届かず控え → 写真 B(間が空いて別の見積書)の時に返信が断られ、B の結果も届かず控え。A は消えない。
  const env = makeEnv(); reset(); clock = T0; estOut = [{ text: EST("1,111,000円") }]; pushRule = () => LIMIT;
  await send(env, [photo(CU)]);
  check("A の結果が控えに 1 通", keptKeys(env).length === 1 && /1,111,000円/.test(keptRecs(env)[0].messages[0].text));
  clock = T0 + 10 * 60e3; estOut = [{ text: EST("2,222,000円") }]; replyRule = () => [500, "boom"];
  await send(env, [photo(CU)]);
  const r = keptRecs(env);
  check("B の結果を足しても、A の結果は残る(2 通)", r.length === 2 && r.some((x) => /1,111,000円/.test(x.messages[0].text)) && r.some((x) => /2,222,000円/.test(x.messages[0].text)), r.map((x) => x.messages[0].text.slice(-20)).join(" | "));
  reset(); clock = T0 + 20 * 60e3; chat = "はい。";
  await send(env, [text(CU, "どうですか")]);
  const m = lastReply();
  check("次の返信で、古い順に A、B、今の返事", m.length === 3 && /1,111,000円/.test(m[0]) && /2,222,000円/.test(m[1]) && m[2] === "はい。", JSON.stringify(m.map((x) => x.slice(-12))));
  check("渡したので控えは 0", keptKeys(env).length === 0);
}
{
  // 「お待ちください」の控えは、その後の結果が置き換える
  const env = makeEnv(); reset(); clock = T0; estOut = [{ status: 500 }]; pushRule = () => LIMIT; replyRule = (b) => (b.messages || []).some((x) => /中身を確認します/.test(x.text || "")) ? null : null;
  await send(env, [photo(CU)]);
  const w = keptRecs(env);
  check("読めない時の「確認に少し時間がかかっています」が控え(state_after reading)", w.length === 1 && w[0].state_after === "reading", JSON.stringify(w.map((x) => x.state_after)));
  clock = T0 + 6 * 60e3; estOut = [{ text: EST("3,333,000円") }];
  await cron(env, "*/5 * * * *");
  const r = keptRecs(env);
  check("結果ができたら、「お待ちください」は消え、結果だけが残る", r.length === 1 && /3,333,000円/.test(r[0].messages[0].text), r.map((x) => x.messages[0].text.slice(0, 20)).join(" | "));
}
{
  // 同じ写真を含む見直し(写真が足された)は、前の結果を置き換える
  const env = makeEnv(); reset(); clock = T0; estOut = [{ text: EST("4,000,000円") }]; pushRule = () => LIMIT;
  await send(env, [photo(CU)]);
  clock = T0 + 60e3; estOut = [{ text: EST("4,400,000円") }]; replyRule = () => [500, "boom"];
  await send(env, [photo(CU)]);
  const r = keptRecs(env);
  check("同じ写真を含む見直しは、前の結果を置き換える(1 通)", r.length === 1 && /4,400,000円/.test(r[0].messages[0].text), r.map((x) => x.messages[0].text.slice(-24)).join(" | "));
}
{
  // 新しい結果が push で届いても、まだ届いていない別の写真の結果は消さない
  const env = makeEnv(); reset(); clock = T0; estOut = [{ text: EST("5,555,000円") }]; pushRule = () => LIMIT;
  await send(env, [photo(CU)]);
  clock = T0 + 10 * 60e3; estOut = [{ text: EST("6,666,000円") }]; replyRule = () => [500, "boom"]; pushRule = null;
  await send(env, [photo(CU)]);
  check("B は push で届いた", pushesTo(CU).some((c) => /6,666,000円/.test(texts(c).join(""))));
  const r = keptRecs(env);
  check("A の結果は控えに残る", r.length === 1 && /5,555,000円/.test(r[0].messages[0].text), r.map((x) => x.messages[0].text.slice(-24)).join(" | "));
}

console.log("\n4) 控えを付けた返信が 400: 控えを外して今の返事を届ける。控えは 3 回で付けるのをやめ、「渡せない」と出す");
{
  const env = makeEnv(); reset(); clock = T0; chat = "はい。";
  env._kv.set("undeliv:" + CU + ":" + String(T0 - 3600e3).padStart(14, "0") + "-bb", JSON.stringify({ at: T0 - 3600e3, where: "x", topic: "", messages: [{ type: "text", text: "BAD 受け付けない文" }], tries: 0 }));
  const bad = (b) => (b.messages || []).some((x) => /BAD/.test(x.text || "")) ? [400, "The request body has 1 error(s)"] : null;
  for (let i = 1; i <= 3; i++) {
    reset(); replyRule = bad; clock = T0 + i * 60e3;
    await send(env, [text(CU, "こんにちは " + i)]);
    const ok = replies().filter((c) => !texts(c).some((t) => /BAD/.test(t)));
    check(i + " 回目: 今の返事は届いた(控えを外して返し直した)", ok.length === 1 && texts(ok[0]).join("") === "はい。", replies().map((c) => texts(c).join("|")).join(" / "));
  }
  const r = keptRecs(env);
  check("3 回で、控えは「渡せない」印(消さない)", r.length === 1 && r[0].blocked === true && r[0].tries === 3, JSON.stringify(r.map((x) => [x.tries, x.blocked])));
  check("大賀さんに「控えを渡せない」と知らせた", pushesTo(OWNER).some((c) => /控えを渡せない/.test(texts(c).join(""))));
  reset(); replyRule = bad; clock = T0 + 10 * 60e3;
  await send(env, [text(CU, "こんにちは 4")]);
  check("4 回目は控えを付けない(返信は 1 回、今の返事だけ)", replies().length === 1 && texts(replies()[0]).join("") === "はい。", replies().map((c) => texts(c).join("|")).join(" / "));
  reset(); await send(env, [text(OWNER, "未達")]);
  check("「未達」の一覧に「渡せない」と出る", /LINE が受け付けないため渡せない/.test(lastReply().join("")), lastReply().join("").slice(0, 200));
}
{
  // 終わりの送り残し(返事をしない出来事)でも、400 なら試した数を足す
  const env = makeEnv(); reset(); clock = T0;
  env._kv.set("undeliv:" + CU + ":" + String(T0 - 3600e3).padStart(14, "0") + "-cc", JSON.stringify({ at: T0 - 3600e3, where: "x", topic: "", messages: [{ type: "text", text: "BAD 2" }], tries: 0 }));
  replyRule = (b) => (b.messages || []).some((x) => /BAD/.test(x.text || "")) ? [400, "bad"] : null;
  await send(env, [{ type: "message", replyToken: "rt_st", source: { type: "user", userId: CU }, message: { type: "sticker", id: "s1", packageId: "1", stickerId: "1" } }]);
  const r = keptRecs(env);
  check("スタンプだけの時の送り残しも、400 なら試した数 1", replies().length === 1 && r.length === 1 && r[0].tries === 1, JSON.stringify(r.map((x) => x.tries)));
}

console.log("\n5) 返信の口が無効の 400 と、まとめて断られた時");
const put = (env, i, t) => env._kv.set("undeliv:" + CU + ":" + String(T0 - 3600e3 + i).padStart(14, "0") + "-k" + i, JSON.stringify({ at: T0 - 60e3 + i, where: "x", topic: "", messages: [{ type: "text", text: t }], tries: 0 }));
{
  const env = makeEnv(); reset(); clock = T0; chat = "はい。"; put(env, 1, "控え 1");
  for (let i = 1; i <= 4; i++) { reset(); replyRule = () => [400, "Invalid reply token"]; clock = T0 + i * 60e3; await send(env, [text(CU, "こんにちは " + i)]); }
  const r = keptRecs(env);
  check("返信の口が無効な 400 が 4 回続いても、控えは試した数 0 のまま残る", r.length === 1 && r[0].tries === 0 && !r[0].blocked, JSON.stringify(r.map((x) => [x.tries, x.blocked])));
  check("無効な口では、同じ返信を返し直さない(1 回だけ)", replies().length === 1, replies().length);
  replyRule = () => [400, "Invalid reply token"]; await send(env, [{ type: "message", replyToken: "rt_iv", source: { type: "user", userId: CU }, message: { type: "sticker", id: "s2", packageId: "1", stickerId: "1" } }]);
  check("スタンプだけの時の送り残しでも、試した数 0 のまま", keptRecs(env)[0].tries === 0);
  reset(); clock = T0 + 10 * 60e3; await send(env, [text(CU, "どうですか")]);
  check("次の口で、控えと今の返事が届く", lastReply().length === 2 && lastReply()[0] === "控え 1" && keptKeys(env).length === 0, JSON.stringify(lastReply()));
}
{
  const env = makeEnv(); reset(); clock = T0; chat = "はい。"; put(env, 1, "BAD 1"); put(env, 2, "良い 2"); put(env, 3, "良い 3");
  const bad = (b) => (b.messages || []).some((x) => /BAD/.test(x.text || "")) ? [400, "The request body has 1 error(s)"] : null;
  const got = [];
  for (let i = 1; i <= 7; i++) { reset(); replyRule = bad; clock = T0 + i * 60e3; await send(env, [text(CU, "こんにちは " + i)]); got.push(...replies().filter((c) => !bad(c.body)).flatMap(texts)); }
  const r = keptRecs(env);
  check("まとめて断られても、良い 2 通は 1 回ずつ届く", got.filter((t) => t === "良い 2").length === 1 && got.filter((t) => t === "良い 3").length === 1, got.join(" / "));
  check("今の返事は 7 回とも届く", got.filter((t) => t === "はい。").length === 7, got.join(" / "));
  check("残るのは受け付けない 1 通だけで、「渡せない」印", r.length === 1 && /BAD/.test(r[0].messages[0].text) && r[0].blocked === true, JSON.stringify(r.map((x) => [x.messages[0].text, x.tries, x.blocked])));
}

const EXPECT = 91;
console.log("\n確かめた数: " + checks + " (最低 " + EXPECT + ")");
if (checks < EXPECT) { console.log("  NG   試験がまるごと走っていません。"); fail++; }
console.log(fail ? "2005 の直し: " + fail + " 件 NG" : "2005 の直し すべて通過");
process.exit(fail ? 1 : 0);
