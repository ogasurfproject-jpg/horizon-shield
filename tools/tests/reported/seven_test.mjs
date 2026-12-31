// seven_test.mjs
// Written by Valentyn Rukhaylo (altru.dev).
//
// Tests for the seven problems reported privately in hs-* workers (fixed in pull request 326).
// Written against horizon-shield at commit 3ce268de (28 December 2026), by reading that code.
//
//   node seven_test.mjs /path/to/horizon-shield          all seven
//   node seven_test.mjs /path/to/horizon-shield 4 5      only numbers 4 and 5
//
// ok   = the code does the safe thing
// FAIL = the problem is there, or a file that the test needs is gone
//
// Copyright Valentyn Rukhaylo. This file is not under the licence of this repository: the author keeps the copyright and lets this
// project use it here and change it as needed (30 December 2026). What this project changed, at the author's advice: a missing
// file was SKIP and still a success, and here it is a failure, so that nobody can move a file and leave a check that tests nothing.
// Numbers 4 and 5 are about workers/hs-estimate, which left this repository in December 2026. They run where it lives now, on
// every change there, with their numbers given. Here they are listed as elsewhere as long as the note about the move is there,
// and run again if the code comes back.
// On 31 December 2026 the notices in numbers 2 and 6 were given what a real one carries: the number of the payment, and for the
// monthly plan its item, mode, currency and amount. The workers now compare these, and open nothing for a notice without them.
//
// Nothing leaves the computer: fetch is replaced before any worker is loaded, and storage lives in memory.
// No real keys, orders or addresses are used.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repo = path.resolve(process.argv[2] || ".");
const only = process.argv.slice(3).map(Number);
const ELSEWHERE = { 4: "workers/hs-estimate/DEPLOY_MOVED.md", 5: "workers/hs-estimate/DEPLOY_MOVED.md" };   // the note that says so
if (!fs.existsSync(path.join(repo, "workers"))) { console.error("No workers folder in " + repo); process.exit(2); }

const SECRET = "test-only-not-a-real-key";
let calls = [];                       // every outside call a worker tries to make
let answer = () => null;              // what the pretend outside world replies
globalThis.fetch = async (u, init) => {
  const url = String(u && u.url ? u.url : u);
  calls.push({ url, body: init && init.body });
  return answer(url) || Response.json({ ok: true });
};
// The workers log a lot. Keep the report readable.
const say = console.log.bind(console);
console.log = console.error = console.warn = () => {};

let failed = 0, passed = 0, elsewhere = 0;
const check = (what, good, saw) => {
  good ? passed++ : failed++;
  say(`  ${good ? "ok  " : "FAIL"} ${what}${good || saw === undefined ? "" : "\n         saw: " + JSON.stringify(saw)}`);
};
const memory = (start = {}, failOn = () => false) => {
  const m = new Map(Object.entries(start));
  return { m,
    get: async (k, o) => { const v = m.has(k) ? m.get(k) : null; return v && (o === "json" || (o && o.type === "json")) ? JSON.parse(v) : v; },
    put: async (k, v) => { if (failOn(k)) throw new Error("simulated storage failure"); m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
};
// Runs a worker the way Cloudflare does, and waits for its background work.
const ask = async (worker, url, init, env) => {
  const jobs = [];
  calls = [];
  const r = await worker.fetch(new Request(url, init), env, { waitUntil: (p) => jobs.push(p), passThroughOnException() {} });
  await Promise.allSettled(jobs);
  return r;
};
const load = async (file) => (await import(pathToFileURL(path.join(repo, file)).href)).default;
const post = (body, headers = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const stripeSigned = (event) => {
  const raw = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
  return post(raw, { "Stripe-Signature": `t=${t},v1=${crypto.createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}` });
};
const paypalYes = (u) => u.includes("/oauth2/token") ? Response.json({ access_token: "t" })
  : u.includes("verify-webhook-signature") ? Response.json({ verification_status: "SUCCESS" }) : null;
const paypalHeaders = { "paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.paypal.com/cert", "paypal-transmission-id": "1", "paypal-transmission-sig": "x", "paypal-transmission-time": "2026-12-28T00:00:00Z" };
// A crash (500) is not a refusal. 503 is what a worker answers when its secret is not set.
const refused = (s) => (s >= 400 && s < 500) || s === 503;

const tests = {
  1: ["The diagnosis form cannot be sent from a browser", ["shindan.html", "workers/hs-kira-line/src/worker.js"], async () => {
    const page = fs.readFileSync(path.join(repo, "shindan.html"), "utf8");
    const at = page.search(/fetch\([^)]*\/diagnosis/);
    const type = ((page.slice(at, at + 1200).match(/['"]Content-Type['"]\s*:\s*['"]([^'"]+)/i) || [])[1] || "").toLowerCase();
    // A browser asks first (OPTIONS) unless the type is one of these three.
    const asksFirst = !/^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)/.test(type);
    const W = await load("workers/hs-kira-line/src/worker.js");
    const env = { LINE_CHANNEL_TOKEN: "t", LINE_USER_ID: "U", SEEN_STORE: memory() };
    const r = await ask(W, "https://kira.test.invalid/diagnosis", { method: "OPTIONS", headers: { Origin: "https://shield.test.invalid", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } }, env);
    const allowed = r.ok && !!r.headers.get("access-control-allow-origin") && /content-type|\*/i.test(r.headers.get("access-control-allow-headers") || "");
    check(`the browser is allowed to send the form (the page sends ${type || "no type"})`, !asksFirst || allowed, { answer_to_OPTIONS: r.status });
  }],

  2: ["Tickets are credited without checking the sale or the money", ["workers/hs-gateway/src/index.js"], async () => {
    const W = await load("workers/hs-gateway/src/index.js");
    answer = paypalYes;
    const credited = async (kind, { value, currency, open }) => {
      let n = 0;
      const env = { TICKET_SALES: open ? "open" : undefined,
        TICKETS_DO: { idFromName: (x) => x, get: () => ({ fetch: async (u, i) => { if (String(u).endsWith("/grant")) n += JSON.parse(i.body).tickets; return Response.json({ ok: true, balance: n }); } }) } };
      let init;
      if (kind === "PayPal") {
        Object.assign(env, { PAYPAL_CLIENT_ID: "x", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "x" });
        init = post({ id: "WH-1", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP-1", status: "COMPLETED", custom_id: "shop:500", amount: { currency_code: currency, value: String(value) } } }, paypalHeaders);
      } else {
        env.STRIPE_WEBHOOK_SECRET = SECRET;
        init = stripeSigned({ id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", client_reference_id: "shop", metadata: { tickets: "500" }, currency: currency.toLowerCase(), amount_total: value } } });
      }
      await ask(W, "https://gateway.test.invalid/billing/webhook", init, env);
      return n;
    };
    for (const kind of ["PayPal", "Stripe"]) {
      let n = await credited(kind, { value: 42500, currency: "JPY", open: true });
      check(`${kind}: the right price, sales open: 500 tickets`, n === 500, { tickets: n });
      n = await credited(kind, { value: 100, currency: "JPY", open: true });
      check(`${kind}: 100 yen paid for the 42,500 yen pack: none`, n === 0, { tickets: n });
      n = await credited(kind, { value: 42500, currency: "KRW", open: true });
      check(`${kind}: the right number in another currency: none`, n === 0, { tickets: n });
      n = await credited(kind, { value: 42500, currency: "JPY", open: false });
      check(`${kind}: sales closed: none`, n === 0, { tickets: n });
    }
  }],

  3: ["The PayPay address accepts an order number as proof of payment", ["workers/hs-pdf-gen/src/worker.js"], async () => {
    const W = await load("workers/hs-pdf-gen/src/worker.js");
    const order = { status: "pending", email: "a@example.invalid", kojiType: "test-paint", teijiKingaku: 1000000, region: "all" };
    const prices = JSON.stringify({ categories: [{ id: "test-paint", work: "外壁塗装", min: 800000, avg: 1000000, max: 1200000, danger: 1500000 }] });
    const ORDERS = memory({ "order:unpaid-1": JSON.stringify(order) });
    let started = false;
    const env = { ORDERS, PDFS_BUCKET: { put: async () => {}, get: async (k) => k === "souba-db.json" ? { text: async () => prices } : null }, LINE_CHANNEL_TOKEN: "t", LINE_USER_ID: "U" };
    // Any use of the browser that makes the PDF means the unpaid order was accepted.
    env.MYBROWSER = { fetch: async () => { started = true; throw new Error("PDF maker reached"); } };
    const r = await ask(W, "https://pdf.test.invalid/webhook/paypay", post({ merchantPaymentId: "unpaid-1" }), env);
    const text = await r.text();
    check("an unsigned notice for an unpaid order is refused before a PDF is made", refused(r.status) && !started, { status: r.status, pdf_maker_started: started, answer: text.slice(0, 60) });
  }],

  4: ["An estimate can be had without a key", ["workers/hs-estimate/index.js"], async () => {
    const W = await load("workers/hs-estimate/index.js");
    const env = { HS_ESTIMATE_KV: memory() };
    const room = { room: { width: 4, depth: 4, height: 2.4 } };
    let r = await ask(W, "https://estimate.test.invalid/estimate", post(room), env);
    check("/estimate refuses without a key", r.status === 401, { status: r.status });
    r = await ask(W, "https://estimate.test.invalid/estimate-test", post(room), env);
    const b = await r.json().catch(() => ({}));
    check("/estimate-test gives no estimate without a key", refused(r.status) && !b.estimate, { status: r.status, total_with_tax: b.estimate && b.estimate.total_with_tax });
  }],

  5: ["A repeated notice makes a second key, and stopping the contract leaves one working", ["workers/hs-estimate/index.js"], async () => {
    const W = await load("workers/hs-estimate/index.js");
    answer = paypalYes;
    const setup = () => ({ HS_ESTIMATE_KV: memory(), PAYPAL_CLIENT_ID: "x", PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: "x" });
    const notice = (env, type) => ask(W, "https://estimate.test.invalid/webhook/paypal", post({ id: "WH-" + type, event_type: "BILLING.SUBSCRIPTION." + type, resource: { id: "I-1", subscriber: { name: { given_name: "Test", surname: "Shop" } } } }, paypalHeaders), env);
    const working = async (env) => {
      let n = 0;
      for (const k of [...env.HS_ESTIMATE_KV.m.keys()].filter((k) => k.startsWith("key:")))
        if ((await ask(W, "https://estimate.test.invalid/verify", { headers: { "X-API-Key": k.slice(4) } }, env)).status === 200) n++;
      return n;
    };
    let env = setup();
    await notice(env, "ACTIVATED");
    check("one notice makes one working key", (await working(env)) === 1);
    await notice(env, "ACTIVATED");
    let n = await working(env);
    check("the same notice again: still one working key", n === 1, { working_keys: n });
    await notice(env, "CANCELLED");
    n = await working(env);
    check("after cancelling: no working key", n === 0, { working_keys: n });
    env = setup();
    await notice(env, "ACTIVATED"); await notice(env, "SUSPENDED");
    n = await working(env);
    check("after suspending: no working key", n === 0, { working_keys: n });
  }],

  6: ["A payment is lost if saving fails once", ["workers/hs-billing/index.js"], async () => {
    const W = await load("workers/hs-billing/index.js");
    let broken = true;
    const env = { STRIPE_WEBHOOK_SECRET: SECRET, WEBMCP_FIRST_YEN: "16500", BILLING_KV: memory({}, (k) => broken && k.startsWith("ent:")) };
    const paid = () => stripeSigned({ id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object: { payment_status: "paid", client_reference_id: "shop-1", subscription: "sub_1", mode: "subscription", metadata: { item: "webmcp" }, currency: "jpy", amount_total: 16500 } } });
    const active = async () => (await (await ask(W, "https://billing.test.invalid/entitlement?store=shop-1", {}, env)).json()).active;
    let r = await ask(W, "https://billing.test.invalid/stripe/webhook", paid(), env);
    check("saving fails: Stripe is told, so that it sends the notice again", r.status >= 500, { status: r.status });
    broken = false;
    await ask(W, "https://billing.test.invalid/stripe/webhook", paid(), env);
    const a = await active();
    check("the notice comes again: the shop that paid is active", a === true, { active: a });
  }],

  7: ["Two addresses are open when their secret is missing", ["workers/hs-watchtower/src/worker.js", "workers/hs-outreach/src/outreach.js"], async () => {
    const T = await load("workers/hs-watchtower/src/worker.js");
    const st = { bind: () => st, run: async () => ({}), all: async () => ({ results: [] }), first: async () => null };
    const DB = { prepare: () => st, batch: async () => [] };
    let r = await ask(T, "https://watch.test.invalid/run-now", {}, { DB });
    check("/run-now without RUN_NOW_TOKEN set: refused, no probes run", refused(r.status) && calls.length === 0, { status: r.status, probes: calls.length });
    const O = await load("workers/hs-outreach/src/outreach.js");
    const env = { OUTREACH_DATA: memory() };
    r = await ask(O, "https://outreach.test.invalid/webhook/resend", post({ type: "email.bounced", data: { to: ["a@example.invalid"] } }), env);
    check("/webhook/resend without WEBHOOK_SECRET set: refused, nothing stored", refused(r.status) && env.OUTREACH_DATA.m.size === 0, { status: r.status, stored: env.OUTREACH_DATA.m.size });
  }],
};

for (const [n, [title, files, run]] of Object.entries(tests)) {
  if (only.length && !only.includes(Number(n))) continue;
  say(`\n${n}. ${title}`);
  const missing = files.filter((f) => !fs.existsSync(path.join(repo, f)));
  if (missing.length && !only.length && ELSEWHERE[n] && fs.existsSync(path.join(repo, ELSEWHERE[n]))) { elsewhere++; say(`  --   kept elsewhere, see ${ELSEWHERE[n]}`); continue; }
  if (missing.length) { check("the files it reads are there", false, missing); continue; }
  answer = () => null;
  const before = passed + failed;
  try { await run(); } catch (e) { check("the test ran to the end", false, String((e && e.stack) || e).slice(0, 400)); }
  if (passed + failed === before) check("something was checked", false);
}
if (passed + failed === 0) check("a number from 1 to 7 was given", false, process.argv.slice(3));
say(`\n${passed} ok, ${failed} FAIL, ${elsewhere} elsewhere`);
process.exit(failed ? 1 : 0);
