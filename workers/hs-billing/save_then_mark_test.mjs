/* hs-billing (2026-12-28): 払った店が、書き込みの失敗のせいで止まったままにならないか。ネットワーク無し: 本物の worker を、KV を差し替えて動かす。
   前は、通知の「済み」の印を先に付け、書けなかった失敗も黙って捨て、200 を先に返していた。再送は「済み」として捨てられた。

   node workers/hs-billing/save_then_mark_test.mjs
*/
import crypto from "node:crypto";
import W from "./index.js";
let fail = 0, checks = 0;
const check = (label, cond, detail) => { checks++; console.log((cond ? "  ok   " : "  NG   ") + label + (!cond && detail !== undefined ? "  → " + JSON.stringify(detail).slice(0, 300) : "")); if (!cond) fail++; };
const SECRET = "example-not-a-secret";
function makeEnv(failPut) {
  const kv = new Map(), order = [];
  return { kv, order, STRIPE_WEBHOOK_SECRET: SECRET, WEBMCP_FIRST_YEN: "16500", BILLING_KV: {
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    put: async (k, v) => { if (failPut && failPut(k)) throw new Error("KV put failed (simulated)"); order.push(k); kv.set(k, v); },
    delete: async (k) => { kv.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } };
}
async function hook(env, evt, secret = SECRET) {
  const raw = JSON.stringify(evt), t = Math.floor(Date.now() / 1000), jobs = [];
  const sig = `t=${t},v1=${crypto.createHmac("sha256", secret).update(t + "." + raw).digest("hex")}`;
  const r = await W.fetch(new Request("https://billing.test.invalid/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": sig }, body: raw }), env, { waitUntil: (p) => jobs.push(p) });
  const early = jobs.length;
  await Promise.all(jobs);
  return { status: r.status, early };
}
const active = async (env, store) => (await (await W.fetch(new Request("https://billing.test.invalid/entitlement?store=" + store), env, { waitUntil() {} })).json()).active;
// 2026-12-31: 開くのは月額の WebMCP の申し込みだけになったので、見本にその欄(mode、metadata.item、currency、amount_total)を足した。
const paid = { id: "evt_1", livemode: true, type: "checkout.session.completed", data: { object: { payment_status: "paid", client_reference_id: "store-1", subscription: "sub_1", mode: "subscription", metadata: { item: "webmcp" }, currency: "jpy", amount_total: 16500 } } };

let env = makeEnv();
let r = await hook(env, paid);
check("払われた店が使えるようになる", r.status === 200 && (await active(env, "store-1")) === true, r);
check("答えを返す前に書き終えている", r.early === 0, r);
check("済みの印は最後に付く", env.order.at(-1) === "evt:evt_1" && env.order.length === 4, env.order);   // 2026-12-31: 契約の鍵、sub:、has:<店>、evt: の 4 つ
const n = env.order.length;
r = await hook(env, paid);
check("同じ通知がもう 1 回来ても、何も書かない", r.status === 200 && env.order.length === n, env.order);

for (const bad of ["ent:", "sub:", "evt:"]) {
  let broken = true;
  env = makeEnv((k) => broken && k.startsWith(bad));
  r = await hook(env, paid);
  check(`${bad} が書けない時は 500(Stripe が送り直す)`, r.status === 500 && !env.kv.has("evt:evt_1"), { r, keys: [...env.kv.keys()] });
  broken = false;
  r = await hook(env, paid);
  check(`${bad} の後、送り直された同じ通知で使えるようになる`, r.status === 200 && (await active(env, "store-1")) === true && env.kv.get("sub:sub_1") === "c2:store:store-1", { r, keys: [...env.kv.keys()] });   // 2026-12-31: 直した後の契約は "c2:store:<店>" の形
}

env = makeEnv(); await hook(env, paid);
let broken = true;
const env2 = makeEnv((k) => broken && k.startsWith("ent:")); env2.kv.set("ent:store-1", "active"); env2.kv.set("sub:sub_1", "store-1");
const gone = { id: "evt_2", livemode: true, type: "customer.subscription.deleted", data: { object: { id: "sub_1", status: "canceled" } } };
r = await hook(env2, gone); check("解約が書けない時も 500", r.status === 500 && env2.kv.get("sub:sub_1") === "store-1", r);
broken = false; r = await hook(env2, gone);
check("送り直しで止まり、店の対応も消える", r.status === 200 && (await active(env2, "store-1")) === false && !env2.kv.has("sub:sub_1"), [...env2.kv]);

env = makeEnv();
r = await hook(env, { ...paid, livemode: false }); check("試しの通知は 200 で、何も書かない", r.status === 200 && env.order.length === 0, r);
r = await hook(env, { ...paid, data: { object: { ...paid.data.object, payment_status: "unpaid" } } }); check("払われていない通知は 200 で、何も書かない", r.status === 200 && env.order.length === 0, r);
r = await hook(env, null); check("中身の無い通知は 200 で、何も書かない", r.status === 200 && env.order.length === 0, r);
r = await hook(env, paid, "wrong"); check("署名の違う通知は 400", r.status === 400 && env.order.length === 0, r);
r = await hook({ STRIPE_WEBHOOK_SECRET: SECRET }, paid); check("置き場が無い時は 500(黙って捨てない)", r.status === 500, r);

console.log(fail ? `NG ${fail}/${checks}` : `ALL PASS (${checks})`);
process.exit(fail ? 1 : 0);
