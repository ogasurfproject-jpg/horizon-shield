// 2026-12-31. Money that goes back after it was paid (Refunded, Reversed, Canceled_Reversal): the order stops, nothing is
// sent, and TOshi is told once. Before, the notice was written as skipped and the draft went on.
// Run: node test/money_back.test.mjs   (offline: PayPal, Resend and LINE are mocked)
import assert from "node:assert/strict";
import worker, { handleIpn, sweep } from "../src/index.js";
import { kv, r2, outside } from "./mocks.mjs";

const log = [];
const net = globalThis.fetch = outside(log);
const ID = "US-20261231-ABCDEF", W = "https://w.example", ctx = { waitUntil() {} };
const lines = () => log.filter((l) => /line\.me/.test(l.url)).map((l) => JSON.parse(l.body).messages[0].text);
const mails = () => log.filter((l) => /resend\.com/.test(l.url)).length;
async function world(status = "awaiting_payment", more = {}) {
  log.length = 0;
  const env = { US_ORDERS: kv(), US_FILES: r2(), PAYPAL_BUSINESS: "pay@example.com", LINE_CHANNEL_TOKEN: "x", LINE_USER_ID: "U1", RESEND_API_KEY: "x", SITE_URL: "https://site.example", PUBLIC_WORKER_URL: W, US_ADMIN_TOKEN: "example-admin", LINK_SECRET: "example-link" };
  await env.US_ORDERS.put("order:" + ID, JSON.stringify({ id: ID, plan: "quote_check", plan_name: "Quote Check", price: 39, status, email: "h@example.invalid", created_at: new Date().toISOString(), ...more }));
  return env;
}
const ipn = (env, o) => handleIpn(new Request(W + "/webhook/paypal", { method: "POST", body: new URLSearchParams({ receiver_email: "pay@example.com", mc_currency: "USD", custom: ID, payer_email: "p@example.invalid", ...o }).toString() }), env, ctx, net);
const pay = (env, txn = "TXN1") => ipn(env, { payment_status: "Completed", mc_gross: "39.00", txn_id: txn });
const back = (env, o = {}) => ipn(env, { payment_status: "Reversed", mc_gross: "-39.00", txn_id: "TXN1R", parent_txn_id: "TXN1", reason_code: "chargeback", ...o });
const order = (env) => JSON.parse(env.US_ORDERS.m.get("order:" + ID));
const setStatus = (env, s, more = {}) => env.US_ORDERS.put("order:" + ID, JSON.stringify({ ...order(env), status: s, ...more }));
const approve = (env) => worker.fetch(new Request(`${W}/admin/orders/${ID}/approve`, { method: "POST", headers: { authorization: "Bearer example-admin" } }), env, ctx);
let n = 0; const ok = (name, cond, d) => { n++; assert.ok(cond, name + (d === undefined ? "" : " " + JSON.stringify(d))); console.log("ok   " + name); };

{ const env = await world(); await pay(env); ok("paid", order(env).status === "paid"); const b = lines().length;
  const r = await back(env); ok("a reversal stops the order and tells once", r.status === 200 && order(env).status === "payment_held" && lines().length === b + 1 && lines().at(-1).includes(ID), order(env));
  await back(env); ok("the same notice again changes nothing and tells nobody", lines().length === b + 1 && order(env).status === "payment_held");
  await ipn(env, { payment_status: "Canceled_Reversal", mc_gross: "39.00", txn_id: "TXN1C", parent_txn_id: "TXN1" });
  ok("the money comes back: the order goes on where it was", order(env).status === "paid" && order(env).status_before_payback === undefined && lines().length === b + 2, order(env)); }
{ const env = await world(); await pay(env); await setStatus(env, "drafting"); await back(env);
  // the cron finishes the draft it was making and writes the order at the same moment
  await setStatus(env, "draft_ready", { draft: { docs: [{ name: "a.pdf", label: "A", sha256: "x" }] } }); const m = mails();
  const r = await approve(env); ok("a draft that was being made when the money went back cannot be sent", r.status === 409 && mails() === m && order(env).status === "draft_ready", { s: r.status, o: order(env) });
  await ipn(env, { payment_status: "Canceled_Reversal", mc_gross: "39.00", txn_id: "TXN1C", parent_txn_id: "TXN1" }); const r2 = await approve(env);
  ok("after the money is back the same draft is no longer refused for the payment", !/payment/.test(await r2.text())); }
{ const env = await world(); await pay(env); await setStatus(env, "draft_ready"); const get = env.US_ORDERS.get.bind(env.US_ORDERS); env.US_ORDERS.get = async (k) => { if (k.startsWith("payback:")) throw new Error("KV get failed (simulated)"); return get(k); };
  ok("when the payment cannot be re-checked nothing is sent", (await approve(env)).status === 503); }
{ const env = await world(); await pay(env); await back(env, { payment_status: "Refunded", reason_code: "refund" }); ok("a full refund ends the order", order(env).status === "refunded" && !!order(env).refunded_at); }
{ const env = await world(); await pay(env); const b = lines().length; await back(env, { payment_status: "Refunded", mc_gross: "-10.00" });
  ok("a refund of a part: the work goes on, and TOshi is told", order(env).status === "paid" && lines().length === b + 1);
  await back(env, { payment_status: "Refunded", mc_gross: "-10.00", txn_id: "TXN1S" }); ok("a second part: still going on", order(env).status === "paid");
  await back(env, { payment_status: "Refunded", mc_gross: "-19.00", txn_id: "TXN1T" }); ok("when the parts add up to the price, the order ends", order(env).status === "refunded" && lines().length === b + 3, order(env)); }
{ const env = await world(); await pay(env); await pay(env, "TXN2"); const s0 = order(env).status; await back(env, { payment_status: "Refunded", parent_txn_id: "TXN2", txn_id: "TXN2R" });
  ok("a double payment, one refunded: the other one is left, and the work goes on", s0 === "paid" && order(env).status === "paid", order(env)); await back(env, { payment_status: "Refunded", parent_txn_id: "TXN1", txn_id: "TXN1R" }); ok("both refunded: the order ends", order(env).status === "refunded"); }
{ const env = await world(); await pay(env); await ipn(env, { payment_status: "Canceled_Reversal", mc_gross: "39.00", txn_id: "TXN1C", parent_txn_id: "TXN1" }); await back(env); ok("the end of a dispute arrives before its beginning: nothing is stopped", order(env).status === "paid", order(env)); }
{ const env = await world(); await pay(env); await back(env); await back(env, { payment_status: "Refunded", txn_id: "TXN1F" }); await ipn(env, { payment_status: "Canceled_Reversal", mc_gross: "39.00", txn_id: "TXN1C", parent_txn_id: "TXN1" });
  ok("reversed, refunded, and the reversal cancelled: it stays refunded", order(env).status === "refunded", order(env)); }
{ const env = await world(); await pay(env); await setStatus(env, "draft_ready", { draft: { docs: [] } }); const put = env.US_ORDERS.put.bind(env.US_ORDERS); let broken = true; env.US_ORDERS.put = async (k, v, o) => { if (broken && k.startsWith("order:")) throw new Error("KV put failed (simulated)"); return put(k, v, o); };
  await assert.rejects(back(env)).catch(() => {}); broken = false; ok("the notice was kept though the order could not be written: nothing is sent", (await approve(env)).status === 409); const b = lines().length; await back(env); ok("PayPal sends it again: the order is stopped and TOshi is told", order(env).status === "payment_held" && lines().length === b + 1, order(env)); }
{ const env = await world(); await pay(env); await setStatus(env, "delivered"); const b = lines().length; await back(env); ok("after delivery the state stays, and TOshi is told, in words that do not say the order was stopped", order(env).status === "delivered" && lines().length === b + 1 && /もう送った後/.test(lines().at(-1)) && !/止めた/.test(lines().at(-1)), lines().at(-1)); }
{ const env = await world(); await pay(env); const b = lines().length; await back(env, { receiver_email: "someone@example.com" }); await back(env, { parent_txn_id: "OTHER", custom: ID }); await back(env, { parent_txn_id: "" });
  ok("a notice for another account, for a payment not recorded here, or with no payment number: nothing changes, however it names the order", order(env).status === "paid" && lines().length === b && ![...env.US_ORDERS.m.keys()].some((k) => k.startsWith("payback:"))); }
{ const env = await world(); await pay(env); const get = env.US_ORDERS.get.bind(env.US_ORDERS); let broken = true; env.US_ORDERS.get = async (k) => { if (broken && k.startsWith("order:")) throw new Error("KV get failed (simulated)"); return get(k); };
  const r = await back(env); ok("a failed read answers 503, so that PayPal sends it again", r.status === 503); broken = false; await back(env); ok("and the second time it is done", order(env).status === "payment_held"); }
{ const env = await world(); await pay(env); await back(env); await sweep(env, Date.now() + 3 * 3600000); ok("the hourly sweep does not bring a held order back", order(env).status === "payment_held", order(env)); }
// the txn: key is the last thing an IPN writes; the payment's own key pay: is the first
{ const env = await world(); await pay(env); await setStatus(env, "draft_ready", { draft: { docs: [] } }); env.US_ORDERS.m.delete("txn:TXN1"); const b = lines().length; await back(env, { payment_status: "Refunded" });
  ok("a refund of a payment whose txn: key was lost is found by the payment's own key", order(env).status === "refunded" && lines().length === b + 1 && (await approve(env)).status === 409, order(env)); }
{ const env = await world(); await pay(env); await back(env, { parent_txn_id: "OTHER", txn_id: "RFX" }); const s = JSON.parse(env.US_ORDERS.m.get("ipn-skip:RFX") || "null"); ok("money back for a payment not recorded here leaves a trace", s && s.parent === "OTHER" && /unknown payment/.test(s.reason), s); }
{ const env = await world(); await pay(env); env.US_ORDERS.m.delete("txn:TXN1"); const b = lines().length; const r = await pay(env);
  ok("the same payment again after the txn: key was lost: not called a double payment", r.status === 200 && order(env).status === "paid" && !lines().slice(b).some((l) => /二重払い/.test(l)) && env.US_ORDERS.m.has("txn:TXN1"), lines().slice(b));
  await pay(env, "TXN2"); ok("another payment is still called a double payment", lines().some((l) => /二重払い/.test(l))); }
{ const env = await world(); const at = new Date(Date.now() - 3600000).toISOString(); await env.US_ORDERS.put(`pay:${ID}:TXN1`, JSON.stringify({ order_id: ID, txn_id: "TXN1", gross: 39, currency: "USD", at }), { metadata: { order: ID, txn: "TXN1", at } });
  await back(env, { payment_status: "Refunded" }); await sweep(env, Date.now()); ok("the reconcile does not start an order whose money already went back", order(env).status === "refunded" && /仕事は始めない/.test(lines().at(-1)), { o: order(env), l: lines().at(-1) }); }
console.log("money_back ok " + n);
