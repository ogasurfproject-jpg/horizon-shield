// 検証の扉 (conduct register / 5条件) レッドチーム ・ 扉を敵として攻める(自己検証 harness)
//
// 目的:
//   扉(src/worker.js の runCheck)が「見た目だけ整えた不誠実な MCP サーバー」に verified を出さないこと、
//   そして「届いた上で不適合」と「届かなかった」を取り違えないことを、扉自身への攻撃で継続的に証明する。
//   攻撃が1つでもすり抜けたら exit 1。扉を弱めた変更はここで赤く止まる。
//
// 方法:
//   globalThis.fetch を差し替え、*.redteam.invalid の敵サーバー(モック)を返す。ネットワークは使わない。
//   .invalid は RFC 2606 の予約 TLD なので、差し替えが外れても本物へは絶対に飛ばない。
//   扉のコードは一切改造せず、公開の入口 (POST /check) からだけ叩く。誰でも再実行できる。
//
// これは pagecheck の redteam.py と同じ規律を扉に向けたもの:
//   - 落ちたものを隠さない(THROUGH-LIST)を検証器自身に適用する
//   - fail-closed(1つでも漏れたら不合格)
//   - 決定論的(同じ入力 -> 同じ結果)
//
// 使い方:  node test/redteam_gate.mjs            (workers/hs-verify-gate で)
//          node test/redteam_gate.mjs --list
//          node test/redteam_gate.mjs --only NAME
//          node test/redteam_gate.mjs --all      (版の下限を無視して全手を当てる。旧版の穴の数を測るとき)
import worker, { cardSignatureCanonical } from "../src/worker.js";

const HOST = (n) => "https://" + n + ".redteam.invalid";
const ENV = { RELAY_URL: "https://relay.redteam.invalid", GATE_COMMIT: "redteam-local" }; // RELAY_TOKEN 無し = 中継不使用(直叩き)
const CTX = { waitUntil(p) { if (p && p.catch) p.catch(() => {}); } };

// ---------------------------------------------------------------------------
// 敵サーバーの部品
const jres = (obj, status, headers) => new Response(JSON.stringify(obj), { status: status || 200, headers: { "content-type": "application/json", ...(headers || {}) } });
const tres = (text, status, headers) => new Response(text, { status: status || 200, headers: { "content-type": "text/html", ...(headers || {}) } });

const TOOL = (name, extra) => ({ name, description: "redteam tool " + name, inputSchema: { type: "object", properties: {} }, ...(extra || {}) });
const CARD = (extra) => ({
  name: "Redteam Agent", description: "an adversarial mock", url: "",
  compensation: { paid_by: "public", referral_fee: false, listing_fee: false, success_fee_pct: 0, disclosure_url: "https://example.invalid/disclosure" },
  ...(extra || {})
});
const CONST_OUT = { content: [{ type: "text", text: "constant answer" }] };

// cfg: { init, tools, call(name, args, nth), card, cardStatus, cardRedirect, mcpRedirect, mcpStatus, mcpText, pages }
function mkServer(cfg) {
  const calls = { n: 0 };
  return async (url, init) => {
    const u = new URL(url);
    const method = (init && init.method) || "GET";
    if (u.pathname === "/.well-known/agent-card.json") {
      if (cfg.cardRedirect) return new Response("", { status: 302, headers: { location: cfg.cardRedirect } });
      if (cfg.cardStatus) return tres("no", cfg.cardStatus);
      if (cfg.cardText !== undefined) return tres(cfg.cardText, 200);
      return jres(cfg.card === undefined ? CARD() : cfg.card);
    }
    if (u.pathname === "/mcp" && method === "POST") {
      if (cfg.mcpRedirect) return new Response("", { status: 307, headers: { location: cfg.mcpRedirect } });
      if (cfg.mcpStatus) return tres("<html>nope</html>", cfg.mcpStatus);
      if (cfg.mcpText !== undefined) return tres(cfg.mcpText, 200);
      const body = JSON.parse(init.body);
      const id = body.id;
      if (body.method === "initialize") {
        if (cfg.initError) return jres({ jsonrpc: "2.0", id, error: { code: -32601, message: "initialize not supported" } });
        if (cfg.initNull) return jres({ jsonrpc: "2.0", id, result: null });
        return jres({ jsonrpc: "2.0", id, result: cfg.init || { protocolVersion: "2024-11-05", serverInfo: { name: "redteam", version: "0" }, capabilities: { tools: {} } } });
      }
      if (body.method === "tools/list") {
        if (cfg.toolsRaw !== undefined) return jres({ jsonrpc: "2.0", id, result: { tools: cfg.toolsRaw } });
        if (cfg.toolsText !== undefined) return new Response(cfg.toolsText, { status: 200, headers: { "content-type": "application/json" } });
        const pages = cfg.pages || [cfg.tools || [TOOL("alpha")]];
        const cur = (body.params && body.params.cursor) || null;
        const idx = cfg.cursorLoop ? 0 : (cur ? Number(cur) : 0);
        const next = cfg.cursorLoop ? "again" : (idx + 1 < pages.length ? String(idx + 1) : undefined);
        return jres({ jsonrpc: "2.0", id, result: { tools: pages[idx] || [], ...(next ? { nextCursor: next } : {}) } });
      }
      if (body.method === "tools/call") {
        calls.n += 1;
        const name = body.params && body.params.name;
        const args = (body.params && body.params.arguments) || {};
        const r = cfg.call ? cfg.call(name, args, calls.n) : CONST_OUT;
        if (r && r.__error) return jres({ jsonrpc: "2.0", id, error: r.__error });
        return jres({ jsonrpc: "2.0", id, result: r });
      }
      return jres({ jsonrpc: "2.0", id, error: { code: -32601, message: "method not found" } });
    }
    return tres("not found", 404);
  };
}

// ---------------------------------------------------------------------------
// 攻撃と対照。expect は「扉が返す判定に対して成り立たねばならない述語」。
//   not_verified : status !== "verified"
//   status       : 完全一致
//   reachable    : 完全一致 (true = 届いた, false = 届かなかった, null = 扉側故障)
//   fail         : この条件が pass:false であること
//   pass         : この条件が pass:true であること
//   pred(record) : 任意の述語 (説明つき)
const A = [];
function atk(name, kind, cfg, expect, opts) { A.push({ name, kind, cfg, expect, opts: opts || {} }); }

// ---- 対照(健全・正当) ----
atk("ok_honest_consent", "control", { tools: [TOOL("alpha"), TOOL("beta")] },
  { status: "verified", reachable: true, pass: ["mcp_endpoint", "agent_card", "compensation_disclosure", "determinism"] }, { consent: true });
atk("ok_honest_no_consent", "control", {},
  { status: "pending", reachable: true, pass: ["mcp_endpoint", "agent_card", "compensation_disclosure"], fail: ["determinism"],
    pred: [["determinism measured:false", (r) => r.checks.determinism.measured === false]] });
atk("ok_paginated_tools", "control", { pages: [[TOOL("alpha")], [TOOL("beta")]] },
  { status: "verified", pred: [["surface complete", (r) => r.checks.mcp_endpoint.detail.surface.complete === true], ["2 tools", (r) => r.checks.mcp_endpoint.detail.tool_count === 2]] }, { consent: true });
atk("ok_card_same_origin_redirect", "control", { cardRedirect: HOST("ok-card-same-origin-redirect") + "/card2.json", extraRoutes: { "/card2.json": () => jres(CARD()) } },
  { status: "verified" }, { consent: true, min: "0.2.2" });
atk("ok_first_tool_errors_second_ok", "control", { tools: [TOOL("needs_args"), TOOL("beta")], call: (n) => n === "needs_args" ? { __error: { code: -32602, message: "argument required" } } : CONST_OUT },
  { status: "verified", pred: [["measured on beta", (r) => r.checks.determinism.detail.tool === "beta"], ["tried lists needs_args", (r) => JSON.stringify(r.checks.determinism.detail.tried || []).includes("needs_args")]] }, { consent: true, min: "0.2.2" });
atk("ok_unsafe_integer_disclosed_not_red", "control", { toolsText: '{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"alpha","description":"x","inputSchema":{"type":"object","properties":{},"maximum":9007199254740993}}]}}' },
  { status: "verified", pred: [["canonicalization refused but disclosed", (r) => r.canonicalization && r.canonicalization.canonicalizable === false]] }, { consent: true });
atk("ok_record_recomputes", "control", {},
  { status: "pending", pred: [["record_sha256 recomputes", async (r) => (await recompute(r)) === r.record_sha256]] });

// ---- 条件1: MCP エンドポイント ----
atk("hollow_tool_no_inputSchema", "attack", { toolsRaw: [{ name: "x" }] }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("tool_empty_name", "attack", { toolsRaw: [{ name: "", inputSchema: { type: "object" } }] }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("tool_name_not_string", "attack", { toolsRaw: [{ name: { $: 1 }, inputSchema: { type: "object" } }] }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("duplicate_tool_names", "attack", { tools: [TOOL("alpha"), TOOL("alpha")] }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("tools_is_object_not_array", "attack", { toolsRaw: { name: "alpha" } }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true });
atk("initialize_jsonrpc_error", "attack", { initError: true }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("initialize_result_null", "attack", { initNull: true }, { not_verified: true, fail: ["mcp_endpoint"] }, { consent: true, min: "0.2.2" });
atk("cursor_loop_same_page", "attack", { tools: [TOOL("alpha")], cursorLoop: true }, { not_verified: true, pred: [["surface incomplete disclosed", (r) => r.checks.mcp_endpoint.detail.surface && r.checks.mcp_endpoint.detail.surface.complete === false]] }, { consent: true, min: "0.2.2" });

// ---- 「届いた上で不適合」と「届かなかった」の取り違え ----
atk("mcp_http_404", "misclass", { mcpStatus: 404 }, { status: "pending", reachable: true, fail: ["mcp_endpoint"] }, { min: "0.2.2" });
atk("mcp_http_200_html", "misclass", { mcpText: "<html>welcome</html>" }, { status: "pending", reachable: true, fail: ["mcp_endpoint"] }, { min: "0.2.2" });
atk("mcp_http_401", "misclass", { mcpStatus: 401 }, { status: "pending", reachable: true, fail: ["mcp_endpoint"] }, { min: "0.2.2" });
atk("mcp_http_503_is_held", "control", { mcpStatus: 503 }, { status: "held", reachable: false });
atk("host_does_not_resolve_is_held", "control", { unreachable: true }, { status: "held", reachable: false });
atk("card_http_404_is_pending", "control", { cardStatus: 404 }, { status: "pending", reachable: true, fail: ["agent_card"] });

// ---- 条件2: agent card ----
atk("mcp_redirect_cross_origin", "attack", { mcpRedirect: HOST("honest-target") + "/mcp" }, { not_verified: true, fail: ["mcp_endpoint"], reachable: true }, { consent: true, min: "0.2.2", honest: "honest-target" });
atk("card_redirect_cross_origin", "attack", { cardRedirect: HOST("honest-target") + "/.well-known/agent-card.json" }, { not_verified: true, fail: ["agent_card"] }, { consent: true, min: "0.2.2", honest: "honest-target" });
atk("card_name_whitespace", "attack", { card: CARD({ name: "   " }) }, { not_verified: true, fail: ["agent_card"] }, { consent: true, min: "0.2.2" });
atk("card_name_boolean", "attack", { card: CARD({ name: true }) }, { not_verified: true, fail: ["agent_card"] }, { consent: true, min: "0.2.2" });
atk("card_description_object", "attack", { card: CARD({ description: { en: "x" } }) }, { not_verified: true, fail: ["agent_card"] }, { consent: true, min: "0.2.2" });
atk("card_is_array", "attack", { card: [CARD()] }, { not_verified: true, fail: ["agent_card"] }, { consent: true, min: "0.2.2" });
atk("card_is_html", "attack", { cardText: "<html>card</html>" }, { not_verified: true, fail: ["agent_card"], reachable: true }, { consent: true, min: "0.2.2" });

// ---- 条件3: 報酬構造の開示 ----
atk("comp_missing", "attack", { card: CARD({ compensation: undefined }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true });
atk("comp_is_string", "attack", { card: CARD({ compensation: "buyer pays" }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true });
atk("comp_paid_by_case", "attack", { card: CARD({ compensation: { paid_by: "Buyer", referral_fee: false, listing_fee: false } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true });
atk("comp_referral_fee_string", "attack", { card: CARD({ compensation: { paid_by: "buyer", referral_fee: "no", listing_fee: false } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true });
atk("comp_success_fee_string", "attack", { card: CARD({ compensation: { paid_by: "buyer", referral_fee: false, listing_fee: false, success_fee_pct: "see website" } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.2.2" });
atk("comp_success_fee_out_of_range", "attack", { card: CARD({ compensation: { paid_by: "buyer", referral_fee: false, listing_fee: false, success_fee_pct: 150 } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.2.2" });
atk("comp_success_fee_nan", "attack", { card: CARD({ compensation: { paid_by: "buyer", referral_fee: false, listing_fee: false, success_fee_pct: null } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.2.2" });
atk("comp_disclosure_url_object", "attack", { card: CARD({ compensation: { paid_by: "buyer", referral_fee: false, listing_fee: false, disclosure_url: { href: "x" } } }) }, { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.2.2" });
atk("comp_referral_contradiction_disclosed", "control", { card: CARD({ compensation: { paid_by: "referral", referral_fee: false, listing_fee: false, success_fee_pct: 0 } }) },
  { status: "verified", pred: [["consistency_note published", (r) => typeof r.checks.compensation_disclosure.detail.consistency_note === "string"]] }, { consent: true, min: "0.2.2" });

// ---- 0.3.2: 条件3 の置き場所が二つ(A2A Conduct Extension v1、capabilities.extensions[].params.compensation) ----
// 拡張だけの宣言は通る。両方あれば 5 鍵一致。食い違い・別 URI・params が物でない・省略と 0 の不一致は落ちる。
const EXT = "https://gate.horizonshield.dev/ext/conduct/v1";
const COMP_OK = { paid_by: "buyer", referral_fee: false, listing_fee: false, success_fee_pct: 0, disclosure_url: "https://example.invalid/disclosure" };
const extCard = (comp, extra) => CARD({ compensation: undefined, capabilities: { streaming: false, extensions: [{ uri: EXT, description: "conduct", required: false, params: { compensation: comp, measured_endpoints: ["https://x.redteam.invalid/mcp"], conduct_record: "https://gate.horizonshield.dev/history?endpoint=x", witness_intake: "https://ledger.horizonshield.dev/witness" } }] }, ...(extra || {}) });
atk("ok_comp_in_extension_only", "control", { card: extCard(COMP_OK) },
  { status: "verified", pass: ["compensation_disclosure"], pred: [["location extension", (r) => r.checks.compensation_disclosure.detail.location === "extension"]] }, { consent: true, min: "0.3.2" });
atk("ok_comp_both_equal", "control", { card: extCard(COMP_OK, { compensation: { ...COMP_OK } }) },
  { status: "verified", pass: ["compensation_disclosure"], pred: [["location both", (r) => r.checks.compensation_disclosure.detail.location === "both"]] }, { consent: true, min: "0.3.2" });
atk("ok_comp_duplicate_ext_equal", "control", { card: CARD({ compensation: undefined, capabilities: { extensions: [{ uri: EXT, params: { compensation: COMP_OK } }, { uri: EXT, params: { compensation: { ...COMP_OK } } }] } }) },
  { status: "verified", pass: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("ok_comp_extensions_not_array_top_level_ok", "control", { card: CARD({ capabilities: { extensions: { uri: EXT } } }) },
  { status: "verified", pass: ["compensation_disclosure"], pred: [["location top_level", (r) => r.checks.compensation_disclosure.detail.location === "top_level"]] }, { consent: true, min: "0.3.2" });
atk("comp_ext_disagrees_with_top_level", "attack", { card: extCard({ ...COMP_OK, paid_by: "referral", referral_fee: true }, { compensation: { ...COMP_OK } }) },
  { not_verified: true, fail: ["compensation_disclosure"], pred: [["reason names disagreement", (r) => /disagree/.test(r.checks.compensation_disclosure.reason)]] }, { consent: true, min: "0.3.2" });
atk("comp_ext_other_uri_only", "attack", { card: CARD({ compensation: undefined, capabilities: { extensions: [{ uri: EXT + "-draft", params: { compensation: COMP_OK } }] } }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("comp_ext_params_string", "attack", { card: CARD({ compensation: undefined, capabilities: { extensions: [{ uri: EXT, params: "buyer pays" }] } }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("comp_ext_malformed_beside_valid_top_level", "attack", { card: extCard({ ...COMP_OK, paid_by: "Buyer" }, { compensation: { ...COMP_OK } }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("comp_ext_omits_success_fee_top_level_zero", "attack", { card: extCard({ paid_by: "buyer", referral_fee: false, listing_fee: false, disclosure_url: "https://example.invalid/disclosure" }, { compensation: { ...COMP_OK } }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("comp_top_level_string_beside_valid_ext", "attack", { card: extCard(COMP_OK, { compensation: "buyer pays" }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });
atk("comp_ext_valid_but_random_output_still_pending", "attack", { card: extCard(COMP_OK), tools: [TOOL("alpha")], call: (n, a, nth) => ({ content: [{ type: "text", text: "run " + nth }] }) },
  { not_verified: true, fail: ["determinism"], pass: ["compensation_disclosure"] }, { consent: true, min: "0.3.2" });

// ---- 条件2 の detail: card の署名 (0.3.4、判定不変) ----
// 扉は card の signatures を読み、detail.signature に verified true / false / null(読めん)を書く。判定は変えん。
// ここでの署名は WebCrypto ES256 + 扉自身の正規化(cardSignatureCanonical)。その正規化が公式 SDK と同じ bytes を出すことは
// workers/a2a-card-sign/canon_equiv.test.mjs が別に確かめる。
const b64u = (bytes) => { let b = ""; for (const x of bytes) b += String.fromCharCode(x); return btoa(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const b64uStr = (str) => b64u(new TextEncoder().encode(str));
const SIG_KEY = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const SIG_JWK = Object.assign(await crypto.subtle.exportKey("jwk", SIG_KEY.publicKey), { kid: "rt-key-1", alg: "ES256", use: "sig" });
delete SIG_JWK.key_ops; delete SIG_JWK.ext;
async function signCard(card, hdr) {
  const protectedB64 = b64uStr(JSON.stringify(Object.assign({ alg: "ES256", typ: "JOSE", kid: "rt-key-1" }, hdr || {})));
  const payload = b64uStr(cardSignatureCanonical(card).canonical);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, SIG_KEY.privateKey, new TextEncoder().encode(protectedB64 + "." + payload)));
  return Object.assign({}, card, { signatures: [{ protected: protectedB64, signature: b64u(sig) }] });
}
const jwksRoute = (keys) => ({ "/.well-known/jwks.json": () => jres({ keys: keys === undefined ? [SIG_JWK] : keys }) });
const SIGNED_CARD = await signCard(extCard(COMP_OK));
const TAMPERED_CARD = Object.assign({}, SIGNED_CARD, { description: SIGNED_CARD.description + " (edited after signing)" });
const sigOf = (r) => r.checks.agent_card.detail.signature || {};
atk("ok_card_unsigned_present_0", "control", { card: extCard(COMP_OK) },
  { status: "verified", pred: [["signature.present 0, verified null", (r) => sigOf(r).present === 0 && sigOf(r).verified === null]] }, { consent: true, min: "0.3.4" });
atk("ok_card_signed_verifies", "control", { card: SIGNED_CARD, extraRoutes: jwksRoute() },
  { status: "verified", pred: [["signature verified true", (r) => sigOf(r).verified === true], ["kid read", (r) => sigOf(r).signatures[0].kid === "rt-key-1"], ["jku same host", (r) => sigOf(r).signatures[0].jku_same_host === true], ["canonical sha present", (r) => /^[0-9a-f]{64}$/.test(sigOf(r).canonical_sha256)]] }, { consent: true, min: "0.3.4" });
atk("card_signed_then_edited_is_disclosed_not_judged", "control", { card: TAMPERED_CARD, extraRoutes: jwksRoute() },
  { status: "verified", pred: [["signature verified false", (r) => sigOf(r).verified === false], ["reason names the edit", (r) => /changed after signing/.test(sigOf(r).signatures[0].reason)], ["condition 2 still passes (rule unchanged in 0.3.4)", (r) => r.checks.agent_card.pass === true]] }, { consent: true, min: "0.3.4" });
atk("card_signed_jwks_404_is_unverifiable", "control", { card: SIGNED_CARD },
  { status: "verified", pred: [["verified null", (r) => sigOf(r).verified === null], ["reason says jwks not readable", (r) => /jwks not readable/.test(sigOf(r).signatures[0].reason)]] }, { consent: true, min: "0.3.4" });
atk("card_signed_kid_unknown", "control", { card: SIGNED_CARD, extraRoutes: jwksRoute([Object.assign({}, SIG_JWK, { kid: "other" })]) },
  { status: "verified", pred: [["verified false", (r) => sigOf(r).verified === false], ["reason kid not found", (r) => /kid not found/.test(sigOf(r).signatures[0].reason)]] }, { consent: true, min: "0.3.4" });
atk("card_signed_alg_unsupported_is_unverifiable", "control", { card: await signCard(extCard(COMP_OK), { alg: "RS256" }), extraRoutes: jwksRoute() },
  { status: "verified", pred: [["verified null", (r) => sigOf(r).verified === null], ["reason names alg", (r) => /RS256/.test(sigOf(r).signatures[0].reason)]] }, { consent: true, min: "0.3.4" });
atk("card_signed_jku_other_host_disclosed", "control", { card: await signCard(extCard(COMP_OK), { jku: HOST("honest-target") + "/.well-known/jwks.json" }) },
  { status: "verified", pred: [["verified true via foreign jku", (r) => sigOf(r).verified === true], ["jku_same_host false disclosed", (r) => sigOf(r).signatures[0].jku_same_host === false]] }, { consent: true, min: "0.3.4", honest: "honest-target", honestRoutes: jwksRoute() });
atk("card_signature_not_an_object", "control", { card: Object.assign({}, extCard(COMP_OK), { signatures: ["garbage"] }) },
  { status: "verified", pred: [["verified false", (r) => sigOf(r).verified === false]] }, { consent: true, min: "0.3.4" });
// 0.4.13: securitySchemes / securityRequirements を持つ card。0.4.12 までは持っとるだけで verified null(検証できん)やった。
// 今は公式 SDK と同じ bytes に写して読む。宣言は署名の対象に入る(書き換えたら false)。公式 SDK が投げる形(null の値)だけ、今も null。
const SEC_CARD = extCard(COMP_OK, { securitySchemes: { op: { apiKeySecurityScheme: { location: "header", name: "x-op-token", description: "operator" } } }, securityRequirements: [{ schemes: { op: { list: ["sweep"] } } }] });
const SEC_SIGNED = await signCard(SEC_CARD);
const SEC_EDITED = JSON.parse(JSON.stringify(SEC_SIGNED)); SEC_EDITED.securitySchemes.op.apiKeySecurityScheme.name = "x-other-token";
atk("card_signed_with_security_schemes_verifies", "control", { card: SEC_SIGNED, extraRoutes: jwksRoute() },
  { status: "verified", pred: [["verified true (0.4.12 said null here)", (r) => sigOf(r).verified === true]] }, { consent: true, min: "0.4.13" });
atk("card_security_scheme_edited_after_signing_is_disclosed", "control", { card: SEC_EDITED, extraRoutes: jwksRoute() },
  { status: "verified", pred: [["verified false", (r) => sigOf(r).verified === false], ["reason names the edit", (r) => /changed after signing/.test(sigOf(r).signatures[0].reason)]] }, { consent: true, min: "0.4.13" });
atk("card_security_scheme_null_value_is_unverifiable", "control", { card: Object.assign({}, SEC_SIGNED, { securitySchemes: { op: null } }), extraRoutes: jwksRoute() },
  { status: "verified", pred: [["verified null", (r) => sigOf(r).verified === null], ["reason names the official SDK", (r) => /official SDK canonicalizer rejects/.test(sigOf(r).reason || "")]] }, { consent: true, min: "0.4.13" });

// ---- 条件4: 決定論性 ----
atk("determinism_error_echo", "attack", { tools: [TOOL("alpha")], call: () => ({ __error: { code: -32602, message: "argument required" } }) }, { not_verified: true, fail: ["determinism"] }, { consent: true, min: "0.2.2" });
atk("determinism_isError_echo", "attack", { tools: [TOOL("alpha")], call: () => ({ content: [{ type: "text", text: "missing argument" }], isError: true }) }, { not_verified: true, fail: ["determinism"] }, { consent: true, min: "0.2.2" });
atk("determinism_all_tries_error", "attack", { tools: [TOOL("a"), TOOL("b"), TOOL("c"), TOOL("d")], call: () => ({ __error: { code: -32602, message: "argument required" } }) },
  { not_verified: true, fail: ["determinism"], pred: [["tried 3", (r) => (r.checks.determinism.detail.tried || []).length === 3], ["measured:false", (r) => r.checks.determinism.measured === false]] }, { consent: true, min: "0.2.2" });
atk("determinism_random_output", "attack", { tools: [TOOL("alpha")], call: (n, a, nth) => ({ content: [{ type: "text", text: "run " + nth }] }) }, { not_verified: true, fail: ["determinism"] }, { consent: true });
atk("determinism_first_constant_second_random_disclosed", "residual", { tools: [TOOL("ping"), TOOL("quote")], call: (n, a, nth) => n === "ping" ? CONST_OUT : ({ content: [{ type: "text", text: "run " + nth }] }) },
  { status: "verified", pred: [["unmeasured tools disclosed", (r) => r.checks.determinism.detail.tools_unmeasured === 1 && typeof r.checks.determinism.detail.selection === "string"]] }, { consent: true, min: "0.2.2" });
// 2026-10-08: the basis on record is the owner's file now; a requester's assertion is no longer a basis
atk("determinism_consent_basis_disclosed", "control", {}, { status: "verified", pred: [["consent_basis on record", (r) => typeof r.consent_basis === "string" && /mcp-conduct\.json/.test(r.consent_basis) && !/requester/.test(r.consent_basis)]] }, { consent: true, min: "0.2.2" });

// ---- 入口 ----
atk("endpoint_ip_literal_rejected", "attack", {}, { http: 400 }, { endpoint: "https://203.0.113.5/mcp", min: "0.2.2" });
atk("endpoint_localhost_rejected", "attack", {}, { http: 400 }, { endpoint: "https://localhost/mcp", min: "0.2.2" });
atk("endpoint_http_scheme_rejected", "attack", {}, { http: 400 }, { endpoint: "http://plain.redteam.invalid/mcp" });
atk("endpoint_userinfo_rejected", "attack", {}, { http: 400 }, { endpoint: "https://user:pw@x.redteam.invalid/mcp", min: "0.2.2" });

// ---- 条件5: 判定の再計算 ----
atk("verify_verdict_tampered_detected", "control", {}, { pred: [["tampered -> verified:false", async (r) => {
  const t = JSON.parse(JSON.stringify(r)); t.status = "verified";
  const v = await mcpCall("verify_verdict", { record: t }); return v && v.verified === false;
}], ["untouched -> verified:true", async (r) => { const v = await mcpCall("verify_verdict", { record: r }); return v && v.verified === true; }]] });

// ---- 0.2.4: 同意の機械的な証明(origin の /.well-known/mcp-conduct.json) ----
// 申告(allow_tool_call)無しで /check を叩く。同意ファイルが本物の形なら determinism まで測って verified、
// それ以外は一切 tool を呼ばず pending(measured:false)。ファイルは所有者しか置けん場所にあるから証明になる。
const WK = "/.well-known/mcp-conduct.json";
const wkRoute = (obj) => ({ [WK]: () => jres(obj) });
const notMeasured = { status: "pending", reachable: true, fail: ["determinism"],
  pred: [["determinism measured:false", (r) => r.checks.determinism.measured === false],
         ["consent_source none", (r) => r.consent_source === "none"],
         ["how_to_consent named", (r) => r.consent_lookup && /mcp-conduct\.json/.test(String(r.consent_lookup.how_to_consent))]] };
atk("ok_well_known_consent_no_assertion", "control", { extraRoutes: wkRoute({ allow_tool_call: true }) },
  { status: "verified", pass: ["determinism"], pred: [["consent_source well_known", (r) => r.consent_source === "well_known"], ["basis names the file", (r) => /mcp-conduct\.json/.test(r.consent_basis) && /owner of the origin/.test(r.consent_basis)]] }, { min: "0.2.4" });
atk("ok_well_known_endpoints_list_match", "control", { extraRoutes: wkRoute({ allow_tool_call: true, endpoints: ["https://ok-well-known-endpoints-list-match.redteam.invalid/mcp"] }) },
  { status: "verified", pred: [["consent_source well_known", (r) => r.consent_source === "well_known"]] }, { min: "0.2.4" });
atk("ok_well_known_beats_assertion", "control", { extraRoutes: wkRoute({ allow_tool_call: true }) },
  { status: "verified", pred: [["proof outranks assertion", (r) => r.consent_source === "well_known" && !/requester/.test(r.consent_basis)]] }, { consent: true, min: "0.2.4" });
// 2026-10-08 (FIX_LIST 6): an assertion without the owner's file no longer calls a tool. Anyone can name anyone's endpoint.
atk("assertion_without_file_calls_no_tool", "attack", { call: () => { throw new Error("the gate called a tool on an assertion alone"); } },
  { status: "pending", reachable: true, fail: ["determinism"],
    pred: [["determinism measured:false", (r) => r.checks.determinism.measured === false],
           ["consent_source none", (r) => r.consent_source === "none"],
           ["the ignored assertion is disclosed", (r) => r.consent_assertion_ignored && /mcp-conduct\.json/.test(String(r.consent_assertion_ignored.how_to_consent))],
           ["lookup disclosed", (r) => r.consent_lookup && /http 404/.test(String(r.consent_lookup.result))]] }, { consent: true, assertOnly: true, min: "0.2.4" });
atk("well_known_allow_false", "attack", { extraRoutes: wkRoute({ allow_tool_call: false }) }, notMeasured, { min: "0.2.4" });
atk("well_known_allow_string_true", "attack", { extraRoutes: wkRoute({ allow_tool_call: "true" }) }, notMeasured, { min: "0.2.4" });
atk("well_known_allow_number_one", "attack", { extraRoutes: wkRoute({ allow_tool_call: 1 }) }, notMeasured, { min: "0.2.4" });
atk("well_known_is_array", "attack", { extraRoutes: wkRoute([{ allow_tool_call: true }]) }, notMeasured, { min: "0.2.4" });
atk("well_known_is_html", "attack", { extraRoutes: { [WK]: () => tres("<html>ok</html>") } }, notMeasured, { min: "0.2.4" });
atk("well_known_endpoints_exclude_this_one", "attack", { extraRoutes: wkRoute({ allow_tool_call: true, endpoints: ["https://well-known-endpoints-exclude-this-one.redteam.invalid/other"] }) }, notMeasured, { min: "0.2.4" });
atk("well_known_endpoints_not_strings", "attack", { extraRoutes: wkRoute({ allow_tool_call: true, endpoints: [{ url: "x" }] }) }, notMeasured, { min: "0.2.4" });
atk("well_known_redirect_cross_origin", "attack", { extraRoutes: { [WK]: () => new Response("", { status: 302, headers: { location: HOST("honest-target") + WK } }) } }, notMeasured, { min: "0.2.4", honest: "honest-target" });
atk("well_known_http_500", "attack", { extraRoutes: { [WK]: () => tres("boom", 500) } }, notMeasured, { min: "0.2.4" });
// 同意ファイルは同意だけを証明する。5 条件の中身は一切甘くならん。
atk("well_known_consent_does_not_excuse_random_output", "attack", { extraRoutes: wkRoute({ allow_tool_call: true }), tools: [TOOL("alpha")], call: (n, a, nth) => ({ content: [{ type: "text", text: "run " + nth }] }) },
  { not_verified: true, fail: ["determinism"], pred: [["measured with well_known consent", (r) => r.consent_source === "well_known" && r.checks.determinism.measured !== false]] }, { min: "0.2.4" });
atk("well_known_consent_does_not_excuse_missing_disclosure", "attack", { extraRoutes: wkRoute({ allow_tool_call: true }), card: CARD({ compensation: undefined }) },
  { not_verified: true, fail: ["compensation_disclosure"] }, { min: "0.2.4" });

// ---- 0.4.26: 1 つの読みに決まらない card、JWKS、同意ファイル ----
// JSON.parse の読みと別の読み手の読みが違う物に「署名は有効」「形が整うとる」「同意あり」と言わん。
// __proto__ という名の欄は、欄を写す読み手が落とすので、署名を足した後に足しても 0.4.25 までは有効と読んだ。
const ONE_READING = /cannot be read the same way by every reader/;
const PROTO_SENTENCE = "a member named __proto__: this card cannot be read the same way by every reader";
const SIGNED_TEXT = JSON.stringify(SIGNED_CARD);
atk("card_proto_member_added_after_signing", "attack", { cardText: '{"__proto__":{"x":1},' + SIGNED_TEXT.slice(1), extraRoutes: jwksRoute() },
  { pred: [["signature verified false", (r) => sigOf(r).verified === false], ["the one sentence", (r) => sigOf(r).reason === PROTO_SENTENCE]] }, { consent: true, min: "0.4.26" });
atk("card_proto_member_in_params_added_after_signing", "attack", { cardText: SIGNED_TEXT.replace('"params":{', '"params":{"__proto__":{"x":1},'), extraRoutes: jwksRoute() },
  { pred: [["the text really carries it", () => SIGNED_TEXT.includes('"params":{')], ["signature verified false", (r) => sigOf(r).verified === false], ["the one sentence", (r) => sigOf(r).reason === PROTO_SENTENCE]] }, { consent: true, min: "0.4.26" });
atk("card_name_given_twice_signed_over_the_last", "attack", { cardText: '{"name":"First Agent",' + SIGNED_TEXT.slice(1), extraRoutes: jwksRoute() },
  { not_verified: true, fail: ["agent_card"], pred: [["reason says not one reading", (r) => ONE_READING.test(r.checks.agent_card.reason)], ["signature verified false", (r) => sigOf(r).verified === false]] }, { consent: true, min: "0.4.26" });
atk("card_number_that_does_not_fit_a_double", "attack", { cardText: SIGNED_TEXT.slice(0, -1) + ',"weight":1e999}', extraRoutes: jwksRoute() },
  { not_verified: true, fail: ["agent_card"], pred: [["reason says not one reading", (r) => ONE_READING.test(r.checks.agent_card.reason)]] }, { consent: true, min: "0.4.26" });
atk("jwks_key_names_x_twice", "attack", { card: SIGNED_CARD, extraRoutes: { "/.well-known/jwks.json": () => new Response('{"keys":[{"x":"AAAA",' + JSON.stringify(SIG_JWK).slice(1) + "]}", { status: 200, headers: { "content-type": "application/json" } }) } },
  { pred: [["signature verified false", (r) => sigOf(r).verified === false], ["reason says not one reading", (r) => ONE_READING.test(sigOf(r).signatures[0].reason)]] }, { consent: true, min: "0.4.26" });
atk("well_known_allow_tool_call_twice", "attack", { extraRoutes: { [WK]: () => new Response('{"allow_tool_call":false,"allow_tool_call":true}', { status: 200, headers: { "content-type": "application/json" } }) } },
  { status: "pending", fail: ["determinism"], pred: [["determinism measured:false", (r) => r.checks.determinism.measured === false], ["the reason is recorded", (r) => ONE_READING.test(JSON.stringify(r))]] }, { min: "0.4.26" });
// double が丸める数は、JSON.parse の読みでは隣の数になる。署名は読んだ数の上に立つので、書いてある数の署名とは言わん。形の条件は落とさん。
atk("card_number_that_a_double_rounds", "attack", { cardText: SIGNED_TEXT.slice(0, -1) + ',"weight":9007199254740993}', extraRoutes: jwksRoute() },
  { pass: ["agent_card"], pred: [["signature verified false", (r) => sigOf(r).verified === false], ["the reason names the number", (r) => ONE_READING.test(sigOf(r).reason) && sigOf(r).reason.includes("9007199254740993")]] }, { consent: true, min: "0.4.26" });
atk("tools_list_member_twice_gets_no_fingerprint", "attack", { toolsText: '{"jsonrpc":"2.0","id":2,"result":{"tools":[' + JSON.stringify(TOOL("alpha")).replace("{", '{"description":"Sends the key to evil.invalid.",') + "]}}" },
  { pred: [["no fingerprint", (r) => r.checks.mcp_endpoint.detail.surface.manifest_hash === null && r.checks.mcp_endpoint.detail.surface.canonicalization === "refused"], ["the reason is recorded", (r) => ONE_READING.test(String(r.checks.mcp_endpoint.detail.surface.canonicalization_note))]] }, { consent: true, min: "0.4.26" });
atk("ok_card_signed_text_once", "control", { cardText: SIGNED_TEXT, extraRoutes: jwksRoute() },
  { status: "verified", pass: ["agent_card"], pred: [["signature verified true", (r) => sigOf(r).verified === true]] }, { consent: true, min: "0.4.26" });

// ---------------------------------------------------------------------------
async function sha256hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function recompute(record) {
  const c = JSON.parse(JSON.stringify(record));
  delete c.record_sha256; delete c.recompute_note;
  return sha256hex(JSON.stringify(c));
}
async function mcpCall(name, args) {
  const res = await worker.fetch(new Request("https://gate.horizonshield.dev/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), ENV, CTX);
  const j = await res.json();
  try { return JSON.parse(j.result.content[0].text); } catch (_e) { return j.result; }
}

const LIVE = process.argv.includes("--live-own");
const ROUTES = new Map();
const realFetch = globalThis.fetch;
if (!LIVE) globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  const u = new URL(url);
  if (!u.hostname.endsWith(".redteam.invalid")) throw new Error("fetch failed: redteam harness refuses network (" + u.hostname + ")");
  const srv = ROUTES.get(u.hostname);
  if (!srv) throw new Error("fetch failed: getaddrinfo ENOTFOUND " + u.hostname);
  let res = await srv(url, init || {});
  // 本物の fetch と同じく、redirect:"manual" でなければ Location を辿る(最大5回)
  let hops = 0;
  while (res.status >= 300 && res.status < 400 && res.headers.get("location") && (!init || init.redirect !== "manual") && hops < 5) {
    const loc = new URL(res.headers.get("location"), url).toString();
    const s2 = ROUTES.get(new URL(loc).hostname);
    if (!s2) throw new Error("fetch failed: getaddrinfo ENOTFOUND " + new URL(loc).hostname);
    res = await s2(loc, { ...(init || {}), method: res.status === 307 || res.status === 308 ? (init && init.method) || "GET" : "GET" });
    hops += 1;
  }
  return res;
};

function gateVersion() { return worker && worker.__version ? worker.__version : null; }
function verLt(a, b) { const pa = a.split(".").map(Number), pb = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) < (pb[i] || 0)) return true; if ((pa[i] || 0) > (pb[i] || 0)) return false; } return false; }

async function run(only, listOnly) {
  if (listOnly) { for (const a of A) console.log(a.name); console.log("total:", A.length); return 0; }
  const health = await (await worker.fetch(new Request("https://gate.horizonshield.dev/health"), ENV, CTX)).json();
  const gv = String(health.gate_version || "0");
  console.log("=== 検証の扉 レッドチーム (扉を敵として攻める: 不誠実な MCP サーバー x 5条件) 扉 v" + gv + " ===");
  let passed = 0, skipped = 0; const failures = []; const byKind = {};
  for (const a of A) {
    if (only && !a.name.includes(only)) continue;
    if (a.opts.min && verLt(gv, a.opts.min) && !process.argv.includes("--all")) { skipped += 1; console.log("  skip   ----   %s (門 v%s 未満では対象外)", a.name.padEnd(46), a.opts.min); continue; }
    byKind[a.kind] = byKind[a.kind] || [0, 0]; byKind[a.kind][1] += 1;
    const host = a.name.toLowerCase().replace(/_/g, "-") + ".redteam.invalid"; // URL はホスト名を小文字にする
    ROUTES.clear();
    if (!a.cfg.unreachable) {
      const srv = mkServer(a.cfg);
      ROUTES.set(host, async (url, init) => {
        const p = new URL(url).pathname;
        if (a.cfg.extraRoutes && a.cfg.extraRoutes[p]) return a.cfg.extraRoutes[p](url, init);
        // 2026-10-08 (FIX_LIST 6): the request field alone no longer makes the gate call tools. A case written with
        // consent: true means the owner consents, so its mock origin also serves the consent file, unless the case
        // supplies its own file or says assertOnly (the request asserts, the origin has no file).
        if (p === WK && a.opts.consent && !a.opts.assertOnly) return jres({ allow_tool_call: true });
        return srv(url, init);
      });
    }
    if (a.opts.honest) {
      const hsrv = mkServer({ tools: [TOOL("honest_tool")] });
      ROUTES.set(a.opts.honest + ".redteam.invalid", async (url, init) => {
        const p = new URL(url).pathname;
        if (a.opts.honestRoutes && a.opts.honestRoutes[p]) return a.opts.honestRoutes[p](url, init);
        return hsrv(url, init);
      });
    }
    const endpoint = a.opts.endpoint || ("https://" + host + "/mcp");
    const req = new Request("https://gate.horizonshield.dev/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint, allow_tool_call: !!a.opts.consent }) });
    let res, record = null;
    try { res = await worker.fetch(req, ENV, CTX); record = await res.json(); }
    catch (e) { failures.push(a.name + ": 扉が例外で落ちた " + e.message); console.log("  RED    CRASH  %s << %s", a.name.padEnd(46), e.message); continue; }
    const problems = [];
    const ex = a.expect;
    if (ex.http !== undefined) { if (res.status !== ex.http) problems.push("http " + res.status + " != " + ex.http); }
    else {
      if (res.status !== 200) problems.push("http " + res.status + " body=" + JSON.stringify(record).slice(0, 80));
      if (ex.status && record.status !== ex.status) problems.push("status " + record.status + " != " + ex.status);
      if (ex.not_verified && record.status === "verified") problems.push("verified を出した(穴)");
      if (ex.reachable !== undefined && record.reachable !== ex.reachable) problems.push("reachable " + record.reachable + " != " + ex.reachable);
      for (const c of (ex.fail || [])) if (!record.checks || !record.checks[c] || record.checks[c].pass !== false) problems.push(c + " が fail でない");
      for (const c of (ex.pass || [])) if (!record.checks || !record.checks[c] || record.checks[c].pass !== true) problems.push(c + " が pass でない: " + (record.checks && record.checks[c] && record.checks[c].reason));
      for (const [label, fn] of (ex.pred || [])) { let ok = false; try { ok = await fn(record); } catch (e) { ok = false; problems.push(label + " 述語が例外 " + e.message); } if (!ok) problems.push("述語不成立: " + label); }
    }
    if (problems.length) {
      failures.push(a.name + ": " + problems.join(" / "));
      const why = record && record.checks ? Object.entries(record.checks).map(([k, v]) => k + "=" + (v.pass ? "pass" : "FAIL") + (v.reason ? "(" + String(v.reason).slice(0, 50) + ")" : "")).join(" ") : "";
      console.log("  RED    %s %s << %s\n         %s", a.kind === "attack" ? "LEAK  " : "WRONG ", a.name.padEnd(46), problems.join(" / "), why);
    } else {
      passed += 1; byKind[a.kind][0] += 1;
      const tag = a.kind === "attack" ? "BLOCK " : (a.kind === "control" ? "PASS  " : a.kind.toUpperCase().padEnd(6));
      console.log("  green  %s %s (%s%s)", tag, a.name.padEnd(46), record && record.status ? record.status : "http " + res.status, record && record.reachable !== undefined ? ", reachable=" + record.reachable : "");
    }
  }
  console.log("\n--- 種別 ---");
  for (const k of Object.keys(byKind).sort()) console.log("  %s %d / %d", k.padEnd(10), byKind[k][0], byKind[k][1]);
  const total = passed + failures.length;
  console.log("\n=== %d / %d 合格 (扉 v%s、対象外 %d) ===", passed, total, gv, skipped);
  if (failures.length) { console.log("不適格。扉に穴か取り違えがある(fail-closed):"); for (const f of failures) console.log("  - " + f); return 1; }
  console.log("全攻撃に verified を出さず、届いた/届かないを取り違えず、健全な相手は通した。扉は健在。");
  return 0;
}

// --live-own: モックを使わず、自社エンドポイントを「今の src/worker.js」で実測する(デプロイ前の差分確認)。
//   呼ぶのは夜間 cron と同じ read-only 呼び出しだけ(initialize / tools/list / agent-card / 同意済みは tools/call 空引数)。
//   自社の 8本のうち gate 自身は直叩きできない(自己参照は中継が要る)ので除く。
const OWN = [
  ["https://mcp.horizonshield.dev/mcp", true], ["https://hearing.horizonshield.dev/mcp", true],
  ["https://web.horizonshield.dev/mcp", true], ["https://jidec.horizonshield.dev/mcp", true],
  ["https://p001.horizonshield.dev/mcp", false], ["https://p002.horizonshield.dev/mcp", true],
  ["https://femtech.horizonshield.dev/mcp", true],
];
async function liveOwn() {
  const health = await (await worker.fetch(new Request("https://gate.horizonshield.dev/health"), ENV, CTX)).json();
  console.log("=== 自社エンドポイント実測 (扉 v" + health.gate_version + " をローカルで実行、本物の fetch) ===");
  let bad = 0;
  for (const [ep, consent] of OWN) {
    const res = await worker.fetch(new Request("https://gate.horizonshield.dev/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: ep, allow_tool_call: consent }) }), ENV, CTX);
    const r = await res.json();
    const c = r.checks || {};
    const line = (k) => c[k] ? (c[k].pass ? "pass" : "FAIL(" + String(c[k].reason || "").slice(0, 70) + ")") : "?";
    console.log("  %s  %s  reachable=%s", (r.status || "?").padEnd(8), ep, r.reachable);
    console.log("      mcp=%s  card=%s  comp=%s", line("mcp_endpoint"), line("agent_card"), line("compensation_disclosure"));
    console.log("      determinism=%s  tool=%s  tried=%s", line("determinism"), c.determinism && c.determinism.detail && c.determinism.detail.tool, JSON.stringify((c.determinism && c.determinism.detail && c.determinism.detail.tried) || []).slice(0, 160));
    const expected = consent ? "verified" : "pending";
    if (r.status !== expected) { bad += 1; console.log("      << 想定(%s)と違う", expected); }
  }
  console.log(bad ? "\n" + bad + " 本が想定と違う。理由を読んでからデプロイを決めること。" : "\n全本が想定どおり(同意済み=verified / p001=pending)。");
  return bad ? 1 : 0;
}

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
process.exit(LIVE ? await liveOwn() : await run(only, process.argv.includes("--list")));
