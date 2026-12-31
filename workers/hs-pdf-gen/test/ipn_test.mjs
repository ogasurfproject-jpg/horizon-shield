// 2026-10-08: /webhook/paypal の照合(受取人、通貨、金額 5500 JPY、txn_id の重複、custom の orderId を置き場に使わない)の試験。
// 実行: node workers/hs-pdf-gen/test/ipn_test.mjs  (PayPal・LINE・KV・R2 は偽物。ブラウザは無いので、照合を通った通知は PDF の手前の 500 で止まる = 通った印)
import w from '../src/worker.js';

let pass = 0, fail = 0;
const t = (name, ok, detail) => { ok ? pass++ : fail++; console.log((ok ? 'ok   ' : 'NG   ') + name + (ok || detail === undefined ? '' : '  <<< ' + detail)); };

let mem, r2calls, lineSent, verified;
const reset = () => { mem = new Map(); r2calls = []; lineSent = []; verified = 'VERIFIED'; };
const ORDERS = { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); }, delete: async (k) => { mem.delete(k); },
  list: async ({ prefix, cursor, limit = 1000 }) => { const all = [...mem.keys()].filter((k) => k.startsWith(prefix)).sort(), at = Number(cursor || 0), end = at + limit; return { keys: all.slice(at, end).map((name) => ({ name })), list_complete: end >= all.length, ...(end < all.length ? { cursor: String(end) } : {}) }; } };
const PDFS_BUCKET = { get: async (k) => { r2calls.push('GET ' + k); return null; }, put: async (k) => { r2calls.push('PUT ' + k); } };
globalThis.fetch = async (u, o) => {
  const url = String(u);
  if (url.includes('ipnpb.paypal.com')) return new Response(verified);
  if (url.includes('api.line.me')) { lineSent.push(JSON.parse(o.body).messages[0].text); return new Response('{}'); }
  return new Response('{}');
};
const MERCHANT = 'ABCDEFGHJKLMN';
const mkEnv = (over = {}) => ({ ORDERS, PDFS_BUCKET, PAYPAL_MERCHANT_ID: MERCHANT, LINE_USER_ID: 'U1', LINE_CHANNEL_TOKEN: 'x', ENVIRONMENT: 'production', ...over });
// 工事の種類と提示額が在る通知(自動で作る道)。無い通知の扱いは、下の「品の照合」で見る。
const JOB = encodeURIComponent(JSON.stringify({ koji_type: 'gaiheki_30tsubo', teiji_kingaku: 1500000, region: 'kanto' }));
const ipn = (over = {}) => new URLSearchParams({ custom: JOB, payment_status: 'Completed', receiver_id: MERCHANT, receiver_email: 'shop@example.com', mc_currency: 'JPY', mc_gross: '5500', txn_id: 'TXN0001', payer_email: 'payer@example.com', first_name: 'Taro', ...over }).toString();
const post = async (body, env = mkEnv()) => {
  const r = await w.fetch(new Request('https://hs-pdf-gen.example/webhook/paypal', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }), env, { waitUntil() {} });
  let j = null; const text = await r.text(); try { j = JSON.parse(text); } catch (_e) {}
  return { status: r.status, j, text };
};
const orderKeys = () => [...mem.keys()].filter((k) => k.startsWith('order:'));
const origError = console.error, origLog = console.log;
console.error = () => {};
const quiet = async (fn) => { console.log = () => {}; try { return await fn(); } finally { console.log = origLog; } };

// ---- PayPal が VERIFIED と言わない通知 ----
reset(); verified = 'INVALID';
{
  const r = await quiet(() => post(ipn()));
  t('VERIFIED でない通知は 400、何も書かない', r.status === 400 && mem.size === 0 && r2calls.length === 0, r.status);
}
// ---- 受取人 ----
reset();
{
  let r = await post(ipn({ receiver_id: 'SOMEONEELSE99', receiver_email: 'attacker@example.com', business: 'attacker@example.com' }));
  t('他人宛ての支払いの通知は skipped、注文も PDF も作らない', r.status === 200 && r.j.skipped === 'receiver mismatch' && orderKeys().length === 0 && r2calls.length === 0, r.text);
  t('合わなかった通知は ipn-skip に理由だけ残す', mem.has('ipn-skip:TXN0001') && JSON.parse(mem.get('ipn-skip:TXN0001')).reason === 'receiver mismatch');
  t('受取人が違うだけの通知では LINE を鳴らさない', lineSent.length === 0, lineSent);
  reset();
  r = await post(ipn(), mkEnv({ PAYPAL_MERCHANT_ID: undefined }));
  t('PAYPAL_MERCHANT_ID もメールも未設定なら誰も通さない', r.j.skipped === 'receiver mismatch' && orderKeys().length === 0, r.text);
  reset();
  r = await post(ipn({ receiver_id: '', receiver_email: 'Shop@Example.com' }), mkEnv({ PAYPAL_MERCHANT_ID: undefined, PAYPAL_RECEIVER_EMAIL: 'shop@example.com' }));
  t('メールで照らす設定でも通る(大文字小文字は問わない)', r.status === 500 && orderKeys().join() === 'order:paypal-TXN0001', r.status + ' ' + r.text.slice(0, 80));
}
// ---- 通貨と金額 ----
for (const [name, over, why] of [
  ['通貨が JPY でない', { mc_currency: 'USD' }, 'currency mismatch'],
  ['金額が 55000', { mc_gross: '55000' }, 'amount mismatch 55000 vs 5500'],
  ['金額が 1', { mc_gross: '1' }, 'amount mismatch 1 vs 5500'],
  ['金額が数でない', { mc_gross: 'abc' }, 'amount mismatch NaN vs 5500'],
]) {
  reset();
  const r = await post(ipn(over));
  t(name + ' → skipped、注文も PDF も作らない', r.status === 200 && r.j.skipped === why && orderKeys().length === 0 && r2calls.length === 0, r.text);
  t(name + ' → TOshi に LINE で知らせる', lineSent.length === 1 && lineSent[0].includes('TXN0001'), lineSent);
}
reset();
{
  const r = await post(ipn({ mc_gross: '5500.00' }));
  t('5500.00 は 5500 として通る', r.status === 500 && orderKeys().join() === 'order:paypal-TXN0001', r.text.slice(0, 80));
}
// ---- txn_id ----
reset();
{
  let r = await post(ipn({ txn_id: '' }));
  t('txn_id が無い通知は skipped', r.j.skipped === 'no txn id' && orderKeys().length === 0, r.text);
  reset();
  mem.set('txn:TXN0001', 'paypal-TXN0001');
  r = await post(ipn());
  t('処理済みの txn_id は duplicate、何も作らない', r.status === 200 && r.j.duplicate === true && orderKeys().length === 0 && r2calls.length === 0 && lineSent.length === 0, r.text);
  reset();
  r = await post(ipn());
  t('PDF が作れなかった通知は 500(PayPal が再送する)、重複の印はまだ書かない', r.status === 500 && !mem.has('txn:TXN0001'), r.status);
  r = await post(ipn());
  t('再送された通知はもう一度処理される', r.status === 500 && r2calls.filter((c) => c === 'GET souba-db.json').length === 2, r2calls);
  reset();
  r = await post(ipn({ txn_id: '../../pdfs/x TXN-9' }));
  t('txn_id は英数字だけにして使う', orderKeys().join() === 'order:paypal-pdfsxTXN9', orderKeys());
}
// ---- custom の orderId を置き場に使わない ----
reset();
{
  mem.set('order:pp-VICTIM', JSON.stringify({ orderId: 'pp-VICTIM', status: 'paid', pdfUrl: '' }));
  const custom = encodeURIComponent(JSON.stringify({ orderId: 'pp-VICTIM', koji_type: 'gaiheki_30tsubo', teiji_kingaku: 900000, region: '<img src=x>', customer_name: { a: 1 }, amount: 1, service_type: 'x'.repeat(500) }));
  const r = await post(ipn({ custom }));
  const rec = JSON.parse(mem.get('order:paypal-TXN0001') || 'null');
  t('custom に他の注文の名前を書いても、注文は txn_id の名前で作る', r.status === 500 && rec && rec.orderId === 'paypal-TXN0001' && rec.txnId === 'TXN0001', r.text.slice(0, 80));
  t('他の注文の記録には触らない', mem.get('order:pp-VICTIM') === JSON.stringify({ orderId: 'pp-VICTIM', status: 'paid', pdfUrl: '' }));
  t('R2 にも他の注文の名前で触らない', !r2calls.some((c) => c.includes('VICTIM')) && !r2calls.some((c) => c.startsWith('PUT ')), r2calls);
  t('金額は PayPal の mc_gross、custom の amount は使わない', rec.amount === '5500', rec.amount);
  t('custom の欄は文字列だけ、長さを絞る', rec.customerName === 'Taro' && rec.serviceType.length === 40 && rec.region.length <= 20, JSON.stringify(rec).slice(0, 200));
  for (const bad of ['5', '[1,2]', 'null', '"x"', '%7Bbroken']) {
    reset();
    const r2 = await post(ipn({ custom: bad }));
    if (!(r2.status === 200 && r2.j.needs === 'details' && orderKeys().join() === 'order:paypal-TXN0001')) t('custom が object でなくても落ちない (' + bad + ')', false, r2.status + ' ' + r2.text.slice(0, 80));
  }
  t('custom が object でなくても落ちない', true);
}
// ---- 2026-12-31 品の照合: 何の工事かが通知に無ければ、診断書を自動で作らない ----
for (const [name, custom] of [['custom が無い(PayPal の支払いのページ)', ''], ['工事の種類だけ', JSON.stringify({ koji_type: 'gaiheki_30tsubo' })], ['提示額だけ', JSON.stringify({ teiji_kingaku: 900000 })], ['提示額が 0', JSON.stringify({ koji_type: 'x', teiji_kingaku: 0 })], ['工事の種類が空白', JSON.stringify({ koji_type: '  ', teiji_kingaku: 5 })]]) {
  reset();
  const r = await post(ipn({ custom }));
  const rec = JSON.parse(mem.get('order:paypal-TXN0001') || 'null');
  t(name + ': PDF を作らず、注文だけ残し、TOshi に 1 回知らせる', r.status === 200 && r.j.needs === 'details' && r2calls.length === 0 && rec && rec.status === 'paid_needs_details' && rec.kojiType === undefined && lineSent.length === 1 && !lineSent[0].includes('payer@example.com') && !lineSent[0].includes('Taro') && lineSent[0].includes('TXN0001') && rec.customerEmail === 'payer@example.com', r.text + JSON.stringify(lineSent));
  const r2 = await post(ipn({ custom }));
  t(name + ': 同じ通知の 2 回目は知らせない', r2.j.duplicate === true && lineSent.length === 1, r2.text);
}
reset();
{
  // LINE が落ちている時の道。down に入れた先は 500 を返す。
  const inner = globalThis.fetch, hit = []; let down = ['api.line.me', 'resend.com', 'ntfy'];
  globalThis.fetch = async (u, o) => { u = String(u); if (/resend|ntfy/.test(u)) hit.push({ u, o }); return down.some((d) => u.includes(d)) ? new Response('{}', { status: 500 }) : inner(u, o); };
  const env = mkEnv({ RESEND_API_KEY: 'x', NTFY_TOPIC_URL: 'https://ntfy.example.invalid/topic' });
  const r = await quiet(() => post(ipn({ custom: '' }), env));
  t('LINE もメールも ntfy も届かない時は 500(PayPal が再送する)、済みの印を書かない、注文は残る', r.status === 500 && !mem.has('txn:TXN0001') && mem.has('order:paypal-TXN0001'), r.text);
  down = ['api.line.me']; hit.length = 0; const r1 = await quiet(() => post(ipn({ custom: '' }), env));
  const mail = hit.find((h) => h.u.includes('resend')), push = hit.find((h) => h.u.includes('ntfy'));
  t('LINE だけが落ちている時は、メールと ntfy で知らせて済む', r1.status === 200 && mem.has('txn:TXN0001') && mail && JSON.parse(mail.o.body).html.includes('TXN0001') && !!push, r1.text);
  t('メールにも ntfy にも、払った人の名とメールを書かない。ntfy(誰でも読める題)には取引の番号も書かない', !/payer@example|Taro/.test(mail.o.body + push.o.body) && !/TXN0001/.test(push.o.body + push.o.headers.Title) && /^[\x20-\x7e]+$/.test(push.o.headers.Title), push && push.o.body);
  reset(); down = []; const r2 = await post(ipn({ custom: '' }));
  t('LINE が届けば、1 回知らせて済む', r2.status === 200 && lineSent.length === 1 && mem.has('txn:TXN0001'), r2.text);
  globalThis.fetch = inner;
}
// ---- あとで見直す(30 分ごとの cron) ----
const real = Date.now, later = async (h) => { const jobs = []; Date.now = () => real() + h * 36e5; try { await w.scheduled({}, mkEnv(), { waitUntil: (p) => jobs.push(p) }); await Promise.all(jobs); } finally { Date.now = real; } };
const seen = () => lineSent.filter((x) => !x.includes('番犬'));
reset();
{
  const r = await post(ipn({ custom: 'hs-kira-gyaku' }));
  t('逆見積もりの頁の支払い: その頁が PDF を渡すので、ここでは作らず、知らせも注文も増やさない。入金の跡だけ残す', r.status === 200 && /reverse estimate/.test(r.j.skipped) && orderKeys().length === 0 && lineSent.length === 0 && r2calls.length === 0 && mem.has('txn:TXN0001') && mem.has('look:kira:TXN0001') && !/payer@example|Taro/.test(mem.get('look:kira:TXN0001')), r.text);
  await later(0.5); t('30 分後: まだ何も言わない', seen().length === 0, seen());
  await later(1.5); await later(2); await later(30);
  t('1 時間たっても合言葉を渡した印が無い: 1 回だけ知らせる', seen().length === 1 && seen()[0].includes('TXN0001') && !/payer@example|Taro/.test(seen()[0]), seen());
  reset(); await post(ipn({ custom: 'hs-kira-gyaku' })); mem.set('kira_done:TXN0001', '1'); await later(1.5); await later(30);
  t('合言葉を渡した印が在れば、何も言わない', seen().length === 0, seen());
  reset(); mem.set('kira_done:TXN0001', '1'); const rn = await post(ipn({ custom: '' })); await later(2);
  t('custom が届かなくても、合言葉を渡した印が在れば、逆見積もりの頁の支払いと分かる(手で二重に渡さない)', /reverse estimate/.test(rn.j.skipped) && seen().length === 0 && orderKeys().length === 0, rn.text);
  reset(); await post(ipn({ custom: '' })); await later(23); const n23 = seen().length; await later(25); await later(49);
  t('手で診断する入金: 24 時間たったら、もう 1 回だけ知らせる', n23 === 1 && seen().length === 2 && /24 時間/.test(seen()[1]), seen());
  const looks = (p) => [...mem.keys()].filter((k) => k.startsWith(p)).length;
  reset(); await post(ipn({ custom: 'hs-kira-gyaku' })); await later(1.5); await post(ipn({ custom: 'hs-kira-gyaku' }));
  t('見終わった物は look: から消え、同じ入金の知らせがもう一度来ても戻らない', looks('look:') === 0 && looks('looked:') === 1, [...mem.keys()]);
  reset(); for (let i = 0; i < 2300; i++) mem.set('look:hand:TXNH' + String(i).padStart(5, '0'), JSON.stringify({ kind: 'hand', txn: 'TXNH' + i, at: real(), due: real() + 9e9 })); mem.set('look:kira:TXNK1', JSON.stringify({ kind: 'kira', txn: 'TXNK1', at: real(), due: real() - 1 })); await later(0);
  t('見る物が 2,300 件たまっていても、その後ろの期限の来た 1 件を見落とさない', seen().length === 1 && seen()[0].includes('TXNK1'), seen());
  reset(); mem.set('look:kira:TXNK2', JSON.stringify({ kind: 'kira', txn: 'TXNK2', at: 0, due: 1 })); const net = globalThis.fetch; globalThis.fetch = async () => new Response('down', { status: 503 }); await later(0); const kept = looks('look:'); globalThis.fetch = net; await later(0.5);
  t('知らせが 1 つも届かなければ、look: に残して次の回にもう一度', kept === 1 && seen().length === 1 && looks('look:') === 0, { kept, s: seen() });
  reset(); for (const x of ['A', 'B']) mem.set('look:kira:TXN' + x, JSON.stringify({ kind: 'kira', txn: 'TXN' + x, at: 0, due: 1 })); const del = ORDERS.delete; ORDERS.delete = async () => { throw new Error('KV delete failed (simulated)'); }; await later(0); await later(0.5); ORDERS.delete = del; await later(1);
  t('消せない時も、残りを見る。同じ物を 2 回は知らせない', seen().length === 2 && looks('look:') === 0, seen());
  reset(); const r2 = await post(ipn({ custom: 'hs-kira-gyaku', mc_gross: '1' }));
  t('逆見積もりの頁の名を書いても、額の照合が先', r2.j.skipped === 'amount mismatch 1 vs 5500', r2.text);
}
// ---- Completed でない通知は従来どおり ----
reset();
{
  const r = await post(ipn({ payment_status: 'Pending' }));
  t('Completed でない通知は従来どおり skipped', r.status === 200 && r.j.skipped === 'Pending' && mem.size === 0, r.text);
}

console.error = origError;
console.log('\n' + (fail ? 'FAIL ' + fail + ' of ' + (pass + fail) : 'PASS ' + pass + '/' + (pass + fail)) + ' (ipn: 受取人、通貨、金額 5500 JPY、品、txn_id の重複、置き場は txn_id から)');
process.exit(fail ? 1 : 0);
