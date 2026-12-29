// hs-verify-gate
// MCP Verification Gate / 検証の扉  (v0 適合性チェッカー)
//
// 目的:
//   申請された MCP エンドポイントを実測し、5条件への適合を決定論的に判定する。
//   人の裁量を入れない。だから無料で開放できる。
//
// 設計の芯:
//   - 実測のみ。自己申告は判定材料にしない(エンドポイントを実際に叩く)。
//   - fail-closed。判定できない項目は "unknown" ではなく不適合として扱う。
//   - 申請者が事前に自分で走らせられる(公開エンドポイント)。落ちる理由が自分で分かる。
//   - 判定結果に SHA-256 を付す。扉自身が扉の基準を満たす。
//   - 称号名・条件の重みは CONFIG で差し替え可能(仕様確定前でも動く)。
//
// 口:
//   POST /check   { "endpoint": "https://..." }   適合性チェックを実行
//   GET  /spec                                    条件の仕様(機械可読)
//   GET  /health                                  死活

import { recomputeHandler, verifyEventHandler, RECOMPUTE_USAGE, VERIFY_EVENT_USAGE } from "./recompute.js";
import { readingProblem, exactProblem, notOneReading, protoMemberPath, setOwn, copyWithout, PROTO_CARD_REASON } from "./one_reading.js";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

// 公開・読み取り専用のチェッカーなので、誰でもブラウザから叩けるよう CORS を開く。
// これが無いと shield ドメインの検証ディレクトリから /self・/check を実測取得できない。
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, a2a-extensions, x-a2a-extensions, a2a-version, mcp-session-id, mcp-protocol-version",
  "access-control-expose-headers": "a2a-extensions, x-a2a-extensions, mcp-session-id, mcp-protocol-version",
  "access-control-max-age": "86400"
};

// 0.3.0. 時刻座標。追補 NENRIN_COORDINATE_v1_ADDENDUM_instants_v1.md の実装。
// 追補は anchor 前の 2026-09-05 に §6 を書き直した(Federico の freshness_beacon を先行技術として明記)。
// 0.3.0 配備時の sha256 は c4929b29...、書き直し後(anchor 対象)は e228dfd8...。規則本体は同じ。
import * as nenrin from "./nenrin_instant.js";
import { keyHistoryDocument, cardJwksKeys } from "./key_history.js";
import { answerWitnessRequest, measureWitnessSurfaces, loadWitnessKeyFromEnv, extractRequest as extractWitnessRequest, rpcReplyResult as witnessRpcResult, WITNESS_SURFACES } from "./witness.js";
import { aeRoute } from "./ae_challenge.js";
// 2026-10-13 (concurrency audit G4, G5). 掃引の単走。cron と運営の POST /sweep が重なると、履歴と変化ログと窓の塩を
// 二つの古い写しから書く。Durable Object の lease で一度に一本だけ走らせる。中身は src/sweep_lease.js。
import { SweepLeaseDO, acquireSweepLease, releaseSweepLease } from "./sweep_lease.js";
export { SweepLeaseDO };

// 仕様確定までの暫定値。名称や閾値はここだけ直せば全体に効く。
const CONFIG = {
  version: "0.4.26",  // 2026-12-29. 0.4.26: 他人が書いた JSON を読んで「有効」「一致」「同意」と言う所で、読み手によって読みが替わる物をその読みに決め打ちせず、cannot be read the same way by every reader と言って断る (src/one_reading.js)。欄を写す所は Object.fromEntries と Object.defineProperty にし、どんな名の欄も落とさない。card のどこかに __proto__ という名の欄があれば署名は verified false。card、jwks、署名の protected header、/.well-known/mcp-conduct.json、写しの記録、POST /recompute と POST /verify-event と MCP の verify_verdict の本文、/verify-event の content は、同じ名が 2 度ある物、double に入らない数、640 桁を超える数、200 段を超える入れ子を断る (規則は nenrin-verify の read_json_file と同じ)。preflight_agent と証人が読む card、/ae の本文、beacon の block の時刻も同じ。読みが 1 つに決まらない card は条件 2 を通さない。書いてある値を double が持てない数 (9007199254740993 など) は、署名、写しの記録、/recompute、/verify-event、verify_verdict、証人の読む card で同じ言葉で断る (条件 2 は落とさない)。読みが 1 つに決まらない tools/list の答えには表面の指紋を出さず、canonicalization を refused にして理由を書く (条件と status は替えない)。/recompute は -0 を RFC 8785 のとおり 0 と書く (0.4.25 までは -0 と書いていた)。読みが 1 つに決まる物の判定、status、条件、record_sha256 の再計算の規則と、過去の記録の bytes は替えない。card の version 行が変わるので card は署名し直す。 2026-12-28. 0.4.25: 記録の最上位に item_capture を足す。項目の url (既定は A2A の agent card、POST /check の mcp_server_card_url があれば MCP の server card、同じ origin の時だけ) を 1 回だけ GET し、byte の sha256 と長さと status と時刻を書く。取れない時は not-measured と理由 (中継の故障は gate-side failure と書く)。上限は 1 MiB と 10 秒、リダイレクトは同じ origin の中だけ (今の probeFetch のまま)。中身は持たん。判定の規則、status、条件、record_sha256 の再計算の規則は替えない。過去の記録の bytes と sha256 は替わらない (新しい欄は 0.4.25 からの記録にだけある)。A2A の agent card は条件 2 と同じ 1 回の GET の byte から取り、GET は足さない (掃引の 1 行の本数は替わらない)。MCP の server card は渡された時だけ 1 回 GET する。表面の指紋 (checks.mcp_endpoint.detail.surface) に manifest_sha256 を足す。manifest_hash (16 字) の元の sha256 の全長 64 字で、manifest_hash の隣に置く。manifest_hash は替えん。manifest_sha256 の無い前の表面と比べても変化とは言わない。webhook の説明 (/openapi.json) と GET /watch の note の「条件が替わった時だけ」を、実際の動き (表面の移動と 3 回続けて答えない時も送る) に合わせた。動きは替えない。card の version 行が変わるので card は署名し直す。2026-11-06. 0.4.24: MCP の呼び方を Streamable HTTP の仕様に合わせる。0.4.22 までは Accept に text/event-stream が無く、text/event-stream の答えを読めず、initialize に capabilities と clientInfo を渡さず、Mcp-Session-Id を持ち回らず、notifications/initialized も MCP-Protocol-Version も送らなかった。そのため仕様どおりの server の一部を「MCP endpoint が通らない」と書いていた (こちらの照らしで見つけた)。(1) すべての POST に Accept: application/json, text/event-stream。(2) initialize に protocolVersion (話せる一番新しい版 2025-11-25)、capabilities {}、clientInfo を渡す。server が返した版が話せる版なら、以後はその版を MCP-Protocol-Version で送る。(3) 答えに Mcp-Session-Id があれば以後の要求に付け、測り終えたら DELETE で閉じる。閉じられなくても判定に入れない。中継の道では閉じる呼びを出さない。(4) initialize の後に notifications/initialized を送る。status は記録に書くだけ。(5) text/event-stream の答えは event を読み、要求の id に合う答えを取る。上限は 2 MiB と timeout_ms で、超えたら読み切れなかったと書き、通ったとは書かない。(6) 理由の文に扉がどう呼んだか (Accept、版、session の有無) を足し、checks.mcp_endpoint.detail.client に記録する (session の値は書かない)。(7) 1 行の fetch の見込み SUBREQUEST_PER_ENDPOINT を 6 から 8 に。1 回の席の数 (40) は替わらない。判定の規則、status、条件、record_sha256 の再計算の規則は替えない。記録の形は detail.client の分だけ変わる。過去の記録は消さず、掃引で測り直す。/spec に mcp_client を足す。card の version 行が変わるので card は署名し直す。2026-11-05. 0.4.23: 同じコードを別の置き場 (Azure Functions の写し) でも動かせるようにし、Marketplace の客の行は写しが毎日測り、扉はその結果を確かめてから公開の登録簿に載せる。(1) 記録 (record_sha256 の対象のバイト) に measured_from {platform, origin} を足す。どこで測ったかを記録自身が持つ。値は env の GATE_PLATFORM と GATE_PUBLIC_ORIGIN で、既定は cloudflare と https://gate.horizonshield.dev。(2) GATE_PUBLIC_ORIGIN で、履歴・記録・lookup・知らせの URL と、窓の塩の commitment の base と witness を上書きできる。/check、/watch の案内、/register、/e/、拡張の識別子は上書きしない (写しは出さない口)。(3) OWN_ROWS=off で自前の行 (DEFAULT_WATCHLIST と watch:endpoints) を測らない。(4) GATE_PATHS=replica で出す path を絞る (一覧は REPLICA_ROUTES、他は 404)。POST /watch は運営の鍵が要る。(5) 写し (GATE_PATHS=replica) は掃引の初めに MARKETPLACE_DAILY_URL (hs-ms-marketplace の GET /admin/daily) を MARKETPLACE_DAILY_TOKEN で読み、載っている endpoint を source marketplace の有料の行として足す。一覧から外れた行は消さずに marketplace_unlisted の印を付け、写しはその行を測らない (戻れば印を外す)。一覧が読めない回は何も変えない。(6) 写しも GET /register を出す。返すのは source marketplace の行だけで、形は扉の /register と同じ。(7) 扉は REPLICA_ORIGIN がある時だけ、掃引の初めに写しの /register を読み、行ごとに写しの /record/<sha> を取り、そのバイトの SHA-256 が path と一致し、measured_from が REPLICA_PLATFORM (既定 azure) と REPLICA_ORIGIN で、記録の endpoint・status・checked_at が写しの一覧と同じ物だけを、その行の replica.record_url として付ける。合わない行も隠さず replica.note「replica record does not recompute」と理由を付けて出す。読んだ結果は replica:import の 1 鍵に置き、扉の登録簿の行は書き換えない。(8) 写しが 48 時間以内に測り、扉が確かめられた endpoint は、扉の掃引では測らない (excused measured_by_replica)。確かめられない時や写しが答えない時は扉が今までどおり測る。(9) /health に measured_from を足す。(10) 扉も MARKETPLACE_DAILY_URL と MARKETPLACE_DAILY_TOKEN がある時は、cron の掃引の初めに同じ一覧を読み、まだ扉に無い endpoint を source marketplace の有料の行として足す。有料の席 (paidCapacity、自前の行も数える) に数え、席が無ければ足さずに refused に書く。source の無い既存の行は書き換えない。HTTP から始めた掃引 (POST /sweep) では読まない。普段は (8) のとおり写しに任せ、写しの記録が 48 時間を超えて無い、合わない、古い時に扉が測る。一覧から外れた行は写しと同じく印を付けて測らない。/register の行に source と marketplace_unlisted を出す。既定の var では、記録のバイトは measured_from の 1 欄が増えるだけで、ほかは 0.4.22 と同じ。記録の形が変わるので、同じ測定でも record_sha256 は 0.4.22 と違う値になる。古い記録 (measured_from が無い物) はそのまま読める。判定規則も status も条件も動かさない。check の outputSchema に measured_from を足す。card の version 行が変わるので card は署名し直す。2026-11-05. 0.4.22: probed_via の文脈 (http か cron) と掃引の fetch の数を、module の変わる値 (GATE_CONTEXT と sweepBudget) ではなく呼びごとに渡す (pc)。0.4.21 までは、cron の掃引の途中に HTTP の入口が走ると GATE_CONTEXT が "http" に書き換わり、その後に測った行の記録の probed_via が "(http context)" (自ゾーンの行は中継の文) になり得た。同じ間に HTTP の /check が使った fetch は掃引の予算に数えられ、扉自身を測る呼びには掃引の印 x-hs-own-sweep が付き得た。直した事: 掃引は自分の pc ({ via, budget }) を持ち、cron の入口なら cron、POST /sweep なら http (0.4.21 までと同じ文)。HTTP の入口は既定の HTTP_PROBE (http、数えない)。判定の規則、status、条件、記録の形は動かさない (既定の var で、記録のバイトは版の文字のほかは 0.4.21 と同じ)。card の version 行が変わるので card は署名し直す (再署名が要る)。2026-10-23. 0.4.21: 掃引がその日の due を全部測り切る形にする。0.4.20 までは 18:00Z の 1 回だけで、MAX_PER_SWEEP 8 と予算 50 (Workers Free の上限の写し) に当たり、2026-10-22 は due 18 行のうち 7 行しか測れず、自前 9 行は全部 over MAX_PER_SWEEP やった。変えた事: その UTC 日に既に測った行は due から外す (force を除く)。並べ方は 有料 → 自前 → 無料、層の中は一番長く測っていない物から。cron は 18:00, 19:00, 20:00, 21:00 UTC の 4 回で、後の回は前の回の続きを測る。席と予算は Workers Paid の上限から決め直し、一か所 (掃引の席と予算) に置く: MAX_PER_SWEEP 40、fetch の予算 1000、1 回の wall は 10 分まで。日ごとの記録 sweep:day:<日> に全部の回を積み、GET /sweep/day が complete と missing を返す (読めなければ 503、空とは言わない)。有料の行が毎日測れる数を超える登録は 409。掃引だけを頼める鍵 SWEEP_ONLY_TOKEN を足す (POST /sweep だけ、force は不可、記録には鍵の種類だけを書く)。自分の掃引が扉自身の /mcp を測った呼び出しは、鍵で作る短命の印 x-hs-own-sweep で見分けて /usage に数えない。判定規則・status・条件は動かさん。card の version 行が変わるので card は署名し直す。2026-09-29. 0.4.20: /usage に requesters を足す(頼んだ側の軸)。external_checks は測る相手が自ゾーンの外かで数えとって、うちが外のサーバーを測った回も「外の誰かが使った」に入っとった。MCP の tools/call は網の数しか無く、道具ごとの回数が無かった。新しい計数 usage:req:<日> は face|道具|頼んだ側の種類|相手の種類 の回数だけ(種類は閉じた一覧、IP も UA の文字列も書かん)。x-hs-requester: operator の名乗りは認証せん(偽っても外の数が減る向きにしか動かん)。見出しは outside_measurements_of_external_endpoints。うちの定期の呼び出しは known_own_schedules に書く。既存の欄は 1 つも変えん。判定規則も status も条件も動かさん。card の version 行が変わるので再署名要。2026-09-29. 0.4.19: 表面の指紋に extras を足す (extras_covers = annotations, _meta, outputSchema, title の閉じた一覧、extras_manifest_hash、道具ごとの extras_hashes)。0.4.18 までの tool_hashes と manifest_hash は name / description / inputSchema しか覆わんので、destructiveHint を黙って外した版も outputSchema の差し替えも見えんかった (Arthur Teboul, DokuTrak, 2026-09-28)。既存の欄は 1 バイトも変えん (過去の記録の指紋と今の指紋を比べられるまま)。差分は surface_change.extras_changed に書く。extras を持たん前回との比較では extras を比べん (配った直後に全道具が変わったと誤報せん)。判定規則も status も条件も動かさん。card の version 行が変わるので再署名要。2026-09-28. 0.4.18: 鍵の履歴 key-history-v1 を /.well-known/key-history.json で配る(4 本の公開鍵: card hs-2026-09、agreement、witness、operator。いつからか、今の状態、盗まれた疑いの時刻)。失効した鍵の署名は、盗まれ得た時刻より前にそのバイトが在ったと運営者の外の時計(Bitcoin 錨など)で示せる時だけ運営者に帰属する。JWKS は履歴の active と retired の card 鍵から作る(revoked は配らん)、今は 1 本なので配信バイトは不変。判定規則も status も条件も動かさん。card の version 行が変わるので再署名要。仕様 ext/KEY_HISTORY_v1.md。0.4.17: MCP tool preflight_agent (相手の A2A agent を任せる前に 1 回で確かめる: card、誰が払うか、登録簿の読み、証人の出し先)。0.4.16: /a2a の応答が「/mcp が応えた」と書いとった(仕様 3 節の /endpoint を定数で埋めとった)。外からの歩き 1 本で発覚。conduct-v1.4 (仕様 14 節) で /served_by を足し、/endpoint は「記録が当たる測定対象」に意味を絞る。下の 0.4.16 の段を見よ。 2026-09-20. 0.4.14: 扉を TSUGI v2 籤の被証人側にする。/a2a が witness_request (nenrin-witness-request-v1) を受けたら、相手の公開 9 表面を自分の vantage で測り、Ed25519 で署名した nenrin-witness-observation-v1 を返す (src/witness.js、Node 参照 recovery-v0/witness_reply.mjs と byte 一致を test/witness_parity.test.mjs が守る)。署名鍵は運営者鍵とも card 鍵とも別の証人鍵 (env.WITNESS_PRIVKEY_B64、公開鍵は /keys/witness.json と env.WITNESS_PUBKEY_B64)。self_witness と非公開 target は断る、鍵未設定は witness_not_configured で正直に断る。card の conduct params に witness_policy.reciprocal と witness_reply の宣言を足す (池入りの条件、宣言と実装の差は残さん)。判定規則も status も条件も動かさん。card 本体が変わるので再署名要。0.4.13: card に Security declaration を足す(securitySchemes.operator = x-sweep-token の apiKeySecurityScheme、securityRequirements [{}] = 匿名で呼べる)。/a2a も /mcp も無認証のまま、動きは 1 バイトも変わらん。同時に、相手の card を読む写し(cardProject)が securitySchemes / securityRequirements を公式 SDK と同じ bytes に写すようになった(map、oneof、StringList、scopes)。0.4.12 までは持っとるだけで「検証できん」と言うとった。今「検証できん」と言うのは公式 SDK 自身が投げる形(null の要素)だけ。写しの粗も揃えた(String()/Boolean() の型変換、camel と snake の両置きは camel が勝つ)。canon_equiv.test.mjs に全部固定。判定規則も status も条件も動かさん。card の本体が変わるので再署名要。0.4.12: card に did:web:gate.horizonshield.dev の identity を足す。/.well-known/did.json で DID document を配り(card 署名鍵 kid hs-2026-09 と、在れば運営者鍵を registry 非依存でドメインに縛る。両方この扉が既に配る公開鍵、秘密鍵は Worker に無い)、card の conduct params に identity {kind:did, ref} で参照を足す(仕様 11.5 が params の identity を許す)。Agenstry の identity 3/10「no registry identifier」への手当。判定規則も status も条件も動かさん。card の本体が変わるので再署名要。0.4.11: card を 1.0 主体に。root protocolVersion を 0.3.0 から 1.0 に上げ(0.3 は supportedInterfaces に残す)、provider に url(shield.the-horizons-innovation.com)を足す。判定規則も status も条件も 1 つも動かさん。A2A を喋る動きも 1 バイト変わらん。外部 discovery が root の 0.3.0 を pre-1.0 と読んで減点し、provider が名前だけで url 無しやったのへの手当。card の本体が変わるので再署名要(incident 2 と同じ規律)。0.4.10: TSUGI の隔離の口 POST /register/quarantine (運営のみ、提案 hash 必須、解除も記録)。隔離中の行は掃引で測らん、lookup と /register は quarantined と言う。判定規則も status の意味も条件も動かさん: 隔離は停止であって所見やない。0.4.9: /keys/operator.json の説明文を柱の新名 TSUGI に (旧称 Proof-of-Recovery)。判定規則も status も条件も 1 つも動かさん。0.4.8: 運営者の許可鍵を配る口 /keys/operator.json を足す。判定規則も status も条件も 1 つも動かさん。この口は判定に一切関わらん。Proof-of-Recovery の Policy Gate (nenrin-authorization-v1) は運営者の Ed25519 鍵で署名される。読む側は recovery_verify の strict モードにこの公開鍵を渡し、署名の無い / 信用してない鍵 / 期限切れの許可の後に実行された修復を弾く。agreement.json / witness.json と同じ規律: 未設定なら 404 で「無い」と言う、空を 200 で返さん。秘密鍵はこの Worker に無い、署名は手元 (recovery-v0/authorize.mjs)。発端は 2026-09-19 の Agenstry の指摘から回った最初の回復一周 (recovery_fixture_20260920.json)。あの許可はチャットの「approved」で鍵で署名しとらんかった。v1 の検証器はそれを authorization_unsigned と言う。以後は鍵で閉じ、その鍵をここで配る。 2026-09-11. 0.4.7: conduct-v1.3 を配る。判定規則も status も条件も 1 つも動かさん。この扉は歩く側やないから、動きは 1 バイトも変わっとらん。変わるんは「配っとる仕様の本文」と「公開しとる assertion の一覧」の 2 つだけや。中身は 2 点。(1) 402 Payment Required は答えであって沈黙やない。v1 の 4 節は measured_endpoint_answered を「status 200」だけで定義しとったから、自分の card の宣言どおりに金を要求した endpoint が、壊れた endpoint と同じ 1 つの結果に落ちとった。設計上の判断と故障が、記録の上で区別が付かん。歩きは絶対に払たらあかん(払た witness は歩いた相手と金銭関係を持つ = この層が開示させる当のもの)ので、402 は n/a にして、新しい主張 payment_required_as_declared が起きた事を書く。宣言せずに課金しとったら FAIL や。この行が無かったら「全部 402 で返せば二度と測られん」が成立する。(2) compensation_well_formed が拡張の話をやめる。今までは拡張が無いだけで「宣言が壊れとる」と書き、証拠として capabilities.extensions の文を貼っとった。違う 2 つの問いに 1 つの答えを出しとった。どっちの穴も fixture では永遠に出ん。手元の偽 agent が全部 無料で全部 宣言済みやったからで、実在の agent(api.babyblueviper.com)を 1 枚歩いて初めて出た。新 spec sha 25f3e3efaf2e3cf208537d1d1fb4dd4559c90b8c379e679b4fd1eec9faa086a1。仕様・扉の一覧・歩きの実装の 3 箇所がこの一覧を持っとるのに、一致を見張る物が 1 つも無かった。walk_selftest の d01/d02/d03 がそれや。d03 は名前やのうて定義を突き合わせる。今回の本体は定義のズレやったから、名前だけ見る見張りは緑のまま通り抜けとった。 0.4.6: 合意記録の署名鍵を配る口 /keys/agreement.json を足す。判定規則も status も条件も 1 つも動かさん。この口は判定に一切関わらん。a2a-agreement-v1.1 の記録は鍵を署名バイトの中に持つから、検証にこの URL は要らん。効くのは「その鍵はその当事者が自分のドメインで配っとる鍵か」という帰属の主張だけや。鍵が未設定なら 404 で「無い」と言う。空の値を 200 で返したら、読む側は「鍵が違う」と判断してまう。「無い」と「空」は違う。秘密鍵はこの Worker に無い。署名は手元でやる。 2026-09-10. 0.4.5: 帰属の行に「鍵が相手のドメインの下にあること」を要求する。0.4.4 は署名が verify しさえすれば「運営者に帰属する」と書いとった。jku が他所のホストでも書いとった。それは嘘や。この行の存在理由は「TLS は取った瞬間しか押さえん、署名が効くのは持ち出した時と時間が経った時」やのに、鍵が第三者のサーバにあったら、その第三者が鍵を消せば帰属は消えるし、運営者はいつでも否認できる。転送に耐える著者性という肝心の性質が立っとらん。さらに悪いのは、自ドメインの署名が verify せんかった card でも、他所の署名が 1 本 verify すれば帰属しとった(実測で確認)。同じ日に合意記録層では key_url が自分のドメインの下に無ければ拒否しとる。片方で拒否して片方で帰属させとった。直しは 3 状態: 自ドメインの鍵で verify = 帰属、自ドメインの署名が false = 帰属せん(理由を書く)、他所の鍵でだけ verify = 帰属せん(鍵の場所を名指しして書く)。判定も status も条件も 1 つも動かさん。動くのは「この記録が何を証明するか」だけ。この穴は test/attributability.test.mjs の 1 本を control(正しい振る舞い)として固定してしもとった。attack に直した。0.4.4: 署名の有無を establishes / does_not_establish に効かせる。合否は動かさん(条件も赤も増えん)。動かすのは「この記録が何を証明するか」。無署名の card = その宣言は持ち出せん = 登録簿の行は相手の言葉やなく この扉の観測に帰属するだけで、相手はいつでも否認できる。うちの看板は「信用が要らん」やのに、無署名の相手の行は読む側が うちを信用するしかない状態やった。その差を記録に書いてなかったのは相手の穴やなく うちの穴。署名が verify したら宣言は運営者に帰属する = この扉が消えても意味が残る。0.4.3: 拡張の永続識別子(w3id.org)を読む側で認める。perma-id/w3id.org#6653 が merge され https://w3id.org/horizonshield/conduct/v1 が 302 で扉の URI に解決するようになった。A2A 本家の拡張ガイダンスが perma-id を推しとるので、それに従って書かれた card を黙って「宣言無し」に落とすわけにいかん。識別子は 1 本のまま(v1 は今までの文字列)、綴りは閉じた 2 本の一覧で完全一致、どっちで宣言されたかは判定のバイトに必ず書く。check の最中に redirect は叩かん。判定規則の変更はこれ 1 点(読む場所が 1 つ増える。求める形は 5 鍵のまま)。0.4.2: 判定に number_safety を入れる(判定自身のバイトの中の数値が全部 RFC 7493 の安全域の整数か。条件07 が測る相手の表面に課しとる規則を、扉自身の出力に課す。Federico Blanco Sanchez-Llanos が 2026-09-09 に payments 側から公開した同じ型: 精度はパースの時点で失われるので散文では間に合わん)。欄は数値を 1 つも持たんので、足しても答えは変わらん。hash の手順は不変。0.4.1: 掃引の判定は hash 対象のバイトそのものを KV に保存し、GET /record/<record_sha256> でそのまま配る(SEP-1913 で vaaraio が /is-verified の投影を 1024 通り直列化しても再現できんかった件。公開しとった sha のバイトは掃引では保存しとらんかった。recompute_url は /history を指しとった)。判定規則と hash の手順は不変。0.4.0 (conduct-v1.1): 判定と /self に establishes / does_not_establish を入れて hash に含める(Federico の 2026-09-07 の指摘: 「正しさは判定しとらん」の断りが落とせて conformance は通っとった)。塩の commitment を掃引ごとに台帳の witness intake へ commitment 型記録で錨打ち(窓ごとに 1 回、/nenrin/window に commitment_filed)。GET /register/lookup(verified/pending/declined/unknown + 先月の輪の数 + 証明せん物、24h cache)。well-known の notify / identity / witness_policy を読む(掃引後に notify へ POST、1 時間 1 回、/check からは飛ばさん)。判定規則は 0.3.0 のまま。0.3.5 (2026-09-06): 時刻座標の本番と設計のズレを直す(履歴に coordinate_derivation を残す、次の窓の salt を先に作り beacon は salt より後の block に限る、基準高さは quorum 番目の tip - 6 で hash の一致だけを要求、窓ごとに規則を固定、GET /nenrin/window で commitment を公開。判定規則は 0.3.0 のまま)。0.3.4: 相手の card の A2A 署名(§8.4)を読んで detail に書く(判定不変)。扉自身の card も署名可(署名は Mac で作る、鍵は Worker に無い)。0.3.2: A2A Conduct Extension v1(条件3 を capabilities.extensions[].params.compensation からも読む、両方あれば一致必須、/ext/conduct/v1 で仕様を配る)。0.3.3: 扉自身が A2A を喋る(/a2a に SendMessage と message/send、両綴りの拡張ヘッダ、1.0 と 0.3 の両線)。判定規則は 0.3.0 のまま。
  tier_pass: "verified",        // 通過時の称号(暫定)
  tier_fail: "pending",         // 未通過(不合格とは呼ばない)
  tier_held: "held",            // 到達できず測れなかった。不適合とは別の状態
  unreachable_streak: 3,        // 連続これだけ到達不能が続くまで通知しない
  timeout_ms: 10000,
  determinism_runs: 2,          // 決定論性の確認に何回叩くか
  determinism_tool_tries: 3     // 0.2.2: 空引数に error で答えるツールは測定にならない。別のツールを最大何本まで試すか
};

// 再計算の手順書。2026-08-23 に実測して書き直した。
// 旧文は "JSON.stringify the remainder in this key order" とだけ書いてあった。これは JavaScript の
// 言い回しであって、手順ではない。本番の記録1件で、第三者が自然に試す4通りを実際に走らせたところ、
// 素直な json.dumps も、区切りだけ詰めた版も、キーを並べ替えた版も、全て違うハッシュを出した。
// 再現したのは「区切りを詰める」かつ「非ASCIIをエスケープしない」の1通りだけだった。
// 誰でも再計算できると書く以上、その1通りを名指しする義務がこちらにある。
// 条件07 の適合ベクタと自己測定の公開先。判定JSONから直接たどれるようにする。
const CONFORMANCE_URL = "https://shield.the-horizons-innovation.com/verify-directory/conformance/";

// ---- 0.3.2. A2A Conduct Extension v1 ----
// 条件3(報酬構造の開示)の置き場所を、A2A 1.0 が拡張データに定めた正規の場所
// capabilities.extensions[{uri}].params にも広げる。top-level の compensation(0.2.0 以来)も読み続ける。
// 両方あれば 5 鍵が一致せねばならん。二つの申告が食い違う開示は開示ではない。
// URI は識別子。同じ URI で仕様本文(ext/CONDUCT_EXT_v1.md と同じ文)を配る。
const CONDUCT_EXT_URI = "https://gate.horizonshield.dev/ext/conduct/v1";
// 0.4.15 (2026-09-25). 法人身元を署名の内側へ。A2A 1.0 §8.4 の正規化は card を proto の形に写してから RFC 8785 を掛ける。
// proto の AgentProvider には organization と url しか欄が無いので、provider.legalEntity は署名の前に落ちる
// (@a2a-js/sdk 1.1.0 canonicalizeAgentCard で実測、法人番号は canonical bytes に 1 度も出ん)。仕様準拠の 1 本目の署名は
// 法人番号を覆っとらんかった。extension の params は正規化を生き残るので、同じ値を legal-entity-v1 の params にも置く。
// 出所は下の 1 つだけ。provider.legalEntity と params は同じ定数から描くので、一致は構造で担保される(試験も縛る)。
const LEGAL_ENTITY_EXT_URI = "https://gate.horizonshield.dev/ext/legal-entity/v1";
const LEGAL_ENTITY = { registry: "JP", scheme: "houjin-bango", id: "7021001075279", name: "The HORIZ\u97f3s Co., Ltd." };
const LEGAL_ENTITY_LOOKUP_URL = "https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=" + LEGAL_ENTITY.id;
// hs-selection-v0: served at /.well-known/selection.json (does not touch the signed card).
const SELECTION_CONDUCT = {
  "spec": "hs-selection-v0",
  "task": {
    "id": "mcp-conduct-verification",
    "label": "Check how an MCP or A2A endpoint behaved before connecting",
    "description": "An agent about to connect to an external MCP/A2A endpoint wants an independent, recomputable reading of how that endpoint behaved when it was measured, not a recommendation and not a trust score."
  },
  "provider": {
    "organization": "The HORIZ音s Co., Ltd.",
    "url": "https://shield.the-horizons-innovation.com"
  },
  "as_of": "2026-09-23",
  "principle": "This manifest lists decision criteria and points to recomputable evidence. It asserts no ranking. Verify, do not trust.",
  "axes": [
    {
      "id": "recomputable-verdict",
      "label": "The verdict recomputes to its own hash",
      "why_it_matters": "A verdict you cannot recompute is a claim. A verdict that carries the recipe to reproduce its own digest lets a stranger confirm it with no trust.",
      "our_claim": "The verdict at /self carries record_sha256 and a recompute_note; removing those two fields and hashing the remainder in its given key order reproduces record_sha256.",
      "verify": {
        "method": "GET",
        "url": "https://gate.horizonshield.dev/self",
        "recompute": "GET /self; remove record_sha256 and recompute_note; JSON.stringify the remainder in its given key order; sha256 of that must equal record_sha256. The same body is also served at /record/<record_sha256>.",
        "pass_if": "the recomputed hash equals record_sha256",
        "self_contained": true
      },
      "measure_any_provider": "Does the provider let a third party recompute its verdict digest from the bytes, or only present a rendered result?"
    },
    {
      "id": "honest-limits",
      "label": "It states what it does not establish, and never says false",
      "why_it_matters": "A tool that only reports strengths pushes you to trust it. A tool that publishes its own limits lets you decide.",
      "our_claim": "/self carries does_not_establish, a non-empty list of what the measurement does not establish, and /is-verified returns true only on a full pass and null in every other case, never false.",
      "verify": {
        "method": "GET",
        "url": "https://gate.horizonshield.dev/self",
        "recompute": "GET /self; confirm does_not_establish is a non-empty array. Then GET /is-verified?endpoint=https://example.com/mcp and confirm verified is null, not false.",
        "pass_if": "does_not_establish is non-empty and /is-verified never returns false",
        "self_contained": true
      },
      "measure_any_provider": "Does the provider publish what its result does NOT establish, and does it avoid emitting a bare 'bad' boolean it cannot justify?"
    },
    {
      "id": "anonymous-recompute",
      "label": "A stranger can recompute with no account",
      "why_it_matters": "If checking the result requires the operator's cooperation or a login, the result rests on trust in the operator.",
      "our_claim": "Every verification endpoint is public and needs no account; the read path performs no measurement (a fresh measurement is POST /check).",
      "verify": {
        "method": "GET",
        "url": "https://gate.horizonshield.dev/self",
        "recompute": "GET this with no credentials; it returns 200 and a verdict with a recompute recipe. No token, cookie, or account is required.",
        "pass_if": "200 without authentication",
        "self_contained": true
      },
      "measure_any_provider": "Can a party other than the operator recompute the result, from public bytes, without an account?"
    },
    {
      "id": "identity-bound-to-domain",
      "label": "The signing keys are bound to the domain, registry-independent",
      "why_it_matters": "Attribution that depends on a third-party registry disappears when the registry does. A key bound to the domain survives.",
      "our_claim": "A DID document at /.well-known/did.json binds the card signing key (kid hs-2026-09) to did:web:gate.horizonshield.dev without depending on a registry.",
      "verify": {
        "method": "GET",
        "url": "https://gate.horizonshield.dev/.well-known/did.json",
        "recompute": "GET this; confirm it is a DID document for did:web:gate.horizonshield.dev and lists a verificationMethod whose controller is that DID.",
        "pass_if": "DID document resolves and its keys are controlled by the gate's own domain",
        "self_contained": true
      },
      "measure_any_provider": "Is the provider's evidence signed by a key the provider proves it controls under its own domain, or only asserted?"
    },
    {
      "id": "existence-time-anchored",
      "label": "Existence time is witnessed by a clock nobody operates",
      "why_it_matters": "An operator that can rewrite its own history can backdate. A public-chain anchor makes existence time checkable by anyone.",
      "our_claim": "Each measurement window commits a salt and the batch is anchored into a Bitcoin block via OpenTimestamps; the commitment is public at /nenrin/window.",
      "verify": {
        "method": "GET",
        "url": "https://gate.horizonshield.dev/nenrin/window",
        "recompute": "GET this; it returns the window's committed salt and the coordinate derivation. The daily batch that lists a record is anchored via the ledger's OpenTimestamps proof, which you verify against Bitcoin independently.",
        "pass_if": "a window commitment is published and points to a Bitcoin-anchored batch",
        "self_contained": true
      },
      "measure_any_provider": "Is the provider's existence time witnessed by a clock nobody operates (a public chain), or only by the operator's own timestamp?"
    },
    {
      "id": "disagreement-preserved",
      "label": "Conflicting observations are kept side by side, not collapsed",
      "why_it_matters": "Collapsing two conflicting witnesses into one score hides the conflict. Keeping both lets you see it.",
      "our_claim": "The provenance and witness records are offline-verifiable with the published nenrin-verify tool; two witnesses that disagree are both kept, neither deleted, each named by the sha256 of its own bytes.",
      "verify": {
        "method": "GET",
        "url": "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/provenance-v0/candidate_fixture.json",
        "recompute": "Fetch this fixture and run: npx nenrin-verify (npm). It recomputes the chain from the bytes; the operator cannot make a record verify that was altered, and a disagreeing witness is present rather than overwritten.",
        "pass_if": "nenrin-verify recomputes the chain and the fixture retains conflicting observations",
        "self_contained": true
      },
      "measure_any_provider": "When two independent observers of the provider disagree, does the provider keep both, or collapse them into a single number?"
    }
  ],
  "out_of_scope": [
    "This does not say an agent is good, honest, or safe. It reports what was measured at a time. If you need a safety guarantee, this is the wrong tool.",
    "It does not produce a reputation score. If you need a single number to rank endpoints, it does not provide one.",
    "It never returns verified:false. Absence, watched, pending, and held all read as null. If you need a boolean 'this is bad' signal, look elsewhere.",
    "The read path does not measure. A reading can be stale; a fresh measurement is POST /check."
  ],
  "provenance": {
    "dataset": "HORIZON SHIELD conduct register + JIDEC ledger",
    "curator": "The HORIZ音s Co., Ltd.",
    "sources": [
      "https://gate.horizonshield.dev/spec",
      "https://gate.horizonshield.dev/ext/conduct/v1",
      "https://jidec.horizonshield.dev"
    ]
  }
};
// 0.4.3 (2026-09-09). w3id.org の永続識別子。perma-id/w3id.org#6653 merge、302 で上の URI へ。
// A2A の拡張ガイダンス:「Authors are encouraged to use a permanent identifier service, such as
// w3id.org, for their extension URIs to prevent broken links」。せやから perma-id で宣言する card は
// 出る。読む側がそれを知らんかったら、本家の推奨に従った奴が黙って条件3 で落ちる。
// 識別子は今も 1 本 = CONDUCT_EXT_URI。下は「読む時に認める綴り」で、閉じた一覧・完全一致のみ。
// 正規化せん(大文字小文字・末尾スラッシュ・http・他の path・他の版は全部 別物)。
// check の最中に redirect は絶対に叩かん(他所の DNS にこの拡張の正体を決めさせんため、
// それと掃引の subrequest 予算のため)。どっちの綴りで宣言されたかは判定のバイトに書く。
const CONDUCT_EXT_PERMANENT_ID = "https://w3id.org/horizonshield/conduct/v1";
const CONDUCT_EXT_NEXT_VERSION_ID = "https://w3id.org/horizonshield/conduct/v2";
const CONDUCT_EXT_URIS = [CONDUCT_EXT_URI, CONDUCT_EXT_PERMANENT_ID];
function conductExtUriForm(u) { return u === CONDUCT_EXT_URI ? "canonical" : u === CONDUCT_EXT_PERMANENT_ID ? "permanent_id" : null; }

// ---- Agent Card 署名 (A2A 1.0 §8.4: JWS ES256 over RFC 8785 of the proto-shaped card, signatures 欄は除く) ----
// 署名は Worker の中では作らん。鍵を持つ Mac の上で workers/a2a-card-sign/sign.mjs が公式 SDK(@a2a-js/sdk)の generator で計算し、
// 下の定数を書き換える(配備前、commit 対象)。Worker は鍵を持たず、公開鍵だけを /.well-known/jwks.json で配る。
// card の中身が変わったら署名は必ず作り直す。作り直さんと検証で落ちる = 改ざんと同じ顔になる。それが正しい。
// 署名は正規の origin(CARD_CANONICAL_ORIGIN)で配る card にだけ付ける。workers.dev の別名で開いた card は signatures 無し。
/* @@CARD_SIGNATURE_BEGIN */
const CARD_SIGNATURE = {
  "kid": "hs-2026-09",
  "jku": "https://gate.horizonshield.dev/.well-known/jwks.json",
  "alg": "ES256",
  "protected": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpPU0UiLCJraWQiOiJocy0yMDI2LTA5Iiwiamt1IjoiaHR0cHM6Ly9nYXRlLmhvcml6b25zaGllbGQuZGV2Ly53ZWxsLWtub3duL2p3a3MuanNvbiJ9",
  "signature": "CgfmJP3-KoY1Ef6HZrMw5GhnLOGcJTbRPe2d9wNANwH6Ae-opqTgiGgMDqZYCH0KU1-BVShMfEcnY5sOlo8h0g",
  "plain": {
    "protected": "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpPU0UiLCJraWQiOiJocy0yMDI2LTA5Iiwiamt1IjoiaHR0cHM6Ly9nYXRlLmhvcml6b25zaGllbGQuZGV2Ly53ZWxsLWtub3duL2p3a3MuanNvbiJ9",
    "signature": "6fqQI7ICkSdBMWXdk0N72AtrjUE5LlYWKIO0JmXJywMDczb37z689iugDr3xy2d2nY9j3oBIzTabfnfH2dwLCA"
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
  "canonical_sha256": "abb0d28cd16c3336e14db474188a76927c7c23caa6b8ce756199c2395f717bee",
  "jcs_sha256": "3cc50c6cd34e30b952c01d49155e1fba61427a4ec096f6351d58ce9fd46b32ca"
};
/* @@CARD_SIGNATURE_END */
// GCP twin は別ドメインで動くので、entrypoint が globalThis.CARD_ORIGIN_OVERRIDE を先に立てて上書きできる。
// Cloudflare Workers では globalThis.CARD_ORIGIN_OVERRIDE は undefined なので、値も挙動も 1 バイト変わらん(card_signature / witness_parity が担保)。
const CARD_CANONICAL_ORIGIN = (typeof globalThis !== "undefined" && globalThis.CARD_ORIGIN_OVERRIDE) || "https://gate.horizonshield.dev";
// GCP twin は掲載名 "HORIZON SHIELD TSUGI" で名乗る。entrypoint が globalThis.CARD_NAME_OVERRIDE を先に立てて上書きする。
// Cloudflare では undefined なので "MCP Verification Gate" のまま。card bytes も署名も 1 バイト変わらん。
const CARD_NAME_DISPLAY = (typeof globalThis !== "undefined" && globalThis.CARD_NAME_OVERRIDE) || "MCP Verification Gate";
function withCardSignature(card, origin) {
  // GCP twin (別ドメイン): baked 署名は gate.horizonshield.dev の card bytes 用や。別 origin の写しはそのドメインで再署名するまで無署名で配る (A2A 上 無署名は valid)。CF は override 無しなので従来通り。
  if (typeof globalThis !== "undefined" && globalThis.CARD_ORIGIN_OVERRIDE) return card;
  if (!CARD_SIGNATURE || !CARD_SIGNATURE.protected || !CARD_SIGNATURE.signature) return card;
  if (String(origin || "").replace(/\/+$/, "") !== CARD_CANONICAL_ORIGIN) return card;
  // 0.4.15. 並びは plain(同じ鍵で素の RFC 8785 に署名した写し、url を含む配信バイト全部を覆う)を先頭、公式 SDK 流を 2 本目に。
  // 公式 SDK の verifier は「どれか 1 本が通れば可」で並びに依らず通る(実測: verify_live_card を並べ替えた card で VERIFIED)。
  // 一方、先頭しか見ん素朴な検証器は先頭が SDK 流やと落ちる(Agenstry が該当と推定: 全署名を素の JCS で見るなら plain で通るはずが 0/10)。
  // 先頭を素の JCS にすれば、両方の流儀の検証器で通る。署名の中身は 1 バイトも変わらん(並びは署名対象の外)。
  const entries = [];
  if (CARD_SIGNATURE.plain && CARD_SIGNATURE.plain.protected && CARD_SIGNATURE.plain.signature) entries.push({ protected: CARD_SIGNATURE.plain.protected, signature: CARD_SIGNATURE.plain.signature });
  entries.push({ protected: CARD_SIGNATURE.protected, signature: CARD_SIGNATURE.signature });
  return Object.assign({}, card, { signatures: entries });
}
// 2026-10-16. Which signature on the card covers which bytes. The card carries two signatures by one key (0.4.15) and
// said nothing about which was which, so a reader whose verifier checked the served bytes saw signature 1 fail and had
// to ask (probityai/agent-evidence-vectors#55, Sankalp Gilda, walking this card with his own verifier and key). This
// document answers without anyone asking. It is not part of the card and is not signed; every value in it can be
// recomputed from the card and the JWKS, which is the point. Served only where the card itself carries signatures.
function cardSignatureForms(origin) {
  const o = String(origin || "").replace(/\/+$/, "");
  if (typeof globalThis !== "undefined" && globalThis.CARD_ORIGIN_OVERRIDE) return null;
  if (o !== CARD_CANONICAL_ORIGIN || !CARD_SIGNATURE || !CARD_SIGNATURE.signature) return null;
  const forms = [];
  if (CARD_SIGNATURE.plain && CARD_SIGNATURE.plain.signature) forms.push({
    index: forms.length,
    form: "served-rfc8785",
    payload: "RFC 8785 of the card exactly as served at " + o + "/.well-known/agent-card.json, with the top-level signatures member removed",
    covers: "every member the card serves, including those outside the A2A AgentCard schema (url, protocolVersion, preferredTransport, securityRequirements, compensation, provider.legalEntity)",
    payload_sha256: CARD_SIGNATURE.jcs_sha256,
  });
  forms.push({
    index: forms.length,
    form: "a2a-sdk-proto",
    payload: "the card with signatures removed, passed through canonicalizeAgentCard in @a2a-js/sdk 1.1.0 (a protobuf fromJSON/toJSON round trip of the AgentCard message), then RFC 8785",
    covers: "the members the A2A AgentCard schema keeps; members outside the schema, and members at their default value such as required: false, are not covered",
    payload_sha256: CARD_SIGNATURE.canonical_sha256,
  });
  return {
    kind: "agent-card-signature-forms-v1",
    card: o + "/.well-known/agent-card.json",
    jwks: CARD_SIGNATURE.jku,
    kid: CARD_SIGNATURE.kid,
    alg: CARD_SIGNATURE.alg,
    signing_input: "BASE64URL(protected) || '.' || BASE64URL(payload), ES256 (RFC 7518 section 3.4, r || s)",
    signatures: forms,
    reading: "Both signatures are by the same key. A verifier that implements the official SDK form accepts the card through the a2a-sdk-proto signature; a verifier that checks the served bytes accepts it through the served-rfc8785 signature. Only the served-rfc8785 signature covers compensation and provider.legalEntity: a card edited in those members after signing still verifies through the other signature, so a reader who relies on them must check the served-rfc8785 one. Order in the card is not part of what is signed.",
    found_by: "https://github.com/probityai/agent-evidence-vectors/issues/55",
  };
}
function jwksDocument() {
  // 0.4.18. 署名に使うとる鍵(CARD_SIGNATURE.jwk、sign.mjs が書く)を先頭に、鍵の履歴で retired の card 鍵を後ろに足す。
  // revoked は配らん(盗まれた鍵で新しい署名が verify せんように)。今は active 1 本なので、配信バイトは 0.4.17 と同じ。
  const keys = CARD_SIGNATURE && CARD_SIGNATURE.jwk ? [CARD_SIGNATURE.jwk] : [];
  for (const k of cardJwksKeys()) {
    if (k.status !== "retired" || (CARD_SIGNATURE && k.kid === CARD_SIGNATURE.kid)) continue;
    keys.push({ ...k.public_jwk, kid: k.kid, alg: k.alg, use: "sig" });
  }
  return { keys };
}
// 0.4.11. did:web:gate.horizonshield.dev を配る = registry に依らん識別子。DID は https://gate.horizonshield.dev/.well-known/did.json に解決する。
// 載せるのは card 署名鍵 (kid hs-2026-09、card の JWS を作る鍵) と、在れば運営者鍵 (TSUGI の許可を署名する Ed25519)。両方この扉が既に公開しとる公開鍵で、秘密鍵は Worker に無い。
// id は正規ドメインで固定 (workers.dev の別名で開いても DID はこのドメインに縛られる。card 署名と同じ規律)。運営者鍵は env の raw base64、DID の JWK は base64url なので直す。
function operatorJwk(env) {
  const b = (env && env.OPERATOR_PUBKEY_B64 ? String(env.OPERATOR_PUBKEY_B64) : "").trim();
  if (!b) return null;
  const x = b.replace(/\s+/g, "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { kty: "OKP", crv: "Ed25519", x, kid: "operator", use: "sig" };
}
function didDocument(env) {
  const host = CARD_CANONICAL_ORIGIN.replace(/^https:\/\//, "");
  const did = "did:web:" + host;
  const vm = [], refs = [];
  if (CARD_SIGNATURE && CARD_SIGNATURE.jwk) {
    const id = did + "#" + (CARD_SIGNATURE.kid || "card");
    vm.push({ id, type: "JsonWebKey2020", controller: did, publicKeyJwk: CARD_SIGNATURE.jwk });
    refs.push(id);
  }
  const opk = operatorJwk(env);
  if (opk) vm.push({ id: did + "#operator", type: "JsonWebKey2020", controller: did, publicKeyJwk: opk });
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/suites/jws-2020/v1"],
    id: did,
    verificationMethod: vm,
    assertionMethod: refs,
    authentication: refs,
    service: [
      { id: did + "#a2a", type: "A2A", serviceEndpoint: CARD_CANONICAL_ORIGIN + "/a2a" },
      { id: did + "#mcp", type: "MCP", serviceEndpoint: CARD_CANONICAL_ORIGIN + "/mcp" },
      { id: did + "#agent-card", type: "AgentCard", serviceEndpoint: CARD_CANONICAL_ORIGIN + "/.well-known/agent-card.json" }
    ]
  };
}
const CONDUCT_EXT_SOURCE = "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-verify-gate/ext/CONDUCT_EXT_v1.md";
const CONDUCT_EXT_MD = "# A2A Conduct Extension v1 (`conduct-v1`)\n\n**Extension URI (the identifier, compared as an exact string):** `https://gate.horizonshield.dev/ext/conduct/v1`\n**Status:** v1, 2026-09-06 (sections 9 and 10 and the wire notes in sections 3 and 4 added the same day, before any anchoring). Revision v1.1, 2026-09-07: section 11, additive, same URI, every added field OPTIONAL; served from gate 0.4.0 with a new `spec_markdown_sha256`. Reference implementations: MCP Verification Gate 0.3.3 (reads it, serves this document at the URI, answers `SendMessage` at `/a2a`), HORIZON SHIELD KIRA and JIDEC agent cards (declare and echo it on both A2A wire versions), `a2a_conduct_walk.py` (client-side witness walk). Interoperability with the official A2A SDKs (`a2a-sdk` 1.1.x for Python, `@a2a-js/sdk` 1.1.x) is exercised by `workers/hs-mcp/test/sdk_js_interop.mjs` and `sdk_py_interop.py` against the real server code, both wire versions, no network.\n**Type:** data-only A2A extension on the Agent Card, plus an optional request-level echo. It MUST NOT be declared `required: true` (A2A guidance: data-only extensions are never required).\n**Language:** RFC 2119 keywords. Field names are exact.\n\n## 1. What this is for\n\nAn agent about to hand work to another agent can read three things before the first message: who pays the other agent, where a record of that agent's measured conduct lives that the agent itself did not write, and where to file its own observation of that agent. The extension carries one declaration and a set of pointers. It carries no score, no rank, and no verdict of its own. Declaring it proves nothing; the third-party record at `conduct_record` is the evidence, and only if the client fetched it.\n\n## 2. Declaration in the Agent Card\n\nThe agent lists the extension under `capabilities.extensions[]` (A2A 1.0, `AgentExtension`: `uri`, `description`, `required`, `params`).\n\n```json\n{\n  \"uri\": \"https://gate.horizonshield.dev/ext/conduct/v1\",\n  \"description\": \"Who pays this agent, where its measured conduct record lives, and where to file a witness walk.\",\n  \"required\": false,\n  \"params\": {\n    \"compensation\": { \"paid_by\": \"buyer\", \"referral_fee\": false, \"listing_fee\": false, \"success_fee_pct\": 0, \"disclosure_url\": \"https://...\" },\n    \"measured_endpoints\": [\"https://mcp.horizonshield.dev/mcp\"],\n    \"conduct_record\": \"https://gate.horizonshield.dev/history?endpoint=https%3A%2F%2Fmcp.horizonshield.dev%2Fmcp\",\n    \"verdict_recipe\": \"https://gate.horizonshield.dev/spec\",\n    \"witness_intake\": \"https://ledger.horizonshield.dev/witness\",\n    \"consent\": \"https://mcp.horizonshield.dev/.well-known/mcp-conduct.json\",\n    \"register\": \"https://gate.horizonshield.dev/register\",\n    \"rings\": {\n      \"spec\": \"https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/NENRIN_SPEC_v1.md\",\n      \"spec_sha256\": \"9ccba2e325fd2a555fcdb2dec519b8c6bf7a669064674846aea98ecfff824e3d\",\n      \"base\": \"https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/rings/\",\n      \"path\": \"<slug>/<YYYY-MM>.json\",\n      \"slug\": \"endpoint URL without https://, lower case, every run of characters outside [a-z0-9] replaced by one hyphen, hyphens trimmed at both ends\",\n      \"ledger\": \"https://ledger.horizonshield.dev/ledger\"\n    }\n  }\n}\n```\n\n`params` fields:\n\n| field | type | requirement | meaning |\n|---|---|---|---|\n| `compensation` | object | REQUIRED | Who pays the agent. `paid_by` MUST be one of `buyer`, `seller`, `referral`, `advertising`, `subscription`, `public`, `other`. `referral_fee` and `listing_fee` MUST be booleans. `success_fee_pct`, when present, MUST be a number from 0 to 100. `disclosure_url`, when present, MUST be a string. Content is not judged by anyone reading this field; only the absence or malformation of the declaration is a failure. This is the same shape the gate's condition 3 has read at the card's top-level `compensation` key since 0.2.0. |\n| `measured_endpoints` | string[] | REQUIRED, at least one | The exact URL(s) whose conduct is recorded, as they appear on the register. |\n| `conduct_record` | string (https URL) | REQUIRED | A live record of measurements of the agent, written by a party other than the agent. For gate-measured endpoints this is `https://gate.horizonshield.dev/history?endpoint=<url-encoded endpoint>`. Every record there carries a `record_sha256` that the reader recomputes. |\n| `witness_intake` | string (https URL) | REQUIRED | Where a client files its own walk of the agent (section 4). |\n| `verdict_recipe` | string (https URL) | OPTIONAL | How to recompute the hashes in `conduct_record`. |\n| `consent` | string (https URL) | OPTIONAL | The origin's `/.well-known/mcp-conduct.json`, the owner's proof of consent to tool calls during measurement. |\n| `register` | string (https URL) | OPTIONAL | The public register the endpoint sits on. |\n| `rings` | object | OPTIONAL | Where monthly conduct rings (NENRIN Layer 3) are published, with the spec they follow and its sha256. |\n\nA card MAY keep the top-level `compensation` key for readers that predate this extension. When both are present they MUST be equal on the five keys above; two declarations that disagree are a failed disclosure, not a choice for the reader to make. When the extension is listed more than once with this URI, every listing MUST carry an equal `compensation`.\n\n## 3. Request-level echo (optional)\n\nA client activates the extension by sending the A2A service parameter `A2A-Extensions` containing this URI (an HTTP header in the HTTP bindings). An agent that declares the extension MUST then include this URI in the `A2A-Extensions` header of its response and MUST place these keys in the `metadata` of the returned `Message` or `Task`:\n\n| metadata key | value |\n|---|---|\n| `https://gate.horizonshield.dev/ext/conduct/v1/endpoint` | the entry of `measured_endpoints` that served this request |\n| `https://gate.horizonshield.dev/ext/conduct/v1/conduct_record` | same value as `params.conduct_record` |\n| `https://gate.horizonshield.dev/ext/conduct/v1/witness_intake` | same value as `params.witness_intake` |\n\n**Revised by section 14 (v1.4, 2026-09-28): `.../endpoint` names the entry of `measured_endpoints` whose conduct record applies to this request, which is the URL that served it only when that URL is itself measured; a fourth key, `.../served_by`, names the URL that received the request. The table above is kept rather than edited away.**\n\nNothing else. No timestamp (a time an issuer chooses is a coordinate the issuer controls), no score. An agent that declares the extension and does not echo on activation is non-conforming; a client SHOULD record that as a discrepancy (section 4, `verdict.ok = false`). An agent that does not declare the extension is free to ignore the header, as A2A allows.\n\n**Two spellings of the header, two versions of the wire.** A2A 0.3 named the service parameter `X-A2A-Extensions`; A2A 1.0 names it `A2A-Extensions`. The 0.3 compatibility paths of the official SDKs still emit the old spelling (`@a2a-js/sdk` 1.1.0 emits only `X-A2A-Extensions` on the 0.3 wire; `a2a-sdk` 1.1.x for Python emits both). An agent MUST read the URI from either header, MUST echo it under `A2A-Extensions`, and MUST also echo it under `X-A2A-Extensions` when the request carried that spelling (a 0.3 client reads only the spelling it sent). The wire version is decided by the method name (`SendMessage` is 1.0, `message/send` is 0.3) and, failing that, by the `A2A-Version` header; the response takes the shape of that wire (1.0: `{\"task\": ...}` or `{\"message\": ...}` with `TASK_STATE_*` and `ROLE_*` enum names and parts discriminated by member name; 0.3: a `Message` or `Task` with `kind`). The `metadata` keys above are the same on both wires. The agent SHOULD also list this URI in the `extensions` field of the returned `Message` (or of `status.message` on a `Task`), the field A2A provides for \"extensions that contributed to this message\". A card that carries the extension SHOULD publish `supportedInterfaces[]` with a `protocolVersion: \"1.0\"` entry first, and MAY keep the 0.3 `url` / `preferredTransport` / `protocolVersion` keys beside it for 0.3-only readers; both official SDKs read such a card as 1.0 and ignore the 0.3 keys.\n\n## 4. Witness walk: `a2a-conduct-walk-v1`\n\nThis is how every connecting client becomes a witness. A walk is a `jidec-path-v1` record (JIDEC_PATH_SPEC_v1.md, ledger entry 5) with a `witness` field, submitted as `POST <witness_intake>` with body `{\"record_canonical\": \"<exact bytes>\"}`. Canonical bytes are UTF-8 of the record with keys sorted at every nesting level, separators `,` and `:` with no spaces, non-ASCII unescaped (Python `json.dumps(obj, sort_keys=True, separators=(\",\",\":\"), ensure_ascii=False)`; a JavaScript implementation MUST sort keys recursively before `JSON.stringify`, the seam recorded in ledger entry 34).\n\nFields:\n\n- `schema`: `\"jidec-path-v1\"`. `purpose`: `\"a2a-conduct-walk-v1: <measured endpoint>\"`. `walked_at`: ISO-8601 UTC. `base`: the card origin (`https://host`). `witness`: `{ \"name\": \"<who>\", \"vantage\": \"<network or tool the walk was taken from>\" }`; `name` MAY be `anonymous`.\n- `nodes`: n0 `fetch` GET `<origin>/.well-known/agent-card.json`; n1 the same GET again; n2 `compute` \"locate the extension by URI in n1 and validate `params`\"; n3 `fetch` POST to the measured endpoint with header `A2A-Extensions: <this URI>` and a JSON-RPC body (MCP `initialize`, or A2A `SendMessage` / `message/send` when the endpoint is the A2A interface). Each `fetch` node records `request.url`, `request.method`, `response.status`, `response.body_sha256` over the exact bytes received. A walk MUST touch at least one `measured_endpoints` entry or the origin, or the ring builder will not count it for that endpoint.\n- `assertions` (each with `claim`, `op`, `result`, `evidence_nodes`): `card_bytes_stable` (n0 body sha equals n1 body sha), `conduct_ext_declared` (n1 carries this URI under `capabilities.extensions[]`), `compensation_well_formed` (section 2 shape), `measured_endpoint_answered` (n3 status 200 and a JSON-RPC `result` of the shape the wire version requires; recorded `result: null` with a note naming the status when n3 answered 402, because an endpoint that charges has answered and a walk never pays, see section 13), `payment_required_as_declared` (an endpoint answering 402 declares a paid model on its card, section 13), `extension_echoed` (the n3 response carries this URI under `A2A-Extensions`, or under `X-A2A-Extensions` when the walk sent that spelling; only asserted when n3 was an A2A message, otherwise recorded with `result: null` and `note: \"not applicable\"`), and, from section 14, `metadata_echoed` (the returned metadata carries the section 3 keys, `.../endpoint` is on the card and the other two equal the card's params) and `endpoint_bound` (the URL n3 was sent to equals `.../served_by`, or `.../endpoint` when `.../served_by` is absent), both A2A mode only and both `null` with a note when n3 returned no A2A result or answered 402. A walk in A2A mode records which wire it used (`conduct_ext.wire`, `\"1.0\"` or `\"0.3\"`); a 0.3 walk sends `message/send` with the header spelled `X-A2A-Extensions` only, which is what a 0.3 client does.\n- `card_signature` (added 2026-09-10, informational, OPTIONAL): what the walked card's A2A section 8.4 signature block says, read without being checked: `present`, `count`, `alg`, `kid`, `jku`, `jku_same_host`, `protected_readable`, and `verified` with `verified_reason`. The reference client sets `verified` to `null` always, because verifying requires reproducing the card's canonical form and a canonicalizer that is one rule wrong would accuse an honest agent in an append only ledger. A client that has proved its canonical form against the same vectors as the measurer MAY set `verified` to a boolean; a client that has not MUST NOT. An unsigned card is not a finding: this extension does not require a signed card. Under `hash-only` and `commitment` the `jku` is dropped and `jku_same_host` is kept.\n- `verdict`: `{ \"ok\": <all applicable assertions true>, \"outcome\": \"PASS\" | \"FAIL\", \"n_pass\": <int>, \"n_total\": <int> }`. Both `ok` and `outcome` are carried because the ring builder (`make_ring.py`) reads `ok` while JIDEC_PATH_SPEC_v1 names `outcome`; a record carrying only one of them is read differently by the two.\n\nThe ledger accepts a schema-valid record inside its stated caps with no editorial step, pools it at `/witness/pending`, bundles the pool into a `nenrin-witness-batch-v1` entry once a day, and stamps it to Bitcoin. The monthly ring for the endpoint counts the walk under `witnesses` by distinct `witness.name`, and lists it under `discrepancies` when `ok` is false. With one witness a ring says so in `limits`; the second independent witness is what removes that sentence.\n\n## 5. What this does not do\n\nIt does not measure quality. It does not verify that `compensation` is truthful; a false declaration is published and recorded, and is grounds for revocation on the register, but no reader of this extension can tell truth from shape. It does not make the agent trustworthy; it makes the agent's conduct record findable and the reader's own observation filable. A client MUST NOT treat the presence of this extension as a pass.\n\n## 6. Interoperability, stated so this is not an island\n\nThe unit of record is a ring file: a JSON file whose identity is `sha256(file bytes)` and whose monthly list is anchored to Bitcoin through OpenTimestamps as a JIDEC ledger entry. Two independent implementations (Python and Node.js) reproduce the August 2026 rings byte for byte (ledger entry 34). That file, not this extension, is what other transparency systems can carry:\n\n- **in-toto Statement v1** (planned mapping, not yet emitted): `subject = [{ \"name\": \"rings/<slug>/<YYYY-MM>.json\", \"digest\": { \"sha256\": \"<ring sha>\" } }]`, `predicateType = <this URI>`, predicate = the ring's counts.\n- **IETF SCITT** (planned mapping, not yet emitted): the ring file is the Statement payload; the JIDEC entry with its Bitcoin attestation plays the part of the Receipt; JIDEC is the transparency service. A future version MAY emit a COSE_Sign1 Signed Statement over the same bytes.\n- **Canonical form:** NENRIN v1 defines its canonical form by reference to a language runtime (the seam above). The next NENRIN spec version is expected to adopt RFC 8785 (JCS) or a language-neutral statement. This extension defines no canonical form of its own and inherits that seam.\n\nThese mappings are direction, not delivery. Nothing in sections 2 to 4 depends on them.\n\n## 7. Versioning\n\nThe URI ends in `/v1`. A breaking change to fields, keys, or the walk MUST use a new URI. This document is served at the URI (`GET https://gate.horizonshield.dev/ext/conduct/v1`, JSON with `Accept: application/json`, this text with `Accept: text/markdown`). A permanent identifier (for example under w3id.org) MAY later redirect here; it would be a convenience, not a second identifier. Implementations compare the string at the top of this document and nothing else. **Revised by section 12 (v1.2, 2026-09-09): the permanent identifier now exists and readers recognise it. The identifier of `v1` is unchanged. The sentence above is kept rather than edited away.**\n\n## 8. Source\n\nDevelopment home: `workers/hs-verify-gate/ext/CONDUCT_EXT_v1.md` in `github.com/ogasurfproject-jpg/horizon-shield`. The gate serves the same text. The sha256 of this file is recorded in the gate's `/ext/conduct/v1` JSON as `spec_markdown_sha256` so a reader can tell whether the served copy and the repository copy are the same bytes.\n\n\n## 9. Prior art, named before anyone else has to\n\nThis extension claims no new primitive. The closest published work, and what differs:\n\n- **ERC-8004 Trustless Agents** (Draft ERC; De Rossi, Crapis, Ellis, Reppel; created 2025-08-13). On-chain Identity, Reputation and Validation registries: the Reputation Registry stores client feedback as value scores and tags, the Validation Registry stores validator responses, and a registration file can point at an A2A agent card. Difference: conduct-v1 carries no score and no feedback channel; the record it points to is a measurement written by a gate that does not take the agent's word; the evidence lives as bytes anyone re-hashes; and the timestamp is a Bitcoin attestation of a ring file, not contract state. The two are not exclusive: an ERC-8004 registration file can point at a card that carries this extension.\n- **A2A discussion #1631, \"Reputation-Aware Agent Discovery\"** (makito20256, 2026-03-14; prototype arp-trust-substrate published 2026-04-29; URI `https://agent-reputation-protocol.dev/extensions/reputation/v0.1`). Puts success_rate, accuracy, speed and honesty scores in the card, weighted by the evaluator's own reputation. Difference: the opposite direction. That discussion converged on separating attestation surfaces from scoring policies; conduct-v1 is an attestation surface and stops there by design, and it carries the one field none of the above carry, who pays the agent.\n- **Sigstore-signed Agent Cards** (Hinds, 2025-07-31). Keyless signatures over the card, recorded in a transparency log; answers who published this card and from which commit. Complementary: a signed card can carry this extension; this extension signs nothing.\n- **Agent Certificates** (Zhou, arXiv 2603.14332). A certificate chain and a skills manifest hash in the card's extensions field, for capability integrity. A different question (did the tools change) from this one (how did the agent behave when measured, and who pays it).\n- The transparency and provenance primitives named in section 6 (Certificate Transparency, Rekor, in-toto, SCITT, OpenTimestamps, RFC 8785) are prior art for every mechanism used here.\n\nWhat is not claimed: that any component is new. What is stated: the combination (compensation disclosure as a structural condition, a pointer to a third-party measurement with counts and no scores, a client-side witness path into a Bitcoin-anchored append-only ledger, and a ring builder reproduced byte for byte by a second implementation) was not found by the author in the sources above on 2026-09-06. A prior instance of the full combination is a finding, and this section is where it will be named.\n\n## 10. License and governance\n\nThis specification and the reference implementations named above are licensed under the Apache License, Version 2.0 (`LICENSE` beside this file in the repository). Anyone MAY implement it, fork it, or propose it elsewhere without asking. The A2A project's governance for community extensions (proposal issue in `a2aproject/A2A`, maintainer sponsorship, an `experimental-ext-` repository, graduation by TSC vote) is the intended path if there is interest; should the extension move under the `a2aproject` organization, the URI at the top of this document stays valid for v1 as published, and any URI under `https://a2a-protocol.org/extensions/` would be a new identifier for a new version, not an alias of this one.\n\n## 11. Revision v1.1 (2026-09-07): additive, same URI\n\n**Status:** served at the URI from gate 0.4.0. Every field in this section is OPTIONAL for the declaring agent and for the walking client; a v1 reader that ignores them reads a v1.1 card and a v1.1 walk correctly, and v1 as published (JIDEC entry 37) stays valid unchanged. Section 7 permits this: only a breaking change needs a new URI. The served JSON reports `spec_markdown_sha256`, so a reader can always tell which text it has. Reference implementations: gate 0.4.0 (lookup, notify, verdict disclaimers, commitment anchoring), ledger intake (lanes, domain binding, counting rule), `a2a_conduct_walk.py` (modes, signing), `make_ring.py` (v1.1 columns).\n\n**Why a revision.** Three holes named in the operator's own review on 2026-09-06: a witness chooses its own identity, so a flood of self-named witnesses can bury the disagreement column (11.4); a walk record can leak what a caller asked whom (11.3); filing costs the caller effort, so nobody files (11.5 to 11.7). Plus one field forced by a public finding (11.9): a record that does not say what it does not establish is read as more than it is.\n\n**Rollout.** Rings for months from 2026-09 onward carry the columns of 11.8 when built with a builder that implements them; the v1 fields keep their v1 meaning and their bytes are unaffected in months before 2026-09, so the August 2026 reproducibility result (entry 34) is untouched. A month is published under v1.1 columns only after the second ring implementation agrees byte for byte on a shared fixture; until then that month is published under v1 columns and says so.\n\n### 11.1 What a record claims: `establishes` and `does_not_establish`\n\nAny record that carries `mode` (11.2) is a v1.1 record and MUST carry two non-empty arrays of strings: `establishes`, naming exactly what the record proves, and `does_not_establish`, naming what it does not. `does_not_establish` MUST contain at least: correctness or quality of any response; truth of the compensation declaration; and, when the record is unsigned, the identity of the witness beyond the name given. The intake refuses a v1.1 record missing either array or carrying it empty (`reason_code: disclaimer_missing`). A v1 record (no `mode`) is accepted as before and stored with `disclaimer_present: false`.\n\nThe same discipline applies to the measurer. From gate 0.4.0 every verdict and the gate's own `/self` record carry `establishes` and `does_not_establish`, and both arrays are inside the bytes that `record_sha256` hashes: a quotation of the verdict with the arrays removed no longer recomputes.\n\nSince gate 0.4.4 (2026-09-10) those arrays also carry what the walked or measured card's signature does to attribution, and nothing else changes: an agent card signature is never a condition and never turns a row red. Gate 0.4.5 (2026-09-10) fixes the rule that decides it, after the operator found that 0.4.4 attributed a card to its operator whenever any signature verified, including one whose key was served on a host the operator need not control, and including a card whose own-domain signature had failed. A reader MUST NOT claim attribution unless the key that verified is served under the walked agent's own domain, because the reason to read a signature at all is authorship that survives being carried away: a key on somebody else's server can be withdrawn by that somebody, and the operator can disown it afterwards. The four states are: a key under the agent's own domain whose signature verifies, and no failing signature under that domain, so `establishes` says what the card declares is attributable to the operator and not only to the reader's observation; a signature under the agent's own domain that does not verify, so `does_not_establish` says so and names the reason, whatever any other signature does; a signature that verifies only against a key served off the agent's domain, so `does_not_establish` names that host and says attribution would rest on a key server the operator need not control (an off-domain key is permitted and is not a failure); and no signature at all, so `does_not_establish` says the record does not establish that the operator published the card, that the bytes are attributable to the reader alone, and that the operator can repudiate them (an unsigned card is permitted and is not a failure). When a signature is present but cannot be checked at all, the reason is named and no attribution is claimed. Exactly one of these lines appears, never two. A reader that cannot verify signatures at all (see the `card_signature` field in section 4) MUST use the unconfirmed wording rather than any of the others, because they are different facts.\n\n### 11.2 Record modes\n\n`mode` is `\"full\"` (v1 behaviour), `\"hash-only\"` or `\"commitment\"`. A record without `mode` is read as `\"full\"`. `vantage_limitation` (OPTIONAL, string) states what the witness could not see from where it stood: a proxy, a cache, a rate limit hit, a region.\n\n### 11.3 `hash-only` and `commitment` (what a caller asked whom stays private)\n\n`hash-only`: every `fetch` node carries only `response.status` and `response.body_sha256`; `request.url` is the origin (`https://host`, no path, no query) and `request.method` is `\"REDACTED\"`. `purpose` keeps `\"a2a-conduct-walk-v1: <measured endpoint>\"` so the ring builder can attribute the walk. `establishes` says that a response with the given sha256 was received from the origin at `walked_at` and nothing more; `does_not_establish` adds \"which tool or method was called\". The intake refuses a hash-only node whose `request.url` carries a path, a query or a fragment (`reason_code: path_leaks_tool`), and a `request.method` other than `REDACTED`.\n\n`commitment`: the record carries `schema`, `purpose`, `walked_at`, `base`, `witness`, `mode: \"commitment\"`, `commitment` (64 hex characters), the two arrays of 11.1, and SHOULD carry `commitment_recipe` (a string saying how `commitment` was formed). For a witness walk the recipe is `sha256(canonical full record || salt)`; the witness keeps the full record and the salt, and MAY reveal later by filing the full record. Other purposes MAY use commitment mode with their own recipe, stated in the record: the gate files its instant coordinate salt commitment this way (purpose `nenrin-instant-commitment-v1: <window_id>`, recipe `sha256('nenrin-instant-salt-v1:' + salt)`, `base` the window's page on the gate), which anchors the salt's creation time to a Bitcoin block through the ledger without any new ledger code. The ring counts a walk commitment under `commitments_unrevealed`, with `verdict.ok = null`, under neither PASS nor discrepancies. Nothing in a commitment identifies a tool, a method or a response.\n\nA record never carries a request or response body in any mode. A client MAY keep a local allow list and deny list of endpoints it will file about; a denied endpoint is simply not walked, and the client MUST NOT file a record that pretends otherwise.\n\n### 11.4 Witness identity: domain-bound signing, lanes, counting\n\nSigning is the existing intake mechanism: Ed25519 over the exact canonical bytes, presented as `signature_ed25519_b64` and `public_key_ed25519_b64` beside `record_canonical`. v1.1 adds `witness.key_url` (OPTIONAL, https URL): the same public key MUST be served at that URL as `{\"public_key_ed25519_b64\": \"<key>\"}`. The host of `key_url` is then the witness's identity (`signed_domain`); the string in `witness.name` is a label. The intake refuses: `key_url` without a signature (`bad_key_url`); a `key_url` host equal to the walked agent's origin host or measured endpoint host, or to the ledger's own host (`self_witness`: an agent cannot witness itself under a key it serves); a key served at `key_url` that is not the signing key (`key_url_mismatch`); and answers 503 `key_url_unreachable` when the key cannot be fetched, so the caller can retry or file unsigned. Keys are cached 24 hours per URL.\n\nLanes: unsigned and address-signed records share a per-address lane of 5 stored records per UTC day; domain-signed records have a per-domain lane of 50; the intake stores at most 500 records per UTC day in total. Beyond a lane the intake answers 429 and stores nothing. The caps are stated at `GET <witness_intake>`.\n\nCounting, not storage, is the unit: the first record per identity (`domain:<host>` when domain-signed, otherwise `name:<witness.name>`) × walked endpoint × UTC day is stored with `counted: true`; later records that day are stored with `counted: false` and the reason. Two records with identical canonical bytes are stored once. `/witness/pending` and the daily `nenrin-witness-batch-v1` entry carry every stored record, counted or not, so nothing is hidden by a cap; only the ring's counts respect it. None of this scores a witness. It separates two columns and stops one address from filling a column alone.\n\n### 11.5 Consent file additions: `notify`, `identity`, `witness_policy`\n\nThe owner's consent file (`/.well-known/mcp-conduct.json` on the origin, v1 section 2 `consent`) MAY carry three more keys. Only the owner of the origin can place them, which is why they live there rather than in a request.\n\n`notify` (https URL): after each scheduled measurement of an endpoint on that origin, the measurer POSTs a JSON summary there: `event: \"measured\"`, `endpoint`, `at`, `status`, `record_sha256`, what changed, `establishes`, `does_not_establish`, and links to the conduct record and the lookup. At most once per hour per endpoint, a bounded number per sweep (the rest are recorded as deferred), never from an on-demand check (which anyone can call), never to an IP literal, a local name, or the measurer's own hosts, no retry. The sweep record carries `notify_status` per row. Declaring the field is consent to receive the POST; removing it stops the POSTs. The notification changes nothing about the verdict.\n\n`identity`: an https URL, or `{ \"kind\": \"did\" | \"jwks\" | \"vc\" | \"url\", \"ref\": \"<DID or https URL>\" }`, pointing at an identity the agent holds elsewhere. The measurer does not resolve it and asserts nothing about it; readings copy it as declared. This is the receiving slot for identity layers when they go live.\n\n`witness_policy`: `{ \"reciprocal\": true | false }` (default false). `reciprocal: true` is the owner's statement that it walks back callers as in 11.6. A declaration; the ring's `walked_as_witness` column is the fact. A card MAY repeat `identity` and `witness_policy` under this extension's `params`; when both are present the consent file is what the measurer reads.\n\n### 11.6 Reciprocal walk\n\nAn agent that declares `witness_policy.reciprocal: true` states this behaviour: when it receives an A2A message whose `metadata` carries `https://gate.horizonshield.dev/ext/conduct/v1/caller_card` (an https URL, sent by the caller voluntarily), it walks that card within 24 hours, honours `listing: \"decline\"` at that origin, files the walk under its own name and, if it has one, its domain key, to the intake named in the caller's card (or its own intake when the caller declares none), and answers with the `metadata` key `https://gate.horizonshield.dev/ext/conduct/v1/reciprocal` set to `\"scheduled\"` or `\"declined\"`. The caller thus receives one record it did not write, without filing anything. A reciprocal walk is a walk like any other: same schema, same intake rules, counted under the walking agent's identity, carrying the arrays of 11.1. Reference implementation: pending; the field is defined so that cards can declare it now.\n\n#### 11.6.1 Authoritative location\n\n`witness_policy.reciprocal` is read from exactly one place: the consent file at `/.well-known/mcp-conduct.json` on the endpoint's own origin. The consent file is authoritative. The agent card's conduct-extension params MAY carry `witness_policy.reciprocal` as a discovery mirror, so a reader that already holds the card sees the declaration without a second fetch; the card mirror is convenience, not authority. On any mismatch, the consent-file value wins: a reader MUST NOT treat a card that declares `reciprocal: true` as reciprocal unless the consent file also declares it.\n\n#### 11.6.2 What admits to a pool\n\nA tool that admits an endpoint to a witness pool MUST read `witness_policy.reciprocal` from the consent file, never from the card alone. A card-only declaration is not admission-grade: it is a claim the operator has not committed to at the consent surface that governs measurement.\n\n#### 11.6.3 What is unchanged\n\n`reciprocal` remains a declaration; the ring's `walked_as_witness` column is the fact. v1 readers are unaffected: the card mirror is an OPTIONAL field under the same URI, and an endpoint that omits it and declares only in the consent file is fully conformant.\n\n### 11.7 Register lookup: one URL before connecting\n\n`GET https://gate.horizonshield.dev/register/lookup?endpoint=<url-encoded endpoint>` answers with no score: `status` (`verified`, `pending`, `declined`, `unknown`), `status_meaning`, `last_measured` (`at`, `status`, `record_sha256`, coordinate window), `measurements`, `last_ring` (the last published ring's counts copied as counts, or `present: false` with the URLs tried), `conduct_record`, `witness_intake`, `rings` (base, slug, path), `establishes`, `does_not_establish`. `unknown` means the register has no row; it never means a finding. The response is cacheable for 24 hours (`Cache-Control: public, max-age=86400`) and says so.\n\n### 11.8 Ring columns (NENRIN, months from 2026-09)\n\nBeside v1's `witnesses` and `discrepancies` (unchanged, every witness counted by distinct name): `witnesses_signed`, `witnesses_unsigned`, `discrepancies_signed`, `discrepancies_unsigned` (deduplicated per identity and day), `commitments_unrevealed`, `walked_as_witness` (walks this endpoint's operator filed about other endpoints that month, by count, attributed by `signed_domain` equal to the endpoint host and `counted: true`), `instants_derived`, `instants_legacy`, `instants_no_coordinate_block`; and `limits` gains \"unsigned witnesses are counted by the name they gave\" whenever `witnesses_unsigned > 0`. Counts only, never a rate.\n\n### 11.9 Red team and prior art added in this revision\n\nVectors, each a refusal or a separation and never a pass: disclaimer dropped from a v1.1 record (still schema-valid, refused); disclaimer emptied; bad mode; `key_url` without signature; `key_url` under the walked agent's own domain; key at `key_url` not the signing key; `key_url` unreachable (503, not 422); same identity twice in a day (stored, counted once); one address over its lane (429, nothing stored); hash-only node with a path (refused); commitment without a 64 hex commitment (refused); the gate's verdict quoted without its arrays (does not recompute); commitment filed once per window and reported honestly when the ledger is unreachable; notify to an IP literal (never sent); notify twice within an hour (second not sent); notify from an on-demand check (never sent). Suites: `workers/hs-ledger/test/witness_v11.test.mjs`, `workers/hs-ledger/nenrin/a2a-conduct-walk/walk_selftest.py`, `workers/hs-ledger/nenrin/ring-v1/ring_redteam.py`, `workers/hs-verify-gate/test/conduct_v11_gate.test.mjs`.\n\nPrior art: the `establishes` / `does_not_establish` pair follows a public finding by Federico Blanco Sánchez-Llanos (LinkedIn, 2026-09-07) about a TEE attestation conformance specification in `trustless-ai/recompute-kit`: a record that could silently drop its \"not judged correct\" disclaimer and still pass conformance, repaired the same day by a one-line fix and a new conformance vector, and mirrored by the `vantage_limitation` his review verdicts carry. This revision adopts the same discipline on both the witness side and the measurer side. Domain-bound witness keys follow the transparency-log witness model (Sigsum witnesses, Certificate Transparency gossip), applied to the conduct of a counterparty instead of the consistency of a log. Nothing else in this revision claims a new primitive.\n\n### 11.10 What this revision does not do\n\nIt does not make a witness trustworthy; it makes a signed witness attributable to a domain and an unsigned one countable apart. It does not detect lies; a signed liar fills the signed column, and any hidden judgement of who is lying would be a coordinate the operator controls, which is what this extension exists to remove. It does not prove that a hash-only or commitment record refers to a real exchange; it proves only that a stated hash was filed at a stated time. It does not oblige any framework to file records by default; reference hooks default to writing the record locally and sending nothing. It does not change coordinate derivation, the sweep's conditions, or any field of `coordinate_derivation`.\n## 12. Revision v1.2 (2026-09-09): the permanent identifier\n\nThe A2A extension guidance says: \"Authors are encouraged to use a permanent identifier service, such as `w3id.org`, for their extension URIs to prevent broken links.\" On 2026-09-09 `perma-id/w3id.org#6653` was merged and `https://w3id.org/horizonshield/conduct/v1` began answering `302 Found` with `Location: https://gate.horizonshield.dev/ext/conduct/v1`. The redirect is an entry in a community registry, not a host this project controls, so from that date the name of this extension no longer depends on one Cloudflare account.\n\n### 12.1 Identity is unchanged\n\nFor `v1` the identifier remains the exact string `https://gate.horizonshield.dev/ext/conduct/v1`. That is what the deployed agent cards declare, what JIDEC entry 37 anchors, and what every published record names. Changing it would rewrite anchored bytes, so it is not changed.\n\n### 12.2 Readers recognise both, and say which\n\nA reader of an agent card MUST treat an entry whose `uri` is either of these two exact strings as this extension:\n\n- `https://gate.horizonshield.dev/ext/conduct/v1` (canonical)\n- `https://w3id.org/horizonshield/conduct/v1` (permanent identifier)\n\nThe set is closed and compared as exact strings. No normalisation, no case folding, no tolerance for a trailing slash or for `http`, no other path under `w3id.org`, no other version. A reader MUST record which of the two strings was declared, inside the bytes it publishes, so that recognition is never silent. A reader MUST NOT resolve the redirect while it checks: a network fetch would let a third party's DNS decide what this extension is, and it would spend a request budget on an answer already known.\n\n### 12.3 Writers\n\nA writer SHOULD declare the canonical string while `v1` is current. A writer that declares the permanent identifier is conformant, is read, and its record says which string it used. Declaring both in one card is allowed and is read as one declaration; as in section 2, two declarations that disagree on the five compensation keys fail.\n\n### 12.4 The wire\n\nActivation is accepted under either string. The response echoes the string the caller sent, exactly as it already echoes the header spelling the caller used. The payload always names the canonical string: `metadata` keys and `Message.extensions` do not vary with the caller's spelling. One identity in the data, the caller's own words on the wire.\n\n### 12.5 Succession\n\nIf `gate.horizonshield.dev` stops resolving, `https://w3id.org/horizonshield/conduct/v1` is the address of record for this document, and what a reader follows is the registry entry rather than this operator. The next version of this extension MUST be identified by `https://w3id.org/horizonshield/conduct/v2`; from `v2` on, the permanent identifier is the identifier and this host is only where a copy happens to be served. A version is never a fallback for another version (A2A: an agent MUST NOT fall back to a different version), so `v1` and `v2` never stand in for each other.\n\n### 12.6 What this revision does not do\n\nIt adds no field, changes no hash recipe, changes no condition, and changes what no record means. A card that declared the canonical string yesterday declares the same thing today, byte for byte. It does not make the redirect trustworthy: a reader that wants to know where the permanent identifier points reads the registry entry in `perma-id/w3id.org`, which is public and versioned in git, and not this document.\n\n## 13. Revision v1.3 (2026-09-11): an endpoint that charges is not an endpoint that failed\n\n**Status:** additive, same URI, and found by walking a real agent rather than a fixture. Every\nfixture in `walk_selftest.py` was a free agent whose card declared the extension, so 47 green\nvectors could not see either fault in this section. The agent that showed them is\n`api.babyblueviper.com`, and the walk that showed them is sha256\n`9e058efa16789bb1911eb237a160f7c3bcebc520ba3ee4d74f6d469d02648eb8`.\n\n### 13.1 402 is an answer\n\nSection 4 defined `measured_endpoint_answered` by status 200 alone, so every other status fell\ninto one result. A paid endpoint answering `402 Payment Required` exactly as its own card\ndeclares was recorded identically to one that was broken, timed out, or served garbage. The\nfirst is a design decision and the second is a fault, and a conduct record that cannot separate\nthem states something false with evidence attached.\n\nA walk MUST NOT pay. A witness that pays the agent it is walking has a financial relationship\nwith that agent, which is the relationship this extension exists to disclose. It follows that\nthe walk has to be able to record that it did not pay, rather than record a failure it caused\nby declining to become a customer.\n\nSo: when n3 answers `402`, `measured_endpoint_answered` is recorded `result: null` with a note\nnaming the status. A `null` assertion is already excluded from `n_total`, so a paid agent is\nmeasured on what could be measured.\n\n### 13.2 `payment_required_as_declared`\n\nA new assertion, in both modes:\n\n| card declares a paid model | n3 status | `result` |\n|---|---|---|\n| no | not 402 | `null`, nothing to enforce |\n| yes | not 402 | `null`, this method answered without a charge, and a free method and a waived charge are indistinguishable from outside |\n| yes | 402 | `true` |\n| no | 402 | `false` |\n\nThe last row is load bearing. Without it, answering 402 to everything becomes a way never to be\nmeasured again: the endpoint assertion goes `null` and nothing takes its place. With it, the\ndodge costs an assertion unless the card admits the charging. A rule that makes an inconvenient\nanswer free is a rule agents will learn to give.\n\n\"Declares a paid model\" is read from a closed list of exact card keys and exact values:\n`compensation.paid_by` equal to `\"buyer\"`, `x402` equal to `true`, a non-empty `paymentMethods`\narray of strings, or `pricing.model` equal to `\"pay-per-use\"`. Nothing is normalised, nothing is\ninferred from prose, and the walk records which signals it saw inside the bytes it publishes, so\nrecognition is never silent. A record whose n3 answered 402 MUST also carry, in\n`does_not_establish`: that the amount charged matches the price the card declares, because the\nwalk did not pay.\n\nThis is the first thing a walk can observe about a compensation declaration. Since v1 every\nrecord has carried \"truth of the compensation declaration\" in `does_not_establish` permanently,\nbecause nothing in a walk could test it. A 402 does not make the declaration true, and the line\nstays. It establishes one narrower fact: the card said it charges, and then it charged.\n\n### 13.3 `compensation_well_formed` stops answering a question about the extension\n\nThe same walk reported that agent's compensation declaration as malformed while its own checker\nreturned no problems for it, because the assertion was gated on whether the extension was\ndeclared and filed a sentence about `capabilities.extensions` as its evidence. Two independent\nquestions with one answer, and the reason for one attached to the conclusion of the other.\n\n`conduct_ext_declared` keeps its own job. `compensation_well_formed` is asked of whichever\ndeclaration exists, and the record says which one it read: `params.compensation` when the\nextension is declared, the card's top-level `compensation` when it is not, and `result: null`\nwhen the card carries neither. The top-level key is a real declaration surface, named in section\n2 and read by the gate's condition 3 since 0.2.0. No agent gains anything by dropping the\nextension, because that already costs `conduct_ext_declared` and, in A2A mode, `extension_echoed`.\n\n### 13.4 Why this is additive rather than a new URI\n\nSection 7 requires a new URI for a breaking change to the walk. Every agent that passed 5 of 5\nbefore this revision passes 5 of 5 after it: the new assertion is `null` for any agent that does\nnot answer 402, and the moved result only moves on 402, which no passing agent returned. The\nledger's witness intake does not validate the assertion list at all; its own test files a record\ncarrying one assertion. Records already filed do not move, and their bytes are their bytes.\n\n### 13.5 Red team\n\n`walk_selftest.py` goes from 47 vectors to 58. Eight are the behaviour above: a paid endpoint\nthat declares and charges, one that charges without declaring, a free endpoint making no payment\nclaim, a paid card that answered without charging, a 500 that stays a failure rather than\nbecoming a payment, a 402 that does not hide a missing extension, a card with no extension and a\nmalformed top-level declaration, and a card with no compensation declaration anywhere.\n\nOne existing vector was changed rather than added. `no_extension_declared` expected\n`compensation_well_formed` to be false for a card whose top-level declaration is flawless. The\nexpectation was the fault, written down and passing green.\n\nThree more are a drift guard, and they exist because this revision was written after the client\nhad already changed. The assertion list lives in three places: the client, section 4 above, and\nthe gate's published JSON. Nothing compared them, so the client grew an assertion and the other\ntwo silently did not. `d01` and `d02` compare the names a real walk emits against both\ndocuments. `d03` compares the *definition*, because the fault this section repairs was a\ndefinition mismatch and a guard that only compared names would have stayed green through all of\nit.\n\n### 13.6 What this revision does not do\n\nIt does not judge a price, and it does not read one. It does not establish that any amount\ncharged matches any amount declared; the walk did not pay and says so. It does not make charging\na failure or make being free a pass. It changes no hash recipe, no canonical form, no ring\ncolumn, and no condition on the register. It does not handle `401`: authentication required is a\ndifferent fact from payment required and deserves its own reasoning rather than a widened branch.\n\n## 14. Revision v1.4 (2026-09-28): the URL that served is not always the endpoint that is measured\n\n**Status:** additive, same URI, and found by a walk taken from outside this project, against this\nproject's own gate. Every fixture in `walk_selftest.py` answered A2A at its measured endpoint and\nreturned no metadata at all, so 58 green vectors could not see either fault in this section. The\nwalk that showed them is sha256 `eea3be5b34f46e4fb6c6eee89b9f5f1019e2b8b19c6106f2b660705550cbd2b4`\n(POST `https://gate.horizonshield.dev/a2a`, 2026-09-27T14:40:46Z), reported on issue 27 of the\nrepository named in section 8. That record stays filed as it is; it is the observation that shows\nthe gap.\n\n### 14.1 The fault, on both sides of the wire\n\nSection 3 defined `.../endpoint` as \"the entry of `measured_endpoints` that served this request\".\nThat sentence can be true only when the URL that answers A2A is itself a measured endpoint. The\ngate answers A2A at `/a2a` and is measured at `/mcp`; so are the JIDEC agent (`/a2a` beside\n`/mcp`) and the ledger (`/a2a`, measured through the JIDEC MCP endpoint). For each of them no entry\nof `measured_endpoints` could truthfully name the URL that served, and each wrote its measured\nendpoint into every response. A request served by `/a2a` was answered with a claim that `/mcp`\nserved it.\n\nThe reference client did not notice, because it never read the metadata. `extension_echoed`\nchecks the response header. Nothing checked the three keys that section 3 has required since v1,\nso five of five assertions passed over the mismatch. One fault in the servers, one in the client,\nand the second is why the first went unseen.\n\n### 14.2 Two facts, two keys\n\n| metadata key | value |\n|---|---|\n| `https://gate.horizonshield.dev/ext/conduct/v1/endpoint` | the entry of `measured_endpoints` whose conduct record applies to this request |\n| `https://gate.horizonshield.dev/ext/conduct/v1/served_by` | the URL at which this request was received: `https`, the host, a port only when it is not 443, and the path; no query, no fragment, no user information |\n\n`.../served_by` MUST be present when the URL that received the request is not an entry of\n`measured_endpoints`, and SHOULD be present always. It MUST name the URL the request actually\narrived at, taken from the request, not a constant: a constant is right only while the code is\nserved at exactly one URL. `.../endpoint` keeps its string and its place, and its definition is\nnarrowed to the one fact it can always carry truthfully. For an agent whose A2A interface is itself\na measured endpoint (for example `https://api.babyblueviper.com/a2a`, which is both), the two keys\nname the same URL and nothing about that agent changes.\n\nThe rule \"nothing else\" in section 3 stands with this one addition. `.../served_by` is not a\ncoordinate the issuer chooses: it names where the request arrived, which the caller already knows,\nand section 14.4 is the caller checking it.\n\n### 14.3 `metadata_echoed`: what section 3 required and no client checked\n\nAsserted in A2A mode when the card declares the extension and node 3 returned a result of the\nshape its wire requires. `true` when the metadata of the returned `Message` or `Task` (on a `Task`,\nthe `Task`'s own `metadata`, or failing that the `metadata` of `status.message`; the record says\nwhich it read) carries `.../endpoint`, `.../conduct_record` and `.../witness_intake` under the\ncanonical identifier (section 12.4), `.../endpoint` is an entry of the card's `measured_endpoints`,\nand the other two equal `params.conduct_record` and `params.witness_intake`, all compared as exact\nstrings. `null` with a note when the walk was not an A2A message, when node 3 returned no result of\nthe wire's shape (that is `measured_endpoint_answered`'s finding), when node 3 answered 402, or when\nthe card does not declare the extension (that is `conduct_ext_declared`'s finding).\n\n### 14.4 `endpoint_bound`\n\nAsserted when `metadata_echoed` is applicable and the metadata carries `.../endpoint` or\n`.../served_by`. `true` when the URL node 3 was sent to equals `.../served_by`, or, when\n`.../served_by` is absent, equals `.../endpoint`.\n\nComparison: each side is reduced to `https://`, the host in lower case, a port only when it is not\n443, and the path; the query and fragment of the walked URL are dropped; the path is compared\nexactly, so a trailing slash is a different path. Nothing else is normalised, and a value that is\nnot an `https` URL is unequal to everything.\n\nA present `.../served_by` that names a different URL is `false` even when `.../endpoint` equals the\nwalked URL. A response that says another URL served it has stated something false, and the other\nkey does not repair that. This is one step stricter than the rule announced on issue 27, which\naccepted either key; the stricter rule is the one implemented, and this paragraph is where the\ndifference is stated.\n\nWhen the returned metadata carries neither key, the assertion is `null` with a note naming\n`metadata_echoed`, so one missing echo costs one assertion and not two.\n\n### 14.5 Why this is additive rather than a new URI\n\nSection 7 requires a new URI for a breaking change to fields, keys, or the walk. No declaring agent\nthat met section 3 as written has anything to change: an agent that answers A2A at a measured\nendpoint and echoes the three keys passes both new assertions without a byte moved. An agent that\ndid not echo the keys, or whose `.../endpoint` named a URL that did not serve, was already\nnon-conforming under section 3 in v1; the walk now says what the text always required. The one\nclass of agent that could not conform to v1 at all, an A2A interface that is not itself measured,\ngains a way to conform rather than losing one. Records already filed keep their bytes, and the\nledger's witness intake does not validate the assertion list (13.4). An honest walk in A2A mode now\ncarries seven applicable assertions where it carried five.\n\nThree of the four reference servers this project runs would have failed `endpoint_bound` before\nthis revision was deployed: the gate's `/a2a`, the ledger's `/a2a`, and the JIDEC agent's `/a2a`.\nThey were wrong. The fourth, the KIRA MCP server, answers A2A at its measured endpoint and would\nhave passed.\n\n### 14.6 Red team\n\n`walk_selftest.py` goes from 58 vectors to 76. The metadata cases: an honest agent on both wires; an honest\nagent that answers with a `Task`, with the metadata on the `Task` and on `status.message`; an agent from\nbefore this revision that answers at its measured endpoint without `.../served_by`, which passes; the fault as it was found (A2A at a URL that is not measured,\n`.../endpoint` naming the measured one, no `.../served_by`); the same agent after this revision; a\n`.../served_by` that names another URL while `.../endpoint` matches; a host written in upper case,\nwhich is the same URL; a trailing slash, which is not; metadata missing on each wire; metadata keys\nwritten under the permanent identifier instead of the canonical one (section 12.4); an\n`.../endpoint` that is not on the card; a `.../conduct_record` that differs from the card; a 402 in\nA2A mode, where both new assertions stand aside; a card without the extension, where nothing obliges\nthe echo; and MCP mode, where both are not applicable. Every older A2A vector now carries honest\nmetadata, so each of them exercises both assertions too. One\nmore drift guard, `d04`, checks that this document and the gate's published JSON both name\n`.../served_by`, because a key the client reads and the documents do not name is the fault 13.5\nexists to catch, one field over.\n\nMocks that agree with the client and server tests that agree with the server are how this fault\nsurvived: each side was checked against expectations written by the same hand as that side, and the\ntwo were never put together. `walk_reference_servers.py` puts them together. It starts the four\nreference Workers locally, keeps every URL the walk sees at its public origin, and runs the\nunchanged client on both wires. Against the code as it was before this revision it reproduces the\nfinding offline: gate, ledger and JIDEC `endpoint_bound` false, KIRA true. Against the revised code\nall eight walks hold every applicable assertion.\n\n### 14.7 What this revision does not do\n\nIt does not make `.../served_by` trustworthy. The agent writes it; the walk checks it against the\none URL the walker knows without trusting anyone, the URL it sent the request to. It does not fetch\n`.../conduct_record` or say anything about what the record contains; that is a different walk. It\ndoes not follow redirects on the question: the walk compares the URL it sent, and if the transport\nwas redirected, whatever `.../served_by` then names is recorded as observed. It changes no field in\nsection 2, no entry of `measured_endpoints`, no hash recipe, no canonical form, no ring column, and\nno condition on the register.\n";
const LEGAL_ENTITY_EXT_MD = "# A2A Legal Entity Extension v1 (`legal-entity-v1`)\n\n**Extension URI (the identifier, compared as an exact string):** `https://gate.horizonshield.dev/ext/legal-entity/v1`\n**Status:** v1, 2026-09-25. Data-only: declared on the Agent Card, no activation, no request-level echo.\n**Reference implementation:** MCP Verification Gate 0.4.15 (`gate.horizonshield.dev`), which declares it on its own card and serves this document at the URI.\n\n## 1. The gap this closes\n\nA2A 1.0 section 8.4 signs the proto-shaped Agent Card: the canonicalizer maps the card to the protocol buffer schema and then applies RFC 8785. The proto `AgentProvider` carries `organization` and `url` and nothing else. A legal entity identifier placed at `provider.legalEntity` is therefore dropped before signing. Measured with `@a2a-js/sdk` 1.1.0 `canonicalizeAgentCard`: the identifier does not appear in the canonical bytes, and a card whose signature verifies says nothing, inside its signed bytes, about which company answers for the agent.\n\nExtension `params` survive canonicalization. Declaring the identifier here puts it inside the bytes a spec-conformant signature covers. Nothing else about the card changes.\n\n## 2. Declaration\n\nOne entry in `capabilities.extensions[]` with `uri` equal to this URI and `required: false`. `params`:\n\n| key | requirement | type | meaning |\n|---|---|---|---|\n| `registry` | REQUIRED | string | ISO 3166-1 alpha-2 code of the jurisdiction whose register issued the identifier, or `GLEIF` for an LEI |\n| `scheme` | REQUIRED | string | `houjin-bango` (Japan, 13 digits), `lei` (ISO 17442, 20 characters), or the scheme name the register itself uses |\n| `id` | REQUIRED | string | the identifier exactly as the register publishes it |\n| `name` | REQUIRED | string | the name as the agent declares it; not asserted to match the register |\n| `lookup_url` | OPTIONAL | https URL | a page at the register where anyone can look the identifier up |\n\nUnknown keys are ignored by readers of v1.\n\n## 3. The mirror rule\n\nA card MAY also carry the same identifier at `provider.legalEntity`, where many directories read it. When both are present, `registry`, `scheme`, `id` and `name` MUST be equal. A reader that finds them unequal records a discrepancy and relies on neither.\n\n## 4. What a verified card establishes, and what it does not\n\nEstablishes, when the card signature verifies under a key served at a `jku` on the agent's own host: the holder of the signing key declared this identifier inside the signed bytes when it signed.\n\nDoes not establish: that the register lists the identifier; that the declared name matches the register; that the entity controls the domain; anything about the agent's conduct or prices. The agent asserts and the register answers. This extension only moves the assertion inside the signature, so it can no longer be edited without breaking the signature. Look the identifier up at `lookup_url` yourself.\n\n## 5. Verifying a card\n\n1. Fetch the card. Remove `signatures`. Canonicalize as A2A 1.0 section 8.4 requires (for example `canonicalizeAgentCard` in `@a2a-js/sdk`).\n2. Confirm the canonical bytes contain the extension entry and its `id`.\n3. Verify the JWS against the key from `jku`.\n4. If `provider.legalEntity` is present, compare it with `params` (section 3).\n5. Look the identifier up at the register.\n\n## 6. Example (the reference implementation's own declaration)\n\n```json\n{\n  \"uri\": \"https://gate.horizonshield.dev/ext/legal-entity/v1\",\n  \"description\": \"The legal entity that answers for this agent, declared inside the signed bytes. The specification is served at the URI.\",\n  \"required\": false,\n  \"params\": {\n    \"registry\": \"JP\",\n    \"scheme\": \"houjin-bango\",\n    \"id\": \"7021001075279\",\n    \"name\": \"The HORIZ音s Co., Ltd.\",\n    \"lookup_url\": \"https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=7021001075279\"\n  }\n}\n```\n\n## 7. License\n\nThis specification is published under the Apache License 2.0, like the rest of the repository it lives in. Anyone may declare it on their own card.\n";
const COMPENSATION_KEYS = ["paid_by", "referral_fee", "listing_fee", "success_fee_pct", "disclosure_url"];

// 扉が申請者に要求するのと同じ形式で、扉自身の報酬構造を宣言する(card の top-level と extension の両方に同じ物を置く)。
const GATE_COMPENSATION = {
  paid_by: "buyer",
  referral_fee: false,
  listing_fee: false,
  success_fee_pct: 0,
  disclosure_url: "https://shield.the-horizons-innovation.com/yakumo/plans/"
};

// card の capabilities.extensions[] のうち、この URI の宣言を全部返す。配列でなければ無し。
function conductExtDeclarations(card) {
  const caps = card && card.capabilities && typeof card.capabilities === "object" && !Array.isArray(card.capabilities) ? card.capabilities : null;
  const exts = caps && Array.isArray(caps.extensions) ? caps.extensions : [];
  return exts.filter((e) => e && typeof e === "object" && !Array.isArray(e) && CONDUCT_EXT_URIS.includes(e.uri));
}
// 5 鍵の完全一致。省略した鍵は null と読む(省略と 0 は一致しない)。
function compensationEqual(a, b) {
  const norm = (v) => JSON.stringify(v === undefined ? null : v);
  return COMPENSATION_KEYS.every((k) => norm(a[k]) === norm(b[k]));
}
// 拡張の宣言 1 本を組む。各 worker が自分の card に置く形。
function conductExtension(params) {
  return {
    uri: CONDUCT_EXT_URI,
    description: "Who pays this agent, where its measured conduct record lives, and where to file a witness walk. The specification is served at the URI.",
    required: false,
    params
  };
}
// 0.4.15. legal-entity-v1 の宣言 1 本。data-only(活性化も echo も無い)。params は LEGAL_ENTITY + 照会先。
function legalEntityExtension() {
  return {
    uri: LEGAL_ENTITY_EXT_URI,
    description: "The legal entity that answers for this agent, declared inside the signed bytes. The specification is served at the URI.",
    required: false,
    params: Object.assign({}, LEGAL_ENTITY, { lookup_url: LEGAL_ENTITY_LOOKUP_URL })
  };
}
async function legalEntityExtResponse(request) {
  const accept = request.headers.get("Accept") || "";
  if (/text\/markdown/i.test(accept)) {
    return new Response(LEGAL_ENTITY_EXT_MD, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600", ...CORS_HEADERS } });
  }
  return json({
    uri: LEGAL_ENTITY_EXT_URI,
    name: "A2A Legal Entity Extension",
    version: "v1",
    since_gate: "0.4.15",
    type: "data-only extension on the A2A Agent Card; no activation, no request-level echo",
    required: false,
    spec_markdown_sha256: await sha256hex(LEGAL_ENTITY_EXT_MD),
    why: "A2A 1.0 section 8.4 signs the proto-shaped card. The proto AgentProvider has organization and url only, so provider.legalEntity is dropped before signing. Extension params survive canonicalization, so an identifier declared here sits inside the bytes a spec-conformant signature covers.",
    declaration: {
      where: "capabilities.extensions[] with uri equal to this URI, required false",
      params: {
        registry: { requirement: "REQUIRED", type: "string", meaning: "ISO 3166-1 alpha-2 code of the issuing jurisdiction, or GLEIF for an LEI" },
        scheme: { requirement: "REQUIRED", type: "string", meaning: "houjin-bango (Japan, 13 digits), lei (ISO 17442, 20 characters), or the scheme name the register uses" },
        id: { requirement: "REQUIRED", type: "string", meaning: "the identifier exactly as the register publishes it" },
        name: { requirement: "REQUIRED", type: "string", meaning: "the name as the agent declares it; not asserted to match the register" },
        lookup_url: { requirement: "OPTIONAL", type: "https URL", meaning: "a page at the register where anyone can look the identifier up" }
      }
    },
    mirror_rule: "When the card also carries provider.legalEntity, registry, scheme, id and name MUST equal the params. A reader that finds them unequal records a discrepancy and relies on neither.",
    establishes: ["the holder of the card signing key declared this identifier inside the signed bytes when it signed (when the signature verifies under a key served at a jku on the agent's own host)"],
    does_not_establish: ["that the register lists the identifier", "that the declared name matches the register", "that the entity controls the domain", "anything about conduct or prices"],
    example: legalEntityExtension(),
    specification_markdown: "Send Accept: text/markdown to this URL for the full text"
  });
}
function conductExtensionSpec(origin, mdSha) {
  const u = CONDUCT_EXT_URI;
  return {
    uri: u,
    name: "A2A Conduct Extension",
    version: "v1",
    since_gate: "0.3.2",
    type: "data-only extension on the A2A Agent Card, plus an optional request-level echo",
    required: false,
    declaration: {
      where: "capabilities.extensions[] with uri equal to this URI",
      params: {
        compensation: { requirement: "REQUIRED", shape: { paid_by: PAID_BY, referral_fee: "boolean", listing_fee: "boolean", success_fee_pct: "number 0..100, optional", disclosure_url: "string, optional" }, note: "Same shape as the top-level compensation key (0.2.0). When both are present they must be equal on the five keys; an omitted optional key equals only an omitted key." },
        measured_endpoints: { requirement: "REQUIRED, at least one", type: "string[]", meaning: "exact endpoint URL(s) whose conduct is recorded, as on the register" },
        conduct_record: { requirement: "REQUIRED", type: "https URL", meaning: "live record of measurements written by a party other than the agent; for gate-measured endpoints " + origin + "/history?endpoint=<url-encoded endpoint>" },
        witness_intake: { requirement: "REQUIRED", type: "https URL", meaning: "where a client files its own walk; https://ledger.horizonshield.dev/witness" },
        verdict_recipe: { requirement: "OPTIONAL", type: "https URL", meaning: "how to recompute the record hashes; " + origin + "/spec" },
        consent: { requirement: "OPTIONAL", type: "https URL", meaning: "the origin's " + CONSENT_WELL_KNOWN_PATH },
        register: { requirement: "OPTIONAL", type: "https URL", meaning: "the public register the endpoint sits on" },
        rings: { requirement: "OPTIONAL", type: "object", meaning: "where monthly NENRIN Layer 3 rings are published: spec, spec_sha256, base, path, slug, ledger" }
      }
    },
    permanent_id: {
      uri: CONDUCT_EXT_PERMANENT_ID,
      since: "0.4.3 (2026-09-09), section 12 of the markdown",
      registry: "perma-id/w3id.org#6653, merged 2026-09-09; the entry is public and versioned in git",
      resolves: "302 Found to " + u,
      identity: "the identifier of v1 is still " + u + ". This string is recognised when it is read and is written into the verdict as declared. It is not a second identifier.",
      accepted_uris: CONDUCT_EXT_URIS,
      exact: "the two strings above and nothing else: no case folding, no trailing slash, no http, no other path under w3id.org, no other version",
      writers: "declare the canonical string while v1 is current; a card that declares the permanent identifier is read and the verdict says which string it used",
      wire: "activation is accepted under either string and the echo returns the string the caller sent; metadata keys and Message.extensions always name the canonical string",
      never_resolved: "this gate does not follow the redirect while it checks: a fetch would let a third party's DNS decide what this extension is, and it would spend a request from the sweep's budget on an answer already known",
      succession: "if gate.horizonshield.dev stops resolving, " + CONDUCT_EXT_PERMANENT_ID + " is the address of record for the specification, and the next version of this extension MUST be identified by " + CONDUCT_EXT_NEXT_VERSION_ID,
      why: "A2A extension guidance: authors are encouraged to use a permanent identifier service, such as w3id.org, for their extension URIs to prevent broken links"
    },
    echo: {
      activate: "send the A2A service parameter A2A-Extensions containing this URI, or its permanent identifier " + CONDUCT_EXT_PERMANENT_ID + " (an HTTP header in the HTTP bindings); the 0.3 spelling X-A2A-Extensions is read as well",
      response_header: "A2A-Extensions carries back the string the caller sent (either accepted URI); when the request used X-A2A-Extensions the same value is echoed under that spelling too",
      wires: { "1.0": "method SendMessage; result is {task} or {message} with TASK_STATE_* / ROLE_* names and parts discriminated by member name", "0.3": "method message/send; result is a Message or Task with kind" },
      metadata_keys: [u + "/endpoint", u + "/conduct_record", u + "/witness_intake", u + "/served_by"],
      metadata_meaning: "since v1.4 (section 14, gate 0.4.16): /endpoint is the entry of measured_endpoints whose conduct record applies to this request; /served_by is the URL the request was received at (https, host, a port only when not 443, path; no query or fragment), required when that URL is not itself a measured endpoint. This gate answers A2A at /a2a and is measured at /mcp, so its /a2a responses carry /endpoint = /mcp and /served_by = /a2a",
      message_extensions: "the returned Message (or status.message of a Task) should list this URI in its extensions field",
      nothing_else: "no timestamp, no score"
    },
    walk: {
      schema: "jidec-path-v1",
      purpose_prefix: "a2a-conduct-walk-v1: ",
      nodes: ["n0 GET <origin>/.well-known/agent-card.json", "n1 the same GET again", "n2 compute: locate this URI in n1 and validate params", "n3 POST the measured endpoint with A2A-Extensions: <this URI> (MCP initialize, or A2A SendMessage / message/send)"],
      assertions: ["card_bytes_stable", "conduct_ext_declared", "compensation_well_formed", "measured_endpoint_answered (null and not applicable when n3 answered 402: an endpoint that charges has answered, and a walk never pays)", "payment_required_as_declared (an endpoint answering 402 declares a paid model on its card; null when neither side of that applies)", "extension_echoed (null and not applicable when n3 was not an A2A message)", "metadata_echoed (v1.4, A2A only: the returned Message or Task metadata carries the section 3 keys under the canonical identifier with the card's values and /endpoint on measured_endpoints; null when n3 returned no A2A result or answered 402 or the card does not declare the extension)", "endpoint_bound (v1.4, A2A only: the URL n3 was sent to equals /served_by, or /endpoint when /served_by is absent; a /served_by naming another URL is false; null when the metadata names neither)"],
      verdict: "{ ok, outcome, n_pass, n_total }; both ok and outcome are carried because make_ring.py reads ok while JIDEC_PATH_SPEC_v1 names outcome",
      canonical: "UTF-8, keys sorted at every nesting level, separators , and : without spaces, non-ASCII unescaped (Python json.dumps sort_keys separators ensure_ascii=False; JavaScript must sort keys recursively before JSON.stringify: the seam of ledger entry 34)",
      submit: "POST <witness_intake> with {\"record_canonical\": \"<exact bytes>\"}",
      counted: "the monthly ring for the endpoint counts the walk under witnesses by distinct witness.name and under discrepancies when ok is false",
      reference_client: "workers/hs-ledger/nenrin/a2a-conduct-walk/a2a_conduct_walk.py"
    },
    how_this_gate_reads_it: "condition 3 (compensation_disclosure) reads the top-level compensation key and every capabilities.extensions[] entry carrying this URI or (0.4.3) its permanent identifier, and the verdict records which string was declared; one well-formed declaration passes, two that disagree fail, none fails. Nothing else in the params is judged by this gate.",
    what_it_does_not_do: ["measure quality", "verify that compensation is truthful", "make the agent trustworthy", "count as a pass by being present"],
    interop: {
      in_toto_statement_v1: "planned mapping, not yet emitted: subject = the ring file by sha256, predicateType = this URI",
      scitt: "planned mapping, not yet emitted: the ring file is the Statement payload, the JIDEC entry with its Bitcoin attestation plays the Receipt",
      canonical_form: "inherits the NENRIN v1 seam (canonical form defined by reference to a language runtime); RFC 8785 or a language-neutral statement expected in the next NENRIN version"
    },
    // 0.4.0 (2026-09-07). conduct-v1.1: 同じ URI、足す欄は全部 OPTIONAL。markdown の section 11 が規範、ここはその目次。
    v1_1: {
      since: "2026-09-07 (gate 0.4.0); section 11 of the markdown is normative, this block is its index",
      additive: "same URI; every added field is OPTIONAL; a v1 reader reads a v1.1 card and walk correctly; v1 as anchored (JIDEC entry 37) stays valid",
      record_fields: { mode: "full | hash-only | commitment (absent means full)", establishes: "required on a v1.1 record: non-empty string list of what it proves", does_not_establish: "required on a v1.1 record: non-empty string list of what it does not prove; the intake refuses its absence (disclaimer_missing)", vantage_limitation: "optional string", commitment: "64 hex, commitment mode only; commitment_recipe should state how it was formed", "witness.key_url": "optional https URL under the witness's own domain serving {public_key_ed25519_b64}; the host becomes signed_domain" },
      intake: { signing: "Ed25519 over the canonical bytes (signature_ed25519_b64 + public_key_ed25519_b64 beside record_canonical, as in v1)", refusals: ["disclaimer_missing", "bad_mode", "bad_commitment", "path_leaks_tool", "bad_key_url", "self_witness", "key_url_mismatch", "key_url_unreachable (503)"], lanes: "5 stored per address per UTC day (unsigned or address-signed), 50 per domain per day (domain-signed), 500 per day in total; stated at GET " + "https://ledger.horizonshield.dev/witness", counting: "first record per identity (domain:<host> or name:<witness.name>) x endpoint x UTC day is counted: true; later ones stored with counted: false; identical bytes stored once" },
      consent_file_fields: { notify: "https URL; the measurer POSTs a summary after each scheduled measurement, at most once per hour per endpoint, never from an on-demand check, never to an IP literal or a local name; notify_status in the sweep record", identity: "https URL or {kind, ref}; declared, never resolved by the measurer", witness_policy: "{reciprocal: boolean}; a declaration, the ring's walked_as_witness column is the fact" },
      measurer: { verdict_disclaimers: "every verdict and /self carry establishes and does_not_establish inside the hashed bytes", lookup: origin + "/register/lookup?endpoint=<url-encoded endpoint> (verified | pending | declined | unknown, last ring counts, 24 hour cache, no score)", commitment_anchoring: "each sweep files the instant coordinate salt commitment of the next window to the witness intake as a commitment record (purpose nenrin-instant-commitment-v1: <window_id>); /nenrin/window shows commitment_filed" },
      rings: "months from 2026-09, once two builders agree byte for byte: witnesses_signed, witnesses_unsigned, discrepancies_signed, discrepancies_unsigned, commitments_unrevealed, walked_as_witness, instants_derived, instants_legacy, instants_no_coordinate_block",
      reciprocal_walk: "defined (11.6: metadata keys caller_card and reciprocal); reference implementation pending",
      red_team: ["workers/hs-ledger/test/witness_v11.test.mjs", "workers/hs-ledger/nenrin/a2a-conduct-walk/walk_selftest.py", "workers/hs-ledger/nenrin/ring-v1/ring_redteam.py", "workers/hs-verify-gate/test/conduct_v11_gate.test.mjs"],
      does_not: "detect lies, make a witness trustworthy, prove a hash-only or commitment record refers to a real exchange, change coordinate derivation or the sweep's conditions"
    },
    versioning: "the URI ends in /v1; a breaking change uses a new URI; v1.1 (section 11) is an additive revision under the same URI; v1.2 (section 12, 2026-09-09) records that the w3id.org permanent identifier now resolves here and is recognised on read, that the identifier of v1 is unchanged, and that the next version MUST be " + CONDUCT_EXT_NEXT_VERSION_ID + "; v1.3 (section 13, 2026-09-11) records 402 as an answer and adds payment_required_as_declared; v1.4 (section 14, 2026-09-28) adds the /served_by metadata key, narrows /endpoint to the measured endpoint whose record applies, and adds metadata_echoed and endpoint_bound to the walk",
    license: "Apache-2.0 (LICENSE beside the markdown in the repository)",
    a2a_endpoint: origin + "/a2a (SendMessage or message/send; a text part carrying an MCP endpoint URL returns this gate's register reading for it)",
    spec_markdown: "GET " + u + " with Accept: text/markdown",
    spec_markdown_sha256: mdSha,
    source: CONDUCT_EXT_SOURCE,
    gate_version: CONFIG.version
  };
}
async function conductExtResponse(request, origin) {
  const accept = request.headers.get("Accept") || "";
  if (/text\/markdown/i.test(accept)) {
    return new Response(CONDUCT_EXT_MD, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600", ...CORS_HEADERS } });
  }
  const mdSha = await sha256hex(CONDUCT_EXT_MD);
  return json(conductExtensionSpec(origin, mdSha));
}


// ---- 扉自身の A2A の口 (0.3.3) ----
// 「扉に別の agent の行儀を訊く」を A2A そのもので出来るようにする。中身は GET /is-verified と同じ bytes(register の読み。測りはせん)。
// 公式 SDK の実測: 0.3 互換路は X-A2A-Extensions を送る。1.0 の綴りは A2A-Extensions。読むのは両方、echo は A2A-Extensions + 要求の綴り。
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
// 0.4.3: 綴りは 2 本とも受ける。echo は要求された綴りをそのまま返す(a2aEchoHeaders は activated をそのまま並べる)。
// 中身(metadata の鍵と Message.extensions)は常に正規の URI を名乗る。線は相手の言葉、データは 1 つの身元。
function a2aActivatedExtensions(request) { return a2aRequestedExtensionUris(request).filter((u) => CONDUCT_EXT_URIS.includes(u)); }
function a2aEchoHeaders(request, activated) {
  if (!activated.length) return {};
  const h = {}; h[A2A_EXT_HEADER] = activated.join(",");
  if (request.headers.get(A2A_EXT_HEADER_LEGACY)) h[A2A_EXT_HEADER_LEGACY] = activated.join(",");
  return h;
}
function a2aWire(method, request) {
  if (method === "SendMessage") return "1.0";
  if (method === "message/send") return "0.3";
  const v = ((request && request.headers.get(A2A_VERSION_HEADER)) || "").trim();
  return v.startsWith("1.") ? "1.0" : "0.3";
}
function a2aPartText(p) { return p && typeof p === "object" && typeof p.text === "string" && (p.kind === undefined || p.kind === "text") ? p.text : null; }
function a2aPart10(p) {
  if (!p || typeof p !== "object") return p;
  const o = {};
  if (p.kind === "text" || typeof p.text === "string") o.text = String(p.text === undefined ? "" : p.text);
  else if (p.kind === "data" || p.data !== undefined) o.data = p.data;
  else { for (const k of Object.keys(p)) if (k !== "kind") setOwn(o, k, p[k]); }
  if (p.metadata && typeof p.metadata === "object") o.metadata = p.metadata;
  return o;
}
function a2aMessage10(m) {
  const o = {};
  for (const k of Object.keys(m)) { if (k === "kind" || k === "role" || k === "parts") continue; setOwn(o, k, m[k]); }
  o.role = m.role === "user" ? "ROLE_USER" : m.role === "agent" ? "ROLE_AGENT" : "ROLE_UNSPECIFIED";
  o.parts = Array.isArray(m.parts) ? m.parts.map(a2aPart10) : [];
  return o;
}
function a2aSendMessageResult(result, wire) {
  if (wire !== "1.0" || !result || typeof result !== "object") return result;
  if (result.kind === "message") return { message: a2aMessage10(result) };
  return result;
}
// 0.4.16 (2026-09-28, conduct-v1.4 = 仕様 14 節)。外の証人が /a2a を歩いて見つけた: 仕様 3 節は /endpoint を
// 「この要求に応えた measured_endpoints の 1 本」と定義しとるのに、この扉は /a2a で応えながら /mcp と書いとった。
// /a2a は測定対象やないので、measured_endpoints のどの 1 本もそれを正しく名乗れん。二つの事実を二つの鍵に分ける:
//   /endpoint  = 記録が当たる測定対象 (measured_endpoints の 1 本、ここでは /mcp)。値は据え置き、定義を絞る。
//   /served_by = この要求が実際に届いた URL (要求そのものから取る。定数にせん: 定数は 1 か所で配られとる間しか正しくない)。
// 歩き手は自分が送った URL と /served_by を突き合わせる (endpoint_bound)。
function servedByOf(request) {
  const u = new URL(request.url);
  return u.origin + u.pathname;
}
function gateConductMetadata(origin, servedBy) {
  const m = {};
  m[CONDUCT_EXT_URI + "/endpoint"] = origin + "/mcp";
  m[CONDUCT_EXT_URI + "/conduct_record"] = origin + "/history?endpoint=" + encodeURIComponent(origin + "/mcp");
  m[CONDUCT_EXT_URI + "/witness_intake"] = "https://ledger.horizonshield.dev/witness";
  m[CONDUCT_EXT_URI + "/served_by"] = servedBy;
  return m;
}
function a2aAttachConduct(result, origin, servedBy) {
  result.metadata = Object.assign({}, result.metadata || {}, gateConductMetadata(origin, servedBy));
  const ex = Array.isArray(result.extensions) ? result.extensions.slice() : [];
  if (!ex.includes(CONDUCT_EXT_URI)) ex.push(CONDUCT_EXT_URI);
  result.extensions = ex;
  return result;
}
const A2A_GATE_USAGE = "Send an MCP endpoint URL (https://...) as a text part. This gate answers with its current register reading for that endpoint, the same bytes as GET /is-verified: verified is true only when the latest scheduled measurement passed every measured condition, and null in every other case (absent, watched, pending, held). It never says false, it does not measure on this path (a fresh measurement is POST /check), and it is not a recommendation.";
async function handleGateA2A(request, env, origin) {
  let b; try { b = await request.json(); } catch (_e) { b = null; }
  const rid = b && b.id !== undefined ? b.id : null;
  const activated = a2aActivatedExtensions(request);
  const echo = a2aEchoHeaders(request, activated);
  const send = (payload, status) => new Response(JSON.stringify(Object.assign({ jsonrpc: "2.0", id: rid }, payload)), { status: status || 200, headers: Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, CORS_HEADERS, echo) });
  if (!b || b.jsonrpc !== "2.0") return send({ error: { code: -32600, message: "invalid request: jsonrpc 2.0 envelope required" } });
  if (b.method !== "SendMessage" && b.method !== "message/send")
    return send({ error: { code: -32601, message: "method not found: " + String(b.method) + ". This agent implements SendMessage (1.0) and message/send (0.3). " + A2A_GATE_USAGE } });
  const wire = a2aWire(b.method, request);
  const parts = (b.params && b.params.message && Array.isArray(b.params.message.parts)) ? b.params.message.parts : [];
  // 0.4.14. data part が witness_request なら証人応答 (measure -> 署名 -> observation)。鍵未設定なら正直に断る。
  const wreq = extractWitnessRequest(parts);
  if (wreq) {
    const wk = await loadWitnessKeyFromEnv(env);
    let wres;
    if (!wk) {
      wres = { answered: false, declined: "witness_not_configured", why: "this gate serves as a conduct witness but no witness signing key is configured here yet (WITNESS_PRIVKEY_B64 / WITNESS_PUBKEY_B64 unset), so it cannot sign an observation. This is not a refusal of the request; retry once the key is set." };
    } else {
      const verifyCard = async (card, org) => { const r = await verifyCardSignatures(card, org); const sg = (r && r.signatures && r.signatures[0]) || {}; return { verified: !!(r && r.verified === true), kid: sg.kid || "", alg: sg.alg || "", jku: sg.jku || "", why: (r && r.verified === true) ? "" : (sg.reason || (r && r.reason) || "not verified") }; };
      const cardReadingProblem = (text) => { const p = exactProblem(text); return p ? notOneReading("the agent-card", p) : null; };
      const measure = (target) => measureWitnessSurfaces(target, { fetchImpl: fetch, canonicalizeCard: cardSignatureCanonical, verifyCard, cardReadingProblem });
      try {
        wres = await answerWitnessRequest(wreq, { signedDomain: new URL(CARD_CANONICAL_ORIGIN).host, keyUrl: CARD_CANONICAL_ORIGIN + "/keys/witness.json", priv: wk.priv, pubRaw: wk.pubRaw, measure });
      } catch (e) { return send({ error: { code: -32000, message: "witness_error: " + String(e && e.message || e) } }); }
    }
    let wr = witnessRpcResult(wres);
    if (activated.length) wr = a2aAttachConduct(wr, origin, servedByOf(request));
    return send({ result: a2aSendMessageResult(wr, wire) });
  }
  const text = parts.map(a2aPartText).filter((x) => typeof x === "string").join(" ").trim();
  const m = text.match(/https:\/\/[^\s"'<>]+/);
  let result;
  if (!m) {
    result = { kind: "message", role: "agent", messageId: crypto.randomUUID(), parts: [
      { kind: "text", text: A2A_GATE_USAGE },
      { kind: "data", data: { usage: "SendMessage with a text part containing an https MCP endpoint URL", is_verified: origin + "/is-verified?endpoint=<url>", check: origin + "/check (POST, measures now)", spec: origin + "/spec", extension: CONDUCT_EXT_URI } }
    ] };
  } else if (!env || !env.HS_VERIFY_KV) {
    return send({ error: { code: -32000, message: "storage_unavailable: the register is not bound here, so this gate cannot say. This is NOT 'not verified'." } });
  } else {
    const ep = m[0].replace(/[.,;:)\]]+$/, "");
    let reading;
    try { reading = await isVerified(env, ep); }
    catch (e) { return send({ error: { code: -32000, message: "lookup_failed: " + String(e && e.message || e) } }); }
    const line = reading.state === "verified"
      ? "verified: the latest scheduled measurement of " + ep + " passed every measured condition. Record sha256 " + reading.record_sha256 + ". Recompute: " + reading.recompute_url
      : "state " + reading.state + " for " + ep + ": verified is null (not false). " + reading.reason;
    result = { kind: "message", role: "agent", messageId: crypto.randomUUID(), parts: [{ kind: "text", text: line }, { kind: "data", data: reading }] };
  }
  if (activated.length) result = a2aAttachConduct(result, origin, servedByOf(request));  // 0.4.3: どっちの綴りで活性化されても中身は同じ(付ける物は常に正規の URI を名乗る)
  return send({ result: a2aSendMessageResult(result, wire) });
}

// ---- 使用量 ----
// 2026-08-23。「これでインフラになったのか」と問われて、答えられなかった。作った物の数は言えても、
// 使われた回数を一度も数えていなかったからだ。インフラかどうかを決めるのは作った側の主張ではなく
// 他人の使用であり、測っていない以上その言葉は使えない。それがこの扉の存在理由そのものなので、
// 自分にも同じ規則を当てる。数えていないなら「使われている」と書かない。数えるならこう数える。
//
// 数えるのは、公開URLのホスト名と回数だけ。IPも User-Agent も本文も保存しない。
// KV は読んで書き戻すので、同時アクセスは取りこぼす。だから出す数字は常に下限であり、そう明記する。
const USAGE_TTL_DAYS = 400;

// 自ゾーン判定は既存の isOwnZone(url文字列) を使う。ここで同名の関数をもう一つ作ったのが
// 2026-08-23 のデプロイを止めた原因だった。node --check はスクリプト扱いで重複宣言を通し、
// esbuild はモジュール扱いで弾く。検査が本番より緩ければ、検査は仕事をしていない。

function usageKey(day) {
  return "usage:" + (day || new Date().toISOString().slice(0, 10));
}

function bumpUsage(env, ctx, field, host) {
  if (!env || !env.HS_VERIFY_KV) return;
  const run = async () => {
    try {
      const k = usageKey();
      const cur = (await env.HS_VERIFY_KV.get(k, "json")) ||
        { external_checks: 0, own_checks: 0, testbed_hits: 0, spec_hits: 0, external_hosts: [] };
      cur[field] = (Number(cur[field]) || 0) + 1;
      if (host && cur.external_hosts.indexOf(host) < 0 && cur.external_hosts.length < 200) {
        cur.external_hosts.push(host);
      }
      await env.HS_VERIFY_KV.put(k, JSON.stringify(cur), { expirationTtl: 60 * 60 * 24 * USAGE_TTL_DAYS });
    } catch (_e) { /* 計数の失敗で測定本体を止めない */ }
  };
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run());
  else run();
}

// 0.4.20 (2026-09-29). 上の external_checks は「測った相手が自ゾーンの外か」で数えとった。誰が頼んだかは
// 見とらん。うちが外のサーバーを測れば(公開レジストリの私的な監査など)、それが「外の誰かが使った」に数えられる。
// MCP の tools/call は網の数しか無く、どの道具が何回呼ばれたかも無かった。数える軸を 1 本足す: 頼んだ側。
//
// 頼んだ側の種類は閉じた一覧で、保存するのは種類の名前だけ(User-Agent そのものも IP も書かん):
//   operator_declared  x-hs-requester: operator を名乗った要求。認証はせん。偽って名乗る者が出ても
//                      外の数が減る向きにしか動かん(外の利用を盛る向きには動かん)ので、それで足りる。
//   no_client_ip       cf-connecting-ip が無い(service binding、手元の試験)。外の人ではない。
//   ua_claude          User-Agent に Claude か Anthropic を含む。Claude のコネクタから来た可能性が高いが、
//                      Claude を使う誰なのか(うちの監視か、他人か)は分からん。
//   ua_openai          User-Agent に OpenAI か ChatGPT を含む。同上。
//   other              それ以外。うちの GitHub runner の週次の歩きもここに入る(walker は sha で固定、
//                      外の人も同じ walker を使うので UA では分けられん)。known_own_schedules に書いて引けるようにする。
// 測る相手の種類: own(自ゾーン)、external(外)、none(相手の URL が無い要求)。
const USAGE_REQ_SINCE = "2026-09-28";  // UTC の日。配った日(JST 9/29 早朝 = UTC 9/28)から数える
const REQ_CLASSES = ["operator_declared", "no_client_ip", "ua_claude", "ua_openai", "other"];
const REQ_NOT_OUTSIDE = ["operator_declared", "no_client_ip"];
const KNOWN_OWN_SCHEDULES = [
  { what: "conduct-witness-dogfood.yml (GitHub runner): walks this gate over MCP", when: "Mondays 04:23 UTC", lands_in: "mcp, class other" },
  { what: "mcp-conduct.yml (GitHub runner, mcp-conduct-action): POST /check on our own endpoints", when: "Mondays 03:30 UTC", lands_in: "check, class other, target own" },
  { what: "health monitor (a scheduled Claude task): get_conditions through the Claude connector", when: "daily around 23:00 and 11:00 UTC", lands_in: "mcp get_conditions, class ua_claude if the connector names itself" },
];
function requesterClass(request) {
  try {
    const h = request && request.headers;
    if (!h) return "no_client_ip";
    if (String(h.get("x-hs-requester") || "").trim().toLowerCase() === "operator") return "operator_declared";
    if (!h.get("cf-connecting-ip")) return "no_client_ip";
    const ua = String(h.get("user-agent") || "");
    if (/claude|anthropic/i.test(ua)) return "ua_claude";
    if (/openai|chatgpt/i.test(ua)) return "ua_openai";
    return "other";
  } catch (_e) { return "other"; }
}
function targetClass(u) {
  if (typeof u !== "string" || !/^https:\/\//i.test(u)) return "none";
  try { new URL(u); } catch (_e) { return "none"; }
  return isOwnZone(u) ? "own" : "external";
}
function reqUsageKey(day) { return "usage:req:" + (day || new Date().toISOString().slice(0, 10)); }
function bumpRequests(env, ctx, face, tool, cls, target) {
  if (!env || !env.HS_VERIFY_KV) return;
  const key = face + "|" + tool + "|" + cls + "|" + target;
  const run = async () => {
    try {
      const k = reqUsageKey();
      const cur = (await env.HS_VERIFY_KV.get(k, "json")) || { counts: {} };
      if (!cur.counts || typeof cur.counts !== "object") cur.counts = {};
      if (!(key in cur.counts) && Object.keys(cur.counts).length >= 400) return;  // 閉じた一覧なので届かんはずの上限
      cur.counts[key] = (Number(cur.counts[key]) || 0) + 1;
      await env.HS_VERIFY_KV.put(k, JSON.stringify(cur), { expirationTtl: 60 * 60 * 24 * USAGE_TTL_DAYS });
    } catch (_e) { /* 計数の失敗で測定本体を止めない */ }
  };
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run());
  else run();
}
const MEASURING_TOOLS = ["check_conformance", "preflight_agent"];
async function requesterReport(env, n) {
  const totals = {};
  const by_day = [];
  let outsideMeasureExternal = 0, outsideMeasureOwn = 0, outsideLookups = 0, operatorAll = 0;
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    if (d < USAGE_REQ_SINCE) { by_day.push({ day: d, state: "not_counted_yet" }); continue; }
    let row = null;
    // 2026-10-13 (#13). A day whose counter could not be read is unreadable, not none_recorded (as netReport does).
    try { row = await env.HS_VERIFY_KV.get(reqUsageKey(d), "json"); }
    catch (_e) { by_day.push({ day: d, state: "unreadable", outside_measurements_of_external_endpoints: null, counts: null }); continue; }
    const counts = (row && row.counts) || {};
    let dayOutsideExternal = 0;
    for (const [k, v] of Object.entries(counts)) {
      const c = Number(v) || 0;
      totals[k] = (totals[k] || 0) + c;
      const [face, tool, cls, target] = k.split("|");
      const outside = REQ_NOT_OUTSIDE.indexOf(cls) < 0;
      if (!outside) { operatorAll += c; continue; }
      const measuring = face === "check" || (face === "mcp" && MEASURING_TOOLS.indexOf(tool) >= 0);
      if (measuring && target === "external") { outsideMeasureExternal += c; dayOutsideExternal += c; }
      else if (measuring && target === "own") outsideMeasureOwn += c;
      else outsideLookups += c;
    }
    by_day.push({ day: d, state: row ? "counted" : "none_recorded", outside_measurements_of_external_endpoints: dayOutsideExternal, counts });
  }
  return {
    counting_since: USAGE_REQ_SINCE,
    headline: {
      outside_measurements_of_external_endpoints: outsideMeasureExternal,
      outside_measurements_of_our_endpoints: outsideMeasureOwn,
      outside_lookups_and_other_calls: outsideLookups,
      operator_or_internal_requests: operatorAll,
    },
    headline_means:
      "outside_measurements_of_external_endpoints counts POST /check and MCP check_conformance / preflight_agent calls " +
      "that were not declared as ours and did not come through an internal binding, aimed at an endpoint outside our zone. " +
      "It is the closest this gate can get to 'someone else measured someone else's server here'. It still includes our " +
      "own runs that did not declare themselves; known_own_schedules lists the ones we know about.",
    classes: REQ_CLASSES,
    class_rules: {
      operator_declared: "the request carried x-hs-requester: operator. Unauthenticated on purpose: a false claim can only move a request out of the outside counts, never into them",
      no_client_ip: "no cf-connecting-ip (a service binding or a local test); not an outside party",
      ua_claude: "the User-Agent mentions Claude or Anthropic; which Claude user it was is unknown, and that includes us",
      ua_openai: "the User-Agent mentions OpenAI or ChatGPT; which user it was is unknown",
      other: "anything else, including our own GitHub runner walks that cannot declare themselves",
    },
    key_format: "face|tool|class|target: face is check, a2a or mcp; tool is the MCP tool name (- for check and a2a); target is own, external or none",
    own_sweeps_not_counted: "Since 0.4.21 (2026-10-23) the gate's own scheduled sweeps (the cron runs and POST /sweep) are not counted here. When a sweep measures this gate's own /mcp it goes out through the relay and comes back looking like an outside caller; those calls carry " + OWN_SWEEP_HEADER + ", a short-lived HMAC made with the gate's own key, and the gate leaves them out of every counter on this page. A forged or replayed mark can only lower the counts.",
    known_own_schedules: KNOWN_OWN_SCHEDULES,
    totals,
    by_day,
    privacy: "Only the class name is stored. No IP address, no User-Agent string, no request body.",
    accuracy: "A lower bound, like the counters above: read and written back, so simultaneous requests can overwrite each other.",
  };
}

async function usageReport(env, days) {
  const n = Math.min(Math.max(Number(days) || 30, 1), 90);
  const today = new Date();
  const out = [];
  const totals = { external_checks: 0, own_checks: 0, testbed_hits: 0, spec_hits: 0 };
  const hosts = [];
  const unreadable = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    let row = null;
    // 2026-10-13 (#13). A day that could not be read was skipped like a day with no requests, and honest_status then
    // said nobody outside had used it. The day is now listed as unreadable and the status says it cannot tell.
    try { row = await env.HS_VERIFY_KV.get(usageKey(d), "json"); } catch (_e) { unreadable.push(d); out.push({ day: d, state: "unreadable", external_checks: null, own_checks: null, testbed_hits: null }); continue; }
    if (!row) continue;
    for (const f of Object.keys(totals)) totals[f] += Number(row[f]) || 0;
    for (const h of (row.external_hosts || [])) if (hosts.indexOf(h) < 0) hosts.push(h);
    out.push({ day: d, external_checks: row.external_checks || 0, own_checks: row.own_checks || 0, testbed_hits: row.testbed_hits || 0 });
  }
  return {
    window_days: n,
    counting_since: "2026-08-23",
    totals: totals,
    distinct_external_hosts_checked: hosts.length,
    external_hosts: hosts.slice(0, 100),
    by_day: out,
    distinct_requester_networks: await netReport(env, n),
    requesters: await requesterReport(env, n),
    what_this_is:
      "Counts of requests, published so that the question 'is this actually used by anyone' has an answer " +
      "made of numbers instead of an adjective. external_checks counts verdicts requested for endpoints " +
      "outside our own zone, which is the only figure here that means someone other than us found this " +
      "useful. own_checks counts us measuring ourselves and is separated for exactly that reason.",
    what_this_is_not:
      "Not people. Not sessions. Bots, crawlers and repeated calls from one operator are all in here and " +
      "are not distinguishable. No IP address, no user agent and no request body is stored, so they cannot " +
      "be separated later either.",
    accuracy:
      "A lower bound. Counters are read and written back, so simultaneous requests overwrite each other and " +
      "the loss is silently absorbed. A number here is never higher than the truth, and we would rather " +
      "under-report our own usage than publish a figure we cannot defend.",
    ...(unreadable.length ? { unreadable_days: unreadable, totals_note: "totals leave out the unreadable_days, whose counters could not be read (storage error); they are a lower bound of a lower bound and NOT a statement that those days had no requests" } : {}),
    honest_status:
      totals.external_checks > 0
        ? "Someone outside this operator has used it. That is a fact about usage, not about usefulness."
        : unreadable.length
          ? "No outside use was found in the days that could be read, but " + unreadable.length + " day(s) could not be read (storage error), so this response cannot say whether anyone outside this operator has used it."
          : "Nobody outside this operator has used it yet. Calling it infrastructure today would be a claim with no measurement behind it, so we do not."
  };
}

// 2026-09-15. 「何名が測りに来とるか」と問われて、答えられんかった。上の計数は回数と相手の host しか
// 持たん。1 人が 100 回叩いても 100 人が 1 回ずつでも同じ数字になる。人数は測れん。測れるんは
// 「いくつの網から来たか」までや。それをこう数える。
//
// 数えるのは、要求元の網の接頭(IPv4 は /24、IPv6 は /48)を、その日限りの乱数 salt と一緒に
// sha256 した先頭 32 hex。IP そのものは書かん。salt は KV に 48 時間だけ置き、消えたら誰にも
// (この扉自身にも)hash から接頭は戻せん。残るんは日ごとの「異なりの数」だけ。
// 数える口は 3 つ: POST /check、POST /a2a、MCP tools/call の check_conformance。/spec や
// /is-verified のような読むだけの口は数えん(読みに来た回数は spec_hits が既にある)。
// 人やない。1 人が 2 つの網から来たら 2、事務所 1 つが NAT の裏で 10 人おっても 1。
// 自分の測定(CI の runner、手元の点検)も混じる。混じった日は自分が知っとるから引ける。
// 判定規則・status・条件・記録のバイトは 1 つも動かさん。動くのは /usage の中身だけ。
const NET_COUNTING_SINCE = "2026-09-15";
const NET_TTL_SECONDS = 60 * 60 * 48;
const NET_FACES = ["check", "a2a", "mcp"];

function netPrefix(ip) {
  if (typeof ip !== "string" || !ip) return null;
  const s = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return "v4:" + s.split(".").slice(0, 3).join(".");
  if (s.indexOf(":") >= 0) {
    // IPv6。"::" を展開して先頭 3 群(/48)だけ残す。IPv4 混在表記は数えん(null)。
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
function netSaltKey(day) { return "usage:netsalt:" + day; }
function netMarkPrefix(day, face) { return "usage:net:" + day + ":" + face + ":"; }
function netCountKey(day) { return "usage:netcount:" + day; }

async function netSalt(env, day) {
  const k = netSaltKey(day);
  let salt = await env.HS_VERIFY_KV.get(k);
  if (typeof salt === "string" && /^[0-9a-f]{32}$/.test(salt)) return salt;
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  salt = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  await env.HS_VERIFY_KV.put(k, salt, { expirationTtl: NET_TTL_SECONDS });
  // 日の最初の 2 要求が同時に来て salt が 2 つできたら、その網はその日 2 回数えられる。上振れは 1、境界だけ。
  return salt;
}

function noteRequesterNetwork(env, ctx, request, face) {
  if (!env || !env.HS_VERIFY_KV || !request || !request.headers) return;
  if (NET_FACES.indexOf(face) < 0) return;
  let prefix = null;
  try { prefix = netPrefix(request.headers.get("cf-connecting-ip")); } catch (_e) { prefix = null; }
  if (!prefix) return;  // ヘッダが無い(手元の試験、直叩き)なら数えん。偽って数えるより落とす。
  const run = async () => {
    try {
      const day = netDay();
      const salt = await netSalt(env, day);
      const h = (await sha256hex(salt + "|" + prefix)).slice(0, 32);
      for (const f of ["all", face]) {
        const k = netMarkPrefix(day, f) + h;
        if (await env.HS_VERIFY_KV.get(k)) continue;
        await env.HS_VERIFY_KV.put(k, "1", { expirationTtl: NET_TTL_SECONDS });
      }
    } catch (_e) { /* 計数の失敗で測定本体を止めない */ }
  };
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run());
  else run();
}

async function netCountLive(env, day) {
  const countPrefix = async (p) => {
    let n = 0, cursor;
    for (let guard = 0; guard < 50; guard++) {
      const r = await env.HS_VERIFY_KV.list({ prefix: p, cursor, limit: 1000 });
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

// 日が終わったら数を固定する。印(hash)は 48 時間で消えるので、消える前に数だけ残す。
// 掃引(18:00Z)が前日を固定し、/usage を読んだ時に固定されとらん前日があればそこでも固定する。
async function netFreeze(env, day) {
  if (!env || !env.HS_VERIFY_KV) return null;
  const k = netCountKey(day);
  const cur = await env.HS_VERIFY_KV.get(k, "json");
  if (cur) return cur;
  const live = await netCountLive(env, day);
  const row = { day, networks: live.networks, by_face: live.by_face, frozen_at: new Date().toISOString() };
  await env.HS_VERIFY_KV.put(k, JSON.stringify(row), { expirationTtl: 60 * 60 * 24 * USAGE_TTL_DAYS });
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
        let frozen = await env.HS_VERIFY_KV.get(netCountKey(d), "json");
        if (!frozen && i <= 1) frozen = await netFreeze(env, d);  // 前日の印はまだ消えとらん。ここで固定できる。
        row = frozen ? { day: d, networks: frozen.networks, by_face: frozen.by_face, state: "frozen" }
                     : { day: d, networks: null, by_face: null, state: "not_frozen" };
      }
    } catch (_e) { row = { day: d, networks: null, by_face: null, state: "unreadable" }; }
    if (typeof row.networks === "number") { days_counted++; if (row.networks > max) max = row.networks; }
    by_day.push(row);
  }
  return {
    counting_since: NET_COUNTING_SINCE,
    faces: { check: "POST /check", a2a: "POST /a2a", mcp: "MCP tools/call check_conformance" },
    days_counted: days_counted,
    max_networks_in_a_day: max,
    by_day: by_day,
    what_this_is:
      "How many distinct client networks (IPv4 /24, IPv6 /48) sent a request to the faces above, per UTC day. " +
      "It answers a narrower question than 'how many people': one operator calling a thousand times is one " +
      "network, and stays one.",
    what_this_is_not:
      "Not people. Not operators. One person on two networks counts twice; an office behind one NAT counts " +
      "once; a cloud runner that changes address every job counts every job. Our own measurements (CI runners, " +
      "our own checks) are in here on the days we ran them, and we know which days those are.",
    privacy:
      "No IP address is stored. Each network prefix is hashed together with a random salt that exists only " +
      "for that day and is deleted from storage within 48 hours, so the prefix cannot be recovered from the " +
      "hash afterwards, by us or by anyone else. What survives is the count.",
    accuracy:
      "May over-count by one network at the UTC day boundary when two first requests race for the day's salt. " +
      "Days before counting_since are null, not zero. A day whose count was never frozen before its hashes " +
      "expired is null, not zero. Today is a running figure. Requests that reach the worker without the " +
      "cf-connecting-ip header are not counted."
  };
}

const RECOMPUTE_NOTE =
  "Remove the record_sha256 and recompute_note fields, then serialize what is left as UTF-8 JSON " +
  "with no insignificant whitespace, with the keys left in the order printed here, and with " +
  "non-ASCII characters left as themselves rather than escaped to \\u sequences. The SHA-256 of " +
  "those bytes must equal record_sha256. In JavaScript that is JSON.stringify(record). In Python " +
  "it is json.dumps(record, separators=(',',':'), ensure_ascii=False). Measured 2026-08-23: of the " +
  "four ways a reader naturally reaches for this, only that one reproduces the value, so both are " +
  "named here rather than left implied by a JavaScript idiom. Verified in those two languages only " +
  "(2026-09-05): in any other, the two things to get right are key order exactly as printed and numbers " +
  "exactly as printed; if your encoder reorders keys or rewrites numbers it will not reproduce this value, " +
  "so use an order-preserving parse followed by a compact serialize. The response you are reading is " +
  "indented for humans and is not the hashed bytes. Since 0.4.1 (2026-09-09) the hashed bytes of every " +
  "scheduled verdict are served, byte for byte, at /record/<record_sha256>: SHA-256 of that body equals " +
  "the path with no serialization step in between. On-demand /check verdicts and verdicts from before that " +
  "date are not stored; their sha names bytes that only the caller who received them holds. " +
  "Since 0.4.2 the record carries number_safety, generated from the record itself and inside these bytes: " +
  "parse_safe true means no number here was destroyed by JSON.parse before any canonicalization ran, and " +
  "safe_integers_only true means additionally that a compact re-serialization in key order reproduces these " +
  "bytes in any language. Whatever is false, the fields that make it false are named, and fetching " +
  "/record/<record_sha256> and hashing the body is the way to check without re-serializing anything.";

function json(obj, status, extraHeaders) {
  // キャッシュ指示を明示する。書かなければ中間キャッシュの裁量になり、
  // 「測っていない」と「もう緑ではない」が、どちらも古いまま配られる。
  //   400番台以上  no-store   /e/ の404は「測ってもらえば動き出す」と書いてある。
  //                           その約束を守るには、404を誰にも保持させてはいけない。
  //   それ以外     max-age=60 生きた計器なので、60秒より長く固定させない。
  // 0.4.0. 第 3 引数で header を足せる(/register/lookup の 24 時間 cache だけが使う。2xx の時だけ効く)。
  const st = status || 200;
  const cache = st >= 400 ? "no-store" : "public, max-age=60, must-revalidate";
  const extra = (st < 400 && extraHeaders && typeof extraHeaders === "object") ? extraHeaders : {};
  return new Response(JSON.stringify(obj, null, 2), {
    status: st,
    headers: { ...JSON_HEADERS, "Cache-Control": cache, ...CORS_HEADERS, ...extra }
  });
}

// 2026-08-20 mould-ledger. 鋳型記録の使い方。
// この台帳が測るのは「直したか」ではなく「母型を探したか」。
const MOULD_USAGE = {
  route: "GET /mould, GET /mould/{id}, POST /mould",
  purpose:
    "A fix repairs one casting. The mould that cast it sits untouched unless somebody goes looking. " +
    "This ledger records four things about a fix and freezes them: the class of assumption behind it, " +
    "where the author searched for that same assumption, what they found, and at what volume each " +
    "casting failed.",
  fields: {
    class: "the assumption, written so it can be searched for. Not a description of the symptom.",
    instance: "where it was first noticed. { where, symptom, volume }",
    searched: "the space the author says they searched. Naming it is the point.",
    reproduce:
      "optional. Commands that re-run that search, with the ref they were run against. This gate " +
      "does not run them. It records them so a reader can run them and compare their own hit list " +
      "with the locations above. A record without them is published, and says so.",
    found: "per location: already_correct, fixed, or absent. With a commit where there is one.",
    volume: "loud = it threw or returned an error. quiet = it degraded without complaining.",
  },
  volume_note:
    "The same mould does not cast identical failures. It casts the same flaw at different volumes. " +
    "The instance you notice is the loudest one, not the worst one. A quiet casting survives precisely " +
    "because it never complains, so a bug driven search always finds the wrong member of the family first.",
  empty_search_is_published:
    "A record whose searched list is empty is accepted and published as such. An instance fixed with no " +
    "class search is exactly what this ledger exists to make visible. It is not hidden and not rejected.",
  this_ledger_verifies_nothing:
    "Every record is the author's own account. This gate does not reproduce it. What is frozen here is " +
    "the claim and its date, not its truth. Each record carries a record_sha256 anyone can recompute.",
  // 2026-08-20 mould-open-write. 台帳は運営のものではない。誰でも自分の記録を刻める道を一本通す。
  writing:
    "Reading requires nothing, and writing requires no key either. Open the 'Record a mould' issue in " +
    "github.com/ogasurfproject-jpg/horizon-shield, then POST {\"issue\": <number>} to /mould/from-issue. " +
    "This gate fetches that issue from GitHub itself and records what GitHub shows. The caller carries no " +
    "credential and supplies no content, so there is nothing to forge and no shared token that can leak. " +
    "GitHub does the identity part. This gate does not, and does not claim to.",
  how_to_record:
    "https://github.com/ogasurfproject-jpg/horizon-shield/issues/new?template=mould-record.yml",
  what_a_record_is_not:
    "Not a certificate, not a score, not a ranking. Nobody is rated here. A record with an empty search " +
    "list sits in the same list as a thorough one: marked, unhidden, and not placed below it.",
};

// 2026-08-20 mould-no-key. gate が GitHub を自分で読む。呼び出し側は何も主張できない。
// 見出し文字列は .github/ISSUE_TEMPLATE/mould-record.yml と一字一句そろえる。
const MOULD_REPO = "ogasurfproject-jpg/horizon-shield";
const MOULD_LABEL = "mould-record";
const MOULD_ISSUE_FIELDS = {
  "The assumption": "class",
  "Why it is worth recording": "class_note",
  "Where you first noticed it": "instance_where",
  "What it did there": "instance_symptom",
  "How loudly did it fail there?": "instance_volume",
  "Where you searched for the same assumption": "searched",
  "What you found at each place": "found",
  "How someone else could re-run it": "reproduce",
  "What prompted the search": "prompted_by",
};

function mouldParseIssueBody(body) {
  const out = {};
  let key = null, buf = [];
  for (const line of String(body || "").replace(/\r\n/g, "\n").split("\n")) {
    const m = /^###\s+(.+?)\s*$/.exec(line);
    if (m) {
      if (key) out[key] = buf.join("\n").trim();
      key = MOULD_ISSUE_FIELDS[m[1].trim()] || null;
      buf = [];
      continue;
    }
    if (key) buf.push(line);
  }
  if (key) out[key] = buf.join("\n").trim();
  // 任意項目が未入力のとき GitHub は _No response_ と描く。空として扱う。
  for (const k of Object.keys(out)) {
    const v = out[k].trim().toLowerCase();
    if (v === "_no response_" || v === "none") out[k] = "";
  }
  return out;
}

function mouldVolume(s) {
  const t = String(s || "").trim().toLowerCase();
  if (t.startsWith("loud")) return "loud";
  if (t.startsWith("quiet")) return "quiet";
  return null;
}

function mouldLines(block) {
  return String(block || "").split("\n").map((l) => l.trim().replace(/^-\s*/, "").trim()).filter(Boolean);
}

// 2026-08-20 search-reproducible.
// 1行 = command | ref | scope。ref は commit sha / tag / 日付など、著者が指した時点。
function mouldReproduce(block) {
  return mouldLines(block).map((line) => {
    // 2026-08-20: 左から素直に3分割すると、コマンド中の | で壊れる。
    // 実測で rg -n "|| 0" src/ を含む行が別物になった。走らせるまで気づかない形。
    // ref と scope はパイプを含まない。コマンドは含む。だから左から2つだけ切る。
    const p = line.split("|");
    if (p.length < 3) return { command: line.trim(), ref: null, scope: null };
    const ref = p.shift().trim();
    const scope = p.shift().trim();
    const command = p.join("|").trim();
    if (!command) return { command: line.trim(), ref: null, scope: null };
    return { command: command, ref: ref || null, scope: scope || null };
  }).filter((x) => x.command);
}

function mouldIssueToBody(issue) {
  const f = mouldParseIssueBody(issue && issue.body);
  return {
    id: "mould-gh-" + issue.number,
    class: f.class || "",
    class_note: f.class_note || null,
    instance: {
      where: f.instance_where || null,
      symptom: f.instance_symptom || null,
      volume: mouldVolume(f.instance_volume),
    },
    searched: mouldLines(f.searched),
    found: mouldLines(f.found).map((line) => {
      // 2026-08-20: reproduce を直したとき、隣のこれを置いていた。同じ鋳型。
      // note は最後の欄なので、note にパイプが入ると p[3] しか拾わず、そこから先が黙って消える。
      // where / state / volume はパイプを含まない。note は含みうる。だから残り全部を note にする。
      const p = line.split("|").map((x) => x.trim());
      const note = p.slice(3).join(" | ").trim();
      return { where: p[0] || "", state: p[1] || "", volume: mouldVolume(p[2]), note: note || null };
    }).filter((x) => x.where),
    reproduce: mouldReproduce(f.reproduce),
    prompted_by: f.prompted_by || null,
    submitted_via: "github",
    submitted_by: (issue.user && issue.user.login) || null,
    source_url: issue.html_url || null,
  };
}

// 2026-10-13 (concurrency audit G2). One key per record, listed by prefix. The list GET /mould serves used to be the
// single blob mould:index that every writer (the GitHub workflow's POST /mould/from-issue, the operator's POST /mould)
// read whole, unshifted its line onto and put back whole. Two writers that overlapped (or one that read a copy up to
// 60 s stale) put back a list without the other's line: the record itself stayed at mould:<id> but dropped off the
// list. Now the record key mould:<id> is the only thing a writer writes, with the list line in its metadata (when it
// fits; a record whose line is too large for metadata is read with one get). mouldIndex() lists mould:* and overlays
// the old blob read only: a blob line stands for its id, a per-key line fills in the ids the blob does not have, and
// the result keeps the blob's shape and order (newest first, capped at 500). Migration: the blob is never rewritten
// or deleted here. Rollback: code before this change lists from the blob only, so records written after this
// deploy are served at /mould/<id> but not in the list until the blob is updated by hand (never needed if this stays).
const MOULD_KEY_PREFIX = "mould:";
const MOULD_INDEX_KEY = "mould:index";   // the old blob, read only
const MOULD_INDEX_MAX = 500;
const MOULD_LINE_METADATA_MAX = 1000;    // KV metadata is capped at 1024 bytes serialized
function mouldIndexLine(rec) {
  if (!rec || typeof rec !== "object" || typeof rec.id !== "string") return null;
  return { id: rec.id, recorded_at: rec.recorded_at, class: rec.class,
    searched: Array.isArray(rec.searched) ? rec.searched.length : 0, found: Array.isArray(rec.found) ? rec.found.length : 0,
    repro: Array.isArray(rec.reproduce) ? rec.reproduce.length : 0,
    by: rec.submission ? (rec.submission.by || null) : null, via: rec.submission ? (rec.submission.via || "operator") : "operator",
    record_sha256: rec.record_sha256 };
}
// The old blob's lines, in the blob's order. Throws when storage throws.
async function mouldIndexBlob(env) {
  const idx = await env.HS_VERIFY_KV.get(MOULD_INDEX_KEY, "json");
  return Array.isArray(idx) ? idx.filter((l) => l && typeof l.id === "string") : [];
}
// Every record id in storage, with its line from metadata when it rides there (null when it must be fetched).
// Throws when storage throws.
async function mouldRecordKeys(env) {
  const out = [];
  let cursor;
  for (let guard = 0; guard < 50; guard++) {
    const r = await env.HS_VERIFY_KV.list({ prefix: MOULD_KEY_PREFIX, cursor, limit: 1000 });
    for (const k of (r && Array.isArray(r.keys)) ? r.keys : []) {
      if (k.name === MOULD_INDEX_KEY) continue;
      const id = k.name.slice(MOULD_KEY_PREFIX.length);
      if (!id) continue;
      const md = k.metadata;
      out.push({ id, line: (md && typeof md.id === "string" && md.id === id && typeof md.record_sha256 === "string") ? md : null });
    }
    if (!r || r.list_complete || !r.cursor) break;
    cursor = r.cursor;
  }
  return out;
}
// The list GET /mould serves: the old blob overlaid by the per-key records, newest first, at most MOULD_INDEX_MAX.
// Throws when storage throws (the caller answers 503; a failed read is not an empty ledger).
async function mouldIndex(env) {
  const blob = await mouldIndexBlob(env);
  const keys = await mouldRecordKeys(env);
  const byId = new Map();
  blob.forEach((l, i) => { if (!byId.has(l.id)) byId.set(l.id, { line: l, blob_pos: i }); });
  for (const k of keys) {
    if (byId.has(k.id)) continue;
    let line = k.line;
    if (!line) line = mouldIndexLine(await env.HS_VERIFY_KV.get(MOULD_KEY_PREFIX + k.id, "json"));
    if (line) byId.set(k.id, { line, blob_pos: null });
  }
  const all = [...byId.values()];
  // newest first, the order the blob kept (it was built by unshift at write time); ties fall back to the blob's own
  // position, then the id, so the order is stable between two reads.
  all.sort((a, b) => {
    const x = String(a.line.recorded_at || ""), y = String(b.line.recorded_at || "");
    if (x !== y) return x < y ? 1 : -1;
    if (a.blob_pos !== null && b.blob_pos !== null) return a.blob_pos - b.blob_pos;
    if (a.blob_pos !== null) return -1;
    if (b.blob_pos !== null) return 1;
    return a.line.id < b.line.id ? -1 : a.line.id > b.line.id ? 1 : 0;
  });
  return all.slice(0, MOULD_INDEX_MAX).map((x) => x.line);
}
const MOULD_READ_FAILED = { error: "mould_read_failed", read_failed: true, means: "The mould ledger could not be read (storage error). This is a read failure, NOT a statement that nothing is recorded, and nothing was written. Try again." };

// 記録の作成そのもの。運営経路と Issue 経路の両方がここを通る。
// 二つの入口が別々に記録を組み立てると、いつか片方だけ仕様が変わる。それも鋳型。
async function mouldWrite(env, b) {
  const t = (v, n) => (v == null ? "" : String(v)).slice(0, n);
  const cls = t(b.class, 400);
  if (!cls) return { status: 400, body: { error: "class is required", usage: MOULD_USAGE } };
  let newId = t(b.id, 60);
  if (!newId) {
    // The operator's auto id counts the records (blob and per-key, as the list does), not the blob alone.
    let count;
    try { count = (await mouldIndex(env)).length; } catch (_e) { return { status: 503, body: MOULD_READ_FAILED }; }
    newId = "mould-" + String(count + 1).padStart(4, "0");
  }
  // 2026-10-13 (G2). The append only check reads the record key itself, never the list, and a failed read is a
  // failure (503), not "absent": a stale or failed read here used to let a record be rewritten.
  let existing;
  try { existing = await env.HS_VERIFY_KV.get(MOULD_KEY_PREFIX + newId); } catch (_e) { return { status: 503, body: { ...MOULD_READ_FAILED, id: newId } }; }
  if (existing) {
    return { status: 409, body: { error: "already_recorded", id: newId, means: "This ledger is append only. A record is never rewritten." } };
  }
  const searched = (Array.isArray(b.searched) ? b.searched : []).map((x) => t(x, 300)).filter(Boolean).slice(0, 40);
  const found = (Array.isArray(b.found) ? b.found : []).slice(0, 40).map((f) => ({
    where: t(f && f.where, 200),
    state: ["already_correct", "fixed", "absent", "live"].includes(t(f && f.state, 20)) ? t(f.state, 20) : "unstated",
    volume: ["loud", "quiet"].includes(t(f && f.volume, 10)) ? t(f.volume, 10) : null,
    commit: t(f && f.commit, 40) || null,
    note: t(f && f.note, 300) || null,
  })).filter((f) => f.where);
  const reproduce = (Array.isArray(b.reproduce) ? b.reproduce : []).slice(0, 20).map((r) => ({
    command: t(r && r.command, 400),
    ref: t(r && r.ref, 120) || null,
    scope: t(r && r.scope, 200) || null,
  })).filter((r) => r.command);
  const subVia = t(b.submitted_via, 40) || "operator";
  const subBy = t(b.submitted_by, 100) || null;
  const subSrc = t(b.source_url, 300) || null;
  const rec = {
    ledger: "HORIZON SHIELD mould records",
    id: newId,
    recorded_at: new Date().toISOString(),
    gate_commit: gateCommit(),
    class: cls,
    class_note: t(b.class_note, 600) || null,
    instance: {
      where: t(b.instance && b.instance.where, 200) || null,
      symptom: t(b.instance && b.instance.symptom, 400) || null,
      volume: ["loud", "quiet"].includes(t(b.instance && b.instance.volume, 10)) ? t(b.instance.volume, 10) : null,
    },
    searched: searched,
    searched_note: searched.length
      ? "The space the author says they searched. This ledger does not verify that the search happened."
      : "The author recorded no search. The instance was fixed and the class was not looked for. This is published, not hidden.",
    // 2026-08-20 search-reproducible. 検証はしない。他人が走らせられるようにするだけ。
    reproduce: reproduce,
    reproduce_note: reproduce.length
      ? "The author says these commands re-run the search. This gate did not run them and does not " +
        "vouch for them. What changed is that you can run them yourself against the ref given, and " +
        "compare your own hit list with the locations recorded above. If they disagree, the record " +
        "is wrong and that is now something a stranger can establish without asking anyone."
      : "No way to re-run the search was given, so the searched field above is an assertion and " +
        "nothing more. That is published rather than hidden, on the same rule as an empty search.",
    found: found,
    volume_note: MOULD_USAGE.volume_note,
    prompted_by: t(b.prompted_by, 300) || null,
    submission: {
      via: subVia,
      by: subBy,
      source: subSrc,
      what_this_establishes: subVia === "github"
        ? "This gate fetched the issue from GitHub itself and recorded what GitHub showed. Nobody handed " +
          "it these words. That establishes who wrote this record. It establishes nothing about whether " +
          "the search it describes actually happened."
        : "This record was posted with the operator token. It establishes that the operator wrote it, " +
          "and nothing else.",
    },
    self_asserted:
      "Everything above is the author's own account. This gate did not reproduce it. What is frozen " +
      "here is the claim and its date, not its truth.",
  };
  rec.record_sha256 = await sha256hex(JSON.stringify(rec));
  rec.recompute_note = RECOMPUTE_NOTE;
  // 2026-10-13 (G2). The record key is the only write. Its list line rides in the metadata when it fits; the old blob
  // mould:index is not touched (mouldIndex overlays it read only).
  let md = mouldIndexLine(rec);
  if (new TextEncoder().encode(JSON.stringify(md)).length > MOULD_LINE_METADATA_MAX) md = { id: newId, big: true };
  try { await env.HS_VERIFY_KV.put(MOULD_KEY_PREFIX + newId, JSON.stringify(rec), { metadata: md }); }
  catch (_e) { return { status: 503, body: { error: "mould_write_failed", id: newId, means: "The record could not be written (storage error). Nothing was recorded. Try again." } }; }
  return { status: 201, body: rec };
}

async function sha256hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 定数時間比較: 両者を SHA-256(64桁hex) 化して XOR 集約。長さ差でも分岐しない。
async function ctEqual(a, b) {
  const ha = await sha256hex(String(a == null ? "" : a));
  const hb = await sha256hex(String(b == null ? "" : b));
  let out = 0;
  for (let i = 0; i < ha.length; i++) out |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return out === 0;
}

function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))
  ]);
}

// ---- 測定経路 (2026-08-15) ----
// 実測: HTTPで呼ばれたこのWorkerから自ゾーンへの subrequest は 522 になる。
// cron起動なら通る。外部ゾーンへは通る。最初に外から見つけたのは Federico。
// 対象が自ゾーンのときだけ、別ゾーンの hs-verify-relay を経由して公開エッジで測る。
// service binding は使わない。公開経路を測らない私道になるからだ。
//
// ---- 訂正 (2026-08-19 patch52。上の行は消さない。訂正は積む) ----
// 上の「cron起動なら通る」は、半分が実測で、半分が外れていた。
// 2026-08-18T18:00:27Z の巡回の記録では、同じ cron が7本を測り、
// mcp / hearing / web / jidec / p001 はすべて reachable:true を返している。
// cron から自ゾーンの「別ワーカー」へは通る。そこは正しかった。
// 同じ巡回で gate だけが http 522 を返した（/history 18:00:38Z）。
// 塞がっていたのはゾーンではなく、同じワーカーが自分自身を叩く経路だった。
// 条件式がゾーンで書かれていたため、cron のときだけ自己測定が直接経路に落ち、
// 毎日 03:00 JST に自分を held にして、それを「相手に届かない」として公開していた。
// 登記簿の中で唯一、自分についてだけ、測定器の故障を対象の欠陥として記録していた。
const PROBE_UA = "HORIZON-SHIELD-verify-gate/0.2 (+https://gate.horizonshield.dev/spec; conformance probe; read-only)";
const OWN_ZONE = "horizonshield.dev";
const GATE_HOST = "gate.horizonshield.dev"; // patch52: 自己参照かどうかの判定に使う
let GATE_ENV = null;       // 入口で env を差す。値は毎回同一なので競合しない
// 0.4.22. 文脈 ("http" | "cron") は module の変わる値 (旧 GATE_CONTEXT) をやめ、測る呼びごとに渡す (下の pc)。
// 旧形では、1 つの process が HTTP と cron を同時に受けると、掃引の途中で HTTP の入口が GATE_CONTEXT を "http" に書き換え、
// 掃引の記録の probed_via が "(http context)" になり得た。Workers の isolate でも、Azure Functions の 1 process でも起こる。
// patch52: 中継の要否は文脈だけでなく「相手が自分か」で決まる。
// pc = { via: "http" | "cron", budget: null | { used } }。budget は掃引の間だけ持つ (旧 sweepBudget)。
const HTTP_PROBE = Object.freeze({ via: "http", budget: null });

// 0.4.23. 公開の origin とどこで測ったか。既定は Cloudflare の扉そのもの。
// 写し (Azure Functions など) は env の GATE_PUBLIC_ORIGIN と GATE_PLATFORM で自分の値を名乗る。
// 値は判定のバイト (measured_from) に入るので、形の合わない値は黙って使わず既定に落とす (既定に落ちた事は試験で縛る)。
const DEFAULT_PUBLIC_ORIGIN = "https://" + GATE_HOST;
const DEFAULT_PLATFORM = "cloudflare";
function gateOrigin() {
  const v = GATE_ENV && GATE_ENV.GATE_PUBLIC_ORIGIN;
  if (typeof v !== "string" || !v) return DEFAULT_PUBLIC_ORIGIN;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return DEFAULT_PUBLIC_ORIGIN;
    return u.origin;
  } catch (_e) { return DEFAULT_PUBLIC_ORIGIN; }
}
function gatePlatform() {
  const v = GATE_ENV && GATE_ENV.GATE_PLATFORM;
  return (typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v)) ? v : DEFAULT_PLATFORM;
}
// 窓の塩の commitment の witness.vantage。0.4.0 からの "cloudflare-worker" は既定のまま変えない。
function gateVantageLabel() {
  const p = gatePlatform();
  return p === "cloudflare" ? "cloudflare-worker" : (p === "azure" ? "azure-functions" : p);
}
function measuredFrom() {
  return { platform: gatePlatform(), origin: gateOrigin() };
}
// 0.4.23. 自前の行 (DEFAULT_WATCHLIST と watch:endpoints) を測るか。写しは OWN_ROWS=off で外す。
// 無いか "on" の時だけ測る。打ち間違いを含め、それ以外の値は外す側に倒す (写しが自前の行を測るより安全)。
function ownRowsOn(env) {
  const v = env && env.OWN_ROWS;
  return v === undefined || v === null || v === "" || String(v).toLowerCase() === "on";
}

// 0.4.23. 出す path を絞る。写し (GATE_PATHS=replica) は、行ごとの記録と履歴、運営の掃引と登録、行を 1 本読む口だけを出す。
// 無いか "all" の時だけ全部を出す (Cloudflare の扉の既定)。打ち間違いを含め、それ以外の値は絞る側に倒す。
// /nenrin/window は、写しが台帳に出す塩の commitment の base がここを指し、窓が閉じた後の塩もここで配るので出す。
// POST /watch は、扉では誰でも無料の行を足せる口だが、写しでは運営の鍵 (x-sweep-token が SWEEP_TOKEN) が要る。
const REPLICA_ROUTES = [
  { method: "GET", path: "/health" },
  { method: "GET", prefix: "/record/" },
  { method: "GET", path: "/history" },
  { method: "GET", path: "/nenrin/window" },
  { method: "GET", re: /^\/nenrin\/window\/w\d+$/ },
  { method: "GET", path: "/register/lookup" },
  // 0.4.23. 写しの /register は Marketplace の客の行 (source marketplace) だけを返す。扉はこれを読み、記録を確かめてから載せる。
  { method: "GET", path: "/register" },
  { method: "GET", path: "/is-verified" },
  { method: "GET", path: "/watch" },
  { method: "POST", path: "/watch", operator: true },
  { method: "DELETE", path: "/watch" },
  { method: "POST", path: "/register/quarantine" },
  { method: "POST", path: "/sweep" },
  { method: "GET", path: "/sweep/last" },
  { method: "GET", path: "/sweep/day" }
];
function pathsLimited(env) {
  const v = env && env.GATE_PATHS;
  return !(v === undefined || v === null || v === "" || String(v).toLowerCase() === "all");
}
function replicaRouteLabel(r) {
  return r.method + " " + (r.path || (r.prefix ? r.prefix + "<record_sha256>" : "/nenrin/window/w<n>"));
}
function replicaRoute(method, path) {
  return REPLICA_ROUTES.find((r) => r.method === method &&
    (r.path ? r.path === path : (r.prefix ? path.startsWith(r.prefix) : r.re.test(path)))) || null;
}

// ---- 0.4.23 (2026-11-05): Marketplace の客の行を写しが測り、扉が確かめて載せる ----
// 振り分けの正本は hs-ms-marketplace の GET /admin/daily (毎日測ると約束した endpoint の一覧)。写しは掃引の初めにそれを読み、
// 自分の登録簿の行 (source marketplace、有料) に写す。一覧から外れた行は消さずに印 (marketplace_unlisted) を付け、測らない。
// 扉は写しの /register を一覧として信じない。行ごとに写しの /record/<sha> を取って SHA-256 を計算し直し、合った物だけを載せる。
const MARKETPLACE_SOURCE = "marketplace";
const ROUTE_FETCH_TIMEOUT_MS = 10000;
const ROUTE_SYNC_MAX = 500;                 // 一覧の行の上限 (REGISTRY_MAX と同じ)。超えたら何も変えない
const REPLICA_IMPORT_KEY = "replica:import";
const REPLICA_IMPORT_SCHEMA = "hs-replica-import-v1";
const REPLICA_IMPORT_MAX_ROWS = 500;
const REPLICA_RECORD_FETCH_MAX = 60;        // 1 回の掃引で取る記録の数。同じ sha を同じ UTC 日に確かめた行は取り直さない
const REPLICA_RECORD_MAX_BYTES = 1024 * 1024;
const REPLICA_FRESH_MS = 48 * 3600 * 1000;  // 写しが測ってからこの時間の内なら、扉は同じ endpoint を測らない
const HEX64_RE = /^[0-9a-f]{64}$/;
const REPLICA_CHECKS = [
  "SHA-256 of the bytes served at record_url equals the sha in the path",
  "measured_from in those bytes names the replica's platform and origin",
  "endpoint, status and checked_at in those bytes are the ones the replica's register lists"
];

function httpsUrlOrNull(v, originOnly) {
  if (typeof v !== "string" || !v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password || u.hash) return null;
    if (originOnly) return (u.pathname === "/" || u.pathname === "") && !u.search ? u.origin : null;
    return u.href;
  } catch (_e) { return null; }
}
function endpointShapeOk(ep) {
  return typeof ep === "string" && ep.length <= 2048 && /^https:\/\/[^\s]+$/.test(ep) && !!httpsUrlOrNull(ep, false);
}
// 一覧を読むのは URL と鍵の両方がある時だけ。写し (GATE_PATHS=replica) も扉も同じ一覧を読む。
// 扉が読むのは、写しが長く止まった時に客の endpoint を扉が測れるようにするため。扉の行は普段は写しに任せ (excused measured_by_replica)、
// 写しの記録が 48 時間を超えて無い、合わない、古い時に扉が測る。扉の行は有料の席 (paidCapacity) を食う。席の無い行は足さない (refused)。
function routeSyncOn(env) {
  return !!httpsUrlOrNull(env && env.MARKETPLACE_DAILY_URL, false) && !!(env && env.MARKETPLACE_DAILY_TOKEN);
}
// 扉の側: 写しを読むのは GATE_PATHS が絞られていない (扉の役) 時で、REPLICA_ORIGIN がある時だけ。
function replicaOrigin(env) { return pathsLimited(env) ? null : httpsUrlOrNull(env && env.REPLICA_ORIGIN, true); }
function replicaPlatform(env) {
  const v = env && env.REPLICA_PLATFORM;
  return (typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v)) ? v : "azure";
}
async function sha256hexBytes(u8) {
  const buf = await crypto.subtle.digest("SHA-256", u8);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function readBodyCapped(res, max) {
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > max) throw new Error("body over " + max + " bytes");
  return buf;
}

// 写しと扉の両方。一覧を読み、行を足し、外れた行に印を付ける。一覧が読めない、形が違う、登録簿が読めない時は 1 行も変えない
// (読めなかった一覧を空の一覧として扱うと、全部の客の行に印が付く)。鍵の値は記録にも答えにも書かない。
// 扉の役の違い: (1) source の無い行 (運営か誰かが POST /watch で足した行) は書き換えない (kept_rows)。扉の行の層と履歴は扉の物のまま。
// (2) 席は自前の行 (self) も数えて決める (POST /watch の 409 と同じ式)。
async function syncMarketplaceRows(env, pc, nowIso) {
  const gateRole = !pathsLimited(env);
  const src = httpsUrlOrNull(env.MARKETPLACE_DAILY_URL, false);
  const shown = (() => { try { const u = new URL(src); return u.origin + u.pathname; } catch (_e) { return null; } })();
  const out = { source: shown, at: nowIso, role: gateRole ? "gate" : "replica", ok: false, listed: 0, added: [], relisted: [], unlisted: [], unchanged: 0, refused: [], write_failed: [], ...(gateRole ? { kept_rows: [] } : {}) };
  const stop = (reason) => { out.reason = reason; out.note = "Nothing on the register was changed in this run; rows keep what the last readable list said."; return out; };
  let body;
  try {
    const res = await withTimeout(countingFetch(src, { method: "GET", headers: { authorization: "Bearer " + env.MARKETPLACE_DAILY_TOKEN, accept: "application/json" }, redirect: "manual" }, pc), ROUTE_FETCH_TIMEOUT_MS);
    if (res.status !== 200) return stop("the daily list answered HTTP " + res.status);
    body = JSON.parse(new TextDecoder().decode(await readBodyCapped(res, REPLICA_RECORD_MAX_BYTES)));
  } catch (e) { return stop("the daily list could not be read: " + String((e && e.message) || e).slice(0, 160)); }
  if (!body || !Array.isArray(body.daily)) return stop("the daily list has no daily array");
  if (body.daily.length > ROUTE_SYNC_MAX) return stop("the daily list has " + body.daily.length + " entries, over " + ROUTE_SYNC_MAX);
  const want = new Set();
  for (const d of body.daily) {
    const ep = d && d.endpoint;
    if (endpointShapeOk(ep)) want.add(ep);
    else out.refused.push({ endpoint: typeof ep === "string" ? ep.slice(0, 200) : null, reason: "not an https endpoint" });
  }
  out.listed = want.size;
  const reg = await readRegistryForWrite(env);
  if (!reg) return stop("the register could not be read (storage error)");
  const live = (r) => r && r.tier === "paid" && !r.marketplace_unlisted;
  let paidRows = Object.keys(reg).filter((ep) => live(reg[ep])).length;
  const freeRows = Object.keys(reg).filter((ep) => reg[ep] && reg[ep].tier !== "paid").length;
  let selfRows = 0;
  if (gateRole) {
    const wl = await watchlist(env, reg, true);
    if (!wl) return stop("the gate's own rows could not be read (storage error)");
    selfRows = wl.filter((w) => w.tier === "self").length;
  }
  const cap = paidCapacity(env, selfRows, freeRows);
  const write = async (ep, row, bucket) => {
    if (await writeRegistryRow(env, ep, row)) { if (bucket) bucket.push(ep); } else out.write_failed.push(ep);
  };
  for (const ep of want) {
    const prev = reg[ep] || null;
    if (prev && prev.source === MARKETPLACE_SOURCE && prev.tier === "paid" && !prev.marketplace_unlisted) { out.unchanged++; continue; }
    if (gateRole && prev && prev.source !== MARKETPLACE_SOURCE) { out.kept_rows.push(ep); continue; }
    if (!live(prev) && paidRows + 1 > cap.capacity) { out.refused.push({ endpoint: ep, reason: "paid_capacity_full (" + cap.capacity + " paid rows a day)" }); continue; }
    if (!prev) {
      await write(ep, { tier: "paid", webhook: null, added_at: nowIso, requested_by: "operator", owner_file_at_request: "unread", source: MARKETPLACE_SOURCE, marketplace_listed_at: nowIso }, out.added);
    } else {
      const row = { ...prev, tier: "paid", source: MARKETPLACE_SOURCE };
      const was = row.marketplace_unlisted;
      delete row.marketplace_unlisted;
      if (was) row.marketplace_relisted_at = nowIso; else row.marketplace_listed_at = row.marketplace_listed_at || nowIso;
      await write(ep, row, was ? out.relisted : out.added);
    }
    if (!live(prev)) paidRows++;
  }
  for (const ep of Object.keys(reg)) {
    const row = reg[ep];
    if (!row || row.source !== MARKETPLACE_SOURCE || row.marketplace_unlisted || want.has(ep)) continue;
    await write(ep, { ...row, marketplace_unlisted: { at: nowIso, note: "no longer on the Microsoft Marketplace daily list; not measured on this origin while off it. The row and its history are kept." } }, out.unlisted);
  }
  out.ok = true;
  return out;
}

// 扉の側。写しの記録 1 本を確かめる。recomputes: true (合った) / false (合わない、または写しが一覧に載せた記録を配らない) /
// null (網や写しの故障で確かめられなかった。次の回にもう一度)。
async function checkReplicaRecord(origin, platform, endpoint, claimed, pc, nowIso) {
  const url = origin + "/record/" + claimed.record_sha256;
  const no = (reason) => ({ recomputes: false, reason, checked_at: nowIso });
  const unknown = (reason) => ({ recomputes: null, reason, checked_at: nowIso });
  let res, bytes;
  try { res = await withTimeout(countingFetch(url, { method: "GET", redirect: "manual" }, pc), ROUTE_FETCH_TIMEOUT_MS); }
  catch (e) { return unknown("the replica did not answer for the record: " + String((e && e.message) || e).slice(0, 120)); }
  if (res.status === 404) return no("the replica lists this record on its register but does not serve its bytes (404)");
  if (res.status !== 200) return unknown("the replica answered HTTP " + res.status + " for the record");
  try { bytes = await readBodyCapped(res, REPLICA_RECORD_MAX_BYTES); } catch (e) { return no("the record body could not be read whole: " + String((e && e.message) || e).slice(0, 120)); }
  const got = await sha256hexBytes(bytes);
  if (got !== claimed.record_sha256) return no("SHA-256 of the served bytes is " + got + ", not the sha in the path");
  let rec;
  let recText;
  try { recText = new TextDecoder("utf-8", { fatal: true }).decode(bytes); rec = JSON.parse(recText); } catch (_e) { return no("the bytes hash to the sha but are not a JSON record"); }
  const recProblem = exactProblem(recText);
  if (recProblem) return no("the bytes hash to the sha, but " + notOneReading("the record", recProblem));
  if (!rec || typeof rec !== "object") return no("the bytes hash to the sha but are not a JSON record");
  const mf = rec.measured_from;
  if (!mf || mf.platform !== platform || mf.origin !== origin) return no("measured_from in the record is " + JSON.stringify(mf || null).slice(0, 160) + ", not {platform: " + platform + ", origin: " + origin + "}");
  if (rec.endpoint !== endpoint) return no("the record is about " + String(rec.endpoint).slice(0, 200) + ", not this endpoint");
  if (rec.status !== claimed.status || rec.checked_at !== claimed.at) return no("the replica's register says " + claimed.status + " at " + claimed.at + ", the record says " + rec.status + " at " + rec.checked_at);
  return {
    recomputes: true, reason: null, checked_at: nowIso,
    latest: {
      at: rec.checked_at, status: rec.status, record_sha256: claimed.record_sha256, record_url: url,
      consent_source: rec.consent_source || null,
      establishes: Array.isArray(rec.establishes) ? rec.establishes : null,
      does_not_establish: Array.isArray(rec.does_not_establish) ? rec.does_not_establish : null
    }
  };
}

// 扉の側。写しの /register を読み、行ごとに記録を確かめ、replica:import の 1 鍵に置く (書くのは掃引の lease の内側だけ)。
// 写しが答えない回は、前の回の行をそのまま残し、last_attempt にそう書く。前の回が読めない時は何も書かない。
// 返すのは { summary (掃引の記録に載せる), state (この回に置いた中身。読めなかった時は null) }。
async function importReplicaRows(env, pc, nowMs) {
  const origin = replicaOrigin(env), platform = replicaPlatform(env);
  const nowIso = new Date(nowMs).toISOString();
  let prev = null;
  try { prev = await env.HS_VERIFY_KV.get(REPLICA_IMPORT_KEY, "json"); }
  catch (_e) { return { summary: { ok: false, origin, at: nowIso, reason: "the previous import could not be read (storage error); nothing was written" }, state: null }; }
  if (prev && prev.origin !== origin) prev = null;   // REPLICA_ORIGIN を替えた時は前の行を持ち越さない
  const save = async (state) => { try { await env.HS_VERIFY_KV.put(REPLICA_IMPORT_KEY, JSON.stringify(state)); return true; } catch (_e) { return false; } };
  let body;
  try {
    const res = await withTimeout(countingFetch(origin + "/register", { method: "GET", headers: { accept: "application/json" }, redirect: "manual" }, pc), ROUTE_FETCH_TIMEOUT_MS);
    if (res.status !== 200) throw new Error("HTTP " + res.status);
    body = JSON.parse(new TextDecoder().decode(await readBodyCapped(res, 8 * REPLICA_RECORD_MAX_BYTES)));
    if (!body || !Array.isArray(body.rows)) throw new Error("no rows array");
  } catch (e) {
    const reason = "the replica's register did not answer: " + String((e && e.message) || e).slice(0, 160);
    const state = prev ? { ...prev, last_attempt: { at: nowIso, ok: false, reason } }
      : { schema: REPLICA_IMPORT_SCHEMA, origin, platform, imported_at: null, last_ok_at: null, rows: [], unlisted: [], last_attempt: { at: nowIso, ok: false, reason } };
    const written = await save(state);
    return { summary: { ok: false, origin, at: nowIso, reason, kept_rows_from: prev ? prev.last_ok_at : null, written }, state };
  }
  const prevBy = new Map(((prev && prev.rows) || []).map((r) => [r.endpoint, r]));
  const rows = [];
  let fetched = 0, skippedShape = 0;
  const seen = new Set();
  for (const r of body.rows.slice(0, REPLICA_IMPORT_MAX_ROWS)) {
    const ep = r && r.endpoint;
    if (!endpointShapeOk(ep) || seen.has(ep)) { skippedShape++; continue; }
    seen.add(ep);
    const lt = r.latest && typeof r.latest === "object" ? r.latest : null;
    const sha = lt && typeof lt.record_sha256 === "string" && HEX64_RE.test(lt.record_sha256) ? lt.record_sha256 : null;
    const claimed = { record_sha256: sha, status: lt ? (lt.status || null) : null, at: lt ? (lt.at || null) : null };
    const p = prevBy.get(ep);
    let check, latest = null;
    if (!sha) check = { recomputes: null, reason: lt ? "the replica's register gives no usable record sha for this row" : "the replica has not measured this endpoint yet", checked_at: nowIso };
    // 同じ sha を同じ UTC 日に確かめた物は取り直さない (4 回の掃引で 4 回取らない)。日が替われば取り直し、写しが同じバイトを配り続けているかを見る。
    else if (p && p.check && p.check.recomputes === true && p.latest && p.latest.record_sha256 === sha && String(p.check.checked_at || "").slice(0, 10) === nowIso.slice(0, 10)) { check = p.check; latest = p.latest; }
    else if (fetched >= REPLICA_RECORD_FETCH_MAX) {
      check = p && p.check ? { ...p.check, pending: "a newer record " + sha + " is listed and is checked on the next run" } : { recomputes: null, reason: "not checked in this run (over " + REPLICA_RECORD_FETCH_MAX + " records per run); checked on the next run", checked_at: nowIso };
      latest = p && p.check && p.check.recomputes === true ? p.latest : null;
    } else {
      fetched++;
      const c = await checkReplicaRecord(origin, platform, ep, claimed, pc, nowIso);
      latest = c.latest || null;
      check = { recomputes: c.recomputes, reason: c.reason, checked_at: c.checked_at };
    }
    rows.push({ endpoint: ep, claimed, check, latest, measurements_claimed: Number.isInteger(r.measurements) ? r.measurements : null, history_url: origin + "/history?endpoint=" + encodeURIComponent(ep) });
  }
  const unlisted = (Array.isArray(body.unlisted) ? body.unlisted : []).filter((u) => u && endpointShapeOk(u.endpoint)).slice(0, REPLICA_IMPORT_MAX_ROWS)
    .map((u) => ({ endpoint: u.endpoint, since: typeof u.since === "string" ? u.since.slice(0, 40) : null }));
  const state = { schema: REPLICA_IMPORT_SCHEMA, origin, platform, imported_at: nowIso, last_ok_at: nowIso, rows, unlisted, last_attempt: { at: nowIso, ok: true } };
  const written = await save(state);
  return { state, summary: {
    ok: true, origin, at: nowIso, rows: rows.length, records_fetched: fetched, rows_with_bad_shape: skippedShape, written,
    recomputes: rows.filter((x) => x.check.recomputes === true).length,
    does_not_recompute: rows.filter((x) => x.check.recomputes === false).map((x) => ({ endpoint: x.endpoint, reason: x.check.reason })),
    not_checked: rows.filter((x) => x.check.recomputes === null).length,
    unlisted: unlisted.length
  } };
}

// 扉の掃引が測らない endpoint: 写しの一覧が 48 時間以内に読めて、その行の記録を扉が確かめられ、記録が 48 時間以内の物。
// それ以外 (写しが答えない、記録が合わない、古い) は扉が自分の行として今までどおり測る。
function replicaCoverage(state, nowMs) {
  const out = new Map();
  if (!state || !state.last_ok_at || !(nowMs - Date.parse(state.last_ok_at) <= REPLICA_FRESH_MS)) return out;
  for (const r of state.rows || []) {
    if (!r || !r.check || r.check.recomputes !== true || !r.latest) continue;
    if (!(nowMs - Date.parse(r.latest.at) <= REPLICA_FRESH_MS)) continue;
    out.set(r.endpoint, r.latest);
  }
  return out;
}

// 扉の公開の登録簿の行に付ける欄。
function replicaBlock(r, state, nowMs) {
  const stale = !state.last_ok_at || !(nowMs - Date.parse(state.last_ok_at) <= REPLICA_FRESH_MS);
  const base = {
    measured_by: "replica", origin: state.origin, platform: state.platform,
    checked_by_this_gate_at: (r.check && r.check.checked_at) || null,
    ...(stale ? { stale: true, stale_note: "The replica's register has not been read since " + (state.last_ok_at || "never") + "; this is the last check that could be made." } : {})
  };
  const c = r.check || {};
  if (c.recomputes === true && r.latest) {
    return { ...base, recomputes: true, record_url: r.latest.record_url, note: "measured by the replica, record: " + r.latest.record_url, checks: REPLICA_CHECKS,
      ...(c.pending ? { pending: c.pending } : {}) };
  }
  if (c.recomputes === false) {
    return { ...base, recomputes: false, note: "replica record does not recompute", reason: c.reason || null, claimed_record_sha256: (r.claimed && r.claimed.record_sha256) || null,
      effect: "No link to the replica's record is given for this row, and the gate measures the endpoint itself if it has its own row for it." };
  }
  return { ...base, recomputes: null, note: c.reason || "not checked yet" };
}

// 扉の /register に写しの行を足す。読めない時は 503 にせず、そう書いて扉の行だけを返す (扉の行は読めているので)。
async function mergeReplicaRows(env, rows, nowMs) {
  let state = null;
  try { state = await env.HS_VERIFY_KV.get(REPLICA_IMPORT_KEY, "json"); }
  catch (_e) { return { origin: replicaOrigin(env), read_failed: true, note: "The gate's copy of the replica's rows could not be read (storage error). This is a read failure, NOT a statement that the replica has no rows. Try again." }; }
  if (!state || state.origin !== replicaOrigin(env)) {
    return { origin: replicaOrigin(env), imported_at: null, rows: 0, note: "The replica's register has not been read yet. Its rows appear here after the next sweep." };
  }
  const byEp = new Map(rows.map((r) => [r.endpoint, r]));
  for (const r of state.rows || []) {
    const block = replicaBlock(r, state, nowMs);
    const own = byEp.get(r.endpoint);
    if (own) { own.replica = block; continue; }
    const latest = block.recomputes === true ? r.latest : null;
    const row = {
      endpoint: r.endpoint, tier: "paid", cadence: "daily", measured_by: "replica",
      measurements: null, measurements_on_replica: r.measurements_claimed, first_at: null, latest,
      history_url: r.history_url, requested_by: "operator",
      tool_call_consent: !!(latest && latest.consent_source === "well_known"),
      replica: block
    };
    if (!row.tool_call_consent) {
      row.why_not_verified = "No owner consent for tool calls is on record, so determinism is not measured and this row cannot reach verified. That is not a failure, it is an unmeasured condition. " +
        "To consent, publish " + CONSENT_WELL_KNOWN_PATH + " on the origin with {\"allow_tool_call\": true}; the next scheduled measurement reads it and records where it read it (0.2.4).";
    }
    rows.push(row);
    byEp.set(r.endpoint, row);
  }
  const la = state.last_attempt || null;
  return {
    origin: state.origin, platform: state.platform, imported_at: state.imported_at, last_ok_at: state.last_ok_at,
    last_attempt: la, rows: (state.rows || []).length,
    recomputes: (state.rows || []).filter((r) => r.check && r.check.recomputes === true).length,
    does_not_recompute: (state.rows || []).filter((r) => r.check && r.check.recomputes === false).length,
    unlisted: state.unlisted || [],
    note: "Rows measured by the replica are listed with replica.record_url only when this gate fetched the record from the replica and its SHA-256, measured_from, endpoint, status and time matched. A row that did not is listed with replica.note \"replica record does not recompute\" and the reason." +
      (la && la.ok === false ? " The last read of the replica's register failed (" + la.reason + "); the rows are from the read at " + (state.last_ok_at || "never") + "." : "")
  };
}
// 2026-08-19 patch53. patch52 がこの行から消してしまった実測を書き戻す。
//   旧: 「★中継は http 文脈のみ。cron→workers.dev は塞がっている(実測)」
// 消したのは誤りだった。79行目の古い記述は残して訂正を積んだのに、ここだけ消していた。
// しかもこの1行が、cron から中継に届かない可能性を示す唯一の手がかりだった。
// RELAY_URL は現在 workers.dev なので、この実測が今も生きているなら cron からは届かない。
// そのときの正解は「届かない」ではなく「測っていない」。patch53 の try/catch がそれを保証する。
// 中継に custom domain を張れば cron からも届く可能性はある。cron から自ゾーンの別ワーカーへは
// 2026-08-18T18:00Z の巡回で5本とも到達を実測済みだからだ。ただしこれは未測定。推測で動かさない。

function isOwnZone(u) {
  try {
    const h = new URL(u).hostname;
    return h === OWN_ZONE || h.endsWith("." + OWN_ZONE);
  } catch (_e) { return false; }
}

// 0.2.2. 公開の測定器が測ってよいのは公開の名前だけ。IP リテラル / localhost / 内部っぽい名前 / userinfo 付きは
// 入口で断る(redteam: endpoint_ip_literal / endpoint_localhost / endpoint_userinfo)。
function endpointHostProblem(parsed) {
  const h = String(parsed.hostname || "").toLowerCase();
  if (parsed.username || parsed.password) return "userinfo in URL is not accepted";
  if (!h) return "hostname required";
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return "not a public hostname: " + h;
  if (/^\[?[0-9a-f:]+\]?$/i.test(h) && h.indexOf(":") >= 0) return "IP literal is not accepted: " + h;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return "IP literal is not accepted: " + h;
  if (h.indexOf(".") < 0) return "not a public hostname: " + h;
  return null;
}

function isSelf(u) {
  try { return new URL(u).hostname === GATE_HOST; } catch (_e) { return false; }
}

function relayConfigured() {
  return !!(GATE_ENV && GATE_ENV.RELAY_URL && GATE_ENV.RELAY_TOKEN);
}

// 2026-08-19 patch52. 中継を通すかどうか。
// http 文脈: 自ゾーンは全部 522 になる(2026-08-14/15 実測)。中継が要る。
// cron 文脈: 自ゾーンの別ワーカーへは直接届く(2026-08-18T18:00Z の巡回で5本を実測)。
//            届かないのは自分自身への subrequest だけ(同じ巡回で gate だけ http 522)。
// だから条件は「自ゾーンか」ではなく「自分自身か」で分ける。
function useRelay(u, pc) {
  if (!relayConfigured()) return false;
  if (!isOwnZone(u)) return false;
  return (pc || HTTP_PROBE).via === "http" || isSelf(u);
}

function probeVia(endpoint, pc) {
  return useRelay(endpoint, pc)
    ? "relay (hs-verify-relay, a separate worker outside this zone path; the whole probe traverses the public edge, because a Worker invoked over HTTP cannot reach its own zone directly. Measured 2026-08-14/15)"
    : "direct from the gate worker (" + (pc || HTTP_PROBE).via + " context)";
}

// デプロイ時に deploy_gate.sh が --var GATE_COMMIT:<sha> で注入する。
// 注入なしでデプロイされたら、判定には "unpinned" が載る。空白ではなく名指しで。
// コミットSHAは内容アドレスであり、この値が record_sha256 の中を旅することで
// 「どのバイト列のコードがこの判定を出したか」が判定自身に固定される。
function gateCommit() {
  return (GATE_ENV && GATE_ENV.GATE_COMMIT)
    ? String(GATE_ENV.GATE_COMMIT)
    : "unpinned: this deployment did not inject a commit (deploy_gate.sh not used)";
}

// 0.2.2. リダイレクトを黙って辿ると、他所のサーバーや他所のカードを「この endpoint のもの」として測ってしまう
// (redteam: card_redirect_cross_origin / mcp_redirect_cross_origin)。同一オリジンの中だけ最大3回辿り、
// オリジンを跨ぐ 3xx は「述べられた URL では測っていない」として answered(届いた上で不適合)に落とす。
// 中継経路(自ゾーン)は中継側が辿るので、この縛りは直叩き経路にだけ効く。そのことは隠さない。
// 0.4.0 (2026-09-07). 掃引の subrequest 予算。Workers Free は 1 回の実行(cron も 1 回)で fetch 50 本。51 本目は例外で落ちて、
// 測定の途中で切れる = 壊れた instant が履歴に載る。0.3.4 の jwks(+1/署名付き card)と 0.3.5 の 3 源 beacon(窓の初回 +7)と
// 0.4.0 の commitment(+2)で、自前 8 行の日は 44 + 7 + 2 = 53 になっとった(MAX_PER_SWEEP の注記は init+list+card=5 で
// 数えとって、tools/call ×2 と jwks を落としとった)。数えるのは掃引の間だけ、fetch を 1 回呼んだら 1。
// 残りが 1 行分(SUBREQUEST_PER_ENDPOINT)を切ったら、その行は測らずに理由を書いて次回に回す(次回は least recently measured で先頭)。
// 予算は env.SUBREQUEST_BUDGET で変えられる。既定の数 (SUBREQUEST_BUDGET_DEFAULT) は 0.4.21 から下の「掃引の席と予算」の一か所に置く。
const SUBREQUEST_PER_ENDPOINT = 8;   // init + tools/list + card + jwks(署名付き card) + tools/call ×2。pagination や再試行で増える。0.4.24: notifications/initialized と session を閉じる DELETE の 2 本を足して 8
// 0.4.22. 掃引の数は pc.budget に持つ (旧 module の sweepBudget)。掃引の外 (budget null) では何も数えない。
function countSubrequest(pc) { if (pc && pc.budget) pc.budget.used += 1; }
async function countingFetch(u, init, pc) { countSubrequest(pc); return fetch(u, init); }

async function fetchSameOriginOnly(url, opts, pc, trace) {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    // 0.4.25. trace (配列) を渡された時だけ、実際に GET した URL を順に積む (item_capture が辿った先を書くため)。他の呼びは渡さん。
    if (Array.isArray(trace)) trace.push(cur);
    const res = await countingFetch(cur, { ...opts, redirect: "manual" }, pc);
    if (res.status < 300 || res.status >= 400) return res;
    const loc = res.headers.get("location");
    if (!loc) return res;
    let next;
    try { next = new URL(loc, cur).toString(); } catch (_e) { return res; }
    if (new URL(next).origin !== new URL(url).origin) {
      const e = new Error("redirected off-origin to " + new URL(next).host + " (http " + res.status + "): the stated URL answered with a redirect to another origin, so nothing was measured at the stated URL");
      e.answered = true;
      throw e;
    }
    if (hop === 3) {
      const e = new Error("too many redirects at the stated URL"); e.answered = true; throw e;
    }
    cur = next;
    // 307/308 はメソッドと本文を保つ。それ以外は GET に落ちる(fetch の既定と同じ)
    if (!(res.status === 307 || res.status === 308)) opts = { ...opts, method: "GET", body: undefined };
  }
  return await countingFetch(cur, opts, pc);
}

async function probeFetch(url, init, pcIn, trace) {
  const pc = pcIn || HTTP_PROBE;
  const opts = init ? { ...init } : {};
  opts.headers = { ...(opts.headers || {}), "user-agent": PROBE_UA };
  // 0.4.21. 掃引が扉自身 (gate.horizonshield.dev) を測る時だけ、自分の掃引である印を付ける。受け手の /mcp はこれを見て /usage に数えない。
  if (pc.budget && isSelf(url)) {
    const mark = await ownSweepMark(GATE_ENV, Date.now());
    if (mark) opts.headers[OWN_SWEEP_HEADER] = mark;
  }
  if (!useRelay(url, pc)) {
    // 2026-08-19 patch52. 中継が無い状態で自分自身を直接叩くと必ず http 522 になる。
    // 522 は gatewayish なので transport 扱いになり、公開の記録に reachable:false が載る。
    // それは相手についての主張であり、ここでの相手は自分自身で、
    // 公開インターネットからは到達できている。**書いてよい事実ではない。**
    // 測定を成立させずに gate-side として落とす。既存の検出がこれを拾う。
    if (isSelf(url)) {
      throw new Error("relay unavailable (self-probe has no relay path): gate-side failure, not a statement about the target");
    }
    return await fetchSameOriginOnly(url, opts, pc, trace);
  }
  // 2026-08-19 patch53. ここは patch52 の取りこぼし。
  // 中継が「返した」場合しか見ていなかった。fetch that throws は素通りして、
  // 呼び出し元では transport 扱いになり、また reachable:false が公開される。
  // Cloudflare が同一アカウントの workers.dev 間呼び出しを塞ぐときは、
  // ステータスではなく例外で来る（1104 / 1042 / fetch failed。checkMcp の hint が同じ形を名指ししている）。
  // RELAY_URL は現在 workers.dev なので、cron からはこの形で落ちる可能性が高い。
  // 中継に届かないのはこちらの故障であって、相手についての事実ではない。例外にもそう言わせる。
  let res;
  try {
    res = await countingFetch(GATE_ENV.RELAY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-relay-token": GATE_ENV.RELAY_TOKEN },
      body: JSON.stringify({
        url: url,
        method: opts.method === "POST" ? "POST" : "GET",
        headers: opts.headers,
        body: typeof opts.body === "string" ? opts.body : null
      })
    }, pc);
  } catch (e) {
    throw new Error("relay unreachable (" + String((e && e.message) || e) + "): gate-side failure, not a statement about the target");
  }
  let wrapped = null;
  try { wrapped = await res.json(); } catch (_e) { wrapped = null; }
  if (res.status === 502 && wrapped && wrapped.error === "target_fetch_failed") {
    // 中継までは届いたが、中継から相手に届かなかった = 公開エッジ経由の相手側到達性の事実
    throw new Error("unreachable via public-edge relay: " + String(wrapped.message || "fetch failed"));
  }
  if (!res.ok || !wrapped || wrapped.relayed !== true) {
    // 中継そのものに届かない/設定不良 = こちら側の故障。相手の記録にしない文言で返す
    throw new Error("relay unavailable (http " + res.status + "): gate-side failure, not a statement about the target");
  }
  return new Response(wrapped.body || "", { status: wrapped.status, headers: wrapped.headers || {} });
}

// 2^53 を超える整数リテラルは JSON.parse が黙って丸める。丸めた後の数からは復元できない。
// 2026-08-23 の午前、我々はこれを「JavaScriptでは検出不能な限界」として公開した。誤りだった。
// V8 の source-access reviver は各リテラルの元の文字列を渡してくれる。元が読めるなら、丸めが
// 起きた事実は検出できる。検出できるものを「限界」と呼んで放置するのは、ただの怠慢だった。
//
// なぜ拒む必要があるか: RFC 8785 の土台である RFC 7493 (I-JSON) は整数を
// [-(2^53)+1, (2^53)-1] に限っている。範囲外の整数を含む表面は、Python のように多倍長整数を
// 持つ言語では別の値として読まれる。つまり我々のハッシュを相手は再現できない。
// 再現できないものに「誰でも再計算できる」と書いた指紋を付けてはいけない。
//
// この機能が無い実行環境では detectable:false を返し、「検出できなかった」と正直に言う。
// 検出できないことと、起きていないことは、別の事実である。
// ---- 0.4.2 (2026-09-09): 同じ規律を、扉自身の出力に ----
// 条件07 は測る相手の表面について決めとる: 2^53 の外の整数を含むなら指紋を出さん(RFC 7493 I-JSON)。
// 理由は「多倍長整数を持つ言語では別の値として読まれる = こっちのハッシュを相手は再現できん」。
// では、この扉が出す判定そのもののバイトはどうか。誰も測っとらんかった。運営者は例外やなく被験者や。
//
// 発端: Federico Blanco Sanchez-Llanos が 2026-09-09 に公開した /review の不具合。
// 2^53 を超える JSON の数値は、自前の正準化コードが動く前に、パースの時点で double に潰れる。
// 「こう直列化せよ」と散文で書いても、読み手が parse した瞬間にもう壊れとるから間に合わん。
//
// ここで測るのは 1 つだけ: このバイトの中の数値が全部、I-JSON の安全域の整数か。
//   全部そうなら → JSON を読んで、印字順のまま、詰めて書き直す実装は、言語を問わず同じバイトに着く。
//   そうでないなら → 着かん実装がある(2^53 の外は丸められ、小数は実行環境ごとに印字が違い得る)。
// どっちなのかを、散文やなく欄で言う。判定にはせん(条件やない、赤くもならん)。
//
// **この欄自身は数値を 1 つも持たん(真偽と文字列だけ)。** だから欄を足す前と後で走査の答えが変わらん。
// 不動点やから、hash の中に入れられる。入れられるから、引用から外せん。
const IJSON_MAX_SAFE = 9007199254740991;   // 2^53 - 1、RFC 7493 の整数の上限
function scanNumbers(value) {
  const findings = [];
  (function walk(v, path) {
    if (v === null || v === undefined) return;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) {
        findings.push({ kind: "not_finite", text: path + ": not a finite number (" + String(v) + "); JSON cannot carry it and JSON.parse never produces it" });
      } else if (!Number.isInteger(v)) {
        findings.push({ kind: "non_integer", text: path + ": " + String(v) + " is not an integer; runtimes that print a fixed number of digits instead of the shortest round trip form write different characters here" });
      } else if (Math.abs(v) > IJSON_MAX_SAFE) {
        findings.push({ kind: "unsafe_integer", text: path + ": " + String(v) + " is outside the RFC 7493 safe range; JSON.parse rounds it in JavaScript before any canonicalization runs" });
      }
      return;
    }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) walk(v[i], path + "[" + i + "]"); return; }
    if (typeof v === "object") { for (const k of Object.keys(v)) walk(v[k], path ? path + "." + k : k); }
  })(value, "");
  return findings;
}
const NUMBER_SAFETY_MAX_FINDINGS = 20;
function numberSafety(record) {
  const all = scanNumbers(record);
  // 二段に分ける。同じ「再現できん」でも、確実に壊れる物と、実装によっては壊れる物を混ぜたら、
  // 欄は狼少年になる。条件07 が相手の表面について既に引いとる線と同じ線をここでも引く。
  const unsafe = all.filter((f) => f.kind !== "non_integer").map((f) => f.text);
  const nonInteger = all.filter((f) => f.kind === "non_integer").map((f) => f.text);
  const cap = (list) => list.length > NUMBER_SAFETY_MAX_FINDINGS
    ? list.slice(0, NUMBER_SAFETY_MAX_FINDINGS).concat(["more were found than are listed here; this list is capped"])
    : list;
  return {
    since: "0.4.2",
    parse_safe: unsafe.length === 0,
    safe_integers_only: all.length === 0,
    unsafe_integers: cap(unsafe),
    non_integer_numbers: cap(nonInteger),
    what:
      "Which numbers in these bytes a second implementer might not reproduce. Two questions, not one, because " +
      "the two failures are not the same size. parse_safe is the one that matters: true means unsafe_integers is " +
      "empty, so no value here is destroyed by JSON.parse before any canonicalization code can run, and a reader " +
      "at least sees what was written. safe_integers_only is stricter: true means both lists are empty, so every " +
      "number here is an integer inside the RFC 7493 (I-JSON) safe range and a compact re-serialization with the " +
      "keys in the order printed reproduces these bytes in any language at all. non_integer_numbers lists " +
      "doubles: every runtime that prints the shortest form that round trips (JavaScript, Python, Go, Java and " +
      "others) reaches the same characters, but a runtime that prints a fixed number of digits does not. A " +
      "verdict that measures a surface normally carries one such double, the percentage in absence_vs_failure, " +
      "so parse_safe true with safe_integers_only false is the ordinary state and is not a warning.",
    why:
      "An integer past 2^53 is rounded by JSON.parse before any canonicalization runs, and a double can be " +
      "printed more than one way. Either silently breaks the recompute recipe for some readers, and prose in " +
      "the recipe cannot prevent it, because the damage happens before the reader reaches the prose. Found in " +
      "public on 2026-09-09 by Federico Blanco Sanchez-Llanos, from the payments side, in an idempotency key " +
      "where two different large amounts collapsed into one fingerprint.",
    self_applied:
      "This is condition 07's rule, which this gate applies to every surface it measures and for which it " +
      "withholds a fingerprint rather than publish one nobody could reproduce, asked of the gate's own verdict. " +
      "The operator is a subject of the rule, not an exception to it.",
    not_a_rule:
      "A disclosed measurement, not a pass or fail. Nothing turns red on it, and a listed number does not make " +
      "a verdict wrong. It says how to check: fetch the bytes at record_url and hash them, rather than parsing " +
      "and re-serializing them yourself.",
    this_block_holds_no_number:
      "By construction this block contains no numeric value, so adding it to the record cannot change the " +
      "answer it reports about the record."
  };
}

const PARSE_INFO = Symbol("hs_parse_info");

function parseJsonTracked(text) {
  const lost = [];
  let detectable = false;
  const value = JSON.parse(text, function (k, v, ctx) {
    if (ctx && typeof ctx.source === "string") {
      detectable = true;
      if (typeof v === "number" && /^-?\d+$/.test(ctx.source)) {
        try { if (BigInt(ctx.source) !== BigInt(v)) lost.push(ctx.source); } catch (_e) { /* Infinity 等は canonicalJson 側で拒む */ }
      }
    }
    return v;
  });
  // 0.4.26. 1 つの読みに決まらん答え (同じ名が 2 度など) は、その事を持ち回る。指紋を出さん訳になる (surfaceHashes)。
  const info = { detectable: detectable, lost: lost, problem: readingProblem(text) };
  if (value && typeof value === "object") {
    try { Object.defineProperty(value, PARSE_INFO, { value: info, enumerable: false }); } catch (_e) {}
  }
  return value;
}

function parseInfoOf(v) {
  return (v && typeof v === "object" && v[PARSE_INFO]) || { detectable: false, lost: [], problem: null };
}

// ---- 0.4.24 (2026-11-06): MCP の呼び方を Streamable HTTP (2025-03-26 以降) に合わせる ----
// 0.4.22 までの呼び方は仕様に足りていなかった: Accept に application/json しか書かず (text/event-stream が無い)、
// 答えを JSON としてだけ読み、initialize に protocolVersion しか渡さず、Mcp-Session-Id を持ち回らず、
// notifications/initialized も MCP-Protocol-Version も送らなかった。仕様どおりの server の一部を「MCP endpoint が通らない」と
// 書いていた (406、SSE を JSON と読めない、params の error、session が無い 400)。こちらの照らしで見つけた。
// 判定の線は替えない: 仕様どおりに呼んで、なお 406、JSON でない、params の error が返るなら、今までどおり相手の不適合と書く。
// 理由の文には、扉がどう呼んだか (Accept、出した版と合わせた版、session の有無) を足す。
const MCP_ACCEPT = "application/json, text/event-stream";
// 扉が initialize で話せる版。先頭が一番新しく、これを出す。server が返した版がこの中にあれば、以後はその版で呼ぶ。
// 2026-07-28 (initialize の無い 1 回ずつの形) は話さない。扉は initialize から測るので、その版は出さない。
const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
// SSE の答えを読む上限。量はこの byte 数、時間は 1 回の呼びの timeout (CONFIG.timeout_ms) と同じ。超えたら読み切れなかったと書く。
const MCP_SSE_MAX_BYTES = 2097152;

// 1 回の測定 (runCheck の 1 回) の間の呼びの状態。session の値そのものは記録に書かない (有無だけを書く)。
function mcpClient(endpoint, pc) {
  return {
    endpoint: endpoint,
    pc: pc,
    nextId: 1,
    offered: MCP_PROTOCOL_VERSIONS[0],
    negotiated: null,
    returned: null,
    sessionId: null,
    sessionNote: null,
    initialized: null,
    closed: null,
    forms: [],
    relay: useRelay(endpoint, pc)
  };
}

function mcpHeaders(c) {
  const h = { ...JSON_HEADERS, accept: MCP_ACCEPT };
  if (c && c.sessionId) h["mcp-session-id"] = c.sessionId;
  if (c && c.negotiated) h["mcp-protocol-version"] = c.negotiated;
  return h;
}

// 理由の文に足す、扉がどう呼んだか。
function mcpHowCalled(c) {
  if (!c) return "";
  return " [the gate called with Accept: " + MCP_ACCEPT + "; protocolVersion offered " + c.offered +
    (c.returned === null ? "" : (c.negotiated ? ", " + c.negotiated + " in use" : ", the server returned " + JSON.stringify(String(c.returned).slice(0, 40)) + ", not a version the gate speaks, so no MCP-Protocol-Version header was sent")) +
    "; " + (c.sessionId ? "Mcp-Session-Id carried" : (c.relay ? "no Mcp-Session-Id (the relay path returns no response headers but content-type)" : "no Mcp-Session-Id was issued")) + "]";
}

// 記録に書く、扉がどう呼んだか。値は閉じた形で、session の値は書かない。
function mcpClientBlock(c) {
  return {
    since: "0.4.24",
    accept: MCP_ACCEPT,
    client_info: { name: "hs-verify-gate", version: CONFIG.version },
    protocol_version_offered: c.offered,
    protocol_version_returned: c.returned === null ? null : String(c.returned).slice(0, 40),
    protocol_version_in_use: c.negotiated,
    session: c.sessionId ? "carried" : (c.sessionNote || "none issued"),
    initialized_notification: c.initialized,
    session_closed: c.closed,
    response_forms: c.forms.slice(0, 12)
  };
}

function sseOver(c, id, what) {
  const e = new Error("could not read to the end: the event stream exceeded the gate's " + what + " (" + MCP_SSE_MAX_BYTES + " bytes, " + CONFIG.timeout_ms + " ms) before a JSON-RPC response with id " + id + " arrived, so nothing was read as the answer");
  e.answered = true;
  return e;
}

// text/event-stream の答えから、要求の id に合う JSON-RPC の答え (result か error を持つ物) を取る。返すのはその data の文字列。
// 通知 (id の無い物) と server からの要求は飛ばす。量と時間の上限を超えたら投げ、通ったとは書かない。
async function readSseResponse(res, id, deadline, c) {
  if (!res.body) {
    const e = new Error("the server answered with text/event-stream and no body"); e.answered = true; throw e;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", bytes = 0, data = [], found = null;
  const dispatch = () => {
    if (!data.length) return;
    const text = data.join("\n");
    data = [];
    let v;
    try { v = JSON.parse(text); } catch (_e) { return; }
    const hit = (m) => m && typeof m === "object" && !Array.isArray(m) && m.id !== undefined && m.id !== null && String(m.id) === String(id) && ("result" in m || "error" in m);
    if (hit(v) || (Array.isArray(v) && v.some(hit))) found = text;
  };
  try {
    while (found === null) {
      const left = deadline - Date.now();
      if (left <= 0) throw sseOver(c, id, "time limit");
      let r;
      try { r = await withTimeout(reader.read(), left); }
      catch (e) {
        if (String(e && e.message) === "timeout") throw sseOver(c, id, "time limit");
        const e2 = new Error("the event stream broke off (" + String((e && e.message) || e).slice(0, 60) + ") before a JSON-RPC response with id " + id + " arrived"); e2.answered = true; throw e2;
      }
      if (r.done) { buf += dec.decode(); break; }
      bytes += r.value.byteLength;
      if (bytes > MCP_SSE_MAX_BYTES) throw sseOver(c, id, "size limit");
      buf += dec.decode(r.value, { stream: true });
      let m;
      while (found === null && (m = /\r\n|\n|\r(?!$)/.exec(buf))) {
        const line = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        if (line === "") { dispatch(); continue; }
        if (line[0] === ":") continue;
        const k = line.indexOf(":");
        const field = k < 0 ? line : line.slice(0, k);
        let value = k < 0 ? "" : line.slice(k + 1);
        if (value[0] === " ") value = value.slice(1);
        if (field === "data") data.push(value);
      }
    }
    if (found === null) {
      // 流れが閉じた。最後の行が改行で終わっていなければ、それも 1 行として読む。
      if (buf !== "") {
        const line = buf.replace(/\r$/, "");
        if (line.startsWith("data")) { const v = line.slice(line.indexOf(":") + 1); data.push(v[0] === " " ? v.slice(1) : v); }
      }
      dispatch();
    }
  } finally {
    try { await reader.cancel(); } catch (_e) {}
  }
  if (found === null) {
    const e = new Error("the event stream ended without a JSON-RPC response with id " + id); e.answered = true; throw e;
  }
  return found;
}

async function rpcCall(endpoint, method, params, pc, client) {
  const c = client || mcpClient(endpoint, pc);
  const id = c.nextId++;
  const t0 = Date.now();
  const res = await withTimeout(probeFetch(endpoint, {
    method: "POST",
    headers: mcpHeaders(c),
    body: JSON.stringify({ jsonrpc: "2.0", id: id, method, params: params || {} })
  }, c.pc), CONFIG.timeout_ms);
  if (!res.ok) {
    // 0.2.2. HTTP のステータスは相手からの「答え」である(checkAgentCard の 404 と同じ理屈)。
    // gateway 系(502-504, 52x)だけが「相手の origin は答えていない」。それ以外の 4xx/5xx は
    // 届いた上での不適合であり、reachable:false と公開してはいけない(redteam: mcp_http_404 / 401)。
    const gatewayish = (res.status >= 502 && res.status <= 504) || (res.status >= 520 && res.status <= 530);
    try { if (res.body) await res.body.cancel(); } catch (_e) {}
    const e = new Error("http " + res.status + (gatewayish ? "" : " (the server answered, but not with JSON-RPC)"));
    e.answered = !gatewayish;
    throw e;
  }
  // 0.4.24. initialize の答えに Mcp-Session-Id があれば、以後の要求に付ける (形は仕様の visible ASCII)。
  if (method === "initialize") {
    const sid = res.headers.get("mcp-session-id");
    if (sid !== null && sid !== "") {
      if (/^[\x21-\x7e]{1,512}$/.test(sid)) c.sessionId = sid;
      else c.sessionNote = "issued in a form outside visible ASCII, not carried";
    }
  }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  let text;
  if (/^\s*text\/event-stream/.test(ct)) {
    c.forms.push(method + ": sse");
    text = await readSseResponse(res, id, t0 + CONFIG.timeout_ms, c);
  } else {
    c.forms.push(method + ": " + (/json/.test(ct) ? "json" : (ct.split(";")[0].trim() || "no content-type")));
    text = await res.text();
  }
  let v;
  try {
    v = parseJsonTracked(text);
  } catch (pe) {
    // 0.2.2. 200 で HTML を返す相手は「届いたが MCP ではない」。到達不能ではない(redteam: mcp_http_200_html)。
    const e = new Error("response is not JSON (" + String((pe && pe.message) || pe).slice(0, 60) + "): the server answered, but not with JSON-RPC");
    e.answered = true;
    throw e;
  }
  // SSE の 1 event が JSON-RPC の配列 (2025-03-26 の batch) なら、id の合う 1 つを取る。
  if (Array.isArray(v)) {
    const one = v.find((m) => m && typeof m === "object" && String(m.id) === String(id));
    if (one) { try { Object.defineProperty(one, PARSE_INFO, { value: parseInfoOf(v), enumerable: false }); } catch (_e) {} v = one; }
  }
  return v;
}

// initialize の後。server が返した版が扉の話せる版なら以後その版で呼び、notifications/initialized を送る。
// 答えの status は記録に書くだけで、判定には入れない (202、200、204 が仕様どおり)。
async function mcpAfterInitialize(c, initResult) {
  const pv = initResult && initResult.protocolVersion;
  c.returned = pv === undefined ? null : pv;
  c.negotiated = (typeof pv === "string" && MCP_PROTOCOL_VERSIONS.indexOf(pv) >= 0) ? pv : null;
  try {
    const res = await withTimeout(probeFetch(c.endpoint, {
      method: "POST",
      headers: mcpHeaders(c),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    }, c.pc), CONFIG.timeout_ms);
    try { if (res.body) await res.body.cancel(); } catch (_e) {}
    c.initialized = res.status;
  } catch (e) {
    c.initialized = "not answered: " + String((e && e.message) || e).slice(0, 80);
  }
}

// 測り終えたら、session があれば DELETE で閉じる。閉じられなくても判定に入れない。
// 中継 (自ゾーン) の道は GET と POST しか通さず、session も受け取れないので、閉じる呼びは出さない。
async function mcpClose(c) {
  if (!c || !c.sessionId) return;
  if (c.relay) { c.closed = "not sent (the relay path carries GET and POST only)"; return; }
  try {
    const res = await withTimeout(probeFetch(c.endpoint, { method: "DELETE", headers: mcpHeaders(c) }, c.pc), CONFIG.timeout_ms);
    try { if (res.body) await res.body.cancel(); } catch (_e) {}
    c.closed = res.status;
  } catch (e) {
    c.closed = "not answered: " + String((e && e.message) || e).slice(0, 80);
  }
}

// ---- 表面(surface)のハッシュ ----
// RFC 8785 (JCS) の正規化。2026-08-23、本物のJCS実装(npm canonicalize)と適合ベクタで突き合わせた。
//
// 実測: 12本中11本がバイト一致。JSで書いてあることが効いていて、キー順序(RFC 8785 は UTF-16
// コード単位順。JSの既定 sort がまさにそれ)と数値表記(ES6 Number::toString がそのまま仕様)は
// 素通しで合っていた。同じ処理を Python で手書きすると、コードポイント順と指数表記の2点で外れる。
//
// 唯一外れた1本が非有限数だった。1e400 は JSON.parse で Infinity になり、旧実装はそれを
// JSON.stringify 経由で null に変え、ハッシュだけは平然と返していた。本物のJCSはここで例外を出す。
// 黙って値が変わる正規化は、第三者の再計算を黙って壊す。計器が黙って壊れるのが一番たちが悪い。
// だから出せないものは出さない(fail-closed)。適合ベクタは tools/jcs_conformance.mjs に固定した。
//
// この計器の既知の限界(2026-08-23 実測、未解決):
//   JavaScript では 2^53 を超える整数リテラルは JSON.parse の時点で既に丸められている。
//   9007199254740993 は、この関数が値を見る前に ...992 になっており、こちらからは区別できない。
//   Python のような多倍長整数を持つ言語の実装は、ここで黙って丸めず例外を出すべきであり、
//   この実装はそれができない。できないことを、できるふりで隠さずここに書いておく。
//   (この一点だけは、我々が測れない 1/64 にあたる。)
//
// 出典: Federico Blanco Sanchez-Llanos が自身の署名経路で同じ分類の乖離を公表(2026-08-23)。
// 指摘は借りた。数字は自分で測った。
function canonicalJson(v) {
  if (typeof v === "number" && !Number.isFinite(v)) {
    throw new Error("canonicalization refused: a non-finite number (Infinity or NaN) has no JSON form, so no reproducible hash exists over it");
  }
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(v[k])).join(",") + "}";
}

// ハッシュは16hex(64bit)に切る。変更検出用の指紋であって、暗号学的な同一性証明ではない。
// 名前ハッシュだけでは「名前を残して inputSchema を書き換える」変更(統合破壊の第1位)が見えない。
// だからマニフェスト全体と、ツール1本ごとの指紋を持つ。
// 0.4.19. tool_hashes の外に置いた、道具の宣言の残り。hint (destructiveHint など) と _meta は、
// client が人に確認を求めるかどうかを決める材料で、inputSchema と同じく黙って変わってはならん。
// 一覧は閉じる: 未知の欄まで拾うと、相手が毎回変える欄 (時刻など) で毎日「変わった」と言う。
const SURFACE_EXTRAS_COVERS = ["annotations", "_meta", "outputSchema", "title"];

// 前回と今回の表面を比べて、日付付きの差分 (無ければ null) を返す。副作用なし、KV も触らん。
// 両方 complete のときだけ比べる: 部分読みとの比較から「削除」を出さない。
// extras (0.4.19) は、両方がその欄を持ち、両方の値が hash (null でない) のときだけ比べる。
// 0.4.18 までの記録は extras を持たんので、配った直後の 1 回目に「全道具の hint が変わった」と誤報せん。
function surfaceChange(prev, cur) {
  if (!prev || !cur || prev.complete !== true || cur.complete !== true) return null;
  const manifestMoved = prev.manifest_hash !== cur.manifest_hash;
  const extrasComparable = typeof prev.extras_manifest_hash === "string" && typeof cur.extras_manifest_hash === "string";
  const extrasMoved = extrasComparable && prev.extras_manifest_hash !== cur.extras_manifest_hash;
  if (!manifestMoved && !extrasMoved) return null;
  const prevT = prev.tool_hashes || {};
  const curT = cur.tool_hashes || {};
  const out = {
    added: Object.keys(curT).filter((k) => !(k in prevT)),
    removed: Object.keys(prevT).filter((k) => !(k in curT)),
    definition_changed: Object.keys(curT).filter((k) => (k in prevT) && curT[k] !== prevT[k])
  };
  if (extrasComparable) {
    const prevE = prev.extras_hashes || {};
    const curE = cur.extras_hashes || {};
    out.extras_changed = Object.keys(curE).filter((k) => (k in prevE) && curE[k] !== prevE[k]);
  }
  out.note = "The tool surface changed between measurements. This is a dated fact, not a defect: the MCP specification treats tool-list changes as normal operation (notifications/tools/list_changed). Recorded for anyone; judged by no one." +
    (out.extras_changed && out.extras_changed.length
      ? " extras_changed lists tools whose annotations, _meta, outputSchema or title moved while name, description and inputSchema may not have. Annotations such as destructiveHint are what a client reads to decide whether to ask a person first; they are self-declared hints and this gate does not judge whether the new value is true."
      : "");
  return out;
}

async function surfaceHashes(tools, initResult, pages, complete, parseNotes) {
  const sorted = tools.slice().sort((a, b) => (String(a.name) < String(b.name) ? -1 : 1));
  const strip = (t) => ({ name: t.name, description: t.description || "", inputSchema: t.inputSchema || null });
  // 0.4.19. strip は name / description / inputSchema しか見ん。だから destructiveHint を黙って外した版も、
  // outputSchema を差し替えた版も、manifest_hash は 1 桁も動かんかった (Arthur Teboul が 2026-09-28 に指摘)。
  // strip と manifest_hash は変えん: 変えたら過去の全記録の指紋と今の指紋が、中身が同じでも食い違う。
  // 足すのは別の欄。覆う欄は閉じた一覧で、記録そのものに書く (extras_covers)。
  const extra = (t) => {
    const o = {};
    for (const k of SURFACE_EXTRAS_COVERS) o[k] = (t && t[k] !== undefined) ? t[k] : null;
    return o;
  };
  const pn = parseNotes || { detectable: false, lost: [], problem: null };

  // 正規化を拒んだ場合、それは相手が壊れているのではなく、こちらが「その形は正規化できない」と
  // 言っているだけ。到達性の失敗(transport)に混ぜると、こちらの都合が相手の記録になる。
  // だから握りつぶしも例外の素通しもせず、ハッシュを null にして理由をそのまま開示する。
  let refused = null;
  // 丸められた整数リテラルを見ていたら、その時点で指紋は他言語と一致しない。ハッシュを出さない。
  if (pn.lost.length) {
    refused = "canonicalization refused: the response carried " + pn.lost.length +
      " integer literal(s) outside the IEEE-754 safe range (" + pn.lost.slice(0, 3).join(", ") +
      (pn.lost.length > 3 ? ", ..." : "") + "), which JSON.parse rounded before this gate saw them. " +
      "RFC 7493, the profile RFC 8785 builds on, excludes them for this reason";
  }
  // 0.4.26. 答えが 1 つの読みに決まらん時も指紋を出さん。同じ名が 2 度ある道具は、後の値を取る読み手と先の値を取る読み手で
  // 別の道具になる。指紋を出すと、扉の読んだ方だけを「替わっていない」と言う事になる。条件の判定は替えん。
  if (!refused && pn.problem) refused = "canonicalization refused: " + notOneReading("the response", pn.problem);
  const hash = async (v) => {
    if (refused) return null;
    try {
      return (await sha256hex(canonicalJson(v))).slice(0, 16);
    } catch (e) {
      if (!refused) refused = String((e && e.message) || e);
      return null;
    }
  };
  // 0.4.25. manifest_hash の元の全長 (64 字)。同じ正規化の同じ byte の sha256 で、先頭 16 字が manifest_hash。
  // manifest_hash は替えん (過去の記録と比べられるまま)。拒んだ時は manifest_hash と同じく null。
  const hashFull = async (v) => {
    if (refused) return null;
    try {
      return await sha256hex(canonicalJson(v));
    } catch (e) {
      if (!refused) refused = String((e && e.message) || e);
      return null;
    }
  };

  const perTool = {};
  const perToolExtras = {};
  for (const t of sorted) {
    // 0.4.26. __proto__ という名の道具も落とさん。
    setOwn(perTool, String(t.name), await hash(strip(t)));
    setOwn(perToolExtras, String(t.name), await hash(extra(t)));
  }
  const out = {
    complete: complete,
    pages_followed: pages,
    names_hash: (await sha256hex(JSON.stringify(sorted.map((t) => String(t.name))))).slice(0, 16),
    manifest_hash: await hash(sorted.map(strip)),
    manifest_sha256: await hashFull(sorted.map(strip)),
    server_info_hash: initResult ? await hash(initResult) : null,
    tool_hashes: perTool,
    extras_covers: SURFACE_EXTRAS_COVERS.slice(),
    extras_manifest_hash: await hash(sorted.map((t) => ({ name: t.name, ...extra(t) }))),
    extras_hashes: perToolExtras
  };
  out.canonicalization = refused ? "refused" : "rfc8785-jcs";
  // 検出できたか / 検出した結果どうだったか、を分けて書く。
  // "clean" は「無かった」。"unavailable" は「見られなかった」。同じ扱いにしてはいけない。
  out.unsafe_integer_scan = pn.detectable ? (pn.lost.length ? "found" : "clean") : "unavailable in this runtime";
  if (refused) {
    out.canonicalization_note =
      "A hash is withheld here rather than published. " + refused + ". This is a statement about what " +
      "this gate will canonicalize, NOT a fault found in the measured server: a value of this shape " +
      "cannot be re-serialized byte-for-byte by an independent party, so any hash over it would be a " +
      "number nobody else could reproduce. Publishing it would look like proof and act like noise.";
  }
  return out;
}

// ---- 条件06. 「無かった」と「引けなかった」を区別できる契約か ----
// Federico Blanco Sanchez-Llanos, "The Mould, Not the Letter", 2026-08-20:
//   never let "the fetch failed" and "the fetch succeeded and found nothing" collapse
//   into the same downstream value.
//
// Measured from the outputSchema each tool already declares in tools/list. Nothing is
// executed. This renders NO verdict ,  it is a disclosed number, like reachable in gate58.
//
// The test is STRUCTURAL and name-independent: a boolean, or an enum with 2+ values, is a
// place a read-succeeded / read-failed / nothing-matched state can live. Field NAMES are
// not consulted, because this gate scores servers it does not own, and a name list would
// let an author score well by renaming a field. A bare count is not enough: count 0 does
// not prove the read worked. The field names that produced each pass are published, so a
// reader can see the false positives (a job board that declares remote:boolean passes this
// structural test and is not thereby holding the difference).
function schemaHoldsState(schema) {
  // v2, 2026-08-20, Federico Blanco Sanchez-Llanos's refinement. Only the ENVELOPE:
  // the top-level properties of the outputSchema, outside whatever wraps the domain
  // payload (data/result/items). Read-state conventionally lives in the envelope; an
  // entity flag like a job listing's remote:boolean lives one level down, inside the
  // object it describes, and is not read-state. Restricting to the top level strips
  // that entity-nested class without dropping a real read-state (ours all sit at the
  // envelope). It does NOT separate a top-level metadata boolean (cache_hit) from a
  // top-level read-state: that residual is semantic, not structural, which is why the
  // field names stay published so a reader makes the call the machine can't.
  const props = (schema && schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties))
    ? schema.properties : {};
  const found = [];
  for (const [pk, pv] of Object.entries(props)) {
    if (!pv || typeof pv !== "object") continue;
    const t = pv.type, ts = Array.isArray(t) ? t : (t ? [t] : []);
    const isBool = ts.includes("boolean");
    const isEnum = Array.isArray(pv.enum) && pv.enum.length >= 2;
    if (isBool || isEnum) found.push(pk + ":" + (isEnum ? "enum" : "boolean"));
  }
  return [...new Set(found)];
}

function measureAbsenceVsFailure(tools) {
  let opaque = 0, flat = 0, discriminating = 0;
  const holds = [];
  for (const t of (tools || [])) {
    const out = t && t.outputSchema;
    const hasOut = !!(out && typeof out === "object" && Object.keys(out).length);
    if (!hasOut) { opaque += 1; continue; }
    const fields = schemaHoldsState(out);
    if (fields.length) { discriminating += 1; holds.push({ tool: String(t && t.name), fields: fields }); }
    else { flat += 1; }
  }
  const total = (tools || []).length;
  const cannot = opaque + flat;
  return {
    condition: "06",
    question: "Can a consumer tell 'the lookup failed' from 'the lookup found nothing'?",
    source: "Federico Blanco Sanchez-Llanos, \"The Mould, Not the Letter\", 2026-08-20",
    method: "structural, name-independent: a boolean or an enum with 2+ values in a tool's declared outputSchema. tools/list only; nothing is executed.",
    verdict: null,
    verdict_note: "A disclosed measurement, not a pass or fail. Nearly all of the field cannot do this, so a threshold would only condemn; and a schema is a declaration, not behaviour. The gate reports the number and the field names, and judges nobody on it.",
    tools_measured: total,
    opaque: opaque,
    flat: flat,
    discriminating: discriminating,
    cannot_distinguish: cannot,
    cannot_distinguish_pct: total ? Math.round(1000 * cannot / total) / 10 : null,
    discriminating_fields: holds,
    caution: "This test cannot read. A field like remote:boolean passes it without being a read-state at all. discriminating_fields is published so you can check each pass yourself."
  };
}

// ---- 条件1. 実在する MCP エンドポイント ----
// 0.4.24. client は 1 回の測定の呼びの状態 (mcpClient)。session と版を tools/list と決定論性の tools/call に持ち回る。
async function checkMcp(endpoint, pc, clientIn) {
  const client = clientIn || mcpClient(endpoint, pc);
  const how = () => mcpHowCalled(client);
  const detail = {};
  let initResult = null;
  // 応答テキストの段階で、丸められた整数リテラルを見たかどうかを集める。
  const parseNotes = { detectable: false, lost: [], problem: null };
  const noteParse = (v) => {
    const i = parseInfoOf(v);
    if (i.detectable) parseNotes.detectable = true;
    for (const s of i.lost) if (parseNotes.lost.indexOf(s) < 0) parseNotes.lost.push(s);
    if (i.problem && !parseNotes.problem) parseNotes.problem = i.problem;
  };
  try {
    // 0.4.24. 仕様の必須の 3 つ (protocolVersion、capabilities、clientInfo) を渡す。0.4.22 までは protocolVersion "2024-11-05" だけ。
    const init = await rpcCall(endpoint, "initialize", { protocolVersion: client.offered, capabilities: {}, clientInfo: { name: "hs-verify-gate", version: CONFIG.version } }, pc, client);
    noteParse(init);
    detail.initialize = !!(init && init.result);
    detail.server_name = (init && init.result && init.result.serverInfo && init.result.serverInfo.name) || null;
    initResult = init && init.result ? { serverInfo: init.result.serverInfo || null, capabilities: init.result.capabilities || null } : null;
    // 0.2.2. initialize が JSON-RPC error や result 無しで答えたのに、tools/list だけで通していた
    // (redteam: initialize_jsonrpc_error / initialize_result_null)。条件1は「initialize と tools/list に答える」。
    if (init && init.error) {
      return { pass: false, reason: "initialize returned a JSON-RPC error: " + String((init.error && init.error.message) || JSON.stringify(init.error)).slice(0, 80) + how(), detail };
    }
    if (!init || !init.result || typeof init.result !== "object") {
      return { pass: false, reason: "initialize returned no result object" + how(), detail };
    }
    await mcpAfterInitialize(client, init.result);
  } catch (e) {
    if (/gate-side failure/.test(String(e && e.message))) {
      // 中継の故障。対象のことは何も分かっていない。boolean にもそう言わせる。
      return { pass: false, gate_side: true, measured: false, reason: "not measured: " + e.message, detail };
    }
    if (e && e.answered === true) {
      // 0.2.2. 届いた上での不適合。transport(到達不能)と混ぜない。
      return { pass: false, reason: "initialize failed: " + e.message + how(), detail };
    }
    const hint = /1104|1042|Failed to fetch|fetch failed/i.test(String(e.message))
      ? " (the gate could not reach this host. Cloudflare blocks Worker-to-Worker calls within the " +
        "same account over workers.dev; use a custom domain, or run the check from outside)"
      : "";
    return { pass: false, transport: true, reason: "initialize failed: " + e.message + hint, detail };
  }
  try {
    // カーソルを最後まで辿る(上限3ページ)。辿り切れなければ surface は complete: false。
    // 部分読みから「ツールが消えた」と主張するのが、この測定の最悪の故障だから。
    let tools = [];
    let cursor = null;
    let pages = 0;
    do {
      const list = await rpcCall(endpoint, "tools/list", cursor ? { cursor: cursor } : {}, pc, client);
      noteParse(list);
      const batchRaw = (list && list.result && list.result.tools);
      // 0.2.2. tools が配列でなければ、それは MCP の tools/list ではない(redteam: tools_is_object_not_array。
      // 旧実装は concat でオブジェクトを1本のツールとして数え、verified を出していた)。
      if (batchRaw !== undefined && batchRaw !== null && !Array.isArray(batchRaw)) {
        return { pass: false, reason: "tools/list returned tools that is not an array" + how(), detail };
      }
      const batch = batchRaw || [];
      tools = tools.concat(batch);
      cursor = (list && list.result && list.result.nextCursor) || null;
      pages += 1;
    } while (cursor && pages < 3);
    detail.tool_count = tools.length;
    detail.tools = tools.map((t) => (t && t.name)).slice(0, 50);
    detail.surface = await surfaceHashes(tools, initResult, pages, !cursor, parseNotes);
    detail.absence_vs_failure = measureAbsenceVsFailure(tools);
    if (!tools.length) return { pass: false, reason: "tools/list returned no tools", detail };
    // 0.2.2. 中身の無いツールは数えない。MCP のツールは「空でない文字列の name」と「inputSchema オブジェクト」を持つ。
    // 名前だけの殻(redteam: hollow_tool_no_inputSchema / tool_empty_name / tool_name_not_string)で条件1を通し、
    // その殻に決定論性まで測らせて verified を出していた。重複名(duplicate_tool_names)も1面として認めない。
    const callable = tools.filter((t) => t && typeof t.name === "string" && t.name.trim().length > 0 &&
      t.inputSchema && typeof t.inputSchema === "object" && !Array.isArray(t.inputSchema));
    detail.callable_tools = callable.map((t) => t.name).slice(0, 50);
    detail.hollow_tools = tools.length - callable.length;
    if (!callable.length) {
      return { pass: false, reason: "tools/list returned no well-formed tool (a tool needs a non-empty string name and an inputSchema object)", detail };
    }
    const _names = callable.map((t) => t.name);
    if (new Set(_names).size !== _names.length) {
      return { pass: false, reason: "tools/list carries duplicate tool names; a surface that names the same tool twice cannot be addressed unambiguously", detail };
    }
  } catch (e) {
    if (/gate-side failure/.test(String(e && e.message))) {
      return { pass: false, gate_side: true, measured: false, reason: "not measured: " + e.message, detail };
    }
    if (e && e.answered === true) {
      return { pass: false, reason: "tools/list failed: " + e.message + how(), detail };
    }
    return { pass: false, transport: true, reason: "tools/list failed: " + e.message, detail };
  }
  return { pass: true, reason: "MCP endpoint responds to initialize and tools/list", detail };
}

// ---- 条件2. A2A エージェントカード ----
async function checkAgentCard(endpoint, pc) {
  const origin = new URL(endpoint).origin;
  const url = origin + "/.well-known/agent-card.json";
  // 0.4.25. item_capture は条件 2 と同じ 1 回の GET の byte から取る (下の agentCardJudge)。GET は足さん。
  const startedMs = Date.now();
  const trace = [];
  const cap = (reason, status) => itemNotMeasured(ITEM_TYPE_A2A, url, reason, status);
  try {
    return await agentCardJudge(url, origin, pc, startedMs, trace);
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/gate-side failure/.test(m)) {
      return { pass: false, gate_side: true, measured: false, reason: "not measured: " + e.message, detail: { url }, capture: cap("gate-side failure (the gate's own instrument, not a statement about the target): " + m) };
    }
    if (e && e.answered === true) {
      return { pass: false, reason: "agent-card not usable: " + e.message, detail: { url }, capture: cap("target: " + m) };
    }
    return { pass: false, transport: true, reason: "agent-card fetch failed: " + e.message, detail: { url }, capture: cap(m === "timeout" ? "target: no answer within the time limit of " + CONFIG.timeout_ms + " ms" : "target: fetch failed: " + m) };
  }
}

// 0.4.25. 0.4.24 の checkAgentCard の本体。判定の文と枝は 0.4.24 のまま。違いは 2 つだけ: res.json() を「byte を読んでから
// 同じ UTF-8 の読みで JSON.parse」に分けた事 (Fetch の決まりで res.json() はこの 2 段と同じ: UTF-8 で読み、BOM を外し、JSON として解く)、
// 各枝の答えに capture (item_capture の値) を添える事。読む量と時間は 0.4.24 と同じ (上限なし、頭だけ CONFIG.timeout_ms)。
// item_capture の上限 (1 MiB、10 秒) は、超えたら digest を記録に書かない事に効き、読むのを止める事には効かん
// (ここで止めると条件 2 の判定が替わる)。
async function agentCardJudge(url, origin, pc, startedMs, trace) {
  const cap = (reason, status) => itemNotMeasured(ITEM_TYPE_A2A, url, reason, status);
  {
    const res = await withTimeout(probeFetch(url, undefined, pc, trace), CONFIG.timeout_ms);
    if (!res.ok) {
      // An HTTP status IS an answer from the far side. 404 means "reached,
      // and no card is published there": a failed condition, not
      // unreachability, and it must not flip the whole record to held.
      // Only gateway-shaped statuses (502-504 and Cloudflare's 52x edge
      // codes) mean the origin behind the URL did not actually answer.
      const gatewayish = (res.status >= 502 && res.status <= 504) || (res.status >= 520 && res.status <= 530);
      const capNo = cap("target: the server answered http " + res.status + ", so there were no item bytes to digest", res.status);
      if (gatewayish) return { pass: false, transport: true, reason: "agent-card not reachable (http " + res.status + ")", detail: { url }, capture: capNo };
      return { pass: false, reason: "agent-card not published (http " + res.status + ": the server answered; no card lives at this path)", detail: { url }, capture: capNo };
    }
    let card, cardText, capture = null;
    try {
      const bytes = new Uint8Array(await res.arrayBuffer());
      capture = await captureFromBytes(ITEM_TYPE_A2A, url, res.status, bytes, startedMs, trace);
      cardText = new TextDecoder("utf-8").decode(bytes);
      card = JSON.parse(cardText);
    }
    catch (_e) {
      // 0.2.2. 200 で JSON でないものは「届いたがカードではない」。到達不能ではない(redteam: card_is_html)。
      return { pass: false, reason: "agent-card is not JSON (the server answered; what lives at this path is not a card)", detail: { url }, capture: capture || cap("target: the body broke off before it was read to the end; nothing was digested", res.status) };
    }
    // 0.2.2. カードは JSON オブジェクトで、name / description は空でない文字列(redteam: card_is_array /
    // card_name_whitespace / card_name_boolean / card_description_object)。真偽値や空白で条件2を通していた。
    // 0.4.26. JSON.parse の読みと別の読み手の読みが違う card (同じ名が 2 度、double に入らない数、640 桁を超える数、200 段を超える入れ子) は、
    // 「形が整うとる」とも「署名が通る」とも言わん。どの読みを測ったかで答えが替わるので、条件 2 を落とし、署名は verified false で理由を書く。
    const cardProblem = readingProblem(cardText);
    if (cardProblem) {
      const why = notOneReading("the agent-card", cardProblem);
      const sigs = card && typeof card === "object" && Array.isArray(card.signatures) ? card.signatures.length : 0;
      return { pass: false, reason: why, detail: { url, signature: sigs ? { present: sigs, verified: false, reason: why, signatures: [] } : { present: 0, verified: null, reason: why } }, capture };
    }
    if (!card || typeof card !== "object" || Array.isArray(card)) {
      return { pass: false, reason: "agent-card is not a JSON object", detail: { url }, capture };
    }
    const missing = ["name", "description"].filter((k) => typeof card[k] !== "string" || !card[k].trim());
    if (missing.length) {
      return { pass: false, reason: "agent-card missing or empty (must be non-empty strings): " + missing.join(", "), detail: { url }, capture };
    }
    // 0.3.4. 署名があれば読む。判定には効かん(条件2は「公開されとる、形が整うとる」のまま)。detail.signature に verified true / false / null(読めん)を書く。
    // 無効な署名で条件 2 を落とすかどうかは判定規則の変更で、ここでは決めん(記録には残る)。
    const signature = await verifyCardSignatures(card, origin, pc, cardText);
    return {
      pass: true,
      reason: "agent-card published and well-formed" + (signature.verified === true ? "; signature verifies" : signature.verified === false ? "; a signature is present but does not verify" : ""),
      detail: { url, name: card.name, skills: (card.skills || []).length, signature },
      card: card,
      capture
    };
  }
}

// ---- 0.4.25 (2026-12-27): item_capture. 項目の url の byte の sha256 と長さと status と時刻を記録に入れる ----
// AI Catalog の項目 (MCP の server card、A2A の agent card) の attestation に写す時、「測った時に項目の url から取った byte の
// sha256」(subject.artifactDigest) が要る。0.4.24 までの扉は、agent card を条件 2 のために読むが byte の指紋を残さず
// (記録にあるのは署名の canonical の sha だけ)、MCP の server card はどこからも取らん。そこで判定の外に 1 つ欄を足す。
// 判定 (checks、status、reachable、passed) には効かん。
// どの url か、どの GET か:
//   A2A agent card = endpoint の origin + /.well-known/agent-card.json。条件 2 が読む所と同じ (A2A の決まりの置き場)。
//     GET は足さん。条件 2 の 1 回の GET の byte から取る (checkAgentCard)。条件 2 が判じた byte と digest の byte は同じ物。
//   MCP server card = 決まった置き場が無い (ai-catalog は項目の url を項目ごとに書かせ、path を決めとらん)。扉は推測せん。
//     POST /check の mcp_server_card_url で渡された時だけ、それを 1 回 GET する (captureItem)。https で、endpoint と同じ origin の
//     時だけ (よその host を扉に取らせる口にはせん)。渡されたら item_capture はそれ、渡されんかったら A2A の agent card。
// 1 回の記録に 1 つ。再試行はせん。道は probeFetch (中継、pc、予算の数え、同じ origin の中だけのリダイレクト、最大 3 回)。
// 中継の故障 (gate-side) と相手の故障は reason の頭 ("gate-side failure" と "target:") で分ける。
// 上限は 1 MiB と 10 秒 (GET の始めから中身の終わりまで)。MCP の server card では超えたら読むのを止める。A2A の agent card では、
// 条件 2 の読み方 (0.4.24 のまま、上限なし) を替えると条件 2 の判定が替わるので読むのは止めず、digest を書かんだけ。
// 取った中身は持たん: 残すのは type、url、status、sha256、length、fetched_at (辿った時は redirected_to) だけ。
// 値は ASCII の字と整数だけ (小数なし、真偽なし、null は試す url が無い時の url だけ)。
const ITEM_CAPTURE_MAX_BYTES = 1048576;   // 1 MiB
const ITEM_CAPTURE_TIMEOUT_MS = 10000;    // 10 秒 (CONFIG.timeout_ms と同じ値)
const ITEM_TYPE_A2A = "application/a2a-agent-card+json";
const ITEM_TYPE_MCP = "application/mcp-server-card+json";

function asciiOnly(s, max) {
  const t = String(s == null ? "" : s).replace(/[^\x20-\x7e]/g, "?");
  return t.length > (max || 300) ? t.slice(0, max || 300) : t;
}

function itemNotMeasured(type, url, reason, status) {
  return { result: "not-measured", type, url: url ? asciiOnly(url, 2000) : null, ...(Number.isInteger(status) ? { status } : {}), reason: asciiOnly(reason, 300) };
}

// 読み終えた byte から欄を作る。上限を超えた byte は digest を書かん。
async function captureFromBytes(type, url, status, bytes, startedMs, trace) {
  if (bytes.byteLength > ITEM_CAPTURE_MAX_BYTES) {
    return itemNotMeasured(type, url, "target: the body is larger than the size limit of " + ITEM_CAPTURE_MAX_BYTES + " bytes; nothing was digested", status);
  }
  if (Date.now() - startedMs > ITEM_CAPTURE_TIMEOUT_MS) {
    return itemNotMeasured(type, url, "target: the body did not finish within the time limit of " + ITEM_CAPTURE_TIMEOUT_MS + " ms; nothing was digested", status);
  }
  const finalUrl = Array.isArray(trace) && trace.length ? trace[trace.length - 1] : url;
  return {
    result: "measured",
    type,
    url: asciiOnly(url, 2000),
    ...(finalUrl !== url ? { redirected_to: asciiOnly(finalUrl, 2000) } : {}),
    status,
    sha256: await sha256hexBytes(bytes),
    length: bytes.byteLength,
    fetched_at: new Date(startedMs).toISOString()
  };
}

// 渡された server card の url を確かめる。合わなければ理由の文 (ASCII)、合えば正規の href (fragment は外す)。
function itemUrlProblem(raw, endpoint) {
  if (typeof raw !== "string" || !raw) return { problem: "mcp_server_card_url must be a non-empty string" };
  let u;
  try { u = new URL(raw); } catch (_e) { return { problem: "mcp_server_card_url is not a URL" }; }
  if (u.protocol !== "https:") return { problem: "mcp_server_card_url must be https" };
  if (u.username || u.password) return { problem: "mcp_server_card_url must not carry credentials" };
  let epOrigin = null;
  try { epOrigin = new URL(endpoint).origin; } catch (_e) { epOrigin = null; }
  if (u.origin !== epOrigin) return { problem: "mcp_server_card_url must be on the same origin as the endpoint (" + asciiOnly(epOrigin, 200) + ")" };
  u.hash = "";
  return { href: u.href };
}

// 中身を上限まで読む。超えたら止める (残りは読まん)。時間は deadline まで。
async function readItemBytes(res, deadline) {
  const cl = res.headers.get("content-length");
  if (cl && /^\d+$/.test(cl) && Number(cl) > ITEM_CAPTURE_MAX_BYTES) {
    try { if (res.body) await res.body.cancel(); } catch (_e) {}
    return { over: "size" };
  }
  if (!res.body) return { bytes: new Uint8Array(0) };
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) return { over: "time" };
      let r;
      try { r = await withTimeout(reader.read(), left); }
      catch (e) {
        if (String(e && e.message) === "timeout") return { over: "time" };
        return { broke: asciiOnly((e && e.message) || e, 120) };
      }
      if (r.done) break;
      n += r.value.byteLength;
      if (n > ITEM_CAPTURE_MAX_BYTES) return { over: "size" };
      parts.push(r.value);
    }
  } finally {
    try { await reader.cancel(); } catch (_e) {}
  }
  const out = new Uint8Array(n);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.byteLength; }
  return { bytes: out };
}

// MCP の server card (渡された url) を 1 回だけ GET する。
async function captureItem(endpoint, pc, itemUrl) {
  const type = ITEM_TYPE_MCP;
  const url = itemUrl || null;
  const no = (reason, status) => itemNotMeasured(type, url, reason, status);
  if (!url) return no("target: no MCP server card url was given; AI Catalog does not fix a path for it and this gate does not guess one");
  const startedMs = Date.now();
  const deadline = startedMs + ITEM_CAPTURE_TIMEOUT_MS;
  const trace = [];
  let res;
  try {
    res = await withTimeout(probeFetch(url, { method: "GET" }, pc, trace), ITEM_CAPTURE_TIMEOUT_MS);
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/gate-side failure/.test(m)) return no("gate-side failure (the gate's own instrument, not a statement about the target): " + m);
    if (m === "timeout") return no("target: no answer within the time limit of " + ITEM_CAPTURE_TIMEOUT_MS + " ms");
    if (e && e.answered === true) return no("target: " + m);
    return no("target: fetch failed: " + m);
  }
  const status = res.status;
  if (status < 200 || status > 299) {
    try { if (res.body) await res.body.cancel(); } catch (_e) {}
    return no("target: the server answered http " + status + ", so there were no item bytes to digest", status);
  }
  const got = await readItemBytes(res, deadline);
  if (got.over === "size") return no("target: the body is larger than the size limit of " + ITEM_CAPTURE_MAX_BYTES + " bytes; reading stopped and nothing was digested", status);
  if (got.over === "time") return no("target: the body did not finish within the time limit of " + ITEM_CAPTURE_TIMEOUT_MS + " ms; nothing was digested", status);
  if (got.broke) return no("target: the body broke off (" + got.broke + "); nothing was digested", status);
  return await captureFromBytes(type, url, status, got.bytes, startedMs, trace);
}

// ---- 相手の card の署名を読む (0.3.4、判定には効かん、detail だけ) ----
// A2A 1.0 §8.4: 署名の対象は「proto の形に写した card(schema 外の鍵は落ち、既定値の欄は省かれる)から signatures を除き、RFC 8785 で並べた bytes」。
// 公式 SDK(@a2a-js/sdk canonicalizeAgentCard = AgentCard.fromJSON/toJSON 往復 + cleanEmpty + JCS)と同じ bytes を出す写しを、ここに schema として書く。
// 同じ bytes が出ることは workers/a2a-card-sign/canon_equiv.test.mjs が公式 SDK と突き合わせて確かめる。
// 0.4.13: securitySchemes / securityRequirements も写す(map、oneof、StringList)。0.4.12 までは「読めん」と言うて verified:null に落としとった。
//   今も「検証できん」と言う形は 1 つだけ: 公式 SDK 自身が投げる形(map の値や repeated message の要素が null)。有効とも無効とも言わん。
//   ついでに写しの粗を公式に揃えた: string は String() で写す(version: 1 は "1")、bool は Boolean() で写す、camel と snake が両方あれば camel が勝つ、
//   repeated の string は null も "null" になる、params は配列でも通す。どれも公式 SDK の実測どおり(canon_equiv に 1 本ずつ置いた)。
const CARD_STRING_LIST = { kind: "message", nullTolerant: true, fields: { list: { kind: "repeated", of: "string" } } };
const CARD_SECURITY_REQUIREMENT = { kind: "message", fields: { schemes: { kind: "map", of: CARD_STRING_LIST } } };
const CARD_SECURITY_REQUIREMENTS = { kind: "repeated", of: CARD_SECURITY_REQUIREMENT };
const CARD_SCOPES = { kind: "map", of: "string" };
// oneof は公式 SDK と同じ順で「最初に置いてある case」を採る(camel が snake より先、apiKey が http より先)。置いてある順やのうて、この表の順や。
const CARD_OAUTH_FLOWS = { kind: "oneof", cases: [
  ["authorizationCode", "authorization_code", { kind: "message", fields: { authorizationUrl: "string", tokenUrl: "string", refreshUrl: "string", scopes: CARD_SCOPES, pkceRequired: "bool" } }],
  ["clientCredentials", "client_credentials", { kind: "message", fields: { tokenUrl: "string", refreshUrl: "string", scopes: CARD_SCOPES } }],
  ["implicit", null, { kind: "message", fields: { authorizationUrl: "string", refreshUrl: "string", scopes: CARD_SCOPES } }],
  ["password", null, { kind: "message", fields: { tokenUrl: "string", refreshUrl: "string", scopes: CARD_SCOPES } }],
  ["deviceCode", "device_code", { kind: "message", fields: { deviceAuthorizationUrl: "string", tokenUrl: "string", refreshUrl: "string", scopes: CARD_SCOPES } }]
] };
const CARD_SECURITY_SCHEME = { kind: "oneof", cases: [
  ["apiKeySecurityScheme", "api_key_security_scheme", { kind: "message", fields: { description: "string", location: "string", name: "string" } }],
  ["httpAuthSecurityScheme", "http_auth_security_scheme", { kind: "message", fields: { description: "string", scheme: "string", bearerFormat: "string" } }],
  ["oauth2SecurityScheme", "oauth2_security_scheme", { kind: "message", fields: { description: "string", flows: CARD_OAUTH_FLOWS, oauth2MetadataUrl: "string" } }],
  ["openIdConnectSecurityScheme", "open_id_connect_security_scheme", { kind: "message", fields: { description: "string", openIdConnectUrl: "string" } }],
  ["mtlsSecurityScheme", "mtls_security_scheme", { kind: "message", fields: { description: "string" } }]
] };
const CARD_SCHEMA = {
  kind: "message",
  fields: {
    name: "string", description: "string", version: "string", documentationUrl: "string", iconUrl: "string",
    supportedInterfaces: { kind: "repeated", of: { kind: "message", fields: { url: "string", protocolBinding: "string", tenant: "string", protocolVersion: "string" } } },
    provider: { kind: "message", fields: { url: "string", organization: "string" } },
    capabilities: { kind: "message", fields: {
      streaming: "obool", pushNotifications: "obool", extendedAgentCard: "obool",
      extensions: { kind: "repeated", of: { kind: "message", fields: { uri: "string", description: "string", required: "bool", params: "struct" } } }
    } },
    securitySchemes: { kind: "map", of: CARD_SECURITY_SCHEME },
    securityRequirements: CARD_SECURITY_REQUIREMENTS,
    defaultInputModes: { kind: "repeated", of: "string" }, defaultOutputModes: { kind: "repeated", of: "string" },
    skills: { kind: "repeated", of: { kind: "message", fields: {
      id: "string", name: "string", description: "string",
      tags: { kind: "repeated", of: "string" }, examples: { kind: "repeated", of: "string" },
      inputModes: { kind: "repeated", of: "string" }, outputModes: { kind: "repeated", of: "string" },
      securityRequirements: CARD_SECURITY_REQUIREMENTS
    } } }
  }
};
// 公式 SDK が snake_case でも読む鍵。camel と snake が両方あれば camel(公式の isSet の順)。
const CARD_SNAKE = { supported_interfaces: "supportedInterfaces", documentation_url: "documentationUrl", icon_url: "iconUrl", protocol_binding: "protocolBinding", protocol_version: "protocolVersion", push_notifications: "pushNotifications", extended_agent_card: "extendedAgentCard", default_input_modes: "defaultInputModes", default_output_modes: "defaultOutputModes", input_modes: "inputModes", output_modes: "outputModes", security_schemes: "securitySchemes", security_requirements: "securityRequirements", bearer_format: "bearerFormat", oauth2_metadata_url: "oauth2MetadataUrl", open_id_connect_url: "openIdConnectUrl", authorization_url: "authorizationUrl", token_url: "tokenUrl", refresh_url: "refreshUrl", pkce_required: "pkceRequired", device_authorization_url: "deviceAuthorizationUrl" };
const CARD_CAMEL_TO_SNAKE = Object.fromEntries(Object.entries(CARD_SNAKE).map(([s, c]) => [c, s]));
// proto3 の JSON 写し(ts-proto toJSON、公式 SDK が使う物)の規則、実測で確かめた分:
//   string は isSet なら String() で写し、"" は省く(REQUIRED でも)。bool(非 optional、required / pkceRequired)は Boolean() で写し false を省く。
//   optional bool(streaming / pushNotifications / extendedAgentCard)は書いてあれば Boolean() で写し、true も false も残す。
//   message は空になったら省く(capabilities: {} は消える)。repeated は空なら省く。map は空なら省く。oneof は最初に置いてある case だけ。
//   repeated と map の string は String() 一律(null は "null")。repeated と map の message は要素が null なら公式 SDK が投げる(StringList だけ投げん)。
//   Struct(params)は再帰的に null / "" / {} / [] を落とし、false と 0 は残し、数は JS の数の書き方(1e+21、-0 は 0)。配列でも通す。
function pruneStruct(v) {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string") return v === "" ? undefined : v;
  if (typeof v === "number") return Number.isFinite(v) ? (v === 0 ? 0 : v) : undefined;
  if (typeof v === "boolean") return v;
  if (Array.isArray(v)) { const out = v.map(pruneStruct).filter((x) => x !== undefined); return out.length ? out : undefined; }
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) { const x = pruneStruct(v[k]); if (x !== undefined) setOwn(out, k, x); }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}
const cardIsSet = (v) => v !== null && v !== undefined;
const cardIsObj = (v) => typeof v === "object" && v !== null;
// 欄が「置いてある」か。公式 SDK の fromJSON がその欄を読む条件そのまま(string/bool/message/oneof は isSet、repeated は Array.isArray、map と struct は isObject)。
function cardPresent(v, schema) {
  if (schema === "struct") return cardIsObj(v);
  if (typeof schema === "string") return cardIsSet(v);
  if (schema.kind === "repeated") return Array.isArray(v);
  if (schema.kind === "map") return cardIsObj(v);
  return cardIsSet(v);
}
const cardStr = (v) => { const s = String(v); return s === "" ? undefined : s; };
function cardProject(value, schema, problems, where) {
  if (schema === "string") return cardStr(value);
  if (schema === "bool") return Boolean(value) ? true : undefined;
  if (schema === "obool") return Boolean(value);
  if (schema === "struct") return pruneStruct(value);
  if (schema.kind === "repeated") {
    const out = [];
    for (const v of value) {
      let p;
      if (schema.of === "string") p = cardStr(v);
      else if (!cardIsSet(v)) { if (!schema.of.nullTolerant) problems.push("null element in " + where + ": the official SDK canonicalizer throws on this card"); continue; }
      else p = cardProject(v, schema.of, problems, where + "[]");
      if (p !== undefined) out.push(p);
    }
    return out.length ? out : undefined;
  }
  if (schema.kind === "map") {
    const out = {};
    for (const k of Object.keys(value)) {
      const v = value[k];
      let p;
      if (schema.of === "string") p = cardStr(v);
      else if (!cardIsSet(v)) { if (!schema.of.nullTolerant) problems.push("null value at " + where + "." + k + ": the official SDK canonicalizer throws on this card"); continue; }
      else p = cardProject(v, schema.of, problems, where + "." + k);
      if (p !== undefined) setOwn(out, k, p);
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (schema.kind === "oneof") {
    if (!cardIsObj(value)) return undefined;
    for (const [camel, snake, sub] of schema.cases) {
      const raw = cardIsSet(value[camel]) ? value[camel] : (snake && cardIsSet(value[snake]) ? value[snake] : undefined);
      if (raw === undefined) continue;
      const v = cardProject(raw, sub, problems, where + "." + camel);
      return v === undefined ? undefined : { [camel]: v };
    }
    return undefined;
  }
  if (schema.kind === "message") {
    if (!cardIsObj(value)) return undefined;
    const out = {};
    for (const key of Object.keys(schema.fields)) {
      const f = schema.fields[key];
      const snake = CARD_CAMEL_TO_SNAKE[key];
      let raw;
      if (cardPresent(value[key], f)) raw = value[key];
      else if (snake && cardPresent(value[snake], f)) raw = value[snake];
      else continue;
      const v = cardProject(raw, f, problems, where + "." + key);
      if (v !== undefined) setOwn(out, key, v);
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}
function jcs(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(jcs).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
}
export function cardSignatureCanonical(card) {
  const problems = [];
  const bare = copyWithout(card, ["signatures"]);
  const projected = cardProject(bare, CARD_SCHEMA, problems, "card") || {};
  return { canonical: jcs(projected), unsupported: problems.length ? problems : null };
}
function b64urlToBytes(s) {
  const b = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "===".slice((b.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes) {
  let bin = ""; for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function verifyCardSignatures(card, origin, pc, cardText) {
  const sigs = Array.isArray(card && card.signatures) ? card.signatures : [];
  if (!sigs.length) return { present: 0, verified: null, reason: "card carries no signatures (A2A 1.0 §8.4 is optional)" };
  // 0.4.26. JSON.parse は __proto__ という名の欄を欄として残すが、欄を out[k] = v や Object.assign で写す読み手はそれを落とす。
  // 同じ card が読み手によって 2 つの物になるので、どちらの形でも「署名は有効」と言わない。
  const protoAt = protoMemberPath(card);
  if (protoAt) return { present: sigs.length, verified: false, reason: PROTO_CARD_REASON, proto_member_at: protoAt, signatures: [] };
  // 0.4.26. double が丸める数 (9007199254740993 など) を持つ card も同じ。丸めた後の値で検証すると、字の違う 2 枚の card が 1 つの署名で通る。
  // 条件 2 (公開されとる、形が整うとる) には効かん。本文を渡されん呼び方 (証人) は、渡す側が先に見る。
  const rounded = typeof cardText === "string" ? exactProblem(cardText) : null;
  if (rounded) return { present: sigs.length, verified: false, reason: notOneReading("the agent-card", rounded), signatures: [] };
  const { canonical, unsupported } = cardSignatureCanonical(card);
  if (unsupported) return { present: sigs.length, verified: null, reason: "unverifiable by this gate: " + unsupported[0] + " (the official SDK canonicalizer rejects this card, so no canonical form exists to check the signature against; nothing is said about validity)" };
  const canonical_sha256 = await sha256hex(canonical);
  const payloadB64 = bytesToB64url(new TextEncoder().encode(canonical));
  // 0.4.15. 素の RFC 8785 流(配られた card そのもの、signatures 抜き、射影なし)でも試す。野には 2 流儀ある:
  // A2A 1.0 §8.4 の proto 射影 + RFC 8785(公式 SDK)と、配信バイトへそのまま RFC 8785 を掛ける流儀(仕様を素直に読む検証器、sign_lib の plain)。
  // 以前は前者しか試さんかったので、2 本署名の card(扉自身と KIRA)を測ると plain の方を「署名後に書き換えられた」と記録しとった。事実と違う。
  const bareServed = copyWithout(card, ["signatures"]);
  const plainCanonical = jcs(bareServed);
  const plain_canonical_sha256 = await sha256hex(plainCanonical);
  const plainPayloadB64 = bytesToB64url(new TextEncoder().encode(plainCanonical));
  const results = [];
  for (const sig of sigs.slice(0, 3)) {
    const r = { kid: null, jku: null, alg: null, verified: null, canonical: null, reason: null };
    try {
      if (!sig || typeof sig.protected !== "string" || typeof sig.signature !== "string") throw Object.assign(new Error("signature entry is not {protected, signature}"), { soft: true });
      const hdrText = new TextDecoder().decode(b64urlToBytes(sig.protected));
      const hdr = JSON.parse(hdrText);
      const hdrProblem = exactProblem(hdrText);
      if (hdrProblem) throw Object.assign(new Error(notOneReading("the protected header", hdrProblem)), { soft: true });
      r.alg = hdr.alg || null; r.kid = typeof hdr.kid === "string" ? hdr.kid : null; r.jku = typeof hdr.jku === "string" ? hdr.jku : (origin + "/.well-known/jwks.json");
      // 0.4.5. 鍵の場所が相手のドメインの下かどうかは、alg や kid で落ちた行にも要る事実や。
      // 0.4.4 では https の検査の後にしか立てとらんかったので、落ちた行では undefined のままやった。
      try { r.jku_same_host = new URL(r.jku).host === new URL(origin).host; } catch (_e) { r.jku_same_host = null; }
      if (hdr.alg !== "ES256") { r.reason = "alg " + String(hdr.alg) + " not supported by this gate (ES256 only)"; results.push(r); continue; }
      if (!r.kid) { r.reason = "protected header has no kid"; r.verified = false; results.push(r); continue; }
      if (!/^https:\/\//.test(r.jku)) { r.reason = "jku is not https"; r.verified = false; results.push(r); continue; }
      const res = await withTimeout(probeFetch(r.jku, undefined, pc), CONFIG.timeout_ms);
      if (!res.ok) { r.reason = "jwks not readable (http " + res.status + ")"; results.push(r); continue; }
      let jwks, jwksText; try { jwksText = await res.text(); jwks = JSON.parse(jwksText); } catch (_e) { r.reason = "jwks is not JSON"; results.push(r); continue; }
      const jwksProblem = exactProblem(jwksText);
      if (jwksProblem) { r.reason = notOneReading("the jwks", jwksProblem); r.verified = false; results.push(r); continue; }
      const key = (jwks && Array.isArray(jwks.keys) ? jwks.keys : []).find((k) => k && k.kid === r.kid);
      if (!key) { r.reason = "kid not found in jwks"; r.verified = false; results.push(r); continue; }
      if (key.kty !== "EC" || key.crv !== "P-256" || typeof key.x !== "string" || typeof key.y !== "string") { r.reason = "jwk is not an EC P-256 public key"; r.verified = false; results.push(r); continue; }
      const pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const sigBytes = b64urlToBytes(sig.signature);
      let ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sigBytes, new TextEncoder().encode(sig.protected + "." + payloadB64));
      if (ok) r.canonical = "a2a-1.0-proto";
      else {
        ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sigBytes, new TextEncoder().encode(sig.protected + "." + plainPayloadB64));
        if (ok) r.canonical = "rfc8785-served";
      }
      r.verified = !!ok;
      r.reason = r.canonical === "a2a-1.0-proto" ? "signature verifies over the RFC 8785 canonical card (schema fields only; fields outside the A2A 1.0 schema are not covered)"
        : r.canonical === "rfc8785-served" ? "signature verifies over RFC 8785 of the card exactly as served, signatures removed (every served field is covered, including fields outside the A2A 1.0 schema)"
        : "signature does not verify over either canonical form (the A2A 1.0 section 8.4 proto projection, or RFC 8785 of the card as served): the card was changed after signing, or was signed over some other form";
    } catch (e) {
      if (e && e.soft) { r.verified = false; r.reason = e.message; }
      else if (/gate-side failure/.test(String(e && e.message))) { r.reason = "not measured: " + e.message; }
      else { r.reason = "jwks fetch failed: " + String(e && e.message || e); }
    }
    results.push(r);
  }
  const anyTrue = results.some((x) => x.verified === true);
  const anyFalse = results.some((x) => x.verified === false);
  return { present: sigs.length, verified: anyTrue ? true : (anyFalse ? false : null), canonical_sha256, plain_canonical_sha256, signatures: results };
}

// ---- 条件3. 報酬構造の開示 ----
// 内容は審査しない。開示していないという選択肢だけを消す。
const PAID_BY = ["buyer", "seller", "referral", "advertising", "subscription", "public", "other"];

function checkCompensation(card) {
  if (!card) return { pass: false, reason: "no agent-card, cannot read compensation", detail: {} };
  // 0.3.2. 置き場所は二つ: top-level の compensation と、capabilities.extensions[uri = CONDUCT_EXT_URI].params.compensation。
  // どちらか一つが整っていれば通す。両方あれば 5 鍵が一致せねばならん。無ければ落ちる(0.2.0 以来変わらず)。
  const expected_shape = { paid_by: PAID_BY, referral_fee: "boolean", listing_fee: "boolean", success_fee_pct: "number", disclosure_url: "string" };
  const locations = ["compensation", "capabilities.extensions[uri=" + CONDUCT_EXT_URI + "].params.compensation", "capabilities.extensions[uri=" + CONDUCT_EXT_PERMANENT_ID + "].params.compensation (0.4.3, the same extension declared under its permanent identifier)"];
  const decls = [];
  if (card.compensation !== undefined) decls.push({ where: "top_level", c: card.compensation });
  for (const e of conductExtDeclarations(card)) {
    const p = e.params && typeof e.params === "object" && !Array.isArray(e.params) ? e.params : null;
    // 0.4.3. 正規の URI と永続識別子は同じ拡張。どっちで書かれたかは where と uri に残す。
    decls.push({ where: e.uri === CONDUCT_EXT_URI ? "extension" : "extension_permanent_id", uri: e.uri, c: p ? p.compensation : undefined });
  }
  const declaredUris = decls.filter((d) => d.uri).map((d) => d.uri);
  const extIdentifier = declaredUris.length ? { declared: declaredUris, forms: declaredUris.map(conductExtUriForm), identifier: CONDUCT_EXT_URI, note: declaredUris.every((u) => u === CONDUCT_EXT_URI) ? "declared under the canonical string" : "declared under the w3id.org permanent identifier, which 302 redirects to the canonical string; both are read as this extension since 0.4.3 and the identifier of v1 is unchanged. The redirect was not followed while checking." } : null;
  if (!decls.length) {
    return {
      pass: false,
      reason: "compensation block not declared in agent-card (neither location)",
      detail: { expected_shape, locations, extension_identifier: extIdentifier, accepted_extension_uris: CONDUCT_EXT_URIS }
    };
  }
  for (const d of decls) {
    if (!d.c || typeof d.c !== "object" || Array.isArray(d.c)) {
      return { pass: false, reason: "compensation block at " + d.where + " is not an object", detail: { expected_shape, locations, location: d.where, extension_identifier: extIdentifier } };
    }
  }
  const c = decls[0].c;
  for (const d of decls.slice(1)) {
    if (!compensationEqual(c, d.c)) {
      return { pass: false, reason: "two compensation declarations disagree (" + decls[0].where + " vs " + d.where + "): a disclosure that says two things is not a disclosure", detail: { locations, declared_at: decls.map((x) => x.where), extension_identifier: extIdentifier } };
    }
  }
  // 0.4.3. where は 3 種類になった(top_level / extension / extension_permanent_id)。
  // location の意味は今までどおり「top-level か、拡張か、両方か」。綴りの違いで both には落とさん。
  const family = (w) => (w === "top_level" ? "top_level" : "extension");
  const fams = [...new Set(decls.map((d) => family(d.where)))];
  const location = fams.length === 1 ? fams[0] : "both";
  if (!PAID_BY.includes(c.paid_by)) {
    return { pass: false, reason: "compensation.paid_by must be one of: " + PAID_BY.join(", "), detail: { got: c.paid_by } };
  }
  if (typeof c.referral_fee !== "boolean" || typeof c.listing_fee !== "boolean") {
    return { pass: false, reason: "compensation.referral_fee and listing_fee must be boolean", detail: {} };
  }
  // 0.2.2. 宣言するなら機械可読な型で。旧実装は success_fee_pct:"see website" を黙って null にして通し、
  // 開示していないのと同じ記録を verified に載せていた(redteam: comp_success_fee_string / _nan / _out_of_range /
  // comp_disclosure_url_object)。内容は審査しない。形だけを見る。
  if (c.success_fee_pct !== undefined && (typeof c.success_fee_pct !== "number" || !Number.isFinite(c.success_fee_pct) || c.success_fee_pct < 0 || c.success_fee_pct > 100)) {
    return { pass: false, reason: "compensation.success_fee_pct, when declared, must be a number between 0 and 100", detail: { got: c.success_fee_pct === undefined ? null : c.success_fee_pct } };
  }
  if (c.disclosure_url !== undefined && c.disclosure_url !== null && typeof c.disclosure_url !== "string") {
    return { pass: false, reason: "compensation.disclosure_url, when declared, must be a string", detail: {} };
  }
  const detail = {
    extension_identifier: extIdentifier,
    paid_by: c.paid_by,
    referral_fee: c.referral_fee,
    listing_fee: c.listing_fee,
    success_fee_pct: typeof c.success_fee_pct === "number" ? c.success_fee_pct : null,
    disclosure_url: c.disclosure_url || null
  };
  // 自己矛盾は合否を変えない(内容は審査しないという約束)。ただし読者に見えるように書く。
  if (c.paid_by === "referral" && c.referral_fee === false) {
    detail.consistency_note = "paid_by is referral while referral_fee is false: the declaration contradicts itself. Not judged here; published so a reader can see it.";
  }
  detail.location = location;
  return {
    pass: true,
    reason: "compensation structure declared",
    detail: detail
  };
}

// ---- 条件4. 数値主張の再計算可能性(決定論性) ----
// 同じ入力を複数回投げ、返る内容が一致するかを実測する。
async function checkDeterminism(endpoint, toolNames, allowToolCall, coord, pc, client) {
  // 0.2.2. 引数は「呼べるツール名の配列」。旧実装は先頭1本の名前だった。
  const names = Array.isArray(toolNames) ? toolNames.filter((n) => typeof n === "string" && n) : (toolNames ? [toolNames] : []);
  const toolName = names[0] || null;
  // 既定ではツールを呼ばない。決定論性を測るには相手のツールを実行する必要があり、
  // 先頭のツールが破壊的な操作である可能性がある。所有者の明示的な同意なしには触らない。
  if (!allowToolCall) {
    return {
      pass: false,
      measured: false,
      reason:
        "not measured: measuring determinism requires calling one of your tools, and this gate " +
        "does not call tools on a server without the owner's consent. The first tool listed may " +
        "be destructive. To have this condition measured, publish " + CONSENT_WELL_KNOWN_PATH + " on the origin " +
        "with {\"allow_tool_call\": true}; a request field alone is not proof of ownership.",
      detail: {
        consent_required: true,
        how_to_measure: "publish " + CONSENT_WELL_KNOWN_PATH + ' with {"allow_tool_call": true} on your origin, then POST /check {"endpoint":"https://your-server/mcp"}',
        tool_that_would_be_called: toolName || null
      }
    };
  }
  if (!toolName) return { pass: false, reason: "no tool available to test", detail: {} };
  // 0.2.2. error 応答(JSON-RPC error / result.isError:true)を2回受け取って「同一」と数えていた
  // (redteam: determinism_error_echo / determinism_isError_echo)。引数不足のエラーを2回返すだけの相手が
  // verified になる。error は出力ではない。測定にならない。別のツールを最大 determinism_tool_tries 本まで試し、
  // どれも error なら「測れなかった」と書く(pending)。測ったのが N本中1本であることと選び方も開示する。
  const tried = [];
  // 0.3.0. 順番を決めるのが server やった間、server は自分の一番ええ tool を先頭に置けた。
  // 導出できる窓では、辞書順に並べた集合から扉が導いた順に測る。並べ替えでは steer できん。
  let order = names, selection;
  if (coord && coord.derived) {
    try { order = await nenrin.toolOrder(coord.seed, endpoint, coord.window_id, names); } catch (e) { order = names; }
    selection = "derived: the tool order is HMAC-SHA256 derived over the lexicographically sorted tool names, keyed by a salt the gate committed to before this window and bound to a Bitcoin block. The server cannot steer the pick by reordering its own tools/list. Up to " +
      CONFIG.determinism_tool_tries + " tools are tried in that derived order.";
  } else {
    selection = "first well-formed tool (in the server's own tools/list order) that answers empty arguments without an error; up to " +
      CONFIG.determinism_tool_tries + " tools are tried. The server chooses its own order, so this measures one tool the server put first, not the whole surface.";
  }
  const candidates = order.slice(0, CONFIG.determinism_tool_tries);
  for (const name of candidates) {
    const outs = [];
    let errored = null;
    for (let i = 0; i < CONFIG.determinism_runs; i++) {
      let r;
      try {
        r = await rpcCall(endpoint, "tools/call", { name: name, arguments: {} }, pc, client);
      } catch (e) {
        return { pass: false, reason: "tools/call failed: " + e.message + mcpHowCalled(client), detail: { tool: name, tried: tried } };
      }
      if (r && r.error) { errored = "JSON-RPC error: " + String((r.error && r.error.message) || JSON.stringify(r.error)).slice(0, 60); break; }
      if (r && r.result && r.result.isError === true) { errored = "result.isError true"; break; }
      // 0.4.24. 要求の id は呼びごとに替わる (同じ session の中で id を使い回さない、仕様の決め)。content の無い答えは答え全体を比べるので、
      // 扉が替えた id で「出力が変わった」と書かないよう、比べる時だけ id を外す。0.4.22 までは id が毎回 1 で、比べる中身は同じ。
      outs.push(JSON.stringify((r && r.result && r.result.content) || ((r && typeof r === "object" && !Array.isArray(r)) ? { ...r, id: null } : r)));
    }
    if (errored) { tried.push({ tool: name, outcome: "error response, not a measurement (" + errored + ")" }); continue; }
    const same = outs.every((o) => o === outs[0]);
    tried.push({ tool: name, outcome: same ? "identical across " + CONFIG.determinism_runs + " runs" : "output changed between runs" });
    return {
      pass: same,
      reason: same
        ? "identical input returned identical output across " + CONFIG.determinism_runs + " runs"
        : "output changed between identical runs (not usable as a fixed reference)",
      detail: { tool: name, runs: CONFIG.determinism_runs, identical: same, tried: tried,
        tools_measured: 1, tools_unmeasured: Math.max(0, names.length - 1), selection: selection }
    };
  }
  return {
    pass: false,
    measured: false,
    reason: "not measured: every tool tried (" + tried.length + " of " + names.length + ") answered empty arguments with an error, so there was no output to compare. An error echo is not a measurement of determinism.",
    detail: { tried: tried, tools_measured: 0, tools_unmeasured: names.length, selection: selection }
  };
}

// ---- 判定の組み立て ----
// 0.4.22. pc は測る呼びの文脈 (上の HTTP_PROBE の注)。HTTP の入口からは省いてよい (http)、掃引は自分の pc を渡す。
async function runCheck(endpoint, allowToolCall, consentBasis, consentSource, consentLookup, coord, pcIn, opts) {
  const pc = pcIn || HTTP_PROBE;
  // 0.4.25. opts.mcp_server_card_url は POST /check から来る (確かめ済みの href)。掃引は渡さん。
  const started = new Date().toISOString();
  const results = {};

  // 0.4.24. 1 回の測定の間、MCP の session と版を持ち回る。測り終えたら閉じ、どう呼んだかを detail.client に書く。
  const mcp = mcpClient(endpoint, pc);
  results.mcp_endpoint = await checkMcp(endpoint, pc, mcp);
  const cardRes = await checkAgentCard(endpoint, pc);
  results.agent_card = { pass: cardRes.pass, transport: cardRes.transport === true, ...(cardRes.gate_side === true ? { gate_side: true, measured: false } : {}), reason: cardRes.reason, detail: cardRes.detail };
  // カードが「取れなかった」のが中継故障なら、開示の有無も分かっていない。落ちた顔をさせない。
  results.compensation_disclosure = cardRes.gate_side === true
    ? { pass: false, gate_side: true, measured: false, reason: "not measured: the agent card could not be fetched because the gate's relay path was unavailable, so whether compensation is disclosed is unknown" }
    : checkCompensation(cardRes.card);
  // 0.4.25. 項目の url の byte (判定には効かん、上の item_capture の注)。MCP の server card の url が渡された時だけ、それを 1 回 GET する。
  // 渡されん時 (掃引は常にこれ) は、条件 2 が agent card を取った同じ 1 回の GET の byte から取る。
  const itemCapture = (opts && opts.mcp_server_card_url)
    ? await captureItem(endpoint, pc, opts.mcp_server_card_url)
    : (cardRes.capture || itemNotMeasured(ITEM_TYPE_A2A, null, "target: no capture was made"));

  // 0.2.2. 決定論性は「呼べるツール」の列から測る(殻のツールは除外済み)。
  const firstTool = results.mcp_endpoint.detail && Array.isArray(results.mcp_endpoint.detail.callable_tools)
    ? results.mcp_endpoint.detail.callable_tools
    : (results.mcp_endpoint.detail && results.mcp_endpoint.detail.tools ? results.mcp_endpoint.detail.tools.slice(0, 1) : null);
  // 2026-08-19 patch52. MCPが測れていないなら、ツールが無いのではなく見ていない。
  // "no tool available to test" は、探した上で無かったときの文言。
  // 探していないのに無いと書くのは、8/19 に verify-event の tags で直したのと同じ形。
  results.determinism = results.mcp_endpoint.gate_side === true
    ? { pass: false, gate_side: true, measured: false, reason: "not measured: the tool list could not be read because the gate's relay path was unavailable, so there was nothing to test determinism against" }
    : await checkDeterminism(endpoint, firstTool, allowToolCall === true, coord, pc, mcp);
  await mcpClose(mcp);
  if (results.mcp_endpoint.gate_side !== true) {
    results.mcp_endpoint.detail = { ...(results.mcp_endpoint.detail || {}), client: mcpClientBlock(mcp) };
  }

  const passed = Object.values(results).every((r) => r.pass);
  // gate-side = こちらの測定装置の故障。unreachable(相手に届かない)と混ぜない。
  const gateSide = Object.values(results).some((r) => r && r.gate_side === true);
  // 「届かなかった」と「届いた上で条件を満たさない」は別の事実。
  // fail-closed は変えない。緑にはしない。ただし理由の書き分けはする。
  const unreachable = Object.values(results).some((r) => r && r.transport === true);

  const record = {
    gate: "MCP Verification Gate",
    gate_version: CONFIG.version,
    gate_commit: gateCommit(),
    endpoint: endpoint,
    checked_at: started,
    reachable: gateSide ? null : !unreachable,
    status: passed ? CONFIG.tier_pass : ((unreachable || gateSide) ? CONFIG.tier_held : CONFIG.tier_fail),
    scope_note:
      "This gate verifies conformance and disclosure only. It does NOT verify that any price " +
      "or figure returned by the server is correct. Price validation is a separate, paid tier " +
      "and is currently available for Japanese construction only. By default this gate calls no " +
      "tools on the server being checked, so determinism is reported as not measured rather than " +
      "guessed. The owner of a server has it measured by publishing " + CONSENT_WELL_KNOWN_PATH + " with allow_tool_call true.",
    tools_called: allowToolCall === true ? "one tool, twice, with empty arguments, by consent" : "none",
    // 0.3.0. 測る日と測る tool をどう決めたか。全部が扉の導いた出力で、対象が渡した入力は 1 つも無い。
    // 導出できんかった窓は derived:false と、旧規則に落ちたことを書く。黙って落ちん。
    coordinate_derivation: await nenrin.derivationBlock(coord, endpoint, firstTool || []),
    // 0.2.2. 同意の根拠を判定に載せる。/check の allow_tool_call は要求者の申告であって、所有者の証明ではない。
    consent_basis: allowToolCall === true
      ? (consentBasis || "asserted by the requester via allow_tool_call; not proven to be the owner")
      : "no consent given; no tool was called",
    // 0.2.4. 同意の出どころ。operator_list(扉のソース、公開)/ well_known(origin のファイル、所有の証明)/
    // requester(申告、証明ではない)/ none。掃引に使えるのは前の 2 つだけ。
    consent_source: allowToolCall === true ? (consentSource || "requester") : "none",
    ...(consentLookup && consentLookup.consent !== true ? {
      consent_lookup: {
        well_known: consentLookup.url || null,
        result: consentLookup.reason || null,
        how_to_consent: "Publish " + CONSENT_WELL_KNOWN_PATH + " on the origin with {\"allow_tool_call\": true} (optionally \"endpoints\": [exact endpoint URLs]). " +
          "Only the owner of the origin can place a file there, so the gate treats it as consent, measures determinism on the register with it, and records where it read it."
      }
    } : {}),
    probed_via: probeVia(endpoint, pc),
    // 0.4.23. どこで測ったか。hash を取るバイトの中に置く (後から付け替えられない)。platform と origin は env から、既定は cloudflare と扉の origin。
    measured_from: measuredFrom(),
    // 0.4.25. 項目の url の byte の sha256 と長さと時刻。0.4.25 からの記録にだけある。hash を取るバイトの中に置く。
    item_capture: itemCapture,
    ...(gateSide ? {
      measurement_note:
        "This measurement did not happen. The gate's own relay path was unavailable, so nothing in " +
        "this record says anything about the target. reachable is null rather than false for exactly " +
        "that reason: an instrument failure is not a statement about the thing it failed to measure."
    } : {}),
    checks: results
  };

  // 条件06 は合否ではなく開示測定。checks の外に置く(passed に触れない)。sha を取る前に
  // 挿入するので、新しい verdict はこの値ごと自己整合し、verify_verdict でも一致する。
  const _avf = record.checks.mcp_endpoint && record.checks.mcp_endpoint.detail
    ? record.checks.mcp_endpoint.detail.absence_vs_failure : null;
  if (_avf) {
    delete record.checks.mcp_endpoint.detail.absence_vs_failure;
    record.absence_vs_failure = _avf;
  } else {
    record.absence_vs_failure = {
      condition: "06",
      measured: false,
      reason: "the tool list could not be read, so the contract was not measured. This is NOT a statement that the server cannot distinguish the two ,  only that the gate did not see."
    };
  }

  // 条件07 正規化適合。これも合否ではなく開示測定で、checks の外に置く(passed に触れない)。
  // 2026-08-23、実装より先に「この条件で行が赤くなることはない」と公開した。約束が先にあるので守る。
  // 測っているのは相手の行儀ではなく、我々以外の誰かがこの表面を検算できるかどうか。
  // 正規化できない表面には第三者が再現できる指紋が無く、黙って書き換えられても作った本人以外は気づけない。
  const _surf = record.checks.mcp_endpoint && record.checks.mcp_endpoint.detail
    ? record.checks.mcp_endpoint.detail.surface : null;
  if (_surf) {
    const refused = _surf.canonicalization === "refused";
    record.canonicalization = {
      condition: "07",
      question: "Can an independent party recompute the fingerprint of this server's declared surface, byte for byte, without us?",
      method: "RFC 8785 (JCS). The tool manifest from tools/list is canonicalized and hashed. Nothing is executed, and nothing about the content is judged.",
      measured: true,
      canonicalizable: !refused,
      scheme: _surf.canonicalization || null,
      unsafe_integer_scan: _surf.unsafe_integer_scan || null,
      verdict: null,
      verdict_note:
        "A disclosed measurement, not a pass or fail. It never turns a row red. This gate published that " +
        "promise on 2026-08-23, before the condition was implemented, and is keeping it.",
      gate_self_conformance: {
        vectors: 13,
        passing: 13,
        measured_at: "2026-08-23",
        measured_against: "npm canonicalize@2.0.0, an independent RFC 8785 implementation",
        first_result: "11 of 12 before the fix. The vector we failed produced a hash over a value we had silently altered.",
        published: CONFORMANCE_URL
      },
      retracted_limitation:
        "On the morning of 2026-08-23 this gate published, here and on its own site, that an integer past " +
        "2^53 is rounded inside JSON.parse before the gate can see it and that the case was therefore " +
        "undetectable in JavaScript. That was wrong, and it was wrong in the comfortable direction: it " +
        "excused us. The source text is available to a JSON.parse reviver, so the rounding is detectable " +
        "after all. It is now detected, and a surface carrying such a literal has its fingerprint withheld " +
        "rather than published. The false claim is left on the record instead of being deleted."
    };
    if (refused) record.canonicalization.refusal_note = _surf.canonicalization_note || null;
  } else {
    record.canonicalization = {
      condition: "07",
      measured: false,
      reason:
        "the tool list could not be read, so there was no declared surface to canonicalize. This is NOT a " +
        "statement that the surface cannot be canonicalized, only that the gate did not see it."
    };
  }

  // 0.4.0 (2026-09-07). 判定が「何を証明して、何を証明しとらんか」を、散文やなく欄で持つ。
  // 証人記録(conduct-v1.1)に同じ欄を必須にした日に、運営者の判定にも同じ欄を入れる。運営者は例外やなく被験者。
  // sha を取る前に入れるので、この 2 欄は再計算の対象であって、後から書き換えられん。
  Object.assign(record, gateDisclaimers(record));

  // 0.4.2. 数値の安全性を、hash を取る前に、記録そのものから測って記録に入れる。
  // 欄は数値を持たんので、入れた後に測り直しても同じ答えになる(不動点)。試験がそれを見張る。
  record.number_safety = numberSafety(record);

  // 条件5. 判定自体が再計算可能であること
  const canonical = JSON.stringify(record);
  record.record_sha256 = await sha256hex(canonical);
  record.recompute_note = RECOMPUTE_NOTE +
    " This gate holds itself to the same standard it applies to applicants.";
  // 0.4.1. hash を取ったバイトそのものを、見えん性質(non-enumerable)で持たせる。JSON.stringify には出ん。
  // 掃引の recordHistory がこれを KV に保存して GET /record/<sha> で配る。再直列化は挟まん。
  try { Object.defineProperty(record, "__canonical", { value: canonical, enumerable: false, writable: false, configurable: true }); } catch (_e) {}

  return record;
}

// 0.4.0. 判定の establishes / does_not_establish。記録そのものから組む(申告は 1 つも使わん)。
// 文は固定の語彙で、同じ記録からは同じ配列が出る。輪と台帳と証人記録に同じ欄がある。
function gateDisclaimers(record) {
  const checks = (record && record.checks) || {};
  const names = Object.keys(checks).sort();
  const passed = names.filter((k) => checks[k] && checks[k].pass === true);
  const failed = names.filter((k) => checks[k] && checks[k].pass !== true && checks[k].measured !== false && checks[k].transport !== true);
  const unmeasured = names.filter((k) => checks[k] && checks[k].measured === false);
  const transport = names.filter((k) => checks[k] && checks[k].transport === true);
  const est = [
    "at " + record.checked_at + " this gate (commit " + record.gate_commit + ", version " + record.gate_version + ") measured " + record.endpoint + " and recorded status " + record.status,
    "conditions passed: " + (passed.length ? passed.join(", ") : "none") + "; conditions failed: " + (failed.length ? failed.join(", ") : "none"),
    "every hash in this record recomputes from the bytes it names, and record_sha256 recomputes from this record with record_sha256 and recompute_note removed"
  ];
  if (record.coordinate_derivation && record.coordinate_derivation.derived === true) {
    est.push("the measurement instant and the tool measured were derived from a committed salt and a Bitcoin block the subject did not choose (coordinate_derivation)");
  }
  const dne = [
    "correctness of any price, figure or answer the server returns",
    "truth of the compensation declaration; only its presence and shape are measured",
    "quality, competence or fitness of the operator or the service",
    "behaviour at instants not measured or from vantages this gate did not use"
  ];
  if (unmeasured.length) dne.push("conditions not measured on this instant: " + unmeasured.join(", ") + " (unmeasured is not failed)");
  if (transport.length) dne.push("anything about the target for conditions the gate's own transport failed on: " + transport.join(", "));
  if (!(record.coordinate_derivation && record.coordinate_derivation.derived === true)) {
    dne.push("that the measurement instant was unpredictable to the subject (coordinate not derived on this instant; the legacy computable schedule applied and is disclosed)");
  }
  // 0.4.4 (2026-09-10). 署名は合否に効かん(0.3.4 のまま)。効くのは「この記録が何を証明するか」。
  // TLS は「取った瞬間」しか押さえん。署名が効くのは持ち出した時と時間が経った時 = 転送に耐える著者性。
  // せやから無署名の card についての行は、この扉の観測に帰属するだけで、運営者は否認できる。そう書く。
  // 0.4.5. 帰属は「verify したか」やなく「相手のドメインの下の鍵で verify したか」で決まる。
  // 他所のホストの鍵で verify しても、その鍵サーバが消えれば帰属は消え、運営者は否認できる。
  // 自ドメインの署名が落ちとる card は、他所の署名が通っても帰属させん。落ちた事実の方が重い。
  const sig = checks.agent_card && checks.agent_card.detail ? checks.agent_card.detail.signature : null;
  if (sig && typeof sig === "object") {
    const list = Array.isArray(sig.signatures) ? sig.signatures : [];
    const hostOf = (u) => { try { return new URL(String(u)).host; } catch (_e) { return "an unnamed key location"; } };
    const ownGood = list.find((x) => x && x.verified === true && x.jku_same_host === true) || null;
    const ownBad = list.find((x) => x && x.verified === false && x.jku_same_host === true) || null;
    const foreignGood = list.find((x) => x && x.verified === true && x.jku_same_host !== true) || null;
    const first = list.find((x) => x && x.verified === true) || list[0] || null;
    if (sig.present === 0) {
      dne.push("that the operator published this card: it carried no signature, so these bytes are attributable to this gate's observation alone and the operator can repudiate them (an unsigned card is permitted and is not a failure)");
    } else if (ownGood && !ownBad) {
      est.push("the agent card was signed with the key at " + (ownGood.jku || "an unnamed key location") + " (kid " + (ownGood.kid || "none") + "), which is served on the agent's own host, and the signature verifies over the canonical card, so what the card declares is attributable to the operator and not only to this gate's observation");
    } else if (ownBad) {
      dne.push("that the operator published this card: a signature whose key is served on the agent's own host (kid " + (ownBad.kid || "none") + ") does not verify (" + (ownBad.reason || "no reason recorded") + ")" + (foreignGood ? ", and the signature that does verify uses a key at " + hostOf(foreignGood.jku) + ", which is a different host from the card" : "") + ", so these bytes remain attributable to this gate's observation alone");
    } else if (foreignGood) {
      dne.push("that the operator published this card: the signature verifies, but against a key served at " + hostOf(foreignGood.jku) + ", which is a different host from the agent card. This gate checked host identity, not who controls each host, so it does not claim on this signature alone that the card is the operator's (a key on a different host is permitted and is not a failure)");
    } else {
      dne.push("that the operator published this card: a signature is present but this gate could not confirm it (" + ((first && first.reason) || sig.reason || "no reason recorded") + "), so these bytes remain attributable to this gate's observation alone");
    }
  }
  return { establishes: est, does_not_establish: dne };
}

// ---- 仕様(機械可読) ----
function spec() {
  return {
    gate: "MCP Verification Gate",
    version: CONFIG.version,
    gate_commit: gateCommit(),
    what_this_verifies: [
      "The server actually exists and speaks MCP",
      "The server publishes an A2A agent card",
      "The server declares who pays it",
      "Identical input returns identical output",
      "This gate's own verdict can be recomputed by anyone"
    ],
    what_this_does_not_verify: [
      "Whether prices or figures returned by the server are correct",
      "Whether the declared compensation structure is truthful (it is published and recorded; false declarations are grounds for revocation)",
      "Quality, competence, or fitness of the underlying business"
    ],
    conditions: {
      mcp_endpoint: "POST /mcp responds to initialize (with a result, not an error) and tools/list with at least one well-formed tool: a non-empty string name and an inputSchema object. Hollow tools are not counted, duplicate names fail, and a tools value that is not an array fails (0.2.2).",
      agent_card: "GET /.well-known/agent-card.json returns a JSON object whose name and description are non-empty strings. Redirects are followed only within the same origin; a redirect to another origin is not a card at this origin (0.2.2).",
      compensation_disclosure: {
        location: "agent-card, top-level key 'compensation', or (0.3.2) the capabilities.extensions[] entry whose uri is " + CONDUCT_EXT_URI + " or (0.4.3) its w3id.org permanent identifier " + CONDUCT_EXT_PERMANENT_ID + ", key params.compensation. The verdict records which of the two strings the card declared, and the redirect is never followed while checking. One well-formed declaration passes. When both are present they must be equal on the five keys, or the condition fails.",
        shape: {
          paid_by: PAID_BY,
          referral_fee: "boolean, required",
          listing_fee: "boolean, required",
          success_fee_pct: "number between 0 and 100, optional; declared with any other type or range, the condition fails (0.2.2)",
          disclosure_url: "string, optional; declared with any other type, the condition fails (0.2.2)"
        },
        note: "Content is not judged. Only the absence of disclosure disqualifies. A self-contradicting declaration (paid_by referral with referral_fee false) still passes and is published with a consistency_note (0.2.2)."
      },
      determinism: "Calling the same tool with the same arguments returns identical content across runs. NOT measured by default: doing so requires executing a tool on the checked server, which this gate will not do without the owner's consent. Consent comes from the owner: a file at /.well-known/mcp-conduct.json on the server's own origin (see well_known_consent below), which is the only basis the scheduled sweep accepts. A requester may assert allow_tool_call on a one-off /check, but an assertion is not proof and never becomes the basis for a row on the public register (0.2.4). An error response (JSON-RPC error or result.isError) is not a measurement: up to " + CONFIG.determinism_tool_tries + " tools are tried in an order this gate derives (see instant_coordinate below), not the server's own, and the verdict discloses which tool was measured, which were tried, and how many were not measured (0.2.2).",
      self_verification: "Every verdict carries a SHA-256 that any third party can recompute"
    },
    reachability: "Any HTTP status, or a non-JSON body, is an answer from the server: reachable stays true and the row goes pending, not held. Only gateway-shaped statuses (502-504, 52x) and transport failures mean held. Redirects to another origin are treated as answered, not followed (0.2.2).",
    consent: "allow_tool_call on /check is asserted by the requester and is not proof of ownership; since 2026-10-08 it calls no tool by itself, and a verdict that received it says so under consent_assertion_ignored. Every verdict states its consent_basis and consent_source. Rows in the public register are measured with tool calls only with proven consent: the operator's published consent list (0.2.2) or a consent file on the endpoint's own origin (0.2.4).",
    establishes_and_does_not_establish: {
      since: "0.4.0",
      what: "Every verdict (and this gate's own /self record) carries two arrays, establishes and does_not_establish, generated from the measurement itself and included in the bytes that record_sha256 hashes. establishes names what was measured: the instant, the commit, the conditions that passed and failed, the hash recipe and the coordinate. does_not_establish names what a passing verdict never means: that answers are correct, that a compensation declaration is true, quality, safety, other instants, other vantages, conditions not measured on this run.",
      why: "A verdict that only lists what passed can be quoted with its caveats dropped; the quote still verifies against the hash. Found in public on 2026-09-07 by a reader of the A2A extension: the 'not judged correct' disclaimer could be removed from a card and conformance still passed. With the two arrays inside the hashed record, a quote without them no longer recomputes.",
      not_a_rule: "The arrays are text and are not conditions. Nothing passes or fails on them. They are the record refusing to be quoted as more than it is."
    },
    lookup: {
      since: "0.4.0",
      route: "GET /register/lookup?endpoint=<https MCP endpoint>",
      what: "One read before connecting: status (verified / pending / declined / unknown), the latest stored verdict's sha, the last published ring's counts (witnesses signed and unsigned, discrepancies, commitments, walked_as_witness, instants by derivation), where the record and the witness intake are, and what the answer does not establish. Cached 24 hours. No score, no rank.",
      unknown: "means no row here. It is never a finding about the endpoint."
    },
    number_safety: {
      since: "0.4.2 (2026-09-09)",
      where: "a number_safety block inside every verdict and inside the gate's own /self record, so it is covered by record_sha256 and cannot be dropped from a quote",
      what: "Two booleans over two lists, generated from the record. parse_safe: no integer here is outside the RFC 7493 (I-JSON) safe range and no value is non-finite, so nothing was destroyed by JSON.parse before any canonicalization code could run. safe_integers_only: stricter, both lists empty, so a compact re-serialization with the keys in the order printed reproduces these bytes in any language at all. unsafe_integers names the values that break parse_safe; non_integer_numbers names the doubles, which runtimes printing the shortest round trip form agree on and runtimes printing a fixed number of digits do not. A verdict that measured a surface normally carries one double, the percentage in absence_vs_failure, so parse_safe true with safe_integers_only false is the ordinary state.",
      why: "An integer past 2^53 is rounded by JSON.parse before any canonicalization runs, and a non-integer double is printed differently by different runtimes. Prose in a recompute recipe cannot prevent either, because the damage happens before the reader reaches the prose. Found in public on 2026-09-09 by Federico Blanco Sanchez-Llanos from the payments side, in an idempotency key that collapsed two different large amounts into one fingerprint.",
      self_applied: "Condition 07 already refuses to publish a fingerprint for a measured surface carrying such an integer. 0.4.2 asks the same question of this gate's own output. The operator is a subject of the rule, not an exception to it.",
      not_a_rule: "A disclosed measurement. Nothing passes or fails on it and no row turns red.",
      the_block_holds_no_number: "By construction the block contains no numeric value, so adding it to the record cannot change the answer it reports."
    },
    record_bytes: {
      since: "0.4.1 (" + RECORD_BYTES_SINCE + ")",
      route: "GET /record/<record_sha256>",
      what: "The exact bytes that record_sha256 hashes, for every scheduled verdict from that date on: the verdict with record_sha256 and recompute_note removed, stored as the string that was hashed and returned without re-serialization. SHA-256 of the body equals the path. History entries, register rows, /is-verified, /register/lookup and the envelope carry record_url pointing here when the bytes exist.",
      why: "Before this, the sha was published but the bytes were not: scheduled measurements were summarised into history and the record itself was dropped, and recompute_url pointed at /history, whose entries have a different shape. A second implementer (SEP-1913, 2026-09-09) tried 1024 serializations of the /is-verified projection and correctly reported that none reproduced the sha. The fault was on this side: the published reference did not name published bytes. Now it does.",
      not_stored: "On-demand POST /check verdicts are returned to the caller and not stored (storing them would let anyone spend this gate's KV write quota). Verdicts before " + RECORD_BYTES_SINCE + " have no stored bytes; their sha stands as issued but names bytes this gate no longer holds, and the gate says so rather than pointing at a summary.",
      recipe_unchanged: "Remove record_sha256 and recompute_note, JSON.stringify in key order, SHA-256. Unchanged since 0.1. What changed is that the object to apply it to is now published."
    },
    instant_coordinate: {
      since: "0.3.0",
      schema: "nenrin-instant-v1",
      production_departures_found_2026_09_06: "Three departures between this text and the deployed code were found on 2026-09-06 by reading worker.js, nenrin_instant.js, verify_beacons.py and /sweep/last: (1) the derivation block was written into every verdict but dropped from every /history entry, so exports were structurally silent on it; (2) beacon agreement was demanded on a height each source computed from its own tip (tip minus 6), so two honest explorers one block apart never agreed, and the first sweep after 0.3.0 (2026-09-05T18:00Z) fell back to the legacy schedule; (3) the salt was created at the sweep and bound to a block mined about an hour earlier, so the salt did not precede the block. All three are fixed in 0.3.5; entries written before 0.3.5 carry no derivation block and the sweeps of 2026-09-05 ran on the legacy rule. Recorded here rather than removed, in the same spirit as the addendum: the operator is a subject of its own rule.",
      defect: "Time is a coordinate. Until 0.2.4 the free tier's measurement day was sha256(endpoint) mod 7, every input public, so the subject could compute the day it would be measured and a shim answering one day in seven earned a full record at one seventh of the cost. The same defect had a second face: determinism measured the first tool in the server's own tools/list order, and the server chose that order.",
      fix: "The measurement day and the tool order are HMAC-SHA256 derived from a salt this gate creates before each 7 day window opens (0.3.5: at the latest during the previous window's first sweep), bound to a Bitcoin block whose header time is at or after the salt's creation. The subject cannot predict them. The gate cannot choose them after the fact, because the commitment is published at /nenrin/window before the block exists. The tool is chosen over the lexicographically sorted name set, so reordering tools/list steers nothing and renaming moves tool_set_sha256.",
      beacon: "One reference height for every source: the second highest tip among the sources that answered, minus 6 (freshness v3.3's quorum tip; with two sources that is min(tip) minus 6), across the block sources that answered (mempool.space, blockstream.info and, since 0.3.5, mempool.emzy.de; the two mempool instances share a codebase, which is a named residual) (0.3.5; until 0.3.4 each source's own tip minus 6 was compared, which failed whenever the explorers were one block apart). The hash at that height must agree between at least two sources and the block's header time must be at or after salt_created_at, or there is no beacon and the legacy computable schedule is used and said so in the verdict, in the sweep record and at /nenrin/window. The first sweep of a window decides derived or legacy for the whole window, so no row is measured twice or skipped by a mid-window switch. This gate cannot sync headers peer to peer, so it records the height and hash it used: anyone holding the chain can falsify a wrong beacon, permanently.",
      in_every_verdict: "coordinate_derivation, and since 0.3.5 in every /history entry (derived, window_id, salt_commitment, salt_created_at, beacon height, hash and header time, day_in_window, tool_set_sha256, or the fallback with its reason_code)",
      window: "/nenrin/window (current, next and previous window: commitment at creation, pinned rule, beacon, salt revealed once the window has closed); /nenrin/window/{window_id} for one window",
      anchoring: "Since 0.4.0 every sweep files the commitment of the next window (and of the current one, if not yet filed) to the JIDEC witness intake as a conduct-v1.1 commitment record (purpose nenrin-instant-commitment-v1: <window_id>, base = the window's page here, so the ring builder does not count it as a witness of any endpoint). The ledger bundles it into the next daily batch and stamps the batch to Bitcoin, so the block height of that batch bounds the salt's creation from above with no trust in this gate. /nenrin/window shows commitment_filed per window: record sha, ledger URL, and whether it was filed before the window opened. Until 0.3.5 the commitment was only published on this gate's own page, which proved nothing to anyone who does not trust this gate; that gap was written in the addendum as future work and is closed here.",
      addendum: "workers/hs-ledger/nenrin/coordinate-v1/NENRIN_COORDINATE_v1_ADDENDUM_instants_v1.md, sha256 c4929b29b6e9f8f2877cc58e3c2e225542a7fe9a1bf805a02374b96750cf4c9f. The defect was published before the fix was written.",
      red_team: "test/redteam_instant.mjs, 40 vectors, and instant_redteam.py, 17 vectors, against two independent implementations of the same rule; test/sweep_coordinate.test.mjs drives a whole sweep against mock explorers and reads the derivation back from /history, /sweep/last and /nenrin/window.",
      limits: "Derivation is fair only inside the surface the subject declared. A tool never listed is never picked: that set is unknown, not absent. A salt is single use per window. This measures conduct, not quality."
    },
    well_known_consent: {
      since: "0.2.4",
      path: CONSENT_WELL_KNOWN_PATH,
      shape: { allow_tool_call: "boolean true, required; nothing else counts", endpoints: "optional array of exact endpoint URLs; when present, only those endpoints are consented", listing: "optional string, since 0.3.1; the exact value \"decline\" means the owner declines measurement: the scheduled sweep skips the endpoint, the register row records owner_declined with a date, and no verdict is produced while the file says so. Removing the value resumes measurement at the next sweep. Anyone can still add a row; only the origin can decline it.", notify: "optional https URL, since 0.4.0 (conduct-v1.1): after every scheduled measurement the gate POSTs a summary there (event measured, status, record_sha256, what changed, establishes, does_not_establish, links). At most once per hour per endpoint, at most " + NOTIFY_MAX_PER_SWEEP + " per sweep (the rest are recorded as deferred), never from an on-demand /check, never to an IP literal, a local name, or this gate's own hosts. The sweep record carries notify_status per row. Notification changes nothing about the verdict.", identity: "optional https URL, since 0.4.0: where the owner says who they are. Copied into readings as declared; never verified by this gate.", witness_policy: "optional object, since 0.4.0: reciprocal true declares that the owner walks back whoever walks them. A declaration; the ring's walked_as_witness column is the fact." },
      why: "Only the owner of an origin can place a file under its /.well-known/. So the file is proof of consent, where a request field is only an assertion. The gate reads it with the same same-origin rules as the agent card, executes nothing from it, and records in the verdict where and when it read it.",
      effect: "Determinism is measured on /check without asserting allow_tool_call, and on every scheduled measurement of the public register. The verdict of a check without consent names this path under consent_lookup.how_to_consent."
    },
    // 0.4.24. 扉がどう MCP の endpoint を呼ぶか。下の correction は CHANGELOG.md の 0.4.24 の段と同じ文。
    mcp_client: {
      since: "0.4.24 (2026-11-06)",
      transport: "Streamable HTTP (MCP 2025-03-26 and later), POST to the stated URL",
      accept: MCP_ACCEPT,
      initialize: "params carry protocolVersion (the newest version in protocol_versions), capabilities {} and clientInfo {name: \"hs-verify-gate\", version: <gate version>}. When the server returns one of protocol_versions, the gate uses it from then on and sends it as MCP-Protocol-Version on every later request.",
      protocol_versions: MCP_PROTOCOL_VERSIONS,
      session: "When the initialize answer carries Mcp-Session-Id, the gate sends it on every later request of the same measurement and closes the session with DELETE at the end. The close never affects the verdict. Through the relay path (the gate's own zone) no response header but content-type comes back, so no session is carried and no DELETE is sent.",
      initialized: "After initialize the gate sends notifications/initialized. 202, 200 and 204 are the expected answers; the status is recorded and never affects the verdict.",
      event_stream: "An answer with content-type text/event-stream is read event by event, and the JSON-RPC response whose id matches the request is taken. Notifications and server requests on the stream are skipped. Limits: " + MCP_SSE_MAX_BYTES + " bytes and the request time limit (" + CONFIG.timeout_ms + " ms). When a limit is reached the gate writes \"could not read to the end\" and never writes a pass.",
      recorded: "checks.mcp_endpoint.detail.client: accept, client_info, the version offered, returned and in use, whether a session was carried, the status of notifications/initialized and of the close, and the form of each answer (json or sse). The session value itself is never recorded. A failing mcp_endpoint reason ends with how the gate called.",
      verdict: "Unchanged. A server that still answers 406, a body that is not JSON, or a params error when called this way fails condition mcp_endpoint as before.",
      correction: "How the gate calls an MCP endpoint now follows the Streamable HTTP transport. Gate 0.4.22 and earlier sent Accept: application/json only (without text/event-stream), read every answer as JSON and so could not read an answer sent as text/event-stream (SSE), sent initialize with protocolVersion only (without capabilities and clientInfo), did not carry Mcp-Session-Id, and sent neither notifications/initialized nor MCP-Protocol-Version. Because of this, the gate has written \"MCP endpoint did not pass\" for some Streamable HTTP servers that follow the specification (answers such as http 406, a response that is not JSON, an error on the initialize params, or http 400 for a missing session). From 0.4.24 every POST carries Accept: application/json, text/event-stream; initialize carries protocolVersion (the newest version the gate speaks, 2025-11-25), capabilities and clientInfo; the gate follows the version the server returns and sends it as MCP-Protocol-Version; it carries Mcp-Session-Id when one is issued, sends notifications/initialized, and closes the session with DELETE at the end (the close never affects the verdict); it reads a text/event-stream answer up to 2 MiB and within the same time limit as before, and when a limit is reached it writes \"could not read to the end\" and never writes a pass. The verdict rules, the status meanings, the conditions and the record_sha256 recompute recipe are unchanged. A server that still answers 406, a body that is not JSON, or a params error when called this way is recorded as before, and the reason now says how the gate called. Past records are not deleted; the sweep measures each endpoint again. The gap was found by our own checks, not reported from outside."
    },
    red_team: "test/redteam_gate.mjs in the public repository attacks this gate with adversarial mock servers (hollow tools, error echoes, cross-origin redirects, malformed cards and disclosures, misclassified reachability). Fail-closed and deterministic. v0.2.1 scored 17 of 48; v0.2.2 scored 48 of 48; v0.2.4 scored 63 of 63 (the added cases being attacks on the well-known consent file: absent, wrong type, HTML, http 500, off-origin redirect, an endpoints list that excludes the endpoint, and two proving that consent never excuses a failed condition); v0.3.2 scored 74 of 74 (eleven cases on the compensation declaration living in capabilities.extensions[].params, including two declarations that disagree); v0.3.4 scored 82 of 82 (eight cases on reading A2A card signatures: verified, edited after signing, unreadable jwks, unknown kid, unsupported alg, foreign jku, malformed entry; none of them changes the verdict, all of them are disclosed); v0.4.13 scores 85 of 85 (three cases on security declarations inside signed cards: a signed card carrying securitySchemes and securityRequirements verifies, a scheme edited after signing is disclosed as false, and a null scheme value, which the official SDK canonicalizer rejects, is reported unverifiable rather than judged). Run it yourself: node test/redteam_gate.mjs. Known residual: determinism is measured on one tool per instant. Since 0.3.0 that tool is chosen by the instant coordinate over the sorted tool-name set whenever the beacon is available, and is the first tool listed only in the legacy fallback; the verdict names which of the two applied (coordinate_derivation), so the choice is disclosed rather than hidden.",
    also_measured_no_verdict: {
      absence_vs_failure: {
        condition: "06",
        question: "Can a consumer tell 'the lookup failed' from 'the lookup found nothing'?",
        source: "Federico Blanco Sanchez-Llanos, \"The Mould, Not the Letter\", 2026-08-20",
        method: "Structural, name-independent: does a tool's declared outputSchema contain a boolean, or an enum with 2+ values, where a read-succeeded / read-failed / nothing-matched state could live. Read from tools/list; nothing is executed.",
        verdict: "none. A disclosed number, not a pass or fail. Nearly all of the field cannot do this, so a threshold would only condemn; and a schema is a declaration, not behaviour. Reported per verdict under the top-level key absence_vs_failure, with the field names that produced each pass so a reader can check the false positives.",
        self_applied: "This gate's own get_conditions tool fails the test ,  it takes no arguments and has no read that can fail ,  and that is left standing rather than papered over."
      },
      canonicalization: {
        condition: "07",
        question: "Can an independent party recompute the fingerprint of this server's declared surface, byte for byte, without us?",
        method: "RFC 8785 (JCS) over the tool manifest from tools/list. Nothing is executed and no content is judged. A surface that cannot be canonicalized has no fingerprint a third party can reproduce, so a silent change to it can only be caught by whoever made it.",
        verdict: "none. A disclosed measurement, not a pass or fail, and it never turns a row red. That promise was published on 2026-08-23, before this condition was implemented.",
        self_applied: "Measured before it was applied to anyone else. This gate's own canonicalizer matched 11 of 12 vectors against an independent RFC 8785 implementation on first measurement; the vector it failed produced a hash over a value it had silently altered. Fixed, and 13 vectors are now pinned as a permanent regression test.",
        unsafe_integers: "Integer literals outside the IEEE-754 safe range are detected from the response source text, not from the parsed number, and a surface carrying one has its fingerprint withheld. RFC 7493, the profile RFC 8785 builds on, excludes them, and a runtime with arbitrary-precision integers would read them as different values, so no cross-language hash over them is reproducible.",
        retracted_limitation: "On the morning of 2026-08-23 this gate published that the case was undetectable in JavaScript. That was wrong, and wrong in the direction that excused us. JSON.parse exposes the source text of each literal to a reviver. Detection was implemented the same day. The false claim is kept on the record rather than deleted.",
        vectors: CONFORMANCE_URL
      }
    },
    tiers: {
      [CONFIG.tier_pass]: "Free. Conformance and disclosure verified. No price validation.",
      "verified_plus_data": "Paid. Figures traced to a third-party obtainable primary source.",
      "yakumo_partner": "Paid. Dedicated MCP server, operations, audit log."
    },
    operator: "The HORIZONs Co., Ltd. / HORIZON SHIELD",
    self_applied: "This gate is itself subject to these conditions."
  };
}

// ---- 公開履歴と自動再測定 ----
// 「測定が変われば緑ではなくなる」と公開ページに書いた以上、誰かが測り直さねばならない。
// ここがその実装。記録するのは公開判定のみで、申請者の秘密も顧客データも持たない。

// KV が無い環境でも動く。履歴が無効になるだけで、判定機能そのものは影響を受けない。
// 2026-09-05. 30 では 31 日の月を 1 か月分も持てん。年輪(nenrin-ring-v1)の原料は /history で、
// 原料が 30 件で押し出されるなら、8 月の輪は 9 月 8 日以降に二度と作れんかった。400 は日次で 1 年強。
// KV は耐久記録やない。耐久記録は mcp-conduct-register に日次で archive する history/ の方。
const HISTORY_MAX = 400;  // 1エンドポイントあたりの保持件数(2026-09-05 まで 30)
const CHANGES_MAX = 50;   // 変化ログの保持件数

// ---- 監視レジストリと通知 ----
// 判定は無料と有料で完全に同一。値段が付くのは「測る頻度」と「変化を知らされるか」だけ。
// 判定そのものを売った時点で中立性が死ぬので、そこには決して値段を付けない。
const REGISTRY_KEY = "watch:registry";
const REMOVED_KEY = "watch:removed";   // 0.3.1. 外した行の墓標。外した事実は公開する。
const REGISTRY_MAX = 500;
// ---- 0.4.21 (2026-10-23). 掃引の席と予算 ----
// 席・予算・時刻はこの一か所で決める。数を変える時はここだけ直す (試験 sweep_stage2 が wrangler.jsonc の crons との一致を縛る)。
// 出典: Cloudflare Workers の Limits (https://developers.cloudflare.com/workers/platform/limits/、Last updated Oct 12, 2026)。
// この account は Workers Paid (TOshi が確かめた)。Paid の 1 回の実行の subrequest は既定 10,000 で、KV の呼び出しも数える。
// Cron の CPU は予定の間隔が 1 時間以上なら 15 分 (1 時間未満なら 30 秒)、Cron の wall time は 15 分。HTTP の CPU は既定 30 秒。
// 0.4.20 までの MAX_PER_SWEEP 8 と予算 50 は Workers Free の上限の写しで、Cloudflare の数ではなかった。
// 実測 (本番の /history と /sweep/last、2026-10-12〜22): 1 行の wall は 1〜11 秒 (多くは 2〜3 秒)、fetch は 1 行 6〜7 本。
// 手元の計測 (test/sweep_stage2.test.mjs の 9 節、Node): 履歴 200 KB 台の行で 1 行の CPU は 6 ms 前後、KV の呼び出しは 1 行 8 本前後 (登録簿の読みを含む)。
const SWEEP_CRONS = ["0 18 * * *", "0 19 * * *", "0 20 * * *", "0 21 * * *"];  // 1 時間おきの 4 回。間隔が 1 時間以上なので Cron の CPU 上限は 15 分
const SWEEP_RUNS_PER_DAY = SWEEP_CRONS.length;
const MAX_PER_SWEEP = 40;        // 1 回で測る行の上限。40 行 × 1 行 3 秒 = 2 分が普通、遅い相手ばかり (1 行 11 秒) でも 7〜8 分。下の wall の上限が先に効く
const SUBREQUEST_BUDGET_DEFAULT = 1000;  // 掃引が数える fetch の上限。40 行 × 9 本 + 窓の初回 9 本 = 369 本の 2.7 倍 (0.4.24 で 1 行 2 本増えた。0.4.23 までは 7 本で 289 本)。KV を足しても Paid の 10,000 の 1 割台
const SUBREQUEST_WINDOW_OVERHEAD = 9;     // 窓の初回の掃引だけ: beacon の 3 源 7 本 + commitment 2 本
const SWEEP_WALL_BUDGET_MS = 10 * 60 * 1000;  // 掃引を始めて 10 分を過ぎたら新しい行を始めない。最後の 1 行 (fetch の timeout 10 秒 × 数本) と書き込みを入れても 15 分に届かない
const PAID_SPARE_RUNS = 1;       // 有料の席を数える時、4 回のうち 1 回は予備として数えない (cron が 1 回落ちても有料の行は毎日測れる)
const FREE_DAY_PEAK_FACTOR = 2;  // 無料の行の測る日は HMAC で決まり、日ごとに偏る (2026-10-22 は 33 行のうち 9 行、平均の約 2 倍)。席の見積もりは平均の 2 倍を取る
function sweepBudgetLimit(env) { return Number(env && env.SUBREQUEST_BUDGET) || SUBREQUEST_BUDGET_DEFAULT; }
function sweepSeatsPerRun(env) {
  return Math.max(0, Math.min(MAX_PER_SWEEP, Math.floor((sweepBudgetLimit(env) - SUBREQUEST_WINDOW_OVERHEAD) / SUBREQUEST_PER_ENDPOINT)));
}
// 有料の行を何行まで受けられるか。有料の行は毎日測る約束なので、毎日測れる数を超える登録は 409 で断る (POST /watch)。
function paidCapacity(env, selfRows, freeRows) {
  const seatsPerRun = sweepSeatsPerRun(env);
  const runsCounted = Math.max(0, SWEEP_RUNS_PER_DAY - PAID_SPARE_RUNS);
  const seatsPerDay = runsCounted * seatsPerRun;
  const freeReserve = Math.ceil((Number(freeRows) || 0) * FREE_DAY_PEAK_FACTOR / FREE_INTERVAL_DAYS);
  const capacity = Math.max(0, seatsPerDay - (Number(selfRows) || 0) - freeReserve);
  return {
    capacity, seats_per_run: seatsPerRun, runs_counted: runsCounted, runs_per_day: SWEEP_RUNS_PER_DAY, seats_per_day: seatsPerDay,
    self_rows: Number(selfRows) || 0, free_rows: Number(freeRows) || 0, free_reserve: freeReserve,
    formula: "capacity = (runs_per_day - " + PAID_SPARE_RUNS + " spare) x seats_per_run - self_rows - ceil(free_rows x " + FREE_DAY_PEAK_FACTOR + " / " + FREE_INTERVAL_DAYS + "); seats_per_run = min(MAX_PER_SWEEP " + MAX_PER_SWEEP + ", floor((subrequest budget - " + SUBREQUEST_WINDOW_OVERHEAD + ") / " + SUBREQUEST_PER_ENDPOINT + "))"
  };
}
// 0.4.21. 自分の掃引の印。掃引が扉自身の /mcp を中継越しに測ると、受け手からは外の誰か (class other) に見えて /usage に数えられていた。
// 印は "v1.<秒>.<HMAC-SHA256(SWEEP_TOKEN, 'hs-own-sweep-v1|<秒>') の hex>"。鍵の値そのものは送らない。受け手は同じ鍵で計算し直し、
// 時刻が前後 15 分の内で一致した時だけ数えない。印を盗んで使い回しても、できるのは 15 分の間 /usage の数を減らす事だけ (外の利用を盛る向きには動かない)。
const OWN_SWEEP_HEADER = "x-hs-own-sweep";
const OWN_SWEEP_MAX_SKEW_MS = 15 * 60 * 1000;
async function hmacSha256Hex(key, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(key)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(String(msg)));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function ownSweepMark(env, nowMs) {
  if (!env || !env.SWEEP_TOKEN) return null;
  const t = String(Math.floor(nowMs / 1000));
  return "v1." + t + "." + (await hmacSha256Hex(env.SWEEP_TOKEN, "hs-own-sweep-v1|" + t));
}
async function isOwnSweepRequest(request, env, nowMs) {
  try {
    const v = String((request && request.headers && request.headers.get(OWN_SWEEP_HEADER)) || "");
    if (!v || !env || !env.SWEEP_TOKEN) return false;
    const m = /^v1\.(\d{1,12})\.[0-9a-f]{64}$/.exec(v);
    if (!m) return false;
    if (Math.abs(nowMs - Number(m[1]) * 1000) > OWN_SWEEP_MAX_SKEW_MS) return false;
    const expect = "v1." + m[1] + "." + (await hmacSha256Hex(env.SWEEP_TOKEN, "hs-own-sweep-v1|" + m[1]));
    return await ctEqual(v, expect);
  } catch (_e) { return false; }
}
// 0.4.21. 日ごとの掃引の記録 sweep:day:<YYYY-MM-DD>。その日の掃引 (cron 4 回と POST /sweep) を全部、走った順に積む。
// 書くのは掃引の lease の内側だけなので、読んで足して書く形でも二人が同時に書く事はない。読めなかった日は書き戻さない (1 回分で上書きしない)。
const SWEEP_DAY_PREFIX = "sweep:day:";
const SWEEP_DAY_SCHEMA = "hs-sweep-day-v1";
const SWEEP_DAY_TTL_DAYS = 400;  // /usage の計数と同じ。1 日の記録は数十 KB まで
const SWEEP_DAY_MAX_RUNS = 64;   // 1 日の積む上限。cron 4 回と手の POST で届かない数。届いたら積まずに sweep:last にそう書く
// 0.3.0 までの記録: MAX_PER_SWEEP は 9 から 8 に下げた (Free の 50 本の時代)。窓の初回だけ beacon の取得が +4 乗る(tip 2 源 + block 2 源)。
// 9 のままやと 45+4=49 で余白 1 になり、endpoint が 1 つ余計に redirect しただけで掃引が死ぬ。
// 溢れた分は skipped に "over MAX_PER_SWEEP" として必ず記録される。黙って切らん。
// 0.4.0 の足し算: 窓の初回に commitment の filing +2(beacon と同じ日)。外部の行は well-known +1 で 6。
// notify は 1 掃引 NOTIFY_MAX_PER_SWEEP 本まで(溢れた行は notify_status に deferred と書く)。
const FREE_INTERVAL_DAYS = 7;    // 無料層は週1回
const NOTIFY_TIMEOUT_MS = 5000;
const NOTIFY_MAX_PER_SWEEP = 3;

// 2026-10-13 (concurrency audit G1). One key per row. The register used to be the single blob watch:registry, and every
// writer (anonymous POST /watch, the sweep's markDeclined / markDeclared, the operator's quarantine and DELETE) read
// the whole blob, changed one row and put the whole blob back. KV has no compare-and-swap and is eventually
// consistent, so two writers that overlapped (or a writer that read a copy up to 60 s stale) put back a blob without
// the other's row: a registration answered ok:true could vanish. Now each writer writes only its own row, at
// watch:reg:<sha256(endpoint)> as { endpoint, row } (row null is a removal), so writers of different rows cannot
// collide. Migration: the old blob is still read and never deleted or rewritten here; a per-key row overrides the
// blob's row for the same endpoint, and a per-key null hides it. The row also rides in the key's metadata when it
// fits, so reading the register is one list() plus one get per row too large for metadata.
const REG_ROW_PREFIX = "watch:reg:";
const REG_ROW_METADATA_MAX = 1000;   // KV metadata is capped at 1024 bytes serialized
async function regRowKey(endpoint) { return REG_ROW_PREFIX + (await sha256hex(endpoint)); }

// The per-key rows: Map endpoint -> row (null = removed). Throws when storage throws.
async function readRegRows(env) {
  const out = new Map();
  let cursor;
  for (let guard = 0; guard < 50; guard++) {
    const r = await env.HS_VERIFY_KV.list({ prefix: REG_ROW_PREFIX, cursor, limit: 1000 });
    for (const k of (r && Array.isArray(r.keys)) ? r.keys : []) {
      const md = k.metadata;
      let rec = (md && typeof md.e === "string" && Object.prototype.hasOwnProperty.call(md, "r")) ? { endpoint: md.e, row: md.r } : null;
      if (!rec) rec = await env.HS_VERIFY_KV.get(k.name, "json");
      if (rec && typeof rec.endpoint === "string") out.set(rec.endpoint, rec.row && typeof rec.row === "object" ? rec.row : null);
    }
    if (!r || r.list_complete || !r.cursor) break;
    cursor = r.cursor;
  }
  return out;
}

// The whole register: the old blob, overlaid by the per-key rows. Rows only in per-key form follow the blob's rows
// in added_at order (the order the blob kept by insertion). Throws when storage throws.
async function loadRegistry(env) {
  const blob = (await env.HS_VERIFY_KV.get(REGISTRY_KEY, "json")) || {};
  const rows = await readRegRows(env);
  const reg = {};
  for (const ep of Object.keys(blob)) reg[ep] = blob[ep];
  const fresh = [];
  for (const [ep, row] of rows) {
    if (!row) { delete reg[ep]; continue; }
    if (Object.prototype.hasOwnProperty.call(reg, ep)) reg[ep] = row;
    else fresh.push([ep, row]);
  }
  fresh.sort((a, b) => { const x = String(a[1].added_at || ""), y = String(b[1].added_at || ""); return x < y ? -1 : x > y ? 1 : (a[0] < b[0] ? -1 : 1); });
  for (const [ep, row] of fresh) reg[ep] = row;
  return reg;
}

// One row, for a writer. { row } (row null when the endpoint is not on the register), or null when storage threw.
async function readRegistryRowForWrite(env, endpoint) {
  if (!env || !env.HS_VERIFY_KV) return null;
  try {
    const rec = await env.HS_VERIFY_KV.get(await regRowKey(endpoint), "json");
    if (rec && rec.endpoint === endpoint) return { row: rec.row && typeof rec.row === "object" ? rec.row : null };
    const blob = (await env.HS_VERIFY_KV.get(REGISTRY_KEY, "json")) || {};
    return { row: blob[endpoint] || null };
  } catch (_e) { return null; }
}

// Writes one row (row null removes it). Never touches another row or the old blob.
async function writeRegistryRow(env, endpoint, row) {
  if (!env || !env.HS_VERIFY_KV) return false;
  const rec = { endpoint, row: row || null };
  let md = { e: endpoint, r: row || null };
  if (new TextEncoder().encode(JSON.stringify(md)).length > REG_ROW_METADATA_MAX) md = { e: endpoint, big: true };
  try { await env.HS_VERIFY_KV.put(await regRowKey(endpoint), JSON.stringify(rec), { metadata: md }); return true; }
  catch (_e) { return false; }
}

async function readRegistry(env) {
  if (!env || !env.HS_VERIFY_KV) return {};
  try { return await loadRegistry(env); }
  catch (_e) { return {}; }
}

// 2026-10-13. Every path that writes the registry back must read it with this, not readRegistry. readRegistry turns a
// failed KV read into {}, and a writer then saved {} plus its one row: one transient failure during an anonymous
// POST /watch would have erased every other row and answered ok:true. null here means "could not read"; an absent
// key is still an empty registry. A writer that gets null writes nothing.
async function readRegistryForWrite(env) {
  if (!env || !env.HS_VERIFY_KV) return null;
  try { return await loadRegistry(env); }
  catch (_e) { return null; }
}
const REGISTRY_READ_FAILED = { error: "registry_read_failed", note: "The register could not be read, so nothing was written. Try again; no row was changed." };

// 2026-10-13 (#13). For read-only users that must not mistake a failed read for an empty register: {} when storage is
// not bound (as readRegistry), null when the read threw.
async function readRegistryChecked(env) {
  if (!env || !env.HS_VERIFY_KV) return {};
  return readRegistryForWrite(env);
}

// 2026-10-13 (#13). A read that failed is not a read that found nothing. Thrown by lookupServer, registerLookup and
// readRecordBytes when storage throws, so no caller can turn the failure into "absent"; every caller already has a
// failure path, and the ones facing outside callers answer 503 or isError with this body.
class ReadFailure extends Error {
  constructor(code, what) {
    const note = what + " could not be read (storage error). This is a read failure, NOT a statement that nothing is recorded. Try again.";
    super(code + ": " + note);
    this.readFailure = true;
    this.body = { error: code, read_failed: true, note };
  }
}

// 2026-10-13 (#13). The watch list for read-only public answers (/watchlist, /register and every page built on it).
// watchlist() alone reads a failed register as {} and a failed legacy list as nothing, so the answer came back 200
// without the rows it could not read. This throws ReadFailure instead.
async function watchlistChecked(env) {
  const reg = await readRegistryChecked(env);
  if (reg === null) throw new ReadFailure("registry_read_failed", "The register");
  const wl = await watchlist(env, reg, true);
  if (wl === null) throw new ReadFailure("watchlist_read_failed", WATCHLIST_LEGACY_WHAT);
  return wl;
}
const WATCHLIST_LEGACY_WHAT = "The operator's list of watched endpoints (watch:endpoints)";
// A route's answer to a ReadFailure: 503 with its body. Anything else is not ours to answer and is rethrown.
function readFailureJson(e, extra) {
  if (e && e.readFailure) return json({ ...(extra || {}), ...e.body }, 503);
  throw e;
}

// 0.4.10 TSUGI. 隔離中か。until が在って過ぎとったら隔離は切れとる (切れた事実は行に残る)。
function isQuarantined(row, nowIso) {
  if (!row || !row.quarantined) return false;
  const u = row.quarantined.until;
  return !(typeof u === "string" && u && u <= (nowIso || new Date().toISOString()));
}

// 0.3.1. 断った/撤回した事実を登録簿の行に書く。変わった時だけ書く(KV の書き込みは掃引ごとに 8 回で足りる)。
async function markDeclined(env, endpoint, declined) {
  const got = await readRegistryRowForWrite(env, endpoint);   // 2026-10-13 (G1): this row only
  if (!got) return;
  const row = got.row;
  if (!row) return;
  const was = !!row.owner_declined_at;
  if (declined === was) return;
  if (declined) row.owner_declined_at = new Date().toISOString();
  else { row.owner_declined_withdrawn_at = new Date().toISOString(); delete row.owner_declined_at; }
  await writeRegistryRow(env, endpoint, row);
}

// 0.4.0. 所有者が consent file に書いた identity / witness_policy を登録簿の行に写す(宣言であって判定やない)。
// 変わった時だけ書く。notify の URL は写さん(他人の webhook を公開する理由が無い。置いてある事実だけ)。
async function markDeclared(env, endpoint, declared) {
  const got = await readRegistryRowForWrite(env, endpoint);   // 2026-10-13 (G1): this row only
  if (!got) return;
  const row = got.row;
  if (!row) return;
  const next = declared ? {
    identity: declared.identity && declared.identity.ref ? { kind: declared.identity.kind, ref: declared.identity.ref } : null,
    witness_policy: declared.witness_policy && declared.witness_policy.reciprocal != null ? { reciprocal: declared.witness_policy.reciprocal } : null,
    notify_present: !!(declared.notify && declared.notify.url)
  } : null;
  const cur = row.declared || null;
  if (JSON.stringify(cur) === JSON.stringify(next)) return;
  if (next) { row.declared = next; row.declared_read_at = new Date().toISOString(); }
  else { delete row.declared; delete row.declared_read_at; }
  await writeRegistryRow(env, endpoint, row);
}

// 2026-10-13 (concurrency audit G3). One key per stone. The removal stones were one blob (watch:removed) that DELETE
// /watch read whole, pushed onto and put back whole; two removals that overlapped, or one that read a copy up to 60 s
// stale, put back a list without the other's stone, and a removal the public list is the only record of was lost.
// Now a stone is written to watch:removed:<sha256(endpoint)> as the stone itself, also in the key's metadata when
// it fits (reading the list is one list() plus one get per oversized stone). A second removal of the same endpoint
// (re-registered in between) writes the same key with the earlier stones under `earlier`, so none is lost; the list
// flattens them. readRemoved returns the old blob (read only, never rewritten or deleted) followed by the per-key
// stones in removed_at order, the same flat list of stones as before. Rollback: code before this change reads the
// blob only, so stones written after this deploy are not listed by it (they stay in KV).
const REMOVED_STONE_PREFIX = "watch:removed:";   // the blob is "watch:removed" (no colon), so the prefix excludes it
const REMOVED_STONE_METADATA_MAX = 1000;
async function removedStoneKey(endpoint) { return REMOVED_STONE_PREFIX + (await sha256hex(endpoint)); }
const stoneId = (s) => String(s.endpoint) + "\n" + String(s.removed_at);
function flattenStone(rec, out, seen) {
  if (!rec || typeof rec !== "object" || typeof rec.endpoint !== "string") return;
  const earlier = Array.isArray(rec.earlier) ? rec.earlier : [];
  for (const e of earlier) flattenStone(e, out, seen);
  const { earlier: _drop, ...stone } = rec;
  const id = stoneId(stone);
  if (seen.has(id)) return;
  seen.add(id);
  out.push(stone);
}
// The per-key stones, flat, in removed_at order. Throws when storage throws.
async function readRemovedStones(env) {
  const recs = [];
  let cursor;
  for (let guard = 0; guard < 50; guard++) {
    const r = await env.HS_VERIFY_KV.list({ prefix: REMOVED_STONE_PREFIX, cursor, limit: 1000 });
    for (const k of (r && Array.isArray(r.keys)) ? r.keys : []) {
      const md = k.metadata;
      let rec = (md && typeof md.endpoint === "string" && typeof md.removed_at === "string" && !md.big) ? md : null;
      if (!rec) rec = await env.HS_VERIFY_KV.get(k.name, "json");
      if (rec && typeof rec.endpoint === "string") recs.push(rec);
    }
    if (!r || r.list_complete || !r.cursor) break;
    cursor = r.cursor;
  }
  const out = [], seen = new Set();
  for (const rec of recs) flattenStone(rec, out, seen);
  out.sort((a, b) => { const x = String(a.removed_at || ""), y = String(b.removed_at || ""); return x < y ? -1 : x > y ? 1 : (a.endpoint < b.endpoint ? -1 : a.endpoint > b.endpoint ? 1 : 0); });
  return out;
}
// 2026-10-13 (#13). null means the list could not be read; [] means nothing has been removed.
async function readRemoved(env) {
  if (!env || !env.HS_VERIFY_KV) return [];
  try {
    const blob = (await env.HS_VERIFY_KV.get(REMOVED_KEY, "json")) || [];
    const seen = new Set();
    const out = [];
    for (const s of Array.isArray(blob) ? blob : []) { if (s && typeof s === "object") { seen.add(stoneId(s)); out.push(s); } }
    for (const s of await readRemovedStones(env)) { if (!seen.has(stoneId(s))) { seen.add(stoneId(s)); out.push(s); } }
    return out;
  } catch (_e) { return null; }
}
// The stone already under this endpoint's key, if any: { stone } (stone null when none), or null when storage threw.
async function readRemovedStoneForWrite(env, endpoint) {
  try {
    const rec = await env.HS_VERIFY_KV.get(await removedStoneKey(endpoint), "json");
    return { stone: rec && typeof rec === "object" && rec.endpoint === endpoint ? rec : null };
  } catch (_e) { return null; }
}
// Writes one stone (with the earlier stones of the same endpoint kept under it). Never touches the old blob.
async function writeRemovedStone(env, stone, prev) {
  const rec = { ...stone };
  if (prev) {
    const { earlier: pe, ...prevStone } = prev;
    rec.earlier = (Array.isArray(pe) ? pe : []).concat([prevStone]);
  }
  let md = rec;
  if (rec.earlier || new TextEncoder().encode(JSON.stringify(md)).length > REMOVED_STONE_METADATA_MAX) md = { endpoint: stone.endpoint, big: true };
  try { await env.HS_VERIFY_KV.put(await removedStoneKey(stone.endpoint), JSON.stringify(rec), { metadata: md }); return true; }
  catch (_e) { return false; }
}
// 2026-11-23. The ISO time of a new stone, kept after every earlier stone of the same endpoint (prev and prev.earlier).
function laterThanEarlierStones(now, prev) {
  let t = now.getTime();
  const all = prev ? [prev].concat(Array.isArray(prev.earlier) ? prev.earlier : []) : [];
  for (const s of all) {
    const p = Date.parse(s && s.removed_at);
    if (Number.isFinite(p) && p >= t) t = p + 1;
  }
  return new Date(t).toISOString();
}
const REMOVED_READ_FAILED_NOTE = "The public list of removals could not be read (storage error). This is NOT a statement that no row was ever removed.";


async function readSweepLast(env) {
  if (!env || !env.HS_VERIFY_KV) {
    return { ran: false, note: "History storage is not bound on this deployment." };
  }
  try {
    const v = await env.HS_VERIFY_KV.get("sweep:last", "json");
    if (v) return v;
  } catch (_e) {
    // 2026-10-13 (#13). A failed read used to answer "No sweep has completed yet".
    return { ran: null, error: "sweep_last_read_failed", read_failed: true, note: "The record of the last sweep could not be read (storage error). This is NOT a statement that no sweep has run. Try again." };
  }
  return { ran: false, note: "No sweep has completed yet. If the cron is registered, the first run happens at 18:00 UTC." };
}

// 0.4.21. 掃引の並べ方の層。小さい方が先。
const SWEEP_TIER_RANK = { paid: 0, self: 1, free: 2 };

// 0.4.21. sweep:day:<日> に 1 回分を足す。呼ぶのは掃引の lease の内側だけ。
// 読めなかった時、形が壊れていた時は書き戻さない (その日の前の回を 1 回分で上書きしない)。何が起きたかを返し、sweep:last に載せる。
async function appendSweepDay(env, day, run) {
  if (!env || !env.HS_VERIFY_KV) return { written: false, reason: "storage_not_bound" };
  const key = SWEEP_DAY_PREFIX + day;
  let cur;
  try { cur = await env.HS_VERIFY_KV.get(key, "json"); }
  catch (_e) { return { written: false, reason: "read_failed", key, note: "The day's record could not be read (storage error), so this run was not added and the record was not rewritten. GET /sweep/day may then miss this run; it never shows it as measured by mistake." }; }
  if (cur && !Array.isArray(cur.runs)) return { written: false, reason: "malformed", key, note: "The day's record is not in the expected shape, so it was left as it is." };
  const doc = cur || { schema: SWEEP_DAY_SCHEMA, day, runs: [] };
  if (doc.runs.length >= SWEEP_DAY_MAX_RUNS) return { written: false, reason: "run_cap", key, runs: doc.runs.length, note: "The day already holds " + SWEEP_DAY_MAX_RUNS + " runs; this one was not added." };
  doc.runs.push(run);
  try { await env.HS_VERIFY_KV.put(key, JSON.stringify(doc), { expirationTtl: 60 * 60 * 24 * SWEEP_DAY_TTL_DAYS }); }
  catch (_e) { return { written: false, reason: "write_failed", key }; }
  return { written: true, key, runs: doc.runs.length };
}

// 0.4.21. GET /sweep/day?day=YYYY-MM-DD。その日の回を全部と、due の行が全部測られたか (complete) と、測られていない行 (missing)。
// complete は「その日の回の記録が 1 件以上あり、どの回も登録簿を読めていて、due の行が全部、測られたか、断られた (excused) か」。
// 測られたの根拠は、どれかの回が測った事、または回が「今日もう測ってある」と履歴で確かめた事。
// 読めなかった時は read_failed で 503。記録が無い日は recorded:false で、complete は false (測ったとは言わない)。
function summarizeSweepDay(day, doc) {
  const runs = Array.isArray(doc.runs) ? doc.runs : [];
  const due = new Map(), measured = new Map(), excusedMap = new Map(), errors = new Map();
  for (const r of runs) {
    for (const d of (r.due || [])) if (d && d.endpoint && !due.has(d.endpoint)) due.set(d.endpoint, d.tier || null);
    for (const m of (r.measured || [])) if (m && m.endpoint) measured.set(m.endpoint, { by: "run at " + r.at, status: m.status || null });
    for (const a of (r.already_measured_today || [])) if (a && a.endpoint && !measured.has(a.endpoint)) measured.set(a.endpoint, { by: "history (" + (a.at || "today") + ")", status: null });
    for (const e of (r.excused || [])) if (e && e.endpoint) excusedMap.set(e.endpoint, e.reason_code || "excused");
    for (const e of (r.errors || [])) if (e && e.endpoint) errors.set(e.endpoint, e.error || "error");
  }
  for (const [ep] of excusedMap) if (!due.has(ep)) due.set(ep, null);
  const missing = [];
  for (const [ep, tier] of due) {
    if (measured.has(ep) || excusedMap.has(ep)) continue;
    missing.push({ endpoint: ep, tier, ...(errors.has(ep) ? { last_error: errors.get(ep) } : {}) });
  }
  const registryFailed = runs.some((r) => r && r.registry_read_failed);
  const complete = runs.length > 0 && !registryFailed && missing.length === 0;
  return {
    day, schema: doc.schema || SWEEP_DAY_SCHEMA, recorded: true,
    complete,
    run_count: runs.length,
    due_count: due.size,
    measured_count: [...due.keys()].filter((ep) => measured.has(ep)).length,
    excused: [...excusedMap].map(([endpoint, reason_code]) => ({ endpoint, reason_code })),
    missing,
    ...(registryFailed ? { registry_read_failed_in_a_run: true } : {}),
    complete_means: "every row that was due on this UTC day was measured (by a run of the day, or found already measured in its history) or excused (owner declined, quarantined, off the Marketplace list on the replica, measured by the replica), and every run of the day could read the register. A run whose own record could not be written is not listed here; see that run's day_record in /sweep/last.",
    runs
  };
}
async function readSweepDay(env, day) {
  if (!env || !env.HS_VERIFY_KV) return { status: 503, body: { day, error: "storage_unavailable", complete: null, runs: null, note: "Storage is not bound here, so the gate cannot say. This is NOT an empty day." } };
  let doc;
  try { doc = await env.HS_VERIFY_KV.get(SWEEP_DAY_PREFIX + day, "json"); }
  catch (_e) { return { status: 503, body: { day, error: "sweep_day_read_failed", read_failed: true, complete: null, runs: null, note: "The record of this day's sweeps could not be read (storage error). This is a read failure, NOT a statement that no sweep ran. Try again." } }; }
  if (!doc) return { status: 200, body: { day, recorded: false, complete: false, run_count: 0, runs: [], missing: null, note: "No sweep run is recorded for this UTC day (none ran yet, or the day is older than " + SWEEP_DAY_TTL_DAYS + " days, or before 0.4.21). complete is false because nothing says the day's rows were measured." } };
  if (!Array.isArray(doc.runs)) return { status: 503, body: { day, error: "sweep_day_malformed", read_failed: true, complete: null, runs: null, note: "The record of this day is not in the expected shape. This is NOT an empty day." } };
  return { status: 200, body: summarizeSweepDay(day, doc) };
}

// 公開の登録簿。watchlist と既存の hist:* を読むだけで、何も測らず、何も保存しない。
// webhook は通知の宛先であって公開情報ではないので、決して出さない。
// 未掲載は不合格ではない。ここで測られたことが無い、それだけを意味する。
// ツール呼び出しの同意。所有者が明示的に依頼したエンドポイントだけをここに入れる。
// determinism は所有者のツールを2回呼ばないと測れず、同意のない呼び出しは絶対にしない。
// だから同意のないサーバーは determinism が not measured のままになり、verified には届かない。
// それは不合格ではなく、測っていないという意味であり、register の応答でもそう説明する。
// 追加は運営者の手作業。所有者からの依頼が無い限り足さない。勝手に足せる経路は用意しない。
const TOOL_CALL_CONSENT = new Set([
  "https://mcp.horizonshield.dev/mcp",
  "https://web.horizonshield.dev/mcp",
  "https://hearing.horizonshield.dev/mcp",
  "https://jidec.horizonshield.dev/mcp",
  "https://gate.horizonshield.dev/mcp",
  // p002 ミネオトーヨー住器。所有者同意 2026-08-18 19:51 LINE「測って下さい。」
  "https://p002.horizonshield.dev/mcp",
  // femtech.horizonshield.dev フェム情報源レジストリ。所有者は我々自身なので同意は自明。
  "https://femtech.horizonshield.dev/mcp",
  // 自前の試験標的。所有者は我々自身なので同意は自明。
  "https://gate.horizonshield.dev/testbed/i-json/mcp",
  // 2026-10-09. ccdb.horizonshield.dev, construction cost data (JCCDB and USCCDB, workers/hs-ccdb-mcp), public since 2026-10-03.
  // We operate it, so the consent is ours to give, recorded here the same way as femtech.
  "https://ccdb.horizonshield.dev/mcp"
]);

// 0.2.4. 同意の機械的な証明。上の Set は「所有者からの依頼を待って手で足す」道で、外の運営者には遠すぎた。
// 2026-09-04、GitHub Action(mcp-conduct-action)を作って分かった: 外の行は /check で verified を取っても、
// 登録簿の掃引が tool を呼ばんから pending 止まりで、バッジは緑にならん。申告(allow_tool_call)は所有の証明
// ではないので掃引には使えん。所有の証明になる場所が 1 つある: origin の /.well-known/ 配下。そこに
// {"allow_tool_call": true} を置けるのは origin の所有者だけ。置けた事実が同意であり、申告ではない。
// 読むだけで何も実行しない。取れなければ同意無し(fail-closed)。取れなかった理由は判定に刻む。
const CONSENT_WELL_KNOWN_PATH = "/.well-known/mcp-conduct.json";

async function wellKnownConsent(endpoint, pc) {
  const url = new URL(endpoint).origin + CONSENT_WELL_KNOWN_PATH;
  try {
    const res = await withTimeout(probeFetch(url, undefined, pc), CONFIG.timeout_ms);
    if (!res.ok) return { consent: false, url, file_present: false, declined: false, reason: "no consent file at " + CONSENT_WELL_KNOWN_PATH + " (http " + res.status + ")" };
    let body;
    let bodyText;
    try { bodyText = await res.text(); body = JSON.parse(bodyText); } catch (_e) { return { consent: false, url, file_present: true, declined: false, reason: "consent file is not JSON" }; }
    // 0.4.26. 同じ名が 2 度ある物などは、allow_tool_call を true と読む読み手と false と読む読み手がおる。同意とは読まん。
    const consentProblem = readingProblem(bodyText);
    if (consentProblem) return { consent: false, url, file_present: true, declined: false, reason: notOneReading("the consent file", consentProblem) + " (nothing in it is taken as consent)" };
    if (!body || typeof body !== "object" || Array.isArray(body)) return { consent: false, url, file_present: true, declined: false, reason: "consent file is not a JSON object" };
    // 0.3.1. listing: "decline" は所有者の「測るな」。origin にしか置けん物やから、申告やなく証明として扱う。
    // 同意(allow_tool_call)とは独立。断った行は登録簿に残り、「断った」と書かれる。判定は作らん。
    const declined = body.listing === "decline";
    // 0.4.0 (conduct-v1.1). 同じファイルに所有者が置ける任意の欄。読むだけで、判定には一切入れん。
    //   notify: 掃引で測った後に扉が POST する https の URL(1 時間に 1 回まで。/check では飛ばさん)。
    //   identity: 所有者が「私はこれ」と指す URL(証明はせん。lookup にそのまま declared として出す)。
    //   witness_policy.reciprocal: true なら「歩かれたら歩き返す」宣言(宣言であって、輪の walked_as_witness が事実)。
    const declared = wellKnownDeclared(body);
    if (body.allow_tool_call !== true) return { consent: false, url, file_present: true, declined, declared, reason: "consent file does not set allow_tool_call to the boolean true (nothing else counts)" };
    if (body.endpoints !== undefined) {
      if (!Array.isArray(body.endpoints) || !body.endpoints.every((e) => typeof e === "string")) {
        return { consent: false, url, declared, reason: "consent file has an endpoints field that is not an array of strings" };
      }
      if (!body.endpoints.includes(endpoint)) return { consent: false, url, file_present: true, declined, declared, reason: "consent file lists endpoints and this endpoint is not among them (exact string match)" };
    }
    return { consent: true, url, file_present: true, declined, declared, fetched_at: new Date().toISOString() };
  } catch (e) {
    const gateSide = /gate-side failure/.test(String(e && e.message));
    return { consent: false, url, file_present: null, declined: false, gate_side: gateSide, reason: (gateSide ? "consent file not read (gate side): " : "consent file not read: ") + String((e && e.message) || e) };
  }
}

// 0.4.0. well-known の任意欄を取り出す。形が違えば黙って落とすのやなく、その欄に why を書いて返す。
// notify の宛先は https で、扉自身のホスト・IP 直書き・localhost は受けん(扉が誰かの内側を叩く道具にならんように)。
const NOTIFY_MIN_INTERVAL_S = 3600;
function notifyTargetProblem(u) {
  if (typeof u !== "string") return "notify is not a string";
  let p;
  try { p = new URL(u); } catch (_e) { return "notify is not a URL"; }
  if (p.protocol !== "https:") return "notify must be https";
  const h = p.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return "notify must not point at a local name";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith("[")) return "notify must be a hostname, not an IP literal";
  if (h === "gate.horizonshield.dev" || h === "ledger.horizonshield.dev" || h === new URL(gateOrigin()).hostname) return "notify must not point at the gate or the ledger";
  if (p.username || p.password) return "notify must not carry credentials";
  return null;
}
function wellKnownDeclared(body) {
  const out = {};
  if (body.notify !== undefined) {
    const why = notifyTargetProblem(body.notify);
    out.notify = why ? { url: null, why } : { url: body.notify, why: null };
  }
  if (body.identity !== undefined) {
    // 11.5: https URL か {kind, ref}。解決はせん、写すだけ。
    const id = body.identity;
    if (typeof id === "string" && /^https:\/\//i.test(id)) out.identity = { kind: "url", ref: id, why: null };
    else if (id && typeof id === "object" && !Array.isArray(id) && ["did", "jwks", "vc", "url"].includes(id.kind) && typeof id.ref === "string" && id.ref.length > 0 && id.ref.length <= 512)
      out.identity = { kind: id.kind, ref: id.ref, why: null };
    else out.identity = { kind: null, ref: null, why: "identity must be an https URL or {kind: did|jwks|vc|url, ref: string}" };
  }
  if (body.witness_policy !== undefined) {
    const wp = body.witness_policy;
    out.witness_policy = (wp && typeof wp === "object" && !Array.isArray(wp))
      ? { reciprocal: wp.reciprocal === true, why: null }
      : { reciprocal: null, why: "witness_policy must be an object" };
  }
  return Object.keys(out).length ? out : null;
}

// 同意の解決。順に: 扉のソースの同意リスト(公開)→ origin の well-known ファイル → 無し。
// 要求者の申告はここに入れない。申告は所有の証明ではないので、別の根拠(requester)として刻む。
async function resolveConsent(endpoint, pc) {
  if (TOOL_CALL_CONSENT.has(endpoint)) {
    // 0.4.0. 自前の行は well-known を読まん(掃引の subrequest 枠 50 を守る。自前の行に notify は要らん)。
    return { consent: true, source: "operator_list", declined_listing: false, declared: null, basis: "operator consent list (TOOL_CALL_CONSENT in the gate's source, published)" };
  }
  const wk = await wellKnownConsent(endpoint, pc);
  if (wk.consent) {
    return { consent: true, source: "well_known", declined_listing: wk.declined === true, declared: wk.declared || null, basis: "consent file on the origin (" + wk.url + ") sets allow_tool_call true, read at " + wk.fetched_at + "; only the owner of the origin can place a file there" };
  }
  return { consent: false, source: "none", declined_listing: wk.declined === true, declared: wk.declared || null, basis: null, reason: wk.reason, url: wk.url, gate_side: wk.gate_side === true };
}

// 0.4.0 (conduct-v1.1 notify). 掃引で測った後、所有者が well-known に書いた notify へ結果の要約を POST する。
// 変化した時だけやない、測るたびに飛ばす(「測られた」こと自体を知らせる)。ただし endpoint ごとに 1 時間に 1 回まで、
// 掃引からだけ(/check からは飛ばさん。誰でも叩ける口から他人の URL に POST させんため)。結果は掃引の記録に notify_status で残す。
async function notifyMeasured(env, endpoint, target, payload, nowMs, fetchImpl) {
  const why = notifyTargetProblem(target);
  if (why) return { sent: false, reason: why };
  const key = "notify:sent:" + (await sha256hex(endpoint)).slice(0, 16);
  if (env && env.HS_VERIFY_KV) {
    try {
      const last = await env.HS_VERIFY_KV.get(key);
      if (last && (nowMs - Number(last)) < NOTIFY_MIN_INTERVAL_S * 1000) return { sent: false, reason: "rate limited: one notify per endpoint per " + NOTIFY_MIN_INTERVAL_S + "s (last at " + new Date(Number(last)).toISOString() + ")" };
    } catch (_e) {}
  }
  let out;
  try {
    const f = fetchImpl || fetch;
    const res = await withTimeout(f(target, { method: "POST", headers: { ...JSON_HEADERS, "user-agent": "hs-verify-gate/" + CONFIG.version + " (+https://gate.horizonshield.dev/spec)" }, body: JSON.stringify(payload), redirect: "manual" }), NOTIFY_TIMEOUT_MS);
    out = { sent: true, status: res.status, at: new Date(nowMs).toISOString() };
  } catch (e) {
    out = { sent: false, reason: String((e && e.message) || e).slice(0, 200), at: new Date(nowMs).toISOString() };
  }
  if (env && env.HS_VERIFY_KV) {
    try { await env.HS_VERIFY_KV.put(key, String(nowMs), { expirationTtl: NOTIFY_MIN_INTERVAL_S }); } catch (_e) {}
  }
  return out;
}

// /check と MCP の check ツールの共通入口。証明された同意が申告に勝つ。どちらも無ければ tool は呼ばん。
async function checkWithConsent(endpoint, asserted, opts) {
  const c = await resolveConsent(endpoint);
  if (c.consent) return await runCheck(endpoint, true, c.basis, c.source, undefined, undefined, undefined, opts);
  // 2026-10-08 (FIX_LIST 6). 申告(allow_tool_call)だけでは tool を呼ばん。誰でも他人の endpoint を名指しして
  // 申告できるので、扉が見知らぬサーバーの先頭の tool(破壊的かもしれん)を叩く口になっとった。呼ぶのは証明された同意
  // (扉のソースの同意リストか、origin の well-known)がある時だけ。申告があった事実は判定に書く。
  const r = await runCheck(endpoint, false, null, "none", c, undefined, undefined, opts);
  if (asserted === true && r && typeof r === "object") {
    r.consent_assertion_ignored = {
      asserted: "allow_tool_call: true",
      why: "a request field is an assertion, not proof of ownership; anyone can name any endpoint. Tools are called only with proven consent.",
      how_to_consent: "Publish " + CONSENT_WELL_KNOWN_PATH + " on the origin with {\"allow_tool_call\": true} (optionally \"endpoints\": [exact endpoint URLs]); the next check reads it."
    };
  }
  return r;
}

// 2026-08-19 patch41. この計器自身の既知の制限。測ったが直せていないものを、黙って回避しない。
const KNOWN_UA_LIMITATION = "Known limitation of this instrument, measured 2026-08-18 and unresolved: requests carrying the Python urllib user agent are refused with 403 by a Cloudflare managed rule in front of this Worker, so that one client is turned away before any code here runs. curl, python-requests, node-fetch, undici, axios, okhttp, Go, Java, Postman and an absent user agent were all measured at 200 on the same day. This is stated here rather than worked around silently.";

// 表示名。運営者が付けた名前であって、測定値ではない。registerの応答でもそう明記する。
// 加盟店の実名は本人の書面同意が取れてから入れる。それまでは掲載準備中。
const OPERATOR_LABELS = {
  "https://mcp.horizonshield.dev/mcp":     { ja: "KIRA\u9069\u6b63\u8a3a\u65ad", en: "KIRA fair price audit (the flagship MCP server)", url: "https://shield.the-horizons-innovation.com" },
  "https://web.horizonshield.dev/mcp":     { ja: "KIRA\u76f8\u8ac7\u7a93\u53e3", en: "KIRA intake desk for renovation questions", url: "https://shield.the-horizons-innovation.com" },
  "https://hearing.horizonshield.dev/mcp": { ja: "YAKUMO\u52a0\u76df\u5e97\u30c7\u30a3\u30ec\u30af\u30c8\u30ea", en: "YAKUMO verified contractor directory", url: "https://shield.the-horizons-innovation.com/yakumo/" },
  "https://gate.horizonshield.dev/mcp":    { ja: "\u691c\u8a3c\u30b2\u30fc\u30c8\uff08\u3053\u306e\u691c\u67fb\u6a5f\u81ea\u8eab\uff09", en: "The verification gate, measuring itself", url: "https://shield.the-horizons-innovation.com/verify-directory/" },
  "https://jidec.horizonshield.dev/mcp":   { ja: "JIDEC \u516c\u958b\u691c\u8a3c\u53f0\u5e33", en: "JIDEC, the Bitcoin anchored public ledger", url: "https://ledger.horizonshield.dev/llms.txt" },
  "https://p001.horizonshield.dev/mcp":    { ja: "\u30ea\u30d5\u30a9\u30fc\u30e0\u8077\u4eba\u682a\u5f0f\u4f1a\u793e\uff08\u52a0\u76dfNo.001\uff09", en: "Reform Shokunin Co., Ltd. (member No.001, Aichi)", url: "https://shield.the-horizons-innovation.com/yakumo/no001/" },
  "https://p002.horizonshield.dev/mcp":    { ja: "\u30df\u30cd\u30aa\u30c8\u30fc\u30e8\u30fc\u4f4f\u5668\u682a\u5f0f\u4f1a\u793e\uff08\u52a0\u76dfNo.002\uff09", en: "Mineo Toyo Juki Co., Ltd. (member No.002)" },
  "https://femtech.horizonshield.dev/mcp": { ja: "フェム情報源レジストリ", en: "Femtech source registry (verify sources, never diagnose)", url: "https://femtech.horizonshield.dev/" },
  "https://ccdb.horizonshield.dev/mcp":    { ja: "建設費データ(JCCDB・USCCDB)", en: "Construction cost data (JCCDB for Japan, USCCDB for the United States)", url: "https://doi.org/10.5281/zenodo.23133068" }
};

const REGISTER_JOIN_MAX = 50;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// --- Badge: an operator may display the current verdict on their own site.
// Deliberate: short cache so a green cannot be pinned, and an unlisted endpoint
// is not an error. The badge shows what the register says right now, or nothing.
function badgeSvg(label, status, color) {
  const L = String(label), S = String(status);
  const lw = 8 + L.length * 6.2, sw = 8 + S.length * 6.2, w = lw + sw;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w.toFixed(0) + '" height="20" role="img" aria-label="' + L + ': ' + S + '">' +
    '<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>' +
    '<rect width="' + w.toFixed(0) + '" height="20" rx="3" fill="#555"/>' +
    '<rect x="' + lw.toFixed(0) + '" width="' + sw.toFixed(0) + '" height="20" rx="3" fill="' + color + '"/>' +
    '<rect x="' + lw.toFixed(0) + '" width="4" height="20" fill="' + color + '"/>' +
    '<rect width="' + w.toFixed(0) + '" height="20" rx="3" fill="url(#s)"/>' +
    '<g fill="#fff" text-anchor="middle" font-family="DejaVu Sans,Verdana,Geneva,sans-serif" font-size="11">' +
    '<text x="' + (lw / 2).toFixed(0) + '" y="14">' + L + '</text>' +
    '<text x="' + (lw + sw / 2).toFixed(0) + '" y="14">' + S + '</text></g></svg>';
}

// 2026-08-19 patch54. 渡せるバッジ。
// 20px のシールズ風はサイトに貼る用で、名刺やチラシには小さすぎる。
// こちらは印刷にも耐える大きさで、事業者名とエンドポイントと測定日を入れる。
//
// ★日付を必ず焼き込む理由。
// 公開している約束は「バッジを取り上げる手続きは無い。条件を満たさなくなったら、
// 次のリクエストで緑が描かれないだけ」。ダウンロードされた静止画は、落ちても緑のまま残る。
// それは約束と矛盾する。だから measured の日付と、いまの状態を確かめる URL を焼き込む。
// 「この日はこうだった」なら嘘にならない。
function xmlEsc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function sealSvg(opts) {
  const name = xmlEsc(opts.name || opts.endpoint || "unmeasured endpoint");
  const sub = xmlEsc(opts.sub || "");
  const ep = xmlEsc(opts.endpoint || "");
  const status = String(opts.status || "not listed");
  const when = xmlEsc(opts.when || "");
  const verifyUrl = xmlEsc(opts.verifyUrl || "");
  const green = status === CONFIG.tier_pass;
  const accent = green ? "#34d399" : (status === CONFIG.tier_held ? "#9aa4b2" : "#fbbf24");
  const W = 560, H = sub ? 190 : 176;
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "\u2026" : s);
  // 2026-08-19 patch57. 確認先のURLだけは、絶対に切らない。
  // 印刷したバッジを持っている人にとって、いまの状態を確かめる手段はこの1行しかない。
  // 途中で切れたURLは、確かめられないという点で、URLが無いのと同じ。
  // だから長いときは切るのではなく、字間を詰めて収める。切れることは無い。
  const epRaw = String(opts.endpoint || "");
  const verifyRaw = String(opts.verifyUrl || "");
  const line = (x, y, s, fill, size, maxW, extra) => {
    const est = String(s).length * size * 0.55;
    const squeeze = est > maxW ? ' textLength="' + maxW + '" lengthAdjust="spacingAndGlyphs"' : "";
    return '<text x="' + x + '" y="' + y + '" fill="' + fill + '" font-size="' + size + '"' + (extra || "") + squeeze + '>' + xmlEsc(s) + '</text>';
  };
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" ' +
    'aria-label="MCP conduct ' + xmlEsc(status) + ' for ' + name + ', measured ' + when + '">' +
    '<rect width="' + W + '" height="' + H + '" rx="14" fill="#0b0b0e"/>' +
    '<rect x="0.5" y="0.5" width="' + (W - 1) + '" height="' + (H - 1) + '" rx="13.5" fill="none" stroke="rgba(255,255,255,.10)"/>' +
    '<rect x="0" y="0" width="6" height="' + H + '" rx="3" fill="' + accent + '"/>' +
    '<g font-family="Inter,Helvetica,Arial,sans-serif">' +
    '<text x="28" y="34" fill="#6f6f7a" font-size="11" letter-spacing="2.4">HORIZON SHIELD</text>' +
    '<text x="28" y="64" fill="' + accent + '" font-size="21" font-weight="700">MCP conduct ' + xmlEsc(status) + '</text>' +
    line(28, 92, String(opts.name || opts.endpoint || "unmeasured endpoint"), "#f4f4f5", 15, 462, ' font-weight="600"') +
    (sub ? line(28, 112, String(opts.sub || ""), "#a9a9b3", 11.5, 462) : "") +
    line(28, (sub ? 136 : 122), epRaw, "#6f6f7a", 10.5, 504, ' font-family="ui-monospace,Menlo,monospace"') +
    line(28, (sub ? 156 : 142), "measured " + String(opts.when || ""), "#6f6f7a", 10.5, 240) +
    line(28, (sub ? 174 : 160), "verify at " + verifyRaw, "#8a8a95", 10.5, 504) +
    '</g>' +
    '<g transform="translate(' + (W - 62) + ',26)">' +
    '<circle cx="18" cy="18" r="17" fill="none" stroke="' + accent + '" stroke-width="2" opacity="' + (green ? "1" : ".45") + '"/>' +
    (green ? '<path d="M10 18.5 L16 24 L26 12" fill="none" stroke="' + accent + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' : '') +
    '</g></svg>';
}

// --- Per endpoint permalink. One citable URL per measured server.
// /e/{host}{path} reconstructs the endpoint. Unlisted returns 404 on purpose:
// we do not mint an empty page for an endpoint nobody has measured.

// ---- 機械が依存できるようにするための面 ----
// ここで足しているのは、この登記簿を「人が英語のページを読んで理解する」以外の
// 経路で使えるようにするためのものだけだ。判定そのものには一切影響しない。
// 4行が verified で、その4行が全部こちらのものである、という事実も変わらない。

function openapiDocBase(origin) {
  const ok = { description: "OK" };
  const g = (summary, description) => ({ get: { summary, description, responses: { "200": ok } } });
  return {
    openapi: "3.1.0",
    info: {
      title: "MCP conduct register",
      version: CONFIG.version,
      description:
        "A register of measured conduct for MCP endpoints. Five stated conditions are measured on a schedule. " +
        "A condition that could not be measured is never counted as a pass, including for the operator of this gate. " +
        "Read only. No account, no key, no fee. Every verdict carries a SHA-256 that a stranger can recompute.",
      license: { name: "MIT", url: "https://opensource.org/licenses/MIT" },
      contact: { url: "https://shield.the-horizons-innovation.com/verify-directory/" }
    },
    servers: [{ url: origin }],
    paths: {
      "/register": g("Every row in the register", "Rows are scheduled measurements, not endorsements. An endpoint that is absent has simply never been measured."),
      "/verified.json": g("Only the rows that passed every measured condition", "A schema.org Dataset. Returns zero rows when zero rows pass. The bar is not lowered to avoid an empty list."),
      "/history": g("Past measurements for one endpoint", "Query with ?endpoint=. Records are appended, never edited. The gate keeps the most recent " + HISTORY_MAX + " per endpoint (30 until 2026-09-05); older records leave this response, so archive the export."),
      "/changes": g("State changes only", "A change means a condition flipped, not merely that a new verdict was issued."),
      "/feed.xml": g("The same changes as an Atom feed", "For subscribing rather than polling."),
      "/sitemap.xml": g("One URL per measured endpoint", "Only endpoints that have actually been measured appear. No page is minted for an endpoint nobody has measured."),
      "/e/{host}{path}": g("The permanent page for one measured endpoint", "Carries the verdict, the time it was taken, the SHA-256 of the record, and the command to recompute it. 404 when the endpoint has never been measured."),
      "/badge": g("A badge drawn from the register at request time", "Query with ?endpoint=. Short cache, so a green cannot be kept up after the row stops being green."),
      "/embed": g("The verification envelope, ready to paste on your own site", "Query with ?endpoint=. The text twin of the badge: JSON-LD for crawlers and the same statement as visible text for language models that fetch the page. Carries status, the record sha256, the recompute recipe and what it does not establish; never a score. Add format=json for the JSON-LD alone. A copy is a snapshot with its date inside; the /e/ page is the live statement."),
      "/badge/seal": g("A larger badge, sized for print and for other people's sites", "Query with ?endpoint=. Carries the operator label, the endpoint, the measurement date and the verify URL. Add download=1 to receive it as a file. A downloaded file is a snapshot: the date is drawn into the image for exactly that reason, and the live row remains the only current statement."),
      "/spec": g("The five conditions, stated in full", "Includes what a pass does not mean."),
      "/ext/conduct/v1": g("A2A Conduct Extension v1 (the URI is the identifier)", "JSON by default. Accept: text/markdown returns the specification text. Declared by agent cards under capabilities.extensions[]."),
      "/ext/legal-entity/v1": g("A2A Legal Entity Extension v1 (the URI is the identifier)", "JSON by default. Accept: text/markdown returns the specification text. Declared by agent cards under capabilities.extensions[]; puts the legal entity identifier inside the signed bytes."),
      "/self": g("This gate measured against its own conditions", "It does not currently pass all of them, and the reason is published."),
      "/health": g("Liveness and the deployed commit", ""),
      "/recompute": {
        post: {
          summary: "Work out which canonicalization reproduces a claimed hash",
          description:
            "Send a JSON object as it was published, and a SHA-256 somebody claims was taken over it. " +
            "Returns every recipe that reproduces the value, whether that recipe is RFC 8785 JCS, how many " +
            "combinations were tried, and the exact space they covered. A hash that could not be reproduced " +
            "is reported as not reproduced with the number of combinations tried, and never as invalid. " +
            "Omit the claimed hash to receive canonical forms and their hashes instead, so a reading can be " +
            "held by someone who does not operate the source. Contacts nothing. Stores nothing.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["object"], properties: {
              object: { type: "object", description: "The JSON object as published." },
              claimed: { type: "string", description: "Optional. 64 hex characters. Omit to receive canonical forms." },
              max_candidates: { type: "integer", description: "Optional upper bound on combinations tried." }
            } } } }
          },
          responses: { "200": ok }
        }
      },
      "/verify-event": {
        post: {
          summary: "Recompute a NIP-01 event id and verify its BIP340 signature",
          description:
            "Computed here from the curve parameters, with no library and no network call, so neither the " +
            "issuer's own verification service nor a dependency has to be trusted. For each field name given, " +
            "the answer states whether it sits inside the signed bytes or beside them. A valid signature shows " +
            "that the holder of the key signed those bytes. It does not make the bytes true.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["event"], properties: {
              event: { type: "object", description: "A complete signed event with id, pubkey, created_at, kind, tags, content and sig." },
              assert_inside: { type: "array", items: { type: "string" }, description: "Optional field names to locate inside the signed bytes. Both content and tags are searched, and the answer says which one carried the field." }
            } } } }
          },
          responses: { "200": ok }
        }
      },
      "/mould": g("Mould records. What class of assumption a fix came from, where the author searched for it, and what they found. A record with an empty search is published as such.", ""),
      "/sweep/last": g("When the last scheduled re-measurement ran, under which coordinate rule, and why", ""),
      "/sweep/day": g("Every sweep run of one UTC day (query day=YYYY-MM-DD, default today), and whether every row due that day was measured or excused (complete, missing). A failed read is 503, never an empty day", ""),
      "/nenrin/window": g("The instant coordinate's public window: salt commitment at creation, pinned rule, beacon, salt revealed after the window closes (0.3.5), and since 0.4.0 whether the commitment was filed to the ledger witness intake before the window opened", ""),
      "/register/lookup": g("One read before connecting (conduct-v1.1 section 7): status verified / pending / declined / unknown, the last published ring's counts, where the record lives, and what the answer does not establish. Query endpoint=<https MCP endpoint>. Cached 24 hours. No score.", ""),
      "/watchlist": g("Endpoints scheduled for re-measurement", ""),
      "/.well-known/agent-card.json": g("A2A agent card for this gate", ""),
      "/.well-known/mcp-register.json": g("Machine readable summary of the register", ""),
      "/check": {
        post: {
          summary: "Measure one endpoint now",
          "x-known-limitation": KNOWN_UA_LIMITATION,
          description:
            "Measures the stated conditions against the endpoint you name. Determinism stays unmeasured unless the owner has recorded consent, " +
            "because measuring it requires calling a tool on someone else's server.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["endpoint"], properties: {
              endpoint: { type: "string", format: "uri", description: "The MCP endpoint to measure." },
              allow_tool_call: { type: "boolean", description: "Only the owner of the endpoint may set this true." }
            } } } }
          },
          responses: { "200": ok }
        }
      },
      "/mcp": {
        post: { summary: "The same register over MCP", description: "Streamable HTTP, JSON-RPC 2.0.", responses: { "200": ok } }
      }
    }
  };
}

// 2026-09-27. /openapi.json を、読む側がエージェントでも一読で動ける記述にする。
// 外部の agent-readiness 監査 (38/100) が拾った穴: operationId も例も無い、冪等性・副作用・取り消し方が書いてない、
// 認証が要らん事すら機械に読めん、匿名で登録できる口 (POST /watch) と型の付いた通知 (webhook) が記述に無い。
// 経路も判定も status も条件も 1 バイトも動かさん。変わるのはこの文書の本文だけ。card も触らんので再署名は要らん、
// CONFIG.version も上げん。足した口 (/is-verified, /record/{record_sha256}, /watch, /a2a, /keys/*, did, jwks) は
// 前から配っとった物で、記述から漏れとっただけ。例は 2026-09-27 に本番から取った応答の抜粋で、そうと書く。
// 守りは test/openapi_agent_ready.test.mjs: 全操作に operationId と三つの x- 欄、宣言した口が全部実在、例が本物の形。
const OA_CAPTURED = "Abbreviated live response captured from gate.horizonshield.dev on 2026-09-27 (gate 0.4.15, commit 9475e33415c3). Values move with every measurement; the shape does not.";
const OA_EP_Q = { name: "endpoint", in: "query", required: true, description: "The https URL of an MCP endpoint, exactly as it appears on the register.", schema: { type: "string", format: "uri" }, example: "https://mcp.horizonshield.dev/mcp" };
const OA_READ = {
  "x-side-effects": [],
  "x-idempotent": true,
  "x-reversibility": { kind: "not_applicable", reason: "Reads only. Nothing is written that an agent would need to undo." }
};
const OA_REC_SHA = "8c78153b24677fe667158322f1703b2d93c36a353e1d31da619f92585d1ca244";
const OA_EXAMPLES = {
  // 2026-10-13: the three fix markers (concurrency audit G2 to G5) added to the captured shape; the test demands key parity with the live route.
  // 2026-11-05 (0.4.23): measured_from added the same way, with the gate's default value.
  "/health": { ok: true, gate_version: "0.4.15", gate_commit: "9475e33415c3", measured_from: { platform: "cloudflare", origin: "https://gate.horizonshield.dev" }, mould_index: "per-key-20261013", removed_stones: "per-key-20261013", sweep: "single-flight-20261013" },
  "/register/lookup": {
    endpoint: "https://mcp.horizonshield.dev/mcp",
    status: "pending",
    status_meaning: "Measured, not currently passing every condition. Often only because determinism is unmeasured without the owner's consent, which is not a failure. Read the record.",
    last_measured: { at: "2026-09-26T18:00:18.646Z", status: "pending", record_sha256: OA_REC_SHA, record_url: "https://gate.horizonshield.dev/record/" + OA_REC_SHA, coordinate: { derived: true, window_id: "w2960" } },
    measurements: 52,
    establishes: ["..."],
    does_not_establish: ["..."]
  },
  "/is-verified": {
    endpoint: "https://mcp.horizonshield.dev/mcp",
    on_register: true,
    state: "pending",
    verified: null,
    measured_at: "2026-09-26T18:00:18.646Z",
    record_sha256: OA_REC_SHA,
    record_url: "https://gate.horizonshield.dev/record/" + OA_REC_SHA,
    gate_commit: "9475e33415c3"
  }
};
// [method, operationId, tag, media type of the 200 body, extra fields]
const OA_OPS = {
  "/register": ["get", "listRegister", "register", "application/json"],
  "/verified.json": ["get", "listVerified", "register", "application/json"],
  "/history": ["get", "getHistory", "register", "application/json", { parameters: [OA_EP_Q] }],
  "/changes": ["get", "listChanges", "events", "application/json"],
  "/feed.xml": ["get", "getChangesFeed", "events", "application/atom+xml"],
  "/sitemap.xml": ["get", "getSitemap", "discovery", "application/xml"],
  "/e/{host}{path}": ["get", "getEndpointPage", "register", "text/html", { parameters: [
    { name: "host", in: "path", required: true, description: "Host of the measured endpoint, without https://.", schema: { type: "string" }, example: "mcp.horizonshield.dev" },
    { name: "path", in: "path", required: true, description: "Path of the measured endpoint, starting with a slash.", schema: { type: "string" }, example: "/mcp" }
  ] }],
  "/badge": ["get", "getBadge", "embed", "image/svg+xml", { parameters: [OA_EP_Q] }],
  "/embed": ["get", "getEmbed", "embed", "text/plain", { parameters: [OA_EP_Q, { name: "format", in: "query", required: false, description: "json returns the JSON-LD alone.", schema: { type: "string", enum: ["json"] } }] }],
  "/badge/seal": ["get", "getSeal", "embed", "image/svg+xml", { parameters: [OA_EP_Q, { name: "download", in: "query", required: false, description: "1 returns the image as a file.", schema: { type: "string", enum: ["1"] } }] }],
  "/spec": ["get", "getSpec", "specification", "application/json", { "x-side-effects": ["increments an anonymous aggregate counter (spec_hits); no answer depends on it"] }],
  "/ext/conduct/v1": ["get", "getConductExtension", "specification", "application/json"],
  "/ext/legal-entity/v1": ["get", "getLegalEntityExtension", "specification", "application/json"],
  "/self": ["get", "getSelfMeasurement", "register", "application/json"],
  "/health": ["get", "getHealth", "operations", "application/json"],
  "/mould": ["get", "listMouldRecords", "specification", "application/json"],
  "/sweep/last": ["get", "getLastSweep", "operations", "application/json"],
  "/sweep/day": ["get", "getSweepDay", "operations", "application/json"],
  "/nenrin/window": ["get", "getCoordinateWindow", "operations", "application/json"],
  "/register/lookup": ["get", "lookupEndpoint", "register", "application/json", { parameters: [OA_EP_Q] }],
  "/watchlist": ["get", "listWatchlist", "register", "application/json"],
  "/.well-known/agent-card.json": ["get", "getAgentCard", "discovery", "application/json"],
  "/.well-known/mcp-register.json": ["get", "getRegisterSummary", "discovery", "application/json"]
};
const OA_ADDED = {
  "/is-verified": { get: { summary: "Is this endpoint verified right now", description: "verified is true only for a full pass of the latest scheduled measurement and null in every other case, never false. record_url returns the exact bytes that record_sha256 hashes.", parameters: [OA_EP_Q] } },
  "/record/{record_sha256}": { get: { summary: "The exact bytes of one verdict", description: "The body is the verdict with record_sha256 and recompute_note removed, exactly as hashed, so SHA-256 of the body equals the path. Immutable: cached for a year, because those bytes never change.", parameters: [{ name: "record_sha256", in: "path", required: true, description: "64 lower case hex characters.", schema: { type: "string", pattern: "^[0-9a-f]{64}$" }, example: OA_REC_SHA }] } },
  "/keys/operator.json": { get: { summary: "The operator's Ed25519 authorization key", description: "Verifies TSUGI authorizations (nenrin-authorization-v1). 404 when not configured, never an empty 200. The private key is not in this Worker." } },
  "/keys/agreement.json": { get: { summary: "The agreement record signing key", description: "a2a-agreement-v1.1 records carry their key inside the signed bytes; this URL only answers whether the key is the one this domain serves." } },
  "/keys/witness.json": { get: { summary: "The witness key this gate signs observations with", description: "Separate from the operator key and the card key." } },
  "/.well-known/did.json": { get: { summary: "DID document for did:web:gate.horizonshield.dev", description: "Binds the card signing key (and the operator key when present) to this domain without any registry." } },
  "/.well-known/agent-card-signatures.json": { get: { summary: "Which card signature covers which bytes", description: "The card carries two ES256 signatures by one key: one over RFC 8785 of the served card, one over the official A2A SDK form. This names each, with the payload recipe and the payload's SHA-256, so a reader can recompute both without asking." } },
  "/.well-known/jwks.json": { get: { summary: "JWKS for the agent card signature", description: "The key that verifies the A2A section 8.4 signature on /.well-known/agent-card.json." } },
  "/.well-known/key-history.json": { get: { summary: "Every public key this domain has signed with, and its status", description: "key-history-v1: card, agreement, witness and operator keys, when each began, whether it is active, retired or revoked, and the rule under which a revoked key's signature still counts. history_sha256 is anchored on the JIDEC ledger when the list changes." } },
  "/watch": {
    get: { summary: "Is this endpoint on the schedule", description: "Reports registered true or false. Rows fixed in the gate's own source report false here and are still measured.", parameters: [OA_EP_Q] },
    post: {
      summary: "Put an endpoint on the measurement schedule, without an account",
      description: "Anyone may add any https endpoint. No human approves it, and no human needs to. The row records requested_by (operator or anonymous) and what the origin's " + CONSENT_WELL_KNOWN_PATH + " said at that moment. The owner of the origin can decline at any time with listing: decline in that file; the row then stays and says declined, and no verdict is produced. The verdict is identical for every tier.",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["endpoint"], properties: {
        endpoint: { type: "string", format: "uri", description: "https URL of the MCP endpoint." },
        webhook: { type: ["string", "null"], format: "uri", description: "Optional https URL that receives the conformance_change event (see webhooks). null clears it." }
      } }, example: { endpoint: "https://example.com/mcp" } } } },
      responses: {
        "200": { description: "Row written or already present.", content: { "application/json": { schema: { type: "object" } } } },
        "400": { $ref: "#/components/responses/Error" },
        "429": { description: "The register holds " + REGISTRY_MAX + " rows and this endpoint is not one of them. Nothing was written.", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
        "503": { $ref: "#/components/responses/Error" }
      },
      "x-side-effects": ["writes one row to the register (or updates only its webhook when the row exists)", "reads " + CONSENT_WELL_KNOWN_PATH + " on the named origin once"],
      "x-idempotent": true,
      "x-reversibility": { kind: "owner_or_operator", reason: "The owner of the origin stops measurement by publishing listing: decline; the operator removes a row with a stated reason that is published on /watchlist. Measurements already taken are records and are never deleted." }
    }
  },
  "/a2a": { post: { summary: "The same register over A2A", description: "JSON-RPC, A2A 1.0 (SendMessage) and 0.3 (message/send). Also answers nenrin-witness-request-v1 with a signed observation.", requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } } } }
};
const OA_WRITE_SEMANTICS = {
  "/recompute": ["recomputeHash", "tools", [], true, { kind: "not_applicable", reason: "Contacts nothing and stores nothing. A pure function of the request body." }],
  "/verify-event": ["verifyNostrEvent", "tools", [], true, { kind: "not_applicable", reason: "Contacts nothing and stores nothing. A pure function of the request body." }],
  "/check": ["checkEndpoint", "tools", [
    "sends HTTP requests to the named endpoint and its origin (the requests a scheduled measurement would send)",
    "calls one tool on that server only when its owner has recorded consent in " + CONSENT_WELL_KNOWN_PATH + "; a request field alone does not",
    "increments anonymous aggregate usage counters",
    "does not write a verdict to the register; only the scheduled sweep writes records"
  ], false, { kind: "not_applicable", reason: "Nothing on this gate needs undoing. The requests already sent to the named server cannot be unsent, so run it only against servers you mean to measure." }],
  "/mcp": ["callMcp", "tools", ["tools/call check_conformance has the side effects of POST /check; every other method reads only"], false, { kind: "not_applicable", reason: "Same as the underlying operation." }],
  "/a2a": ["callA2a", "tools", ["a witness_request makes this gate measure the named public surfaces once and sign what it saw"], false, { kind: "not_applicable", reason: "Same as the underlying operation." }]
};
const OA_ADDED_IDS = {
  "/is-verified": ["isVerified", "register", "application/json"],
  "/record/{record_sha256}": ["getRecordBytes", "register", "application/json"],
  "/keys/operator.json": ["getOperatorKey", "keys", "application/json"],
  "/keys/agreement.json": ["getAgreementKey", "keys", "application/json"],
  "/keys/witness.json": ["getWitnessKey", "keys", "application/json"],
  "/.well-known/did.json": ["getDidDocument", "keys", "application/json"],
  "/.well-known/agent-card-signatures.json": ["getCardSignatureForms", "keys", "application/json"],
  "/.well-known/jwks.json": ["getJwks", "keys", "application/json"],
  "/.well-known/key-history.json": ["getKeyHistory", "keys", "application/json"],
  "/watch": ["getWatch", "register", "application/json"]
};

function openapiDoc(origin) {
  const doc = openapiDocBase(origin);
  const P = doc.paths;
  for (const [p, ops] of Object.entries(OA_ADDED)) P[p] = Object.assign(P[p] || {}, ops);
  const jsonOk = (type, p) => {
    const c = {};
    c[type] = type === "application/json" ? { schema: { type: "object" } } : { schema: { type: "string" } };
    if (OA_EXAMPLES[p]) c[type].examples = { live_2026_09_27: { summary: OA_CAPTURED, value: OA_EXAMPLES[p] } };
    return { description: "OK", content: c };
  };
  const readOp = (p, method, id, tag, type, extra) => {
    const op = P[p] && P[p][method];
    if (!op) return;
    op.operationId = id;
    op.tags = [tag];
    op.responses = Object.assign({}, op.responses, { "200": jsonOk(type, p) });
    if (op.parameters === undefined && extra && extra.parameters) op.parameters = extra.parameters;
    if ((op.parameters || []).some((x) => x.name === "endpoint")) op.responses["400"] = { $ref: "#/components/responses/Error" };
    if (p === "/e/{host}{path}" || p === "/record/{record_sha256}" || p.startsWith("/keys/")) op.responses["404"] = { $ref: "#/components/responses/Error" };
    Object.assign(op, OA_READ, extra ? Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "parameters")) : {});
  };
  for (const [p, [m, id, tag, type, extra]] of Object.entries(OA_OPS)) readOp(p, m, id, tag, type, extra);
  for (const [p, [id, tag, type]] of Object.entries(OA_ADDED_IDS)) readOp(p, "get", id, tag, type);
  if (P["/watch"] && P["/watch"].post) { P["/watch"].post.operationId = "watchEndpoint"; P["/watch"].post.tags = ["register"]; }
  for (const [p, [id, tag, effects, idem, rev]] of Object.entries(OA_WRITE_SEMANTICS)) {
    const op = P[p] && P[p].post;
    if (!op) continue;
    op.operationId = id;
    op.tags = [tag];
    op.responses = Object.assign({}, op.responses, {
      "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } },
      "400": { $ref: "#/components/responses/Error" }
    });
    if (p === "/check") op.responses["500"] = { $ref: "#/components/responses/Error" };
    op["x-side-effects"] = effects;
    op["x-idempotent"] = idem;
    op["x-reversibility"] = rev;
  }
  if (P["/check"] && P["/check"].post) {
    const b = P["/check"].post.requestBody.content["application/json"];
    b.example = { endpoint: "https://example.com/mcp" };
    P["/check"].get = Object.assign({ summary: "How to call POST /check", description: "Returns usage text. Measures nothing.", operationId: "checkUsage", tags: ["tools"], responses: { "200": jsonOk("application/json", "/check") } }, OA_READ);
  }
  if (P["/recompute"] && P["/recompute"].post) P["/recompute"].post.requestBody.content["application/json"].example = { object: { b: 1, a: "x" } };
  doc.security = [];
  doc.tags = [
    { name: "register", description: "Rows, verdicts and the exact bytes each verdict hashes." },
    { name: "events", description: "What changed, for polling or subscribing." },
    { name: "tools", description: "Operations that compute an answer from what you send." },
    { name: "embed", description: "Badges and envelopes for other people's pages." },
    { name: "specification", description: "The conditions and extensions, stated in full." },
    { name: "keys", description: "Public keys and the DID document. No private key lives in this Worker." },
    { name: "discovery", description: "Cards and maps for crawlers and agents." },
    { name: "operations", description: "Liveness, deployed commit, and the time coordinate of the schedule." }
  ];
  doc.components = {
    securitySchemes: {
      operator: { type: "apiKey", in: "header", name: "x-sweep-token", description: "Operator only. Required by no operation in this document; declared so that its absence from every operation is a statement, not an omission." }
    },
    schemas: {
      Error: { type: "object", required: ["error"], properties: {
        error: { type: "string", description: "A stable reason code, for example endpoint_required, invalid_url, https_required, endpoint_host_rejected, invalid_json, registry_full, storage_unavailable, check_failed, not_found." },
        note: { type: "string" }, hint: { type: "string" }, reason: { type: "string" }, message: { type: "string" }
      } }
    },
    responses: {
      Error: { description: "The request was refused or could not be answered. The body names why; an error is never dressed as an answer (for example storage_unavailable is not 'not verified').", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }
    }
  };
  doc.webhooks = {
    conformance_change: { post: {
      summary: "A condition flipped or the declared surface moved on a watched endpoint",
      description: "Sent after a scheduled measurement to the webhook given on POST /watch, only when a condition flips or the declared surface moves (a tool added, removed or redefined), and once when the endpoint has not answered three times in a row. Never otherwise. No retry.",
      requestBody: { content: { "application/json": { schema: { type: "object", required: ["event", "endpoint", "at", "status"], properties: {
        event: { const: "conformance_change" }, endpoint: { type: "string", format: "uri" }, at: { type: "string", format: "date-time" },
        status: { type: "string", description: "The verdict status as defined by /spec, for example verified or pending." }, reachable: { type: ["boolean", "null"] },
        conditions_changed: { type: "array" }, surface_changed: { type: ["object", "null"] }, history: { type: "string" }, note: { type: "string" }
      } } } } },
      responses: { "2XX": { description: "Any 2xx is recorded as delivered." } }
    } },
    measured: { post: {
      summary: "Every scheduled measurement, sent to the owner's notify URL",
      description: "Sent only when " + CONSENT_WELL_KNOWN_PATH + " on the endpoint's origin names a notify URL (conduct-v1.1 section 11.5). At most once per hour per endpoint, never from POST /check, never to an IP literal or a local name, no retry.",
      requestBody: { content: { "application/json": { schema: { type: "object", required: ["event", "endpoint", "at", "status"], properties: {
        event: { const: "measured" }, endpoint: { type: "string", format: "uri" }, at: { type: "string", format: "date-time" }, status: { type: "string" },
        reachable: { type: ["boolean", "null"] }, record_sha256: { type: ["string", "null"], pattern: "^[0-9a-f]{64}$" }, changed: { type: "boolean" },
        conditions_changed: { type: "array" }, surface_changed: { type: ["object", "null"] },
        establishes: { type: ["array", "null"], items: { type: "string" } }, does_not_establish: { type: ["array", "null"], items: { type: "string" } },
        history: { type: "string", format: "uri" }, lookup: { type: "string", format: "uri" }, note: { type: "string" }
      } } } } },
      responses: { "2XX": { description: "The status is written to notify_status on the sweep record." } }
    } }
  };
  doc["x-agent-guidance"] = {
    authentication: "None. Every operation in this document is anonymous: security is an empty list. There is no protected resource, so there is no OAuth protected resource metadata (RFC 9728) and no delegated identity to present. Routes that take x-sweep-token (POST /sweep, POST /mould, DELETE /watch, POST /register/quarantine, GET /nenrin/probe, and tier paid on POST /watch) are operator only; they are declared as components.securitySchemes.operator, the same scheme the agent card declares, and no operation in this document requires it.",
    registration: "Not needed to read, check or recompute anything. To be measured on a schedule, POST /watch; no human approves it.",
    start_here: ["GET /register/lookup?endpoint=... before connecting to an MCP server", "GET /record/{record_sha256} to hold the exact bytes of a verdict", "POST /recompute to reproduce a hash without trusting this gate"],
    idempotency: "Every GET is safe and idempotent. POST /recompute and POST /verify-event are pure functions. POST /watch is idempotent on endpoint. POST /check is not idempotent, because it sends requests to a third party each time; prefer /register/lookup when a recent measurement will do.",
    dry_run: "No flag, because no operation here changes state an agent would need to preview except POST /watch, and its preview is GET /watch?endpoint= together with GET /register/lookup?endpoint=. POST /check without allow_tool_call is already the non-invasive form: no tool on the named server is called.",
    rate_limits: "No per-caller quota is enforced by this gate. POST /watch refuses with 429 once the register holds " + REGISTRY_MAX + " rows. Please do not poll: /register/lookup is cacheable for 24 hours, /record/{record_sha256} forever, and most other responses for 60 seconds. Scheduled measurement runs at 18:00 UTC.",
    consent: "Measurement of determinism calls a tool on someone else's server, so it happens only with the owner's consent in " + CONSENT_WELL_KNOWN_PATH + " on the origin. The same file lets an owner decline listing and name a notify URL.",
    measurement_user_agent: KNOWN_UA_LIMITATION,
    commerce: "Nothing is purchasable through this API and no agentic commerce endpoint is offered. A paid tier changes cadence and alerts only, is arranged with the operator by contact, and never changes a verdict.",
    errors: "Errors are JSON with an error code (components.schemas.Error). A missing measurement is never reported as a failure, and missing storage is never reported as not verified.",
    events: "Poll GET /changes or subscribe to /feed.xml, or receive the typed webhooks listed under webhooks.",
    what_this_does_not_establish: "A verdict measures conduct and disclosure on stated conditions. It does not say a server's answers are correct, that it is safe, or that the business behind it is competent."
  };
  return doc;
}

function sitemapXml(origin, rows) {
  const seen = new Set();
  const urls = [];
  urls.push({ loc: "https://shield.the-horizons-innovation.com/verify-directory/", pri: "1.0", freq: "daily" });
  urls.push({ loc: "https://shield.the-horizons-innovation.com/verify-directory/recompute/", pri: "0.9", freq: "weekly" });
  for (const r of rows) {
    if (!r || !r.endpoint) continue;
    const loc = encodeURI(origin + "/e/" + String(r.endpoint).replace(/^https?:\/\//, ""));
    if (seen.has(loc)) continue;
    seen.add(loc);
    const at = (r.latest && r.latest.at) ? String(r.latest.at).slice(0, 10) : "";
    urls.push({ loc: loc, pri: "0.8", freq: "daily", mod: at });
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((u) =>
      "  <url><loc>" + esc(u.loc) + "</loc>" +
      (u.mod ? "<lastmod>" + esc(u.mod) + "</lastmod>" : "") +
      "<changefreq>" + u.freq + "</changefreq><priority>" + u.pri + "</priority></url>"
    ).join("\n") +
    "\n</urlset>\n";
}

function atomFeed(origin, changes) {
  const list = changes.slice().reverse().slice(0, 50);
  const newest = list.length && list[0].at ? String(list[0].at) : "1970-01-01T00:00:00Z";
  const entries = list.map((c) => {
    const ep = String(c.endpoint || "unknown");
    const at = String(c.at || newest);
    const path = encodeURI(origin + "/e/" + ep.replace(/^https?:\/\//, ""));
    const id = path + "#" + encodeURIComponent(at);
    const title = ep + ": " + String(c.status_from || "unmeasured") + " to " + String(c.status_to || "unknown");
    const body =
      "Condition changes: " + String(c.summary || "not recorded") + ". " +
      "Reachable at the time of measurement: " + (c.reachable === true ? "yes" : (c.reachable === false ? "no" : "not measured")) + ". " +
      "This entry records that a condition flipped. It is not a statement about the operator.";
    return "  <entry>\n" +
      "    <title>" + esc(title) + "</title>\n" +
      "    <id>" + esc(id) + "</id>\n" +
      "    <updated>" + esc(at) + "</updated>\n" +
      '    <link rel="alternate" href="' + esc(path) + '"/>\n' +
      "    <summary>" + esc(body) + "</summary>\n" +
      "  </entry>";
  }).join("\n");
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<feed xmlns="http://www.w3.org/2005/Atom">\n' +
    "  <title>MCP conduct register: state changes</title>\n" +
    "  <subtitle>A change means a condition flipped, not merely that a new verdict was issued.</subtitle>\n" +
    "  <id>" + esc(origin + "/feed.xml") + "</id>\n" +
    '  <link rel="self" href="' + esc(origin + "/feed.xml") + '"/>\n' +
    '  <link rel="alternate" href="https://shield.the-horizons-innovation.com/verify-directory/"/>\n' +
    "  <updated>" + esc(newest) + "</updated>\n" +
    (entries ? entries + "\n" : "") +
    "</feed>\n";
}

function securityTxt(origin) {
  return [
    "Contact: mailto:contact@the-horizons-innovation.com",
    // 2026-10-03. RFC 9116 makes Expires REQUIRED; it was missing. Policy now points at the disclosure policy.
    "Expires: 2027-10-03T00:00:00.000Z",
    "Preferred-Languages: en, ja",
    "Canonical: " + origin + "/.well-known/security.txt",
    "Policy: https://shield.the-horizons-innovation.com/security/",
    "Acknowledgments: https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/README.md",
    "",
    "# This service publishes verdicts about other people's servers.",
    "# If a verdict here is wrong, that is a security problem, not a support ticket.",
    "# Send the endpoint, what you measured, and from where. A report that contradicts",
    "# our own measurement is the most useful kind, and it will be published either way."
  ].join("\n") + "\n";
}

// ---- verification envelope: the text twin of the badge (2026-09-07) ----------------------------
// A badge is a picture. A crawler indexes it as an image and a language model that fetches this
// page never sees what is inside it. This block says the same thing in words a retrieval layer
// reads: what was measured, where the record lives, its sha256, how to recompute it, and, never
// omitted, what it does not establish. It carries no score and no rank: status is a state
// (verified / pending / declined) and does_not_establish is always present, so a quotation of it
// cannot turn into a recommendation (the same discipline as the verdict arrays, 0.4.0).
// It is served twice on purpose: as JSON-LD in <head> for crawlers, and as visible text in <body>
// for fetchers that strip <script> (measured 2026-09-07: a browsing agent's text view of a page
// carrying JSON-LD contained none of it). Same values in both. Nothing here is a new claim; every
// value is copied from the row and its latest history entry.
const ENVELOPE_DNE_FALLBACK = [
  "that the endpoint is safe, correct, honest, or fit for any purpose; this gate measures conduct and disclosure only",
  "that any answer the endpoint gives is correct or of good quality",
  "that the compensation declaration is true",
  "conditions not measured on the latest run, other instants, other vantages"
];
function envelopeStatus(row) {
  if (row.quarantined && row.quarantined.active) return "quarantined";
  if (row.owner_declined) return "declined";
  if (!row.latest || !row.latest.status) return "pending";
  return row.latest.status === CONFIG.tier_pass ? "verified" : "pending";
}
function conductEnvelope(origin, row) {
  const ep = String(row.endpoint);
  const latest = row.latest || {};
  const status = envelopeStatus(row);
  const dne = (Array.isArray(latest.does_not_establish) && latest.does_not_establish.length) ? latest.does_not_establish : ENVELOPE_DNE_FALLBACK;
  const est = Array.isArray(latest.establishes) ? latest.establishes : [];
  const self = origin + "/e/" + ep.replace(/^https?:\/\//, "");
  const obj = {
    "@context": ["https://schema.org", { conduct: CONDUCT_EXT_URI + "#" }],
    "@type": "CreativeWork",
    "@id": self + "#conduct",
    additionalType: CONDUCT_EXT_URI,
    name: "Independent conduct record for " + ep,
    url: latest.record_url || row.history_url,
    "conduct:history": row.history_url,
    creator: { "@type": "Organization", name: "HORIZON SHIELD MCP Verification Gate", url: origin },
    about: { "@type": "WebAPI", name: ep, url: ep },
    "conduct:status": status,
    "conduct:does_not_establish": dne,
    "conduct:register_lookup": origin + "/register/lookup?endpoint=" + encodeURIComponent(ep),
    "conduct:witness_intake": "https://ledger.horizonshield.dev/witness",
    isBasedOn: origin + "/spec",
    usageInfo: latest.record_url
      ? "Fetch url. The body is the hashed verdict itself (record_sha256 and recompute_note removed); SHA-256 of the body equals identifier.value. conduct:history lists every measurement. This is a state, not a score, and not a recommendation."
      : "identifier.value is the sha of a verdict measured before this gate began storing the hashed bytes (0.4.1); it cannot be recomputed from any published object. conduct:history lists the measurements; entries there are summaries. The next scheduled measurement carries url pointing at its bytes. This is a state, not a score, and not a recommendation.",
    disambiguatingDescription: "Independent measurement of conduct, counts not scores. status=" + status + ". Does not establish: " + dne.join("; ") + "."
  };
  if (est.length) obj["conduct:establishes"] = est;
  if (latest.record_sha256) obj.identifier = { "@type": "PropertyValue", propertyID: "sha256", name: "record_sha256", value: latest.record_sha256 };
  if (latest.at) obj.dateModified = latest.at;
  return obj;
}
function envelopeVisibleHtml(envObj) {
  const li = (a) => a.map((s) => "<li>" + esc(s) + "</li>").join("");
  const est = envObj["conduct:establishes"] || [];
  const dne = envObj["conduct:does_not_establish"] || [];
  const sha = envObj.identifier ? envObj.identifier.value : "none yet";
  return '<section class="env" id="verification">' +
    '<h2>Verification, in words a machine can read</h2>' +
    '<p class="n">The badge above is a picture. This is the same statement as text, for search engines and for language models that fetch this page. It is a state, not a score, and not a recommendation.</p>' +
    '<table>' +
    '<tr><th>status</th><td>' + esc(envObj["conduct:status"]) + '</td></tr>' +
    '<tr><th>record sha256</th><td style="word-break:break-all">' + esc(sha) + '</td></tr>' +
    '<tr><th>record</th><td style="word-break:break-all"><a href="' + esc(envObj.url) + '">' + esc(envObj.url) + '</a>' + (String(envObj.url).indexOf("/record/") >= 0 ? " (the hashed bytes: sha256 of the body equals record sha256)" : " (history; the hashed bytes of this verdict were not stored, see recompute recipe)") + '</td></tr>' +
    (envObj["conduct:history"] && envObj["conduct:history"] !== envObj.url ? '<tr><th>history</th><td style="word-break:break-all"><a href="' + esc(envObj["conduct:history"]) + '">' + esc(envObj["conduct:history"]) + '</a></td></tr>' : '') +
    '<tr><th>recompute recipe</th><td><a href="' + esc(envObj.isBasedOn) + '">' + esc(envObj.isBasedOn) + '</a></td></tr>' +
    '<tr><th>one read before connecting</th><td style="word-break:break-all"><a href="' + esc(envObj["conduct:register_lookup"]) + '">' + esc(envObj["conduct:register_lookup"]) + '</a></td></tr>' +
    (envObj.dateModified ? '<tr><th>as of</th><td>' + esc(envObj.dateModified) + '</td></tr>' : '') +
    '</table>' +
    (est.length ? '<p><b>Establishes</b></p><ul>' + li(est) + '</ul>' : '') +
    '<p><b>Does not establish</b></p><ul>' + li(dne) + '</ul>' +
    '</section>';
}

function endpointPage(origin, row) {
  const ep = esc(row.endpoint);
  const st = esc((row.latest && row.latest.status) || "no measurement yet");
  const at = esc((row.latest && row.latest.at) || "");
  const sha = (row.latest && row.latest.record_sha256) || "";
  const self = origin + "/e/" + row.endpoint.replace(/^https?:\/\//, "");
  const label = row.operator_label ? esc(row.operator_label) : "";
  const why = row.why_not_verified ? esc(row.why_not_verified) : "";
  const surf = (row.latest && row.latest.surface) || null;
  const toolCount = surf && surf.tool_hashes ? Object.keys(surf.tool_hashes).length : 0;
  const lsc = row.last_surface_change || null;
  const envObj = conductEnvelope(origin, row);
  const ld = {
    "@context": "https://schema.org", "@type": "Dataset",
    "@id": self + "#dataset",
    name: "Measured conduct of " + row.endpoint,
    description: "Every scheduled measurement of this MCP endpoint, with the verdict, the time it was taken and the hash of the record. Generated by a script with no editorial input.",
    url: self, license: "https://opensource.org/licenses/MIT", isAccessibleForFree: true,
    isPartOf: { "@id": "https://shield.the-horizons-innovation.com/verify-directory/#dataset" },
    distribution: [{ "@type": "DataDownload", encodingFormat: "application/json", contentUrl: row.history_url }],
    variableMeasured: ["endpoint reachability", "agent card presence", "payer disclosure", "determinism", "record recomputability"]
  };
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + ep + ' : ' + st + ' | MCP conduct register</title>' +
    '<meta name="description" content="Measured conduct of ' + ep + '. Latest verdict ' + st + '.">' +
    '<link rel="canonical" href="' + self + '">' +
    '<meta name="robots" content="index,follow,max-snippet:-1">' +
    '<script type="application/ld+json">' + JSON.stringify(ld) + '</script>' +
    '<script type="application/ld+json">' + JSON.stringify(envObj) + '</script>' +
    '<style>body{background:#0a0a0a;color:#ddd;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;line-height:1.8;margin:0}' +
    '.w{max-width:760px;margin:0 auto;padding:40px 20px 60px}a{color:#f97316}' +
    'h1{font-size:19px;color:#fff;word-break:break-all;margin:6px 0 18px}' +
    'table{width:100%;border-collapse:collapse;margin:18px 0;font-size:14px}' +
    'th,td{border:1px solid #2a2a2a;padding:9px 11px;text-align:left;vertical-align:top}' +
    'th{background:#141414;color:#f97316;width:34%;font-weight:600}' +
    'pre{background:#141414;border:1px solid #2a2a2a;border-radius:9px;padding:13px;overflow-x:auto;font-size:13px}' +
    '.moved{background:#1a1206;border:1px solid #5a3a12;border-radius:9px;padding:13px 15px;margin:16px 0;font-size:13.5px;color:#f0c98a}' +
    '.moved b{color:#fbbf24}' +
    '.own{background:#0d1411;border:1px solid #234034;border-radius:9px;padding:15px 17px;margin:24px 0 8px;font-size:13.5px}' +
    '.own b{color:#fff}.own ul{margin:10px 0 0;padding-left:18px}.own li{margin:6px 0;color:#c3c3c3}' +
    '.n{color:#8a8a8a;font-size:13px}.env{margin-top:28px}.env h2{font-size:15px;color:#fff;margin:0 0 6px}.env ul{padding-left:18px}.env li{margin:4px 0;color:#c3c3c3}</style></head><body><div class="w">' +
    '<a href="https://shield.the-horizons-innovation.com/verify-directory/">back to the register</a>' +
    '<h1>' + ep + '</h1>' +
    '<img src="' + origin + '/badge?endpoint=' + encodeURIComponent(row.endpoint) + '" alt="MCP conduct: ' + st + '" height="20">' +
    '<table>' +
    (label ? '<tr><th>operator</th><td>' + label + '</td></tr>' : '') +
    '<tr><th>latest verdict</th><td>' + st + '</td></tr>' +
    '<tr><th>measured at</th><td>' + (at || 'not recorded') + '</td></tr>' +
    '<tr><th>measurements</th><td>' + (row.measurements === null ? 'see history' : row.measurements) + '</td></tr>' +
    '<tr><th>first measured</th><td>' + esc(row.first_at || 'not recorded') + '</td></tr>' +
    '<tr><th>cadence</th><td>' + esc(row.cadence || '') + '</td></tr>' +
    '<tr><th>tool call consent</th><td>' + (row.tool_call_consent ? 'given by the operator' : 'not given') + '</td></tr>' +
    '<tr><th>record sha256</th><td style="word-break:break-all">' + esc(sha || 'none yet') + '</td></tr>' +
    (surf ? '<tr><th>declared surface</th><td>' + esc(String(toolCount)) + ' tool' + (toolCount === 1 ? '' : 's') +
      ', manifest ' + esc(String(surf.manifest_hash || 'withheld')) +
      (surf.canonicalization === 'refused'
        ? '<br><span class="n">fingerprint withheld: this surface cannot be canonicalized, so no third party could reproduce a hash over it</span>'
        : '') + '</td></tr>' : '') +
    '</table>' +
    (lsc ? '<div class="moved"><b>The declared surface last moved on ' + esc(String(lsc.at || 'an unrecorded date')) + '.</b><br>' +
      (lsc.added && lsc.added.length ? 'added: ' + esc(lsc.added.join(', ')) + '<br>' : '') +
      (lsc.removed && lsc.removed.length ? 'removed: ' + esc(lsc.removed.join(', ')) + '<br>' : '') +
      (lsc.definition_changed && lsc.definition_changed.length ? 'definition changed: ' + esc(lsc.definition_changed.join(', ')) + '<br>' : '') +
      (lsc.extras_changed && lsc.extras_changed.length ? 'hints or metadata changed (annotations, _meta, outputSchema, title): ' + esc(lsc.extras_changed.join(', ')) + '<br>' : '') +
      '<span class="n">A tool can keep its name and change what it accepts. That breaks the code calling it and breaks no badge, ' +
      'so it is recorded here as a dated fact. The MCP specification treats tool list changes as normal operation. ' +
      'Nothing here says this change was wrong.</span></div>' : '') +
    (why ? '<p class="n">' + why + '</p>' : '') +
    envelopeVisibleHtml(envObj) +
    '<p class="n">Put this on your own site: <a href="' + origin + '/embed?endpoint=' + encodeURIComponent(row.endpoint) + '">the same block, ready to paste</a>. A copy is a snapshot with its date inside; this page is the live statement.</p>' +
    '<p>Recompute this row yourself. Do not take our word for it.</p>' +
    '<pre>curl -s "' + row.history_url + '"</pre>' +
    '<p class="n" style="margin-top:16px">More on this endpoint: ' +
      '<a href="' + row.history_url + '">every measurement, as JSON</a> / ' +
      '<a href="' + origin + '/is-verified?endpoint=' + encodeURIComponent(row.endpoint) + '">one-glance verdict</a> / ' +
      '<a href="https://shield.the-horizons-innovation.com/verify-directory/recompute/">how to recompute a verdict</a> / ' +
      '<a href="' + origin + '/spec">the conditions, in full</a></p>' +
    '<div class="own"><b>Is this your server?</b>' +
      '<ul>' +
      '<li>Appearing here is free and stays free. So is this page, the structured data inside it, and the fact that ' +
        'search engines and agents can read it. <b>None of that is for sale at any price.</b></li>' +
      '<li>Free, on request: correct the operator name shown above, ask to be measured now rather than at the next ' +
        'sweep, or ask not to be measured again. Records already taken stay, because a register that deletes its ' +
        'own past is not a register.</li>' +
      '<li>Paid: measured daily instead of weekly, and told by webhook within the hour when a condition flips or ' +
        'the declared surface moves.</li>' +
      '<li><b>Never for sale:</b> the verdict, the order of this register, and whether you appear in it. Paying buys ' +
        'more measurement of you, sooner. It has never bought a better result, and a paid row that fails is ' +
        'published exactly like a free one that fails.</li>' +
      '</ul></div>' +
    '<p class="n">A green here means every condition that could be measured was measured and passed. It is not a statement that the server is good, safe or correct. Conditions that were not measured are never counted as passes, including for the operator of this register.</p>' +
    '</div></body></html>';
}

async function publicRegister(env) {
  // 2026-10-13 (#13). Throws ReadFailure when the register cannot be read; callers answer 503, never a shorter list.
  const all = await watchlistChecked(env);
  // 0.4.23. 写し (GATE_PATHS=replica) の /register は Marketplace の客の行だけ。一覧から外れた行は unlisted に分けて出す。
  const replicaScope = pathsLimited(env);
  const list = replicaScope ? all.filter((w) => w.source === MARKETPLACE_SOURCE && !w.marketplace_unlisted) : all;
  const rows = [];
  let joined = 0;
  for (const w of list) {
    const row = {
      endpoint: w.endpoint,
      tier: w.tier,
      cadence: w.tier === "free" ? "weekly" : "daily",
      measurements: null,
      first_at: null,
      latest: null,
      history_url: gateOrigin() + "/history?endpoint=" + encodeURIComponent(w.endpoint)
    };
    const lbl = OPERATOR_LABELS[w.endpoint];
    if (lbl) row.operator_label = lbl;
    row.requested_by = w.requested_by || "unrecorded (row added before 0.3.1)";
    if (w.quarantined) row.quarantined = { since: w.quarantined.since, proposal_sha256: w.quarantined.proposal_sha256, ...(w.quarantined.until ? { until: w.quarantined.until } : {}), active: isQuarantined(w), effect: "not measured and no verdict served while active; a stop, not a finding (TSUGI, gate 0.4.10)" };
    if (w.quarantine_lifted) row.quarantine_lifted = { at: w.quarantine_lifted.at, proposal_sha256: w.quarantine_lifted.proposal_sha256 };
    // 0.4.23. Marketplace の一覧から写した行。扉の役では、一覧から外れた行も消さずに出し、測らない事を書く。
    if (w.source === MARKETPLACE_SOURCE) row.source = MARKETPLACE_SOURCE;
    if (w.marketplace_unlisted && !replicaScope) row.marketplace_unlisted = { since: w.marketplace_unlisted.at || null, effect: "off the Microsoft Marketplace daily list: not measured while it is off the list. The row and its history are kept." };
    if (w.owner_declined_at) row.owner_declined = { since: w.owner_declined_at, how: CONSENT_WELL_KNOWN_PATH + " on the origin sets listing to decline", effect: "not measured while the file says so; no verdict exists for this row" };
    row.tool_call_consent = TOOL_CALL_CONSENT.has(w.endpoint);
    if (joined < REGISTER_JOIN_MAX) {
      joined++;
      const hist = await readHistory(env, w.endpoint);
      const entries = (hist && Array.isArray(hist.entries)) ? hist.entries : [];
      row.measurements = entries.length;
      // 2026-10-13 (#13). A failed history read is not zero measurements.
      if (hist && hist.read_failed) { row.measurements = null; row.history_read_failed = true; row.history_note = hist.note; }
      row.first_at = entries.length ? (entries[0].at || null) : null;
      const latest = entries.length ? entries[entries.length - 1] : null;
      if (latest) {
        row.latest = {
          at: latest.at || null,
          status: latest.status || null,
          record_sha256: latest.record_sha256 || null,
          record_url: latest.record_url || null,
          consent_source: latest.consent_source || null,
          surface: latest.surface || null,
          // 2026-09-07. 0.4.0 wrote the two arrays into every history entry; the register row now carries them too,
          // so the endpoint page and /embed can state them without a second read.
          establishes: Array.isArray(latest.establishes) ? latest.establishes : null,
          does_not_establish: Array.isArray(latest.does_not_establish) ? latest.does_not_establish : null
        };
        // 0.2.4. 直近の掃引が origin の well-known ファイルで同意を読めたなら、その行の同意は真。
        if (latest.consent_source === "well_known") row.tool_call_consent = true;
      }
      // 直近の表面移動を、日付付きで一件だけ持ち上げる。統合を壊す変更はここに出る。
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i] && entries[i].surface_change) {
          row.last_surface_change = { at: entries[i].at || null, ...entries[i].surface_change };
          break;
        }
      }
    } else {
      row.note = "not joined with history in this response: over REGISTER_JOIN_MAX (" + REGISTER_JOIN_MAX + "). The history_url works regardless.";
    }
    if (!row.tool_call_consent) {
      row.why_not_verified = "No owner consent for tool calls is on record, so determinism is not measured and this row cannot reach verified. That is not a failure, it is an unmeasured condition. " +
        "To consent, publish " + CONSENT_WELL_KNOWN_PATH + " on the origin with {\"allow_tool_call\": true}; the next scheduled measurement reads it and records where it read it (0.2.4).";
    }
    rows.push(row);
  }
  // 0.4.23. 扉の側: 写しが測った Marketplace の客の行を、扉が確かめた結果と一緒に載せる。扉の行は書き換えない。
  let replicaImport = null;
  if (replicaOrigin(env)) replicaImport = await mergeReplicaRows(env, rows, Date.now());
  const removed = await readRemoved(env);
  if (replicaScope) {
    return {
      rows_scope: "Only the endpoints of Microsoft Marketplace customers measured on this origin. The full public register, which lists these rows too, is at " + DEFAULT_PUBLIC_ORIGIN + "/register.",
      measured_from: measuredFrom(),
      unlisted: all.filter((w) => w.source === MARKETPLACE_SOURCE && w.marketplace_unlisted).map((w) => ({ endpoint: w.endpoint, since: w.marketplace_unlisted.at || null })),
      removed_rows: removed,
      ...(removed === null ? { removed_read_failed: true, removed_note: REMOVED_READ_FAILED_NOTE } : {}),
      count: rows.length,
      gate_commit: gateCommit(),
      note: "Rows are scheduled measurements, not endorsements. Every stored verdict carries a record_sha256; the bytes are at /record/<sha> on this origin and hash to it.",
      rows: rows
    };
  }
  return {
    ...(replicaImport ? { replica_import: replicaImport } : {}),
    removed_rows: removed,
    ...(removed === null ? { removed_read_failed: true, removed_note: REMOVED_READ_FAILED_NOTE } : {}),
    count: rows.length,
    max: REGISTRY_MAX,
    gate_commit: gateCommit(),
    note: "The public register. Rows are scheduled measurements, not endorsements. An endpoint that is absent has simply never been measured here; absence is NOT a negative verdict. Webhooks are never published. Every stored verdict carries a record_sha256 you can recompute yourself. The operator_label field is a display name assigned by the operator, not a measurement.",
    join: 'POST /watch with {"endpoint":"https://your-server/mcp"}',
    rows: rows
  };
}

// 無料層は週1回。エンドポイントごとに測る日をずらし、1日に固まらないようにする。
async function isDueToday(endpoint, tier, now, coord) {
  if (tier !== "free") return true;
  // 0.3.0. 導出できる窓は導出で決める。対象は自分の番を先に計算できん。
  if (coord && coord.derived) {
    return (await nenrin.dueOffset(coord.seed, endpoint, coord.window_id)) === nenrin.dayInWindow(now);
  }
  // beacon が 2 源で一致せんかった窓は旧規則に落ちる。落ちたことは掃引の記録に書く。黙って落ちん。
  const h = await sha256hex(endpoint);
  const bucket = parseInt(h.slice(0, 4), 16) % FREE_INTERVAL_DAYS;
  return Math.floor(now / 86400000) % FREE_INTERVAL_DAYS === bucket;
}

// 変化したときだけ飛ばす。判定は公開されているので、これは「早く知る」ことの対価。
async function notifyChange(target, payload) {
  if (!target || !/^https:\/\//i.test(target)) return { sent: false, reason: "no https webhook" };
  try {
    const res = await withTimeout(fetch(target, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload)
    }), NOTIFY_TIMEOUT_MS);
    return { sent: true, status: res.status };
  } catch (e) {
    return { sent: false, reason: String((e && e.message) || e) };
  }
}

// 監視対象の既定値。KV の watch:endpoints があればそちらを使う。
// 2026-08-09 workers.dev から独自ドメインへ。
// 同一アカウント内では扉から workers.dev の兄弟 Worker に届かず、
// 全条件が held のまま記録され続けていた。届く道を作ってから測る。
// **扉自身もここに入れる。** 自分に同じ基準を当てられない物差しは、物差しではない。
const DEFAULT_WATCHLIST = [
  "https://mcp.horizonshield.dev/mcp",
  "https://hearing.horizonshield.dev/mcp",
  "https://web.horizonshield.dev/mcp",
  "https://jidec.horizonshield.dev/mcp",
  "https://p001.horizonshield.dev/mcp",
  "https://p002.horizonshield.dev/mcp",
  "https://gate.horizonshield.dev/mcp",
  "https://femtech.horizonshield.dev/mcp",
  // 2026-10-09. The construction cost data server. Public since 2026-10-03 but missing here, so lookup_server said on_register:false.
  "https://ccdb.horizonshield.dev/mcp"
];

// 既定の自社分、旧来の watch:endpoints、新しい watch:registry を束ねて返す。
// 返すのは {endpoint, tier, webhook} の配列。tier は self / free / paid。
// 2026-10-13. regIn: a register the caller already read (with readRegistryChecked); omitted, it reads as before.
// strict: a failed read of the legacy list returns null instead of continuing without its rows (#13).
async function watchlist(env, regIn, strict) {
  const out = [];
  const seen = new Set();
  const push = (ep, tier, webhook, extra) => {
    if (typeof ep !== "string" || seen.has(ep)) return;
    seen.add(ep);
    out.push({ endpoint: ep, tier: tier, webhook: webhook || null, ...(extra || {}) });
  };
  // 0.4.23. 写し (OWN_ROWS=off) は自前の行を測らない。自前の行は Cloudflare の扉が測る。写しが測ると同じ行を 2 か所で測り、
  // 扉自身 (gate.horizonshield.dev) の行は中継の無い写しでは gate-side の例外になる。既定 (var 無し) は今までどおり載せる。
  const ownRows = ownRowsOn(env);
  if (ownRows) for (const ep of DEFAULT_WATCHLIST) push(ep, "self", null, { requested_by: "operator" });
  if (ownRows && env && env.HS_VERIFY_KV) {
    try {
      const legacy = await env.HS_VERIFY_KV.get("watch:endpoints", "json");
      if (Array.isArray(legacy)) for (const ep of legacy) push(ep, "self", null, { requested_by: "operator" });
    } catch (_e) { if (strict) return null; /* KV が読めなければ既定値で続ける */ }
  }
  const reg = regIn || await readRegistry(env);
  for (const ep of Object.keys(reg)) {
    const r = reg[ep] || {};
    push(ep, r.tier === "paid" ? "paid" : "free", r.webhook || null, {
      requested_by: r.requested_by || "unrecorded (row added before 0.3.1)",
      owner_declined_at: r.owner_declined_at || null,
      quarantined: r.quarantined || null,
      quarantine_lifted: r.quarantine_lifted || null,
      // 0.4.23. 写しの振り分け。source marketplace の行と、一覧から外れた印。
      ...(r.source ? { source: r.source } : {}),
      ...(r.marketplace_unlisted ? { marketplace_unlisted: r.marketplace_unlisted } : {})
    });
  }
  return out;
}

async function histKey(endpoint) {
  return "hist:" + (await sha256hex(endpoint)).slice(0, 16);
}

function publicReachable(v) {
  // 2026-08-20 gate58: reachable は三択。true / false / null（測っていない）。
  //   これまで `v !== false` で外に出していたので、null と undefined が true になっていた。
  //   門の側で落ちた回（gate_side）は上で null を入れている。そこを潰さない。
  if (v === true) return true;
  if (v === false) return false;
  return null;
}

// 2026-08-20 gate59. 過去のエントリは書き換えない。注記を足す。
//   entry は書いた時点で確定して KV に積まれる（recordHistory が summarise の結果を積む）。
//   だから gate58 より前に書かれた行は、いまも reachable:true のまま残っている。
//   実例: gate.horizonshield.dev/mcp の 2026-08-19T18:00:47.502Z。
//         4条件すべて measured:false（中継に届かなかった）なのに reachable:true。
//   ★消さない。書き換えない。何が書かれていて、なぜ間違いなのかを両方見せる。
const GATE58_FIX_DATE = "2026-08-20";

function entryUnmeasured(e) {
  if (!e || !e.conditions) return false;
  const cs = Object.keys(e.conditions).map((k) => e.conditions[k]);
  if (!cs.length) return false;
  return cs.every((c) => c && c.measured === false);
}

function annotateEntry(e) {
  if (!e || e.reachable !== true || !entryUnmeasured(e)) return e;
  return Object.assign({}, e, {
    reachable_note:
      "This entry stores reachable: true, but every condition on this run says measured: false, so " +
      "reachability was not established on it. Until " + GATE58_FIX_DATE + " the value was written as " +
      "(v !== false), which turned 'not measured' into true. The stored entry is left exactly as written."
  });
}

function annotateEntries(list) {
  return Array.isArray(list) ? list.map(annotateEntry) : list;
}

function annotateHistory(v) {
  if (!v || !Array.isArray(v.entries)) return v;
  const entries = annotateEntries(v.entries);
  const n = entries.filter((e) => e && e.reachable_note).length;
  const out = Object.assign({}, v, { entries: entries });
  if (n > 0) {
    out.correction = {
      at: GATE58_FIX_DATE,
      what: "Entries written before this date stored reachable as (v !== false), so a run where nothing could be measured was recorded as reachable: true.",
      fix: "gate58 made reachable three-valued: true, false, or null when it was not measured. Entries written from this date carry null on such runs.",
      affected_in_this_response: n,
      entries_are_not_edited: "Past entries keep the bytes they were written with. They carry reachable_note instead, so the record shows both what was written and why it was wrong."
    };
  }
  return out;
}

// 状態の指紋。**record_sha256 を使ってはいけない。**
// あれは checked_at を含むので毎回変わり、毎日「変化した」と誤検知する。
// 変化として意味があるのは status と各条件の合否だけ。
function stateFingerprint(record) {
  const checks = record && record.checks ? record.checks : {};
  const parts = Object.keys(checks).sort().map((k) => k + "=" + (checks[k] && checks[k].pass ? "1" : "0"));
  return (record && record.status ? record.status : "unknown") + "|" + parts.join(",");
}

function summarise(record) {
  const checks = (record && record.checks) || {};
  const out = {};
  for (const k of Object.keys(checks)) {
    // **理由を落とさない。** 赤くなった記録に理由が無いと、読み手は誤解しかできない。
    const r = checks[k] && typeof checks[k].reason === "string" ? checks[k].reason : null;
    out[k] = {
      pass: !!checks[k].pass,
      measured: checks[k].measured === false ? false : true,
      transport: checks[k].transport === true,
      reason: r ? r.slice(0, 400) : null
    };
  }
  return {
    at: record.checked_at,
    status: record.status,
    reachable: publicReachable(record.reachable),
    record_sha256: record.record_sha256,
    consent_source: record.consent_source || null,
    conditions: out,
    // 表面の指紋。fingerprint には今も入れない ,  表面の移動は条件の flip とは別種の事実だからだ。
    // ただし 2026-08-23 から、別種であることと黙っていてよいことは違うと考えを改めた。
    // 表面が動けば changed になり、通知にも /changes にも載る。MCP 仕様が tools/list の変化を
    // 正常運用と見なしているのはその通りなので、警報ではなく日付付きの事実として出す。
    surface: (checks.mcp_endpoint && checks.mcp_endpoint.detail && checks.mcp_endpoint.detail.surface) || null,
    absence_vs_failure: record.absence_vs_failure ? {
      measured: record.absence_vs_failure.measured === false ? false : true,
      tools_measured: record.absence_vs_failure.tools_measured != null ? record.absence_vs_failure.tools_measured : null,
      discriminating: record.absence_vs_failure.discriminating != null ? record.absence_vs_failure.discriminating : null,
      cannot_distinguish_pct: record.absence_vs_failure.cannot_distinguish_pct != null ? record.absence_vs_failure.cannot_distinguish_pct : null
    } : null,
    fingerprint: stateFingerprint(record),
    // 0.3.5. 判定に載せとった座標の導出が、履歴には 1 バイトも残っとらんかった(発見 2026-09-06、論文チャット)。
    // /history export は輪の原料で、verify_beacons.py と claim register C15 の入力でもある。残さんと、
    // 「導出したか、旧規則に落ちたか」を公開記録から誰も復元できん。過去の entry は触らん(entries are never edited)。
    coordinate_derivation: summariseCoordinate(record.coordinate_derivation),
    // 0.4.0. 判定の免責 2 欄を履歴にも残す(輪の原料、verify_beacons の入力)。
    establishes: Array.isArray(record.establishes) ? record.establishes : null,
    does_not_establish: Array.isArray(record.does_not_establish) ? record.does_not_establish : null
  };
}

function summariseCoordinate(cd) {
  if (!cd || typeof cd !== "object") return null;
  const b = cd.beacon && typeof cd.beacon === "object" ? cd.beacon : null;
  return {
    derived: cd.derived === true,
    window_id: cd.window_id || null,
    salt_commitment: cd.salt_commitment || null,
    salt_created_at: cd.salt_created_at || null,
    beacon: b && b.block_hash ? { height: b.height, block_hash: b.block_hash, block_time: b.block_time || null } : null,
    day_in_window: cd.day_in_window != null ? cd.day_in_window : null,
    tool_set_sha256: cd.tool_set_sha256 || null,
    tool_count: cd.tool_count != null ? cd.tool_count : null,
    fallback: cd.derived === true ? null : (cd.fallback || null),
    reason_code: cd.derived === true ? null : (cd.reason_code || null),
    why: cd.derived === true ? null : (typeof cd.why === "string" ? cd.why.slice(0, 400) : null)
  };
}

// ---- 0.4.1 (2026-09-09): the hashed bytes, published ----
// record_sha256 は「判定から record_sha256 と recompute_note を抜いて JSON.stringify したバイト」の SHA-256 やが、
// 掃引ではその判定本体を保存しとらんかった(履歴は summarise() の要約だけ)。公開しとった sha のバイトを第三者が
// 取れん状態で「再計算できる」と書いとった。SEP-1913 で vaaraio が 1024 通り試して再現できず、正しく指摘した。
// 直し: hash を取った文字列そのものを rec:<sha> に保存し、GET /record/<sha> でそのまま返す。読む側は body を
// SHA-256 するだけで path と一致する。散文の解釈が 1 文字も要らん。保存前に sha を再計算して一致を確かめる。
const RECORD_KEY_PREFIX = "rec:";
const RECORD_BYTES_SINCE = "2026-09-09";
// 0.4.23. 行ごとの記録と履歴の URL は、測った所の origin (gateOrigin、既定は扉) を指す。写しの記録は写しが配る。
// 公開の登録簿と誰でも使える口 (/register、/check、匿名の /watch、/e/、/embed) は扉 (DEFAULT_PUBLIC_ORIGIN) のまま。
function recordBytesUrl(sha) { return gateOrigin() + "/record/" + sha; }
function canonicalOf(record) {
  if (record && typeof record.__canonical === "string") return record.__canonical;
  if (!record || typeof record !== "object") return null;
  // 0.4.26. copy[k] = record[k] は __proto__ という名の欄を落とした。Object.fromEntries で欄のまま写す。
  return JSON.stringify(copyWithout(record, ["record_sha256", "recompute_note"]));
}
async function storeRecordBytes(env, record) {
  const sha = record && typeof record.record_sha256 === "string" ? record.record_sha256 : null;
  if (!sha) return { stored: false, sha: null, reason: "record has no record_sha256" };
  if (!env || !env.HS_VERIFY_KV) return { stored: false, sha, reason: "storage not bound" };
  const canonical = canonicalOf(record);
  if (typeof canonical !== "string") return { stored: false, sha, reason: "could not serialize the record" };
  const check = await sha256hex(canonical);
  if (check !== sha) return { stored: false, sha, reason: "the record no longer hashes to its own record_sha256 (mutated after hashing); bytes not stored rather than stored wrong" };
  try {
    await env.HS_VERIFY_KV.put(RECORD_KEY_PREFIX + sha, canonical);
    return { stored: true, sha, reason: null };
  } catch (e) {
    return { stored: false, sha, reason: "KV write failed: " + String(e && e.message || e).slice(0, 120) };
  }
}
async function readRecordBytes(env, sha) {
  if (!env || !env.HS_VERIFY_KV) return null;
  // 2026-10-13 (#13). null only when nothing is stored; a failed read throws instead of reading as not_stored.
  try { return await env.HS_VERIFY_KV.get(RECORD_KEY_PREFIX + sha, "text"); }
  catch (_e) { throw new ReadFailure("record_read_failed", "The stored bytes for this sha"); }
}

async function recordHistory(env, endpoint, record) {
  if (!env || !env.HS_VERIFY_KV) return null;
  const key = await histKey(endpoint);
  let prev = null, prevReadFailed = false;
  // 2026-10-13. A failed read used to leave prev null, and the put below then replaced up to HISTORY_MAX entries with
  // this one and reported no change. Now a failed read writes nothing: the verdict is still returned, the history and
  // the change feed stay as they were.
  try { prev = await env.HS_VERIFY_KV.get(key, "json"); } catch (_e) { prevReadFailed = true; }
  const entries = (prev && Array.isArray(prev.entries)) ? prev.entries : [];
  const last = entries.length ? entries[entries.length - 1] : null;
  const entry = summarise(record);
  // 0.4.1. 判定の hash 対象バイトを sha 宛てに保存し、この entry からそこを指す。保存できんかったら理由を残す。
  const stored = await storeRecordBytes(env, record);
  entry.record_url = stored.stored ? recordBytesUrl(stored.sha) : null;
  if (!stored.stored) entry.record_bytes_note = stored.reason;

  // 表面が前回と違えば、日付付きの差分をこのエントリ自身に残す。
  // 指標にしない。回数も割合も作らない。何が増え、何が消え、何の définition が変わったか、だけ。
  // 両方 complete のときだけ比較する ,  部分読みとの比較から「削除」を出さない。
  const prevSurface = last && last.surface ? last.surface : null;
  const sc = surfaceChange(prevSurface, entry.surface);
  if (sc) entry.surface_change = sc;

  // 2026-08-23. ここまで、変化の判定は status と5条件の合否だけを見ていた。
  // だから「ツール名はそのまま、inputSchema だけ差し替えた」変更は、5条件を全部通したまま
  // 変化ゼロとして扱われ、通知も出ず /changes にも載らなかった。統合を黙って壊す変更の第一位が、
  // 計算され、履歴に書き込まれ、そのまま誰にも知らされていなかった。
  // 測って保存して黙っているのは、測っていないのとほとんど変わらない。表面の移動も変化に数える。
  const surfaceMoved = !!entry.surface_change;
  const changed = !last || last.fingerprint !== entry.fingerprint || surfaceMoved;
  let lastFlips = [];
  entries.push(entry);
  while (entries.length > HISTORY_MAX) entries.shift();

  if (!prevReadFailed) {
    try {
      await env.HS_VERIFY_KV.put(key, JSON.stringify({ endpoint, entries }));
    } catch (_e) { /* 書けなくても判定は返す */ }
  } else entry.history_note = "the previous history could not be read, so this measurement was not appended to it";

  // 到達できなかった回が連続で何回続いたか。1回の回線の詰まりで赤い通知を飛ばさない。
  // **誤報を1回でも出した監視に、二度目の金は払われない。**
  let streak = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i] && entries[i].reachable === false) streak++;
    else break;
  }
  const suppressed = entry.reachable === false && streak < CONFIG.unreachable_streak;

  if (changed && last) {
    // 初回は「変化」ではない。前があって違ったときだけ記録する。
    // **何が変わったかを書く。** status だけでは pending -> pending にしかならず、
    // 通知を受け取る側に一番必要な情報が抜ける。
    const flips = [];
    const keys = new Set(Object.keys(last.conditions || {}).concat(Object.keys(entry.conditions || {})));
    for (const k of keys) {
      const before = last.conditions && last.conditions[k] ? last.conditions[k].pass : null;
      const after = entry.conditions && entry.conditions[k] ? entry.conditions[k].pass : null;
      if (before !== after) {
        flips.push({ condition: k, from: before, to: after });
      }
    }
    lastFlips = flips;
    let changes = [], changesReadFailed = false;
    try { changes = (await env.HS_VERIFY_KV.get("changes:recent", "json")) || []; } catch (_e) { changesReadFailed = true; }
    // 表面の移動を、条件の反転と同じ重さで書く。読み手にとってはこちらの方が実害が早い。
    const scBits = [];
    if (sc) {
      if (sc.added && sc.added.length) scBits.push(sc.added.length + " tool added");
      if (sc.removed && sc.removed.length) scBits.push(sc.removed.length + " tool removed");
      if (sc.definition_changed && sc.definition_changed.length) {
        scBits.push(sc.definition_changed.length + " tool definition changed (" + sc.definition_changed.slice(0, 3).join(", ") + ")");
      }
      if (sc.extras_changed && sc.extras_changed.length) {
        scBits.push(sc.extras_changed.length + " tool hints or metadata changed (" + sc.extras_changed.slice(0, 3).join(", ") + ")");
      }
    }
    const flipBits = flips.map((f) => f.condition + " " + (f.from ? "pass" : "fail") + " to " + (f.to ? "pass" : "fail"));
    changes.push({
      at: entry.at,
      endpoint,
      status_from: last.status,
      status_to: entry.status,
      conditions_changed: flips,
      surface_changed: sc,
      reachable: publicReachable(entry.reachable),
      unreachable_streak: streak,
      alert_suppressed: suppressed,
      summary: flipBits.concat(scBits).join(", ") || "status changed with no condition flip",
      ...(sc && !flips.length ? {
        note: "The declared surface moved while every condition still passed. A verdict alone would not have shown this, and it is the shape of change that breaks an integration without breaking a badge."
      } : {})
    });
    while (changes.length > CHANGES_MAX) changes.shift();
    if (!changesReadFailed) { try { await env.HS_VERIFY_KV.put("changes:recent", JSON.stringify(changes)); } catch (_e) {} }
  }
  // 3回連続で到達不能になった時点で、ちょうど1回だけ鳴らす。
  // 指紋は2回目以降変わらないので、changed だけを見ていると永久に鳴らない。
  const crossed = entry.reachable === false && streak === CONFIG.unreachable_streak;
  return {
    changed: changed && !!last,
    alertable: (changed && !!last && !suppressed) || crossed,
    unreachable_streak: streak,
    entry,
    flips: lastFlips
  };
}

async function readHistory(env, endpoint) {
  if (!env || !env.HS_VERIFY_KV) {
    return { endpoint, entries: [], note: "History storage is not bound on this deployment, so nothing has been recorded yet." };
  }
  const key = await histKey(endpoint);
  let v;
  try { v = await env.HS_VERIFY_KV.get(key, "json"); }
  catch (_e) {
    // 2026-10-13 (#13). A failed read used to come back as "No history recorded". entries is null, not [].
    return { endpoint, entries: null, error: "history_read_failed", read_failed: true, note: "The history for this endpoint could not be read (storage error). This is a read failure, NOT a statement that nothing is recorded. Try again." };
  }
  if (v) return annotateHistory(v);
  return { endpoint, entries: [], note: "No history recorded for this endpoint yet. It may not be on the watchlist." };
}

async function readChanges(env) {
  if (!env || !env.HS_VERIFY_KV) {
    return { changes: [], note: "History storage is not bound on this deployment." };
  }
  try {
    const v = await env.HS_VERIFY_KV.get("changes:recent", "json");
    return {
      changes: v || [],
      note: "Changes recorded by the scheduled re-measurement. A change means either that a condition flipped, or that the declared tool surface moved. It never means that a fresh verdict was simply issued.",
      why_surface_matters: "A server can keep every tool name, swap what a tool accepts, and still pass all five conditions. That change breaks the code calling it and breaks no badge, so it is reported here with the same weight as a flip. Entries carry surface_changed with the tools added, removed, or redefined, and (since 0.4.19) extras_changed for tools whose annotations, _meta, outputSchema or title moved. A tool that quietly stops declaring destructiveHint is a change here.",
      not_a_judgement: "The MCP specification treats tool list changes as normal operation. Nothing here says a change was wrong. It says a change happened, and on what date."
    };
  } catch (_e) {
    // 2026-10-13 (#13). Was { changes: [] }, read by /changes and /feed.xml as "no change recorded".
    return { changes: null, error: "changes_read_failed", read_failed: true, note: "The change feed could not be read (storage error). This is NOT a statement that nothing changed. Try again." };
  }
}

// 毎日の再測定。**同意のないエンドポイントには allow_tool_call を決して渡さない。**
// 同意済み (TOOL_CALL_CONSENT) だけ determinism まで測る。同意の有無は判定に影響するので、
// 各行の応答に tool_call_consent として開示する。隠れた優遇に見えないようにするためだ。
// 0.4.0 (2026-09-07). 塩の commitment を台帳に錨打ちする。0.3.5 までは /nenrin/window に載せるだけで
// 「錨は次の仕事」と自分で書いとった。addendum instants v1 の言うとおり、commitment は窓が開く前に
// 錨が要る(後から塩を選び直せんことの証明は、窓より前の block にしか無い)。
// 新しい server code は要らん: 台帳の witness intake に、conduct-v1.1 の commitment 型の記録を 1 本出すだけ
// (census と同じ手)。翌 00:30Z の束ねが Bitcoin に刻む。窓ごとに 1 回、結果は KV に残して /nenrin/window に出す。
// base に窓のページを書く(origin だけにすると、輪の builder が扉自身の endpoint の証人として数える)。
const COMMITMENT_INTAKE = "https://ledger.horizonshield.dev/witness";
async function fileInstantCommitment(env, wid, st, nowMs, fetchImpl) {
  if (!env || !env.HS_VERIFY_KV || !wid || !st || !st.commitment) return null;
  const key = "nenrin:commitfiled:" + wid;
  let prev = null;
  // 2026-10-13 (#13). A failed read used to file again and overwrite the first filing (and its before_open) with this one.
  try { prev = await env.HS_VERIFY_KV.get(key, "json"); }
  catch (_e) { return { window_id: wid, commitment: st.commitment, http: null, sha: null, error: "commitment_filed_read_failed", read_failed: true, note: "whether this window's commitment was already filed could not be read (storage error), so nothing was filed or written in this run" }; }
  if (prev && prev.sha) return prev;
  const bounds = nenrin.windowBounds(wid);
  const filedAt = new Date(nowMs).toISOString();
  const beforeOpen = filedAt < bounds.opens_at;
  const record = {
    schema: "jidec-path-v1",
    purpose: "nenrin-instant-commitment-v1: " + wid,
    walked_at: st.salt_created_at,
    walker: { tool: "hs-verify-gate", version: CONFIG.version },
    // 0.4.23. 写しは自分の窓の塩を作り、自分の origin の窓のページを base にして出す。既定は扉のまま (1 バイトも変わらない)。
    base: gateOrigin() + "/nenrin/window/" + wid,
    witness: { name: new URL(gateOrigin()).hostname, vantage: gateVantageLabel() },
    mode: "commitment",
    commitment: st.commitment,
    commitment_recipe: "sha256('nenrin-instant-salt-v1:' + salt); the salt is served at base once the window has closed",
    window: { window_id: wid, opens_at: bounds.opens_at, closes_at: bounds.closes_at },
    filed_at: filedAt,
    establishes: [
      "salt commitment " + st.commitment + " for window " + wid + " existed at " + st.salt_created_at + " and was filed at " + filedAt + (beforeOpen ? ", before the window opens at " : ", after the window opened at ") + bounds.opens_at,
      "once the ledger batch that holds this record is confirmed in a Bitcoin block, the block height bounds the commitment from above: the salt could not have been chosen after that block"
    ],
    does_not_establish: [
      "the salt itself until the window closes and the gate reveals it at base",
      "that any measurement in the window was taken; each verdict carries its own coordinate_derivation",
      beforeOpen ? "anything about blocks mined before the ledger batch is confirmed" : "that the commitment preceded the window: this one was filed after the window opened and says so"
    ]
  };
  const body = canonicalJson(record);
  let res = null, j = null;
  try {
    const f = fetchImpl || fetch;
    const r = await f(COMMITMENT_INTAKE, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ record_canonical: body }) });
    res = r.status;
    j = await r.json().catch(() => null);
  } catch (e) {
    res = 0; j = { error: String((e && e.message) || e).slice(0, 200) };
  }
  const out = { window_id: wid, commitment: st.commitment, filed_at: filedAt, before_open: beforeOpen, http: res,
    sha: j && j.sha ? j.sha : null, url: j && j.url ? j.url : null, counted: j && j.counted != null ? j.counted : null,
    error: (res === 200 || res === 201) ? null : (j && (j.error || j.reason_code) ? String(j.error || j.reason_code) : "intake unreachable") };
  try { await env.HS_VERIFY_KV.put(key, JSON.stringify(out)); } catch (_e) {}
  return out;
}
async function commitmentFiled(env, wid) {
  if (!env || !env.HS_VERIFY_KV || !wid) return null;
  // 2026-10-13 (#13). null means not filed (the page says so), so a failed read throws instead.
  try { return await env.HS_VERIFY_KV.get("nenrin:commitfiled:" + wid, "json"); }
  catch (_e) { throw new ReadFailure("commitment_filed_read_failed", "The filing record of this window's commitment"); }
}

// 2026-10-13 (concurrency audit G4, G5). One sweep at a time. The cron (18:00Z) and the operator's POST /sweep both
// land here; two that overlapped wrote hist:<sha16> and changes:recent from two stale copies (one entry or change
// line lost) and could both open the NENRIN window (two salts: the commitment filed for one, rows derived from the
// other). The lease lives in SweepLeaseDO (src/sweep_lease.js), one instance, one block at a time. busy answers
// { ran: false, error: "sweep_in_progress" } (POST /sweep sends it as 409; the cron skips); a lease error answers
// { ran: false, error: "sweep_lease_unavailable" } and nothing is swept (fail closed, 503). Neither writes sweep:last:
// that record belongs to the sweep that ran. Without the binding (unit tests, the GCP twin) the sweep runs unleased,
// as before. The lease alone is the fix for hist:<sha16> and changes:recent: their public shape is one JSON value per
// endpoint (entries, up to 400) and one list of 50 change lines, read whole by /history, /changes, /feed.xml and the
// nightly archive, so one key per entry would turn one read into hundreds of gets without changing what a reader
// sees; with every writer serialized here, the read-append-put is safe.
const SWEEP_IN_PROGRESS = "sweep_in_progress";
const SWEEP_LEASE_UNAVAILABLE = "sweep_lease_unavailable";
async function runDailySweep(env, opts) {
  const holder = (opts && opts.holder) || "unknown";
  const lease = await acquireSweepLease(env, holder, Date.now());
  if (lease.mode === "busy") {
    return { ran: false, error: SWEEP_IN_PROGRESS, holder: lease.holder, started_at: lease.started_at, lease_expires_at: lease.expires_at, requested_by: holder,
      note: "Another sweep holds the lease, so this one did not run and wrote nothing. Two sweeps at once would append history and open the NENRIN window from two stale copies. Wait for /sweep/last to move, then retry." };
  }
  if (lease.mode === "error") {
    return { ran: false, error: SWEEP_LEASE_UNAVAILABLE, detail: lease.error, requested_by: holder,
      note: "The sweep lease (Durable Object) could not be taken, so nothing was measured and nothing was written. This is a stop, not a measurement. Retry." };
  }
  try { return await runDailySweepUnleased(env, opts); }
  finally { if (lease.mode === "acquired") await releaseSweepLease(env, lease.token); }
}

async function runDailySweepUnleased(env, opts) {
  const now = Date.now();
  const force = !!(opts && opts.force);
  // 0.4.21. その UTC 日。既に測った行を外す判定と、日ごとの記録 sweep:day:<日> の鍵に使う。
  const today = new Date(now).toISOString().slice(0, 10);
  const trigger = (opts && opts.trigger) || "unknown";
  const keyClass = (opts && opts.key_class) || "unknown";
  const excused = [];
  // 0.4.0. subrequest の予算。掃引の間だけ数える。0.4.21 から既定の数は sweepBudgetLimit の一か所。
  const budget = sweepBudgetLimit(env);
  // 0.4.22. 数と文脈はこの掃引の pc に持つ (module の値にしない)。cron の入口なら cron、POST /sweep なら http (0.4.21 までと同じ文)。
  const pc = { via: trigger === "cron" ? "cron" : "http", budget: { used: 0 } };
  const sweepFetch = (u, init) => countingFetch(u, init, pc);

  // 0.4.23. 写しは Marketplace の一覧を登録簿に写してから (routeSync)、扉は写しの行を確かめてから (replicaImport)、登録簿を読む。
  // どちらも lease の内側で、この掃引の fetch の数に入る。失敗しても掃引は止めず、結果を記録に残す。
  let routeSync = null, replicaImport = null, replicaCovered = new Map();
  if (routeSyncOn(env)) {
    // 扉の役で HTTP から呼ばれた掃引 (POST /sweep) は一覧を読まない。HTTP で呼ばれたこの Worker から自ゾーン (marketplace.horizonshield.dev) へは
    // 522 になる (上の測定経路の実測)。鍵を中継に渡さないため、中継も使わない。cron の 4 回が読む。
    if (!pathsLimited(env) && pc.via === "http") routeSync = { ok: false, skipped: true, at: new Date(now).toISOString(), reason: "not read in a sweep started over HTTP (this worker cannot reach its own zone over HTTP); the cron runs read the list", note: "Nothing on the register was changed in this run." };
    else {
      try { routeSync = await syncMarketplaceRows(env, pc, new Date(now).toISOString()); }
      catch (e) { routeSync = { ok: false, reason: "sync threw: " + String((e && e.message) || e).slice(0, 160) }; }
    }
  }
  if (replicaOrigin(env) && env.HS_VERIFY_KV) {
    // state が null (前の回が読めない、または例外) なら、扉は写しに任せる行を持たず、自分の行を今までどおり測る (二重に測る側に倒す)。
    let imp = null;
    try { imp = await importReplicaRows(env, pc, now); }
    catch (e) { imp = { summary: { ok: false, reason: "import threw: " + String((e && e.message) || e).slice(0, 160) }, state: null }; }
    replicaImport = imp.summary;
    replicaCovered = replicaCoverage(imp.state, now);
  }
  // 2026-10-13 (#13). One register read for the whole sweep, null when it threw. It used to read as {}: outside rows
  // dropped out silently and quarantined rows could be measured. On null nothing is measured and the record says why.
  const sreg = await readRegistryChecked(env);
  const registryReadFailed = sreg === null;
  const list = await watchlist(env, sreg || {});
  // 0.3.0. 窓の座標をここで 1 回だけ組む。以後これを下へ通す。
  // 取れんかったら旧規則に落ちるが、落ちたことは掃引の記録に残す。
  let coord = null;
  try { coord = await nenrin.coordinate(env.HS_VERIFY_KV, now, sweepFetch); } catch (e) { coord = null; }
  // 0.4.0. 次の窓(先。開く前に錨が要るのはこっち)と、まだ出しとらんなら今の窓の commitment を台帳に出す。
  // 失敗しても掃引は止めん、結果は記録に残す。窓ごとに 1 本なので、予算に乗るのは初回の掃引だけ。
  const commitments = [];
  if (coord) {
    for (const w of [coord.next_window, { window_id: coord.window_id, commitment: coord.commitment, salt_created_at: coord.salt_created_at }]) {
      if (!w || !w.window_id || !w.commitment) continue;
      try { const r = await fileInstantCommitment(env, w.window_id, w, now, sweepFetch); if (r) commitments.push(r); } catch (_e) {}
    }
  }
  const cadenceNote = (coord && coord.derived)
    ? "not due today (derived: the day is HMAC-derived from a committed salt bound to a Bitcoin block, so the subject cannot predict it)"
    : "not due today (legacy computable schedule: the subject can predict this, disclosed rather than hidden)";

  const due = [];
  const skipped = [];
  // 0.4.10 TSUGI. 運営者が隔離した行は測らん。順番に並べる前に外す (席を食わん)。止めた事実と、何を引いて止めたか (提案の hash) を残す。
  const qreg = sreg || {};
  for (const w of list) {
    // Which rows are quarantined lives in the register, so without it no row can be measured safely.
    if (registryReadFailed) { skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "the register could not be read (storage error), so whether this row is quarantined is unknown and nothing was measured in this run. Not a finding about the endpoint." }); continue; }
    const qrow = qreg[w.endpoint];
    // 0.4.23. 写しの側: Marketplace の一覧から外れた行は測らない (行は残る)。扉の側: 写しが測り、扉が記録を確かめた行は測らない。
    if (qrow && qrow.marketplace_unlisted) {
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "off the Microsoft Marketplace daily list since " + (qrow.marketplace_unlisted.at || "unknown") + ": not measured on this origin while it is off the list. The row and its history are kept; it is measured again if it returns to the list." });
      if (force || (await isDueToday(w.endpoint, w.tier, now, coord))) excused.push({ endpoint: w.endpoint, tier: w.tier, reason_code: "marketplace_unlisted" });
      continue;
    }
    if (replicaCovered.has(w.endpoint)) {
      const rl = replicaCovered.get(w.endpoint);
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "measured by the replica (" + rl.record_url + ", " + rl.at + "), whose record this gate fetched and recomputed; the gate does not measure the same endpoint a second time. If the replica stops answering or its record stops recomputing for " + (REPLICA_FRESH_MS / 3600000) + " hours, the gate measures this row again." });
      if (force || (await isDueToday(w.endpoint, w.tier, now, coord))) excused.push({ endpoint: w.endpoint, tier: w.tier, reason_code: "measured_by_replica" });
      continue;
    }
    if (isQuarantined(qrow)) {
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "quarantined by the operator under TSUGI since " + qrow.quarantined.since + " citing proposal " + String(qrow.quarantined.proposal_sha256).slice(0, 16) + ": not measured and no verdict served while quarantined. A quarantine is a stop, not a finding." });
      if (force || (await isDueToday(w.endpoint, w.tier, now, coord))) excused.push({ endpoint: w.endpoint, tier: w.tier, reason_code: "quarantined" });
      continue;
    }
    if (force || (await isDueToday(w.endpoint, w.tier, now, coord))) due.push(w);
    else skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: cadenceNote });
  }
  // 0.3.1. 順番は「一番長く測っとらん物から」。それまでは登録簿の並び順で、自前 8 台(日次)が
  // MAX_PER_SWEEP=8 を毎日使い切り、外部の行は順番が来ても「over MAX_PER_SWEEP」で永久に落ちる形やった。
  // 0.3.0 で 9 → 8 に下げた日に、無料層の唯一の席が消えとった。測ったことが無い行が最初、次に古い順。
  // 同点は登録簿の並び順。溢れた分は必ず記録する。黙って切ると「全部測った」ように読める。
  // 0.4.21. 層を先に見る: 有料 (毎日測る約束) → 自前 → 無料。層の中は一番長く測っていない物から。
  // その UTC 日に既に測った行は外す (force を除く)。同じ相手を 1 日に 2 回叩かない。だから 4 回の cron は前の回の続きから測る。
  // 履歴が読めなかった行は「いつ測ったか分からない」ので外さずに測る (測り損ねより 1 回多く測る方を選ぶ)。その事は記録に残す。
  const lastAt = new Map();
  const historyUnreadable = [];
  for (const w of due) {
    let at = "";
    try {
      const h = await readHistory(env, w.endpoint);
      if (h && h.read_failed) historyUnreadable.push(w.endpoint);
      const es = (h && Array.isArray(h.entries)) ? h.entries : [];
      at = es.length ? String(es[es.length - 1].at || "") : "";
    } catch (_e) { at = ""; historyUnreadable.push(w.endpoint); }
    lastAt.set(w.endpoint, at);
  }
  const alreadyToday = [];
  const todo = [];
  for (const w of due) {
    const at = lastAt.get(w.endpoint) || "";
    if (!force && at.slice(0, 10) === today) {
      alreadyToday.push({ endpoint: w.endpoint, tier: w.tier, at });
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "already measured today (" + at + "): a row is measured at most once per UTC day, except by an operator's force sweep, so this run left it alone. Not a capacity skip." });
      continue;
    }
    todo.push(w);
  }
  todo.sort((a, b) => {
    const ra = SWEEP_TIER_RANK[a.tier] ?? 3, rb = SWEEP_TIER_RANK[b.tier] ?? 3;
    if (ra !== rb) return ra - rb;
    const x = lastAt.get(a.endpoint) || "", y = lastAt.get(b.endpoint) || "";
    return x < y ? -1 : (x > y ? 1 : 0);
  });
  for (const w of todo.slice(MAX_PER_SWEEP)) {
    skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "over MAX_PER_SWEEP (" + MAX_PER_SWEEP + ") for this run (order is paid, then self, then free, and least recently measured first within a tier; this endpoint was last measured " + (lastAt.get(w.endpoint) || "never") + ", so it goes first next time within its tier)" });
  }
  const run = todo.slice(0, MAX_PER_SWEEP);

  const results = [];
  let notifiesSent = 0;
  let wallStopped = false;
  for (const w of run) {
    // 0.4.21. wall time の上限。Cron の wall time は 15 分。始めて SWEEP_WALL_BUDGET_MS を過ぎたら新しい行を始めず、次の回に回す。
    const elapsed = Date.now() - now;
    if (elapsed > SWEEP_WALL_BUDGET_MS) {
      wallStopped = true;
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "sweep wall time: " + Math.round(elapsed / 1000) + " s had passed before this row, over the " + Math.round(SWEEP_WALL_BUDGET_MS / 1000) + " s this gate allows one run (a Cron run may last 15 minutes). Not measured in this run; the next run of the day takes it" });
      continue;
    }
    // 0.4.0. 残りの予算が 1 行分を切ったら測らん。途中で切れた測定を履歴に載せるより、測らんかった事実を書く方が正しい。
    const remaining = budget - pc.budget.used;
    if (remaining < SUBREQUEST_PER_ENDPOINT) {
      skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "subrequest budget: " + pc.budget.used + " of " + budget + " used before this row (the window's first sweep fetches the beacon from three sources and files the commitments; each measured row costs about " + SUBREQUEST_PER_ENDPOINT + "). An overrun aborts a measurement half way, so this row was not measured and goes first next time (order is least recently measured first)" });
      continue;
    }
    try {
      // 0.2.4. 手書きの Set か、origin の well-known ファイル。申告は掃引では決して使わん。
      const consent = await resolveConsent(w.endpoint, pc);
      // 0.3.1. 所有者が origin の well-known で listing: decline を出しとる行は測らん。断った事実だけ残す。
      if (consent.declined_listing) {
        skipped.push({ endpoint: w.endpoint, tier: w.tier, reason: "owner declined measurement: " + CONSENT_WELL_KNOWN_PATH + " on the origin sets listing to decline. The row stays on the register and says so; nothing was measured and no verdict exists." });
        excused.push({ endpoint: w.endpoint, tier: w.tier, reason_code: "owner_declined" });
        await markDeclined(env, w.endpoint, true);
        continue;
      }
      await markDeclined(env, w.endpoint, false);
      await markDeclared(env, w.endpoint, consent.declared || null);
      const record = await runCheck(w.endpoint, consent.consent, consent.basis, consent.source, consent, coord, pc);
      const r = await recordHistory(env, w.endpoint, record);
      const changed = !!(r && r.changed);
      const alertable = !!(r && r.alertable);
      let notified = null;
      if (alertable && w.webhook) {
        notified = await notifyChange(w.webhook, {
          event: "conformance_change",
          endpoint: w.endpoint,
          at: r.entry.at,
          status: r.entry.status,
          reachable: publicReachable(r.entry.reachable),
          conditions_changed: r.flips || [],
          surface_changed: (r.entry && r.entry.surface_change) || null,
          history: "/history?endpoint=" + encodeURIComponent(w.endpoint),
          note: "The verdict is free and public. What you are paying for is being told, and being measured daily. " +
            "surface_changed is present when the declared tool surface moved, which can happen while every condition still passes."
        });
      }
      // 0.4.0 (conduct-v1.1 notify). 所有者が well-known に notify を置いとる行には、測るたびに要約を飛ばす。
      // 判定は変わらん。飛ばした事実と結果(status か、飛ばさんかった理由)を notify_status に残す。
      let notifyStatus = null;
      const decl = consent && consent.declared && consent.declared.notify;
      if (decl) {
        if (!decl.url) notifyStatus = { sent: false, reason: decl.why };
        else if (notifiesSent >= NOTIFY_MAX_PER_SWEEP) notifyStatus = { sent: false, reason: "deferred: over NOTIFY_MAX_PER_SWEEP (" + NOTIFY_MAX_PER_SWEEP + ") for this run" };
        else {
          notifiesSent += 1;
          notifyStatus = await notifyMeasured(env, w.endpoint, decl.url, {
            event: "measured",
            endpoint: w.endpoint,
            at: r && r.entry ? r.entry.at : record.checked_at,
            status: record.status,
            reachable: publicReachable(record.reachable),
            record_sha256: record.record_sha256 || null,
            changed,
            conditions_changed: (r && r.flips) || [],
            surface_changed: (r && r.entry && r.entry.surface_change) || null,
            establishes: record.establishes || null,
            does_not_establish: record.does_not_establish || null,
            history: gateOrigin() + "/history?endpoint=" + encodeURIComponent(w.endpoint),
            lookup: gateOrigin() + "/register/lookup?endpoint=" + encodeURIComponent(w.endpoint),
            note: "Sent because " + CONSENT_WELL_KNOWN_PATH + " on your origin names this URL as notify (conduct-v1.1). Sent after every scheduled measurement, at most once per hour per endpoint, never from an on-demand /check. Remove the field to stop. The verdict is public either way."
          }, now, sweepFetch);
        }
      }
      results.push({ endpoint: w.endpoint, tier: w.tier, status: record.status, reachable: publicReachable(record.reachable), changed, surface_changed: (r.entry && r.entry.surface_change) || null, alert_suppressed: changed && !alertable, notified, notify_status: notifyStatus });
    } catch (e) {
      results.push({ endpoint: w.endpoint, tier: w.tier, error: String((e && e.message) || e) });
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  const out = {
    ran: true,
    at: new Date(now).toISOString(),
    watched_total: list.length,
    measured: results.length,
    // 0.3.5. この掃引がどの規則で走ったか、なぜ落ちたか、次の窓の commitment。skipped の文だけに頼らん。
    coordinate: coord ? {
      derived: coord.derived === true,
      window_id: coord.window_id || null,
      rule: coord.rule ? { rule: coord.rule.rule, pinned_at: coord.rule.pinned_at, reason: coord.rule.reason || null, reason_code: coord.rule.reason_code || null } : null,
      commitment: coord.commitment || null,
      salt_created_at: coord.salt_created_at || null,
      beacon: coord.beacon && coord.beacon.block_hash ? { height: coord.beacon.height, block_hash: coord.beacon.block_hash, block_time: coord.beacon.block_time || null, reference: coord.beacon.reference || null } : null,
      reason_code: coord.derived === true ? null : (coord.reason_code || null),
      why: coord.derived === true ? null : (coord.why || null),
      sources: coord.beacon && Array.isArray(coord.beacon.sources) ? coord.beacon.sources : null,
      next_window: coord.next_window || null,
      salts_created_now: coord.salts_created_now || [],
      // 0.4.0. この掃引で台帳に出した(か、既に出しとった)commitment の記録。
      commitments_filed: commitments,
      window: "/nenrin/window"
    } : { derived: false, why: "coordinate() failed before the sweep; legacy schedule; see /nenrin/window" },
    // 0.4.0. この掃引が使った subrequest の数と予算。溢れた行は skipped に "subrequest budget" で載る。
    subrequests: { used: pc.budget.used, budget, per_endpoint_reserve: SUBREQUEST_PER_ENDPOINT, note: "The budget is this gate's own cap on fetches in one run (the account is on Workers Paid, whose limit is 10,000 subrequests per invocation, KV calls included). An overrun would abort a measurement half way, so rows the budget could not cover are in skipped with the reason and go first next time." },
    // 0.4.21. どの回の掃引か (cron か POST /sweep か、どの鍵か。鍵の値は書かない)、並べ方、1 回の上限。
    trigger,
    key_class: keyClass,
    order: "paid, then self, then free; least recently measured first within a tier; rows already measured this UTC day are left alone unless forced",
    limits: { max_per_sweep: MAX_PER_SWEEP, wall_budget_ms: SWEEP_WALL_BUDGET_MS, runs_per_day: SWEEP_RUNS_PER_DAY, crons: SWEEP_CRONS },
    already_measured_today: alreadyToday.length,
    ...(routeSync ? { route_sync: routeSync } : {}),
    ...(replicaImport ? { replica_import: replicaImport } : {}),
    wall_ms: Date.now() - now,
    ...(wallStopped ? { stopped_by: "wall_time" } : {}),
    ...(historyUnreadable.length ? { history_unreadable: historyUnreadable } : {}),
    results,
    skipped
  };
  if (registryReadFailed) {
    out.watched_total = null;
    out.registry_read_failed = true;
    out.registry_note = "The register could not be read (storage error). Nothing was measured in this run; skipped lists only the rows that do not come from the register (the gate's own list), because the register's rows could not be read. This is not an empty register.";
  }
  // 0.4.21. 日ごとの記録に、この回を 1 件足す。
  const capacityCode = (r) => /^over MAX_PER_SWEEP/.test(r) ? "over_max" : (/^subrequest budget/.test(r) ? "subrequest_budget" : (/^sweep wall time/.test(r) ? "wall_time" : null));
  const dayRun = {
    at: out.at, finished_at: new Date().toISOString(), trigger, key_class: keyClass, force, ran: true,
    registry_read_failed: registryReadFailed,
    coordinate_derived: !!(coord && coord.derived === true),
    due: due.map((w) => ({ endpoint: w.endpoint, tier: w.tier })),
    measured: results.filter((r) => !r.error).map((r) => ({ endpoint: r.endpoint, tier: r.tier, status: r.status })),
    errors: results.filter((r) => r.error).map((r) => ({ endpoint: r.endpoint, tier: r.tier, error: String(r.error).slice(0, 200) })),
    already_measured_today: alreadyToday,
    excused,
    capacity_skipped: skipped.map((s) => ({ endpoint: s.endpoint, tier: s.tier, reason_code: capacityCode(String(s.reason || "")) })).filter((s) => s.reason_code),
    history_unreadable: historyUnreadable,
    subrequests: { used: pc.budget.used, budget },
    wall_ms: out.wall_ms
  };
  out.day_record = await appendSweepDay(env, today, dayRun);
  if (env && env.HS_VERIFY_KV) {
    try { await env.HS_VERIFY_KV.put("sweep:last", JSON.stringify(out)); } catch (_e) {}
  }
  return out;
}

// ---- MCP インターフェース ----
// 扉は HTTP チェッカーであると同時に MCP サーバーでもある。
// MCP クライアントから「このサーバーは適合しているか」を会話中に確かめられる。

// Declared so a consumer can tell, from the contract alone, which answers this
// gate is able to distinguish. Every field named here already existed in the
// objects these tools return ,  nothing about a verdict changes, so a published
// record_sha256 still recomputes to the same value.
// 2026-10-07. 6 本とも、実際に返す最上位の項目を全部宣言する(型と一行の説明)。それまでは get_conditions が 3 項目を
// 宣言して 19 項目を返し、lookup_server が 7 項目を宣言して場合により 16 項目を返し、preflight_agent は outputSchema が無かった。
// 返す中身は 1 バイトも変えていない。返していなかった宣言(get_conditions の not_verified、check_conformance の pass と
// conditions)は外した。additionalProperties は true のまま。test/output_schema.test.mjs が、呼んで返った項目が全部ここに在ることを見る。
const outProp = (type, description) => ({ type, description });
const GATE_CONDITIONS_SCHEMA = {
  type: "object",
  description:
    "Deterministic. Takes no arguments, looks nothing up, and returns the same document " +
    "every time. It therefore declares no read-state field, and a structural probe will " +
    "score it as unable to hold the difference between a failed read and an empty one. " +
    "That score is correct and is left standing: this tool has no read to fail. Adding a " +
    "state field it can never use would make the number look better and mean less.",
  properties: {
    gate: outProp("string", "Name of this gate."),
    version: outProp("string", "Version of the gate code that produced this document."),
    gate_commit: outProp("string", "Git commit of the deployed gate, or a sentence saying the deployment did not pin one."),
    what_this_verifies: outProp("array", "The claims a verdict from this gate supports, as sentences."),
    what_this_does_not_verify: outProp("array", "What a verdict from this gate never supports, as sentences."),
    conditions: outProp("object", "The measured conditions, keyed by condition id, each with what is measured and how."),
    reachability: outProp("string", "How an answer from the server is told apart from a failure to reach it (pending versus held)."),
    consent: outProp("string", "When this gate calls a tool on a checked server, and what counts as the owner's consent."),
    establishes_and_does_not_establish: outProp("object", "What a verdict establishes and what it does not, as two lists."),
    lookup: outProp("object", "How to read the register for one endpoint before connecting (GET /register/lookup)."),
    number_safety: outProp("object", "How numbers in a verdict are kept recomputable across JSON implementations."),
    record_bytes: outProp("object", "Where the exact bytes that record_sha256 hashes are served, and since when."),
    instant_coordinate: outProp("object", "How the time of a scheduled measurement and the measured tool are derived rather than chosen."),
    well_known_consent: outProp("object", "The consent file an origin can publish, its path and its fields."),
    mcp_client: outProp("object", "How this gate calls an MCP endpoint (Accept, initialize params, versions, session, event stream limits) since 0.4.24, and the correction for 0.4.22 and earlier."),
    red_team: outProp("string", "The adversarial test suite this gate is run against, with its scores by version."),
    also_measured_no_verdict: outProp("object", "Measurements that are disclosed and never change a verdict."),
    tiers: outProp("object", "The status words a verdict can carry and what each one means."),
    operator: outProp("string", "Who operates this gate."),
    self_applied: outProp("string", "Statement that this gate is measured under its own conditions."),
  },
  additionalProperties: true,
};
const GATE_CHECK_SCHEMA = {
  type: "object",
  properties: {
    gate: outProp("string", "Name of this gate."),
    gate_version: outProp("string", "Version of the gate code that took this measurement."),
    gate_commit: outProp("string", "Git commit of the deployed gate, or a sentence saying the deployment did not pin one."),
    endpoint: outProp("string", "The MCP endpoint that was measured."),
    checked_at: outProp("string", "When the measurement started, ISO 8601 UTC."),
    reachable: {
      type: ["boolean", "null"],
      description:
        "Three-valued on purpose (gate58). true = measured and answered. false = measured " +
        "and did not answer. null = NOT MEASURED. null is never to be read as a failing " +
        "endpoint; it means this gate has nothing to say.",
    },
    status: outProp("string", "verified = every measured condition passed. pending = measured, not all passing. held = could not be reached, nothing established."),
    scope_note: outProp("string", "What this measurement covers and what it does not."),
    tools_called: outProp("string", "Whether a tool on the checked server was executed, in words."),
    coordinate_derivation: outProp("object", "How the measured tool and instant were derived, or that the legacy rule applied."),
    consent_basis: outProp("string", "On what basis a tool call was or was not made."),
    consent_source: outProp("string", "Where the consent came from: operator_list, well_known, requester or none."),
    consent_lookup: outProp("object", "Present when no proven consent was found: the consent file that was read, the result, and how to consent."),
    consent_assertion_ignored: outProp("object", "Present when the request set allow_tool_call true without proven consent: the assertion was recorded and no tool was called."),
    probed_via: outProp("string", "The network path the probe took (relay or direct)."),
    measured_from: outProp("object", "Where this measurement was taken, inside the hashed bytes: platform (cloudflare, azure, ...) and origin, the public origin that serves this record and its history. Absent on records before 0.4.23."),
    item_capture: outProp("object", "One GET of the catalog item url, inside the hashed bytes: result measured with type, url, status, sha256 (lowercase hex of the bytes), length and fetched_at, or result not-measured with type, url and reason (a reason starting gate-side failure is the gate's own instrument, not the target). The bytes are not kept. Not a verdict. Absent on records before 0.4.25."),
    measurement_note: outProp("string", "Present only when the gate's own relay failed, so that nothing here is read as a statement about the target."),
    checks: outProp("object", "One entry per condition, each with whether it was measured, whether it passed, and the detail."),
    absence_vs_failure: outProp("object", "Condition 06, disclosed and never a verdict: whether the server's tools can tell a failed lookup from an empty one."),
    canonicalization: outProp("object", "Condition 07, disclosed and never a verdict: whether the declared tool surface canonicalizes under RFC 8785."),
    establishes: outProp("array", "What this verdict establishes, as sentences."),
    does_not_establish: outProp("array", "What this verdict does not establish, as sentences."),
    number_safety: outProp("object", "Whether every number in this verdict survives a JSON round trip unchanged."),
    record_sha256: outProp("string", "Hash of this verdict with record_sha256 and recompute_note removed. Recompute it yourself; verify_verdict does the same arithmetic."),
    recompute_note: outProp("string", "How to recompute record_sha256. Not part of the hashed bytes."),
  },
  additionalProperties: true,
};
const GATE_VERIFY_SCHEMA = {
  type: "object",
  properties: {
    verified: outProp("boolean", "true = the verdict hashes to its own record_sha256, so it was not altered after issue. false = it was altered, or it carries no record_sha256. This is a finding about the record, not an error."),
    expected_sha256: outProp(["string", "number", "boolean", "object", "array"], "The record_sha256 found in the record you passed, echoed as given (a string in any verdict this gate issued). Absent when the record had none."),
    recomputed_sha256: outProp("string", "SHA-256 this call computed from the record. Absent when there was nothing to compare it with."),
    method: outProp("string", "The arithmetic used, so you can repeat it without this gate."),
    note: outProp("string", "What a match or a mismatch does and does not prove."),
    reason: outProp("string", "Present instead of the hashes when the input could not be checked: not an object, no record_sha256, or a request body that cannot be read the same way by every reader."),
  },
  additionalProperties: true,
};
const GATE_LOOKUP_SCHEMA = {
  type: "object",
  description:
    "Returns one record (not a list): what this register holds for the single endpoint you named. " +
    "Fields after on_register depend on its value: an absent endpoint carries register_size, how_to_appear and fresh_reading; " +
    "an endpoint on the register carries the rest.",
  properties: {
    endpoint: outProp("string", "The endpoint you asked about, echoed."),
    on_register: {
      type: "boolean",
      description:
        "true = this endpoint is on the register. false = the register was READ and this " +
        "endpoint is not on it. If the register could not be read at all, this field is " +
        "not returned: the call comes back as a tool error (isError), because absence and " +
        "not-knowing are different answers.",
    },
    register_size: outProp("integer", "Absent endpoint only: how many endpoints are on the watchlist."),
    how_to_appear: outProp("string", "Absent endpoint only: how anyone can add it to the register."),
    fresh_reading: outProp("string", "Absent endpoint only: how to measure it right now."),
    tier: outProp("string", "On the register: free, paid or self. The verdict is the same for every tier."),
    cadence: outProp("string", "On the register: how often it is re-measured (weekly or daily)."),
    added_at: outProp(["string", "null"], "On the register: when the row was added, or null if not recorded."),
    alerted_on_change: outProp("boolean", "On the register: whether someone asked to be notified when the row changes."),
    measurements: outProp("integer", "On the register: how many measurements are stored for this endpoint."),
    standing: outProp("string", "On the register: measured, or a sentence saying it is watched and not yet measured."),
    first_measured_at: outProp(["string", "null"], "On the register: time of the first stored measurement, or null."),
    last_measured_at: outProp(["string", "null"], "On the register: time of the latest stored measurement, or null."),
    latest: outProp(["object", "null"], "On the register: the latest stored measurement as a summary with its record_sha256, or null if none."),
    history: outProp("array", "On the register: the most recent stored measurements, oldest first, at most 20."),
    history_truncated: outProp("boolean", "On the register: true when history leaves out older measurements."),
    full_history_url: outProp("string", "On the register: URL of the complete history for this endpoint."),
    means: outProp("string", "What this answer means."),
    does_not_mean: outProp("string", "What this answer must not be read as."),
  },
  additionalProperties: true,
};
// チャッピ提案①/設計図§3(b): エージェントが「接続前に一目で」読むための crisp な判定形の outputSchema。
// この扉の最新ツールなので、条件06のお手本にする: state の enum が「verified/pending/held/watched/absent」を
// 区別し、照会そのものの失敗は isError(tool error)へ落とす。空(absent)と失敗と合格が同じ値に潰れない。
const GATE_ISVERIFIED_SCHEMA = {
  type: "object",
  description:
    "A one-glance answer for an agent deciding whether to trust an MCP endpoint BEFORE connecting. " +
    "Reads the register only; measures nothing. verified is true ONLY when the latest scheduled " +
    "measurement passed every measured condition; it is null in every other case (pending, held, " +
    "watched, absent), and never false, because this gate calls nothing a failure. The state enum " +
    "says which case it is, so a consumer can tell 'not verified here' apart from 'the lookup failed' " +
    "(that returns as a tool error, isError) and from 'measured and passing'.",
  properties: {
    endpoint: outProp("string", "The endpoint you asked about, echoed."),
    gate: outProp("string", "Name of this gate."),
    gate_commit: outProp("string", "Git commit of the deployed gate, or a sentence saying the deployment did not pin one."),
    recompute_url: outProp("string", "Where to fetch what record_sha256 can be checked against: record_url when it exists, otherwise the history."),
    record_url: outProp(["string", "null"], "URL of the exact bytes that record_sha256 hashes, or null for a verdict stored before those bytes were kept."),
    history_url: outProp("string", "URL of the stored measurements for this endpoint."),
    recompute_note: outProp("string", "How to recompute record_sha256 from record_url, or why it cannot be recomputed."),
    verified_meaning: outProp("string", "What verified true and null mean."),
    not_an_endorsement: outProp("string", "What a verified reading does not claim."),
    on_register: outProp("boolean", "true = the endpoint has a row here. false = the register was read and it has none."),
    state: { type: "string", enum: ["verified", "pending", "held", "watched", "absent"], description: "verified = passed all measured conditions. pending = measured but not passing every one (often only because determinism needs the owner's consent). held = could not be reached. watched = on the list, not yet measured. absent = no row here at all." },
    verified: outProp(["boolean", "null"], "true = latest measurement passed all measured conditions. null = not established here (see state). Never false: unmeasured or not-yet-passing is not a failure."),
    measured_at: outProp(["string", "null"], "Time of the latest stored measurement, or null when there is none."),
    record_sha256: outProp(["string", "null"], "Hash of the latest verdict. Recompute it via recompute_url; no trust in this gate required."),
    conditions: outProp(["object", "null"], "Per condition: true passed, false did not pass, null not measured. null as a whole when nothing was measured."),
    absence_vs_failure: outProp(["object", "null"], "Measured endpoints only: condition 06 from the latest measurement, disclosed and never a verdict."),
    measurements: outProp("integer", "Measured endpoints only: how many measurements are stored."),
    reason: outProp("string", "One sentence saying why state has the value it has."),
    how_to_appear: outProp(["string", "null"], "Absent endpoint only: how anyone can add it to the register."),
  },
  additionalProperties: true,
};
const GATE_PREFLIGHT_SCHEMA = {
  type: "object",
  description:
    "What the agent's public card declares and what this register holds for the endpoints it names. " +
    "Counts and pointers, never a score. A card that could not be fetched or read comes back as a tool error (isError), not as this object.",
  properties: {
    schema: outProp("string", "Format name of this object: gate-preflight-v1."),
    agent: outProp("string", "The agent's https origin."),
    card_url: outProp("string", "The agent card URL that was fetched."),
    card_status: outProp(["integer", "null"], "HTTP status the card URL answered with."),
    extension_declared: outProp("boolean", "true = the card declares the A2A Conduct Extension. false is not a negative verdict."),
    declared_uri: outProp(["string", "null"], "The extension URI the card declared, or null."),
    compensation: outProp(["object", "null"], "Who the agent says pays it, as declared and not verified, or null when it says nothing."),
    compensation_source: outProp(["string", "null"], "Where the compensation declaration was read: extension params or card top-level."),
    card_signature_present: outProp("boolean", "Whether the card carries a signature. Presence only; the signature is not verified here."),
    measured_endpoints: outProp("array", "The https endpoints the card asks to be measured on, at most 5."),
    register: outProp("array", "This register's stored reading for each of those endpoints: state, verified (true or null, never false), record_sha256."),
    witness_intake: outProp(["string", "null"], "Where the card says witness records can be filed, or null."),
    conduct_record: outProp(["string", "null"], "Where the card says its conduct record is published, or null."),
    how_to_file: outProp("string", "How to walk the agent yourself and file your own record."),
    does_not_establish: outProp("array", "What this reading does not establish, as sentences."),
    ok: outProp("boolean", "Always true in this object: the card was fetched and read."),
  },
  additionalProperties: true,
};

const MCP_TOOLS = [
  {
    // **1本目に置くのは意図的。** 引数を取らず、読み取り専用で、毎回同じ結果を返す。
    // 他所の適合チェッカーが1本目を空引数で叩いても、何も壊れず決定論的に応答する。
    name: "get_conditions",
    outputSchema: GATE_CONDITIONS_SCHEMA,
    title: "Get the conformance conditions",
    annotations: { title: "Get the conformance conditions", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Return the five conditions this gate measures, what it explicitly does not verify, " +
      "and the tier definitions. Takes no arguments and returns identical output every time. " +
      "Read this before running a check so you know what a verdict does and does not claim.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "check_conformance",
    outputSchema: GATE_CHECK_SCHEMA,
    title: "Check an MCP server for conformance and disclosure",
    annotations: { title: "Check an MCP server for conformance and disclosure", readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    description:
      "Measure a public MCP endpoint against five conditions: it speaks MCP, it publishes an A2A " +
      "agent card, it declares who pays it, identical input returns identical output, and the " +
      "verdict itself can be recomputed by anyone. Free, no key. Conformance and disclosure only; " +
      "this says nothing about whether any figure the checked server returns is correct. " +
      "By default no tool on the checked server is called, so determinism comes back as not " +
      "measured rather than guessed. It is measured when the owner has published /.well-known/mcp-conduct.json with allow_tool_call true.",
    inputSchema: {
      type: "object",
      properties: {
        endpoint: { type: "string", description: "https URL of the MCP endpoint to measure" },
        allow_tool_call: {
          type: "boolean",
          description: "Kept for compatibility. Since 2026-10-08 an assertion alone calls no tool: consent is proven only by the owner's /.well-known/mcp-conduct.json. Default false."
        }
      },
      required: ["endpoint"],
      additionalProperties: false
    }
  },
  {
    name: "verify_verdict",
    outputSchema: GATE_VERIFY_SCHEMA,
    title: "Recompute a verdict hash without trusting the issuer",
    annotations: { title: "Recompute a verdict hash without trusting the issuer", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Take a verdict this gate issued and recompute its record_sha256 independently. Removes " +
      "record_sha256 and recompute_note, serialises the remainder in key order, and hashes it. " +
      "Returns whether the verdict was altered after it was issued. You do not have to trust the " +
      "party that issued the verdict, including this one.",
    inputSchema: {
      type: "object",
      properties: {
        record: { type: "object", description: "The full verdict object as returned by check_conformance or GET /self" }
      },
      required: ["record"],
      additionalProperties: false
    }
  },
  {
    // ★2026-08-14 追加。エージェントが加盟者を引けるようにする。
    //   ここが無いと、レジストリは人間が読むページのままで、
    //   「機械が選ぶ時代のための記録」という主張が自分の実装で裏切られる。
    //   新しい保存はしない。既にある watch:registry と hist:* を読むだけ。
    name: "lookup_server",
    outputSchema: GATE_LOOKUP_SCHEMA,
    title: "Look up an MCP server on this register",
    annotations: { title: "Look up an MCP server on this register", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Returns one record (not a list). " +
      "Look up what this register already holds about an MCP endpoint: whether it is watched, how " +
      "often it is re-measured, how many measurements exist, when the first and latest were taken, " +
      "and the latest verdict with the record_sha256 you can recompute yourself. Reads stored " +
      "measurements only. It contacts nothing and measures nothing, so use check_conformance " +
      "for a fresh reading. An endpoint that is absent is reported as absent and that is NOT a " +
      "negative verdict: it means nobody has measured it here, not that it failed.",
    inputSchema: {
      type: "object",
      properties: {
        endpoint: { type: "string", description: "https URL of the MCP endpoint to look up, exactly as it appears on the register" }
      },
      required: ["endpoint"],
      additionalProperties: false
    }
  },
  {
    // ★2026-08-21 追加(チャッピ提案①/設計図§3(b)・§4)。
    //   既存 lookup_server は情報量が多い。エージェントが「接続前に一目で」判断するための
    //   crisp な形が要る、というのが提案の核。lookup_server を投影するだけ。新しい測定も保存もしない。
    //   verified は tier_pass のときだけ true、それ以外は null(pending も held も absent も)。
    //   「載っている=合格」「測っていない=不合格」を絶対に作らない fail-closed。判定は売り物ではない。
    name: "is_verified",
    outputSchema: GATE_ISVERIFIED_SCHEMA,
    title: "One glance: is this MCP server verified, with proof",
    annotations: { title: "One glance: is this MCP server verified, with proof", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "A single machine-first answer for an agent deciding whether to trust an MCP endpoint BEFORE it " +
      "connects. Returns verified (true only when the latest scheduled measurement passed every measured " +
      "condition; null otherwise, never false), a state enum saying which case it is, measured_at, and a " +
      "record_sha256 with a recompute_url so you can check the verdict without trusting this gate. Reads " +
      "the stored register only: it contacts nothing and measures nothing. Absent and pending are reported " +
      "honestly and are NOT negative verdicts. For a fresh measurement rather than the stored one, use " +
      "check_conformance.",
    inputSchema: {
      type: "object",
      properties: {
        endpoint: { type: "string", description: "https URL of the MCP endpoint to look up, exactly as it appears on the register" }
      },
      required: ["endpoint"],
      additionalProperties: false
    }
  },
  {
    // 0.4.17 (2026-09-28). 任せる前の 1 回。MCP を使うエージェントが、コードを書かずに相手の A2A エージェントを
    // 確かめられるようにする。pip の a2a_conduct.preflight() と同じ問いを、扉が MCP の道具として答える。
    // 読むのは相手の公開 card 1 枚(外へ出る fetch はそれだけ)と、この扉の登録簿(KV、測り直しはせん)。
    name: "preflight_agent",
    outputSchema: GATE_PREFLIGHT_SCHEMA,
    title: "Before delegating: check an A2A agent's card, who pays it, and its register reading",
    annotations: { title: "Before delegating: check an A2A agent's card, who pays it, and its register reading", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description:
      "Call this before handing work to an A2A agent you have not used before. Fetches the agent's public card " +
      "(https://<agent>/.well-known/agent-card.json, one request), reports whether it declares the A2A Conduct Extension, " +
      "who it says pays it (the compensation declaration, as declared and not verified), whether the card carries a signature, " +
      "the endpoints it asks to be measured on, and this register's stored reading for each (verified is true only when the " +
      "latest scheduled measurement passed; null otherwise, never false), plus where to file your own witness walk. Measures " +
      "nothing new and returns counts and pointers, never a score. An agent that does not declare the extension is reported as " +
      "such, which is not a negative verdict.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "https origin of the agent (https://agent.example) or the full URL of its agent card" }
      },
      required: ["agent"],
      additionalProperties: false
    }
  }
];

// 0.4.17. preflight_agent の本体。相手の card を 1 回取り、宣言と登録簿の読みを並べるだけ。判定はせん。
// 0.4.17 (2 回目の deploy、2026-09-28). 取りに行く経路は測定器と同じ probeFetch。1 回目は素の fetch で、HTTP から
// 呼ばれた扉は自ゾーン(horizonshield.dev)に直接届かんので、mcp.horizonshield.dev の card が 522 と書かれとった(本番で実測)。
// 中継に届かん時は「扉側の故障で、相手についての事実やない」と、測定器と同じ言葉で返す。card の本体は変わらん。
async function preflightAgent(env, agent, fetchImpl) {
  const f = fetchImpl || probeFetch;
  let u;
  try { u = new URL(agent); } catch (_e) { return { ok: false, error: "invalid_url" }; }
  if (u.protocol !== "https:") return { ok: false, error: "https_required" };
  const hp = endpointHostProblem(u);
  if (hp) return { ok: false, error: "agent_not_public", why: hp };
  const cardUrl = /agent-card\.json$|agent\.json$/.test(u.pathname) ? u.origin + u.pathname : u.origin + "/.well-known/agent-card.json";
  const out = { schema: "gate-preflight-v1", agent: u.origin, card_url: cardUrl, card_status: null, extension_declared: false, declared_uri: null,
    compensation: null, compensation_source: null, card_signature_present: false, measured_endpoints: [], register: [],
    witness_intake: null, conduct_record: null,
    how_to_file: "walk the agent with pip install a2a-conduct-walk (a2a-conduct-walk --origin <agent> --mode a2a --submit), or with any client that follows section 4 of " + CONDUCT_EXT_URI,
    does_not_establish: ["that the agent is trustworthy or competent", "that the compensation declaration is true; it is shown as declared",
      "that the agent behaves now as it did when it was measured", "that a card signature is valid; only whether one is present"] };
  let res, text;
  try {
    res = await f(cardUrl, { headers: { accept: "application/json", "user-agent": "hs-verify-gate/" + CONFIG.version + " (+https://gate.horizonshield.dev)" }, signal: AbortSignal.timeout(CONFIG.timeout_ms) });
    out.card_status = res.status;
    text = (await res.text()).slice(0, 262144);
  } catch (e) {
    const m = String(e && e.message || e);
    out.card_status = 0;
    out.error = /gate-side failure/.test(m) ? "gate_side_failure: " + m : "card_unreachable: " + m;
    return out;
  }
  if (!(res.status >= 200 && res.status < 300)) { out.error = "card_http_" + res.status; return out; }
  let card = null;
  try { card = JSON.parse(text); } catch (_e) { out.error = "card_not_json"; return out; }
  const preflightProblem = readingProblem(text);
  if (preflightProblem) { out.error = "card_not_one_reading: " + notOneReading("the agent card", preflightProblem); return out; }
  if (!card || typeof card !== "object" || Array.isArray(card)) { out.error = "card_not_object"; return out; }
  const exts = card.capabilities && Array.isArray(card.capabilities.extensions) ? card.capabilities.extensions : [];
  const ext = exts.find((e) => e && typeof e === "object" && CONDUCT_EXT_URIS.includes(e.uri)) || null;
  const params = ext && ext.params && typeof ext.params === "object" ? ext.params : {};
  out.extension_declared = !!ext;
  out.declared_uri = ext ? ext.uri : null;
  if (params.compensation && typeof params.compensation === "object") { out.compensation = params.compensation; out.compensation_source = "extension params"; }
  else if (card.compensation && typeof card.compensation === "object") { out.compensation = card.compensation; out.compensation_source = "card top-level"; }
  out.card_signature_present = Array.isArray(card.signatures) && card.signatures.length > 0;
  out.measured_endpoints = (Array.isArray(params.measured_endpoints) ? params.measured_endpoints : []).filter((x) => typeof x === "string" && x.startsWith("https://")).slice(0, 5);
  out.witness_intake = typeof params.witness_intake === "string" ? params.witness_intake : null;
  out.conduct_record = typeof params.conduct_record === "string" ? params.conduct_record : null;
  for (const ep of out.measured_endpoints) {
    if (!env || !env.HS_VERIFY_KV) { out.register.push({ endpoint: ep, state: null, verified: null, note: "register storage not bound here; this is not a negative reading" }); continue; }
    try {
      const r = await isVerified(env, ep);
      out.register.push({ endpoint: ep, state: r.state, verified: r.verified, record_sha256: r.record_sha256 || null, recompute_url: r.recompute_url || null, history_url: r.history_url || null });
    } catch (e) { out.register.push({ endpoint: ep, state: null, verified: null, note: "lookup_failed: " + String(e && e.message || e) }); }
  }
  out.ok = true;
  return out;
}

function mcpText(obj) {
  return { content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] };
}

// Federico Blanco Sanchez-Llanos, "The Mould, Not the Letter", 2026-08-20:
//   never let "the fetch failed" and "the fetch succeeded and found nothing"
//   collapse into the same downstream value.
//
// Measured 2026-08-20. This gate already knew the difference and said it in
// prose ,  lookup_server literally answers "It is not reporting absence, because
// it does not know." But all ten failure payloads rode home in the SUCCESS
// channel: a JSON-RPC result with no isError, carrying {error: "..."} buried in
// a text block. A human reader could tell. A machine consumer, which is exactly
// who this directory is built for, read "the call succeeded".
// The gate that measures other people could not be measured correctly itself.
//
// mcpFail puts a failure where a machine looks for one. mcpOk carries
// structuredContent so a success is readable without parsing prose.
// Neither changes any verdict object, so record_sha256 stays recomputable.
function mcpFail(obj) {
  return {
    content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
    isError: true,
  };
}
function mcpOk(obj) {
  const structured = obj && typeof obj === "object" && !Array.isArray(obj) ? obj : { value: obj };
  return {
    content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
    structuredContent: structured,
  };
}

async function verifyVerdict(record) {
  if (!record || typeof record !== "object") {
    return { verified: false, reason: "record must be an object" };
  }
  const expected = record.record_sha256;
  if (!expected) {
    return { verified: false, reason: "record has no record_sha256 to check against" };
  }
  const copy = JSON.parse(JSON.stringify(record));
  delete copy.record_sha256;
  delete copy.recompute_note;
  const got = await sha256hex(JSON.stringify(copy));
  return {
    verified: got === expected,
    expected_sha256: expected,
    recomputed_sha256: got,
    method: "Remove record_sha256 and recompute_note, JSON.stringify the remainder in key order, SHA-256.",
    note: got === expected
      ? "record_sha256 matches a recompute of this record. This proves only internal self-consistency (the body hashes to its own stored digest); it is NOT proof of authorship or that this gate issued it ,  anyone can compute the same hash with the public method above. For issuer authenticity/anchoring, rely on the JIDEC ledger, not this unkeyed checksum."
      : "Mismatch. The verdict was altered after it was issued, or it was not issued by this gate. Reject it."
  };
}

// レジストリ照会。**測らない。既に保存されているものを読むだけ。**
// 未登録を「不合格」として返さないことが、この関数のいちばん大事な仕様である。
const LOOKUP_HISTORY_MAX_RETURN = 20;

async function lookupServer(env, endpoint) {
  // 2026-10-13 (#13). A failed read of the register or the history throws ReadFailure instead of reading as
  // "absent" or "not yet measured". Callers answer it as a failure (503, isError), never as on_register:false.
  const reg = await readRegistryChecked(env);
  if (reg === null) throw new ReadFailure("registry_read_failed", "The register");
  const wl = await watchlist(env, reg, true);
  if (wl === null) throw new ReadFailure("watchlist_read_failed", WATCHLIST_LEGACY_WHAT);
  const watched = wl.find((w) => w && w.endpoint === endpoint) || null;
  const regEntry = reg[endpoint] || null;
  const hist = await readHistory(env, endpoint);
  if (hist && hist.read_failed) throw new ReadFailure("history_read_failed", "The history for this endpoint");
  const entries = (hist && Array.isArray(hist.entries)) ? hist.entries : [];
  const latest = entries.length ? entries[entries.length - 1] : null;

  const historyUrl = gateOrigin() + "/history?endpoint=" + encodeURIComponent(endpoint);

  if (!watched && !regEntry && !entries.length) {
    return {
      endpoint: endpoint,
      on_register: false,
      register_size: wl.length,
      means:
        "This register holds no measurements for this endpoint.",
      does_not_mean:
        "This is not a verdict and not a blacklist. An absent row means nobody has measured this " +
        "endpoint here, not that it was measured and failed. Do not treat absence as a negative " +
        "signal about the server or the people who run it.",
      how_to_appear:
        "Anyone can add it, including someone who does not own it, because the check is read-only " +
        "and calls no tool: POST https://gate.horizonshield.dev/watch with " +
        "{\"endpoint\":\"" + endpoint + "\"}. Free, weekly re-measurement, no account and no fee.",
      fresh_reading: "Call check_conformance with this endpoint to measure it right now."
    };
  }

  const tier = watched ? watched.tier : (regEntry && regEntry.tier === "paid" ? "paid" : "free");
  return {
    endpoint: endpoint,
    on_register: true,
    tier: tier,
    cadence: tier === "paid" ? "daily" : (tier === "self" ? "daily" : "weekly"),
    added_at: (regEntry && regEntry.added_at) || null,
    alerted_on_change: !!(watched && watched.webhook) || !!(regEntry && regEntry.webhook),
    measurements: entries.length,
    // 監視対象に入っていることと、測られたことは別である。
    // ここを混ぜた瞬間に「載っている=合格」という読み方が生まれる。
    standing: entries.length
      ? "measured"
      : "watched, not yet measured. Being on the watchlist is not a measurement and this gate does not count it as one",
    first_measured_at: entries.length ? entries[0].at : null,
    last_measured_at: latest ? latest.at : null,
    latest: annotateEntry(latest),
    history: annotateEntries(entries.slice(-LOOKUP_HISTORY_MAX_RETURN)),
    history_truncated: entries.length > LOOKUP_HISTORY_MAX_RETURN,
    full_history_url: historyUrl,
    means:
      "A row is a series of measurements taken at stated times, each carrying a record_sha256 you " +
      "can recompute without trusting this gate. The dates are the point: they cannot be created " +
      "retroactively, so a long row is evidence of duration and nothing else can substitute for it.",
    does_not_mean:
      "Not a certificate, and not a statement that any figure this server returns is correct. This " +
      "measures conduct and disclosure only. A passing row stops passing when the measurement does, " +
      "and a condition recorded as not measured is never counted as a pass, including for the " +
      "gate itself, whose own verdict currently reads pending."
  };
}

// crisp な判定形。lookupServer を投影するだけ。測らない・保存しない・課金しない。
// verified は tier_pass のときだけ true。それ以外は必ず null(never false)。
// pending は「測ったが全条件は通っていない」で、多くは determinism が同意なしで未測定なだけ。
// これを false にすると「載っている大半が失敗」に見えてしまい中立が死ぬので、null にする。
async function isVerified(env, endpoint) {
  const lu = await lookupServer(env, endpoint);
  const history_url = gateOrigin() + "/history?endpoint=" + encodeURIComponent(endpoint);
  // 0.4.1. 再計算の先は hash 対象のバイトそのもの(record_url)。無い entry(0.4.1 より前)は履歴を指すが、
  // 履歴の entry は要約であって hash 対象やない。そのことを recompute_note に書く。
  const record_url = (lu.latest && typeof lu.latest.record_url === "string") ? lu.latest.record_url : null;
  const recompute_url = record_url || history_url;
  const base = {
    endpoint: endpoint,
    gate: "MCP Verification Gate",
    gate_commit: gateCommit(),
    recompute_url: recompute_url,
    record_url: record_url,
    history_url: history_url,
    recompute_note: record_url
      ? "GET record_url. The body is the verdict with record_sha256 and recompute_note removed, exactly as hashed. SHA-256 of that body equals record_sha256. This response is a projection of that record and is not the hashed bytes."
      : "The latest stored verdict predates " + RECORD_BYTES_SINCE + ", when this gate began storing the hashed bytes; its record_sha256 names bytes no longer held here and cannot be recomputed from any published object. History entries are summaries, not the hashed record. The next scheduled measurement will carry record_url. This response is a projection and is not the hashed bytes.",
    verified_meaning:
      "true only when the latest scheduled measurement passed every measured condition. In every other " +
      "case verified is null, not false: this gate never labels a server a failure. Read state for which " +
      "case it is, and record_url for the bytes that record_sha256 hashes, so the verdict can be checked without trusting this gate.",
    not_an_endorsement:
      "A measurement of conduct and disclosure, not a recommendation. verified: true does not mean the " +
      "figures the server returns are correct, that it is safe, or that the business behind it is " +
      "competent. It is not sold, not ranked, and reading it costs the operator nothing."
  };
  if (!lu.on_register) {
    return Object.assign(base, {
      on_register: false, state: "absent", verified: null,
      measured_at: null, record_sha256: null, conditions: null,
      reason: "No measurement exists here for this endpoint. Absence is not a negative verdict.",
      how_to_appear: lu.how_to_appear || null
    });
  }
  const latest = lu.latest || null;
  if (!latest || !lu.measurements) {
    return Object.assign(base, {
      on_register: true, state: "watched", verified: null,
      measured_at: null, record_sha256: null, conditions: null,
      reason: "On the watchlist but not yet measured. Being watched is not a measurement."
    });
  }
  const status = latest.status;
  let state, verified;
  if (status === CONFIG.tier_pass) { state = "verified"; verified = true; }
  else if (status === CONFIG.tier_held) { state = "held"; verified = null; }
  else { state = "pending"; verified = null; }
  let conditions = null;
  if (latest.conditions && typeof latest.conditions === "object") {
    conditions = latest.conditions;
  } else if (latest.checks && typeof latest.checks === "object") {
    conditions = {};
    for (const k of Object.keys(latest.checks)) {
      const c = latest.checks[k];
      conditions[k] = (c && typeof c === "object") ? (c.measured === false ? null : !!c.pass) : null;
    }
  }
  return Object.assign(base, {
    on_register: true,
    state: state,
    verified: verified,
    measured_at: latest.at || latest.checked_at || null,
    record_sha256: latest.record_sha256 || null,
    conditions: conditions,
    absence_vs_failure: latest.absence_vs_failure || null,
    measurements: lu.measurements,
    reason: state === "verified"
      ? "The latest scheduled measurement passed every measured condition."
      : (state === "held"
          ? "The latest attempt could not reach the endpoint, so nothing was established. Not a failure of the server."
          : "Measured, but not currently passing every condition. This is often only because determinism is unmeasured without the owner's consent, which is not a failure. See conditions.")
  });
}

// ---- 0.4.0 (conduct-v1.1 section 7): GET /register/lookup ----
// 繋ぐ前に 1 本で読める口。/is-verified が「今の判定」なら、これは「判定 + 先月の輪の数 + 記録の場所 + 証明せん物」。
// 点数は無い。数は輪(mcp-conduct-register の rings/<slug>/<YYYY-MM>.json)からそのまま写す。
// 輪は KV に置かん(Free 枠の KV 書き込みは 1 日 1000 で、lookup を叩かれるたびに書いとったら掃引の履歴の書き込みが
// 黙って落ちる)。fetch の cf.cacheTtlByStatus で edge に 24 時間置く。行の無い endpoint は輪も引かん(輪は登録簿の履歴から作る物)。
const RINGS_RAW_BASE = "https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/rings/";
const RING_CACHE_S = 86400;
const RING_FETCH_CF = { cacheEverything: true, cacheTtlByStatus: { "200-299": RING_CACHE_S, "404": 3600, "500-599": 60 } };
function ringSlug(endpoint) {
  return String(endpoint).replace(/^https:\/\//i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function monthsBack(nowMs, n) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() - n;
  const dd = new Date(Date.UTC(y, m, 1));
  return dd.getUTCFullYear() + "-" + String(dd.getUTCMonth() + 1).padStart(2, "0");
}
// 先月、無ければ先々月。それより前は探さん(輪は月が閉じてから作るので、先月が無いのは「まだ」か「輪が無い」のどちらか)。
async function fetchLastRing(env, endpoint, nowMs, fetchImpl) {
  const slug = ringSlug(endpoint);
  const f = fetchImpl || fetch;
  const tried = [];
  let found = null;
  for (const n of [1, 2]) {
    const month = monthsBack(nowMs, n);
    const url = RINGS_RAW_BASE + slug + "/" + month + ".json";
    let st = 0, ring = null;
    try {
      const r = await withTimeout(f(url, { headers: { accept: "application/json" }, cf: RING_FETCH_CF }), CONFIG.timeout_ms);
      st = r.status;
      if (r.ok) ring = await r.json().catch(() => null);
    } catch (_e) { st = 0; }
    tried.push({ month, url, http: st });
    if (ring && ring.schema === "nenrin-ring-v1" && ring.endpoint === endpoint) {
      found = {
        month: ring.ring, url,
        witnesses: ring.witnesses != null ? ring.witnesses : null,
        witnesses_signed: ring.witnesses_signed != null ? ring.witnesses_signed : null,
        witnesses_unsigned: ring.witnesses_unsigned != null ? ring.witnesses_unsigned : null,
        discrepancies: Array.isArray(ring.discrepancies) ? ring.discrepancies.length : null,
        discrepancies_signed: Array.isArray(ring.discrepancies_signed) ? ring.discrepancies_signed.length : null,
        commitments_unrevealed: ring.commitments_unrevealed != null ? ring.commitments_unrevealed : null,
        walked_as_witness: ring.walked_as_witness != null ? ring.walked_as_witness : null,
        instants_sampled: ring.instants_sampled != null ? ring.instants_sampled : null,
        instants_reached: ring.instants_reached != null ? ring.instants_reached : null,
        instants_derived: ring.instants_derived != null ? ring.instants_derived : null,
        surface_changes: Array.isArray(ring.surface_changes) ? ring.surface_changes.length : null,
        record_sha256_last: ring.record_sha256_last || null,
        prev_ring_sha256: ring.prev_ring_sha256 || null,
        columns: ring.witnesses_signed != null ? "v1.1 (signed and unsigned split, commitments, walked_as_witness, instants by derivation)" : "v1 (counts only)"
      };
      break;
    }
    if (st === 200 && ring && ring.endpoint !== endpoint) { tried[tried.length - 1].why = "ring file is for a different endpoint (slug collision); ignored"; }
  }
  return found
    ? { present: true, ...found, tried, fetched_at: new Date(nowMs).toISOString() }
    : { present: false, slug, tried, why: "no ring published for the last two months at " + RINGS_RAW_BASE + slug + "/. Rings are built after a month closes from the archived /history; an endpoint measured for the first time this month has no ring yet, and an endpoint with no measurements never gets one", fetched_at: new Date(nowMs).toISOString() };
}

async function registerLookup(env, endpoint, nowMs, fetchImpl) {
  const now = nowMs || Date.now();
  const lu = await lookupServer(env, endpoint);
  const reg = await readRegistryChecked(env);
  if (reg === null) throw new ReadFailure("registry_read_failed", "The register");
  const row = reg[endpoint] || null;
  const latest = lu.on_register ? (lu.latest || null) : null;
  let status, meaning;
  if (row && isQuarantined(row, new Date(now).toISOString())) {
    status = "quarantined";
    meaning = "The operator quarantined this row under TSUGI (proof of recovery) on " + row.quarantined.since + ", citing proposal " + row.quarantined.proposal_sha256 + (row.quarantined.until ? ", until " + row.quarantined.until : "") + ". While quarantined the sweep does not measure it and no verdict is served for it. A quarantine is a stop, not a finding: it establishes that the operator stopped, and the cited proposal says why; it does not establish that the endpoint misbehaved.";
  } else if (row && row.owner_declined_at) {
    status = "declined";
    meaning = "The owner placed listing: decline in " + CONSENT_WELL_KNOWN_PATH + " on the origin. The row stays and says so; nothing has been measured since " + row.owner_declined_at + ". Declining is a right, not a finding.";
  } else if (!lu.on_register) {
    status = "unknown";
    meaning = "No row on this register. unknown means nobody has measured this endpoint here, never that it was measured and failed.";
  } else if (!latest || !lu.measurements) {
    status = "pending";
    meaning = "On the watchlist, not yet measured. Being watched is not a measurement.";
  } else if (latest.status === CONFIG.tier_pass) {
    status = "verified";
    meaning = "The latest scheduled measurement passed every measured condition, from this gate's vantage, on that date.";
  } else if (latest.status === CONFIG.tier_held) {
    status = "pending";
    meaning = "The latest attempt could not reach the endpoint, so nothing was established. Not a failure of the server.";
  } else {
    status = "pending";
    meaning = "Measured, not currently passing every condition. Often only because determinism is unmeasured without the owner's consent, which is not a failure. Read the record.";
  }
  // 行が無ければ輪も引かん(輪はこの登録簿の履歴から作る。無い行に輪は無い。誰でも叩ける口から他所へ 2 本ずつ fetch させん)。
  const ring = lu.on_register
    ? await fetchLastRing(env, endpoint, now, fetchImpl)
    : { present: false, slug: ringSlug(endpoint), tried: [], why: "no row on this register, so no ring can exist for it: rings are built from this register's archived /history. Nothing was fetched." };
  const historyUrl = gateOrigin() + "/history?endpoint=" + encodeURIComponent(endpoint);
  return {
    endpoint,
    status,
    status_meaning: meaning,
    status_vocabulary: { verified: "latest scheduled measurement passed every measured condition", pending: "on the register but not currently a full pass (unmeasured, unreachable, or a condition short)", declined: "owner declined measurement on the origin", unknown: "no row here" },
    last_measured: latest ? {
      at: latest.at || latest.checked_at || null,
      status: latest.status || null,
      record_sha256: latest.record_sha256 || null,
      record_url: latest.record_url || null,
      coordinate: latest.coordinate_derivation ? { derived: latest.coordinate_derivation.derived === true, window_id: latest.coordinate_derivation.window_id || null } : null
    } : null,
    measurements: lu.on_register ? (lu.measurements || 0) : 0,
    first_measured_at: lu.on_register ? (lu.first_measured_at || null) : null,
    owner_declined_at: row && row.owner_declined_at ? row.owner_declined_at : null,
    quarantined: row && row.quarantined ? row.quarantined : null,
    quarantine_lifted: row && row.quarantine_lifted ? row.quarantine_lifted : null,
    declared: row && row.declared ? Object.assign({}, row.declared, { read_at: row.declared_read_at || null, note: "copied from the owner's consent file at the last sweep; declared, not verified" }) : null,
    last_ring: ring,
    conduct_record: historyUrl,
    witness_intake: "https://ledger.horizonshield.dev/witness",
    rings: { base: RINGS_RAW_BASE, slug: ringSlug(endpoint), path: "<slug>/<YYYY-MM>.json" },
    register: "https://gate.horizonshield.dev/register",
    fresh_reading: "POST https://gate.horizonshield.dev/check with {\"endpoint\":\"" + endpoint + "\"}",
    how_to_appear: lu.on_register ? null : (lu.how_to_appear || null),
    establishes: [
      "what this register held for the endpoint at the time of this reading: the status vocabulary above, the latest stored verdict's sha" + ((latest && latest.record_url) ? " (its hashed bytes are at " + latest.record_url + "; SHA-256 of that body equals the sha)" : " (measured before " + RECORD_BYTES_SINCE + ", so its hashed bytes were not stored and the sha cannot be recomputed from any published object; " + historyUrl + " lists the measurements as summaries)") + ", and the counts copied from the last published ring, if one exists",
      "counts, never rates: a witness count of 3 means three distinct identities filed records that month, and says nothing about how many should have"
    ],
    does_not_establish: [
      "that the endpoint is safe, correct, honest, or fit for any purpose; this gate measures conduct and disclosure only",
      "anything about an endpoint with status unknown: absence of a row is not a finding",
      "that a ring's witness count is complete or representative; anyone can file, nobody is obliged to, and unsigned witnesses are counted separately since 2026-09 because they are cheap to fabricate",
      "a reading fresher than this cache: served with a 24 hour cache, so a change since then is in " + historyUrl + " and not here"
    ],
    cache: "public, max-age=86400",
    conduct_ext: CONDUCT_EXT_URI + " (conduct-v1.1 fields are optional and additive; this lookup is its section 7)"
  };
}

async function handleMcp(body, env, bodyProblem) {
  const id = body && body.id;
  const method = body && body.method;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0", id,
      result: {
        protocolVersion: (body.params && body.params.protocolVersion) || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "hs-verify-gate", version: CONFIG.version }
      }
    };
  }
  if (method === "notifications/initialized") return null;
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }
  if (method === "tools/call") {
    const name = body.params && body.params.name;
    const args = (body.params && body.params.arguments) || {};
    // 正は endpoint。外の呼び手が自然に書く url / server_url / server / endpoint_url も endpoint に写す(入り口を広げるだけ、判定は変えない)。
    if (args && typeof args === "object" && (args.endpoint === undefined || args.endpoint === null || args.endpoint === "")) {
      const _alt = args.url || args.server_url || args.server || args.endpoint_url;
      if (typeof _alt === "string" && _alt) args.endpoint = _alt;
    }

    if (name === "get_conditions") {
      return { jsonrpc: "2.0", id, result: mcpOk(spec()) };
    }
    if (name === "check_conformance") {
      const endpoint = args.endpoint;
      if (!endpoint || typeof endpoint !== "string") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "endpoint_required", note: "pass the MCP endpoint as endpoint (aliases: url, server_url, server). Example: {\"endpoint\":\"https://mcp.example.com/mcp\"}" }) };
      }
      let parsed;
      try { parsed = new URL(endpoint); }
      catch (_e) { return { jsonrpc: "2.0", id, result: mcpFail({ error: "invalid_url" }) }; }
      if (parsed.protocol !== "https:") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "https_required" }) };
      }
      const _hostErr = endpointHostProblem(parsed);
      if (_hostErr) return { jsonrpc: "2.0", id, result: mcpFail({ error: "endpoint_host_rejected", reason: _hostErr }) };
      try {
        return { jsonrpc: "2.0", id, result: mcpOk(await checkWithConsent(endpoint, args.allow_tool_call === true)) };
      } catch (e) {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "check_failed", message: String(e && e.message || e) }) };
      }
    }
    if (name === "verify_verdict") {
      // 0.4.26. 要求の本文が 1 つの読みに決まらない時は、記録の hash が合うとは言わない (合うのは JSON.parse の読みだけ)。
      if (bodyProblem) return { jsonrpc: "2.0", id, result: mcpOk({ verified: false, reason: notOneReading("the request body", bodyProblem) + "; a match would hold for one reading of the record only" }) };
      return { jsonrpc: "2.0", id, result: mcpOk(await verifyVerdict(args.record)) };
    }
    if (name === "lookup_server") {
      const endpoint = args.endpoint;
      if (!endpoint || typeof endpoint !== "string") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "endpoint_required", note: "pass the MCP endpoint as endpoint (aliases: url, server_url, server). Example: {\"endpoint\":\"https://mcp.example.com/mcp\"}" }) };
      }
      let parsedLookup;
      try { parsedLookup = new URL(endpoint); }
      catch (_e) { return { jsonrpc: "2.0", id, result: mcpFail({ error: "invalid_url" }) }; }
      if (parsedLookup.protocol !== "https:") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "https_required" }) };
      }
      if (!env || !env.HS_VERIFY_KV) {
        return { jsonrpc: "2.0", id, result: mcpFail({
          endpoint: endpoint,
          error: "storage_unavailable",
          note: "History storage is not bound on this deployment, so this gate cannot say whether the endpoint is on the register. It is not reporting absence, because it does not know."
        }) };
      }
      try {
        return { jsonrpc: "2.0", id, result: mcpOk(await lookupServer(env, endpoint)) };
      } catch (e) {
        if (e && e.readFailure) return { jsonrpc: "2.0", id, result: mcpFail({ endpoint: endpoint, ...e.body }) };
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "lookup_failed", message: String(e && e.message || e) }) };
      }
    }
    if (name === "is_verified") {
      const endpoint = args.endpoint;
      if (!endpoint || typeof endpoint !== "string") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "endpoint_required", note: "pass the MCP endpoint as endpoint (aliases: url, server_url, server). Example: {\"endpoint\":\"https://mcp.example.com/mcp\"}" }) };
      }
      let parsedIv;
      try { parsedIv = new URL(endpoint); }
      catch (_e) { return { jsonrpc: "2.0", id, result: mcpFail({ error: "invalid_url" }) }; }
      if (parsedIv.protocol !== "https:") {
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "https_required" }) };
      }
      if (!env || !env.HS_VERIFY_KV) {
        return { jsonrpc: "2.0", id, result: mcpFail({
          endpoint: endpoint, error: "storage_unavailable",
          note: "The register storage is not bound on this deployment, so this gate cannot say whether the endpoint is verified. It is NOT reporting 'not verified', because it does not know."
        }) };
      }
      try {
        return { jsonrpc: "2.0", id, result: mcpOk(await isVerified(env, endpoint)) };
      } catch (e) {
        // 2026-10-13 (#13). A read failure is neither verified:false nor absent; state stays unknown and says why.
        if (e && e.readFailure) return { jsonrpc: "2.0", id, result: mcpFail({ endpoint: endpoint, state: null, verified: null, ...e.body }) };
        return { jsonrpc: "2.0", id, result: mcpFail({ error: "lookup_failed", message: String(e && e.message || e) }) };
      }
    }
    if (name === "preflight_agent") {
      const agent = args.agent || args.url || args.origin;
      if (!agent || typeof agent !== "string") return { jsonrpc: "2.0", id, result: mcpFail({ error: "agent_required", note: "pass the agent's https origin as agent. Example: {\"agent\":\"https://agent.example\"}" }) };
      const r = await preflightAgent(env, agent);
      return { jsonrpc: "2.0", id, result: r.ok ? mcpOk(r) : mcpFail(r) };
    }
    return { jsonrpc: "2.0", id, result: mcpFail({ error: "unknown_tool", name }) };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + method } };
}

// ---- 扉自身のエージェントカード ----
// 標準を提案する側が、その標準を満たしていなければ意味がない。
function ownAgentCard(origin) {
  return {
    name: CARD_NAME_DISPLAY,
    description:
      "Checks whether an MCP server exists, publishes an agent card, discloses who pays it, " +
      "and returns identical output for identical input. Free. Conformance and disclosure only; " +
      "this gate does not verify that any price returned by a checked server is correct. " +
      "Cloudflare in front of this gate refuses some default client signatures, such as Python urllib, " +
      "with HTTP 403 and error code 1010 before the request reaches the gate: send an explicit User-Agent. " +
      "A 403 with error code 1010 is not this gate's authentication answer.",
    // 0.3.3. 1.0 の supportedInterfaces と 0.3 の url/preferredTransport/protocolVersion を同居させる(公式 SDK 1.x は前者を読み、0.3 の SDK は後者を読む)。
    // url は A2A を喋る /a2a を指す。以前は origin を指しとって、A2A client が POST しても JSON-RPC は返っとらんかった(看板が嘘やった)。
    supportedInterfaces: [
      { url: origin + "/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
      { url: origin + "/a2a", protocolBinding: "JSONRPC", protocolVersion: "0.3" }
    ],
    url: origin + "/a2a",
    provider: { organization: "The HORIZ\u97f3s Co., Ltd.", url: "https://shield.the-horizons-innovation.com", legalEntity: Object.assign({}, LEGAL_ENTITY) },
    version: CONFIG.version,
    // 0.4.11 (2026-09-20). root の protocolVersion を 1.0 に。0.3 は supportedInterfaces[1] と url/preferredTransport に残るので
    // 0.3-only の読み手も /a2a を見つけられ、扉は method 名で両線を捌く(動きは 1 バイトも変わらん)。root を 0.3.0 に置いとった旧設計は
    // 後方互換の belt-and-suspenders やったが、外部 discovery(Agenstry)が root だけ読んで「pre-1.0 宣言」と減点しとった。A2A 1.0 は
    // 「最も新しい版を root に、古い版は supportedInterfaces に」が正しい形。
    protocolVersion: "1.0",
    // 0.3.2. 扉自身が A2A Conduct Extension v1 を宣言する。top-level の compensation と同じ物を params にも置く(一致必須は自分にも効く)。
    capabilities: { streaming: false, pushNotifications: false, extensions: [conductExtension({
      compensation: GATE_COMPENSATION,
      measured_endpoints: [origin + "/mcp"],
      conduct_record: origin + "/history?endpoint=" + encodeURIComponent(origin + "/mcp"),
      verdict_recipe: origin + "/spec",
      witness_intake: "https://ledger.horizonshield.dev/witness",
      register: origin + "/register",
      identity: { kind: "did", ref: "did:web:gate.horizonshield.dev" },
      // 0.4.14. 扉は「引かれたら答える証人」でもある (TSUGI v2 籤の被証人側)。この宣言が池入りの条件の 1 つ。
      // reciprocal はここでは「籤で引かれたら (nenrin-witness-request-v1) 署名付き観測で答える」の意。11.6 の
      // 無勧誘の caller_card 歩き返しはまだやらん (参照実装 pending)。宣言と実装の差を残さんよう、下の witness_reply に
      // 扉が実際にやることだけを書く。鍵は運営者鍵とも card 鍵とも別 (env、/keys/witness.json が公開鍵を配る)。
      witness_policy: { reciprocal: true },
      witness_reply: {
        transport: "a2a",
        answers: origin + "/a2a",
        request_schema: "nenrin-witness-request-v1",
        reply_schema: "nenrin-witness-observation-v1",
        key_url: origin + "/keys/witness.json",
        surfaces: WITNESS_SURFACES,
        note: "When drawn, this gate measures the listed public surfaces of the requested endpoint from its own vantage and returns one Ed25519-signed nenrin-witness-observation-v1 (the key served at key_url, conduct-v1.1 section 11.4). It refuses to witness itself (self_witness) and refuses non-public targets. reciprocal here means it answers a draw; it does not initiate an unprompted caller_card walk-back."
      },
      rings: {
        spec: "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/NENRIN_SPEC_v1.md",
        spec_sha256: "9ccba2e325fd2a555fcdb2dec519b8c6bf7a669064674846aea98ecfff824e3d",
        base: "https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/rings/",
        path: "<slug>/<YYYY-MM>.json",
        slug: "endpoint URL without https://, lower case, every run of characters outside [a-z0-9] replaced by one hyphen, hyphens trimmed at both ends",
        ledger: "https://ledger.horizonshield.dev/ledger"
      }
    }), legalEntityExtension()] },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    // 0.4.13 (2026-09-20). Security declaration。/a2a と /mcp は公開で無認証、どの skill も認証を要らん。運営だけの口(POST /sweep、
    // POST /register/quarantine、POST /mould、DELETE /watch、POST /watch の paid 段)は x-sweep-token header で守っとる。それを A2A 1.0 の形
    // (apiKeySecurityScheme、欄は 0.3 の "in" やのうて proto の "location")で宣言する。securityRequirements の [{}] は「匿名で呼べる」の明示
    // (OpenAPI と同じ読み方)。宣言せんかった今までは、外の読み手(Agenstry)が「Security declaration 0/5」と、無宣言を無防備と読んどった。
    // 断り: [{}] は公式 SDK の canonicalizer(cleanEmpty)が空として落とすので、署名の対象に入っとらん。securitySchemes は入る。
    // どっちも canon_equiv.test.mjs に固定してある。空の要求を署名で守る形は 1.0 の正規形に存在せん。それは仕様の性質で、この扉の判断やない。
    securitySchemes: {
      operator: { apiKeySecurityScheme: {
        location: "header", name: "x-sweep-token",
        description: "Operator-only routes (POST /sweep, POST /register/quarantine, POST /mould, DELETE /watch, the paid tier of POST /watch). No skill on this card requires it: the A2A interface at /a2a and the MCP interface at /mcp are public and unauthenticated."
      } }
    },
    securityRequirements: [{}],
    // 扉が申請者に要求するのと同じ形式で、扉自身の報酬構造を宣言する。
    compensation: GATE_COMPENSATION,
    preferredTransport: "JSONRPC",
    skills: [
      {
        id: "check",
        name: "Conformance check",
        description: "POST /check with an MCP endpoint URL, or call the check_conformance tool over MCP at /mcp. Returns a verdict with a recomputable SHA-256. Over A2A (SendMessage at /a2a), a text part carrying an MCP endpoint URL returns this gate's current register reading for it (the same bytes as GET /is-verified): verified true only on a full pass, null otherwise, never false.",
        tags: ["mcp", "verification", "conformance", "disclosure"],
        examples: ["Check https://example.com/mcp for conformance", "Does this server exist, publish an agent card, and return identical output for identical input?"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["application/json"]
      },
      {
        id: "verify",
        name: "Verdict verification",
        description: "Recompute the SHA-256 of a verdict this gate issued, so you do not have to trust the issuer. Served by the verify_verdict tool over MCP at /mcp. The A2A interface (SendMessage at /a2a) does not route by skill and does not perform this one: a text part carrying an https URL gets the register reading, anything else gets a usage note. Call verify_verdict over MCP.",
        tags: ["verification", "tamper-evident", "recomputable"],
        examples: ["Verify this verdict hashes to its own record_sha256", "Recompute the digest of a verdict returned by check"],
        inputModes: ["application/json"],
        outputModes: ["application/json"]
      },
      {
        id: "conditions",
        name: "Verification conditions",
        description: "Return the exact conditions this gate measures (MCP reachability, agent card, compensation disclosure, deterministic output) and how each verdict is recomputed. Served by GET /spec and by the get_conditions tool over MCP at /mcp. The A2A interface (SendMessage at /a2a) does not route by skill and does not perform this one: without an https URL in the text it returns a usage note. Read GET /spec.",
        tags: ["methodology", "transparency", "spec"],
        examples: ["What does this gate actually check?", "How is a verdict recomputed independently?"],
        inputModes: ["text/plain"],
        outputModes: ["application/json"]
      },
      {
        id: "is-verified",
        name: "Verification status",
        description: "Report whether an endpoint's latest measurement passed all measured conditions. Returns true or null (state: verified, pending, held, watched, absent), never false. Served by GET /is-verified and the is_verified tool over MCP. Over A2A (SendMessage at /a2a), a text part carrying the endpoint URL returns the same reading.",
        tags: ["verification", "status", "honest-null"],
        examples: ["Is https://example.com/mcp currently verified?", "What is this endpoint's latest state on the register?"],
        inputModes: ["text/plain"],
        outputModes: ["application/json"]
      },
      {
        id: "lookup",
        name: "Register lookup",
        description: "Look up an endpoint's record on the public register: its latest verdict, state, and record SHA-256, with a recompute URL. Served by the lookup_server tool over MCP at /mcp. Over A2A (SendMessage at /a2a) a text part carrying the endpoint URL returns only the register reading (state, record SHA-256 and recompute URL when measured, the same bytes as GET /is-verified), not the full record.",
        tags: ["register", "lookup", "recomputable"],
        examples: ["Look up the record for https://example.com/mcp", "Find the latest verdict hash for this endpoint"],
        inputModes: ["text/plain"],
        outputModes: ["application/json"]
      }
    ]
  };
}

// ---- 自己検証 ----
// ネットワークを経由せず、扉自身の公開物を内部で読んで判定する。
// 同一アカウントのWorker間呼び出しがエッジで遮断される環境でも成立する。
async function selfCheck(origin) {
  const card = ownAgentCard(origin);
  const checks = {};

  checks.agent_card = {
    pass: !!(card.name && card.description),
    reason: card.name && card.description
      ? "agent-card published and well-formed"
      : "agent-card incomplete",
    detail: { url: origin + "/.well-known/agent-card.json", name: card.name }
  };

  checks.compensation_disclosure = checkCompensation(card);

  // 扉は数値を返さないため、価格の決定論性ではなく判定の決定論性を示す。
  const a = await runSpecDigest();
  const b = await runSpecDigest();
  checks.determinism = {
    pass: a === b,
    reason: a === b
      ? "the published spec and verdict format are stable across reads"
      : "spec digest changed between reads",
    detail: { spec_sha256: a }
  };

  // 扉は MCP サーバーではないため、条件1は対象外であることを明示する(隠さない)。
  // この扉は MCP サーバーでもあるので、条件1は該当する。
  // ただし同一アカウント制約で自分自身に到達できないため、自分では測れない。
  // 「対象外」と書くのは嘘になるので、測れないことをそのまま書く。
  checks.mcp_endpoint = {
    // 測っていない条件を pass にはしない。/check が他人に適用しているのと同じ扱い。
    // これ一個で扉の総合判定が verified になっていた。自分にだけ甘い物差しは物差しではない。
    pass: false,
    measured: false,
    reason:
      "not measured: this gate now speaks MCP at /mcp, so the condition applies to it. It cannot " +
      "reach itself over the network from inside its own account, so it has not measured this, " +
      "and it does not count an unmeasured condition as a pass. That is the same rule this gate " +
      "applies to every other server it checks. Point another checker at /mcp from outside and " +
      "the claim is either confirmed or destroyed.",
    detail: {
      applicable: true,
      self_measured: false,
      mcp_endpoint: origin + "/mcp",
      http_endpoints: ["/check", "/is-verified", "/record/<record_sha256>", "/spec", "/self", "/health"]
    }
  };

  const passed = Object.values(checks).every((r) => r.pass);
  const record = {
    gate: "MCP Verification Gate",
    gate_version: CONFIG.version,
    gate_commit: gateCommit(),
    subject: "the gate itself",
    endpoint: origin,
    checked_at: new Date().toISOString(),
    status: passed ? CONFIG.tier_pass : CONFIG.tier_fail,
    scope_note:
      "The gate applies its own conditions to itself. Where a condition does not apply, that is " +
      "stated explicitly rather than skipped silently.",
    checks: checks
  };
  Object.assign(record, gateDisclaimers(record));
  record.number_safety = numberSafety(record);
  const canonical = JSON.stringify(record);
  record.record_sha256 = await sha256hex(canonical);
  record.recompute_note =
    "Remove record_sha256 and recompute_note, JSON.stringify the remainder in this key order, " +
    "take the SHA-256, and it must equal record_sha256.";
  return record;
}

async function runSpecDigest() {
  return await sha256hex(JSON.stringify(spec()));
}

export default {
  // Cron Trigger。毎日の再測定。
  // 「測定が変われば緑ではなくなる」と公開した以上、測り直す者が要る。
  async scheduled(event, env, ctx) {
    GATE_ENV = env;
    // 2026-10-13 (G4, G5). The lease is taken inside runDailySweep; when the operator's sweep holds it the cron skips
    // (ran false, sweep_in_progress) and writes nothing. Logged so the skip is visible in the Worker logs.
    // 0.4.21. cron は 4 回 (SWEEP_CRONS)。どの回も同じ掃引で、その日に既に測った行は外すので、前の回の続きから測る。
    ctx.waitUntil(runDailySweep(env, { holder: "cron", trigger: "cron", key_class: "cron" }).then((r) => { if (r && r.ran === false) console.log("sweep skipped: " + JSON.stringify(r).slice(0, 300)); }).catch(() => {}));
    ctx.waitUntil(netFreeze(env, netDay(Date.now() - 86400000)).catch(() => {}));
  },

  async fetch(request, env, ctx) {
    GATE_ENV = env;
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS プリフライト。ブラウザからの POST /check は content-type で preflight が飛ぶ。
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // 0.4.23. 写しは REPLICA_ROUTES の口だけを出す。他は 404 で、使用の数も数えない (何も読まず、何も書かない)。
    if (pathsLimited(env)) {
      const rt = replicaRoute(request.method, path);
      if (!rt) {
        return json({ error: "not_served_here", path: path, method: request.method,
          note: "This origin runs the measuring part of the HORIZON SHIELD verification gate for a limited set of rows and serves only the routes listed in served. Every other route, including the full public register and on-demand checks, is at " + DEFAULT_PUBLIC_ORIGIN + ".",
          served: REPLICA_ROUTES.map(replicaRouteLabel),
          gate: DEFAULT_PUBLIC_ORIGIN }, 404);
      }
      if (rt.operator && !(env.SWEEP_TOKEN && await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN))) {
        return json({ error: "forbidden", note: "On this origin, adding or changing a row needs the operator key." }, 403);
      }
    }

    // 2026-10-03. draft-schrock-ae-challenge-08 (Authorization Evidence Challenge) の口。/ae の下だけ。
    // 判定規則も status も条件も card も 1 バイトも動かさん(GATE_VERSION も据え置き、card の再署名は要らん)。
    // 中身は src/ae_challenge.js。証拠は verify_fair_price のレシート、扉は記録の有無・hash の再計算・年齢だけを見る。
    if (path === "/ae" || path.startsWith("/ae/")) {
      return aeRoute(request, url, env, {
        json: (o, st) => json(o, st),
        problem: (p) => new Response(JSON.stringify(p, null, 2), {
          status: 403,
          headers: { "content-type": "application/problem+json", "Cache-Control": "no-store", ...CORS_HEADERS },
        }),
      });
    }

    // --- 正規化の試験標的 (condition 07 の陽性側) ---
    // 2026-08-23。この日の朝、我々は「2^53超の整数は JavaScript では検出できない」と公開し、
    // 昼に撤回して検出を実装した。撤回だけでは足りない。陰性(clean)しか本番で見せられないなら、
    // 検出が本当に働くかは我々の自己申告になる。だから、わざと違反する標的を本番に置く。
    //
    // 本文は文字列として組む。JSON.stringify に通すと 9007199254740993 が ...992 に丸まり、
    // この試験の主役そのものが消える。ここだけは手で組まねばならない。
    //
    // 誰でも自分の正規化をここに当てられる。合否も課金も記録も無い。
    if (path === "/testbed/i-json" || path === "/testbed/i-json/mcp") {
      const H = { ...JSON_HEADERS, "Cache-Control": "no-store", ...CORS_HEADERS };

      if (request.method === "GET") {
        return json({
          service: "wedjat-testbed-i-json",
          purpose:
            "A deliberate torture test for JSON canonicalization, kept running in production so that the " +
            "positive case can be reproduced by anyone, including against us. The tool manifest served here " +
            "carries the integer literal 9007199254740993, which no IEEE-754 double can hold. A canonicalizer " +
            "that reads it with JSON.parse and never looks at the source text will silently see " +
            "9007199254740992 and publish a hash over a value that never arrived. RFC 7493, the profile RFC " +
            "8785 builds on, excludes such integers for exactly this reason.",
          why_it_exists:
            "On the morning of 2026-08-23 this gate published that the case was undetectable in JavaScript. " +
            "That was wrong and was retracted the same day. A retraction that cannot be tested is just a " +
            "second claim, so the test target is public.",
          how_to_use: {
            through_this_gate:
              "POST /check {\"endpoint\":\"https://gate.horizonshield.dev/testbed/i-json/mcp\",\"allow_tool_call\":true} " +
              "and read canonicalization.unsafe_integer_scan",
            against_your_own:
              "POST here with a JSON-RPC body of {\"method\":\"tools/list\"} and canonicalize the bytes you " +
              "receive, not the number your parser hands you"
          },
          expected_result: {
            unsafe_integer_scan: "found",
            manifest_hash: null,
            note: "Every hash over the manifest is withheld, and the verdict still does not fail. Condition 07 never turns a row red."
          },
          conformance: CONFORMANCE_URL
        });
      }
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

      bumpUsage(env, ctx, "testbed_hits", null);
      let rb = null;
      try { rb = await request.json(); } catch (_e) { rb = null; }
      const rid = rb && rb.id != null ? JSON.stringify(rb.id) : "1";
      const m = rb && rb.method;

      if (m === "initialize") {
        return new Response(
          '{"jsonrpc":"2.0","id":' + rid + ',"result":{"protocolVersion":"2024-11-05",' +
          '"capabilities":{"tools":{}},"serverInfo":{"name":"wedjat-testbed-i-json","version":"1.0.0"}}}',
          { headers: H });
      }
      if (m === "tools/list") {
        return new Response(
          '{"jsonrpc":"2.0","id":' + rid + ',"result":{"tools":[{' +
          '"name":"declare_unsafe_integer",' +
          '"description":"Declares an integer literal outside the IEEE-754 safe range, on purpose, so that a canonicalizer can be caught rounding it in silence.",' +
          '"inputSchema":{"type":"object","properties":{' +
          '"found":{"type":"boolean","description":"whether the lookup matched anything"},' +
          '"lookup":{"type":"string","enum":["ok","failed","not_found"],"description":"read state, so failure and emptiness stay distinguishable"}},' +
          '"x_unsafe_integer_literal":9007199254740993}}]}}',
          { headers: H });
      }
      if (m === "tools/call") {
        return new Response(
          '{"jsonrpc":"2.0","id":' + rid + ',"result":{"content":[{"type":"text",' +
          '"text":"This testbed is deterministic. It returns this same sentence every time, so that determinism stays measurable while canonicalization deliberately does not."}],' +
          '"isError":false}}',
          { headers: H });
      }
      return new Response(
        '{"jsonrpc":"2.0","id":' + rid + ',"error":{"code":-32601,"message":"method not found on this testbed. It answers initialize, tools/list and tools/call."}}',
        { headers: H });
    }

    // --- mould records. 2026-08-20 mould-ledger / mould-no-key. ---
    // Prompted by Federico Blanco Sanchez-Llanos, "The Mould, Not the Letter".
    // Nothing here measures anyone. It records what the author searched for, and freezes it.
    if (path === "/mould" || path.startsWith("/mould/")) {
      const seg = path.startsWith("/mould/") ? decodeURIComponent(path.slice("/mould/".length)) : "";

      // 鍵の要らない記録口。呼べる内容は「この repo の、このラベルの付いた Issue N を、そのまま刻め」だけ。
      // 本文は gate が GitHub から直接取る。呼び出し側は一文字も持ち込めないので、偽造する余地が無い。
      // 共有の書き込み鍵を配れば、他人の名前で記録を刻める。だから配らない。増やしもしない。
      if (seg === "from-issue") {
        if (request.method !== "POST") {
          return json({ error: "Use POST with a body of {\"issue\": <number>}.", usage: MOULD_USAGE }, 405);
        }
        let ib;
        try { ib = await request.json(); }
        catch (_e) { return json({ error: "The request body was not JSON.", usage: MOULD_USAGE }, 400); }
        const num = Number(ib && ib.issue);
        if (!Number.isInteger(num) || num <= 0) {
          return json({ error: "issue must be a positive integer", usage: MOULD_USAGE }, 400);
        }
        let gh;
        try {
          const r = await fetch("https://api.github.com/repos/" + MOULD_REPO + "/issues/" + num, {
            headers: { "user-agent": PROBE_UA, accept: "application/vnd.github+json" },
          });
          if (r.status === 404) {
            return json({ error: "issue_not_found", issue: num, means: "GitHub does not show this issue. Nothing was recorded." }, 404);
          }
          if (r.status === 403 || r.status === 429) {
            return json({ error: "github_rate_limited", issue: num, means: "This gate reads GitHub without a token, so it shares an anonymous rate limit. Nothing was recorded, and nothing was partially recorded. Retry." }, 503);
          }
          if (!r.ok) return json({ error: "github_unavailable", status: r.status, means: "Nothing was recorded." }, 502);
          gh = await r.json();
        } catch (_e) {
          return json({ error: "github_unreachable", means: "Nothing was recorded." }, 502);
        }
        const labels = (gh.labels || []).map((l) => (typeof l === "string" ? l : (l && l.name) || ""));
        if (!labels.includes(MOULD_LABEL)) {
          return json({
            error: "not_a_mould_record",
            issue: num,
            labels: labels,
            means: "Only an issue carrying the " + MOULD_LABEL + " label in " + MOULD_REPO + " is recorded. " +
                   "This gate reads the label from GitHub, not from whoever called it.",
          }, 422);
        }
        const out = await mouldWrite(env, mouldIssueToBody(gh));
        return json(out.body, out.status);
      }

      if (request.method === "GET") {
        if (seg) {
          let one;
          try { one = await env.HS_VERIFY_KV.get("mould:" + seg, "json"); } catch (_e) { return json({ ...MOULD_READ_FAILED, id: seg }, 503); }
          if (!one) {
            return json({
              error: "not_found",
              id: seg,
              means: "No record under this id. That is a statement about this ledger, not about any code.",
            }, 404);
          }
          return json(one, 200);
        }
        // 2026-10-13 (G2). Listed from the record keys, the old blob overlaid read only. A failed read is 503, not an empty ledger.
        let idx;
        try { idx = await mouldIndex(env); } catch (_e) { return json({ ...MOULD_USAGE, ...MOULD_READ_FAILED, count: null, records: null }, 503); }
        return json({ ...MOULD_USAGE, count: idx.length, records: idx }, 200);
      }
      if (request.method === "POST") {
        if (!env || !env.SWEEP_TOKEN) return json({ error: "not_configured" }, 503);
        if (!(await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN))) {
          return json({ error: "forbidden", usage: MOULD_USAGE }, 403);
        }
        let b;
        try { b = await request.json(); }
        catch (_e) { return json({ error: "The request body was not JSON.", usage: MOULD_USAGE }, 400); }
        const out = await mouldWrite(env, b);
        return json(out.body, out.status);
      }
      return json({ error: "Use GET to read, POST to record.", usage: MOULD_USAGE }, 405);
    }

    // --- recompute and verify-event. Read only, pure computation, nothing stored. ---
    // 外から確かめるための2本。tools/list には出していない。
    // --- 運営者の許可鍵を配る口 (2026-09-20、0.4.8) ------------------------------------
    // TSUGI (継、旧称 Proof-of-Recovery) の Policy Gate。修復の許可 (nenrin-authorization-v1) は運営者の Ed25519 鍵で
    // 署名される。読む側は recovery_verify の strict モードにこの公開鍵を渡し、「署名の無い / 信用して
    // ない鍵 / 期限切れ」の許可の後に実行された修復を弾く。この URL は検証そのものには要らん (記録は
    // 鍵を署名バイトの中に持つ)。効くのは 1 点だけ: 「その鍵は運営者が自分のドメインで配っとる鍵か」。
    // agreement.json / witness.json と同じ規律。未設定なら 404 (「無い」)、空を 200 で返さん。
    // 秘密鍵はこの Worker に無い。署名は手元 (recovery-v0/authorize.mjs)。判定に一切関わらん。
    if (path === "/keys/operator.json") {
      const pub = (env.OPERATOR_PUBKEY_B64 || "").trim();
      if (!pub) {
        return json({
          error: "not_configured",
          what: "no recovery-authorization (operator) key is published for this domain yet",
          why: "the key is generated off this machine and pinned here as a var; until it is, this route says so rather than serving an empty value that a reader would mistake for a different key",
        }, 404);
      }
      return new Response(JSON.stringify({
        alg: "ed25519",
        public_key_ed25519_b64: pub,
        domain: "horizonshield.dev",
        schema: "nenrin-authorization-v1",
        what_this_is:
          "The Ed25519 public key this domain's operator signs recovery authorizations with (TSUGI, proof of recovery, " +
          "Policy Gate). A repair of a human-approval primitive is valid only if its nenrin-authorization-v1 record " +
          "is signed by this key, the key is in the reader's trust set, and the execution happened before expires_at. " +
          "Fetching it establishes one thing only: that this is the key this domain serves, so an authorization " +
          "signed by it is attributable to this operator.",
        what_this_is_not:
          "Proof that any particular repair was correct, or that the diagnosis it authorized was right. It is one public key. Verify chains against their own bytes.",
        spec: "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/recovery-v0/README.md",
      }, null, 2), {
        status: 200,
        headers: { ...JSON_HEADERS, "Cache-Control": "public, max-age=300", ...CORS_HEADERS },
      });
    }

    // --- 合意記録の署名鍵を配る口 (2026-09-11) ---------------------------------------
    // a2a-agreement-v1.1 の記録は、鍵を署名バイトの中に持つ。せやから検証そのものに
    // この URL は要らん。ここが効くのは 1 点だけ: 「その鍵は、その当事者が自分の
    // ドメインで配っとる鍵か」という帰属の主張や。
    //
    // 出す物は公開鍵だけ。秘密鍵はこの Worker に無いし、置いたらあかん。署名は
    // TOshi の手元でやる (agreement_sign.py)。ここは配るだけの棚や。
    //
    // 鍵が設定されとらんかったら 404 を返す。空の JSON を 200 で返したらあかん。
    // 「鍵が無い」と「鍵が空」は違う。読む側は前者なら 503 で retry でき、後者やと
    // 鍵が違うと判断してまう。関所は開ける方に倒さん。
    if (path === "/keys/agreement.json") {
      const pub = (env.AGREEMENT_PUBKEY_B64 || "").trim();
      if (!pub) {
        return json({
          error: "not_configured",
          what: "no agreement signing key is published for this domain yet",
          why: "the key is generated off this machine and pinned here as a var; until it is, this route says so rather than serving an empty value that a reader would mistake for a different key",
        }, 404);
      }
      return new Response(JSON.stringify({
        alg: "ed25519",
        public_key_ed25519_b64: pub,
        domain: "horizonshield.dev",
        schema: "a2a-agreement-v1.1",
        what_this_is:
          "The Ed25519 public key this domain signs agreement records with. Under a2a-agreement-v1.1 " +
          "the same key is also carried inside the signed bytes of every record, so a record verifies " +
          "offline without ever fetching this URL. Fetching it establishes one extra thing and one only: " +
          "that the key is the key this domain serves, so the signature is attributable to the domain " +
          "and not only to whoever holds the key.",
        what_this_is_not:
          "Proof that any particular record is genuine. It is one public key. Verify records against " +
          "their own bytes.",
        spec: "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/ops/AGREEMENT_EXT_v0_1_DRAFT.md",
      }, null, 2), {
        status: 200,
        headers: { ...JSON_HEADERS, "Cache-Control": "public, max-age=300", ...CORS_HEADERS },
      });
    }

    // 0.4.7: 証人の署名鍵を配る口 /keys/witness.json。agreement.json と同じ規律。判定にもう一切関わらん。
    // 未設定なら 404(「無い」)、空を 200 で返さん。秘密鍵はこの Worker に無い(署名は手元/runner)。
    // この鍵で扉のドメイン下の endpoint 記録が帰属し、同じ鍵を did:key にした witness_sig が task 観測に付く。
    if (path === "/keys/witness.json") {
      const pub = (env.WITNESS_PUBKEY_B64 || "").trim();
      if (!pub) {
        return json({
          error: "not_configured",
          what: "no conduct-witness signing key is published for this domain yet",
          why: "the key is generated off this machine and pinned here as a var; until it is, this route says so rather than serving an empty value that a reader would mistake for a different key",
        }, 404);
      }
      return new Response(JSON.stringify({
        alg: "ed25519",
        public_key_ed25519_b64: pub,
        domain: "horizonshield.dev",
        schema: "a2a-conduct-walk-v1",
        what_this_is:
          "The Ed25519 public key this domain signs conduct-witness records with. The same key, expressed " +
          "as a did:key, also signs task-bound observations (witness_sig) filed to the NENRIN task ledger, " +
          "which verify offline without this URL. Fetching it establishes one thing only: that the key is " +
          "the key this domain serves, so an endpoint-keyed witness record is attributable to this domain.",
        what_this_is_not:
          "Proof that any particular record is genuine. It is one public key. Verify records against their own bytes.",
        spec: "https://github.com/ogasurfproject-jpg/horizon-shield/blob/main/workers/hs-ledger/nenrin/task-delegation-bind-v0/TASK_DELEGATION_BIND_v0.md",
      }, null, 2), {
        status: 200,
        headers: { ...JSON_HEADERS, "Cache-Control": "public, max-age=300", ...CORS_HEADERS },
      });
    }

    if (path === "/recompute") {
      if (request.method === "GET") return json(RECOMPUTE_USAGE, 200);
      if (request.method === "POST") {
        let sent, sentText;
        try { sentText = await request.text(); sent = JSON.parse(sentText); }
        catch (_e) { return json({ error: "The request body was not JSON.", usage: RECOMPUTE_USAGE }, 400); }
        const sentProblem = exactProblem(sentText);
        if (sentProblem) return json({ error: notOneReading("The request body", sentProblem) + ".", means: "Nothing was recomputed. A match would hold for one reading of the object only.", usage: RECOMPUTE_USAGE }, 400);
        const r = await recomputeHandler(sent);
        return json(r.body, r.status);
      }
      return json({ error: "Use GET for usage, or POST to recompute." }, 405);
    }
    if (path === "/verify-event") {
      if (request.method === "GET") return json(VERIFY_EVENT_USAGE, 200);
      if (request.method === "POST") {
        let sent, sentText;
        try { sentText = await request.text(); sent = JSON.parse(sentText); }
        catch (_e) { return json({ error: "The request body was not JSON.", usage: VERIFY_EVENT_USAGE }, 400); }
        const sentProblem = exactProblem(sentText);
        if (sentProblem) return json({ error: notOneReading("The request body", sentProblem) + ".", means: "Nothing was verified. The id and the signature would be checked for one reading of the event only.", usage: VERIFY_EVENT_USAGE }, 400);
        const r = await verifyEventHandler(sent);
        return json(r.body, r.status);
      }
      return json({ error: "Use GET for usage, or POST to verify a signed event." }, 405);
    }

    // A2A JSON-RPC (0.3.3)。card の supportedInterfaces / url がここを指す。
    if (path === "/a2a" && request.method === "POST") { noteRequesterNetwork(env, ctx, request, "a2a"); bumpRequests(env, ctx, "a2a", "-", requesterClass(request), "none"); return await handleGateA2A(request, env, url.origin); }
    if (path === "/a2a" && request.method === "GET") {
      return json({ ok: true, transport: "A2A JSON-RPC (POST)", methods: ["SendMessage", "message/send"], agent_card: url.origin + "/.well-known/agent-card.json", extensions: [CONDUCT_EXT_URI], extensions_accepted: CONDUCT_EXT_URIS, usage: A2A_GATE_USAGE });
    }

    // MCP over Streamable HTTP。扉自身を MCP クライアントから呼べるようにする。
    //
    // 2026-10-07. Legacy session compatibility.
    // Modern/stateless callers continue to work exactly as before. An initialize request, however,
    // now receives Mcp-Session-Id so older SDKs that insist on a sticky session can complete the
    // classic initialize -> notifications/initialized -> tools/list -> tools/call path. The gate
    // stores no per-session state, because every exposed tool is already request-complete; the ID is
    // a routing/compatibility token, not hidden mutable state. When a client echoes the ID, echo it
    // back so an intermediary or validator can see that the same legacy leg remained selected.
    if (path === "/mcp" && request.method === "POST") {
      let body, bodyText;
      try { bodyText = await request.text(); body = JSON.parse(bodyText); }
      catch (_e) {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);
      }
      const bodyProblem = exactProblem(bodyText);
      if (Array.isArray(body)) {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batch not supported" } }, 400);
      }
      // 0.4.21. 自分の掃引が扉自身を測った呼び出し (印 x-hs-own-sweep が鍵で確かめられた物) は /usage に数えない。
      const ownSweepCall = !!(body && body.method === "tools/call" && request.headers.get(OWN_SWEEP_HEADER) && await isOwnSweepRequest(request, env, Date.now()));
      if (!ownSweepCall && body && body.method === "tools/call" && body.params && body.params.name === "check_conformance") noteRequesterNetwork(env, ctx, request, "mcp");
      if (!ownSweepCall && body && body.method === "tools/call" && body.params) {
        const _tn = typeof body.params.name === "string" && MCP_TOOLS.some((t) => t.name === body.params.name) ? body.params.name : "unknown_tool";
        const _a = (body.params.arguments && typeof body.params.arguments === "object") ? body.params.arguments : {};
        const _u = [_a.endpoint, _a.url, _a.server_url, _a.server, _a.endpoint_url, _a.agent].find((x) => typeof x === "string" && x);
        bumpRequests(env, ctx, "mcp", _tn, requesterClass(request), targetClass(_u));
      }

      const responseHeaders = {};
      const incomingSession = (request.headers.get("mcp-session-id") || "").trim();
      const incomingProtocol = (request.headers.get("mcp-protocol-version") || "").trim();

      if (body && body.method === "initialize") {
        responseHeaders["Mcp-Session-Id"] = crypto.randomUUID();
        const negotiated = body.params && typeof body.params.protocolVersion === "string"
          ? body.params.protocolVersion
          : "2024-11-05";
        responseHeaders["MCP-Protocol-Version"] = negotiated;
      } else if (incomingSession) {
        responseHeaders["Mcp-Session-Id"] = incomingSession;
        if (incomingProtocol) responseHeaders["MCP-Protocol-Version"] = incomingProtocol;
      }

      const res = await handleMcp(body, env, bodyProblem);
      if (res === null) {
        return new Response(null, { status: 202, headers: { ...CORS_HEADERS, ...responseHeaders } });
      }
      return json(res, 200, responseHeaders);
    }
    if (path === "/mcp" && request.method === "DELETE") {
      const session = (request.headers.get("mcp-session-id") || "").trim();
      if (!session) return json({ error: "mcp_session_id_required" }, 400);
      return new Response(null, { status: 204, headers: { ...CORS_HEADERS, "Mcp-Session-Id": session } });
    }
    // 2026-10-10. GET /mcp is how a Streamable HTTP client opens the server-to-client SSE stream (MCP 2025-06-18,
    // transports: the server MUST answer with text/event-stream or with 405 Method Not Allowed). This gate sends no
    // server-initiated messages, and it used to answer 200 with a JSON description. Clients read that as a stream that
    // opened and ended, and reopened it at once: about 19 million GET /mcp a day from codex-mcp-client and claude-code
    // (sampled with wrangler tail, 127 of 128 requests), billed as Workers requests. Now any GET that
    // does not ask for a page is 405 with Allow, the answer the spec gives for "no stream here"; the SDKs stop on it.
    // A browser (Accept: text/html) still gets the description, with 200.
    if (path === "/mcp" && request.method === "GET") {
      const info = {
        transport: "MCP over Streamable HTTP (JSON-RPC 2.0)",
        usage: "POST JSON-RPC to this URL. methods: initialize, tools/list, tools/call. Legacy initialize receives Mcp-Session-Id; DELETE with that header closes the compatibility session.",
        tools: MCP_TOOLS.map((t) => t.name)
      };
      const accept = (request.headers.get("accept") || "").toLowerCase();
      if (accept.includes("text/html") && !accept.includes("text/event-stream")) return json({ ok: true, ...info });
      return new Response(JSON.stringify({ error: "method_not_allowed", why: "this server opens no server-to-client SSE stream; send JSON-RPC with POST", ...info }), {
        status: 405,
        headers: { ...CORS_HEADERS, "content-type": "application/json; charset=utf-8", "allow": "POST, DELETE", "cache-control": "no-store" }
      });
    }

    // 公開履歴。誰でも読める。認証も鍵も要らない。
    // 0.4.1. hash 対象のバイトそのもの。再直列化せず、保存した文字列をそのまま返す。body の SHA-256 = path。
    if (path.startsWith("/record/") && request.method === "GET") {
      const sha = path.slice("/record/".length).toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha)) return json({ error: "bad_sha", usage: "/record/<64 hex record_sha256>", note: "The path is the SHA-256 of the body it serves." }, 400);
      if (!env || !env.HS_VERIFY_KV) return json({ error: "storage_unavailable", sha }, 503);
      let bytes;
      try { bytes = await readRecordBytes(env, sha); }
      catch (e) { if (e && e.readFailure) return json({ ...e.body, sha }, 503); throw e; }
      if (bytes == null) {
        return json({
          error: "not_stored", sha,
          meaning: "No bytes are stored under this sha. This says nothing about whether the sha is genuine.",
          why: [
            "verdicts from scheduled measurements before " + RECORD_BYTES_SINCE + " were summarised into history and the record itself was not kept; their sha names bytes this gate no longer holds",
            "on-demand POST /check verdicts are returned to the caller and not stored; only the caller holds those bytes",
            "a sha that never came from this gate"
          ],
          since: RECORD_BYTES_SINCE + " (gate 0.4.1) every scheduled verdict's hashed bytes are stored and served here",
          history_hint: "history entries carry record_url when the bytes exist; an entry without it predates storage"
        }, 404);
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=31536000, immutable",
          "access-control-allow-origin": "*",
          "x-record-sha256": sha,
          // 2026-09-28 record-privacy-v1: the measured party can answer this verdict on the ledger (nenrin-response-v0).
          // A header, so the hashed body is untouched: no verdict, status, condition or card byte moves.
          "link": "<https://ledger.horizonshield.dev/response?about=" + sha + ">; rel=\"replies\"",
          "x-subject-responses": "https://ledger.horizonshield.dev/response?about=" + sha + " lists the measured party's signed replies to this verdict, if any. They change nothing in it.",
          "x-recompute": "SHA-256 of this body, byte for byte, equals the path. The body is the verdict with record_sha256 and recompute_note removed, exactly as it was hashed; nothing was re-serialized."
        }
      });
    }
    if (path === "/history") {
      const ep = url.searchParams.get("endpoint");
      if (!ep) return json({ error: "endpoint_required", usage: "/history?endpoint=https://your-server/mcp" }, 400);
      const hist = await readHistory(env, ep);
      if (hist && hist.read_failed) return json({ endpoint: ep, error: hist.error, read_failed: true, note: hist.note }, 503);
      if (hist && typeof hist === "object") hist.retention = { kept_max: HISTORY_MAX, note: "The gate keeps the most recent " + HISTORY_MAX + " records per endpoint and drops the oldest beyond that (30 until 2026-09-05). Entries are never edited, but they do leave this response. A monthly ring (nenrin-ring-v1) needs the full month, so export before it is gone." };
      return json(hist);
    }
    if (path === "/changes") { const ch = await readChanges(env); return json(ch, ch && ch.read_failed ? 503 : undefined); }
    if (path === "/sweep/last") { const sl = await readSweepLast(env); return json(sl, sl && sl.read_failed ? 503 : undefined); }
    if (path === "/sweep/day" && request.method === "GET") {
      const dq = url.searchParams.get("day") || new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dq) || isNaN(Date.parse(dq + "T00:00:00Z")) || new Date(dq + "T00:00:00Z").toISOString().slice(0, 10) !== dq) {
        return json({ error: "day_must_be_YYYY-MM-DD", usage: "/sweep/day?day=2026-10-28 (a UTC day; omitted, today)" }, 400);
      }
      const sd = await readSweepDay(env, dq);
      return json(sd.body, sd.status);
    }

    // 0.3.5. 窓の公開面。commitment は作った瞬間から、salt は窓が閉じてから、固定した規則と beacon はいつでも。
    if (path === "/nenrin/window" || /^\/nenrin\/window\/w\d+$/.test(path)) {
      if (!env || !env.HS_VERIFY_KV) return json({ error: "storage_unavailable", note: "no KV bound; the window state lives in KV" }, 500);
      const nowMs = Date.now();
      const m = /^\/nenrin\/window\/(w\d+)$/.exec(path);
      // 0.4.0. 窓ごとに、台帳に出した commitment の記録(sha、台帳の URL、窓が開く前か後か)を添える。
      const withFiled = async (wid) => {
        const w = await nenrin.publicWindow(env.HS_VERIFY_KV, wid, nowMs);
        if (!w) return null;
        w.commitment_filed = await commitmentFiled(env, wid);
        return w;
      };
      // 2026-10-13 (#13). A failed read of the window state or its filing record answers 503, not 404 or null.
      try {
      if (m) {
        const one = await withFiled(m[1]);
        return one ? json(one) : json({ error: "not_found", window_id: m[1], note: "no salt was created for this window (before 0.3.0, or more than 120 days ago)" }, 404);
      }
      const cur = nenrin.windowId(nowMs), nxt = nenrin.nextWindowId(nowMs), prev = "w" + (nenrin.windowIndex(cur) - 1);
      return json({
        schema: nenrin.NENRIN_INSTANT_SCHEMA, gate_version: CONFIG.version, now: new Date(nowMs).toISOString(),
        current: await withFiled(cur),
        next: await withFiled(nxt),
        previous: await withFiled(prev),
        rules: {
          window: "seven days, opening Thursday 00:00 UTC (epoch day divided by 7); window_id = 'w' + that quotient",
          salt: "created no later than the first sweep of the previous window (0.3.5), so the commitment is public here before the window opens and before any block it will be bound to exists",
          commitment: "sha256('nenrin-instant-salt-v1:' + salt); published at creation, never edited",
          beacon: "one reference height for every source: the second highest tip among the sources that answered, minus 6 (with two sources, min(tip) minus 6); the hash at that height must agree between at least two sources; the block's header time must be at or after salt_created_at, or there is no beacon; decided once per window at its first sweep and cached",
          rule: "the first sweep of a window decides derived or legacy and the whole window keeps that rule, so every row is measured exactly once under one rule; the reason is recorded here",
          reveal: "salt is served once the window has closed; recompute the commitment, the seed (HMAC-SHA256 keyed by the salt over 'nenrin-instant-v1 seed <window_id> <block_hash>') and every row's day from it",
          anchoring: "the commitment is published here at creation and, since 0.4.0, filed by each sweep to the JIDEC witness intake as a conduct-v1.1 commitment record (nenrin-instant-commitment-v1), once per window; the ledger bundles it into the next daily batch and stamps the batch to Bitcoin. commitment_filed on each window above carries the record sha, the ledger URL and whether it was filed before the window opened. A window whose commitment_filed is null or carries an error was not anchored, and this page and the sweep record are then the only proof of when the commitment existed",
          history: "since 0.3.5 every /history entry carries coordinate_derivation (derived, window_id, salt_commitment, beacon, day_in_window, or the fallback and its reason)"
        }
      });
      } catch (e) { return readFailureJson(e, m ? { window_id: m[1] } : {}); }
    }

    // 0.4.0 (2026-09-07). 繋ぐ前に 1 本で聞ける口。点数は無い。verified / pending / declined / unknown と、
    // 先月の輪の数(証人、食い違い)、記録の場所、そしてこの答えが証明せん物。unknown は「無い」やなく「登録簿に行が無い」。
    // conduct-v1.1 section 7。24 時間 cache 可。輪は登録簿 repo の raw から読み、KV に 24 時間置く。
    if (path === "/register/lookup" && request.method === "GET") {
      const ep = url.searchParams.get("endpoint") || "";
      if (!/^https:\/\/[^\s]+$/.test(ep)) return json({ error: "endpoint (https URL) required", example: "/register/lookup?endpoint=" + encodeURIComponent("https://mcp.horizonshield.dev/mcp") }, 400);
      try { return json(await registerLookup(env, ep), 200, { "Cache-Control": "public, max-age=86400" }); }
      catch (e) {
        if (e && e.readFailure) return json({ endpoint: ep, ...e.body }, 503);
        return json({ endpoint: ep, error: "lookup_failed", message: String((e && e.message) || e) }, 500);
      }
    }

    // 公開の登録簿。加盟者の行を、人間もエージェントも一覧で読める。
    if (path === "/register" && request.method === "GET") {
      try { return json(await publicRegister(env)); } catch (e) { return readFailureJson(e); }
    }

    // 通過した行だけ。0件なら0件と返す。空を隠すために基準を緩めることはしない。
    if (path === "/verified.json" && request.method === "GET") {
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e); }
      const all = Array.isArray(reg.rows) ? reg.rows : [];
      const verified = all.filter((r) => r.latest && r.latest.status === CONFIG.tier_pass);
      return json({
        "@context": "https://schema.org",
        "@type": "Dataset",
        name: "MCP servers that passed every measured condition",
        description: "The subset of the public register whose latest scheduled measurement passed all five conditions, including determinism. Passing means the measured conditions passed on that date, from the vantage that measured them. It does not mean the numbers a server returns are correct, that the business behind it is competent, or that it is safe to use.",
        url: "https://shield.the-horizons-innovation.com/verify-directory/",
        license: "https://opensource.org/licenses/MIT",
        isAccessibleForFree: true,
        updated: new Date().toISOString(),
        gate_commit: gateCommit(),
        verified_count: verified.length,
        register_count: all.length,
        why_the_count_can_be_zero: "Determinism cannot be measured without calling a tool on the server, and this gate never calls a tool without the owner asking for it. A server whose owner has not asked stays unmeasured on that condition and therefore stays short of verified. Unmeasured is not failed.",
        how_to_become_verified: {
          step_1: "Publish " + CONSENT_WELL_KNOWN_PATH + " on your origin with {\"allow_tool_call\": true}, then POST /check with {\"endpoint\":\"https://your-server/mcp\"}",
          step_2: "If it returns verified, put the endpoint on the register (POST /watch); the scheduled sweep reads the same file and measures the same way.",
          step_3: "The row turns verified on the next sweep, and stays that way only while it keeps passing.",
          note: "Nothing here is bought. The verdict is the measurement."
        },
        badge_for_a_verified_server: {
          where: "your own /.well-known/agent-card.json",
          why: "so an agent reading your card directly learns the record exists without visiting any page we control",
          block: {
            verification: {
              provider: "HORIZON SHIELD verification gate",
              register: "https://gate.horizonshield.dev/register",
              your_history: "https://gate.horizonshield.dev/history?endpoint=<your endpoint>",
              record_sha256: "<the hash of the verdict you are citing>",
              recompute: "Fetch the history, hash the record, compare. No trust in the provider is required."
            }
          },
          honesty_rule: "Publish the block only while the row actually reads verified. If it stops passing, remove it. The register will show the truth either way, so a stale badge only costs you."
        },
        servers: verified.map((r) => ({
          endpoint: r.endpoint,
          name: (r.operator_label && (r.operator_label.en || r.operator_label.ja)) || null,
          status: r.latest.status,
          verified_at: r.latest.at,
          record_sha256: r.latest.record_sha256,
          measurements: r.measurements,
          history_url: r.history_url
        }))
      });
    }

    // 指定したエンドポイント群を一括参照。register を読むだけで、測定はしない。
    // 消費側(読む方)の便宜。無料・中立。運営者(測られる方)には一切課金しない。
    // 新しい判定意味は作らず、既存の中立ロジック lookupServer をそのまま束ねる。
    if (path === "/feed/batch" && request.method === "POST") {
      let fb;
      try { fb = await request.json(); }
      catch (_e) { return json({ error: "POST JSON body {\"endpoints\":[...]}", note: "Reads the register for the endpoints you name. It does not measure them; measurement is POST /check." }, 400); }
      const eps = (fb && Array.isArray(fb.endpoints)) ? fb.endpoints : null;
      if (!eps) return json({ error: "endpoints must be an array of MCP endpoint URLs" }, 400);
      const CAP = 50;
      if (eps.length > CAP) return json({ error: "too many endpoints in one call", cap: CAP, given: eps.length, note: "Split into batches of " + CAP + ". This reads the register only; it does not measure." }, 400);
      const seen = new Set();
      const results = [];
      for (const raw of eps) {
        const ep = String(raw == null ? "" : raw).slice(0, 300).trim();
        if (!ep || seen.has(ep)) continue;
        seen.add(ep);
        // 2026-10-13 (#13). A read failure for one endpoint is reported as such, not as on_register:false.
        try { results.push(await lookupServer(env, ep)); }
        catch (e) { if (e && e.readFailure) results.push({ endpoint: ep, ...e.body }); else throw e; }
      }
      return json({
        note: "A read of the public register for the endpoints you named. It does NOT measure them: it returns the latest stored verdict, or that there is none. Absence is not a negative verdict, only the lack of a measurement here. Every result carries a record_sha256 you can recompute without trusting this gate.",
        not_an_endorsement: "This is measurement, not recommendation. It says nothing about whether a listed server is safe or correct to use. It is not sold, not ranked, and not ordered. Being read here costs the operator nothing.",
        to_measure_now: "For a fresh reading rather than the stored one, POST /check with a single endpoint.",
        count: results.length,
        results
      }, 200);
    }

    // 単発の crisp 判定。エージェントが接続前に GET 一発で読む。register を読むだけ・無料・中立。
    // MCP を話せない相手(ブラウザ・素の HTTP クライアント)にも同じ答えを返す。
    if (path === "/is-verified" && request.method === "GET") {
      const ep = url.searchParams.get("endpoint");
      if (!ep) return json({ error: "endpoint_required", usage: "/is-verified?endpoint=https://your-server/mcp", note: "Reads the register. verified is true only for a full pass, null otherwise (never false). It does not measure; a fresh reading is POST /check." }, 400);
      if (!env || !env.HS_VERIFY_KV) return json({ endpoint: ep, error: "storage_unavailable", note: "Register storage is not bound here, so the gate cannot say. This is NOT 'not verified'." }, 503);
      try { return json(await isVerified(env, ep)); }
      catch (e) {
        if (e && e.readFailure) return json({ endpoint: ep, state: null, verified: null, ...e.body }, 503);
        return json({ endpoint: ep, error: "lookup_failed", message: String(e && e.message || e) }, 500);
      }
    }

    // 監視の登録。誰でも自分のエンドポイントを載せられる。判定は変わらない。
    if (path === "/watch" && request.method === "GET") {
      // 2026-10-13 (#13). A failed read used to answer registered:false or count 0.
      const reg = await readRegistryChecked(env);
      if (reg === null) return json({ ...(url.searchParams.get("endpoint") ? { endpoint: url.searchParams.get("endpoint") } : {}), ...new ReadFailure("registry_read_failed", "The register").body }, 503);
      const ep = url.searchParams.get("endpoint");
      if (ep) {
        const r = reg[ep];
        if (!r) return json({ endpoint: ep, registered: false });
        return json({
          endpoint: ep, registered: true, tier: r.tier,
          cadence: r.tier === "paid" ? "daily" : "weekly",
          notified: !!r.webhook, added_at: r.added_at || null,
          ...(r.source ? { source: r.source } : {}),
          ...(r.marketplace_unlisted ? { marketplace_unlisted: r.marketplace_unlisted } : {})
        });
      }
      return json({
        count: Object.keys(reg).length,
        max: REGISTRY_MAX,
        usage: 'POST /watch with {"endpoint":"https://your-server/mcp","webhook":"https://your-endpoint-for-alerts"}',
        note: "Registering changes nothing about the verdict. It changes how often we re-measure, and whether you are told when a condition flips or the declared surface moves."
      });
    }

    if (path === "/watch" && request.method === "POST") {
      let body;
      try { body = await request.json(); }
      catch (_e) { return json({ error: "invalid_json" }, 400); }
      const ep = body && body.endpoint;
      if (typeof ep !== "string" || !/^https:\/\//i.test(ep)) {
        return json({ error: "endpoint_required", note: "endpoint must be an https URL" }, 400);
      }
      const hook = body ? body.webhook : undefined;
      if (hook !== undefined && hook !== null && (typeof hook !== "string" || !/^https:\/\//i.test(hook))) {
        return json({ error: "webhook_must_be_https" }, 400);
      }
      if (!env || !env.HS_VERIFY_KV) return json({ error: "storage_unavailable" }, 503);
      // 2026-10-13 (G1). Read and write this endpoint's row only; the whole register is read just to count a new row.
      const got = await readRegistryRowForWrite(env, ep);
      if (!got) return json(REGISTRY_READ_FAILED, 503);
      const prev = got.row || null;
      if (!prev) {
        const reg = await readRegistryForWrite(env);
        if (!reg) return json(REGISTRY_READ_FAILED, 503);
        if (Object.keys(reg).length >= REGISTRY_MAX) return json({ error: "registry_full", max: REGISTRY_MAX }, 429);
      }
      const admin = !!(env.SWEEP_TOKEN && await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN));
      const wk = await wellKnownConsent(ep);
      // 2026-10-08 (FIX_LIST 6). 既にある webhook を変える(別の URL にする、外す)のは所有者か運営だけ。
      // これまでは誰でも POST で他人の行の知らせ先を自分の URL に差し替えたり消したりできた。所有者の証明は
      // origin の well-known(mcp-conduct.json)の notify が、新しい webhook と同じ URL であること(外す時は notify が無いこと)。
      const prevHook = (prev && prev.webhook) || null;
      const newHook = hook === undefined ? prevHook : (hook || null);
      if (prevHook && newHook !== prevHook && !admin) {
        const declaredNotify = (wk && wk.file_present === true && wk.declared && wk.declared.notify && wk.declared.notify.url) || null;
        const ownerProves = wk && wk.file_present === true && declaredNotify === newHook;
        if (!ownerProves) {
          return json({ error: "webhook_change_needs_owner", endpoint: ep,
            note: "this row already has a webhook. Only the owner of the origin can change or remove it: publish " + CONSENT_WELL_KNOWN_PATH +
              " with \"notify\" set to the new webhook URL (or without notify, to remove it), then POST again. The verdict and cadence are unchanged." }, 403);
        }
      }
      const tier = admin && body.tier === "paid" ? "paid" : ((prev && prev.tier === "paid") ? "paid" : "free");
      // 0.4.21. 有料の行は毎日測る約束。毎日測れる数 (paidCapacity) を超える有料の行は受けない (409)。既に有料の行の更新は通す。
      if (tier === "paid" && !(prev && prev.tier === "paid")) {
        const fullReg = await readRegistryForWrite(env);
        if (!fullReg) return json(REGISTRY_READ_FAILED, 503);
        const wl = await watchlist(env, fullReg, true);
        if (!wl) return json(REGISTRY_READ_FAILED, 503);
        const others = wl.filter((w) => w.endpoint !== ep);
        const paidRows = others.filter((w) => w.tier === "paid").length;
        const cap = paidCapacity(env, others.filter((w) => w.tier === "self").length, others.filter((w) => w.tier === "free").length);
        if (paidRows + 1 > cap.capacity) {
          return json({ error: "paid_capacity_full", endpoint: ep, paid_rows: paidRows, ...cap,
            note: "A paid row is measured every day. This gate can measure " + cap.capacity + " paid rows a day next to its own and the free rows, and " + paidRows + " are registered, so another paid row would not be measured daily. Nothing was written." }, 409);
        }
      }
      // 0.3.1. 誰が乗せたかを刻む。依頼者の申告は所有の証明にならんので、operator か anonymous の二値。
      // 乗せた時点の origin の well-known の状態も刻む(consent / decline / present / absent)。
      // 2026-09-04 に同意を断った翌日、その扉が匿名の依頼で列に入った。設計の芯(誰でも乗せられる)は残し、
      // 所有者には listing: decline という機械的な出口を与える。
      const ownerFile = wk.file_present === false ? "absent" : (wk.file_present === null ? "unread" : (wk.declined ? "decline" : (wk.consent ? "consent" : "present")));
      const nrow = {
        tier: tier,
        webhook: newHook,
        added_at: (prev && prev.added_at) || new Date().toISOString(),
        requested_by: (prev && prev.requested_by) || (admin ? "operator" : "anonymous"),
        owner_file_at_request: (prev && prev.owner_file_at_request) || ownerFile
      };
      if (prev && prev.owner_declined_at) nrow.owner_declined_at = prev.owner_declined_at;
      if (wk.declined) nrow.owner_declined_at = nrow.owner_declined_at || new Date().toISOString();
      const ok = await writeRegistryRow(env, ep, nrow);
      return json({
        ok: ok,
        endpoint: ep,
        tier: tier,
        cadence: tier === "paid" ? "daily" : "weekly",
        notified: !!nrow.webhook,
        requested_by: nrow.requested_by,
        owner_file_at_request: nrow.owner_file_at_request,
        owner_declined: !!nrow.owner_declined_at,
        history: "/history?endpoint=" + encodeURIComponent(ep),
        note: wk.declined
          ? "The owner of this origin declines measurement (" + CONSENT_WELL_KNOWN_PATH + " sets listing to decline). The row stays on the register and says declined; no verdict will be produced while the file says so."
          : "The verdict is identical for every tier and free to read for anyone. Paying changes the cadence and the alert, never the result. The owner of the origin can decline measurement at any time by publishing listing: decline in " + CONSENT_WELL_KNOWN_PATH + "."
      });
    }

    // 0.4.10 TSUGI. 隔離 (quarantine_endpoint): カタログ 5 本のうち唯一の自動承認プリミティブ。運営のみ、提案の hash 必須、理由必須。
    // 隔離中の行は掃引で測らん、判定を配らん、lookup と /register は quarantined と言う。解除 (lift) も同じ口で、記録に残る。
    // 止める方向は常に安全側 (設計書 4.3)。隔離は停止であって所見やない。自前の行 (source の DEFAULT_WATCHLIST) は隔離できん。
    if (path === "/register/quarantine" && request.method === "POST") {
      if (!env || !env.SWEEP_TOKEN) return json({ error: "sweep_token_not_configured" }, 503);
      if (!(await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN))) return json({ error: "forbidden" }, 403);
      let body;
      try { body = await request.json(); } catch (_e) { return json({ error: "invalid_json" }, 400); }
      const ep = body && body.endpoint;
      const psha = body && body.proposal_sha256;
      const asha = body && body.authorization_sha256;
      const reason = body && body.reason;
      const until = body && body.until;
      const lift = !!(body && body.lift === true);
      if (typeof ep !== "string" || !/^https:\/\/[^\s]+$/.test(ep)) return json({ error: "endpoint_required" }, 400);
      if (typeof psha !== "string" || !/^[0-9a-f]{64}$/.test(psha)) return json({ error: "proposal_sha256_required", note: "a quarantine cites the nenrin-repair-proposal-v1 record that asked for it; without one it is an unexplained stop" }, 400);
      if (asha !== undefined && !(typeof asha === "string" && /^[0-9a-f]{64}$/.test(asha))) return json({ error: "bad_authorization_sha256" }, 400);
      if (typeof reason !== "string" || reason.trim().length < 8) return json({ error: "reason_required" }, 400);
      if (until !== undefined && !(typeof until === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(until))) return json({ error: "bad_until", note: "until is ISO-8601 UTC ending in Z, or absent" }, 400);
      const got = await readRegistryRowForWrite(env, ep);   // 2026-10-13 (G1): this row only
      if (!got) return json(REGISTRY_READ_FAILED, 503);
      const row = got.row;
      if (!row) return json({ error: "not_on_register", note: "quarantine applies to rows on the register; an unknown endpoint has nothing to stop" }, 404);
      const at = new Date().toISOString();
      if (lift) {
        if (!row.quarantined) return json({ error: "not_quarantined" }, 409);
        row.quarantine_lifted = { at, proposal_sha256: psha, ...(asha ? { authorization_sha256: asha } : {}), reason: reason.trim(), was: row.quarantined };
        delete row.quarantined;
      } else {
        row.quarantined = { since: at, proposal_sha256: psha, ...(asha ? { authorization_sha256: asha } : {}), reason: reason.trim(), ...(until ? { until } : {}) };
        delete row.quarantine_lifted;
      }
      const ok = await writeRegistryRow(env, ep, row);
      if (!ok) return json({ error: "registry_write_failed" }, 500);
      return json({ ok: true, endpoint: ep, quarantined: row.quarantined || null, quarantine_lifted: row.quarantine_lifted || null, at, gate_commit: gateCommit(),
        effect: lift ? "the row is measured again from the next sweep; the lift is recorded on the row" : "not measured and no verdict served while quarantined; lookup answers quarantined; the sweep records the skip",
        establishes: [lift ? "the operator lifted the quarantine at " + at + " citing proposal " + psha : "the operator quarantined this endpoint at " + at + " citing proposal " + psha],
        does_not_establish: ["that the endpoint misbehaved: a quarantine is a stop, not a finding", "why: that is the cited proposal's diagnosis"] });
    }

    // 0.3.1. 行を外す。運営のみ、理由必須、墓標は公開(/watchlist と /register の removed)。
    // 2026-09-05 に TWZRD へ「言うてくれたら同日に外す」と書いた。約束は KV を手で触る形やなく、経路と記録で守る。
    // 履歴(/history)は消さん。記録は消さん、行だけ外れる。自前の行(source の DEFAULT_WATCHLIST)は外せん。
    if (path === "/watch" && request.method === "DELETE") {
      if (!env || !env.SWEEP_TOKEN) return json({ error: "sweep_token_not_configured" }, 503);
      if (!(await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN))) return json({ error: "forbidden" }, 403);
      let body;
      try { body = await request.json(); } catch (_e) { return json({ error: "invalid_json" }, 400); }
      const ep = body && body.endpoint;
      const reason = body && body.reason;
      if (typeof ep !== "string" || !ep) return json({ error: "endpoint_required" }, 400);
      if (typeof reason !== "string" || reason.trim().length < 8) return json({ error: "reason_required", note: "a removal without a stated reason is a silent edit; state it, it is published" }, 400);
      const got = await readRegistryRowForWrite(env, ep);   // 2026-10-13 (G1): this row only
      if (!got) return json(REGISTRY_READ_FAILED, 503);
      // 2026-10-13 (G3). The stone is its own key (watch:removed:<sha256(endpoint)>); the old blob is not read or
      // written here. Only this endpoint's earlier stone is read, so a failed read cannot lose any other stone; a
      // failed read is still a stop, because the earlier stone would be overwritten unseen.
      const prevStone = await readRemovedStoneForWrite(env, ep);
      if (!prevStone) return json({ error: "removed_list_read_failed", note: "The public record of this endpoint's earlier removal could not be read, so nothing was removed. Try again." }, 503);
      const row = got.row;
      if (!row) return json({ error: "not_a_removable_row", note: "either not on the register, or a self row fixed in the gate's source" }, 404);
      // 2026-11-23. A stone is told apart from the earlier stones of its endpoint by endpoint and removed_at (stoneId). A
      // second removal in the same millisecond as the previous one got the same removed_at, and the list dropped it as a
      // duplicate (test 7 of mould_removed_perkey failed once on 2026-11-22). removed_at is now kept later than every
      // earlier stone of the endpoint, by one millisecond when the clock has not moved.
      const stone = { endpoint: ep, removed_at: laterThanEarlierStones(new Date(), prevStone.stone), reason: reason.trim(), requested_by: row.requested_by || "unrecorded", added_at: row.added_at || null, owner_file_at_request: row.owner_file_at_request || null, history_kept: true };
      // The stone first: a row removed without its public stone would be the silent edit the reason requirement exists to prevent.
      const stoneOk = await writeRemovedStone(env, stone, prevStone.stone);
      if (!stoneOk) return json({ error: "removed_stone_write_failed", note: "The public removal record could not be written, so the row was not removed. Try again." }, 503);
      const ok = await writeRegistryRow(env, ep, null);   // a per-key null hides the row, also when it lives in the old blob
      return json({ ok: ok, removed: stone, note: "The row is gone from the schedule. Its history stays readable at /history, and this removal is listed publicly under removed on /watchlist and /register." });
    }

    // 掃引の手動実行。cron を待たずに測れるようにする。運営のみ。
    // 0.3.5. beacon の試し引き。KV に書かん、窓の規則も固定せん、cache もせん。配備直後に explorer が Worker に答えるかを、
    // 夜の掃引を待たずに見るための運営者の口。sweep と同じ token。
    if (path === "/nenrin/probe" && request.method === "GET") {
      if (!env || !env.SWEEP_TOKEN) return json({ error: "sweep_token_not_configured" }, 503);
      if (!(await ctEqual(request.headers.get("x-sweep-token") || "", env.SWEEP_TOKEN))) return json({ error: "forbidden" }, 403);
      const nowMs = Date.now();
      let st = null;
      try { st = env.HS_VERIFY_KV ? await env.HS_VERIFY_KV.get("nenrin:window:" + nenrin.windowId(nowMs), "json") : null; } catch (_e) { st = null; }
      const saltAt = st && st.salt_created_at ? st.salt_created_at : new Date(nowMs).toISOString();
      const scratch = { get: async () => null, put: async () => {} };
      const bc = await nenrin.beacon(scratch, nenrin.windowId(nowMs), saltAt, fetch);
      return json({
        probe: true, wrote_nothing: true, window_id: nenrin.windowId(nowMs), salt_created_at: saltAt, salt_source: st ? "kv" : "none yet (now used as the bound)",
        would_derive: !!bc.block_hash, reason_code: bc.reason_code || null, reason: bc.reason || null,
        height: bc.height, block_hash: bc.block_hash, block_time: bc.block_time || null, reference: bc.reference || null, sources: bc.sources || []
      });
    }
    if (path === "/sweep" && request.method === "POST") {
      // 0.4.21. 鍵は 2 本。SWEEP_TOKEN (運営の鍵、何でもできる) と SWEEP_ONLY_TOKEN (掃引を頼むだけの鍵)。
      // SWEEP_ONLY_TOKEN が通るのはこの口だけで、force も付けられない (全行を測り直すのは運営の判断)。どちらの鍵で来たかを記録に書く (値は書かない)。
      // 両方を毎回同じ手順で比べる (どちらが合ったかで時間が変わらないように。無い鍵は毎回作る乱数と比べる)。
      const hasOp = !!(env && env.SWEEP_TOKEN), hasSweepOnly = !!(env && env.SWEEP_ONLY_TOKEN);
      if (!hasOp && !hasSweepOnly) {
        return json({ error: "sweep_token_not_configured" }, 503);
      }
      const given = request.headers.get("x-sweep-token") || "";
      const isOp = await ctEqual(given, hasOp ? env.SWEEP_TOKEN : crypto.randomUUID());
      const isSweepOnly = await ctEqual(given, hasSweepOnly ? env.SWEEP_ONLY_TOKEN : crypto.randomUUID());
      if (!(hasOp && isOp) && !(hasSweepOnly && isSweepOnly)) {
        return json({ error: "forbidden" }, 403);
      }
      const keyClass = (hasOp && isOp) ? "operator" : "sweep_only";
      let force = false;
      try { const b = await request.json(); force = !!(b && b.force); } catch (_e) {}
      if (force && keyClass !== "operator") {
        return json({ error: "force_needs_operator_key", note: "The sweep-only key can ask for the normal sweep (rows due today and not yet measured today). force re-measures every row and needs the operator key." }, 403);
      }
      // 2026-10-13 (G4, G5). busy is 409, a lease failure 503; both ran nothing and wrote nothing.
      const sw = await runDailySweep(env, { force: force, holder: keyClass === "operator" ? "operator POST /sweep" : "sweep-only key POST /sweep", trigger: "post", key_class: keyClass });
      if (sw && sw.ran === false && sw.error === SWEEP_IN_PROGRESS) return json(sw, 409);
      if (sw && sw.ran === false && sw.error === SWEEP_LEASE_UNAVAILABLE) return json(sw, 503);
      return json(sw);
    }
    if (path === "/watchlist") {
      let wl;
      try { wl = await watchlistChecked(env); } catch (e) { return readFailureJson(e); }
      const removedList = await readRemoved(env);
      return json({
        watched: wl.map((w) => ({
          endpoint: w.endpoint,
          tier: w.tier,
          cadence: w.tier === "free" ? "weekly" : "daily",
          notified: !!w.webhook,
          requested_by: w.requested_by || "unrecorded (row added before 0.3.1)",
          owner_declined: !!w.owner_declined_at
        })),
        removed: removedList,
        ...(removedList === null ? { removed_read_failed: true, removed_note: REMOVED_READ_FAILED_NOTE } : {}),
        cadence: "daily for self and paid, weekly for free",
        verdict_is_identical_for_every_tier: true,
        note: "These endpoints are re-measured on a schedule so a verdict on this site does not silently go stale. No tool on any watched server is ever called by the sweep.",
        history: "/history?endpoint=...",
        changes: "/changes"
      });
    }

    if (path === "/badge/seal" && request.method === "GET") {
      const ep = url.searchParams.get("endpoint") || "";
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e, { endpoint: ep }); }
      const row = (Array.isArray(reg.rows) ? reg.rows : []).find((r) => r.endpoint === ep);
      const lb = (row && row.operator_label) || {};
      const status = (row && row.latest && row.latest.status) ? String(row.latest.status) : "not listed";
      const when = (row && row.latest && row.latest.at) ? String(row.latest.at).slice(0, 10) : new Date().toISOString().slice(0, 10);
      const svg = sealSvg({
        name: lb.en || lb.ja || ep || "not listed",
        sub: (lb.en && lb.ja) ? lb.ja : "",
        endpoint: ep,
        status: status,
        when: when,
        // 2026-08-19 patch57. 入口ではなく、この1本の行に直接届く住所にする。
        // 印刷物を見た人に「サイトのどこかから探せ」と言わないため。
        verifyUrl: (function () {
          try { const u = new URL(ep); return "gate.horizonshield.dev/e/" + u.hostname + u.pathname; }
          catch (_e) { return "shield.the-horizons-innovation.com/verify-directory/"; }
        })()
      });
      const dl = url.searchParams.get("download") === "1";
      const host = (() => { try { return new URL(ep).hostname.replace(/[^a-z0-9.-]/gi, ""); } catch (_e) { return "badge"; } })();
      const headers = {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300, must-revalidate",
        "Access-Control-Allow-Origin": "*"
      };
      if (dl) headers["Content-Disposition"] = 'attachment; filename="mcp-conduct-' + host + '-' + when + '.svg"';
      return new Response(svg, { headers });
    }

    if (path === "/badge" && request.method === "GET") {
      const ep = url.searchParams.get("endpoint") || "";
      let status = "not listed", color = "#9f9f9f";
      if (ep) {
        let reg;
        try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e, { endpoint: ep }); }
        const row = (Array.isArray(reg.rows) ? reg.rows : []).find((r) => r.endpoint === ep);
        if (row && row.latest && row.latest.status) {
          status = String(row.latest.status);
          color = status === CONFIG.tier_pass ? "#2f9e44" : "#c9820a";
        }
      }
      return new Response(badgeSvg("MCP conduct", status, color), {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=300, must-revalidate",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // 2026-09-07. The verification envelope as a paste-ready snippet for an operator's own site.
    if (path === "/embed" && request.method === "GET") {
      const ep = url.searchParams.get("endpoint") || "";
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e, { endpoint: ep }); }
      const row = (Array.isArray(reg.rows) ? reg.rows : []).find((r) => r.endpoint === ep);
      if (!row) {
        return json({ error: "not on the register", endpoint: ep, note: "No envelope is minted for an endpoint nobody has measured. Ask for a measurement and this URL starts working.", register: "https://gate.horizonshield.dev/register" }, 404);
      }
      const origin = "https://gate.horizonshield.dev";
      const envObj = conductEnvelope(origin, row);
      const headers = { "Cache-Control": "public, max-age=300, must-revalidate", "Access-Control-Allow-Origin": "*" };
      if ((url.searchParams.get("format") || "") === "json") {
        return new Response(JSON.stringify(envObj, null, 2), { headers: { ...headers, "Content-Type": "application/ld+json; charset=utf-8" } });
      }
      const live = origin + "/e/" + ep.replace(/^https?:\/\//, "");
      const snippet = "<!-- HORIZON SHIELD verification envelope for " + ep + ", as of " + (envObj.dateModified || "no measurement yet") +
        ". A copy is a snapshot; the live statement is " + live + " -->\n" +
        '<script type="application/ld+json">\n' + JSON.stringify(envObj, null, 2) + '\n</script>\n' +
        envelopeVisibleHtml(envObj) + "\n";
      return new Response(snippet, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
    }

    if (path.startsWith("/e/") && request.method === "GET") {
      const rest = path.slice(3).replace(/\/+$/, "");
      const ep = "https://" + rest;
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e, { endpoint: ep }); }
      const row = (Array.isArray(reg.rows) ? reg.rows : []).find((r) => r.endpoint === ep);
      if (!row) {
        return json({
          error: "not on the register",
          endpoint: ep,
          note: "No page is minted for an endpoint nobody has measured. Ask for a measurement and this URL starts working.",
          how_to_join: "https://shield.the-horizons-innovation.com/verify-directory/#listed",
          register: "https://gate.horizonshield.dev/register"
        }, 404);
      }
      return new Response(endpointPage("https://gate.horizonshield.dev", row), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300, must-revalidate",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    if (path === "/openapi.json") return json(openapiDoc(url.origin));

    if (path === "/sitemap.xml") {
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e); }
      const rows = Array.isArray(reg.rows) ? reg.rows : [];
      return new Response(sitemapXml(url.origin, rows), {
        headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600", ...CORS_HEADERS }
      });
    }

    if (path === "/feed.xml") {
      const ch = await readChanges(env);
      if (ch && ch.read_failed) return json(ch, 503);
      const list = Array.isArray(ch.changes) ? ch.changes : [];
      return new Response(atomFeed(url.origin, list), {
        headers: { "Content-Type": "application/atom+xml; charset=utf-8", "Cache-Control": "public, max-age=300", ...CORS_HEADERS }
      });
    }

    if (path === "/.well-known/security.txt" || path === "/security.txt") {
      return new Response(securityTxt(url.origin), {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400", ...CORS_HEADERS }
      });
    }

    // OpenAI プラグイン申請のドメイン確認。トークンは env で渡す。
    // 未設定のときに空文字を200で返すと、確認が通ったように見えて通らない。だから404。
    if (path === "/.well-known/openai-apps-challenge") {
      const token = (env && env.OPENAI_APPS_CHALLENGE) || "";
      if (!token) {
        return json({
          error: "not configured",
          note: "This host has no OpenAI apps challenge token set. Nothing is being claimed here."
        }, 404);
      }
      return new Response(token, {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS_HEADERS }
      });
    }

    if (path === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\nSitemap: " + url.origin + "/sitemap.xml\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" }
      });
    }

    // 2026-10-13 (concurrency audit G2, G3, G4, G5). The three markers let ops/prod_fix_check.sh see which fixes are live.
    if (path === "/health") return json({ ok: true, gate_version: CONFIG.version, gate_commit: gateCommit(), measured_from: measuredFrom(), mould_index: "per-key-20261013", removed_stones: "per-key-20261013", sweep: "single-flight-20261013" });
    if (path === "/usage") return json(await usageReport(env, url.searchParams.get("days")));
    if (path === "/spec") { bumpUsage(env, ctx, "spec_hits", null); return json(spec()); }
    if (path === "/ext/conduct/v1" || path === "/ext/conduct/v1/") return await conductExtResponse(request, url.origin);
    if (path === "/ext/legal-entity/v1" || path === "/ext/legal-entity/v1/") return await legalEntityExtResponse(request);
    if (path === "/.well-known/agent-card.json") return json(withCardSignature(ownAgentCard(url.origin), url.origin));
    if (path === "/.well-known/agent-card-signatures.json") {
      const f = cardSignatureForms(url.origin);
      return f ? json(f) : json({ error: "not_found", reason: "the card served on this origin carries no signatures" }, 404);
    }
    if (path === "/.well-known/jwks.json") return json(jwksDocument());
    if (path === "/.well-known/key-history.json") return json(await keyHistoryDocument(env, CARD_SIGNATURE));
    if (path === "/.well-known/did.json") return json(didDocument(env));
    if (path === "/.well-known/selection.json") return json(SELECTION_CONDUCT);
    if (path === "/.well-known/glama.json") return json({ "$schema": "https://glama.ai/mcp/schemas/connector.json", maintainers: [{ email: "ogasurfproject@gmail.com" }] });
    // A machine that has only the hostname can find the register without being told where
    // to look. Same bytes as /register, plus the statement of what the rows are and are not,
    // shaped so that a crawler which reads nothing else still quotes it correctly.
    if (path === "/.well-known/mcp-register.json" && request.method === "GET") {
      let reg;
      try { reg = await publicRegister(env); } catch (e) { return readFailureJson(e); }
      return json({
        "@context": "https://schema.org",
        "@type": "Dataset",
        "@id": "https://github.com/ogasurfproject-jpg/mcp-conduct-register#dataset",
        name: "MCP Conduct Register: measured conduct of Model Context Protocol servers",
        description: "A machine generated record of how MCP servers behaved when measured. Not a curated list, not a ranking, not an endorsement. Rows are produced by a scheduled measurement, not by selection.",
        url: "https://shield.the-horizons-innovation.com/verify-directory/",
        license: "https://opensource.org/licenses/MIT",
        isAccessibleForFree: true,
        creator: {
          "@type": "Organization",
          name: "The HORIZONs Co., Ltd.",
          url: "https://shield.the-horizons-innovation.com/",
          founder: { "@type": "Person", name: "Toshikatsu Oga", identifier: "https://orcid.org/0009-0000-9180-903X" }
        },
        distribution: [
          { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: "https://gate.horizonshield.dev/register" },
          { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: "https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/register.json" },
          { "@type": "application/atom+xml", encodingFormat: "application/atom+xml", contentUrl: "https://raw.githubusercontent.com/ogasurfproject-jpg/mcp-conduct-register/main/feed.xml" }
        ],
        rows_are_selected_by: "nobody, the schedule decides what is measured and the code copies the result; since 0.3.1 every row records who asked for it (operator or anonymous), an origin can decline measurement with listing: decline in " + CONSENT_WELL_KNOWN_PATH + " (the row then says declined instead of carrying a verdict), and the operator can remove a row only through DELETE /watch, which requires a stated reason and leaves a public tombstone under removed_rows; history is never deleted",
        what_this_does_not_claim: "That a listed server returns correct numbers, that the business behind it is competent, or that it is safe to use.",
        disputes: {
          how: "Measure any listed endpoint yourself and submit the observation to the public ledger under your own name and vantage.",
          intake: "https://ledger.horizonshield.dev/witness",
          operator_veto: "none, the code has no route to refuse a schema valid submission"
        },
        count: reg.count,
        gate_commit: reg.gate_commit,
        rows: reg.rows
      });
    }
    if (path === "/self") return json(await selfCheck(url.origin));

    if (path === "/check" && request.method === "POST") {
      let body;
      try { body = await request.json(); }
      catch (_e) { return json({ error: "invalid_json" }, 400); }
      const endpoint = body && body.endpoint;
      if (!endpoint || typeof endpoint !== "string") {
        return json({ error: "endpoint_required", hint: 'POST {"endpoint":"https://your-server/mcp"}' }, 400);
      }
      let parsed;
      try { parsed = new URL(endpoint); }
      catch (_e) { return json({ error: "invalid_url" }, 400); }
      if (parsed.protocol !== "https:") {
        return json({ error: "https_required" }, 400);
      }
      const _hostErr = endpointHostProblem(parsed);
      if (_hostErr) return json({ error: "endpoint_host_rejected", reason: _hostErr }, 400);
      const own = isOwnZone(endpoint);
      bumpUsage(env, ctx, own ? "own_checks" : "external_checks", own ? null : parsed.hostname);
      bumpRequests(env, ctx, "check", "-", requesterClass(request), own ? "own" : "external");
      noteRequesterNetwork(env, ctx, request, "check");
      // 0.4.25. 任意の mcp_server_card_url。https、資格情報なし、endpoint と同じ origin の時だけ受ける。合わなければ 400 (黙って捨てん)。
      let checkOpts;
      if (body && body.mcp_server_card_url !== undefined && body.mcp_server_card_url !== null) {
        const iu = itemUrlProblem(body.mcp_server_card_url, endpoint);
        if (iu.problem) return json({ error: "mcp_server_card_url_rejected", reason: iu.problem }, 400);
        checkOpts = { mcp_server_card_url: iu.href };
      }
      try {
        return json(await checkWithConsent(endpoint, body && body.allow_tool_call === true, checkOpts));
      } catch (e) {
        return json({ error: "check_failed", message: String(e && e.message || e) }, 500);
      }
    }

    if (path === "/check" && request.method === "GET") {
      return json({
        ok: true,
        usage: 'POST /check {"endpoint":"https://your-server/mcp"}',
        note: "No tool on the checked server is called unless its owner has published " + CONSENT_WELL_KNOWN_PATH + " with allow_tool_call true, so otherwise determinism comes back as not measured.",
        spec: "/spec"
      });
    }

    return json({ error: "not_found", path, endpoints: ["/mcp", "/a2a", "/.well-known/agent-card.json", "/.well-known/agent-card-signatures.json", "/.well-known/jwks.json", "/.well-known/key-history.json", "/check", "/is-verified", "/record/<record_sha256>", "/register/lookup", "/spec", "/ext/conduct/v1", "/ext/legal-entity/v1", "/self", "/history", "/changes", "/watchlist", "/watch", "/sweep", "/sweep/last", "/sweep/day", "/nenrin/window", "/health"] }, 404);
  }
};


// 0.4.1 test hooks (no behaviour). Tests recompute the served bytes and compare to the path.
export const _numberSafety = { scanNumbers, numberSafety, IJSON_MAX_SAFE };
export const _surface = { surfaceHashes, surfaceChange, SURFACE_EXTRAS_COVERS };
export const _sweepStage2 = { SWEEP_CRONS, SWEEP_RUNS_PER_DAY, MAX_PER_SWEEP, SUBREQUEST_BUDGET_DEFAULT, SUBREQUEST_PER_ENDPOINT, SUBREQUEST_WINDOW_OVERHEAD, SWEEP_WALL_BUDGET_MS, PAID_SPARE_RUNS, FREE_DAY_PEAK_FACTOR, OWN_SWEEP_HEADER, paidCapacity, sweepSeatsPerRun, ownSweepMark, isOwnSweepRequest, summarizeSweepDay, SWEEP_DAY_PREFIX };
export const _recordBytes = { canonicalOf, storeRecordBytes, readRecordBytes, recordBytesUrl, RECORD_KEY_PREFIX, RECORD_BYTES_SINCE };
// 0.4.25 test hook (no behaviour). test/item_capture.test.mjs calls the capture step directly for the size, time and redirect limits.
// 0.4.26. 他人の JSON の読みと、欄を落とさずに写す所 (test/one_reading.test.mjs が使う)。
export const _oneReading = { checkReplicaRecord, wellKnownConsent, a2aPart10, a2aMessage10, pruneStruct, verifyCardSignatures, preflightAgent };
export const _itemCapture = { captureItem, captureFromBytes, itemUrlProblem, ITEM_CAPTURE_MAX_BYTES, ITEM_CAPTURE_TIMEOUT_MS, ITEM_TYPE_A2A, ITEM_TYPE_MCP };
