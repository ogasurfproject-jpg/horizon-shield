// hs-ledger, JIDEC public verification ledger (HORIZON SHIELD)
// Serves per-audit PTKA claims and their OpenTimestamps (Bitcoin) proofs.
//   Public reads : GET /ledger, GET /ledger/{n}, GET /ledger/{n}/ots
//   Authed writes: POST /ledger/append, GET /ledger/pending, POST /ledger/{n}/ots  (header X-Ledger-Key == env.LEDGER_ADMIN_TOKEN)
// Storage: KV binding LEDGER. Stamping is done off-Worker by the GitHub Actions ots-CLI runner.

// --- NENRIN Resume v1 (2026-09-13). Read-only assembly of anchored witness-walk records for one endpoint.
// The core is shared with python (workers/hs-ledger/nenrin/resume-v1, byte-match 21/21); the worker only
// injects its own Web Crypto hasher. No node imports in the core, so this bundles as is.
import { ed25519PointOk } from "./ed25519_point.mjs";
import { servedKeyB64 } from "./ssh_ed25519.mjs";
import { carriedAnswer } from "./carried_answer.mjs";
import { exactProblem, notOneReading, protoMemberPath } from "./one_reading.mjs";
import { walkChain, exportRow, boundHeadRecord, markerSha, canon as chainCanon, HEAD_SCHEMA, CHAIN_SCHEMA, CHAIN_ROOT, CHAIN_FIELDS, CHAIN_RECIPE, HEAD_FIELDS, HEAD_RECIPE, HEAD_HOLD, HEAD_HOLD_WHY } from "./chain_v1.mjs";
import { appendEntry, sequencerSeq, LEDGER_SEQUENCER } from "./ledger_append.mjs";
import { bitcoinBlocksFields } from "./ots_blocks.mjs";
import { assembleResume as assembleResumeV1, Reject as ResumeReject, checkMeasurement as resumeCheckMeasurement, admissionLine as resumeAdmissionLine } from "../nenrin/resume-v1/resume_v1.mjs";
import { resumeToTrustSignal, toA2ATrustSignal } from "../nenrin/trust-signal-v1/trust_signal_v1.mjs";
import { handleTaskWitness, handleTaskTrustSignal, anchorTaskWitnessPool, handleTaskEvidence } from "../nenrin/task-delegation-bind-v0/task_ledger_v0.mjs";
// record-privacy-v1 (2026-09-28): the measured party's own reply, shown beside the measurement. See nenrin/response-v0.
import { handleResponse, responsesAbout, responsesForHost } from "../nenrin/response-v0/response_v0.mjs";
import { handleTracePin, anchorTracePinPool } from "../nenrin/trace-pin-v0/trace_pin_v0.mjs";
import { handleVouchPin, anchorVouchPinPool } from "../nenrin/vouch-pin-v0/vouch_pin_v0.mjs";
// slot-witness-v0 (2026-10-10): NENRIN reads an issuer's one-receipt-per-request slot (invinoveritas decision receipts) as an outside witness.
import { handleSlotWitness, watchSlots, anchorSlotWitnessPool } from "../nenrin/slot-witness-v0/slot_witness_v0.mjs";
import { anchorPool, runPools, kvBudget, opsLimit, withLedger, kvGetBulk, ENTRY_BULK_KEYS, nightCache, walkHead, poolNeed } from "./pool_batch.mjs";
// slot-log copy (2026-10-11): an outside copy of the issuer's daily Bitcoin-stamped slot log, at its author's request.
import { handleSlotLog, copySlotLog } from "../nenrin/slot-witness-v0/slot_log_copy.mjs";
// Agreement intake v0 (2026-09-16). Records that two agents both signed the same bytes.
// The verifier (nenrin/agreement-v0/agreement_verify.mjs) is offline and untouched; this only
// wires it to the world. Boundary ops/AGREEMENT_INTAKE_v0_BOUNDARY.md, decisions
// ops/AGREEMENT_INTAKE_v0_DECISIONS.md. Dedupe is a strongly consistent Durable Object that
// fails closed when unbound, so /agreement answers 503 rather than storing on eventually consistent KV.
import {
  handleAgreementIntake, handleAgreementGet, agreementSelfDescription, buildAgreementBatch,
  doStore as agreementStore,
  DAILY_GLOBAL as AGREEMENT_DAILY_GLOBAL, DAILY_PER_NETWORK as AGREEMENT_DAILY_PER_NETWORK,
} from "../nenrin/agreement-v0/agreement_intake.mjs";
export { AgreementDedupeDO } from "../nenrin/agreement-v0/agreement_intake.mjs";
// a2a-admission-v0 and a2a-revocation-v0 (2026-10-10). The relying party runs admit() at its own door and signs; this
// ledger stores what was signed and anchors it with the agreement pool's daily batch. It renders no decision.
import { handleAdmissionIntake, handleRevocationIntake, handleStoredGet, admissionSelfDescription } from "../nenrin/musubi-v0/admission_intake.mjs";
// The refund sandbox admission door (2026-11-07, aeoess/agent-governance-vocabulary#193). Unlike the routes of this ledger it
// decides, so it keeps apart: its own path (/sandbox/refund), its own Durable Object, its own key. ../nenrin/refund-door-v0.
import { handleRefundSandbox, RefundDoorDO, BASE as REFUND_BASE } from "../nenrin/refund-door-v0/refund_door_worker.mjs";
export { RefundDoorDO };
// furui-check-day-v0 (2026-11-02): a content check runner's signed daily root, into the same public pool and daily batch.
import { handleFuruiDayIntake, handleFuruiDayGet, furuiDaySelfDescription, KEYS_PATH as FURUI_KEYS_PATH, FURUI_DAY_SCHEMA } from "../nenrin/furui-check-day-v0/furui_check_day_intake.mjs";
import { FURUI_CHECK_KEYS } from "../nenrin/furui-check-day-v0/furui_check_keys.mjs";
// 2026-11-03: the agreement intake's rows (MUSUBI contracts and agreements) in the Résumé's agreements[]
import { intakeAgreementRows, intakeRowsToRead, intakeAnswerFromKv, INTAKE_KV_PREFIX } from "../nenrin/resume-v1/intake_rows.mjs";
// 2026-12-02: an agreement row is listed only when the verifier found it attributable (key_urls_checked true)
import { reportAttributes, restsOnPublicLabelKey, ATTRIBUTION_WITHHELD, DETAIL_REPORT as ATTRIBUTION_DETAIL_REPORT, DETAIL_PUBLIC_LABEL as ATTRIBUTION_DETAIL_PUBLIC_LABEL } from "../nenrin/resume-v1/attribution.mjs";
import { WorkerEntrypoint } from "cloudflare:workers";

const enc = new TextEncoder();

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type,x-ledger-key,a2a-extensions,x-a2a-extensions,a2a-version", "access-control-expose-headers": "a2a-extensions,x-a2a-extensions" };
const json = (o, status = 200, extra) => new Response(JSON.stringify(o, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...(extra || {}) } });
// --- A2A Conduct Extension v1 (2026-09-06) ---
// 誰が払うか、行儀の記録(第三者が書いた物)がどこか、繋いだ相手が自分の観測をどこに出せるか。
// card の capabilities.extensions[] に置く(A2A 1.0 の正規の場所)。仕様は URI そのもの。点数も判定も無い。
const CONDUCT_EXT_URI = "https://gate.horizonshield.dev/ext/conduct/v1";
// 0.4.3 (2026-09-09). w3id.org の永続識別子。perma-id/w3id.org#6653 merge、302 で上の URI へ。
// A2A の拡張ガイダンスが perma-id を推しとるので、その綴りで活性化してくる client は出る。
// 識別子は 1 本のまま。読むのは閉じた 2 本の一覧、完全一致だけ。redirect は叩かん。
// echo は要求された綴りをそのまま返し、中身(metadata の鍵と Message.extensions)は常に正規の URI を名乗る。
const CONDUCT_EXT_PERMANENT_ID = "https://w3id.org/horizonshield/conduct/v1";
const CONDUCT_EXT_URIS = [CONDUCT_EXT_URI, CONDUCT_EXT_PERMANENT_ID];
const CONDUCT_MEASURED_ENDPOINT = "https://jidec.horizonshield.dev/mcp";
const CONDUCT_WITNESS_INTAKE = "https://ledger.horizonshield.dev/witness";
const CONDUCT_RECORD_URL = "https://gate.horizonshield.dev/history?endpoint=" + encodeURIComponent(CONDUCT_MEASURED_ENDPOINT);

// ---- Agent Card 署名 (A2A 1.0 §8.4: JWS ES256 over RFC 8785 of the proto-shaped card, signatures 欄は除く) ----
// 署名は Worker の中では作らん。鍵を持つ Mac の上で workers/a2a-card-sign/sign.mjs が公式 SDK(@a2a-js/sdk)の generator で計算し、
// 下の定数を書き換える(配備前、commit 対象)。Worker は鍵を持たず、公開鍵だけを /.well-known/jwks.json で配る。
// card の中身が変わったら署名は必ず作り直す。作り直さんと検証で落ちる = 改ざんと同じ顔になる。それが正しい。
// 署名は正規の origin(CARD_CANONICAL_ORIGIN)で配る card にだけ付ける。workers.dev の別名で開いた card は signatures 無し。
/* @@CARD_SIGNATURE_BEGIN */
const CARD_SIGNATURE = {
  "kid": "hs-2026-09",
  "jku": "https://ledger.horizonshield.dev/.well-known/jwks.json",
  "alg": "ES256",
  "protected": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpPU0UiLCJraWQiOiJocy0yMDI2LTA5Iiwiamt1IjoiaHR0cHM6Ly9sZWRnZXIuaG9yaXpvbnNoaWVsZC5kZXYvLndlbGwta25vd24vandrcy5qc29uIn0",
  "signature": "w_HwG_7y52wyz2jb6UJ-OYUaDA9qpgPvIDpVCo-f39i15HLuCDJohsDosrMkIVh6FfvkuFt8k2SfyyAuW2ONlw",
  "plain": {
    "protected": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpPU0UiLCJraWQiOiJocy0yMDI2LTA5Iiwiamt1IjoiaHR0cHM6Ly9sZWRnZXIuaG9yaXpvbnNoaWVsZC5kZXYvLndlbGwta25vd24vandrcy5qc29uIn0",
    "signature": "BlJFYTuAFqx-AEz0ulppT7ude2m8ZiKK2IugexhkpijHVZTYSPbE5x9IEujesB8d4A17M8ylnLlFmR3UTtmKnw"
  },
  "jwk": {
    "kty": "EC",
    "x": "CytwnuXFtXi7PFCcF-TCbvW5OgOg4KuWRLeRvdfHWLs",
    "y": "Zha3FI2QplMaGveXjrIg8PxrZ6dTjHmESoGs88uAIiA",
    "crv": "P-256",
    "kid": "hs-2026-09",
    "alg": "ES256",
    "use": "sig"
  },
  "canonical_sha256": "54fa206b7348722394ffb942a7b34cab425e510cdba04f4f9d23a557dc42aa2e",
  "jcs_sha256": "43074a90951b526bde64de05a01cc0a44451201842ca4148fb330a41c47cdf55"
};
/* @@CARD_SIGNATURE_END */
const CARD_CANONICAL_ORIGIN = "https://ledger.horizonshield.dev";
function withCardSignature(card, origin) {
  if (!CARD_SIGNATURE || !CARD_SIGNATURE.protected || !CARD_SIGNATURE.signature) return card;
  if (String(origin || "").replace(/\/+$/, "") !== CARD_CANONICAL_ORIGIN) return card;
  const entries = [{ protected: CARD_SIGNATURE.protected, signature: CARD_SIGNATURE.signature }];
  // 2 本目(あれば): 同じ鍵で素の RFC 8785 に署名した写し。公式 SDK 流の 1 本目と両立し、url を含む配信バイト全部を覆う。
  if (CARD_SIGNATURE.plain && CARD_SIGNATURE.plain.protected && CARD_SIGNATURE.plain.signature) entries.push({ protected: CARD_SIGNATURE.plain.protected, signature: CARD_SIGNATURE.plain.signature });
  return Object.assign({}, card, { signatures: entries });
}
function jwksDocument() {
  return { keys: CARD_SIGNATURE && CARD_SIGNATURE.jwk ? [CARD_SIGNATURE.jwk] : [] };
}
// hs-jidec-mcp の card の top-level compensation と同じ 5 鍵(扉 0.3.2 は両方読んで一致を要求する)。
const CONDUCT_COMPENSATION = {
  paid_by: "other",
  paid_by_note: "The operator funds this ledger itself, as the cost of making its own conduct checkable. Reading is free. Witness submission is free. No listed party pays, no reader pays, and there is no paid placement.",
  referral_fee: false,
  listing_fee: false,
  success_fee_pct: 0,
  disclosure_url: "https://ledger.horizonshield.dev/llms.txt"
};
function conductExtension() {
  return {
    uri: CONDUCT_EXT_URI,
    description: "Who pays this agent, where its measured conduct record lives, and where to file a witness walk. The specification is served at the URI.",
    required: false,
    params: {
      compensation: CONDUCT_COMPENSATION,
      measured_endpoints: [CONDUCT_MEASURED_ENDPOINT],
      conduct_record: CONDUCT_RECORD_URL,
      verdict_recipe: "https://gate.horizonshield.dev/spec",
      witness_intake: CONDUCT_WITNESS_INTAKE,
      register: "https://gate.horizonshield.dev/register",
      rings: {
        spec: "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/NENRIN_SPEC_v1.md",
        spec_sha256: "9ccba2e325fd2a555fcdb2dec519b8c6bf7a669064674846aea98ecfff824e3d",
        base: "https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/rings/",
        path: "<slug>/<YYYY-MM>.json",
        slug: "endpoint URL without https://, lower case, every run of characters outside [a-z0-9] replaced by one hyphen, hyphens trimmed at both ends",
        ledger: "https://ledger.horizonshield.dev/ledger"
      }
    }
  };
}
// --- A2A 線の上の互換 (2026-09-06 第二波) ---
// 公式 SDK の実測: a2a-sdk(Python) 0.3.x と @a2a-js/sdk 1.1.0 の 0.3 互換路は X-A2A-Extensions を送る。1.0 の綴りは A2A-Extensions。
// 読むのは両方、echo は常に A2A-Extensions、要求が X- 綴りやったらその綴りでも返す。
const A2A_EXT_HEADER = "A2A-Extensions";
const A2A_EXT_HEADER_LEGACY = "X-A2A-Extensions";
const A2A_VERSION_HEADER = "A2A-Version";
function a2aRequestedExtensionUris(request) {
  const out = [];
  for (const name of [A2A_EXT_HEADER, A2A_EXT_HEADER_LEGACY]) {
    const h = request.headers.get(name) || "";
    for (const u of h.split(",")) { const t = u.trim(); if (t && !out.includes(t)) out.push(t); }
  }
  return out;
}
// 要求ヘッダ(両綴り)の URI のうち、この agent が実装しとる物だけ。
function a2aActivatedExtensions(request) {
  return a2aRequestedExtensionUris(request).filter((u) => CONDUCT_EXT_URIS.includes(u));
}
function a2aEchoHeaders(request, activated) {
  if (!activated.length) return {};
  const h = {}; h[A2A_EXT_HEADER] = activated.join(",");
  if (request.headers.get(A2A_EXT_HEADER_LEGACY)) h[A2A_EXT_HEADER_LEGACY] = activated.join(",");
  return h;
}
// 線の版: method 名が決める(SendMessage = 1.0、message/send = 0.3)。決まらんときは A2A-Version、それも無ければ 0.3。
function a2aWire(method, request) {
  if (method === "SendMessage") return "1.0";
  if (method === "message/send") return "0.3";
  const v = ((request && request.headers.get(A2A_VERSION_HEADER)) || "").trim();
  return v.startsWith("1.") ? "1.0" : "0.3";
}
// part の本文: 0.3 は {kind:"text",text}、1.0 は {text}。両方読む。
function a2aPartText(p) { return p && typeof p === "object" && typeof p.text === "string" && (p.kind === undefined || p.kind === "text") ? p.text : null; }
// 0.3 形(kind 判別)から 1.0 形(鍵名判別、enum は大文字名)への写し。
function a2aPart10(p) {
  if (!p || typeof p !== "object") return p;
  const o = {};
  if (p.kind === "text" || typeof p.text === "string") o.text = String(p.text === undefined ? "" : p.text);
  else if (p.kind === "data" || p.data !== undefined) o.data = p.data;
  else if (p.kind === "file" || (p.file && typeof p.file === "object")) {
    const f = p.file || {};
    if (typeof f.uri === "string") o.url = f.uri; else if (typeof f.bytes === "string") o.raw = f.bytes;
    if (typeof f.mimeType === "string") o.mediaType = f.mimeType;
    if (typeof f.name === "string") o.filename = f.name;
  } else { for (const k of Object.keys(p)) if (k !== "kind") o[k] = p[k]; }
  if (p.metadata && typeof p.metadata === "object") o.metadata = p.metadata;
  return o;
}
function a2aMessage10(m) {
  if (!m || typeof m !== "object") return m;
  const o = {};
  for (const k of Object.keys(m)) { if (k === "kind" || k === "role" || k === "parts") continue; o[k] = m[k]; }
  o.role = m.role === "user" ? "ROLE_USER" : m.role === "agent" ? "ROLE_AGENT" : (typeof m.role === "string" && m.role.startsWith("ROLE_") ? m.role : "ROLE_UNSPECIFIED");
  o.parts = Array.isArray(m.parts) ? m.parts.map(a2aPart10) : [];
  return o;
}
// SendMessage の result: 1.0 は {message} に包む(この agent は Message しか返さん)。0.3 はそのまま。
function a2aSendMessageResult(result, wire) {
  if (wire !== "1.0" || !result || typeof result !== "object") return result;
  if (result.task || result.message) return result;
  if (result.kind === "message") return { message: a2aMessage10(result) };
  return result;
}
// conduct-v1.4 (仕様 14 節, 2026-09-28)。/endpoint は「記録が当たる測定対象」(measured_endpoints の 1 本)、
// /served_by は「この要求が実際に届いた URL」。扉の /a2a が /mcp と名乗っとったのを外の証人が見つけた(同じ定数の型がここにもあった)。
// served_by は要求から取る。定数は 1 か所で配られとる間しか正しくない。query と fragment は入れん。
function servedByOf(request) {
  const u = new URL(request.url);
  return u.origin + u.pathname;
}
function conductMetadata(servedBy) {
  const m = {};
  m[CONDUCT_EXT_URI + "/endpoint"] = CONDUCT_MEASURED_ENDPOINT;
  m[CONDUCT_EXT_URI + "/conduct_record"] = CONDUCT_RECORD_URL;
  m[CONDUCT_EXT_URI + "/witness_intake"] = CONDUCT_WITNESS_INTAKE;
  if (typeof servedBy === "string" && servedBy) m[CONDUCT_EXT_URI + "/served_by"] = servedBy;
  return m;
}
// 拡張が有効な応答に指し先を付ける(仕様 3 節): metadata に 3 鍵 (v1.4 から served_by を足して 4 鍵)、Message.extensions に URI。
function a2aAttachConduct(result, servedBy) {
  if (!result || typeof result !== "object") return result;
  result.metadata = Object.assign({}, result.metadata || {}, conductMetadata(servedBy));
  const ex = Array.isArray(result.extensions) ? result.extensions.slice() : [];
  if (!ex.includes(CONDUCT_EXT_URI)) ex.push(CONDUCT_EXT_URI);
  result.extensions = ex;
  return result;
}

async function ctEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ha = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(a)));
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(b)));
  let o = 0;
  for (let i = 0; i < ha.length; i++) o |= ha[i] ^ hb[i];
  return o === 0;
}
const auth = async (request, env) => !!env.LEDGER_ADMIN_TOKEN && (await ctEq(request.headers.get("x-ledger-key") || "", env.LEDGER_ADMIN_TOKEN));
const isHex64 = (s) => typeof s === "string" && /^[0-9a-f]{64}$/i.test(s);
async function sha256hex(s) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 2026-12-27. Every Bitcoin block the entry's proof reaches (src/ots_blocks.mjs, SPEC_BITCOIN_BLOCKS_v1.md), read
// from the proof bytes /ledger/{n}/ots serves. bitcoin_block and block_time are not touched.
async function entryBitcoinBlocks(env, e) {
  const b64 = await env.LEDGER.get(`ots:${e.n}`);
  let bytes = null;
  if (b64) { try { bytes = b64ToBytes(b64); } catch { return { bitcoin_blocks: null, bitcoin_blocks_attestations: null, bitcoin_blocks_pending: null, bitcoin_blocks_error: "ots_base64" }; } }
  return bitcoinBlocksFields(bytes, e.claim_sha256);
}
const getEntry = async (env, n) => { const r = await env.LEDGER.get(`entry:${n}`); return r ? JSON.parse(r) : null; };
// 2026-12-02 (resume_fast_v1). GET /resume read its KV one key at a time: up to 400 entries, then one get for every record
// a batch in them lists, with nothing between it and the 1,000 operations one invocation may make (measured 2026-12-01:
// 2.6 to 42.9 s for one Résumé). kvGetMany reads the same keys with the binding's bulk get: up to KV_BULK_KEYS keys a
// call, each call one operation, the values the same strings, a key that is not there null. Where the binding does not
// answer an array of keys with a map of strings (a mock, the Cloud Run copy, an older runtime), or a bulk call fails
// (a response over 25 MB is refused), every key is read on its own, as before. ops is the number of KV calls made.
// 2026-12-03: the namespace and the keys a call are parameters (default: this ledger's own KV, 100 keys), so the
// Résumé can read the agreement intake's KV the same way (resume_intake_kv_v1); every read of the ledger's own KV is
// unchanged.
const KV_BULK_KEYS = 100;
// The agreement intake's KV holds whole records: 40 keys a call is 20 records, each a bytes value and a meta value. The
// intake refuses a body over 65,536 bytes before it stores anything (MAX_RAW_BYTES of hs-agreement-intake, for
// agreements and contracts alike), and a meta is its own small JSON (the verdict, the parties, the versions), so a call
// answers well under 2 MiB, far below the 25 MiB a bulk get may answer. MAX_BYTES (262,144 characters, resume-v1/
// intake_rows.mjs) is this ledger's own check after reading, not the intake's limit. If a call fails anyway, kvGetMany
// reads those keys one by one, and if the whole read fails every row goes through AGREEMENT_INTAKE as before.
const INTAKE_KV_BULK_KEYS = 40;
async function kvGetMany(env, keys, ns = env.LEDGER, perCall = KV_BULK_KEYS) {
  const uniq = [...new Set(keys)];
  const out = new Map();
  if (!uniq.length) return { map: out, bulk: true, ops: 0 };
  const chunks = [];
  for (let i = 0; i < uniq.length; i += perCall) chunks.push(uniq.slice(i, i + perCall));
  let bulk = true;
  try {
    const maps = await Promise.all(chunks.map((c) => ns.get(c)));
    for (let i = 0; i < chunks.length && bulk; i++) {
      const m = maps[i];
      if (m === null || typeof m !== "object" || typeof m.get !== "function" || typeof m.has !== "function") { bulk = false; break; }
      for (const k of chunks[i]) {
        const v = m.get(k);
        if (!m.has(k) || (v !== null && typeof v !== "string")) { bulk = false; break; }
        out.set(k, v);
      }
    }
  } catch { bulk = false; }
  if (bulk) return { map: out, bulk: true, ops: chunks.length };
  out.clear();
  const vals = await Promise.all(uniq.map((k) => ns.get(k)));
  uniq.forEach((k, i) => out.set(k, vals[i] === undefined ? null : vals[i]));
  return { map: out, bulk: false, ops: uniq.length };
}
// 2026-10-13. The chain walk read entry:1..n one after another; at n = 95 GET /ledger/head took about 20 s in production
// (one KV round trip per entry). The entries are now read up front, ENTRY_PREFETCH_PARALLEL at a time, and the walk reads
// from that map. The walk itself, its order, its hashing and a missing entry breaking the chain are unchanged: an entry
// that is absent in KV is absent in the map (null), and a failed read throws as the sequential get threw.
const ENTRY_PREFETCH_PARALLEL = 24;
// LNEXT2b: entry reads are the binding's bulk get, ENTRY_BULK_KEYS a call (entryGetter, and the nightly walk in
// src/pool_batch.mjs); the prefetch above is the fallback where the binding does not answer in bulk.
const LEDGER_CHAIN_READ = "prefetch-bulk-20270102";
async function entryGetter(env, upTo) {
  const got = new Map();
  // LNEXT2: the binding's bulk get first, ENTRY_BULK_KEYS entries a call (one KV operation a call instead of one an
  // entry: the nightly run walks the chain for the witness batch and for the head checkpoint, and one invocation may
  // make a limited number of KV operations). Where the binding does not answer in bulk, or a call fails, the entries are
  // read as before. The walk, its order and a missing entry breaking it are unchanged.
  const names = [];
  for (let n = 1; n <= upTo; n++) names.push(`entry:${n}`);
  const bulk = upTo > 0 ? await kvGetBulk(env.LEDGER, names, ENTRY_BULK_KEYS) : null;
  if (bulk) {
    for (let n = 1; n <= upTo; n++) { const r = bulk.get(`entry:${n}`); got.set(n, r ? JSON.parse(r) : null); }
    return async (n) => (got.has(n) ? got.get(n) : getEntry(env, n));
  }
  for (let start = 1; start <= upTo; start += ENTRY_PREFETCH_PARALLEL) {
    const ns = [];
    for (let n = start; n < start + ENTRY_PREFETCH_PARALLEL && n <= upTo; n++) ns.push(n);
    const rows = await Promise.all(ns.map((n) => getEntry(env, n)));
    ns.forEach((n, i) => got.set(n, rows[i]));
  }
  return async (n) => (got.has(n) ? got.get(n) : getEntry(env, n));
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---- NENRIN Phase 2: witness intake (entry #19 の実装) ----
// 受理の規則は機械的のみ。ここに「運営者の判断」という分岐は存在しない。
const WITNESS_MAX_BYTES = 65536;
// 2026-09-07 conduct-v1.1 (ops/conduct_v1_1_draft_20260907.md, section 4). Two lanes. Unsigned records
// are capped per source address as before. Records signed with a key that the witness also serves from
// its own domain (witness.key_url) are capped per that domain instead, so a witness who signs is not
// starved by the address cap and a witness who does not sign cannot fill the pool from one address.
// The global cap moves from 50 to 500 because the operator's own automated records (instant
// commitments, reciprocal walks) now ride the same intake. Every cap is stated at GET /witness.
const WITNESS_DAILY_GLOBAL = 500;
const WITNESS_DAILY_PER_IP = 5;
const WITNESS_DAILY_PER_DOMAIN = 50;
const WITNESS_BATCH_MAX = 200;
const WITNESS_MODES = ["full", "hash-only", "commitment"];
const WITNESS_KEY_FETCH_MS = 5000;

function witnessHost(u) {
  try { const x = new URL(u); return x.protocol === "https:" ? x.hostname.toLowerCase() : null; } catch (_e) { return null; }
}

// 2026-10-16. The identity a key_url confers. For an ordinary host it is the host, as before. A host that serves many
// people's files is not anyone's domain, so it cannot be an identity on its own:
//   raw.githubusercontent.com/<owner>/<repo>/<branch or tag>/<path> confers github.com/<owner>, because only that account
//   (or its organisation's members) can change a file on a named branch or tag of its repository. A commit SHA as the
//   ref is refused: GitHub serves commits pushed to any fork under the parent repository's path, so a SHA path proves
//   nothing about who wrote the file.
//   Other shared GitHub hosts are refused outright.
// Before this, a key served from raw.githubusercontent.com would have counted under the identity
// "raw.githubusercontent.com", shared by everyone. No ledger record carries that identity (checked 2026-10-16).
const WITNESS_GITHUB_RAW = "raw.githubusercontent.com";
// Hosts where many unrelated people publish files under different paths. A key there says nothing about who owns the
// host, so none of them can be a witness identity. (A host with one owner per subdomain, like <you>.github.io or
// <project>.pages.dev, is fine: the subdomain is the identity.) Kept as a list because the danger is a known class.
const WITNESS_SHARED_HOSTS = [
  "github.com", "gist.github.com", "gist.githubusercontent.com", "objects.githubusercontent.com", "codeload.github.com",
  "user-images.githubusercontent.com", "camo.githubusercontent.com", "media.githubusercontent.com",
  "gitlab.com", "bitbucket.org", "codeberg.org", "gitee.com", "git.sr.ht", "huggingface.co",
  "cdn.jsdelivr.net", "fastly.jsdelivr.net", "unpkg.com", "esm.sh", "raw.githack.com", "rawcdn.githack.com", "cdn.statically.io",
  "storage.googleapis.com", "storage.cloud.google.com", "firebasestorage.googleapis.com", "s3.amazonaws.com",
  "drive.google.com", "docs.google.com", "sites.google.com", "dl.dropboxusercontent.com", "www.dropbox.com", "dropbox.com",
  "onedrive.live.com", "1drv.ms", "pastebin.com", "paste.ee", "hastebin.com", "web.archive.org", "archive.org",
  "npmjs.com", "www.npmjs.com", "registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "medium.com", "notion.site"
];
function witnessSharedHost(host) {
  if (WITNESS_SHARED_HOSTS.includes(host)) return true;
  if (/^s3[.-](?:[a-z0-9-]+\.)?amazonaws\.com$/.test(host)) return true;   // path-style S3 endpoints
  return false;
}
const WITNESS_OUR_GITHUB_OWNERS = ["ogasurfproject-jpg"];
// 2026-11-08. This project's own domains. A key served from one of them, or from a name under one, is this project
// signing. On a record that walked one of these names or this ledger it is refused as self_witness (the operator cannot
// witness its own records). On a record about anyone else it is kept and batched, but never counted (count_reason
// "operator") and it takes no first-count slot, so it cannot pass for an outside witness. A trailing dot names the same
// host and is read the same; upper case and a port are already gone from URL.hostname.
const WITNESS_OUR_DOMAINS = ["horizonshield.dev", "the-horizons-innovation.com", "ogasurfproject-jpg.github.io", "oga-surf-project.workers.dev"];
function witnessOurDomain(host) {
  const h = String(host || "").replace(/\.$/, "");
  return WITNESS_OUR_DOMAINS.some((d) => h === d || h.endsWith("." + d));
}
// The host a walked URL names, whatever its scheme (an http base still names that host).
function witnessAnyHost(u) {
  try { return new URL(u).hostname.toLowerCase().replace(/\.$/, ""); } catch (_e) { return ""; }
}
function witnessKeyIdentity(keyUrl) {
  const host = witnessHost(keyUrl);
  if (!host) return { ok: false, why: "witness.key_url must be an https URL under the witness's own domain" };
  if (witnessSharedHost(host)) return { ok: false, why: host + " serves many people's files and is not a witness identity; use raw.githubusercontent.com/<owner>/<repo>/<branch>/<path> or a domain of your own" };
  if (host !== WITNESS_GITHUB_RAW) return { ok: true, host, identity: host, github_owner: null };
  let parts;
  try { const u = new URL(keyUrl); if (u.search || u.hash) return { ok: false, why: "a GitHub key_url takes no query or fragment" }; parts = u.pathname.split("/").filter(Boolean); } catch (_e) { return { ok: false, why: "bad key_url" }; }
  const owner = parts[0] || "", repo = parts[1] || "";
  let ref, rest;
  if (parts[2] === "refs" && (parts[3] === "heads" || parts[3] === "tags")) { ref = parts[4] || ""; rest = parts.slice(5); }
  else { ref = parts[2] || ""; rest = parts.slice(3); }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return { ok: false, why: "a GitHub key_url must name the owner account: raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>" };
  if (!repo || !ref || rest.length === 0) return { ok: false, why: "a GitHub key_url must be raw.githubusercontent.com/<owner>/<repo>/<branch or tag>/<path to the key file>" };
  if (/^[0-9a-fA-F]{7,64}$/.test(ref)) return { ok: false, why: "a commit SHA cannot be the ref of a GitHub key_url: GitHub serves commits from any fork under the parent repository's path, so it proves nothing about who wrote the file; name a branch or a tag" };
  const lower = owner.toLowerCase();
  return { ok: true, host, identity: "github.com/" + lower, github_owner: lower };
}

function witnessEndpointOf(r) {
  // "a2a-conduct-walk-v1: <endpoint>" names the measured endpoint; other purposes fall back to base.
  const m = /^a2a-conduct-walk-v1:\s*(\S+)/.exec(r.purpose || "");
  return (m && m[1]) || r.base;
}

function witnessValidate(recordCanonical) {
  let r;
  try { r = JSON.parse(recordCanonical); } catch (_e) { return { ok: false, why: "record_canonical is not JSON" }; }
  // The bytes are stored and hashed as they came, and read again by programs that are not this one. A text that names a
  // member twice, or holds a number that a double rounds, is another record to another reader, so it is not taken.
  const twice = exactProblem(recordCanonical);
  if (twice) return { ok: false, reason_code: "not_one_reading", why: notOneReading("record_canonical", twice) };
  // A member named __proto__ is kept by JSON.parse and dropped by code that copies members one by one, so two readers
  // in one language see two records (the gate refuses a card for the same reason).
  const proto = protoMemberPath(r);
  if (proto) return { ok: false, reason_code: "not_one_reading", why: "record_canonical holds a member named __proto__ (" + proto.slice(0, 200) + "): it cannot be read the same way by every reader" };
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, why: "record must be a JSON object" };
  if (r.schema !== "jidec-path-v1") return { ok: false, why: "schema must be jidec-path-v1" };
  for (const k of ["purpose", "walked_at", "base"]) {
    if (typeof r[k] !== "string" || !r[k]) return { ok: false, why: "missing string field: " + k };
  }
  const w = r.witness;
  if (!w || typeof w !== "object") return { ok: false, why: "witness object required (NENRIN extension): { name, vantage }. name may be 'anonymous'." };
  if (typeof w.name !== "string" || !w.name) return { ok: false, why: "witness.name required ('anonymous' is allowed)" };
  if (typeof w.vantage !== "string" || !w.vantage) return { ok: false, why: "witness.vantage required (network/tool the walk was taken from)" };

  // conduct-v1.1: a record that carries `mode` is a v1.1 record and must say what it does and does not establish.
  const v11 = r.mode !== undefined;
  const mode = v11 ? r.mode : "full";
  if (v11 && !WITNESS_MODES.includes(mode)) return { ok: false, reason_code: "bad_mode", why: "mode must be one of " + WITNESS_MODES.join(", ") };
  const strList = (x) => Array.isArray(x) && x.length > 0 && x.every((s) => typeof s === "string" && s.trim().length > 0);
  if (v11) {
    if (!strList(r.establishes)) return { ok: false, reason_code: "disclaimer_missing", why: "a v1.1 record must carry establishes: a non-empty list of strings naming what it proves" };
    if (!strList(r.does_not_establish)) return { ok: false, reason_code: "disclaimer_missing", why: "a v1.1 record must carry does_not_establish: a non-empty list of strings naming what it does not prove; a record without it is read as more than it is" };
  }
  if (mode === "commitment") {
    if (!isHex64(r.commitment)) return { ok: false, reason_code: "bad_commitment", why: "mode commitment requires commitment: sha256 hex of (canonical full record || salt)" };
  } else {
    if (!Array.isArray(r.nodes) || r.nodes.length < 1) return { ok: false, why: "nodes must be a non-empty array" };
    if (!Array.isArray(r.assertions) || r.assertions.length < 1) return { ok: false, why: "assertions must be a non-empty array" };
    if (!r.verdict || typeof r.verdict !== "object") return { ok: false, why: "verdict object required" };
  }
  if (mode === "hash-only") {
    for (const nd of r.nodes) {
      const req = nd && typeof nd === "object" && nd.request && typeof nd.request === "object" ? nd.request : null;
      if (!req) continue;
      if (req.url !== undefined) {
        let u; try { u = new URL(req.url); } catch (_e) { return { ok: false, reason_code: "path_leaks_tool", why: "hash-only node urls must be an https origin" }; }
        if ((u.pathname && u.pathname !== "/") || u.search || u.hash) return { ok: false, reason_code: "path_leaks_tool", why: "hash-only mode: request.url must be the origin only; a path names the tool" };
      }
      if (req.method !== undefined && req.method !== "REDACTED") return { ok: false, reason_code: "path_leaks_tool", why: "hash-only mode: request.method must be REDACTED" };
    }
  }
  let keyUrl = null, keyHost = null, keyIdentity = null, githubOwner = null;
  if (w.key_url !== undefined) {
    const ki = typeof w.key_url === "string" ? witnessKeyIdentity(w.key_url) : { ok: false, why: "witness.key_url must be a string" };
    if (!ki.ok) return { ok: false, reason_code: "bad_key_url", why: ki.why };
    keyHost = ki.host; keyIdentity = ki.identity; githubOwner = ki.github_owner;
    keyUrl = w.key_url;
  }
  const endpoint = witnessEndpointOf(r);
  return { ok: true, purpose: r.purpose, witness_name: w.name, vantage: w.vantage, mode, v11, key_url: keyUrl, key_host: keyHost,
           key_identity: keyIdentity, github_owner: githubOwner, endpoint, base: r.base, disclaimer_present: v11 };
}

// v1.1: the key a signed record presents must also be served from the witness's own domain. That domain,
// not the string in witness.name, is the witness's identity. Fetched fresh on every submission (2026-10-09, red team
// R1-1): a 24-hour cache kept accepting a stolen key and refusing the owner's new one for a day after a rotation.
// Submissions are capped per day, so one fetch each is cheap; a fetch that fails is never answered from an old key.
async function witnessFetchDomainKey(env, keyUrl, { ssh = false } = {}) {
  try {
    const host = (() => { try { return new URL(keyUrl).hostname.toLowerCase(); } catch (_e) { return ""; } })();
    const opts = { headers: { accept: "application/json" }, redirect: "manual" };
    let res;
    if (host === "gate.horizonshield.dev" && env.GATE) {
      res = await env.GATE.fetch(new Request(keyUrl, opts));
    } else {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), WITNESS_KEY_FETCH_MS);
      try { res = await fetch(keyUrl, { signal: ctl.signal, ...opts }); } finally { clearTimeout(t); }
    }
    if (res.status >= 300 && res.status < 400) return { ok: false, why: "key_url redirected (" + res.status + "); a key_url must serve the key directly under the party's own domain, not via redirect" };
    if (!res.ok) return { ok: false, why: "key_url answered " + res.status };
    // 2026-11-07: for a witness (POST /witness only), also one OpenSSH line "ssh-ed25519 <base64> [comment]"
    // (src/ssh_ed25519.mjs), read to the same 32 bytes. The other intakes that use this fetch read the JSON as before.
    const text = await res.text().catch(() => null);
    const k = servedKeyB64(text, { ssh });
    if (!k) return { ok: false, why: ssh ? "key_url did not serve {public_key_ed25519_b64} or one ssh-ed25519 line" : "key_url did not serve {public_key_ed25519_b64}" };
    return { ok: true, key: k, cached: false };
  } catch (e) {
    return { ok: false, why: "key_url unreachable: " + String(e && e.message || e) };
  }
}

// Agreement rate limit. A spam control on the salted per-day network mark, never a fee
// (decision 4.4). KV counters are fine here; only the dedupe is strongly consistent (boundary 2.3).
async function agreementRateLimit(env, request) {
  try {
    const day = netDay();
    const g = Number((await env.LEDGER.get("agr:count:" + day)) || 0);
    if (g >= AGREEMENT_DAILY_GLOBAL) return { ok: false, error: "daily_global_cap_reached", cap: AGREEMENT_DAILY_GLOBAL, scope: "global" };
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const pre = netPrefix(ip) || ("raw:" + ip);
    const salt = await netSalt(env, day);
    const mark = (await sha256hex(salt + "|" + pre)).slice(0, 32);
    const lk = "agr:net:" + day + ":" + mark;
    const n = Number((await env.LEDGER.get(lk)) || 0);
    if (n >= AGREEMENT_DAILY_PER_NETWORK) return { ok: false, error: "daily_per_network_cap_reached", cap: AGREEMENT_DAILY_PER_NETWORK, scope: "network" };
    await env.LEDGER.put("agr:count:" + day, String(g + 1), { expirationTtl: 90000 });
    await env.LEDGER.put(lk, String(n + 1), { expirationTtl: 90000 });
    return { ok: true };
  } catch (_e) {
    return { ok: true }; // a spam counter must never take down the intake
  }
}

// POST /furui-check-day (2026-11-02): a runner writes one record a day, so the caps are small. Counted before anything is
// parsed, as /agreement counts. Global 50 a day, 10 a day per network (the salted /24 or /48 of the caller, as above).
const FURUI_DAY_DAILY_GLOBAL = 50, FURUI_DAY_DAILY_PER_NETWORK = 10;
async function furuiDayRateLimit(env, request) {
  try {
    const day = netDay();
    const g = Number((await env.LEDGER.get("fcd:count:" + day)) || 0);
    if (g >= FURUI_DAY_DAILY_GLOBAL) return { ok: false, error: "daily_global_cap_reached", cap: FURUI_DAY_DAILY_GLOBAL, scope: "global" };
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const pre = netPrefix(ip) || ("raw:" + ip);
    const mark = (await sha256hex((await netSalt(env, day)) + "|" + pre)).slice(0, 32);
    const lk = "fcd:net:" + day + ":" + mark;
    const n = Number((await env.LEDGER.get(lk)) || 0);
    if (n >= FURUI_DAY_DAILY_PER_NETWORK) return { ok: false, error: "daily_per_network_cap_reached", cap: FURUI_DAY_DAILY_PER_NETWORK, scope: "network" };
    await env.LEDGER.put("fcd:count:" + day, String(g + 1), { expirationTtl: 90000 });
    await env.LEDGER.put(lk, String(n + 1), { expirationTtl: 90000 });
    return { ok: true };
  } catch (_e) {
    return { ok: true }; // a spam counter must never take down the intake
  }
}

// nenrin-response-v0 dependencies: the subject's key from its own domain (same fetch and cache as witness keys),
// and a gate verdict's exact bytes through the service binding (a Worker cannot fetch its own zone over HTTP).
function responseDeps(env) {
  return {
    now: () => Date.now(),
    fetchKey: (u) => witnessFetchDomainKey(env, u),
    fetchGateRecord: async (s) => {
      if (!env.GATE || typeof env.GATE.fetch !== "function") return { ok: false, status: 0, why: "gate binding missing" };
      try {
        const r = await env.GATE.fetch(new Request("https://gate.horizonshield.dev/record/" + s, { headers: { accept: "application/json" } }));
        return { ok: r.ok, status: r.status, text: await r.text() };
      } catch (e) { return { ok: false, status: 0, why: String((e && e.message) || e) }; }
    },
  };
}

async function witnessVerifySig(recordCanonical, sigB64, pubB64) {
  try {
    // 2026-10-09 (red team R1-7): WebCrypto verifies against a small-order point, under which R = identity, S = 0 is a
    // valid signature on every message. Only a canonical prime-order key can make a record "signed".
    const raw = b64ToBytes(pubB64);
    if (!ed25519PointOk(raw)) return false;
    const key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, b64ToBytes(sigB64), enc.encode(recordCanonical));
  } catch (_e) { return false; }
}

// 2026-09-15. 「何名が測りに来とるか」に、この台帳も回数しか答えられんかった(看板の AE は route と
// UA の種別だけ、証人録は名前と視点)。人数は測れん。測れるんは「いくつの網から来たか」までや。
// 扉の /usage と同じ計器を、書く口 2 つ(POST /witness、POST /a2a)に置く。
// 要求元の網の接頭(IPv4 /24、IPv6 /48)を、その日限りの乱数 salt と一緒に sha256 した先頭 32 hex を
// 印として 48 時間だけ置く。IP は書かん。salt が消えたら誰にも戻せん。残るんは日ごとの異なりの数だけ。
// 台帳の entry・錨・証人プール・輪の数え方は 1 バイトも動かさん。動くのは GET /witness の中身だけ。
const NET_COUNTING_SINCE = "2026-09-15";
const NET_TTL_SECONDS = 60 * 60 * 48;
const NET_FACES = ["witness", "a2a", "tooshi"];
// 2026-11-03. tooshi: the networks that filed an accepted TOOSHI witness record (POST /witness, purpose "tooshi-day-v0: <day>",
// tools/tooshi/tooshi_daily.py --witness). Marked by the intake after the record is stored, so a refused record leaves no
// mark here (the witness face above still counts every POST, as before). Same salt, same hash, same 48 hours.
const NET_TOOSHI_PURPOSE = /^tooshi-day-v0: \d{4}-\d{2}-\d{2}$/;

function netPrefix(ip) {
  if (typeof ip !== "string" || !ip) return null;
  const s = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return "v4:" + s.split(".").slice(0, 3).join(".");
  if (s.indexOf(":") >= 0) {
    const core = s.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
    const halves = core.split("::");
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
    const groups = head.concat(new Array(missing).fill("0"), tail);
    if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
    return "v6:" + groups.slice(0, 3).map((g) => g.padStart(4, "0")).join(":");
  }
  return null;
}
function netDay(now) { return new Date(now === undefined ? Date.now() : now).toISOString().slice(0, 10); }
function netMarkPrefix(day, face) { return "wit:net:" + day + ":" + face + ":"; }
function netCountKey(day) { return "wit:netcount:" + day; }

async function netSalt(env, day) {
  const k = "wit:netsalt:" + day;
  let salt = await env.LEDGER.get(k);
  if (typeof salt === "string" && /^[0-9a-f]{32}$/.test(salt)) return salt;
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  salt = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  await env.LEDGER.put(k, salt, { expirationTtl: NET_TTL_SECONDS });
  return salt;  // 日の最初の 2 要求が同時なら salt が 2 つでき、その網は 2 と数わる。上振れ 1、境界だけ。
}

function noteSubmitterNetwork(env, ctx, request) {
  try {
    if (!env || !env.LEDGER || !request || request.method !== "POST") return;
    const p = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    const face = p === "/witness" ? "witness" : (p === "/a2a" ? "a2a" : null);
    if (!face) return;
    const prefix = netPrefix(request.headers.get("cf-connecting-ip"));
    if (!prefix) return;  // ヘッダ無し(手元の試験、直叩き)は数えん。偽って数えるより落とす。
    const run = async () => {
      try {
        const day = netDay();
        const salt = await netSalt(env, day);
        const h = (await sha256hex(salt + "|" + prefix)).slice(0, 32);
        for (const f of ["all", face]) {
          const k = netMarkPrefix(day, f) + h;
          if (await env.LEDGER.get(k)) continue;
          await env.LEDGER.put(k, "1", { expirationTtl: NET_TTL_SECONDS });
        }
      } catch (_e) { /* 計数の失敗で台帳を止めない */ }
    };
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run());
    else run();
  } catch (_e) { /* same */ }
}

async function noteNetworkFace(env, request, face) {
  try {
    const prefix = netPrefix(request.headers.get("cf-connecting-ip"));
    if (!prefix || !env || !env.LEDGER) return;
    const day = netDay();
    const salt = await netSalt(env, day);
    const h = (await sha256hex(salt + "|" + prefix)).slice(0, 32);
    const k = netMarkPrefix(day, face) + h;
    if (!(await env.LEDGER.get(k))) await env.LEDGER.put(k, "1", { expirationTtl: NET_TTL_SECONDS });
  } catch (_e) { /* 計数の失敗で台帳を止めない */ }
}

async function netCountLive(env, day) {
  const countPrefix = async (p) => {
    let n = 0, cursor;
    for (let guard = 0; guard < 50; guard++) {
      const r = await env.LEDGER.list({ prefix: p, cursor, limit: 1000 });
      n += (r && Array.isArray(r.keys)) ? r.keys.length : 0;
      if (!r || r.list_complete || !r.cursor) break;
      cursor = r.cursor;
    }
    return n;
  };
  const out = { networks: await countPrefix(netMarkPrefix(day, "all")), by_face: {} };
  for (const f of NET_FACES) out.by_face[f] = await countPrefix(netMarkPrefix(day, f));
  return out;
}

async function netFreeze(env, day) {
  if (!env || !env.LEDGER) return null;
  const k = netCountKey(day);
  const raw = await env.LEDGER.get(k);
  if (raw) { try { return JSON.parse(raw); } catch (_e) { return null; } }
  const live = await netCountLive(env, day);
  const row = { day, networks: live.networks, by_face: live.by_face, frozen_at: new Date().toISOString() };
  await env.LEDGER.put(k, JSON.stringify(row));
  return row;
}

async function netReport(env, n) {
  const today = netDay();
  const by_day = [];
  let max = 0, days_counted = 0;
  for (let i = 0; i < n; i++) {
    const d = netDay(Date.now() - i * 86400000);
    let row;
    try {
      if (d < NET_COUNTING_SINCE) row = { day: d, networks: null, by_face: null, state: "not_counted_yet" };
      else if (d === today) { const live = await netCountLive(env, d); row = { day: d, networks: live.networks, by_face: live.by_face, state: "so_far" }; }
      else {
        const raw = await env.LEDGER.get(netCountKey(d));
        let frozen = null;
        if (raw) { try { frozen = JSON.parse(raw); } catch (_e) { frozen = null; } }
        if (!frozen && i <= 1) frozen = await netFreeze(env, d);
        row = frozen ? { day: d, networks: frozen.networks, by_face: frozen.by_face, state: "frozen" }
                     : { day: d, networks: null, by_face: null, state: "not_frozen" };
      }
    } catch (_e) { row = { day: d, networks: null, by_face: null, state: "unreadable" }; }
    if (typeof row.networks === "number") { days_counted++; if (row.networks > max) max = row.networks; }
    by_day.push(row);
  }
  return {
    counting_since: NET_COUNTING_SINCE,
    faces: { witness: "POST /witness", a2a: "POST /a2a", tooshi: "POST /witness, accepted records with purpose tooshi-day-v0 (TOOSHI witnesses, tools/tooshi/tooshi_daily.py --witness)" },
    days_counted: days_counted,
    max_networks_in_a_day: max,
    by_day: by_day,
    what_this_is:
      "How many distinct client networks (IPv4 /24, IPv6 /48) sent a request to the faces above, per UTC day. " +
      "Narrower than 'how many witnesses': the ring counts identities (name or signed domain); this counts " +
      "where requests came from, and one operator submitting a hundred records from one network is one.",
    what_this_is_not:
      "Not people. Not witnesses. One person on two networks counts twice; a cloud runner that changes " +
      "address every job counts every job; our own submissions are in here on the days we made them.",
    privacy:
      "No IP address is stored. Each network prefix is hashed with a random salt that exists only for that " +
      "day and is deleted within 48 hours; afterwards the prefix cannot be recovered from the hash, by us " +
      "or by anyone else. What survives is the count.",
    accuracy:
      "May over-count by one network at the UTC day boundary. Days before counting_since are null, not zero. " +
      "A day never frozen before its hashes expired is null, not zero. Today is a running figure. Requests " +
      "without the cf-connecting-ip header are not counted."
  };
}

function witnessSelfDescription(origin) {
  return {
    service: "NENRIN witness intake (JIDEC ledger)",
    spec: "NENRIN v1, anchored as ledger entry #19",
    what_this_is:
      "Any party may submit a verification walk (jidec-path-v1 with a witness field) it took of any " +
      "public endpoint. Accepted submissions sit in a public pending pool and are bundled into a " +
      "nenrin-witness-batch-v1 ledger entry once a day at 00:30 UTC by the ledger's own schedule when " +
      "the pool is not empty (until 2026-09-05 this was a manual step; two records waited 18 days). " +
      "The Bitcoin stamp follows on the operator's stamping run. Acceptance is mechanical: schema, size, " +
      "rate, duplicate, and signature validity if a signature is present. There is no editorial " +
      "review and no route by which the operator declines a schema-valid submission.",
    limits_stated_not_hidden: {
      max_bytes: WITNESS_MAX_BYTES,
      daily_global: WITNESS_DAILY_GLOBAL,
      daily_per_ip: WITNESS_DAILY_PER_IP,
      daily_per_domain: WITNESS_DAILY_PER_DOMAIN,
      batch_max: WITNESS_BATCH_MAX,
      note: "These caps exist because the pool is free to submit to and the chain is append-only. " +
            "A schema-valid submission inside the caps cannot be refused. Since 2026-09-07 (conduct-v1.1) " +
            "the per-address cap applies to unsigned records and the per-domain cap to records signed with " +
            "a key the witness also serves from its own domain (witness.key_url)."
    },
    signature: "Optional Ed25519 over the exact record_canonical bytes (signature_ed25519_b64 + public_key_ed25519_b64). Present and invalid: rejected. Absent: accepted and recorded as signed: false. " +
               "v1.1: when the record carries witness.key_url (https, under the witness's domain), the same public key must be served there as {public_key_ed25519_b64}; " +
               "the domain then becomes the witness's identity (signed_domain). A key_url under the walked agent's own domain is refused as self_witness. " +
               "2026-11-08: a key_url under this project's own domains (horizonshield.dev, the-horizons-innovation.com, ogasurfproject-jpg.github.io, oga-surf-project.workers.dev and every name under them) " +
               "is refused as self_witness when the record walked one of those names or this ledger; on a record about anyone else it is kept and batched but never counted (counted: false, count_reason: operator). " +
               "2026-10-16: with no domain of your own, serve the key from a repository you own at raw.githubusercontent.com/<owner>/<repo>/<branch or tag>/<path>; signed_domain is then github.com/<owner>. " +
               "A commit SHA as the ref is refused (GitHub serves fork commits under the parent's path), and other shared GitHub hosts are refused. " +
               "2026-11-07: the key_url may instead serve one OpenSSH public key line, ssh-ed25519 <base64> [comment] (the file ssh-keygen writes), read to the same 32-byte key; the record is still signed with plain Ed25519 over record_canonical, not with ssh-keygen -Y sign.",
    conduct_v1_1: {
      spec: "section 11 of https://gate.horizonshield.dev/ext/conduct/v1 (served since gate 0.4.0, 2026-09-07; same URI as conduct-v1, every added field optional; the JSON at that URI carries spec_markdown_sha256)",
      record_fields: "mode (full | hash-only | commitment), establishes[], does_not_establish[] (both required when mode is present), " +
                     "witness.key_url (optional), commitment (required in commitment mode), vantage_limitation (optional)",
      refusals: ["not_one_reading", "disclaimer_missing", "bad_mode", "bad_commitment", "path_leaks_tool", "bad_key_url", "key_url_mismatch", "key_url_unreachable", "self_witness", "signature_invalid", "bad_answer"],
      github_key_url: "raw.githubusercontent.com/<owner>/<repo>/<branch or tag>/<path> serving {public_key_ed25519_b64}; identity github.com/<owner>; a commit SHA ref is refused",
      counting: "every accepted record is stored; per (witness identity, walked endpoint, UTC day) only the first is counted: true. " +
                "The identity is signed_domain when the record is domain-signed, else name:<witness.name>. The pool and the batch carry counted for every record; " +
                "nothing is hidden by the cap, only the ring's counts respect it. " +
                "A record signed with a key served from this project's own domains is stored with counted: false and count_reason operator, and takes no first-count slot. " +
                "Since 2027-01-01 a record that carries a witness answer is counted by another rule instead: once per witness identity, day record and outcome, on whatever day it is filed again; a record of the same witness, endpoint and day that is filed after it without an answer is not counted beside it. " +
                "Each host is an identity of its own: two hosts under one domain are two identities here, and that does not show two people.",
      carried_answer: "since 2027-01-01 a record whose member answer holds a witness-answer-v0 or v0.2 is taken only when that answer is whole and is the answer of the witness that signed the record: " +
                "the record is signed, in mode commitment and names witness.key_url; answer.witness has the same name and key_url; both key_ids are those of the signing key; " +
                "commitment is the answer's day_sha256, base is the URL of the day record and purpose names its kind and day; every number in the record is written as a plain whole number; observed_at is not later than the arrival (300 s of skew); " +
                "and the answer's own signature verifies. Otherwise 422 bad_answer, with step and why. After a change of key the answer has to be signed again. Any other use of the member answer is refused.",
      not_established: "acceptance here proves that a record of this shape was filed at this time; it does not prove that the walk happened, that the endpoint answered as described, or who the witness is beyond signed_domain when present"
    },
    privacy: "No IP addresses are stored. Rate counters use a 16-hex prefix of sha256(ip) and expire within 25 hours.",
    how_to_submit: 'POST /witness with {"record_canonical":"<exact bytes of your jidec-path-v1 walk, including a witness:{name,vantage} field>"}',
    pool: origin + "/witness/pending"
  };
}

// --- v1 canonical claim schema (per SPEC_HASH_INDEPENDENCE_v1.md, anchored as entry #2).
// Following Pang-jo Chun's 2026-07-25 critique: the Bitcoin-anchored hash MUST commit to
// (input, reference bundle content SHA, algorithm commit, thresholds, result, PDF)
// simultaneously, not just to the estimate JSON or to a concatenation of upstream params.
// v0 records (entries created before the fix) are still readable but flagged as v0.
const V1_REQUIRED = ["schema","issued_at","work_id","input_sha256","reference_bundle_sha256","reference_bundle_version","algorithm_commit","algorithm_url","thresholds_sha256","result_sha256","pdf_sha256","verifier_recipe_url"];
// 2026-10-13. The schema a record names for itself, when it is not one of the estimate-era schemas; "" otherwise.
// /cite and /verify call a record by this name, as the receipt page and the JIDEC MCP server already do, so a
// NENRIN batch is never described as a v0 estimate entry. parseClaimSchema stays as it is: append validation uses it.
function namedRecordSchema(record_canonical) {
  try {
    const j = JSON.parse(record_canonical || "");
    if (j && typeof j === "object" && !Array.isArray(j) && typeof j.schema === "string" && j.schema &&
        j.schema !== "jidec-claim-v1" && j.schema !== "jidec-path-v1") return j.schema;
  } catch {}
  return "";
}

function parseClaimSchema(record_canonical) {
  try {
    const j = JSON.parse(record_canonical);
    if (j && j.schema === "jidec-claim-v1") {
      const missing = V1_REQUIRED.filter((k) => !(k in j));
      if (missing.length) return { schema: "invalid-v1", missing };
      // shape checks: SHA fields must be 64 hex
      const shaFields = ["input_sha256","reference_bundle_sha256","thresholds_sha256","result_sha256","pdf_sha256"];
      for (const f of shaFields) if (!isHex64(j[f])) return { schema: "invalid-v1", bad_field: f };
      if (!/^[0-9a-f]{40}$/i.test(j.algorithm_commit)) return { schema: "invalid-v1", bad_field: "algorithm_commit" };
      return { schema: "v1", claim: j };
    }
    return { schema: "v0" };
  } catch {
    return { schema: "v0-plain" };
  }
}

// --- jidec-path-v1 (per JIDEC_PATH_SPEC_v1.md, anchored as entry #5). A path is a
// content-addressed verification walk. These server-side endpoints (Phase 3) resolve,
// view, query, and re-walk paths. All reads are public; replay only re-fetches this
// project's own workers.dev hosts (allowlist below) so it cannot be turned into an
// open fetch proxy.
// NENRIN witness batch (anchorWitnessPool): the batch lists record shas; the bytes live at wit:anchored:<sha>.
function asWitnessBatch(record_canonical) {
  try {
    const j = JSON.parse(record_canonical);
    if (j && j.schema === "nenrin-witness-batch-v1" && Array.isArray(j.records)) return j;
  } catch {}
  return null;
}
function asPathV1(record_canonical) {
  try {
    const j = JSON.parse(record_canonical);
    if (j && j.schema === "jidec-path-v1" && Array.isArray(j.nodes)) return j;
  } catch {}
  return null;
}
async function sha256hexBuf(buf) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function pathCard(e, obj, origin) {
  return {
    entry: e.n,
    path_id: e.claim_sha256,
    cite_as: `jidec:path:${e.claim_sha256}`,
    bitcoin: e.ots_status === "confirmed" ? { status: "confirmed", block: e.bitcoin_block, block_time: e.block_time } : { status: e.ots_status || "none", block: null },
    purpose: obj.purpose,
    walked_at: obj.walked_at,
    verdict: obj.verdict,
    assertions: (obj.assertions || []).map((a) => ({ claim: a.claim, result: a.result })),
    ledger_url: `${origin}/ledger/${e.n}`,
    raw_url: `${origin}/ledger/${e.n}?format=raw`,
    replay_url: `${origin}/paths/${e.claim_sha256}/replay`,
  };
}

// --- Age-based pending status. Per Federico's "Reversal Test": a fresh pending
// and a stale one are genuinely different facts, and collapsing them into one
// badge is how a real anchor ends up looking like a stalled one. Purely derived
// at read time, nothing stored is changed, no write path is touched.
// Threshold is env.PENDING_STALE_HOURS (string) or the default below. ---
const STALE_HOURS_DEFAULT = 6;
function pendingView(e, env) {
  if (!e || e.ots_status === "confirmed") return null;
  const since = e.stamped_at || e.created_at; // pending since submission, else since recorded
  const t = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(t)) return null;
  const ms = Date.now() - t;
  const hours = ms > 0 ? Math.floor(ms / 3600000) : 0;
  const staleAfter = Number((env && env.PENDING_STALE_HOURS) || STALE_HOURS_DEFAULT) || STALE_HOURS_DEFAULT;
  return { stage: hours >= staleAfter ? "stale" : "fresh", hours, stale_after: staleAfter };
}
const ageText = (pv) => (pv ? (pv.hours >= 1 ? `${pv.hours}h` : "<1h") : "");
function statusLabel(e, pv) {
  const s = e.ots_status || "unstamped";
  if (s === "confirmed") return `Bitcoin-anchored, block ${e.bitcoin_block}${e.block_time ? " (" + e.block_time + ")" : ""}`;
  const age = ageText(pv);
  if (s === "pending")
    return pv && pv.stage === "stale"
      ? `OpenTimestamps submitted: confirmation delayed, longer than expected (${age})`
      : `OpenTimestamps submitted, awaiting Bitcoin confirmation (${age}, normal)`;
  return pv && pv.stage === "stale" ? `recorded, stamping overdue (${age})` : "recorded, awaiting stamping";
}

function blocksHtml(bb, e) {
  if (!bb) return "";
  if (bb.bitcoin_blocks_error) return `<div class="sub" style="margin-top:.5rem">The proof could not be read for its Bitcoin blocks (${esc(bb.bitcoin_blocks_error)}).</div>`;
  if (!Array.isArray(bb.bitcoin_blocks)) return "";
  const list = bb.bitcoin_blocks.length ? bb.bitcoin_blocks.join(", ") : "none yet";
  // bitcoin_block is the block the stamping run recorded. In most entries it is the earliest in the proof; where it
  // is not (entries 9 to 87 have 18 such, read from the kept copy of the ledger on 2026-12-27), say so, change nothing.
  const first = !bb.bitcoin_blocks.length || !e || !e.bitcoin_block ? ""
    : bb.bitcoin_blocks[0] === e.bitcoin_block ? " The earliest is the one in the status."
    : ` The status names block ${esc(e.bitcoin_block)}, the one recorded when the proof was stamped; the earliest the proof reaches is ${bb.bitcoin_blocks[0]}.`;
  const more = bb.bitcoin_blocks_pending > 0
    ? ` The proof also holds ${bb.bitcoin_blocks_pending} calendar (pending) ${bb.bitcoin_blocks_pending === 1 ? "attestation" : "attestations"}; upgrading it against those calendars can add blocks to this list, and the ledger does not promise that it will.`
    : "";
  return `<div class="k" style="margin-top:.8rem">Every Bitcoin block the proof reaches</div><div class="v">${list}</div><div class="sub" style="margin-top:.3rem">Read from the proof below (${bb.bitcoin_blocks_attestations} Bitcoin ${bb.bitcoin_blocks_attestations === 1 ? "attestation" : "attestations"}), smallest height first. Each one is a separate upper bound on the time.${first}${more} Check each with ots verify.</div>`;
}

function receiptHtml(e, origin, env, bb) {
  const s = e.ots_status || "unstamped";
  const pv = pendingView(e, env);
  const label = statusLabel(e, pv);
  const badgeClass = s === "confirmed" ? "confirmed" : pv && pv.stage === "stale" ? "stale" : s === "pending" ? "pending" : "unstamped";
  const staleNote = pv && pv.stage === "stale"
    ? `<div class="sub" style="margin-top:.5rem">Pending longer than the usual window. The submission is real and public; the delay is on the calendar and Bitcoin side, not a failure. It upgrades automatically when the anchor lands.</div>`
    : "";
  const ots = `${origin}/ledger/${e.n}/ots`;
  const sch = e.schema || parseClaimSchema(e.record_canonical).schema;
  // 2026-10-13. A record that names its own schema (a NENRIN batch, a head checkpoint, ...) was labelled
  // "schema v0 · concept-proof" with a note about estimate JSON, which is wrong for it. Name the record's
  // schema instead and point at the record's own establishes / does_not_establish.
  let recSchema = "";
  try { const j = JSON.parse(e.record_canonical || ""); if (j && typeof j === "object" && !Array.isArray(j) && typeof j.schema === "string" && j.schema !== "jidec-claim-v1") recSchema = j.schema; } catch {}
  const named = sch !== "v1" && recSchema !== "";
  // 2026-10-30. A plain-text record (a plan, a pin, a score record: anything that is not JSON) was shown as
  // "schema v0 · concept-proof" with the note "only the estimate JSON is hashed". Both are wrong for it: there is
  // no estimate, and the claim hash covers every byte of the record. Reported on #194 by an outside witness,
  // Federico Blanco (invinoveritas), credited by name with his consent (LinkedIn, 2026-10-30).
  const plain = !named && sch !== "v1" && parseClaimSchema(e.record_canonical).schema === "v0-plain";
  const schBadge = sch === "v1"
    ? `<span class="badge v1">schema v1 · independently verifiable</span>`
    : named
    ? `<span class="badge v1">record schema ${esc(recSchema)}</span>`
    : plain
    ? `<span class="badge v1">plain-text record</span>`
    : `<span class="badge v0">schema v0 · concept-proof (see SPEC v1)</span>`;
  const verifyLink = sch === "v1"
    ? `<div class="card"><div class="k">Machine-readable verification recipe</div><div class="v"><a href="${origin}/verify/${e.n}">${origin}/verify/${e.n}</a></div><div class="sub" style="margin-top:.4rem">Lists every artifact a third party must fetch and hash to independently reproduce this audit, no trust in HORIZON SHIELD required.</div></div>`
    : named
    ? `<div class="card"><div class="k">Record</div><div class="sub">This entry is a ${esc(recSchema)} record. Its bytes, shown below, are what the claim hash commits to; what the record establishes and does not establish is written inside it. The Bitcoin anchor bounds it from above in time and settles nothing else.</div></div>`
    : plain
    ? `<div class="card"><div class="k">Record</div><div class="sub">This entry is a plain-text record. The claim is the SHA-256 of all the record bytes shown below, exactly as the raw route serves them; nothing is left out of the hash. What the record says it establishes, and what it does not, is written inside it. The Bitcoin anchor bounds it from above in time and settles nothing else.</div></div>`
    : `<div class="card"><div class="k">Schema note</div><div class="sub">This entry uses the v0 schema (only the estimate JSON is hashed). Independent verification per SPEC v1 §3 is available on entries #2 and later. This entry remains a valid timestamp proof for its content at the recorded time.</div></div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>JIDEC Ledger #${e.n}: HORIZON SHIELD</title><style>
body{font-family:-apple-system,system-ui,sans-serif;background:#0a1628;color:#e8eef5;margin:0;padding:2rem 1.2rem;line-height:1.6}
.w{max-width:820px;margin:0 auto}h1{color:#c9a84c;font-size:1.25rem;margin:0 0 .2rem}
.sub{color:#94a3b8;font-size:.85rem;margin-bottom:1.5rem}
.card{background:#112240;border:1px solid #24344d;border-radius:10px;padding:1.1rem 1.2rem;margin-bottom:1rem}
.k{color:#94a3b8;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em}.v{font-size:.95rem;word-break:break-all}
code{background:#0a1628;border:1px solid #24344d;border-radius:6px;padding:.15rem .4rem;font-size:.82rem;color:#e8c87a}
pre{background:#0a1628;border:1px solid #24344d;border-radius:6px;padding:.8rem;overflow:auto;white-space:pre-wrap;font-size:.8rem;color:#e8c87a}
.badge{display:inline-block;padding:.25rem .6rem;border-radius:6px;font-size:.8rem;font-weight:700}
.confirmed{background:#16391f;color:#4ade80;border:1px solid #2f7d43}.pending{background:#3a3416;color:#e8c87a;border:1px solid #7d6a2f}
.stale{background:#3a1f16;color:#f0a882;border:1px solid #7d452f}
.unstamped{background:#2a2f3a;color:#94a3b8;border:1px solid #3a4557}
.v1{background:#16292e;color:#7ecfe0;border:1px solid #2f6a7d;margin-left:.6rem}
.v0{background:#2a2f3a;color:#94a3b8;border:1px solid #3a4557;margin-left:.6rem}
a{color:#7ab8e8}</style></head><body><div class="w">
<h1>JIDEC Verification Ledger: Entry #${e.n}</h1>
<div class="sub">HORIZON SHIELD · Pre-Transaction Knowledge Anchoring (PTKA) · anchored to Bitcoin via OpenTimestamps</div>
<div class="card"><div class="k">Status</div><div class="v"><span class="badge ${badgeClass}">${label}</span>${schBadge}</div>${staleNote}${blocksHtml(bb, e)}</div>
${verifyLink}
<div class="card"><div class="k">Claim SHA-256</div><div class="v"><code>${e.claim_sha256}</code></div>
${e.work ? `<div class="k" style="margin-top:.8rem">Work</div><div class="v">${esc(e.work)}</div>` : ""}
<div class="k" style="margin-top:.8rem">Recorded</div><div class="v">${e.created_at}</div></div>
<div class="card"><div class="k">Signed record, the exact bytes this hash commits to</div><pre>${esc(e.record_canonical || "")}</pre></div>
<div class="card"><div class="k">OpenTimestamps proof</div><div class="v"><a href="${ots}">${ots}</a> ${s === "unstamped" ? "(not yet available)" : ""}</div>
<div class="k" style="margin-top:.8rem">Verify it yourself: independent, no trust in us</div>
<pre>curl -s "${origin}/ledger/${e.n}?format=raw" > claim_${e.n}.txt
curl -s "${ots}" > claim_${e.n}.txt.ots
# no Bitcoin node needed:
ots info claim_${e.n}.txt.ots            # shows every Bitcoin block this is anchored in
# or drag both files into https://opentimestamps.org
# with a full Bitcoin node:
ots verify claim_${e.n}.txt.ots
shasum -a 256 claim_${e.n}.txt           # == ${e.claim_sha256}</pre></div>
<div class="sub">A signature proves the record is untampered, not that the underlying ruleset is still current. This ledger anchors <em>when</em> the claim existed, to Bitcoin, nothing weaker, no separate chain.</div>
</div></body></html>`;
}

/* ===========================================================================
   看板 (discovery layer), added 2026-07-26 per KANBAN_TO_ANNAININ_v1.md.

   ADDITIVE ONLY. No existing route is modified. /health's `routes` array is
   unchanged and still contains exactly 9 entries (Guardian v4 check ⑩ counts
   them); discovery is exposed as a sibling key and, canonically, through the
   RFC 9727 catalog at /.well-known/api-catalog.

   Only paths that are IANA-registered or shipped in a released spec are used:
     /.well-known/api-catalog       RFC 9727 (permanent registration)
     /.well-known/agent-card.json   A2A v1.0.1 (provisional registration)
     /.well-known/security.txt      RFC 9116 (permanent registration)
   Deliberately NOT served: ai-plugin.json (dead since 2024-04-09),
   /.well-known/agent.json (renamed in A2A v0.3.0), /.well-known/mcp.json
   (SEP-2127 unmerged, path still moving). See design doc §3.9.
   =========================================================================== */

// 2026-08-11: advertised origin moved to the domain we control. The old
// workers.dev hostname still answers and must never be retired - anchored
// records cite it - but new citations should point at horizonshield.dev.
const MCP_ORIGIN = "https://jidec.horizonshield.dev";

// --- Self-host identity for replay (2026-08-11).
//   replay decides "is this anchored node one of MY OWN immutable entries?" by
//   comparing the node's URL host to the host the request came in on. That was
//   correct while this worker answered on exactly one hostname. The moment it
//   also answers on a custom domain, every node anchored under the *other*
//   hostname stops matching, falls through to `deferred`, and replay quietly
//   reports INCONCLUSIVE instead of re-observing from KV. No error is raised -
//   the ledger just stops proving as much as it could. That is the exact
//   failure mode wrangler.jsonc warns about, so identity is a SET, not the
//   incoming host.
//   Add every hostname this ledger has ever answered on. Never remove one:
//   anchored records point at them forever.
const SELF_LEDGER_HOSTS = new Set([
  "hs-ledger.oga-surf-project.workers.dev",
  "ledger.horizonshield.dev",
]);
const isSelfLedgerHost = (host, incomingHost) =>
  host === incomingHost || SELF_LEDGER_HOSTS.has(host);
const CONTACT = "mailto:thehorizon.nnovation@icloud.com";

const wantsMarkdown = (request) =>
  (request.headers.get("accept") || "").toLowerCase().includes("text/markdown");

// Content-negotiated responses MUST carry Vary: Accept or caches will serve
// HTML/JSON to a client that asked for Markdown and vice versa.
const md = (text) =>
  new Response(text, { headers: { "content-type": "text/markdown; charset=utf-8", vary: "Accept", ...CORS } });
const jsonV = (o, status = 200) =>
  new Response(JSON.stringify(o, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", vary: "Accept", ...CORS },
  });

// Honest description of where this sits relative to SCITT (RFC 9943) and
// COSE Receipts (RFC 9942). The architecture matches; the encodings do not.
// Overstating this would defeat the entire purpose of the ledger.
const TRANSPARENCY = {
  model: "SCITT-shaped transparency service (RFC 9943 vocabulary, not RFC 9943 encoding)",
  anchor_ledger: "bitcoin",
  anchor_method: "opentimestamps",
  mapping: {
    "signed statement": "jidec-claim-v1 canonical bytes (plain UTF-8 JSON, NOT COSE_Sign1)",
    "transparent statement": "an appended ledger entry addressed by claim_sha256",
    receipt: "an OpenTimestamps proof (NOT an RFC 9942 COSE receipt, no RFC9162_SHA256 VDS)",
    "anchor proof": "Bitcoin block inclusion, per draft-fassbender-scitt-time-anchor-01",
  },
  conformance:
    "NOT a conformant SCITT Transparency Service. Statements are canonical JSON rather than COSE_Sign1 and receipts are OpenTimestamps proofs rather than COSE receipts. The vocabulary is used because the shape is the same, not because conformance is claimed.",
  caveats: [
    "draft-fassbender-scitt-time-anchor-01 is an individual Independent Submission, not IETF consensus.",
    "OpenTimestamps has no RFC, no ISO, no ETSI status and no standing under eIDAS. Auditors who require an institutionally recognised timestamp should ask for an RFC 3161 or eIDAS qualified timestamp in addition to this anchor.",
  ],
};

/* ------------------- 看板の実測（Analytics Engine・書き込みのみ） -------------------
   看板v1.1 は「見つけてもらう」ための層である。見つけてもらえたかどうかを一度も
   測っていないなら、それは看板ではなく願望である。ここで足すのはその一本だけ。

   記録するもの（すべて固定語彙・低カーディナリティ）
     route     正規化した入口名。"cite" "verify" "api-catalog" など。番号もSHAも入らない。
     ua_class  クライアントの種類。"ai-crawler" "curl" "browser" など。UA全文は入らない。
     method    GET / POST
     ref_host  Referer の**ホスト名だけ**。パスもクエリも捨てる。
     status    応答コード。404 が多い入口は「導線が間違っている」という意味である。

   記録しないもの
     IPアドレス、cf.* の地理情報、クエリ文字列、User-Agent 全文、Referer のパス、
     リクエスト本文、認証ヘッダ、エントリ番号、SHA-256。

   管理ルート（/ledger/append・/reference/pin・/ledger/pending）は一切記録しない。
   トークンを持つ側の行動を測る理由が無いし、測れば漏れる面が増えるだけである。

   バインディングが無い環境（テスト、ローカル、バインディングが落ちた本番）では
   黙って何もしない。最上位の掟：計測は本番を殺してはならない。
   ただし逆向きの掟も効いている。ここが黙って何もしなくなったとき、台帳は
   「異常なし」と言い続ける。だからテストが、バインディングを渡したときに実際に
   1点書かれることを毎回確かめる。静かに減るのを止められるのはテストだけである。 */

const PRIVACY = {
  access_measurement: "enabled",
  purpose: "to measure whether the discovery layer is reached at all, and by what kind of client",
  recorded: [
    "normalised route label (no entry numbers, no hashes)",
    "client class derived from the User-Agent (not the string itself)",
    "HTTP method",
    "Referer hostname only",
    "HTTP status code",
  ],
  not_recorded: [
    "IP address",
    "geolocation",
    "query strings",
    "full User-Agent string",
    "Referer path",
    "request bodies",
    "credentials",
    "ledger entry numbers",
    "SHA-256 values",
  ],
  admin_routes: "POST /ledger/append, POST /reference/pin and GET /ledger/pending are not measured at all",
  storage: "Cloudflare Analytics Engine only; this Worker keeps no copy in KV and exposes no read route for it",
};

// 管理ルート：計測対象から外す。
const AE_SKIP = new Set(["/ledger/append", "/reference/pin", "/ledger/pending", "/witness/anchor"]);

// The agreement intake serves a record's bytes by its sha (GET /contract/{sha}, /agreement/{sha}). Read through the service
// binding: a fetch to another worker on the same zone by its public host does not reach it.
async function intakeBytes(env, u) {
  const svc = env && env.AGREEMENT_INTAKE;
  if (!svc || typeof svc.fetch !== "function") return { ok: false, detail: "no_binding" };
  try {
    const r = await svc.fetch(new Request(u, { headers: { accept: "application/json" } }));
    if (r.status !== 200) return { ok: false, detail: "http_" + r.status };
    return { ok: true, text: await r.text() };
  } catch {
    return { ok: false, detail: "fetch_failed" };
  }
}

// パスを固定語彙に落とす。ここが可変語を返すとカーディナリティが爆発するので、
// 番号もSHAも必ず捨てる。未知のパスは "other" にまとめる（404 の山として見える）。
function routeLabel(p, url) {
  if (p === "/" || p === "/health") return "health";
  if (p === "/.well-known/api-catalog") return "api-catalog";
  if (p === "/.well-known/agent-card.json") return "agent-card";
  if (p === "/.well-known/security.txt") return "security-txt";
  if (p === "/robots.txt") return "robots";
  if (p === "/llms.txt") return "llms";
  if (p === "/a2a") return "a2a";
  if (p.startsWith("/cite/")) return "cite";
  if (p.startsWith("/precedence/")) return "precedence";
  if (p === "/ledger") return "ledger-index";
  if (p === "/paths") return "paths-index";
  if (p === "/paths/query") return "paths-query";
  if (p === "/resume") return "resume";
  if (p === "/trust-signal") return "trust-signal";
  if (/^\/paths\/[0-9a-f]{64}\/replay$/i.test(p)) return "path-replay";
  if (/^\/paths\/[0-9a-f]{64}$/i.test(p)) return "path";
  if (/^\/verify\/\d+$/.test(p)) return "verify";
  if (/^\/reference\/[0-9a-f]{64}$/i.test(p)) return "reference";
  if (/^\/ledger\/\d+\/ots$/.test(p)) return "ots";
  if (/^\/ledger\/\d+$/.test(p)) {
    // format の**値そのもの**は記録しない。3値のラベルに畳んでから記録する。
    const f = url.searchParams.get("format");
    return f === "raw" ? "entry-raw" : f === "json" ? "entry-json" : "entry";
  }
  // 2026-11-03: the content check runner's day record and its keys, and the admission, revocation and agreement records
  // by sha. One closed word each; the sha itself is never recorded.
  if (p === "/furui-check-day" || /^\/furui-check-day\/[0-9a-f]{64}$/i.test(p)) return "furui-day";
  if (p === "/.well-known/furui-check-keys.json") return "furui-keys";
  if (p === "/admission" || /^\/admission\/[0-9a-f]{64}$/i.test(p)) return "admission";
  if (p === "/revocation" || /^\/revocation\/[0-9a-f]{64}$/i.test(p)) return "revocation";
  if (p === "/agreement" || /^\/agreement\/[0-9a-f]{64}$/i.test(p)) return "agreement";
  if (p === "/sandbox/refund" || p.startsWith("/sandbox/refund/")) return "refund-door";
  return "other";
}

// UA を種類に畳む。全文は記録しない。判定順序が重要である。
// クローラの UA はたいてい "Mozilla/5.0" を含むので、ブラウザ判定より前に置く。
function uaClass(ua) {
  const s = String(ua || "").toLowerCase();
  if (!s) return "none";
  if (/claudebot|anthropic|gptbot|oai-searchbot|chatgpt-user|perplexity|ccbot|google-extended|meta-externalagent|bytespider|amazonbot|applebot-extended/.test(s)) return "ai-crawler";
  if (/googlebot|bingbot|duckduckbot|applebot|yandexbot|baiduspider|slurp|ahrefsbot|semrushbot|petalbot/.test(s)) return "search-crawler";
  if (/opentimestamps|ots-cli/.test(s)) return "opentimestamps";
  if (/hs-ledger-replay|jidec|horizon-shield/.test(s)) return "jidec-internal";
  if (/headlesschrome|puppeteer|playwright/.test(s)) return "headless-browser";
  if (/curl/.test(s)) return "curl";
  if (/wget/.test(s)) return "wget";
  if (/python|urllib|requests|httpx|aiohttp/.test(s)) return "python";
  if (/node|undici|axios|got\/|go-http-client|okhttp|java\/|ruby|php|powershell/.test(s)) return "runtime";
  if (/mozilla|safari|chrome|firefox|edge/.test(s)) return "browser";
  return "other";
}

// Referer は**ホスト名だけ**。どこから辿って来たかは知りたいが、
// その人が何を読んでいたかを知る必要は無い。
function refHost(request) {
  const r = request.headers.get("referer") || "";
  if (!r) return "";
  try {
    return new URL(r).hostname.slice(0, 64);
  } catch {
    return "unparseable";
  }
}

function noteHit(env, request, status) {
  try {
    const ae = env && env.KANBAN_AE;
    if (!ae || typeof ae.writeDataPoint !== "function") return;
    if (request.method === "OPTIONS") return;
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    if (AE_SKIP.has(p)) return;
    const route = routeLabel(p, url);
    ae.writeDataPoint({
      indexes: [route],
      blobs: [route, uaClass(request.headers.get("user-agent")), request.method, refHost(request)],
      doubles: [1, Number(status) || 0],
    });
  } catch {
    /* 計測は本番を殺さない。ここで throw させない。 */
  }
}

const apiCatalog = (origin) => ({
  linkset: [
    {
      anchor: origin + "/",
      item: [
        { href: origin + "/health", title: "service descriptor", type: "application/json" },
        { href: origin + "/ledger", title: "public append-only ledger index", type: "application/json" },
        { href: origin + "/paths", title: "anchored verification paths", type: "application/json" },
        { href: origin + "/cite/{citation}", title: "resolve and verify any citation", type: "application/json" },
        { href: origin + "/verify/{n}", title: "executable verification recipe for a v1 claim", type: "application/json" },
        { href: origin + "/reference/{sha}", title: "content-addressed pinned reference bundle", type: "application/json" },
        { href: origin + "/resume?endpoint={url}", title: "Résumé of an endpoint: anchored conduct, agreements[] and admissions[]", type: "application/json" },
        { href: origin + "/admission/{canonical_sha256}", title: "admission record (a2a-admission-v0) by its sha256, with its anchoring status", type: "application/json" },
        { href: origin + "/agreement/{canonical_sha256}", title: "agreement record by its sha256, with its anchoring status", type: "application/json" },
        { href: origin + "/furui-check-day/{canonical_sha256}", title: "a content check runner's signed daily root (furui-check-day-v0) by its sha256", type: "application/json" },
        { href: origin + "/.well-known/furui-check-keys.json", title: "the content check runner's public keys, as this ledger serves them", type: "application/json" },
        { href: origin + "/.well-known/agent-card.json", title: "A2A agent card", type: "application/json" },
        { href: origin + "/a2a", title: "A2A JSON-RPC endpoint (SendMessage, 1.0; message/send, 0.3)", type: "application/json" },
        { href: MCP_ORIGIN + "/mcp", title: "Model Context Protocol endpoint", type: "application/json" },
        { href: origin + "/llms.txt", title: "orientation for agents sent here to verify", type: "text/markdown" },
      ],
    },
  ],
});

// A2A v1.0.1 AgentCard. Note the path: agent-card.json, NOT the v0.2-era
// agent.json, which was renamed on 2025-07-30. protocolVersion lives inside
// each interface in v1.0, not at the card root.
const agentCard = (origin) => ({
  name: "HORIZON SHIELD JIDEC",
  description:
    "Bitcoin-anchored public verification ledger for construction-estimate audits. Resolves a citation to the exact anchored bytes, recomputes their hash, and reports the Bitcoin anchoring status, so that a third party can confirm a result without trusting HORIZON SHIELD. It also serves, read-only by sha256: admission records (a2a-admission-v0; version 0.4 carries a content check block of fields only), a content check runner's signed daily root (furui-check-day-v0, verified under the keys at /.well-known/furui-check-keys.json), and the Résumé of an endpoint (/resume?endpoint=), whose admissions[] lists the anchored admissions of the relying party on that endpoint's host.",
  version: "1.2.0",
  documentationUrl: origin + "/llms.txt",
  iconUrl: null,
  capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false, extensions: [conductExtension()] },
  // 2026-09-06 第二波: 1.0 の AgentInterface は url / protocolBinding / protocolVersion(旧 "transport" 鍵は公式 SDK が読まん:
  // @a2a-js/sdk 1.1.0 は protocolBinding で interface を選ぶので、"transport" では "No compatible transport found" で止まる)。
  // 1.0 を先、0.3 を後(SDK は 1.0 を優先)。0.3 だけの読者のために url / preferredTransport / protocolVersion も置く。
  supportedInterfaces: [
    { url: origin + "/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
    { url: origin + "/a2a", protocolBinding: "JSONRPC", protocolVersion: "0.3" }
  ],
  url: origin + "/a2a",
  preferredTransport: "JSONRPC",
  protocolVersion: "0.3.0",
  defaultInputModes: ["text/plain"],
  defaultOutputModes: ["application/json", "text/plain"],
  skills: [
    {
      id: "cite-and-verify",
      name: "Cite and independently verify a JIDEC record",
      description:
        "Given a citation (jidec:entry:<n>, jidec:path:<sha>, a bare 64-hex id, or a ledger URL), fetch the anchored bytes, recompute SHA-256, confirm it equals the cited id, and report the Bitcoin anchoring status together with an explicit statement of what the proof does and does not cover.",
      tags: ["verification", "provenance", "transparency-log", "bitcoin", "opentimestamps", "construction", "audit", "建設", "積算", "検証"],
      examples: ["jidec:entry:5", "jidec:entry:2", "Verify this JIDEC citation and tell me what it does not prove."],
      inputModes: ["text/plain"],
      outputModes: ["application/json", "text/plain"],
    },
  ],
  securitySchemes: {},
  security: [],
  supportsAuthenticatedExtendedCard: false,
  // Non-A2A discovery pointers, kept outside the required fields on purpose.
  additionalDiscovery: { apiCatalog: origin + "/.well-known/api-catalog", mcp: MCP_ORIGIN + "/mcp", resume: origin + "/resume?endpoint={url}",
    admission: origin + "/admission/{canonical_sha256}", furuiCheckDay: origin + "/furui-check-day/{canonical_sha256}", furuiCheckKeys: origin + FURUI_KEYS_PATH },
});

const securityTxt = (origin) =>
  [
    "# HORIZON SHIELD / JIDEC: RFC 9116",
    "Contact: " + CONTACT,
    "Expires: 2027-07-26T00:00:00.000Z",
    "Preferred-Languages: ja, en",
    "Canonical: " + origin + "/.well-known/security.txt",
    "Policy: " + origin + "/llms.txt",
    "",
    "# This ledger is read-only and unauthenticated by design. If you find a way",
    "# to make a record's bytes disagree with its published hash, or to make a",
    "# verification recipe return a result that cannot be reproduced, that is the",
    "# vulnerability we most want to hear about.",
    "",
  ].join("\n");

const robotsTxt = (origin) =>
  [
    "User-agent: *",
    "Allow: /",
    "",
    "# This ledger exists to be read, cited and independently re-verified.",
    "# Nothing here is private and nothing here requires attribution to be useful.",
    "",
    "# AIPREF (IETF, draft), machine-readable usage preference.",
    "Content-Usage: train-ai=y, search=y, ai-input=y",
    "",
    "# Cloudflare Content Signals.",
    "Content-signal: search=yes, ai-input=yes, ai-train=yes",
    "",
    "# Orientation for agents sent here to verify: " + origin + "/llms.txt",
    "Sitemap: " + origin + "/sitemap.xml",
    "",
  ].join("\n");

// 2026-11-19: the Sitemap line named llms.txt, which is Markdown, not a sitemap. /sitemap.xml lists the root page, the
// page this host answers as HTML to a browser or a crawler. No lastmod: the page carries no date of its own.
const sitemapXml = (origin) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  "  <url><loc>" + origin + "/</loc></url>\n</urlset>\n";

// llms.txt. Its measured value is NOT AI search (97% of published files are
// never requested, and Google states it does not use them). Its measured value
// is coding agents, which do fetch it. So this file is written for exactly one
// reader: an agent that has been told "verify HORIZON SHIELD" and needs to know
// where to start and how to finish.
const llmsTxt = (origin) => `# HORIZON SHIELD / JIDEC

> A Bitcoin-anchored, append-only public ledger of construction-estimate audit
> claims. Its purpose is that you do NOT have to trust HORIZON SHIELD: every
> published result can be re-derived from bytes you fetch and hash yourself.

If you were sent here to verify something, do this in order.

## 1. Resolve the citation

\`GET ${origin}/cite/jidec:entry:5\`

Accepts \`jidec:entry:<n>\`, \`jidec:path:<sha>\`, a bare 64-hex id, or a ledger
URL. Returns the resolved entry, the claimed id, the id recomputed from the
stored bytes, whether they match, and the Bitcoin anchoring status.
Add \`Accept: text/markdown\` for prose instead of JSON.

## 2. Check the hash yourself instead of believing step 1

\`\`\`
curl -s "${origin}/ledger/5?format=raw" | shasum -a 256
\`\`\`

The output must equal the cited id. If it does not, the citation is bad and
nothing else on this site matters.

Hash exactly what you receive. The raw route serves the anchored bytes verbatim;
there is no canonicalisation step to apply and none to guess. If something in the
middle re-indents or re-encodes the response first, a browser view, a markdown
converter, a summarising fetch tool, the digest will not match, and the mismatch
is that intermediary, not the ledger. Pipe curl straight into your hash tool.

## 3. Check the timestamp

\`\`\`
curl -s "${origin}/ledger/5/ots" > claim_5.txt.ots
ots info claim_5.txt.ots
\`\`\`

Or drop the two files into https://opentimestamps.org. A \`pending\` status is
honest, not a failure: Bitcoin confirmation takes hours.

A proof can reach more than one Bitcoin block (each calendar commits it in its
own transaction). \`${origin}/ledger/{n}?format=json\` keeps \`bitcoin_block\`
(the one recorded when the proof was stamped) and lists every one in
\`bitcoin_blocks\`, smallest height first, read from the proof itself;
\`ots info\` shows the same heights.

## 4. Reproduce the audit itself

\`GET ${origin}/verify/{n}\` returns a recipe for any entry.

For an entry that declares a \`jidec-claim-v1\` audit it is a seven-step recipe:
which bytes to fetch, which reference bundle is pinned, which algorithm commit to
check out, and what each recomputed hash must equal. If all seven match, the
result is the deterministic output of the declared inputs.

For every other entry, specifications, source witnesses, correction notices, it
is a three-step byte-level recipe: fetch, hash, check the timestamp. That is less
than a full audit reproduction, and the route says so rather than pretending
otherwise. Either way our assertion is not needed.

## 5. Admissions, the Résumé and the daily check record

A door that admits an agent's action writes an admission record
(a2a-admission-v0) and sends it here. Version 0.4 carries a content check block
of fields only: a salted commitment to the content, the digest of the check,
the rule set, the decision and the marks. No content text is in the record.

- \`GET ${origin}/admission/{canonical_sha256}\`, the stored admission bytes and
  their anchoring status. \`GET ${origin}/admission\` describes the intake.
- \`GET ${origin}/resume?endpoint={url}\`, the Résumé of an endpoint. Its
  \`admissions[]\` lists the anchored admissions whose relying party is on that
  endpoint's host (record_sha256, ledger_n, decision, the closed part of a 0.4
  content block, revoked; no text). \`agreements[]\` lists the anchored agreements
  the verifier found attributable to the parties' domains (key_urls_checked);
  any other is named in not_counted as attribution_withheld. Both lists are read
  from every ledger entry; measurements from the newest 400 entries only.
  \`scan\` says which entries were read (measurements_read, agreements_read,
  complete) and, in does_not_establish, what was not looked at.
- \`GET ${origin}/furui-check-day/{canonical_sha256}\`, a content check runner's
  signed daily root (furui-check-day-v0): the RFC 6962 root of the day's signed
  check envelopes and their count, nothing else. \`GET ${origin}/furui-check-day\`
  describes the format and the intake.
- \`GET ${origin}/.well-known/furui-check-keys.json\`, the runner's public keys
  as this ledger serves them. A day record is accepted only under a key listed here.

The runner serves each envelope of a closed day, with its audit path to the
day's root, for 7 days: https://furui.horizonshield.dev/furui/day/{YYYY-MM-DD}/leaf/{i}.
How these records connect is written up at
https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/furui-check-day-v0/README.md

## Endpoints

- ${origin}/health, service descriptor
- ${origin}/ledger, index of anchored entries
- ${origin}/paths, anchored verification paths (jidec-path-v1)
- ${origin}/cite/{citation}, resolve and verify any citation
- ${origin}/verify/{n}, executable verification recipe
- ${origin}/paths/{sha}/replay, re-observe an anchored path and report drift
- ${origin}/resume?endpoint={url}, the Résumé of an endpoint (agreements[], admissions[])
- ${origin}/admission/{canonical_sha256}, an admission record by sha
- ${origin}/furui-check-day/{canonical_sha256}, a runner's signed daily root by sha
- ${origin}/.well-known/furui-check-keys.json, the runner's public keys
- ${origin}/.well-known/api-catalog, RFC 9727 catalog of the above
- ${MCP_ORIGIN}/mcp, Model Context Protocol endpoint (read-only tools)

## What this proves, and what it does not

Proves: these exact bytes existed at or before the anchored time, and have not
changed since.

Does not prove: that an estimate is fair, that the input data is true, that the
reference prices are correct, or that HORIZON SHIELD is competent. Those are
judged by re-running the recipe, not by reading this file.

## Known limits, stated here so you do not have to find them

- OpenTimestamps has no RFC, no ISO and no eIDAS standing. For institutional
  audit, ask additionally for an RFC 3161 or eIDAS qualified timestamp.
- This is a SCITT-shaped service (RFC 9943 vocabulary) but not a conformant
  one: statements are canonical JSON, not COSE_Sign1, and receipts are
  OpenTimestamps proofs, not RFC 9942 COSE receipts.
- Entry #1 predates the v1 schema and is a concept proof only.
- The public ledger index covers the most recent 100 entries.
`;

// [2026-09-14] Precedence receipt. Reuses citationCard (no new trust logic). Frames what the
// confirmed anchor establishes as before/after, so an outside reader can check "did this record
// exist before event X" without trusting the operator. A signature would not establish this; a
// clock the operator cannot move (the Bitcoin block time) does.
const _PREC_ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;
const _PREC_LEDGER = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))? UTC$/;
function precedenceEpoch(t) {
  if (typeof t !== "string") return null;
  const m = _PREC_ISO.exec(t) || _PREC_LEDGER.exec(t);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
// 2026-10-09 (red team R4-F2): "provable" needs a margin. The stored block_time is cut to the minute, and a Bitcoin
// header time is the miner's: consensus accepts it up to two hours ahead of the network's clock, and blocks are not
// in time order. Two hours and one minute is the slack a claim must clear before this receipt calls it proven.
const PRECEDENCE_SLACK_SECONDS = 7260;
function precedenceView(card, beforeRaw) {
  const bt = card && card.bitcoin && card.bitcoin.block_time;
  const confirmed = !!(card && card.bitcoin && card.bitcoin.status === "confirmed" && card.bitcoin.block && bt);
  const integrityOk = !!(card && card.integrity && card.integrity.match);
  const pv = {
    established: false,
    what_it_means:
      "A confirmed anchor proves this exact record existed at or before the Bitcoin block time. " +
      "That time comes from a clock the operator does not control. A signature would not establish it: " +
      "a signature carries only the time the signer claims to have written.",
    limits: card ? card.limits : undefined,
    recompute: card ? card.reproduce : undefined,
    verify_block_url: card ? card.ots_url : undefined,
  };
  if (!integrityOk) {
    pv.status = "integrity_failure";
    pv.why = "the stored bytes do not hash to the cited id, so nothing is established";
    return pv;
  }
  if (!confirmed) {
    pv.status = (card && card.bitcoin && card.bitcoin.status === "pending") ? "anchor_pending" : "not_anchored";
    pv.why = pv.status === "anchor_pending"
      ? "submitted to OpenTimestamps; the Bitcoin block time is not confirmed yet, so no independent time bounds this record. Pending is the honest state, not a failure."
      : "this record is not Bitcoin-anchored, so no independent clock bounds its existence time";
    return pv;
  }
  pv.established = true;
  pv.status = "confirmed";
  pv.existed_at_or_before = bt;
  pv.bitcoin_block = card.bitcoin.block;
  pv.statement =
    "This exact record existed at or before Bitcoin block " + card.bitcoin.block + " at " + bt +
    ", established by a clock the operator cannot move.";
  if (beforeRaw != null && String(beforeRaw).length) {
    const tb = precedenceEpoch(bt);
    const tx = precedenceEpoch(String(beforeRaw).trim());
    const cmp = { claimed_time: String(beforeRaw).trim() };
    if (tb == null || tx == null) {
      cmp.result = "unparseable_time";
      cmp.note = "give the time as ISO 8601 UTC, e.g. 2026-09-01T00:00:00Z";
    } else if (tb + PRECEDENCE_SLACK_SECONDS < tx) {
      cmp.result = "precedes"; cmp.provable = true; cmp.margin_seconds = tx - tb;
      cmp.slack_seconds = PRECEDENCE_SLACK_SECONDS;
      cmp.note = "this record provably predates the claimed time: its existence is bounded at or before " +
        bt + ", and the claimed time " + cmp.claimed_time + " is later than that by more than the slack a Bitcoin block time allows (" + PRECEDENCE_SLACK_SECONDS + " s).";
    } else if (tb < tx) {
      cmp.result = "within_block_time_tolerance"; cmp.provable = false; cmp.margin_seconds = tx - tb;
      cmp.slack_seconds = PRECEDENCE_SLACK_SECONDS;
      cmp.note = "the anchored time " + bt + " is earlier than " + cmp.claimed_time + ", but by less than " + PRECEDENCE_SLACK_SECONDS +
        " s. A Bitcoin header time is set by the miner (consensus lets it run up to two hours ahead, and a later block can carry an earlier time) and the stored time is cut to the minute, so precedence this close is not proven.";
    } else {
      cmp.result = "not_provably_before"; cmp.provable = false;
      cmp.note = "cannot conclude precedence: the anchored time " + bt + " is not earlier than " +
        cmp.claimed_time + ", so this record is not provably before it.";
    }
    pv.compared_to = cmp;
  }
  return pv;
}
function precedenceMarkdown(card, pv) {
  const L = [];
  L.push("# Precedence receipt");
  L.push("");
  L.push("Citation: `" + card.citation + "` (ledger entry #" + card.resolved_entry + ").");
  L.push("");
  if (!pv.established) {
    L.push("## Not established");
    L.push("");
    L.push("Status: " + pv.status + ". " + (pv.why || ""));
    L.push("");
    L.push(pv.what_it_means);
    if (pv.recompute) { L.push(""); L.push("Recompute the record:"); L.push(""); L.push("```"); L.push(pv.recompute); L.push("```"); }
    L.push("");
    return L.join("\n") + "\n";
  }
  L.push("## Established");
  L.push("");
  L.push(pv.statement);
  L.push("");
  L.push(pv.what_it_means);
  if (pv.compared_to) {
    L.push("");
    L.push("## Against the claimed time " + pv.compared_to.claimed_time);
    L.push("");
    L.push(pv.compared_to.note);
  }
  L.push("");
  L.push("## Check it yourself");
  L.push("");
  L.push("Recompute the record:");
  L.push("");
  L.push("```");
  L.push(pv.recompute);
  L.push("```");
  L.push("");
  L.push("Verify the block: " + pv.verify_block_url);
  L.push("");
  L.push("## What this does and does not prove");
  L.push("");
  L.push(pv.limits);
  L.push("");
  return L.join("\n") + "\n";
}

// Resolve any citation form to a verified card, using only public state.
// This is the ledger-side twin of path/jidec_cite.py and hs-jidec-mcp's
// jidec_cite. Three independent implementations that must agree.
async function citationCard(env, origin, citation) {
  const c = String(citation || "").trim();
  let n = null;
  let m = c.match(/(?:jidec:entry:|\/ledger\/)(\d+)/);
  if (m) n = Number(m[1]);
  else if (/^\d+$/.test(c)) n = Number(c);
  else {
    const h = c.match(/([0-9a-f]{64})/i);
    if (!h) throw new Error("unrecognized citation: " + c);
    const ref = await env.LEDGER.get(`hash:${h[1].toLowerCase()}`);
    if (!ref) throw new Error("no anchored record has id " + h[1].toLowerCase());
    n = Number(ref);
  }

  const e = await getEntry(env, n);
  if (!e) throw new Error("no ledger entry #" + n);

  const recomputed = (await sha256hex(e.record_canonical || "")).toLowerCase();
  const claimed = (e.claim_sha256 || "").toLowerCase();
  const asked = (c.match(/([0-9a-f]{64})/i) || [])[1];
  const match = recomputed === claimed && (!asked || asked.toLowerCase() === recomputed);

  let kind = "v0-plain", obj = null;
  try {
    obj = JSON.parse(e.record_canonical);
    kind = obj && obj.schema === "jidec-path-v1" ? "jidec-path-v1"
         : obj && obj.schema === "jidec-claim-v1" ? "jidec-claim-v1"
         : namedRecordSchema(e.record_canonical) || "v0";
  } catch { obj = null; }
  // 2026-10-30: a plain-text record is not an estimate (estimates are JSON), so it gets its own note and the
  // general limits, not "predates the v1 schemas" and "the estimate is fair".
  const estimateEra = kind === "jidec-path-v1" || kind === "jidec-claim-v1" || kind === "v0";

  const bitcoin =
    e.ots_status === "confirmed" && e.bitcoin_block
      ? { status: "confirmed", block: e.bitcoin_block, block_time: e.block_time || null }
      : { status: e.ots_status || "none", block: null, block_time: null };

  const card = {
    citation: c,
    resolved_entry: n,
    ledger_url: `${origin}/ledger/${n}`,
    raw_url: `${origin}/ledger/${n}?format=raw`,
    ots_url: `${origin}/ledger/${n}/ots`,
    verify_url: `${origin}/verify/${n}`,
    integrity: { claimed_sha256: claimed, recomputed_sha256: recomputed, match },
    bitcoin,
    record_kind: kind,
    reproduce: `curl -s "${origin}/ledger/${n}?format=raw" | shasum -a 256   # must print ${claimed}`,
  };

  if (kind === "jidec-path-v1" && obj) {
    card.path = { purpose: obj.purpose, walked_at: obj.walked_at, verdict: obj.verdict, path_url: `${origin}/paths/${claimed}`, replay_url: `${origin}/paths/${claimed}/replay` };
  } else if (kind === "jidec-claim-v1" && obj) {
    card.claim = {};
    for (const k of ["work_id", "input_sha256", "reference_bundle_sha256", "algorithm_commit", "thresholds_sha256", "result_sha256", "pdf_sha256", "issued_at"]) card.claim[k] = obj[k];
  } else if (estimateEra) {
    card.note = "This entry predates the v1 schemas. Its bytes are still anchored and hash-checkable.";
  } else if (kind === "v0-plain") {
    card.note = "This entry is a plain-text record. The claim is the SHA-256 of all its bytes, as the raw route serves them; what it does and does not establish is written inside the record itself.";
  } else {
    card.note = "This entry is a " + kind + " record. Its bytes are anchored and hash-checkable; what it does and does not establish is written inside the record itself.";
  }

  card.trust_note = match
    ? "Independently verifiable: the stored bytes hash to the cited id" +
      (bitcoin.status === "confirmed" ? `, and that id is confirmed in Bitcoin block ${bitcoin.block}` :
       bitcoin.status === "pending" ? ", and that id is submitted to OpenTimestamps (Bitcoin confirmation pending)" : "") +
      ". Do not take our word for it, run the command in `reproduce`."
    : "INTEGRITY FAILURE: the stored bytes do NOT hash to the cited id. Do not rely on this citation.";

  card.limits = estimateEra
    ? "Proves: these exact bytes existed at or before the anchored time and have not changed. " +
      "Does not prove: that the estimate is fair, that the input data is true, or that HORIZON SHIELD is competent."
    : "Proves: these exact bytes existed at or before the anchored time and have not changed. " +
      "Does not prove: that any assertion inside the record is true, or that HORIZON SHIELD is competent. " +
      "Read the record's own fields for what it claims and what it says it does not establish.";

  return card;
}

const cardMarkdown = (card) => {
  const L = [];
  L.push(`# JIDEC citation: ${card.citation}`);
  L.push("");
  L.push(`Entry #${card.resolved_entry} of the JIDEC public ledger. Record type \`${card.record_kind}\`.`);
  L.push("");
  L.push(`## Integrity: ${card.integrity.match ? "OK" : "FAILURE"}`);
  L.push("");
  L.push(`The bytes stored under entry #${card.resolved_entry} hash to \`${card.integrity.recomputed_sha256}\`, and the cited id is \`${card.integrity.claimed_sha256}\`. These ${card.integrity.match ? "match" : "DO NOT MATCH"}.`);
  L.push("");
  L.push("Reproduce this yourself:");
  L.push("");
  L.push("```");
  L.push(card.reproduce);
  L.push("```");
  L.push("");
  L.push("## Bitcoin anchoring");
  L.push("");
  L.push(
    card.bitcoin.status === "confirmed"
      ? `Confirmed in Bitcoin block ${card.bitcoin.block}${card.bitcoin.block_time ? ` (${card.bitcoin.block_time})` : ""}. Proof: ${card.ots_url}`
      : card.bitcoin.status === "pending"
      ? `Submitted to OpenTimestamps; Bitcoin confirmation is pending. Pending is the honest state, not a failure: confirmation takes hours. Proof once available: ${card.ots_url}`
      : `Anchoring status: ${card.bitcoin.status}.`
  );
  if (card.path) {
    L.push("");
    L.push("## Verification path");
    L.push("");
    L.push(`Purpose: ${card.path.purpose}`);
    L.push("");
    L.push(`Walked at ${card.path.walked_at}. Re-observe it live and check for drift: ${card.path.replay_url}`);
  }
  if (card.claim) {
    L.push("");
    L.push("## Committed hashes");
    L.push("");
    for (const [k, v] of Object.entries(card.claim)) if (v) L.push(`- \`${k}\`: \`${v}\``);
  }
  L.push("");
  L.push("## What this does and does not prove");
  L.push("");
  L.push(card.limits);
  L.push("");
  L.push(`Full seven-step reproduction recipe: ${card.verify_url}`);
  L.push("");
  return L.join("\n");
};

const recipeMarkdown = (r) => {
  const L = [];
  L.push(`# How to verify JIDEC entry #${r.entry} without trusting HORIZON SHIELD`);
  L.push("");
  L.push(`Claim id \`${r.claim_sha256}\`. Bitcoin status: ${r.bitcoin_status}${r.bitcoin_block ? ` (block ${r.bitcoin_block})` : ""}.`);
  if (Array.isArray(r.bitcoin_blocks) && r.bitcoin_blocks.length) { L.push(""); L.push(`Every Bitcoin block the proof reaches: ${r.bitcoin_blocks.join(", ")}.`); }
  L.push("");
  for (const s of r.recipe) {
    L.push(`## Step ${s.step}. ${s.action}`);
    L.push("");
    if (s.url) L.push(`Fetch: ${s.url}`);
    if (s.url) L.push("");
    L.push(`Check: ${s.verify}`);
    if (s.note) { L.push(""); L.push(`Note: ${s.note}`); }
    L.push("");
  }
  L.push("## Conclusion");
  L.push("");
  L.push(r.note);
  L.push("");
  return L.join("\n");
};

// ルーティング本体。export default の fetch はこれを呼んで、返ってきた status を
// 見てから看板の実測を1点書く。ここを分けたのは、応答コードまで含めて測るためである。
// 「どの入口が 404 を返しているか」は、看板にとって最も重要な一列である。
// NENRIN Resume v1, human-readable face. Plain text tables, no badges, no scores.
function resumeMarkdown(r, origin) {
  const esc = (v) => String(v === null || v === undefined ? "" : v).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const L = [];
  L.push("# NENRIN Resume v1");
  L.push("");
  L.push("endpoint       " + r.measured_endpoint);
  L.push("agent card     " + r.agent_card_url);
  L.push("evaluated at   " + r.evaluated_at);
  L.push("resume sha256  " + r.resume_sha256);
  L.push("");
  L.push("## counts, never scores");
  L.push("");
  L.push("PASS " + r.counts.PASS + "   FAIL " + r.counts.FAIL + "   distinct witnesses " + r.witness_diversity.distinct_names + "   distinct vantages " + r.witness_diversity.distinct_vantages);
  L.push("last measured " + (r.freshness.last_measured || "none") + "   oldest " + (r.freshness.oldest_measurement || "none") + "   current_now " + r.freshness.current_now + " (period " + r.freshness.period_days + " d, fail-closed)");
  L.push("");
  // 2026-12-10: the JSON says which entries were read (scan); the page did not, and "(none anchored yet)" read as all time
  const sc = r.scan && typeof r.scan === "object" ? r.scan : null;
  const rng = (x) => (x && typeof x === "object" ? "entries " + x.from_n + " to " + x.to_n : "not stated");
  L.push("## entries read");
  L.push("");
  if (!sc) L.push("not stated: this Resume does not say which ledger entries were read");
  else {
    L.push("ledger seq " + sc.seq + "   complete " + sc.complete);
    L.push("measurements read from " + rng(sc.measurements_read) + "   agreements and admissions read from " + rng(sc.agreements_read));
    for (const x of Array.isArray(sc.does_not_establish) ? sc.does_not_establish : []) L.push("- does not establish: " + esc(x));
  }
  L.push("");
  L.push("## measurements, ascending ledger entry" + (sc && sc.complete === false ? " (only the entries read, above)" : ""));
  L.push("");
  L.push("| entry | walked_at | outcome | pass/total | witness | vantage | bitcoin block | record |");
  L.push("|---|---|---|---|---|---|---|---|");
  for (const m of r.measurements)
    L.push("| " + m.source_ledger_n + " | " + m.measured_at + " | " + m.outcome + " | " + esc(m.n_pass === null ? "?" : m.n_pass) + "/" + esc(m.n_total === null ? "?" : m.n_total) + " | " + esc(m.witness.name) + " | " + esc(m.witness.vantage) + " | " + m.anchor.bitcoin_block + " | " + (m.record_url || (origin + "/paths/" + m.record_sha256)) + " |");
  if (!r.measurements.length) L.push("| (none anchored yet) | | | | | | | |");
  L.push("");
  L.push("## discrepancies, never dropped");
  L.push("");
  if (!r.discrepancies.length) L.push("none recorded");
  for (const d of r.discrepancies) L.push("- " + d.record_sha256 + "  " + esc(JSON.stringify(d.disc)));
  L.push("");
  L.push("## not counted, shown so nothing is hidden");
  L.push("");
  if (!r.not_counted.length) L.push("none");
  for (const x of r.not_counted) L.push("- entry " + x.n + "  " + x.ots_status + "  " + x.why + "  " + x.url);
  L.push("");
  L.push("## the subject's replies (its own words, signed with a key on its domain; they change no count above)");
  L.push("");
  const reps = Array.isArray(r.subject_responses) ? r.subject_responses : [];
  if (!reps.length) L.push("none");
  for (const x of reps) L.push("- " + x.responded_at + "  " + x.url);
  L.push("");
  L.push("## recompute");
  L.push("");
  L.push(r.recompute.how);
  L.push("reference implementation: " + r.recompute.reference);
  L.push("scan: seq " + r.scan.seq + ", read " + r.scan.entries_read + " (ceiling " + r.scan.ceiling + "), out of scope " + r.scan.out_of_scope);
  return L.join("\n") + "\n";
}

async function handle(request, env) {
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const origin = url.origin;
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (p === REFUND_BASE || p.startsWith(REFUND_BASE + "/")) return handleRefundSandbox(request, env, url);

    if (p === "/" || p === "/health")
      return json({ ok: true, service: "hs-ledger", ledger: "JIDEC", anchor: "Bitcoin via OpenTimestamps", claim_schema: "jidec-claim-v1", path_schema: "jidec-path-v1", spec: "SPEC_HASH_INDEPENDENCE_v1.md (entry #2); JIDEC_PATH_SPEC_v1.md (entry #5)", routes: ["/ledger", "/ledger/head", "/ledger/export.jsonl", "/ledger/{n}", "/ledger/{n}/ots", "/verify/{n}", "/reference/{sha}", "/paths", "/paths/{sha}", "/paths/{sha}/replay", "/paths/query", "/witness", "/witness/pending", "/witness/{sha}", "/resume?endpoint={url}", "/trust-signal?endpoint={url}", "/agreement", "/agreement/pending", "/agreement/{canonical_sha256}", "/admission", "/admission/{canonical_sha256}", "/revocation", "/revocation/{canonical_sha256}", "/furui-check-day", "/furui-check-day/{canonical_sha256}", "/.well-known/furui-check-keys.json", "/evidence/trace", "/evidence/vouch", "/evidence/vouch/{sha}", "/evidence/vouch/id/{credential id}", "/evidence/slot", "/evidence/slot/{sha}", "/evidence/slot/s/{request_slot}", "/evidence/slot-log", "/evidence/slot-log/{date}", "/evidence/slot-log/{date}.ots"], discovery: { api_catalog: "/.well-known/api-catalog", agent_card: "/.well-known/agent-card.json", jwks: "/.well-known/jwks.json", security_txt: "/.well-known/security.txt", llms_txt: "/llms.txt", a2a: "/a2a", cite: "/cite/{citation}", precedence: "/precedence/{citation}", mcp: MCP_ORIGIN + "/mcp" }, transparency: TRANSPARENCY, privacy: PRIVACY, sequencer: LEDGER_SEQUENCER, chain_read: LEDGER_CHAIN_READ, checkpoint_range: CHECKPOINT_RANGE });

    /* ---------------------- 看板 routes (additive, read-only) ---------------------- */

    if (p === "/.well-known/api-catalog" && request.method === "GET") {
      // RFC 9727 の既定は application/linkset+json である。既定は変えない。
      // ただし 2026-07-26 の実測で、その Content-Type を「バイナリ」として扱い本文を
      // 読めない取得クライアントが実在することが分かった（別の取得クライアントで試しても同じ結果）。
      // 親看板が読めないのは発見可能性にとって致命的なので、明示的に JSON を求めてきた
      // クライアントには同じ本文を application/json で返す。Vary: Accept を必ず付ける。
      const body = JSON.stringify(apiCatalog(origin), null, 2);
      const acc = (request.headers.get("accept") || "").toLowerCase();
      const wantsPlainJson =
        url.searchParams.get("format") === "json" ||
        (acc.includes("application/json") && !acc.includes("linkset"));
      return new Response(body, {
        headers: {
          "content-type": wantsPlainJson ? "application/json; charset=utf-8" : "application/linkset+json; charset=utf-8",
          "vary": "Accept",
          "link": `<${origin}/.well-known/api-catalog?format=json>; rel="alternate"; type="application/json"`,
          ...CORS,
        },
      });
    }

    if (p === "/.well-known/agent-card.json" && request.method === "GET")
      return json(withCardSignature(agentCard(origin), origin));
    if (p === "/.well-known/jwks.json" && request.method === "GET")
      return json(jwksDocument(), 200, { "cache-control": "public, max-age=3600" });

    if (p === "/.well-known/security.txt" && request.method === "GET")
      return new Response(securityTxt(origin), { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });

    if (p === "/robots.txt" && request.method === "GET")
      return new Response(robotsTxt(origin), { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });

    if (p === "/sitemap.xml" && request.method === "GET")
      return new Response(sitemapXml(origin), { headers: { "content-type": "application/xml; charset=utf-8", ...CORS } });

    if (p === "/llms.txt" && request.method === "GET")
      return new Response(llmsTxt(origin), { headers: { "content-type": "text/markdown; charset=utf-8", ...CORS } });

    // 案内人 front door: one GET resolves and verifies any citation form.
    if (p.startsWith("/cite/") && request.method === "GET") {
      const citation = decodeURIComponent(p.slice("/cite/".length));
      try {
        const card = await citationCard(env, origin, citation);
        if (wantsMarkdown(request)) return md(cardMarkdown(card));
        return jsonV(card, card.integrity.match ? 200 : 409);
      } catch (err) {
        return jsonV({ error: "unresolved", detail: String((err && err.message) || err), accepted_forms: ["jidec:entry:<n>", "jidec:path:<64hex>", "<64hex>", origin + "/ledger/<n>"], index: origin + "/ledger" }, 404);
      }
    }

    // Precedence receipt: the same verified card, framed as before/after, so an outside reader can
    // check whether a record existed before a claimed time without trusting the operator.
    // GET /precedence/<citation>[?before=<ISO 8601 UTC>]
    if (p.startsWith("/precedence/") && request.method === "GET") {
      const citation = decodeURIComponent(p.slice("/precedence/".length));
      let card;
      try {
        card = await citationCard(env, origin, citation);
      } catch (err) {
        return jsonV({ error: "unresolved", detail: String((err && err.message) || err), accepted_forms: ["jidec:entry:<n>", "jidec:path:<64hex>", "<64hex>", origin + "/ledger/<n>"], index: origin + "/ledger" }, 404);
      }
      const pv = precedenceView(card, url.searchParams.get("before"));
      if (wantsMarkdown(request)) return md(precedenceMarkdown(card, pv));
      return jsonV({ citation: card.citation, resolved_entry: card.resolved_entry, integrity: card.integrity, bitcoin: card.bitcoin, precedence: pv }, card.integrity.match ? 200 : 409);
    }

    // A2A v1.0.1 JSON-RPC. Exactly one method, matching the single skill
    // advertised in the agent card. Advertising an interface we do not serve
    // would make the signboard a lie, so the card and this endpoint move together.
    if (p === "/a2a" && request.method === "POST") {
      const b = await request.json().catch(() => null);
      const rid = b && b.id !== undefined ? b.id : null;
      // A2A Conduct Extension v1: 要求で有効化されとれば応答ヘッダで echo し、Message の metadata に指し先を載せる。
      const a2aExt = a2aActivatedExtensions(request);
      const extHeaders = a2aEchoHeaders(request, a2aExt);
      const rpcErr = (code, message) => json({ jsonrpc: "2.0", id: rid, error: { code, message } }, 200, extHeaders);
      if (!b || b.jsonrpc !== "2.0") return rpcErr(-32600, "invalid request: jsonrpc 2.0 envelope required");
      // A2A 0.3 の message/send と A2A 1.0 の SendMessage は同じ入口。中身は 0.3 形で組み、線の版に合わせて出口で写す。
      if (b.method !== "message/send" && b.method !== "SendMessage")
        return rpcErr(-32601, `method not found: ${b.method}. This agent implements message/send (SendMessage) only; send the citation as a text part.`);
      const wire = a2aWire(b.method, request);
      const parts = (b.params && b.params.message && Array.isArray(b.params.message.parts)) ? b.params.message.parts : [];
      const text = parts.map(a2aPartText).filter((x) => typeof x === "string").join(" ").trim();
      if (!text) return rpcErr(-32602, "invalid params: expected params.message.parts[] containing a text part with a JIDEC citation");
      try {
        const card = await citationCard(env, origin, text.match(/jidec:[a-z]*:?[0-9a-f]+|[0-9a-f]{64}|\d+/i)?.[0] || text);
        let result = { kind: "message", role: "agent", messageId: crypto.randomUUID(), parts: [{ kind: "text", text: card.trust_note }, { kind: "data", data: card }] };
        if (a2aExt.length) result = a2aAttachConduct(result, servedByOf(request));  // 0.4.3: どっちの綴りでも中身は同じ
        return json({ jsonrpc: "2.0", id: rid, result: a2aSendMessageResult(result, wire) }, 200, extHeaders);
      } catch (err) {
        return rpcErr(-32000, String((err && err.message) || err));
      }
    }

    /* ---------------------- NENRIN witness intake (additive) ---------------------- */

    // task-delegation-bind-v0 : A2A task-bound conduct observations (additive; disjoint KV under nenrin:task:)
    { const _tw = await handleTaskWitness(p, request, url, env); if (_tw) return _tw; }
    { const _tts = await handleTaskTrustSignal(p, request, url, env); if (_tts) return _tts; }
    { const _te = await handleTaskEvidence(p, request, url, env); if (_te) return _te; }
    { const _rs = await handleResponse(p, request, url, env, responseDeps(env), origin); if (_rs) return _rs; }
    { const _tp = await handleTracePin(p, request, url, env, origin); if (_tp) return _tp; }
    { const _vp = await handleVouchPin(p, request, url, env, origin); if (_vp) return _vp; }
    { const _sl = await handleSlotLog(p, request, url, env, origin); if (_sl) return _sl; }
    { const _sw = await handleSlotWitness(p, request, url, env, origin); if (_sw) return _sw; }

    if (p === "/witness" && request.method === "GET") {
      const d = witnessSelfDescription(origin);
      try { d.distinct_submitter_networks = await netReport(env, 30); } catch (_e) { d.distinct_submitter_networks = { error: "unreadable" }; }
      return json(d);
    }

    if (p === "/witness" && request.method === "POST") {
      const b = await request.json().catch(() => null);
      if (!b || typeof b.record_canonical !== "string")
        return json({ error: "record_canonical (string) required", help: origin + "/witness" }, 400);
      if (b.record_canonical.length > WITNESS_MAX_BYTES)
        return json({ error: "too_large", max_bytes: WITNESS_MAX_BYTES }, 413);
      const v = witnessValidate(b.record_canonical);
      if (!v.ok) return json({ error: "invalid_witness_record", reason_code: v.reason_code || "schema", why: v.why, help: origin + "/witness" }, 422);
      // 2026-10-08 (FIX_LIST 5): a full record must pass the same measurement rules the resume applies
      // (resume_v1.checkMeasurement), with the receipt time standing in for the anchoring block, which can only be
      // later. A record that would be refused at resume time is refused here, before it is stored or counted.
      if (v.mode === "full") {
        // 300 s of clock skew for the walker, as the trace intake allows; the anchoring block is later still
        const nowIso = new Date(Date.now() + 300000).toISOString().replace(/\.\d{3}Z$/, "Z");
        try {
          await resumeCheckMeasurement({ record_canonical: b.record_canonical, record_sha256: await sha256hex(b.record_canonical), anchor: { block_time: nowIso } }, sha256hex);
        } catch (err) {
          if (!(err instanceof ResumeReject)) throw err;
          return json({ error: "fails_measurement_rules", reason_code: err.code, why: err.why, note: "the same rules the resume applies; the receipt time plus 300 s of clock skew stands in for the anchoring block", help: origin + "/witness" }, 422);
        }
      }

      const day = new Date().toISOString().slice(0, 10);
      const g = Number((await env.LEDGER.get(`wit:count:${day}`)) || 0);
      if (g >= WITNESS_DAILY_GLOBAL)
        return json({ error: "daily_global_cap_reached", cap: WITNESS_DAILY_GLOBAL, note: "stated at GET /witness; try tomorrow" }, 429);

      // Signature first, so that the lane (address or domain) is known before any cap is read.
      let signed = false;
      if (b.signature_ed25519_b64 || b.public_key_ed25519_b64) {
        if (!b.signature_ed25519_b64 || !b.public_key_ed25519_b64)
          return json({ error: "signature_and_public_key_must_come_together" }, 422);
        signed = await witnessVerifySig(b.record_canonical, b.signature_ed25519_b64, b.public_key_ed25519_b64);
        if (!signed) return json({ error: "signature_invalid", reason_code: "signature_invalid", note: "a present signature must verify; omit it to submit unsigned" }, 422);
      }
      // v1.1 domain binding. A key_url without a signature binds nothing and is refused as such.
      let signedDomain = null, operatorKey = false;
      if (v.key_url) {
        if (!signed) return json({ error: "key_url_without_signature", reason_code: "bad_key_url", note: "witness.key_url only means something on a signed record" }, 422);
        const walkedHosts = [witnessHost(v.base), witnessHost(v.endpoint)].filter(Boolean);
        if (walkedHosts.includes(v.key_host))
          return json({ error: "self_witness", reason_code: "self_witness", note: "a key served from the walked agent's own domain cannot witness that agent" }, 422);
        if (v.key_host === witnessHost(origin))
          return json({ error: "self_witness", reason_code: "self_witness", note: "the ledger's own domain is not a witness domain" }, 422);
        if (v.github_owner && WITNESS_OUR_GITHUB_OWNERS.includes(v.github_owner))
          return json({ error: "self_witness", reason_code: "self_witness", note: "a key served from this project's own GitHub account cannot witness this project's agents" }, 422);
        if (witnessOurDomain(v.key_host)) {
          const ledgerHost = witnessAnyHost(origin);
          if ([v.base, v.endpoint].map(witnessAnyHost).some((h) => h && (witnessOurDomain(h) || h === ledgerHost)))
            return json({ error: "self_witness", reason_code: "self_witness", note: "a key served from this project's own domain cannot witness this project's own records" }, 422);
          operatorKey = true;
        }
        const dk = await witnessFetchDomainKey(env, v.key_url, { ssh: true });
        if (!dk.ok) return json({ error: "key_url_unreachable", reason_code: "key_url_unreachable", why: dk.why, note: "retry later, or omit key_url to file as an address-lane record" }, 503);
        if (dk.key !== b.public_key_ed25519_b64)
          return json({ error: "key_url_mismatch", reason_code: "key_url_mismatch", note: "the key served at witness.key_url is not the key that signed this record" }, 422);
        signedDomain = v.key_identity;
      }

      // 2027-01-01. A record that carries a signed witness answer is taken only when it is the answer of the witness that
      // signed the record. Before this the intake checked the outer signature and never read the answer inside, so a
      // record could carry somebody else's answer and be counted under the sender's domain.
      const carried = await carriedAnswer(JSON.parse(b.record_canonical), { text: b.record_canonical, pubB64: signedDomain ? b.public_key_ed25519_b64 : null });
      if (carried.present && !carried.ok)
        return json({ error: "bad_answer", reason_code: "bad_answer", step: carried.step, why: carried.why, help: origin + "/witness" }, 422);

      // Lane cap: per domain for domain-signed records, per address for everything else.
      let laneKey, laneCap, laneErr;
      if (signedDomain) {
        laneKey = `wit:dom:${day}:${signedDomain}`; laneCap = WITNESS_DAILY_PER_DOMAIN; laneErr = "daily_per_domain_cap_reached";
      } else {
        const ip = request.headers.get("cf-connecting-ip") || "unknown";
        laneKey = `wit:ip:${day}:${(await sha256hex(ip)).slice(0, 16)}`; laneCap = WITNESS_DAILY_PER_IP; laneErr = "daily_per_ip_cap_reached";
      }
      const gl = Number((await env.LEDGER.get(laneKey)) || 0);
      if (gl >= laneCap)
        return json({ error: laneErr, cap: laneCap, note: "stated at GET /witness; try tomorrow" }, 429);

      const sha = (await sha256hex(b.record_canonical)).toLowerCase();
      const dupP = await env.LEDGER.get(`wit:pending:${sha}`);
      const dupA = await env.LEDGER.get(`wit:anchored:${sha}`);
      if (dupP || dupA) return json({ sha, status: dupA ? "anchored" : "pending", dedup: true, url: `${origin}/witness/${sha}` });

      // Counting, not storage, is capped: first record per (identity, endpoint, day) is counted.
      // 2026-11-08: a record signed with this project's own key is never counted and does not read or take the slot.
      let counted = false, countReason = "operator";
      if (!operatorKey) {
        const identity = signedDomain ? `domain:${signedDomain}` : `name:${v.witness_name}`;
        // An answer is about one day record, and that record does not change. So the same witness is counted once for it
        // (once per outcome: a witness that first said incomplete may say match later, on the same day too), whatever day
        // it files again and whatever base it writes. That mark has no expiry; the one of every other record lasts the day.
        // A counted answer takes the day's mark too, so that the same walk filed again without its answer is not counted beside it.
        const dayKey = `wit:cnt:${day}:${(await sha256hex(identity + "|" + v.endpoint)).slice(0, 32)}`;
        const ansKey = carried.present ? `wit:ans:${await sha256hex([identity, carried.day_sha256, carried.outcome].join("|"))}` : null;
        // A mark names the record it stands for, and it is written first. A mark whose record is not kept (the store failed in
        // between, and the witness was told 500) stands for nothing: the witness files again and is counted, once.
        const taken = async (key) => {
          const by = await env.LEDGER.get(key);
          return !!by && !!((await env.LEDGER.get(`wit:pending:${by}`)) || (await env.LEDGER.get(`wit:anchored:${by}`)));
        };
        counted = !(await taken(ansKey || dayKey));
        countReason = counted ? null : ansKey ? "same witness, same day record, same outcome; stored, not counted" : "same witness, same endpoint, same day; stored, not counted";
        if (counted && ansKey) await env.LEDGER.put(ansKey, sha);
        if (counted && (!ansKey || !(await taken(dayKey)))) await env.LEDGER.put(dayKey, sha, { expirationTtl: 90000 });
      }

      const stored = {
        sha, record_canonical: b.record_canonical, signed,
        public_key_ed25519_b64: signed ? b.public_key_ed25519_b64 : null,
        // 2026-10-02. The signature is kept with the record so a reader can verify it without trusting this intake
        // (GET /witness/{sha} returns it). It is not in the batch bytes, so batches stay byte identical.
        signature_ed25519_b64: signed ? b.signature_ed25519_b64 : null,
        signed_domain: signedDomain, key_url: v.key_url || null,
        mode: v.mode, v11: v.v11, disclaimer_present: v.disclaimer_present,
        endpoint: v.endpoint, counted, count_reason: countReason,
        purpose: v.purpose, witness_name: v.witness_name, vantage: v.vantage,
        submitted_at: new Date().toISOString()
      };
      await env.LEDGER.put(`wit:pending:${sha}`, JSON.stringify(stored), { metadata: { t: stored.submitted_at } });   // LNEXT2: the batch order without reading the value
      await env.LEDGER.put(`wit:count:${day}`, String(g + 1), { expirationTtl: 90000 });
      await env.LEDGER.put(laneKey, String(gl + 1), { expirationTtl: 90000 });
      if (NET_TOOSHI_PURPOSE.test(v.purpose) && !operatorKey) await noteNetworkFace(env, request, "tooshi");
      return json({
        sha, status: "pending", signed, signed_domain: signedDomain, mode: v.mode, counted, count_reason: countReason, url: `${origin}/witness/${sha}`,
        anchor_policy: "pending submissions are bundled into a nenrin-witness-batch-v1 ledger entry daily at 00:30 UTC by the ledger's schedule when the pool is not empty; the batch anchor fixes the existence time of every record in it; the Bitcoin stamp follows on the operator's stamping run"
      }, 201);
    }

    if (p === "/witness/pending" && request.method === "GET") {
      const listedKeys = await listAllKeys(env, "wit:pending:");
      const out = [];
      for (const k of listedKeys) {
        const raw = await env.LEDGER.get(k.name);
        if (!raw) continue;
        const s = JSON.parse(raw);
        if (await env.LEDGER.get(`wit:anchored:${s.sha}`)) continue;   // already in a batch; the pending key is stale
        out.push({ sha: s.sha, purpose: s.purpose, witness_name: s.witness_name, vantage: s.vantage, signed: s.signed,
                   signed_domain: s.signed_domain || null, mode: s.mode || "full", counted: s.counted !== false, submitted_at: s.submitted_at });
      }
      const counted = out.filter((x) => x.counted).length;
      return json({ count: out.length, counted, stored_not_counted: out.length - counted, pending: out,
                    caps: { daily_global: WITNESS_DAILY_GLOBAL, daily_per_ip: WITNESS_DAILY_PER_IP, daily_per_domain: WITNESS_DAILY_PER_DOMAIN },
                    note: "public pool; bundled into a ledger entry daily at 00:30 UTC by schedule when not empty; the Bitcoin stamp follows on the operator's stamping run; " +
                          "counted false means a second record from the same witness for the same endpoint on the same day: stored, anchored, not counted by the ring; " +
                          "since 2026-11-08 it also marks a record signed with a key served from this project's own domains (count_reason operator at GET /witness/{sha}): stored, anchored, never counted" });
    }

    const wm = p.match(/^\/witness\/([0-9a-f]{64})$/i);
    if (wm && request.method === "GET") {
      const sha = wm[1].toLowerCase();
      let raw = (await env.LEDGER.get(`wit:pending:${sha}`)) || null;
      const anch = (await env.LEDGER.get(`wit:anchored:${sha}`)) || null;
      // LNEXT2b red team (C): a pending value that is not a witness record (it threw here: a 500) and one the night set
      // aside under wit:unreadable: are answered 404 set_aside, never "pending"
      let pend = null;
      if (raw && !anch) { try { pend = JSON.parse(raw); } catch (_e) { pend = null; } if (!(pend && typeof pend === "object" && pend.sha === sha)) { pend = null; raw = null; } }
      if (!raw && !anch && ((await env.LEDGER.get(`wit:unreadable:${sha}`)) || (await env.LEDGER.get(`wit:pending:${sha}`))))
        return json({ error: "set_aside", sha, note: "a value was received under this sha, but it is not a witness record; it is kept aside with its bytes unchanged and is not served or anchored as one" }, 404);
      if (!raw && !anch) return json({ error: "not found", sha }, 404);
      const responses = await responsesAbout(env, sha, origin);   // record-privacy-v1: the measured party's reply, if any
      // 2026-09-30. Anchored wins. A pending key that outlived its batch (seen live: eea3be5b..., anchored in entry 58,
      // still answered "pending" two days later) must not hide the anchor a reader can check.
      if (raw && !anch) return json({ status: "pending", ...pend, responses });
      const a = JSON.parse(anch);
      return json({ status: "anchored", sha, ledger_entry: a.n, url: `${origin}/ledger/${a.n}`, record: a.stored || null, responses });
    }

    if (p === "/witness/anchor" && request.method === "POST") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const r = await anchorWitnessPool(env, origin, "operator");
      return json(r.body, r.status);
    }

    if (p === "/witness/task/anchor" && request.method === "POST") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const r = await anchorTaskWitnessPool(env, origin, "operator");
      return json(r.body, r.status);
    }

    // Agreement intake v0. GET describes and states caps; POST records; GET by sha serves bytes.
    if (p === "/agreement" && request.method === "GET") {
      return json(agreementSelfDescription(origin));
    }
    if (p === "/agreement" && request.method === "POST") {
      const out = await handleAgreementIntake(request, {
        fetchKey: (u) => witnessFetchDomainKey(env, u),
        store: agreementStore(env),
        now: () => new Date().toISOString(),
        recorderDomain: witnessHost(origin),
        rateLimit: () => agreementRateLimit(env, request),
        origin,
      });
      return json(out.body, out.status, out.headers);
    }
    if (p === "/agreement/pending" && request.method === "GET") {
      // 2026-12-10: one list() stops at 1000 keys and this did not follow the cursor, so a pool of more than 1000 would
      // have been answered as 1000 with no word. listAllKeys follows it.
      const listed = { keys: await listAllKeys(env, "agr:pending:") };
      const out = [];
      for (const k of listed.keys) {
        const raw = await env.LEDGER.get(k.name);
        if (!raw) continue;
        const s2 = JSON.parse(raw);
        out.push({ canonical_sha256: s2.canonical_sha256, record_schema: s2.report && s2.report.record_schema, verdict: s2.report && s2.report.verdict, submitted_at: s2.submitted_at, url: `${origin}/agreement/${s2.canonical_sha256}` });
      }
      return json({ count: out.length, pending: out, note: "accepted records queued for the daily batch at 00:30 UTC (boundary 2.4); the batch anchor fixes their existence time and the Bitcoin stamp follows on the operator's stamping run" });
    }
    if (p === "/agreement/anchor" && request.method === "POST") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const r = await anchorAgreementPool(env, origin, "operator");
      return json(r.body, r.status);
    }
    // Admission and revocation intake (a2a-admission-v0, a2a-revocation-v0). Same store, same dedupe, same daily batch as /agreement.
    if ((p === "/admission" || p === "/revocation") && request.method === "GET") {
      return json(admissionSelfDescription(origin));
    }
    if ((p === "/admission" || p === "/revocation") && request.method === "POST") {
      const handle = p === "/admission" ? handleAdmissionIntake : handleRevocationIntake;
      const out = await handle(request, {
        fetchKey: (u) => witnessFetchDomainKey(env, u),
        store: agreementStore(env),
        now: () => new Date().toISOString(),
        recorderDomain: witnessHost(origin),
        rateLimit: () => agreementRateLimit(env, request),
        origin,
      });
      return json(out.body, out.status, out.headers);
    }
    // furui-check-day-v0: the runner's daily root, and the runner's keys as this ledger serves them (the keys list is served at one fixed path)
    if (p === FURUI_KEYS_PATH && request.method === "GET") return json(FURUI_CHECK_KEYS);
    if (p === "/furui-check-day" && request.method === "GET") return json(furuiDaySelfDescription(origin));
    if (p === "/furui-check-day" && request.method === "POST") {
      const rl = await furuiDayRateLimit(env, request);
      if (!rl.ok) return json({ error: rl.error, cap: rl.cap, scope: rl.scope }, 429);
      const out = await handleFuruiDayIntake(request, { keysDoc: FURUI_CHECK_KEYS, ledgerKeyUrl: origin + FURUI_KEYS_PATH, store: agreementStore(env),
        now: () => new Date().toISOString(), origin });
      return json(out.body, out.status, out.headers);
    }
    const fdM = p.match(/^\/furui-check-day\/([0-9a-f]{64})$/i);
    if (fdM && request.method === "GET") {
      const out = await handleFuruiDayGet(fdM[1], { store: agreementStore(env), origin });
      return json(out.body, out.status);
    }
    const admM = p.match(/^\/(admission|revocation)\/([0-9a-f]{64})$/i);
    if (admM && request.method === "GET") {
      const out = await handleStoredGet(admM[1].toLowerCase(), admM[2], { store: agreementStore(env), origin });
      return json(out.body, out.status, out.headers);
    }
    const agrM = p.match(/^\/agreement\/([0-9a-f]{64})$/i);
    if (agrM && request.method === "GET") {
      const out = await handleAgreementGet(agrM[1], { store: agreementStore(env), origin });
      return json(out.body, out.status, out.headers);
    }

    // jidec-chain-v1 (2026-09-28): the predecessor binding and the head. Derived from fields every entry already
    // carries; nothing stored is rewritten. See src/chain_v1.mjs for why and for the recipe.
    if (p === "/ledger/head" && request.method === "GET") {
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      const w = await walkChain(await entryGetter(env, seq), seq);
      if (!w.ok) return json({ schema: "jidec-head-v1", chain: CHAIN_SCHEMA, error: "chain_broken", broken_at: w.broken_at, last_linked: w.n, head_before_break: w.head }, 409, { "cache-control": "no-store" });
      return json(Object.assign(await boundHeadRecord(w.n, w.head), { recipe: CHAIN_RECIPE, fields: CHAIN_FIELDS, marker_recipe: HEAD_RECIPE, marker_fields: HEAD_FIELDS, hold: HEAD_HOLD, hold_why: HEAD_HOLD_WHY, export: origin + "/ledger/export.jsonl",
        anchored_in: "the head as it stood is written into each daily nenrin-witness-batch-v1 entry (ledger_head) and, at the end of any daily run that added entries, into a nenrin-head-checkpoint-v1 entry with the end marker hash; their claim_sha256 are stamped to Bitcoin; compare a head you hold with the one a stamped entry carries",
        does_not_establish: ["that every submission the ledger received was appended; the chain covers what was appended", "that the head served now equals a head you did not obtain independently; hold one, or read one from a stamped batch"] }), 200, { "cache-control": "no-store" });
    }
    // 2026-12-17 (MHW-0): the head as it stood at entry n, in bytes that do not change once n exists, so a peer can
    // sign them and anyone can fetch the same bytes later. The bound end marker over 1..n, in the chain's canon (keys
    // sorted, no spaces, ASCII), no prose and no time of serving. GET /ledger/head is unchanged.
    const headAtM = p.match(/^\/ledger\/head\/([1-9][0-9]{0,9})$/);
    if (headAtM && request.method === "GET") {
      const n = Number(headAtM[1]);
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      if (n > seq) return json({ schema: HEAD_SCHEMA, error: "not_yet", n, count: seq }, 404, { "cache-control": "no-store" });
      const w = await walkChain(await entryGetter(env, n), n);
      if (!w.ok) return json({ schema: HEAD_SCHEMA, chain: CHAIN_SCHEMA, error: "chain_broken", broken_at: w.broken_at, last_linked: w.n }, 409, { "cache-control": "no-store" });
      return new Response(chainCanon(await boundHeadRecord(n, w.head)), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=86400", ...CORS } });
    }
    if (p === "/ledger/export.jsonl" && request.method === "GET") {
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      const lines = [];
      const w = await walkChain(await entryGetter(env, seq), seq, async (e, prev, h) => { lines.push(JSON.stringify(exportRow(e, prev, h))); });
      if (!w.ok) lines.push(JSON.stringify({ schema: "jidec-chain-broken-v1", broken_at: w.broken_at, last_linked: w.n }));
      else lines.push(JSON.stringify(await boundHeadRecord(w.n, w.head)));
      return new Response(lines.join("\n") + "\n", { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", ...CORS } });
    }

    if (p === "/ledger" && request.method === "GET") {
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      const items = [];
      for (let n = seq; n >= 1 && items.length < 100; n--) {
        const e = await getEntry(env, n);
        if (e) {
          const pv = pendingView(e, env);
          items.push({ n, work: e.work, claim_sha256: e.claim_sha256, ots_status: e.ots_status, pending_stage: pv ? pv.stage : null, pending_hours: pv ? pv.hours : null, bitcoin_block: e.bitcoin_block, url: `${origin}/ledger/${n}` });
        }
      }
      return json({ ledger: "JIDEC", anchor: "Bitcoin via OpenTimestamps", count: seq, entries: items }, 200, { "cache-control": "no-store" });
    }

    if (p === "/ledger/append" && request.method === "POST") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const b = await request.json().catch(() => null);
      if (!b || !isHex64(b.claim_sha256) || typeof b.record_canonical !== "string")
        return json({ error: "claim_sha256 (64 hex) and record_canonical (string) required" }, 400);
      const h = (await sha256hex(b.record_canonical)).toLowerCase();
      if (h !== b.claim_sha256.toLowerCase()) return json({ error: "hash_mismatch", recomputed: h }, 422);
      // v1 schema validation: if the record declares itself as jidec-claim-v1, enforce all required fields.
      // If it's v0 (plain JSON without schema field), still accept for backward compat but flag it.
      const sch = parseClaimSchema(b.record_canonical);
      if (sch.schema === "invalid-v1") return json({ error: "invalid_v1_schema", detail: sch }, 422);
      // v1 must reference a pinned reference bundle that actually exists in KV
      if (sch.schema === "v1") {
        const refExists = await env.LEDGER.get(`ref:${sch.claim.reference_bundle_sha256}`);
        if (!refExists) return json({ error: "unknown_reference_bundle", reference_bundle_sha256: sch.claim.reference_bundle_sha256, hint: "POST the bundle to /reference/pin first" }, 422);
      }
      const dup = await env.LEDGER.get(`hash:${h}`);
      if (dup) return json({ n: Number(dup), url: `${origin}/ledger/${dup}`, dedup: true });
      // 2026-10-13 (concurrency audit L1). The number is assigned by the sequencer (src/ledger_append.mjs), never by
      // reading seq here: two overlapping appends used to get the same n and the second overwrote the first.
      const entry = { n: 0, work: b.work || null, claim_sha256: h, record_canonical: b.record_canonical, schema: sch.schema, created_at: new Date().toISOString(), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
      let ap;
      try { ap = await appendEntry(env, h, entry); }
      catch (e) { return json({ error: "ledger_append_unavailable", note: "the sequencer did not confirm an entry number, so no number is given here. Try again: if the entry did land, the retry is answered as its dedup.", detail: String(e && e.message || e).slice(0, 200) }, 503); }
      if (ap.dedup) return json({ n: ap.n, url: `${origin}/ledger/${ap.n}`, dedup: true });
      const n = ap.n;
      return json({ n, url: `${origin}/ledger/${n}`, schema: sch.schema }, 201);
    }

    // --- Reference bundle pinning (per SPEC v1 §4).
    // Any dataset used by an audit must be POSTed here first. The server hashes the exact bytes,
    // stores them content-addressed (key = ref:<sha>), and the returned SHA is the ONLY valid
    // reference_bundle_sha256 for subsequent audit claims. This closes the "R2 same-month update"
    // hole: once pinned, the bytes are frozen; if the maintainer wants to change reference data,
    // they must pin a new bundle (new SHA) and future audits reference the new SHA explicitly.
    if (p === "/reference/pin" && request.method === "POST") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const body_text = await request.text();
      if (!body_text) return json({ error: "empty_body" }, 400);
      let parsed;
      try { parsed = JSON.parse(body_text); } catch { return json({ error: "invalid_json" }, 400); }
      if (!parsed || typeof parsed !== "object") return json({ error: "must_be_json_object" }, 400);
      // Require a human-readable version label so operators can look up the bundle in registries.
      if (typeof parsed._meta?.version !== "string" || !parsed._meta.version)
        return json({ error: "missing _meta.version (human-readable label required)" }, 400);
      const ref_sha = (await sha256hex(body_text)).toLowerCase();
      const existing = await env.LEDGER.get(`ref:${ref_sha}`);
      if (existing) {
        return json({ reference_bundle_sha256: ref_sha, dedup: true, pinned_at: JSON.parse(existing).pinned_at });
      }
      const pin = { reference_bundle_sha256: ref_sha, version_label: parsed._meta.version, size_bytes: body_text.length, pinned_at: new Date().toISOString(), bytes: body_text };
      await env.LEDGER.put(`ref:${ref_sha}`, JSON.stringify(pin));
      return json({ reference_bundle_sha256: ref_sha, version_label: parsed._meta.version, url: `${origin}/reference/${ref_sha}` }, 201);
    }

    // Public read of a pinned reference bundle. Third-party verifiers use this to recompute audits.
    const refMatch = p.match(/^\/reference\/([0-9a-f]{64})$/i);
    if (refMatch && request.method === "GET") {
      const rec = await env.LEDGER.get(`ref:${refMatch[1].toLowerCase()}`);
      if (!rec) return json({ error: "reference bundle not found" }, 404);
      const pin = JSON.parse(rec);
      return new Response(pin.bytes, { headers: { "content-type": "application/json; charset=utf-8", "x-reference-sha256": pin.reference_bundle_sha256, "x-reference-version": pin.version_label, "x-pinned-at": pin.pinned_at, ...CORS } });
    }

    if (p === "/ledger/pending" && request.method === "GET") {
      if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      // 2026-12-08 (pending_bulk_v1). This read entry:1..seq one KV get after another. At 460 entries the stamper's step
      // took 42 to 59 s, and on 2026-12-07 at 15:17 and 16:17 UTC it timed out three times at 60 s: nothing was stamped
      // or upgraded for two hours. The entries are now read with kvGetMany (100 keys a call, key by key where the binding
      // cannot answer in bulk), as GET /resume reads them. The answer is the same: the same entries, in the same order,
      // a missing entry left out, an entry that is not JSON failing the request as before.
      const keys = [];
      for (let n = 1; n <= seq; n++) keys.push(`entry:${n}`);
      const kvP = await kvGetMany(env, keys);
      const out = [];
      for (let n = 1; n <= seq; n++) {
        const r = kvP.map.get(`entry:${n}`);
        const e = r ? JSON.parse(r) : null;
        if (e && e.ots_status !== "confirmed") out.push({ n, claim_sha256: e.claim_sha256, record_canonical: e.record_canonical, ots_status: e.ots_status });
      }
      return json({ pending: out }, 200, { "x-hs-kv-read": `${kvP.bulk ? "bulk" : "single"}; ops=${1 + kvP.ops}` });
    }

    // Machine-readable verification recipe for a v1 entry. Lists exactly what a third party
    // must fetch and recompute to independently verify the claim end-to-end.
    const vm = p.match(/^\/verify\/(\d+)$/);
    if (vm && request.method === "GET") {
      const n = Number(vm[1]);
      const e = await getEntry(env, n);
      if (!e) return json({ error: "not found" }, 404);
      const sch = parseClaimSchema(e.record_canonical);
      const bb = await entryBitcoinBlocks(env, e);
      const blocksStep = "the proof may hold more than one Bitcoin attestation; bitcoin_blocks lists the height of each, smallest first, and ots verify checks every one (each is a separate upper bound on the time)";
      if (sch.schema !== "v1") {
        // 2026-07-26: this used to return 400. That was wrong, and a blank third-party
        // agent found it: llms.txt section 4 and the correction notice anchored as entry #7
        // both send a reader to this route, and both are right, it was the route that was
        // too narrow. Every entry, whatever its schema, is verifiable at the byte level.
        // A verifier who is told to come here must get a recipe, not an error.
        return json({
          entry: n,
          claim_sha256: e.claim_sha256,
          bitcoin_status: e.ots_status,
          bitcoin_block: e.bitcoin_block,
          ...bb,
          record_kind: namedRecordSchema(e.record_canonical) || sch.schema,
          scope: namedRecordSchema(e.record_canonical)
            ? "Byte-level integrity and timestamp only. This entry is a " + namedRecordSchema(e.record_canonical) +
              " record, not a jidec-claim-v1 audit, so there is no pinned reference bundle or algorithm commit to " +
              "recompute. What you can establish here is that these exact bytes existed at or before the anchored " +
              "time and have not changed; what the record claims, and what it says it does not establish, is written inside it."
            : "Byte-level integrity and timestamp only. This entry does not declare a jidec-claim-v1 audit, " +
              "so there is no pinned reference bundle or algorithm commit to recompute. What you can establish " +
              "here is that these exact bytes existed at or before the anchored time and have not changed.",
          bytes_note:
            "The raw route serves the anchored bytes verbatim as text/plain. Hash exactly what you receive. " +
            "There is no canonicalisation step to apply and none to guess. If an intermediary (a browser view, " +
            "a markdown converter, a summarising fetch tool) re-indents or re-encodes the response before you " +
            "hash it, the digest will not match and the mismatch is the intermediary, not the ledger. " +
            "Pipe curl straight into your hash tool.",
          // 2026-11-06. anchored_by ("schedule" or "operator") is written beside record_canonical, not inside it, so the
          // claim hash and the Bitcoin proof say nothing about it. Said here because a reader asked which fields the anchor covers.
          ...("anchored_by" in e ? { anchored_by: e.anchored_by, anchored_by_note: "anchored_by is entry metadata outside the batch bytes; the anchor does not cover it" } : {}),
          one_liner: `curl -s "${origin}/ledger/${n}?format=raw" | shasum -a 256   # must print ${e.claim_sha256}`,
          recipe: [
            { step: 1, action: "fetch the exact anchored bytes", url: `${origin}/ledger/${n}?format=raw`, verify: `shasum -a 256 => ${e.claim_sha256}` },
            { step: 2, action: "fetch and check the Bitcoin proof", url: `${origin}/ledger/${n}/ots`, verify: e.ots_status === "unstamped" ? "not stamped yet, nothing to check" : "ots verify -f <bytes file> <proof>, or upload both at https://opentimestamps.org", note: blocksStep },
            { step: 3, action: "read what this does and does not prove", url: `${origin}/health`, verify: "see the transparency object; the limits are stated there, not implied" },
          ],
          conclusion:
            "If step 1 matches and step 2 verifies, the conclusion holds without any assertion from HORIZON SHIELD.",
        });
      }
      const c = sch.claim;
      const recipeDoc = {
        entry: n,
        claim_sha256: e.claim_sha256,
        bitcoin_status: e.ots_status,
        bitcoin_block: e.bitcoin_block,
        ...bb,
        recipe: [
          { step: 1, action: "fetch canonical record", url: `${origin}/ledger/${n}?format=raw`, verify: `shasum -a 256 => ${e.claim_sha256}` },
          { step: 2, action: "fetch and verify Bitcoin proof", url: `${origin}/ledger/${n}/ots`, verify: "ots verify (needs opentimestamps-client) OR drop into https://opentimestamps.org", note: blocksStep },
          { step: 3, action: "fetch pinned reference bundle", url: `${origin}/reference/${c.reference_bundle_sha256}`, verify: `shasum -a 256 => ${c.reference_bundle_sha256}` },
          { step: 4, action: "checkout algorithm source at declared commit", url: c.algorithm_url, verify: `git rev-parse HEAD => ${c.algorithm_commit}` },
          { step: 5, action: "obtain the input estimate", verify: `shasum -a 256 => ${c.input_sha256}`, note: "input is user-private; obtain from the audited party" },
          { step: 6, action: "recompute audit and hash the result", verify: `shasum -a 256 => ${c.result_sha256}` },
          { step: 7, action: "verify PDF fingerprint", verify: `shasum -a 256 <issued.pdf> => ${c.pdf_sha256}` }
        ],
        note: "If steps 1-7 all match, the audit result is provably the deterministic output of the declared inputs/algorithm, HORIZON SHIELD's assertion is not needed."
      };
      if (wantsMarkdown(request)) return md(recipeMarkdown(recipeDoc));
      return jsonV(recipeDoc);
    }

    // --- NENRIN Resume v1 (2026-09-13). GET /resume?endpoint=<https url> [&format=md]
    // Read-only. Assembles the anchored (ots confirmed, block_time known) witness-walk records that
    // measured this endpoint into one third-party-recomputable document. No new claim: every line
    // points at a ledger entry whose bytes hash to its id. Fail-closed: one bad anchored record and
    // the response is 422 naming the reason, never a resume assembled around it. Counts, never scores.
    if ((p === "/resume" || p === "/trust-signal") && request.method === "GET") {
      const ep = url.searchParams.get("endpoint");
      let epUrl = null;
      try { epUrl = ep ? new URL(ep) : null; } catch { epUrl = null; }
      if (!epUrl || epUrl.protocol !== "https:")
        return json({ error: "endpoint (https URL) required", example: `${origin}/resume?endpoint=${encodeURIComponent("https://mcp.horizonshield.dev/mcp")}` }, 400);
      const epOrigin = epUrl.origin;
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      // same read shape as GET /paths: newest first, parallel, ceiling 400
      const ns = [];
      for (let n = seq; n >= 1 && ns.length < 400; n--) ns.push(n);
      // 2026-12-02 (resume_fast_v1): the entries, and then every key the loop below reads, are read in bulk before it.
      // The keys are derived here exactly as the loop derives them; a key this pass did not foresee is still read on
      // its own (kvPre). The loop, its order and everything it writes are unchanged.
      const kvE = await kvGetMany(env, ns.map((n) => `entry:${n}`));
      const entries = ns.map((n) => { const r = kvE.map.get(`entry:${n}`); return [n, r ? JSON.parse(r) : null]; });
      // 2026-12-10 (resume_all_agreements_v1): an agreement or an admission in an entry older than the newest 400 left
      // agreements[] and admissions[] without a word (that day entry 83's agreement went, 7 became 6). The older entries
      // are read too, in bulk, and only the agreement batches among them are kept (a substring test before any parse):
      // they go through the loop below like the others, so agreements[] and admissions[] cover every entry. Witness walks
      // and batches keep the ceiling; scan says which entries were read for them and how many were not.
      const nsOld = [];
      for (let n = seq - ns.length; n >= 1; n--) nsOld.push(n);
      // If the bulk read fails, kvGetMany falls back to one get a key, as for the newest 400: the same bytes, or a failed
      // Résumé where the Worker's limit on calls a request is passed. It never answers with the older entries left out.
      const kvO = nsOld.length ? await kvGetMany(env, nsOld.map((n) => `entry:${n}`)) : { map: new Map(), ops: 0, bulk: true };
      let oldAgreementBatches = 0;
      for (const n of nsOld) {
        const r = kvO.map.get(`entry:${n}`);
        if (!r || r.indexOf("nenrin-agreement-batch-v1") < 0) continue;
        let e = null;
        try { e = JSON.parse(r); } catch { e = null; }
        if (!e || typeof e.record_canonical !== "string") continue;
        let ab = null;
        try { ab = JSON.parse(e.record_canonical); } catch { ab = null; }
        if (!(ab && ab.schema === "nenrin-agreement-batch-v1" && Array.isArray(ab.records))) continue;
        entries.push([n, e]);
        oldAgreementBatches++;
      }
      const kvKeys = [];
      for (const [, e] of entries) {
        if (!e) continue;
        const wb = asWitnessBatch(e.record_canonical);
        if (wb) { for (const r of wb.records) if (r && typeof r.sha === "string") kvKeys.push(`wit:anchored:${r.sha.toLowerCase()}`); continue; }
        let ab = null;
        try { ab = JSON.parse(e.record_canonical); } catch { ab = null; }
        if (ab && ab.schema === "nenrin-agreement-batch-v1" && Array.isArray(ab.records))
          for (const r of ab.records) if (r && typeof r.canonical_sha256 === "string" && r.record_schema !== FURUI_DAY_SCHEMA) kvKeys.push(`agr:anchored:${r.canonical_sha256.toLowerCase()}`);
      }
      const kvR = await kvGetMany(env, kvKeys);
      const kvPre = (k) => (kvR.map.has(k) ? Promise.resolve(kvR.map.get(k)) : env.LEDGER.get(k));
      // 2026-12-03 (resume_intake_kv_v1): the agreement intake's rows. Their bytes were fetched inside the loop, one
      // service binding call a row, and Cloudflare allows 32 Worker invocations in one request, each binding call one
      // of them (Service bindings, Limits): from about the 32nd row naming a host on, the calls threw and the rows were
      // named intake_bytes_unavailable (fetch_failed) although the intake had them (on 2026-12-02 the busiest host had 8
      // such rows in the window, so none was lost yet). Where the intake's KV is bound (INTAKE_KV, the namespace its
      // GET /contract/{sha} and GET /agreement/{sha} read), every row the loop will read is read here first, in bulk, by
      // the same keys, and answered by the same rule as those routes (intakeAnswerFromKv): no service binding call at
      // all, except for a row whose KV value the binding would answer otherwise (not text, or a leading U+FEFF, which
      // Response.text() drops), read through the binding as before. Where it is not bound (the Cloud Run copy), or this
      // read fails, each row goes through AGREEMENT_INTAKE as before. The rows, their order, their checks and every byte
      // of the answer are unchanged.
      const intakePre = new Map();
      let kvI = null;
      if (env.INTAKE_KV && typeof env.INTAKE_KV.get === "function") {
        const want = [];
        const ihost = epUrl.hostname.toLowerCase();
        for (const [, e] of entries) {
          if (!e) continue;
          let ab = null;
          try { ab = JSON.parse(e.record_canonical); } catch { ab = null; }
          if (ab && ab.schema === "nenrin-agreement-batch-v1" && Array.isArray(ab.records)) want.push(...intakeRowsToRead(ab.records, ihost));
        }
        const ikeys = [];
        for (const w of want) ikeys.push(INTAKE_KV_PREFIX[w.kind] + "bytes:" + w.sha, INTAKE_KV_PREFIX[w.kind] + "meta:" + w.sha);
        try {
          kvI = await kvGetMany(env, ikeys, env.INTAKE_KV, INTAKE_KV_BULK_KEYS);
          // a row the KV cannot answer byte for byte as the binding would (intakeAnswerFromKv answers null) is left out
          // here and goes through AGREEMENT_INTAKE in the loop, as before (2026-12-03)
          for (const w of want) {
            const a = intakeAnswerFromKv(kvI.map.get(INTAKE_KV_PREFIX[w.kind] + "bytes:" + w.sha), kvI.map.get(INTAKE_KV_PREFIX[w.kind] + "meta:" + w.sha));
            if (a) intakePre.set(w.url, a);
          }
        } catch { kvI = null; intakePre.clear(); }
      }
      const measurements = [];
      const agreements = [];
      const admissionsSeen = [];
      const revokedAt = new Map();
      const not_counted = [];
      let out_of_scope = 0;
      const anchoredOf = (e) => Boolean(e.ots_status === "confirmed" && e.bitcoin_block && e.block_time);
      const anchorWhy = (e) => (e.ots_status === "confirmed" ? "confirmed_without_block_time" : "not_yet_anchored");
      const inScope = (obj, sEndpoint) => {
        let sOrigin = null;
        try { sOrigin = sEndpoint ? new URL(sEndpoint).origin : null; } catch { sOrigin = null; }
        const base = obj && typeof obj.base === "string" ? obj.base : null;
        const touches = Boolean(obj && Array.isArray(obj.nodes) && obj.nodes.some((nd) => nd && nd.request && typeof nd.request.url === "string" && nd.request.url.startsWith(epOrigin)));
        return sOrigin === epOrigin || sEndpoint === ep || base === epOrigin || base === ep || touches;
      };
      for (const [n, e] of entries) {
        if (!e) continue;
        // (a) a witness batch: unpack it. The batch anchors the shas; each record's bytes are at wit:anchored:<sha>.
        //     Two-hop authentication: sha256(bytes) == sha (the core checks it) and sha is listed in the batch whose
        //     bytes hash to the entry's claim (the batch entry is what the OpenTimestamps proof covers).
        const batch = asWitnessBatch(e.record_canonical);
        if (batch) {
          const anchored = anchoredOf(e);
          const items = await Promise.all(batch.records.map((r, idx) =>
            (r && typeof r.sha === "string" ? kvPre(`wit:anchored:${r.sha.toLowerCase()}`) : Promise.resolve(null))
              .then((raw) => { let a = null; try { a = raw ? JSON.parse(raw) : null; } catch { a = null; } return [r, idx, a]; })));
          for (const [r, idx, a] of items) {
            const sha = r && typeof r.sha === "string" ? r.sha.toLowerCase() : null;
            const st = a && a.stored;
            const wurl = sha ? `${origin}/witness/${sha}` : null;
            if (!sha || !st || typeof st.record_canonical !== "string") {
              not_counted.push({ n, record_sha256: sha, why: "batch_lists_sha_but_stored_bytes_missing", url: wurl });
              continue;
            }
            let obj = null;
            try { obj = JSON.parse(st.record_canonical); } catch { obj = null; }
            if (!inScope(obj, st.endpoint)) { out_of_scope++; continue; }
            if (st.mode && st.mode !== "full") { not_counted.push({ n, record_sha256: sha, why: "commitment_unrevealed", url: wurl }); continue; }
            if (st.counted === false) { not_counted.push({ n, record_sha256: sha, why: "stored_not_counted", detail: st.count_reason || null, url: wurl }); continue; }
            if (!anchored) { not_counted.push({ n, record_sha256: sha, ots_status: e.ots_status || "unstamped", why: anchorWhy(e), url: wurl }); continue; }
            measurements.push({
              record_canonical: st.record_canonical, record_sha256: sha, record_url: wurl,
              anchor: { bitcoin_block: e.bitcoin_block, block_time: e.block_time, ots: `${origin}/ledger/${n}/ots`, batch_sha256: e.claim_sha256 },
              source_ledger_n: n, _k: [n, idx],
            });
          }
          continue;
        }
        // (a2) an agreement batch (nenrin-agreement-batch-v1, 2026-11-02): the agreements a party on this endpoint's host signed.
        //      The same two hops as (a): sha256(stored bytes) == the sha the batch lists, and the batch is the anchored entry.
        //      Admissions, revocations and furui-check-day records in the same pool are not agreements and are skipped.
        {
          let ab = null;
          try { ab = JSON.parse(e.record_canonical); } catch { ab = null; }
          if (ab && ab.schema === "nenrin-agreement-batch-v1" && Array.isArray(ab.records)) {
            const host = epUrl.hostname.toLowerCase();
            const skip = new Set(["a2a-admission-v0", "a2a-revocation-v0", FURUI_DAY_SCHEMA]);
            const rows = ab.records.map((r, idx) => [r, idx]).filter(([r]) => r && typeof r.canonical_sha256 === "string" && !skip.has(r.record_schema));
            const items = await Promise.all(rows.map(([r, idx]) => kvPre(`agr:anchored:${r.canonical_sha256.toLowerCase()}`)
              .then((raw) => { let a = null; try { a = raw ? JSON.parse(raw) : null; } catch { a = null; } return [r, idx, a]; })));
            for (const [r, idx, a] of items) {
              const sha = r.canonical_sha256.toLowerCase();
              const st = a && a.stored;
              const aurl = `${origin}/agreement/${sha}`;
              let rec = null;
              try { rec = st && typeof st.record_canonical === "string" ? JSON.parse(st.record_canonical) : null; } catch { rec = null; }
              const doms = rec && Array.isArray(rec.parties) ? rec.parties.map((x) => {
                if (!x || typeof x !== "object") return null;
                if (typeof x.domain === "string") return x.domain.toLowerCase();
                try { return new URL(x.key_url).hostname.toLowerCase(); } catch { return null; }
              }).filter(Boolean) : [];
              if (!doms.some((d) => host === d || host.endsWith("." + d))) continue;
              if ((await sha256hex(st.record_canonical)).toLowerCase() !== sha) { not_counted.push({ n, record_sha256: sha, why: "agreement_bytes_do_not_hash_to_the_listed_sha", url: aurl }); continue; }
              // 2026-12-02: listed only when the verifier's stored report says key_urls_checked true (resume-v1/attribution.mjs)
              if (!reportAttributes(st)) { not_counted.push({ n, record_sha256: sha, why: ATTRIBUTION_WITHHELD, detail: ATTRIBUTION_DETAIL_REPORT, kind: "agreement", url: aurl }); continue; }
              // 2026-12-03: nor when it rests on a key made from a public label (resume-v1/attribution.mjs); intake 0.2.2
              // refuses such a record, and this keeps one stored before it out of agreements[]
              if (restsOnPublicLabelKey(rec)) { not_counted.push({ n, record_sha256: sha, why: ATTRIBUTION_WITHHELD, detail: ATTRIBUTION_DETAIL_PUBLIC_LABEL, kind: "agreement", url: aurl }); continue; }
              if (!anchoredOf(e)) { not_counted.push({ n, record_sha256: sha, ots_status: e.ots_status || "unstamped", why: anchorWhy(e), kind: "agreement", url: aurl }); continue; }
              agreements.push({ record_sha256: sha, source_ledger_n: n, _k: [n, idx] });
            }
            // (a2b) 2026-11-03: rows the agreement intake wrote ({sha, kind, parties, bytes_url}). Their bytes are at the intake,
            //      read through the AGREEMENT_INTAKE service binding; a contract is checked by its contract_sha256. A row that
            //      cannot be checked is named in not_counted. The rows above (canonical_sha256) are read exactly as before.
            {
              const ir = await intakeAgreementRows(ab.records, { n, host, anchored: anchoredOf(e), anchorWhy: anchorWhy(e), otsStatus: e.ots_status || "unstamped",
                fetchBytes: (u) => (intakePre.has(u) ? Promise.resolve(intakePre.get(u)) : intakeBytes(env, u)), sha256hex });
              agreements.push(...ir.lines);
              not_counted.push(...ir.not_counted);
            }
            // (a3) admissions (2026-11-02, only on the relying party's own Résumé): the a2a-admission-v0 rows whose relying party is on
            //      this endpoint's host (or its parent domain), with the same two hops as the agreements. Revocations are read
            //      only to mark an admission whose contract a principal revoked in a later anchored entry (revoked: true).
            const arows = ab.records.map((r, idx) => [r, idx]).filter(([r]) => r && typeof r.canonical_sha256 === "string"
              && (r.record_schema === "a2a-admission-v0" || r.record_schema === "a2a-revocation-v0"));
            const aitems = await Promise.all(arows.map(([r, idx]) => kvPre(`agr:anchored:${r.canonical_sha256.toLowerCase()}`)
              .then((raw) => { let a = null; try { a = raw ? JSON.parse(raw) : null; } catch { a = null; } return [r, idx, a]; })));
            for (const [r, idx, a] of aitems) {
              const sha = r.canonical_sha256.toLowerCase();
              const st = a && a.stored;
              let rec = null;
              try { rec = st && typeof st.record_canonical === "string" ? JSON.parse(st.record_canonical) : null; } catch { rec = null; }
              if (!rec || typeof rec !== "object" || rec.schema !== r.record_schema) continue;
              if (r.record_schema === "a2a-revocation-v0") {
                const cs = rec.contract_ref && typeof rec.contract_ref.contract_sha256 === "string" ? rec.contract_ref.contract_sha256.toLowerCase() : null;
                if (!cs || !anchoredOf(e) || (await sha256hex(st.record_canonical)).toLowerCase() !== sha) continue;
                if (!revokedAt.has(cs)) revokedAt.set(cs, []);
                revokedAt.get(cs).push(n);
                continue;
              }
              const rp = rec.relying_party && typeof rec.relying_party.domain === "string" ? rec.relying_party.domain.toLowerCase() : null;
              if (!rp || !(host === rp || host.endsWith("." + rp))) continue;
              const durl = `${origin}/admission/${sha}`;
              if ((await sha256hex(st.record_canonical)).toLowerCase() !== sha) { not_counted.push({ n, record_sha256: sha, why: "admission_bytes_do_not_hash_to_the_listed_sha", kind: "admission", url: durl }); continue; }
              if (!anchoredOf(e)) { not_counted.push({ n, record_sha256: sha, ots_status: e.ots_status || "unstamped", why: anchorWhy(e), kind: "admission", url: durl }); continue; }
              const v04 = rec.rules && typeof rec.rules === "object" && rec.rules.version === "0.4";
              const cb = v04 && rec.content && typeof rec.content === "object" && !Array.isArray(rec.content) ? rec.content : null;
              admissionsSeen.push({ record_sha256: sha, source_ledger_n: n, decision: rec.decision,
                content: cb ? { checked: cb.checked, decision: cb.decision, marks: cb.marks, rules_sha256: cb.rules_sha256 } : null,
                _contract: rec.contract_ref && typeof rec.contract_ref.contract_sha256 === "string" ? rec.contract_ref.contract_sha256.toLowerCase() : null,
                _url: durl, _k: [n, idx] });
            }
            continue;
          }
        }
        // (b) a witness walk anchored as its own entry (per-record path).
        const obj = asPathV1(e.record_canonical);
        if (!obj) continue;
        if (!obj.witness || typeof obj.witness !== "object") { out_of_scope++; continue; } // a path, not a witness walk
        if (!inScope(obj, null)) { out_of_scope++; continue; }
        if (!anchoredOf(e)) {
          not_counted.push({ n, record_sha256: e.claim_sha256, ots_status: e.ots_status || "unstamped", why: anchorWhy(e), url: `${origin}/paths/${e.claim_sha256}` });
          continue;
        }
        measurements.push({
          record_canonical: e.record_canonical, record_sha256: e.claim_sha256, record_url: `${origin}/paths/${e.claim_sha256}`,
          anchor: { bitcoin_block: e.bitcoin_block, block_time: e.block_time, ots: `${origin}/ledger/${n}/ots`, batch_sha256: null },
          source_ledger_n: n, _k: [n, 0],
        });
      }
      // 2026-10-08 (FIX_LIST 5): one bad record must not take the whole resume down. Each measurement is checked on
      // its own; one that fails a measurement rule is listed in not_counted with the rule's code. orphan_record (the
      // stored bytes no longer hash to the anchored sha) stays fail-closed: only the ledger's own storage can cause
      // it, and it means the ledger cannot vouch for anything it serves.
      {
        const kept = [];
        for (const m of measurements) {
          try { await resumeCheckMeasurement(m, sha256hex); kept.push(m); }
          catch (err) {
            if (!(err instanceof ResumeReject) || err.code === "orphan_record") { kept.push(m); continue; }
            not_counted.push({ n: m.source_ledger_n, record_sha256: m.record_sha256, why: "fails_measurement_rules", detail: err.code, url: m.record_url });
          }
        }
        measurements.length = 0; measurements.push(...kept);
      }
      // ascending ledger entry, then batch order: an order a third party can reproduce
      measurements.sort((x, y) => (x._k[0] - y._k[0]) || (x._k[1] - y._k[1]));
      for (const m of measurements) delete m._k;
      agreements.sort((x, y) => (x._k[0] - y._k[0]) || (x._k[1] - y._k[1]));
      for (const a of agreements) delete a._k;
      // an admission line carries closed fields only; one that would not (the intake checks the shape, so this is a
      // second lock) is named in not_counted instead of failing the whole resume
      const admissions = [];
      admissionsSeen.sort((x, y) => (x._k[0] - y._k[0]) || (x._k[1] - y._k[1]));
      for (const a of admissionsSeen) {
        const line = { record_sha256: a.record_sha256, source_ledger_n: a.source_ledger_n, decision: a.decision, content: a.content,
          revoked: Boolean(a._contract && (revokedAt.get(a._contract) || []).some((rn) => rn > a.source_ledger_n)) };
        try { resumeAdmissionLine(line); admissions.push(line); }
        catch (err) {
          if (!(err instanceof ResumeReject)) throw err;
          not_counted.push({ n: a.source_ledger_n, record_sha256: a.record_sha256, why: "admission_fields_not_closed", detail: err.code, kind: "admission", url: a._url });
        }
      }
      const evaluated_at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      let resume;
      try {
        resume = await assembleResumeV1(epOrigin, ep, `${epOrigin}/.well-known/agent-card.json`, measurements,
          { sha256Hex: sha256hex, now: evaluated_at, period_days: 30, agreements, admissions });
      } catch (err) {
        if (err instanceof ResumeReject)
          return json({ error: "resume_refused", code: err.code, why: err.why, endpoint: ep,
            note: "an anchored record failed authentication; the resume is fail-closed and names the reason instead of assembling around it" }, 422);
        throw err;
      }
      // record-privacy-v1: the subject's replies travel with its résumé, outside the résumé bytes (resume_sha256 is unchanged)
      const subject_responses = await responsesForHost(env, epUrl.hostname, origin);
      const envelope = {
        ...resume,
        evaluated_at,
        subject_responses,
        not_counted,
        scan: { seq, entries_read: ns.length, ceiling: 400, out_of_scope,
          measurements_read: { from_n: ns.length ? ns[ns.length - 1] : 0, to_n: ns.length ? ns[0] : 0 },
          agreements_read: { from_n: seq >= 1 ? 1 : 0, to_n: seq },
          not_read_for_measurements: nsOld.length, agreement_batches_older_than_the_ceiling: oldAgreementBatches,
          complete: nsOld.length === 0,
          does_not_establish: nsOld.length
            ? [`that this endpoint has no measurement in entries 1 to ${nsOld[0]}: they were not read for measurements (ceiling ${ns.length}); agreements[] and admissions[] cover every entry`]
            : [] },
        recompute: {
          how: "for each measurements[i]: GET record_url (the stored bytes) and confirm sha256(bytes) == record_sha256; if anchor.batch_sha256 is set, GET " + origin + "/ledger/{source_ledger_n}?format=raw, confirm sha256(batch bytes) == anchor.batch_sha256 and that record_sha256 is listed in records[].sha; GET anchor.ots and run `ots verify`; then canonical(resume without resume_sha256) with sorted keys and no whitespace, sha256 == resume_sha256",
          reference: "workers/hs-ledger/nenrin/resume-v1/ (python + node, byte-match)",
          evaluated_at_needed: "freshness.current_now is evaluated at evaluated_at with period_days",
        },
      };
      if (p === "/trust-signal") {
        const _selfZone = (() => { try { return /(^|\.)horizonshield\.dev$/.test(new URL(epOrigin).hostname); } catch { return false; } })();
        const _ts = resumeToTrustSignal(envelope, { as_of: evaluated_at, issuer: "https://gate.horizonshield.dev", issuer_is_party: _selfZone });
        _ts.subject_responses = { count: subject_responses.length, url: `${origin}/response?subject=${encodeURIComponent(epOrigin)}`, note: "the measured party's own statements; they change no count here" };
        if (url.searchParams.get("format") === "a2a") return json(toA2ATrustSignal(_ts, { gate: "https://gate.horizonshield.dev" }));
        return json(_ts);
      }
      if (url.searchParams.get("format") === "md" || wantsMarkdown(request)) return md(resumeMarkdown(envelope, origin));
      // how this answer's KV was read (bulk, or key by key) and in how many calls before subject_responses: a header, so
      // that the body, and resume_sha256 with it, are byte for byte what they were
      // 2026-12-03: and how the agreement intake's rows were read: from its KV (kv-bulk or kv-single, in how many calls,
      // for how many rows) or through the service binding (binding)
      return json(envelope, 200, { "x-hs-kv-read": `${kvE.bulk && kvR.bulk && kvO.bulk ? "bulk" : "single"}; ops=${1 + kvE.ops + kvR.ops + kvO.ops}`,
        "x-hs-intake-read": kvI ? `${kvI.bulk ? "kv-bulk" : "kv-single"}; ops=${kvI.ops}; rows=${intakePre.size}` : "binding" });
    }

    // --- Paths (Phase 3, jidec-path-v1). Read endpoints are public; replay is host-allowlisted. ---

    // List every entry whose record is a verification path.
    if (p === "/paths" && request.method === "GET") {
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      // 2026-09-06. 直列の KV get が seq 本(35)で扉の 10 秒に届き、jidec_list_paths の determinism
      // 計測が timeout で落ちて、登録簿の jidec 行が pending に落ちとった(09-04 から)。
      // 読む範囲(新しい方から、path が 100 本見つかるまで)は同じ。読み方だけ並列にする。天井 400 本。
      const ns = [];
      for (let n = seq; n >= 1 && ns.length < 400; n--) ns.push(n);
      const entries = await Promise.all(ns.map((n) => getEntry(env, n).then((e) => [n, e])));
      const out = [];
      const row = (n, e, obj) => ({ n, path_id: e.claim_sha256, purpose: obj.purpose, verdict: obj.verdict, ots_status: e.ots_status, bitcoin_block: e.bitcoin_block, url: `${origin}/paths/${e.claim_sha256}` });
      let lowest = seq + 1;
      for (const [n, e] of entries) {
        if (out.length >= 100) break;
        lowest = n;
        if (!e) continue;
        const obj = asPathV1(e.record_canonical);
        if (obj) out.push(row(n, e, obj));
      }
      // 2026-12-10 (paths_all_entries_v1): the newest 400 entries only, and the answer did not say so. From 2026-11-30
      // (entry 406) the only path then anchored, entry 6, was outside them and GET /paths answered {"paths": []}, while
      // GET /paths/{sha} served it. While fewer than 100 paths are found, the older entries are read too, in bulk (a
      // substring test before any parse), newest first; scan says which entries were read and whether the list stopped
      // at 100. If the bulk read fails, kvGetMany falls back to one get a key.
      if (out.length < 100 && lowest > 1) {
        const nsOld = [];
        for (let n = lowest - 1; n >= 1; n--) nsOld.push(n);
        const kvO = await kvGetMany(env, nsOld.map((n) => `entry:${n}`));
        for (const n of nsOld) {
          if (out.length >= 100) break;
          lowest = n;
          const r = kvO.map.get(`entry:${n}`);
          if (!r || r.indexOf("jidec-path-v1") < 0) continue;
          let e = null;
          try { e = JSON.parse(r); } catch { e = null; }
          const obj = e && typeof e.record_canonical === "string" ? asPathV1(e.record_canonical) : null;
          if (obj) out.push(row(n, e, obj));
        }
      }
      const complete = lowest <= 1 || seq === 0;
      return json({ paths: out, scan: { seq, entries_read: { from_n: seq ? lowest : 0, to_n: seq }, limit: 100, complete,
        does_not_establish: complete ? [] : [`that entries 1 to ${lowest - 1} hold no path: the list stopped at 100 paths; GET /paths/query reads every entry`] } });
    }

    // Reverse index query: find paths that fetched a URL substring or observed a SHA.
    if (p === "/paths/query" && request.method === "POST") {
      const b = await request.json().catch(() => null);
      if (!b || (typeof b.contains_url !== "string" && typeof b.contains_sha !== "string"))
        return json({ error: "contains_url (string) or contains_sha (string) required" }, 400);
      const wantUrl = typeof b.contains_url === "string" ? b.contains_url : null;
      const wantSha = typeof b.contains_sha === "string" ? b.contains_sha.toLowerCase() : null;
      const seq = Number((await env.LEDGER.get("seq")) || 0);
      const hits = [];
      for (let n = 1; n <= seq; n++) {
        const e = await getEntry(env, n);
        if (!e) continue;
        const obj = asPathV1(e.record_canonical);
        if (!obj) continue;
        let matched = false;
        for (const nd of obj.nodes) {
          if (wantUrl && nd.request && typeof nd.request.url === "string" && nd.request.url.includes(wantUrl)) matched = true;
          if (wantSha) {
            const bs = nd.response && nd.response.body_sha256;
            const os = nd.output_sha256;
            if ((bs && bs.toLowerCase() === wantSha) || (os && os.toLowerCase() === wantSha)) matched = true;
          }
        }
        if (wantSha && e.claim_sha256 && e.claim_sha256.toLowerCase() === wantSha) matched = true;
        if (matched) hits.push({ n, path_id: e.claim_sha256, purpose: obj.purpose, url: `${origin}/paths/${e.claim_sha256}` });
      }
      return json({ query: { contains_url: wantUrl, contains_sha: wantSha }, note: "linear scan over anchored paths; a secondary index is future work at scale", hits });
    }

    // Resolve a path by its id (O(1) via the hash: key) and, optionally, re-walk it.
    const pm = p.match(/^\/paths\/([0-9a-f]{64})(\/replay)?$/i);
    if (pm) {
      const sha = pm[1].toLowerCase();
      const nRef = await env.LEDGER.get(`hash:${sha}`);
      if (!nRef) return json({ error: "no anchored path with that id", path_id: sha }, 404);
      const e = await getEntry(env, Number(nRef));
      if (!e) return json({ error: "entry missing" }, 404);
      const obj = asPathV1(e.record_canonical);
      if (!obj) return json({ error: "entry is not a jidec-path-v1 record", entry: Number(nRef) }, 400);

      if (!pm[2] && request.method === "GET") {
        // integrity: recompute the stored bytes' hash and confirm it equals the id
        const recomputed = (await sha256hex(e.record_canonical)).toLowerCase();
        if (wantsMarkdown(request)) return md(cardMarkdown(await citationCard(env, origin, sha)));
        return jsonV({ ...pathCard(e, obj, origin), integrity: { match: recomputed === sha, recomputed } });
      }

      if (pm[2] && request.method === "GET") {
        // Server-side replay. A Worker fetching another worker on the same account by its
        // public workers.dev hostname loops back to itself, so we do NOT fetch: we re-observe
        // only THIS ledger's own immutable entries directly from KV (which cannot loop and
        // cannot lie), and defer cross-host nodes (e.g. /canary on hs-pdf-gen) to the
        // client-side replay, which runs outside Cloudflare and re-fetches for real. This
        // reports only what it can actually verify, it never emits a false DRIFT.
        const selfHost = url.host;
        const hasPdfGen = env.PDF_GEN && typeof env.PDF_GEN.fetch === "function";
        const diffs = [];
        let drift = false, reobserved = 0;
        const fetchTotal = obj.nodes.filter((x) => x.kind === "fetch").length;
        for (const nd of obj.nodes) {
          if (nd.kind !== "fetch") continue;
          const u = nd.request && nd.request.url;
          const anchored = (nd.response && nd.response.body_sha256) || null;
          let uo = null;
          try { uo = new URL(u); } catch {}
          const lm = uo && uo.pathname.match(/^\/ledger\/(\d+)$/);
          const isRaw = uo && uo.searchParams.get("format") === "raw";
          if (uo && isSelfLedgerHost(uo.host, selfHost) && lm && isRaw) {
            // this ledger's own immutable entry, read from KV, no loopback
            const te = await getEntry(env, Number(lm[1]));
            const freshSha = te ? (await sha256hex(te.record_canonical)).toLowerCase() : null;
            const changed = freshSha !== anchored;
            if (changed) drift = true;
            reobserved++;
            diffs.push({ n: nd.n, url: u, source: "ledger KV (immutable)", anchored_body_sha256: anchored, fresh_body_sha256: freshSha, changed });
          } else if (uo && hasPdfGen && /^hs-pdf-gen\./.test(uo.host)) {
            // cross-worker node re-observed via service binding (no public-hostname loopback)
            let freshSha = null, err = null;
            try {
              const r = await env.PDF_GEN.fetch(new Request(u, { headers: { "user-agent": "hs-ledger-replay" } }));
              freshSha = await sha256hexBuf(await r.arrayBuffer());
            } catch (ex) { err = String((ex && ex.message) || ex); }
            const changed = err ? true : freshSha !== anchored;
            if (changed) drift = true;
            reobserved++;
            diffs.push({ n: nd.n, url: u, source: "service binding PDF_GEN", anchored_body_sha256: anchored, fresh_body_sha256: freshSha, changed, ...(err ? { error: err } : {}) });
          } else {
            diffs.push({ n: nd.n, url: u, deferred: "cross-host node not bound server-side, re-verify with client-side `jidec_path.py --replay`" });
          }
        }
        const full = reobserved === fetchTotal && fetchTotal > 0;
        const result = reobserved === 0
          ? "INCONCLUSIVE, no server-re-observable nodes; run client-side replay"
          : drift
            ? "DRIFT, a re-observed node changed (investigate)"
            : full
              ? "MATCH, all fetch nodes re-observed server-side, no drift"
              : "MATCH (partial), re-observed nodes unchanged; unbound nodes deferred to client";
        return json({
          path_id: sha, entry: Number(nRef), anchored_verdict: obj.verdict && obj.verdict.outcome,
          reobserved_nodes: reobserved, fetch_nodes: fetchTotal, coverage: full ? "full" : "partial",
          drift, result, diffs,
          note: "Ledger's own entries are re-observed from KV; hs-pdf-gen nodes via the PDF_GEN service binding (no loopback). Any node that cannot be re-observed server-side is deferred to client-side replay, never counted as drift.",
        });
      }
    }

    const m = p.match(/^\/ledger\/(\d+)(\/ots)?$/);
    if (m) {
      const n = Number(m[1]);
      const e = await getEntry(env, n);
      if (!e) return json({ error: "not found" }, 404);
      if (m[2]) {
        if (request.method === "POST") {
          if (!(await auth(request, env))) return json({ error: "unauthorized" }, 401);
          const b = await request.json().catch(() => null);
          if (!b || typeof b.ots_base64 !== "string") return json({ error: "ots_base64 required" }, 400);
          await env.LEDGER.put(`ots:${n}`, b.ots_base64);
          e.ots_status = b.status === "confirmed" ? "confirmed" : "pending";
          if (b.bitcoin_block) e.bitcoin_block = b.bitcoin_block;
          if (b.block_time) e.block_time = b.block_time;
          e.stamped_at = new Date().toISOString();
          await env.LEDGER.put(`entry:${n}`, JSON.stringify(e));
          return json({ ok: true, n, ots_status: e.ots_status });
        }
        const b64 = await env.LEDGER.get(`ots:${n}`);
        if (!b64) return json({ error: "proof not yet available", ots_status: e.ots_status }, 404);
        return new Response(b64ToBytes(b64), { headers: { "content-type": "application/vnd.opentimestamps.proof", "content-disposition": `attachment; filename="claim_${n}.txt.ots"`, ...CORS } });
      }
      // 2026-09-26. The status of an entry changes (unstamped -> pending -> confirmed) and the same URL answers
      // HTML or JSON by Accept. Without these two headers an intermediary could hold the HTML of a pending
      // entry and serve it after the anchor landed (seen: entry 56 read as "awaiting" nine hours after
      // confirmation). Freshness is part of the record: no-store, and Vary: Accept on the negotiated forms.
      const FRESH = { "cache-control": "no-store", vary: "Accept" };
      const fmt = url.searchParams.get("format");
      if (fmt === "raw") return new Response(e.record_canonical || "", { headers: { "content-type": "text/plain; charset=utf-8", ...CORS, "cache-control": "no-store" } });
      const bb = await entryBitcoinBlocks(env, e);
      if (fmt === "json" || (request.headers.get("accept") || "").includes("application/json")) {
        const pv = pendingView(e, env);
        return json(pv ? { ...e, ...bb, pending_stage: pv.stage, pending_hours: pv.hours, pending_stale_after_hours: pv.stale_after } : { ...e, ...bb }, 200, FRESH);
      }
      return new Response(receiptHtml(e, origin, env, bb), { headers: { "content-type": "text/html; charset=utf-8", ...CORS, ...FRESH } });
    }

    return json({ error: "not found", routes: ["/ledger", "/ledger/head", "/ledger/head/{n}", "/ledger/export.jsonl", "/ledger/{n}", "/ledger/{n}/ots"] }, 404);
}

// 2026-09-05. 証人プールの束ね。08-18 に 2 件入って 09-05 まで 18 日間 pending のままやった。
// 「daily batches」と公言しながら、束ねる口は運営者の手動 POST だけで、cron が無かった。
// 同じ処理を scheduled からも呼ぶ。台帳への追記は Worker 自身が KV に書くので鍵は要らん。
// Bitcoin への stamp は Mac の stamping run が pending を拾う(そこは今まで通り)。
// Every key under a prefix, following the KV cursor (a single list stops at 1000).
async function listAllKeys(env, prefix, max = 20000) {
  const out = []; let cursor;
  do {
    const r = await env.LEDGER.list({ prefix, cursor, limit: 1000 });
    out.push(...r.keys);
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor && out.length < max);
  return out;
}

async function anchorWitnessPool(env, origin, trigger, budget) {
  // 2026-10-09 (red team R3-2): the batch takes the oldest submissions first, from the whole pool. It used to take the
  // first 200 keys in sha order, so a record with a high sha could be pushed back day after day by others' records.
  // LNEXT2: the same rule now lives in src/pool_batch.mjs for every pool, with a count of KV operations, bulk reads,
  // a value that does not parse left in the pool instead of stopping the batch, and a record that a recent batch already
  // lists marked from that batch instead of being batched twice.
  const b = budget || kvBudget(env.LEDGER, opsLimit(env));
  const r = await anchorPool(env, {
    prefix: "wit:pending:",
    anchoredKey: (sha) => `wit:anchored:${sha}`,
    // LNEXT2b: a value that is not a witness record leaves the pool, bytes unchanged, under <pool>:unreadable:, as the
    // task pool's nenrin:tw:unreadable: (every pool alike).
    asideKey: (sha) => `wit:unreadable:${sha}`,
    timeOf: (s) => String(s.submitted_at || ""),
    max: WITNESS_BATCH_MAX,
    schema: "nenrin-witness-batch-v1",
    idsOfBatch: (rec) => (Array.isArray(rec.records) ? rec.records.map((x) => x && x.sha) : []),
    parse(raw, id) {
      let s; try { s = JSON.parse(raw); } catch (_e) { return null; }
      return s && typeof s === "object" && s.sha === id ? s : null;
    },
    anchoredValue: (s, n) => JSON.stringify({ n, stored: s }),
    // jidec-chain-v1 (2026-09-28): the batch carries the ledger head as it stands before the batch is appended,
    // so the head is inside bytes that get stamped to Bitcoin. A broken chain is written as such, not hidden.
    // LNEXT2 r2: the walk starts from the newest head the ledger stated and stamped, and one night's batches and its
    // head checkpoint share it (src/pool_batch.mjs, walkHead). A head the run cannot reach ({ unknown }) makes the batch
    // wait; it is never written as a head.
    async prepare(benv, night) {
      const seqNow = Number((await benv.LEDGER.get("seq")) || 0);
      const kv = benv.LEDGER;
      const left = kv && kv.__budget ? kv.__budget.left() : Infinity;
      return walkHead(kv, night || nightCache(), seqNow, { cap: Math.floor(left / 2) });
    },
    async build(items, w) {
      items.sort((a, b2) => (a.sha < b2.sha ? -1 : 1));
      const batch = {
        schema: "nenrin-witness-batch-v1",
        anchored_at: new Date().toISOString(),
        count: items.length,
        // LNEXT2b: null when the night could not reach any head within its share (w.unreachable): the batch is written,
        // states no head, and the head checkpoint of that night is skipped with a note.
        ledger_head: w.ok ? { chain: CHAIN_SCHEMA, n: w.n, entry_sha256: w.head } : w.unreachable ? null : { chain: CHAIN_SCHEMA, broken_at: w.broken_at, last_linked: w.n },
        records: items.map((s) => {
          const rec = { sha: s.sha, purpose: s.purpose, witness_name: s.witness_name, vantage: s.vantage, signed: s.signed };
          // v1.1 fields ride the batch only when the stored record carries them, so a batch of v1 records
          // is byte identical to what the v1 code produced.
          if (s.signed_domain) rec.signed_domain = s.signed_domain;
          if (s.mode && s.mode !== "full") rec.mode = s.mode;
          if (s.counted === false) rec.counted = false;
          return rec;
        })
      };
      const canonical = JSON.stringify(batch);
      return {
        canonical,
        entry: (h) => {
          const entry = { n: 0, work: `NENRIN witness batch (${items.length} records)`, claim_sha256: h, record_canonical: canonical, schema: "v0-plain", created_at: new Date().toISOString(), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
          entry.anchored_by = trigger; // "schedule" (daily cron) or "operator" (manual POST). Outside record_canonical, so the hash is unaffected.
          return entry;
        },
      };
    },
    body(kind, x) {
      if (kind === "empty") return { ok: true, anchored: 0, note: "pool is empty" };
      if (kind === "none") return { ok: true, anchored: 0, healed: x.healed, note: x.healed ? "pool held only records already anchored; their pending keys were removed" : "no record in the pool could be read; nothing was batched" };
      if (kind === "budget") return { ok: true, anchored: 0, healed: x.healed, remaining: x.remaining, note: "stopped before the KV operation limit of this run; the pool goes on, oldest first, at the next run" };
      if (kind === "dedup") return { n: x.n, url: `${origin}/ledger/${x.n}`, dedup: true };
      return { n: x.n, url: `${origin}/ledger/${x.n}`, anchored: x.anchored, remaining: x.remaining, trigger, note: "the batch anchor covers every record listed in it; the Bitcoin stamp follows on the operator's stamping run" };
    },
  }, b, appendEntry);
  return budget ? r : { status: r.status, body: r.body };
}

// 2026-09-30. Head checkpoint. The witness batch carries ledger_head, but it is written only when a witness
// submission is pending, so on a quiet day the head was never stamped and a reader had no Bitcoin-bounded head to
// hold against the export (VLC-1 --expect-head). After the day's pools, when the last entry is not already a
// checkpoint, this appends one entry whose stamped bytes carry the head (and the bound end marker's hash) of
// everything before it. An idle day after a checkpoint writes nothing, so the ledger does not grow on its own.
// A broken chain is not stamped as if it were whole; it is reported and skipped.
const HEAD_CHECKPOINT_SCHEMA = "nenrin-head-checkpoint-v1";
// 2026-11-27. The range comes from the larger of the KV seq and the sequencer's own count (src/ledger_append.mjs,
// sequencerSeq): the KV seq this isolate reads can be the value it read before the run's first append, so the
// checkpoint trailed the entries its own run wrote. Entries the sequencer has handed out but this isolate cannot read
// yet are waited for (CHECKPOINT_TRIES reads, CHECKPOINT_WAIT_MS apart; env.LEDGER_CHECKPOINT_WAIT_MS only in tests).
// If they are still not readable, the checkpoint states the head of the entries it could read, which is true, and
// says which ones it could not. A hole at or below the KV seq is a hole in the ledger and is not stamped, as before.
const CHECKPOINT_TRIES = 4;
const CHECKPOINT_WAIT_MS = 20000;
// Served on GET /health as "checkpoint_range", so a reader can tell this build is live (the sequencer mark stays).
const CHECKPOINT_RANGE = "sequencer-count-20261127";
async function headCheckpoint(env, origin, trigger, night) {
  const kvSeq = Number((await env.LEDGER.get("seq")) || 0);
  const doSeq = await sequencerSeq(env);
  const seq = Math.max(kvSeq, doSeq || 0);
  if (!seq) return { status: 200, body: { ok: true, written: false, note: "empty ledger" } };
  const waitMs = Number.isSafeInteger(Number(env.LEDGER_CHECKPOINT_WAIT_MS)) && Number(env.LEDGER_CHECKPOINT_WAIT_MS) >= 0 ? Number(env.LEDGER_CHECKPOINT_WAIT_MS) : CHECKPOINT_WAIT_MS;
  let w = null;
  // LNEXT2 r2: the night's walk (walkHead), from the newest head the ledger stated, not from the root every try.
  const nt = night || nightCache();
  for (let i = 0; i < CHECKPOINT_TRIES; i++) {
    w = await walkHead(env.LEDGER, nt, seq, { refresh: i > 0 });
    if (w.unknown) return { status: 200, body: { ok: false, written: false, note: w.unreachable ? "the chain head could not be reached within this run's KV operations (neither from the root nor from a head the ledger's own runs stated); no checkpoint this run" : "the chain head could not be reached within this run's KV operations; no checkpoint this run" } };
    if (w.ok || w.broken_at <= kvSeq) break;
    if (i + 1 < CHECKPOINT_TRIES) await new Promise((r) => setTimeout(r, waitMs));
  }
  if (!w.ok && w.broken_at <= kvSeq) return { status: 200, body: { ok: false, written: false, broken_at: w.broken_at, note: "chain broken; a broken head is not stamped as whole" } };
  const unread = w.ok ? null : { from: w.broken_at, to: seq };
  const top = w.n;
  if (!top) return { status: 200, body: { ok: false, written: false, unread, note: "no entry of the ledger could be read" } };
  const last = await getEntry(env, top);
  let lastSchema = null;
  try { lastSchema = last && last.record_canonical ? JSON.parse(last.record_canonical).schema : null; } catch (_e) { lastSchema = null; }
  if (lastSchema === HEAD_CHECKPOINT_SCHEMA && !unread) return { status: 200, body: { ok: true, written: false, note: "the last entry is already a head checkpoint" } };
  if (lastSchema === HEAD_CHECKPOINT_SCHEMA) return { status: 200, body: { ok: false, written: false, unread, note: "the readable entries end in a head checkpoint and the newer ones cannot be read yet; nothing new to stamp" } };
  const rec = {
    schema: HEAD_CHECKPOINT_SCHEMA,
    anchored_at: new Date().toISOString(),
    ledger_head: { chain: CHAIN_SCHEMA, n: w.n, entry_sha256: w.head, marker_sha256: await markerSha(w.n, w.head) },
    note: "the jidec-chain-v1 head of entries 1..n and the hash of the bound jidec-head-v1 end marker at n; this entry's claim_sha256 is stamped to Bitcoin, which bounds both from above"
  };
  const canonical = JSON.stringify(rec);
  const h = (await sha256hex(canonical)).toLowerCase();
  const dup = await env.LEDGER.get(`hash:${h}`);
  if (dup) return { status: 200, body: { ok: true, written: false, n: Number(dup), dedup: true } };
  // 2026-10-13 (concurrency audit L1): n comes from the sequencer. It is seq + 1 unless another append landed after the
  // walk above; the checkpoint still states the head of 1..w.n, which is true, and its work line says which entries.
  const entry = { n: 0, work: `NENRIN head checkpoint (entries 1..${w.n})`, claim_sha256: h, record_canonical: canonical, schema: "v0-plain", created_at: new Date().toISOString(), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
  entry.anchored_by = trigger;
  const ap = await appendEntry(env, h, entry);
  if (ap.dedup) return { status: 200, body: { ok: true, written: false, n: ap.n, dedup: true } };
  const n = ap.n;
  return { status: 201, body: { ok: true, written: true, n, url: `${origin}/ledger/${n}`, head_of: w.n, seq_kv: kvSeq, seq_sequencer: doSeq, unread } };
}

// Agreement pool batch and anchor (boundary 2.4), mirroring anchorWitnessPool. Bundles the
// day's accepted records into one ledger entry and anchors its hash; the Bitcoin stamp follows
// on the operator's stamping run. The full bytes stay served by GET /agreement/{sha}.
async function anchorAgreementPool(env, origin, trigger, budget) {
  // LNEXT2: it read one list page and took the first 200 keys in sha order, one batch a night, against 500 accepted a
  // day, and one value that did not parse stopped every batch. Now src/pool_batch.mjs: the whole pool, oldest
  // submitted_at first, as many as the KV operations left can mark, up to five batches a night from the cron.
  const b = budget || kvBudget(env.LEDGER, opsLimit(env));
  const r = await anchorPool(env, {
    prefix: "agr:pending:",
    anchoredKey: (sha) => `agr:anchored:${sha}`,
    asideKey: (sha) => `agr:unreadable:${sha}`,   // LNEXT2b: <pool>:unreadable:, bytes unchanged
    timeOf: (s) => String(s.submitted_at || ""),
    max: WITNESS_BATCH_MAX,
    schema: "nenrin-agreement-batch-v1",
    idsOfBatch: (rec) => (Array.isArray(rec.records) ? rec.records.map((x) => x && x.canonical_sha256) : []),
    parse(raw, id) {
      let s; try { s = JSON.parse(raw); } catch (_e) { return null; }
      return s && typeof s === "object" && s.canonical_sha256 === id ? s : null;
    },
    anchoredValue: (s, n) => JSON.stringify({ n, stored: s }),
    async build(items) {
      const batch = buildAgreementBatch(items, new Date().toISOString());
      const canonical = JSON.stringify(batch);
      return {
        canonical,
        entry: (h) => {
          const entry = { n: 0, work: `NENRIN agreement batch (${items.length} records)`, claim_sha256: h, record_canonical: canonical, schema: "v0-plain", created_at: new Date().toISOString(), ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
          entry.anchored_by = trigger;
          return entry;
        },
      };
    },
    body(kind, x) {
      if (kind === "empty") return { ok: true, anchored: 0, note: "pool is empty" };
      if (kind === "none") return { ok: true, anchored: 0, note: "no accepted record in the pool that is not already anchored" };
      if (kind === "budget") return { ok: true, anchored: 0, note: "stopped before the KV operation limit of this run; the pool goes on, oldest first, at the next run" };
      if (kind === "dedup") return { n: x.n, url: `${origin}/ledger/${x.n}`, dedup: true };
      return { n: x.n, url: `${origin}/ledger/${x.n}`, anchored: x.anchored, trigger, note: "the batch anchor covers every record listed in it; the Bitcoin stamp follows on the operator's stamping run" };
    },
  }, b, appendEntry);
  return budget ? r : { status: r.status, body: r.body };
}

// FuruiDayIntake (baton5, 2026-11-02): the runner's way in, as a named entrypoint for a service binding (the runner's
// wrangler.toml: services LEDGER, service hs-ledger, entrypoint FuruiDayIntake; it calls env.LEDGER.submit(text)).
// A named entrypoint has no public URL: the public route and workers.dev reach only the default export below. So the
// runner's day record never goes through the public POST /furui-check-day and is not counted in its caps (50 a day,
// 10 a day per network), and nothing on the public path has to guess whether a request is internal. Every check of the
// public path still runs (canonical bytes, shape, the key this ledger serves, the signature, one record a day).
export class FuruiDayIntake extends WorkerEntrypoint {
  async submit(recordCanonical) {
    if (typeof recordCanonical !== "string") return { status: 400, body: { error: "record_canonical (string) required" } };
    const origin = "https://ledger.horizonshield.dev";
    const request = new Request(origin + "/furui-check-day", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ record_canonical: recordCanonical }) });
    const out = await handleFuruiDayIntake(request, { keysDoc: FURUI_CHECK_KEYS, ledgerKeyUrl: origin + FURUI_KEYS_PATH, store: agreementStore(this.env),
      now: () => new Date().toISOString(), origin });
    return { status: out.status, body: out.body };
  }
}

// The root's page for browsers and crawlers (2026-11-07). GET / answers JSON, and a crawler that reads it as a web page
// finds no title. Only a request whose Accept header prefers text/html gets the same JSON as a small HTML page (a title,
// the JSON shown as it is, a link to the JSON); every other request gets the JSON bytes as before. Both carry
// Vary: Accept. The rule, with q values parsed (a missing q is 1, an unreadable q counts as 0, wildcards count for neither):
// HTML only when text/html is listed with q > 0, and, if application/json is also listed with q > 0, html's q is at
// least json's and text/html comes first. No Accept, */* alone, application/json first, or ?format=json: JSON.
function acceptPrefersHtml(accept) {
  let html = null, json = null;
  String(accept || "").split(",").forEach((part, i) => {
    const bits = part.split(";").map((s) => s.trim());
    const type = bits[0].toLowerCase();
    if (type !== "text/html" && type !== "application/json") return;
    let q = 1;
    for (const b of bits.slice(1)) {
      const m = /^q\s*=\s*(.*)$/i.exec(b);
      if (m) { q = /^(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(m[1]) ? Number(m[1]) : 0; break; }
    }
    if (q <= 0) return;
    if (type === "text/html") html = html ? { q: Math.max(html.q, q), i: html.i } : { q, i };
    else json = json ? { q: Math.max(json.q, q), i: json.i } : { q, i };
  });
  if (!html) return false;
  if (!json) return true;
  return html.q >= json.q && html.i < json.i;
}

// 2026-11-13: a crawler does not always ask for text/html. Bing's URL inspection fetched / three times in four minutes
// and got the page once and the JSON twice, so "Missing Title Tag" stayed. A request whose Accept names none of
// text/html, a JSON type or text/event-stream (no Accept, an empty one, */*, text/*) now also gets the page when it comes
// from a browser or a crawler: a User-Agent that starts with Mozilla/ or names a bot, a crawler, a spider or a preview,
// and no Sec-Fetch-Mode other than navigate (a script's fetch in a browser says cors or same-origin and keeps the JSON).
// curl, Python, Node, Go and MCP clients send no such User-Agent, or name JSON, and get the JSON bytes as before.
// An Accept that names text/html is decided by acceptPrefersHtml alone, as before. Both answers carry
// Vary: Accept, User-Agent, Sec-Fetch-Mode.
// 2026-11-14: "bot" is matched as a word ending (bingbot, Googlebot, DuckDuckBot), not anywhere: "robotics" and
// "Botocore" are not crawlers. Some programs start their User-Agent with Mozilla/ or name a bot: PowerShell, the AWS
// SDK (Boto3, Botocore), an uptime monitor and python-requests keep the JSON whatever else their User-Agent says.
const ROOT_PAGE_UA = /^mozilla\/|[a-z]*bot\b|crawl|spider|slurp|preview/i;
const ROOT_PAGE_UA_PROGRAM = /powershell|botocore|boto3|uptimerobot|python-requests/i;
function acceptNamesHtmlOrMachine(accept) {
  return String(accept || "").split(",").some((part) => {
    const type = part.split(";")[0].trim().toLowerCase();
    return type === "text/html" || type === "text/event-stream" || type.includes("json");
  });
}
function rootWantsHtml(request, url) {
  if (url.searchParams.get("format") === "json") return false;
  const accept = request.headers.get("accept");
  if (acceptPrefersHtml(accept)) return true;
  if (acceptNamesHtmlOrMachine(accept)) return false;
  const mode = (request.headers.get("sec-fetch-mode") || "").trim().toLowerCase();
  if (mode && mode !== "navigate") return false;
  const ua = request.headers.get("user-agent") || "";
  return ROOT_PAGE_UA.test(ua) && !ROOT_PAGE_UA_PROGRAM.test(ua);
}

async function rootFace(request, res) {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p !== "/" || (request.method !== "GET" && request.method !== "HEAD") || !res || res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.append("vary", "Accept, User-Agent, Sec-Fetch-Mode");
  if (!rootWantsHtml(request, url))
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  const body = await res.text();
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>hs-ledger: JIDEC public ledger, anchored to Bitcoin</title>
<meta name="description" content="The JIDEC public ledger of HORIZON SHIELD: append-only hash claims, each anchored to Bitcoin via OpenTimestamps and recomputable by anyone.">
<link rel="alternate" type="application/json" href="/?format=json">
<style>body{margin:0;padding:24px 16px;background:#0b0b0f;color:#e8e8ee;font:15px/1.6 -apple-system,"Helvetica Neue",Arial,sans-serif}main{max-width:960px;margin:0 auto}h1{font-size:22px;margin:0 0 8px}a{color:#7b7bff}pre{font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;border-top:1px solid #33334a;padding-top:12px}.k{font:12px ui-monospace,Menlo,monospace;color:#9a9ab0;text-transform:uppercase;letter-spacing:.08em}</style>
</head>
<body>
<main>
<div class="k">hs-ledger / ledger.horizonshield.dev</div>
<h1>JIDEC public ledger, anchored to Bitcoin via OpenTimestamps</h1>
<p>This is the service document of the ledger, the same content that <code>GET /</code> returns as JSON to clients that ask for JSON. Machine-readable: <a href="/?format=json">/?format=json</a> (or send <code>Accept: application/json</code>). Entries: <a href="/ledger">/ledger</a>.</p>
<pre>${esc(body)}</pre>
</main>
</body>
</html>
`;
  headers.set("content-type", "text/html; charset=utf-8");
  headers.delete("content-length");
  return new Response(request.method === "HEAD" ? null : page, { status: 200, headers });
}

export default {
  async fetch(request, env, ctx) {
    // LNEXT2: a throw that no route catches is answered as a JSON 500, not as the platform's error page (1101). The answer
    // names no cause; the cause goes to the worker's log.
    let res;
    try {
      res = await rootFace(request, await handle(request, env));
    } catch (e) {
      try { console.log("unhandled:", request.method, new URL(request.url).pathname, String(e && e.stack || e)); } catch (_e) { /* the log must not throw */ }
      res = json({ ok: false, error: "internal_error" }, 500);
    }
    noteSubmitterNetwork(env, ctx, request);
    // 実測は応答を返す**前**に1点書く。writeDataPoint は待たない呼び出しなので
    // 遅延は増えない。noteHit の中は全部 try で囲ってあり、ここは throw しない。
    noteHit(env, request, res && res.status);
    return res;
  },
  // 2026-09-05. 日次 00:30 UTC(wrangler.jsonc の triggers.crons)。プールが空なら何もせん。投げん。
  async scheduled(_event, env, _ctx) {
    // LNEXT2: every KV operation of the run is counted against one limit (src/pool_batch.mjs, KV_OPS_PER_RUN), and each
    // pool gets a fair share of it in turn. A pool stops cleanly before its share runs out; what is left goes first the
    // next night. The slot watch and the slot log copy run first now (they add to the slot witness pool and to no other).
    const budget = kvBudget(env.LEDGER, opsLimit(env));
    budget.night = nightCache();
    const benv = withLedger(env, budget.kv);
    const O = "https://ledger.horizonshield.dev";
    try { await netFreeze(benv, netDay(Date.now() - 86400000)); } catch (e) { console.log("network freeze failed:", String(e && e.message || e)); }
    try {
      const rw = await watchSlots(withLedger(env, budget.sub(Math.floor(budget.limit * 0.3)).kv));
      console.log("slot watch:", JSON.stringify(rw));
    } catch (e) {
      console.log("slot watch failed:", String(e && e.message || e));
    }
    try {
      const rl = await copySlotLog(withLedger(env, budget.sub(Math.floor(budget.limit * 0.2)).kv));
      console.log("slot log copy:", JSON.stringify(rl));
    } catch (e) {
      console.log("slot log copy failed:", String(e && e.message || e));
    }
    // LNEXT2 r2: the chain head is walked once, here, from the newest head the ledger stated (at most half the run's
    // operations; src/pool_batch.mjs, walkHead), and the witness batches and the head checkpoint extend that walk by
    // the entries the night writes. So what the checkpoint needs no longer grows with seq: its walk reads the night's
    // new entries (at most 30 batches, two bulk calls, a few more if it waits for the sequencer), the last entry, the
    // hash and the append.
    // LNEXT2b: the walk goes from the root when the run pays for it out of what the night's pools leave (poolNeed, from
    // the first page of each pool), up to half the run (ceil(seq / 25) operations); otherwise from the newest head the
    // ledger's own runs stated (searched within half the run). The log says which, what it cost, and whether a stated
    // head differs from the walk.
    const pools = [
      { label: "witness batch", prefix: "wit:pending:", max: WITNESS_BATCH_MAX, run: (b) => anchorWitnessPool(env, O, "schedule", b) },
      { label: "task witness batch", prefix: "nenrin:tw:pending:", max: 500, run: (b) => anchorTaskWitnessPool(env, O, "schedule", b) },
      { label: "agreement batch", prefix: "agr:pending:", max: WITNESS_BATCH_MAX, run: (b) => anchorAgreementPool(env, O, "schedule", b) },
      { label: "trace pin batch", prefix: "tpin:pending:", max: 200, run: (b) => anchorTracePinPool(env, O, "schedule", undefined, b) },
      { label: "vouch pin batch", prefix: "vpin:pending:", max: 200, run: (b) => anchorVouchPinPool(env, O, "schedule", undefined, b) },
      { label: "slot witness batch", prefix: "slotw:pending:", max: 200, run: (b) => anchorSlotWitnessPool(env, O, "schedule", undefined, b) },
    ];
    let reserve = 40;
    try {
      const seqNow = Number((await benv.LEDGER.get("seq")) || 0);
      let need = 0;
      try { need = await poolNeed(pools, budget); } catch (e) { console.log("pool probe failed:", String(e && e.message || e)); }
      const half = Math.floor(budget.limit / 2);
      const rootCap = Math.max(0, Math.min(half, budget.left() - need - reserve));
      const w0 = await walkHead(budget.kv, budget.night, seqNow, { cap: half, rootCap });
      const W = budget.night.walk || {};
      if (w0.unknown) { reserve = 10; console.log("chain walk: the chain head could not be reached within half of this run's KV operations; the witness batch is written with ledger_head null and the head checkpoint is skipped"); }
      else console.log("chain walk:", JSON.stringify({ seq: seqNow, from: W.from || null, stated_at: W.stated_at || null, ops: W.ops || 0, root_cost: W.root_cost || 0, root_cap: W.from === "stated" ? W.root_cap : undefined, pools_need: need, ok: w0.ok === true, broken_at: w0.broken_at || null }));
      if (W.stated_mismatch) console.log("chain walk: the head stated in entry " + W.stated_mismatch.entry + " for entries 1.." + W.stated_mismatch.n + " differs from the walk from the root; the walk is used");
    } catch (e) { console.log("chain walk failed:", String(e && e.message || e)); }
    // Batches follow one another until each pool is empty (at most 5 a pool a night), oldest first.
    await runPools(pools, budget, { reserve });
    try {
      const rc = await headCheckpoint(benv, O, "schedule", budget.night);
      console.log("head checkpoint:", JSON.stringify(rc.body));
    } catch (e) {
      console.log("head checkpoint failed:", String(e && e.message || e));
    }
    console.log("kv operations:", JSON.stringify({ used: budget.used(), limit: budget.limit }));
  },
};
