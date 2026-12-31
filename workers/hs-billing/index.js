// hs-billing / index.js -- Stripe webhook -> live WebMCP entitlement (KV).
// 役割: Stripe の決済イベントを署名検証して受け、店の WebMCP オプションをライブに開閉する。
//   git push 不要でゲートが開く(hs-webmcp の verifyStore が /entitlement を見る)。
//   秘密: STRIPE_WEBHOOK_SECRET(署名検証)。KV: BILLING_KV。金額・カード情報は一切保存しない(store_idと状態のみ)。
//   fail-closed: 署名不正は400、KV不在や不明は active:false。
//   2026-12-31: 払った物と開く物が同じ時だけ開く。月額の WebMCP の申し込み(mode subscription、subscription の id、
//   metadata.item = "webmcp"、円、額が wrangler.toml の [vars] の表に在る)でなければ開かない。表が空か読めない時も開かない。
//   開かない時は 200 と {received:true, credited:false, why} を返す。WebMCP を名乗る知らせの why だけを数え、/health に数だけを出す。
//   2026-12-31(番人(個人)の 2 枚目の 2 節): 契約 1 つに鍵 1 つ(ent:<店>:<契約>、状態と知らせの created)。読んで足して書く形をやめた
//   (KV は書いた後もしばらく古い値を返すので、店ごとの集まりを読んで書き直すと、生きている契約が消える)。
//   /entitlement は、前からの ent:<店> が "active" か、ent:<店>: で始まる鍵に生きている契約が 1 つでも在れば active。
//   sub:<契約> は、前からの形(店の名だけ)と、直した後の形("c2:store:<店>"、終わった契約は "c2:over")を分けて持つ。
//   前からの ent:<店> を閉じるのは、前からの形の sub: が指す契約が終わった時だけ。終わりの知らせが先に来た時は墓石を置き、後から来た申し込みで開かない。
//   2026-12-31(攻める頭の S3-1、S3-4): 契約が終わったら over:<契約> を書く(消さない。申し込みは over: を書かないので上書きされない)。
//   /entitlement は over: の在る契約を数えない。契約で開いた店には has:<店> を書き、has: の無い店では list を使わない。list の失敗は捕まえて 503。
//   over: を書くのは終わりの知らせだけ。期限は付けない(契約の鍵より先に消えると、また開く)。残る窓は、over: を書いてから KV の読みが新しくなるまでの約 60 秒。
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Stripe-Signature",
  "Access-Control-Max-Age": "86400",
};
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors, ...extra } });

// 店の id は、字を消したり切ったりせずに照らす。形が違えば店ではない(別の店の鍵にならない)。
function storeId(s) { return typeof s === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(s) ? s : ""; }
function subId(s) { return typeof s === "string" && /^[A-Za-z0-9_]{1,80}$/.test(s) ? s : ""; }

async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
// Stripe-Signature: "t=<unix>,v1=<hex>[,v1=<hex>...]"。signedPayload = "t.rawBody"。
async function verifyStripeSig(rawBody, sigHeader, secret, toleranceSec) {
  if (!sigHeader || !secret) return false;
  let t = null; const v1s = [];
  for (const part of String(sigHeader).split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") v1s.push(v);
  }
  if (!t || !v1s.length) return false;
  if (toleranceSec) {
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(Number(t)) || Math.abs(now - Number(t)) > toleranceSec) return false;
  }
  const expected = await hmacHex(secret, t + "." + rawBody);
  return v1s.some((v) => timingSafeEqualHex(v, expected));
}

// 額の表: "16500" または "16500,511500"(初期費用を一緒に取るリンクを作った時に足す)。1 つでも読めない物が在れば、表ごと読めない(null)。
function yenTable(text) {
  const s = String(text == null ? "" : text).trim();
  if (!s) return null;
  const out = [];
  for (const p of s.split(",")) {
    const x = p.trim();
    if (!/^[1-9][0-9]{0,8}$/.test(x)) return null;
    out.push(Number(x));
  }
  return out;
}
function idList(text) {
  return String(text == null ? "" : text).split(",").map((x) => x.trim()).filter((x) => /^[A-Za-z0-9_]{1,80}$/.test(x));
}
// checkout.session.completed / async_payment_succeeded(paid)を、月額の WebMCP の申し込みとして開いてよいか。よければ null、だめなら理由。
// 欄が無い知らせは開かない(mode、subscription、metadata.item、currency、amount_total の 1 つでも無ければ、だめ)。
function checkoutWhy(obj, env, store) {
  if (!store) return "no_store";
  if (obj.mode !== "subscription") return "not_subscription";
  if (!subId(obj.subscription)) return "no_subscription_id";
  if (!obj.metadata || obj.metadata.item !== "webmcp") return "not_webmcp";
  if (obj.currency !== "jpy") return "not_jpy";
  const table = yenTable(env.WEBMCP_FIRST_YEN);
  if (!table) return "table_unreadable";
  if (!Number.isInteger(obj.amount_total) || !table.includes(obj.amount_total)) return "amount_not_in_table";
  return null;
}
// customer.subscription.updated の中身(price)。price が 1 つも付いていなければ null(状態だけで決める)。
// 閉じるのは「違うと分かった時」だけ: 額、通貨、月ごとのどれかが違う、または price の metadata.item が在って "webmcp" でない。
// 額も通貨も月も合っていて、品の印(metadata.item か WEBMCP_PRODUCTS)だけが無い時は閉じず、sub_item_unknown を数える。
function subPriceWhy(obj, env) {
  const items = obj.items && Array.isArray(obj.items.data) ? obj.items.data : [];
  const prices = items.map((it) => it && it.price).filter((p) => p && typeof p === "object");
  if (!prices.length) return null;
  const table = yenTable(env.WEBMCP_MONTHLY_YEN);
  if (!table) return "sub_table_unreadable";
  const products = idList(env.WEBMCP_PRODUCTS);
  let unknown = false;
  for (const p of prices) {
    const monthly = !p.recurring || (p.recurring.interval === "month" && (p.recurring.interval_count == null || p.recurring.interval_count === 1));
    const amountOk = p.currency === "jpy" && Number.isInteger(p.unit_amount) && table.includes(p.unit_amount) && monthly;
    if (!amountOk) continue;
    const prod = typeof p.product === "string" ? p.product : (p.product && typeof p.product.id === "string" ? p.product.id : "");
    const tagged = p.metadata && typeof p.metadata.item === "string";
    if ((tagged && p.metadata.item === "webmcp") || (prod !== "" && products.includes(prod))) return null;
    if (!tagged) unknown = true;
  }
  return unknown ? "sub_item_unknown" : "sub_price_mismatch";
}
// 数は 1 つの鍵(why)にまとめて持つ。/health は 1 回だけ読む。数えるのは助けで、失敗しても知らせの扱いは変えない。
const WHY = ["no_store", "not_subscription", "no_subscription_id", "not_webmcp", "not_jpy", "table_unreadable", "amount_not_in_table", "contract_over", "contract_other_store", "sub_price_mismatch", "sub_table_unreadable", "sub_item_unknown"];
// 読めなかった時は投げる(空として扱わない)。空として書き戻すと、それまでの数が消える。
async function readWhy(env) {
  const raw = await env.BILLING_KV.get("why");
  return raw === null ? {} : JSON.parse(raw);
}
async function countWhy(env, why) {
  try {
    const o = await readWhy(env);
    o[why] = (Number(o[why]) || 0) + 1;
    await env.BILLING_KV.put("why", JSON.stringify(o));
  } catch (e) { /* 数は助け */ }
}
async function whyCounts(env) {
  if (!env.BILLING_KV) return null;
  try {
    const o = await readWhy(env), out = {};
    for (const w of WHY) out[w] = Number.isInteger(o[w]) && o[w] > 0 ? o[w] : 0;
    return { counts: out, review: Number.isInteger(o.review) && o.review > 0 ? o.review : 0 };
  } catch (e) { return null; }
}
// 店の契約の鍵。店の id も契約の id も ":" を含まない形で断っているので、鍵の名は混ざらない(ent:<店> と ent:<店>:<契約> も別)。
const conKey = (store, sub) => "ent:" + store + ":" + sub;
const SUB_OVER = "c2:over";
const subNew = (store) => "c2:store:" + store;
function readSub(v) {
  if (v == null) return { kind: "none" };
  if (v === SUB_OVER) return { kind: "over" };
  if (typeof v === "string" && v.startsWith("c2:store:")) { const st = storeId(v.slice(9)); return st ? { kind: "new", store: st } : { kind: "bad" }; }
  const st = storeId(v);
  return st ? { kind: "old", store: st } : { kind: "bad" };
}
function readCon(v) {
  if (v == null) return null;
  try { const o = JSON.parse(v); if (o && typeof o === "object" && ["ok", "held", "gone"].includes(o.s)) return o; } catch (e) { /* 読めない値は無い物と同じ */ }
  return null;
}
const newer = (cur, t) => !cur || !Number.isFinite(cur.t) || !Number.isFinite(t) || t >= cur.t;   // 古い知らせで状態を戻さない(created が無ければ比べない)
// 生きている契約が在るか。終わった契約(over:<契約> が在る)は、契約の鍵が ok のままでも数えない(古い読みで ok が残っても開かない)。
// list が無い、または失敗した時は投げる(呼んだ側が捕まえる)。
async function liveContract(env, store) {
  if (typeof env.BILLING_KV.list !== "function") throw new Error("KV list is not available");
  const prefix = "ent:" + store + ":";
  let cursor;
  for (let i = 0; i < 20; i++) {
    const r = await env.BILLING_KV.list({ prefix, cursor });
    for (const k of (r && r.keys) || []) {
      const c = readCon(await env.BILLING_KV.get(k.name));
      if (!c || c.s !== "ok") continue;
      const sub = subId(String(k.name).slice(prefix.length));
      if (sub && !(await env.BILLING_KV.get("over:" + sub))) return true;
    }
    if (!r || r.list_complete !== false || !r.cursor) return false;
    cursor = r.cursor;
  }
  return false;
}
async function countReview(env) {
  try {
    const o = await readWhy(env);
    o.review = (Number(o.review) || 0) + 1;
    await env.BILLING_KV.put("why", JSON.stringify(o));
  } catch (e) { /* 数は助け */ }
}
const TOMB_TTL = 60 * 60 * 24 * 30;

// 答え: { ok: false } は 500(Stripe が送り直す)。{ ok: true, why } は 200 で credited:false。
async function handleEvent(evt, env) {
  try {
    if (!evt || typeof evt !== "object") return { ok: true };   // 中身が無い通知は、送り直してもらっても同じ
    // L12: 本番は livemode のみ処理（テストモードのイベントで本番entを動かさない）。
    if (evt.livemode !== true) return { ok: true };
    if (!env.BILLING_KV) throw new Error("BILLING_KV is not bound");
    // L2: event.id で冪等化（重複配信・再送を無視）。
    const evtId = String(evt.id || "").slice(0, 80);
    if (evtId) {
      if (await env.BILLING_KV.get("evt:" + evtId)) return { ok: true };
    }
    const type = evt.type;
    const t = Number.isFinite(evt.created) ? evt.created : NaN;
    const obj = (evt.data && evt.data.object) || {};
    let why = null, counted = false;
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      // M5: 実際に支払われた場合のみ有効化（無決済 / 100%オフでの有効化を防ぐ）。後払いは async_payment_succeeded で paid になる。
      if (obj.payment_status !== "paid") return { ok: true };
      // 店は、私達がリンクに付ける metadata.store_id を先に、無ければ client_reference_id から取る。字は消さずに照らす。
      const store = storeId(obj.metadata && obj.metadata.store_id) || storeId(obj.client_reference_id);
      why = checkoutWhy(obj, env, store);
      if (!why) {
        const sub = obj.subscription;
        const sv = readSub(await env.BILLING_KV.get("sub:" + sub));
        if (sv.kind === "over" || await env.BILLING_KV.get("over:" + sub)) why = "contract_over";   // 終わった契約。開かない
        else if (sv.kind === "new" && sv.store !== store) why = "contract_other_store";   // 同じ契約が別の店で来た。開かない
        else {
          const cur = readCon(await env.BILLING_KV.get(conKey(store, sub)));
          if (!(cur && cur.s === "gone") && newer(cur, t)) await env.BILLING_KV.put(conKey(store, sub), JSON.stringify({ s: "ok", t }));
          if (sv.kind !== "old") await env.BILLING_KV.put("sub:" + sub, subNew(store)); // 解約時に sub -> store を引くため(前からの形の契約は形を替えない)
          await env.BILLING_KV.put("has:" + store, "1");   // この店は契約の鍵を持つ(/entitlement が list を使うのは has: の在る店だけ)
        }
      }
      counted = !!why && ((obj.metadata && obj.metadata.item === "webmcp") || obj.mode === "subscription");   // WebMCP を名乗る物だけ数える
    } else if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
      const sub = subId(obj.id);
      const terminal = type === "customer.subscription.deleted" || obj.status === "canceled" || obj.status === "incomplete_expired";
      const sv = sub ? readSub(await env.BILLING_KV.get("sub:" + sub)) : { kind: "bad" };
      // 契約の状態: 開くのは active と trialing だけ。中身(price)が違うと分かれば閉じる。表が読めない時は今のまま(null)。
      const stateOf = async () => {
        if (terminal) return "gone";
        if (obj.status !== "active" && obj.status !== "trialing") return "held";   // past_due、unpaid、paused、incomplete ほか
        const pw = subPriceWhy(obj, env);
        if (pw === "sub_price_mismatch") { why = pw; counted = true; return "held"; }
        if (pw === "sub_table_unreadable") { why = pw; counted = true; return null; }
        if (pw === "sub_item_unknown") await countWhy(env, pw);
        return "ok";
      };
      if (sv.kind === "new") {
        const key = conKey(sv.store, sub);
        const cur = readCon(await env.BILLING_KV.get(key));
        if (terminal) {
          // 終わりは順にかかわらず終わり。over: は消さない。
          await env.BILLING_KV.put(key, JSON.stringify({ s: "gone", t }));
          await env.BILLING_KV.put("over:" + sub, "1");
          await env.BILLING_KV.put("sub:" + sub, SUB_OVER, { expirationTtl: TOMB_TTL });
        } else if (!(cur && cur.s === "gone") && newer(cur, t)) {
          const s = await stateOf();
          if (s) await env.BILLING_KV.put(key, JSON.stringify({ s, t }));
        }
      } else if (sv.kind === "old") {
        // 直す前の契約: 前からの ent:<店> をその契約の状態で動かす(前のとおり)。
        const s = await stateOf();
        if (s === "ok") await env.BILLING_KV.put("ent:" + sv.store, "active");
        else if (s === "held" || s === "gone") await env.BILLING_KV.put("ent:" + sv.store, "inactive");
        // L2: 終端状態のみ sub->store を削除（一時停止では復活のためマッピングを残す）。
        if (terminal) await env.BILLING_KV.delete("sub:" + sub);
      } else if (sv.kind === "none" && sub && terminal) {
        // 申し込みの知らせより先に終わりが来た(または sub: の読みが古かった): over: と墓石を置く。後から来た申し込みでは開かない。
        await env.BILLING_KV.put("over:" + sub, "1");
        await env.BILLING_KV.put("sub:" + sub, SUB_OVER, { expirationTtl: TOMB_TTL });
      }
    } else if (type === "charge.refunded" || type === "charge.dispute.created") {
      // 返金と争いは、店を閉じずに記録を残し、/health の review の数を 1 つ足す(型も店も出さない)。閉じるかは人が決める。
      const ref = String(obj.id || "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 80);
      if (ref && (type === "charge.dispute.created" || Number(obj.amount_refunded) > 0)) {
        await env.BILLING_KV.put("review:" + ref, type, { expirationTtl: 60 * 60 * 24 * 90 });
        await countReview(env);
      }
    }
    // 2026-12-28: 済みの印は、結果を書き終えた後に付ける。先に付けると、途中で書けなかった時に、再送が「済み」として捨てられ、払った店が止まったままになる。
    if (why) {
      console.error("[hs-billing] not credited: " + why + " event " + evtId);
      if (counted) await countWhy(env, why);
    }
    if (evtId) await env.BILLING_KV.put("evt:" + evtId, "1", { expirationTtl: 60 * 60 * 24 * 3 });
    return why ? { ok: true, why } : { ok: true };
  } catch (e) {
    console.error("[hs-billing] event not stored: " + String((e && e.message) || e));
    return { ok: false };   // 呼んだ側が 500 を返し、Stripe が後で送り直す
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // not_credited: WebMCP を名乗る知らせのうち、開かなかった物の理由ごとの数。review: 返金と争いの知らせの数(型も店も出さない)。KV は 1 回だけ読む。
    if (url.pathname === "/health") { const c = await whyCounts(env); return json({ ok: true, service: "hs-billing", version: "2026-12-31", kv: !!env.BILLING_KV, not_credited: c && c.counts, review: c ? c.review : null }); }

    // hs-webmcp のゲートが叩く: 店が課金でライブ有効化されているか(active のみ true、それ以外は false=fail-closed)。
    if (url.pathname === "/entitlement" && request.method === "GET") {
      const store = storeId(url.searchParams.get("store"));
      if (!store || !env.BILLING_KV) return json({ active: false }, 200, { "Cache-Control": "public, max-age=30" });
      const cache = typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
      const ckey = new Request(url.origin + "/entitlement?store=" + store);
      if (cache) { try { const hit = await cache.match(ckey); if (hit) return hit; } catch (e) { /* cache は助け */ } }
      const v = await env.BILLING_KV.get("ent:" + store);
      let active = v === "active", readFailed = false;
      if (!active && await env.BILLING_KV.get("has:" + store)) {
        try { active = await liveContract(env, store); } catch (e) { readFailed = true; console.error("[hs-billing] entitlement list failed: " + String((e && e.message) || e).slice(0, 80)); }
      }
      if (readFailed) return json({ store, active: false, error: "entitlement_read_failed" }, 503, { "Cache-Control": "no-store" });   // 番人(個人)の決め: list の失敗は 503
      const res = json({ store, active }, 200, { "Cache-Control": "public, max-age=30" });
      if (cache && ctx && ctx.waitUntil) { try { ctx.waitUntil(cache.put(ckey, res.clone())); } catch (e) { /* cache は助け */ } }
      return res;
    }

    // Stripe webhook 受け口。署名を確かめ、書き終えてから 200 を返す。書けなかった時は 500 を返し、Stripe に送り直してもらう。
    if (url.pathname === "/stripe/webhook" && request.method === "POST") {
      const raw = await request.text();
      const sig = request.headers.get("Stripe-Signature");
      const ok = await verifyStripeSig(raw, sig, env.STRIPE_WEBHOOK_SECRET, 300);
      if (!ok) return new Response("invalid signature", { status: 400, headers: cors });
      let evt;
      try { evt = JSON.parse(raw); } catch (e) { return new Response("invalid json", { status: 400, headers: cors }); }
      const r = await handleEvent(evt, env);
      if (!r.ok) return json({ received: false, error: "not_stored" }, 500);
      if (r.why) return json({ received: true, credited: false, why: r.why });
      return json({ received: true });
    }

    return new Response("not found", { status: 404, headers: cors });
  },
};
