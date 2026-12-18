/**
 * hs-hearing : Yakumoモール 加盟店 自動ヒアリング + 生きた加盟店MCPサーバー
 *
 * 設計方針(恒久ルール準拠):
 *  - 新規の独立ワーカー。hs-mcp / hs-estimate には一切触れない(審査キュー保護)。
 *  - fail-closed。検証できないもの・不明なものは出さない・返さない。
 *  - 金額は施主向けに出さない(スコア・ティアのみ)。見積もり例は監査用にKVへ保存するだけ。
 *  - 会社名は The HORIZONs株式会社(音インタクト)。em/en/bar dash 不使用。
 *  - MCP面は read-only・CORS開放。堀(内部実装の詳細)は一切露出しない。
 *
 * バインド(wrangler.jsonc):
 *  KV  HS_HEARING_KV
 *  var PUBLIC_DATA_URL        = https://shield.the-horizons-innovation.com/data/yakumo-contractors.json
 *  secret HEARING_ADMIN_SECRET   (管理エンドポイントの X-Admin-Key)
 *  secret GH_DISPATCH_TOKEN      (任意: GitHub repository_dispatch 用 PAT。未設定なら生成は起動しない=fail-closed)
 *  var GH_DISPATCH_REPO       = ogasurfproject-jpg/horizon-shield   (任意)
 */

import * as AP from "./autopilot.js";
import * as IND from "./industry.js";
import * as DG from "./dispatch_do.js";
import * as VIS from "./visibility.js";
import * as CONCIERGE from "./concierge.js";
import * as PII from "./pii.js";
import * as RMW from "./rmw.js";

const SERVER = { name: "HORIZON SHIELD YAKUMO", version: "2.3.2-rmw-20261013" };
const PUBLIC_DATA_FALLBACK = "https://shield.the-horizons-innovation.com/data/yakumo-contractors.json";
const MALL_URL = "https://shield.the-horizons-innovation.com/yakumo/";
const SITE_URL = "https://shield.the-horizons-innovation.com";
const MCP_SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/* ------------------------------ helpers ------------------------------ */
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key, Authorization, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors, ...extra } });
const html = (body, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...cors } });
const rpc = (id, result) => json({ jsonrpc: "2.0", id, result });
// 2026-10-13. Optional data, so a read failure can carry its own code. Without data the reply is byte for byte as before.
const rpcErr = (id, code, message, data) => json({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });

function safeStr(v, max = 400) { return (v == null ? "" : String(v)).slice(0, max); }
function escHtml(v) { return (v == null ? "" : String(v)).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
// 金額を円の数値文字列にする。「90万」→900000 のように億/万/千を展開。単位なし(純粋な数字)は従来通り数字のみ。
function parseJpYen(v) {
  const s = String(v == null ? "" : v).replace(/[,，\s円]/g, "").replace(/^(?:約|およそ|凡そ)/, "");
  if (!s) return "";
  const m = s.match(/^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(?:(\d+(?:\.\d+)?)千)?(\d+)?$/);
  if (m && (m[1] || m[2] || m[3])) {
    const total = parseFloat(m[1] || 0) * 1e8 + parseFloat(m[2] || 0) * 1e4 + parseFloat(m[3] || 0) * 1e3 + parseFloat(m[4] || 0);
    return String(Math.round(total));
  }
  return s.replace(/[^0-9]/g, "");
}
function safeArr(v, maxItems = 30, maxLen = 120) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, maxItems).map((x) => safeStr(x, maxLen)).filter(Boolean);
}
async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function ctEqSync(a, b) {
  a = String(a == null ? "" : a); b = String(b == null ? "" : b);
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
function adminOk(request, env) {
  const key = request.headers.get("X-Admin-Key") || "";
  return !!(env.HEARING_ADMIN_SECRET && key && ctEqSync(key, env.HEARING_ADMIN_SECRET)); // L1: 定数時間比較
}
// 2026-10-13. This used to return an empty roster when the fetch failed or answered non-2xx, so liveContractors'
// own catch (the 2026-08-20 fix below) could never fire: an outage still reached homeowner AIs as
// verified_count 0 with read_ok true. A failed read now throws, and each caller decides what to say.
async function fetchPublished(env) {
  const url = (env.PUBLIC_DATA_URL || PUBLIC_DATA_FALLBACK);
  const r = await fetch(url, { cf: { cacheTtl: 600, cacheEverything: true } });
  if (!r.ok) throw new Error("published roster answered HTTP " + r.status);
  const d = await r.json();
  if (!d || typeof d !== "object" || !Array.isArray(d.contractors)) throw new Error("published roster has no contractors list");
  return { contractors: d.contractors, stats: d.stats || {} };
}

/* ------------------------------ hearing form ------------------------------ */
/*
  業種でフォームの言葉を差し替える。

  なぜ要るか (2026-08-25):
    このフォームは建設専用だった。「工種」「建設業許可番号」「施主」「見積もり例」。
    訪問看護の事業所に同じ紙を渡すと、必須欄の「工種」で止まる。止まった人は送れない。
    送れなければ完成度は上がらず、完成度が上がらなければ専用窓口は生成されない。
    2026-08-25 時点で、合同会社あっぷす様の完成度は15%、運用開始は10月1日である。

    LINE の追撃は3日に2問である。訪問看護の設問は45問ある。全部埋まるのに67日かかる。
    間に合わない。だから1枚で全部聞ける紙を作る。

  作り方の約束:
    ・言葉は industry.js の words 層から取る。ここで新しい語彙を発明しない。
      発明すると、抽出プロンプト(llm_sys)と設問の言葉がずれる。
    ・建設の必須欄・選択肢・送信する項目名は変えない。峰尾様は既にこの紙で答えている。
      足すのは任意の欄だけである。
    ・見積もり例は建設だけに出す。訪問看護に見積書は無い(computeCompleteness も同じ判断をする)。
*/

/* 業種ごとの、フォームの言葉。無い業種は建設に落とす(後方互換)。 */
const FORM_PACK = {
  construction: {
    brand: "Yakumo",
    title: "加盟店ヒアリング ｜ Yakumo",
    heading: "加盟店ヒアリング",
    lead: "ご回答いただいた内容から、あなたの店を施主・AI・検索の三方から見つけてもらうためのページ(GEO / AEO / LLMO / WebMCP)を自動で作成し、運営代行します。金額は施主向けに公開しません(スコアと検証だけ)。所要 約5分。",
    whoLabel: "対象",
    fallbackName: "加盟店",
    companyLabel: "正式な社名",
    repLabel: "代表者名",
    licenseLabel: "建設業許可番号",
    areaLabel: "所在地(市区町村まで)",
    areaPh: "例：愛知県長久手市",
    areasLabel: "対応エリア",
    areasHint: "(施主が探す地名。カンマ区切り)",
    areasPh: "例：長久手市, 名古屋市, 日進市, 尾張旭市, 瀬戸市",
    worksLabel: "対応できる工種",
    worksHint: "当てはまるものをタップ。その他は自由入力へ。",
    works: ["外壁塗装", "屋根", "内装", "クロス", "床・フローリング", "浴室", "キッチン", "トイレ", "洗面", "水道", "外構", "防水", "リノベーション全般"],
    worksOtherPh: "その他の工種(自由入力)",
    strengthsLabel: "各工種の強み・こだわり",
    strengthsHint: "(使う塗料・工法・保証年数など。LLMO/解説ページの素材)",
    strengthsPh: "例：外壁は無機塗料が標準。3回塗りを徹底し、施工後10年保証。屋根はカバー工法とはつりの両対応で、下地の状態を写真で説明します。",
    estimates: true,
    faqLabel: "施主からよく聞かれる質問と答え",
    faqHint: "(FAQ/AEOページの素材。3件ほど)",
    faqQPh: "質問(例:外壁塗装の適した時期は?)",
    trustHint: "(受賞歴・加盟団体・アフター保証・施工実績数など)",
    trustPh: "例：地域密着20年、施工実績1,200件。塗装技能士在籍。工事後も年1回の無料点検。",
    contactLabel: "施主対応の連絡先",
    hoursPh: "例：9-18時 / 日曜定休",
    ngPh: "例：担当者の個人携帯は載せないでほしい",
    recruitHeading: "採用(社員募集)",
    recruitLead: "職人・スタッフの募集がある場合だけご記入ください。入力すると、給与や待遇を載せた採用ページ(求人検索やAIに見つかる JobPosting 付き)を作成します。空欄なら採用ページは作りません。",
    recruitRoles: ["塗装工", "屋根工", "防水工", "大工", "内装工", "左官", "板金工", "現場監督", "施工管理", "営業", "事務"],
    recruitWorkplacePh: "例：神奈川県平塚市とその周辺",
    recruitQualPh: "例：要普通自動車免許、歓迎：塗装技能士",
    storyPh: "例：父の代からの塗装店を継ぎました。下地をきちんと見せることが、この地域で長く続けてこられた理由だと思っています。",
    casesPh: "例：長久手市 築20年戸建て 外壁+屋根塗装\n例：名古屋市名東区 マンション共用部 防水改修",
    bankHeading: "現場のこと",
    bankLead: "建設費のデータベース(JCCDB)の穴を、現に扱っている事実で埋めるための問いです。分かるところだけで結構です。",
    submitNote: "送信内容は The HORIZONs株式会社(HORIZON SHIELD)が加盟店運営のために使用します。金額は施主向けに公開しません。",
    okLead: "回答を受け取りました。適正診断(KIRA)とページ作成の準備に入ります。結果は運営からご連絡します。",
    reqAlert: "社名・所在地・工種は必須です。",
  },
  nursing: {
    brand: "HORIZON SHIELD",
    title: "事業所ヒアリング ｜ HORIZON SHIELD",
    heading: "訪問看護 事業所ヒアリング",
    lead: "ご回答いただいた内容から、ケアマネさん・ご家族・AI・検索の四方から見つけてもらうための専用窓口(GEO / AEO / LLMO / WebMCP)を自動で作成し、運営代行します。ご記入いただいた運用の実態は、加算や様式の抜けを探すためだけに使い、公開しません。所要 約10分。",
    whoLabel: "対象",
    fallbackName: "事業所",
    companyLabel: "正式な事業所名(法人名)",
    repLabel: "管理者名",
    licenseLabel: "事業所番号(指定訪問看護事業所番号)",
    areaLabel: "所在地(市区町村まで)",
    areaPh: "例：神奈川県平塚市",
    areasLabel: "訪問できるエリア",
    areasHint: "(ケアマネさんが探す地名。カンマ区切り)",
    areasPh: "例：平塚市, 大磯町, 二宮町, 茅ヶ崎市, 伊勢原市",
    worksLabel: "対応できる医療処置",
    worksHint: "当てはまるものをタップ。その他は自由入力へ。",
    works: ["在宅酸素", "人工呼吸器", "気管カニューレ", "中心静脈栄養", "経管栄養(胃ろう・腸ろう)", "褥瘡処置", "ストーマ管理", "喀痰吸引", "膀胱留置カテーテル", "インスリン注射", "点滴・注射", "疼痛管理", "ターミナルケア", "精神科訪問看護", "リハビリ(PT/OT/ST)", "小児"],
    worksOtherPh: "その他の医療処置(自由入力)",
    strengthsLabel: "対応できる医療処置ごとの強み",
    strengthsHint: "(体制・経験・24時間対応の実態など。専用窓口の素材)",
    strengthsPh: "例：在宅酸素と人工呼吸器は開設時から対応。ターミナルは年間20件ほど。オンコールは看護師3名で回し、夜間の呼び出しから到着まで平均30分。精神科訪問看護は指示書を受けて対応しています。",
    estimates: false,
    faqLabel: "ケアマネさん・ご家族からよく聞かれる質問と答え",
    faqHint: "(FAQ/AEOページの素材。3件ほど)",
    faqQPh: "質問(例:夜間や休日も来てもらえますか?)",
    trustHint: "(開設年数・資格・機能強化型の区分・実地指導の受診歴など)",
    trustPh: "例：開設8年、利用者60名。緩和ケア認定看護師が在籍。機能強化型2の届出済み。実地指導は2024年に受け、指摘はありませんでした。",
    contactLabel: "ケアマネさん・ご家族の連絡先",
    hoursPh: "例：平日9-17時 / 24時間オンコール対応",
    ngPh: "例：看護師の個人携帯は載せないでほしい",
    recruitHeading: "採用(職員募集)",
    recruitLead: "看護師・リハビリ職・事務の募集がある場合だけご記入ください。入力すると、給与や待遇を載せた採用ページ(求人検索やAIに見つかる JobPosting 付き)を作成します。空欄なら採用ページは作りません。",
    recruitRoles: ["看護師", "准看護師", "保健師", "理学療法士", "作業療法士", "言語聴覚士", "ケアマネジャー", "管理者", "事務"],
    recruitWorkplacePh: "例：神奈川県平塚市とその周辺",
    recruitQualPh: "例：要普通自動車免許、看護師免許は必須。歓迎：認定看護師、訪問看護の経験",
    storyPh: "例：病院で看取りに関わるうち、家に帰りたいと言う方が家に帰れない現実を見て、独立しました。",
    casesPh: "例：退院直後の人工呼吸器の方を、家族が扱えるようになるまで毎日訪問した\n例：末期の方を、ご本人の希望どおり自宅でお看取りした",
    bankHeading: "制度と運用のこと",
    bankLead: "算定できていない加算、様式の抜け、返戻の原因を探すための問いです。分かるところだけで結構です。空欄のまま送っていただいても構いません。",
    submitNote: "送信内容は The HORIZONs株式会社(HORIZON SHIELD)が事業所の運営代行のために使用します。運用の実態は公開しません。",
    okLead: "回答を受け取りました。専用窓口とページの作成に入ります。結果は運営からご連絡します。",
    reqAlert: "事業所名・所在地・対応できる医療処置は必須です。",
  },
};

function formPack(industryKey) {
  return FORM_PACK[industryKey] || FORM_PACK[IND.DEFAULT_INDUSTRY];
}

/* 2026-11-06 AI の答えに引かれるための設問(建設だけ)。答えは profile.extra[qid] に、書かれたまま入る。
   この答えから、店ごとの計測の盤(yakumo-insight の clients/<店>/panel.json)を作る。客の問いは問いの文そのもの、
   強い工事と地域は「地域 x 工事」の問いの材料になる。言い換えると、客が実際に打つ語から離れる。
   完成度の採点には入れない。足すと既存の店の完成度が下がり、生成の門(60)の判定が動くため。 */
const CITATION_BANK = {
  q_ct_customer_questions: { w: 0, text: "お客様がスマホやAIに打ち込みそうな問いを、打ち込む言葉のまま5つ、1行に1つずつ書いてください(例: 平塚 内窓 費用 / 網戸の張替えはいつ頼めばいい)。きれいに言い換えないでください。" },
  q_ct_strong_works:       { w: 0, text: "いちばん自信のある工事を3つまで、強い順に、1行に1つずつ書いてください。" },
  q_ct_region:             { w: 0, text: "いちばん来てほしい地域を、市区まで書いてください(例: 平塚市、横浜市港北区)。複数あれば1行に1つずつ、来てほしい順に。" },
};
function citationQids(industryKey) { return (industryKey || IND.DEFAULT_INDUSTRY) === "construction" ? Object.keys(CITATION_BANK) : []; }

/* 実在する設問の id を全部集める。フォームから返ってきた extra の受け入れ判定に使う。
   ここに無い id は捨てる。捨てないと、profile に任意のキーを書き込む口になる。 */
function knownQids(industryKey) {
  const out = new Set();
  for (const k of Object.keys(AP.QUESTION_BANK)) {
    const v = AP.QUESTION_BANK[k];
    if (v && typeof v === "object" && !v.text) {
      // フォーカス別の入れ子(recruit / leads / ...)
      for (const q of Object.keys(v)) out.add(q);
    } else {
      out.add(k);
    }
  }
  const ib = IND.industryBank(industryKey) || {};
  for (const q of Object.keys(ib)) out.add(q);
  for (const q of VIS.visibilityQids()) out.add(q);
  for (const q of citationQids(industryKey)) out.add(q);
  return out;
}

/* 設問1問ぶんの入力欄。id が qid そのものなので、送信側は data-q を拾うだけでよい。 */
function qField(qid, text, val) {
  var v = (val == null) ? "" : String(val);
  var done = v.trim() ? ' <span class="done">回答済</span>' : '';
  return '<div class="qq"><label for="' + escHtml(qid) + '">' + escHtml(text) + done + '</label>' +
    '<textarea id="' + escHtml(qid) + '" data-q>' + escHtml(v) + '</textarea></div>';
}

/* ------------------------------ 返事待ちの設問 / 見積書の受け口 ------------------------------ */

/* 2026-09-11 いま返事を待っている設問を、1問ずつ取り出す。

   これまで外に出していたのは ap.pending.text という連結済みの1本の文字列だけだった。
   用紙側はそれを見ても欄を作れない。どこで切れば1問なのかが判らないからである。
   qid と本文の対で返す。用紙はこれで欄を作り、答えは qid を連れて戻ってくる。 */
export function pendingQuestionList(store) {
  const ap = (store && store.autopilot) || {};
  const p = ap.pending;
  if (!p || !Array.isArray(p.qids) || !p.qids.length) return [];
  const t = p.asked_texts || {};
  const out = [];
  for (const q of p.qids) {
    const text = safeStr(t[q] || "", 1200).trim();
    if (text) out.push({ qid: safeStr(q, 60), text: text });
  }
  return out;
}

/* 2026-09-11 見積書そのものを受け取る口。

   こちらは設問の本文で、こう言うていた:
     「写真でも、PDFでも、手書きのメモでも構いません。」
   そして受け口を一つも持っていなかった。用紙の見積もり例は工種・金額・内訳の
   文字欄だけ。公式LINEに画像を送っても ev.message.type !== "text" で捨てていた。
   送った側には届いたように見える。これが一番あかん壊れ方である。

   中身は名乗りを信じず、先頭の数バイトで見る。判らんものは預からない。 */
const ESTFILE_MAX_BYTES = 8 * 1024 * 1024;
const ESTFILE_KEEP = 24;

export function sniffFileType(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 12) return "";
  const at = (i, arr) => arr.every((v, k) => b[i + k] === v);
  if (at(0, [0xFF, 0xD8, 0xFF])) return "image/jpeg";
  if (at(0, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return "image/png";
  if (at(0, [0x25, 0x50, 0x44, 0x46])) return "application/pdf";                 // %PDF
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return "image/gif";                       // GIF8
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  if (at(4, [0x66, 0x74, 0x79, 0x70])) {                                         // ....ftyp
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].indexOf(brand) >= 0) return "image/heic";
  }
  return "";
}

async function estFileSave(env, storeId, buf, name, via) {
  if (!storeId) return { ok: false, error: "no_store" };
  const size = buf.byteLength;
  if (!size) return { ok: false, error: "empty" };
  if (size > ESTFILE_MAX_BYTES) {
    return { ok: false, error: "too_large", size: size, max: ESTFILE_MAX_BYTES };
  }
  const type = sniffFileType(buf);
  if (!type) return { ok: false, error: "unreadable_type" };
  const at = new Date().toISOString();
  const id = at.replace(/[^0-9]/g, "") + "-" + Math.random().toString(36).slice(2, 8);
  const meta = { name: safeStr(name, 120), type: type, size: size, at: at, via: safeStr(via, 20) };
  await env.HS_HEARING_KV.put("estfile:" + storeId + ":" + id, buf, { metadata: meta });
  // 2026-10-13 (concurrency audit H1). No shared index write any more: see estFilesList.
  const kept = await estFilesList(env, storeId, { id: id, ...meta, read: false });
  return { ok: true, id: id, size: size, type: type, count: kept.filter((x) => !x.read).length };
}

/* 2026-10-13 (concurrency audit H1). The list of a store's estimate files is built from the files themselves.
   It used to be one KV value, estfiles:<store>, that every upload read, pushed one entry onto and put back. A LINE
   message with several photos arrives as one webhook per photo, so two uploads overlap; KV has no compare-and-swap,
   and the second put dropped the first photo's entry. The photo stayed in KV but left the unread list, so nobody was
   asked to read it. Now: every file is its own key already (estfile:<store>:<id>, with its name/type/size/at/via in
   the key's metadata), so one list() gives the files; a read mark is its own key (estfile_read:<store>:<id>).
   Migration: the old index is still read (entries and read flags) and never written or deleted here. Same shape and
   order as before ({ id, name, type, size, at, via, read }, oldest first, the newest ESTFILE_KEEP). own: the entry
   just written, added in case list() does not show it yet (list is eventually consistent). */
const ESTFILE_READ_PREFIX = "estfile_read:";
const ESTFILE_LISTING = "per-key-20261013";   // served on GET /health; ops/prod_fix_check.sh reads it
async function estKvListAll(env, prefix) {
  const out = [];
  let cursor;
  for (let guard = 0; guard < 50; guard++) {
    const res = await env.HS_HEARING_KV.list({ prefix, cursor });
    for (const k of (res && res.keys) || []) out.push(k);
    if (!res || res.list_complete || !res.cursor) break;
    cursor = res.cursor;
  }
  return out;
}
async function estFilesList(env, storeId, own) {
  const old = (await env.HS_HEARING_KV.get("estfiles:" + storeId, "json")) || [];
  const byId = new Map();
  for (const e of Array.isArray(old) ? old : []) if (e && typeof e.id === "string") byId.set(e.id, { ...e });
  const fp = "estfile:" + storeId + ":";
  for (const k of await estKvListAll(env, fp)) {
    const id = k.name.slice(fp.length);
    const m = k.metadata || {};
    const prev = byId.get(id);
    byId.set(id, { id: id, name: m.name, type: m.type, size: m.size, at: m.at, via: m.via, read: !!(prev && prev.read) });
  }
  if (own && own.id && !byId.has(own.id)) byId.set(own.id, own);
  const rp = ESTFILE_READ_PREFIX + storeId + ":";
  for (const k of await estKvListAll(env, rp)) { const e = byId.get(k.name.slice(rp.length)); if (e) e.read = true; }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(-ESTFILE_KEEP);
}

/* 受け取ったことと、読めたことは別。写真の中の金額を機械が読み取ったことにはしない。
   人が読んで estimates_for_audit に入れるまでは、未読として名指しで残す。 */
async function estFileHandOff(env, store, unread, via) {
  if (!store) return;
  const ap = store.autopilot || {};
  ap.needs_human = { since: new Date().toISOString(),
    why: "見積書が" + via + "で届いた(未読" + unread + "件)。読み取って estimates_for_audit に入れること" };
  store.autopilot = ap;
  await AP.putStore(env, store, "見積書受領:" + via);
  await AP.activityAdd(env, { type: "estimate_file", member_no: store.member_no,
    text: (store.company || "加盟店") + " から見積書が届きました(" + via + " / 未読" + unread + "件)" });
}

function hearingForm(token, store, profile, pendingQs) {
  const industry = (store && store.industry) || IND.DEFAULT_INDUSTRY;
  const W = formPack(industry);
  /* 2026-08-25: 既にもらった答えを、最初から埋めて出す。
     平田様は事業所名・エリア・医療処置を LINE で既に答えている。
     空の紙を渡せば、同じことをもう一度打たせることになる。
     「同じことは、もうお尋ねしません」と昨日送った。紙も同じ約束を守る。
     何ももらっていない相手には、これまでと1バイトも変わらない紙が出る。 */
  const pf = profile || {};
  const pfExtra = (pf.extra && typeof pf.extra === "object" && !Array.isArray(pf.extra)) ? pf.extra : {};
  const ansText = function (q) { const e = pfExtra[q]; if (e == null) return ""; if (typeof e === "object") { if (e.attributed === "ambiguous") return ""; return safeStr(e.text, 2000); } return safeStr(e, 2000); };
  const answeredCount = Object.keys(pfExtra).filter(function (q) { return ansText(q).trim(); }).length;
  let answeredFocus = "";
  for (const _fk of AP.FOCUS_KEYS) { const _bank = AP.QUESTION_BANK[_fk] || {}; if (Object.keys(_bank).some(function (q) { return ansText(q).trim(); })) { answeredFocus = _fk; break; } }
  const company = escHtml(safeStr((store && store.company) || pf.company, 120) || W.fallbackName);
  const memberNo = escHtml(safeStr(store && store.member_no, 20) || "");
  const pfArea = escHtml(safeStr(pf.area, 80));
  const pfAreas = escHtml((Array.isArray(pf.areas_served) ? pf.areas_served : []).join(", ").slice(0, 400));
  const pfWorkSet = new Set((Array.isArray(pf.works) ? pf.works : []).map((w) => safeStr(w, 40)));
  const chipSet = new Set(W.works);
  const pfWorksOther = escHtml([...pfWorkSet].filter((w) => !chipSet.has(w)).join(", ").slice(0, 200));
  const pfStrengths = escHtml(safeStr(pf.strengths, 1200));
  const pfTrust = escHtml(safeStr(pf.trust, 800));
  const pfContact = escHtml(safeStr(pf.contact, 120));
  const pfHours = escHtml(safeStr(pf.hours, 120));
  const pfRep = escHtml(safeStr(pf.rep, 60));
  const pfLicense = escHtml(safeStr(pf.license, 60));

  // 業種ごとの設問(45問前後)。重い順に出す。閉じた状態で置く。
  const ibank = IND.industryBank(industry) || {};
  const ibankIds = Object.keys(ibank).sort((a, b) => (ibank[b].w || 0) - (ibank[a].w || 0));
  const ibankHtml = ibankIds.map((q) => qField(q, ibank[q].text, ansText(q))).join("");
  const ibankHasAns = ibankIds.some((q) => !!ansText(q).trim());

  // 可視性の設問。業種を問わず全員に同じだけ効く。
  const visHtml = VIS.visibilityQids().map((q) => qField(q, VIS.visibilityQuestion(q).text, ansText(q))).join("");
  const visHasAns = VIS.visibilityQids().some((q) => !!ansText(q).trim());

  // AI の答えに引かれるための設問(建設だけ)。答えは書かれたまま extra に入る。
  const ctIds = citationQids(industry);
  const ctHtml = ctIds.map((q) => qField(q, CITATION_BANK[q].text, ansText(q))).join("");
  const ctHasAns = ctIds.some((q) => !!ansText(q).trim());

  // 目的別の設問。選ばれた目的の組だけを表示する(切り替えは下の script)。
  const focusOpts = AP.FOCUS_KEYS
    .map((k) => '<option value="' + k + '">' +
      escHtml(IND.focusLabelFor(industry, k) || AP.FOCUS_LABEL[k] || k) + '</option>').join("");
  const focusGroups = AP.FOCUS_KEYS.map(function (k) {
    const bank = AP.QUESTION_BANK[k] || {};
    return '<div class="fg" data-f="' + k + '" style="display:none;">' +
      Object.keys(bank).map(function (q) {
        const ov = IND.focusQuestion(industry, k, q);
        return qField(q, (ov && ov.text) || bank[q].text, ansText(q));
      }).join("") + '</div>';
  }).join("");

  // インラインJSはバッククォートを使わない(ワーカー側テンプレートリテラルとの衝突回避)
  return '<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
'<meta name="robots" content="noindex,nofollow">' +
'<title>' + escHtml(W.title) + '</title>' +
'<style>' +
'body{margin:0;background:#080B11;color:#EAF0F8;font-family:"Hiragino Sans","Yu Gothic",system-ui,sans-serif;line-height:1.8;}' +
'.wrap{max-width:640px;margin:0 auto;padding:22px 18px 60px;}' +
'.brand{font-weight:900;letter-spacing:.06em;font-size:18px;color:#3FE0CE;}.brand span{color:#C9A86A;font-size:12px;letter-spacing:.2em;margin-left:6px;}' +
'h1{font-size:22px;margin:18px 0 6px;font-weight:700;}p.lead{color:#7E8CA2;font-size:14px;margin:0 0 20px;}' +
'.who{border:1px solid #1A2230;border-radius:12px;padding:12px 14px;background:rgba(16,22,33,.55);font-size:13px;color:#7E8CA2;margin-bottom:22px;}' +
'.who b{color:#EAF0F8;}' +
'label{display:block;margin:18px 0 6px;font-weight:700;font-size:14px;}label .req{color:#F0634A;font-size:12px;margin-left:6px;}label .opt{color:#4A5568;font-size:12px;margin-left:6px;}' +
'.hint{color:#4A5568;font-size:12px;margin:0 0 6px;}' +
'input[type=text],input[type=email],textarea,select{width:100%;background:#0A0E16;border:1px solid #283449;color:#EAF0F8;border-radius:9px;padding:11px 12px;font-family:inherit;font-size:15px;}' +
'textarea{min-height:84px;resize:vertical;}' +
'.chips{display:flex;flex-wrap:wrap;gap:8px;}.chip{border:1px solid #283449;border-radius:999px;padding:8px 14px;font-size:13px;color:#7E8CA2;cursor:pointer;user-select:none;}.chip.on{border-color:#15847A;color:#3FE0CE;background:rgba(63,224,206,.06);}' +
'.card{border:1px solid #1A2230;border-radius:12px;padding:14px;margin:10px 0;background:rgba(16,22,33,.35);}' +
'.row2{display:grid;grid-template-columns:1fr 1fr;gap:10px;}@media(max-width:520px){.row2{grid-template-columns:1fr;}}' +
'button.add{background:transparent;border:1px dashed #283449;color:#7E8CA2;border-radius:9px;padding:9px 14px;font-family:inherit;font-size:13px;cursor:pointer;margin-top:6px;}' +
'button.submit{width:100%;margin-top:26px;background:#3FE0CE;color:#06241F;border:0;border-radius:11px;padding:15px;font-weight:800;font-size:16px;cursor:pointer;}' +
'.note{color:#4A5568;font-size:12px;margin-top:14px;text-align:center;}' +
'.ok{display:none;text-align:center;padding:40px 10px;}.ok h2{color:#3FE0CE;}' +
'details{border:1px solid #1A2230;border-radius:12px;padding:10px 14px;margin:12px 0;background:rgba(16,22,33,.35);}' +
'summary{cursor:pointer;font-weight:700;font-size:14px;color:#EAF0F8;list-style:none;}summary::-webkit-details-marker{display:none;}' +
'summary:before{content:"＋ ";color:#3FE0CE;}details[open] summary:before{content:"- ";}' +
'.qq label{font-weight:400;font-size:13px;color:#B9C4D4;line-height:1.7;}' +
'.qq textarea{min-height:60px;}' +
'.sec{margin-top:34px;border-top:1px solid #1A2230;padding-top:16px;}' +
'.pqbox{border:1px solid #3FE0CE;border-radius:12px;padding:14px 14px 4px;margin:4px 0 22px;background:rgba(63,224,206,.05);}' +
'.pqhd{font-size:13px;letter-spacing:.08em;color:#3FE0CE;font-weight:700;margin-bottom:6px;}' +
'.estfile{margin-top:10px;}' +'.estfile input[type=file]{padding:8px;font-size:13px;}' +
'.inapp-warn{display:none;margin:10px 0 0;padding:11px 12px;border:1px solid #C79E5A;border-radius:9px;background:rgba(199,158,90,.08);font-size:13px;line-height:1.7;}' +
'.inapp-warn b{color:#C79E5A;}' +
'.estfstat{font-size:12px;color:#B9C4D4;margin-top:6px;min-height:16px;}' +
'.resume{border:1px solid #15847A;border-left:3px solid #3FE0CE;border-radius:10px;padding:12px 14px;background:rgba(63,224,206,.07);font-size:13px;color:#B9C4D4;margin-bottom:20px;line-height:1.7;}.resume b{color:#3FE0CE;display:block;margin-bottom:4px;}' +
'.done{color:#3FE0CE;font-size:11px;border:1px solid #15847A;border-radius:999px;padding:1px 7px;margin-left:6px;font-weight:600;white-space:nowrap;}' +
'</style></head><body><div class="wrap">' +
'<div class="brand">' + escHtml(W.brand) + '</div>' +
'<h1>' + escHtml(W.heading) + '</h1>' +
'<p class="lead">' + escHtml(W.lead) + '</p>' +
'<div class="who">' + escHtml(W.whoLabel) + ': <b>' + company + '</b>' + (memberNo ? ' ・ 加盟 <b>' + memberNo + '</b>' : '') + '</div>' +
(answeredCount > 0 ? '<div class="resume"><b>✓ これまでに ' + answeredCount + '問 お答えいただいています</b>必須項目は回答済みです。下にはお預かりしている回答を表示しています。追記・修正は任意で、このまま閉じても問題ありません。</div>' : '') +
'<form id="f">' +

/* 2026-09-11 返事待ちの設問を、用紙の一番上に出す。
   森下さま(リフォーム職人株式会社)から: 用紙を開いても回答欄が無く、
   『フォームで回答する』と『登録を完了する』のループになる、と。
   こちらが LINE で聞いた問いが、用紙のどこにも載っていなかった。
   ここに出す答えは qid を連れて返るので、当て推量(ambiguous)が起きない。 */
(Array.isArray(pendingQs) && pendingQs.length
  ? '<div class="pqbox"><div class="pqhd">いま、おうかがいしていること</div>' +
    '<p class="hint">分かるところだけで結構です。空のままでも送れます。</p>' +
    pendingQs.map(function(q){
      return '<div class="qq"><label for="pq_' + escHtml(q.qid) + '">' + escHtml(q.text) + '</label>' +
             '<textarea id="pq_' + escHtml(q.qid) + '" data-pq="' + escHtml(q.qid) + '">' + escHtml(ansText(q.qid)) + '</textarea></div>';
    }).join('') +
    '</div>'
  : '') +


'<label>' + escHtml(W.companyLabel) + ' <span class="req">必須</span></label>' +
'<input type="text" id="company" value="' + company + '" required>' +

'<div class="row2"><div><label>' + escHtml(W.repLabel) + ' <span class="opt">任意</span></label><input type="text" id="rep"' + (pfRep ? ' value="' + pfRep + '"' : '') + '></div>' +
'<div><label>' + escHtml(W.licenseLabel) + ' <span class="opt">任意</span></label><input type="text" id="license"' + (pfLicense ? ' value="' + pfLicense + '"' : '') + '></div></div>' +

'<label>' + escHtml(W.areaLabel) + ' <span class="req">必須</span></label>' +
'<input type="text" id="area" placeholder="' + escHtml(W.areaPh) + '"' + (pfArea ? ' value="' + pfArea + '"' : '') + ' required>' +

'<label>' + escHtml(W.areasLabel) + ' <span class="hint">' + escHtml(W.areasHint) + '</span></label>' +
'<input type="text" id="areas" placeholder="' + escHtml(W.areasPh) + '"' + (pfAreas ? ' value="' + pfAreas + '"' : '') + '>' +

'<label>' + escHtml(W.worksLabel) + ' <span class="req">必須</span></label>' +
'<p class="hint">' + escHtml(W.worksHint) + '</p>' +
'<div class="chips" id="works">' +
W.works.map(function(w){return '<span class="chip'+(pfWorkSet.has(w)?' on':'')+'" data-w="'+escHtml(w)+'">'+escHtml(w)+'</span>';}).join('') +
'</div>' +
'<input type="text" id="worksOther" placeholder="' + escHtml(W.worksOtherPh) + '"' + (pfWorksOther ? ' value="' + pfWorksOther + '"' : '') + ' style="margin-top:10px;">' +

'<label>' + escHtml(W.strengthsLabel) + ' <span class="hint">' + escHtml(W.strengthsHint) + '</span></label>' +
'<textarea id="strengths" placeholder="' + escHtml(W.strengthsPh) + '">' + pfStrengths + '</textarea>' +

(W.estimates ?
'<label>実際の見積もり例 <span class="hint">(適正診断=KIRA監査に使います。金額は公開しません。1〜3件)</span></label>' +
'<div id="estimates">' +
'<div class="card est"><div class="row2"><div><input type="text" class="e-work" placeholder="工種(例:外壁塗装 30坪)"></div><div><input type="text" class="e-amount" placeholder="概算金額(例:900000)"></div></div><input type="text" class="e-detail" placeholder="内訳の要点(任意)" style="margin-top:8px;"></div>' +
'</div><button type="button" class="add" id="addEst">＋ 見積もり例を追加</button>' +
/* 2026-09-11 設問の本文では「写真でも、PDFでも、手書きのメモでも構いません」と
   言うておきながら、置く場所が一つも無かった。器をここに作る。 */
'<div class="estfile"><label>見積書そのものを送る <span class="opt">任意</span> <span class="hint">(写真・PDF。1枚8MBまで、6枚まで。運営が読み取ります。金額は公開しません)</span></label>' +
'<input type="file" id="estFiles" accept="image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.heic" multiple>' +
'<div class="estfstat" id="estFileStat"></div>' +
'<div class="inapp-warn" id="estInapp"><b>ご注意:</b> いまアプリ内のブラウザ(LINE など)で開かれています。この画面では写真・PDF の添付ができないことがあります。うまくいかないときは、画面のメニューから Safari で開いてから添付してください。難しければ、LINE のトークにそのままお送りいただいても構いません。</div></div>'
: '') +

'<label>' + escHtml(W.faqLabel) + ' <span class="hint">' + escHtml(W.faqHint) + '</span></label>' +
'<div id="faqs">' +
'<div class="card faq"><input type="text" class="q" placeholder="' + escHtml(W.faqQPh) + '"><textarea class="a" placeholder="答え" style="margin-top:8px;"></textarea></div>' +
'<div class="card faq"><input type="text" class="q" placeholder="質問"><textarea class="a" placeholder="答え" style="margin-top:8px;"></textarea></div>' +
'</div><button type="button" class="add" id="addFaq">＋ 質問を追加</button>' +

'<label>信頼の裏づけ <span class="opt">任意</span> <span class="hint">' + escHtml(W.trustHint) + '</span></label>' +
'<textarea id="trust" placeholder="' + escHtml(W.trustPh) + '">' + pfTrust + '</textarea>' +

'<div class="row2"><div><label>' + escHtml(W.contactLabel) + ' <span class="opt">任意</span></label><input type="text" id="contact" placeholder="電話 または メール"' + (pfContact ? ' value="' + pfContact + '"' : '') + '></div>' +
'<div><label>対応時間・定休日 <span class="opt">任意</span></label><input type="text" id="hours" placeholder="' + escHtml(W.hoursPh) + '"' + (pfHours ? ' value="' + pfHours + '"' : '') + '></div></div>' +

'<label>公開してほしくない情報 <span class="opt">任意</span></label>' +
'<input type="text" id="ng" placeholder="' + escHtml(W.ngPh) + '">' +

// ---- ここから下は全て任意。ただしここが埋まるほど、生成されるページの中身が濃くなる。
//      2026-08-25: これまでこの層は LINE の追撃でしか聞けなかった。3日に2問。
//      訪問看護は設問が45問あるので、追撃だけでは埋まりきる前に運用開始日が来る。
'<div class="sec"></div>' +
'<h1 style="font-size:18px;">もう少しだけ <span class="opt" style="font-size:12px;">すべて任意</span></h1>' +
'<p class="lead">ここから下は空欄のまま送っていただいても構いません。埋まっているほど、こちらで代わりに書く部分が減ります。代わりに書いた文章は、どの会社でも似た文章になります。</p>' +

'<label>いちばん叶えたいこと <span class="opt">任意</span></label>' +
'<select id="focus"><option value="">選んでください</option>' + focusOpts + '</select>' +
'<div id="focusGroups">' + focusGroups + '</div>' +

'<label>始めたきっかけ・大切にしていること <span class="opt">任意</span></label>' +
'<textarea id="story" placeholder="' + escHtml(W.storyPh) + '"></textarea>' +

'<label>代表的な事例 <span class="opt">任意</span> <span class="hint">(1行に1件。金額は要りません)</span></label>' +
'<textarea id="cases" placeholder="' + escHtml(W.casesPh) + '"></textarea>' +

'<details' + (visHasAns ? ' open' : '') + '><summary>AIと検索から見つけてもらうために (' + VIS.visibilityQids().length + '問)</summary>' +
'<p class="hint">所在をはっきりさせ、よく聞かれる問いに答えの形で答えておく。ここは業種を問わず同じだけ効きます。</p>' +
visHtml + '</details>' +

(ctIds.length ?
'<details' + (ctHasAns ? ' open' : '') + '><summary>お客様が打ち込む言葉 (' + ctIds.length + '問)</summary>' +
'<p class="hint">ここに書かれた言葉のまま、AIの答えに御社が出てくるかを定期的に測ります。</p>' +
ctHtml + '</details>' : '') +

(ibankIds.length ?
'<details' + (ibankHasAns ? ' open' : '') + '><summary>' + escHtml(W.bankHeading) + ' (' + ibankIds.length + '問)</summary>' +
'<p class="hint">' + escHtml(W.bankLead) + '</p>' +
ibankHtml + '</details>'
: '') +

// ---- 採用(社員募集) 任意セクション。集客だけの店は全て空欄でOK(採用ページは作られない) ----
'<div class="sec"></div>' +
'<h1 style="font-size:18px;">' + escHtml(W.recruitHeading) + ' <span class="opt" style="font-size:12px;">任意</span></h1>' +
'<p class="lead">' + escHtml(W.recruitLead) + '</p>' +

'<label>募集職種 <span class="opt">任意</span> <span class="hint">(当てはまるものをタップ。その他は自由入力へ)</span></label>' +
'<div class="chips" id="rroles">' +
W.recruitRoles.map(function(w){return '<span class="chip" data-w="'+escHtml(w)+'">'+escHtml(w)+'</span>';}).join('') +
'</div>' +
'<input type="text" id="rrolesOther" placeholder="その他の職種(カンマ区切りで自由入力)" style="margin-top:10px;">' +

'<div class="row2"><div><label>雇用形態 <span class="opt">任意</span></label><input type="text" id="rEmployment" placeholder="例：正社員 / 契約社員 / パート"></div>' +
'<div><label>勤務地 <span class="opt">任意</span></label><input type="text" id="rWorkplace" placeholder="' + escHtml(W.recruitWorkplacePh) + '"></div></div>' +

'<label>給与レンジ <span class="opt">任意</span> <span class="hint">(下限・上限。採用ページにだけ表示します)</span></label>' +
'<div class="row2"><div><select id="rSalaryUnit"><option value="月給">月給</option><option value="時給">時給</option><option value="日給">日給</option><option value="年収">年収</option></select></div><div></div></div>' +
'<div class="row2"><div><input type="text" id="rSalaryMin" placeholder="下限(例：250000)"></div>' +
'<div><input type="text" id="rSalaryMax" placeholder="上限(例：400000)"></div></div>' +

'<label>賞与・各種手当 <span class="opt">任意</span></label>' +
'<input type="text" id="rBonus" placeholder="例：賞与年2回、資格手当、家族手当、交通費支給">' +

'<label>社会保険・休日・年間休日 <span class="opt">任意</span></label>' +
'<input type="text" id="rInsurance" placeholder="例：社会保険完備、週休2日、年間休日110日">' +

'<label>必要・歓迎する資格 <span class="opt">任意</span></label>' +
'<input type="text" id="rQualifications" placeholder="' + escHtml(W.recruitQualPh) + '">' +

'<label>未経験の可否 <span class="opt">任意</span></label>' +
'<input type="text" id="rInexperienced" placeholder="例：未経験歓迎 / 経験者優遇">' +

'<label>入社後の研修・教育体制(リスキリング) <span class="opt">任意</span> <span class="hint">(助成金を活用した教育など)</span></label>' +
'<textarea id="rTraining" placeholder="例：未経験は先輩と2人1組で1年。助成金を活用した研修制度あり。資格取得を会社が支援。"></textarea>' +

'<label>求める人物像 <span class="opt">任意</span></label>' +
'<textarea id="rIdeal" placeholder="例：ものづくりが好きな方。チームで動ける方。長く腰を据えて働きたい方。"></textarea>' +

'<label>会社の魅力・社風 <span class="opt">任意</span></label>' +
'<textarea id="rCulture" placeholder="例：若手が多く風通しの良い職場。技術を教え合う文化。地域密着で残業は少なめ。"></textarea>' +

'<div class="row2"><div><label>応募方法 <span class="opt">任意</span></label><input type="text" id="rApplyMethod" placeholder="例：フォーム / LINE / 電話"></div>' +
'<div><label>応募の連絡先 <span class="opt">任意</span></label><input type="text" id="rApplyContact" placeholder="電話 / メール / LINE ID"></div></div>' +

'<button type="submit" class="submit">回答を送信する</button>' +
'<p class="note">' + escHtml(W.submitNote) + '</p>' +
'</form>' +
'<div class="ok" id="ok"><h2>ありがとうございます</h2><p style="color:#7E8CA2;">' + escHtml(W.okLead) + '</p></div>' +

'<script>' +
'var TOKEN=' + JSON.stringify(token) + ';' +
'document.querySelectorAll("#works .chip").forEach(function(c){c.addEventListener("click",function(){c.classList.toggle("on");});});' +
'(function(){var ua=navigator.userAgent||"";if(/(Line\\/|FBAN|FBAV|Instagram|MicroMessenger|KAKAOTALK|Twitter)/i.test(ua)){var w=document.getElementById("estInapp");if(w)w.style.display="block";}})();' +
'document.querySelectorAll("#rroles .chip").forEach(function(c){c.addEventListener("click",function(){c.classList.toggle("on");});});' +
(W.estimates ?
'var addEstBtn=document.getElementById("addEst");' +
'if(addEstBtn)addEstBtn.addEventListener("click",function(){var d=document.createElement("div");d.className="card est";d.innerHTML=\'<div class="row2"><div><input type="text" class="e-work" placeholder="工種"></div><div><input type="text" class="e-amount" placeholder="概算金額"></div></div><input type="text" class="e-detail" placeholder="内訳の要点(任意)" style="margin-top:8px;">\';document.getElementById("estimates").appendChild(d);});'
: '') +
'document.getElementById("addFaq").addEventListener("click",function(){var d=document.createElement("div");d.className="card faq";d.innerHTML=\'<input type="text" class="q" placeholder="質問"><textarea class="a" placeholder="答え" style="margin-top:8px;"></textarea>\';document.getElementById("faqs").appendChild(d);});' +
'var focusSel=document.getElementById("focus");' +
'if(focusSel)focusSel.addEventListener("change",function(){var v=focusSel.value;document.querySelectorAll(".fg").forEach(function(g){g.style.display=(g.getAttribute("data-f")===v)?"block":"none";});});' +
(answeredFocus ? 'if(focusSel){focusSel.value=' + JSON.stringify(answeredFocus) + ';document.querySelectorAll(".fg").forEach(function(g){g.style.display=(g.getAttribute("data-f")===focusSel.value)?"block":"none";});}' : '') +
'function val(id){var e=document.getElementById(id);return e?e.value.trim():"";}' +
/* 見積書は1枚ずつ生のまま上げる。まとめて base64 にすると、電波の悪い現場で 1枚失敗した時に全部やり直しになる。1枚ずつなら、通ったものは残る。 */
'function uploadEstFiles(base,cb){var inp=document.getElementById("estFiles");if(!inp||!inp.files||!inp.files.length){cb(null);return;}var files=[].slice.call(inp.files).slice(0,6),i=0,okc=0,errs=[];var st=document.getElementById("estFileStat");function next(){if(i>=files.length){if(st)st.textContent=okc?("見積書 "+okc+"件を送りました"):"";cb({ok:okc,err:errs});return;}var f=files[i++];if(st)st.textContent="送信中 "+i+"/"+files.length+" "+f.name;fetch(base+"/file?name="+encodeURIComponent(f.name),{method:"POST",headers:{"Content-Type":f.type||"application/octet-stream"},body:f}).then(function(r){return r.json();}).then(function(res){if(res&&res.ok)okc++;else errs.push(f.name+": "+((res&&res.error)||"失敗"));next();}).catch(function(){errs.push(f.name+": 通信エラー");next();});}next();}' +
'document.getElementById("f").addEventListener("submit",function(ev){ev.preventDefault();' +
'var works=[];document.querySelectorAll("#works .chip.on").forEach(function(c){works.push(c.getAttribute("data-w"));});' +
'var wo=val("worksOther");if(wo){wo.split(",").forEach(function(x){x=x.trim();if(x)works.push(x);});}' +
'var estimates=[];document.querySelectorAll("#estimates .est").forEach(function(c){var w=c.querySelector(".e-work").value.trim();var a=c.querySelector(".e-amount").value.trim();var de=c.querySelector(".e-detail").value.trim();if(w||a)estimates.push({work:w,amount:a,detail:de});});' +
'var faqs=[];document.querySelectorAll("#faqs .faq").forEach(function(c){var q=c.querySelector(".q").value.trim();var a=c.querySelector(".a").value.trim();if(q&&a)faqs.push({q:q,a:a});});' +
'var rroles=[];document.querySelectorAll("#rroles .chip.on").forEach(function(c){rroles.push(c.getAttribute("data-w"));});' +
'var rro=val("rrolesOther");if(rro){rro.split(",").forEach(function(x){x=x.trim();if(x)rroles.push(x);});}' +
'var recruit={roles:rroles,employment_type:val("rEmployment"),salary_min:val("rSalaryMin"),salary_max:val("rSalaryMax"),salary_unit:val("rSalaryUnit"),bonus_allowance:val("rBonus"),insurance_holidays:val("rInsurance"),ideal_person:val("rIdeal"),qualifications:val("rQualifications"),inexperienced_ok:val("rInexperienced"),training:val("rTraining"),workplace:val("rWorkplace"),culture:val("rCulture"),apply_method:val("rApplyMethod"),apply_contact:val("rApplyContact")};' +
'var hasR=rroles.length||recruit.employment_type||recruit.salary_min||recruit.salary_max||recruit.bonus_allowance||recruit.insurance_holidays||recruit.ideal_person||recruit.qualifications||recruit.inexperienced_ok||recruit.training||recruit.workplace||recruit.culture||recruit.apply_method||recruit.apply_contact;' +
'var answers=[];var ansSeen={};document.querySelectorAll("[data-pq]").forEach(function(t){var v=t.value.trim();if(v){var qid=t.getAttribute("data-pq");answers.push({qid:qid,text:v});ansSeen[qid]=1;}});' +
'var extra={};document.querySelectorAll("[data-q]").forEach(function(t){var v=t.value.trim();if(v&&!ansSeen[t.id])extra[t.id]=v;});' +
'var cases=val("cases").split("\\n").map(function(x){return x.trim();}).filter(Boolean);' +
'var payload={company:val("company"),rep:val("rep"),license:val("license"),area:val("area"),areas:val("areas"),works:works,strengths:val("strengths"),estimates:estimates,faqs:faqs,trust:val("trust"),contact:val("contact"),hours:val("hours"),ng:val("ng"),story:val("story"),cases:cases,focus:val("focus")};' +
'if(Object.keys(extra).length)payload.extra=extra;' +
'if(answers.length)payload.answers=answers;' +
'if(hasR)payload.recruit=recruit;' +
'if(!payload.company||!payload.area||works.length===0){alert(' + JSON.stringify(W.reqAlert) + ');return;}' +
'uploadEstFiles("/h/"+TOKEN,function(fr){' +
'fetch("/h/"+TOKEN,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(res){if(res&&res.ok){document.getElementById("f").style.display="none";document.getElementById("ok").style.display="block";window.scrollTo(0,0);if(fr&&fr.err&&fr.err.length)alert("見積書のうち"+fr.err.length+"件が送れませんでした:\\n"+fr.err.join("\\n"));}else{alert((res&&res.error)||"送信に失敗しました。時間をおいて再度お試しください。");}}).catch(function(){alert("通信エラー。時間をおいて再度お試しください。");});' +
'});' +
'});' +
'</script>' +
'</div></body></html>';
}

/* ------------------------------ normalize answers ------------------------------ */
// 採用(recruit)トラックの正規化。全項目が空なら null を返す(集客のみの店は影響を受けない=完全に任意)。
function normalizeRecruit(r) {
  if (!r || typeof r !== "object") return null;
  const rec = {
    roles: safeArr(r.roles, 12, 60),
    employment_type: safeStr(r.employment_type, 60),
    salary_min: safeStr(r.salary_min, 20).replace(/[^0-9]/g, ""),
    salary_max: safeStr(r.salary_max, 20).replace(/[^0-9]/g, ""),
    salary_unit: safeStr(r.salary_unit, 12),
    bonus_allowance: safeStr(r.bonus_allowance, 400),
    insurance_holidays: safeStr(r.insurance_holidays, 400),
    ideal_person: safeStr(r.ideal_person, 400),
    qualifications: safeStr(r.qualifications, 400),
    inexperienced_ok: safeStr(r.inexperienced_ok, 60),
    training: safeStr(r.training, 600),
    workplace: safeStr(r.workplace, 200),
    culture: safeStr(r.culture, 600),
    apply_method: safeStr(r.apply_method, 60),
    apply_contact: safeStr(r.apply_contact, 160),
  };
  const hasContent = rec.roles.length || rec.employment_type || rec.salary_min || rec.salary_max ||
    rec.bonus_allowance || rec.insurance_holidays || rec.ideal_person || rec.qualifications ||
    rec.inexperienced_ok || rec.training || rec.workplace || rec.culture || rec.apply_method || rec.apply_contact;
  return hasContent ? rec : null;
}
// recruit の構造化データを、generate.py が参照する qid(q_recruit_roles/terms/culture)にも供給する。
//   roles -> q_recruit_roles / 雇用形態・給与・賞与・保険・資格・勤務地・応募 -> q_recruit_terms / 社風・人物像・研修 -> q_recruit_culture
function recruitToExtra(rec) {
  if (!rec) return {};
  const at = new Date().toISOString();
  const salaryText = (rec.salary_min || rec.salary_max)
    ? (rec.salary_unit || "給与") + " " + [rec.salary_min, rec.salary_max].filter(Boolean).join("〜") + "円"
    : "";
  const roles = rec.roles.join("、");
  const terms = [
    rec.employment_type && ("雇用形態: " + rec.employment_type),
    salaryText && ("給与: " + salaryText),
    rec.bonus_allowance && ("賞与・手当: " + rec.bonus_allowance),
    rec.insurance_holidays && ("保険・休日: " + rec.insurance_holidays),
    rec.qualifications && ("資格: " + rec.qualifications),
    rec.inexperienced_ok && ("未経験: " + rec.inexperienced_ok),
    rec.workplace && ("勤務地: " + rec.workplace),
    rec.apply_method && ("応募方法: " + rec.apply_method),
    rec.apply_contact && ("連絡先: " + rec.apply_contact),
  ].filter(Boolean).join(" / ");
  const culture = [
    rec.culture,
    rec.ideal_person && ("求める人物像: " + rec.ideal_person),
    rec.training && ("入社後の研修(リスキリング): " + rec.training),
  ].filter(Boolean).join(" / ");
  const out = {};
  if (roles) out.q_recruit_roles = { text: roles, at };
  if (terms) out.q_recruit_terms = { text: terms, at };
  if (culture) out.q_recruit_culture = { text: culture, at };
  return out;
}
function normalizeProfile(store, raw) {
  const areasField = safeStr(raw.areas, 400);
  const areas_served = areasField
    ? areasField.split(/[,、]/).map((s) => s.trim()).filter(Boolean).slice(0, 20)
    : (store && store.areas ? safeArr(store.areas) : []);
  const works = safeArr(raw.works, 20, 40);
  const estimates = Array.isArray(raw.estimates)
    ? raw.estimates.slice(0, 5).map((e) => ({
        work: safeStr(e.work, 80),
        amount: parseJpYen(safeStr(e.amount, 20)),  // 監査用の数値のみ（万/億/千を展開）
        detail: safeStr(e.detail, 200),
      })).filter((e) => e.work || e.amount)
    : [];
  const faqs = Array.isArray(raw.faqs)
    ? raw.faqs.slice(0, 8).map((f) => ({ q: safeStr(f.q, 120), a: safeStr(f.a, 600) })).filter((f) => f.q && f.a)
    : [];
  const recruit = normalizeRecruit(raw.recruit);  // 採用: 未入力なら null(集客のみの店は影響なし)
  // 2026-08-25: 設問バンクへの答え(extra)を、フォームからも受け取れるようにした。
  //   これまで extra に入る道は LINE の追撃だけだった。3日に2問である。
  //   訪問看護の設問は45問あり、可視性が5問、目的別が3問ある。追撃だけでは
  //   合同会社あっぷす様の運用開始日(2026-10-01)までに埋まりきらない。
  //   受け取る qid は、実際に存在する設問だけに限る。知らない id は捨てる。
  //   捨てないと、フォームに細工をした人が profile に任意のキーを書き込めてしまう。
  const cases = Array.isArray(raw.cases)
    ? raw.cases.slice(0, 10).map((c) => safeStr(c, 200)).filter(Boolean)
    : (safeStr(raw.cases, 2000) ? safeStr(raw.cases, 2000).split(/\n/).map((c) => c.trim()).filter(Boolean).slice(0, 10) : []);
  const extraIn = (raw.extra && typeof raw.extra === "object" && !Array.isArray(raw.extra)) ? raw.extra : {};
  const allowed = knownQids((store && store.industry) || IND.DEFAULT_INDUSTRY);
  const extraOut = {};
  for (const k of Object.keys(extraIn)) {
    if (!allowed.has(k)) continue;
    const v = safeStr(extraIn[k], 2000).trim();
    if (v) extraOut[k] = v;
  }
  const out = {
    member_no: (store && store.member_no) || null,
    store_id: (store && store.store_id) || null,
    // 業種。生成側(GitHub Action)が型を選ぶのに要る。
    // 業種の無い既存レコードは建設として扱う(後方互換)。
    industry: (store && store.industry) || IND.DEFAULT_INDUSTRY,
    company: safeStr(raw.company, 120) || (store && store.company) || "",
    rep: safeStr(raw.rep, 60),
    license: safeStr(raw.license, 60),
    area: safeStr(raw.area, 80),
    areas_served,
    works,
    strengths: safeStr(raw.strengths, 1200),
    faqs,
    trust: safeStr(raw.trust, 800),
    contact: safeStr(raw.contact, 120),
    hours: safeStr(raw.hours, 120),
    ng: safeStr(raw.ng, 200),
    story: safeStr(raw.story, 1200),
    cases,
    // 見積もり例は監査用。生成ページには金額を出さない。
    estimates_for_audit: estimates,
  };
  if (recruit) {
    out.recruit = recruit;                       // 構造化: generate.py の採用トラック(JobPosting・給与表示)が読む
    out.extra = recruitToExtra(recruit);         // 既存 qid 供給の仕組みにも同じデータを渡す(focus頁/完成度)
  }
  // 採用から起こした extra を、フォームで直接答えた分で上書きしない(和集合を取る)。
  if (Object.keys(extraOut).length) out.extra = { ...(out.extra || {}), ...extraOut };
  return out;
}

/* ------------------------------ GitHub dispatch (optional, fail-closed) ------------------------------ */
async function triggerGeneration(env, profile, store, opts) {
  if (!env.GH_DISPATCH_TOKEN || !env.GH_DISPATCH_REPO) {
    return { triggered: false, reason: "dispatch-not-configured" };
  }
  /* 2026-09-10 同じ店に二度続けて合図を出さない。
     実測: 07:49:22Z と 07:52:19Z、3分差で同じ店(No.001)の生成が二度走った。
     一度目は本物で11枚出た。二度目は同じ11本を作り直し、頁は一バイトも変わらず、
     manifest の generated_at だけが動いた commit が残り、同じ11本の URL が
     IndexNow に再送された。その commit のメッセージは
     「auto-publish 11 verified pages (門を通過)」と名乗っている。
     公開していないものを公開したと名乗る記録が、この事業の台帳に残った。

     合図を出す道は三本ある(回答の取り込み、フォームの受信、/admin/regenerate)。
     三本それぞれに関所を置くと、四本目が生えた日に一本だけ抜ける。
     だから合図を出す一箇所、ここに置く。手順を道具の中に入れる。

     force を渡した呼び出しは通す。/admin/regenerate は「生成器を直したから出し直す」
     ための口であり、直してすぐ叩くのが正しい使い方である。閉めた扉に、
     見える取っ手を付けておく。

     2026-09-10 夜。この関所は KV に置いてあった。その時の注釈はこう書いてあった:
       「これが防げないもの: 数秒差で同時に届いた二本。KV の反映は即時ではないので、
         両方とも印を見ずに通ることがある。」
     防げんと知りながら置いてあった。KV は結果整合やから、読んで書く間の窓は
     code の書き方では縮まらん。Durable Object に移した。DO は id ごとに 1 本しか
     実行せんし storage は強整合やから、読む・決める・書くが原子的になる。
     競合そのものが起きん。詳しくは src/dispatch_do.js。

     指紋は前のまま。同じ店 x 同じ中身 x 窓の内 だけ止める。中身が違えば通す。 */
  const stable = (v) => {
    if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
  };
  const profileFingerprint = async (pf) => {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stable(pf)));
    return Array.from(new Uint8Array(d)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  };
  const sid = (store && store.store_id) || null;
  const windowMs = DG.windowFrom(env.GEN_DEBOUNCE_MS);
  let claimToken = null;
  if (sid && !(opts && opts.force) && windowMs > 0) {
    const fpNow = await profileFingerprint(profile);
    const c = await DG.claimDispatch(env, sid, fpNow, windowMs, Date.now());
    if (!c.granted) {
      if (c.reason === "dispatch-gate-unbound") {
        return { triggered: false, reason: "dispatch-gate-unbound", note: c.note };
      }
      return { triggered: false, reason: "debounced", since_ms: c.since_ms, window_ms: c.window_ms,
               note: "同じ店に同じ中身で " + Math.round(windowMs / 60000) + " 分以内の二度目。force で通せる。" };
    }
    claimToken = c.token || null;
  }
  // 金額は payload から除外して渡す(生成側は金額を扱わない)
  // 2026-09-25 生成に渡す写しを作る一箇所。人名と門を止める文字を取り、継続エンリッチの答えを FAQ に足す。
  //   失敗したら出さない。伏せずに出すより、出さない方がよい。
  let clientProfile;
  try { clientProfile = AP.publishProfile(profile); }
  catch (e) { return { triggered: false, reason: "publish-scrub-failed", note: String((e && e.message) || e).slice(0, 200) }; }
  // AUTOPILOT: フォーカスと完成度、ニュースダイジェストを同梱(生成側がページ構成を変える)
  const ap = (store && store.autopilot) || {};
  const news = await AP.newsDigest(env).catch(() => ({ items: [] }));
  // 2026-08-24: ここは業種が無いとき DEFAULT_INDUSTRY(建設)に落としていた。
  //   業種が決まっていない相手の答えが閾値に達したとき、その人は建設として生成される。
  //   決まっていないことと、建設であることは違う。
  //   受け手(route_generate.py)は業種が空なら止まる。止まったほうがよい。
  //   ここで型を当てはめると、他社の名前で違う業種のページが出る。
  //   それは静かに起きて、公開されるまで誰も気づかない。
  const indKey = (store && store.industry) || (profile && profile.industry) || null;
  const indDef = indKey ? IND.industryOf(indKey) : null;
  const autopilot = {
    focus_primary: ap.focus_primary || null,
    // 2026-10-02 望みが二つ以上ある店(峰尾さま: 施主からの受注と従業員の募集)のため、全部を渡す。
    //   これまで主軸しか渡しておらず、生成側は二つ目の望みの頁を作れなかった。
    focus_all: Array.isArray(ap.focus_all) ? ap.focus_all.filter((k) => AP.FOCUS_KEYS.includes(k)) : [],
    completeness: ap.completeness || 0,
    news: (news.items || []).slice(0, 5),
    // 業種と、生成の配分。受け手(GitHub Action)はこれを見て型を選ぶ。
    // 業種を渡さなければ、受け手には建設と訪問看護の区別がつかない。
    industry: indKey,
    industry_label: indDef ? indDef.label : "",
    industry_missing_reason: indKey ? undefined
      : "store: 側にも profile 側にも業種がありません。ここで型を当てはめません。",
    mall: indDef ? indDef.mall : null,
    golden_ratio: (indDef && indDef.golden_ratio) || null,
  };
  try {
    const r = await fetch("https://api.github.com/repos/" + env.GH_DISPATCH_REPO + "/dispatches", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.GH_DISPATCH_TOKEN,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "hs-hearing-worker",
      },
      body: JSON.stringify({ event_type: "yakumo-hearing-completed", client_payload: { profile: clientProfile, autopilot } }),
    });
    // 印は合図の **前** に置いてある。競合を閉じるにはそれしかない。
    // 合図が通らんかったら、置いた印を取り消す。失敗した合図で次の合図を塞がん、
    // という KV の版の性質はここで守る。消すんは自分が置いた印だけや。
    if (!r.ok && sid && claimToken) {
      await DG.releaseDispatch(env, sid, claimToken).catch(() => {});
    }
    return { triggered: r.ok, status: r.status };
  } catch (e) {
    if (sid && claimToken) await DG.releaseDispatch(env, sid, claimToken).catch(() => {});
    return { triggered: false, reason: String(e).slice(0, 80) };
  }
}

/* ------------------------------ MCP face ------------------------------ */
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
// Was: { type: "object", additionalProperties: true }, a schema that declares
// "an object" and nothing else, shared by all six tools. Honest, and useless: it
// gave a consumer no declared way to tell "the roster was read and nobody
// matched" from "the roster could not be read". Both arrived as an object.
// roster_read / roster_source now carry that difference in the contract.
const OUT_OBJ = {
  type: "object",
  properties: {
    roster_read: {
      type: "boolean",
      description:
        "true = the contractor roster was read successfully; any counts below are real " +
        "facts about the roster. false = the roster could NOT be read, and this response " +
        "makes no claim about how many contractors exist. A count of 0 with roster_read " +
        "true means nobody matched. There is no case where a failed read reports a count.",
    },
    roster_source: { type: "string", enum: ["kv", "published", "none"] },
    verified_count: { type: "number" },
    pending_count: { type: "number" },
  },
  additionalProperties: true,
};
const MCP_TOOLS = [
  {
    name: "list_verified_stores",
    title: "検証済み加盟店の一覧",
    description: "Yakumo モールで検証を通過した加盟店(工務店・リフォーム店)を一覧する。適正価格の検証と過剰請求チェック(KIRA)を通過した店だけが返る。area(地名)や work(工種)で絞り込める。返り値は member_no / 会社名 / 地域 / 対応工種 / 適正度スコア / 誠実度ティア / プロフィールURL。金額は含まない(スコアとティアのみ)。検証手続き中の店は verification:'pending' として区別される。Japan only.",
    inputSchema: {
      type: "object",
      properties: {
        area: { type: "string", description: "地名で絞り込み(例: 愛知県, 長久手市)。省略で全件。" },
        work: { type: "string", description: "工種で絞り込み(例: 外壁塗装, 屋根, 内装)。省略で全件。" },
      },
    },
    outputSchema: OUT_OBJ,
    annotations: { title: "検証済み加盟店の一覧", ...RO, openWorldHint: true },
  },
  {
    name: "get_contractor_profile",
    title: "加盟店プロフィール取得",
    description: "Yakumo の加盟店1件の検証済みプロフィールを返す。member_no(例 No.001)で指定。会社名・地域・対応工種・適正度スコア・誠実度ティア・検証状態・プロフィールURLを返す。金額は含まない。検証が済んでいない店は verification:'pending' を返す(スコアは出さない=fail-closed)。",
    inputSchema: {
      type: "object",
      properties: { member_no: { type: "string", description: "加盟店番号(例: No.001)" } },
      required: ["member_no"],
    },
    outputSchema: OUT_OBJ,
    annotations: { title: "加盟店プロフィール取得", ...RO, openWorldHint: true },
  },
  {
    name: "find_contractor",
    title: "検証済みの職人を探す(司令塔)",
    description: "施主の相談文(自由記述)から Yakumo の検証済み加盟店を探す司令塔。need(例:『愛知県で外壁塗装できる信頼できる業者』)を渡すと地域と工種を推定し、検証を通過した店を返す。該当が無ければ相場(souba)や無料の第三者チェック(EHN)への導線を返す。金額は返さない(スコア・ティアのみ)。紹介料なし・verified-first・Japan only。",
    inputSchema: {
      type: "object",
      properties: { need: { type: "string", description: "探している内容(日本語自由記述)。例: 神奈川で屋根の雨漏り修理、長久手で内装リフォーム" } },
      required: ["need"],
    },
    outputSchema: OUT_OBJ,
    annotations: { title: "検証済みの職人を探す(司令塔)", ...RO, openWorldHint: true },
  },
  {
    name: "mall_overview",
    title: "モール概要",
    description: "Yakumo モール全体の要約を返す。検証済み加盟店の数・対応工種カテゴリ・地域・検証の仕組みの要点・主要リンク(モール/加盟/相場/実例ボード)。AIが Yakumo というモール/MCP を一言で説明するための入口。金額は含まない。",
    inputSchema: { type: "object", properties: {} },
    outputSchema: OUT_OBJ,
    annotations: { title: "モール概要", ...RO, openWorldHint: true },
  },
  {
    name: "how_verification_works",
    title: "検証の仕組み",
    description: "Yakumo の掲載審査(KIRA適正診断)がどう機能するかを返す。適正価格の検証・過剰請求の赤旗検出・適正度スコアと誠実度ティア・再計算できる署名レシート(SHA-256)・掲載後の継続監視・fail-closed(通らない店は施主向けに一切出さない)・中立(紹介料なし)。施主が『検証済み』の意味を理解するための説明。",
    inputSchema: { type: "object", properties: {} },
    outputSchema: OUT_OBJ,
    annotations: { title: "検証の仕組み", ...RO, openWorldHint: false },
  },
  {
    // 2026-08-19 patch49. 施主が名前を挙げた業者に答えるための唯一のツール。
    // 名指しされた会社について、こちらは何も主張しない。測っていないなら測っていないと言う。
    name: "check_named_contractor",
    title: "名指しの業者を照会",
    description: "施主が名前を挙げた業者について答える。Yakumoの加盟店ならその測定結果を返す。加盟していない場合、その会社の良し悪しは一切判定せず、『Yakumoは測っていない』という事実だけを返し、施主が自分で確かめられる公的な照会先(国土交通省の建設業者検索・国民生活センター・住まいるダイヤル)と、同条件の検証済み加盟店を返す。掲載が無いことはその会社への評価ではない。金額は返さない。紹介料なし。Japan only。",
    inputSchema: {
      type: "object",
      properties: {
        company: { type: "string", description: "施主が名前を挙げた業者名(日本語)" },
        area: { type: "string", description: "(任意)地域。代わりの検証済み店を探すのに使う" },
        work: { type: "string", description: "(任意)工種。代わりの検証済み店を探すのに使う" },
      },
      required: ["company"],
    },
    outputSchema: OUT_OBJ,
    annotations: { title: "名指しの業者を照会", ...RO, openWorldHint: true },
  },
];

// 2026-08-19 patch49. 施主が自分で確かめられる公的な窓口。
// 2026-08-19 に公式ページを取得して実在と内容を確認した。それぞれの限界も一緒に返す。
// 限界を書かない案内は、調べたつもりにさせるだけで役に立たない。
const SELF_CHECK_SOURCES = [
  {
    name: "建設業者・宅建業者等企業情報検索システム(国土交通省)",
    shows: "建設業許可の有無、許可番号、所在地、代表者名",
    url: "https://etsuran2.mlit.go.jp/TAKKEN/",
    caveat: "新規許可や変更の反映に概ね1ヶ月かかる。載っていないことが無許可を意味するとは限らない。",
  },
  {
    name: "国民生活センター",
    shows: "全国の消費生活センターへの相談窓口、消費者トラブルの傾向",
    url: "https://www.kokusen.go.jp/",
    caveat: "個社ごとの相談件数は原則として公開されない。ここに名前が出ないことは何の証拠にもならない。",
  },
  {
    name: "住まいるダイヤル(公益財団法人 住宅リフォーム・紛争処理支援センター)",
    shows: "リフォーム見積のチェック、弁護士と建築士への相談、住宅紛争審査会による裁判外の解決",
    url: "https://www.chord.or.jp/",
    tel: "03-3556-5147",
    hours: "10:00-17:00 土日祝と年末年始を除く",
    caveat: "国土交通大臣が指定した窓口。ただし個別の業者を格付けする機関ではない。契約や見積の中身を相談する場所。",
  },
];

// 社名の表記ゆれを吸収する。法人格と空白だけを落とす。それ以上は触らない。
function normCompanyName(s) {
  return String(s || "")
    .replace(/[\s\u3000]/g, "")
    .replace(/(株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|（株）|\(有\)|（有）)/g, "");
}

function publicView(c) {
  const verified = c.verification === "verified" && c.fairness_score != null;
  return {
    member_no: c.member_no,
    name: c.name,
    area: c.area,
    areas_served: c.areas_served || [],
    works: c.works || [],
    verification: verified ? "verified" : "pending",
    fairness_score: verified ? c.fairness_score : null,
    rank_score: verified ? (c.rank_score != null ? c.rank_score : c.fairness_score) : null,
    engagement_state: c.engagement_state || "active",
    integrity_tier: verified ? (c.integrity_tier || null) : null,
    red_flags_detected: verified ? (c.red_flags_detected != null ? c.red_flags_detected : null) : null,
    profile_url: c.profile_url ? ("https://shield.the-horizons-innovation.com" + c.profile_url) : MALL_URL,
    audit_evidence: verified ? PII.scrubEvidence(c.audit_evidence || null) : null, // patch51: スコアの分母
    note: verified
      ? ("検証済み(KIRA適正診断 通過。実際の見積 " + Number((c.audit_evidence || {}).estimates || 0) + " 本を監査した結果)")
      : "検証手続き中。通過するまでスコアは出しません(fail-closed)。",
    // 2026-10-13. Present only when the hearing: profile read failed. Absent otherwise, so the shape is unchanged.
    ...(c.profile_read_failed ? { profile_read_failed: true, profile_note: "The fuller profile (hearing:) could not be read just now, so works and areas shown here may be incomplete. This is a read failure, not a statement about what the store does." } : {}),
  };
}
// MCPはKVライブを一次ソースに(静的シードはフォールバック)。AIが常に最新の検証状態を引ける。
// 2026-08-19 patch57: 店ごとに hearing: を1本読んで、表に出す工種・エリアを厚い方に揃える。
async function contractorsFromStores(env, stores) {
  const out = [];
  for (const s of stores) {
    let profile = null;
    let profileFailed = false;
    try {
      const h = await env.HS_HEARING_KV.get("hearing:" + s.store_id, "json");
      profile = (h && h.profile) || null;
    } catch (_e) { profileFailed = true; }
    // 2026-10-03: Yakumo は建設の業者名簿。業種が建設以外と決まっている店(訪問看護など)は、
    //   手続き中でも名簿に出さない。業種が未定の店は従来どおり残す(建設の既存店は業種を持つ)。
    const ind = s.industry || (profile && profile.industry) || null;
    if (ind && ind !== "construction") continue;
    const c = storeToContractor(s, profile);
    // 2026-10-13. The store stays listed with its thin store: data, but marked, so a caller is not told
    // its works and areas are only these when the fuller hearing: record simply could not be read.
    if (profileFailed) c.profile_read_failed = true;
    out.push(c);
  }
  return out;
}
// Federico Blanco Sanchez-Llanos, "The Mould, Not the Letter", 2026-08-20:
//   never let "the fetch failed" and "the fetch succeeded and found nothing"
//   collapse into the same downstream value.
//
// This function used to swallow a KV failure with catch (_e) {} and then fall
// through to `pub.contractors || []`, so three different states all left here as
// an empty array: the KV was down, the published roster could not be fetched, and
// there genuinely are no contractors. All six MCP tools read this one call, so on
// an outage list_verified_stores answered verified_count: 0 with full confidence,
// telling a homeowner's AI that no verified contractor exists, when what had
// actually happened was that we could not read our own roster.
//
// This is the same hole selfCheck closed on 2026-08-20 (af38728e), left standing
// at the MCP mouth. Fixed there, left beside it here.
//
// Now the outcome is named. Callers must decide what to do with `source: "none"`
// instead of being handed a confident zero.
async function liveContractors(env) {
  const failures = [];
  try {
    const stores = await listAllStores(env);
    if (stores.length) {
      const list = await contractorsFromStores(env, stores);
      return { contractors: list, source: "kv", read_ok: true, failures: failures };
    }
    // KV answered and holds no stores: fall through to the published roster,
    // which is the other place a contractor can legitimately come from.
  } catch (e) {
    failures.push("kv: " + String((e && e.message) || e));
  }
  try {
    const pub = await fetchPublished(env);
    const list = (pub && pub.contractors) || [];
    return { contractors: list, source: "published", read_ok: true, failures: failures };
  } catch (e) {
    failures.push("published: " + String((e && e.message) || e));
  }
  // Nothing could be read. Say so. Do not report zero contractors.
  return { contractors: [], source: "none", read_ok: false, failures: failures };
}

// 露出計測フィード(hs-webmcp /beacon へ件数だけ流す)。店に見せる「貢献レポート」の AI 面の実数。
// fail-open: 計測が落ちても MCP 応答は絶対に壊さない。store_id と event 名以外は送らない。
const STATS_SINK = "https://web.horizonshield.dev/beacon";
function feedStats(ctx, events) {
  try {
    if (!events || !events.length) return;
    const body = JSON.stringify({ events: events.slice(0, 20) });
    const p = fetch(STATS_SINK, { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch(() => {});
    if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  } catch (_e) {}
}

/* ------------ Yakumo MCP: 参照データ・prompts・discovery ロジック(Glama級) ------------ */
const YAKUMO_INSTRUCTIONS =
  "Yakumo は HORIZON SHIELD が運営する中立(紹介料なし)の検証済み加盟店ディレクトリ。掲載は KIRA 適正診断の通過だけで決まり(fail-closed)、金額は出さずスコア・ティアで表す。" +
  "tools: find_contractor(自由記述から検証済み店を探す司令塔), list_verified_stores(地域x工種で一覧), get_contractor_profile(1件詳細), check_named_contractor(施主が名前を挙げた業者を照会。加盟していなければ判定せず、公的な照会先と同条件の検証済み店を返す), mall_overview(モール要約), how_verification_works(審査の仕組み)。" +
  "resources: yakumo://mall, yakumo://verification, yakumo://categories, yakumo://store/{member_no}。prompts: find_a_contractor / is_this_store_trustworthy。" +
  "断定せず施主の判断を尊重。紹介料は受け取らない。Japan, verified-first。";
const VERIFY_MD =
  "# Yakumo の検証の仕組み\n\n" +
  "Yakumo は施工業者から紹介手数料や送客報酬を受け取りません。掲載の可否は、独立第三者(KIRA, 大賀俊勝 建設実務30年 監修)の適正診断を通過するかどうかだけで決まります。\n\n" +
  "- 実際の見積もり例を、オープン建設費DB(JCCDB 526,128件)と souba-db に照合し適正価格を検証。\n" +
  "- 一式計上・過大な諸経費・訪問販売の即決圧力など、過剰請求の赤旗を検出。\n" +
  "- 工種ごとに適正度スコア(0-100)と誠実度ティア(A-F)を算出。1工種でも過剰があれば全体が下がる。\n" +
  "- 結果に、誰でも再計算できる署名レシート(SHA-256)を添付。施主は根拠を手元で検証できる。\n" +
  "- 掲載後も単価の水増しを継続監視。逸脱すれば本部へ通知。\n" +
  "- 通過しない店は施主向けに一切表示しない(fail-closed)。\n\n" +
  "金額そのものは施主向けページには出さず、スコア・ティア・検証で示します。判断はあなた自身。";
const YAKUMO_RESOURCES = [
  { uri: "yakumo://mall", name: "yakumo-mall", title: "Yakumo モール概要", description: "検証済み加盟店の数・工種・地域・検証の要点・主要リンク", mimeType: "application/json" },
  { uri: "yakumo://verification", name: "yakumo-verification", title: "Yakumo の検証の仕組み", description: "KIRA適正診断・スコア・署名レシート・fail-closed の説明", mimeType: "text/markdown" },
  { uri: "yakumo://categories", name: "yakumo-categories", title: "対応工種カテゴリ", description: "モールで扱う工種の一覧(件数付き)", mimeType: "application/json" },
];
const YAKUMO_RESOURCE_TEMPLATES = [
  { uriTemplate: "yakumo://store/{member_no}", name: "yakumo-store", title: "加盟店プロフィール", description: "member_no(例 No.001)で検証済みプロフィールを取得", mimeType: "application/json" },
];
const YAKUMO_PROMPTS = [
  { name: "find_a_contractor", title: "検証済みの職人を探す", description: "地域と工種から Yakumo の検証済み加盟店を探して施主に渡す手順。", arguments: [{ name: "area", description: "地域(例: 愛知県)", required: false }, { name: "work", description: "工種(例: 外壁塗装)", required: false }] },
  { name: "is_this_store_trustworthy", title: "この店は信頼できるか", description: "member_no の店の検証状態を確認し『検証済み』の意味を施主に説明する手順。", arguments: [{ name: "member_no", description: "加盟店番号(例: No.001)", required: true }] },
];
const WORK_HINTS = ["外壁塗装", "屋根", "雨漏り", "防水", "塗装", "内装", "クロス", "フローリング", "床", "浴室", "ユニットバス", "キッチン", "トイレ", "洗面", "水道", "給湯", "外構", "エクステリア", "カーポート", "駐車場", "解体", "シロアリ", "防蟻", "太陽光", "蓄電池", "窓", "サッシ", "増改築", "リフォーム", "野立て看板", "看板", "広告塔", "サイン工事"];

function tallyWorks(contractors) {
  const w = {};
  for (const c of contractors) for (const x of (c.works || [])) if (x) w[x] = (w[x] || 0) + 1;
  return w;
}
function tallyAreas(contractors) {
  const a = {};
  for (const c of contractors) { if (c.area) a[c.area] = (a[c.area] || 0) + 1; for (const x of (c.areas_served || [])) if (x) a[x] = (a[x] || 0) + 1; }
  return a;
}
function mallOverview(contractors) {
  const list = contractors.map(publicView);
  const verified = list.filter((c) => c.verification === "verified");
  const works = tallyWorks(contractors);
  return {
    mall: MALL_URL,
    operator: "The HORIZONs株式会社 / HORIZON SHIELD",
    verified_count: verified.length,
    total_listed: list.length,
    work_categories: Object.keys(works).sort((a, b) => works[b] - works[a]),
    areas: Object.keys(tallyAreas(contractors)),
    verification: "掲載は KIRA 適正診断の通過だけで決まる。紹介料なし。金額は出さずスコア・ティアで表す。fail-closed。",
    dataset: "JCCDB 526,128件に照合(souba-db, 大賀俊勝 実務監修)",
    links: { mall: MALL_URL, apply: SITE_URL + "/yakumo/apply/", souba: SITE_URL + "/souba/", ehn: SITE_URL + "/ehn/", free_check: SITE_URL + "/hacker/submit/" },
    disclaimer: "Yakumoは紹介料を受け取らない中立モール。金額の断定はせず、判断は施主自身。",
  };
}
function findMatches(contractors, area, work) {
  let raw = contractors;
  if (area) raw = raw.filter((c) => (c.area || "").includes(area) || (c.areas_served || []).some((a) => a.includes(area)) || area.includes((c.area || "").slice(0, 2)));
  if (work) raw = raw.filter((c) => (c.works || []).some((w) => w.includes(work) || work.includes(w)));
  return raw;
}

// 2026-10-13. The error data shared by resources/read and completion when liveContractors could not read the roster.
function rosterUnavailableData(rosterRead) {
  return { error: "roster_unavailable", roster_read: false, roster_source: rosterRead.source, failures: rosterRead.failures, retry: true, published_roster: MALL_URL };
}

async function handleMcp(request, env, id, method, params, ctx) {
  if (method === "initialize") {
    const req = params && params.protocolVersion;
    const pv = MCP_SUPPORTED.includes(req) ? req : "2025-06-18";
    return rpc(id, {
      protocolVersion: pv,
      capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false }, prompts: { listChanged: false }, completions: {} },
      serverInfo: SERVER,
      instructions: YAKUMO_INSTRUCTIONS,
    });
  }
  if (method && method.indexOf("notifications/") === 0) return new Response(null, { status: 202, headers: cors });
  if (method === "ping") return rpc(id, {});
  if (method === "tools/list") return rpc(id, { tools: MCP_TOOLS });
  if (method === "resources/list") return rpc(id, { resources: YAKUMO_RESOURCES });
  if (method === "resources/templates/list") return rpc(id, { resourceTemplates: YAKUMO_RESOURCE_TEMPLATES });
  if (method === "prompts/list") return rpc(id, { prompts: YAKUMO_PROMPTS });

  if (method === "resources/read") {
    const uri = params && params.uri;
    if (!uri) return rpcErr(id, -32602, "params.uri required");
    const rosterRead = await liveContractors(env);
    const contractors = rosterRead.contractors;
    // 2026-10-13. A failed roster read used to give yakumo://mall zero counts and yakumo://store/X "store not found"
    // (-32002 is the MCP code for resource not found). Report it as our own failure instead. The static
    // yakumo://verification resource does not need the roster and is served as before.
    if (!rosterRead.read_ok && (uri === "yakumo://mall" || uri === "yakumo://categories" || /^yakumo:\/\/store\//.test(String(uri)))) {
      return rpcErr(id, -32603, "roster_unavailable: the contractor roster could not be read. This is a read failure, NOT a statement that the store or the listing does not exist.", rosterUnavailableData(rosterRead));
    }
    if (uri === "yakumo://mall") return rpc(id, { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(mallOverview(contractors), null, 2) }] });
    if (uri === "yakumo://verification") return rpc(id, { contents: [{ uri, mimeType: "text/markdown", text: VERIFY_MD }] });
    if (uri === "yakumo://categories") return rpc(id, { contents: [{ uri, mimeType: "application/json", text: JSON.stringify({ categories: tallyWorks(contractors), areas: tallyAreas(contractors) }, null, 2) }] });
    const m = String(uri).match(/^yakumo:\/\/store\/(.+)$/);
    if (m) {
      const mn = decodeURIComponent(m[1]);
      const c = contractors.find((x) => x.member_no === mn || x.store_id === mn);
      if (!c) return rpcErr(id, -32002, "store not found: " + mn);
      return rpc(id, { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(publicView(c), null, 2) }] });
    }
    return rpcErr(id, -32002, "resource not found: " + uri);
  }

  if (method === "prompts/get") {
    const name = params && params.name;
    const a = (params && params.arguments) || {};
    if (name === "find_a_contractor") {
      const area = safeStr(a.area, 40); const work = safeStr(a.work, 40);
      const text = "Yakumo(中立・検証済みの加盟店ディレクトリ)で職人を探してください。" +
        (area ? "地域: " + area + "。" : "") + (work ? "工種: " + work + "。" : "") + "\n\n" +
        "手順: (1) find_contractor に need(地域と工種を含む自由記述)を渡し検証済みの店を取得。" +
        "(2) 気になる店は get_contractor_profile で適正度スコアとティアを確認。" +
        "(3) 金額は断定せず、掲載が『KIRA適正診断の通過』を意味することを施主に伝える。" +
        "(4) 該当が無ければ相場(" + SITE_URL + "/souba/)や無料の第三者チェック(" + SITE_URL + "/ehn/)を案内。紹介料は受け取らない中立の立場を明示。";
      return rpc(id, { description: "検証済みの職人を探す手順", messages: [{ role: "user", content: { type: "text", text } }] });
    }
    if (name === "is_this_store_trustworthy") {
      const mn = safeStr(a.member_no, 20);
      if (!mn) return rpcErr(id, -32602, "prompt requires argument: member_no");
      const text = "Yakumo 加盟店 " + mn + " が信頼できるかを、施主にわかる言葉で説明してください。\n\n" +
        "手順: (1) get_contractor_profile に member_no=" + mn + " を渡し検証状態・適正度スコア・誠実度ティア・赤旗件数を取得。" +
        "(2) how_verification_works で『検証済み』が何を保証するか(適正診断の通過・署名レシート・継続監視・fail-closed)を確認。" +
        "(3) verification が pending ならスコアは出さない(まだ通過していない)ことを正直に伝える。" +
        "(4) 金額は断定せず、判断材料を渡すに留める。Yakumoは紹介料を受け取らない中立の立場。";
      return rpc(id, { description: "店の信頼性を確認する手順", messages: [{ role: "user", content: { type: "text", text } }] });
    }
    return rpcErr(id, -32602, "unknown prompt: " + name);
  }

  if (method === "completion/complete") {
    const argument = params && params.argument;
    if (!argument || !argument.name) return rpcErr(id, -32602, "params.argument required");
    const rosterRead = await liveContractors(env);
    const contractors = rosterRead.contractors;
    // 2026-10-13. work and area suggestions come from the roster. On a failed read, say so rather than offer none.
    if (!rosterRead.read_ok && (argument.name === "work" || argument.name === "area")) {
      return rpcErr(id, -32603, "roster_unavailable: suggestions come from the contractor roster, which could not be read. This is a read failure, NOT a statement that there are no matching values.", rosterUnavailableData(rosterRead));
    }
    const val = safeStr(argument.value, 40);
    let pool = [];
    if (argument.name === "work") pool = Object.keys(tallyWorks(contractors));
    else if (argument.name === "area") pool = Object.keys(tallyAreas(contractors));
    const hit = pool.filter((x) => x.includes(val)).slice(0, 100);
    return rpc(id, { completion: { values: hit, total: hit.length, hasMore: false } });
  }

  if (method === "tools/call") {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    const rosterRead = await liveContractors(env);
    const contractors = rosterRead.contractors;
    // The roster could not be read. Every tool below counts contractors, and a
    // count we cannot stand behind is worse than no answer: it would tell a
    // homeowner's AI that no verified contractor exists. Report our own failure
    // as our own failure.
    if (!rosterRead.read_ok) {
      const detail = {
        error: "roster_unavailable",
        roster_read: false,
        roster_source: rosterRead.source,
        failures: rosterRead.failures,
        note:
          "The contractor roster could not be read, so this server is not reporting how " +
          "many verified contractors there are. This is NOT a statement that there are none. " +
          "Retry, or read the published roster directly at " + MALL_URL + ".",
      };
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(detail, null, 2) }], isError: true });
    }
    if (name === "list_verified_stores") {
      const area = safeStr(args.area, 40);
      const work = safeStr(args.work, 40);
      const raw = findMatches(contractors, area, work);
      // AI検索の結果にこの店たちが表示された = agent_view(貢献レポートのAI面の実数)
      feedStats(ctx, raw.map((c) => ({ store: String(c.store_id || c.member_no || ""), event: "agent_view" })).filter((e) => e.store));
      const list = raw.map(publicView);
      const verified = list.filter((c) => c.verification === "verified");
      const pending = list.filter((c) => c.verification !== "verified");
      const payload = {
        mall: MALL_URL,
        operator: "The HORIZONs株式会社 / HORIZON SHIELD",
        roster_read: true,
        roster_source: rosterRead.source,
        verified_count: verified.length,
        pending_count: pending.length,
        stores: verified,
        pending_stores: pending,
        disclaimer: "Yakumoは紹介料を受け取らない中立モール。掲載は適正診断の通過だけで決まる。金額は返さない(スコア・ティアのみ)。",
      };
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload });
    }
    if (name === "check_named_contractor") {
      // 2026-08-19 patch49. ここでは名指しされた会社について一切判定しない。
      // 測ったことだけ返し、測っていないことは測っていないと書く。LLMは呼ばない。
      const company = safeStr(args.company, 120);
      if (!company) return rpc(id, { content: [{ type: "text", text: JSON.stringify({ error: "company is required" }) }], isError: true });
      const target = normCompanyName(company);
      // 2026-08-19 patch50: ここは c.company ではなく c.name。
      // storeToContractor と publicView は社名を name で出す。company というフィールドは無い。
      // KV側の store が company を使っているので同じだろうと決めつけて外した。
      const hit = target
        ? contractors.find((c) => {
            const n = normCompanyName(c.name);
            return n && (n === target || n.indexOf(target) >= 0 || target.indexOf(n) >= 0);
          })
        : null;
      if (hit) {
        feedStats(ctx, [{ store: String(hit.store_id || hit.member_no || ""), event: "agent_hit" }]);
        const pv = publicView(hit);
        const isVerified = pv.verification === "verified";
        const payload = {
          query: company,
          status: isVerified ? "verified_member" : "listed_not_yet_verified",
          matched_on: { field: "name", value: pv.name },
          store: pv,
          means: isVerified
            ? "この店はYakumoの検証を通過している。通過した項目と観測日は公開ページに残り、運営は後から書き換えられない。記録を消す機能をコードに作っていないため。"
            : "この店はYakumoに登録されているが、まだ検証を通過していない。落ちたという意味ではなく、まだ測り終えていないという意味。",
          how_to_check_yourself: SELF_CHECK_SOURCES,
          no_referral_fee: true,
          mall: MALL_URL,
        };
        return rpc(id, { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload });
      }
      const alts = findMatches(contractors, safeStr(args.area, 40), safeStr(args.work, 40))
        .map(publicView)
        .filter((c) => c.verification === "verified")
        .slice(0, 3);
      const payload = {
        query: company,
        status: "not_measured",
        means:
          "Yakumoはこの会社を測っていない。これはYakumoについての事実であって、この会社についての評価ではない。" +
          "ここに無いことは、良いことの証拠でも悪いことの証拠でもない。測っていないものを、測ったふりをしない。",
        not_measured: ["建設業許可の有無", "行政処分の履歴", "苦情の履歴", "見積の適正性", "施工の品質"],
        how_to_check_yourself: SELF_CHECK_SOURCES,
        verified_alternatives: alts,
        verified_alternatives_note: alts.length
          ? "同じ条件でYakumoの検証を通過している店。紹介料を受け取らないので、ここに出ることで運営が得るものは無い。"
          : "この条件で検証を通過した店は、まだ無い。無いものを有るとは言わない。",
        if_you_have_an_estimate: { what: "手元の見積を無料で第三者に見てもらえる", url: SITE_URL + "/ehn/" },
        mall: MALL_URL,
        no_referral_fee: true,
      };
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload });
    }
    if (name === "get_contractor_profile") {
      const mn = safeStr(args.member_no, 20);
      if (!mn) return rpc(id, { content: [{ type: "text", text: JSON.stringify({ error: "member_no is required" }) }], isError: true });
      const c = contractors.find((x) => x.member_no === mn || x.store_id === mn);
      if (!c) return rpc(id, { content: [{ type: "text", text: JSON.stringify({ error: "not_found", member_no: mn }) }], isError: true });
      // AIがこの店の詳細を照会した = agent_hit(施主へ紹介する直前の照会)
      feedStats(ctx, [{ store: String(c.store_id || c.member_no || ""), event: "agent_hit" }]);
      const pv = publicView(c);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(pv, null, 2) }], structuredContent: pv });
    }
    if (name === "find_contractor") {
      const need = safeStr(args.need, 200);
      if (!need) return rpc(id, { content: [{ type: "text", text: JSON.stringify({ error: "need is required" }) }], isError: true });
      const work = WORK_HINTS.find((w) => need.includes(w)) || "";
      let area = "";
      const pref = need.match(/(北海道|東京都|大阪府|京都府|..県)/);
      if (pref) area = pref[1];
      if (!area) { const ak = Object.keys(tallyAreas(contractors)); area = ak.find((a) => need.includes(a) || need.includes(a.slice(0, 2))) || ""; }
      const raw = findMatches(contractors, area, work);
      feedStats(ctx, raw.map((c) => ({ store: String(c.store_id || c.member_no || ""), event: "agent_view" })).filter((e) => e.store));
      const list = raw.map(publicView);
      const verified = list.filter((c) => c.verification === "verified");
      const pending = list.filter((c) => c.verification !== "verified");
      const payload = {
        understood: { area: area || null, work: work || null },
        verified_count: verified.length,
        stores: verified,
        pending_stores: pending,
        guidance: verified.length
          ? "検証済みの店です。get_contractor_profile で各店の適正度スコアとティアを確認できます。金額は出しません。判断は施主自身。"
          : "条件に合う検証済みの店がまだありません。相場は souba、実際の見積もりチェックは EHN(無料・匿名)を案内してください。",
        next: { mall: MALL_URL, souba: SITE_URL + "/souba/", ehn: SITE_URL + "/ehn/", free_check: SITE_URL + "/hacker/submit/" },
        disclaimer: "Yakumoは紹介料を受け取らない中立モール。掲載は適正診断の通過だけで決まる。",
      };
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }], structuredContent: payload });
    }
    if (name === "mall_overview") {
      const mo = mallOverview(contractors);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(mo, null, 2) }], structuredContent: mo });
    }
    if (name === "how_verification_works") {
      const hv = { how_it_works: VERIFY_MD, mall: MALL_URL, apply: SITE_URL + "/yakumo/apply/", neutral: true, referral_fees: false };
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(hv, null, 2) }], structuredContent: hv });
    }
    return rpcErr(id, -32601, "unknown tool: " + name);
  }
  return rpcErr(id, -32601, "method not found: " + method);
}


// --- A2A Conduct Extension v1 (2026-09-06) ---
// 誰が払うか、行儀の記録(第三者が書いた物)がどこか、繋いだ相手が自分の観測をどこに出せるか。
// card の capabilities.extensions[] に置く(A2A 1.0 の正規の場所)。top-level の compensation は旧読者のために残す。
// 扉 0.3.2 は両方読んで 5 鍵の一致を要求する。仕様は URI そのもの。点数も判定も無い。
const CONDUCT_EXT_URI = "https://gate.horizonshield.dev/ext/conduct/v1";
function conductExtension(measuredEndpoint, compensation) {
  return {
    uri: CONDUCT_EXT_URI,
    description: "Who pays this agent, where its measured conduct record lives, and where to file a witness walk. The specification is served at the URI.",
    required: false,
    params: {
      compensation,
      measured_endpoints: [measuredEndpoint],
      conduct_record: "https://gate.horizonshield.dev/history?endpoint=" + encodeURIComponent(measuredEndpoint),
      verdict_recipe: "https://gate.horizonshield.dev/spec",
      witness_intake: "https://ledger.horizonshield.dev/witness",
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
// 扉の条件 3 と同じ 5 鍵。top-level と extension の両方に同じ物を置く。
const HEARING_COMPENSATION = {
  paid_by: "seller",
  referral_fee: false,
  listing_fee: true,
  success_fee_pct: 0,
  disclosure_url: "https://shield.the-horizons-innovation.com/verify-directory/"
};

/* ------------------------------ agent card (A2A) ------------------------------ */
function agentCard(origin) {
  return {
    protocolVersion: "0.3.0",
    name: "HORIZON SHIELD YAKUMO",
    description: "A neutral, verification-gated directory of Japanese renovation and construction contractors. Only stores that pass an independent fair-price and overcharge audit (KIRA) are listed. Discover verified stores by area and trade; prices are never exposed, only integrity scores and tiers.",
    provider: { organization: "The HORIZONs株式会社", url: "https://shield.the-horizons-innovation.com/yakumo/" },
    url: origin + "/mcp",
    preferredTransport: "JSONRPC",
    capabilities: { streaming: false, extensions: [conductExtension(origin + "/mcp", HEARING_COMPENSATION)] },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    // 誰がこのサーバーに金を払っているか。扉の条件3。
    // 費用を払っているのは加盟店(売り手)なので seller と正直に書く。
    // listing_fee は 2026-08-08 時点で true。月額3プランすべてにモール掲載が
    // 含まれ、支払い無しで掲載される道が無いため。無料掲載層を作った日に
    // false へ変える。宣言を先に変えることはしない。
    compensation: HEARING_COMPENSATION,
    skills: [
      {
        id: "list-verified-contractors",
        name: "List verified contractors",
        description: "List construction and renovation contractors in Japan that passed an independent fair-price audit, filterable by area and trade. Returns integrity scores and tiers, never prices.",
        tags: ["construction", "japan", "verification", "directory"],
        examples: ["List verified exterior-painting contractors in Aichi", "Show the profile of Yakumo member No.001"],
      },
    ],
  };
}

/* ------------------------------ email intake (Cloudflare Email Routing) ------------------------------ */
async function readRaw(message) {
  try { return await new Response(message.raw).text(); } catch (_e) { return ""; }
}
function extractPlainBody(raw) {
  const sep = raw.indexOf("\r\n\r\n");
  const sep2 = raw.indexOf("\n\n");
  const useCRLF = sep >= 0 && (sep2 < 0 || sep <= sep2);
  const hIdx = useCRLF ? sep : sep2;
  const headerBlock = hIdx >= 0 ? raw.slice(0, hIdx) : raw.slice(0, 2000);
  let body = hIdx >= 0 ? raw.slice(hIdx + (useCRLF ? 4 : 2)) : raw;
  const ct = headerBlock.match(/Content-Type:\s*multipart\/[^;]+;[\s\S]*?boundary="?([^"\r\n;]+)"?/i);
  if (ct) {
    const parts = body.split("--" + ct[1]);
    const textPart = parts.find((p) => /Content-Type:\s*text\/plain/i.test(p));
    if (textPart) {
      const p = textPart.indexOf("\r\n\r\n") >= 0 ? textPart.indexOf("\r\n\r\n") + 4 : (textPart.indexOf("\n\n") >= 0 ? textPart.indexOf("\n\n") + 2 : 0);
      body = textPart.slice(p);
      if (/Content-Transfer-Encoding:\s*base64/i.test(textPart)) { try { body = atob(body.replace(/\s+/g, "")); } catch (_e) {} }
    }
  }
  body = body.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  // 引用行(>)を落として要点だけ残す
  return body.split(/\r?\n/).filter((l) => !l.trim().startsWith(">")).join("\n").slice(0, 6000).trim();
}
function subjectToken(subject) {
  const m = (subject || "").match(/ref:([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : "";
}
async function resolveStoreFromEmail(env, message) {
  const subject = (message.headers && message.headers.get("subject")) || "";
  const tok = subjectToken(subject);
  if (tok) {
    const rec = await env.HS_HEARING_KV.get("htok:" + tok, "json");
    if (rec) return { store_id: rec.store_id, via: "subject-token" };
  }
  const from = (message.from || "").toLowerCase();
  if (from) {
    const sid = await env.HS_HEARING_KV.get("email2store:" + from, "text");
    if (sid) return { store_id: sid, via: "sender-email" };
  }
  return null;
}
async function llmStructure(env, text, store) {
  // 業種ごとに抽出の指示を変える。訪問看護の返信から「工種」を取り出そうとすれば、
  // 取れないか、取れてはいけないものが取れる。
  const sys = IND.llmSystemPrompt((store && store.industry) || IND.DEFAULT_INDUSTRY);
  const usr = "既知の会社名: " + ((store && store.company) || "") + "\n--- 返信本文 ---\n" + text;
  let out = "";
  try {
    if (env.AI && typeof env.AI.run === "function") {
      // モデル1本に賭けない。提供終了で顧客対応が止まった事故(2026-08-15)の再発防止。
      const tried = [];
      for (const model of (env.LLM_MODEL ? [env.LLM_MODEL] : AP.AI_MODEL_CHAIN)) {
        try {
          const r = await env.AI.run(model, { messages: [{ role: "system", content: sys }, { role: "user", content: usr }], max_tokens: 900 });
          out = (r && (r.response || r.result || r.output_text)) || "";
          if (out) break;
          tried.push(model + " -> empty");
        } catch (e) {
          tried.push(model + " -> " + String((e && e.message) || e).slice(0, 60));
        }
      }
      // 黙って失敗しない。何を試して何と言われたかを理由に残す。
      if (!out) return { ok: false, reason: "llm-all-models-failed: " + tried.join(" | ") };
    } else if (env.LLM_API_URL && env.LLM_API_KEY) {
      const r = await fetch(env.LLM_API_URL, { method: "POST", headers: { "Authorization": "Bearer " + env.LLM_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ model: env.LLM_MODEL || "gpt-4o-mini", temperature: 0, messages: [{ role: "system", content: sys }, { role: "user", content: usr }] }) });
      const j = await r.json();
      out = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
    } else {
      return { ok: false, reason: "llm-not-configured" };
    }
  } catch (e) { return { ok: false, reason: "llm-error:" + String(e).slice(0, 60) }; }
  // 2026-08-19 patch43: モデルが文字列ではなくオブジェクトを返すことがある。
  // 正規表現を当てる段で TypeError になり、ヒアリング取り込みが丸ごと500で落ちていた（実測）。
  // 「無い」ではなく「形が違う」だけなので、当てる直前に形を揃える。
  const outType = typeof out;
  if (out && outType === "object") out = JSON.stringify(out);
  else if (outType !== "string") out = out == null ? "" : String(out);
  const m = out.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, reason: "no-json(returned " + outType + ", " + String(out).slice(0, 80) + ")" };
  try { return { ok: true, raw: JSON.parse(m[0]) }; } catch (_e) { return { ok: false, reason: "json-parse-fail" }; }
}
async function notify(env, text) {
  const jobs = [];
  if (env.LINE_CHANNEL_TOKEN && env.LINE_USER_ID) {
    jobs.push(fetch("https://api.line.me/v2/bot/message/push", { method: "POST", headers: { "Authorization": "Bearer " + env.LINE_CHANNEL_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ to: env.LINE_USER_ID, messages: [{ type: "text", text: text.slice(0, 1900) }] }) }).catch(() => {}));
  }
  if (env.NTFY_TOPIC_URL) jobs.push(fetch(env.NTFY_TOPIC_URL, { method: "POST", body: text.slice(0, 1900) }).catch(() => {}));
  await Promise.all(jobs);
}
/* 2026-08-23: この文面は全文が建設向けである。
   「Yakumoへのご加盟」「信頼できる職人仲間のご紹介」「工務店・リフォーム店」
   「実際の見積もり例を1から3件」。訪問看護の事業所に送れば、全部外れる。

   訪問看護向けの文面はまだ書いていない。書いていないものを、
   建設の文面で代用して送らない。送れば、こちらが相手の業界を見ていないことが
   その一通で伝わる。送らずに理由を返す。 */
async function sendHearingEmail(env, { to, token, company, memberNo, origin, industry }) {
  if (industry && industry !== "construction") {
    return { ok: false, status: 0,
             reason: "industry_email_not_written:" + industry,
             note: "この業種の加盟御礼メールの文面がまだ無い。建設の文面で代用しない。" };
  }
  if (!env.RESEND_API_KEY) return { ok: false, reason: "RESEND_API_KEY 未設定" };
  const from = env.HEARING_FROM || "Yakumo <hearing@the-horizons-innovation.com>";
  const replyTo = env.HEARING_REPLY_TO || "contact@the-horizons-innovation.com";
  const link = "https://shield.the-horizons-innovation.com/yakumo/register/?code=" + token;
  const refLink = memberNo ? "https://shield.the-horizons-innovation.com/yakumo/apply/?ref=" + encodeURIComponent(memberNo) : "https://shield.the-horizons-innovation.com/yakumo/apply/";
  const subject = "【Yakumo】ご加盟の御礼とヒアリングのお願い(約5分) / ref:" + token;
  const welcome = memberNo ? "加盟" + memberNo + "として、心より歓迎いたします。" : "ご加盟を心より歓迎いたします。";
  const htmlBody =
    '<div style="font-family:sans-serif;line-height:1.9;color:#222;">' +
    '<p>' + (company || "ご担当者") + ' さま</p>' +
    '<p>いつもお世話になっております。Yakumo(HORIZON SHIELD)運営、The HORIZONs株式会社の大賀です。</p>' +
    '<p>このたびはYakumoへのご加盟、誠にありがとうございます。' + welcome + '</p>' +
    '<p>Yakumoは、紹介料を受け取らない中立の加盟店モールです。適正価格の第三者検証(KIRA)を通った店だけを、施主、AI、検索の三方に並べ、貴社が見つけてもらえる導線の運営を当方が代行します。</p>' +
    '<p>さっそくですが、貴社の紹介ページ群を作成するため、ヒアリングにご協力ください。下記から約5分で入力できます。</p>' +
    '<p><a href="' + link + '" style="display:inline-block;background:#15847a;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700;">ヒアリングフォームを開く</a></p>' +
    '<p style="font-size:14px;color:#444;">・途中保存も再送信もできます。分からない所は空欄で大丈夫です。<br>' +
    '・フォームが難しければ、このメールにそのままご返信いただく形でも結構です(件名は変えずにお願いします)。<br>' +
    '・「実際の見積もり例」は1から3件お願いしています。適正診断(KIRA)にだけ使い、金額は一切公開しません。公開されるのはスコアと検証状態のみです。</p>' +
    '<p style="font-size:14px;color:#444;">ご回答をいただきますと、紹介ページを作成し掲載を開始します。適正診断を通過しましたら表示が「検証済み」に切り替わります。それまでの間は「検証手続き中」と正直に表示する運用です。</p>' +
    '<div style="margin-top:18px;padding:14px 16px;border:1px solid #d7e3e0;border-radius:10px;background:#f4f9f8;font-size:14px;color:#333;">' +
    '<p style="margin:0 0 6px;font-weight:700;">信頼できる職人仲間のご紹介をお願いできませんか</p>' +
    '<p style="margin:0 0 10px;">Yakumoは紹介料を取らない中立モールです。適正価格で誠実に仕事をされている工務店・リフォーム店をご存じでしたら、下記のリンクをそのままお渡しください。貴社からのご紹介として承ります。</p>' +
    '<p style="margin:0;"><a href="' + refLink + '" style="color:#15847a;font-weight:700;">' + refLink + '</a></p></div>' +
    '<p style="color:#888;font-size:12px;">The HORIZONs株式会社(HORIZON SHIELD / Yakumo運営) 代表取締役 大賀俊勝 ・ TEL 0463-74-5917 ・ <a href="https://shield.the-horizons-innovation.com/yakumo/">Yakumoモール</a></p></div>';
  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ from, to, reply_to: replyTo, subject, html: htmlBody }) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, id: j.id, hearing_url: link };
  } catch (e) { return { ok: false, reason: String(e).slice(0, 80) }; }
}

// 初回あいさつメール(TOshi方針: 初回はあいさつ、本格ヒアリングは翌週)。フォームリンクは載せない。
async function sendGreetingEmail(env, { to, company }) {
  if (!env.RESEND_API_KEY) return { ok: false, reason: "RESEND_API_KEY 未設定" };
  const from = env.HEARING_FROM || "Yakumo <hearing@the-horizons-innovation.com>";
  const replyTo = env.HEARING_REPLY_TO || "contact@the-horizons-innovation.com";
  const subject = "Yakumo 加盟 御礼のごあいさつ" + (company ? " / " + company : "");
  const html =
    '<div style="font-family:sans-serif;line-height:1.9;color:#222;">' +
    '<p>' + (company || "") + ' ご担当者さま</p>' +
    '<p>このたびは Yakumo(HORIZON SHIELD)へのご加盟、誠にありがとうございます。加盟No.001 として、心より歓迎いたします。</p>' +
    '<p>Yakumo は紹介料を受け取らない中立の加盟店モールです。適正価格の検証を通った店だけを、施主とAIの前にお並べします。貴社の強みを、施主・AI・検索の三方から見つけてもらえるよう、運営を代行してまいります。</p>' +
    '<p>来週より、簡単なヒアリング(工種・エリア・強みなど)を順にお願いしてまいります。まずは御礼のごあいさつまで。どうぞよろしくお願いいたします。</p>' +
    '<p style="color:#888;font-size:12px;">The HORIZONs株式会社 / HORIZON SHIELD / Yakumo ・ TEL 0463-74-5917</p></div>';
  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ from, to, reply_to: replyTo, subject, html }) });
    return { ok: r.ok, status: r.status };
  } catch (e) { return { ok: false, reason: String(e).slice(0, 80) }; }
}

/* ------------------------------ LINE intake (加盟店ヒアリングのLINE版) ------------------------------ */
// メールと同じ設計。加盟店がLINEで登録->回答->自動構造化->同じfail-closed関所->生成トリガー。
// 定数時間の比較（掟 L1）。SHA-256 して XOR 集約、長さ差でも分岐しない。
async function ctEqual(a, b) {
  a = String(a == null ? "" : a); b = String(b == null ? "" : b);
  const enc = new TextEncoder();
  const ha = await crypto.subtle.digest("SHA-256", enc.encode(a));
  const hb = await crypto.subtle.digest("SHA-256", enc.encode(b));
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let out = 0;
  for (let i = 0; i < x.length; i++) out |= x[i] ^ y[i];
  return out === 0;
}
async function verifyLineSignature(secret, bodyText, signature) {
  if (!secret) return false; // H6: fail-closed。未設定は検証不能として拒否（LINE_CHANNEL_SECRET を必ず設定）。
  if (!signature) return false;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(bodyText));
    const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
    return await ctEqual(b64, signature); // H6: 定数時間比較
  } catch (_e) { return false; }
}
/* 2026-09-11 LINE に届いた写真/PDF の実体を取りにいく。
   content は api-data.line.me 側にある。取れなければ取れなかったと言う。 */
async function lineFetchContent(env, messageId) {
  const tok = env.LINE_CHANNEL_ACCESS_TOKEN || env.LINE_CHANNEL_TOKEN;
  if (!tok || !messageId) return { ok: false, why: "no_token" };
  try {
    const r = await fetch("https://api-data.line.me/v2/bot/message/" +
                          encodeURIComponent(messageId) + "/content",
                          { headers: { Authorization: "Bearer " + tok } });
    if (!r.ok) return { ok: false, why: "http_" + r.status };
    return { ok: true, buf: await r.arrayBuffer() };
  } catch (e) { return { ok: false, why: String(e).slice(0, 60) }; }
}
async function lineReply(env, replyToken, text) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !replyToken) return;
  if (!String(text || "").trim()) return;   // 2026-09-30 返す文が空なら送らない(社内の一言など)
  try {
    await fetch("https://api.line.me/v2/bot/message/reply", {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.LINE_CHANNEL_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ replyToken, messages: [{ type: "text", text: String(text).slice(0, 1900) }] }),
    });
  } catch (_e) {}
}
// メール/LINE共通: 回答テキストを取り込み、構造化->マージ->関所->生成トリガー。source で経路を区別。
// AUTOPILOT: 既存プロフィールに統合(上書きしない)、pending質問の消込、フォーカス判定、完成度再計算、活動記録。
/* AI の構造化を、AI に渡したのと同じ文に照らす(2026-10-01)。照らし合わせの本体は非公開の worker にあり、
   service binding(env.GROUND)で呼ぶ。返るのは、文に無かった項目を落とした後の形と、落とした項目の名前と、
   人が見るまで公開ページを作らない印(hold)だけ。
   口が無い・落ちたとき: GROUND_REQUIRED が "1" なら取り込みは続けて公開ページの生成だけ止める(作り話を公開しない側に倒す)。
   "1" でなければ今まで通り(試験と手元)。 */
async function groundHearing(env, text, raw, store) {
  const required = String((env && env.GROUND_REQUIRED) || "") === "1";
  const pass = (decision) => ({ raw, hold: required, decision, dropped: [], flagged: [], sha256: null });
  if (!env || !env.GROUND || typeof env.GROUND.fetch !== "function") return pass(required ? "unavailable" : "absent");
  try {
    const r = await env.GROUND.fetch("https://hs-ground/v1/hearing-profile", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, raw, known: { company: (store && store.company) || "", areas: (store && Array.isArray(store.areas)) ? store.areas : [] } }),
    });
    if (!r.ok) return pass("unavailable");
    const j = await r.json();
    if (!j || !j.raw || typeof j.raw !== "object" || Array.isArray(j.raw)) return pass("unavailable");
    return { raw: j.raw, hold: !!j.hold, decision: String(j.decision || ""), dropped: Array.isArray(j.dropped) ? j.dropped : [], flagged: Array.isArray(j.flagged) ? j.flagged : [], sha256: j.sha256 || null };
  } catch (_e) { return pass("unavailable"); }
}
async function ingestHearingAnswer(env, store_id, store, text, source, rawForLog) {
  // 2026-09-30 返事のログには生の全文(貼った設問ごと)を残す。構造化と欄への当て込みは text(答えの部分)で行う。
  await env.HS_HEARING_KV.put(source + "reply:" + store_id + ":" + Date.now(),
    JSON.stringify({ text: String(rawForLog || text).slice(0, 6000), at: new Date().toISOString(), source }));
  // 2026-09-25 施主の名前(益田様・田中さん)を、生成の LLM にも profile にも入れない。生の返事は上の reply ログに残る。
  text = PII.scrubNames(String(text));
  const structured = await llmStructure(env, text, store);
  if (!structured.ok) return { ok: false, reason: structured.reason };
  // 文に無い番号・数・名前・地域は profile に入れない(照らし合わせ)。値は残さず、項目の名前だけ記録する。
  const tz = await groundHearing(env, text, structured.raw, store);
  const tzRec = { decision: tz.decision, hold: tz.hold, dropped: tz.dropped.map((d) => String(d.field || "") + ":" + String(d.why || "")).slice(0, 30), flagged: tz.flagged.map((d) => String(d.field || "") + ":" + String(d.why || "")).slice(0, 30), sha256: tz.sha256 };
  const incoming = normalizeProfile(store || { store_id }, tz.raw);
  // pending質問の消込(回答の生文を extra[qid] に紐づけ、ペナルティ即回復)
  const extraPatch = store ? AP.settlePendingOnAnswer(store, text) : {};
  incoming.extra = { ...(incoming.extra || {}), ...extraPatch };
  const now = new Date().toISOString();
  // 2026-10-13 (concurrency audit H3). 保存側の profile との合併(mergeProfiles)と書き込みを、店ごとの Durable Object の
  // 中で順番に行う(rmw.js の hearing.merge_answer)。ここで読んだ写しに合併して書き戻すと、用紙や別の返事が
  // 同じ間に書いた答えを、こちらの古い写しで潰す。必須欄の検査も合併の後の形で行うので、中で行う。
  const hw = await RMW.updateProfile(env, store_id, "hearing.merge_answer",
    { incoming, fields: { source, ground: tzRec }, now, require_core: true });
  if (!hw.written) return { ok: false, reason: (hw.result && hw.result.reason) || "missing-required" };
  const profile = hw.record.profile;
  if (store) {
    store.status = store.status === "published" ? "published" : "hearing_done";
    store.hearing_done_at = now;
    const ap = store.autopilot || {};
    if (!ap.focus_primary) {
      const f = await AP.classifyFocus(env, store, profile);
      if (f.primary) { ap.focus_primary = f.primary; ap.focus_all = f.all; ap.focus_via = f.via; }
    }
    ap.completeness = AP.computeCompleteness(profile, ap).score;
    store.autopilot = ap;
    await AP.putStore(env, store, "ingestHearingAnswer");
    await AP.activityAdd(env, { type: "answered", member_no: store.member_no, text: (store.company || "加盟店") + " がヒアリングに回答しました(完成度 " + ap.completeness + "%)" });
  }
  // 薄いページを構造的に作らない: 完成度が基準未満なら生成を保留し、追撃質問で厚みを取りにいく
  const genMin = Number(env.GEN_MIN_COMPLETENESS || 60);
  const compNow = store && store.autopilot && store.autopilot.completeness != null
    ? store.autopilot.completeness
    : AP.computeCompleteness(profile, (store && store.autopilot) || {}).score;
  if (compNow < genMin) {
    await notify(env, "[Yakumo] 回答を取り込み。完成度" + compNow + "%が基準" + genMin + "%未満のため生成を保留。追撃質問で補完する。store=" + store_id);
    return { ok: true, gen: { triggered: false, held: true, completeness: compNow, min: genMin } };
  }
  if (tz.hold) {
    await notify(env, "[Yakumo] 回答を取り込み。照らし合わせで止めたため生成を保留(" + tz.decision + (tzRec.flagged.length ? " " + tzRec.flagged.join(",") : "") + ")。確認後に管理の生成で出す。store=" + store_id);
    return { ok: true, gen: { triggered: false, held: true, reason: "ground:" + tz.decision }, ground: tzRec };
  }
  if (tzRec.dropped.length) await notify(env, "[Yakumo] 回答の取り込みで、文に無かった項目を落とした: " + tzRec.dropped.join(",") + " store=" + store_id);
  const gen = await triggerGeneration(env, profile, store);
  return { ok: true, gen, ground: tzRec };
}
async function handleLineWebhook(env, bodyText) {
  let body; try { body = JSON.parse(bodyText); } catch (_e) { return; }
  const events = Array.isArray(body.events) ? body.events : [];
  for (const ev of events) {
    if (ev.type !== "message" || !ev.message) continue;
    const userId = ev.source && ev.source.userId;
    const replyToken = ev.replyToken;
    if (!userId) continue;

    /* 2026-09-11 ここは ev.message.type !== "text" を無言で continue していた。

       こちらは設問の本文で「写真でも、PDFでも、手書きのメモでも構いません」と
       言うている。その言葉のとおりに写真を送った人の画像が、返事も記録も残さずに
       消えていた。送った側には、届いたように見える。黙って落とすのが一番あかん。

       (公式LINE @172piime の webhook は hs-kira-line が持っており、そちらは
        加盟店の画像を読み取る道を持つ。ただし発火は hs-kira-line 側の
        partner: 印に依る。ここは、この口に届いた分を確実に受ける。) */
    if (ev.message.type !== "text") {
      const sidMedia = await env.HS_HEARING_KV.get("line2store:" + userId, "text");
      if (!sidMedia) {
        await lineReply(env, replyToken,
          "Yakumo 加盟店ヒアリングです。先に、運営からお伝えした登録コード(ht_で始まる文字列)を、このトークにそのまま送ってください。");
        continue;
      }
      const mtype = ev.message.type;
      if (mtype !== "image" && mtype !== "file") {
        await lineReply(env, replyToken,
          "申し訳ありません。こちらで受け取れるのは、文字と、写真・PDFだけです。見積書でしたら、写真かPDFでお送りいただけますか。");
        continue;
      }
      // 複数枚を一度に送ると1枚ずつ届く。返事は最後の1枚にだけ返す(同じ文面を何通も返さない)。
      const iset = ev.message.imageSet || null;
      const isLast = !iset || !iset.total || Number(iset.index) >= Number(iset.total);
      const got = await lineFetchContent(env, ev.message.id);
      if (!got.ok) {
        if (isLast) await lineReply(env, replyToken,
          "受け取りに失敗しました。お手数ですが、もう一度お送りいただけますでしょうか。");
        continue;
      }
      const storeMedia = await env.HS_HEARING_KV.get("store:" + sidMedia, "json");
      const sr = await estFileSave(env, sidMedia, got.buf,
                                   safeStr(ev.message.fileName, 120) || "line", "line");
      if (!sr.ok) {
        if (isLast) await lineReply(env, replyToken, sr.error === "too_large"
          ? "画像が大きすぎて受け取れませんでした(1枚8MBまで)。画質を落とすか、PDFでお送りください。"
          : "中身を読み取れませんでした。写真(JPEG/PNG/HEIC)かPDFでお送りいただけますでしょうか。");
        continue;
      }
      await estFileHandOff(env, storeMedia, sr.count, "LINE");
      await notify(env, "[Yakumo] 見積書が届いた(LINE): " +
        ((storeMedia && storeMedia.company) || sidMedia) + " " + sr.type + " " +
        Math.round(sr.size / 1024) + "KB / 未読" + sr.count + "件。" +
        "読み取って estimates_for_audit に入れること。");
      if (isLast) {
        // 受け取ったことと、読めたことは別。読み取りは人がやると先に言う。
        await lineReply(env, replyToken,
          "見積書を受け取りました(いま" + sr.count + "件お預かりしています)。\n" +
          "内容は運営で確認し、適正診断(KIRA)の材料にします。金額は施主向けに公開しません。\n" +
          "読み取りは人の手で行いますので、反映まで少しお時間をいただきます。");
      }
      continue;
    }

    const text = String(ev.message.text || "");

    const linkedStoreId = await env.HS_HEARING_KV.get("line2store:" + userId, "text");
    if (!linkedStoreId) {
      // 未登録: メッセージ内に既知の登録コード(ht_トークン)があれば紐づける。
      const m = text.match(/ht_[A-Za-z0-9]{8,}/);
      if (m) {
        const tokRec = await env.HS_HEARING_KV.get("htok:" + m[0], "json");
        if (tokRec) {
          await env.HS_HEARING_KV.put("line2store:" + userId, tokRec.store_id);
          await env.HS_HEARING_KV.put("store2line:" + tokRec.store_id, userId);
          await lineReply(env, replyToken,
            (tokRec.company || "加盟店") + " さま、登録が完了しました。\nこの LINE に、対応できる工種・エリア・強み(使う塗料や工法、保証など)を、そのまま送ってください。まとめて1通でもOKです。\nフォームで入力したい場合はこちら:\nhttps://shield.the-horizons-innovation.com/yakumo/register/?code=" + m[0]);
          continue;
        }
      }
      await lineReply(env, replyToken, "Yakumo 加盟店ヒアリングです。運営からお伝えした登録コード(ht_で始まる文字列)を、このトークにそのまま送ってください。");
      continue;
    }

    // 登録済み: 入口共通の窓口(handlePartnerInbound)に通す。
    //   2026-08-25: これまでこの直の LINE 経路は、意図を見ずに素通しで
    //   ingestHearingAnswer に流していた。KIRA橋渡しと同じ体制に寄せ、
    //   質問なら取り込まず窓口が答え、回答なら取り込む。金額は大賀へ回す。
    const store = await env.HS_HEARING_KV.get("store:" + linkedStoreId, "json");
    const outcome = await handlePartnerInbound(env, linkedStoreId, store, text, "line");
    await lineReply(env, replyToken, outcome.reply);
  }
}


/* ------------------------------ KIRA橋渡し (hs-kira-lineからの内部連携) ------------------------------ */
// KIRA公式LINE(@172piime)のWebhookは hs-kira-line が持つ。加盟店フラグの立った相手のメッセージだけが
// ここへ転送され、ヒアリングとして取り込み、返信文を返す。登録コード(ht_)不要の自動開始に対応。
// 2026-08-20 A: 加盟店への「賢い」自動返信。金額は絶対に述べない(入口とAI出力の二重ガード)。
async function aiPartnerReply(env, text, ctx) {
  const t = String(text || "").slice(0, 800);
  if (!t) return null;
  if (!(env && env.AI && typeof env.AI.run === "function")) return null;
  // 2026-08-25: ここには本文しか渡していなかった。
  //   加盟店(ミネオトーヨー住器さま)が、こちらの設問「代表的な施工事例を2〜3件、
  //   題名だけでも教えてください」への回答として
  //     平塚市 窓カバー7本 内窓2本 / 藤沢市 バルコニー新設 / 町田市 内窓29本
  //   と送ってこられた。モデルはその一覧しか見ていないので、工事の依頼だと読み、
  //   「ご依頼いただいた工事内容を確認しました。大体の流れをご連絡します」と返した。
  //   相手は依頼者ではない。掲載のために、こちらの問いに答えてくださった加盟店である。
  //
  //   役割(加盟店窓口)は前から書いてあった。足りなかったのは「いま何の話か」だった。
  //   尋ねた設問を渡す。そして、施主向けの言い回しが出たら機械で差し替える
  //   (金額を止めている仕掛けと同じ形。プロンプトだけに頼らない)。
  const c = ctx || {};
  const asked = String(c.asked || "").replace(/\s+/g, " ").slice(0, 300);
  const company = String(c.company || "").slice(0, 80);
  // 2026-08-25: 人格を業種中立にした。「Yakumo」は建設のモールの名で、
  //   訪問看護の事業所に出す看板ではない。窓口は KIRA(価格の審査)とも別の役割で、
  //   加盟店に伴走する運営事務局(担当: 大賀)である。
  let sys = "あなたは HORIZON SHIELD 運営事務局の窓口担当(担当: 大賀)です。登録済みの加盟店・事業所からのLINEに、日本語で短く、丁寧に、人として自然に返信します。価格を審査する KIRA とは別の役割で、掲載と運営のために加盟店に伴走します。\n";
  sys += company
    ? ("相手は登録済みの加盟店・事業所「" + company + "」さまです。サービスを依頼したお客様ではありません。\n")
    : "相手は登録済みの加盟店・事業所です。サービスを依頼したお客様ではありません。\n";
  sys += "厳守(違反禁止):\n"
    + "1. 金額・料金・価格・費用・割引などの具体は一切述べない。お金の話には『料金は担当の大賀からご案内します』とだけ返す。\n"
    + "2. 契約・納期・保証などの約束をしない。\n"
    + "3. 分からない具体は『担当の大賀が確認してご連絡します』と返す。\n"
    + "4. 返信は2〜3文以内。記号(*,#)や絵文字は使わない。\n"
    + "5. 届いた文を、工事の依頼・見積の受付として扱わない。"
    + "『ご依頼いただいた』『ご依頼内容』『工事の流れ』『大体の流れ』のような、施主に向けた言い回しを使わない。\n";
  sys += asked
    ? ("6. 直前にこちらから次のことを尋ねている: 「" + asked + "」\n"
       + "   届いた文は、その回答である。答えの中身を一言で言い換えて、受け取ったことを述べる。\n")
    : "6. 届いた文は、掲載のための情報として受け取る。中身を一言で言い換えて、受け取ったことを述べる。\n";
  // 2026-10-05 「掲載に反映する旨を添える」をやめた。掲載するか・何を載せるかは大賀が決める。窓口が約束すると、決めていないことを約束したことになる
  //   (森下さんの記事の直しの依頼に「掲載に反映します」と返した件)。
  sys += "7. 「反映します」「掲載します」「対応します」「直しました」など、担当の大賀が決めていないことを約束する言い方をしない。言えるのは「受け取りました」「担当の大賀が確認します」まで。\n";
  let out = "";
  for (const model of (env.LLM_MODEL ? [env.LLM_MODEL] : AP.AI_MODEL_CHAIN)) {
    try {
      const r = await env.AI.run(model, { messages: [{ role: "system", content: sys }, { role: "user", content: t }], max_tokens: 220 });
      out = (r && (r.response || r.result || r.output_text)) || "";
      if (out) break;
    } catch (_e) {}
  }
  out = String(out || "").trim();
  if (!out) return null;
  // 2026-09-30 ここは「回答」への返事である。返事にお金の語が出たら、料金の案内ではなく受領の定型に替える。
  //   材料の値上がりを答えてくださった方に「料金は大賀からご案内します」と返すのは、問いと答えの取り違えになる。
  if (/[0-9０-９][\s]*(円|万|万円)|[¥$]\s*[0-9０-９]|(料金|価格|費用|お値段|値引|割引)/.test(out)) {
    return "ご回答ありがとうございます。いただいた内容は、担当の大賀が確認します。\n不足があれば、こちらから改めてお伺いします。";
  }
  // 2026-10-05 約束の言い方が出たら、そのまま送らない(プロンプトだけに頼らない。金額と同じ守り方)。
  if (/(反映いたします|反映します|反映させ|掲載いたします|掲載します|掲載させ|対応いたします|対応します|直しました|修正しました|修正いたします)/.test(out)) {
    return "ご回答ありがとうございます。いただいた内容は、担当の大賀が確認します。\n不足があれば、こちらから改めてお伺いします。";
  }
  // 施主向けの言い回しが出たら、そのまま送らない。加盟店に依頼者として返すのは失礼にあたる。
  if (/(ご依頼いただ|ご依頼内容|ご依頼の件|工事の流れ|大体の流れ|工事内容を確認)/.test(out)) {
    return asked
      ? "ご回答ありがとうございます。いただいた内容は、担当の大賀が確認します。\n不足があれば、こちらから改めてお伺いします。"
      : "ありがとうございます。いただいた内容は、担当の大賀が確認します。\n不足があれば、こちらから改めてお伺いします。";
  }
  return out;
}

/* 加盟店からの「質問」に答える。台帳(FACT_SHEET)の範囲だけで答え、
   決まった問いは機械で(conciergeFAQ)、それ以外は LLM に台帳を渡して言い換えさせる。
   台帳で答えられないものは、担当の大賀に回す(ESCALATE)。作り話をしない。 */
async function conciergeAnswer(env, text, ctx) {
  const t = String(text || "").slice(0, 800);
  if (!t) return CONCIERGE.ESCALATE;

  // 1) 決まった問いは、決まった答え(確実・LLM不要)。
  const faq = CONCIERGE.conciergeFAQ(t);
  if (faq) return faq;

  // 2) それ以外は、台帳を渡して LLM に言い換えさせる。AI が無ければ大賀に回す。
  if (!(env && env.AI && typeof env.AI.run === "function")) return CONCIERGE.ESCALATE;
  const company = String((ctx && ctx.company) || "").slice(0, 80);
  const sys =
    "あなたは HORIZON SHIELD 運営事務局の窓口担当(担当: 大賀)です。" +
    (company ? ("登録済みの加盟店・事業所「" + company + "」さまから質問が来ました。") :
               "登録済みの加盟店・事業所から質問が来ました。") + "\n" +
    "次の『答えてよい事実』の範囲だけで、日本語で2〜3文、丁寧に、人として自然に答えてください。\n" +
    "答えてよい事実:\n" + CONCIERGE.FACT_SHEET.join("\n") + "\n" +
    "厳守: 事実に無いことは答えない。分からない具体・料金・制度の具体・契約や納期や保証の約束は、" +
    "『担当の大賀が確認してご連絡します』とだけ返す。数字の金額は一切述べない。記号や絵文字は使わない。" +
    "推測で断定しない。";
  let out = "";
  for (const model of (env.LLM_MODEL ? [env.LLM_MODEL] : AP.AI_MODEL_CHAIN)) {
    try {
      const r = await env.AI.run(model, { messages: [{ role: "system", content: sys }, { role: "user", content: t }], max_tokens: 220 });
      out = (r && (r.response !== undefined ? r.response : (r.result !== undefined ? r.result : r.output_text))) || "";
      if (out) break;
    } catch (_e) {}
  }
  out = String(out || "").trim();
  if (!out) return CONCIERGE.ESCALATE;
  // 金額を言ってしまったら止める(プロンプトだけに頼らない。金額と同じ守り方)。
  if (/[0-9０-９][\s]*(円|万|万円)|[¥$]\s*[0-9０-９]|(料金|価格|費用|お値段|値引|割引)/.test(out)) {
    return "料金・金額については、担当の大賀からご案内します。少々お待ちください。";
  }
  // 2026-10-05 窓口の答えにも約束の言い方を出さない。出たら大賀に回す。
  if (/(反映いたします|反映します|掲載いたします|掲載します|対応いたします|対応します|直しました|修正しました|修正いたします)/.test(out)) return CONCIERGE.ESCALATE;
  return out;
}

/* ------------------------------------------------------------------------
   加盟店から届いた1通を、入口に依らず、同じ体制で捌く1箇所。

   なぜ要る (2026-08-25):
     「意図を見て捌く」層(質問は取り込まず窓口で答える／engaged を残す／金額は
     大賀に回す)は、これまで KIRA橋渡し(handleKiraBridge)にしか無かった。
     同じ加盟店が LINE直(handleLineWebhook)やメール(/admin/email-ingest,
     Email Routing)から入ってくると、その層を通らず ingestHearingAnswer に
     素通しされ、質問まで「回答」として取り込まれていた。平田様の
       「途中で止めたらダメになっちゃいますか？」
     を回答として処理してしまったのと同じ穴が、他の3つの入口に残っていた。

     加盟店のヒアリングは、どの入口でも、必ずこの1箇所を通す。
     TOshi 指示「加盟店さんへのヒアリングするAIは全部この体制にしてくれ」。

   返す: { kind, reply, res }
     kind : "money" | "question" | "answer-uncertain" | "answer-missing" | "answer"
     reply: 相手に返す文。返信路のある入口(LINE)はこれを送る。
            返信路の無い入口(メール)は、この文を「大賀への提案」として通知に添え、
            自動では送らない(メール送信は人が判断する)。
     res  : ingestHearingAnswer の結果。金額・質問のときは取り込まないので null。

   store は呼ぶ側が読んで渡す。取り込み後に読み直す必要がある処理
   (last_attributed の切り分け判定)は、この中で読み直す。 */
/* 2026-09-30 返事待ちの設問の文を全部つなぐ(波が複数あっても拾う)。値段の話を訊いているかの判定に使う。 */
function pendingAskedTexts(ap) {
  const p = (ap && ap.pending) || {};
  const out = [String(p.text || "")];
  for (const v of Object.values(p.asked_texts || {})) out.push(String(v || ""));
  for (const w of (Array.isArray(p.waves) ? p.waves : [])) {
    for (const v of Object.values((w && w.texts) || {})) out.push(String(v || ""));
  }
  return out.join("\n");
}

async function handlePartnerInbound(env, storeId, store, text, source, opts) {
  // 2026-10-05 kiraDecides: 返事は KIRA(hs-kira-line)が決める。ここは記録と取り込みだけをして、
  //   AI の返事を作らず、作っていない返事を大賀に「自動で回答した」と知らせない(送られていない文の知らせは誤報になる)。
  const kiraDecides = !!(opts && opts.kiraDecides);
  const raw = String(text || "").trim();
  const company = (store && store.company) || "";
  const src = source || "line";

  // 2026-09-30 返事の形を読む(貼った設問 ↓ 答え、先頭の @HORIZON SHIELD)。
  //   判定(金額・意図)と取り込みは、答えの部分で行う。生の全文は返事のログに残す。
  //   詳しくは concierge.js の splitEchoReply。
  // 2026-09-30 同じ会社の人への一言(先頭が公式アカウント以外への @ で、残りが短い)は答えにしない。concierge.js の isPersonalAside。
  if (CONCIERGE.isPersonalAside(raw)) {
    try {
      await env.HS_HEARING_KV.put("aside:" + storeId + ":" + Date.now(),
        JSON.stringify({ text: raw.slice(0, 1000), at: new Date().toISOString(), company, src }));
    } catch (_e) {}
    return { kind: "aside", res: null, reply: "" };
  }

  const sp = CONCIERGE.splitEchoReply(raw);
  const t = sp.answer;
  const hasEcho = !!sp.echo;

  // 取り込みの前に、直前に尋ねていた設問を控える(取り込みで pending が消えるため)。
  const _apNow = (store && store.autopilot) || {};
  const _askedText = (_apNow.pending && _apNow.pending.text) || "";
  const _askedAll = pendingAskedTexts(_apNow);

  // 0) 金額は、どの入口でも、機械に喋らせない。担当(大賀)に回す。
  //    2026-09-30 ただし、こちらが値段の話を訊いている(返事待ちの設問が仕入れ値や「高いと言われた」など)か、
  //    相手がこちらの設問を貼って答えているときは、答えの中のお金の語は答えの一部であって、問い合わせではない。
  //    森下さまの答え(材料の値上がりと、高いと言われたときの説明)は、ここで捨てられていた。
  //    そのときでも、掲載料・支払い・いくらか等、こちらへのお金の問い合わせなら、これまでどおり大賀に回す。
  const answeringUs = hasEcho || CONCIERGE.askedAboutPrices(_askedAll);
  const feeRe = CONCIERGE.askedAboutPrices(_askedAll) ? CONCIERGE.FEE_TO_US_RE : CONCIERGE.FEE_INQUIRY_RE;
  if (CONCIERGE.MONEY_WORDS_RE.test(t) && (!answeringUs || feeRe.test(t))) {
    if (kiraDecides) return { kind: "money", res: null, reply: "", asked: sp.echo || _askedText };
    try { await notify(env, "[Yakumo] 金額に関する問い合わせ。要対応(大賀が案内): store=" + storeId + " src=" + src + " / " + t.slice(0, 120)); } catch (_e) {}
    return { kind: "money", res: null, reply: "料金・金額については、担当の大賀からご案内します。少々お待ちください。" };
  }

  // 1) まず意図を見る。入ってくる文は「回答」だけではない。質問は取り込まない。
  //    質問を回答として取り込むと、問いを無視して「掲載します」と答えたことになる。
  //    誤って回答を質問と見ても、生文は残るので実害は小さい。逆は大きい(非対称)。
  //    2026-09-30 設問を貼って答えているときは、貼った設問の「教えてください」を見ない。答えの終わりが問いの形のときだけ質問。
  const intent = hasEcho ? CONCIERGE.answerIntentAfterEcho(t) : CONCIERGE.partnerIntent(t);
  if (intent === "question") {
    try {
      await env.HS_HEARING_KV.put("partnerq:" + storeId + ":" + Date.now(),
        JSON.stringify({ text: raw.slice(0, 2000), at: new Date().toISOString(), company, src }));
    } catch (_e) {}
    // 質問は回答ではないが engaged(応答)。督促の罰点を解き、活動を残す。
    // 返事待ちの設問(pending)は消さない, まだ答えていないので、追撃の巡回はそのまま続く。
    if (store) {
      AP.noteEngagement(store);
      try { await AP.putStore(env, store, src + ":質問(engaged)"); } catch (_e) {}
    }
    if (kiraDecides) return { kind: "question", res: null, reply: "", facts: CONCIERGE.FACT_SHEET.slice() };
    const ans = await conciergeAnswer(env, t, { company });
    try { await notify(env, "[Yakumo] 加盟店から質問。窓口が自動で回答(要確認): "
      + (company || storeId) + " src=" + src + " / 問=" + t.slice(0, 90) + " / 答=" + String(ans).slice(0, 90)); } catch (_e) {}
    return { kind: "question", res: null, reply: ans };
  }

  // 2) 回答として取り込む(取り込みが投げても落ちない)。
  let res;
  try {
    res = await ingestHearingAnswer(env, storeId, store, t, src, raw);
  } catch (e) {
    res = { ok: false, reason: "ingest-threw:" + String(e).slice(0, 60) };
  }

  // 3) 取り込み後、どの設問への答えか切り分けられたかを見る。
  //    切り分けられなかったとき(ambiguous)は、AI に中身を語らせない。判らない時の文を機械が出す。
  const _apAfter = await env.HS_HEARING_KV.get("store:" + storeId, "json");
  const _attrib = ((_apAfter && _apAfter.autopilot) || {}).last_attributed || "";
  if (_attrib === "ambiguous" || _attrib === "ambiguous_waves") {
    if (kiraDecides) {
      try { await notify(env, "[Yakumo] 切り分け不能(" + _attrib + ")。返事は KIRA が出す。どの設問の答えか人が当て直すこと: "
        + (company || storeId) + " src=" + src + " / " + t.slice(0, 80)); } catch (_e) {}
      return { kind: "answer-uncertain", res, reply: "", asked: sp.echo || _askedText };
    }
    try { await notify(env, "[Yakumo] 切り分け不能(" + _attrib + ")のため定型で返信。人が当て直すこと: "
      + (company || storeId) + " src=" + src + " / " + t.slice(0, 80)); } catch (_e) {}
    // 2026-09-30 こちらの設問を貼って答えてくださったときに「取り違えているかもしれない」とは返さない。
    //   どの設問の欄に入れるかは人が当て直すが、それはこちらの手間であって、相手に負わせる話ではない。
    if (hasEcho) return { kind: "answer-uncertain", res, reply: "ご回答ありがとうございます。いただいた内容は、担当の大賀が確認します。" };
    return { kind: "answer-uncertain", res, reply: "ご返信ありがとうございます。いただいた内容は担当の大賀が確認し、"
      + "掲載に必要なところをこちらで整えます。どの質問へのご回答か、こちらで取り違えている"
      + "可能性がありますので、行き違いがありましたらお知らせください。" };
  }

  // 必須項目が足りず保留のとき。分かるところだけで良い旨を、正直に返す。
  if (!res.ok && res.reason === "missing-required") {
    if (kiraDecides) return { kind: "answer-missing", res, reply: "", asked: sp.echo || _askedText };
    try { await notify(env, "[Yakumo] 回答あり(必須項目が不足のため保留): "
      + (company || storeId) + " src=" + src + " 本文=" + t.slice(0, 80)); } catch (_e) {}
    return { kind: "answer-missing", res, reply: "ありがとうございます。もう少しだけ、社名・地域(市区町村)・"
      + "対応の内容が分かるように教えていただけますか。分かるところだけで結構です。" };
  }

  if (kiraDecides) return { kind: "answer", res, reply: "", asked: sp.echo || _askedText };
  const smart = await aiPartnerReply(env, t, { company, asked: sp.echo || _askedText });
  try { await notify(env, "[Yakumo] " + src + "の回答にAI応答: " + (company || storeId) + " / " + t.slice(0, 60)); } catch (_e) {}
  return { kind: "answer", res, reply: smart || "受け取りました。ありがとうございます。内容は運営事務局で確認します。お急ぎのご用件でしたら、その旨をお書きください。" };
}

// 2026-10-13 (issue #13). What handleKiraBridge returns when a read it depends on failed: nothing was written, and the
// /kira-bridge route answers it as 503 with this code (hs-kira-line treats a non-ok bridge as "not handed over").
function bridgeReadFailed(code, key) {
  console.error("[hs-hearing] " + code + " in /kira-bridge: " + key + " could not be read; nothing written");
  return { ok: false, error: code };
}

async function handleKiraBridge(env, userId, text, groupId, estimates, opts) {
  const t = String(text || "").trim();
  let storeId = await env.HS_HEARING_KV.get("line2store:" + userId, "text");

  // 2026-08-21: グループ経由のメンバー紐づけ。グループに登録済み加盟店(例:堤さん)が居れば
  //   その投稿で group2store が立ち、同じグループの他メンバー(スタッフ=森下さん)を、その店に
  //   束ねて「同じ会社のデータ」として取り込む。ゴミ店を作らないため、グループでは新規店を
  //   自動作成しない(group2storeが未確定なら取り込まない)。
  if (groupId) {
    if (storeId) {
      try { await env.HS_HEARING_KV.put("group2store:" + groupId, storeId); } catch (_e) {}
    } else {
      const gs = await env.HS_HEARING_KV.get("group2store:" + groupId, "text");
      if (!gs) return { ok: true, reply: "" };
      storeId = gs;
      try {
        await env.HS_HEARING_KV.put("line2store:" + userId, gs);
        await env.HS_HEARING_KV.put("member2store:" + userId, gs);
      } catch (_e) {}
    }
  }

  // 本文に既知の登録コードがあれば従来どおり紐づけ(招待済み加盟店)
  if (!storeId) {
    const m = t.match(/ht_[A-Za-z0-9]{8,}/);
    if (m) {
      const tokRec = await env.HS_HEARING_KV.get("htok:" + m[0], "json");
      if (tokRec) {
        await env.HS_HEARING_KV.put("line2store:" + userId, tokRec.store_id);
        await env.HS_HEARING_KV.put("store2line:" + tokRec.store_id, userId);
        return { ok: true, reply: (tokRec.company || "加盟店") + " さま、登録が完了しました。\nこの LINE に、対応できる工種・エリア・強み(使う塗料や工法、保証など)を、そのまま送ってください。まとめて1通でもOKです。\nフォームで入力したい場合はこちら:\nhttps://shield.the-horizons-innovation.com/yakumo/register/?code=" + m[0] };
      }
    }
  }

  /* --------------------------------------------------------------
     2026-08-23 業種の分岐。

     合同会社あっぷす様(訪問看護)が「加盟店希望」と打たれたところ、
     この下にあった処理が無条件に Yakumo の店を作り、「対応できる工種と強み
     (例: 外壁塗装、無機3回塗り10年保証)」を尋ねてしまった。
     訪問看護に工種は無い。打たれた言葉は正しく、壊れていたのはこちらの構造である。

     合言葉を業種ごとに増やす道は採らなかった。お客様に我々の商品分類を
     先に覚えていただく設計になるうえ、増やすたびに「間違った先へ送る口」が
     1つ増えるからである。入口は1つのまま、分岐を1問だけ後ろにずらす。

     判らないときは推測しない。二度読めなければ人に回す。
     業種を間違えたヒアリングは、相手の時間を奪った上で、
     こちらが話を聞いていないことの証拠になる。
     -------------------------------------------------------------- */
  {
    const intakeKey = "intake:" + userId;
    const INTAKE_TTL = 259200; // 72時間
    // 2026-10-13 (issue #13). A failed read of intake:<uid> is not "no intake". Before, it restarted a conversation
    // that was waiting for its industry or for a person (the industry question asked again, intake overwritten).
    // Now nothing is written and the bridge answers 503 intake_read_failed; KIRA sends its neutral receipt and tells
    // the owner. The next message reads it again.
    const ri = await AP.readJsonKey(env, intakeKey);
    if (ri.failed) return bridgeReadFailed("intake_read_failed", intakeKey);
    const intake = ri.value || null;

    const putIntake = async (o) => {
      try { await env.HS_HEARING_KV.put(intakeKey, JSON.stringify(o), { expirationTtl: INTAKE_TTL }); } catch (_e) {}
    };

    // 見積書が添えられていれば、業種を尋ねるまでもない。建設である。
    const looksConstruction = Array.isArray(estimates) && estimates.length > 0;

    // 業種が決まったところで店を用意する(既存があればそれに業種を書く)。
    const startWithIndustry = async (indKey, existingId) => {
      const ind = IND.industryOf(indKey);
      const nowIso2 = new Date().toISOString();
      let sid = existingId || null;
      let store = null;
      if (sid) {
        // 2026-10-13 (issue #13). A failed read of store:<sid> is not "no store". Before, it made a new store and token
        // and repointed line2store / store2line, orphaning the existing store. Now nothing is written (503).
        const rs = await AP.readJsonKey(env, "store:" + sid);
        if (rs.failed) return bridgeReadFailed("store_read_failed", "store:" + sid);
        store = rs.value || null;
      }
      // 既に店があったということは、業種を決める前に別の業種のヒアリングを
      // 送ってしまっている。次の文で、それを取り消す必要がある。
      const afterWrong = !!store;
      if (!store) {
        const rand2 = (n) => { const a = "abcdefghjkmnpqrstuvwxyz23456789"; const u = crypto.getRandomValues(new Uint8Array(n)); let s = ""; for (const b of u) s += a[b % a.length]; return s; };
        sid = "kira-" + rand2(8);
        const tok = "ht_" + rand2(12);
        store = { store_id: sid, company: "", areas: [], works: [], tier: "honbu", status: "onboarding", source: "kira-line", token: tok, created_at: nowIso2, autopilot: {} };
        await env.HS_HEARING_KV.put("htok:" + tok, JSON.stringify({ store_id: sid, company: "", issued_at: nowIso2, via: "kira-bridge" }));
      }
      store.industry = indKey;
      store.industry_decided_at = nowIso2;
      await AP.putStore(env, store, "kira-bridge:業種決定");
      await env.HS_HEARING_KV.put("line2store:" + userId, sid);
      await env.HS_HEARING_KV.put("store2line:" + sid, userId);
      try { await env.HS_HEARING_KV.delete(intakeKey); } catch (_e) {}
      await AP.activityAdd(env, { type: "onboard", text: (ind ? ind.label : indKey) + " のヒアリングが始まりました" });
      await notify(env, "[intake] 業種=" + indKey + " で開始。store=" + sid + " line=" + userId);
      if (Array.isArray(estimates) && estimates.length) { try { await appendEstimatesForAudit(env, sid, estimates); } catch (_e) {} }

      /* 2026-08-23 22:30 の事故への対処。
         業種を決めるきっかけになった文が、そのまま答えであることがある。
         平田様は訊いた3つ(事業所名・エリア・医療処置)に全部お答えくださったのに、
         こちらは業種を読み取っただけで満足し、同じ3つをもう一度お送りした。
         答えた直後に同じことを訊かれれば、読んでいないと受け取られる。

         短い合図(「2」「訪問看護です」)なら、それは業種の返事なので質問へ進む。
         それ以上の中身があるなら、それは答えである。取り込んでから受領だけ返す。 */
      const bare2 = String(t || "").replace(/[\s\u3000]/g, "");
      const isJustSignal = bare2.length <= 12;
      if (!isJustSignal) {
        try { await ingestHearingAnswer(env, sid, store, t, "line"); } catch (_e) {}
        await notify(env, "[intake] 業種=" + indKey + " を決めた文が答えを含んでいたので取り込みました。store=" + sid);
        return { ok: true, reply: IND.ackText(indKey, afterWrong) };
      }
      return { ok: true, reply: IND.openingText(indKey, afterWrong) };
    };

    // 既にある店だが、まだ一度も中身を聞けておらず、業種も無い。
    // 今日の平田様(合同会社あっぷす)がこれに当たる。次の一言を工種として
    // 取り込む前に、業種から聞き直す。
    if (storeId && !intake) {
      let s0 = null;
      try { s0 = await env.HS_HEARING_KV.get("store:" + storeId, "json"); } catch (_e) { s0 = null; }
      const untouched = s0 && !s0.industry && !safeStr(s0.company, 120) &&
                        !(Array.isArray(s0.works) && s0.works.length) &&
                        !(Array.isArray(s0.areas) && s0.areas.length);
      if (untouched) {
        if (looksConstruction) return await startWithIndustry("construction", storeId);
        const guess = IND.classifyIndustry(t);
        if (guess && guess.key !== IND.UNKNOWN_INDUSTRY && !guess.ambiguous) {
          return await startWithIndustry(guess.key, storeId);
        }
        await putIntake({ state: "awaiting_industry", store_id: storeId, asked_at: new Date().toISOString(), retries: 0 });
        await notify(env, "[intake] 業種が未確定のため業種を尋ねました。store=" + storeId + " line=" + userId);
        return { ok: true, reply: IND.askIndustryText() };
      }
    }

    // 業種を尋ねた相手からの返事。
    if (intake && intake.state === "awaiting_industry") {
      const cls = IND.classifyIndustry(t);
      if (cls && cls.key !== IND.UNKNOWN_INDUSTRY && !cls.ambiguous) {
        return await startWithIndustry(cls.key, intake.store_id || storeId);
      }
      const retries = Number(intake.retries || 0) + 1;
      if (!cls && retries < 2) {
        await putIntake(Object.assign({}, intake, { retries }));
        return { ok: true, reply: "うまく読み取れませんでした。もう一度だけ、ご業種を短くお願いします。\n1) 建設・リフォーム  2) 訪問看護・介護  3) それ以外" };
      }
      // 「それ以外」か、二度読めなかった。ここで型を当てはめない。
      await putIntake(Object.assign({}, intake, { state: "handoff", retries, last_text: String(t).slice(0, 300) }));
      await notify(env, "[intake] 業種を決めずに人へ回しました。line=" + userId + " / " + String(t).slice(0, 160));
      return { ok: true, reply: "承知しました。ご業種は、こちらで型を決めずに担当の大賀がお伺いします。\nご業種と、いま困っていることを一言だけ書いておいていただけると、話が早くなります。" };
    }

    // 人へ回したあとは、自動で型に嵌めない。届いた言葉は大賀に流す。
    if (intake && intake.state === "handoff") {
      const cls = IND.classifyIndustry(t);
      if (cls && cls.key !== IND.UNKNOWN_INDUSTRY && !cls.ambiguous) {
        return await startWithIndustry(cls.key, intake.store_id || storeId);
      }
      await notify(env, "[intake] 人待ちの相手から追加の言葉。line=" + userId + " / " + String(t).slice(0, 200));
      return { ok: true, reply: "" };
    }

    // まったくの初回。ここで店を作らない。業種が決まってから作る。
    if (!storeId) {
      if (looksConstruction) return await startWithIndustry("construction", null);
      const guess = IND.classifyIndustry(t);
      if (guess && guess.key !== IND.UNKNOWN_INDUSTRY && !guess.ambiguous) {
        return await startWithIndustry(guess.key, null);
      }
      await putIntake({ state: "awaiting_industry", store_id: null, asked_at: new Date().toISOString(), retries: 0 });
      await notify(env, "[intake] 新規のご連絡。業種を尋ねました。line=" + userId);
      return { ok: true, reply: IND.askIndustryText() };
    }
  }

  // 登録済み: トリガー語だけの短文は案内を返す(回答としては取り込まない)
  if (t.replace(/\s/g, "").length <= 6 && t.indexOf("加盟店") >= 0) {
    return { ok: true, reply: "ヒアリング進行中です。会社名(屋号)・対応エリア(市区町村)・対応できる工種と強みを、このままご返信ください。" };
  }

  // 2026-08-25: 金額の門・意図の層・engaged・切り分け・AI応答は、入口に依らず
  //   共通の handlePartnerInbound に集約した(TOshi 指示「加盟店さんへのヒアリング
  //   するAIは全部この体制にしてくれ」)。KIRA橋渡しも、その1箇所を通す。
  //   見積書は監査キューへ(業種決定の入口と同じく、ここでも積む)。
  if (Array.isArray(estimates) && estimates.length) { try { await appendEstimatesForAudit(env, storeId, estimates); } catch (_e) {} }
  const store = await env.HS_HEARING_KV.get("store:" + storeId, "json");
  const outcome = await handlePartnerInbound(env, storeId, store, t, "line", opts);
  // 2026-10-05 kind を返す。kind がある返事は「窓口の判断」で、KIRA が決め直してよい。kind が無い返事(登録コード・業種の問い)は手続きの一歩なので、そのまま送る。
  const out = { ok: true, reply: outcome.reply, kind: outcome.kind };
  if (outcome.asked) out.asked = String(outcome.asked).slice(0, 600);
  if (Array.isArray(outcome.facts)) out.facts = outcome.facts;
  return out;
}

async function appendEstimatesForAudit(env, storeId, estimates) {
  if (!storeId) return { ok: false, reason: "no-store" };
  // 2026-08-22 auto-score. work/amount/detail に加え、決定的な採点に使う誠実度フィールドも保存する。
  //   抽出側(kira-line)が付けてこなければ従来どおり work/amount/detail だけ入る(捏造しない)。
  const numOrNull = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
  const norm = (Array.isArray(estimates) ? estimates : []).slice(0, 10).map((e) => {
    const o = {
      work: safeStr(e && e.work, 80),
      amount: parseJpYen(safeStr(e && e.amount, 20)),
      detail: safeStr(e && e.detail, 200),
    };
    const _sh = numOrNull(e && e.shokei); if (_sh != null) o.shokei = _sh;
    if (e && e.lump_lines != null) o.lump_lines = Number(e.lump_lines) || 0;
    if (e && typeof e.has_spec === "boolean") o.has_spec = e.has_spec;
    if (e && typeof e.has_warranty === "boolean") o.has_warranty = e.has_warranty;
    if (e && typeof e.urgency === "boolean") o.urgency = e.urgency;
    if (e && typeof e.insurance_bait === "boolean") o.insurance_bait = e.insurance_bait;
    if (e && typeof e.upfront_over_half === "boolean") o.upfront_over_half = e.upfront_over_half;
    if (e && e.qty != null) o.qty = Number(e.qty) || 1;
    if (Array.isArray(e && e.lines)) o.lines = e.lines.slice(0, 30).map((ln) => ({
      name: safeStr(ln && ln.name, 80),
      qty: Number(ln && ln.qty) || 1,
      unit_price: parseJpYen(safeStr(ln && ln.unit_price, 20)),
    }));
    return o;
  }).filter((e) => e.work || e.amount);
  if (!norm.length) return { ok: false, reason: "empty" };
  const now = new Date().toISOString();
  // 2026-10-13 (concurrency audit H3). 保存側の「今」に足す。足す・重複を除く・書く は rmw.js の hearing.append_estimates
  // が店ごとの Durable Object の中で行う。二枚の見積が同時に届いても、片方が消えん。
  const hw = await RMW.updateProfile(env, storeId, "hearing.append_estimates", { norm, now });
  const profile = hw.record.profile;
  const added = (hw.result && hw.result.added) || 0;
  const store = await env.HS_HEARING_KV.get("store:" + storeId, "json");
  try { await AP.activityAdd(env, { type: "estimate", member_no: store && store.member_no, text: ((store && store.company) || "\u52A0\u76DF\u5E97") + " \u304C\u5BE9\u67FB\u7528\u306E\u898B\u7A4D\u3092\u9001\u4ED8(\u84C4\u7A4D " + profile.estimates_for_audit.length + "\u4EF6)" }); } catch (_e) {}
  try { await notify(env, "[Yakumo] \u52A0\u76DF\u5E97\u304B\u3089\u5BE9\u67FB\u7528\u306E\u898B\u7A4D\u3092\u53D7\u9818\u3002store=" + storeId + " \u4F1A\u793E=" + ((store && store.company) || "") + " \u8FFD\u52A0" + added + "\u4EF6/\u8A08" + profile.estimates_for_audit.length + "\u4EF6\u3002KIRA\u9069\u6B63\u8A3A\u65AD\u306E\u6750\u6599\u3002"); } catch (_e) {}

  // 2026-08-22 auto-score. \u5B9F\u898B\u7A4D\u304C MIN_AUDIT_ESTIMATES \u672C\u306B\u9054\u3057\u305F\u3089\u3001\u4EBA\u624B\u3092\u4ECB\u3055\u305A\u81EA\u52D5\u63A1\u70B9\u3057\u3066\u63B2\u8F09\u5224\u5B9A\u3059\u308B\u3002
  //   \u901A\u3059\u6761\u4EF6: \u8A3C\u62E0\u5341\u5206\u30FB\u30CF\u30FC\u30C9\u8D64\u65D7\u306A\u3057\u30FB\u30B9\u30B3\u30A2\u304C\u4E0B\u9650\u4EE5\u4E0A\u3002\u30CF\u30FC\u30C9\u8D64\u65D7\u304C\u3042\u308C\u3070\u63B2\u8F09\u305B\u305A\u5927\u8CC0\u306B\u56DE\u3059(fail-closed)\u3002
  //   \u30B9\u30B3\u30A2\u306F KIRA\u7D14\u6B63\u3068\u3057\u3066 fairness_score \u306B\u5165\u308C\u308B(/admin/verify \u3068\u540C\u3058\u9805\u76EE)\u3002\u65E2\u306B verified \u306E\u5E97\u306F\u89E6\u3089\u306A\u3044\u3002
  let auto = null;
  try {
    if (store && store.verification !== "verified" && profile.estimates_for_audit.length >= AP.MIN_AUDIT_ESTIMATES) {
      const sc = AP.scoreEstimates(profile);
      auto = sc;
      if (sc.auto_verify) {
        store.audit_evidence = {
          estimates: sc.evidence_count,
          works: PII.scrubWorks((profile.estimates_for_audit || []).map((e) => String((e && e.work) || "")).filter(Boolean)),
          recorded_at: new Date().toISOString(),
          method: "auto-kira",
        };
        store.verification = "verified";
        store.fairness_score = sc.fairness_score;
        store.integrity_tier = sc.integrity_tier;
        store.red_flags_detected = sc.red_flags_detected;
        store.status = "published";
        store.verified_at = new Date().toISOString();
        store.auto_scored = { at: store.verified_at, score: sc.fairness_score, tier: sc.integrity_tier, confirm_notes: sc.confirm_notes, reason: sc.reason };
        await AP.putStore(env, store, "auto-kira:検証済み化");
        try { await AP.activityAdd(env, { type: "verified", member_no: store.member_no, text: (store.company || "\u52A0\u76DF\u5E97") + " \u304C\u9069\u6B63\u4FA1\u683C\u306E\u7B2C\u4E09\u8005\u691C\u8A3C(KIRA\u81EA\u52D5)\u3092\u901A\u904E\u3057\u307E\u3057\u305F" }); } catch (_e) {}
        try { await notify(env, "[Yakumo] \u81EA\u52D5\u691C\u8A3C: " + (store.company || storeId) + " \u3092KIRA\u81EA\u52D5\u63A1\u70B9\u3067 verified \u5316\u3002\u30B9\u30B3\u30A2" + sc.fairness_score + "/\u30C6\u30A3\u30A2" + sc.integrity_tier + "/\u8D64\u65D7" + sc.red_flags_detected + "\u3002" + sc.reason); } catch (_e) {}
      } else if (sc.hard_alert) {
        try { await notify(env, "[Yakumo] \u81EA\u52D5\u63A1\u70B9\u3067\u4FDD\u7559(fail-closed): " + (store.company || storeId) + "\u3002" + sc.reason); } catch (_e) {}
      } else {
        try { await notify(env, "[Yakumo] \u81EA\u52D5\u63A1\u70B9: " + (store.company || storeId) + " \u306F\u30B9\u30B3\u30A2" + sc.fairness_score + "\u3067\u81EA\u52D5\u63B2\u8F09\u306E\u4E0B\u9650\u672A\u6E80\u3002\u4EBA\u306E\u78BA\u8A8D\u3078\u3002"); } catch (_e) {}
      }
    }
  } catch (_e) {}
  return { ok: true, added, total: profile.estimates_for_audit.length, auto: auto ? { verified: !!auto.auto_verify, score: auto.fairness_score, tier: auto.integrity_tier, hard_alert: auto.hard_alert } : null };
}

/* ------------------------------ 加盟店一覧(KV) + 公開データ ------------------------------ */
async function listAllStores(env) {
  const out = [];
  let cursor;
  do {
    const res = await env.HS_HEARING_KV.list({ prefix: "store:", cursor });
    for (const k of res.keys) {
      const s = await env.HS_HEARING_KV.get(k.name, "json");
      if (s) out.push(s);
    }
    cursor = res.list_complete ? null : res.cursor;
  } while (cursor);
  return out;
}
// KVの店レコード -> モール/一覧の表示形。金額は出さない(スコア・ティアのみ)。
function storeToContractor(s, profile) {
  // 2026-08-19 patch57: 厚い中身は hearing: レコードにあり、store: レコードは薄いままだった。
  //   No.002 は store: 側が works=["リフォーム"]・エリア3市で、モールのカードがその薄い方を出していた。
  //   hearing: の profile を渡されたら、工種とエリアはそちらを優先する。渡されなければ従来どおり。
  const p = profile || {};
  const pAreas = Array.isArray(p.areas_served) ? p.areas_served : [];
  const pWorks = Array.isArray(p.works) ? p.works : [];
  const areas = pAreas.length ? pAreas : (Array.isArray(s.areas) ? s.areas : []);
  const works = pWorks.length ? pWorks : (Array.isArray(s.works) ? s.works : []);
  const verified = s.verification === "verified" && s.fairness_score != null;
  const penalty = (s.autopilot && Number(s.autopilot.penalty)) || 0;
  // 2026-08-19 patch61: 加盟番号からだけ導く。store_id は見ない。
  const mnDigits = String(s.member_no || "").replace(/[^0-9]/g, "");
  const derivedProfileUrl = (mnDigits && mnDigits.length <= 3) ? ("/yakumo/no" + mnDigits.padStart(3, "0") + "/") : "/yakumo/";
  return {
    member_no: s.member_no || null,
    store_id: s.store_id,
    name: s.company || "",
    area: s.area || areas[0] || "",
    areas_served: areas,
    works,
    verification: verified ? "verified" : "pending",
    // fairness_score は KIRA純正のまま(不改変)。表示ランクは rank_score(運用状態込み)から。
    fairness_score: verified ? s.fairness_score : null,
    rank_score: verified ? Math.max(0, Number(s.fairness_score) - penalty) : null,
    engagement_state: penalty >= 5 ? "at_risk" : penalty > 0 ? "stale" : "active",
    integrity_tier: verified ? (s.integrity_tier || null) : null,
    red_flags_detected: verified ? (s.red_flags_detected != null ? s.red_flags_detected : null) : null,
    claim_sha256: verified ? (s.claim_sha256 || null) : null,
    audit_evidence: verified ? PII.scrubEvidence(s.audit_evidence || null) : null, // patch51: スコアの分母
    // 2026-08-19 patch57: 001だけベタ書きだったので、002のカードは自分のページに飛べず
    //   汎用ページに落ちていた。加盟番号から素直に導く。新しい店を出すときは /yakumo/noNNN/ を先に作ること。
    // 2026-08-19 patch61: patch57 は store_id からも数字を拾っていた。KIRA経由で作られる店の
    //   store_id は "kira-" + 英数字8桁で、その英数字に数字が混ざる。"kira-3xk9m2ab" なら
    //   "/yakumo/no3921/" という存在しないページを施主とAIに配ることになる。
    //   加盟番号(member_no)だけを見て、3桁に収まらないものは汎用ページに落とす。
    profile_url: s.profile_url || derivedProfileUrl,
    mcp_url: "https://hearing.horizonshield.dev/mcp",
    // 2026-08-19 patch60: モールのカードは c.webmcp_option を見て、ブロンズの枠と
    //   「WebMCP Partner」の札を出す作りになっている。ところがここが返していなかったので
    //   常に undefined で、あの枠は誰にも付かない死んだ分岐だった。検証済みの店にも付かない。
    //   CSS の .row.webmcp は opacity:1 なので、審査中でも枠は付く。有料オプションの札であって
    //   検証の合否ではない。だから店レコードの値をそのまま出す。無い店には付かない。
    //   これで /admin/stores にも出るので、KVに入っているかを目で確認できる。
    webmcp_option: s.webmcp_option === true,
    status: s.status || "onboarding",
  };
}

/* ------------------------------ router ------------------------------ */
/* ------------------------------ Yakumo WebMCP embed (served at /embed.js) ------------------------------ */
// 検証済みの職人を地域x工種で探せる discovery ウィジェット。どのサイトにも <script src=".../embed.js"> 1行で載る。
// Shadow DOM でホストCSSと隔離。localStorage不使用。金額は出さない(スコア・ティアのみ)。裏で Yakumo MCP を叩く。
const YAKUMO_EMBED_JS = "/* HORIZON SHIELD Yakumo 案内ウィジェット (served at /embed.js). Shadow DOM, no localStorage. */\n" +
"(function(){\n" +
"  if(window.__HS_YAKUMO_EMBED__)return; window.__HS_YAKUMO_EMBED__=true;\n" +
"  var me=document.currentScript, ORIGIN='https://hearing.horizonshield.dev';\n" +
"  try{ if(me&&me.src) ORIGIN=new URL(me.src).origin; }catch(e){}\n" +
"  var MCP=ORIGIN+'/mcp', SITE='https://shield.the-horizons-innovation.com';\n" +
"  function esc(s){s=(s==null?'':String(s));return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');}\n" +
"  var CSS='*{box-sizing:border-box}'+\n" +
"    '.fab{position:fixed;left:20px;bottom:20px;z-index:2147483000;background:#3FE0CE;color:#06241F;border:0;border-radius:999px;padding:13px 19px;font-weight:800;font-size:14px;cursor:pointer;box-shadow:0 8px 28px rgba(0,0,0,.4);font-family:system-ui,\"Hiragino Sans\",Meiryo,sans-serif}'+\n" +
"    '.fab .d{display:inline-block;width:8px;height:8px;border-radius:50%;background:#06241F;margin-right:8px;vertical-align:middle;opacity:.7}'+\n" +
"    '.panel{position:fixed;left:20px;bottom:80px;z-index:2147483000;width:360px;max-width:calc(100vw - 28px);max-height:calc(100vh - 116px);overflow:auto;background:#0A0E16;color:#EAF0F8;border:1px solid #1A2230;border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.55);font-family:system-ui,\"Hiragino Sans\",Meiryo,sans-serif;display:none;line-height:1.7}'+\n" +
"    '.panel.open{display:block}'+\n" +
"    '.hd{display:flex;align-items:center;justify-content:space-between;padding:15px 17px;border-bottom:1px solid #1A2230;position:sticky;top:0;background:#0A0E16}'+\n" +
"    '.ttl{font-weight:800;font-size:15px;color:#fff}'+\n" +
"    '.tag{font-size:10.5px;font-weight:700;color:#3FE0CE;border:1px solid #15847A;border-radius:999px;padding:2px 8px;margin-left:7px;vertical-align:middle}'+\n" +
"    '.x{background:0;border:0;color:#7E8CA2;font-size:22px;line-height:1;cursor:pointer;padding:2px 6px}'+\n" +
"    '.bd{padding:15px 17px}'+\n" +
"    '.lead{color:#9aa4b2;font-size:12.5px;margin:0 0 12px}'+\n" +
"    'label{display:block;font-size:11.5px;color:#7E8CA2;margin:10px 0 4px;font-weight:700}'+\n" +
"    'input{width:100%;background:#111722;border:1px solid #283449;color:#fff;border-radius:9px;padding:10px 11px;font-size:14px;outline:none}'+\n" +
"    'input:focus{border-color:#15847A}'+\n" +
"    '.go{width:100%;margin-top:13px;background:#3FE0CE;color:#06241F;border:0;border-radius:9px;padding:12px;font-weight:800;font-size:14px;cursor:pointer}'+\n" +
"    '.go:disabled{opacity:.6}'+\n" +
"    '.rc{margin-top:13px}'+\n" +
"    '.st{display:block;background:#111722;border:1px solid #283449;border-radius:11px;padding:12px 13px;margin-bottom:9px;text-decoration:none;color:inherit}'+\n" +
"    '.st:hover{border-color:#15847A}'+\n" +
"    '.st .nm{font-weight:800;font-size:14px;color:#fff}'+\n" +
"    '.st .mt{font-size:11.5px;color:#9aa4b2;margin-top:2px}'+\n" +
"    '.st .tg{display:inline-block;font-size:10px;color:#7E8CA2;border:1px solid #283449;border-radius:5px;padding:1px 6px;margin:5px 4px 0 0}'+\n" +
"    '.st .sc{float:right;font-family:\"Space Grotesk\",system-ui;font-weight:800;color:#3FE0CE;font-size:13px;border:1px solid #15847A;border-radius:7px;padding:2px 8px}'+\n" +
"    '.muted{color:#7E8CA2;font-size:12px;margin:8px 0}'+\n" +
"    '.lk{display:block;text-align:center;margin-top:9px;background:#3FE0CE;color:#06241F;font-weight:800;font-size:13px;border-radius:9px;padding:11px;text-decoration:none}'+\n" +
"    '.lk2{display:block;text-align:center;margin-top:7px;color:#EAF0F8;font-size:12.5px;text-decoration:underline}'+\n" +
"    '.ft{color:#4A5568;font-size:10.5px;margin-top:12px;border-top:1px solid #1A2230;padding-top:10px;line-height:1.6}';\n" +
"  var HTML='<button class=\"fab\" id=\"fab\" aria-label=\"検証済みの職人を探す\"><span class=\"d\"></span>検証済みの職人を探す</button>'+\n" +
"    '<div class=\"panel\" id=\"panel\" role=\"dialog\" aria-label=\"Yakumo 検証済みの職人を探す\">'+\n" +
"      '<div class=\"hd\"><div class=\"ttl\">検証済みの職人を探す<span class=\"tag\">中立・紹介料なし</span></div><button class=\"x\" id=\"x\" aria-label=\"閉じる\">&times;</button></div>'+\n" +
"      '<div class=\"bd\">'+\n" +
"        '<p class=\"lead\">Yakumo は適正価格の検証と過剰請求チェック(KIRA)を通過した加盟店だけを掲載する中立モールです。金額ではなくスコア・ティアで示します。判断はあなた自身。</p>'+\n" +
"        '<label for=\"ya\">地域</label><input id=\"ya\" placeholder=\"例: 愛知県 / 長久手市\" autocomplete=\"off\">'+\n" +
"        '<label for=\"yw\">工種</label><input id=\"yw\" placeholder=\"例: 外壁塗装 / 屋根 / 内装\" autocomplete=\"off\">'+\n" +
"        '<button class=\"go\" id=\"go\">検証済みの店を探す</button>'+\n" +
"        '<div class=\"rc\" id=\"rc\"></div>'+\n" +
"        '<div class=\"ft\">運営 The HORIZONs株式会社 / HORIZON SHIELD。Yakumo は施工業者から紹介料や送客報酬を受け取らない、独立した第三者です。</div>'+\n" +
"      '</div></div>';\n" +
"  var host=document.createElement('div'); (document.body||document.documentElement).appendChild(host);\n" +
"  var root=host.attachShadow?host.attachShadow({mode:'open'}):host;\n" +
"  var box=document.createElement('div'); box.innerHTML='<style>'+CSS+'</style>'+HTML; root.appendChild(box);\n" +
"  var panel=root.querySelector('#panel'), rc=root.querySelector('#rc');\n" +
"  function open(){panel.classList.add('open');var a=root.querySelector('#ya');if(a)a.focus();}\n" +
"  function close(){panel.classList.remove('open');}\n" +
"  root.querySelector('#fab').addEventListener('click',function(){panel.classList.contains('open')?close():open();});\n" +
"  root.querySelector('#x').addEventListener('click',close);\n" +
"  document.addEventListener('keydown',function(e){if(e.key==='Escape')close();});\n" +
"  function links(){return '<a class=\"lk\" href=\"'+SITE+'/yakumo/\" target=\"_blank\" rel=\"noopener\">Yakumo モールで一覧を見る</a>'+'<a class=\"lk2\" href=\"'+SITE+'/ehn/\" target=\"_blank\" rel=\"noopener\">見積もりを匿名で無料チェック(EHN)</a>';}\n" +
"  function render(d){\n" +
"    var stores=(d&&d.stores)||[];\n" +
"    if(!stores.length){ rc.innerHTML='<p class=\"muted\">条件に合う検証済みの店がまだ見つかりませんでした。モール全体を見るか、手元の見積もりを無料でチェックできます。</p>'+links(); return; }\n" +
"    var h='';\n" +
"    for(var i=0;i<stores.length;i++){ var s=stores[i];\n" +
"      var works=(s.works||[]).slice(0,4).map(function(w){return '<span class=\"tg\">'+esc(w)+'</span>';}).join('');\n" +
"      var sc=(s.integrity_tier?('<span class=\"sc\">'+esc(s.integrity_tier)+(s.fairness_score!=null?(' '+esc(s.fairness_score)):'')+'</span>'):'');\n" +
"      h+='<a class=\"st\" href=\"'+esc(s.profile_url||(SITE+'/yakumo/'))+'\" target=\"_blank\" rel=\"noopener\">'+sc+'<div class=\"nm\">'+esc(s.name||'加盟店')+'</div><div class=\"mt\">'+esc(s.area||'')+' ・ '+esc(s.member_no||'')+'</div>'+works+'</a>';\n" +
"    }\n" +
"    rc.innerHTML=h+links();\n" +
"  }\n" +
"  function search(){\n" +
"    var area=(root.querySelector('#ya').value||'').trim(), work=(root.querySelector('#yw').value||'').trim();\n" +
"    var go=root.querySelector('#go'); go.disabled=true; rc.innerHTML='<p class=\"muted\">検証済みの店を照合しています…</p>';\n" +
"    fetch(MCP,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_verified_stores',arguments:{area:area,work:work}}})})\n" +
"      .then(function(r){return r.json();}).then(function(j){ go.disabled=false; var out=null; try{ out=JSON.parse(j.result.content[0].text); }catch(e){} if(!out){ rc.innerHTML='<p class=\"muted\">ただいま混み合っています。少し時間をおいてお試しください。</p>'+links(); return;} render(out); })\n" +
"      .catch(function(){ go.disabled=false; rc.innerHTML='<p class=\"muted\">通信に失敗しました。時間をおいてお試しください。</p>'+links(); });\n" +
"  }\n" +
"  root.querySelector('#go').addEventListener('click',search);\n" +
"})();\n";

const worker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (path === "/embed.js")
      return new Response(YAKUMO_EMBED_JS, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=300", ...cors } });
    if (path === "/.well-known/security.txt")
      return new Response("Contact: mailto:contact@the-horizons-innovation.com\nExpires: 2027-07-18T00:00:00.000Z\nPreferred-Languages: ja, en\nCanonical: " + url.origin + "/.well-known/security.txt\nPolicy: " + SITE_URL + "/\n", { headers: { "Content-Type": "text/plain; charset=utf-8", ...cors } });
    if (path === "/.well-known/glama.json")
      return json({ "$schema": "https://glama.ai/mcp/schemas/connector.json", maintainers: [{ email: "ogasurfproject@gmail.com" }] });

    if (path === "/health") {
      // 保全: 心臓の脈(最終巡回)と内臓検診(弐号)の要約を出す。件数のみで中身は出さない(非機微)。
      const g = await AP.guardianStatus(env).catch(() => null);
      // 2026-12-16 ask_cadence says the keep-asking code is live; keep_asking_stores is a count only (no store ids).
      return json({ ok: true, server: SERVER.name, version: SERVER.version, estimate_files: ESTFILE_LISTING, store_writes: RMW.STORE_WRITES_MARK,
                    ask_cadence: AP.ASK_CADENCE_MARK, keep_asking_stores: AP.keepAskingCount(env), ...(g || {}) });
    }

    if (path === "/.well-known/agent-card.json") return json(agentCard(url.origin));

    // 公開: モールが読む加盟店データ(KVライブ)。金額なし。静的 /data/yakumo-contractors.json のライブ版。
    if (path === "/contractors.json") {
      // 2026-08-19 patch63: patch57 で店ごとに hearing: を1本読むようにしたので、
      //   listAllStores と合わせて 1リクエスト 2N+1 回のKV操作になった。Workers の
      //   サブリクエスト上限に当たると、この公開エンドポイントごと落ちる。
      //   上限を決めて、超えた分は store: の登録内容だけで出し、何本落としたかを本文に書く。
      //   黙って切らない。KVが読めないときは公開済みの静的データに落ちる。
      let contractors = [];
      let srcLabel = "hs-hearing KV (live)";
      let thick_limited = false;
      let thick_note = null;
      try {
        const stores = await listAllStores(env);
        const MAX_THICK = 20;
        const head = await contractorsFromStores(env, stores.slice(0, MAX_THICK));
        const tail = stores.slice(MAX_THICK).map((s) => storeToContractor(s));
        contractors = head.concat(tail);
        if (tail.length) {
          thick_limited = true;
          thick_note = "hearing: の詳細を読んだのは先頭 " + MAX_THICK + " 店。残り " + tail.length + " 店は store: の登録内容のみ。";
        }
      } catch (_e) {
        let pub;
        try { pub = await fetchPublished(env); }
        catch (e2) {
          // 2026-10-13. Neither the KV nor the published roster could be read. Say so; do not publish an empty roster.
          return json({ error: "roster_unavailable", read_ok: false,
            note: "Neither the live store list nor the published roster could be read. This is a read failure, not a statement that no contractor is listed." }, 503, { "Cache-Control": "no-store" });
        }
        contractors = pub.contractors;
        srcLabel = "published fallback (KV unavailable)";
        thick_limited = true;
        thick_note = "KVを読めなかったため公開済みの静的データで応答した。";
      }
      return json({
        schema: "yakumo-contractors/v1",
        generated_at: new Date().toISOString(),
        source: srcLabel,
        contractors,
        thick_limited,
        thick_note,
        // 照会/検証の回数はここに置かない(実測でない数字を配らない)。実カウンタは hs-mcp /.well-known/usage-stats.json。
        stats: { source_count: 8, jccdb_items: 95403, jccdb_records: 526128, as_of: "2026-06-30" },
      }, 200, { "Cache-Control": "public, max-age=60" });
    }

    // 登録画面用: 登録コード(token)で店の表示情報を返す(招待された加盟店向け・公開)。金額はtierと合算のみ。
    if (path === "/register-info") {
      const tok = safeStr(url.searchParams.get("token"), 80).replace(/[^A-Za-z0-9_-]/g, "");
      let store;
      if (!tok) {
        const bstore = safeStr(url.searchParams.get("store"), 60).replace(/[^A-Za-z0-9_-]/g, "");
        if (adminOk(request, env) && bstore) {
          store = await env.HS_HEARING_KV.get("store:" + bstore, "json");
          if (!store) return json({ exists: false });
        } else {
          return json({ exists: false });
        }
      } else {
        const rec = await env.HS_HEARING_KV.get("htok:" + tok, "json");
        if (!rec) return json({ exists: false });
        store = await env.HS_HEARING_KV.get("store:" + rec.store_id, "json");
        if (!store) return json({ exists: false });
      }
      const hearing = await env.HS_HEARING_KV.get("hearing:" + store.store_id, "json");
      const ap = store.autopilot || {};
      const refs = await AP.refCount(env, store.member_no);
      // 2026-08-19 patch58: 本人のマイページ(?code=トークン)もここを読む。薄い方を本人に見せていた。
      //   hearing は1行上で既に読んでいるので、その profile を優先するだけでいい。
      const riHp = (hearing && hearing.profile) || null;
      const riAreas = (riHp && Array.isArray(riHp.areas_served) && riHp.areas_served.length) ? riHp.areas_served : (store.areas || []);
      const riWorks = (riHp && Array.isArray(riHp.works) && riHp.works.length) ? riHp.works : (store.works || []);
      return json({
        exists: true,
        member_no: store.member_no || null,
        company: store.company || "",
        // 2026-08-19 patch63: モールのカードと出所を揃える。
        area: store.area || riAreas[0] || "",
        areas: riAreas,
        works: riWorks,
        tier: store.tier || "honbu",
        status: store.status || "onboarding",
        already_answered: !!(hearing && hearing.completed),
        // 2026-08-25 fix: register form re-asked rep(代表者名)/license(建設業許可) that were already saved.
        // Return the stored profile so the form can prefill them.
        rep: (riHp && riHp.rep) || store.rep || "",
        license: (riHp && riHp.license) || store.license || "",
        strengths: (riHp && riHp.strengths) || store.strengths || "",
        trust: (riHp && riHp.trust) || store.trust || "",
        contact: (riHp && riHp.contact) || store.contact || "",
        hours: (riHp && riHp.hours) || store.hours || "",
        ng: (riHp && riHp.ng) || store.ng || "",
        faqs: (riHp && Array.isArray(riHp.faqs)) ? riHp.faqs : (store.faqs || []),
        // 2026-08-19 patch64: 本人用マイページ(?code=トークン)でも同じものを出す。
        webmcp_option: store.webmcp_option === true,
        // AUTOPILOT: マイページ用の運用状態(本人向け・公開安全)
        focus_primary: ap.focus_primary || null,
        completeness: ap.completeness != null ? ap.completeness : null,
        pending_question: (ap.pending && ap.pending.text) || null,
        // 2026-09-11 用紙が回答欄を作れるように、設問を1問ずつ qid つきで返す。
        //   これまで連結した1本の文字列しか返しておらず、用紙は欄を作れなかった。
        pending_questions: pendingQuestionList(store),
        estimate_files: (await estFilesList(env, store.store_id)).length,
        referral_count: refs,
        // 紹介導線: この店専用の紹介リンク(他の工務店を誘う口)。member_noが無ければ汎用applyを返す。
        referral_link: store.member_no
          ? "https://shield.the-horizons-innovation.com/yakumo/apply/?ref=" + encodeURIComponent(store.member_no)
          : "https://shield.the-horizons-innovation.com/yakumo/apply/",
      });
    }

    // 公開: 加盟店プロフィール(認証不要・公開安全8項目のみ。料金/運用状態/紹介/トークンは返さない)
    if (path === "/public-profile") {
      const sid = safeStr(url.searchParams.get("store"), 60).replace(/[^A-Za-z0-9_-]/g, "");
      if (!sid) return json({ exists: false }, 404);
      const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
      if (!store) return json({ exists: false }, 404);
      // 2026-08-19 patch58: ここも store: の薄い方を返していた。加盟店のマイページが、
      //   本人に「工種はリフォーム1つ、エリアは3市」の店として見えていた。
      //   厚い方(hearing: の profile)があればそちらを出す。patch57 と同じ直し方。
      let hp = null, hDone = false;
      try {
        const hrec = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        hp = (hrec && hrec.profile) || null;
        // 2026-08-19 patch59: マイページの公開ビューは already_answered だけを見て
        //   「ヒアリング待ち・まずはヒアリングにご回答ください」を出す。この口がその値を
        //   返していなかったので undefined -> false になり、2026-08-19に4回答えた加盟店(p002)に
        //   「まずは答えてください」と表示していた。status は既に hearing_done を返しており、
        //   ここで新しく公開する情報は無い。
        hDone = !!(hrec && hrec.completed);
      } catch (_e) {}
      const ppAreas = (hp && Array.isArray(hp.areas_served) && hp.areas_served.length) ? hp.areas_served : (store.areas || []);
      const ppWorks = (hp && Array.isArray(hp.works) && hp.works.length) ? hp.works : (store.works || []);
      return json({
        exists: true,
        store_id: store.store_id || sid,
        member_no: store.member_no || null,
        company: store.company || "",
        // 2026-08-19 patch63: モールのカードは s.area を優先しているのに、ここだけ
        //   profile の1件目を出していた。同じ店が画面によって別の所在地に見える。揃える。
        area: store.area || ppAreas[0] || "",
        areas: ppAreas,
        works: ppWorks,
        status: store.status || "onboarding",
        already_answered: hDone,
        // 2026-08-19 patch64: マイページが「自分のMCPエンドポイント」を出すために要る。
        //   有料オプションを入れている店だけが自分専用のMCPを持っている。
        webmcp_option: store.webmcp_option === true,
      });
    }

    // 公開: 活動フィード(認知ループ)。金額・連絡先・個人情報なしの文言のみ。
    if (path === "/activity.json") {
      const items = AP.activityPublic(await AP.activityList(env, 100)).slice(0, 30);
      return json({ items, updated_at: new Date().toISOString() },
        200, { "Cache-Control": "public, max-age=60" });
    }

    // 公開: 紹介リンク着地カウント(加盟店が加盟店を呼ぶ導線)。PIIなし。
    if (path === "/ref-hit") {
      const ref = safeStr(url.searchParams.get("ref"), 20).replace(/[^A-Za-z0-9.]/g, "");
      if (ref) await AP.refHit(env, ref);
      return new Response(null, { status: 204, headers: cors });
    }

    // MCP: JSON-RPC over HTTP(POST)
    if (path === "/mcp") {
      // Streamable HTTP: POST専用。GET/DELETEは405(仕様準拠)。
      if (request.method === "GET") return new Response("Method Not Allowed. Use POST for JSON-RPC.", { status: 405, headers: { Allow: "POST, OPTIONS", ...cors } });
      if (request.method === "DELETE") return new Response("Method Not Allowed (stateless server, no session).", { status: 405, headers: { Allow: "POST, OPTIONS", ...cors } });
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const pv = request.headers.get("MCP-Protocol-Version");
      if (pv && !MCP_SUPPORTED.includes(pv)) return new Response("Unsupported MCP-Protocol-Version: " + pv, { status: 400, headers: cors });
      let body;
      try { body = await request.json(); } catch (_e) { return rpcErr(null, -32700, "parse error"); }
      const msgs = Array.isArray(body) ? body : [body];
      // 単発想定(バッチは先頭のみ)。
      const m = msgs[0] || {};
      // 通知・レスポンス(idなし/methodなし)は 202 空(仕様)。
      const hasId = m && Object.prototype.hasOwnProperty.call(m, "id") && m.id != null;
      const isResp = m && (Object.prototype.hasOwnProperty.call(m, "result") || Object.prototype.hasOwnProperty.call(m, "error")) && !m.method;
      if (isResp || (m && m.method && !hasId)) return new Response(null, { status: 202, headers: cors });
      return handleMcp(request, env, m.id != null ? m.id : null, m.method, m.params, ctx);
    }

    // KIRA(hs-kira-line)からの橋渡し: 加盟店メッセージを受け、返信文を返す(内部連携・共有鍵必須)
    if (path === "/kira-bridge") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const bkey = request.headers.get("X-Bridge-Key") || "";
      if (!env.KIRA_BRIDGE_KEY || !(await ctEqual(bkey, env.KIRA_BRIDGE_KEY))) return json({ error: "forbidden" }, 403);
      let bb; try { bb = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
      const uid = safeStr(bb.userId, 64);
      if (!/^U[0-9a-f]{32}$/.test(uid)) return json({ error: "bad_user" }, 400);
      const gid = /^[CR][0-9a-f]{32}$/.test(safeStr(bb.groupId || "", 64)) ? safeStr(bb.groupId || "", 64) : null;
      const out = await handleKiraBridge(env, uid, safeStr(bb.text, 6000), gid, Array.isArray(bb.estimates) ? bb.estimates : [], { kiraDecides: bb.kira_decides === true });
      if (out && out.ok === false) return json(out, 503);   // 2026-10-13: a failed read (intake_read_failed / store_read_failed)
      return json(out);
    }
    // KIRA(hs-kira-line)から: 加盟店が送った見積を審査材料(estimates_for_audit)に積む。共有鍵必須。
    if (path === "/kira-estimate") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      // 2026-08-22: 認証は共有鍵(X-Bridge-Key=KIRA_BRIDGE_KEY)か管理鍵(X-Admin-Key)のどちらかで通す。
      //   どちらか現行の方が通ればよい。両方外れたら forbidden。
      const bkey = request.headers.get("X-Bridge-Key") || "";
      const bridgeOk = !!(env.KIRA_BRIDGE_KEY && (await ctEqual(bkey, env.KIRA_BRIDGE_KEY)));
      if (!bridgeOk && !adminOk(request, env)) return json({ error: "forbidden" }, 403);
      let bb; try { bb = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
      // 2026-08-22: store_id 直指定に対応(過去見積の再送なし投入用)。無ければ従来どおり LINE userId から解決。
      let sid = safeStr(bb.store_id, 40);
      if (sid) {
        const s0 = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!s0) return json({ error: "not_found" }, 404);
      } else {
        const uid = safeStr(bb.userId, 64);
        if (!/^U[0-9a-f]{32}$/.test(uid)) return json({ error: "bad_user" }, 400);
        sid = await env.HS_HEARING_KV.get("line2store:" + uid, "text");
        if (!sid) sid = await env.HS_HEARING_KV.get("member2store:" + uid, "text");
      }
      const out = await appendEstimatesForAudit(env, sid, Array.isArray(bb.estimates) ? bb.estimates : []);
      return json(out);
    }


    // LINE Webhook: 加盟店ヒアリングのLINE版(登録->回答->自動構造化->生成)
    if (path === "/line/webhook") {
      if (request.method === "GET") return json({ ok: true, line: "webhook" }); // 疎通確認用
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const bodyText = await request.text();
      const sig = request.headers.get("x-line-signature") || "";
      const okSig = await verifyLineSignature(env.LINE_CHANNEL_SECRET, bodyText, sig);
      if (!okSig) return json({ error: "bad_signature" }, 403);
      // LINEは即200を要求。処理は待たずに返す(waitUntilが無ければawaitでも可)。
      await handleLineWebhook(env, bodyText);
      return json({ ok: true });
    }

    // ヒアリングフォーム(GET) / 回答受信(POST)
    /* 2026-09-11 見積書(写真/PDF)の受け口。用紙から1枚ずつ上がってくる。
       /h/<token> の本体より先に見る。先に通すと token に "/file" が混ざる。 */
    if (request.method === "POST" && /^\/h\/[^/]+\/file$/.test(path)) {
      const ftok = safeStr(decodeURIComponent(path.split("/")[2]), 80).replace(/[^A-Za-z0-9_-]/g, "");
      const ftokRec = ftok ? await env.HS_HEARING_KV.get("htok:" + ftok, "json") : null;
      if (!ftokRec) return json({ ok: false, error: "bad_token" }, 404);
      const fbuf = await request.arrayBuffer();
      const fr = await estFileSave(env, ftokRec.store_id, fbuf,
                                   url.searchParams.get("name") || "", "form");
      if (!fr.ok) return json(fr, 400);
      const fstore = await env.HS_HEARING_KV.get("store:" + ftokRec.store_id, "json");
      await estFileHandOff(env, fstore, fr.count, "用紙");
      await notify(env, "[Yakumo] 見積書が届いた(用紙): " + ((fstore && fstore.company) || ftokRec.store_id) +
        " " + fr.type + " " + Math.round(fr.size / 1024) + "KB / 未読" + fr.count + "件。" +
        "読み取って estimates_for_audit に入れること。");
      return json({ ok: true, id: fr.id, count: fr.count });
    }

    /* 届いた見積書を、人が見るための口(管理者のみ)。一覧と実体。 */
    if (path === "/admin/estimate-files" && request.method === "GET") {
      if (!adminOk(request, env)) return json({ error: "unauthorized" }, 401);
      const st = safeStr(url.searchParams.get("store"), 60).replace(/[^A-Za-z0-9_-]/g, "");
      if (!st) return json({ error: "store_required" }, 400);
      const idx = await estFilesList(env, st);   // 2026-10-13 (H1)
      return json({ ok: true, store_id: st, count: idx.length,
                    unread: idx.filter((x) => !x.read).length, files: idx });
    }
    if (path === "/admin/estimate-file" && request.method === "GET") {
      if (!adminOk(request, env)) return json({ error: "unauthorized" }, 401);
      const st = safeStr(url.searchParams.get("store"), 60).replace(/[^A-Za-z0-9_-]/g, "");
      const fid = safeStr(url.searchParams.get("id"), 60).replace(/[^A-Za-z0-9_-]/g, "");
      if (!st || !fid) return json({ error: "store_and_id_required" }, 400);
      const got = await env.HS_HEARING_KV.getWithMetadata("estfile:" + st + ":" + fid, { type: "arrayBuffer" });
      if (!got || !got.value) return json({ error: "not_found" }, 404);
      const m = got.metadata || {};
      return new Response(got.value, { headers: { ...cors,
        "Content-Type": safeStr(m.type, 80) || "application/octet-stream",
        "Content-Disposition": 'inline; filename="' + fid + '"' } });
    }
    /* 読み取り済みの印。人が estimates_for_audit に入れたら、ここで未読を落とす。 */
    if (path === "/admin/estimate-file-read" && request.method === "POST") {
      if (!adminOk(request, env)) return json({ error: "unauthorized" }, 401);
      let rb; try { rb = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
      const st = safeStr(rb.store, 60).replace(/[^A-Za-z0-9_-]/g, "");
      const fid = safeStr(rb.id, 60).replace(/[^A-Za-z0-9_-]/g, "");
      if (!st) return json({ error: "store_required" }, 400);
      const idx = await estFilesList(env, st);   // 2026-10-13 (H1): one read mark per file, no shared index write
      let n = 0;
      for (const f of idx) if (!fid || f.id === fid) {
        if (!f.read) { n++; await env.HS_HEARING_KV.put(ESTFILE_READ_PREFIX + st + ":" + f.id, new Date().toISOString()); }
        f.read = true;
      }
      const unread = idx.filter((x) => !x.read).length;
      if (!unread) {
        const st2 = await env.HS_HEARING_KV.get("store:" + st, "json");
        if (st2 && st2.autopilot && st2.autopilot.needs_human &&
            /見積書/.test(st2.autopilot.needs_human.why || "")) {
          delete st2.autopilot.needs_human;
          await AP.putStore(env, st2, "見積書:読み取り済み");
        }
      }
      return json({ ok: true, marked: n, unread: unread });
    }

    if (path.startsWith("/h/")) {
      const token = safeStr(decodeURIComponent(path.slice(3)), 80).replace(/[^A-Za-z0-9_-]/g, "");
      if (!token) return html("<h1>無効なリンクです</h1>", 400);
      const tokRec = await env.HS_HEARING_KV.get("htok:" + token, "json");
      if (!tokRec) return html("<h1>このヒアリングリンクは無効か、期限切れです</h1><p>運営(HORIZON SHIELD)にお問い合わせください。</p>", 404);
      const store = await env.HS_HEARING_KV.get("store:" + tokRec.store_id, "json");

      if (request.method === "GET") {
        // 既にもらった答えを埋めて出す。store: 側に社名が無い店(平田様がそうだった)でも、
        // hearing: 側の profile から社名と答えを拾う。
        const hrecForm = await env.HS_HEARING_KV.get("hearing:" + tokRec.store_id, "json");
        return html(hearingForm(token, store || tokRec, (hrecForm && hrecForm.profile) || null,
                                pendingQuestionList(store)));
      }

      if (request.method === "POST") {
        let raw;
        try { raw = await request.json(); } catch (_e) { return json({ ok: false, error: "bad_json" }, 400); }
        // 必須欄のことわりも業種の言葉で返す。訪問看護の事業所に「工種」と言わない。
        if (!safeStr(raw.company) || !safeStr(raw.area) || !safeArr(raw.works).length) {
          return json({ ok: false, error: formPack((store && store.industry) || (tokRec && tokRec.industry) || IND.DEFAULT_INDUSTRY).reqAlert }, 400);
        }
        // 2026-09-25 用紙の自由記述からも施主の名前を伏せてから取り込む(社名・代表者・連絡先の欄は触らない)。
        PII.scrubFormRaw(raw);
        const incoming = normalizeProfile(store || tokRec, raw);
        /* 2026-09-11 用紙が qid つきで答えを返すようになった。
           どの設問への答えかが判っているものを、判らないもの扱いで丸ごと当てない。
           answers の無い古い送信は、これまで通り一括で締める(後方互換)。 */
        const formAnswers = Array.isArray(raw.answers) ? raw.answers : [];
        let qidPatch = {};
        if (store) {
          if (formAnswers.length) qidPatch = AP.settleByQid(store, formAnswers) || {};
          else AP.settlePendingOnAnswer(store, JSON.stringify(raw).slice(0, 3000)); // フォーム再送=pending消込+ペナルティ回復
        }
        const now = new Date().toISOString();
        // 2026-10-13 (concurrency audit H3). 保存側の profile との合併と書き込みは、店ごとの Durable Object の中で
        // (rmw.js の hearing.merge_answer)。ここで読んだ写しに合併すると、LINE やメールの返事が同じ間に書いた答えを潰す。
        const hw = await RMW.updateProfile(env, tokRec.store_id, "hearing.merge_answer",
          { incoming, extra_patch: qidPatch, fields: { token, source: "form" }, now });
        const profile = hw.record.profile;
        if (store) {
          store.status = store.status === "published" ? "published" : "hearing_done";
          store.hearing_done_at = now;
          const ap2 = store.autopilot || {};
          // 2026-08-25: フォームで本人が選んだ目的を最優先で採る。
          //   これまでは推定(classifyFocus)しか道が無く、外れると目的別の設問が
          //   ずっと的外れなまま出続けた。本人が選んだものを推定で上書きしない。
          const pickedFocus = safeStr(raw.focus, 40);
          if (pickedFocus && AP.FOCUS_KEYS.indexOf(pickedFocus) >= 0) {
            ap2.focus_primary = pickedFocus;
            ap2.focus_all = [pickedFocus];
            ap2.focus_via = "form:本人選択";
          }
          if (!ap2.focus_primary) {
            const f = await AP.classifyFocus(env, store, profile);
            if (f.primary) { ap2.focus_primary = f.primary; ap2.focus_all = f.all; ap2.focus_via = f.via; }
          }
          ap2.completeness = AP.computeCompleteness(profile, ap2).score;
          store.autopilot = ap2;
          await AP.putStore(env, store, "form:回答取り込み");
          await AP.activityAdd(env, { type: "answered", member_no: store.member_no, text: (store.company || "加盟店") + " がヒアリングに回答しました(完成度 " + ap2.completeness + "%)" });
        }
        // 薄いページを構造的に作らない: 完成度が基準未満なら生成を保留し、追撃質問で厚みを取りにいく
        const genMin = Number(env.GEN_MIN_COMPLETENESS || 60);
        const compNow = store && store.autopilot && store.autopilot.completeness != null
          ? store.autopilot.completeness
          : AP.computeCompleteness(profile, (store && store.autopilot) || {}).score;
        let gen;
        if (compNow >= genMin) {
          gen = await triggerGeneration(env, profile, store);  // 検証通過なら公開まで全自動(GitHub Action側でfail-closed検証)
        } else {
          gen = { triggered: false, held: true, completeness: compNow, min: genMin };
          await notify(env, "[Yakumo] フォーム回答を受信。完成度" + compNow + "%が基準" + genMin + "%未満のため生成を保留。追撃質問で補完する。store=" + tokRec.store_id);
        }
        return json({ ok: true, generation: gen });
      }
    }

    /* ---------- admin ---------- */
    if (path.startsWith("/admin/")) {
      if (!adminOk(request, env)) return json({ error: "forbidden" }, 403);

      // 加盟店をプロビジョン + WebMCPオプション有効化 + ヒアリングトークン発行
      if (path === "/admin/provision" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        // 採番の正は member_no。連番(001,002...)は member_no に語らせ、caller の store_id は信用しない。
        // これで「明示 store_id=hs-partner-000 が自動採番を握り潰す」-000事故を構造的に殺す。
        const mnDigits = safeStr(b.member_no, 10).replace(/[^0-9]/g, "");
        const explicitId = safeStr(b.store_id, 40);
        const store_id = mnDigits ? ("hs-partner-" + mnDigits.padStart(3, "0")) : (explicitId || "hs-partner-000");
        if (explicitId && explicitId !== store_id) {
          await notify(env, "[Yakumo] provision: 明示store_id=" + explicitId + " が member_no由来(" + store_id + ")と不整合。member_no由来を採用。呼び出し側のstore_id指定は不要。");
        }
        const token = (b.token && safeStr(b.token, 60).replace(/[^A-Za-z0-9_-]/g, "")) ||
          ("ht_" + [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join(""));
        const store = {
          member_no: safeStr(b.member_no, 20),
          store_id,
          token,
          company: safeStr(b.company, 120),
          tier: safeStr(b.tier, 20) || "honbu",
          areas: safeArr(b.areas),
          works: safeArr(b.works),
          email: safeStr(b.email, 120),
          webmcp_option: b.webmcp_option !== false,
          plan: {
            base_tier: safeStr(b.tier, 20) || "honbu",
            base_fee_ex_tax: Number(b.base_fee_ex_tax) || 29800,
            webmcp_addon_ex_tax: Number(b.webmcp_addon_ex_tax) || 12000,
            total_ex_tax: (Number(b.base_fee_ex_tax) || 29800) + (b.webmcp_option === false ? 0 : (Number(b.webmcp_addon_ex_tax) || 12000)),
            currency: "JPY",
            tax_note: "税抜",
          },
          status: "onboarding",
          created_at: new Date().toISOString(),
        };
        await AP.putStore(env, store, "admin/provision");
        await env.HS_HEARING_KV.put("htok:" + token, JSON.stringify({ store_id, member_no: store.member_no, company: store.company, created_at: store.created_at }));
        // メール返信を送信元アドレスで店に紐づけるための逆引き(email監視の照合用)
        if (store.email) await env.HS_HEARING_KV.put("email2store:" + store.email.toLowerCase(), store_id);
        await AP.activityAdd(env, { type: "joined", member_no: store.member_no, text: "新しい加盟店を迎えました(" + (store.member_no || store_id) + ")。検証の手続きが始まります。" });
        return json({ ok: true, store, hearing_url: url.origin + "/h/" + token, email_ref: "ref:" + token });
      }

      // ヒアリング案内メールを送信(RESEND)。件名に ref:<token> を入れて返信を自動照合できるようにする。
      if (path === "/admin/send-hearing" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const tok = safeStr(b.token, 60).replace(/[^A-Za-z0-9_-]/g, "");
        const to = safeStr(b.to, 120);
        if (!tok || !to) return json({ error: "token と to が必要" }, 400);
        const tokRec = await env.HS_HEARING_KV.get("htok:" + tok, "json");
        if (!tokRec) return json({ error: "unknown_token" }, 404);
        const res = await sendHearingEmail(env, { to, token: tok, company: tokRec.company, memberNo: tokRec.member_no, origin: url.origin,
          // 業種を渡す。建設以外なら、この文面は送らずに理由を返す。
          industry: (tokRec.profile && tokRec.profile.industry) || tokRec.industry || null });
        return json(res, res.ok ? 200 : 502);
      }

      // メール返信の全自動取り込み(Google Apps Script 橋渡し用)。
      // MXがGoogle Workspaceのため Cloudflare Email Routing は使わず、Apps Scriptが受信箱を見張って
      // ref:トークン付きの返信本文をここへPOSTする。件名tokenか送信元emailで店に照合し、同じ ingest 経路へ。
      if (path === "/admin/email-ingest" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const text = safeStr(b.text, 6000);
        if (!text) return json({ error: "text が必要" }, 400);
        let sid = null;
        const tok = safeStr(b.token, 60).replace(/[^A-Za-z0-9_-]/g, "");
        if (tok) {
          const rec = await env.HS_HEARING_KV.get("htok:" + tok, "json");
          if (rec) sid = rec.store_id;
        }
        if (!sid && b.from) {
          const fromAddr = safeStr(b.from, 120).toLowerCase();
          sid = await env.HS_HEARING_KV.get("email2store:" + fromAddr, "text");
        }
        if (!sid) return json({ ok: false, reason: "unresolved(tokenもfromも店に紐づかず)" }, 404);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        // 2026-08-25: メールも入口共通の窓口(handlePartnerInbound)に通す。
        //   質問を回答として取り込まない。ただしメールには即時の返信路が無いので、
        //   自動返信はしない。suggested_reply は大賀への提案として返すだけ(送るかは人が決める)。
        const outcome = await handlePartnerInbound(env, sid, store, text, "email");
        return json({ ok: outcome.res ? outcome.res.ok : true, store_id: sid, kind: outcome.kind, suggested_reply: outcome.reply, result: outcome.res });
      }

      // 初回あいさつメール(TOshi方針: 初回はあいさつ、本格ヒアリングは翌週 send-hearing で)
      if (path === "/admin/send-greeting" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const to = safeStr(b.to, 120);
        if (!to) return json({ error: "to が必要" }, 400);
        const res = await sendGreetingEmail(env, { to, company: safeStr(b.company, 120) });
        return json(res, res.ok ? 200 : 502);
      }

      // LINE userId を店に手動で紐づける(自己登録コードを使わない場合の予備)
      if (path === "/admin/link-line" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const uid = safeStr(b.line_user_id, 60);
        if (!sid || !uid) return json({ error: "store_id と line_user_id が必要" }, 400);
        await env.HS_HEARING_KV.put("line2store:" + uid, sid);
        await env.HS_HEARING_KV.put("store2line:" + sid, uid);
        return json({ ok: true, store_id: sid, line_user_id: uid });
      }

      // 2026-08-22: 既存店に審査用の実見積を store_id 直指定で積む(LINE紐付けに一切依存しない)。
      //   峰尾さんのように、過去の見積が人手対応に流れて未保存の店を、再送なしで採点キューに載せるための口。
      //   appendEstimatesForAudit がそのまま自動採点 + fail-closed 自動掲載まで回す。store2line は触らない。
      if (path === "/admin/append-estimates" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        if (!sid) return json({ error: "store_id が必要" }, 400);
        const s = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!s) return json({ error: "not_found" }, 404);
        const out = await appendEstimatesForAudit(env, sid, Array.isArray(b.estimates) ? b.estimates : []);
        return json(out);
      }

      /* 2026-09-18 審査に使う見積セットを「これだけ」に差し替える口。
         append は足すだけで消せない。加盟店が一式でまとめた見積(内訳が読めず落ちる)を
         審査の分母から外し、明細の揃った本物だけで測り直したいときに要る。
         中身をでっち上げる口ではない。既にKVに在る本物の見積を、どれで測るかを選ぶ口である。
         外した見積は profile.edits に記録して残す(何を分母から外したかを後で追える)。
         採点・自動verifyは既存の appendEstimatesForAudit をそのまま通す(空にしてから足す)。 */
      if (path === "/admin/set-estimates" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        if (!sid) return json({ error: "store_id が必要" }, 400);
        if (!Array.isArray(b.estimates)) return json({ error: "estimates(配列)が必要" }, 400);
        const s = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!s) return json({ error: "not_found" }, 404);
        // 何を分母から外したかを痕跡に残す(監査可能性: いつ誰がどの見積で測ると決めたか)。
        // 2026-10-13 (concurrency audit H3). 空にする・痕跡を残す・書く は rmw.js の hearing.set_estimates_clear が
        // 店ごとの Durable Object の中で、保存側の「今」に対して行う。
        const hw = await RMW.updateProfile(env, sid, "hearing.set_estimates_clear",
          { to_count: b.estimates.length, now: new Date().toISOString() });
        const beforeCount = (hw.result && hw.result.before_count) || 0;
        const out = await appendEstimatesForAudit(env, sid, b.estimates);
        return json({ ...out, replaced: true, removed_from_audit: beforeCount });
      }

      // 2026-09-15: 人の番の名簿を、翌朝の cron を待たずに読む口。読むだけで何も書かない。
      //   日次通知と同じ humanRoster を通すので、ここで見える物と LINE に届く物は同じ。
      if (path === "/admin/roster" && request.method === "GET") {
        const stores = await listAllStores(env);
        const entries = AP.humanRoster(stores, Date.now());
        return json({ ok: true, count: entries.length, roster: entries, text: AP.formatRoster(entries) });
      }

      // 管理ダッシュボード用: 全加盟店＋ヒアリング状況
      if (path === "/admin/stores" && request.method === "GET") {
        const stores = await listAllStores(env);
        const rows = [];
        for (const s of stores) {
          const h = await env.HS_HEARING_KV.get("hearing:" + s.store_id, "json");
          const line = await env.HS_HEARING_KV.get("store2line:" + s.store_id, "text");
          const ap = s.autopilot || {};
          rows.push({
            ...storeToContractor(s),
            // 2026-08-24: 業種をここに出していなかった。
            //   store: 側に業種が入っているかを、外から見る手段が無かった。
            //   道具が row.get("industry") を見て、常に undefined を得て、
            //   「業種が無い」と報告し続けた。書き込みは成功していたのに。
            //   見えない欄について「無い」とは言えない。だから見えるようにする。
            industry: s.industry || null,
            industry_decided_at: s.industry_decided_at || null,
            // 2026-08-24: ヒアリングの立場と、機械が手を引いた印。
            //   立場("onboarding")で配信の間隔が変わる。外から見えなければ、
            //   「なぜこの店にだけ多く届いているのか」を確かめる手段が無い。
            //   needs_human は、人が電話をかけるべき店の名簿である。
            hearing_mode: s.hearing_mode || "prospect",
            tier: s.tier || null,
            plan: s.plan || null,
            email: s.email || "",
            token: s.token || null,
            // 2026-08-25: 用紙の場所も業種で分ける。建設はモールの登録ページ、
            // それ以外はワーカー側の業種対応フォーム。ここが建設固定だと、
            // 道具がこの欄を信じて、訪問看護の方に建設の紙を渡す。
            hearing_url: s.token
              ? ((s.industry && s.industry !== IND.DEFAULT_INDUSTRY)
                  ? ((safeStr(env.HEARING_PUBLIC_ORIGIN, 200) || "https://hearing.horizonshield.dev") + "/h/" + s.token)
                  : ("https://shield.the-horizons-innovation.com/yakumo/register/?code=" + s.token))
              : null,
            created_at: s.created_at || null,
            hearing_completed: !!(h && h.completed),
            hearing_source: (h && h.source) || null,
            answered_at: (h && h.answered_at) || null,
            line_linked: !!line,
            autopilot: {
              focus_primary: ap.focus_primary || null,
              completeness: ap.completeness != null ? ap.completeness : null,
              pending: ap.pending ? { qids: ap.pending.qids, sent_at: ap.pending.sent_at, via: ap.pending.via } : null,
              asked_count: (ap.asked || []).length,
              nudges: ap.nudges || 0,
              penalty: ap.penalty || 0,
              last_answer_at: ap.last_answer_at || null,
              unanswered_sends: ap.unanswered_sends || 0,
              needs_human: ap.needs_human || null,
              // 2026-08-24: 誰が最後に店を書いたか。asked が消えた件の経路を追うため。
              writes: (ap._writes || []).slice(-6),
              pending_overwritten: (ap._pending_overwritten || []).slice(-3),
              asked_recovered: (ap._asked_recovered || []).slice(-3),
              waves: ap.pending && ap.pending.waves
                ? ap.pending.waves.map((w) => ({ qids: w.qids, sent_at: w.sent_at, kind: w.kind }))
                : null,
            },
            referral_count: await AP.refCount(env, s.member_no),
          });
        }
        rows.sort((a, b) => String(a.member_no || "").localeCompare(String(b.member_no || "")));
        return json({ ok: true, count: rows.length, stores: rows });
      }

      // 検証済み化(KIRA審査の結果をKVに反映 -> モール/MCPが自動で「検証済み+スコア」に)
      if (path === "/admin/verify" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const s = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!s) return json({ error: "not_found" }, 404);
        const score = Number(b.fairness_score);
        if (!(score >= 0 && score <= 100)) return json({ error: "fairness_score は 0-100" }, 400);
        // 2026-08-19 patch51: 運営自身にも fail-closed。
        // 実物の見積が規定本数に届いていなければ、スコアを受け付けない。
        // 他人のMCPに課している条件を、一番内側にも通す。近道の経路を残さない。
        const hrec = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ests = (hrec && hrec.profile && hrec.profile.estimates_for_audit) || [];
        if (ests.length < AP.MIN_AUDIT_ESTIMATES) {
          return json({
            error: "insufficient_evidence",
            need: AP.MIN_AUDIT_ESTIMATES,
            have: ests.length,
            means: "監査した見積の実物が規定本数に届いていない。分母の無いスコアは出さない。これは店への評価ではなく、こちらの手続きが終わっていないという意味。",
          }, 409);
        }
        s.audit_evidence = {
          estimates: ests.length,
          works: PII.scrubWorks(ests.map((e) => String((e && e.work) || "")).filter(Boolean)),
          recorded_at: new Date().toISOString(),
        };
        s.verification = "verified";
        s.fairness_score = score;
        s.integrity_tier = safeStr(b.integrity_tier, 4) || "A";
        s.red_flags_detected = Number(b.red_flags_detected) || 0;
        if (b.claim_sha256) s.claim_sha256 = safeStr(b.claim_sha256, 80);
        s.status = "published";
        s.verified_at = new Date().toISOString();
        await AP.putStore(env, s, "admin/verify");
        await AP.activityAdd(env, { type: "verified", member_no: s.member_no, text: (s.company || "加盟店") + " が適正価格の第三者検証(KIRA)を通過しました" });
        return json({ ok: true, store: storeToContractor(s) });
      }

      // 正規化済みプロフィールをエクスポート(生成側/確認用)
      if (path.startsWith("/admin/export/") && request.method === "GET") {
        const sid = safeStr(decodeURIComponent(path.slice("/admin/export/".length)), 60);
        const rec = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        if (!rec) return json({ error: "not_found" }, 404);
        return json({ ok: true, profile: rec.profile, answered_at: rec.answered_at });
      }

      // 生の回答(監査用・金額込み)を取得
      if (path.startsWith("/admin/hearing/") && request.method === "GET") {
        const sid = safeStr(decodeURIComponent(path.slice("/admin/hearing/".length)), 60);
        const rec = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        if (!rec) return json({ error: "not_found" }, 404);
        return json({ ok: true, record: rec });
      }

      // 2026-08-19 patch58: profile の文字列項目を1つだけ直す口。
      //   これが無かったので、峰尾さんの代表者名を入れる正規の手段が存在しなかった。
      //   /admin/provision は store レコードを丸ごと上書きしてトークンとLINE紐付けとasked履歴を壊す。
      //   /admin/verify はスコアしか触らない。だから狭い口をここに作る。
      //   配列(工種・エリア・FAQ・見積もり例)には触らせない。誰がいつ何を直したかを profile.edits に残す。
      /* 2026-09-08 store 側の文字列項目を直す口。
         /admin/profile-patch は hearing:<sid>(回答の中身)を直す。store:<sid>(台帳の側)には
         口が無く、/admin/provision は丸ごと上書きでトークンと紐付けと asked を壊す。
         実測: store:hs-partner-002 の company が null で、hearing 側には社名が入っている。
         生成は hearing を見るので頁は正しいが、管理画面と通知にはたかしの社名が出ない。
         直せるのは文字列4つだけ。member_no / token / autopilot / plan / tier / industry / hearing_mode には
         触らせない(それぞれ専用の口か、人が触るべきでない値である)。誰が何を直したかを store.edits に残す。 */
      if (path === "/admin/store-patch" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const ALLOW = ["company", "rep", "area", "email"];
        const fields = (b.fields && typeof b.fields === "object") ? b.fields : {};
        const applied = {};
        for (const k of ALLOW) {
          if (!Object.prototype.hasOwnProperty.call(fields, k)) continue;
          const to = safeStr(fields[k], 200);
          applied[k] = { from: safeStr(store[k], 200), to };
          store[k] = to;
        }
        const unknown = Object.keys(fields).filter((k) => ALLOW.indexOf(k) < 0);
        if (!Object.keys(applied).length) {
          return json({ ok: false, reason: "直せる項目がありません", allowed: ALLOW, unknown }, 400);
        }
        store.edits = [...(store.edits || []), { at: new Date().toISOString(), via: "admin/store-patch", applied }].slice(-20);
        await AP.putStore(env, store, "admin/store-patch");
        return json({ ok: true, store_id: sid, applied, ignored: unknown });
      }

      /* 2026-09-11 いま何が入っているかを、そのまま読む口(管理者のみ)。

         直す口(/admin/profile-patch)は前からあったのに、読む口が無かった。
         当て先の決まっていない返事(extra._unsorted)も、どの設問にどの印が付いているかも、
         外から見る手段が無い。見ずに直すのは、当てずっぽうで人の言葉を動かすことになる。
         読んでから直す。順番が要る。 */
      if (path === "/admin/profile" && request.method === "GET") {
        const sid0 = safeStr(url.searchParams.get("store"), 40).replace(/[^A-Za-z0-9_-]/g, "");
        if (!sid0) return json({ error: "store_required" }, 400);
        const rec0 = await env.HS_HEARING_KV.get("hearing:" + sid0, "json");
        if (!rec0) return json({ error: "not_found", store_id: sid0 }, 404);
        const st0 = await env.HS_HEARING_KV.get("store:" + sid0, "json");
        const ap0 = (st0 && st0.autopilot) || {};
        const ex0 = (rec0.profile && rec0.profile.extra) || {};
        const marks = {};
        for (const q of Object.keys(ex0)) {
          const v = ex0[q];
          marks[q] = (v && typeof v === "object")
            ? { attributed: v.attributed || null, at: v.at || null,
                with: v.with || [], asked: safeStr(v.asked, 200),
                text: safeStr(v.text, 600) }
            : { attributed: null, at: null, with: [], asked: "", text: safeStr(v, 600) };
        }
        return json({ ok: true, store_id: sid0,
          company: (st0 && st0.company) || (rec0.profile && rec0.profile.company) || "",
          completeness: ap0.completeness != null ? ap0.completeness : null,
          needs_human: ap0.needs_human || null,
          last_attributed: ap0.last_attributed || null,
          pending: pendingQuestionList(st0),
          estimates_for_audit: (rec0.profile && rec0.profile.estimates_for_audit) || [],
          extra: marks,
          profile: rec0.profile });
      }
      if (path === "/admin/profile-patch" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        /* 2026-08-23: 直せる項目が文字列8つしかなく、エリアも業種も直せなかった。
           こちらが取り違えたものを、こちらで直せないのは筋が通らない。
           実際に「二宮町要相談」から条件が落ちた件を、この口から戻した。
           2026-08-25: extra(設問への答え)も、ここから直せるようにした。空文字を渡せばその qid を消す。知らない qid は受け取らない。
           2026-09-10: 値に {text, at} を渡せる。at を渡したときは legacy_confirmed の印(いつ答えたかを潰さない)。
           2026-09-11: _unsorted は消すことだけ許す。
           2026-10-13 (concurrency audit H3): 検査と直しと書き込みの本体は rmw.js の hearing.profile_patch に移り、店ごとの
           Durable Object の中で、保存側の「今」に対して行う。ここで読んだ写しを直して書き戻すと、同じ間に届いた
           返事の答えを、こちらの古い写しで潰す。検査の結果(400 の理由)と applied の形はこれまでと同じ。 */
        const hw = await RMW.updateProfile(env, sid, "hearing.profile_patch",
          { fields: b.fields, extra: b.extra, now: new Date().toISOString(), now_ms: Date.now() });
        if (!hw.written) {
          const r = (hw.result && typeof hw.result === "object") ? hw.result : { error: "not_found" };
          return json(r, r.error === "not_found" ? 404 : 400);
        }
        const applied = hw.result.applied;
        await notify(env, "[Yakumo] profile-patch: " + sid + " " + Object.keys(applied).join(","));
        return json({ ok: true, store_id: sid, applied });
      }

      /* ---------- AUTOPILOT admin ---------- */
      // 追撃質問を今すぐ送る(自動選定・重複質問ゼロ)
      if (path === "/admin/followup" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ap = store.autopilot || {};
        // 2026-08-25: 設問を名指しできるようにした。
        //   nextQuestions は重みの順に選ぶ。可視性の設問が w=9,9,8,8,7 で、
        //   目的別(協力店募集)は w=4,3,3 なので、当分順番が回ってこない。
        //   ところがページに載るのは目的別の答えのほうで、無いあいだ
        //   「現在この項目のヒアリングに回答中です」という仮の文が公開され続ける。
        //   実際、峰尾様の協力店募集のページは、開設以来この文のままである。
        //   重みは平均には正しいが、個別の詰まりを人が外せない道具は不便である。
        //   名指ししても、上限3回と冷却3日の門はそのまま通す。そこは緩めない。
        let qs;
        if (Array.isArray(b.qids) && b.qids.length) {
          const want = b.qids.map((x) => safeStr(x, 60)).filter(Boolean);
          const pool = AP.nextQuestions((hearing && hearing.profile) || {}, ap, 99);
          const byId = new Map(pool.map((q) => [q.qid, q]));
          qs = want.map((q) => byId.get(q)).filter(Boolean);
          const refused = want.filter((q) => !byId.has(q));
          if (!qs.length) {
            return json({ ok: false, reason: "名指しした設問は、いま送れない(上限3回・冷却3日・回答済みのいずれか)",
                          refused, askable_now: pool.map((q) => q.qid) });
          }
          if (refused.length) qs = qs.concat([]); // 送れるものだけ送る。断った分は下で返す。
          qs.refused = refused;
        } else {
          qs = AP.nextQuestions((hearing && hearing.profile) || {}, ap, Number(b.max) || 2);
        }
        if (!qs.length) return json({ ok: false, reason: "質問なし(完成度が十分か、全て送信済み)" });
        const r = await AP.sendQuestions(env, store, qs, "followup");
        if (!r.ok) return json({ ok: false, reason: r.reason }, 502);
        // 2026-08-24: 返事待ちの作り方が、ここと runDailyTick の二箇所にあった。
        //   二箇所にある同じ処理は、いつか片方だけ直る。実際、波(waves)を入れたとき
        //   この口だけ古い形のままで、ここから送った問いは消込の対象から外れていた。
        //   作るのは AP.pushWave 一箇所に寄せる。
        const atIso = new Date().toISOString();
        AP.pushWave(ap, qs, "followup", atIso);
        AP.noteLead(ap, qs);  // 2026-12-16 the next re-ask gets the next lead
        ap.asked = [...(ap.asked || []), ...qs.map((q) => ({ qid: q.qid, at: atIso, answered: false }))].slice(-50);
        ap.last_send_at = atIso;
        ap.unanswered_sends = (ap.unanswered_sends || 0) + 1;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/followup");
        return json({ ok: true, sent: qs.map((q) => q.qid), via: r.via,
                      refused: qs.refused && qs.refused.length ? qs.refused : undefined });
      }

      /* 2026-12-13 One custom question, written outside this repository.
         The question banks live in this public file, so a question that only one operator needs (a shop's
         permission for short posts about its answers, a price the shop agrees to publish) had no way to be
         sent. This route sends exactly one question whose text comes in the request body. The answer is
         settled like any other: it lands in profile.extra[qid] through the pending wave.
         The qid must start with q_x_ so it never collides with a bank qid, never counts toward completeness,
         and is never published by the page generator (generate.py reads only named bank qids).
         The same limits as named follow-ups: no resend while answered, at most 3 asks, 3 days between asks,
         and nothing while the store is handed to a person (needs_human). */
      if (path === "/admin/ask-custom" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const qid = safeStr(b.qid, 40);
        const text = safeStr(b.text, 600).trim();
        if (!/^q_x_[a-z0-9_]{2,32}$/.test(qid)) return json({ error: "qid must match q_x_[a-z0-9_]{2,32}" }, 400);
        if (text.length < 10) return json({ error: "text_too_short" }, 400);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ap = store.autopilot || {};
        if (ap.needs_human) return json({ ok: false, reason: "needs_human", needs_human: ap.needs_human }, 409);
        const extra0 = (hearing && hearing.profile && hearing.profile.extra) || {};
        if (extra0[qid]) return json({ ok: false, reason: "already_answered", at: (extra0[qid] && extra0[qid].at) || null }, 409);
        const askedFor = (ap.asked || []).filter((a) => a && a.qid === qid);
        if (askedFor.length >= 3) return json({ ok: false, reason: "asked_3_times" }, 409);
        const lastAt = askedFor.length ? Date.parse(askedFor[askedFor.length - 1].at || "") : NaN;
        if (Number.isFinite(lastAt) && (Date.now() - lastAt) < 3 * 86400000) return json({ ok: false, reason: "cooling_3_days" }, 409);
        if (b.dry_run === true) return json({ ok: true, dry_run: true, store_id: sid, qid, chars: text.length, asked_before: askedFor.length });
        const qs = [{ qid, text }];
        const r = await AP.sendQuestions(env, store, qs, "followup");
        if (!r.ok) return json({ ok: false, reason: r.reason }, 502);
        const atIso = new Date().toISOString();
        AP.pushWave(ap, qs, "custom", atIso);
        ap.asked = [...(ap.asked || []), { qid, at: atIso, answered: false, custom: true }].slice(-50);
        ap.last_send_at = atIso;
        ap.unanswered_sends = (ap.unanswered_sends || 0) + 1;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/ask-custom");
        return json({ ok: true, sent: [qid], via: r.via });
      }

      // フォーカス再判定
      if (path === "/admin/classify" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ap = store.autopilot || {};
        // 2026-08-25: focus は文字列でも配列でも受ける(望みが複数ある店のため。q_focus は「複数可」)。
        //   配列の先頭が主軸。無効キーと重複は落とす。1個だけ渡せば従来と同じ。
        const reqFocus = Array.isArray(b.focus) ? b.focus : (b.focus ? [b.focus] : []);
        const cleanFocus = [];
        for (const fk of reqFocus) if (AP.FOCUS_KEYS.includes(fk) && !cleanFocus.includes(fk)) cleanFocus.push(fk);
        if (cleanFocus.length) {
          ap.focus_primary = cleanFocus[0]; ap.focus_all = cleanFocus; ap.focus_via = "manual";
        } else {
          const f = await AP.classifyFocus(env, store, (hearing && hearing.profile) || null);
          ap.focus_primary = f.primary; ap.focus_all = f.all; ap.focus_via = f.via;
        }
        ap.completeness = AP.computeCompleteness((hearing && hearing.profile) || {}, ap).score;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/classify");
        return json({ ok: true, focus_primary: ap.focus_primary, focus_all: ap.focus_all, via: ap.focus_via, completeness: ap.completeness });
      }

      // 注意喚起を今すぐ送る(こんなことはありますか？)
      /* 2026-09-07 詰まった店を1手で戻す口。
         これまで「返事待ちを抱えすぎて人送りになった店」を戻す手段が、KV を手で書き換える
         ことしか無かった。今日で二度目である。手で JSON を書き換える作業は、
         隣の欄を巻き添えにする事故と一組で来る。だから狭い口をここに作る。
         することは三つだけ。人送りの印を外す。返事待ちを直近の波に絞る。無返答の数を戻す。
         asked(台帳)には手を触れない。答えたことにはしない。落ちた問いは後で聞き直せる。 */
      /* 2026-09-07 生成をやり直す口。
         これまで頁の生成が始まる道は「回答が取り込まれたとき」しか無かった。
         生成器の誤りを直しても、その店が次に返事をするまで、誤った頁が公開されたまま残る。
         実測: 加盟No.002 の頁に「ミネオトーヨー住器株式会社は加盟No.001」と出ていた。
         直したのに出し直せない、という状態を作らないための口である。
         判定はしない。門(GitHub Action 側の検証)は素通しにしない。ここは合図を出すだけ。 */
      if (path === "/admin/regenerate" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const rec = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const profile = (rec && rec.profile) || null;
        if (!profile) return json({ ok: false, reason: "この店にはヒアリングの中身がありません" }, 409);
        // 業種が決まっていない相手に型を当てはめない(triggerGeneration と同じ掟)。
        if (!store.industry && !profile.industry) {
          return json({ ok: false, reason: "業種が決まっていません。ここで建設として生成しません" }, 409);
        }
        const compNow = (store.autopilot && store.autopilot.completeness != null)
          ? store.autopilot.completeness
          : AP.computeCompleteness(profile, store.autopilot || {}).score;
        const genMin = Number(env.GEN_MIN_COMPLETENESS || 60);
        if (compNow < genMin && !b.force) {
          return json({ ok: false, reason: "完成度" + compNow + "%が基準" + genMin + "%未満です",
                        completeness: compNow, min: genMin }, 409);
        }
        // 出し直しの口は、二度押し止めを通せる。生成器を直した直後に叩くのが正しい使い方や。
        const gen = await triggerGeneration(env, profile, store, { force: !!b.force });
        await AP.activityAdd(env, { type: "regenerate",
          text: "頁の生成をやり直しました(" + sid + " 完成度" + compNow + "%)" });
        return json({ ok: true, store_id: sid, member_no: store.member_no || null,
                      completeness: compNow, gen });
      }

      if (path === "/admin/unstick" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const keepN = Math.max(1, Math.min(3, Number(b.keep_last_waves || 1)));
        const ap = store.autopilot || {};
        const before = {
          needs_human: ap.needs_human || null,
          unanswered_sends: ap.unanswered_sends || 0,
          pending_qids: (ap.pending && ap.pending.qids) || [],
          waves: (ap.pending && ap.pending.waves) ? ap.pending.waves.length : (ap.pending ? 1 : 0),
        };
        if (ap.pending) {
          const all = (ap.pending.waves && ap.pending.waves.length) ? ap.pending.waves
            : [{ qids: [...(ap.pending.qids || [])], texts: { ...(ap.pending.asked_texts || {}) },
                 sent_at: ap.pending.sent_at, kind: ap.pending.via || "followup" }];
          const keep = all.slice(Math.max(0, all.length - keepN));
          const dropped = all.slice(0, Math.max(0, all.length - keepN));
          if (dropped.length) {
            ap._waves_dropped = [...(ap._waves_dropped || []),
              { at: new Date().toISOString(), qids: dropped.flatMap((w) => w.qids || []), why: "admin/unstick" }].slice(-20);
          }
          const texts = {};
          for (const w of keep) Object.assign(texts, w.texts || {});
          /* 2026-12-14 sent_at follows the oldest kept wave, as the daily wave expiry already does.
             It kept the time of the oldest dropped wave, so a store unstuck on 2026-12-13 was still
             43 days old at the next tick, took the 28-day cap branch, and nothing was sent. */
          ap.pending = { ...ap.pending, waves: keep,
            qids: [...new Set(keep.flatMap((w) => w.qids || []))],
            asked_texts: texts, text: Object.values(texts).join("\n"),
            sent_at: (keep[0] && keep[0].sent_at) || ap.pending.sent_at };
        }
        if (ap.needs_human) delete ap.needs_human;
        ap.unanswered_sends = 0;
        // A human unstick restarts the nudge schedule (3/7/14/21 days, cap at 28) and clears the penalty.
        ap.unstuck_at = new Date().toISOString();
        ap.nudges = 0;
        ap.penalty = 0;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/unstick");
        await AP.activityAdd(env, { type: "unstick",
          text: "返事待ちの詰まりを解きました(" + sid + " 直近" + keepN + "波を残す)" });
        return json({ ok: true, store_id: sid, before, after: {
          needs_human: ap.needs_human || null,
          unanswered_sends: ap.unanswered_sends,
          pending_qids: (ap.pending && ap.pending.qids) || [],
          waves: (ap.pending && ap.pending.waves) ? ap.pending.waves.length : 0,
        } });
      }

      if (path === "/admin/nudge" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ap = store.autopilot || {};
        const qs = AP.nextQuestions((hearing && hearing.profile) || {}, ap, 1);
        const sentQs = qs.length ? qs : [{ qid: "q_trust", text: AP.QUESTION_BANK.q_trust.text }];
        const r = await AP.sendQuestions(env, store, sentQs, "nudge");
        if (!r.ok) return json({ ok: false, reason: r.reason }, 502);
        // 2026-08-19 patch55: nudge で実際に送った質問も asked に記録する。
        // 2026-08-19 patch63: ただし q_trust のフォールバックは数えない。数えると
        //   ASK_MAX=3 を食い潰して、その項目を恒久的に聞けなくする。
        const nudgeAt = new Date().toISOString();
        if (qs.length) ap.asked = [...(ap.asked || []), ...qs.map((q) => ({ qid: q.qid, at: nudgeAt, answered: false, via: "nudge" }))].slice(-50);
        // 2026-08-24: 催促で送った問いも返事待ちに積む(巡回側と同じ形にする)。
        if (qs.length) AP.pushWave(ap, qs, "nudge", nudgeAt);
        AP.noteLead(ap, qs);  // 2026-12-16 the next re-ask gets the next lead
        ap.last_send_at = nudgeAt;
        ap.nudges = (ap.nudges || 0) + 1;
        ap.unanswered_sends = (ap.unanswered_sends || 0) + 1;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/nudge");
        return json({ ok: true, via: r.via, nudges: ap.nudges });
      }

      // ヒアリングの立場を切り替える。
      // 2026-08-24: 契約済みでデータベース構築の期間中の相手は "onboarding"。
      //   返事待ちでも48時間おきに次を送り、3回続けて返事が無ければ人に回す。
      //   見込みの相手("prospect")は従来どおり。既定は prospect であり、
      //   ここを明示的に叩かないかぎり、誰の届き方も変わらない。
      if (path === "/admin/hearing-mode" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const mode = safeStr(b.mode, 20);
        if (mode !== "prospect" && mode !== "onboarding") {
          return json({ error: "mode は prospect か onboarding", got: mode }, 400);
        }
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const from = store.hearing_mode || "prospect";
        store.hearing_mode = mode;
        store.hearing_mode_at = new Date().toISOString();
        // 立場を変えたら、止まっていた印は外す。
        // 止めた理由は「その立場での回数」だったので、立場が変われば数え直す。
        const ap = store.autopilot || {};
        if (ap.needs_human) delete ap.needs_human;
        ap.unanswered_sends = 0;
        store.autopilot = ap;
        await AP.putStore(env, store, "admin/hearing-mode");
        await notify(env, "[Yakumo] hearing-mode: " + sid + " " + from + " -> " + mode);
        return json({ ok: true, store_id: sid, from, to: mode });
      }

      // 運用状態の全容
      if (path.startsWith("/admin/autopilot/") && request.method === "GET") {
        const sid = safeStr(decodeURIComponent(path.slice("/admin/autopilot/".length)), 60);
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store) return json({ error: "not_found" }, 404);
        const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
        const ap = store.autopilot || {};
        const comp = AP.computeCompleteness((hearing && hearing.profile) || {}, ap);
        return json({ ok: true, autopilot: ap, completeness: comp.score, missing: comp.missing, referral_count: await AP.refCount(env, store.member_no) });
      }

      // 重複ゼロ台帳
      if (path === "/admin/dedup-check" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        return json(await AP.dedupCheck(env, { slug: safeStr(b.slug, 160), title: safeStr(b.title, 300), body: String(b.body || "").slice(0, 30000) }));
      }
      if (path === "/admin/dedup-register" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        return json({ ok: true, ...(await AP.dedupRegister(env, b.items || [])) });
      }

      // ニュース(設定制・捏造ゼロ)
      if (path === "/admin/news" && request.method === "GET") return json(await AP.newsDigest(env));
      if (path === "/admin/news-refresh" && request.method === "POST") return json(await AP.newsRefresh(env));
      if (path === "/admin/news-sources" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const urls = (Array.isArray(b.urls) ? b.urls : []).map((u) => safeStr(u, 300)).filter((u) => u.startsWith("https://")).slice(0, 5);
        await env.HS_HEARING_KV.put("news:sources", JSON.stringify(urls));
        return json({ ok: true, sources: urls });
      }

      // 活動フィードへの外部記録(GitHub Actionの公開コールバック用)
      if (path === "/admin/activity" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        await AP.activityAdd(env, { type: safeStr(b.type, 30) || "note", member_no: safeStr(b.member_no, 20), text: safeStr(b.text, 200) });
        return json({ ok: true });
      }

      // SNS下書き(コピペ投稿用)
      if (path === "/admin/sns-drafts" && request.method === "POST") {
        const events = await AP.activityList(env, 10);
        return json({ ok: true, drafts: AP.snsDrafts(events) });
      }

      // 日次処理の手動実行
      if (path === "/admin/tick" && request.method === "POST") {
        const log = await AP.runDailyTick(env, { listAllStores, triggerGeneration });
        return json({ ok: true, log });
      }

      // 保全エージェント弐号の単独実行(内臓検診のみ)
      if (path === "/admin/selfheal" && request.method === "POST") {
        const report = await AP.selfHeal(env, await listAllStores(env));
        return json({ ok: true, report });
      }
      // 2026-08-19 patch45: 証拠監査の結果。いつでも読める。
      if (path === "/admin/selfcheck" && request.method === "GET") {
        const stores = await listAllStores(env);
        return json(await AP.selfCheck(env, stores));
      }
      if (path === "/admin/selfcheck/last" && request.method === "GET") {
        return json({ ok: true, report: (await env.HS_HEARING_KV.get("selfcheck:last", "json")) || null });
      }

      // 壱号が読む詳細レポート(修復済み一覧と未解決課題)
      if (path === "/admin/guardian" && request.method === "GET") {
        const g = (await env.HS_HEARING_KV.get("guardian:last", "json")) || null;
        return json({ ok: true, report: g });
      }

      // 旧レコードにトークンを後付け(No.001対応)
      if (path === "/admin/link-token" && request.method === "POST") {
        let b; try { b = await request.json(); } catch (_e) { return json({ error: "bad_json" }, 400); }
        const sid = safeStr(b.store_id, 40);
        const tok = safeStr(b.token, 60).replace(/[^A-Za-z0-9_-]/g, "");
        const store = await env.HS_HEARING_KV.get("store:" + sid, "json");
        if (!store || !tok) return json({ error: "not_found_or_bad_token" }, 404);
        store.token = tok;
        await AP.putStore(env, store, "admin/link-token");
        const existing = await env.HS_HEARING_KV.get("htok:" + tok, "json");
        if (!existing) await env.HS_HEARING_KV.put("htok:" + tok, JSON.stringify({ store_id: sid, member_no: store.member_no, company: store.company, created_at: new Date().toISOString() }));
        return json({ ok: true, store_id: sid, token: tok });
      }

      return json({ error: "unknown_admin_route" }, 404);
    }

    // ルート案内
    if (path === "/") return json({ server: SERVER.name, mall: MALL_URL, mcp: url.origin + "/mcp", agent_card: url.origin + "/.well-known/agent-card.json" });

    return json({ error: "not_found" }, 404);
  },

  // AUTOPILOT: 日次cron(wrangler.jsonc triggers.crons)。巡回して追撃質問・注意喚起・ニュース更新を自動実行。
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const log = await AP.runDailyTick(env, { listAllStores, triggerGeneration });
        // patch39: 件数だけでは誰を追えばよいか分からない。待っている相手を名前と日数で出す。
        let waiting = "";
        try {
          const stores = await listAllStores(env);
          const nowMs = Date.now();
          const lines = [];
          for (const s of stores) {
            const ap = s.autopilot || {};
            if (!ap.pending || !ap.pending.sent_at) continue;
            const d = Math.floor((nowMs - Date.parse(ap.pending.sent_at)) / 86400000);
            lines.push("  " + (s.company || s.store_id) + " " + d + "日待ち 催促" + (ap.nudges || 0) + "回 完成度" + (ap.completeness == null ? "?" : ap.completeness));
          }
          if (lines.length) waiting = "\n返事待ち:\n" + lines.join("\n");
        } catch (_e) {}
        // 2026-08-19 patch45: 証拠監査で落ちた項目があれば必ず載せる。全部通っていれば静か。
        let alarms = "";
        try {
          const sc = log.selfcheck;
          if (sc && !sc.pass) {
            alarms = "\n\n証拠監査で落ちた項目:\n" +
              sc.checks.filter((c) => !c.ok).map((c) => "  " + c.id + " : " + c.detail).join("\n");
          }
        } catch (_e) {}
        // 2026-09-15: 機械が手を引いた店(needs_human)と、返事が 14 日以上止まっている onboarding の店を、
        //   名前と日数で並べる。「返事待ち」は pending のある店しか出ず、001 のように pending が空で
        //   needs_human だけ立った店は一行も出なかった。人が電話をかける名簿は、毎日目に入る所に置く。
        let roster = "";
        try {
          const stores2 = await listAllStores(env);
          roster = AP.formatRoster(AP.humanRoster(stores2, Date.now()));
        } catch (_e) {}
        await notify(env, "[Yakumo AUTOPILOT] 日次巡回 完了: " + JSON.stringify({ checked: log.checked, sent: log.sent.length, nudged: log.nudged.length, penalized: log.penalized.length }).slice(0, 400) + waiting + roster + alarms);
      } catch (e) {
        await notify(env, "[Yakumo AUTOPILOT] 日次巡回 エラー: " + String(e).slice(0, 200));
      }
    })());
  },

  // Cloudflare Email Routing の宛先ワーカー。堤さんがメールで返信してきた分を安全網として吸い取る。
  // 方針(TOshi確定): 構造化 -> 関所(必須項目チェック + 下流 validate.py) -> 通れば自動公開 / 落ちたら通知。
  async email(message, env, _ctx) {
    try {
      const subject = (message.headers && message.headers.get("subject")) || "";
      const resolved = await resolveStoreFromEmail(env, message);
      if (!resolved) {
        // どの店にも紐づかない = 自動処理しない(fail-closed)。通知だけして手動判断に回す。
        await notify(env, "[Yakumo] 未紐づけのメール受信。from=" + (message.from || "?") + " subj=" + subject);
        return;
      }
      const store = await env.HS_HEARING_KV.get("store:" + resolved.store_id, "json");
      const raw = await readRaw(message);
      const text = extractPlainBody(raw);
      // 生返信は必ず保存(監査・手動フォールバック用)。時刻はDate.now()で一意化。
      await env.HS_HEARING_KV.put("emailreply:" + resolved.store_id + ":" + Date.now(), JSON.stringify({ from: message.from, subject, text, at: new Date().toISOString(), via: resolved.via }));

      // 2026-08-25: メール(Email Routing)も入口共通の窓口(handlePartnerInbound)に通す。
      //   質問を回答として取り込まない。金額は大賀へ。切り分け不能・必須不足・質問の
      //   通知は窓口の中で出る。メールに即時の返信路は無いので、自動返信はしない
      //   (堤さんの安全網はそのまま。返すべき返信があれば通知を見て人が返す)。
      const outcome = await handlePartnerInbound(env, resolved.store_id, store, text, "email");
      if (outcome.kind === "answer" && outcome.res && outcome.res.ok) {
        await notify(env, "[Yakumo] メール返信を自動構造化→生成トリガー: " + ((store && store.company) || resolved.store_id) + " via " + resolved.via + " / dispatch=" + JSON.stringify(outcome.res.gen));
      }
    } catch (e) {
      await notify(env, "[Yakumo] email handler error: " + String(e).slice(0, 120));
    }
  },
};

// 2026-10-13 (issue #13). putStore throws store_read_failed when it cannot re-read the saved store (it writes
// nothing). A request that reaches that answers 503 with the code, not a bare 500, so the caller can retry.
export default {
  async fetch(request, env, ctx) {
    try { return await worker.fetch(request, env, ctx); } catch (e) {
      if (e && e.code === "store_read_failed") {
        console.error("[hs-hearing] store_read_failed: " + e.key + " could not be read; nothing written");
        return json({ ok: false, error: "store_read_failed" }, 503);
      }
      // 2026-10-13 (concurrency audit H2 / H3). The per store Durable Object did not answer or refused: nothing was
      // written to store:<sid> or hearing:<sid>. 503 so the caller can retry; never a plain KV put instead.
      if (e && e.code === "rmw_failed") {
        console.error("[hs-hearing] rmw_failed: " + e.key + " " + e.why + "; nothing written");
        return json({ ok: false, error: "rmw_failed", key: e.key }, 503);
      }
      throw e;
    }
  },
  scheduled: (event, env, ctx) => worker.scheduled(event, env, ctx),
  email: (message, env, ctx) => worker.email(message, env, ctx),
};

// Durable Object の class は entry から export しとかんと wrangler が見つけられん。
export { DispatchGateDO } from "./dispatch_do.js";
