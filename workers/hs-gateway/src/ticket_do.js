// ticket_do.js
// チケット台帳の Durable Object。金勘定は強整合でしか正しく扱えない。
// KV(結果整合)だと「読む→引く→書く」の間に別リクエストが割り込み、二重使用が起きる。
// DO は単一スレッドで直列化されるので、減算がアトミックになる。二重使用が原理的に起きない。
// hs-webmcp が StatsDO で使っているのと同じ手法。生態系と揃える。
//
// この1個の DO(idFromName("v1"))が全店の残高台帳を持つ。SQLite で:
//   bal(store TEXT PK, tickets INTEGER)                     店ごとの残高
//   seen(kind TEXT, ref TEXT, store TEXT, delta INTEGER,    冪等ログ(grant/spend/refundを一意keyで記録)
//        at TEXT, PK(kind, ref))
// 総額(前払式モニタリング用)は SUM(tickets) を都度算出。台帳が単一の真実源。
//
// 4つの穴を塞ぐ:
//   (1) レース: DO直列化でアトミック。
//   (2) 二重課金: spend は reqId で冪等。同じ reqId の2回目は「前回の結果」を返すだけで引かない。
//   (3) チャージ入口: grant は evtId で冪等。実決済Webからは署名検証後にのみ呼ぶ(器)。
//   (4) ロールバック: refund で減算を戻す。reqId 単位で、二重返金も冪等に防ぐ。
// 2026-12-31:
//   grant は支払いそのものの番号(pay_kind と pay_id。seen の kind と ref の欄に分けて持つ)でも止める。同じ支払いの知らせが別の evtId で来ても二度付かない。
//   spend の同じ reqId の 2 回目は、店と値段が前と同じ時だけ前の結果を返す。違えば req_id_mismatch で断る。
//   refund は、引いた店と返す店が同じ時だけ戻す。違えば store_mismatch で断る。
//   back(返金、異議、取り消し): 支払いの代金が戻った分だけ、付けた枚数を引く。勝って代金がまた来た時、返金が失敗した時は、引いた枚数を付け直す。
//   1 つの呼びの書き込みは、全部か、無しか(transactionSync)。
//   台帳は書き足すだけ。1 つの支払いの出来事は、kind と "<支払いの番号>/<通し番号>" の行に順に並ぶ(番号の字に "/" は入らない)。
const PAY_KINDS = ["paypal_capture", "stripe_session"];
// 代金が動く番号。Stripe の返金の知らせは session でなく payment_intent を名指すので、付ける時に payment_intent も覚える。
const MONEY_KINDS = ["paypal_capture", "stripe_intent"];
const idOk = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(x);

export class TicketLedgerDO {
  constructor(state, env) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS bal (store TEXT PRIMARY KEY, tickets INTEGER NOT NULL DEFAULT 0)"
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS seen (kind TEXT NOT NULL, ref TEXT NOT NULL, store TEXT NOT NULL, delta INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, ref))"
    );
  }

  _bal(store) {
    const r = this.sql.exec("SELECT tickets FROM bal WHERE store = ?", store).toArray();
    return r.length ? Number(r[0].tickets) : 0;
  }

  _setBal(store, n) {
    this.sql.exec(
      "INSERT INTO bal (store, tickets) VALUES (?, ?) ON CONFLICT (store) DO UPDATE SET tickets = ?",
      store, n, n
    );
  }

  _seen(kind, ref) {
    if (!ref) return null;
    const r = this.sql.exec("SELECT store, delta, at FROM seen WHERE kind = ? AND ref = ?", kind, ref).toArray();
    return r.length ? r[0] : null;
  }

  _remember(kind, ref, store, delta) {
    if (!ref) return;
    this.sql.exec(
      "INSERT OR IGNORE INTO seen (kind, ref, store, delta, at) VALUES (?, ?, ?, ?, ?)",
      kind, ref, store, delta, new Date().toISOString()
    );
  }

  // 1 つの支払いの行を 1 番から順に読む。n は次の番号、sum は delta の合計。
  _chain(kind, id) {
    let n = 1, sum = 0;
    for (let r; (r = this._seen(kind, id + "/" + n)); n++) sum += Number(r.delta);
    return { n, sum };
  }
  _append(kind, id, store, delta) { this._remember(kind, id + "/" + this._chain(kind, id).n, store, delta); }

  _sum(kind, id) { return this._chain(kind, id).sum; }
  // 人が見る数(/admin/prepaid): short = 代金は戻ったが、もう使われていて引けなかった枚数。unmatched = この台帳に無い支払いの返金。reversed = カード会社の取り消し。
  _tally(name, delta) { this._append("tally", name, "", delta); }

  // その支払いで、いま買った人の手元に戻っている額。知らせの順と回数によらない(どの行も、同じ番号では 1 回しか足さない)。
  //   back      PayPal の返金と、Stripe の争い(負けた分)
  //   refund    Stripe の返金を 1 つずつ数えた和。total は同じ返金を合計で数えた物、failed は失敗して戻らなかった返金。
  //             2 つの数え方のどちらかの知らせしか来なくても足りるように、大きい方を採る(どちらも本当の額を超えない)
  //   flow      PayPal の取り消し(正)と、争いがこちらの勝ちで終わった事(負)。下の _reversed が、起きた時刻で組にする
  _yenBack(kind, id, yen) {
    const c = (k) => this._sum(k + "_" + kind, id);
    const refunds = Math.max(c("refund"), c("total") - c("failed"), 0);
    return Math.min(yen, Math.max(0, c("back")) + refunds + this._reversed(kind, id, yen));
  }

  // 取り消されたまま戻っていない額。勝ちが打ち消すのは、その争いが開いてから終わるまでの間に起きた取り消しだけ(前からの取り消しも、後から来た取り消しも残る)。
  // 見るのは知らせが届いた順でなく、起きた時刻。行の store の欄に「起きた時刻/争いが開いた時刻」(ms、桁をそろえる)を書く。取り消しの 2 つ目は、番号が支払いそのものの時だけ "self"。
  // 1 つの取り消しが 2 つの番号(取り消しの番号と、支払いの番号)で来た時は、10 分以内なら 1 つと数える。
  // 争いが重なる時は、終わった順に、開いた時刻に一番近い取り消しから当てる。人が閉じた時(2 つ目が "all")は、その時までに届いていた取り消しを全部閉じる。
  _reversed(kind, id, yen) {
    const revs = [], wins = [];
    for (let i = 1, r; (r = this._seen("flow_" + kind, id + "/" + i)); i++) {
      const at = Number(r.store.slice(0, 16)), rest = r.store.slice(17), delta = Number(r.delta);
      if (rest === "all") for (const x of revs) x.left = 0;
      else if (delta > 0) revs.push({ at, self: rest === "self", left: delta }); else wins.push({ at, from: Number(rest), left: -delta });
    }
    const list = revs.filter((r) => !(r.self && revs.some((o) => !o.self && Math.abs(o.at - r.at) <= 600000)));
    for (const w of wins.sort((a, b) => a.at - b.at || a.from - b.from || a.left - b.left)) {
      list.sort((a, b) => Math.abs(a.at - w.from) - Math.abs(b.at - w.from) || b.at - a.at || b.left - a.left);
      for (const r of list) if (r.at <= w.at && r.at >= w.from - 3600000) { const x = Math.min(w.left, r.left); w.left -= x; r.left -= x; }
    }
    return Math.min(yen, list.reduce((sum, r) => sum + r.left, 0));
  }

  // 戻った代金に見合う枚数まで引く(代金がまた来た時は付け直す)。残りより多くは引かない。もう使われていて引けなかった枚数は short の行に残し、
  // 後から買った枚数からは引かない(引くのは、いま新しく戻った分だけ)。
  _settleBack(kind, id) {
    const paid = this._seen("yen_" + kind, id), given = this._seen("money_" + kind, id);
    if (!paid || !given) return { known: false };
    const store = given.store, tickets = Number(given.delta), yen = Number(paid.delta), back = this._yenBack(kind, id, yen);
    const target = back >= yen ? tickets : Math.ceil(tickets * back / yen);
    const was = this._sum("short_" + kind, id), due = target - this._sum("took_" + kind, id) - was, before = this._bal(store);
    // due > 0: 新しく引く分。due < 0: 代金がまた来た分。先に short を減らし、残りを店に戻す。
    const move = due > 0 ? Math.min(before, due) : due + Math.min(was, -due), left = due - move;
    if (move !== 0) { this._setBal(store, before - move); this._append("took_" + kind, id, store, move); }
    if (left !== 0) { this._append("short_" + kind, id, store, left); this._tally("short", left); }
    // どの支払いの short か(店の欄に支払いを、delta に、その店で何番目に付けた束かを書く)
    if (left > 0) this._append("owed", store, kind + "/" + id, Number((this._seen("bundle_no", kind + "/" + id) || { delta: 0 }).delta));
    // まだ戻っていない取り消しの在る支払いの数(人が見る)
    const open = this._reversed(kind, id, yen) > 0 ? 1 : 0, shown = this._sum("open_" + kind, id);
    if (open !== shown) { this._append("open_" + kind, id, store, open - shown); this._tally("reversed", open - shown); }
    return { known: true, taken: move, short: was + left, balance: before - move };
  }

  // 使いかけの枚数が店に戻る時(refund)。その枚数を使った後に代金が戻って short になっていれば、店には戻さず short を減らす。
  // short ができた後に使った枚数は、後の代金の物なので触らない(from = 使った時の、次の owed の番号)。
  // 使った後に付いた束の short にも使わない(bundles = 使った時に、その店に付いていた束の数)。答えは、店に戻してよい枚数。
  _keepForShort(store, n, from, bundles) {
    let left = n;
    for (let i = from, r; left > 0 && (r = this._seen("owed", store + "/" + i)); i++) {
      if (!(Number(r.delta) >= 1 && Number(r.delta) <= bundles)) continue;
      const cut = r.store.indexOf("/"), kind = r.store.slice(0, cut), id = r.store.slice(cut + 1), s = Math.min(left, this._sum("short_" + kind, id));
      if (s <= 0) continue;
      this._append("short_" + kind, id, store, -s); this._append("took_" + kind, id, store, s); this._tally("short", -s);
      left -= s;
    }
    return left;
  }

  // 代金の番号と額を覚える。返金の知らせが先に来ていた時は、ここで引く。
  _bindMoney(kind, id, store, add, yen) {
    if (!id || this._seen("money_" + kind, id)) return;
    this._remember("yen_" + kind, id, store, yen); this._remember("money_" + kind, id, store, add);
    const no = this._chain("bundle", store).n;   // その店で何番目に付けた束か
    this._append("bundle", store, kind + "/" + id, 1); this._remember("bundle_no", kind + "/" + id, store, no);
    if (this._seen("unmatched", kind + "/" + id)) this._tally("unmatched_" + kind, -1);
    this._settleBack(kind, id);
  }

  _totalYen(yenPerTicket) {
    const r = this.sql.exec("SELECT COALESCE(SUM(tickets),0) AS s FROM bal").toArray();
    const tickets = r.length ? Number(r[0].s) : 0;
    return tickets * yenPerTicket;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    let body = {};
    if (request.method === "POST") { try { body = await request.json(); } catch (e) { body = {}; } }
    const store = String(body.store || url.searchParams.get("store") || "").slice(0, 40);
    const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json" } });
    // 1 つの呼びの書き込みは、全部か、無しか(途中で落ちたら 500 で、何も残らない。送り直しが初めからやり直せる)。
    try {
      const run = () => this._route(path, url, body, store, J);
      return typeof this.storage.transactionSync === "function" ? this.storage.transactionSync(run) : run();
    } catch (e) {
      return J({ ok: false, reason: "do_error", detail: String(e && e.message || e) }, 500);
    }
  }

  // 待つ所(await)の無い、書き込みのまとまり。
  _route(path, url, body, store, J) {
      // 残高照会(強整合)
      if (path === "/balance") {
        return J({ ok: true, store, balance: this._bal(store) });
      }

      // チャージ(冪等 by evtId)。実決済からは署名検証後にのみ呼ぶ器。
      if (path === "/grant") {
        const add = Math.floor(Number(body.tickets));
        const evtId = String(body.evt_id || "");
        const payKind = body.pay_kind == null ? "" : String(body.pay_kind);
        const payId = body.pay_id == null ? "" : String(body.pay_id);
        if (!store || !evtId || !Number.isFinite(add) || add <= 0) return J({ ok: false, reason: "bad_input" }, 400);   // 番号の無い grant は二度付けを止められないので断る
        if ((payKind || payId) && (!PAY_KINDS.includes(payKind) || !payId)) return J({ ok: false, reason: "bad_input" }, 400);
        const moneyKind = body.money_kind == null ? "" : String(body.money_kind), moneyId = body.money_id == null ? "" : String(body.money_id), yen = Number(body.yen);
        if ((moneyKind || moneyId) && (!MONEY_KINDS.includes(moneyKind) || !idOk(moneyId) || !Number.isSafeInteger(yen) || yen <= 0)) return J({ ok: false, reason: "bad_input" }, 400);
        const prev = this._seen("grant", evtId), prevPay = payId ? this._seen(payKind, payId) : null, same = (r) => !!r && r.store === store && Number(r.delta) === add;
        // 前に付けた支払いの送り直し: 枚数は足さない。代金の番号がまだ無ければ(番号を覚える前の版が付けた分)、ここで覚える。
        if (moneyId && (same(prevPay) || (!prevPay && same(prev)))) this._bindMoney(moneyKind, moneyId, store, add, yen);
        if (prev) return J({ ok: true, dedup: true, balance: this._bal(store) }); // 二重加算しない
        if (prevPay) return J({ ok: true, dedup: true, by: "payment", same: same(prevPay), balance: this._bal(store) }); // 同じ支払いは 1 回だけ
        const before = this._bal(store);
        const after = before + add;
        this._setBal(store, after);
        this._remember("grant", evtId, store, add);
        if (payId) this._remember(payKind, payId, store, add);
        this._bindMoney(moneyKind, moneyId, store, add, yen);
        return J({ ok: true, balance_before: before, balance_after: this._bal(store), granted: add });
      }

      // 減算(冪等 by reqId)。残高不足はアトミックに拒否。
      if (path === "/spend") {
        const need = Math.max(1, Math.floor(Number(body.price) || 1));
        const reqId = String(body.req_id || "");
        if (!store) return J({ ok: false, reason: "no_store" }, 400);
        const prev = this._seen("spend", reqId);
        if (prev) {
          // 同じ reqId の2回目: 店と値段が前と同じ時だけ、前回引いた事実を返す。二重には引かない。
          if (prev.store !== store || -Number(prev.delta) !== need) return J({ ok: false, reason: "req_id_mismatch" }, 409);
          return J({ ok: true, dedup: true, spent: -Number(prev.delta), balance: this._bal(store) });
        }
        const before = this._bal(store);
        if (before < need) return J({ ok: false, reason: "insufficient_balance", need, balance: before }, 200);
        const after = before - need;
        this._setBal(store, after);
        this._remember("spend", reqId, store, -need);
        const owed = this._chain("owed", store).n;
        if (owed > 1) this._remember("spend_owed", reqId, store, owed);   // もう short が在る店だけ
        const bundles = this._chain("bundle", store).n - 1;
        if (bundles > 0) this._remember("spend_bundles", reqId, store, bundles);   // 代金で買った束の在る店だけ
        return J({ ok: true, spent: need, balance_before: before, balance_after: after });
      }

      // 返金/ロールバック(冪等 by reqId)。減算した reqId を指定して戻す。
      // 台帳追記が失敗したとき等に「金だけ引かれた」状態を解消する。
      if (path === "/refund") {
        const reqId = String(body.req_id || "");
        if (!store || !reqId) return J({ ok: false, reason: "bad_input" }, 400);
        const sp = this._seen("spend", reqId);
        if (!sp) return J({ ok: false, reason: "no_such_spend" }, 200); // 引いてないものは戻せない
        if (sp.store !== store) return J({ ok: false, reason: "store_mismatch" }, 409); // 引いた店にだけ戻す
        const already = this._seen("refund", reqId);
        if (already) return J({ ok: true, dedup: true, balance: this._bal(store) }); // 二重返金しない
        const giveBack = -Number(sp.delta); // spend の delta は負。戻す量は正。
        const before = this._bal(store);
        const after = before + this._keepForShort(store, giveBack, Number((this._seen("spend_owed", reqId) || { delta: 1 }).delta), Number((this._seen("spend_bundles", reqId) || { delta: 0 }).delta));   // 代金がもう戻った分は、店に戻さない
        this._setBal(store, after);
        this._remember("refund", reqId, store, giveBack);
        return J({ ok: true, refunded: after - before, balance_before: before, balance_after: after });
      }

      // 代金が戻った、またはまた来た(冪等)。呼ぶのは、PayPal か Stripe の署名を確かめた入口だけ。yen は円。
      //   what "back"      1 つの返金か争い(back_id)。dir "out" で戻り、"in" でその分がまた来た("in" が先に来ても、答えは同じ)
      //   what "refund"    Stripe の返金 1 つ(back_id)。dir "out" で出て、"in" は失敗か取り消しで、買った人へ行かなかった
      //   what "total"     Stripe の charge.refunded が言う、その支払いの返金の合計
      //   what "reversal"  PayPal の取り消し(back_id)。what "won" は、争い(back_id)がこちらの勝ちで終わり、yen がまた来た。at は起きた時刻(ms)。取り消しに無ければ、届いた時刻。
      //                    won は、争いが開いた時刻 from と終わった時刻 at の両方が要る(どの取り消しの勝ちかを、時刻で決める)
      if (path === "/back") {
        const kind = String(body.money_kind || ""), id = String(body.money_id || ""), backId = String(body.back_id || ""), yen = Number(body.yen), dir = body.dir, what = String(body.what || "");
        const dirs = { back: ["out", "in"], refund: ["out", "in"], total: ["out"], reversal: ["out"], won: ["in"] }[Object.prototype.hasOwnProperty.call({ back: 1, refund: 1, total: 1, reversal: 1, won: 1 }, what) ? what : "none"] || [];
        if (!MONEY_KINDS.includes(kind) || !idOk(id) || !Number.isSafeInteger(yen) || yen <= 0 || !dirs.includes(dir) || (what !== "total" && !idOk(backId))) return J({ ok: false, reason: "bad_input" }, 400);
        let fresh = false;
        const add = (chain, delta) => { this._append(chain + "_" + kind, id, "", delta); fresh = true; };
        const timed = (v) => Number.isSafeInteger(v) && v > 0 && v < 1e16;
        if (what === "won" && !(timed(body.at) && timed(body.from) && body.from <= body.at)) return J({ ok: false, reason: "bad_input" }, 400);
        // 取り消しが支払いそのものの番号で来た時は、2 回目の取り消しも同じ番号になる。その時だけ、起きた時刻でも見分ける。
        const self = what === "reversal" && backId === id, tail = self && timed(body.at) ? "@" + body.at : "";
        const once = (d) => { const k = "event_" + what + "_" + d + "_" + kind, ref = id + "/" + backId + tail; if (this._seen(k, ref)) return false; this._remember(k, ref, "", yen); return true; };
        if (what === "total") {
          // 合計で来る知らせ: 前に数えた合計を超えた分だけ足す。遅れて来た小さい合計は何もしない。
          const more = yen - this._sum("total_" + kind, id);
          if (more > 0) add("total", more);
        } else if (what === "reversal" || what === "won") {
          const ms = (v) => String(v).padStart(16, "0"), at = ms(timed(body.at) ? body.at : Date.now());
          if (once(dir)) { this._append("flow_" + kind, id, at + "/" + (what === "won" ? ms(body.from) : self ? "self" : ""), what === "won" ? -yen : yen); fresh = true; }
        }
        else {
          if (once("out")) add(what, yen);
          if (dir === "in" && once("in")) { const out = Number(this._seen("event_" + what + "_out_" + kind, id + "/" + backId).delta); add(what, -out); if (what === "refund") add("failed", out); }
        }
        // 新しい出来事が無ければ何もしない(同じ知らせがもう一度来ても、後から買った枚数を引かない)。
        if (!fresh) return J({ ok: true, dedup: true });
        const r = this._settleBack(kind, id);
        if (!r.known && !this._seen("unmatched", kind + "/" + id)) { this._remember("unmatched", kind + "/" + id, "", 1); this._tally("unmatched_" + kind, 1); }
        return J(Object.assign({ ok: true }, r));
      }

      // 人が PayPal の画面で「代金は戻っている」と確かめた支払いの、届いている取り消しを閉じる。枚数は台帳が決める(引いた分だけ戻す)。2 回目は何もしない。
      if (path === "/settle") {
        const kind = String(body.money_kind || ""), id = String(body.money_id || "");
        if (!MONEY_KINDS.includes(kind) || !idOk(id)) return J({ ok: false, reason: "bad_input" }, 400);
        const paid = this._seen("yen_" + kind, id);
        if (!paid) return J({ ok: false, reason: "unknown_payment" }, 404);
        if (this._reversed(kind, id, Number(paid.delta)) <= 0) return J({ ok: true, nothing_open: true });
        this._append("flow_" + kind, id, String(Date.now()).padStart(16, "0") + "/all", -1);
        const r = this._settleBack(kind, id);
        return J({ ok: true, tickets_back: -r.taken, balance: r.balance });
      }

      // 前払式残高モニタリング: 全店未使用残高の総額(円)を台帳から直接集計。
      if (path === "/prepaid") {
        const yenPerTicket = Math.max(1, Math.floor(Number(url.searchParams.get("yen")) || 100));
        const threshold = Math.max(1, Math.floor(Number(url.searchParams.get("threshold")) || 10000000));
        const totalYen = this._totalYen(yenPerTicket);
        const ratio = totalYen / threshold;
        let level = "ok";
        if (totalYen >= threshold) level = "over_threshold";
        else if (ratio >= 0.8) level = "approaching";
        // 代金が戻った支払いのうち、人が見る数(店の名も支払いの番号も出さない)。
        const back = { short_tickets: this._sum("tally", "short"), reversed_open: Math.max(0, this._sum("tally", "reversed")), unmatched: { paypal_capture: this._sum("tally", "unmatched_paypal_capture"), stripe_intent: this._sum("tally", "unmatched_stripe_intent") } };
        return J({ ok: true, total_unused_balance_yen: totalYen, threshold_yen: threshold, ratio: Number(ratio.toFixed(4)), level, money_back: back });
      }

      return J({ ok: false, reason: "not_found" }, 404);
  }
}
