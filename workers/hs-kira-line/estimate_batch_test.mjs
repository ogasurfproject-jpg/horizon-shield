/* hs-kira-line v29 / v30: お客さまの見積書(写真・PDF)を、まとめて 1 件として読む。人に渡さず、自動で返し切る(2026-12-13)。
   ネットワーク無し: 本物の worker を、KV と fetch を差し替えて動かす。

   発端: 4 ページの見積書 1 件が写真 4 枚で届き、KIRA は 1 枚ごとに「読み取れませんでした。もう一度お送りください」と返した。
   送り直しの PDF は、3 件が大きすぎて黙って落ち、1 件(集計表)だけを読んで「一式が 9 箇所」「削減可能額 約0〜0万円」と返した。
   5,500 円の案内は速報の末尾にしか無かった。
   「直し」の確かめは、直す前の worker(src/worker.js.20261213-estbatch.bak)では通らない。

   node workers/hs-kira-line/estimate_batch_test.mjs
*/
import crypto from "node:crypto";
import W from "./src/worker.js";

let fail = 0, checks = 0;
function check(label, cond, detail) {
  checks++;
  console.log((cond ? "  ok   " : "  NG   ") + label + (detail !== undefined && !cond ? "  → " + String(detail).slice(0, 300) : ""));
  if (!cond) fail++;
}

const SECRET = "test-channel-secret";
const OWNER = "U" + "c".repeat(32);
const CU = "U" + "e".repeat(32);
const PARTNER = "U" + "b".repeat(32);

function makeEnv(extra) {
  const kv = new Map();
  return Object.assign({
    LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: OWNER, ANTHROPIC_API_KEY: "test-not-a-key",
    KIRA_EST_WAIT_MS: "20", KIRA_SET_WAIT_MS: "5",
    _kv: kv,
    SEEN_STORE: {
      get: async (k) => (kv.has(k) ? kv.get(k) : null),
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
      list: async (q) => { const p = (q && q.prefix) || ""; return { keys: [...kv.keys()].filter((k) => k.startsWith(p)).map((name) => ({ name })) }; },
    },
  }, extra || {});
}
function sign(body) { return crypto.createHmac("sha256", SECRET).update(body).digest("base64"); }
async function send(env, events) {
  const body = JSON.stringify({ events });
  const waits = [];
  const res = await W.fetch(new Request("https://x/webhook", { method: "POST", headers: { "content-type": "application/json", "x-line-signature": sign(body) }, body }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return res;
}
const runCron = async (env, cron) => { const w = []; await W.scheduled(cron ? { cron } : {}, env, { waitUntil: (p) => w.push(p) }); await Promise.all(w); };

let seq = 0;
const img = (uid, set, id) => ({ type: "message", replyToken: "rt_" + (++seq), source: { type: "user", userId: uid }, message: Object.assign({ type: "image", id: id || String(500000000000 + seq) }, set ? { imageSet: set } : {}) });
const pdf = (uid, name, size, id) => ({ type: "message", replyToken: "rt_" + (++seq), source: { type: "user", userId: uid }, message: { type: "file", id: id || String(500000000000 + seq), fileName: name, fileSize: size } });

const JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 9]);
const PDFB = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");

let calls = [];
let llm = [];          // 返す物を先頭から順に使う。{ status, text } か、関数(body) => { status, text }
let content = () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
let onLlm = null;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  let body = null; try { body = JSON.parse((init && init.body) || "null"); } catch (_e) { body = null; }
  calls.push({ url: u, body });
  if (u.includes("api-data.line.me")) return content(u);
  if (u.includes("api.anthropic.com")) {
    if (onLlm) await onLlm(body);
    let o = llm.length > 1 ? llm.shift() : llm[0];
    if (typeof o === "function") o = o(body);
    o = o || { status: 500, text: "" };
    if (o.status && o.status !== 200) return new Response(JSON.stringify({ type: "error", error: { message: "boom" } }), { status: o.status });
    return new Response(JSON.stringify({ content: [{ type: "text", text: o.text }], stop_reason: "end_turn" }), { status: 200 });
  }
  if (u.includes("/v2/bot/message/reply") || u.includes("/v2/bot/message/push")) return new Response("{}", { status: 200 });
  if (u.includes("/v2/bot/message/quota")) return new Response(JSON.stringify({ type: "limited", value: 5000, totalUsage: 10 }), { status: 200 });
  return new Response("{}", { status: 200 });
};
const J = (o) => ({ text: JSON.stringify(o) });
const EST4 = J({ is_estimate: true, pages: [{ n: 1, kind: "summary" }, { n: 2, kind: "detail" }, { n: 3, kind: "detail" }, { n: 4, kind: "detail" }], total: "1,870,000円", red_flags: ["保証期間の記載なし(見積: 該当なし)"], savings_min: 0, savings_max: 0, risk_level: "低", top_issue: "保証期間の記載なし" });
const SUMMARY_ONLY = J({ is_estimate: true, pages: [{ n: 1, kind: "summary" }], total: "1,870,000円", red_flags: ["「一式」表記が9箇所(見積: 外壁目地「式」)", "外部工事の4項目すべてが「一式」表記(見積: 外部塗装「式」)", "内訳が不透明(見積: 式)"], red_flag_count: 4, savings_min: 0, savings_max: 0, risk_level: "中", top_issue: "「一式」表記が9箇所に及び、内訳が不透明" });
const NOT_EST = J({ is_estimate: false, pages: [{ n: 1, kind: "other" }], red_flags: [] });

const replies = () => calls.filter((c) => c.url.includes("/v2/bot/message/reply"));
const pushTo = (uid) => calls.filter((c) => c.url.includes("/v2/bot/message/push") && c.body && c.body.to === uid);
const toCustomer = () => replies().concat(pushTo(CU)).map((c) => c.body.messages[0].text);
const ownerText = () => pushTo(OWNER).map((c) => c.body.messages[0].text).join("\n---\n");
const llms = () => calls.filter((c) => c.url.includes("api.anthropic.com"));
const blocks = (c, type) => ((c.body.messages[0] || {}).content || []).filter((b) => b.type === type);
const lineContent = () => calls.filter((c) => c.url.includes("api-data.line.me"));
const reset = () => { calls = []; onLlm = null; content = () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } }); };
const RESEND_RE = /もう一度お送り|送り直してください|再度お送り/;
const HUMAN_RE = /担当|大賀/;   // v30: この流れは人に渡さない

console.log("\n1) 写真 4 枚(まとめて送信・1 回の webhook): 受け取り 1 通、読み取り 1 回、速報 1 通");
{
  const env = makeEnv(); reset(); llm = [EST4];
  const set = (i) => ({ id: "setA", index: i, total: 4 });
  await send(env, [img(CU, set(1)), img(CU, set(2)), img(CU, set(3)), img(CU, set(4))]);
  const out = toCustomer();
  check("お客さまへは 2 通だけ(受け取り + 速報)", out.length === 2, out.length + " 通: " + out.map((t) => t.slice(0, 30)).join(" | "));
  check("受け取りは「写真 4 枚」で、1 通目", /^写真 4 枚を受け取りました/.test(out[0] || ""), out[0]);
  check("受け取りの文に 5,500 円の案内がある", /5,500円\(税込\)/.test(out[0] || "") && /無料の速報/.test(out[0] || ""), out[0]);
  check("受け取りは、中身を見る前に見積書と名乗らない(「見積書だった場合は」)", /見積書だった場合は/.test(out[0] || "") && !/見積書.{0,6}を受け取りました/.test(out[0] || ""));
  check("読み取りは 1 回で、写真 4 枚を 1 つの依頼に入れた", llms().length === 1 && blocks(llms()[0], "image").length === 4, llms().length + " 回");
  check("向きを直して読む指示と、集計表の決まりを渡している", /横向き/.test(llms()[0].body.system) && /集計表/.test(llms()[0].body.system));
  check("強いモデルから試す", llms()[0].body.model === "claude-sonnet-4-6", llms()[0].body.model);
  check("速報は 1 通で、4 枚を 1 件として確認したと書く", /【KIRA速報診断】/.test(out[1] || "") && /写真 4 枚\(1 件の見積書として確認\)/.test(out[1] || "") && /合計 1,870,000円/.test(out[1] || ""), out[1]);
  check("速報に ¥5,500 の案内がある", /正式診断レポート（¥5,500）/.test(out[1] || ""));
  check("「約0〜0万円」と書かない", !/0〜0万円/.test(out.join("\n")), out[1]);
  check("送り直しを求めない", !RESEND_RE.test(out.join("\n")));
  check("速報は返信(通数を使わない)で送った", replies().length === 2 && pushTo(CU).length === 0, replies().length + " / " + pushTo(CU).length);
  check("大賀さんへの知らせは 1 通", pushTo(OWNER).length === 1 && /見積書の速報診断/.test(ownerText()) && /集計 1・明細 3/.test(ownerText()), ownerText());
  check("見積書だと分かってから同意を記録した", [...env._kv.keys()].filter((k) => k.startsWith("consent:" + CU)).length === 1);
  check("見張りの印は消えた", !env._kv.has("estwatch:" + CU));
}

console.log("\n2) 写真 4 枚が、別々の webhook で同時に届く: それでも受け取り 1 通、読み取り 1 回、速報 1 通");
{
  const env = makeEnv(); reset(); llm = [EST4];
  const set = (i) => ({ id: "setB", index: i, total: 4 });
  const evs = [img(CU, set(1)), img(CU, set(2)), img(CU, set(3)), img(CU, set(4))];
  await Promise.all([send(env, [evs[1]]), send(env, [evs[0]]), send(env, [evs[3]]), send(env, [evs[2]])]);
  const out = toCustomer();
  check("受け取りは 1 通(1 枚目の番だけ)", out.filter((t) => /を受け取りました。中身を確認します/.test(t)).length === 1, out.length);
  check("受け取りは「写真 4 枚」", /^写真 4 枚を受け取りました/.test(out.find((t) => /中身を確認します/.test(t)) || ""));
  check("読み取りは 1 回(4 枚まとめて)", llms().length === 1 && blocks(llms()[0], "image").length === 4, llms().length + " 回 / " + (llms()[0] ? blocks(llms()[0], "image").length : 0));
  check("速報は 1 通", out.filter((t) => /【KIRA速報診断】/.test(t)).length === 1);
  check("大賀さんへの知らせは 1 通", pushTo(OWNER).length === 1, pushTo(OWNER).length);
}

console.log("\n3) 集計表 1 枚だけ: 「一式」を赤旗にしない。明細をお願いする");
{
  const env = makeEnv(); reset(); llm = [SUMMARY_ONLY];
  await send(env, [img(CU)]);
  const out = toCustomer(); const d = out.find((t) => /【KIRA速報診断】/.test(t)) || "";
  check("速報に「一式」の指摘が無い", !/一式/.test(d) && !/内訳が不透明/.test(d), d);
  check("赤旗は 0 項目(モデルが 4 と言っても、配列から数え直す)", /赤旗検知：0項目/.test(d), d);
  check("明細のページをお願いする", /明細のページも送っていただければ/.test(d), d);
  check("「約0〜0万円」と書かない", !/0〜0万円/.test(d) && /速報では金額までは出していません/.test(d), d);
  check("1 枚のときの速報は push(返信の印は受け取りで使った)", replies().length === 1 && pushTo(CU).length === 1);
  check("大賀さんへ、集計表だけだと伝える", /集計表だけが届いています/.test(ownerText()), ownerText());
}

console.log("\n4) 明細があるときの「一式」は、これまでどおり出す。削減額があれば幅で出す");
{
  const env = makeEnv(); reset();
  llm = [J({ is_estimate: true, pages: [{ n: 1, kind: "detail" }], total: "", red_flags: ["「一式」表記が3箇所以上(見積: 外壁塗装 一式)", "塗料名・型番なし(見積: 外壁塗装 一式)", "諸経費15%超(見積: 諸経費 300,000)"], savings_min: 30, savings_max: 10, risk_level: "高", top_issue: "外壁塗装が一式" })];
  await send(env, [img(CU)]);
  const d = toCustomer().find((t) => /【KIRA速報診断】/.test(t)) || "";
  check("一式の赤旗を出す", /「一式」表記が3箇所以上/.test(d) && /赤旗検知：3項目/.test(d) && /他1項目/.test(d), d);
  check("削減額は小さい方から(入れ違いを直す)", /削減可能額：約10〜30万円/.test(d), d);
  check("高リスクの印", d.includes("\u{1F6A8}"));
}

console.log("\n5) 見積書ではないと、はっきり読めた: 何が写っているかを添えて、その場で自動で返す(人に渡さない)");
{
  const env = makeEnv(); reset(); llm = [J({ is_estimate: false, pages: [{ n: 1, kind: "other" }], red_flags: [], description: "現場の写真 120万円" })];
  await send(env, [img(CU)]);
  const out = toCustomer();
  check("読み取りを添えて返す(金額は落とす)", /見積書ではなく、「現場の写真」のようです/.test(out[1] || ""), out[1]);
  check("「担当」「大賀」に渡さない", !HUMAN_RE.test(out.join("\n")), out.join(" | "));
  check("同じものの送り直しを求めない", !RESEND_RE.test(out.join("\n")));
  check("大賀さんへは、対応不要のお知らせ", /見積書ではありません・お知らせ\(対応不要\)/.test(ownerText()) && !/要対応/.test(ownerText().replace(/対応不要/g, "")), ownerText());
  check("同意は記録しない。速報も出さない", [...env._kv.keys()].filter((k) => k.startsWith("consent:")).length === 0 && !/【KIRA速報診断】/.test(out.join("\n")));
  check("読み直しの印は残さない", !env._kv.has("estwatch:" + CU));
}

console.log("\n5b) 読み取れない(ぼけ・判断がつかない): 人に渡さず、定時がいちばん強いモデルで読み直して返す");
{
  const env = makeEnv(); reset(); llm = [J({ is_estimate: false, pages: [{ n: 1, kind: "unreadable" }], red_flags: [], description: "" })];
  await send(env, [img(CU)]);
  let out = toCustomer();
  check("その場は「時間がかかっています。送り直しは不要」とだけ返す", /確認に少し時間がかかっています/.test(out[1] || "") && /送り直していただく必要はありません/.test(out[1] || ""), out[1]);
  check("「担当」「大賀」に渡さない。読めないとも言わない", !HUMAN_RE.test(out.join("\n")) && !/読み取れません/.test(out.join("\n")));
  check("大賀さんへは何も送らない(対応を求めない)", pushTo(OWNER).length === 0, ownerText());
  const w = JSON.parse(env._kv.get("estwatch:" + CU) || "null");
  check("読み直しの印が付く", !!(w && w.due === true && w.tries === 0), JSON.stringify(w));
  calls = []; llm = [EST4];
  await runCron(env, "*/5 * * * *");
  out = pushTo(CU).map((c) => c.body.messages[0].text);
  check("定時は、いちばん強いモデルから読み直す", llms().length === 1 && llms()[0].body.model === "claude-opus-5-5", llms().map((c) => c.body.model).join(","));
  check("読めたら速報を送る", out.length === 1 && /【KIRA速報診断】/.test(out[0]) && /正式診断レポート（¥5,500）/.test(out[0]), out[0]);
  check("印を消す。大賀さんへは速報の知らせ 1 通(読み直しと分かる)", !env._kv.has("estwatch:" + CU) && pushTo(OWNER).length === 1 && /定時の読み直し 1 回目/.test(ownerText()), ownerText());
  calls = [];
  await runCron(env, "*/5 * * * *");
  check("次の定時では何もしない", calls.filter((c) => !c.url.includes("quota")).length === 0, calls.length);
}

console.log("\n5c) 2 回読み直しても読めない: お客さまに次の手(文字で送る / 撮り直す)を自動で案内して終える");
{
  const env = makeEnv(); reset(); llm = [J({ is_estimate: false, pages: [{ n: 1, kind: "unreadable" }], red_flags: [] })];
  await send(env, [img(CU)]);
  calls = [];
  await runCron(env, "*/5 * * * *");
  check("1 回目の読み直し: 読めなくても、お客さまには何も足さない", pushTo(CU).length === 0 && llms().length === 1, pushTo(CU).length + " / " + llms().length);
  const w = JSON.parse(env._kv.get("estwatch:" + CU) || "null");
  check("もう 1 回読み直す印", !!(w && w.due === true && w.tries === 1), JSON.stringify(w));
  calls = [];
  await runCron(env, "*/5 * * * *");
  const out = pushTo(CU).map((c) => c.body.messages[0].text);
  check("2 回目も読めなければ、行き止まりにせず KIRA の聞き取りに切り替える", out.length === 1 && /やり取りで確認を進めます/.test(out[0]) && /工事の種類を下のボタンから/.test(out[0]), out[0]);
  const qr = (pushTo(CU)[0].body.messages[0].quickReply || {}).items || [];
  check("工事の種類のボタン(クイックリプライ)が付く", qr.length === 5 && qr.every((i) => i.action && i.action.type === "message" && i.action.label.length <= 20 && /の見積書です$/.test(i.action.text)), JSON.stringify(qr).slice(0, 200));
  check("撮り直しを求めて終わらない", !/撮り直/.test(out[0]) && !RESEND_RE.test(out[0]));
  const h = JSON.parse(env._kv.get("chat:" + CU) || "{}");
  check("聞き取りに切り替えたことを会話の記録に残す", Array.isArray(h.messages) && h.messages.length >= 2 && h.messages[h.messages.length - 1].role === "assistant" && /やり取りで確認を進めます/.test(h.messages[h.messages.length - 1].content) && h.messages[h.messages.length - 2].role === "user", JSON.stringify(h.messages || []).slice(0, 200));
  const ownerN = pushTo(OWNER).length, ownerT = ownerText();
  // ボタンを押すと、その文が KIRA の会話に入り、文脈つきで続く。
  calls = []; llm = [{ text: '外壁・屋根の塗装ですね。合計金額はおいくらでしたか？<STATE>{"phase":"DIAGNOSIS","service":null}</STATE>' }];
  await send(env, [{ type: "message", replyToken: "rt_qr", source: { type: "user", userId: CU }, message: { type: "text", id: "tqr", text: qr[0].action.text } }]);
  const m = (llms()[0] && llms()[0].body.messages) || [];
  check("ボタンの文は KIRA の会話が受け、聞き取りの文脈が渡っている", llms().length === 1 && m.length >= 3 && m[0].role === "user" && m.some((x) => x.role === "assistant" && /やり取りで確認を進めます/.test(x.content)) && m[m.length - 1].content === qr[0].action.text && replies().length === 1, JSON.stringify(m).slice(0, 300));
  llm = [J({ is_estimate: false, pages: [{ n: 1, kind: "unreadable" }], red_flags: [] })];
  check("「担当」「大賀」に渡さない", !HUMAN_RE.test(out.join("\n")));
  check("大賀さんへは、対応不要のお知らせ 1 通", ownerN === 1 && /お知らせ\(対応不要\)/.test(ownerT) && /聞き取り/.test(ownerT), ownerT);
  check("印を消す", !env._kv.has("estwatch:" + CU));
  calls = [];
  await runCron(env, "*/5 * * * *");
  check("それ以上は何もしない", llms().length === 0 && pushTo(CU).length === 0);
}

console.log("\n5d) 最後の読み直し: まとめて読めなければ 1 点ずつ読み、読めたページだけでも速報にする");
{
  const env = makeEnv(); reset();
  const UNREAD = J({ is_estimate: false, pages: [{ n: 1, kind: "unreadable" }, { n: 2, kind: "unreadable" }], red_flags: [] });
  llm = [UNREAD];
  await send(env, [img(CU, { id: "setP", index: 1, total: 2 }), img(CU, { id: "setP", index: 2, total: 2 })]);
  calls = []; await runCron(env, "*/5 * * * *");
  check("1 回目の読み直しは、まとめて 1 回", llms().length === 1 && pushTo(CU).length === 0, llms().length);
  calls = [];
  const one = (b) => {
    const texts = b.messages[0].content.filter((x) => x.type === "text").map((x) => x.text).join(" ");
    if (!/この 1 点だけ/.test(texts)) return UNREAD;
    return /\[1 点目\]/.test(texts)
      ? J({ is_estimate: true, pages: [{ n: 1, kind: "detail" }], total: "1,821,028円", red_flags: ["保証期間の記載なし(見積: 該当なし)"], savings_min: 0, savings_max: 0, risk_level: "低", top_issue: "保証期間の記載なし" })
      : J({ is_estimate: false, pages: [{ n: 1, kind: "unreadable" }], red_flags: [] });
  };
  llm = [one];
  await runCron(env, "*/5 * * * *");
  const out = pushTo(CU).map((c) => c.body.messages[0].text);
  check("まとめて 1 回 + 1 点ずつ 2 回、読んだ", llms().length === 3 && llms().slice(1).every((c) => blocks(c, "image").length === 1), llms().length);
  check("読めた 1 ページで速報を出し、読めなかった 1 点を書く", out.length === 1 && /【KIRA速報診断】/.test(out[0]) && /保証期間の記載なし/.test(out[0]) && /1 点は、ぼけ・暗さ・見切れで文字を読み取れませんでした/.test(out[0]), out[0]);
  check("明細のページの「合計」(小計のことがある)を見積の合計として出さない", !/合計 1,821,028円/.test(out[0]), out[0]);
  check("聞き取りには切り替えない(速報が出せた)", !/やり取りで確認を進めます/.test(out.join("\n")) && !env._kv.has("estwatch:" + CU));
}

console.log("\n5e) 速報は会話の記録に残る(次の「詳しく」「申し込みます」を KIRA が文脈つきで受ける)");
{
  const env = makeEnv(); reset(); llm = [EST4];
  env._kv.set("chat:" + CU, JSON.stringify({ messages: [{ role: "user", content: "外壁塗装の見積もりが高い気がします" }, { role: "assistant", content: "見積書の全ページを送ってください。" }], phase: "DIAGNOSIS", registeredAt: Date.now() - 3600e3, followupSent: [] }));
  await send(env, [img(CU)]);
  const h = JSON.parse(env._kv.get("chat:" + CU));
  check("送った物の印と、速報の文が足される", h.messages.length === 4 && h.messages[2].role === "user" && /写真を送信/.test(h.messages[2].content) && h.messages[3].role === "assistant" && /【KIRA速報診断】/.test(h.messages[3].content), JSON.stringify(h.messages.slice(2)).slice(0, 200));
  check("追客の時計(lastKind)はこれまでどおり", h.lastKind === "diagnosis" && h.phase === "DIAGNOSIS");
  const envF = makeEnv(); reset(); llm = [EST4];
  const OLD = JSON.stringify({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }], phase: "DIAGNOSIS" });
  envF._kv.set("chat:" + CU, OLD);
  const g = envF.SEEN_STORE.get; envF.SEEN_STORE.get = async (k) => { if (k === "chat:" + CU) throw new Error("KV get failed (test)"); return g(k); };
  await send(envF, [img(CU)]);
  check("会話を読めないときは、記録を書き換えない(速報は届ける)", envF._kv.get("chat:" + CU) === OLD && /【KIRA速報診断】/.test(toCustomer().join("\n")));
}

console.log("\n6) こちらの失敗(モデルの障害・壊れた返事・LINE の障害)を「見積書ではない」と同じ顔にしない。人にも渡さない");
{
  let env = makeEnv(); reset(); llm = [{ status: 529 }, EST4];
  await send(env, [img(CU)]);
  check("1 本目が落ちたら 2 本目のモデルで読む", llms().length === 2 && llms()[1].body.model === "claude-haiku-4-5-20251001" && /【KIRA速報診断】/.test(toCustomer().join("\n")), llms().map((c) => c.body.model).join(","));
  env = makeEnv(); reset(); llm = [{ text: "はい、分析します。こちらが結果です: " + EST4.text + " 以上です。" }];
  await send(env, [img(CU)]);
  check("前置きが付いた JSON も取り出す", llms().length === 1 && /【KIRA速報診断】/.test(toCustomer().join("\n")));
  env = makeEnv(); reset(); llm = [{ text: '{"is_estimate": true, "red_flags": ["途中で切れ' }];
  await send(env, [img(CU)]);
  let out = toCustomer();
  check("壊れた返事は 2 本とも試し、だめなら読み直しに回す", llms().length === 2 && /確認に少し時間がかかっています/.test(out[1] || ""), llms().length + " / " + out[1]);
  check("「読み取れませんでした」「担当が」とは言わない", !/読み取れません/.test(out.join("\n")) && !RESEND_RE.test(out.join("\n")) && !HUMAN_RE.test(out.join("\n")));
  check("理由を印に残す(大賀さんへは送らない)", /bad_json/.test(env._kv.get("estwatch:" + CU) || "") && pushTo(OWNER).length === 0, env._kv.get("estwatch:" + CU));
  calls = []; llm = [EST4];
  await runCron(env, "*/5 * * * *");
  check("定時の読み直しで速報が届く", pushTo(CU).length === 1 && /【KIRA速報診断】/.test(pushTo(CU)[0].body.messages[0].text) && !env._kv.has("estwatch:" + CU));

  env = makeEnv(); reset(); llm = [EST4]; content = () => new Response("gone", { status: 410 });
  await send(env, [img(CU)]);
  check("LINE から中身を取れないとき: 読み取りを呼ばず、読み直しに回す", llms().length === 0 && /確認に少し時間がかかっています/.test(toCustomer()[1] || "") && /line_content_410/.test(env._kv.get("estwatch:" + CU) || ""), toCustomer()[1]);
  calls = []; content = () => new Response(JPEG, { status: 200, headers: { "content-type": "image/jpeg" } });
  await runCron(env, "*/5 * * * *");
  check("次の定時に LINE が戻っていれば、速報が届く", pushTo(CU).length === 1 && /【KIRA速報診断】/.test(pushTo(CU)[0].body.messages[0].text));
}

console.log("\n7) 大きすぎる PDF(写真を PDF にした 28MB): 読み込む前に止め、その場で理由を返す");
{
  let env = makeEnv(); reset(); llm = [EST4];
  await send(env, [pdf(CU, "写真 2.pdf", 29598106)]);
  let out = toCustomer();
  check("中身を取りに行かない(Worker を落とさない)", lineContent().length === 0 && llms().length === 0, lineContent().length + " / " + llms().length);
  check("大きさと、写真のまま送る方法を伝える", /容量が大きく\(約28MB\)/.test(out[1] || "") && /写真のまま\(PDF にせず\)/.test(out[1] || ""), out[1]);
  check("大賀さんへは対応不要のお知らせ。お客さまの文に「担当」「大賀」は無い", /大きすぎるファイル・お知らせ\(対応不要\)/.test(ownerText()) && !HUMAN_RE.test(out.join("\n")), ownerText());
  check("見張りの印は消えた", !env._kv.has("estwatch:" + CU));

  env = makeEnv(); reset(); llm = [SUMMARY_ONLY]; content = () => new Response(PDFB, { status: 200, headers: { "content-type": "application/pdf" } });
  await send(env, [pdf(CU, "見積書写真.pdf", 206773), pdf(CU, "写真 2.pdf", 29598106), pdf(CU, "写真 3.pdf", 30875166), pdf(CU, "写真 4.pdf", 26821637)]);
  out = toCustomer(); const d = out.find((t) => /【KIRA速報診断】/.test(t)) || "";
  check("12-13 の 4 件: 受け取り 1 通 + 速報 1 通", out.length === 2 && /^ファイル 4 件を受け取りました/.test(out[0]), out.map((t) => t.slice(0, 24)).join(" | "));
  check("読めた 1 件だけを読み、PDF として渡した", lineContent().length === 1 && llms().length === 1 && blocks(llms()[0], "document").length === 1);
  check("3 件は大きすぎたと書く", /3 点は容量が大きく\(最大 約29MB\)/.test(d), d);
  check("集計表だけなので「一式」は出さず、明細をお願いする", !/一式/.test(d) && /明細のページも/.test(d), d);

  env = makeEnv(); reset(); llm = [EST4]; content = () => new Response(new Uint8Array(100), { status: 200, headers: { "content-length": String(20 * 1024 * 1024) } });
  await send(env, [pdf(CU, "big.pdf", 0)]);
  check("大きさが webhook に無くても、LINE の応答の長さで止める", llms().length === 0 && /容量が大きく\(約20MB\)/.test(toCustomer()[1] || ""), toCustomer()[1]);
}

console.log("\n8) 続けて届いたページ: 受け取りは増やさず、まとめて見直した速報を返す");
{
  const env = makeEnv(); reset(); llm = [SUMMARY_ONLY];
  await send(env, [img(CU)]);
  check("1 枚目: 受け取り + 速報", toCustomer().length === 2);
  calls = []; llm = [J({ is_estimate: true, pages: [{ n: 1, kind: "summary" }, { n: 2, kind: "detail" }], total: "1,870,000円", red_flags: [], savings_min: 0, savings_max: 0, risk_level: "低", top_issue: "" })];
  await send(env, [img(CU)]);
  const out = toCustomer();
  check("2 枚目に受け取りの文は返さない", out.length === 1 && !/中身を確認します/.test(out.join("\n")), out.map((t) => t.slice(0, 24)).join(" | "));
  check("2 枚まとめて読み直す", llms().length === 1 && blocks(llms()[0], "image").length === 2);
  check("「見直しました」と書き、2 枚を 1 件として確認", /^追加で届いた分を含めて、見直しました。/.test(out[0] || "") && /写真 2 枚\(1 件の見積書として確認\)/.test(out[0] || ""), out[0]);
  check("赤旗 0 のときは、はっきり指摘できる点が無いと書く", /はっきり指摘できる点は見つかりませんでした/.test(out[0] || "") && out[0].includes("✅"));

  // 間が 3 分を超えたら別の見積書(相見積もりを 1 件に混ぜない)。
  for (const k of [...env._kv.keys()]) {
    if (k.startsWith("estpend:")) { const it = JSON.parse(env._kv.get(k)); it.ts -= 10 * 60 * 1000; env._kv.set(k, JSON.stringify(it)); }
    if (k.startsWith("estlast:")) env._kv.set(k, String(Number(env._kv.get(k)) - 10 * 60 * 1000));
  }
  calls = []; llm = [EST4];
  await send(env, [img(CU)]);
  const out2 = toCustomer();
  check("10 分あとの 1 枚は別の見積書: 受け取りを返し、その 1 枚だけを読む", out2.length === 2 && /^写真を受け取りました/.test(out2[0]) && blocks(llms()[0], "image").length === 1 && !/見直しました/.test(out2[1]), out2.map((t) => t.slice(0, 24)).join(" | "));
}

console.log("\n9) 読んでいる間に次のページが届いたら、先の番は返さない(後の番がまとめて返す)");
{
  const env = makeEnv(); reset(); llm = [EST4];
  onLlm = async () => { env._kv.set("estpend:" + CU + ":999999999999999", JSON.stringify({ id: "999999999999999", kind: "image", name: "", size: 0, ts: Date.now() + 5, set: null })); };
  await send(env, [img(CU)]);
  const out = toCustomer();
  check("速報を返さない(受け取りだけ)", out.length === 1 && /中身を確認します/.test(out[0]), out.length);
  check("見張りの印は残す(後の番が消す)", env._kv.has("estwatch:" + CU));
}

console.log("\n10) LINE の再配達(同じ message.id)では、二度読まない・二度返さない");
{
  const env = makeEnv(); reset(); llm = [EST4];
  const ev = img(CU, null, "777000000000001");
  await send(env, [ev]);
  calls = [];
  await send(env, [ev]);
  check("2 回目は何もしない", calls.length === 0 || (llms().length === 0 && toCustomer().length === 0), calls.length);
}

console.log("\n11) 画像の種類は中身で決める(PNG を JPEG と名乗らない)。写真と PDF が混ざっても 1 件");
{
  const env = makeEnv(); reset(); llm = [EST4];
  content = (u) => u.includes("/810000000000002/") ? new Response(PDFB, { status: 200 }) : new Response(PNG, { status: 200, headers: { "content-type": "application/octet-stream" } });
  await send(env, [img(CU, null, "810000000000001"), pdf(CU, "meisai.pdf", 5000, "810000000000002")]);
  const c = llms()[0];
  check("PNG は image/png で渡す", blocks(c, "image").length === 1 && blocks(c, "image")[0].source.media_type === "image/png", JSON.stringify(blocks(c, "image").map((b) => b.source.media_type)));
  check("PDF は document で渡す", blocks(c, "document").length === 1);
  check("受け取りは「写真 1 枚とファイル 1 件」", /^写真 1 枚とファイル 1 件を受け取りました/.test(toCustomer()[0] || ""), toCustomer()[0]);
}

console.log("\n12) 定時: 返事が出ないまま止まった受け取り(途中で落ちた)を拾い、読み直して返す");
{
  const env = makeEnv(); reset(); llm = [EST4];
  const put = (id, ago) => env._kv.set("estpend:" + CU + ":" + id, JSON.stringify({ id, kind: "image", name: "", size: 0, ts: Date.now() - ago, set: null }));
  put("900000000000001", 4 * 60 * 1000 + 2); put("900000000000002", 4 * 60 * 1000 + 1);
  env._kv.set("estwatch:" + CU, JSON.stringify({ ts: Date.now() - 60 * 1000, n: 2 }));
  await runCron(env, "*/5 * * * *");
  check("1 分しかたっていなければ何もしない(その場の処理の最中かもしれない)", pushTo(CU).length === 0 && llms().length === 0 && env._kv.has("estwatch:" + CU));
  check("5 分おきの定時は、毎時の仕事を動かさない", calls.filter((c) => c.url.includes("/v2/bot/message/quota")).length === 0, calls.map((c) => c.url).join(","));
  env._kv.set("estwatch:" + CU, JSON.stringify({ ts: Date.now() - 4 * 60 * 1000, n: 2 }));
  calls = [];
  await runCron(env, "*/5 * * * *");
  const out = pushTo(CU).map((c) => c.body.messages[0].text);
  check("控えの 2 枚を読み直す(強いモデルから)", llms().length === 1 && blocks(llms()[0], "image").length === 2 && llms()[0].body.model === "claude-opus-5-5");
  check("お客さまへ速報を送る(「担当が確認します」ではない)", out.length === 1 && /【KIRA速報診断】/.test(out[0]) && !HUMAN_RE.test(out[0]), out[0]);
  check("印を消す(二度送らない)", !env._kv.has("estwatch:" + CU));
  calls = [];
  await runCron(env, "*/5 * * * *");
  check("次の定時では何も送らない", pushTo(CU).length === 0 && pushTo(OWNER).length === 0);

  const env2 = makeEnv(); calls = [];
  env2._kv.set("estwatch:" + CU, JSON.stringify({ ts: Date.now() - 4 * 60 * 1000, n: 1 }));
  await runCron(env2);
  const o2 = pushTo(CU).map((c) => c.body.messages[0].text);
  check("毎時の定時でも動く。控えが消えていたら、聞き取りに切り替える", o2.length === 1 && /やり取りで確認を進めます/.test(o2[0]) && !HUMAN_RE.test(o2[0]) && !env2._kv.has("estwatch:" + CU), o2[0]);

  const env3 = makeEnv(); calls = [];
  put2(env3);
  function put2(e) { e._kv.set("estwatch:" + CU, JSON.stringify({ ts: Date.now() - 4 * 60 * 1000, n: 1, tries: 2, due: false })); }
  await runCron(env3, "*/5 * * * *");
  check("読み直しの途中で落ち続けても、回数で打ち切る", llms().length === 0 && pushTo(CU).length === 1 && !env3._kv.has("estwatch:" + CU));
}

console.log("\n13) 加盟店の写真は、これまでどおり(お客さま向けの速報や 5,500 円を返さない)");
{
  const env = makeEnv(); reset();
  env._kv.set("partner:" + PARTNER, JSON.stringify({ since: Date.now(), via: "keyword" }));
  llm = [J({ kind: "site_photo", is_estimate: false, estimates: [], description: "施工前の外壁" })];
  await send(env, [img(PARTNER)]);
  const all = replies().concat(pushTo(PARTNER)).map((c) => c.body.messages[0].text).join("\n");
  check("5,500 円も速報も出さない", !/5,500/.test(all) && !/速報/.test(all), all);
  check("お客さま用の控え(estpend)を作らない", [...env._kv.keys()].filter((k) => k.startsWith("estpend:")).length === 0);
}

console.log("\n14) 営業の指示(KIRA_SYSTEM): 見積書をお願いするときは料金と全ページを添える");
{
  const env = makeEnv(); reset(); llm = [{ text: 'お困りですね。<STATE>{"phase":"EMPATHY","service":null}</STATE>' }];
  env._kv.set("chat:" + CU, JSON.stringify({ messages: [], phase: "GREETING", registeredAt: Date.now(), followupSent: [] }));
  await send(env, [{ type: "message", replyToken: "rt_t", source: { type: "user", userId: CU }, message: { type: "text", id: "t1", text: "外壁塗装の見積もりが高い気がします" } }]);
  const sys = (llms()[0] && llms()[0].body.system) || "";
  check("「料金に触れずに見積書だけをお願いしない」が入っている", /料金に触れずに見積書だけをお願いしない/.test(sys) && /全ページ/.test(sys) && /¥5,500/.test(sys));
  check("旧い「見せてください、無料で確認します」は残っていない", !/見せてください、無料で確認します/.test(sys) && !/見積書を見せてください。無料で確認します/.test(sys));
}

console.log("\n15) /health の版");
{
  const res = await W.fetch(new Request("https://x/health"), makeEnv(), { waitUntil: () => {} });
  const j = await res.json();
  check("version は v32-kept-20261225", j.version === "v32-kept-20261225", j.version);
}

console.log("\n確かめた数: " + checks);
if (fail) { console.log(fail + " 件 失敗"); process.exit(1); }
console.log("見積書をまとめて読む直し すべて通過");
