/* hs-pdf-gen の /webhook/paypay(2026-12-28): 閉じた。注文の番号を知っているだけでは、何も作られず、何も送られない。
   ネットワーク無し: 本物の worker を、置き場と fetch を差し替えて動かす。

   node workers/hs-pdf-gen/test/paypay_closed_test.mjs
*/
import W from "../src/worker.js";
let fail = 0, checks = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };
let touched = [];
globalThis.fetch = async (u) => { touched.push("fetch " + u); return new Response("{}", { status: 200 }); };
const order = { merchant_payment_id: "hs-gyaku-1", status: "pending", email: "a@example.invalid", form_data: {}, kojiType: "外壁塗装", teijiKingaku: 1000000, region: "千葉県" };
const env = {
  ORDERS: { get: async (k) => { touched.push("KV get " + k); return k === "order:hs-gyaku-1" ? JSON.stringify(order) : null; }, put: async (k) => { touched.push("KV put " + k); } },
  PDFS_BUCKET: { get: async (k) => { touched.push("R2 get " + k); return null; }, put: async (k) => { touched.push("R2 put " + k); } },
  LINE_USER_ID: "Uowner", LINE_CHANNEL_TOKEN: "tok", ENVIRONMENT: "production",
};
const U = "https://hs-pdf-gen.test.invalid/webhook/paypay";
for (const [label, body] of [["払い終わっていない本物の注文の番号", { data: { merchant_payment_id: "hs-gyaku-1" } }], ["もう 1 つの書き方", { merchantPaymentId: "hs-gyaku-1" }], ["無い番号", { merchantPaymentId: "x" }]]) {
  touched = [];
  const r = await W.fetch(new Request(U, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil: () => { touched.push("waitUntil"); } });
  check(label + ": 410 で、置き場にも外にも触らない", r.status === 410 && touched.length === 0, { status: r.status, touched });
}
touched = [];
const h = await W.fetch(new Request("https://hs-pdf-gen.test.invalid/health"), env, { waitUntil() {} });
check("/health は前と同じ", h.status === 200);
console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
