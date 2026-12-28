/* hs-monitor: the one-click DB link from LINE (2026-12-28).
   Offline, no network: the real worker through fetch(), with KV and fetch mocked.

   LINE fetches a link pasted in a chat to build its preview. The old /update-db used the one-time key on that GET,
   so LINE's preview server ran the update and the owner's own tap got 401. Now a GET only shows a confirm page and
   leaves the key; the POST from that page uses it. A GitHub read or write that fails is reported as a failure,
   not as "更新: 0件".

   node workers/hs-monitor/update_db_link_test.mjs
*/
import W from "./src/worker.js";

let fail = 0, checks = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (detail ? "  " + detail : "")); if (!cond) fail++; };

const store = new Map();
const KV = {
  get: async (k) => (store.has(k) ? store.get(k) : null),
  put: async (k, v) => { store.set(k, v); },
  delete: async (k) => { store.delete(k); },
  list: async () => ({ keys: [] }),
};
const OTP = "00000000-0000-4000-8000-000000000001";
const KEY = "otp:update-db:" + OTP;
const env = { SEEN_STORE: KV, CONTROL_TOKEN: "ct-secret", ANTHROPIC_API_KEY: "x", GITHUB_PAT: "x", LINE_CHANNEL_TOKEN: "x", LINE_USER_ID: "U1" };
const URL_ = "https://hs-monitor.oga-surf-project.workers.dev/update-db?otp=" + OTP;

let gh = { get: 200, put: 200 }, calls = [];
const DB = { categories: {} };
globalThis.fetch = async (url, init) => {
  const u = String(url), m = (init && init.method) || "GET";
  let body = null; try { body = JSON.parse((init && init.body) || "null"); } catch (_e) { body = null; }
  calls.push({ u, m, body });
  if (u.includes("api.anthropic.com")) return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ updates: [{ item: "鋼材", change: "値下がり", percent: "0%", note: "n" }], summary: "s" }) }] }), { status: 200 });
  if (u.includes("api.github.com") && m === "GET") return gh.get === 200 ? new Response(JSON.stringify({ sha: "abc", content: Buffer.from(JSON.stringify(DB)).toString("base64") }), { status: 200 }) : new Response("{}", { status: gh.get });
  if (u.includes("api.github.com") && m === "PUT") return new Response("{}", { status: gh.put });
  if (u.includes("api.line.me")) return new Response("{}", { status: 200 });
  return new Response("", { status: 404 });
};
const reset = () => { store.clear(); store.set("market:daily_news", JSON.stringify({ updatedAt: "2026-12-27T23:00:00Z", headlines: ["h1"] })); store.set(KEY, "2026-12-27T23:00:00Z"); calls = []; gh = { get: 200, put: 200 }; };
const lineText = () => calls.filter((c) => c.u.includes("api.line.me")).map((c) => c.body.messages[0].text).join("\n");
const ran = () => calls.some((c) => c.u.includes("api.anthropic.com") || c.u.includes("api.github.com"));

console.log("A. LINE's preview server opens the link (GET), twice");
reset();
let r = await W.fetch(new Request(URL_), env);
check("GET answers 200 with a confirm page", r.status === 200 && (await r.text()).includes("DB に反映する"));
check("GET leaves the one-time key in KV", store.has(KEY));
check("GET runs nothing (no AI, no GitHub, no LINE)", !ran() && lineText() === "");
r = await W.fetch(new Request(URL_), env);
check("a second GET still shows the page", r.status === 200 && store.has(KEY));

console.log("B. the owner presses the button (POST), GitHub works");
r = await W.fetch(new Request(URL_, { method: "POST" }), env);
const j = await r.json();
check("POST runs the update and answers ok", r.status === 200 && j.ok === true && j.updated === 1, JSON.stringify(j));
check("POST used the key", !store.has(KEY));
check("LINE says 完了 with 更新: 1件", lineText().includes("DB自動更新完了") && lineText().includes("更新: 1件"));

console.log("C. the same link afterwards");
calls = [];
r = await W.fetch(new Request(URL_, { method: "POST" }), env);
check("a second POST is refused 401", r.status === 401 && !ran());
r = await W.fetch(new Request(URL_), env);
check("a GET after use says the link is used, 401, HTML", r.status === 401 && (await r.text()).includes("もう使えません"));

console.log("D. GitHub read fails (expired token)");
reset(); gh.get = 401;
r = await W.fetch(new Request(URL_, { method: "POST" }), env);
const d = await r.json();
check("answer is a failure, not ok:true updated:0", r.status === 502 && d.ok === false && /読み取りに失敗 401/.test(d.error), JSON.stringify(d));
check("LINE says 失敗, not 完了", lineText().includes("DB反映に失敗") && !lineText().includes("DB自動更新完了"));

console.log("E. GitHub write fails");
reset(); gh.put = 403;
r = await W.fetch(new Request(URL_, { method: "POST" }), env);
const e = await r.json();
check("answer names the write failure", r.status === 502 && /書き込みに失敗 403/.test(e.error), JSON.stringify(e));

console.log("F. the key opens nothing else");
reset();
r = await W.fetch(new Request("https://hs-monitor.oga-surf-project.workers.dev/scan?otp=" + OTP), env);
check("/scan with the otp is 401", r.status === 401 && store.has(KEY));
r = await W.fetch(new Request("https://hs-monitor.oga-surf-project.workers.dev/update-db"), env);
check("/update-db without otp or token is 401 JSON", r.status === 401 && (await r.text()).includes("unauthorized"));
r = await W.fetch(new Request("https://hs-monitor.oga-surf-project.workers.dev/update-db?otp=not-a-uuid"), env);
check("a malformed otp is 401", r.status === 401);
r = await W.fetch(new Request("https://hs-monitor.oga-surf-project.workers.dev/update-db", { method: "POST", headers: { Authorization: "Bearer ct-secret" } }), env);
check("CONTROL_TOKEN still works (POST)", r.status === 200);

console.log(`\n${checks - fail}/${checks} ok`);
process.exit(fail ? 1 : 0);
