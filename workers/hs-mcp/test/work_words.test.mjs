// Everyday wordings (2026-12-25). A price table that has the work, and an answer that says "not found", is the same mistake as
// a failed fetch that looks like zero rows: the caller cannot tell a wording from an absence. Of 133 wordings people use, 92 found nothing.
// Three things are held here:
//   1. a wording of the same work (okurigana, no space, の, 工事, 壁紙 for クロス) reaches the row, and read_as says how it was read;
//   2. anything less than that gets no verdict: the near rows and the questions to ask the user;
//   3. what is not in the table is still said to be not in the table.
// No network: the table is the repository's data/souba-db.json. Run in workers/hs-mcp: node test/work_words.test.mjs
import { readFileSync } from "node:fs";
const DB = JSON.parse(readFileSync(new URL("../../../data/souba-db.json", import.meta.url), "utf8"));
globalThis.fetch = async (u) => {
  if (String(u && u.url ? u.url : u).includes("/data/souba-db.json")) return new Response(JSON.stringify(DB), { headers: { "content-type": "application/json" } });
  throw new Error("no network in this test: " + u);
};
const log = console.log;
console.log = (...a) => { if (!String(a[0]).startsWith('{"evt"')) log(...a); };
const { default: worker, readAs, pickCands, verdictOf } = await import("../src/mcp.js");
const LIST = DB.categories;
let fail = 0;
const chk = (n, ok, x) => { log((ok ? "PASS  " : "FAIL  ") + n + (ok ? "" : "  <<< " + JSON.stringify(x === undefined ? null : x).slice(0, 300))); if (!ok) fail++; };
const rpc = async (method, params) => (await (await worker.fetch(new Request("https://hs-mcp.test/", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), {}, { waitUntil() {} })).json()).result;
const call = async (name, args) => { const r = await rpc("tools/call", { name, arguments: args }); const t = r.content[0].text; try { return JSON.parse(t); } catch { return { text: t }; } };
const audit = (work, quoted_price, more) => call("audit_estimate", { work, quoted_price, ...more });
const judged = (o) => "level" in o || "verdict" in o;

// 1. the same work, written another way: the row, the verdict of the row's own name, and how it was read
for (const [q, row, price] of [
  ["外壁塗装30坪", "外壁塗装 30坪 一式（シリコン）", 1500000], ["30坪の外壁塗装", "外壁塗装 30坪 一式（シリコン）", 1000000], ["外壁塗装（３０坪）", "外壁塗装 30坪 一式（シリコン）", 1000000],
  ["外壁塗替え 約30坪", "外壁塗装 30坪 一式（シリコン）", 1000000], ["外壁塗装工事 延床30坪", "外壁塗装 30坪 一式（シリコン）", 1000000], ["外壁塗装30坪2階建て", "外壁塗装 30坪 一式（シリコン）", 1000000],
  ["外壁塗装30坪の見積もり", "外壁塗装 30坪 一式（シリコン）", 1000000], ["外壁塗装の費用 30坪", "外壁塗装 30坪 一式（シリコン）", 1000000], ["外壁塗装 30坪 シリコン塗料", "外壁塗装 30坪 一式（シリコン）", 1000000], ["屋根の塗装 30坪", "屋根塗装 30坪（シリコン）", 1200000], ["屋根カバー工法30坪", "屋根カバー工法 30坪（ガルバリウム）", 1500000],
  ["白アリ駆除30坪", "シロアリ駆除 30坪 一式", 200000], ["壁紙の張替え 6畳", "クロス張り替え 6畳（全壁＋天井）", 50000], ["クロス貼り替え6帖", "クロス張り替え 6畳（全壁＋天井）", 50000],
  ["フローリング張替え6畳", "フローリング張り替え 6畳（10㎡）", 150000], ["給湯器の交換 24号", "給湯器交換 24号", 200000], ["ガス給湯器取替え24号", "給湯器交換 24号", 200000], ["雨漏りの修繕", "雨漏り修理 部分補修", 100000],
  ["バルコニーの防水工事", "ベランダ防水 10㎡（FRP）", 100000], ["足場代 30坪", "足場設置 30坪住宅一式", 200000], ["庭木の剪定", "庭木剪定・1本単位", 20000]]) {
  const o = await audit(q, price), m = await audit(row, price);
  chk("read: " + q, o.work === row && o.work_query === q && typeof o.read_as === "string" && o.level === m.level && o.verdict === m.verdict && JSON.stringify(o.fair_range) === JSON.stringify(m.fair_range), o);
}
{
  const o = await audit("外壁の塗装", 1000000);
  chk("the same work with several sizes: no verdict, the candidates, and the size is asked", o.ambiguous === true && !judged(o) && o.read_as === "外壁塗装" && o.ask_user.some((x) => x.about === "size" && /20坪、30坪、40坪/.test(x.ja)), o);
  const r = await audit("屋根の塗装", 1200000);
  chk("a size the question did not state is named", JSON.stringify(r.assumes) === '["30坪"]' && /30坪 の場合/.test(r.assumes_note), r.assumes);
  const s = await audit("屋根塗装 30坪", 1200000);
  chk("a size it did state is not", !("assumes" in s) && !("read_as" in s), s);
}
// a row whose name has a maker's or a house type's word in front is still the row for the work
for (const [q, row, price] of [["防犯カメラ", "戸建・防犯カメラ1台（自社運用）", 1500000], ["食洗機交換", "Panasonic 45cm深型・既設食洗機交換", 100000]]) {
  const o = await audit(q, price);
  chk("the row is about the work: " + q, judged(o) && o.work === row, o);
}
// 2. no verdict
for (const q of ["外壁塗装35坪", "外壁塗装 60坪", "60坪の外壁塗装", "クロス張替え8畳", "屋根塗装50坪", "ベランダ防水 20㎡", "内窓設置 5箇所", "エアコン取付 3台", "外壁塗装 フッ素 30坪"]) {
  const o = await audit(q, 900000);
  chk("another size, no verdict, not even a conditional one: " + q, !judged(o) && o.near_match === true && o.other_size && o.candidates.every((c) => !("if_this_candidate" in c)) && /判定しません/.test(o.message) && o.ask_user.some((x) => x.about === "size"), o);
}
for (const q of ["給湯器修理", "カーポート撤去", "トイレ撤去", "外壁張替え", "エアコン修理", "キッチン 水栓交換", "外壁塗装30坪と屋根塗装30坪", "ビルの外壁塗装", "シロアリ点検", "解体工事 30坪", "解体 30坪", "ガラス交換", "玄関ドア交換"]) {
  const o = await audit(q, 900000);
  chk("other work than the row's, no verdict: " + q, !judged(o) && o.near_match === true && o.did_you_mean.length > 0 && !("if_this_candidate" in o.candidates[0]), o);
}
for (const [q, first] of [["お風呂リフォーム", /^ユニットバス交換/], ["台所リフォーム", /^キッチン交換/], ["床の張り替え", /^フローリング/], ["障子の張替え", /^障子/], ["浴室乾燥機交換", /^浴室乾燥機/]]) {
  const o = await audit(q, 900000);
  chk("near: the rows, conditional, and the questions: " + q, !judged(o) && o.near_match === true && first.test(o.candidates[0].work) && o.candidates[0].if_this_candidate && o.ask_user.some((x) => x.about === "spec"), o);
}
{
  const o = await audit("外壁塗装 フッ素 30坪", 1500000);
  chk("the words are named with the size that has no row", /「外壁塗装 フッ素 30坪」の広さや数に合う行が、表にありません/.test(o.message), o.message);
}
// a row priced per tsubo or per square metre, and a total with that size: the division, and no verdict
for (const [q, p, row, one] of [["木造住宅の解体 30坪", 1500000, "木造住宅解体 坪単価", 50000], ["フローリング張替え 20㎡", 300000, "フローリング張り替え 単価", 15000], ["フェンスの設置 10m", 300000, "フェンス設置 m単価", 30000]]) {
  const o = await audit(q, p);
  chk("per unit: " + q, !judged(o) && o.unit_mismatch === true && o.work === row && o.per_unit.your_unit_price === one && o.per_unit.fair_range.min === LIST.find((e) => e.work === row).min && /判定は付けません/.test(o.message), o);
  const k = await audit(q, p, { region: "神奈川県" });
  chk("per unit, with the regional factor: " + q, k.per_unit.fair_range.min > o.per_unit.fair_range.min, k.per_unit);
}
{
  const o = await audit("外壁塗装 120㎡", 1500000);
  chk("several rows per square metre (one for each paint): none is chosen", !judged(o) && o.near_match === true && !o.per_unit && o.candidates.length > 1, o);
}
// 3. not in the table
for (const q of ["レンジフード交換", "洗面台交換", "太陽光パネル設置", "雨樋交換", "網戸張り替え", "トイレつまり修理", "エアコンクリーニング", "床暖房設置", "玄関ドアの鍵交換"]) {
  const o = await audit(q, 300000);
  chk("not in the table: " + q, !judged(o) && !o.candidates && !o.did_you_mean && /見つかりませんでした/.test(o.text || o.message || ""), o);
}
// every row, written as people write it, reaches itself or gets no verdict; and an ok is never given while a candidate says alert
{
  let n = 0; const wrong = [], soft = [];
  for (const e of LIST) {
    const plain = e.work.normalize("NFKC").replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
    for (const q of new Set([plain.replace(/ /g, ""), plain.replace(/ /g, "の"), e.work.replace(/張り替え/g, "張替え").replace(/取り付け/g, "取付").replace(/打ち替え/g, "打替え").replace(/ /g, "")])) {
      if (pickCands(LIST, q).length) continue;
      const rr = readAs(LIST, q); n++;
      if (rr && rr.how === "same_work" && !rr.cand.includes(e)) wrong.push([q, rr.cand.map((x) => x.work)]);
      for (const p of [50000, 300000, 1200000, 3000000]) {
        const o = await audit(q, p);
        if (o.level === "ok" && rr.cand.some((x) => verdictOf(x, p) === "alert")) soft.push([q, p, o.work]);
      }
    }
  }
  chk("every row without its spaces: read as itself (" + n + " wordings)", n > 100 && !wrong.length, wrong.slice(0, 3));
  chk("an ok is never given while one of the rows read would say alert", !soft.length, soft.slice(0, 3));
}
// the price range tool reads the same way
{
  const a = await call("get_price_range", { query: "壁紙張り替え" }), b = await call("get_price_range", { query: "クロス張り替え" });
  chk("range: 壁紙 is クロス", a.count === b.count && a.read_as === "クロス張替" && !a.near_match, a.count);
  const c = await call("get_price_range", { query: "外壁塗装35坪" });
  chk("range: a size the table has not is said", c.near_match === true && c.other_size.asked[0] === "35坪" && c.ask_user.some((x) => x.about === "size") && !("work" in c.next_calls[0].arguments), c);
  const f = await call("get_price_range", { query: "浴室乾燥機交換" });
  chk("range: one near row is still a question, not an answer", f.near_match === true && f.count === 1 && f.ask_user.some((x) => x.about === "spec") && !("work" in f.next_calls[0].arguments), f);
  const g = await call("get_price_range", { query: "解体工事 30坪" });
  chk("range: a size does not leave only the row that happens to have it", g.near_match === true && g.count > 1 && g.prices.some((x) => /^木造住宅解体/.test(x.work)), g.prices);
  const d = await call("get_price_range", { query: "レンジフード交換" });
  chk("range: not in the table", /見つかりませんでした/.test(d.text || d.message || ""), d);
}
// what a client that keeps only the first 2,000 characters of the instructions still hands to the model
{
  const head = String((await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } })).instructions).slice(0, 2000);
  for (const w of ["audit_estimate", "get_price_range", "check_red_flags", "verify_fair_price", "find_verified_contractor", "ask_user", "near_match", "fair-price verdicts are for Japan only", "not proof that a contractor is dishonest",
    "契約して大丈夫?", "行を自分で選ばず", "適正価格の判定は日本限定", "業者が不正だという証明ではない", "業者から紹介料も掲載料も受け取らない"]) chk("the first 2,000 characters say: " + w, head.includes(w));
}
log(fail ? "\n" + fail + " FAIL" : "\nhs-mcp work words: ALL PASS");
process.exit(fail ? 1 : 0);
