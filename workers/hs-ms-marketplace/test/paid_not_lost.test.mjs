// test/paid_not_lost.test.mjs (2026-12-31): Microsoft has accepted the Activate, so billing starts, and the write here fails;
// and a notice that arrives after the subscription has ended. Offline: Microsoft is a fake, storage is in memory.
// Run: node test/paid_not_lost.test.mjs
import { generateKeyPairSync, createSign, randomUUID } from "node:crypto";
import worker from "../src/worker.js";
let bad = 0, n = 0;
const chk = (name, ok, info) => { n++; if (!ok) bad++; console.log((ok ? "PASS  " : "FAIL  ") + name + (ok || info === undefined ? "" : "  " + JSON.stringify(info).slice(0, 400))); };
const TENANT = "11111111-2222-3333-4444-555555555555", API_APP = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", LOGIN_APP = "99999999-8888-7777-6666-555555555555";
const BUYER_TID = "12345678-1234-1234-1234-123456789012", RESOURCE = "20e940b3-4c77-4b0b-9a53-9e16a1b010a7", PLAN = "endpoint-verification", SUB = randomUUID();
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const JWK = { ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig" };
const b64u = (b) => Buffer.from(b).toString("base64url"), now = () => Math.floor(Date.now() / 1000);
const jwt = (c) => { const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" })), p = b64u(JSON.stringify(c)); return h + "." + p + "." + b64u(createSign("RSA-SHA256").update(h + "." + p).sign(privateKey)); };
const ops = new Map(); let msStatus = "PendingFulfillmentStart", activated = 0, getSub = null;
async function ms(url) {
  const u = String(url), J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  if (u.endsWith("/oauth2/v2.0/token")) return J({ access_token: "PUBLISHER", expires_in: 3599 });
  if (u.includes("/discovery/v2.0/keys")) return J({ keys: [JWK] });
  if (u.includes("/subscriptions/resolve?")) return J({ id: SUB, subscriptionName: "Example", offerId: "horizon-shield-verification", planId: PLAN, quantity: null, subscription: { id: SUB, saasSubscriptionStatus: msStatus, purchaser: { emailId: "b@example.invalid" }, beneficiary: { emailId: "o@example.invalid" }, isTest: true } });
  if (u.includes(`/subscriptions/${SUB}/activate?`)) { activated++; msStatus = "Subscribed"; return new Response("", { status: 200 }); }
  if (getSub && new RegExp(`/subscriptions/${SUB}\\?`).test(u)) return J(getSub);
  const m = /\/operations\/([0-9a-f-]{36})\?/.exec(u); if (m) return J(ops.get(m[1]) || {}, ops.has(m[1]) ? 200 : 404);
  return J({}, 404);
}
function world(fail = () => false) {
  const m = new Map(), w = { m, fail };
  w.env = { MS_TENANT_ID: TENANT, MS_API_APP_ID: API_APP, MS_LOGIN_APP_ID: LOGIN_APP, MS_API_CLIENT_SECRET: "example-not-a-secret", ADMIN_TOKEN: "example-admin", PUT_RETRY_MS: "0",
    MS_SUBS: { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { if (w.fail(k)) throw new Error("KV put failed (simulated)"); m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } };
  return w;
}
const call = (w, p, init = {}) => worker.fetch(new Request("https://marketplace.example" + p, init), w.env, {}, ms);
const form = (o) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });
async function signIn(w) {
  const r0 = await call(w, "/landing?token=ab%2Bcd%2Fef"); const state = new URL(r0.headers.get("location")).searchParams.get("state"), st = JSON.parse(w.m.get("st:" + state));
  const idt = jwt({ aud: LOGIN_APP, tid: BUYER_TID, iss: `https://login.microsoftonline.com/${BUYER_TID}/v2.0`, nonce: st.nonce, exp: now() + 600, email: "b@example.invalid" });
  return await (await call(w, "/auth/callback", form({ state, id_token: idt }))).text();
}
const activate = async (w, text) => call(w, "/activate", form({ c: /name="c" value="([0-9a-f]{48})"/.exec(text)[1] }));
async function hook(w, action, { status = "Succeeded", planId = PLAN } = {}) {
  const id = randomUUID(); ops.set(id, { id, action, status, planId, quantity: null });
  const t = jwt({ iss: `https://sts.windows.net/${TENANT}/`, tid: TENANT, aud: API_APP, appid: RESOURCE, exp: now() + 600, nbf: now() - 10 });
  return (await call(w, "/webhook", { method: "POST", headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: JSON.stringify({ id, subscriptionId: SUB, action, status, planId }) })).status;
}
const rec = (w) => JSON.parse(w.m.get("sub:" + SUB) || "null");
const err = console.error; console.error = () => {};
const fresh = () => { msStatus = "PendingFulfillmentStart"; activated = 0; };

{ fresh(); const w = world(); const page = await signIn(w); const r = await activate(w, page), t = await r.text();
  chk("the ordinary way: recorded with its plan, ActivationRequested", r.status === 200 && /Activation received/.test(t) && rec(w).planId === PLAN && rec(w).status === "ActivationRequested", rec(w)); }
{ fresh(); let left = 1; const w = world((k) => k.startsWith("sub:") && left-- > 0); const page = await signIn(w); const r = await activate(w, page);
  chk("one failed write: the second try records it", r.status === 200 && rec(w).planId === PLAN && rec(w).status === "ActivationRequested" && rec(w).beneficiary.emailId === "o@example.invalid", rec(w)); }
{ fresh(); const w = world((k) => k.startsWith("sub:")); const page = await signIn(w); const r = await activate(w, page), t = await r.text();
  chk("every write fails after Microsoft accepted: the buyer is not told that it failed", activated === 1 && r.status === 200 && /Activation received/.test(t) && !rec(w), { s: r.status });
  w.fail = () => false; await hook(w, "Subscribe");
  chk("the Subscribe that follows brings the plan", rec(w).planId === PLAN && rec(w).status === "Subscribed", rec(w));
  const d = await (await call(w, "/admin/daily", { headers: { authorization: "Bearer example-admin" } })).json(); chk("and it is not in the list of unknown plans", !JSON.stringify(d.unknown_plan || []).includes(SUB), d);
  const seen = await signIn(w); chk("coming back to Configure fills in the buyer and keeps the events", /active/.test(seen) && rec(w).events.length === 1, rec(w)); }
{ fresh(); const w = world((k) => k.startsWith("sub:")); const page = await signIn(w); await activate(w, page); w.fail = () => false; const t = await signIn(w);
  chk("no webhook yet, and the buyer opens Configure again: the record is made from what Microsoft says", /Your subscription is active/.test(t) && rec(w).planId === PLAN && rec(w).status === "Subscribed" && rec(w).beneficiary.emailId === "o@example.invalid", rec(w)); }
{ const w = world(); await hook(w, "Subscribe", { planId: "no-such-plan" }); chk("a plan this worker does not know is not written as one", rec(w).planId === undefined, rec(w)); }
{ const w = world(); w.m.set("sub:" + SUB, JSON.stringify({ id: SUB, planId: PLAN, status: "Subscribed", events: [], endpoints: [{ endpoint: "https://a.example/mcp", added_at: "2026-12-01" }], keep: [] }));
  await hook(w, "Unsubscribe"); for (const a of ["Subscribe", "Suspend", "Reinstate", "Renew"]) await hook(w, a);
  const d = await (await call(w, "/admin/daily", { headers: { authorization: "Bearer example-admin" } })).json();
  chk("after Unsubscribe, a late Subscribe, Suspend, Reinstate or Renew is recorded and changes nothing", rec(w).status === "Unsubscribed" && rec(w).events.length === 5 && d.daily.length === 0, rec(w)); }
{ const w = world(); w.m.set("sub:" + SUB, JSON.stringify({ id: SUB, planId: PLAN, status: "Suspended", events: [], endpoints: [], keep: [] })); await hook(w, "Reinstate"); chk("a suspended subscription is still reinstated", rec(w).status === "Subscribed", rec(w)); }
// Two writers at the same moment, and reads that are up to a minute old. before(k): runs once, inside the first write of the record.
const between = (w, f, thenFail = false) => { const put = w.env.MS_SUBS.put; let once = true; w.env.MS_SUBS.put = async (k, v, o) => { if (once && k.startsWith("sub:")) { once = false; await f(); if (thenFail) throw new Error("KV put failed (simulated)"); } return put(k, v, o); }; };
const old = (w, times, prefix = "sub:") => { const get = w.env.MS_SUBS.get; w.env.MS_SUBS.get = async (k) => (k.startsWith(prefix) && times-- > 0 ? null : get(k)); };
const whole = (w, action = "Subscribe") => rec(w).status === "Subscribed" && rec(w).events.length === 1 && rec(w).events[0].action === action && rec(w).beneficiary && rec(w).beneficiary.emailId === "o@example.invalid" && rec(w).planId === PLAN;
{ fresh(); const w = world(); const page = await signIn(w); between(w, () => hook(w, "Subscribe")); await activate(w, page);
  chk("the Subscribe webhook writes between the read and the write of Activate: both are in the record", whole(w), rec(w)); }
{ fresh(); const w = world(); const page = await signIn(w); between(w, async () => { await hook(w, "Subscribe"); old(w, 1); }, true); await activate(w, page);
  chk("the same, the write fails, and the next read is old: both are in the record", whole(w), rec(w)); }
{ fresh(); const w = world(); const page = await signIn(w); await activate(w, page); old(w, 1); await hook(w, "Subscribe");
  chk("the webhook reads an old copy with nothing in it: the buyer and the plan stay", whole(w), rec(w)); }
{ const w = world(); w.m.set("sub:" + SUB, JSON.stringify({ id: SUB, planId: PLAN, status: "Subscribed", events: [], endpoints: [{ endpoint: "https://a.example/mcp", added_at: "2026-12-01" }], keep: [] })); const first = w.m.get("sub:" + SUB);
  await hook(w, "Suspend"); await new Promise((r) => setTimeout(r, 3)); const get = w.env.MS_SUBS.get; let k1 = 1; w.env.MS_SUBS.get = async (k) => (k.startsWith("sub:") && k1-- > 0 ? first : get(k)); await hook(w, "Unsubscribe");
  chk("two webhooks, the second reads a copy from before the first: both are recorded, the end stays, the endpoints stay", rec(w).status === "Unsubscribed" && rec(w).events.map((e) => e.action).join() === "Suspend,Unsubscribe" && rec(w).endpoints.length === 1, rec(w)); }
// A new key is missing from a KV list for up to a minute; a get finds it. The three writers of a subscription, each on its own key.
const lateList = (w) => { const list = w.env.MS_SUBS.list; w.env.MS_SUBS.list = async (o) => (o.prefix.startsWith("ev:") ? { keys: [], list_complete: true } : list(o)); };
const live = (w, more = {}) => w.m.set("sub:" + SUB, JSON.stringify({ id: SUB, planId: PLAN, status: "Subscribed", events: [], endpoints: [{ endpoint: "https://a.example/mcp", added_at: "2026-12-01" }], keep: [], ...more }));
const admin = { headers: { authorization: "Bearer example-admin" } }, daily = async (w) => (await (await call(w, "/admin/daily", admin)).json()).daily.map((d) => d.endpoint);
const ep = (w, method, endpoint) => call(w, `/admin/subscriptions/${SUB}/endpoints`, { method, headers: { ...admin.headers, "content-type": "application/json" }, body: JSON.stringify({ endpoint }) });
const asOf = (w, text) => { const get = w.env.MS_SUBS.get; let n = 1; w.env.MS_SUBS.get = async (k) => (k === "sub:" + SUB && n-- > 0 ? text : get(k)); };
{ fresh(); const w = world(); lateList(w); const page = await signIn(w); between(w, () => hook(w, "Subscribe")); await activate(w, page);
  chk("the Subscribe webhook writes in the middle of Activate, and the list does not show it yet: both are in the record", whole(w), rec(w)); }
{ const w = world(); lateList(w); live(w); const before = w.m.get("sub:" + SUB); await hook(w, "Unsubscribe"); w.m.delete("last:" + SUB); asOf(w, before); await hook(w, "Renew");
  chk("a late Renew that reads a copy from before the end, and nothing else shows the end yet: it stays ended", rec(w).status === "Unsubscribed" && (await daily(w)).length === 0, rec(w)); }
{ const w = world(); live(w); const before = w.m.get("sub:" + SUB); const r = await ep(w, "DELETE", "https://a.example/mcp"); asOf(w, before); await hook(w, "Renew");
  chk("an endpoint taken off by the operator does not come back with a webhook that read an old copy", r.status === 200 && (await daily(w)).length === 0 && rec(w).endpoints.length === 0, rec(w));
  await ep(w, "POST", "https://b.example/mcp"); chk("and one that is added is measured", (await daily(w)).join() === "https://b.example/mcp", rec(w)); }
{ const w = world(); live(w); const id = randomUUID(); let left = 1; w.fail = (k) => k.startsWith("sub:") && left-- > 0; const t = () => jwt({ iss: `https://sts.windows.net/${TENANT}/`, tid: TENANT, aud: API_APP, appid: RESOURCE, exp: now() + 600, nbf: now() - 10 });
  ops.set(id, { id, action: "Suspend", status: "Succeeded", planId: PLAN, quantity: null }); const send = async () => (await call(w, "/webhook", { method: "POST", headers: { authorization: "Bearer " + t(), "content-type": "application/json" }, body: JSON.stringify({ id, subscriptionId: SUB, action: "Suspend", status: "Succeeded", planId: PLAN }) })).status;
  const a = await send(), b = await send(); await send(); chk("the record could not be written: 503, and the notice sent again writes it, once", a === 503 && b === 200 && rec(w).status === "Suspended" && rec(w).events.length === 1, { a, b, r: rec(w) }); }
{ const w = world(); getSub = { id: SUB, planId: PLAN, saasSubscriptionStatus: "Subscribed" }; await hook(w, "Renew", { planId: null }); const a = rec(w).planId; getSub = { id: SUB, planId: "no-such-plan" }; const v = world(); await hook(v, "Renew", { planId: null }); getSub = null; const x = world(); await hook(x, "Renew", { planId: null });
  chk("a notice that names no plan: Microsoft is asked. A plan not known here, or no answer, is not written", a === PLAN && !rec(v).planId && !rec(x).planId && rec(x).events.length === 1, { a, v: rec(v), x: rec(x) }); }
{ const w = world(); w.env.MS_SUBS.get = async () => { throw new Error("KV get failed (simulated)"); }; const r = await call(w, "/activate", form({ c: "0".repeat(48) })); chk("a throw is answered as 500 by this worker", r.status === 500 && (await r.text()).includes("internal error")); }
console.error = err;
console.log(`\nhs-ms-marketplace, paid_not_lost: ${bad ? "FAIL " + bad + " of " + n : "ALL PASS (" + n + ")"}`);
process.exit(bad ? 1 : 0);
