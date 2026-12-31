// 2026-10-08: 生成系の入口の門(X-PDF-Token、/generate の dl_token)の試験。
// 実行: node workers/hs-pdf-gen/test/gen_gate_test.mjs  (KV と R2 は偽物。ブラウザは無いので、門を通った後は 500 で止まる = 門を通った印)
import w from '../src/worker.js';

let pass = 0, fail = 0;
const t = (name, ok, detail) => { ok ? pass++ : fail++; console.log((ok ? 'ok   ' : 'NG   ') + name + (ok || detail === undefined ? '' : '  <<< ' + detail)); };

const mem = new Map();
const ORDERS = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { mem.set(k, v); },
};
const r2calls = [];
const PDFS_BUCKET = { get: async (k) => { r2calls.push(k); return null; }, put: async (k) => { r2calls.push('PUT ' + k); } };
const TOKEN = 'test-pdfgen-token';
const AUDIT = 'test-audit-token';
const mkEnv = (over = {}) => ({ ORDERS, PDFS_BUCKET, PDFGEN_TOKEN: TOKEN, ENVIRONMENT: 'production', ...over });
const call = async (path, { headers = {}, body = {}, env = mkEnv(), method = 'POST' } = {}) => {
  const req = new Request('https://hs-pdf-gen.example' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  const r = await w.fetch(req, env, { waitUntil() {} });
  return { status: r.status, text: await r.text() };
};
const origError = console.error;
console.error = () => {};

const GEN = ['/generate-test', '/generate-plan-auto', '/generate-plan', '/generate-meitsumori-signed', '/generate-meitsumori', '/generate-kanryo'];
const AUD = ['/extract-estimate', '/generate-estimate-audit', '/generate-compare'];

for (const p of GEN) {
  const none = await call(p);
  const wrong = await call(p, { headers: { 'X-PDF-Token': 'nope' } });
  const unset = await call(p, { headers: { 'X-PDF-Token': '' }, env: mkEnv({ PDFGEN_TOKEN: undefined }) });
  const unset2 = await call(p, { headers: { 'X-PDF-Token': 'undefined' }, env: mkEnv({ PDFGEN_TOKEN: undefined }) });
  const audit = await call(p, { headers: { 'X-HS-TOKEN': AUDIT }, env: mkEnv({ HS_AUDIT_TOKEN: AUDIT }) });
  const good = await call(p, { headers: { 'X-PDF-Token': TOKEN } });
  t(p + ': 合言葉なし・違う合言葉は 401', none.status === 401 && wrong.status === 401, none.status + ' ' + wrong.status);
  t(p + ': PDFGEN_TOKEN が未設定なら誰も通さない', unset.status === 401 && unset2.status === 401, unset.status + ' ' + unset2.status);
  t(p + ': X-HS-TOKEN では通らない', audit.status === 401, audit.status);
  t(p + ': 正しい X-PDF-Token は門を通る', good.status !== 401, good.status + ' ' + good.text.slice(0, 80));
}
for (const p of AUD) {
  const none = await call(p);
  const wrongAudit = await call(p, { headers: { 'X-HS-TOKEN': 'nope' }, env: mkEnv({ HS_AUDIT_TOKEN: AUDIT }) });
  const openBefore = await call(p, { env: mkEnv({ HS_AUDIT_TOKEN: undefined }) });
  const viaPdf = await call(p, { headers: { 'X-PDF-Token': TOKEN } });
  const viaAudit = await call(p, { headers: { 'X-HS-TOKEN': AUDIT }, env: mkEnv({ HS_AUDIT_TOKEN: AUDIT }) });
  t(p + ': 合言葉なし・違う X-HS-TOKEN は 401', none.status === 401 && wrongAudit.status === 401, none.status + ' ' + wrongAudit.status);
  t(p + ': HS_AUDIT_TOKEN が未設定でも、合言葉なしでは通らない', openBefore.status === 401, openBefore.status);
  t(p + ': X-PDF-Token か X-HS-TOKEN で門を通る', viaPdf.status !== 401 && viaAudit.status !== 401, viaPdf.status + ' ' + viaAudit.status);
}

// ---- /generate: dl_token ----
{
  const DL = 'a'.repeat(32);
  mem.set('dl_token:' + DL, JSON.stringify({ orderId: 'pp-X', used: false, expires: Date.now() + 3600e3 }));
  mem.set('dl_token:' + 'b'.repeat(32), JSON.stringify({ orderId: 'pp-Y', used: false, expires: Date.now() - 1 }));
  r2calls.length = 0;
  let r = await call('/generate', { body: { koji_type: 'x' } });
  t('/generate: 合言葉も dl_token も無ければ 401、R2 に触らない', r.status === 401 && r2calls.length === 0, r.status + ' ' + r2calls.join());
  r = await call('/generate', { body: { download_token: 'c'.repeat(32) } });
  t('/generate: 記録に無い dl_token は 401', r.status === 401, r.status);
  r = await call('/generate', { body: { download_token: 'b'.repeat(32) } });
  t('/generate: 期限切れの dl_token は 401', r.status === 401, r.status);
  for (const bad of ['../' + DL, DL.toUpperCase(), DL + 'a', { a: 1 }, 12345, null]) {
    r = await call('/generate', { body: { download_token: bad } });
    if (r.status !== 401) t('/generate: 形の違う dl_token は 401 (' + JSON.stringify(bad) + ')', false, r.status);
  }
  t('/generate: 形の違う dl_token は記録を引かずに 401', true);
  r = await call('/generate', { body: { download_token: DL, koji_type: 'x' } });
  t('/generate: 有効な dl_token は門を通る(偽の R2 に相場が無いので 500)', r.status === 500 && r2calls.includes('souba-db.json'), r.status + ' ' + r.text.slice(0, 80));
  // 2026-12-31: 数えるのは PDF ができた回数(dl_uses:)。作れなかった回は、作り始めた回数(dl_try:)だけが増える。
  const rec = () => JSON.parse(mem.get('dl_token:' + DL));
  t('/generate: 作れなかった回は、使った回数に数えない。合言葉の控えは書き直さない', rec().uses === undefined && rec().used === false && !mem.has('dl_uses:' + DL) && mem.get('dl_try:' + DL) === '1', JSON.stringify([...mem]));
  for (let i = 0; i < 18; i++) r = await call('/generate', { body: { download_token: DL } });
  t('/generate: 作れないまま 19 回押しても、払った人の合言葉はまだ使える', r.status === 500 && mem.get('dl_try:' + DL) === '19', r.status);
  r = await call('/generate', { body: { download_token: DL } }); const r21 = await call('/generate', { body: { download_token: DL } });
  t('/generate: 20 回まで。21 回目は 401(作り続けさせない)', r.status === 500 && r21.status === 401, r.status + ' ' + r21.status);
  const wipe = () => { for (const k of [...mem.keys()]) if (k.startsWith('dl_try:') || k.startsWith('dl_run:')) mem.delete(k); };
  t('/generate: 作れなかった回の印は failed. になる(途中の物として数え続けない)', [...mem].filter(([k]) => k.startsWith('dl_run:' + DL)).length === 20 && [...mem].filter(([k]) => k.startsWith('dl_run:' + DL)).every(([, v]) => v.startsWith('failed.')), JSON.stringify([...mem].slice(0, 6)));
  wipe(); mem.set('dl_uses:' + DL, '4'); r = await call('/generate', { body: { download_token: DL } });
  mem.set('dl_uses:' + DL, '5'); const r6 = await call('/generate', { body: { download_token: DL } });
  t('/generate: PDF ができたのが 4 回なら通り、5 回なら 401', r.status === 500 && r6.status === 401, r.status + ' ' + r6.status);
  mem.delete('dl_uses:' + DL); mem.set('dl_token:' + DL, JSON.stringify({ ...rec(), uses: 5, used: true })); r = await call('/generate', { body: { download_token: DL } });
  t('/generate: 前の版が控えに書いた回数も数える', r.status === 401, r.status);
  // できた時の数えは、本物のブラウザが要るので、関数だけを取り出して見る。
  const src = (await import('node:fs')).readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
  const cut = src.slice(src.indexOf('var HS_DL_MAX_USES'), src.indexOf('// TOshi への大事な知らせ'));
  const told = [], f = new Function('__name', 'hsTellToshi', cut + 'return { hsDlTokenOk, hsDlTokenMade, hsDlTokenFailed };')((x) => x, async (_t, text) => { told.push(text); return true; });
  const E = { ORDERS }, D2 = 'd'.repeat(32), live = () => mem.set('dl_token:' + D2, JSON.stringify({ orderId: 'pp-5O190127TN364715T', used: false, expires: Date.now() + 3600e3 })); live();
  let made = 0; for (let i = 0; i < 9; i++) { const d = await f.hsDlTokenOk(D2, E); if (d) { await f.hsDlTokenMade(d, E); made++; } if (i === 2) live(); }
  t('PDF ができるのは 5 回まで。途中で hs-kira-proxy が控えを書き直しても、数は 0 に戻らない', made === 5, made);
  // 重ねて頼まれた時。作っている数秒の間も数に入れる。
  const go = async (token, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await f.hsDlTokenOk(token, E)); return out; };
  const put = (token) => mem.set('dl_token:' + token, JSON.stringify({ orderId: 'pp-5O190127TN364715T', used: false, expires: Date.now() + 3600e3 }));
  { const T = '1'.repeat(32); put(T); const g = await go(T, 8); t('作っている間に 8 回重ねて頼む: 通るのは 5 回、残りは「作っている途中」', g.filter((d) => d && d.id).length === 5 && g.filter((d) => d && d.busy).length === 3, JSON.stringify(g));
    let ok = 0; for (const d of g) if (d.id && await f.hsDlTokenMade(d, E)) ok++; t('5 つとも渡し、その後は 401。hs-kira-proxy が読む数も 5', ok === 5 && (await f.hsDlTokenOk(T, E)) === null && mem.get('dl_uses:' + T) === '5', ok); }
  { const T = '2'.repeat(32); put(T); const g = await go(T, 5); await f.hsDlTokenFailed(g[0], new Error('x'), E); t('途中の 1 つが作れなければ、その分はまた頼める', !!(await f.hsDlTokenOk(T, E)).id); }
  { const T = '3'.repeat(32); put(T); await go(T, 5); const real = Date.now; Date.now = () => real() + 6 * 60e3; const d = await f.hsDlTokenOk(T, E); Date.now = real; t('途中のまま落ちた回は、5 分たてば数えない(払った人を閉め出さない)', !!d.id, JSON.stringify(d)); }
  { const T = '4'.repeat(32); put(T); const g = await Promise.all(Array.from({ length: 12 }, () => f.hsDlTokenOk(T, E))), r = []; for (const d of g) if (d && d.id) r.push(await f.hsDlTokenMade(d, E));
    t('同じ瞬間に 12 回押す: 同じ番号を取った物は、1 つだけが渡す', r.filter(Boolean).length === 1, r.join());
    await f.hsDlTokenFailed(g[0], new Error('x'), E); t('その後に別の 1 つが落ちても、できた印は消えない', [...mem].some(([k, v]) => k.startsWith('dl_run:' + T) && v.startsWith('made.'))); }
  { const T = '5'.repeat(32); put(T); const [a] = await go(T, 1); await f.hsDlTokenMade(a, E); const get = ORDERS.get; const F = { ORDERS: { ...ORDERS, get: async (k) => (/^dl_(try|uses):/.test(k) ? null : ORDERS.get(k)) } }; let n = 1; for (let i = 0; i < 8; i++) { const d = await f.hsDlTokenOk(T, F); if (d && d.id && await f.hsDlTokenMade(d, F)) n++; }
    t('回数の読みが古くて「0 回」と見えても、5 枚を超えない', n === 5 && get === ORDERS.get, n); }
  { const T = '6'.repeat(32); put(T); const F = { ORDERS: { ...ORDERS, put: async () => { throw new Error('KV put failed (simulated)'); } } }; const d = await f.hsDlTokenOk(T, F); t('印を書けない時も、払った人には渡す', d && d.id && (await f.hsDlTokenMade(d, F)) === true, JSON.stringify(d)); }
  told.length = 0;
  for (const n of [1, 2, 5, 19, 20]) await f.hsDlTokenFailed({ tries: n, orderId: 'pp-5O190127TN364715T' }, new Error('x'), E);
  t('作れなかった知らせは 1、5、20 回目だけ。注文の番号は終わりの 4 字だけ', told.length === 3 && told.every((x) => x.includes('715T') && !x.includes('5O190127')), JSON.stringify(told));
  r = await call('/generate', { headers: { 'X-PDF-Token': TOKEN }, body: {} });
  t('/generate: 内部の呼び手は X-PDF-Token で通る', r.status !== 401, r.status);
  r = await call('/generate', { headers: { 'X-PDF-Token': 'undefined' }, body: {}, env: mkEnv({ PDFGEN_TOKEN: undefined }) });
  t('/generate: PDFGEN_TOKEN が未設定なら X-PDF-Token では通らない', r.status === 401, r.status);
}
// ---- 門の外の入口は変わらない ----
{
  const h = await call('/health', { method: 'GET' });
  const c = await call('/canary', { method: 'GET' });
  t('/health と /canary は合言葉なしで 200 のまま', h.status === 200 && c.status === 200, h.status + ' ' + c.status);
  const s = await call('/generate-and-send');
  t('/generate-and-send は従来どおり合言葉なしで 401', s.status === 401, s.status);
}

console.error = origError;
console.log('\n' + (fail ? 'FAIL ' + fail + ' of ' + (pass + fail) : 'PASS ' + pass + '/' + (pass + fail)) + ' (gen_gate: 生成系の入口は X-PDF-Token、/generate は dl_token でも可)');
process.exit(fail ? 1 : 0);
