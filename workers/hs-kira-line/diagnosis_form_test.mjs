/* 診断の申し込みの頁(shindan.html)が、ふつうのブラウザから本当に届くか(2026-12-28)。
   ネットワーク無し: 頁の送り方を頁そのものから読み、本物の worker へ、ブラウザと同じ順で渡す。

   発端: 頁は JSON で送り、受け口はその前の OPTIONS に 404 を返していた。ブラウザは本文を送らず、頁には「送れません」と出る。

   node workers/hs-kira-line/diagnosis_form_test.mjs
*/
import { readFileSync } from "node:fs";
import W from "./src/worker.js";

let fail = 0, checks = 0;
function check(label, cond, detail) {
  checks++;
  console.log((cond ? "  ok   " : "  NG   ") + label + (detail !== undefined && !cond ? "  → " + String(detail).slice(0, 300) : ""));
  if (!cond) fail++;
}

const PAGE = "https://shield.the-horizons-innovation.com";
const html = readFileSync(new URL("../../shindan.html", import.meta.url), "utf8");
const call = html.match(/fetch\('(https:\/\/[^']+\/diagnosis)',\s*\{([\s\S]*?)\n    \}\)/);
check("頁に /diagnosis への送信が 1 つある", !!call && html.split("/diagnosis',").length === 2);
const url = call[1];
const method = (call[2].match(/method:\s*'([A-Z]+)'/) || [])[1];
const type = (call[2].match(/'Content-Type':\s*'([^']+)'/) || [])[1];
check("送り方が読めた", method === "POST" && !!type, method + " " + type);

/* ブラウザがよその住所へ送る時の順(Fetch の規格の CORS): 決まった 3 つの Content-Type なら、そのまま送る。
   それ以外は、先に OPTIONS で聞き、200 番台と許可の見出しが返った時だけ送る。送った後も、許可の見出しが無ければ答えを読ませない。 */
const SIMPLE = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];
async function asBrowser(handler, { url, method, type, body }) {
  if (!SIMPLE.includes(type.split(";")[0].trim().toLowerCase())) {
    const pre = await handler(new Request(url, { method: "OPTIONS", headers: { Origin: PAGE, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": "content-type" } }));
    const o = pre.headers.get("access-control-allow-origin");
    const h = String(pre.headers.get("access-control-allow-headers") || "").toLowerCase();
    if (!pre.ok || !(o === "*" || o === PAGE) || !(h === "*" || h.split(",").map((x) => x.trim()).includes("content-type"))) return { sent: false, why: "OPTIONS " + pre.status };
  }
  const res = await handler(new Request(url, { method, headers: { Origin: PAGE, "Content-Type": type }, body }));
  const o = res.headers.get("access-control-allow-origin");
  return { sent: true, readable: o === "*" || o === PAGE, status: res.status, text: await res.text() };
}

const pushed = [];
globalThis.fetch = async (u, init) => { pushed.push({ url: String(u), body: String((init && init.body) || "") }); return new Response("{}", { status: 200 }); };
const kv = new Map();
const env = {
  LINE_CHANNEL_TOKEN: "tok", LINE_USER_ID: "U" + "c".repeat(32),
  SEEN_STORE: { get: async (k) => (kv.has(k) ? kv.get(k) : null), put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async () => ({ keys: [] }) },
};
const jobs = [];
const worker = (req) => W.fetch(req, env, { waitUntil: (p) => jobs.push(p) });
const body = JSON.stringify({ kouji_type: "外壁塗装", prefecture: "千葉県", amount: "1200000", content: "試しの本文", phone: "", timestamp: "2026/12/28 23:30:00", source: "shindan_form" });

const got = await asBrowser(worker, { url, method, type, body });
await Promise.all(jobs);
check("頁の送り方のまま、本文が受け口まで届く", got.sent, got.why);
check("頁が答えを読める(読めないと、届いていても「送れません」と出る)", got.readable && got.status === 200 && JSON.parse(got.text).ok === true, JSON.stringify(got));
const line = pushed.filter((p) => p.url.includes("api.line.me"));
check("LINE へ 1 通出る", line.length === 1, line.length);
check("その 1 通に、工事、地域、金額、本文が入っている", line.length === 1 && ["外壁塗装", "千葉県", "1,200,000", "試しの本文"].every((x) => line[0].body.includes(x)), line[0] && line[0].body);

/* 逆の確かめ: OPTIONS に答えない受け口へ JSON で送ると、この試験は「届かない」と言う(直す前の形)。 */
const closed = async (req) => (req.method === "POST" ? new Response('{"ok":true}', { headers: { "Access-Control-Allow-Origin": "*" } }) : new Response("{}", { status: 404 }));
const old = await asBrowser(closed, { url, method, type: "application/json", body });
check("直す前の形は、届かないと分かる", old.sent === false && old.why === "OPTIONS 404", JSON.stringify(old));

console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
