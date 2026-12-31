// money_terms_test.mjs (2026-12-31): what was paid for is what is opened, and one payment is counted once.
// Offline: the real workers (hs-billing, hs-gateway and its ticket ledger), storage in memory, PayPal and Stripe played by this file.
// No real key, store, order or amount leaves this file.
//
//   node tools/tests/money_terms_test.mjs                 the workers of this repository
//   node tools/tests/money_terms_test.mjs /path/to/repo   the workers of another copy (to see it red before the change)
//
// The nine cases asked for:
//   1 a cheaper other item       2 a one time payment        3 another currency
//   4 an amount 1 yen off        5 no metadata               6 the same payment under another notice number
//   7 the ledger is down: 500, and the notice sent again is credited once
//   8 a refund to another store  9 the same req_id with another price
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(process.argv[2] || path.join(here, "..", ".."));
for (const f of ["workers/hs-billing/index.js", "workers/hs-gateway/src/index.js", "workers/hs-gateway/src/ticket_do.js"]) {
  if (!fs.existsSync(path.join(repo, f))) { console.log("FAIL a file this test reads is not there: " + f); process.exit(1); }
}

const SECRET = "example-not-a-secret";
let paypalSays = "SUCCESS";
globalThis.fetch = async (u) => {
  u = String(u && u.url ? u.url : u);
  if (u.includes("/v1/oauth2/token")) return Response.json({ access_token: "t" });
  if (u.includes("/verify-webhook-signature")) return Response.json({ verification_status: paypalSays });
  throw new Error("this test makes no outside call: " + u);
};
const logged = [];
const realLog = console.log.bind(console);
console.error = console.warn = (...a) => { logged.push(a.map(String).join(" ")); };

let fail = 0, checks = 0;
const check = (label, cond, saw) => {
  checks++;
  realLog((cond ? "  ok   " : "  FAIL ") + label + (!cond && saw !== undefined ? "  saw: " + JSON.stringify(saw).slice(0, 300) : ""));
  if (!cond) fail++;
};
const section = async (title, fn) => {
  realLog("[" + title + "]");
  try { await fn(); } catch (e) { check(title + ": ran to the end", false, String((e && e.stack) || e).slice(0, 400)); }
};
const load = async (f) => (await import(pathToFileURL(path.join(repo, f)).href));
const Billing = (await load("workers/hs-billing/index.js")).default;
const Gateway = (await load("workers/hs-gateway/src/index.js")).default;
const { TicketLedgerDO } = await load("workers/hs-gateway/src/ticket_do.js");

// ---------- storage in memory ----------
function kvMemory(start = {}) {
  const m = new Map(Object.entries(start));
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
// The two tables of the ticket ledger, in memory. It reads the same SQL as the ledger writes, and nothing else.
function sqlMemory() {
  const bal = new Map(), seen = new Map();
  return { bal, seen, exec(q, ...a) {
    const s = q.replace(/\s+/g, " ").trim();
    const rows = (r) => ({ toArray: () => r });
    if (s.startsWith("CREATE TABLE")) return rows([]);
    if (s.startsWith("SELECT tickets FROM bal WHERE store = ?")) return rows(bal.has(a[0]) ? [{ tickets: bal.get(a[0]) }] : []);
    if (s.startsWith("INSERT INTO bal")) { bal.set(a[0], a[1]); return rows([]); }
    if (s.startsWith("SELECT store, delta, at FROM seen WHERE kind = ? AND ref = ?")) { const k = JSON.stringify([a[0], a[1]]); return rows(seen.has(k) ? [seen.get(k)] : []); }
    if (s.startsWith("INSERT OR IGNORE INTO seen")) { const k = JSON.stringify([a[0], a[1]]); if (!seen.has(k)) seen.set(k, { kind: a[0], ref: a[1], store: a[2], delta: a[3], at: a[4] }); return rows([]); }
    if (s.includes("SUM(tickets)")) { let t = 0; for (const v of bal.values()) t += Number(v); return rows([{ s: t }]); }
    throw new Error("unhandled SQL in this test: " + s);
  } };
}
function ledger() {
  const sql = sqlMemory();
  const d = new TicketLedgerDO({ storage: { sql } }, {});
  const door = { down: 0, calls: 0, fetch: async (u, init) => { door.calls++; if (door.down > 0) { door.down--; throw new Error("ticket ledger unreachable (simulated)"); } return d.fetch(new Request(u, init)); } };
  return { d, sql, door, balance: (store) => (sql.bal.has(store) ? Number(sql.bal.get(store)) : 0) };
}
const call = async (d, p, body) => (await d.fetch(new Request("https://ticket.do" + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }))).json();

// ---------- the two workers, as Cloudflare runs them ----------
async function run(worker, req, env) {
  const jobs = [];
  const r = await worker.fetch(req, env, { waitUntil: (p) => jobs.push(p), passThroughOnException() {} });
  await Promise.allSettled(jobs);
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = text; }
  return { status: r.status, body };
}
function stripeReq(url, evt) {
  const raw = JSON.stringify(evt), t = Math.floor(Date.now() / 1000);
  const sig = `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(t + "." + raw).digest("hex")}`;
  return new Request(url, { method: "POST", headers: { "Stripe-Signature": sig, "Content-Type": "application/json" }, body: raw });
}
const paypalHeaders = { "paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.paypal.test.invalid/cert", "paypal-transmission-id": "1", "paypal-transmission-sig": "x", "paypal-transmission-time": "2026-12-31T00:00:00Z" };

// ---------- hs-billing ----------
const STORE = "shop-a1";
const billingEnv = (extra) => Object.assign({ STRIPE_WEBHOOK_SECRET: SECRET, WEBMCP_FIRST_YEN: "16500", WEBMCP_MONTHLY_YEN: "16500", BILLING_KV: kvMemory() }, extra || {});
let evtN = 0;
const session = (more) => ({ id: "cs_test_x", payment_status: "paid", client_reference_id: STORE, mode: "subscription", subscription: "sub_a1", metadata: { item: "webmcp" }, currency: "jpy", amount_total: 16500, ...more });
const completed = (obj) => ({ id: "evt_b" + (++evtN), livemode: true, type: "checkout.session.completed", data: { object: obj } });
const hookB = (env, evt) => run(Billing, stripeReq("https://billing.test.invalid/stripe/webhook", evt), env);
const activeB = async (env, store = STORE) => (await run(Billing, new Request("https://billing.test.invalid/entitlement?store=" + store), env)).body.active === true;
const healthB = async (env) => (await run(Billing, new Request("https://billing.test.invalid/health"), env)).body;

async function refused(label, obj, why, extra) {
  const env = billingEnv(extra);
  const from = logged.length;
  const r = await hookB(env, completed(obj));
  const open = await activeB(env);
  const sub = [...env.BILLING_KV.m.keys()].some((k) => k.startsWith("sub:"));
  check(label + ": not opened, 200 with credited:false and why " + why,
    r.status === 200 && !open && !sub && r.body && r.body.received === true && r.body.credited === false && r.body.why === why, { r, open, sub });
  const said = logged.slice(from).join("\n");
  check(label + ": the log says the why and the notice number, not the store or the amount",
    said.includes(why) && !said.includes(STORE) && !said.includes(String(obj.amount_total)), said.slice(0, 200));
  return env;
}

await section("hs-billing: the WebMCP subscription itself opens the store", async () => {
  const env = billingEnv();
  const r = await hookB(env, completed(session()));
  check("16500 yen, jpy, mode subscription, metadata.item webmcp: opened", r.status === 200 && (await activeB(env)) && env.BILLING_KV.m.get("sub:sub_a1") === "c2:store:" + STORE, r);
  check("the answer is { received: true } as before", r.body && r.body.received === true && r.body.credited === undefined, r.body);
});

await section("case 1: a cheaper other item bought on the same Stripe account", async () => {
  await refused("another item (metadata.item other)", session({ metadata: { item: "pdf-report" }, amount_total: 500 }), "not_webmcp");
  await refused("a subscription to a cheaper plan, labelled webmcp", session({ amount_total: 980 }), "amount_not_in_table");
});
await section("case 2: a one time payment", async () => {
  await refused("mode payment, no subscription", session({ mode: "payment", subscription: null }), "not_subscription");
  await refused("mode subscription but no subscription id", session({ subscription: null }), "no_subscription_id");
});
await section("case 3: another currency", async () => {
  await refused("16500 in usd", session({ currency: "usd" }), "not_jpy");
  await refused("no currency", session({ currency: undefined }), "not_jpy");
});
await section("case 4: an amount 1 yen off", async () => {
  await refused("16499 yen", session({ amount_total: 16499 }), "amount_not_in_table");
  await refused("16501 yen", session({ amount_total: 16501 }), "amount_not_in_table");
  await refused("the amount as text", session({ amount_total: "16500" }), "amount_not_in_table");
  await refused("no amount", session({ amount_total: undefined }), "amount_not_in_table");
});
await section("case 5: no metadata", async () => {
  await refused("no metadata at all", session({ metadata: undefined }), "not_webmcp");
  await refused("metadata without item", session({ metadata: { store_id: "x" } }), "not_webmcp");
  await refused("no mode", session({ mode: undefined }), "not_subscription");
});
await section("hs-billing: the table of amounts is empty or cannot be read: closed", async () => {
  await refused("no table", session(), "table_unreadable", { WEBMCP_FIRST_YEN: undefined });
  await refused("an empty table", session(), "table_unreadable", { WEBMCP_FIRST_YEN: " " });
  await refused("a table with a word in it", session(), "table_unreadable", { WEBMCP_FIRST_YEN: "16500,abc" });
  const env = billingEnv({ WEBMCP_FIRST_YEN: "16500, 511500" });
  await hookB(env, completed(session({ amount_total: 511500 })));
  check("a table of two amounts: the second opens too", await activeB(env));
});
await section("hs-billing: /health counts the notices that were paid but not opened (numbers only)", async () => {
  const env = billingEnv();
  await hookB(env, completed(session({ currency: "usd" })));
  await hookB(env, completed(session({ currency: "usd" })));
  await hookB(env, completed(session({ mode: "payment", subscription: null })));
  const h = await healthB(env);
  const nc = h && h.not_credited;
  check("not_jpy 2, not_subscription 1", !!nc && nc.not_jpy === 2 && nc.not_subscription === 1, h);
  check("only names and numbers: no store, no amount", !!nc && Object.values(nc).every((v) => Number.isInteger(v)) && !JSON.stringify(h).includes(STORE) && !JSON.stringify(h).includes("16500"), h);
  const same = completed(session({ currency: "usd" }));
  await hookB(env, same); await hookB(env, same);
  check("the same notice sent twice is counted once", (await healthB(env)).not_credited.not_jpy === 3);
  const g = env.BILLING_KV.get; let down = true; env.BILLING_KV.get = async (k) => { if (down && k === "why") throw new Error("simulated read failure"); return g(k); };
  const r = await hookB(env, completed(session({ currency: "usd" }))), blind = await healthB(env); await hookB(env, { id: "evt_rr", livemode: true, type: "charge.refunded", data: { object: { id: "ch_9", amount_refunded: 16500 } } }); down = false;
  const after = await healthB(env);
  check("the counts cannot be read: they are not started again from zero, and the notice is handled as before", after.not_credited.not_jpy === 3 && after.not_credited.not_subscription === 1 && after.review === 0 && !(await activeB(env)), { r, after });
  check("the counts cannot be read: /health says null, not zero", blind.ok === true && blind.not_credited === null && blind.review === null, blind);
});
await section("hs-billing: customer.subscription.updated looks at the price", async () => {
  const price = (more) => ({ id: "price_x", currency: "jpy", unit_amount: 16500, recurring: { interval: "month", interval_count: 1 }, metadata: { item: "webmcp" }, product: "prod_x", ...more });
  const updated = (items, status = "active") => ({ id: "evt_u" + (++evtN), livemode: true, type: "customer.subscription.updated", data: { object: { id: "sub_a1", status, ...(items === undefined ? {} : { items: { data: items.map((p) => ({ price: p })) } }) } } });
  const start = () => billingEnv({ BILLING_KV: kvMemory({ ["ent:" + STORE]: "inactive", "sub:sub_a1": STORE }) });
  let env = start(); await hookB(env, updated([price()]));
  check("back to active with the WebMCP price: opened", await activeB(env));
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active");
  let r = await hookB(env, updated([price({ unit_amount: 980, metadata: { item: "other" } })]));
  check("changed to a cheaper other price: closed, why sub_price_mismatch", !(await activeB(env)) && r.body.why === "sub_price_mismatch", r);
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active");
  await hookB(env, updated([price({ unit_amount: 16499 })]));
  check("the monthly amount 1 yen off: closed", !(await activeB(env)));
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active");
  await hookB(env, updated([price({ currency: "usd" })]));
  check("another currency: closed", !(await activeB(env)));
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active"); await hookB(env, updated([price({ metadata: {}, product: "prod_live" })]));
  check("a store open before the change: the right amount, no metadata.item, product not in WEBMCP_PRODUCTS: stays open, counted as sub_item_unknown", (await activeB(env)) && (await healthB(env)).not_credited.sub_item_unknown === 1);
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active"); await hookB(env, updated([price({ metadata: { item: "other" } })]));
  check("metadata.item says another item at the same amount: closed", !(await activeB(env)));
  env = start(); env.WEBMCP_PRODUCTS = "prod_webmcp"; await hookB(env, updated([price({ metadata: {}, product: "prod_webmcp" })]));
  check("no metadata.item, product in WEBMCP_PRODUCTS: opened", await activeB(env));
  env = start(); await hookB(env, updated(undefined));
  check("no price on the notice: as before (opened again)", await activeB(env));
  env = start(); env.WEBMCP_MONTHLY_YEN = ""; env.BILLING_KV.m.set("ent:" + STORE, "active");
  r = await hookB(env, updated([price()]));
  check("the monthly table cannot be read: not opened again, not closed either", (await activeB(env)) && r.body.why === "sub_table_unreadable", r);
  env = start(); env.WEBMCP_MONTHLY_YEN = "";
  await hookB(env, updated([price()]));
  check("the monthly table cannot be read, store closed: not opened", !(await activeB(env)));
  env = start(); env.BILLING_KV.m.set("ent:" + STORE, "active");
  r = await hookB(env, updated([price()], "canceled"));
  check("canceled: closed as before", !(await activeB(env)) && !env.BILLING_KV.m.has("sub:sub_a1"), r);
});
await section("hs-billing: one store, many contracts (a contract ending does not close a store another contract pays for)", async () => {
  const subEvt = (id, type, status, created) => ({ id: "evt_s" + (++evtN), livemode: true, created, type, data: { object: { id, status } } });
  const now = Math.floor(Date.now() / 1000);
  let env = billingEnv();
  await hookB(env, { ...completed(session({ subscription: "sub_v" })), created: now });
  await hookB(env, { ...completed(session({ subscription: "sub_x" })), created: now + 1 });
  await hookB(env, subEvt("sub_x", "customer.subscription.deleted", "canceled", now + 2));
  check("someone writes the store's id, pays and cancels at once: the store that pays stays open", await activeB(env));
  await hookB(env, subEvt("sub_v", "customer.subscription.deleted", "canceled", now + 3));
  check("the store's own contract ends too: closed", !(await activeB(env)));
  env = billingEnv({ BILLING_KV: kvMemory({ ["ent:" + STORE]: "active", "sub:sub_old": STORE }) });
  await hookB(env, { ...completed(session({ subscription: "sub_x" })), created: now });
  await hookB(env, subEvt("sub_x", "customer.subscription.deleted", "canceled", now + 1));
  check("the same against a store opened before the change: stays open", await activeB(env));
  await hookB(env, subEvt("sub_old", "customer.subscription.deleted", "canceled", now + 2));
  check("then the store's own old contract ends: closed", !(await activeB(env)));
  env = billingEnv();
  await hookB(env, { ...completed(session({ subscription: "sub_a" })), created: now });
  await hookB(env, subEvt("sub_a", "customer.subscription.updated", "past_due", now + 1));
  await hookB(env, { ...completed(session({ subscription: "sub_b" })), created: now + 2 });
  await hookB(env, subEvt("sub_a", "customer.subscription.deleted", "canceled", now + 3));
  check("a store that paid again under a new contract: the old one ending does not close it", await activeB(env));
  env = billingEnv();
  await hookB(env, { ...completed(session()), created: now });
  await hookB(env, subEvt("sub_a1", "customer.subscription.updated", "past_due", now + 100));
  await hookB(env, subEvt("sub_a1", "customer.subscription.updated", "active", now + 10));
  check("an older active notice after a newer past_due: not opened again", !(await activeB(env)));
  for (const st of ["paused", "incomplete", "unpaid"]) {
    env = billingEnv(); await hookB(env, { ...completed(session()), created: now });
    await hookB(env, subEvt("sub_a1", "customer.subscription.updated", st, now + 1));
    check("status " + st + ": closed", !(await activeB(env)));
  }
  env = billingEnv();
  await hookB(env, { ...completed(session({ payment_status: "unpaid" })), created: now });
  check("paid later (konbini, bank): not open while unpaid", !(await activeB(env)));
  await hookB(env, { ...completed(session()), type: "checkout.session.async_payment_succeeded", created: now + 1 });
  check("paid later: opened by async_payment_succeeded", await activeB(env));
  env = billingEnv();
  await hookB(env, completed(session({ client_reference_id: "store:a1" })));
  check("a store id with a colon: refused, not turned into another store", !(await activeB(env, "storea1")) && !(await activeB(env, "store:a1")));
  await hookB(env, completed(session({ client_reference_id: "x".repeat(41) })));
  check("a store id of 41 characters: refused, not cut to 40", !(await activeB(env, "x".repeat(40))));
  env = billingEnv();
  await hookB(env, completed(session({ client_reference_id: "someone-else", metadata: { item: "webmcp", store_id: STORE } })));
  check("metadata.store_id (written by us on the link) wins over client_reference_id", (await activeB(env)) && !(await activeB(env, "someone-else")));
  env = billingEnv();
  for (let i = 0; i < 3; i++) await hookB(env, completed({ mode: "payment", payment_status: "paid", client_reference_id: "teststore", currency: "jpy", amount_total: 42500, metadata: { tickets: "500" } }));
  const h = await healthB(env);
  check("sales that are not WebMCP are not counted on /health", Object.values(h.not_credited).every((v) => v === 0), h);
  let reads = 0; const g = env.BILLING_KV.get; env.BILLING_KV.get = async (k) => { reads++; return g(k); };
  await healthB(env);
  check("/health reads the store once", reads === 1, reads);
  env = billingEnv();
  await hookB(env, { id: "evt_r1", livemode: true, type: "charge.refunded", data: { object: { id: "ch_1", amount_refunded: 16500 } } });
  check("a refund is kept for a person to see (review:), and /health shows only how many (review 1)", env.BILLING_KV.m.get("review:ch_1") === "charge.refunded" && (await healthB(env)).review === 1 && Object.values((await healthB(env)).not_credited).every((v) => v === 0));
});
await section("hs-billing: the store reads a key per contract, so a stale read cannot erase a live one; an ended contract stays ended", async () => {
  const subEvt = (id, type, status, created) => ({ id: "evt_k" + (++evtN), livemode: true, created, type, data: { object: { id, status } } });
  const staleKv = (start) => { const kv = kvMemory(start); let stale = null; const g = kv.get; kv.get = async (k) => (stale && stale[0] === k ? stale[1] : g(k)); kv.setStale = (k, v) => { stale = k ? [k, v] : null; }; return kv; };
  let kv = staleKv({ ["ent:" + STORE]: "active", "sub:sub_v": STORE }); let env = billingEnv({ BILLING_KV: kv });
  await hookB(env, { ...completed(session({ subscription: "sub_x" })), created: 100 });
  kv.setStale("ent:" + STORE, "active"); await hookB(env, subEvt("sub_x", "customer.subscription.deleted", "canceled", 101)); kv.setStale(null);
  check("a stranger's contract ends while a read is stale: the store opened before the change stays open, ent:<store> untouched", (await activeB(env)) && kv.m.get("ent:" + STORE) === "active");
  env = billingEnv();
  let r = await hookB(env, subEvt("sub_y", "customer.subscription.deleted", "canceled", 201));
  r = await hookB(env, { ...completed(session({ subscription: "sub_y" })), created: 200 });
  check("the end comes first, the first notice late: not opened, why contract_over", !(await activeB(env)) && r.body.why === "contract_over", r);
  kv = staleKv(); env = billingEnv({ BILLING_KV: kv });
  await hookB(env, { ...completed(session({ subscription: "sub_a" })), created: 300 });
  await hookB(env, { ...completed(session({ subscription: "sub_b" })), created: 310 });
  kv.setStale("ent:" + STORE + ":sub_b", null); await hookB(env, subEvt("sub_a", "customer.subscription.updated", "past_due", 320)); kv.setStale(null);
  check("two contracts, A stops while the read of B is stale: B is still there, the store stays open", await activeB(env));
  env = billingEnv();
  await hookB(env, { ...completed(session({ subscription: "sub_z" })), created: 400 });
  r = await hookB(env, { ...completed(session({ subscription: "sub_z", client_reference_id: "shop-b2" })), created: 401 });
  check("the same contract sent again for another store: not opened there, why contract_other_store", !(await activeB(env, "shop-b2")) && r.body.why === "contract_other_store", r);
  kv = staleKv(); env = billingEnv({ BILLING_KV: kv });
  await hookB(env, { ...completed(session({ subscription: "sub_q" })), created: 500 });
  kv.setStale("sub:sub_q", null); await hookB(env, subEvt("sub_q", "customer.subscription.deleted", "canceled", 501)); kv.setStale(null);
  check("cancelled right after the first notice while sub: reads stale: closed (over: is seen)", !(await activeB(env)));
  kv = staleKv(); env = billingEnv({ BILLING_KV: kv });
  await hookB(env, subEvt("sub_w", "customer.subscription.deleted", "canceled", 601));
  kv.setStale("sub:sub_w", null); await hookB(env, { ...completed(session({ subscription: "sub_w" })), created: 600 }); kv.setStale(null);
  check("the end first, the first notice sent again while the tombstone reads stale: not opened (over: is not overwritten)", !(await activeB(env)));
  env = billingEnv(); let lists = 0; const l0 = env.BILLING_KV.list; env.BILLING_KV.list = async (o) => { lists++; return l0(o); };
  for (let i = 0; i < 20; i++) await activeB(env, "nobody" + i);
  check("/entitlement for stores with no contract does not use list", lists === 0, lists);
  env = billingEnv({ BILLING_KV: kvMemory({ ["ent:" + STORE]: "active" }) }); await hookB(env, completed(session({ subscription: "sub_l" })));
  env.BILLING_KV.list = async () => { throw new Error("list limit (simulated)"); };
  const rr = await run(Billing, new Request("https://billing.test.invalid/entitlement?store=" + STORE), env);
  check("list fails: a store open before the change still answers 200 active from the old ent:<store> (list is not needed)", rr.status === 200 && rr.body.active === true, rr);
  env = billingEnv(); await hookB(env, completed(session({ subscription: "sub_m" })));
  env.BILLING_KV.list = async () => { throw new Error("list limit (simulated)"); };
  const r3 = await run(Billing, new Request("https://billing.test.invalid/entitlement?store=" + STORE), env);
  check("list fails for a store open only by contracts: 503, not a thrown 500 and not a false answer", r3.status === 503 && r3.body.active === false && r3.body.error === "entitlement_read_failed", r3);
});
await section("hs-billing: a store already open stays open", async () => {
  const env = billingEnv({ BILLING_KV: kvMemory({ "ent:shop-old": "active" }) });
  await hookB(env, completed(session({ client_reference_id: "shop-old", mode: "payment", subscription: null })));
  check("a refused notice for a store that is open does not close it", await activeB(env, "shop-old"));
});
await section("tools/tests/reported/seven_test.mjs test 6, as its shape would be with the fields added (that file is not run here)", async () => {
  // The same steps as test 6: saving ent: fails once, then the notice comes again.
  const seven = async (object, extraEnv) => {
    let broken = true;
    const kv = kvMemory(); const put = kv.put; kv.put = async (k, v) => { if (broken && k.startsWith("ent:")) throw new Error("simulated storage failure"); return put(k, v); };
    const env = Object.assign({ STRIPE_WEBHOOK_SECRET: SECRET, BILLING_KV: kv }, extraEnv || {});
    const paid = () => stripeReq("https://billing.test.invalid/stripe/webhook", { id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object } });
    const r1 = await run(Billing, paid(), env); broken = false; await run(Billing, paid(), env);
    return { first: r1.status, active: await activeB(env, "shop-1") };
  };
  const today = { payment_status: "paid", client_reference_id: "shop-1", subscription: "sub_1" };
  const s0 = await seven(today);
  realLog("  info today's shape (line 175 env, line 176 paid): first " + s0.first + ", active " + s0.active + (s0.active ? "" : " (test 6 would be FAIL)"));
  const s1 = await seven({ ...today, mode: "subscription", metadata: { item: "webmcp" }, currency: "jpy", amount_total: 16500 }, { WEBMCP_FIRST_YEN: "16500" });
  check("with mode, metadata.item, currency, amount_total in paid and WEBMCP_FIRST_YEN in env: 500 first, then active", s1.first >= 500 && s1.active === true, s1);
});

// ---------- hs-gateway ----------
const gatewayEnv = (L, extra) => Object.assign({ TICKET_SALES: "open", TICKETS_DO: { idFromName: (n) => n, get: () => L.door } }, extra || {});
const ppEnv = (L) => gatewayEnv(L, { PAYPAL_CLIENT_ID: "example", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "example" });
const stEnv = (L) => gatewayEnv(L, { STRIPE_WEBHOOK_SECRET: SECRET });
const capture = (whId, capId, custom = "teststore:500", value = "42500") => new Request("https://gateway.test.invalid/billing/webhook", { method: "POST", headers: paypalHeaders, body: JSON.stringify({ id: whId, event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: capId, status: "COMPLETED", custom_id: custom, amount: { currency_code: "JPY", value } } }) });
const stripeT = (evtId, csId) => stripeReq("https://gateway.test.invalid/billing/webhook", { id: evtId, livemode: true, type: "checkout.session.completed", data: { object: { id: csId, payment_status: "paid", client_reference_id: "teststore", metadata: { tickets: "500" }, currency: "jpy", amount_total: 42500 } } });

await section("case 6: the same payment under another notice number", async () => {
  let L = ledger();
  await run(Gateway, capture("WH-1", "CAP1"), ppEnv(L));
  await run(Gateway, capture("WH-2", "CAP1"), ppEnv(L));
  check("PayPal: one capture, two notices (WH-1, WH-2): 500 tickets, not 1000", L.balance("teststore") === 500, { balance: L.balance("teststore") });
  await run(Gateway, capture("WH-3", "CAP2"), ppEnv(L));
  check("PayPal: another capture: 500 more", L.balance("teststore") === 1000, { balance: L.balance("teststore") });
  L = ledger();
  await run(Gateway, stripeT("evt_1", "cs_1"), stEnv(L));
  await run(Gateway, stripeT("evt_2", "cs_1"), stEnv(L));
  check("Stripe: one session, two notices: 500 tickets, not 1000", L.balance("teststore") === 500, { balance: L.balance("teststore") });
  L = ledger();
  const r = await run(Gateway, capture("WH-9", undefined), ppEnv(L));
  check("PayPal: a capture without its own id: none, why no_payment_id", L.balance("teststore") === 0 && r.status === 200 && r.body.why === "no_payment_id", r);
  L = ledger();
  await call(L.d, "/grant", { store: "a", tickets: 30, evt_id: "e1", pay_kind: "paypal_capture", pay_id: "X1" });
  await call(L.d, "/grant", { store: "a", tickets: 30, evt_id: "e2", pay_kind: "stripe_session", pay_id: "X1" });
  check("ledger: the payment number is kept apart by kind (the same id at PayPal and at Stripe are two payments)", L.balance("a") === 60, { balance: L.balance("a") });
  const odd = await call(L.d, "/grant", { store: "a", tickets: 30, evt_id: "e3", pay_kind: "other", pay_id: "X2" });
  check("ledger: a kind of payment it does not know: refused", odd.ok === false && L.balance("a") === 60, odd);
});
await section("case 7: the ticket ledger is down: 500, then the notice sent again is credited once", async () => {
  for (const [name, env, req] of [["PayPal", ppEnv, () => capture("WH-7", "CAP7")], ["Stripe", stEnv, () => stripeT("evt_7", "cs_7")]]) {
    const L = ledger(); L.door.down = 1;
    const r1 = await run(Gateway, req(), env(L));
    check(name + ": the ledger cannot be reached: 500 (the notice will come again)", r1.status === 500, { r1 });
    const r2 = await run(Gateway, req(), env(L));
    check(name + ": sent again: 200 and 500 tickets", r2.status === 200 && L.balance("teststore") === 500, { r2, balance: L.balance("teststore") });
    const r3 = await run(Gateway, req(), env(L));
    check(name + ": sent a third time: 200 and still 500", r3.status === 200 && L.balance("teststore") === 500, { r3, balance: L.balance("teststore") });
  }
  const L = ledger(); const sick = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: false, reason: "do_error" }), { status: 500 }) }) };
  const r = await run(Gateway, capture("WH-8", "CAP8"), Object.assign(ppEnv(L), { TICKETS_DO: sick }));
  check("the ledger answers ok:false: 500", r.status === 500, r);
});
await section("case 8: a refund to another store", async () => {
  const L = ledger();
  await call(L.d, "/grant", { store: "a", tickets: 10, evt_id: "ga" });
  await call(L.d, "/grant", { store: "b", tickets: 10, evt_id: "gb" });
  await call(L.d, "/spend", { store: "a", price: 5, req_id: "r1" });
  const r = await call(L.d, "/refund", { store: "b", req_id: "r1" });
  check("spent from a, refunded to b: refused, b unchanged", r.ok === false && L.balance("b") === 10 && L.balance("a") === 5, { r, a: L.balance("a"), b: L.balance("b") });
  const back = await call(L.d, "/refund", { store: "a", req_id: "r1" });
  check("refunded to a: given back", back.ok === true && L.balance("a") === 10, back);
});
await section("case 9: the same req_id with another price or store", async () => {
  const L = ledger();
  await call(L.d, "/grant", { store: "a", tickets: 100, evt_id: "ga" });
  await call(L.d, "/grant", { store: "b", tickets: 100, evt_id: "gb" });
  const first = await call(L.d, "/spend", { store: "a", price: 1, req_id: "q1" });
  const again = await call(L.d, "/spend", { store: "a", price: 1, req_id: "q1" });
  check("the same req_id, store and price: the first answer again, not spent twice", first.ok && again.ok && again.dedup === true && L.balance("a") === 99, { first, again });
  const dear = await call(L.d, "/spend", { store: "a", price: 50, req_id: "q1" });
  check("the same req_id at another price: refused", dear.ok === false && L.balance("a") === 99, dear);
  const other = await call(L.d, "/spend", { store: "b", price: 1, req_id: "q1" });
  check("the same req_id for another store: refused (b is not told it paid)", other.ok === false && L.balance("b") === 100, other);
});
await section("hs-gateway: names, missing fields, paid later, input the ledger refuses", async () => {
  const stObj = (evtId, csId, more, type = "checkout.session.completed") => stripeReq("https://gateway.test.invalid/billing/webhook", { id: evtId, livemode: true, type, data: { object: { id: csId, payment_status: "paid", client_reference_id: "teststore", metadata: { tickets: "500" }, currency: "jpy", amount_total: 42500, ...more } } });
  let L = ledger(); let r = await run(Gateway, stObj("evt_n1", "cs_n1", { client_reference_id: "test:store" }), stEnv(L));
  check("Stripe: a store name with a colon: none, why no_store (not given to teststore)", L.balance("teststore") === 0 && r.body.why === "no_store", r);
  L = ledger(); r = await run(Gateway, stObj("evt_n2", "cs_n2", { client_reference_id: "teststore " }), stEnv(L));
  check("Stripe: a store name with a space: none", L.balance("teststore") === 0 && r.body.why === "no_store", r);
  L = ledger(); r = await run(Gateway, new Request("https://gateway.test.invalid/billing/webhook", { method: "POST", headers: paypalHeaders, body: JSON.stringify({ id: "WH-s", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAPs", custom_id: "teststore:500", amount: { currency_code: "JPY", value: "42500" } } }) }), ppEnv(L));
  check("PayPal: a capture without status: none, why not_completed", L.balance("teststore") === 0 && r.body.why === "not_completed", r);
  L = ledger(); r = await run(Gateway, capture("", "CAPe"), ppEnv(L));
  check("PayPal: a notice without its own number: none, why no_event_id", L.balance("teststore") === 0 && r.body.why === "no_event_id", r);
  L = ledger();
  await run(Gateway, stObj("evt_a1", "cs_a1", { payment_status: "unpaid" }), stEnv(L));
  r = await run(Gateway, stObj("evt_a2", "cs_a1", {}, "checkout.session.async_payment_succeeded"), stEnv(L));
  check("Stripe: paid later (async_payment_succeeded): 500 tickets once", L.balance("teststore") === 500 && r.status === 200, { r, balance: L.balance("teststore") });
  L = ledger(); const st = [];
  for (let i = 0; i < 3; i++) { const x = await run(Gateway, stObj("evt_r" + i, "cs_r", { client_reference_id: "teststore", metadata: { tickets: "500" } }), Object.assign(stEnv(L), { TICKETS_DO: { idFromName: (n) => n, get: () => ({ fetch: async () => Response.json({ ok: false, reason: "bad_input" }, { status: 400 }) }) } })); st.push(x.status + ":" + (x.body && x.body.why)); }
  check("the ledger refuses the input: 200 and why ledger_refused, not 500 for three days", st.every((x) => x === "200:ledger_refused"), st);
  L = ledger(); const g1 = await call(L.d, "/grant", { store: "a", tickets: 30, evt_id: "" }); await call(L.d, "/grant", { store: "a", tickets: 30, evt_id: "" });
  check("ledger: a grant without a number is refused", g1.ok === false && L.balance("a") === 0, g1);
});
await section("tools/tests/reported/seven_test.mjs test 2, as its shape would be with the payment ids added (that file is not run here)", async () => {
  for (const kind of ["PayPal", "Stripe"]) {
    let n = 0;
    const env = { TICKET_SALES: "open", TICKETS_DO: { idFromName: (x) => x, get: () => ({ fetch: async (u, i) => { if (String(u).endsWith("/grant")) n += JSON.parse(i.body).tickets; return Response.json({ ok: true, balance: n }); } }) } };
    let req;
    if (kind === "PayPal") { Object.assign(env, { PAYPAL_CLIENT_ID: "x", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "x" }); req = new Request("https://gateway.test.invalid/billing/webhook", { method: "POST", headers: paypalHeaders, body: JSON.stringify({ id: "WH-1", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP-1", status: "COMPLETED", custom_id: "shop:500", amount: { currency_code: "JPY", value: "42500" } } }) }); }
    else { env.STRIPE_WEBHOOK_SECRET = SECRET; req = stripeReq("https://gateway.test.invalid/billing/webhook", { id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", client_reference_id: "shop", metadata: { tickets: "500" }, currency: "jpy", amount_total: 42500 } } }); }
    await run(Gateway, req, env);
    check(kind + ": the right price with the payment id: 500 tickets", n === 500, { tickets: n });
  }
});

realLog(fail ? `FAIL ${fail} of ${checks} (money_terms)` : `PASS ${checks}/${checks} (money_terms: what is opened is what was paid for, one payment is counted once, and a ledger that cannot be written answers 500)`);
process.exit(fail ? 1 : 0);
