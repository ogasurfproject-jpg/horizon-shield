// billing_amount.test.mjs (2026-12-28): tickets are given for what was paid, not for what the notice says.
// Offline: the real worker, the real ticket ledger class behind a stand-in for its storage, PayPal and Stripe played by this file.
//
// A PayPal order can be made in the buyer's own browser, so the buyer writes both the amount and custom_id ("store:tickets").
// The notice is signed by PayPal either way. So the worker has to compare the money with the price of the pack.
import crypto from "node:crypto";
import W from "../src/index.js";

let fail = 0, checks = 0;
const ok = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  FAIL ") + label + (!cond && detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };

let paypal = "SUCCESS", captures = 0;
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("/v1/oauth2/token")) return Response.json({ access_token: "t" });
  if (u.includes("/verify-webhook-signature")) return Response.json({ verification_status: paypal });
  if (u.includes("/capture")) { captures++; return Response.json({ status: "COMPLETED" }); }
  throw new Error("not expected: " + u);
};
const SECRET = "example-not-a-secret";
function makeEnv(extra) {
  const grants = [];
  const door = { fetch: async (u, init) => { const b = JSON.parse((init && init.body) || "{}"); if (String(u).endsWith("/grant")) grants.push(b); return Response.json({ ok: true, balance: 0 }); } };
  return Object.assign({ grants, TICKET_SALES: "open", PAYPAL_CLIENT_ID: "example", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "example",
    TICKETS_DO: { idFromName: (n) => n, get: () => door } }, extra || {});
}
async function hook(env, evt, headers) {
  const jobs = [];
  const r = await W.fetch(new Request("https://gateway.test.invalid/billing/webhook", { method: "POST", headers: headers || {}, body: typeof evt === "string" ? evt : JSON.stringify(evt) }), env, { waitUntil: (p) => jobs.push(p) });
  await Promise.all(jobs);
  return { status: r.status, body: await r.json().catch(() => null) };
}
// 2026-12-31: 付けるのは支払いそのものの番号(capture の id、session の id)が在る時だけになったので、見本に id を足した。
const pp = (custom, value, currency = "JPY", more = {}) => ({ id: "WH-1", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAPTURE1", status: "COMPLETED", custom_id: custom, amount: { currency_code: currency, value }, ...more } });
async function paypalCase(label, evt, tickets, why, envExtra) {
  const env = makeEnv(envExtra);
  const r = await hook(env, evt);
  const got = env.grants.reduce((a, g) => a + g.tickets, 0);
  ok(label, r.status === 200 && got === tickets && (why ? r.body.credited === false && r.body.why === why : r.body.credited === undefined), { r, got });
}

console.log("[PayPal]");
for (const [t, y] of [[30, 3000], [100, 9500], [300, 27000], [500, 42500]]) await paypalCase(`${y} yen for ${t} tickets: ${t} given`, pp("teststore:" + t, String(y)), t, null);
await paypalCase("the same price written 42500.00: given", pp("teststore:500", "42500.00"), 500, null);
await paypalCase("1 yen for 500 tickets: none", pp("teststore:500", "1"), 0, "amount_differs");
await paypalCase("1 yen less than the price: none", pp("teststore:500", "42499"), 0, "amount_differs");
await paypalCase("more than the price: none, it is not our order", pp("teststore:500", "42501"), 0, "amount_differs");
await paypalCase("the price of the small pack for the large one: none", pp("teststore:500", "3000"), 0, "amount_differs");
await paypalCase("42500 dollars: none", pp("teststore:500", "42500", "USD"), 0, "not_yen");
await paypalCase("no currency: none", pp("teststore:500", "42500", undefined, { amount: { value: "42500" } }), 0, "not_yen");
await paypalCase("no amount at all: none", pp("teststore:500", "42500", "JPY", { amount: undefined }), 0, "not_yen");
await paypalCase("a number of tickets we do not sell: none", pp("teststore:501", "42500"), 0, "not_a_pack");
for (const odd of ["500.9", "5e2", " 500", "0x1f4", "-500", "", "500:1"]) await paypalCase(`tickets written as ${JSON.stringify(odd)}: none`, pp("teststore:" + odd, "42500"), 0, odd.includes(":") ? "no_store" : "not_a_pack");
for (const odd of ["4.25e4", "42500.5", "0xa604", " 42500", "42,500"]) await paypalCase(`an amount written as ${JSON.stringify(odd)}: none`, pp("teststore:500", odd), 0, "amount_differs");
await paypalCase("no store: none", pp(":500", "42500"), 0, "no_store");
await paypalCase("a store name we never write: none", pp("a b:500", "42500"), 0, "no_store");
await paypalCase("a capture that is still pending: none", pp("teststore:500", "42500", "JPY", { status: "PENDING" }), 0, "not_completed");
await paypalCase("sales are closed: none", pp("teststore:500", "42500"), 0, "sales_closed", { TICKET_SALES: undefined });
paypal = "FAILURE";
{ const env = makeEnv(); const r = await hook(env, pp("teststore:500", "42500")); ok("a notice PayPal did not sign: 400 and none", r.status === 400 && env.grants.length === 0, r); }
paypal = "SUCCESS";

console.log("[taking the money while sales are closed]");
const capture = async (env) => { const r = await W.fetch(new Request("https://gateway.test.invalid/billing/capture", { method: "POST", body: JSON.stringify({ order_id: "ABC" }) }), env, { waitUntil() {} }); return { status: r.status, body: await r.json() }; };
captures = 0;
const shut = await capture(makeEnv({ TICKET_SALES: undefined }));
ok("closed: 409, PayPal is not asked to take the money", shut.status === 409 && shut.body.error === "sales_paused_pilot" && captures === 0, shut);
const open = await capture(makeEnv());
ok("open: taken as before", open.status === 200 && open.body.ok === true && captures === 1, open);

console.log("[Stripe]");
async function stripeCase(label, obj, tickets, why, envExtra) {
  const env = makeEnv(Object.assign({ PAYPAL_WEBHOOK_ID: undefined, STRIPE_WEBHOOK_SECRET: SECRET }, envExtra));
  const raw = JSON.stringify({ id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object: obj } });
  const t = Math.floor(Date.now() / 1000);
  const r = await hook(env, raw, { "Stripe-Signature": `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(t + "." + raw).digest("hex")}` });
  const got = env.grants.reduce((a, g) => a + g.tickets, 0);
  ok(label, r.status === 200 && got === tickets && (why ? r.body.why === why : r.body.credited === undefined), { r, got });
}
const s = (more) => ({ id: "cs_test_1", payment_status: "paid", client_reference_id: "teststore", metadata: { tickets: "500" }, currency: "jpy", amount_total: 42500, ...more });
await stripeCase("42500 yen for 500 tickets: given", s(), 500, null);
await stripeCase("100 yen for 500 tickets: none", s({ amount_total: 100 }), 0, "amount_differs");
await stripeCase("another currency: none", s({ currency: "usd" }), 0, "not_yen");
await stripeCase("sales are closed: none", s(), 0, "sales_closed", { TICKET_SALES: undefined });

console.log(fail ? `FAIL ${fail} of ${checks}` : `PASS ${checks}/${checks} (billing_amount: a pack is given only for its own price in yen, while sales are open)`);
process.exit(fail ? 1 : 0);
