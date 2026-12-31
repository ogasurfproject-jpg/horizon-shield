// index.js  (hs-gateway)
// 検証可能ゲートウェイの本体。設計図 v0.3 の"真の新規3点"をここで束ねる:
//   (1) 業種を差し込める一般化   -> registry.js (業種はデータ。足すのは1エントリ)
//   (2) 業種横断の上位ルーティング -> router.js  (決定的に業種を選ぶ)
//   (3) チケット従量の器          -> tickets.js (残高・減算・前払式モニタリング。実決済は未接続)
// 検証の核 -> adapter.js (binding/http どちらで呼んでも hs-ledger に v0 レシートを刻む)
//
// === 独立性の厳守(設計図第6章) ===
//  - hs-mcp(Anthropic審査中・凍結)を import も binding も依存もしない。ここには一切出てこない。
//  - 建設(hs-webmcp)は registry の binding 越しにのみ呼ぶ。hs-webmcp の内部実装には触れない。
//  - 本 worker は新規・独立。既存本番の挙動を1ミリも変えない。deploy は TOshi の手。
//
// === 認証ゲート ===
//  hs-webmcp の verifyStore の考え方を踏襲しつつ Gateway 用に簡素化:
//   1. store 未指定 -> 公開の read(業種一覧・エージェントカード)は許可。tools/call は拒否。
//   2. tools/call は「チケット残高で足りるか」をゲートにする(従量)。
//      将来サブスク在否を併用するなら hs-billing /entitlement を足す(今は繋がない)。

import { publicDirectoryList, getDirectory } from "./registry.js";
import { routeVertical } from "./router.js";
import { callDirectory, buildReceipt, appendToLedger, sha256hex } from "./adapter.js";
import { canAfford, spend, refund, grantTickets, moneyBack, settleReversal, prepaidStatus, getBalance, PRICES, PACKS, packPrice, YEN_PER_TICKET } from "./tickets.js";
import { TicketLedgerDO } from "./ticket_do.js";
import { sekiGuarded, sekiAsk, sekiHeaders, sekiRead, ledgerStoreId, contentMatch, SEKI_TICKETS, SEKI_BODY_MAX_BYTES, readBodyCapped, sekiReadOnly, SEKI_READ_STORES, SEKI_OPEN_STORES, OPEN_LIMITS, sekiOpen, readServices, openBody, inputR } from "./seki.js";
import { SekiLogDO, sekiLogOpen, sekiLogRequest, sekiLogDoor, sekiLogAnswer, sekiLogRead, LOG_UNAVAILABLE, SHAPE as SEKI_LOG_SHAPE } from "./seki_log.js";
import { pregateAnswer, pregateKeyDocument, OPEN_ANSWER_SCHEMA } from "./pregate.js";

// チケットの販売(2026-10-10 TOshi): 実証期間中は売らない。必要な枚数は運営が /admin/grant で無償で付ける。
// 売るのは env.TICKET_SALES が "open" のときだけ(wrangler.jsonc の vars。無ければ止まったまま)。
// 止めた理由: PayPal の戻り先が仮の URL で、承認の後に /billing/capture を呼ぶページも無く、払っても確定せずチケットも入らない。
// 売り始める前に、戻り先のページ、capture、入金通知から加算までを試験で通すこと。
function ticketSalesOpen(env) { return !!(env && env.TICKET_SALES === "open"); }

// 2026-12-28: 支払いの通知に書かれた枚数を、そのまま信じない。注文は、買う人のブラウザからも作れるので、金額も custom_id も好きに書ける。
// 販売中で、枚数が売っている束で、通貨が円で、払われた額がその束の値段とちょうど同じ時だけ付ける。付けない時は、わけを返す。
function notCreditable(env, ticketsText, currency, value) {
  if (!ticketSalesOpen(env)) return "sales_closed";
  if (!/^[1-9][0-9]{0,6}$/.test(String(ticketsText))) return "not_a_pack";
  var yen = packPrice(Number(ticketsText));
  if (yen == null) return "not_a_pack";
  if (String(currency || "").toUpperCase() !== "JPY") return "not_yen";
  if (!/^[0-9]{1,9}(\.0{1,2})?$/.test(String(value)) || Number(value) !== yen) return "amount_differs";
  return null;
}

// 2026-12-31: 支払いそのものの番号(PayPal は capture の id、Stripe は checkout session の id)。無い知らせには付けない。
// 番号は知らせの番号(evt.id)と別の欄で台帳に持つ。文字をつないで 1 つにはしない。
function payIdOk(x) { return typeof x === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(x); }
// 台帳(DO)に書けた時は "ok"。台帳が入力を断った時(直らない入力)は "refused"(200 と why で返し、送り直させ続けない)。
// 書けなかった時、落ちた時は "failed" にして、呼んだ側が 500 を返す(PayPal も Stripe も送り直す)。
async function creditTickets(store, tickets, evtId, payKind, payId, env, money) {
  try {
    var r = await grantTickets(store, tickets, evtId, env, { kind: payKind, id: payId, money_kind: money && money.kind, money_id: money && money.id, yen: packPrice(tickets) });
    // 同じ支払いが前に別の店か別の枚数で付いていた時は、付け足さずに受け取ったと返し、わけだけを残す(店の名と枚数は書かない)。
    if (r && r.ok === true && r.by === "payment" && r.same === false) console.error("[billing] payment already credited on other terms, not credited again: event " + evtId);
    if (r && r.ok === true) return "ok";
    if (r && r.reason === "bad_input") { console.error("[billing] ticket ledger refused the input: event " + evtId); return "refused"; }
    return "failed";
  } catch (e) {
    console.error("[billing] ticket ledger not reached: " + String((e && e.message) || e).slice(0, 120) + " event " + evtId);
    return "failed";
  }
}
// 2026-12-31: 代金が買った人へ戻った知らせ(返金、異議、カード会社の取り消し)。前は見ていなかったので、代金が戻っても枚数が使えるままだった。
// 台帳(DO)が、戻った額に見合う枚数を引く。販売を止めた後の返金もあるので、販売中かどうかは見ない。
// 欄が無い、円でない、番号の形が違う知らせでは何も動かさず、わけを残して 200(直らない入力を送り直させ続けない)。書けなかった時は 500。
async function backAnswer(back, currency, env, evtId) {
  var ok200 = function (o) { return new Response(JSON.stringify(Object.assign({ received: true }, o)), { headers: { "Content-Type": "application/json", ...CORS } }); };
  var why = !payIdOk(back.money_id) ? "no_payment_id" : back.what !== "total" && !payIdOk(back.back_id) ? "no_notice_id" : String(currency || "").toUpperCase() !== "JPY" ? "not_yen"
    : !/^-?[0-9]{1,9}(\.0{1,2})?$/.test(String(back.yen)) || Number(back.yen) === 0 ? "no_amount" : null;   // 取り消しの額は負の数で来る事もある
  if (why) { console.error("[billing] money back, nothing moved: " + why + " event " + evtId); return ok200({ taken: false, why: why }); }
  var r;
  try { r = await moneyBack(Object.assign({}, back, { yen: Math.abs(Number(back.yen)), at: back.at > 0 ? back.at : undefined }), env); }
  catch (e) { console.error("[billing] ticket ledger not reached: " + String((e && e.message) || e).slice(0, 120) + " event " + evtId); return notStored(); }
  if (!r || r.ok !== true) return notStored();
  if (r.short > 0) console.error("[billing] money back, " + r.short + " tickets were already used: event " + evtId);
  return ok200({ taken: r.known === true && r.taken !== 0 });
}
function creditedAnswer(c) {
  if (c === "ok") return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json", ...CORS } });
  if (c === "refused") return new Response(JSON.stringify({ received: true, credited: false, why: "ledger_refused" }), { headers: { "Content-Type": "application/json", ...CORS } });
  return notStored();
}
function notStored() {
  return new Response(JSON.stringify({ received: false, error: "not_stored" }), { status: 500, headers: { "Content-Type": "application/json", ...CORS } });
}

var SERVER = { name: "hs-gateway", title: "HORIZON SHIELD Verifiable Gateway", version: "0.1.0-draft" };
var SITE = "https://shield.the-horizons-innovation.com";
var SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
var DEFAULT_VERSION = "2025-06-18";
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version"
};

var TOOLS = [
  {
    name: "gateway_ask",
    title: "業種を判定して、正しい専門ディレクトリへ検証つきで取り次ぐ",
    description: "一文を渡すと、まず業種(建設ほか)を決定的に判定し、その業種の専門ディレクトリへ取り次ぐ。通った取引は入力・結果・消費を hs-ledger(Bitcoinアンカー台帳)に刻み、後から第三者が再計算で検証できる。速さや安さではなく『検証可能であること』が唯一の差別化。",
    inputSchema: {
      type: "object",
      properties: {
        ask: { type: "string", description: "やりたいことを一文で。例:「外壁塗装80万は高いですか」" },
        work: { type: "string", description: "(任意)工事名など。業種内の判定精度が上がる。" },
        amount: { type: "number", description: "(任意)金額(円)", minimum: 0 }
      },
      required: ["ask"]
    },
    annotations: { title: "業種判定して検証つきで取り次ぐ", readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }
];

function rpc(id, result) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id, result: result }), { headers: { "Content-Type": "application/json", ...CORS } });
}
function rpcErr(id, code, message) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id, error: { code: code, message: message } }), { headers: { "Content-Type": "application/json", ...CORS } });
}

function requestId() {
  return "gw_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}

// --- Stripe 署名検証(hs-billing と同一方式: HMAC-SHA256 over t + "." + rawBody) ---
// チャージ入口のゲート。署名・時刻許容・v1一致を満たさなければ加算させない。
async function hmacHex(secret, payload) {
  var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  var out = 0;
  for (var i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
async function verifyStripeSig(rawBody, sigHeader, secret, toleranceSec) {
  if (!sigHeader || !secret) return false;
  var t = null; var v1s = [];
  var parts = String(sigHeader).split(",");
  for (var i = 0; i < parts.length; i++) {
    var idx = parts[i].indexOf("=");
    if (idx < 0) continue;
    var k = parts[i].slice(0, idx).trim(), v = parts[i].slice(idx + 1).trim();
    if (k === "t") t = v; else if (k === "v1") v1s.push(v);
  }
  if (!t || !v1s.length) return false;
  if (toleranceSec) {
    var now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(Number(t)) || Math.abs(now - Number(t)) > toleranceSec) return false;
  }
  var expected = await hmacHex(secret, t + "." + rawBody);
  return v1s.some(function (v) { return timingSafeEqualHex(v, expected); });
}

// gateway_ask の実処理。(2)ルーティング -> (3)課金ゲート -> adapter呼び出し -> (検証)レシート。
async function storeToken(env, storeId) {
  return await hmacHex(env.GATEWAY_STORE_SALT, "hs-gateway-store:" + storeId);
}
async function verifyStoreToken(env, storeId, provided) {
  // 2026-12-31: 秘密が未設定なら、どの店も閉じる。前は SEKI の門が守る店だけを閉じ(監査 2026-10-10 F4)、ほかの店の残高とチケットは誰でも使えた。
  if (!env || !env.GATEWAY_STORE_SALT) return false;
  if (!storeId || !provided) return false;
  return timingSafeEqualHex(String(provided), await storeToken(env, storeId));
}

var PAYPAL_API_DEFAULT = "https://api-m.sandbox.paypal.com";
function paypalBase(env) {
  return env && env.PAYPAL_API_BASE ? env.PAYPAL_API_BASE : PAYPAL_API_DEFAULT;
}
async function paypalAccessToken(env) {
  var creds = btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET);
  var res = await fetch(paypalBase(env) + "/v1/oauth2/token", {
    method: "POST",
    headers: { "Authorization": "Basic " + creds, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials"
  });
  if (!res.ok) return null;
  var j = await res.json().catch(function () { return null; });
  return j && j.access_token ? j.access_token : null;
}
// PayPal が、この口に要る知らせを送る設定になっているか(名だけを読む。/admin/prepaid に出す)。販売を開く前に、missing が [] なのを見る。
var PAYPAL_NEEDS = ["PAYMENT.CAPTURE.COMPLETED", "PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED", "CUSTOMER.DISPUTE.RESOLVED"];
// Stripe の側の同じ事は、鍵(STRIPE_WEBHOOK_SECRET は受けるだけの鍵)では読めない。Stripe で売り始める時に、endpoint の設定をこの表と合わせる。
var STRIPE_NEEDS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "charge.refunded", "refund.created", "refund.updated", "refund.failed", "charge.dispute.created", "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated", "charge.dispute.closed"];
function stripeNotices(env) {
  var used = !!(env && env.STRIPE_WEBHOOK_SECRET && !env.PAYPAL_WEBHOOK_ID);   // PayPal の口が在る間、この道は Stripe を受けない
  return { in_use: used, needed: STRIPE_NEEDS, note: used ? "Stripe の endpoint の enabled_events を、この表と合わせる" : "この口は今、Stripe の知らせを受けていない" };
}
async function paypalNotices(env) {
  if (!env || !env.PAYPAL_WEBHOOK_ID || !env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) return { needed: PAYPAL_NEEDS, missing: null, why: "paypal_not_configured" };
  try {
    var token = await paypalAccessToken(env);
    if (!token) return { needed: PAYPAL_NEEDS, missing: null, why: "oauth_failed" };
    var res = await fetch(paypalBase(env) + "/v1/notifications/webhooks/" + encodeURIComponent(env.PAYPAL_WEBHOOK_ID), { headers: { "Authorization": "Bearer " + token } });
    var j = res.ok ? await res.json() : null;
    if (!j || !Array.isArray(j.event_types)) return { needed: PAYPAL_NEEDS, missing: null, why: "http_" + res.status };
    var names = j.event_types.map(function (e) { return e && e.name; });
    return { needed: PAYPAL_NEEDS, missing: names.includes("*") ? [] : PAYPAL_NEEDS.filter(function (n) { return !names.includes(n); }) };
  } catch (e) { return { needed: PAYPAL_NEEDS, missing: null, why: "not_reached" }; }
}
async function paypalVerifyWebhook(env, hdrs, eventObj) {
  var token = await paypalAccessToken(env);
  if (!token) return { ok: false, reason: "oauth_failed" };
  var body = {
    auth_algo: hdrs.get("paypal-auth-algo"),
    cert_url: hdrs.get("paypal-cert-url"),
    transmission_id: hdrs.get("paypal-transmission-id"),
    transmission_sig: hdrs.get("paypal-transmission-sig"),
    transmission_time: hdrs.get("paypal-transmission-time"),
    webhook_id: env.PAYPAL_WEBHOOK_ID,
    webhook_event: eventObj
  };
  var res = await fetch(paypalBase(env) + "/v1/notifications/verify-webhook-signature", {
    method: "POST",
    headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) return { ok: false, reason: "verify_http_" + res.status };
  var j = await res.json().catch(function () { return null; });
  return { ok: j && j.verification_status === "SUCCESS", status: j && j.verification_status };
}

async function handleGatewayAsk(args, storeId, env) {
  var ask = String(args && args.ask || "").trim();
  if (!ask) return { ok: false, message: "ask に一文を入れてください。" };

  // (2) 業種を決定的に判定
  var route = routeVertical(ask);
  if (route.vertical == null) {
    if (route.reason === "ambiguous") {
      return { ok: false, reason: "ambiguous_vertical", candidates: route.candidates,
        message: "複数の業種にまたがっています。どの業種か一言足して呼び直してください。当てずっぽうで業種は決めません。" };
    }
    return { ok: false, reason: "no_vertical", available: publicDirectoryList(),
      message: "対応業種を判定できませんでした。現在の対応業種は available の通りです。" };
  }
  var dir = getDirectory(route.vertical);
  if (!dir) return { ok: false, message: "業種定義が見つかりません: " + route.vertical };

  var rid = requestId();
  var op = "call:" + dir.id;

  // (3) 課金ゲート(従量)。store 指定があり、かつチケット制を有効にしている場合のみ課金。
  //     store 未指定でも公開ディレクトリの read は将来的に許容しうるが、tools/call は課金前提で組む。
  var billingEnabled = !!(env && env.TICKETS_KV);
  var charge = null;
  if (billingEnabled && storeId) {
    var afford = await canAfford(storeId, op, env);
    if (!afford.ok) {
      return { ok: false, reason: "insufficient_tickets", need: afford.need, balance: afford.balance,
        message: "チケット残高が不足しています。チャージ後に再度お試しください。" };
    }
  }

  // 業種ディレクトリを呼ぶ(binding/http はアダプタが吸収)。
  var mcpBody = {
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: dir.default_tool, arguments: { ask: ask, work: args && args.work, amount: args && args.amount } }
  };
  var upstream = await callDirectory(dir, mcpBody, env);

  // 呼び出し失敗なら課金しない(fail-closed)。提携先落下でユーザーのチケットを溶かさない。
  if (!upstream.ok) {
    return { ok: false, reason: "directory_unavailable", vertical: dir.id, detail: upstream.error || upstream.status,
      message: "専門ディレクトリが一時的に応答しません。チケットは消費していません。" };
  }

  // 上流の結果を取り出す(MCP形式: result.structuredContent か content[0].text)。
  var result = null;
  var uj = upstream.json;
  if (uj && uj.result && uj.result.structuredContent) result = uj.result.structuredContent;
  else if (uj && uj.result && uj.result.content && uj.result.content[0] && uj.result.content[0].text) {
    try { result = JSON.parse(uj.result.content[0].text); } catch (e) { result = { raw: uj.result.content[0].text }; }
  } else result = uj || { note: "upstream returned no structured result" };

  // (3) 減算。成功見込みが立ってから引く。reqId で冪等(同じ取引の二重課金を DO が防ぐ)。
  var balBefore = storeId ? await getBalance(storeId, env) : 0;
  if (billingEnabled && storeId) {
    var sp = await spend(storeId, op, env, rid);
    if (!sp.ok) {
      // ここに来るのは競合等のレア。結果は返すが課金失敗を明示。
      charge = { charged: false, reason: sp.reason };
    } else {
      charge = { charged: true, spent: sp.spent, balance_before: sp.balance_before, balance_after: sp.balance_after, dedup: sp.dedup };
    }
  }

  var balAfter = storeId ? await getBalance(storeId, env) : 0;

  // (検証) レシートを組み、hs-ledger に v0 で刻む。誰が処理したかに関わらず刻む。
  var receipt = await buildReceipt({
    request_id: rid,
    vertical: dir.id,
    verifiable: dir.verifiable,
    op: op,
    timestamp: new Date().toISOString(), // ここで1回だけ生成。以後この録の一部として固定される。
    input: { ask: ask, work: args && args.work || null, amount: (args && args.amount) || null },
    output: result,
    tickets_spent: charge && charge.charged ? charge.spent : 0,
    balance_before: balBefore,
    balance_after: balAfter
  });
  var anchor = await appendToLedger(receipt, env);

  // (4) ロールバック: 課金したのに台帳追記が失敗したら、金だけ引かれた状態を解消する。
  //     トークン未投入(anchored:false, reason に "unset")は"意図的スキップ"なので返金しない。
  //     追記を試みて失敗した場合(ledger_append_failed / ledger_unreachable)のみ返金する。
  if (billingEnabled && storeId && charge && charge.charged && anchor.anchored === false) {
    var reason = String(anchor.reason || "");
    var intentionalSkip = reason.indexOf("unset") > -1;
    if (!intentionalSkip) {
      var rb = await refund(storeId, env, rid);
      charge.charged = false;
      charge.refunded = rb && rb.ok === true;
      charge.reason = "ledger_append_failed_refunded";
      balAfter = storeId ? await getBalance(storeId, env) : balAfter;
    }
  }

  return {
    ok: true,
    vertical: dir.id,
    verifiable: dir.verifiable,
    routed_by: "deterministic keyword table (no LLM)",
    matched: route.matched || [],
    result: result,
    charge: charge,
    receipt: {
      request_id: rid,
      receipt_sha256: receipt.receipt_sha256,
      claim_sha256: anchor.claim_sha256,
      anchored: anchor.anchored,
      entry: anchor.entry || null,
      ledger_url: anchor.url || null,
      note: anchor.anchored
        ? "この取引の入力・結果・消費は台帳に刻まれた。第三者が再計算で検証できる。"
        : "レシートは生成済み。台帳追記は未実行(" + (anchor.reason || "") + ")。"
    },
    limits: receipt.core.limits
  };
}

async function runTool(name, args, storeId, env) {
  if (name === "gateway_ask") return handleGatewayAsk(args || {}, storeId, env);
  return null;
}

export default {
  async fetch(request, env, ctx) {
    var url = new URL(request.url);
    var path = url.pathname;
    var method = request.method;
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (method === "GET") {
      // 公開 read: サービス記述子。業種一覧と前払式残高の健全性(値は総額のみ、店別は出さない)。
      if (path === "/pricing") {
        var plist = {};
        for (var k in PRICES) { plist[k] = { tickets: PRICES[k], yen: PRICES[k] * YEN_PER_TICKET }; }
        var packlist = PACKS.map(function (pk) { var per = pk.yen / pk.tickets; return { tickets: pk.tickets, yen: pk.yen, per_ticket_yen: per, discount_pct: Math.round((1 - per / YEN_PER_TICKET) * 100), label: pk.label }; });
        var salesOpen = ticketSalesOpen(env);
        return new Response(JSON.stringify({ ok: true, ticket_sales: salesOpen ? "open" : "paused_pilot", ticket_sales_note: salesOpen ? null : "実証期間中のため、チケットは販売していません。必要な枚数は運営から無償でお付けします。", yen_per_ticket: YEN_PER_TICKET, packs: salesOpen ? packlist : [], packs_when_sales_open: packlist, services: plist, seki: SEKI_TICKETS, note: "servicesは1処理あたりの消費枚数。packsは購入単位(まとめ買いほど割安)。" }, null, 2), { headers: { "Content-Type": "application/json", ...CORS } });
      }
      // 2026-12-08: the key that signs the receipts on the answers /report gives before the gate (src/pregate.js).
      if (path === "/.well-known/hs-gateway-pregate-key.json") {
        return new Response(JSON.stringify(await pregateKeyDocument(env)), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      // 2026-12: the coverage log of the guarded stores' /report (src/seki_log.js): its status, a day's head, a day's lines.
      if (path === "/seki/log" || path.indexOf("/seki/log/") === 0) {
        var slr = await sekiLogRead(env, url, CORS, null);
        if (slr) return slr;
      }
      // SEKI: what the door in front of /report admits under, and the records it published (src/seki.js).
      if (path === "/seki" || path.indexOf("/seki/record/") === 0) {
        var sr = await sekiRead(env, path);
        if (!sr) return new Response(JSON.stringify({ ok: false, error: "no_seki_door_here" }), { status: 404, headers: { "Content-Type": "application/json", ...CORS } });
        return new Response(sr.text, { status: sr.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      if (path === "/balance") {
        var bstore = url.searchParams.get("store");
        var btok = url.searchParams.get("t") || request.headers.get("x-store-token") || "";
        if (!bstore) return new Response(JSON.stringify({ ok: false, error: "store required" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
        if (!(await verifyStoreToken(env, bstore, btok))) return new Response(JSON.stringify({ ok: false, error: "invalid_store_token" }), { status: 401, headers: { "Content-Type": "application/json", ...CORS } });
        var bbal = await getBalance(bstore, env);
        return new Response(JSON.stringify({ ok: true, store: bstore, tickets: bbal, yen: bbal * YEN_PER_TICKET }, null, 2), { headers: { "Content-Type": "application/json", ...CORS } });
      }
      if (path === "/" || path === "/health") {
        var prepaid = await prepaidStatus(env);
        return new Response(JSON.stringify({
          name: SERVER.name, title: SERVER.title, version: SERVER.version,
          role: "検証可能な業種横断ゲートウェイ(設計ドラフト)。通る取引はすべて hs-ledger で再計算可能。",
          verticals: publicDirectoryList(),
          mcp_endpoint: url.origin + "/mcp",
          transport: "streamable-http (POST /mcp)",
          prepaid_monitor: { level: prepaid.level, note: prepaid.note, money_back: prepaid.money_back || null }, // 総額の水準と、返金の中の人が見る数だけ。金額詳細は /admin。
          independence: "hs-mcp(審査中)に非依存。建設は hs-webmcp を binding 越しに呼ぶ。",
          // 2026-11-07: SEKI が守る店の /report は、走る payload と門に見せる seki.content が同じ時だけ通す(src/seki.js contentMatch)。
          // seki-heartbeat と TOOSHI と deploy の台本が、この欄でこの照らしが入っている事を読む。
          seki_content_match: true,
          // 2026-12: the coverage log of the guarded stores' /report (src/seki_log.js, GET /seki/log); the deploy script reads it.
          seki_coverage_log: SEKI_LOG_SHAPE.schema_name,
          // 2026-12-02: the longest /report body read for a guarded store (src/seki.js SEKI_BODY_MAX_BYTES); the deploy
          // script reads this field after the deploy.
          seki_body_max_bytes: SEKI_BODY_MAX_BYTES,
          // 2026-12-07: the read-only guarded stores (src/seki.js SEKI_READ_STORES); the deploy script reads this field.
          seki_read_stores: SEKI_READ_STORES,
          // 2026-12-29: the open store, which takes no store token (src/seki.js SEKI_OPEN_STORES): how to call it is in the
          // public repository, workers/hs-ledger/nenrin/open-store-v0.
          seki_open_stores: SEKI_OPEN_STORES, seki_open_limits: OPEN_LIMITS,
          // 2026-12 (salt back): a door's r (input_r_b64) is carried to the caller, in X-Seki-Input-R and the read's answer
          // (src/seki.js inputR); the deploy script reads this field after the deploy.
          seki_input_r: true,
          site: SITE
        }, null, 2), { headers: { "Content-Type": "application/json", ...CORS } });
      }
      // 運営用の前払式残高詳細(要 ADMIN_KEY)。基準日前の手当て判断に使う。
      if (path === "/admin/prepaid") {
        var key = request.headers.get("X-Admin-Key") || "";
        if (!env || !env.ADMIN_KEY || key !== env.ADMIN_KEY) {
          return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "Content-Type": "application/json", ...CORS } });
        }
        return new Response(JSON.stringify(Object.assign({}, await prepaidStatus(env), { paypal_notices: await paypalNotices(env), stripe_notices: stripeNotices(env) }), null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      if (path === "/admin/token") {
        var _tk = request.headers.get("X-Admin-Key") || "";
        if (!env || !env.ADMIN_KEY || _tk !== env.ADMIN_KEY) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "Content-Type": "application/json", ...CORS } });
        var _ts = url.searchParams.get("store") || "";
        if (!_ts) return new Response(JSON.stringify({ error: "need store" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
        if (!env.GATEWAY_STORE_SALT) return new Response(JSON.stringify({ error: "GATEWAY_STORE_SALT unset" }), { status: 501, headers: { "Content-Type": "application/json", ...CORS } });
        var _tok = await storeToken(env, _ts);
        return new Response(JSON.stringify({ store: _ts, token: _tok, usage: "?store=" + _ts + "&t=" + _tok }, null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      // PayPal の画面で、取り消された代金が戻っていると確かめた支払いを閉じる(要 ADMIN_KEY)。payment は PayPal の取引の番号。
      if (path === "/admin/settle") {
        if (!env || !env.ADMIN_KEY || (request.headers.get("X-Admin-Key") || "") !== env.ADMIN_KEY) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "Content-Type": "application/json", ...CORS } });
        var sPay = url.searchParams.get("payment") || "";
        if (!payIdOk(sPay)) return new Response(JSON.stringify({ error: "need payment" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
        return new Response(JSON.stringify(await settleReversal(sPay, env), null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      if (path === "/admin/grant") {
        var gkey = request.headers.get("X-Admin-Key") || "";
        if (!env || !env.ADMIN_KEY || gkey !== env.ADMIN_KEY) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "Content-Type": "application/json", ...CORS } });
        var gStore = url.searchParams.get("store") || "";
        var gTickets = Math.floor(Number(url.searchParams.get("tickets")) || 0);
        if (!gStore || gTickets <= 0) return new Response(JSON.stringify({ error: "need store and tickets>0" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
        var gEvt = "admin:" + Date.now().toString(36) + ":" + Math.random().toString(36).slice(2, 8);
        var gRes = await grantTickets(gStore, gTickets, gEvt, env);
        return new Response(JSON.stringify(gRes, null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
      }
      if (path === "/mcp") return new Response("Method Not Allowed. Use POST for JSON-RPC.", { status: 405, headers: { Allow: "POST, OPTIONS", ...CORS } });
      return new Response("not found", { status: 404, headers: CORS });
    }

    if (method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: CORS });

    // --- チャージ入口(器): Stripe 署名検証を通った時だけチケットを加算する ---
    // 実 Stripe はまだ繋がない。だが「署名・時刻・冪等の3検証を通らないと grant しない」形を
    // コードで確定させておく。これが穴(3)の塞ぎ。secret 未投入なら 501 で無効(誤発火しない)。
    // hs-billing と同じ HMAC-SHA256(t + "." + rawBody) 方式で揃える。
    if (path === "/billing/create" && !ticketSalesOpen(env)) {
      return new Response(JSON.stringify({ ok: false, error: "sales_paused_pilot", message: "実証期間中のため、チケットは販売していません。必要な枚数は運営から無償でお付けします。" }), { status: 409, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
    }
    if (path === "/billing/create" && env && env.PAYPAL_CLIENT_ID) {
      var cbody = await request.json().catch(function () { return null; });
      var cstore = String(cbody && cbody.store || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 40);
      var ctickets = Math.floor(Number(cbody && cbody.tickets) || 0);
      var cyen = packPrice(ctickets);
      if (!cstore || cyen == null) {
        return new Response(JSON.stringify({ ok: false, error: "not_a_valid_pack", valid_packs: PACKS }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
      }
      var ps = await prepaidStatus(env);
      var ceiling = (env && env.SALES_CEILING_YEN && Number(env.SALES_CEILING_YEN)) || (ps && Number(ps.threshold_yen)) || 10000000;
      var projected = ((ps && Number(ps.total_unused_balance_yen)) || 0) + ctickets * YEN_PER_TICKET;
      if (projected > ceiling) {
        return new Response(JSON.stringify({ ok: false, error: "sales_paused_balance_cap", message: "現在、チケットの新規販売を一時停止しています。", current_unused_yen: (ps && ps.total_unused_balance_yen) || 0, ceiling_yen: ceiling }), { status: 409, headers: { "Content-Type": "application/json", ...CORS } });
      }
      var ctok = await paypalAccessToken(env);
      if (!ctok) return new Response(JSON.stringify({ ok: false, error: "oauth_failed" }), { status: 502, headers: { "Content-Type": "application/json", ...CORS } });
      var cres = await fetch(paypalBase(env) + "/v2/checkout/orders", {
        method: "POST",
        headers: { "Authorization": "Bearer " + ctok, "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "CAPTURE", purchase_units: [{ custom_id: cstore + ":" + ctickets, amount: { currency_code: "JPY", value: String(cyen) } }], payment_source: { paypal: { experience_context: { return_url: "https://example.com/ok", cancel_url: "https://example.com/cancel" } } } })
      });
      var cj = await cres.json().catch(function () { return null; });
      if (!cres.ok || !cj || !cj.id) return new Response(JSON.stringify({ ok: false, error: "order_create_failed" }), { status: 502, headers: { "Content-Type": "application/json", ...CORS } });
      var capprove = "";
      for (var i = 0; cj.links && i < cj.links.length; i++) { if (cj.links[i].rel === "payer-action" || cj.links[i].rel === "approve") { capprove = cj.links[i].href; break; } }
      return new Response(JSON.stringify({ ok: true, order_id: cj.id, approve_url: capprove, store: cstore, tickets: ctickets, yen: cyen }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
    }
    // 販売を止めている間は、代金も受け取らない(受け取ると、枚数を付けられない代金が残る)。
    if (path === "/billing/capture" && !ticketSalesOpen(env)) {
      return new Response(JSON.stringify({ ok: false, error: "sales_paused_pilot", message: "実証期間中のため、チケットは販売していません。代金は受け取っていません。" }), { status: 409, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
    }
    if (path === "/billing/capture" && env && env.PAYPAL_CLIENT_ID) {
      var pbody = await request.json().catch(function () { return null; });
      var poid = String(pbody && pbody.order_id || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
      if (!poid) return new Response(JSON.stringify({ ok: false, error: "need_order_id" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
      var ptok = await paypalAccessToken(env);
      if (!ptok) return new Response(JSON.stringify({ ok: false, error: "oauth_failed" }), { status: 502, headers: { "Content-Type": "application/json", ...CORS } });
      var pcres = await fetch(paypalBase(env) + "/v2/checkout/orders/" + poid + "/capture", {
        method: "POST",
        headers: { "Authorization": "Bearer " + ptok, "Content-Type": "application/json" },
        body: "{}"
      });
      var pcj = await pcres.json().catch(function () { return null; });
      var pstatus = pcj && pcj.status || null;
      return new Response(JSON.stringify({ ok: pstatus === "COMPLETED", status: pstatus }), { status: pcres.ok ? 200 : 502, headers: { "Content-Type": "application/json", ...CORS } });
    }
    if (path === "/billing/webhook" && env && env.PAYPAL_WEBHOOK_ID) {
      if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
        return new Response(JSON.stringify({ error: "paypal_not_configured" }), { status: 501, headers: { "Content-Type": "application/json", ...CORS } });
      }
      var praw = await request.text();
      var pevt;
      try { pevt = JSON.parse(praw); } catch (e) { return new Response("invalid json", { status: 400, headers: CORS }); }
      var pver = await paypalVerifyWebhook(env, request.headers, pevt);
      if (!pver.ok) return new Response(JSON.stringify({ error: "invalid_signature", detail: pver.reason || pver.status || null }), { status: 400, headers: { "Content-Type": "application/json", ...CORS } });
      if (pevt && pevt.event_type === "PAYMENT.CAPTURE.COMPLETED") {
        var pres = pevt.resource || {};
        var pparts = String(pres.custom_id || "").split(":");
        var pstore = String(pparts[0] || "").slice(0, 40);
        var pevtId = String(pevt.id || "").slice(0, 80);
        var pamount = pres.amount || {};
        var pwhy = !pstore || !/^[A-Za-z0-9._-]+$/.test(pstore) || pparts.length !== 2 ? "no_store"
          : pres.status !== "COMPLETED" ? "not_completed"
          : !pevtId ? "no_event_id"
          : notCreditable(env, pparts[1], pamount.currency_code, pamount.value) || (payIdOk(pres.id) ? null : "no_payment_id");
        if (pwhy) {
          // 署名は本物なので、PayPal には受け取ったと返す(返さないと、同じ通知が何日も来る)。枚数は付けない。
          console.error("[billing] paypal capture not credited: " + pwhy + " event " + pevtId);
          return new Response(JSON.stringify({ received: true, credited: false, why: pwhy }), { headers: { "Content-Type": "application/json", ...CORS } });
        }
        // 2026-12-31: 書けたのを見てから 200 を返す(前は waitUntil の後すぐ 200 を返し、書けなかった時に払った枚数が消えた)。
        return creditedAnswer(await creditTickets(pstore, Number(pparts[1]), pevtId, "paypal_capture", pres.id, env, { kind: "paypal_capture", id: pres.id }));
      }
      // 争いがこちらの勝ちか、買った人の取り下げで終わった: 取り消された代金がまた来た。取り消しの知らせが後から来ても、答えは同じ。
      if (pevt && pevt.event_type === "CUSTOMER.DISPUTE.RESOLVED") {
        var dres = pevt.resource || {}, dout = String((dres.dispute_outcome && dres.dispute_outcome.outcome_code) || ""), dtx = Array.isArray(dres.disputed_transactions) ? dres.disputed_transactions : [];
        if (dout !== "RESOLVED_SELLER_FAVOUR" && dout !== "CANCELED_BY_BUYER") return new Response(JSON.stringify({ received: true, taken: false, why: "not_won" }), { headers: { "Content-Type": "application/json", ...CORS } });
        // こちらの勝ちで枚数を自動で戻すのは、カード会社の争い(EXTERNAL)で、開いた時刻と終わった時刻の両方が在る時だけ。
        // PayPal の中の争いの取り下げは、代金が戻った印にならない(その後にカード会社の取り消しが来る事も在る)。戻っていない取り消しは /admin/prepaid の reversed_open に残り、人が PayPal の画面で確かめて /admin/settle で閉じる(枚数は台帳が戻す)。
        var dfrom = Date.parse(String(dres.create_time || "")), dend = Date.parse(String(pevt.create_time || ""));
        if (dres.dispute_channel !== "EXTERNAL" || !(dfrom > 0) || !(dend >= dfrom)) { console.error("[money_back] a dispute ended for us, but not one that says which reversal it was: look at /admin/prepaid. event:", String(pevt.id || "").slice(0, 80)); return new Response(JSON.stringify({ received: true, taken: false, why: dres.dispute_channel !== "EXTERNAL" ? "won_not_with_a_card_company" : "won_without_its_times" }), { headers: { "Content-Type": "application/json", ...CORS } }); }
        var dans = null;
        for (var di = 0; di < dtx.length && di < 20; di++) {
          var damt = (dtx.length === 1 ? dres.dispute_amount : dtx[di] && dtx[di].gross_amount) || {};   // 支払いが 2 つ以上の争いは、1 つずつの額で
          dans = await backAnswer({ what: "won", money_kind: "paypal_capture", money_id: dtx[di] && dtx[di].seller_transaction_id, back_id: String(dres.dispute_id || ""), dir: "in", from: dfrom, at: dend, yen: damt.value }, damt.currency_code, env, String(pevt.id || "").slice(0, 80));
          if (dans.status !== 200) return dans;
        }
        return dans || new Response(JSON.stringify({ received: true, taken: false, why: "no_payment_id" }), { headers: { "Content-Type": "application/json", ...CORS } });
      }
      // 返金(REFUNDED)の resource は返金そのもの。元の支払いは links の rel "up" に在る。REVERSED は支払いそのものの番号で来る事もある。
      if (pevt && (pevt.event_type === "PAYMENT.CAPTURE.REFUNDED" || pevt.event_type === "PAYMENT.CAPTURE.REVERSED")) {
        var bres = pevt.resource || {}, bup = null;
        for (var bi = 0; Array.isArray(bres.links) && bi < bres.links.length; bi++) if (bres.links[bi] && bres.links[bi].rel === "up") bup = /\/v2\/payments\/captures\/([A-Za-z0-9_-]{1,100})$/.exec(String(bres.links[bi].href || ""));
        var bamt = bres.amount || {}, brev = pevt.event_type === "PAYMENT.CAPTURE.REVERSED";
        if (!brev && /^(CANCELLED|FAILED)$/.test(String(bres.status || ""))) return new Response(JSON.stringify({ received: true, taken: false, why: "refund_not_made" }), { headers: { "Content-Type": "application/json", ...CORS } });
        return await backAnswer({ what: brev ? "reversal" : "back", money_kind: "paypal_capture", money_id: bup ? bup[1] : brev ? bres.id : null, back_id: bres.id, dir: "out", at: Date.parse(String(pevt.create_time || "")), yen: bamt.value }, bamt.currency_code, env, String(pevt.id || "").slice(0, 80));
      }
      return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json", ...CORS } });
    }
    if (path === "/billing/webhook") {
      if (!env || !env.STRIPE_WEBHOOK_SECRET) {
        return new Response(JSON.stringify({ error: "billing_not_configured" }), { status: 501, headers: { "Content-Type": "application/json", ...CORS } });
      }
      var raw = await request.text();
      var sigHeader = request.headers.get("Stripe-Signature");
      var okSig = await verifyStripeSig(raw, sigHeader, env.STRIPE_WEBHOOK_SECRET, 300);
      if (!okSig) return new Response("invalid signature", { status: 400, headers: CORS });
      var evt;
      try { evt = JSON.parse(raw); } catch (e) { return new Response("invalid json", { status: 400, headers: CORS }); }
      // livemode のみ。テストイベントで本番残高を動かさない。
      if (evt && evt.livemode !== true) return new Response(JSON.stringify({ received: true, ignored: "not_livemode" }), { headers: { "Content-Type": "application/json", ...CORS } });
      var type = evt && evt.type;
      var obj = (evt && evt.data && evt.data.object) || {};
      // 支払い完了イベントでのみチケット加算。store と枚数はメタデータから取る。
      // 2026-12-31: 後払い(コンビニ、銀行振込)は async_payment_succeeded で paid になる。同じ条件と同じ session の id で受ける。
      if ((type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") && obj.payment_status === "paid") {
        var store = String(obj.client_reference_id || (obj.metadata && obj.metadata.store_id) || "");
        if (!/^[A-Za-z0-9._-]{1,40}$/.test(store)) store = "";   // PayPal の道と同じ形で断る。字を消して別の店に付けない
        var ticketsText = String((obj.metadata && obj.metadata.tickets) || "");
        var evtId = String(evt.id || "").slice(0, 80);
        var swhy = !store ? "no_store" : notCreditable(env, ticketsText, obj.currency, obj.amount_total) || (payIdOk(obj.id) ? null : "no_payment_id");
        if (swhy) {
          console.error("[billing] stripe session not credited: " + swhy + " event " + evtId);
          return new Response(JSON.stringify({ received: true, credited: false, why: swhy }), { headers: { "Content-Type": "application/json", ...CORS } });
        }
        // 2026-12-31: 書けたのを見てから 200 を返す。二度付けは evtId と session の id の両方で止める(台帳の側)。
        if (!evtId) { console.error("[billing] stripe session not credited: no_event_id"); return new Response(JSON.stringify({ received: true, credited: false, why: "no_event_id" }), { headers: { "Content-Type": "application/json", ...CORS } }); }
        return creditedAnswer(await creditTickets(store, Number(ticketsText), evtId, "stripe_session", obj.id, env, payIdOk(obj.payment_intent) ? { kind: "stripe_intent", id: obj.payment_intent } : null));
      }
      // 返金は合計(amount_refunded)で来る。争いは、代金が引かれた時(created、funds_withdrawn)と、勝って戻った時(funds_reinstated、closed の won)。
      // warning_ で始まる状態は問い合わせだけで、代金は動いていない。
      var backId = String((evt && evt.id) || "").slice(0, 80);
      if (type === "charge.refunded") return await backAnswer({ what: "total", money_kind: "stripe_intent", money_id: obj.payment_intent, dir: "out", yen: obj.amount_refunded }, obj.currency, env, backId);
      // 返金 1 つずつの知らせ。失敗か取り消しになった返金は、買った人へ行っていない。
      if (["refund.created", "refund.updated", "refund.failed", "charge.refund.updated"].includes(type)) {
        var rdir = { succeeded: "out", pending: "out", failed: "in", canceled: "in" }[["succeeded", "pending", "failed", "canceled"].includes(obj.status) ? obj.status : "none"];
        if (rdir) return await backAnswer({ what: "refund", money_kind: "stripe_intent", money_id: obj.payment_intent, back_id: obj.id, dir: rdir, yen: obj.amount }, obj.currency, env, backId);
      }
      if (/^charge\.dispute\./.test(String(type)) && !/^warning_/.test(String(obj.status || ""))) {
        var dir = type === "charge.dispute.created" || type === "charge.dispute.funds_withdrawn" ? "out" : type === "charge.dispute.funds_reinstated" || (type === "charge.dispute.closed" && obj.status === "won") ? "in" : null;
        if (dir) return await backAnswer({ what: "back", money_kind: "stripe_intent", money_id: obj.payment_intent, back_id: obj.id, dir: dir, yen: obj.amount }, obj.currency, env, backId);
      }
      return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json", ...CORS } });
    }

    var pv = request.headers.get("MCP-Protocol-Version");
    if (pv && !SUPPORTED_VERSIONS.includes(pv)) return new Response("Unsupported MCP-Protocol-Version: " + pv, { status: 400, headers: CORS });

    var msg;
    if (path === "/report" && env && env.PDFGEN_SVC) {
      var rstore = url.searchParams.get("store") || "";
      // the service as the receipt and the log name it: at the open store only its own two, never a word a stranger made up
      var raskd = url.searchParams.get("service") || "report";
      if (sekiOpen(rstore) && !Object.prototype.hasOwnProperty.call(readServices(rstore), raskd)) raskd = null;
      // 2026-12-08: every answer below that the gateway gives before the gate carries a receipt (src/pregate.js).
      // At the open store it also names the line of the coverage log the request was written in, once there is one, and the last
      // line of every guarded store's log at that moment (src/seki_log.js readHeads).
      var pg = function (status, body, extra) {
        if (ropen && rlog && rlog.ok) body = Object.assign({}, body, { log: { store: rlog.store, utc_day: rlog.day, request_record_sha256: rlog.request_record, heads: rlog.heads || [] } });
        return pregateAnswer(env, status, body, Object.assign({ gateway: SERVER.version, cors: CORS, store: rstore, service: raskd, request_text: null }, extra || {}));
      };
      if (!rstore) return pg(400, { ok: false, error: "store_required" });
      var rtok = url.searchParams.get("t") || request.headers.get("x-store-token") || "";
      var ropen = sekiOpen(rstore); // 2026-12-29: the open store takes no token; its day has a count instead (src/seki_log.js openRoom)
      if (!ropen && !(await verifyStoreToken(env, rstore, rtok))) {
        return pg(401, { ok: false, error: "invalid_store_token" });
      }
      if (ropen) {
        var rroom = await sekiLogOpen(env, rstore, request.headers.get("CF-Connecting-IP"));
        if (!rroom) return pg(503, LOG_UNAVAILABLE);
        if (!rroom.ok) return pg(429, { ok: false, error: rroom.error, limit: rroom.limit, spent: 0, why: "the open store takes " + OPEN_LIMITS.calls_a_day + " calls a UTC day, " + OPEN_LIMITS.calls_a_day_from_one_address + " from one address; the door was not asked and this call is not in the log" });
      }
      // 2026-12 (coverage log, src/seki_log.js): for a guarded store every request that reaches the guarded branch is written
      // as a line before the door is asked, and every answer as a line before it is returned. The branch runs as a function
      // so that each of its answers passes through sekiLogAnswer below; rlog stays null for a store no door guards. The answers
      // above (no store, a store token not accepted) come before the guarded branch and are not logged.
      var rlog = null;
      var rlogUnavailable = function (b) { return pg(503, b); };
      var rres = await (async function () {
      // 2026-11-07: 本文は文字のまま受けてから読む。守られた店で中身が合わない時、log にこの本文の sha256 だけを出すため。
      // 2026-12-02: a store the door guards reads at most SEKI_BODY_MAX_BYTES of the body (src/seki.js). A longer body is
      // answered 413 before it is parsed, before the door is asked and before anything is spent; nothing is logged.
      var rtext = null;
      if (sekiGuarded(rstore)) {
        var rcap = null;
        try { rcap = await readBodyCapped(request, SEKI_BODY_MAX_BYTES); } catch (e) { rcap = null; }
        rlog = await sekiLogRequest(env, { store: rstore, ledgerStore: ledgerStoreId(rstore), service: raskd, cap: rcap, build: null });
        if (!rlog.ok) return rlogUnavailable(LOG_UNAVAILABLE);
        if (rcap && !rcap.ok) {
          return pg(413, { ok: false, error: "body_too_long", max_bytes: SEKI_BODY_MAX_BYTES, spent: 0, why: "the body of a call to a store a SEKI door guards is at most " + SEKI_BODY_MAX_BYTES + " bytes; the door was not asked and nothing was spent" });
        }
        rtext = rcap ? rcap.text : null;
      } else {
        rtext = await request.text().catch(function () { return null; });
      }
      var rpayload = null;
      try { rpayload = rtext === null ? null : JSON.parse(rtext); } catch (e) { rpayload = null; }
      if (!rpayload || typeof rpayload !== "object") {
        return pg(400, { ok: false, error: "bad_payload" }, { request_text: rtext });
      }
      var rservice = url.searchParams.get("service") || "report";
      var rmap = { "report": { op: "report", path: "/generate-meitsumori" }, "audit": { op: "audit", path: "/generate-estimate-audit" }, "compare": { op: "compare", path: "/generate-compare" } };
      // 2026-12-07: a read-only store (SEKI_READ_STORES) has the one service read, at price 0, with no hs-pdf-gen path;
      // the other services are not offered to it, and read is not offered to any other store
      // 2026-12-29: the open store has read and write (its contract allows the first and prohibits the second); neither runs anything
      if (sekiReadOnly(rstore)) rmap = readServices(rstore);
      var rcfg = rmap[rservice];
      if (!rcfg) return pg(400, { ok: false, error: "unknown_service", valid: Object.keys(rmap) }, { request_text: rtext });
      // 2026-10-10 SEKI: a store the door guards runs /report only after the door admitted this exact call (service,
      // store, the tickets it costs). Anything else is answered and nothing is spent. Other stores are untouched.
      var rseki = null;
      var rhasSeki = Object.prototype.hasOwnProperty.call(rpayload, "seki");
      if (sekiGuarded(rstore) && rstore !== ledgerStoreId(rstore)) {
        return pg(400, { ok: false, error: "store_id_not_canonical", why: "a guarded store is named only by its exact id; nothing was spent" }, { request_text: rtext });
      }
      if (sekiGuarded(rstore)) {
        // 2026-11-07: the payload that runs must be the payload the door is shown (seki.content), before the door is asked
        // and before anything is spent. Only the sha256 of the request body is logged, never the body.
        var rmatch = contentMatch(rpayload);
        if (!rmatch.ok) {
          console.log("seki content_mismatch request_sha256=" + (await sha256hex(rtext)));
          return pg(400, { ok: false, error: "content_mismatch", why: rmatch.why, spent: 0 }, { request_text: rtext });
        }
        // Tickets first, so the door does not admit a call that cannot be paid for (a read costs nothing).
        if (rcfg.path !== null) {
          var raf = await canAfford(rstore, rcfg.op, env);
          if (!raf.ok) return pg(402, { ok: false, error: "insufficient_tickets", need: raf.need, balance: raf.balance }, { request_text: rtext });
        }
        rseki = await sekiAsk(env, rstore, rservice, rcfg.path === null ? rcfg.price : PRICES[rcfg.op], rpayload.seki);
        if (!(await sekiLogDoor(env, rlog, rseki))) return rlogUnavailable(LOG_UNAVAILABLE);
        // the door's own refusal is the door's answer and passes as it is; a door that is not bound, does not answer or does
        // not hold the store is answered by the gateway itself (src/seki.js closed()), before the gate, with a receipt
        if (!rseki.ok && rseki.by_gateway === true) return pg(rseki.status, rseki.body, { request_text: rtext, headers: sekiHeaders(rseki) });
        // 2026-12-29: the open store's answer, an admit or a refusal: the door's signed record and the log's line, signed by the gateway
        if (ropen) return pg(rseki.ok ? 200 : rseki.status, openBody(rseki), { request_text: rtext, headers: sekiHeaders(rseki), schema: OPEN_ANSWER_SCHEMA });
        if (!rseki.ok) return new Response(JSON.stringify(rseki.body), { status: rseki.status, headers: { "Content-Type": rseki.content_type, ...sekiHeaders(rseki), ...CORS } });
        // a read: the door's admit is the answer; nothing is spent and nothing else runs
        if (rcfg.path === null) {
          return new Response(JSON.stringify({ ok: true, decision: rseki.decision, reasons: rseki.reasons || [], admission_sha256: rseki.admission_sha256, record_sha256: rseki.record_sha256 || null,
            published: rseki.published || null, spent: 0, ...(inputR(rseki.input_r_b64) ? { input_r_b64: rseki.input_r_b64 } : {}) }), { status: 200, headers: { "Content-Type": "application/json", ...sekiHeaders(rseki), ...CORS } });
        }
      } else if (rhasSeki) {
        return pg(400, { ok: false, error: "no_seki_door_for_this_store", why: "the seki member is read only for a store a SEKI door guards; nothing was spent" }, { request_text: rtext });
      }
      if (rhasSeki) delete rpayload.seki;
      var rrid = requestId();
      var rsp = await spend(rstore, rcfg.op, env, rrid);
      if (!rsp.ok) {
        return pg(402, { ok: false, error: "insufficient_tickets", need: rsp.need, balance: rsp.balance }, { request_text: rtext });
      }
      if (rlog) rlog.spent = rrid;
      try {
        var rheaders = { "Content-Type": "application/json" };
        var rurl = "https://pdfgen.internal" + rcfg.path;
        // 2026-10-08: hs-pdf-gen の生成系の入口は X-PDF-Token が要る。
        if (env.PDFGEN_TOKEN) rheaders["X-PDF-Token"] = env.PDFGEN_TOKEN;
        if ((rservice === "audit" || rservice === "compare") && env.HS_AUDIT_TOKEN) {
          // 2026-09-10 同じ秘密をヘッダと URL の両方に載せていた。受け手
          // (hs-pdf-gen の hsHandleEstimateAudit ほか)は X-HS-TOKEN を先に見るので、
          // query 側は最初から要らんかった。要らんもんが、有料レポートを出すたびに
          // 生きた鍵を URL 文字列にしていた。ヘッダは読まれて消える。URL は残る。
          // 呼び手を先に閉める。受け手の query 受け口は、呼び手がゼロになってから。
          rheaders["X-HS-TOKEN"] = env.HS_AUDIT_TOKEN;
        }
        var pres = await env.PDFGEN_SVC.fetch(rurl, {
          method: "POST",
          headers: rheaders,
          body: JSON.stringify(rpayload)
        });
        if (!pres.ok) {
          await refund(rstore, env, rrid);
          return new Response(JSON.stringify({ ok: false, error: "pdf_gen_failed", status: pres.status, refunded: true }), { status: 502, headers: { "Content-Type": "application/json", ...CORS } });
        }
        var pdfBuf = await pres.arrayBuffer();
        return new Response(pdfBuf, { status: 200, headers: { "Content-Type": "application/pdf", "X-Tickets-Spent": String(rsp.spent), "X-Balance-After": String(rsp.balance_after), ...sekiHeaders(rseki), ...CORS } });
      } catch (e) {
        await refund(rstore, env, rrid);
        return new Response(JSON.stringify({ ok: false, error: "pdf_gen_unreachable", detail: String(e && e.message || e), refunded: true }), { status: 502, headers: { "Content-Type": "application/json", ...CORS } });
      }
      })();
      return rlog ? sekiLogAnswer(env, rlog, rres, function (rid) { return refund(rstore, env, rid); }, rlogUnavailable) : rres;
    }

    try { msg = await request.json(); } catch (e) { return rpcErr(null, -32700, "Parse error"); }

    var hasId = msg && Object.prototype.hasOwnProperty.call(msg, "id") && msg.id != null;
    var isResponse = msg && (("result" in msg) || ("error" in msg)) && !msg.method;
    var isNotification = msg && msg.method && !hasId;
    if (isResponse || isNotification) return new Response(null, { status: 202, headers: CORS });

    var id = msg && msg.id;
    var rpcMethod = msg && msg.method;
    var params = msg && msg.params;

    if (rpcMethod === "initialize") {
      var req = params && params.protocolVersion;
      var negotiated = SUPPORTED_VERSIONS.includes(req) ? req : DEFAULT_VERSION;
      return rpc(id, {
        protocolVersion: negotiated,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: "業種を判定して専門ディレクトリへ検証つきで取り次ぐゲートウェイ。通る取引は台帳に刻まれ再計算で検証できる。"
      });
    }
    if (rpcMethod === "ping") return rpc(id, {});
    if (rpcMethod === "tools/list") return rpc(id, { tools: TOOLS });
    if (rpcMethod === "tools/call") {
      var storeId = url.searchParams.get("store");
      // SEKI の門が守る店は /report でしか使えない。MCP の tools/call は門に聞かないので、何も呼ばず何も使わずに断る
      // (監査 2026-10-10 F1: gateway_ask が門を通らずに守られた店のチケットを 1 枚減らしていた。別名も sekiGuarded が畳んで見る)。
      if (storeId && sekiGuarded(storeId)) {
        var _sg = { ok: false, reason: "seki_guarded_store", spent: 0, message: "この店は SEKI の門が守っています。/report に門への申請(seki)を付けて呼んでください。何も使っていません。" };
        return rpc(id, { content: [{ type: "text", text: JSON.stringify(_sg) }], structuredContent: _sg });
      }
      if (storeId && env && env.TICKETS_KV) {
        var _stok = url.searchParams.get("t") || request.headers.get("x-store-token") || "";
        if (!(await verifyStoreToken(env, storeId, _stok))) {
          var _deny = { ok: false, reason: "invalid_store_token", message: "店のトークンが不正です。" };
          return rpc(id, { content: [{ type: "text", text: JSON.stringify(_deny) }], structuredContent: _deny });
        }
      }
      var name = params && params.name;
      var out = await runTool(name, params && params.arguments || {}, storeId, env);
      if (out === null) return rpcErr(id, -32602, "Unknown tool: " + name);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
    }
    return rpcErr(id, -32601, "Method not found: " + rpcMethod);
  }
};

export { TicketLedgerDO, SekiLogDO };
