// The price check of the A2A side (2026-12-25): an agent asks in a sentence, and gets what the MCP tool audit_estimate
// answers for the same work, amount and region, or no verdict and the reason. No network: the price table is the
// repository's data/souba-db.json. Run in workers/hs-mcp: node test/a2a_price.test.mjs   Exit 1 when anything fails.
import { readFileSync } from "node:fs";
const TABLE = readFileSync(new URL("../../../data/souba-db.json", import.meta.url));
let table = true;
globalThis.fetch = async (u) => {
  if (String(u).endsWith("/data/souba-db.json") && table) return new Response(TABLE, { status: 200 });
  throw new Error("no network in this test: " + u);
};
const log = console.log;
console.log = (...a) => { if (!String(a[0]).startsWith('{"evt"')) log(...a); };
let fails = 0;
const chk = (name, ok, extra) => { log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  <<< " + JSON.stringify(extra))); if (!ok) fails++; };
const CTX = { waitUntil() {} };
const load = async (n) => (await import("../src/mcp.js?" + n)).default;
const worker = await load(1);
const rpc = async (w, method, params) => (await (await w.fetch(new Request("https://mcp.horizonshield.dev/", { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), {}, CTX)).json()).result;
const send = async (parts, w = worker) => (await rpc(w, "SendMessage", { message: { messageId: "m", role: "ROLE_USER", parts } })).task;
const price = (t) => { const a = t.artifacts.find((x) => x.name === "price-check"); return a ? a.parts[0].data : null; };
const ask = async (text) => price(await send([{ text }]));
const mcp = async (args) => JSON.parse((await rpc(worker, "tools/call", { name: "audit_estimate", arguments: args })).content[0].text);

// a verdict, and it is the MCP tool's verdict
for (const [text, args] of [
  ["外壁塗装 30坪 180万円 は高い?", { work: "外壁塗装 30坪", quoted_price: 1800000 }],
  ["外壁塗装 30坪 ¥1,800,000 神奈川県", { work: "外壁塗装 30坪", quoted_price: 1800000, region: "神奈川" }],
  ["見積もり番号 20261224、外壁塗装30坪、税込1,320,000円", { work: "外壁塗装 30坪", quoted_price: 1320000 }],
  ["外壁塗装 シリコン ３０坪で１００万円", { work: "外壁塗装 30坪 シリコン", quoted_price: 1000000 }],
  ["工事費 95万8000円 外壁塗装 30坪", { work: "外壁塗装 30坪", quoted_price: 958000 }],
  ["見積もりは 1800000 JPY 外壁塗装 30坪", { work: "外壁塗装 30坪", quoted_price: 1800000 }],
  ["シロアリ駆除 30坪 25万円 足場は無料", { work: "シロアリ駆除 30坪", quoted_price: 250000 }],
  ["キッチン交換 ハイグレード 220万円 福岡", { work: "キッチン交換 ハイグレード", quoted_price: 2200000, region: "福岡" }],
  ["クロス張り替え 6畳 5万円", { work: "クロス張り替え 6畳", quoted_price: 50000 }],
  ["エアコン取付 1台 2万5000円", { work: "エアコン取付工事 1台", quoted_price: 25000 }],
  // everyday wordings (the MCP tool reads them too)
  ["壁紙張り替え6畳で12万円は高い?", { work: "クロス張り替え 6畳", quoted_price: 120000 }],
  ["白アリ駆除30坪 20万円", { work: "シロアリ駆除 30坪", quoted_price: 200000 }],
  ["雨漏りの修理で15万円と言われました", { work: "雨漏り修理", quoted_price: 150000 }],
  ["外壁塗装 30坪 100万円。塗装業者は地元です。塗装は3回塗り", { work: "外壁塗装 30坪", quoted_price: 1000000 }],
  ["外壁塗装 30坪 100万円、大手リフォーム会社の見積もりです", { work: "外壁塗装 30坪", quoted_price: 1000000 }],
  ["外壁塗装30坪 110万円、下地の補修込み", { work: "外壁塗装 30坪", quoted_price: 1100000 }]]) {
  const p = await ask(text), m = await mcp(args);
  chk("verdict as audit_estimate: " + text, p && p.performed && ["work", "level", "verdict", "vs_avg_pct", "advice"].every((k) => p[k] === m[k])
    && JSON.stringify(p.fair_range) === JSON.stringify(m.fair_range) && !("danger_threshold" in p), [p, m && m.level]);
}
// no verdict, and the reason
for (const [text, reason] of [
  ["ユニットバス交換150万、トイレ交換30万", "several_amounts"], ["外壁塗装120万円のところ20万円引きで100万円", "several_amounts"],
  ["外壁塗装と屋根カバー工法、全部で200万円", "several_works"], ["60坪の外壁塗装で280万円です。どうですか", "other_size"],
  // the work asked for is not the row's: a repair or a removal is not judged by the row for a replacement, a demolition not by the price of a new house
  ["給湯器の修理 5万円", "near_work"], ["エアコン修理 10万円", "near_work"], ["カーポートの撤去で10万円", "near_work"], ["内窓の撤去 10万円", "near_work"], ["お風呂のリフォーム130万円は妥当?", "near_work"],
  ["木造住宅の解体 30坪 150万円", "unit_price_row"], ["フローリング張替え 20㎡ 30万円", "unit_price_row"],
  // a second work, also one the table does not have
  ["外壁塗装30坪とお風呂リフォームで300万円", "several_works"], ["ベランダ防水 10㎡とシーリング打ち替えで10万円", "several_works"], ["キッチンの水栓交換 10万円", "several_works"],
  // the message names a paint the row is not for
  ["外壁塗装 フッ素 30坪 150万円", "other_size"], ["外壁塗装35坪で150万円", "other_size"],
  ["壁紙の張り替えはしない、床だけ10万円", "work_not_found"], ["レンジフード交換 8万円", "work_not_found"],
  ["床下換気扇 3台 45万円", "other_size"], ["内窓設置 腰窓 2箇所で16万円", "other_size"], ["トイレ交換で30万円", "ambiguous_work"],
  ["is 1,800,000 yen fair for exterior painting in Yokohama?", "ambiguous_work"], ["1.8 million yen for a roof", "ambiguous_work"],
  ["バルコニーの手すりを直すのに8万円", "work_not_found"], ["全部で1億2000万円のマンションを買う", "work_not_found"]]) {
  const p = await ask(text);
  chk("no verdict (" + reason + "): " + text, p && p.performed === false && p.reason === reason && !("level" in p) && !("verdict" in p), p);
}
// nothing to check: the answer is the wording check alone
for (const text of ["一式と書いてある見積もりは大丈夫?", "外壁塗装 ㎡単価 3500円", "坪単価80万円で木造住宅を建てる", "今日契約なら半額と言われた", "外壁塗装 30坪 1320000", "20万円引きと言われた"]) {
  chk("no price check: " + text, (await ask(text)) === null, await ask(text));
}
let t = await send([{ text: "屋根塗装 45万円" }]);
chk("a size the message did not state is said", price(t).assumes[0] === "30坪" && /30坪 の場合の値/.test(t.artifacts[0].parts[0].text), price(t));
t = await send([{ text: "木造住宅の解体 30坪 150万円" }]);
chk("a row per tsubo: the division is said, and no verdict", /1坪 あたり ¥50,000/.test(t.artifacts[0].parts[0].text) && price(t).per_unit.fair_range.max === 60000, t.artifacts[0].parts[0].text);
t = await send([{ text: "給湯器の修理 5万円" }]);
chk("near rows are named, with the way on", /給湯器交換/.test(t.artifacts[0].parts[0].text) && /本人に確かめて/.test(t.artifacts[0].parts[0].text) && price(t).ask_user.length > 0, t.artifacts[0].parts[0].text);
t = await send([{ data: { work: "外壁塗装 35坪", quoted_price: 1500000 } }]);
chk("a data part with a size the table has not: the size is the reason", price(t).reason === "other_size" && price(t).table_sizes.join() === "20坪,30坪,40坪", price(t));
t = await send([{ text: "60坪の外壁塗装で280万円です" }]);
chk("another size: the sizes the table has are named, and no range is given as an answer", /20坪、30坪、40坪/.test(t.artifacts[0].parts[0].text), t.artifacts[0].parts[0].text);
// data parts, which carry no kind in A2A 1.0
t = await send([{ data: { work: "外壁塗装 30坪", quoted_price: 1000000, region: "神奈川県" } }]);
chk("1.0: a data part alone is read", t && price(t).performed && price(t).fair_range.max === 1265000, t);
const claim = t.artifacts[0].parts.find((p) => p.data).data;
const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(claim.signed_payload)))].map((b) => b.toString(16).padStart(2, "0")).join("");
chk("the signed claim is the wording check as before, without the price", hex === claim.claim_sha256 && JSON.stringify(Object.keys(JSON.parse(claim.signed_payload)).sort())
  === JSON.stringify(["contract", "estimate_version", "expires_at", "input_text", "issued_at", "red_flags", "ruleset", "skill"]), Object.keys(JSON.parse(claim.signed_payload)));
const v = await rpc(worker, "SendMessage", { metadata: { skill: "verify-claim" }, message: { messageId: "m", role: "ROLE_USER", parts: [{ data: { signed_payload: claim.signed_payload, claim_sha256: claim.claim_sha256 } }] } });
chk("1.0: verify-claim reads a data part without kind", v.task && v.task.artifacts[0].parts.find((p) => p.data).data.result === "partial", v);
const old = await rpc(worker, "message/send", { message: { messageId: "m", role: "user", kind: "message", parts: [{ kind: "text", text: "外壁塗装 30坪 180万円" }] } });
chk("0.3: the price check is there too, its part with kind", old.artifacts[1].name === "price-check" && old.artifacts[1].parts[0].kind === "data" && old.artifacts[1].parts[0].data.performed, old.artifacts);
// the table cannot be read: that is said, and it is not "no such work"
table = false;
const fresh = await load(2);
const down = price(await send([{ text: "外壁塗装 30坪 180万円" }], fresh)), down2 = price(await send([{ data: { work: "外壁塗装", quoted_price: 1800000 } }], fresh));
chk("price table unreadable: said so, no verdict", down.reason === "price_table_unavailable" && down2.reason === "price_table_unavailable" && !down.performed, [down, down2]);
chk("price table unreadable: the wording check still answers", (await send([{ text: "外壁塗装 一式 180万円" }], fresh)).artifacts[0].parts.find((p) => p.data).data.red_flags.length >= 1);
log(fails ? "\n" + fails + " FAIL" : "\nhs-mcp a2a price: ALL PASS");
process.exit(fails ? 1 : 0);
