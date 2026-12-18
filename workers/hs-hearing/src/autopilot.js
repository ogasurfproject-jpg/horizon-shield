/**
 * Yakumo AUTOPILOT : 加盟店 自動運用エージェント
 *
 * 役割(設計書 tools/yakumo/AUTOPILOT_DESIGN.md):
 *  - 厳格・満遍ないヒアリング: 完成度を計算し、足りない所だけを自動で追撃質問(同じ質問は上限3回・間隔 3日)
 *  - フォーカス判定: 各店が求めるもの(人材確保/案件獲得/施主集客/加盟店募集/認知)を見極め生成に渡す
 *  - 注意喚起とペナルティ: 放置には質問で喚起→改善なければ表示ランクを一時降下(KIRAスコア自体は不改変)
 *  - 重複ゼロ: 公開コンテンツの指紋台帳(simhash)で近似重複も拒否
 *  - 認知ループ: 活動フィード / 紹介カウント / SNS下書き
 *  - ニュース: KV設定のRSSのみ取得(捏造ゼロ・未設定なら黙ってスキップ)
 *
 * 恒久ルール: fail-closed。金額は施主向けに出さない。KIRAスコアは改変しない(rank_scoreを別に持つ)。
 */

/* ------------------------------ 小道具 ------------------------------ */
const S = (v, max = 400) => (v == null ? "" : String(v)).slice(0, max);
const now = () => new Date().toISOString();
const days = (ms) => ms / 86400000;

import * as IND from "./industry.js";
import * as VIS from "./visibility.js";
import * as PII from "./pii.js";
import * as RMW from "./rmw.js";

// 2026-08-19 patch51. 「検証済み」と言うために、実際に監査する見積の最低本数。
// 1本は業者を測ったことにならない。1本の書類を測っただけになる。
// 分母の無いスコアは出さない。この本数は公開ページとMCPの応答にも必ず出る。
// 変えるならこの1行。
export const MIN_AUDIT_ESTIMATES = 3;

/* 2026-09-07 打ち切ってはいけない問い。
   nextQuestions は ASK_MAX=3 回で問いを打ち切る。見込みの相手を追い回さないための数で、
   そこは正しい。だが q_estimates だけは意味が違う。実見積が MIN_AUDIT_ESTIMATES 本
   揃わなければ KIRA の自動採点も verified 化も永久に始まらない(scoreEstimates の
   enoughEvidence、hearing.js の auto-score)。つまりこれは「あれば良い情報」ではなく、
   売った物の分母である。
   実測 2026-09-07: hs-partner-001 は q_estimates を 3 回聞いて打ち止め、
   estimates_for_audit は 0 本のまま。機械はもう二度と聞かない状態だった。
   打ち切らない代わりに、間隔を 3 日から RETRY_COOL_D 日へ延ばし、文面も変える。
   同じ文を 4 回送るのは熱心ではなく、聞こえていないだけである。 */
/* 2026-11-04 打ち切らない問いを 6 つにした。どれも 4 回目以降は LAST_RESORT_TEXT の
   言い換えで聞く。言い換えの無い問いをここに足すと、同じ文が 14 日おきに届き続ける。
   足すときは LAST_RESORT_TEXT にも同じ qid を足す(deadlock_test の D が確かめる)。 */
export const NEVER_GIVE_UP = ["q_estimates", "q_faqs", "q_cases", "q_areas", "q_ai_summary", "q_ai_found"];
export const RETRY_COOL_D = 14;
// 2026-11-09 望みの頁が空のまま打ち切られた設問を、4 回目から聞き直すときの前置き。
export const FOCUS_RETRY_LEAD = "以前にもお尋ねした問いです。御社のご希望の「%s」の頁がまだ空のため、もう一度だけお願いします。分かるところだけ、一言でも構いません。\n";
export const FOCUS_LABEL_JA = { recruit: "人材募集", leads: "案件の獲得", homeowners: "お客様からの相談", franchise: "協力店・加盟店の募集", brand: "認知度" };
export const LAST_RESORT_TEXT = {
  q_estimates: "検証を進めるために、実際の見積もりが3本必要です。今はまだ0本のため、御社の値付けを測る土台がありません。写真でも、PDFでも、手書きのメモでも構いません。工種と概算金額だけでも助かります。金額は一切公開しません。公開するのは『何本見て検証したか』という本数だけです。",
  q_faqs: "お忙しいところ恐れ入ります。1つだけで構いません。最近お客様に聞かれたことを、聞かれた言葉のまま教えてください。答えは、いつもの話し方で結構です。",
  q_cases: "最近の工事を1件、題名だけで構いません(例: 平塚市 戸建て 窓交換)。写真があれば、一緒にいただけると助かります。",
  q_areas: "対応できる市区町村を、思いつく限り教えてください。お客様は地名で探すので、多いほど見つけてもらえます。",
  q_ai_summary: "御社を知らない方に、一言で何と説明しますか。10秒で言える形で結構です。",
  q_ai_found: "最近のお客様は、どうやって御社を見つけてくれましたか。紹介、検索、看板など、思い出せる1件で結構です。",
};

// 2026-08-20 reply-resets-cooldown. 追撃質問の門は二つある。
// 門B(時間)だけを見ていた頃、答えている相手が三日以上止められていた。実測は下の分岐に書いた。
export const FOLLOWUP_COOLDOWN_H = 72; // 門B: 無反応の相手を急かさないための待ち
export const REPLY_GATE_FLOOR_H = 6;   // 門A: 返事が来ていても、これより短い間隔では送らない

/* 2026-08-24 ヒアリングの立場。加盟店ごとに違う。
   "prospect"   … 見込みの相手。返事が無いのに問いを重ねない。従来どおり。
   "onboarding" … 契約済みで、データベース構築の期間中。
                  ヒアリングそのものが納品物なので、返事待ちでも問いを止めない。

   なぜ分けるか (2026-08-24、稼働中のコードに実際の値を入れて回した結果):
     訪問看護のあっぷす様は 8/23 21:17 に2問送って返事待ちである。
     追撃の枝は !ap.pending を要求するので通らない。
     催促は 3・7・14・21日目に1問ずつ、そのあと打ち切り。
     つまり「算定要件データベースを厚くする8問」は、返事が1通も来なければ
     最長28日ゼロのままになる。運用開始は10月1日である。

     この上限は、見込みの相手を急かさないために置いた。そこは正しい。
     だがあっぷす様は契約済みで、このヒアリング自体が売った物である。
     同じ数字を両方に当てれば、どちらかが必ず間違う。

     代わりに、送り続ければよいわけでもない。3回続けて返事が無ければ、
     機械は下がって人に回す。答えない相手に機械が同じ調子で送り続けるのは、
     熱心なのではなく、聞こえていないだけである。 */
export const ONBOARDING_GAP_H = 48;         // 返事待ちのまま次を送るまでの最短間隔
export const ONBOARDING_MAX_UNANSWERED = 3; // 続けてこれだけ返事が無ければ、送信をやめて人に回す
/* 2026-09-07 波の寿命。soft pending だけ7日で失効させ、通常の波には失効を置かなかった。
   結果、一度立った返事待ちは相手が答えるまで永久に残り、追撃の門(!ap.pending)を塞ぎ続ける。
   実測: hs-partner-001 は 8/21 の波を 17 日抱えたまま、巡回は 9/4・9/5・9/6 と走って
   一通も出せていない。hs-partner-002 は 6 問を抱えて 9/1 から無送信。
   答えの返らない問いを永久に握るより、落として次を聞くほうが会話は続く。
   落としても asked(台帳)には残る。答えたことにはしない。 */
export const WAVE_TTL_D = 10;
/* 2026-09-07 返事待ちで抱える波の上限。
   pushWave は波を足すだけで、落とす所が無かった。onboarding は48時間ごとに2問送るので、
   相手が黙っている間に 2 → 4 → 6 → 8 と積み上がる。
   実測: hs-partner-002 は 8 問を抱え、届いた1通を8問のどれに当てるか決められず
   (needs_human "1通の返事をどの設問に当てるか決められない") 止まった。
   8問を1通で送れば、返事が切り分け不能になるのは当たり前で、これは相手の落ち度ではない。
   だから聞く側が抱える数を絞る。古い波から落とし、直近 PENDING_MAX_WAVES 群だけを持つ。
   落とした問いは asked(台帳)に残る。答えたことにはしないので、間隔を置いて聞き直せる。 */
export const PENDING_MAX_WAVES = 2;
/* 2026-09-10 一度に訊く数。
   9/7 に波の数を 2 に絞った。それでも 2問x2波 = 4問が開き、届いた1通は
   どの設問への答えか決められず、また人送りになった(hs-partner-001、9/10 07:49)。
   切り分けの仕組みには、番号無しの散文でも当てられる道が一つだけある。
   いちばん新しい波が1問のときだけ通る道(recent_wave)である。
   2問ずつ送るかぎり、その道は永久に閉じている。
   人は、まとめて訊かれたことに、まとめて一言で答える。それが普通である。
   ならば訊く側が一問ずつにする。1回に1問、開いている波は最大2問。
   進みは遅くなるが、2問ずつ送って一つも当てられないより速い。 */
export const ASK_PER_SEND = 1;
// 2026-12-14 lead put before a re-asked question, so the same text is not sent again unchanged.
export const REASK_LEAD = "以前にもお尋ねした件です。分かる範囲だけ、または「分からない」の一言でも助かります。\n";
/* 2026-12-16 the re-ask lead changes from one send to the next (autopilot.lead_seq counts the sends
   that carried one), so a store that is asked again and again does not get the same first line twice
   in a row. The first entry is REASK_LEAD, so a store that never had a lead sees what 12-14 wrote. */
export const REASK_LEADS = [
  REASK_LEAD,
  "前にもお送りした問いを、改めてお送りします。一言だけでも構いません。\n",
  "まだお返事をいただいていない問いです。思い当たる範囲で結構です。\n",
  "重ねてのお尋ねで恐れ入ります。単語や箇条書きだけのお返事でも大丈夫です。\n",
  "先日の問いを、もう一度置いておきます。お手すきの時に、短くで結構です。\n",
  "お忙しいところ失礼します。以前お尋ねした件を、覚えている範囲で教えてください。\n",
  "以前の問いの続きです。正確でなくても、だいたいの所で助かります。\n",
  "再度のお尋ねです。一部だけのお返事でも、そのまま反映します。\n",
];
export function reaskLead(ap) {
  const n = Math.max(0, Number((ap && ap.lead_seq) || 0));
  return REASK_LEADS[n % REASK_LEADS.length];
}
// Called after a send that went out: counts the send if one of its questions carried a re-ask lead.
export function noteLead(ap, qs) {
  if (ap && (qs || []).some((q) => q && q.lead)) ap.lead_seq = (Number(ap.lead_seq) || 0) + 1;
}
/* 2026-12-16 keep asking (TOshi, 2026-12-14: do not stop, keep nudging). A per store flag, off by
   default: env.KEEP_ASKING_STORES lists the store ids, separated by commas or spaces. For a listed store:
     - three unanswered sends do not hand the store to a human; a hand-off mark that came only from
       that rule is taken off, other hand-off marks (an answer that could not be matched, estimates
       that a person must read) stay;
     - one question every KEEP_GAP_H hours, counted from the last send, whether a reply is pending or not.
       The daily cron runs once a day, so 47 h means every second tick even when a tick starts early;
     - a question that hit the three-ask limit is not dropped: it comes back after RETRY_COOL_D days
       like the never-give-up questions, and every re-ask carries the rotating lead;
     - when every question is cooling down, nothing is sent that day (no stand-in question such as
       q_trust, which would repeat the same words); the tick logs it and looks again the next day.
   Stores not listed behave exactly as before. */
export const KEEP_GAP_H = 47;
// Shown on /health, so a GET can tell this code is the one running.
export const ASK_CADENCE_MARK = "keep-asking-20261216";
function keepList(env) {
  return String((env && env.KEEP_ASKING_STORES) || "").split(/[\s,]+/).filter(Boolean);
}
export function keepAsking(env, sid) {
  return !!sid && keepList(env).indexOf(String(sid)) >= 0;
}
export function keepAskingCount(env) {
  return new Set(keepList(env)).size;
}
export function hearingMode(store) {
  return (store && store.hearing_mode === "onboarding") ? "onboarding" : "prospect";
}

/* 2026-08-24 送った一群(波)を、返事待ちに積む。
   これまで返事待ちは1群しか持てなかった。催促で送った1問は ap.asked には残るが
   返事待ちには載らず、その答えが誰のものかは、どこにも書かれていなかった。
   人は、いま届いた文面に番号で答える。だから群のまま持つ。
   いちばん古い送信時刻は動かさない。催促の時計はそこから数えている。 */
export function pushWave(ap, qs, kind, at) {
  const wave = { qids: qs.map((q) => q.qid),
                 texts: Object.fromEntries(qs.map((q) => [q.qid, q.text])),
                 sent_at: at, kind: kind };
  const p = ap.pending;
  if (!p) {
    ap.pending = { qids: [...wave.qids], text: qs.map((q) => q.text).join("\n"),
                   asked_texts: { ...wave.texts }, sent_at: at, via: kind,
                   waves: [wave] };
    return ap.pending;
  }
  const before = (p.waves && p.waves.length) ? p.waves
    : [{ qids: [...(p.qids || [])], texts: { ...(p.asked_texts || {}) },
         sent_at: p.sent_at, kind: p.via || "followup" }];
  const all = [...before, wave];
  // 抱えすぎない。古い波から落とす(落とすのは返事待ちの席であって、台帳ではない)。
  const keep = all.length > PENDING_MAX_WAVES ? all.slice(all.length - PENDING_MAX_WAVES) : all;
  if (keep.length !== all.length) {
    const dropped = all.slice(0, all.length - keep.length);
    ap._waves_dropped = [...(ap._waves_dropped || []),
      { at: at, qids: dropped.flatMap((w) => w.qids || []), why: "抱えすぎ" }].slice(-20);
  }
  const texts = {};
  for (const w of keep) Object.assign(texts, w.texts || {});
  p.waves = keep;
  p.qids = [...new Set(keep.flatMap((w) => w.qids || []))];
  p.asked_texts = texts;
  p.text = Object.values(texts).join("\n");
  // sent_at は動かさない。催促の時計(3/7/14/21日)はここから数えている。
  // 波を落としたからといって時計を巻き戻すと、催促が永久に遅れ続ける。
  return p;
}

/* ------------------------------ 店の書き込み ------------------------------ */
/* 2026-08-24 asked が消えた件への手当て。

   実測: あっぷす様(kira-wbbk99p9)の記録に、8/23 21:17 に2問送った返事待ちが
   立っているのに、送信履歴(asked)が0件、という状態を見つけた。
   送った事実は pending に残り、送った履歴は消えていた。

   どの経路で消えたかは、まだ特定できていない。
   店のレコードは、読んでから書くまでの間に AI の呼び出しを挟む経路が複数ある。
   その間に巡回が同じ店を書けば、あとから書いたほうが丸ごと勝つ。
   KV に取引は無いので、読み書きの competition はいつでも起こりうる。

   分からないまま二つのことをする。

   1) asked は台帳である。台帳は増えるだけで、減らない。
      書き込みの直前に保存側を読み、asked を合併する。
      これで、どの経路が競り勝っても asked は消えない。
      原因を特定していなくても、結果は防げる。

   2) 誰が最後に書いたかを残す。_writes に (いつ・どこから) を積む。
      さらに、保存側により新しい返事待ちが立っているのに、こちらが
      それを持たないまま書こうとしたら、その事実を _pending_overwritten に残す。
      直さない。直すと、消込(返事が来て pending を消す)まで巻き戻してしまう。
      名前を残せば、次に起きたときに経路が分かる。
      分からないものを、分かったふりで直さない。 */
function askedKey(a) {
  return String((a && a.qid) || "") + "|" + String((a && a.at) || "");
}

export function mergeAsked(saved, incoming) {
  const out = new Map();
  for (const a of (saved || [])) if (a && a.qid) out.set(askedKey(a), a);
  for (const a of (incoming || [])) {
    if (!a || !a.qid) continue;
    const k = askedKey(a);
    const prev = out.get(k);
    // 同じ (qid, 送った時刻) なら、情報の多いほう(返事の印がついているほう)を残す。
    if (!prev || (a.replied_at && !prev.replied_at)) out.set(k, { ...(prev || {}), ...a });
  }
  const rows = [...out.values()];
  rows.sort((x, y) => String(x.at || "").localeCompare(String(y.at || "")));
  return rows.slice(-50);
}

// 2026-10-13 (issue #13). Three outcomes for a JSON read from HS_HEARING_KV: { value } when found, { absent: true }
// when KV has no such key, { failed: true } when the read threw (a KV error, or a stored value that would not parse).
// A failed read is not "no record": the callers below write nothing on { failed }.
export async function readJsonKey(env, key) {
  let v;
  try { v = await env.HS_HEARING_KV.get(key, "json"); } catch (_e) { return { failed: true }; }
  if (v == null) return { absent: true };
  return { value: v };
}

// The error putStore throws when it cannot read the saved store. code store_read_failed; nothing was written.
export function storeReadFailed(key) {
  const e = new Error("store_read_failed: " + key);
  e.code = "store_read_failed";
  e.key = key;
  return e;
}

export async function putStore(env, store, by) {
  const sid = store && store.store_id;
  if (!sid) throw new Error("putStore: store_id がありません");
  store.autopilot = store.autopilot || {};
  // 2026-10-13 (concurrency audit H2). 読む・合併する・書く を rmw.js の store.put に出し、店ごとの Durable Object
  // の中で順番に動かす。合併の規則(台帳の引き継ぎ、pending / needs_human の三方合併)は rmw.js の mergeStoreWrite。
  // 保存側が読めん時は、これまで通り store_read_failed を投げて何も書かん(request は 503、日次の巡回はその店を飛ばす)。
  // 関所が答えん時は rmw_failed を投げて何も書かん。KV に直接書く逃げ道は無い(関所が無い単体試験だけ、直接)。
  const r = await RMW.updateStore(env, sid, "store.put", { store, by: String(by || "?") });
  if (r && r.record) RMW.syncInto(store, r.record);
  return store;
}

/* ------------------------------ 質問バンク ------------------------------ */
// qid は恒久固定。同じ qid は二度と送らない(asked台帳)。
export const QUESTION_BANK = {
  // 基本(全店)
  q_focus:      { w: 5,  text: "Yakumoの運用で、いちばん叶えたいことはどれですか？(複数可)\n1 人材確保(職人・スタッフ採用)\n2 案件・元請けの獲得\n3 施主からの直接相談を増やす\n4 協力店・パートナー店の募集\n5 会社の認知度アップ\n番号か言葉でそのままご返信ください。" },
  q_areas:      { w: 10, text: "対応エリアを市区町村名で、思いつく限り挙げてください(例: 長久手市, 名古屋市名東区, 日進市 ...)。施主はこの地名で探します。" },
  q_strengths:  { w: 15, text: "工種ごとの強み・こだわりを具体的に教えてください。使う塗料や工法、標準の保証年数、施工の手順で必ず守っていることなど(例: 外壁は無機塗料が標準。3回塗り徹底、10年保証)。" },
  q_faqs:       { w: 15, text: "施主さんからよく聞かれる質問と、その答えを3つほど教えてください(例: Q 外壁塗装に適した季節は？ A ...)。そのままFAQページの素材になります。" },
  q_estimates:  { w: 10, text: "実際の見積もり例をあと3件以上お願いします(工種・概算金額・内訳の要点)。適正診断(KIRA)にだけ使い、金額は一切公開しません。公開するのは『見積を何本見て検証したか』という本数だけです。1本では御社の値付けを測ったことにならないため、本数を確保してから検証に進みます。" },
  q_trust:      { w: 10, text: "信頼の裏づけになる実績を教えてください。施工実績数、資格(技能士など)、受賞歴、加盟団体、創業年数、アフター点検の体制など。" },
  q_contact:    { w: 5,  text: "施主対応の連絡先(電話かメール)と、対応時間・定休日を教えてください。" },
  q_license:    { w: 5,  text: "建設業許可番号(お持ちであれば)を教えてください。掲載すると信頼度が上がります。" },
  q_story:      { w: 5,  text: "創業の経緯や、地域への想いをひとことお聞かせください。AIがあなたの会社を語るときの芯になります。" },
  q_cases:      { w: 5,  text: "代表的な施工事例を2〜3件、題名だけでも教えてください(例: 長久手市 築20年戸建て 外壁+屋根塗装)。金額は不要です。" },
  // フォーカス別(判明後に出す)
  recruit: {
    q_recruit_roles:   { w: 4, text: "採用で募集したい職種と人数を教えてください(例: 塗装職人2名、現場管理1名)。経験年数の目安もあれば。" },
    q_recruit_terms:   { w: 3, text: "待遇や働き方の特徴を教えてください(社会保険、資格取得支援、週休、直行直帰の可否など)。求職者が一番見る所です。" },
    q_recruit_culture: { w: 3, text: "現場の雰囲気や教育方針をひとことで(例: 未経験は先輩と2人1組で1年)。" },
    q_recruit_growth:  { w: 3, text: "未経験者の受け入れ可否と、入社後に身につく資格・技術を教えてください(例: 未経験可、先輩と2人1組で1年、施工技能士の取得支援あり)。" },
  },
  leads: {
    q_leads_types:     { w: 4, text: "受けたい案件の種類と規模を教えてください(例: 外壁塗装 30〜60坪、公共は不可、など)。" },
    q_leads_capacity:  { w: 3, text: "月に受け入れ可能な件数と、対応できる距離(車で何分圏など)を教えてください。" },
    q_leads_partners:  { w: 3, text: "元請け・協力業者としての経験があれば教えてください(取引年数、対応した工事の種類など)。" },
  },
  homeowners: {
    q_home_cases:      { w: 4, text: "施主向けに見せたい施工事例を2〜3件(before/afterの様子を言葉で)。" },
    q_home_warranty:   { w: 3, text: "保証とアフターの内容を教えてください(年数、点検頻度、対象)。" },
    q_home_policy:     { w: 3, text: "見積もりの出し方で心がけていることを教えてください(内訳の見せ方、追加費用の扱いなど)。金額そのものは公開しません。" },
    q_home_makers:     { w: 4, text: "対応できる主要メーカー・ブランドと、御社が特に得意とする工法・仕様を教えてください(例で構いません)。" },
    q_home_subsidy:    { w: 3, text: "使える補助金・助成金があれば、申請サポートの有無と対応できる制度を教えてください(なければ「なし」で構いません)。" },
  },
  franchise: {
    q_fr_target:       { w: 4, text: "どんな協力店・パートナー店と組みたいですか(地域、工種、規模感)。" },
    q_fr_terms:        { w: 3, text: "パートナー募集の条件があれば教えてください(対応エリア分担、紹介の流れなど)。" },
    q_fr_support:      { w: 3, text: "組んだ相手に提供できるサポートは何ですか(資材調達、教育、営業支援など)。" },
  },
  brand: {
    q_brand_media:     { w: 4, text: "メディア掲載・受賞・表彰があれば教えてください(媒体名と年)。" },
    q_brand_community: { w: 3, text: "地域活動や社会貢献があれば教えてください(祭りの協賛、学校の修繕ボランティアなど)。" },
    q_brand_message:   { w: 3, text: "会社として一番伝えたいメッセージをひとことで。" },
  },
};
/* ------------------------------ AIモデルの綱 ------------------------------ */
// Workers AI のモデルは予告のうえ提供終了になる。1本に賭けると、その日に顧客対応が止まる。
// 2026-05-30 に llama-3.1/3/2 系が終了し、実際に止まった。二度目は無い形にする。
// 上から順に試し、最初に応答したものを使う。env.LLM_MODEL が設定されていればそれを優先。
export const ENRICH_GAP_D = 6;          // 反応のある店へ次を送るまでの最短日数
export const ENRICH_MAX_GAP_D = 30;     // 無反応が続いても、ここまで広げて固定(止めはしない)
export const ENRICH_MIN_COMPLETENESS = 60;
export const ENRICH_COOL_D = 90;        // 同じエンリッチ設問を再び訊くまでの間隔
export const DEADLINE_DAYS = 5;         // 送信文に添える「〜までに」の目安日数
// 2026-09-25 継続エンリッチ: 基礎が埋まった後も AI 引用の材料を1問ずつ集め続ける。
//   採点(完成度・検証)には入れない。狙いは公開できる FAQ 素材を増やし AI 引用を増やすこと。
export const ENRICH_BANK = {
  q_en_recent:      "直近で完了した工事を1件、差し支えない範囲で教えてください(工種・地域・築年数・工夫した点)。そのまま御社の事例ページの素材になります。",
  q_en_season:      "今の季節に施主さんへ伝えたいこと、注意してほしいことはありますか(例: 梅雨前の点検、夏場の塗装の乾き)。",
  q_en_mistake:     "施主さんがやりがちな失敗や、業者選びで気をつけてほしい点を1つ教えてください。AIが施主に助言するときの芯になります。",
  q_en_material:    "最近こだわって使っている材料や工法があれば、名前と選ぶ理由を教えてください。",
  q_en_price:       "「なぜこの金額になるのか」を施主に説明するとき、いつも伝えていることはありますか(金額そのものは公開しません)。",
  q_en_beforeafter: "印象に残っているビフォーアフターを1件、言葉で教えてください(どんな状態が、どう変わったか)。",
  q_en_area:        "対応エリアの中で、特に依頼が多い地域や、その地域ならではの傾向があれば教えてください。",
  q_en_maintain:    "工事のあと、長持ちさせるために施主さんへ伝えているお手入れはありますか。",
  q_en_question:    "この1か月で施主さんから受けた質問で、印象に残ったものはありますか。その答えも添えてください。",
  q_en_choose:      "御社に頼むと他社と何が違うか、施主さんに一言で伝えるとしたら何と言いますか。",
  q_en_trouble:     "現場でよくあるトラブルと、御社がそれをどう防いでいるかを1つ教えてください。",
  q_en_tool:        "見積もりや現場管理で使っている道具・仕組みで、施主さんに安心してもらえる工夫はありますか。",
};

// 2026-09-25 継続エンリッチの答えを、施主向けの FAQ として公開するための問い(qid は ENRICH_BANK と同じ)。
//   ENRICH_BANK は加盟店への問いかけ、こちらは施主が読む問い。
export const ENRICH_FAQ_Q = {
  q_en_recent:      "最近はどんな工事をしていますか？",
  q_en_season:      "今の季節、住まいで気をつけることは？",
  q_en_mistake:     "リフォームや業者選びで失敗しないためのポイントは？",
  q_en_material:    "どんな材料や工法を使っていますか？",
  q_en_price:       "見積もりの金額はどのように決まりますか？",
  q_en_beforeafter: "工事でどのように変わりますか？(施工前後の例)",
  q_en_area:        "どの地域の依頼が多いですか？",
  q_en_maintain:    "工事のあと、長持ちさせるお手入れは？",
  q_en_question:    "施主さんからよく受ける質問と、その答えは？",
  q_en_choose:      "ほかの会社と何が違いますか？",
  q_en_trouble:     "工事でよくあるトラブルと、その防ぎ方は？",
  q_en_tool:        "安心して任せられるための工夫はありますか？",
};
export const ENRICH_FAQ_MAX = 5;
// profile.extra に入った継続エンリッチの答えを、公開できる FAQ にして返す(新しい順、最大 ENRICH_FAQ_MAX)。
//   切り分けられていない答え(ambiguous)は使わない。人名・URL・挨拶を取り、薄い答えは出さない。
export function enrichFaqs(profile, max = ENRICH_FAQ_MAX) {
  const extra = (profile && profile.extra) || {};
  const rows = [];
  for (const qid of Object.keys(ENRICH_FAQ_Q)) {
    const v = extra[qid];
    if (!v) continue;
    if (typeof v === "object" && (v.attributed === "ambiguous" || v.attributed === "ambiguous_waves")) continue;
    const a = PII.cleanAnswer(typeof v === "string" ? v : (v.text || ""));
    if (!a) continue;
    rows.push({ q: ENRICH_FAQ_Q[qid], a, at: (typeof v === "object" && v.at) ? String(v.at) : "" });
  }
  rows.sort((x, y) => (x.at === y.at ? 0 : (x.at < y.at ? 1 : -1)));
  return rows.slice(0, max).map((r) => ({ q: r.q, a: r.a }));
}
// 生成に渡す profile の写し。金額(estimates_for_audit)を外し、人名と門を止める文字を取り、
//   継続エンリッチの答えを加盟店自身の FAQ の後ろに足す。元の profile は変えない。
export function publishProfile(profile) {
  const cp = PII.cleanProfileForPage({ ...(profile || {}) });
  delete cp.estimates_for_audit;
  const ef = enrichFaqs(profile);
  if (ef.length) cp.faqs = [...(Array.isArray(cp.faqs) ? cp.faqs : []), ...ef];
  return cp;
}

export const AI_MODEL_CHAIN = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/zai-org/glm-4.7-flash",
  "@cf/google/gemma-4-26b-a4b-it",
];

export const FOCUS_KEYS = ["recruit", "leads", "homeowners", "franchise", "brand"];
export const FOCUS_LABEL = { recruit: "人材確保", leads: "案件・元請け獲得", homeowners: "施主集客", franchise: "協力店・加盟店募集", brand: "認知度アップ" };
const FOCUS_KEYWORDS = {
  recruit:    ["求人", "採用", "職人募集", "人手", "人材", "スタッフ募集"],
  leads:      ["元請", "案件", "下請", "協力業者", "仕事が欲しい", "受注"],
  homeowners: ["施主", "お客様", "集客", "直接依頼", "問い合わせを増や"],
  franchise:  ["加盟", "パートナー", "協力店", "フランチャイズ", "ネットワーク"],
  brand:      ["認知", "知名度", "ブランド", "有名", "広く知って"],
};

/* ------------------------------ 完成度(計算しながら聞く) ------------------------------ */
/* 2026-08-25: 切り分けられていない答えは、答えとして数えない。
   settlePendingOnAnswer は、複数の設問をまとめて送って1通で返ってきたとき、
   その1通を全部の設問に同じまま入れ、attributed:"ambiguous" という印を付ける。
   印は付いているのに、採点はそれを見ていなかった。

   峰尾様の記録では、施工事例の一覧が q_cases と q_estimates の両方に入っていた。
   採点はどちらも答え済みと数え、以後どちらも聞かれない。
   同じファイルの下に「中身を確かめずに埋まった印を立てない」と書いてあるのに、
   採点だけがその約束を守っていなかった。

   印の無い古い記録(8/24より前)は、ここでは触らない。
   一律に無効化すると、正しく答えてもらったものを聞き直すことになる。
   それは、こちらの都合で相手に二度手間をかける側の間違いである。 */
function answered(extra, qid) {
  const v = extra[qid];
  if (!v) return false;
  if (typeof v === "object" &&
      (v.attributed === "ambiguous" || v.attributed === "ambiguous_waves")) return false;
  return true;
}

/* 2026-08-25: フォーカスは複数持てる(q_focus は「複数可」)。
   focus_all を主軸から順に、重複と無効キーを除いて返す。
   focus_all が無い/単一の古い記録は [focus_primary] に落ちる(従来と同じ挙動)。 */
function focusKeys(autopilot) {
  const ap = autopilot || {};
  const all = Array.isArray(ap.focus_all) ? ap.focus_all : [];
  const out = [], seen = new Set();
  for (const k of [ap.focus_primary, ...all]) {
    if (k && QUESTION_BANK[k] && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}

export function computeCompleteness(profile, autopilot) {
  const p = profile || {};
  const extraRaw = p.extra || {};
  // 以下、extra[qid] の有無を見ている箇所は answered() を通す。
  const extra = new Proxy(extraRaw, {
    get(t, k) { return (typeof k === "string" && !answered(t, k)) ? undefined : t[k]; },
    has(t, k) { return typeof k === "string" ? answered(t, k) : (k in t); },
  });
  const focus = autopilot && autopilot.focus_primary;
  const missing = [], askable = [];
  let score = 0;
  // 2026-08-19 patch56: 「点が足りない」と「まだ聞いていない」を分ける。
  //   q_strengths は120字、q_trust は30字という長さの関門で判定していた。
  //   2026-08-19、加盟店(p002)の回答は実測85字と27字。きちんと答えているのに
  //   「未回答」として質問対象に残り続け、同じ質問が何度も出た。3文字足りないという理由で。
  //   点数(score)は今までどおり長さで決める。薄さの指標として要る。
  //   変えるのは質問を選ぶ側だけ。一度でも答えが入っている欄は、自動では二度と聞かない。
  //   件数の関門(FAQ3件・見積3件・エリア3市)は別。足りない分をもう一度お願いするのは
  //   正当な追加依頼なので、そこは触らない。
  const add = (ok, w, qid, answered) => {
    if (ok) { score += w; return; }
    missing.push({ qid, w });
    if (!answered) askable.push({ qid, w });
  };

  add((p.areas_served || []).length >= 3, 10, "q_areas");
  add(S(p.strengths, 2000).length >= 120, 15, "q_strengths", !!S(p.strengths, 2000).trim());
  add((p.faqs || []).length >= 3, 15, "q_faqs");
  // 2026-08-23: 見積もり例は建設の話である。訪問看護に見積書は無い。
  // 業種を見ずにこの10点を課すと、訪問看護は永久に完成度が上がらず、
  // 生成が始まらない。業種ぶんの配点は下の業種バンクで持つ。
  const usesEstimates = !p.industry || p.industry === "construction";
  if (usesEstimates) add((p.estimates_for_audit || []).length >= MIN_AUDIT_ESTIMATES, 10, "q_estimates"); // patch51
  add(S(p.trust, 2000).length >= 30, 10, "q_trust", !!S(p.trust, 2000).trim());
  add(!!S(p.contact), 5, "q_contact");
  add(!!S(p.license), 5, "q_license");
  add(!!S(p.story) || !!extra.q_story, 5, "q_story");
  add((p.cases || []).length > 0 || !!extra.q_cases, 5, "q_cases");
  add(!!focus, 5, "q_focus");
  // フォーカス個別(バンクごとに3問。配点10点は全体で頭打ち)
  // 2026-08-25: 望みが二つある店(例: 新規顧客確保=homeowners と 従業員募集=recruit)は
  //   両方のバンクを聞く・数える。focus_all が単一/空の店は従来と同じ(バンク1つ、3問で10点)。
  //   フォーカス不明のうちは配点保留(q_focusが最優先で立つ)。
  const focusList = focusKeys(autopilot);
  if (focusList.length) {
    const seenQ = new Set();
    let fTotal = 0, fAnswered = 0;
    for (const fk of focusList) {
      const bank = QUESTION_BANK[fk];
      for (const q of Object.keys(bank)) {
        if (seenQ.has(q)) continue;
        seenQ.add(q); fTotal += 1;
        if (extra[q]) { fAnswered += 1; }
        else { missing.push({ qid: q, w: bank[q].w }); askable.push({ qid: q, w: bank[q].w }); }
      }
    }
    if (fTotal) score += Math.round((fAnswered / fTotal) * 10);
  }
  // 2026-08-23: 業種ぶんの設問。業種ごとに聞くべきことが違う。
  // 訪問看護なら、指示書の期限、加算、減算の要件、返戻、オンコールの実態。
  // 答えは extra[qid] に入る(フォーカス個別と同じ仕組み)。
  const ibank = IND.industryBank(p.industry);
  if (ibank) {
    const iqids = Object.keys(ibank);
    const ianswered = iqids.filter((q) => !!extra[q]).length;
    score += Math.round((ianswered / iqids.length) * 20);
    for (const q of iqids) if (!extra[q]) { missing.push({ qid: q, w: ibank[q].w }); askable.push({ qid: q, w: ibank[q].w }); }
  }
  // 2026-08-23: 可視性の設問。業種を問わず、全加盟店に同じだけ効く。
  //   所在をはっきりさせる、よく聞かれる問いに答えの形で答える、20秒の要約を持つ、
  //   AIが呼べる窓口を決める。建設でも訪問看護でも、要否は変わらない。
  //   ここが埋まるほど、生成する GEO/AEO/LLMO/WebMCP の中身が濃くなる。
  //   埋まらないうちは、こちらが代わりに書くしかなくなり、それはどの会社でも
  //   同じ文面になる。同じ文面のページは、2026-08-23 に実際に重複で弾かれた。
  const vqids = VIS.visibilityQids();
  if (vqids.length) {
    // 2026-08-25: 基本プロフィールに同じ答えがある可視性設問は回答済みとみなす。
    //   q_ai_place(社名/住所/電話/営業時間/地域)は company/areas/contact/hours で満たす。
    //   q_ai_questions(よく聞かれること)は FAQ で満たす。別枠で聞き直さない。
    const visAnswered = (q) => {
      if (extra[q]) return true;
      if (q === "q_ai_place") return !!(S(p.company) && (p.areas_served || []).length && S(p.contact) && S(p.hours));
      if (q === "q_ai_questions") return (p.faqs || []).length >= 1;
      return false;
    };
    const vanswered = vqids.filter(visAnswered).length;
    score += Math.round((vanswered / vqids.length) * 15);
    for (const q of vqids) if (!visAnswered(q)) {
      const w = VIS.visibilityQuestion(q).w;
      missing.push({ qid: q, w }); askable.push({ qid: q, w });
    }
  }
  // 契約時点で埋まる基本項目ぶんの底上げ(社名/所在地/工種は必須通過済み)
  score += 5;
  return { score: Math.min(100, score), missing, askable };
}

/* ------------------------------ 次の質問を選ぶ(重複ゼロ) ------------------------------ */
export function nextQuestions(profile, autopilot, maxN = 2, opts) {
  const keep = !!(opts && opts.keep);  // 2026-12-16 keep asking: see KEEP_GAP_H
  // 2026-08-19 patch44: 恒久除外をやめる。
  // 無関係な返事1通で、一番重い質問(強み・見積もり例・実績)が永久に失われていた。
  // 代わりに上限3回、間隔3日。3回聞いて埋まらなければ打ち切る。
  const ASK_MAX = 3, ASK_COOL_MS = 3 * 86400000, nowMs = Date.now();
  /* 2026-09-10 いま返事を待っている設問は、もう一度訊かない。
     実測(deadlock_test の A): 8/21 に q_focus を送り、間隔(3日)が明けた 8/24 に
     同じ q_focus をもう一度送っていた。返事待ちに同じ設問が二つの波で載る。
     そこへ返事が1通来ると、新しい波を消したつもりが古い波の同じ設問まで消え、
     返事待ちが空になる。待っている本人にも「さっき答えたのに、また同じことを訊かれる」。
     間隔(ASK_COOL_MS)は「答えが来なかった設問を、また訊いてよいか」の物差しであって、
     「いま返事を待っている設問を、二重に訊いてよいか」の物差しではない。
     待っている間は出さない。落ちた波の設問は pending から外れるので、そこで再び出る。 */
  const outstanding = new Set(((autopilot && autopilot.pending && autopilot.pending.qids) || []));
  const askedCount = {}, lastAskAt = {};
  for (const a of ((autopilot && autopilot.asked) || [])) {
    askedCount[a.qid] = (askedCount[a.qid] || 0) + 1;
    if (!lastAskAt[a.qid] || String(a.at) > String(lastAskAt[a.qid])) lastAskAt[a.qid] = a.at;
  }
  // 2026-08-24: いま返事待ちの設問も、送った1回として数える。
  //
  //   平田様の記録に、送信履歴が空なのに返事待ちが立っている状態を見つけた。
  //   0.2日前に2問送ってあるのに asked が 0 件である。
  //   どの経路で失われたのかは、まだ特定できていない。
  //
  //   だが、失われると何が起きるかははっきりしている。
  //   打ち切り(3回)も冷却(3日)も asked からしか数えていないので、
  //   asked が消えれば同じ設問を何度でも送り直す。
  //   平田様には既に一度、答えた直後の設問をもう一度送ってしまっている。
  //
  //   原因が分かるまで、送った証拠を1つに頼らない。
  //   返事待ちに載っている設問は、送った事実がそこにある。
  const pend = (autopilot && autopilot.pending) || null;
  for (const q of ((pend && pend.qids) || [])) {
    if (!askedCount[q]) {
      askedCount[q] = 1;
      lastAskAt[q] = pend.sent_at || lastAskAt[q];
    }
  }
  // 2026-08-19 patch56: 質問を選ぶのは askable。missing は点数の話で、
  //   「答えてもらったが長さが足りない」欄も入っている。そこを聞き直さない。
  const comp = computeCompleteness(profile, autopilot);
  const missing = comp.askable || comp.missing;
  const focusList = focusKeys(autopilot);
  const flat = [];
  /* 2026-11-04 人に回した店(needs_human)には設問を出さない。
     needs_human は handOff(3回無返答)のほかに、返事の当て先が決められない時と、
     見積書が届いて人が読む番になった時にも立つ。その二つでは handOff が立たないので、
     日次巡回の追撃の枝がそのまま設問を送っていた。人の番の店に機械が割り込まない。 */
  const extraNow = (profile && profile.extra) || {};
  const emptyFocus = new Set();
  for (const fk of focusList) {
    const bank = QUESTION_BANK[fk];
    if (!bank || typeof bank !== "object" || bank.text) continue;
    const bq = Object.keys(bank);
    if (!bq.some((q) => answered(extraNow, q))) for (const q of bq) emptyFocus.add(q);
  }
  /* 2026-11-09 望みの頁が空のうちは、その目的の設問を打ち切らない。
     実測: 峰尾さま(002)の望みは受注と採用、001 の望みは協力店・加盟店の増強。だが採用の答え 0、
     協力店の答えは「進めて下さい」の 1 件だけ。3 回聞いて打ち切る決まり(ASK_MAX)で、
     加盟店の一番の望みの設問が二度と出ず、その穴を人が LINE で手で埋めていた。
     頁が空の目的の設問は、打ち切らない問い(NEVER_GIVE_UP)と同じ扱いにする。
     4 回目からは RETRY_COOL_D 日おきに、FOCUS_RETRY_LEAD を前に付けて聞く(同じ文の繰り返しにしない)。
     一つ答えが入れば頁が立つので、残りは普通の決まり(3 回で打ち切り)に戻る。 */
  const handedToHuman = !!(autopilot && autopilot.needs_human);
  for (const m of missing) {
    if (handedToHuman) break;
    if (outstanding.has(m.qid)) continue;   // 返事待ちの設問は二重に出さない
    const askedN = askedCount[m.qid] || 0;
    const neverGiveUp = NEVER_GIVE_UP.indexOf(m.qid) >= 0 || emptyFocus.has(m.qid);
    if (askedN >= ASK_MAX) {
      // 2026-09-07 打ち切ってよい問いは、これまでどおりここで止める。
      if (!neverGiveUp && !keep) continue;
      // 打ち切らない問いは、長い冷却を置いてから聞き直す。急かさないが、諦めもしない。
      if (lastAskAt[m.qid] &&
          (nowMs - Date.parse(lastAskAt[m.qid])) < RETRY_COOL_D * 86400000) continue;
    }
    if (askedN > 0 && lastAskAt[m.qid] && (nowMs - Date.parse(lastAskAt[m.qid])) < ASK_COOL_MS) continue;
    // 2026-08-23: 業種の文面を先に見る。無ければ従来どおり。
    // これが無いと、訪問看護の事業所に「工種ごとの強み(例: 外壁塗装)」
    // 「施主さんからよく聞かれる質問」が、追撃質問として毎週届く。
    // 2026-08-25: 目的別(focus)の設問も業種で言い換える。
    //   ここが抜けていたので、訪問看護の管理者に「塗装職人2名、現場管理1名」
    //   「外壁塗装 30〜60坪」という例文が追撃質問として届いていた。
    //   基本の設問だけ業種で言い換えて、目的別を言い換えていなかった。
    // 2026-08-25: 設問がどのフォーカスのバンクに属すかで、言い換えとテキストを引く。
    //   focus_primary だけを見ると、二つ目の望み(例: recruit)の設問はテキストが引けず落ちていた。
    const ownerFocus = focusList.find((fk) => QUESTION_BANK[fk] && QUESTION_BANK[fk][m.qid])
      || (autopilot && autopilot.focus_primary);
    const q = IND.questionFor((profile || {}).industry, m.qid)
      || (ownerFocus && IND.focusQuestion((profile || {}).industry, ownerFocus, m.qid))
      || VIS.visibilityQuestion(m.qid)
      || QUESTION_BANK[m.qid]
      || (ownerFocus && QUESTION_BANK[ownerFocus] && QUESTION_BANK[ownerFocus][m.qid]);
    if (!q) continue;
    // 2026-09-07 打ち切らない問いを上限超えで送るときは、言い方を変える。
    //   同じ文面の繰り返しは、相手には催促にしか見えない。
    let text = (neverGiveUp && askedN >= ASK_MAX && LAST_RESORT_TEXT[m.qid])
      ? LAST_RESORT_TEXT[m.qid] : q.text;
    /* 2026-12-14 do not repeat the same text. One question went out three times with the same
       words and never got an answer. A question asked before with no answer since then goes
       behind the questions not yet asked, and when it is sent again it says it is a re-ask. */
    const _lastAns = (autopilot && autopilot.last_answer_at) ? Date.parse(autopilot.last_answer_at) : 0;
    // Never-give-up and empty-focus questions already have their own cooling and wording: left as they are.
    // 2026-12-16 keep asking: for a listed store they also go behind fresh questions, or the heaviest one comes back every 3 days.
    const silentReask = (!neverGiveUp || keep) && askedN > 0 && lastAskAt[m.qid] && !(_lastAns > Date.parse(lastAskAt[m.qid]));
    const focusRetry = askedN >= ASK_MAX && !LAST_RESORT_TEXT[m.qid] && emptyFocus.has(m.qid);
    let lead = false;
    if (!neverGiveUp && askedN > 0 && text === q.text) { text = reaskLead(autopilot) + text; lead = true; }
    // 2026-12-16 keep asking: never-give-up re-asks (the same last-resort text every 14 days) also get the rotating lead.
    else if (keep && askedN > 0 && !focusRetry) { text = reaskLead(autopilot) + text; lead = true; }
    if (focusRetry) {
      text = FOCUS_RETRY_LEAD.replace("%s", FOCUS_LABEL_JA[ownerFocus] || "ご希望") + text;
    }
    flat.push({ qid: m.qid, w: m.w, text: text, silentReask: !!silentReask, lead: lead });
  }
  /* 2026-10-02 望みの頁が空のままの目的を、先に訊く。
     実測(hs-partner-002 峰尾さま): 望みは施主からの受注と従業員の募集の二つ。だが採用の設問は
     重み 3〜4 で、可視性(7〜9)と業種の設問(6〜7)の後ろに並び、一度も届いていなかった。
     頁に載るのは目的別の答えのほうなので、答えが一つも無い目的は、その設問を前に出す。
     前に出すのは可視性と業種の設問の前までで、基本の欄(地域・強み・FAQ・見積もり・信頼、重み10以上)は
     越えない。そちらは全部の頁の土台だからである。重みを 9.5 と見なし、目的の中では元の重みの順。
     一つ答えが入れば頁が立つので、残りはこれまでどおり重みの順に戻る。 */
  const effW = (q) => (emptyFocus.has(q.qid) ? 9.5 + q.w / 100 : q.w) - (q.silentReask ? 100 : 0);
  // フォーカス未判明なら q_focus を最優先に押し上げ
  flat.sort((a, b) => (a.qid === "q_focus" ? -1 : b.qid === "q_focus" ? 1 : effW(b) - effW(a)));
  const picked = flat.slice(0, maxN);
  // 2026-08-23: 毎回1枠を、算定要件データベースを厚くする設問に空けておく。
  //   重みだけで並べると、集客の設問(w15)と実績の設問(w10)が前に立ち続け、
  //   実地指導・加算・医療保険・保険者差といった、データベースの穴を埋める設問は
  //   2週間後ろに並んでいた。置いてあることと、届くことは別である。
  //   集客の設問を消すのではなく、2問のうち1問を必ずこちらに回す。
  //   残っていなければ、これまでどおり重みの順のまま。
  if (maxN >= 2 && picked.length >= 2) {
    // 業種のDBを厚くする問いと、可視性のDBを厚くする問い。どちらもここに入れる。
    // 加盟店にとっては「答えるほど自分のページが濃くなる問い」であり、
    // 弊社にとっては「物差しが厚くなる問い」である。同じ問いが両方を満たす。
    const dbq = [].concat(IND.dbBuildingQids((profile || {}).industry) || [],
                          VIS.visibilityQids() || []);
    if (dbq.length) {
      const set = new Set(dbq);
      if (!picked.some((f) => set.has(f.qid))) {
        const cand = flat.find((f) => set.has(f.qid));
        if (cand) picked[picked.length - 1] = cand;
      }
    }
  }
  return picked;
}

/* ------------------------------ フォーカス判定 ------------------------------ */
export function classifyFocusFromText(text) {
  const t = S(text, 4000);
  const hits = [];
  // 明示の番号回答(1-5)
  const numMap = { "1": "recruit", "2": "leads", "3": "homeowners", "4": "franchise", "5": "brand" };
  for (const n of Object.keys(numMap)) {
    if (new RegExp("(^|[^0-9])" + n + "([^0-9]|$)").test(t.slice(0, 80))) hits.push(numMap[n]);
  }
  for (const k of FOCUS_KEYS) {
    if (FOCUS_KEYWORDS[k].some((w) => t.includes(w))) if (!hits.includes(k)) hits.push(k);
  }
  return hits;
}
export async function classifyFocus(env, store, profile) {
  const ap = store.autopilot || {};
  // 1) 明示回答(extra.q_focus)
  const extra = (profile && profile.extra) || {};
  if (extra.q_focus && extra.q_focus.text) {
    const hits = classifyFocusFromText(extra.q_focus.text);
    if (hits.length) return { primary: hits[0], all: hits, via: "explicit" };
  }
  // 2) 本文キーワード
  const corpus = [profile && profile.strengths, profile && profile.trust, profile && profile.ng].filter(Boolean).join("\n");
  const kw = classifyFocusFromText(corpus);
  if (kw.length) return { primary: kw[0], all: kw, via: "keywords" };
  // 3) Workers AI 補助(任意)
  try {
    if (env.AI && typeof env.AI.run === "function" && corpus.length > 40) {
      const msgs = [
        { role: "system", content: "Classify a Japanese contractor's primary goal. Reply with EXACTLY one word from: recruit, leads, homeowners, franchise, brand, unknown." },
        { role: "user", content: corpus.slice(0, 1500) },
      ];
      let raw = "";
      for (const model of (env.LLM_MODEL ? [env.LLM_MODEL] : AI_MODEL_CHAIN)) {
        try {
          const r = await env.AI.run(model, { messages: msgs, max_tokens: 8 });
          // 2026-08-20 patch52: patch43 と同じ鋳型。モデルは文字列を返すとは限らない。
          // ここは落ちない代わりに S() が "[object Object]" に変え、判定が静かに空振りする。
          // 落ちて止まるより悪い。同じ扱いは hs-ehn-verify/src/verify.js に既に正しく書かれていた。
          // 一度直した癖が、他のどこに住んでいるかを探していなかった。
          const rr = r && (r.response !== undefined ? r.response : r.result);
          raw = rr == null ? "" : (typeof rr === "object" ? JSON.stringify(rr) : String(rr));
          if (raw) break;
        } catch (_e) { /* 次のモデルへ。ここは補助判定なので落ちても本流は止めない */ }
      }
      const out = S(raw, 40).toLowerCase();
      const k = FOCUS_KEYS.find((x) => out.includes(x));
      if (k) return { primary: k, all: [k], via: "llm" };
    }
  } catch (_e) {}
  return { primary: ap.focus_primary || null, all: ap.focus_all || [], via: "unknown" };
}

/* ------------------------------ プロフィールのマージ(上書きしない) ------------------------------ */
export function mergeProfiles(base, incoming) {
  const a = base || {}, b = incoming || {};
  const out = { ...a };
  for (const k of ["company", "rep", "license", "area", "strengths", "trust", "contact", "hours", "ng", "story"]) {
    const av = S(a[k], 4000), bv = S(b[k], 4000);
    out[k] = bv.length > av.length ? bv : av; // 情報量の多い方を残す
  }
  const uniq = (arr) => [...new Set((arr || []).filter(Boolean))];
  out.areas_served = uniq([...(a.areas_served || []), ...(b.areas_served || [])]).slice(0, 30);
  out.works = uniq([...(a.works || []), ...(b.works || [])]).slice(0, 25);
  // FAQは質問文で重複排除して追加
  const faqKey = (f) => S(f.q, 120);
  const faqs = [...(a.faqs || [])];
  for (const f of (b.faqs || [])) if (f && f.q && f.a && !faqs.some((x) => faqKey(x) === faqKey(f))) faqs.push(f);
  out.faqs = faqs.slice(0, 12);
  // 見積もり例(監査用)は work+amount で重複排除して追加
  const eKey = (e) => S(e.work, 80) + "|" + S(e.amount, 20);
  const ests = [...(a.estimates_for_audit || [])];
  for (const e of (b.estimates_for_audit || [])) if (e && (e.work || e.amount) && !ests.some((x) => eKey(x) === eKey(e))) ests.push(e);
  out.estimates_for_audit = ests.slice(0, 8);
  out.cases = uniq([...(a.cases || []), ...(b.cases || [])]).slice(0, 10);
  out.extra = { ...(a.extra || {}), ...(b.extra || {}) };
  // 採用(recruit): 任意トラック。集客のみの店には無い。フィールド単位で情報量の多い方を残し、職種は和集合。
  if (a.recruit || b.recruit) {
    const ra = a.recruit || {}, rb = b.recruit || {};
    const rout = { ...ra };
    for (const k of ["employment_type", "salary_min", "salary_max", "salary_unit", "bonus_allowance",
                     "insurance_holidays", "ideal_person", "qualifications", "inexperienced_ok",
                     "training", "workplace", "culture", "apply_method", "apply_contact"]) {
      const av = S(ra[k], 2000), bv = S(rb[k], 2000);
      rout[k] = bv.length > av.length ? bv : av;
    }
    rout.roles = uniq([...(ra.roles || []), ...(rb.roles || [])]).slice(0, 12);
    out.recruit = rout;
  }
  for (const k of ["member_no", "store_id"]) out[k] = a[k] || b[k] || null;
  // 2026-08-23: 業種をここで落としていた。
  // industry が profile から消えると computeCompleteness が建設の規則で走り、
  // 訪問看護の事業所に「見積もり例をあと3件」を求め、訪問看護の設問は一問も出ない。
  // これは「情報量の多い方を残す」種類の項目ではない。決まっているものを落とさないだけ。
  const ind = S(b.industry, 40) || S(a.industry, 40);
  if (ind) out.industry = ind;
  return out;
}

/* ------------------------------ 送信(メール/LINE) ------------------------------ */
async function sendEmailRaw(env, { to, subject, html }) {
  if (!env.RESEND_API_KEY) return { ok: false, reason: "RESEND_API_KEY 未設定" };
  const from = env.HEARING_FROM || "Yakumo <hearing@the-horizons-innovation.com>";
  const replyTo = env.HEARING_REPLY_TO || "contact@the-horizons-innovation.com";
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, reply_to: replyTo, subject, html }),
    });
    return { ok: r.ok, status: r.status };
  } catch (e) { return { ok: false, reason: String(e).slice(0, 80) }; }
}
async function sendLinePush(env, userId, text) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !userId) return { ok: false, reason: "line-not-configured" };
  try {
    const r = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.LINE_CHANNEL_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ to: userId, messages: [{ type: "text", text: S(text, 1900) }] }),
    });
    return { ok: r.ok, status: r.status };
  } catch (e) { return { ok: false, reason: String(e).slice(0, 80) }; }
}
export async function sendQuestions(env, store, questions, kind) {
  // kind: "followup" | "nudge"
  const qText = questions.map((q, i) => (questions.length > 1 ? (i + 1) + ") " : "") + q.text).join("\n\n");
  // 2026-08-23: 名乗りと呼びかけを直した。実際に平田様(訪問看護)に届いた文面が
  //   「加盟店 さま、Yakumo運営です。」だった。二重に間違っている。
  //   ・Yakumo は建設のモールである。訪問看護の方に出す看板ではない。
  //   ・社名が空のとき「加盟店」で埋めていた。お金をいただいている相手を
  //     一般名詞で呼ぶことになる。知らないなら、知らないなりの呼びかけをする。
  // 2026-08-24: 社名と業種が2箇所にある。
  //   store:<id>          … 契約時に作る薄いレコード
  //   hearing:<id>.profile … ヒアリングで厚くなるレコード
  //   呼びかけは store 側だけを見ていた。だが /admin/profile-patch が書くのは profile 側である。
  //   つまり社名を直しても、呼びかけは「加盟店 さま」のままだった。
  //   どちらに入っていても拾う。片方だけを見るのをやめる。
  const hrec = await env.HS_HEARING_KV.get("hearing:" + store.store_id, "json");
  const prof = (hrec && hrec.profile) || store.profile || {};
  const company = S(store.company, 120) || S(prof.company, 120);
  const who = IND.senderName(prof.industry || store.industry);
  const hail = company ? (company + " さま、" + who + "です。")
                       : ("いつもお世話になっております。" + who + "です。");
  const lineUid = await env.HS_HEARING_KV.get("store2line:" + store.store_id, "text");
  /* 2026-09-10 「このまま返信いただければ自動で反映されます」は、そのトークを
     開いている人にしか意味が通らない。実際に起きたこと(hs-partner-001):
     代表がこの文面を社内のご担当へ転送され、受け取った方から
     「どこにご回答すればよいでしょうか」と、別のグループで尋ねられた。
     こちらの案内が、転送された先で行き先を失っている。
     文面は転送されるものとして書く。返す先を、文面の中で名指しする。 */
  let intro = kind === "nudge"
    ? hail + "その後いかがでしょうか。掲載の質を上げるため、下記だけ教えていただけると助かります。\n\n"
    : hail + "掲載ページをさらに強くするため、下記を教えてください。\n\n";

  // 2026-09-25 期限を添える(TOshi)。期限が無いと返信が返らない、という運用実測に基づく。
  { const _d = new Date(Date.now() + DEADLINE_DAYS * 86400000 + 9 * 3600000);
    intro += "お手すきに、" + (_d.getUTCMonth() + 1) + "月" + _d.getUTCDate() + "日ごろまでにいただけると助かります。\n\n"; }

  // 2026-08-25: まとめて書ける用紙の場所を、催促そのものに載せる。
  //
  //   これまで LINE の催促には、用紙への案内が一行も無かった。質問だけである。
  //   メールには案内があったが、宛先が /yakumo/register/ で、これは建設のモールの
  //   登録ページである。工種・塗装・施主が並んでいる。訪問看護の方が開くと、
  //   自分に宛てた紙ではないと判断して閉じる。
  //
  //   間隔は3日に2問である。訪問看護の設問は45問、可視性が5問、目的別が3問。
  //   質問だけで埋めようとすると67日かかる。合同会社あっぷす様の運用開始は
  //   2026-10-01 で、間に合わない。用紙は1枚で完成度60を超える。
  //   持っているのに、その場所を相手に伝えていなかった。
  //
  //   建設の方には、これまでどおりモールの登録ページを出す(マイページに続く導線が
  //   そちらにあるため)。それ以外の業種には、業種で言葉が変わるワーカー側の用紙を出す。
  const industryNow = S(prof.industry, 40) || S(store.industry, 40) || "";
  const hearingOrigin = S(env.HEARING_PUBLIC_ORIGIN, 200) || "https://hearing.horizonshield.dev";
  /* 2026-10-02 用紙に答え終えた店には、用紙の在り処を添えない。
     実測(hs-partner-002 ミネオトーヨー住器 峰尾さま): 初回のヒアリングには 8 月に答え終えている(hearing の completed が立っている)。
     それでも毎回の問いの下に用紙の URL と「1枚にまとめた用紙からご回答ください」が付いていて、
     ご本人には「回答済みのヒアリングシートを、また送ってくる」と見えた。文面も長くなり、
     肝心の問いが埋もれる。答え終えた店とのやり取りは、このトークへの返信で足りる。
     まだ用紙に答えていない店(hearing の completed が無い店)には、これまでどおり添える。 */
  const sheetDone = !!(hrec && hrec.completed);
  const formUrl = (!store.token || sheetDone) ? ""
    : (industryNow && industryNow !== IND.DEFAULT_INDUSTRY)
      ? (hearingOrigin + "/h/" + store.token)
      : ("https://shield.the-horizons-innovation.com/yakumo/register/?code=" + store.token);
  const formNote = "1枚にまとめた用紙からも書けます(分かるところだけで結構です。途中まででも送れます)。";
  // 返す先の案内。転送された方にも読めるように、経路の名前を書く。
  const replyHereLine = "このトークにそのままご返信いただければ、自動で反映されます。";
  const forwardedLine = "この文面が転送されたものでしたら、1枚にまとめた用紙からご回答ください。ご担当の方からでも受け付けます。";

  if (lineUid) {
    // LINE では用紙の話を二度書かない(forwardedLine が既に用紙へ誘導している)。
    const tail = formUrl
      ? ("\n\n--\n" + replyHereLine + "\n" + forwardedLine
         + "分かるところだけで結構です。途中まででも送れます。\n" + formUrl)
      : ("\n\n--\n" + replyHereLine);
    // LINE は 1900 字で切られる。切られて困るのは用紙の在り処である。
    // 質問は次の便でまた出せるが、用紙の場所が切れると、
    // まとめて書く道がその人に一度も届かない。あふれるときは質問のほうを削る。
    let body = intro + qText + tail;
    if (body.length > 1850) {
      const room = 1850 - intro.length - tail.length;
      body = intro + (room > 40 ? (qText.slice(0, room - 1) + "…") : "") + tail;
    }
    const r = await sendLinePush(env, lineUid, body);
    if (r.ok) return { ok: true, via: "line" };
  }
  if (store.email) {
    const refTag = store.token ? " / ref:" + store.token : "";
    const subject = (kind === "nudge" ? "【" + who + " ご様子うかがい" : "【" + who + " 追加ヒアリング")
      + refTag + "】" + (company || "");
    const formLink = formUrl
      ? ('<p style="font-size:13px;">' + forwardedLine + '<br><a href="' + formUrl + '">' + formNote + '</a></p>')
      : "";
    const lineInvite = '<p style="font-size:13px;">やり取りはLINEでも可能です。HORIZON SHIELD公式LINE(ID: @172piime)の友だち追加はこちら: <a href="https://line.me/R/ti/p/@172piime">https://line.me/R/ti/p/@172piime</a></p>';
    const html = '<div style="font-family:sans-serif;line-height:1.9;color:#222;"><p>' +
      intro.replace(/\n/g, "<br>") + "</p><p>" + qText.replace(/\n/g, "<br>") + "</p>" + formLink + lineInvite +
      '<p style="color:#888;font-size:12px;">このメールにそのままご返信いただければ、自動で反映されます。The HORIZONs株式会社 / HORIZON SHIELD / Yakumo</p></div>';
    const r = await sendEmailRaw(env, { to: store.email, subject, html });
    if (r.ok) return { ok: true, via: "email" };
    return { ok: false, reason: r.reason || ("email-status-" + r.status) };
  }
  return { ok: false, reason: "no-channel(email/LINE未登録)" };
}

/* ------------------------------ 活動フィード(認知ループ) ------------------------------ */
export async function activityAdd(env, ev) {
  // ev: {type, member_no?, text} 公開安全な文言のみ(金額・連絡先・個人名なし)
  try {
    const idx = (await env.HS_HEARING_KV.get("activity:index", "json")) || [];
    idx.unshift({ type: S(ev.type, 30), member_no: S(ev.member_no, 20) || null, text: S(ev.text, 200), at: now() });
    await env.HS_HEARING_KV.put("activity:index", JSON.stringify(idx.slice(0, 100)));
  } catch (_e) {}
}
// 同じ店の同じ種類の記録は、新しい1行だけを残す。回答のたびに1行積まれるので、
// 畳まないとモールの「YAKUMO NOW」に同じ行が並ぶ(2026-10-05、No.002 の「ヒアリング」が6行)。
// member_no が無い記録は、種類と文言が同じものだけを畳む。並びは新しい順のまま。
export function activityCollapse(items) {
  const seen = new Set();
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== "object") continue;
    const key = it.member_no ? "m|" + it.type + "|" + it.member_no : "t|" + it.type + "|" + it.text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}
// 公開の活動フィード(/activity.json、モールの「YAKUMO NOW」)に出してよい種類。
// 巡回・詰まり解除・頁の作り直し・ヒアリングの切り替え・業種つきの開始は内部の作業で、
// 文言に店の内部番号(kira-…、hs-partner-…)や建設業以外の業種が入る(2026-10-07、
// あっぷす様の kira-wbbk99p9 が公開の一覧に出ていた)。許す種類だけを通し、念のため
// 内部番号を含む文言も落とす。保存してある記録は消さない。
const PUBLIC_ACTIVITY_TYPES = new Set(["answered", "published", "verified", "estimate", "estimate_file", "joined", "note"]);
const INTERNAL_ID = /\b(kira-[a-z0-9]+|hs-partner-[0-9a-z-]+)\b/i;
export function activityPublic(items) {
  return (Array.isArray(items) ? items : []).filter((it) => it && typeof it === "object"
    && PUBLIC_ACTIVITY_TYPES.has(it.type) && !INTERNAL_ID.test(String(it.text || "")));
}
export async function activityList(env, n = 30) {
  const idx = (await env.HS_HEARING_KV.get("activity:index", "json")) || [];
  return activityCollapse(idx).slice(0, n);
}

/* ------------------------------ 紹介プログラム ------------------------------ */
// L16: refHit/refCount のキー生成を統一(正規化不一致による紹介数の取りこぼしを防ぐ)。
function refKey(memberNo) { return "ref:" + S(memberNo, 20).replace(/[^A-Za-z0-9.]/g, ""); }
export async function refHit(env, memberNo) {
  const key = refKey(memberNo);
  const cur = parseInt((await env.HS_HEARING_KV.get(key, "text")) || "0", 10) || 0;
  await env.HS_HEARING_KV.put(key, String(cur + 1));
  return cur + 1;
}
export async function refCount(env, memberNo) {
  return parseInt((await env.HS_HEARING_KV.get(refKey(memberNo), "text")) || "0", 10) || 0;
}

/* ------------------------------ 重複ゼロ台帳(simhash) ------------------------------ */
function normText(s) {
  return S(s, 20000).toLowerCase().replace(/<[^>]+>/g, " ").replace(/[\s　]+/g, "").replace(/[、。・,.:;!?'"()\[\]{}<>|\/\\-]/g, "");
}
function fnv1a64(str) {
  let h = 0xcbf29ce484222325n;
  const PRIME = 0x100000001b3n, MASK = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * PRIME) & MASK;
  }
  return h;
}
export function simhash64(text) {
  const t = normText(text);
  if (t.length < 3) return "0";
  const acc = new Array(64).fill(0);
  for (let i = 0; i <= t.length - 3; i++) {
    const h = fnv1a64(t.slice(i, i + 3));
    for (let b = 0; b < 64; b++) acc[b] += (h >> BigInt(b)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (acc[b] > 0) out |= 1n << BigInt(b);
  return out.toString(16);
}
export function hamming64(hexA, hexB) {
  let x = BigInt("0x" + (hexA || "0")) ^ BigInt("0x" + (hexB || "0"));
  let c = 0;
  while (x) { c += Number(x & 1n); x >>= 1n; }
  return c;
}
async function sha256hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function dedupCheck(env, { slug, title, body }) {
  const idx = (await env.HS_HEARING_KV.get("dedupe:index", "json")) || [];
  const tsha = (await sha256hex(normText(title || ""))).slice(0, 8);
  const sim = simhash64(body || "");
  const matches = [];
  for (const e of idx) {
    if (slug && e.slug === slug) matches.push({ ...e, why: "slug" });
    else if (tsha && e.tsha === tsha) matches.push({ ...e, why: "title" });
    else if (sim !== "0" && e.simhash && hamming64(sim, e.simhash) <= 6) matches.push({ ...e, why: "near-dup" });
    if (matches.length >= 5) break;
  }
  return { duplicate: matches.length > 0, matches, fingerprint: { slug, tsha, simhash: sim } };
}
export async function dedupRegister(env, items) {
  const idx = (await env.HS_HEARING_KV.get("dedupe:index", "json")) || [];
  let added = 0;
  for (const it of (items || []).slice(0, 50)) {
    const slug = S(it.slug, 160), tsha = S(it.tsha, 16), simhash = S(it.simhash, 20);
    if (!slug) continue;
    if (idx.some((e) => e.slug === slug)) continue;
    idx.unshift({ slug, tsha, simhash, at: now() });
    added++;
  }
  await env.HS_HEARING_KV.put("dedupe:index", JSON.stringify(idx.slice(0, 5000)));
  return { added, total: Math.min(idx.length, 5000) };
}

/* ------------------------------ ニュース(捏造ゼロ・設定制) ------------------------------ */
export async function newsRefresh(env) {
  const sources = (await env.HS_HEARING_KV.get("news:sources", "json")) || [];
  const items = [];
  for (const url of sources.slice(0, 5)) {
    try {
      // L11: https のみ + 内部ホスト遮断(SSRF多重防御。sourcesは管理者設定だが念のため)。
      if (!/^https:\/\//i.test(String(url))) continue;
      let _h = ""; try { _h = new URL(url).hostname.toLowerCase(); } catch (_e) { continue; }
      if (_h === "localhost" || _h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(_h)) continue;
      const r = await fetch(url, { headers: { "User-Agent": "yakumo-autopilot" } });
      if (!r.ok) continue;
      const xml = (await r.text()).slice(0, 200000);
      const rex = /<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>[\s\S]*?<\/item>/g;
      let m, n = 0;
      while ((m = rex.exec(xml)) && n < 5) {
        items.push({ title: S(m[1], 140).trim(), url: S(m[2], 300).trim(), source: url });
        n++;
      }
    } catch (_e) {}
  }
  const digest = { items: items.slice(0, 10), updated_at: now() };
  await env.HS_HEARING_KV.put("news:digest", JSON.stringify(digest));
  return digest;
}
export async function newsDigest(env) {
  return (await env.HS_HEARING_KV.get("news:digest", "json")) || { items: [], updated_at: null };
}

/* ------------------------------ SNS下書き(コピペ投稿用) ------------------------------ */
export function snsDrafts(events) {
  const out = [];
  for (const ev of (events || []).slice(0, 5)) {
    if (ev.type === "verified") out.push("【Yakumo】" + (ev.member_no || "") + " が適正価格の第三者検証(KIRA)を通過しました。検証を通った店だけが並ぶ中立モール。\nhttps://shield.the-horizons-innovation.com/yakumo/ #リフォーム #適正価格");
    else if (ev.type === "joined") out.push("【Yakumo】新しい加盟店を迎えました(" + (ev.member_no || "") + ")。紹介料を取らない中立モールで、検証の手続きが始まります。\nhttps://shield.the-horizons-innovation.com/yakumo/");
    else if (ev.type === "published") out.push("【Yakumo】加盟店の新しい紹介ページを公開しました。施主・AI・検索の三方から見つかる導線を運営代行しています。\nhttps://shield.the-horizons-innovation.com/yakumo/");
  }
  if (!out.length) out.push("【Yakumo】検証を通った加盟店だけが並ぶ中立の建設モール。紹介料は受け取りません。\nhttps://shield.the-horizons-innovation.com/yakumo/");
  return out;
}

/* ------------------------------ ペナルティ(誠実設計) ------------------------------ */
export function applyPenaltyPolicy(ap, nowMs) {
  // 返り値: {action: null|"nudge1"|"nudge2"|"cap", penalty}
  if (!ap.pending || !ap.pending.sent_at) return { action: null, penalty: ap.penalty || 0 };
  // 2026-08-19 patch63: kira-bridge が返信に添える任意質問は soft pending。
  //   「差し支えなければ」と書いて出したものに、催促もペナルティも付けない。
  //   答えが来たときに紐づけるためだけに置いている。
  if (ap.pending.soft) return { action: null, penalty: ap.penalty || 0 };
  // 2026-12-14 after /admin/unstick, count from the unstick time.
  const _from = Math.max(Date.parse(ap.pending.sent_at), ap.unstuck_at ? Date.parse(ap.unstuck_at) : 0);
  const age = days(nowMs - _from);
  const nudges = ap.nudges || 0;
  // 2026-08-19 patch39: 回数の頭打ちをやめ、経過日数の表で駆動する。
  // 商売の速度に合わせて 3 / 7 / 14 / 21 日。28日で打ち切り。
  // 「もう nudges が上限だから何もしない」という沈黙を作らないための形。
  const NUDGE_SCHEDULE_DAYS = [3, 7, 14, 21];
  if (age >= 28 && (ap.penalty || 0) < 5) return { action: "cap", penalty: 5 };
  if (nudges < NUDGE_SCHEDULE_DAYS.length && age >= NUDGE_SCHEDULE_DAYS[nudges]) {
    // 3回目以降は放置が長いのでペナルティを付ける。1,2回目は付けない。
    return { action: nudges >= 2 ? "nudge2" : "nudge1", penalty: nudges >= 2 ? 3 : (ap.penalty || 0) };
  }
  return { action: null, penalty: ap.penalty || 0 };
}

/* ------------------------------ 日次tick(エージェント本体) ------------------------------ */
// 2026-09-25 継続エンリッチの設問を1つ選ぶ。ENRICH_COOL_D 日以内に訊いたものは避け、
//   いちばん長く訊いていないものを返す。全部が最近なら null(今回は送らない)。
export function pickEnrichQuestion(ap, nowMs) {
  const asked = (ap && ap.enrich_asked) || [];
  const lastAt = {};
  for (const a of asked) { if (!lastAt[a.qid] || String(a.at) > String(lastAt[a.qid])) lastAt[a.qid] = a.at; }
  const coolMs = ENRICH_COOL_D * 86400000;
  let best = null, bestAge = -1;
  for (const qid of Object.keys(ENRICH_BANK)) {
    const last = lastAt[qid] ? Date.parse(lastAt[qid]) : 0;
    if (last && (nowMs - last) < coolMs) continue;
    const age = last ? (nowMs - last) : Infinity;
    if (age > bestAge) { bestAge = age; best = qid; }
  }
  return best ? { qid: best, text: ENRICH_BANK[best] } : null;
}

export async function runDailyTick(env, deps) {
  // deps: { listAllStores, triggerGeneration }
  const log = { checked: 0, sent: [], nudged: [], penalized: [], skipped: [], promoted: [] };
  await newsRefresh(env).catch(() => {});
  const stores = await deps.listAllStores(env);
  const nowMs = Date.now();
  for (const store of stores) {
    log.checked++;
    const sid = store.store_id;
    const hearing = await env.HS_HEARING_KV.get("hearing:" + sid, "json");
    const profile = (hearing && hearing.profile) || null;
    const ap = store.autopilot || {};
    // 2026-08-19 patch63: soft pending は7日で失効させる。放置すると pending が立っている
    //   というだけで、追撃質問の経路(comp.score < 85 && !ap.pending)が永久に塞がる。
    if (ap.pending && ap.pending.soft && ap.pending.sent_at &&
        (nowMs - Date.parse(ap.pending.sent_at)) >= 7 * 86400000) ap.pending = null;
    // 2026-09-07 通常の波も WAVE_TTL_D 日で落とす。上の soft と同じ理由を、同じ場所で。
    if (ap.pending && !ap.pending.soft) {
      const _ws = (ap.pending.waves && ap.pending.waves.length) ? ap.pending.waves
        : [{ qids: [...(ap.pending.qids || [])], texts: { ...(ap.pending.asked_texts || {}) },
             sent_at: ap.pending.sent_at, kind: ap.pending.via || "followup" }];
      // 落とすのは「答えのあった相手が、答えられずに置いていった古い波」だけ。
      // 一度も返事の無い相手の波は落とさない。そちらは催促の表(3/7/14/21)と
      // 28日打ち切りが見ている。無反応の相手に機械が送り続ける形にはしない。
      const _lastAns = ap.last_answer_at ? Date.parse(ap.last_answer_at) : 0;
      const _alive = _ws.filter((w) => {
        if (!w.sent_at) return true;
        const _t = Date.parse(w.sent_at);
        if (nowMs - _t < WAVE_TTL_D * 86400000) return true;
        return !(_lastAns > _t);
      });
      if (_alive.length !== _ws.length) {
        const _gone = _ws.filter((w) => _alive.indexOf(w) < 0);
        ap._waves_expired = [...(ap._waves_expired || []),
          { at: now(), qids: _gone.flatMap((w) => w.qids || []) }].slice(-20);
        if (!_alive.length) ap.pending = null;
        else {
          const _at = {};
          for (const w of _alive) Object.assign(_at, w.texts || {});
          ap.pending = { ...ap.pending, waves: _alive,
            qids: [...new Set(_alive.flatMap((w) => w.qids || []))],
            asked_texts: _at, text: Object.values(_at).join("\n"),
            sent_at: _alive[0].sent_at || ap.pending.sent_at };
        }
      }
    }

    // フォーカス未判定なら判定を試みる(回答が既にあれば)
    if (!ap.focus_primary && profile) {
      const f = await classifyFocus(env, store, profile);
      if (f.primary) { ap.focus_primary = f.primary; ap.focus_all = f.all; ap.focus_via = f.via; }
    }
    const comp = profile ? computeCompleteness(profile, ap) : { score: 0, missing: [] };
    ap.completeness = comp.score;

    // 0) 手を引くかどうかを、送る枝より前で一度だけ決める。
    //    2026-08-24: 最初は追撃の枝にだけ「3回無返答で止める」を入れた。走らせたら、
    //    催促の枝が素通りして 3・7・14・21日目に送り続けた。止めたつもりで止まっていない。
    //    止めるなら、送る道が何本あっても同じ場所で止める。
    //
    //    止めたあとは、人が出る。あっぷす様は契約済みのお客様である。
    //    3通送って一度も返事が無いなら、機械が4通目を書く場面ではない。
    /* 2026-09-07 初回ヒアリングが終わった加盟店は、自動で継続ヒアリング(onboarding)に移す。

       これまで立場を変える道は /admin/hearing-mode を人が叩く一手だけだった。
       hearing.js のその分岐にも「既定は prospect であり、ここを明示的に叩かない
       かぎり、誰の届き方も変わらない」と書いてある。書いたとおりに動いていた。

       結果として、加盟して初回ヒアリングまで終えた店が prospect のまま
       3/7/14/21日の催促と28日打ち切りに落ち、そこで会話が終わっていた。
       実測 2026-09-07: hs-partner-001 も hs-partner-002 も hearing_mode は未設定。
       GEO/AEO/LLMO/WebMCP の材料は初回のあとに貯まるものである。そこで止めない。

       触らない相手を決めておく。
         ・人が明示的に立場を決めた店(hearing_mode_at がある)は、その判断を優先する。
         ・初回ヒアリングが終わっていない店は、まだ prospect のままでよい。
         ・member_no の無い見込みの相手には当てない。加盟した店の話である。
       止める仕掛けは今までどおり onboarding 側にある。3回続けて返事が無ければ
       送信をやめて人に回す(ONBOARDING_MAX_UNANSWERED)。 */
    if (!store.hearing_mode && !store.hearing_mode_at &&
        hearing && hearing.completed && store.member_no) {
      store.hearing_mode = "onboarding";
      store.hearing_mode_at = now();
      store.hearing_mode_by = "auto:初回ヒアリング完了";
      /* 2026-09-07 立場を変えたら、止まっていた印は外して回数を数え直す。
         /admin/hearing-mode(人が叩く道)は最初からそうしていたのに、
         この自動の道だけ写し忘れていた。実測: hs-partner-002 は昇格したのに
         prospect 時代に積んだ unanswered_sends が残っていて、
         handOff(3回無返答で人に回す)が昇格したその場で成立し、一通も出せなかった。
         止めた理由は「その立場での回数」なので、立場が変われば数え直すのが筋。 */
      ap.unanswered_sends = 0;
      if (ap.needs_human) delete ap.needs_human;
      log.promoted.push(sid);
      await activityAdd(env, { type: "hearing_mode",
        text: "初回ヒアリングが終わったので、継続ヒアリングに切り替えました(" + sid + ")" });
    }

    const mode = hearingMode(store);
    // 2026-12-16 keep asking (see KEEP_GAP_H). Off unless the store is listed in env.KEEP_ASKING_STORES.
    const keep = keepAsking(env, sid);
    if (keep && ap.needs_human && /回続けて送って、返事が一度も無い/.test(String(ap.needs_human.why || ""))) {
      delete ap.needs_human;
    }
    const handOff = !keep && (mode === "onboarding") &&
                    ((ap.unanswered_sends || 0) >= ONBOARDING_MAX_UNANSWERED);
    if (handOff && !ap.needs_human) {
      ap.needs_human = { since: now(),
                         why: (ap.unanswered_sends || 0) + "回続けて送って、返事が一度も無い" };
    }

    // 1) pending放置 -> 注意喚起 / ペナルティ
    const pol = applyPenaltyPolicy(ap, nowMs);
    // 2026-12-16 keep asking: the nudge schedule also waits KEEP_GAP_H after the last send, so a listed
    // store gets at most one message every second day. The nudge is not lost: it goes out on a later tick.
    const keepWait = keep && !!ap.last_send_at && (nowMs - Date.parse(ap.last_send_at)) < KEEP_GAP_H * 3600 * 1000;
    // The 28-day cap still sets the penalty for a listed store, but does not take that day's send away.
    if (keep && pol.action === "cap") { ap.penalty = pol.penalty; log.penalized.push(sid + ":penalty5"); }
    if (handOff) {
      log.skipped.push(sid + ":onboarding:人に回す(" + (ap.unanswered_sends || 0) + "回無返答)");
    } else if ((pol.action === "nudge1" || pol.action === "nudge2") && !keepWait) {
      const qs = nextQuestions(profile || {}, ap, 1, { keep });
      const nudgeQ = qs.length ? qs : [{ qid: "q_trust", text: QUESTION_BANK.q_trust.text }];
      // 2026-12-16 keep asking: no stand-in q_trust (the same words each time); wait for a question to cool down.
      const r = (keep && !qs.length) ? { ok: false, reason: "keep:送れる設問が全部冷却中" }
        : await sendQuestions(env, store, nudgeQ, "nudge");
      if (r.ok) {
        noteLead(ap, qs);
        ap.nudges = (ap.nudges || 0) + 1;
        ap.last_send_at = now(); // patch39: nudge経路で記録漏れがあった（両店とも None だった）
        // 2026-08-19 patch55: cron の nudge も、送った質問を asked に記録していなかった。
        // 2026-08-19 patch63: ただし q_trust のフォールバックは数えない。フォールバックが出るのは
        //   nextQuestions が空を返したとき、つまりその質問が既に上限か冷却中のとき。
        //   数えると ASK_MAX=3 を食い潰して、その項目を恒久的に聞けなくする。
        if (qs.length) ap.asked = [...(ap.asked || []), ...qs.map((q) => ({ qid: q.qid, at: now(), answered: false, via: "nudge" }))].slice(-50);
        // 2026-08-24: 催促で送った問いも返事待ちに積む。
        //   これまで asked にだけ残していたので、その答えが返ってきても
        //   「何への答えか」を決める材料が消込側に無かった。
        if (qs.length) pushWave(ap, qs, "nudge", now());
        ap.unanswered_sends = (ap.unanswered_sends || 0) + 1;
        if (pol.action === "nudge2") ap.penalty = pol.penalty;
        log.nudged.push(sid + ":" + pol.action + ":" + r.via);
        if (pol.action === "nudge2") log.penalized.push(sid + ":penalty3");
      } else log.skipped.push(sid + ":nudge:" + r.reason);
    } else if (pol.action === "cap" && !keep) {
      ap.penalty = pol.penalty;
      log.penalized.push(sid + ":penalty5");
    }
    // 2) 追撃質問。門は二つ。どちらかが開けば送る。
    //    2026-08-20 reply-resets-cooldown:
    //      これまで見ていたのは「最後に送った時刻」からの72時間だけだった。
    //      相手が返事をしたかどうかを、一度も見ていなかった。
    //      実測(2026-08-20 朝): hs-partner-002 は 8/19 19:08 JST に返事をして pending が消え、
    //      完成度は50。85に届いていないのに、次の質問が飛ぶのは 8/23。答えた人が三日放置される。
    //      無反応の相手を急かさないための門が、答えている相手を止めていた。
    //      これも静かに縮む型。落ちない。例外も出ない。ログにも出ない。ただ会話が止まるだけ。
    //    門A 返事: 最後の返事が最後の送信より後なら、待つ理由がない。
    //             ただし直近 REPLY_GATE_FLOOR_H 時間以内は開けない。相手側の自動応答よけ。
    //    門B 時間: 従来どおり FOLLOWUP_COOLDOWN_H 時間。無反応の相手はこちらで拾う。
    //    連投にはならない。送れば ap.pending が立ち、この枝は次の返事が来るまで通らない。
    //    最大でも「返事1通につき送信1回」。門を開けても回数は増えない。
    //    2026-08-24 立場で門を変える:
    //      返事待ちが開いている間、この枝は一度も通らなかった。見込みの相手には正しい。
    //      契約済みでデータベース構築の期間中の相手(hearing_mode="onboarding")には、
    //      ヒアリングを止めることが、そのまま納品を止めることになる。
    //      だから返事待ちでも、48時間おきに次を送る。ただし3回続けて返事が無ければ止め、
    //      人に回す(ap.needs_human)。機械が同じ調子で送り続けるのは熱心なのではない。
    else if (profile && comp.score < 85) {
      const sinceSend = ap.last_send_at ? (nowMs - Date.parse(ap.last_send_at)) : Infinity;
      const sinceAnswer = ap.last_answer_at ? (nowMs - Date.parse(ap.last_answer_at)) : Infinity;
      const answeredAfterSend = !!ap.last_answer_at &&
        (!ap.last_send_at || Date.parse(ap.last_answer_at) > Date.parse(ap.last_send_at));
      let gate = "";
      if (!ap.pending) {
        gate = (answeredAfterSend && sinceAnswer >= REPLY_GATE_FLOOR_H * 3600 * 1000) ? "reply"
             : (sinceSend >= FOLLOWUP_COOLDOWN_H * 3600 * 1000) ? "cooldown" : "";
      } else if (mode === "onboarding") {
        // 返事待ちが開いていても、契約済みの相手には次を送る。
        // 止める判断は上の handOff で済んでいる。ここは間隔だけを見る。
        const pendAge = ap.pending.sent_at ? (nowMs - Date.parse(ap.pending.sent_at)) : 0;
        if (Math.min(pendAge, sinceSend) >= ONBOARDING_GAP_H * 3600 * 1000) gate = "onboarding";
      }
      // 2026-12-16 keep asking: one question every KEEP_GAP_H hours from the last send, pending or not.
      if (!gate && keep) {
        const pendAgeK = (ap.pending && ap.pending.sent_at) ? (nowMs - Date.parse(ap.pending.sent_at)) : Infinity;
        if (Math.min(pendAgeK, sinceSend) >= KEEP_GAP_H * 3600 * 1000) gate = "keep";
      }
      if (gate) {
        const qs = nextQuestions(profile, ap, ASK_PER_SEND, { keep });
        if (qs.length) {
          const r = await sendQuestions(env, store, qs, "followup");
          if (r.ok) {
            noteLead(ap, qs);
            // 何を訊いたかを qid ごとに残す。答えだけ残っても、
            // あとから「何への答えか」が分からなければ使えない。
            pushWave(ap, qs, "followup", now());
            ap.asked = [...(ap.asked || []), ...qs.map((q) => ({ qid: q.qid, at: now(), answered: false }))].slice(-50);
            ap.last_send_at = now();
            ap.unanswered_sends = (ap.unanswered_sends || 0) + 1;
            log.sent.push(sid + ":" + qs.map((q) => q.qid).join("+") + ":" + r.via + ":" + gate);
          } else log.skipped.push(sid + ":followup:" + r.reason);
        } else if (keep) {
          // 2026-12-16 keep asking: every question is cooling down. Nothing today; the next tick looks again.
          log.skipped.push(sid + ":keep:送れる設問が全部冷却中");
        } else if (gate === "onboarding") {
          // 門は開いたが出せる問いが無い。黙って通り過ぎない。
          log.skipped.push(sid + ":onboarding:送れる設問が残っていない");
        }
      }
    }
    // 3) 継続エンリッチ。基礎が実質埋まった契約店へ、AI引用の材料を絶やさず1問ずつ。
    //    onboarding(契約済み)のみ。無反応でも人には回さず、間隔を広げて待つ(止めない=非スパム)。
    else if (profile && mode === "onboarding" && comp.score >= ENRICH_MIN_COMPLETENESS && !ap.pending) {
      const _ea = ap.enrich_asked || [];
      const _lastAns = ap.last_answer_at ? Date.parse(ap.last_answer_at) : 0;
      const _silent = _ea.filter((a) => Date.parse(a.at) > _lastAns).length;
      const _gapMs = Math.min(ENRICH_GAP_D * (_silent + 1), ENRICH_MAX_GAP_D) * 86400000;
      const _sinceEnrich = ap.enrich_last_at ? (nowMs - Date.parse(ap.enrich_last_at)) : Infinity;
      const _sinceSend = ap.last_send_at ? (nowMs - Date.parse(ap.last_send_at)) : Infinity;
      if (Math.min(_sinceEnrich, _sinceSend) >= _gapMs) {
        const _eq = pickEnrichQuestion(ap, nowMs);
        if (_eq) {
          const _r = await sendQuestions(env, store, [_eq], "enrich");
          if (_r.ok) {
            pushWave(ap, [_eq], "enrich", now());
            ap.pending.soft = true;   // 任意のお願い。催促もペナルティも付けない。7日で失効し次を出せる。
            ap.enrich_asked = [..._ea, { qid: _eq.qid, at: now() }].slice(-60);
            ap.enrich_last_at = now();
            ap.last_send_at = now();
            log.sent.push(sid + ":" + _eq.qid + ":enrich");
          } else log.skipped.push(sid + ":enrich:" + _r.reason);
        }
      }
    }
    store.autopilot = ap;
    // 2026-10-13 (issue #13). A store whose saved copy could not be re-read is skipped (nothing written) and logged;
    // the next tick reads it again. Other errors still end the tick as before.
    // 2026-10-13 (concurrency audit H2). rmw_failed (the per store Durable Object did not answer) is skipped the same
    // way: nothing was written, the next tick retries.
    try { await putStore(env, store, "runDailyTick"); } catch (e) {
      if (!(e && (e.code === "store_read_failed" || e.code === "rmw_failed"))) throw e;
      console.error("[hs-hearing] " + e.code + " in runDailyTick: " + e.key + " skipped, nothing written; the next run retries");
      log.skipped.push(sid + ":" + e.code);
    }
  }
  // 保全エージェント弐号(ウチ回り): 内臓検診と自己修復。結果は guardian:last に記録され、壱号(Actions)が読む。
  log.guardian = await selfHeal(env, stores);
  // 2026-08-19 patch45: last_tick を更新する前に測る。後だと E1 が必ず通ってしまう。
  log.selfcheck = await selfCheck(env, stores);
  await env.HS_HEARING_KV.put("autopilot:last_tick", now());
  await activityAdd(env, { type: "tick", text: "自動運用エージェントが巡回しました(対象 " + log.checked + "店)" });
  return log;
}

/* ------------------------------ 証拠監査(静かな壊れ方の検出) ------------------------------ */
// 2026-08-19 patch45.
// 死活監視は「生きているか」しか見ない。今回の4つの穴は、生きたまま中身だけが止まった。
// だからここでは「動いた証拠が残っているか」を測る。
// 各項目は、何が出れば異常なのかを先に書いてある。落ちた項目だけが通知に載る。
export async function selfCheck(env, stores) {
  const nowMs = Date.now();
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });

  // 2026-08-20 empty-roster-passes-everything.
  //   一覧を走査して違反を挙げる形の検査は、一覧が空だと必ず「違反なし」で通る。
  //   検査は正しい。渡されるものが間違っているだけ。空の部屋を見て「侵入者なし」と報告していた。
  //   指摘: Federico Blanco Sanchez-Llanos 2026-08-20。
  //   「ガードが在る」は、それに食わせている値が壊れているとき、真であって役に立たない答えになる。
  //   だから「違反なし」と「測れていない」を書き分ける。/recompute で
  //   「再現できなかった」と「無効」を分けたのと同じ規則。
  const roster = Array.isArray(stores) ? stores : [];
  const measured = roster.length;
  const scanned = (id, ok, detail) =>
    add(id, measured > 0 && ok,
        measured > 0
          ? detail + "（走査 " + measured + "店)"
          : "走査対象が0店。違反なしではなく、測れていない。名簿が届いていない。");

  // E0 名簿そのものが届いているか。ここが0なら、以下の一覧走査はすべて意味を失う。
  //    KVの接頭辞違い、全件の読み取り失敗、listAllStores の黙った取りこぼし。どれも例外を出さない。
  add("roster_present", measured > 0,
      measured > 0 ? measured + "店を走査対象にした"
                   : "名簿が空。接頭辞違いか全件読み取り失敗。この状態では他の検査は何も保証しない。");

  // E1 巡回そのものが走っているか。last_tick を更新する前に測る。
  //    後で測ると必ず通ってしまい、検査として成立しない。
  const lastTick = await env.HS_HEARING_KV.get("autopilot:last_tick", "text");
  add("tick_alive", !!lastTick && days(nowMs - Date.parse(lastTick)) < 1.1,
      "last_tick=" + (lastTick || "記録なし"));

  // E2 取り込みが起きているか。どこか1店でも14日以内に回答が settle されていること。
  //    橋が落ちていた期間は、ここが必ず落ちる。
  // 2026-08-19 patch46: 全体の最大で判定していたため、動いている1店が
  // 止まっている店を隠していた。実測で、当日取り込めた店が28日沈黙している店を覆った。
  // 店ごとに測る。待ちを抱えたまま14日以上なにも取り込めていない店を名指しする。
  const silent = [];
  let lastAnswer = null;
  for (const s of roster) {
    const ap = s.autopilot || {};
    const a = ap.last_answer_at || null;
    if (a && (lastAnswer === null || a > lastAnswer)) lastAnswer = a;
    const openPending = !!(ap.pending && ap.pending.sent_at);
    const quiet = a ? days(nowMs - Date.parse(a)) : Infinity;
    if (openPending && quiet >= 14) {
      silent.push(s.store_id + ":" + (a ? Math.floor(quiet) + "日沈黙" : "取り込み履歴なし"));
    }
  }
  scanned("ingest_alive", silent.length === 0,
      (silent.length ? silent.join(" ") + " / " : "") + "全体最新=" + (lastAnswer || "一度もなし"));

  // E3 質問が到達可能か。上限まで聞いてなお埋まらない qid は「打ち切り」であって、
  //    放置してよい状態ではない。人が判断すべきものとして必ず名前を出す。
  const retired = [];
  for (const s of roster) {
    const ap = s.autopilot || {};
    const cnt = {};
    for (const a of (ap.asked || [])) cnt[a.qid] = (cnt[a.qid] || 0) + 1;
    const h = await env.HS_HEARING_KV.get("hearing:" + s.store_id, "json");
    const comp = computeCompleteness((h && h.profile) || {}, ap);
    for (const m of comp.missing) if ((cnt[m.qid] || 0) >= 3) retired.push(s.store_id + ":" + m.qid);
  }
  scanned("questions_reachable", retired.length === 0, retired.length ? retired.join(" ") : "打ち切りなし");

  // E4 待ちが放置されていないか。28日はペナルティの打ち切り点。それを超えたら人へ回す。
  const stale = [];
  for (const s of roster) {
    const p = (s.autopilot || {}).pending;
    if (p && p.sent_at && days(nowMs - Date.parse(p.sent_at)) > 28) stale.push(s.store_id);
  }
  scanned("no_stale_pending", stale.length === 0, stale.length ? stale.join(" ") : "放置なし");

  // E5 完成度が動いているか。前回の基準と同じままで14日たった店は、
  //    生きて見えても前に進んでいない。
  const SNAP = "selfcheck:snapshot";
  const prev = (await env.HS_HEARING_KV.get(SNAP, "json")) || {};
  const frozen = [];
  const next = {};
  for (const s of roster) {
    const c = (s.autopilot || {}).completeness;
    const cur = (c === undefined ? null : c);
    const p = prev[s.store_id];
    if (p && p.c !== null && p.c === cur && days(nowMs - Date.parse(p.at)) >= 14) {
      frozen.push(s.store_id + ":" + cur);
    }
    // 動いた店だけ基準日を更新する。動いていない店は据え置いて経過を積ませる。
    next[s.store_id] = (p && p.c === cur) ? p : { c: cur, at: now() };
  }
  // 2026-08-19 patch46: 基準が無い店は「不動なし」ではなく「まだ測れない」。
  // 通ったのか測れていないのかを、見た人が区別できるようにする。
  let noBase = 0;
  for (const s of roster) if (!prev[s.store_id]) noBase++;
  scanned("completeness_moving", frozen.length === 0,
      (frozen.length ? frozen.join(" ") : "不動なし") +
      (noBase ? "（ただし " + noBase + "店は基準未設定。次回から測れる）" : ""));
  await env.HS_HEARING_KV.put(SNAP, JSON.stringify(next));

  // E6 門が開いているのに、出せる質問が無い店。2026-08-20 gate-open-nothing-to-send。
  //    門を増やしたその日に、門が空振りする形も一緒に測る。
  //    「開いた」と「出た」を別々に数えないと、巡回は正常・完成度は不動、という状態が
  //    どこにも表示されないまま続く。E5 が14日たってようやく気づく。それでは遅い。
  const idle = [];
  for (const s of roster) {
    const ap = s.autopilot || {};
    if (ap.pending) continue;
    const h = await env.HS_HEARING_KV.get("hearing:" + s.store_id, "json");
    const prof = (h && h.profile) || null;
    if (!prof) continue;
    const comp = computeCompleteness(prof, ap);
    if (comp.score >= 85) continue;
    const sinceSend = ap.last_send_at ? (nowMs - Date.parse(ap.last_send_at)) : Infinity;
    const sinceAnswer = ap.last_answer_at ? (nowMs - Date.parse(ap.last_answer_at)) : Infinity;
    const answered = !!ap.last_answer_at &&
      (!ap.last_send_at || Date.parse(ap.last_answer_at) > Date.parse(ap.last_send_at));
    const open = (answered && sinceAnswer >= REPLY_GATE_FLOOR_H * 3600 * 1000) ||
                 (sinceSend >= FOLLOWUP_COOLDOWN_H * 3600 * 1000);
    if (!open) continue;
    if (nextQuestions(prof, ap, ASK_PER_SEND).length === 0) {
      idle.push(s.store_id + ":完成度" + comp.score + ":門は開いているが出せる質問が無い");
    }
  }
  scanned("gate_has_something_to_send", idle.length === 0,
      idle.length ? idle.join(" ") : "門が開いた店には出せる質問がある");

  // E7 機械が手を引いた店。2026-08-24。
  //    契約済みの相手に3回続けて送って返事が無ければ、送信を止めて人に回す。
  //    止めたことを、どこにも出さずに止めると、それはただの沈黙になる。
  //    沈黙は「うまくいっている」と見分けがつかない。必ず名前で出す。
  const handoff = [];
  for (const s2 of roster) {
    const ap = s2.autopilot || {};
    if (ap.needs_human) {
      handoff.push(s2.store_id + ":" + (ap.needs_human.why || "理由なし") +
                   ":" + (ap.needs_human.since || "?"));
    }
  }
  scanned("no_handoff_waiting", handoff.length === 0,
      handoff.length ? handoff.join(" ") + " ← 人からの連絡が要る" : "人待ちなし");

  /* E8 印の無い回答。2026-09-10。
     answered() は extra[qid] に attributed の印が無ければ「答え済み」と読む。
     2026-08-24 に印を付け始める前の記録には印が無い。そこに回答でないものが
     入っていると、その設問は空のまま永久に答え済みになる。
     実測(hs-partner-001): q_faqs と q_estimates に 8/20 の「スタッフにバトンタッチ
     できますか」、q_license と q_story に 8/21 の「招待するとグループLINEが組まれます」。
     どれも回答ではない。見つかったのは、人が偶然その欄を覗いたからである。
     偶然を待たない。印の無い欄は、正しいかどうかをここでは判定せず、
     「人が中身を見て決める必要がある欄」として名指しする。
     新しい記録には必ず印が付くので、この一覧は放っておけば増えない。減るだけである。 */
  const unmarked = [], unsorted = [];
  for (const s3 of roster) {
    const h3 = await env.HS_HEARING_KV.get("hearing:" + s3.store_id, "json");
    const ex = (h3 && h3.profile && h3.profile.extra) || null;
    if (!ex) continue;
    for (const q of Object.keys(ex)) {
      if (q === "_unsorted") {
        const u = ex[q];
        unsorted.push(s3.store_id + ":" + ((u && u.at) || "時刻不明") +
                      ":" + ((((u && u.with) || []).join("+")) || "対象不明"));
        continue;
      }
      const v = ex[q];
      if (v && typeof v === "object" && !v.attributed) unmarked.push(s3.store_id + ":" + q);
    }
  }
  scanned("answers_are_marked", unmarked.length === 0,
      unmarked.length
        ? unmarked.join(" ") + " ← 印が無い。中身が回答か、人が見て決めること(空文字で /admin/profile-patch すれば消える)"
        : "回答欄はすべて、どう当てたかの印つき");

  /* E9 当て先の決まっていない返事。2026-09-11。

     切り分け不能(ambiguous)で届いた1通は、回答欄ではなく extra._unsorted に1本だけ置く。
     置いた事実は notify で一度流れるが、流れたら終わりである。誰も当て直さなければ、
     お客様の言葉はそこに座ったまま誰の目にも触れない。
     実測(hs-partner-001): 2026-09-10 11:21 の森下さまの回答
     「toB営業でアポ無し訪問。紹介が徐々に増えている。AIで見つけたお客様は過去1名」
     が _unsorted に入り、返信は定型だった。設問は答え済みにならないので、
     同じことをもう一度お客様に聞くことになる。二度手間はこちら側の落ち度である。

     ここでも中身は判定しない。名指しして、人に回すだけ。
     当て直せば消える。放っておけば残る。それでよい。 */
  scanned("no_unsorted_reply", unsorted.length === 0,
      unsorted.length
        ? unsorted.join(" ") + " ← 当て先の決まっていない返事がある。中身を見て、/admin/profile-patch の extra で当てること"
        : "当て先の決まっていない返事は無し");

  const failed = checks.filter((x) => !x.ok);
  const report = { checked_at: now(), pass: failed.length === 0, failed: failed.map((f) => f.id), checks };
  await env.HS_HEARING_KV.put("selfcheck:last", JSON.stringify(report));
  return report;
}

/* ------------------------------ 保全エージェント弐号(ウチ回り・自己修復) ------------------------------ */
// KVの内臓検診。軽微な破損は自動修復し、直せないものは issues に列挙(壱号がIssue化して報告)。
export async function selfHeal(env, stores) {
  const repaired = [], issues = [];
  for (const s of stores) {
    try {
      // 1) store.token があるのに htok索引が無い -> 張り直し(登録リンク/メール照合が死ぬ事故の自動修復)
      if (s.token) {
        const tok = await env.HS_HEARING_KV.get("htok:" + s.token, "json");
        if (!tok) {
          await env.HS_HEARING_KV.put("htok:" + s.token, JSON.stringify({ store_id: s.store_id, member_no: s.member_no, company: s.company, created_at: now() }));
          repaired.push("htok再構築:" + s.store_id);
        }
      } else {
        issues.push("token未設定(登録リンク無し): " + s.store_id);
      }
      // 2) email逆引き索引の欠け -> 張り直し
      if (s.email) {
        const rev = await env.HS_HEARING_KV.get("email2store:" + s.email.toLowerCase(), "text");
        if (!rev) {
          await env.HS_HEARING_KV.put("email2store:" + s.email.toLowerCase(), s.store_id);
          repaired.push("email索引再構築:" + s.store_id);
        }
      }
      // 3) 必須フィールド欠損の検知(自動では直さない=報告)
      // 2026-08-24: pending(進行中の申込者)は member_no/社名が未確定=正常なので鳴らさない
      if (s.verification !== "pending") {
        if (!s.member_no) issues.push("member_no欠損: " + s.store_id);
        if (!s.company) issues.push("company欠損: " + s.store_id);
      }
      // 4) 検証済みなのにスコア欠損(fail-closed違反状態) -> 報告
      if (s.verification === "verified" && (s.fairness_score == null || isNaN(Number(s.fairness_score)))) {
        issues.push("検証済みなのにスコア欠損(fail-closed違反): " + s.store_id);
      }
      // 5) autopilot枠の初期化漏れ -> 自動修復
      if (!s.autopilot) { s.autopilot = {}; await putStore(env, s, "selfHeal:autopilot初期化"); repaired.push("autopilot初期化:" + s.store_id); }
      // 6) hearingレコードの破損検知
      const hRaw = await env.HS_HEARING_KV.get("hearing:" + s.store_id, "text");
      if (hRaw) { try { JSON.parse(hRaw); } catch (_e) { issues.push("hearing破損(JSON不正): " + s.store_id); } }
    } catch (e) { issues.push("検診失敗: " + s.store_id + " " + String(e).slice(0, 60)); }
  }
  // 7) 共有インデックスの破損 -> バックアップして初期化(活動フィード) / 台帳は初期化しない(報告のみ)
  try { const a = await env.HS_HEARING_KV.get("activity:index", "text"); if (a) JSON.parse(a); }
  catch (_e) { await env.HS_HEARING_KV.put("activity:index", "[]"); repaired.push("activity:index初期化"); }
  try { const d = await env.HS_HEARING_KV.get("dedupe:index", "text"); if (d) JSON.parse(d); }
  catch (_e) { issues.push("dedupe:index破損(重複ゼロ台帳)。自動初期化はしない。リポジトリのdata/yakumo-content-manifest.jsonから再同期を"); }
  const report = { checked: stores.length, repaired, issues, at: now() };
  await env.HS_HEARING_KV.put("guardian:last", JSON.stringify(report));
  return report;
}
export async function guardianStatus(env) {
  const g = (await env.HS_HEARING_KV.get("guardian:last", "json")) || null;
  const t = (await env.HS_HEARING_KV.get("autopilot:last_tick", "text")) || null;
  return {
    last_tick: t,
    last_tick_age_hours: t ? Math.round((Date.now() - Date.parse(t)) / 3600000 * 10) / 10 : null,
    guardian: g ? { at: g.at, checked: g.checked, repaired: g.repaired.length, issues: g.issues.length } : null,
  };
}

/* ------------------------------ 回答取り込み時の消込 ------------------------------ */
/* 2026-08-23: 番号つきの返事を、番号ごとに切り分ける。
   質問は sendQuestions が "1) …" "2) …" と番号を振って送っている。
   返事も番号で返ってくることが多い。そのときは、どの答えがどの質問のものか分かる。

   なぜ要るか。これまでは、2問送って1通返ってくると、
   その本文を2つの質問の両方に同じまま入れていた。
   片方にしか答えていなくても、もう片方も「答えが入った」ことになる。
   落ちない。例外も出ない。ただ、聞いていない質問に、
   別の質問の答えが入ったまま残る。
   この状態で算定要件データベースに取り込めば、
   実地指導について尋ねた欄に、集客の話が入る。
   データベースが厚くなるほど、この取り違えは見つけにくくなる。

   切り分けられなかったときは、切り分けられなかったと書く。
   推測で割り当てない。attributed:"ambiguous" は、
   取り込み側(collect_field_reports.py)で人の確認に回る。 */
export function splitNumberedReply(rawText, n) {
  const t = String(rawText || "");
  if (n < 2) return null;
  const marks = [];
  for (let i = 1; i <= n; i++) {
    const circ = "①②③④⑤⑥⑦⑧⑨".charAt(i - 1);
    const re = new RegExp("(?:^|\\n)[ \u3000]*(?:\\(" + i + "\\)|" + i +
                          "[)）.．、,:：]|" + circ + ")[ \u3000]*", "m");
    const m = re.exec(t);
    if (!m) return null;
    marks.push({ start: m.index + (m[0].startsWith("\n") ? 1 : 0), end: m.index + m[0].length });
  }
  // 番号が本文の中で昇順に並んでいなければ、番号ではなく別の数字である。
  for (let i = 1; i < marks.length; i++) if (marks[i].start <= marks[i - 1].start) return null;
  const parts = [];
  for (let i = 0; i < marks.length; i++) {
    const to = (i + 1 < marks.length) ? marks[i + 1].start : t.length;
    parts.push(t.slice(marks[i].end, to).trim());
  }
  // どれか一つでも空なら、切り分けは成立していない。
  if (parts.some((x) => !x)) return null;
  return parts;
}

/* 2026-08-25: 加盟店が「質問」してきたとき等、回答ではないが engaged な事実を残す。
   返事待ち(pending)は消さない。答えていないので、追撃の巡回はそのまま続く。
   だが督促の罰点(penalty)と人送りの印(needs_human)は解く。
   engaged な相手を、黙っている相手として督促し続けない。
   nudges と pending.sent_at は触らない(未回答の設問の時計は止めない)。 */
export function noteEngagement(store) {
  if (!store) return null;
  const ap = store.autopilot || (store.autopilot = {});
  ap.penalty = 0;
  ap.unanswered_sends = 0;
  if (ap.needs_human) delete ap.needs_human;
  ap.last_answer_at = now();
  store.autopilot = ap;
  return ap;
}

export function settlePendingOnAnswer(store, rawText) {
  const ap = store.autopilot || {};
  // 返事が来たという事実だけは、どの道でも同じように残す。
  const recover = () => {
    ap.nudges = 0;
    ap.penalty = 0;                 // 回答が来たら即回復(誠実設計)
    ap.unanswered_sends = 0;
    if (ap.needs_human) delete ap.needs_human;
    ap.last_answer_at = now();
  };
  const p = ap.pending;
  if (p && p.qids && p.qids.length) {
    // 2026-08-24: 返事待ちを「波」で持つようにした。
    //   これまでは1通の返事を、返事待ちに載っている全部の設問に当てていた。
    //   催促で1問足したあとに返事が来ると、その1通が2問にも3問にも入る。
    //   人は、いま届いた文面に番号で答える。だから、いちばん新しい波に先に当てる。
    //   古い波は返事待ちのまま残す。当てられないものを当てたことにしない。
    const waves = (p.waves && p.waves.length) ? p.waves
      : [{ qids: [...p.qids], texts: { ...(p.asked_texts || {}) },
           sent_at: p.sent_at, kind: p.via || "followup" }];
    const last = waves[waves.length - 1];
    const lastParts = splitNumberedReply(rawText, last.qids.length);
    const hasNumber = /(?:^|\n)[ \u3000]*(?:\(\d\)|\d[)）.．、,:：]|[①②③④⑤⑥⑦⑧⑨])/m.test(String(rawText || ""));

    let qids, texts, parts, how, waveMatched;
    if (waves.length === 1) {
      // 波が一つ。これまでと同じ。
      qids = [...p.qids]; texts = { ...(p.asked_texts || {}) };
      parts = splitNumberedReply(rawText, qids.length);
      how = parts ? "numbered" : (qids.length > 1 ? "ambiguous" : "sole");
      waveMatched = true;
    } else if (lastParts) {
      // 2026-08-25: ここは「新しい波の番号と揃ったから切り分けられている」と読んでいた。
      //   本番で崩れた。合同会社アップス様は、昨日送った2問に 1) 2) で答えられた。
      //   その返事が届く前に、こちらが別の2問を送っていた。個数がどちらも2で、
      //   番号の見た目が一致しただけで、今日の設問への答えとして numbered で記録した。
      //     q_faqs     ← 「２」          (実際は昨日の『1 利用者を増やす / 2 看護師の採用』への答え)
      //     q_ai_place ← 事業所の特色の文 (実際は昨日の『他と違うところ』への答え)
      //   住所も電話番号も、以後は答え済み扱いで二度と聞かれない。
      //
      //   splitNumberedReply が見ているのは、番号が昇順に並んでいることと、
      //   各部分が空でないことだけである。その番号がどの便のものかは判らない。
      //   波が二つ以上開いている時点で、番号は一意ではない。
      //   一意でないものを、一番自信のある印で記録してはいけない。
      qids = [...last.qids]; texts = { ...last.texts };
      parts = lastParts; how = "ambiguous_waves"; waveMatched = true;
    } else if (last.qids.length === 1 && !hasNumber) {
      // 新しい波は1問で、返事に番号は無い。いちばん最後に届いた1問への返事とみるのが自然だが、
      // 古い波への返事である可能性は消えない。だから決めつけず、名前を変えて人に回す。
      qids = [...last.qids]; texts = { ...last.texts };
      parts = null; how = "recent_wave"; waveMatched = true;
    } else {
      // どの波にも当てられない。返事待ち全体を、切り分け不能として閉じる。
      qids = [...p.qids]; texts = { ...(p.asked_texts || {}) };
      parts = splitNumberedReply(rawText, qids.length);
      how = parts ? "numbered" : (qids.length > 1 ? "ambiguous" : "sole");
      waveMatched = false;
    }

    const extraPatch = {};
    /* 2026-09-07 当てられないものを、当てたことにしない(実装をコメントに追いつかせる)。

       parts が無く qids が複数のとき、これまでは qids 全部に同じ rawText を配っていた。
       attributed に "ambiguous" と書けば正直だと考えていたが、実害が出た。

       実測 2026-09-07 01:09Z: 堤さま(hs-partner-001)から届いた
         「@森下 真也 宜しくです!」
       は、こちらへの返事ではなく他所へ宛てた私信だった。それが、その朝に送った
       q_cn_zairyo_ugoki と q_ai_summary の回答欄へ両方コピーされ、機械は
       「いただいた内容は担当が確認し、掲載に必要なところを整えます」と返した。
       お客様は誤って送っただけで、その後トークから消えている。

       設問が死ぬわけではない(answered() が ambiguous を弾く)。だが、お客様の
       回答欄に別人宛の文が残り、それに対して掲載を約束する返事をしたことが害である。
       証拠は残す。ただし回答欄ではない場所に、1本だけ。判断は人に渡す。 */
    const copyRisk = !parts && qids.length > 1;
    if (copyRisk) {
      extraPatch._unsorted = {
        text: S(rawText, 3000), at: now(), attributed: how, with: [...qids],
        asked: qids.map((q) => S(texts[q] || (p.asked_texts || {})[q] || "", 200)).join(" / "),
      };
      const _t = new Set(qids);
      ap.asked = (ap.asked || []).map((a) => (_t.has(a.qid) ? { ...a, replied_at: now() } : a));
      ap.last_attributed = how;
      ap.last_attributed_at = now();
      // recover() は返事が来たことへの回復(督促の罰点と人送りの印を外す)。
      // 当て直しが要るという別の理由で人に回すので、回復の「後」に立てる。順序が要る。
      recover();
      ap.needs_human = { since: now(),
        why: "1通の返事をどの設問に当てるか決められない(" + qids.join("+") + ")" };
      store.autopilot = ap;
      return extraPatch;
    }
    qids.forEach((qid, i) => {
      extraPatch[qid] = {
        text: S(parts ? parts[i] : rawText, 3000),
        at: now(),
        // どうやってこの答えに辿り着いたかを残す。
        //   sole        … その質問だけを送って返ってきた
        //   numbered    … 番号で切り分けられた
        //   recent_wave … 直近に送った1問への返事とみなした(推定。人が確かめる)
        //   ambiguous   … 複数送って1通返り、切り分けられなかった
        //   ambiguous_waves … 返事待ちの便が二つ以上あり、番号がどの便のものか決められない
        attributed: how,
        with: qids.filter((x) => x !== qid),
        asked: S(texts[qid] || (p.asked_texts || {})[qid] || "", 600),
      };
    });
    // 2026-08-19 patch44: 返事が来たことと、その質問が埋まったことは別の事実。
    // 中身を確かめずに埋まった印を立てない。埋まったかは computeCompleteness が決める。
    // 返事が来た事実は消さずに残す。
    // 2026-08-25: どう当てたかを店にも残す。返信を書く側が、これを見て口を選ぶ。
    //   判らないまま「受け取りました、掲載します」と言わせないために要る。
    ap.last_attributed = how;
    ap.last_attributed_at = now();
    const settled = new Set(qids);
    ap.asked = (ap.asked || []).map((a) => (settled.has(a.qid) ? { ...a, replied_at: now() } : a));

    const remain = waveMatched
      ? waves.slice(0, -1).map((w) => ({ ...w, qids: w.qids.filter((q) => !settled.has(q)) }))
                          .filter((w) => w.qids.length)
      : [];
    if (remain.length) {
      const at = {};
      // 2026-09-11 締めた設問の問い文が、ここに残り続けていた。
      //   w.qids は絞り込んであるのに w.texts は送った当時のまま全部入っている。
      //   p.text は /register-info の pending_question としてそのまま用紙に出るので、
      //   答え終えた設問が、用紙の上でもう一度お客様に出ることになる。残す分だけ写す。
      for (const w of remain) for (const q of (w.qids || [])) {
        const t = (w.texts || {})[q]; if (t) at[q] = t;
      }
      p.waves = remain;
      p.qids = [...new Set(remain.flatMap((w) => w.qids))];
      p.asked_texts = at;
      p.text = Object.values(at).join("\n");
      // 2026-09-07 ここで p.sent_at = now() としていた。返事が来るたび、まだ答えて
      //   いない古い波の時計まで巻き戻る。実測: hs-partner-001 は 9/4 の返事で
      //   返事待ちの時計が 9/3 に戻り、抱えているのは 8/21 と 8/25 の波だった。
      //   催促の日数表(3/7/14/21)も、波の寿命も、そこから数え直しになる。
      //   残した波の時計は、その波を送った時刻のままにする。動かせば嘘になる。
      p.sent_at = remain[0].sent_at || p.sent_at;
      ap.pending = p;
    } else {
      ap.pending = null;
    }
    recover();
    store.autopilot = ap;
    return extraPatch;
  }
  recover();
  store.autopilot = ap;
  return {};
}

/* 2026-09-11 用紙から、設問ごとに答えが返ってきたときの締め方。

   実測 2026-09-10 11:17 リフォーム職人株式会社(No.001) 森下さまから:
     「いただいたフォーム内を確認させていただいたのですが、回答欄がなく、
      "フォームで回答する"と"登録を完了する"のループとなってしまうため」
   用紙には、こちらが LINE で聞いた設問が一問も載っていなかった。
   /register-info は pending_question を返していたのに、用紙が一度も読んでいない。

   用紙から返る答えは、どの設問への答えかが最初から判っている。
   推し量る必要が無い。だから attributed は "form" 一つで足りる。
   ambiguous も recent_wave も、ここでは起こりようがない。 */
export function settleByQid(store, answers) {
  const ap = store.autopilot || {};
  // 返事が来たという事実だけは、どの道でも同じように残す。
  ap.nudges = 0;
  ap.penalty = 0;
  ap.unanswered_sends = 0;
  if (ap.needs_human) delete ap.needs_human;
  ap.last_answer_at = now();

  const list = (Array.isArray(answers) ? answers : [])
    // 空白だけの欄は「書かれていない」。書かれていないものを答えとして立てない。
    .map((a) => ({ qid: S(a && a.qid, 60).trim(), text: S(a && a.text, 3000).trim() }))
    .filter((a) => a.qid && a.text);
  if (!list.length) { store.autopilot = ap; return {}; }

  const p = ap.pending;
  const askedTexts = (p && p.asked_texts) || {};
  const extraPatch = {};
  for (const a of list) {
    extraPatch[a.qid] = {
      text: a.text,
      at: now(),
      attributed: "form",   // 用紙の欄に直接書かれた。当て直しは要らない。
      with: [],
      asked: S(askedTexts[a.qid] || "", 600),
    };
  }
  const settled = new Set(list.map((a) => a.qid));
  ap.asked = (ap.asked || []).map((x) => (settled.has(x.qid) ? { ...x, replied_at: now() } : x));
  ap.last_attributed = "form";
  ap.last_attributed_at = now();

  if (p && Array.isArray(p.qids) && p.qids.length) {
    const waves = (p.waves && p.waves.length) ? p.waves
      : [{ qids: [...p.qids], texts: { ...askedTexts }, sent_at: p.sent_at, kind: p.via || "followup" }];
    const remain = waves
      .map((w) => ({ ...w, qids: (w.qids || []).filter((q) => !settled.has(q)) }))
      .filter((w) => w.qids.length);
    if (remain.length) {
      const at = {};
      for (const w of remain) for (const q of w.qids) {
        const t = (w.texts || {})[q]; if (t) at[q] = t;
      }
      p.waves = remain;
      p.qids = [...new Set(remain.flatMap((w) => w.qids))];
      p.asked_texts = at;
      p.text = Object.values(at).join("\n");
      // 残した波の時計は動かさない。催促の日数(3/7/14/21)はそこから数えている。
      p.sent_at = remain[0].sent_at || p.sent_at;
      ap.pending = p;
    } else {
      ap.pending = null;
    }
  }
  store.autopilot = ap;
  return extraPatch;
}

/* ------------------------------ KIRA 自動採点(相場表内蔵・決定的) ------------------------------ */
// 2026-08-22 auto-score. スコアとティアは、これまで /admin/verify に人が手入力していた。
//   ここに決定的な採点を置き、実見積が MIN_AUDIT_ESTIMATES 本に達したら自動で verified 化できるようにする。
//   価格レンジは souba-db の写しをコード内に内蔵。同じ品目・金額を入れれば誰でも同じ判定が再現できる。
//   誠実度チェック(諸経費率・一式隠蔽・型番/仕様・保証・営業文言・支払条件)は全て決定的。
//   価格が alert(危険水準)か、ハードな誠実度違反があれば auto_verify=false。fail-closed。近道は作らない。
//
//   採点の材料は estimates_for_audit の各要素。抽出側(kira-line)が入れる想定フィールド:
//     work(工種), amount(その見積の総額,円), detail,
//     shokei(諸経費の額,円|null), lump_lines(内訳の無い「一式」行の数,集計行は除く),
//     has_spec(型番/塗料名/寸法が有るか), has_warranty(施工保証年数の記載が有るか),
//     urgency(今日だけ/特別価格 等), insurance_bait(火災保険で実質0円 等), upfront_over_half(着手金が過半),
//     lines(任意): [{ name, qty, unit_price }]  価格レンジ判定に使う。無ければ誠実度のみで採点。
//   足りないフィールドは「不明」として安全側に倒す(捏造しない)。

// souba-db の写し。min/avg/max は「製品込み・工事込み・1単位あたり(円)」。
export const KIRA_BANDS = {
  mado_inner_large: { label: "内窓設置 掃き出し窓(大) 1箇所", min: 100000, avg: 150000, max: 200000 },
  mado_inner_small: { label: "内窓設置 腰窓・小窓 1箇所",     min: 40000,  avg: 70000,  max: 100000 },
  mado_insulation:  { label: "窓断熱 内窓設置 1箇所",         min: 30000,  avg: 60000,  max: 80000 },
  door_cover_std:   { label: "玄関ドア カバー工法 片開き標準", min: 200000, avg: 300000, max: 380000 },
  door_cover_mid:   { label: "玄関ドア カバー工法 中級",       min: 300000, avg: 400000, max: 500000 },
  glass_special:    { label: "真空/特殊(防犯含む)ガラス交換", min: 100000, avg: 150000, max: 200000 },
  glass_bath:       { label: "浴室強化ガラス交換",             min: 35000,  avg: 55000,  max: 80000 },
};
// 適正 max のこの倍を超えたら alert(危険水準)。KIRA本診断の danger 相当。
export const KIRA_DANGER_MULT = 1.6;
// 自動掲載を許す最低スコア。これ未満(ただしハード違反は無い)は、自動掲載せず人の目に回す。
export const AUTO_VERIFY_MIN_SCORE = 70;

const _has = (t, arr) => { const s = String(t || ""); return arr.some((k) => s.indexOf(k) >= 0); };

// 工種名/行名を相場表のキーに寄せる。分からなければ null(価格レンジ判定はスキップ)。
export function classifyWork(text) {
  const t = String(text || "");
  if (_has(t, ["内窓", "二重窓", "リプラス", "インプラス", "プラマード"])) {
    if (_has(t, ["掃き出し", "掃出", "テラス", "大"])) return "mado_inner_large";
    if (_has(t, ["腰窓", "小窓", "小"])) return "mado_inner_small";
    return "mado_insulation";
  }
  if (_has(t, ["玄関ドア", "玄関扉", "リシェント", "ドアリモ", "カバー工法"]) && _has(t, ["玄関", "ドア", "扉", "リシェント", "ドアリモ"])) {
    if (_has(t, ["断熱", "採風", "採光", "親子", "中級", "高級"])) return "door_cover_mid";
    return "door_cover_std";
  }
  if (_has(t, ["浴室"]) && _has(t, ["ガラス"])) return "glass_bath";
  if (_has(t, ["防犯ガラス", "真空ガラス", "合わせガラス", "複層ガラス", "ガラス交換", "ガラス"])) return "glass_special";
  return null;
}

// 1つの見積の価格レンジ判定。lines があれば行ごと、無ければ工種+総額で1回だけ試す。
function _priceLevels(est) {
  const out = [];
  const lines = Array.isArray(est && est.lines) ? est.lines : [];
  const check = (name, unit) => {
    const key = classifyWork(name);
    if (!key || !(unit > 0)) return;
    const b = KIRA_BANDS[key];
    let level = "ok", vs = unit / b.avg;
    if (unit > b.max * KIRA_DANGER_MULT) level = "alert";
    else if (unit > b.max) level = "watch";
    out.push({ band: key, label: b.label, unit, level, vs_avg_pct: Math.round((vs - 1) * 100) });
  };
  if (lines.length) {
    for (const ln of lines.slice(0, 30)) {
      const q = Number(ln && ln.qty) || 1;
      const up = Number(ln && ln.unit_price) || 0;
      check((ln && ln.name) || est.work, up || (q ? Number(ln && ln.amount) / q : 0));
    }
  }
  // lines が無く、総額が単一工種っぽい(数量1)ときだけ総額で1回試す。多工種の総額は判定しない。
  if (!out.length && Number(est && est.amount) > 0 && Number(est && est.qty || 1) === 1) {
    check(est.work, Number(est.amount));
  }
  return out;
}

// profile.estimates_for_audit から適正度スコア/誠実度ティア/赤旗を決定的に出す。
export function scoreEstimates(profile) {
  const ests = Array.isArray(profile && profile.estimates_for_audit) ? profile.estimates_for_audit : [];
  const n = ests.length;
  let score = 100;
  const hard = [];   // 過剰請求・欺瞞のハード赤旗(alert)
  const soft = [];   // 確認推奨(watch)
  const priceLevels = [];
  let priceChecked = 0;
  let warrantyAny = false;
  let signalCount = 0; // 採点に使える実データ(諸経費 or 明細 or 誠実度フラグ)を持つ見積の数

  for (const e of ests) {
    const amount = Number(e && e.amount) || 0;
    const shokei = (e && e.shokei != null) ? Number(e.shokei) : null;
    const work = (e && e.work) || "";
    // この見積が採点材料を持っているか。諸経費の額(0も可)か、単価の分かる明細が要る。
    //   誠実度フラグ(型番/保証等)だけでは自動掲載の根拠にしない。諸経費が読めない見積は人の目に回す。
    const hasSignal = (shokei != null) || (Array.isArray(e && e.lines) && e.lines.length > 0);
    if (hasSignal) signalCount++;

    // 諸経費率(決定的)。20%超はハード、16-20%は watch。
    if (shokei != null && amount > 0) {
      const r = shokei / amount;
      if (r > 0.20) { hard.push("諸経費が総額の20%超(" + Math.round(r * 100) + "%): " + work); score -= 25; }
      else if (r > 0.16) { soft.push("諸経費が16-20%(" + Math.round(r * 100) + "%): " + work); score -= 5; }
    }
    // 一式隠蔽(決定的)。内訳の無い一式行が3つ以上はハード、1-2は watch。
    const lump = Number(e && e.lump_lines) || 0;
    if (lump >= 3) { hard.push("内訳の無い「一式」が" + lump + "行: " + work); score -= 20; }
    else if (lump >= 1) { soft.push("内訳の無い「一式」が" + lump + "行: " + work); score -= 5; }
    // 型番/仕様(決定的)。明示が無ければ watch。
    if (e && e.has_spec === false) { soft.push("型番/塗料名/寸法の記載が薄い: " + work); score -= 5; }
    // 営業圧(決定的・ハード)
    if (e && e.urgency === true) { hard.push("今日だけ/特別価格などの緊急煽り: " + work); score -= 15; }
    if (e && e.insurance_bait === true) { hard.push("火災保険で実質0円などの誘導: " + work); score -= 20; }
    if (e && e.upfront_over_half === true) { soft.push("着手金が過半: " + work); score -= 8; }
    if (e && e.has_warranty === true) warrantyAny = true;

    // 価格レンジ(内蔵表・決定的)
    for (const pl of _priceLevels(e)) {
      priceChecked++;
      priceLevels.push(pl);
      if (pl.level === "alert") { hard.push("価格が危険水準(" + pl.label + " " + (pl.vs_avg_pct >= 0 ? "+" : "") + pl.vs_avg_pct + "%): " + work); score -= 15; }
      else if (pl.level === "watch") { soft.push("適正上限超だが危険未満(" + pl.label + " +" + pl.vs_avg_pct + "%): " + work); }
    }
  }
  // 価格 watch は本数に依らず合計マイナス6を上限(honest な店を過度に削らない)
  const priceWatch = priceLevels.filter((p) => p.level === "watch").length;
  if (priceWatch) score -= Math.min(6, priceWatch * 3);
  // 保証年数がどの見積にも無い(書式上の欠落・ソフト)
  if (n > 0 && !warrantyAny) { soft.push("施工保証の年数が見積書に無い(全件共通)"); score -= 2; }

  if (score < 0) score = 0;
  if (score > 100) score = 100;

  const hardAlert = hard.length > 0;
  let tier = "F";
  if (score >= 90) tier = "A";
  else if (score >= 80) tier = "B";
  else if (score >= 70) tier = "C";
  else if (score >= 60) tier = "D";
  else if (score >= 50) tier = "E";

  const enoughEvidence = n >= MIN_AUDIT_ESTIMATES;
  // 採点材料を持つ見積が規定本数に届いていなければ「測っていない」。薄い取り込みだけで自動掲載しない。
  const enoughSignal = signalCount >= MIN_AUDIT_ESTIMATES;
  const autoVerify = enoughEvidence && enoughSignal && !hardAlert && score >= AUTO_VERIFY_MIN_SCORE;
  let reason;
  if (!enoughEvidence) reason = "証拠不足(実見積 " + n + "/" + MIN_AUDIT_ESTIMATES + " 本)。分母の無いスコアは出さない。";
  else if (!enoughSignal) reason = "抽出データが採点に足りない(諸経費/明細を持つ見積 " + signalCount + "/" + MIN_AUDIT_ESTIMATES + " 本)。自動掲載せず人の確認へ。";
  else if (hardAlert) reason = "ハードな赤旗を検知したため自動掲載せず、人の確認に回す(fail-closed): " + hard.slice(0, 3).join(" / ");
  else if (score < AUTO_VERIFY_MIN_SCORE) reason = "スコア " + score + " が自動掲載の下限(" + AUTO_VERIFY_MIN_SCORE + ")未満。人の確認に回す。";
  else reason = "自動掲載の条件を満たす(証拠十分・ハード赤旗なし・スコア" + score + ")。";

  return {
    evidence_count: n,
    signal_count: signalCount,
    fairness_score: score,
    integrity_tier: tier,
    red_flags_detected: hard.length,
    red_flags: hard.slice(0, 8),
    confirm_notes: soft.slice(0, 8),
    price_levels: priceLevels.slice(0, 20),
    price_checked: priceChecked,
    hard_alert: hardAlert,
    auto_verify: autoVerify,
    reason,
  };
}

/* 2026-09-15 人の番の名簿(humanRoster)。

   起きたこと。あっぷす様(kira-wbbk99p9)は 8/29 を最後に返事が無く、機械は
   9/10 と 9/12 に送って 9/13 に needs_human を立てて手を引いた。設計どおりである。
   ところが手を引いたあとを誰も拾わず、17 日が過ぎた。002 も同じ形で 9/12 から止まっていた。
   needs_human は「人が電話をかけるべき店の名簿」のはずだったが、名簿として毎日
   目に入る場所に無かった。日次の通知は「返事待ち」(pending のある店)しか並べず、
   001 のように pending が空で needs_human だけ立った店は一行も出ない。

   ここでやること。機械が手を引いた店と、返事が長く止まっている店を、名前と日数で
   並べる。判定はしない。並べるだけ。並んだ店に電話するのは人の仕事で、これは
   そのための表である。

   並べる条件。
     (a) needs_human が立っている店。理由と、立ってからの日数。
     (b) onboarding の店で、最後の返事から STALE_ANSWER_D 日以上。
         prospect は入れない。prospect は催促の表(3/7/14/21)と 28 日打ち切りが見ている。
         onboarding は「契約済み、初回ヒアリング済み」の相手で、黙られたら人が出る側。
   順序は (a) が先、次に沈黙の長い順。 */
export const STALE_ANSWER_D = 14;
export function humanRoster(stores, nowMs) {
  const out = [];
  const t0 = Number.isFinite(nowMs) ? nowMs : Date.now();
  const days = (iso) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? Math.floor((t0 - t) / 86400000) : null;
  };
  for (const s of stores || []) {
    if (!s || !s.store_id) continue;
    const ap = s.autopilot || {};
    const nh = ap.needs_human && typeof ap.needs_human === "object" ? ap.needs_human : null;
    const silentD = days(ap.last_answer_at);
    const mode = hearingMode(s);
    const stale = mode === "onboarding" && silentD != null && silentD >= STALE_ANSWER_D;
    if (!nh && !stale) continue;
    const pendN = ap.pending && Array.isArray(ap.pending.qids) ? ap.pending.qids.length : 0;
    out.push({
      store_id: s.store_id,
      company: s.company || s.name || s.store_id,
      member_no: s.member_no || null,
      kind: nh ? "人送り" : "沈黙",
      human_since_d: nh ? days(nh.since) : null,
      why: nh ? String(nh.why || "").slice(0, 60) : "",
      silent_d: silentD,
      pending_n: pendN,
      mode,
    });
  }
  out.sort((a, b) => {
    if ((a.kind === "人送り") !== (b.kind === "人送り")) return a.kind === "人送り" ? -1 : 1;
    return (b.silent_d == null ? -1 : b.silent_d) - (a.silent_d == null ? -1 : a.silent_d);
  });
  return out;
}
export function formatRoster(entries) {
  if (!entries || !entries.length) return "";
  const lines = entries.map((e) => {
    const head = "  " + e.company + (e.member_no ? "(" + e.member_no + ")" : "");
    const a = e.kind === "人送り"
      ? " 人送り" + (e.human_since_d == null ? "" : e.human_since_d + "日") + (e.why ? " 理由:" + e.why : "")
      : " 沈黙";
    const b = e.silent_d == null ? " 最終回答なし" : " 最終回答" + e.silent_d + "日前";
    const c = e.pending_n ? " 返事待ち" + e.pending_n + "問" : "";
    return head + a + b + c;
  });
  return "\n人の番(電話する名簿):\n" + lines.join("\n");
}
