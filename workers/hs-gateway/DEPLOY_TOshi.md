# hs-gateway デプロイ手順(TOshiの手で実行)

番人(Claude)は設計と検証だけ。以下のコマンドは全部TOshiが自分の手で叩く。
急がない。本番の既存workerは1ミリも触らない。hs-gateway は新規・独立。

前提の確認(毎回):
- アカウント取り違えの罠。実行前に必ず `npx wrangler whoami` で
  c15ff64a(oga.surf.project@gmail.com)側にいることを確認する。
  YAKUMO PWA の 9ca0f61a と混同しない。

---

## 0. ファイル一式(このフォルダ)

```
hs-gateway/
  wrangler.jsonc          設定(binding/KV/secret宣言)
  src/index.js            本体(業種判定→課金ゲート→取り次ぎ→レシート)
  src/registry.js         業種レジストリ(業種を足す=ここに1エントリ)
  src/router.js           業種横断ルーティング(決定的)
  src/adapter.js          binding/http統一呼び出し + 台帳レシート
  src/tickets.js          チケット残高・減算・前払式残高モニタリング
  test/harness.mjs        ローカル検証(27件。node test/harness.mjs で緑を確認済み)
```

## 1. TICKETS_KV を作る

```
npx wrangler kv namespace create TICKETS_KV
```

出力の id を wrangler.jsonc の "REPLACE_WITH_TICKETS_KV_ID" に貼り替える。

## 2. secret を入れる(実行系。番人は触らない)

台帳に刻むためのトークン(未投入なら台帳追記はスキップされ、レシートは生成だけされる):
```
printf %s 'ここに hs-ledger の LEDGER_ADMIN_TOKEN と同じ値' | npx wrangler secret put LEDGER_ADMIN_TOKEN
```
運営が前払式残高を見るためのキー(任意の強い文字列):
```
printf %s 'ここに任意の管理キー' | npx wrangler secret put ADMIN_KEY
```
注: secret put はパイプでOK(kv put はパイプ不可、という既知の罠とは別)。

## 3. デプロイ

```
npx wrangler deploy
```

## 4. 動作確認(スモークテスト)

サービス記述子(業種一覧と前払式モニタの水準が返る):
```
curl -s 'https://hs-gateway.oga-surf-project.workers.dev/health'
```

MCP initialize:
```
curl -s -X POST 'https://hs-gateway.oga-surf-project.workers.dev/mcp' \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'
```

業種判定して建設(hs-webmcp)へ取り次ぐ。store付きで課金ゲートも通す(チャージ前は残高不足で弾かれるのが正常):
```
curl -s -X POST 'https://hs-gateway.oga-surf-project.workers.dev/mcp?store=hs-partner-002' \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"gateway_ask","arguments":{"ask":"外壁塗装80万は高いですか","work":"外壁塗装","amount":800000}}}'
```
? を含むURLはシングルクォートで囲む(zshの no matches found を避ける)。

前払式残高の運営確認(要 ADMIN_KEY):
```
curl -s -H 'X-Admin-Key: 入れたADMIN_KEY' 'https://hs-gateway.oga-surf-project.workers.dev/admin/prepaid'
```

## 5. チケットを手で1枚チャージして課金経路を通す(任意・確認用)

実決済はまだ繋いでいない。確認用に手でKVに残高を置ける:
```
npx wrangler kv key put --namespace-id <TICKETS_KVのid> --remote 'bal:hs-partner-002' '3'
```
その後 4 の gateway_ask を叩くと、1枚消費されてレシートに balance_before/after が入る。
台帳トークンを入れていれば receipt.anchored が true になり entry 番号が返る。

## 6. 門の前の答えに署名する鍵(2027-01-11 まで merge も deploy もしない。本番の gateway はそれまで今のまま)

/report が門(SEKI)の手前で自分で返す答えに、受領証(X-HS-Pregate-Receipt)が付く。store が無い、店トークン違い、
本文が長すぎる、JSON でない、無いサービス、守られた店の名前が正確でない、中身が合わない、チケット不足、門が繋がって
いない・答えない・その店を持っていない、の答え。鍵を入れると署名(X-HS-Pregate-Signature)と鍵の番号
(X-HS-Pregate-Kid)も付く。答えの本文と status は1バイトも変わらない。鍵が無くても答えは出る(受領証だけで署名なし)。
門自身の断りと、通って走った呼び出しには付かない。中身は src/pregate.js、試験は test/pregate.test.mjs。

鍵を作って、画面にもファイルにも出さずに secret へ入れる(TOshi の手で。Node 18 以上):
```
node -e 'const {privateKey}=require("crypto").generateKeyPairSync("ed25519");const j=privateKey.export({format:"jwk"});process.stdout.write(JSON.stringify({kty:j.kty,crv:j.crv,d:j.d,x:j.x}))' | npx wrangler secret put PREGATE_ED25519_JWK
```

deploy の後、公開鍵の文書を見る(kid が null でなければ署名が始まっている):
```
curl -s 'https://hs-gateway.oga-surf-project.workers.dev/.well-known/hs-gateway-pregate-key.json'
```

答えを一つ取って、gateway のコードを使わない確かめ方で確かめる(tools/verify_pregate.mjs は node:crypto だけで計算し直す)。
この呼び出しは store が無いので 400 store_required で返り、何も使わない:
```
curl -sS -D a.headers -o a.body -X POST 'https://hs-gateway.oga-surf-project.workers.dev/report?service=report' -H 'Content-Type: application/json' -d '{}'
curl -sS -o key.json 'https://hs-gateway.oga-surf-project.workers.dev/.well-known/hs-gateway-pregate-key.json'
node tools/verify_pregate.mjs a.headers a.body key.json
```
最後の行が PASS なら良い。

### 6.1 gateway が持つ写し(src/pregate_log.js)

同じ deploy で、gateway は門の前の答えの写しを持ち始める。持つのは受領証そのものではなく、その leaf hash
(sha256(0x00 || 受領証の bytes))だけ。store が無い・店トークン違いの答えは数だけ数える(token の無い人に写しを
埋めさせないため)。1 日 5,000 件を超えた分も数だけ。

- wrangler.jsonc に Durable Object の PREGATE_LOG(class PregateLogDO、migration v2)と cron(毎日 02:50 UTC =
  11:50 JST。台帳に他の仕事が積む時間を避けた)を足してある。`npx wrangler deploy` がそのまま作る。
- 毎日 02:50 UTC に、終わった日を閉じる: その日の leaf の数と Merkle の根(RFC 6962)を記録にし、上の鍵で署名して、
  NENRIN の台帳に 1 日 1 件積む(work は gateway-pregate-day)。0 件の日も積む(「その日は無かった」も記録)。
  台帳に積めなかった日は、次の日の cron がもう一度積む。積むには gateway の LEDGER_ADMIN_TOKEN(2 節)が要る。
- 見る口: GET /pregate/day/<YYYY-MM-DD>(閉じた日は記録と署名と台帳の entry、開いている日は今の数)、
  GET /pregate/day/<YYYY-MM-DD>/leaves(leaf hash の並び)、GET /pregate/proof/<leaf hash>(その日の根までの道)。
  受領証そのものは出さない(店の hash が入っていて、店は少ないので、誰がいつ断られたかが分かってしまう)。
- 受領証を持つ人は、次の日の 02:50 UTC の後に、その日に入っていることを確かめられる:
```
curl -sS -o proof.json 'https://hs-gateway.oga-surf-project.workers.dev/pregate/proof/<verify_pregate.mjs が出す leaf hash>'
node tools/verify_pregate.mjs a.headers a.body key.json proof.json
```

- 秘密鍵は secret の中にしか無い。失くしたら作り直す(kid が変わる)。それまでに出た答えを後から確かめるには前の
  鍵の文書が要るので、鍵を替える前に key.json を取っておく。
- 受領証が示すのは「この鍵の持ち主が、この答えを、この時刻に、この本文で返した」ことだけ。断ったことが正しかったかは
  示さない。gateway 側はまだ受領証の写しを持たない(次の段)。
- 順番: 2027-01-11 より後に merge、test、deploy、それからこの secret。それより前には入れない。

---

## 番人からの申し送り(重要・盛らない)

- これは設計ドラフトの実装。**業種は現状「建設(construction)」1本だけ live**。提携業種は
  registry.js のコメント雛形を、実データ(提携先URL・検証主体)が確定してから有効化する。
  器だけ先に量産しない(hs-webmcpと同じ「器だけ先に作らない」設計)。
- チケット従量は「器」であって事業判断ではない。実際に課金を始める前に、設計図第7章の
  資金決済チェックリストを専門家に通すこと。前払式残高モニタは技術で先回りする部分として
  入れてあるが、届出・供託の要否判断は弁護士/決済代行の領分。番人は法的助言をしない。
- hs-webmcp / hs-ledger / hs-billing / hs-mcp は本番稼働中(hs-mcpは審査中)。hs-gateway は
  それらを呼ぶだけで改変しない。特に hs-mcp には binding も依存もしていない(設計図第6章)。
- 1枚=100円(YEN_PER_TICKET)と1処理=1枚(既定)は仮値。確定額は事業判断。
