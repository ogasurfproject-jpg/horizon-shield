// money_back.test.mjs (2026-12-31): the money of a pack goes back (refund, dispute, reversal), and the tickets go with it.
// Offline: the real worker and the real ticket ledger class over a real SQLite (node:sqlite); PayPal and Stripe are played by this file.
// Run: node test/money_back.test.mjs
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import W from "../src/index.js";
import { TicketLedgerDO } from "../src/ticket_do.js";

let fail = 0, checks = 0;
const ok = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  FAIL ") + label + (!cond && detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 400) : "")); if (!cond) fail++; };
const log = []; console.error = (...a) => log.push(a.join(" "));
let signed = "SUCCESS", hooks = null;
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("/v1/oauth2/token")) return Response.json({ access_token: "t" });
  if (u.includes("/verify-webhook-signature")) return Response.json({ verification_status: signed });
  if (/\/v1\/notifications\/webhooks\/example$/.test(u)) return hooks ? Response.json({ id: "example", event_types: hooks.map((name) => ({ name, status: "ENABLED" })) }) : new Response("{}", { status: 404 });
  throw new Error("not expected: " + u);
};
const SECRET = "example-not-a-secret", S = "teststore";
function world(extra = {}, { tx = false, boom = () => false } = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec(q, ...a) { if (boom(q, a)) throw new Error("SQLITE_FULL (simulated)"); const st = db.prepare(q); if (/^\s*SELECT/i.test(q)) { const rows = st.all(...a); return { toArray: () => rows }; } st.run(...a); return { toArray: () => [] }; } };
  // tx: the storage has transactionSync, as the real one does; without it the class still has to end right
  const storage = tx ? { sql, transactionSync: (f) => { db.exec("BEGIN"); try { const r = f(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } } } : { sql };
  const DO = new TicketLedgerDO({ storage }, {}), w = { down: false, db };
  const stub = { fetch: async (u, init) => { if (w.down) throw new Error("DO unavailable (simulated)"); return DO.fetch(new Request(String(u), init)); } };
  w.call = (p, b) => DO.fetch(new Request("https://ticket.do" + p, { method: "POST", body: JSON.stringify(b) })).then((r) => r.json());
  w.env = { TICKET_SALES: "open", PAYPAL_CLIENT_ID: "example", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "example", GATEWAY_STORE_SALT: "test-salt", ADMIN_KEY: "adm-example", TICKETS_DO: { idFromName: (n) => n, get: () => stub }, ...extra };
  w.bal = async (s = S) => (await w.call("/balance", { store: s })).balance;
  w.short = () => db.prepare("SELECT COALESCE(SUM(delta),0) AS s FROM seen WHERE kind LIKE 'short_%'").get().s;
  return w;
}
async function post(w, evt, headers = {}) {
  const r = await W.fetch(new Request("https://gateway.test.invalid/billing/webhook", { method: "POST", headers, body: typeof evt === "string" ? evt : JSON.stringify(evt) }), w.env, { waitUntil() {} });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const admin = async (w) => (await (await W.fetch(new Request("https://gateway.test.invalid/admin/prepaid", { headers: { "X-Admin-Key": "adm-example" } }), w.env, { waitUntil() {} })).json());
let seq = 0;
const PAY = "3C679366HH908993F";
const paid = (custom = S + ":500", value = "42500", id = PAY) => ({ id: "WH-" + ++seq, event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id, status: "COMPLETED", custom_id: custom, amount: { currency_code: "JPY", value } } });
const refund = (value, id = "1JU08902781691411", more = {}) => ({ id: "WH-" + ++seq, event_type: "PAYMENT.CAPTURE.REFUNDED", resource: { id, status: "COMPLETED", amount: { currency_code: "JPY", value }, links: [{ rel: "self", href: "https://api-m.paypal.com/v2/payments/refunds/" + id }, { rel: "up", href: "https://api-m.paypal.com/v2/payments/captures/" + PAY }], ...more } });
const spend = (w, n, s = S) => w.call("/spend", { store: s, price: n, req_id: "r" + ++seq });

console.log("[PayPal]");
{ const w = world(); await post(w, paid()); const r = await post(w, refund("42500.00"));
  ok("a full refund takes the 500 tickets back", r.status === 200 && r.body.taken === true && await w.bal() === 0, { r, b: await w.bal() });
  await post(w, paid(S + ":100", "9500", "9X")); await post(w, refund("42500.00")); const again = refund("42500.00"); await post(w, again);
  ok("the same refund told again, under any notice number, does not touch tickets bought later", await w.bal() === 100, await w.bal()); }
{ const w = world(); await post(w, paid()); await post(w, refund("8500", "R1")); const b1 = await w.bal(); await post(w, refund("1", "R2")); const b2 = await w.bal(); await post(w, refund("33999", "R3"));
  ok("refunds in parts: a fifth of the money, a fifth of the tickets; one yen, one ticket; all of it, all of them", b1 === 400 && b2 === 399 && await w.bal() === 0, { b1, b2, b: await w.bal() }); }
{ const w = world(); await post(w, paid()); await spend(w, 450); await post(w, refund("42500"));
  ok("tickets already used: the rest is taken, the balance does not go below zero, and what is missing is written down", await w.bal() === 0 && w.short() === 450 && log.some((l) => /450 tickets were already used/.test(l)), { b: await w.bal(), s: w.short() }); }
{ const w = world(); await post(w, refund("42500")); const b0 = await w.bal(); await post(w, paid());
  ok("the refund is told before the payment: the tickets are not left", b0 === 0 && await w.bal() === 0, await w.bal()); }
{ const w = world(); await post(w, paid()); const rev = { id: "WH-R", event_type: "PAYMENT.CAPTURE.REVERSED", resource: { id: PAY, status: "REVERSED", amount: { currency_code: "JPY", value: "-42500" } } }; await post(w, rev); await post(w, rev); await post(w, refund("42500"));
  ok("a reversal that names the payment itself, told twice and followed by a refund: 500 tickets once", await w.bal() === 0 && w.short() === 0, { b: await w.bal(), s: w.short() }); }
{ const w = world(); await post(w, paid()); await post(w, paid("other:100", "9500", "OTHERPAY")); await post(w, refund("42500"));
  ok("another store and another payment are not touched", await w.bal("other") === 100 && await w.bal() === 0); }
{ const w = world(); await post(w, paid());
  const odd = [["no amount", refund(undefined)], ["dollars", refund("42500", "R9", { amount: { currency_code: "USD", value: "42500" } })], ["zero", refund("0")], ["a fraction", refund("1.5")], ["no link to the payment", refund("42500", "R8", { links: [] })], ["a link that is not a capture", refund("42500", "R7", { links: [{ rel: "up", href: "https://api-m.paypal.com/v2/checkout/orders/" + PAY }] })], ["no resource", { id: "WH-X", event_type: "PAYMENT.CAPTURE.REFUNDED" }]];
  for (const [name, e] of odd) { const r = await post(w, e); ok("a refund notice with " + name + ": 200, a reason, nothing moved", r.status === 200 && r.body.taken === false && !!r.body.why && await w.bal() === 500, r); } }
{ const w = world(); await post(w, paid()); w.down = true; const r = await post(w, refund("42500")); w.down = false; const r2 = await post(w, refund("42500"));
  ok("the ledger is down: 500, so that PayPal tells it again, and then it is done", r.status === 500 && r2.status === 200 && await w.bal() === 0, { r, r2 }); }
{ const w = world(); await post(w, paid()); signed = "FAILURE"; const r = await post(w, refund("42500")); signed = "SUCCESS"; ok("a refund PayPal did not sign: 400, nothing moved", r.status === 400 && await w.bal() === 500, r); }
{ const w = world(); await post(w, paid()); delete w.env.TICKET_SALES; await post(w, refund("42500")); ok("sales are closed again: a refund is still followed", await w.bal() === 0); }
{ // a card company takes the money back, and the seller wins
  const day = (n) => new Date(Date.UTC(2027, 0, n)).toISOString();   // the day something happened, whenever it is told here
  const reversed = (id = "8MC585209K746392H", value = "-42500", on = 2) => ({ id: "WH-" + ++seq, create_time: day(on), event_type: "PAYMENT.CAPTURE.REVERSED", resource: { id, status: "COMPLETED", amount: { currency_code: "JPY", value }, links: [{ rel: "up", href: "https://api-m.paypal.com/v2/payments/captures/" + PAY }] } });
  const resolved = (code = "RESOLVED_SELLER_FAVOUR", more = {}, on = 9, from = 2) => ({ id: "WH-" + ++seq, create_time: day(on), event_type: "CUSTOMER.DISPUTE.RESOLVED", resource: { dispute_id: "PP-D-1", dispute_channel: "EXTERNAL", create_time: day(from), status: "RESOLVED", dispute_outcome: { outcome_code: code }, disputed_transactions: [{ seller_transaction_id: PAY }], dispute_amount: { currency_code: "JPY", value: "42500" }, ...more } });
  { const w = world(); await post(w, paid()); await post(w, reversed()); const b1 = await w.bal(), a1 = await admin(w); await post(w, resolved()); await post(w, resolved()); const a2 = await admin(w);
    ok("a reversal takes the 500, and the seller winning brings them back, once", b1 === 0 && await w.bal() === 500, { b1, b: await w.bal() });
    ok("the open reversal can be seen by the operator until it is won", a1.money_back.reversed_open === 1 && a2.money_back.reversed_open === 0, [a1.money_back, a2.money_back]); }
  { const w = world(); await post(w, paid()); await post(w, resolved()); await post(w, reversed()); ok("the end is told before the reversal: the tickets stay", await w.bal() === 500, await w.bal()); }
  { const w = world(); await post(w, paid()); await post(w, resolved("CANCELED_BY_BUYER", { dispute_channel: "INTERNAL" }, 3)); await post(w, reversed("REV9", "-42500", 5)); const a = await admin(w); ok("a dispute with no reversal is dropped, and then the card company takes the money: the tickets go, and the open reversal is counted", await w.bal() === 0 && a.money_back.reversed_open === 1, { b: await w.bal(), a: a.money_back }); }
  { const two = [["the first is won, the second comes later", [() => reversed("REV1", "-42500", 2), () => resolved("RESOLVED_SELLER_FAVOUR", {}, 4), () => reversed("REV2", "-42500", 6)], 0], ["the second is won too", [() => reversed("REV1", "-42500", 2), () => resolved("RESOLVED_SELLER_FAVOUR", {}, 4), () => reversed("REV2", "-42500", 6), () => resolved("RESOLVED_SELLER_FAVOUR", { dispute_id: "PP-D-2" }, 8, 6)], 500], ["both under the number of the payment, only the first is won", [() => reversed(PAY, "-42500", 2), () => resolved("RESOLVED_SELLER_FAVOUR", {}, 4), () => reversed(PAY, "-42500", 6)], 0], ["the first is an old loss, the second is won", [() => reversed("REV1", "-42500", 2), () => reversed("REV2", "-42500", 6), () => resolved("RESOLVED_SELLER_FAVOUR", { dispute_id: "PP-D-2" }, 8, 6)], 0], ["the first is an old loss, and a card dispute that took nothing is won", [() => reversed("REV1", "-42500", 2), () => resolved("RESOLVED_SELLER_FAVOUR", { dispute_id: "PP-D-2" }, 8, 6)], 0], ["the buyer drops the dispute with PayPal because the card company has already taken the money", [() => reversed("REV1", "-42500", 2), () => resolved("CANCELED_BY_BUYER", { dispute_channel: "INTERNAL" }, 3, 1)], 0], ["the same, and then the card company sides with us", [() => reversed("REV1", "-42500", 2), () => resolved("CANCELED_BY_BUYER", { dispute_channel: "INTERNAL" }, 3, 1), () => resolved("RESOLVED_SELLER_FAVOUR", { dispute_id: "PP-D-2" }, 8, 2)], 500]];
    const perms = (x) => x.length < 2 ? [x] : x.flatMap((y, i) => perms([...x.slice(0, i), ...x.slice(i + 1)]).map((p) => [y, ...p]));
    for (const [name, list, left] of two) { const ends = new Set(); for (const p of perms(list)) { const w = world(); await post(w, paid()); for (const f of p) await post(w, f()); ends.add(await w.bal() + "/" + (await admin(w)).money_back.reversed_open); } ok("two reversals of one payment, " + name + ": in whatever order they are told", ends.size === 1 && ends.has(left + "/" + (left ? 0 : 1)), [...ends]); } }
  for (const [name, spoil] of [["which dispute it was (no channel)", (e) => { delete e.resource.dispute_channel; }], ["when the dispute was opened", (e) => { delete e.resource.create_time; }], ["when it ended", (e) => { delete e.create_time; }], ["a time that can be: it ended before it began", (e) => { e.resource.create_time = day(20); }]]) { const w = world(), e = resolved(); spoil(e); await post(w, paid()); await post(w, reversed()); const r = await post(w, e), a = await admin(w); ok("won, but the notice does not say " + name + ": the tickets stay taken, and the operator still sees the open reversal", r.status === 200 && r.body.taken === false && /^won_/.test(r.body.why) && await w.bal() === 0 && a.money_back.reversed_open === 1, { r, a: a.money_back }); }
  { const w = world(), e = reversed("REV1"); delete e.create_time; await post(w, paid()); await post(w, e); await post(w, e); ok("a reversal that carries no time still takes the tickets, once", await w.bal() === 0 && w.short() === 0, await w.bal()); }
  { // two disputes that overlap, each over half of the money, both won
    const half = (id, on) => () => reversed(id, "-21250", on), end = (d, from, on) => () => resolved("RESOLVED_SELLER_FAVOUR", { dispute_id: d, dispute_amount: { currency_code: "JPY", value: "21250" } }, on, from);
    const list = [half("REV1", 2), half("REV2", 4), end("PP-D-1", 2, 7), end("PP-D-2", 4, 8)], perms = (x) => x.length < 2 ? [x] : x.flatMap((y, i) => perms([...x.slice(0, i), ...x.slice(i + 1)]).map((p) => [y, ...p]));
    const ends = new Set(); for (const p of perms(list)) { const w = world(); await post(w, paid()); for (const f of p) await post(w, f()); ends.add(await w.bal() + "/" + (await admin(w)).money_back.reversed_open); }
    ok("two disputes that overlap, both won, in all 24 orders: every ticket is back", ends.size === 1 && ends.has("500/0"), [...ends]); }
  { // a win the ledger cannot place, closed by a person
    const settle = async (w, pay = PAY, key = "adm-example") => { const r = await W.fetch(new Request("https://gateway.test.invalid/admin/settle?payment=" + pay, { headers: { "X-Admin-Key": key } }), w.env, { waitUntil() {} }); return { status: r.status, body: await r.json() }; };
    const w = world(); await post(w, paid()); await spend(w, 450); await post(w, reversed()); const s0 = w.short(); const no = await settle(w, PAY, "x"), b0 = await w.bal(); const r = await settle(w), b1 = await w.bal(), a1 = await admin(w), r2 = await settle(w), b2 = await w.bal();
    ok("a person closes the reversal of one payment: exactly what was taken comes back, once, and the count goes to 0", s0 === 450 && no.status === 403 && b0 === 0 && r.body.ok === true && b1 === 50 && w.short() === 0 && a1.money_back.reversed_open === 0 && r2.body.nothing_open === true && b2 === 50, { s0, no, b0, r, b1, a1: a1.money_back, r2, b2 });
    await post(w, resolved()); await post(w, reversed()); ok("the end of the dispute and the reversal told again after that change nothing", await w.bal() === 50, await w.bal());
    await post(w, reversed("LATER", "-42500", 1)); ok("another reversal that was not known when it was closed is not closed with it, whatever day it carries", await w.bal() === 0 && (await admin(w)).money_back.reversed_open === 1, await w.bal());
    const u = await settle(w, "NOSUCHPAY"), b = await settle(w, "a%2Fb"); ok("a payment the ledger does not know, or not a payment at all: nothing", u.body.ok === false && b.status === 400, { u, b }); }
  { const w = world(); await post(w, paid()); await post(w, reversed()); await post(w, reversed(PAY)); await post(w, resolved()); ok("one reversal told under two numbers, then won: all 500 are back", await w.bal() === 500, await w.bal()); }
  { const w = world(); await post(w, paid()); await post(w, reversed()); await post(w, resolved("RESOLVED_BUYER_FAVOUR")); await post(w, resolved("ACCEPTED")); await post(w, resolved(undefined, { dispute_outcome: undefined })); ok("lost, accepted or without an outcome: they stay taken", await w.bal() === 0, await w.bal()); }
  { const w = world(); await post(w, paid()); await post(w, reversed()); await post(w, refund("42500")); await post(w, resolved("CANCELED_BY_BUYER")); ok("reversed, refunded by hand, and the buyer drops the dispute: the refund stands", await w.bal() === 0, await w.bal()); }
  { const w = world(); await post(w, paid()); await post(w, paid("other:100", "9500", "OTHERPAY")); await post(w, reversed()); const r = await post(w, resolved("RESOLVED_SELLER_FAVOUR", { disputed_transactions: [{ seller_transaction_id: PAY, gross_amount: { currency_code: "JPY", value: "42500" } }, { seller_transaction_id: "OTHERPAY", gross_amount: { currency_code: "JPY", value: "9500" } }], dispute_amount: { currency_code: "JPY", value: "52000" } }));
    ok("one dispute over two payments: each by its own amount", r.status === 200 && await w.bal() === 500 && await w.bal("other") === 100, { r, b: await w.bal() }); }
  { const w = world(); await post(w, paid()); await post(w, reversed()); w.down = true; const r = await post(w, resolved()); w.down = false; const r2 = await post(w, resolved()); ok("the ledger is down at the end of the dispute: 500, and then it is done", r.status === 500 && r2.status === 200 && await w.bal() === 500, { r, r2 }); }
  { const w = world(); await post(w, paid()); for (const m of [{ disputed_transactions: [] }, { disputed_transactions: undefined }, { dispute_id: undefined }, { dispute_amount: undefined }, { disputed_transactions: [{ seller_transaction_id: "a/b" }] }]) { const r = await post(w, resolved("RESOLVED_SELLER_FAVOUR", m)); if (r.status !== 200 || !r.body.why) ok("an unclear end of a dispute " + JSON.stringify(m), false, r); } ok("unclear ends of a dispute: 200, a reason, nothing moved", await w.bal() === 500); }
}
{ const w = world(); await post(w, paid()); const r = await post(w, refund("42500", "RF", { status: "FAILED" })); ok("a refund PayPal says was not made: nothing", r.status === 200 && await w.bal() === 500, r); }
{ // tickets that were in use while the money went back
  const w = world(); await post(w, paid()); const s1 = await w.call("/spend", { store: S, price: 10, req_id: "inflight" }); await post(w, refund("42500")); const b1 = await w.bal(), s = w.short(); const g = await w.call("/refund", { store: S, req_id: "inflight" });
  ok("a report that was being made fails after the full refund: its 10 tickets do not come back, and nothing is missing any more", s1.ok && b1 === 0 && s === 10 && g.ok && g.refunded === 0 && await w.bal() === 0 && w.short() === 0, { b1, s, g }); }
{ const w = world(); await post(w, paid()); await w.call("/spend", { store: S, price: 10, req_id: "of the first" }); await post(w, paid(S + ":100", "9500", "SECONDPAY")); await spend(w, 590); const e = refund("9500", "R2ND"); e.resource.links = [{ rel: "up", href: "https://api-m.paypal.com/v2/payments/captures/SECONDPAY" }]; await post(w, e); const s = w.short(); await w.call("/refund", { store: S, req_id: "of the first" });
  ok("a report made before the second pack was bought fails after the second pack was refunded: its 10 tickets come back, they are not taken for the second pack", s === 100 && await w.bal() === 10 && w.short() === 100, { s, b: await w.bal(), s2: w.short() }); }
{ const w = world(); await post(w, paid()); await spend(w, 450); await post(w, refund("42500")); await post(w, paid(S + ":100", "9500", "LATERPAY")); await w.call("/spend", { store: S, price: 30, req_id: "later" }); await w.call("/refund", { store: S, req_id: "later" });
  ok("tickets bought later: what was missing before is not taken out of them, not by a report that failed", await w.bal() === 100 && w.short() === 450, { b: await w.bal(), s: w.short() }); }
{ const w = world(); await post(w, paid()); await spend(w, 500); await post(w, refund("8500", "R1")); await post(w, paid(S + ":100", "9500", "LATERPAY")); await post(w, refund("85", "R2"));
  ok("a second refund of the first pack takes its own ticket only, not the hundred that were missing before", await w.bal() === 99 && w.short() === 100, { b: await w.bal(), s: w.short() }); }
{ // a ledger that falls in the middle of a write
  for (const tx of [true, false]) for (const at of tx ? ["grant", "paypal_capture", "yen_", "money_"] : ["yen_", "money_"]) { let once = true; const w = world({}, { tx, boom: (q, a) => once && /INSERT OR IGNORE INTO seen/.test(q) && String(a[0]).startsWith(at) && !(once = false) }); const e = paid(); const r1 = await post(w, e), b1 = await w.bal(), r2 = await post(w, e), b2 = await w.bal(); await post(w, refund("42500"));
    ok(`the write of ${at}… fails once (${tx ? "with" : "without"} transactions): 500, told again, 500 tickets once, and a refund finds them`, r1.status === 500 && (!tx || b1 === 0) && r2.status === 200 && b2 === 500 && await w.bal() === 0, { r1: r1.status, b1, r2: r2.status, b2, b: await w.bal() }); }
  { let once = true; const w = world({}, { tx: true, boom: (q, a) => once && /INSERT OR IGNORE INTO seen/.test(q) && String(a[0]).startsWith("took_") && !(once = false) }); await post(w, paid()); const e = refund("42500"); const r1 = await post(w, e), b1 = await w.bal(), r2 = await post(w, e); ok("the refund falls in the middle: nothing is left half done, and told again it is done", r1.status === 500 && b1 === 500 && r2.status === 200 && await w.bal() === 0, { r1, b1, r2 }); } }
{ const w = world(); await w.call("/grant", { store: S, tickets: 500, evt_id: "WH-OLD", pay_kind: "paypal_capture", pay_id: PAY }); await post(w, refund("42500", "RX")); const b1 = await w.bal(), a1 = await admin(w); await post(w, paid()); const a2 = await admin(w);
  ok("a pack credited before the ledger kept the number of the money: a refund cannot find it and is counted; the payment told again gives the number, and the tickets go", b1 === 500 && a1.money_back.unmatched.paypal_capture === 1 && await w.bal() === 0 && a2.money_back.unmatched.paypal_capture === 0, { b1, a1: a1.money_back, a2: a2.money_back, b: await w.bal() }); }
{ const w = world(); await post(w, paid()); await spend(w, 450); await post(w, refund("42500")); const h = await (await W.fetch(new Request("https://gateway.test.invalid/health"), w.env, { waitUntil() {} })).json(); ok("what could not be taken back is a number on /health, with no store named", h.prepaid_monitor.money_back.short_tickets === 450 && !JSON.stringify(h.prepaid_monitor).includes(S), h.prepaid_monitor); }
{ const w = world(), a = (await admin(w)).stripe_notices, b = (await admin(world({ PAYPAL_WEBHOOK_ID: undefined, STRIPE_WEBHOOK_SECRET: "example-not-a-secret" }))).stripe_notices; ok("the operator is told whether this mouth takes Stripe at all, and which notices it would need", a.in_use === false && b.in_use === true && b.needed.includes("charge.dispute.closed"), { a, b }); }
{ const w = world(); const seen = []; for (const x of [["*"], ["PAYMENT.CAPTURE.COMPLETED"], ["PAYMENT.CAPTURE.COMPLETED", "PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED", "CUSTOMER.DISPUTE.RESOLVED", "BILLING.SUBSCRIPTION.ACTIVATED"], null]) { hooks = x; seen.push((await admin(w)).paypal_notices.missing); }
  ok("the operator can see which notices PayPal is not set to send here", JSON.stringify(seen) === JSON.stringify([[], ["PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED", "CUSTOMER.DISPUTE.RESOLVED"], [], null]), seen); }

console.log("[Stripe]");
const sw = () => world({ PAYPAL_WEBHOOK_ID: undefined, STRIPE_WEBHOOK_SECRET: SECRET });
const st = (w, type, object) => { const raw = JSON.stringify({ id: "evt_" + ++seq, livemode: true, type, data: { object } }), t = Math.floor(Date.now() / 1000); return post(w, raw, { "Stripe-Signature": `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(t + "." + raw).digest("hex")}` }); };
const session = (more) => ({ id: "cs_1", payment_intent: "pi_1", payment_status: "paid", client_reference_id: S, metadata: { tickets: "500" }, currency: "jpy", amount_total: 42500, ...more });
const charge = (back, more) => ({ id: "ch_1", payment_intent: "pi_1", amount: 42500, amount_refunded: back, currency: "jpy", ...more });
const dispute = (status, more) => ({ id: "dp_1", payment_intent: "pi_1", amount: 42500, currency: "jpy", status, ...more });
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.refunded", charge(8500)); const b1 = await w.bal(); await st(w, "charge.refunded", charge(42500)); const b2 = await w.bal(); await st(w, "charge.refunded", charge(8500));
  ok("refunds come as a running total: 8,500 then 42,500 is all of it, and a late smaller total changes nothing", b1 === 400 && b2 === 0 && await w.bal() === 0, { b1, b2 }); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.dispute.created", dispute("needs_response")); const b1 = await w.bal(); await st(w, "charge.dispute.funds_withdrawn", dispute("needs_response")); await st(w, "charge.dispute.funds_reinstated", dispute("won")); const b2 = await w.bal(); await st(w, "charge.dispute.closed", dispute("won"));
  ok("a dispute takes the tickets once; when it is won they come back once", b1 === 0 && b2 === 500 && await w.bal() === 500, { b1, b2, b3: await w.bal() }); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.dispute.closed", dispute("won")); await st(w, "charge.dispute.created", dispute("needs_response")); ok("the end of a dispute is told before its beginning: the tickets stay", await w.bal() === 500, await w.bal()); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.dispute.created", dispute("needs_response")); await st(w, "charge.dispute.closed", dispute("lost")); ok("a dispute that is lost: they stay taken", await w.bal() === 0); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.dispute.created", dispute("warning_needs_response")); await st(w, "charge.dispute.closed", dispute("warning_closed")); ok("an inquiry, where no money moved: nothing", await w.bal() === 500); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await spend(w, 200); await st(w, "charge.dispute.created", dispute("needs_response")); const b1 = await w.bal(), s1 = w.short(); await st(w, "charge.dispute.closed", dispute("won"));
  ok("200 were used, the dispute takes 300, and only those 300 come back", b1 === 0 && s1 === 200 && await w.bal() === 300 && w.short() === 0, { b1, s1, b: await w.bal(), s: w.short() }); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.dispute.created", dispute("needs_response")); await st(w, "charge.refunded", charge(42500)); await st(w, "charge.dispute.closed", dispute("won")); ok("disputed and refunded, and the dispute is won: the money is still with the buyer, so the tickets stay taken", await w.bal() === 0, await w.bal()); }
{ const w = sw(); await st(w, "charge.refunded", charge(42500, { payment_intent: "pi_elsewhere" })); await st(w, "checkout.session.completed", session()); ok("a refund of something else sold on the same account: nothing", await w.bal() === 500); }
{ const w = sw(); await st(w, "checkout.session.completed", session()); for (const c of [charge(42500, { payment_intent: null }), charge(42500, { currency: "usd" }), charge(undefined), charge(0)]) { const r = await st(w, "charge.refunded", c); if (r.status !== 200 || !r.body.why) ok("an unclear refund", false, r); } ok("refunds with no payment number, another currency or no amount: nothing moved", await w.bal() === 500); }

{ // one refund at a time, and the running total
  const re = (status, id = "re_1", amount = 42500) => ({ id, object: "refund", payment_intent: "pi_1", charge: "ch_1", amount, currency: "jpy", status });
  { const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "refund.created", re("pending")); await st(w, "charge.refunded", charge(42500)); await st(w, "refund.updated", re("succeeded")); ok("the same refund told one by one and as a total: once", await w.bal() === 0 && w.short() === 0, { b: await w.bal(), s: w.short() }); }
  for (const [name, order] of [["after", [["charge.refunded", charge(42500)], ["refund.failed", re("failed")]]], ["before", [["refund.failed", re("failed")], ["charge.refunded", charge(42500)]]]]) { const w = sw(); await st(w, "checkout.session.completed", session()); for (const [t, o] of order) await st(w, t, o); await st(w, "charge.refund.updated", re("failed")); ok(`a refund that fails (told ${name} the total): the tickets are back, once`, await w.bal() === 500, await w.bal()); }
  for (const [name, total] of [["the total still holds the failed one", 17000], ["the total has let it go", 8500]]) { const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "charge.refunded", charge(8500)); await st(w, "refund.created", re("pending", "re_1", 8500)); await st(w, "refund.failed", re("failed", "re_1", 8500)); const b1 = await w.bal(); await st(w, "refund.created", re("succeeded", "re_2", 8500)); await st(w, "charge.refunded", charge(total)); ok(`a refund fails and another is made (${name}): a fifth is taken`, b1 === 500 && await w.bal() === 400, { b1, b: await w.bal() }); }
  { const w = sw(); await st(w, "checkout.session.completed", session()); await st(w, "refund.created", re("requires_action")); ok("a refund that waits for the buyer: nothing yet", await w.bal() === 500); }
}

console.log("[the ledger by itself]");
{ const w = world(); const base = { store: S, tickets: 30, evt_id: "g1", money_kind: "paypal_capture", money_id: "P1", yen: 3000 };
  for (const bad of [{ money_kind: "other" }, { money_id: "a/1" }, { money_id: "" }, { yen: 0 }, { yen: 1.5 }, { yen: "x" }]) { const r = await w.call("/grant", { ...base, ...bad }); if (r.ok) ok("grant with " + JSON.stringify(bad) + " is refused", false, r); }
  const b = { money_kind: "paypal_capture", money_id: "P1", back_id: "B1", yen: 3000, dir: "out", what: "back" };
  for (const bad of [{ money_kind: "stripe_session" }, { money_id: "P1/1" }, { back_id: "B/1" }, { back_id: "" }, { yen: -1 }, { yen: 0 }, { dir: "up" }, { dir: undefined }, { what: "other" }, { what: undefined }, { what: "constructor" }, { what: "__proto__" }, { what: "reversal", dir: "in" }, { what: "won", dir: "out" }, { what: "won", dir: "in" }, { what: "won", dir: "in", at: 5 }, { what: "won", dir: "in", at: 5, from: 6 }, { what: "won", dir: "in", at: "5", from: 5 }, { what: "total", dir: "in" }]) { const r = await w.call("/back", { ...b, ...bad }); if (r.ok) ok("back with " + JSON.stringify(bad) + " is refused", false, r); }
  ok("odd inputs are refused, and nothing was written", await w.bal() === 0 && w.db.prepare("SELECT COUNT(*) AS n FROM seen").get().n === 0); }
{ // any order of the same notices ends in the same place
  const notices = [["/grant", { store: S, tickets: 500, evt_id: "g", pay_kind: "stripe_session", pay_id: "cs", money_kind: "stripe_intent", money_id: "pi", yen: 42500 }], ["/back", { money_kind: "stripe_intent", money_id: "pi", what: "total", yen: 8500, dir: "out" }], ["/back", { money_kind: "stripe_intent", money_id: "pi", what: "total", yen: 17000, dir: "out" }], ["/back", { money_kind: "stripe_intent", money_id: "pi", back_id: "dp", what: "back", yen: 25500, dir: "out" }], ["/back", { money_kind: "stripe_intent", money_id: "pi", back_id: "dp", what: "back", yen: 25500, dir: "in" }]];
  const perms = (a) => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
  const ends = new Set(); let n = 0;
  for (const p of perms(notices)) { const w = world(); for (const [q, b] of [...p, ...p]) await w.call(q, b); ends.add(await w.bal() + "/" + w.short()); n++; }
  ok(`${n} orders of five notices, each told twice, end the same: 300 tickets left, none missing`, n === 120 && ends.size === 1 && ends.has("300/0"), [...ends]); }
{ // every kind of notice, in 400 orders drawn at random (the draw is fixed)
  const P = { money_kind: "paypal_capture", money_id: "P" }, all = [["/grant", { store: S, tickets: 500, evt_id: "g", pay_kind: "paypal_capture", pay_id: "P", ...P, yen: 42500 }], ["/back", { ...P, what: "back", back_id: "r1", yen: 8500, dir: "out" }], ["/back", { ...P, what: "reversal", back_id: "v1", yen: 42500, at: 1000, dir: "out" }], ["/back", { ...P, what: "won", back_id: "d1", yen: 42500, from: 1000, at: 2000, dir: "in" }], ["/back", { ...P, what: "refund", back_id: "s1", yen: 4250, dir: "out" }], ["/back", { ...P, what: "refund", back_id: "s2", yen: 4250, dir: "out" }], ["/back", { ...P, what: "refund", back_id: "s2", yen: 4250, dir: "in" }], ["/back", { ...P, what: "total", yen: 8500, dir: "out" }]];
  let x = 7; const rnd = (n) => (x = (x * 1103515245 + 12345) % 2147483648) % n, ends = new Set();
  for (let k = 0; k < 400; k++) { const p = [...all, ...all]; for (let i = p.length - 1; i > 0; i--) { const j = rnd(i + 1); [p[i], p[j]] = [p[j], p[i]]; } const w = world(); for (const [q, b] of p) await w.call(q, b); ends.add(await w.bal() + "/" + w.short()); }
  ok("400 orders of eight kinds of notices, each told twice, end the same: a refund of 8,500 and one of 4,250 hold, 350 tickets left", ends.size === 1 && ends.has("350/0"), [...ends]); }

console.log(fail ? `FAIL ${fail} of ${checks}` : `PASS ${checks}/${checks} (money_back: when the money of a pack goes back, its tickets go back, once)`);
process.exit(fail ? 1 : 0);
