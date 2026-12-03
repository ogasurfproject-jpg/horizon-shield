// test/resume_intake_kv.test.mjs (2026-12-03, resume_intake_kv_v1)
// GET /resume reads the agreement intake's rows from the intake's own KV (binding INTAKE_KV), in bulk, before its loop,
// instead of one AGREEMENT_INTAKE service binding call a row. Cloudflare allows 32 Worker invocations in one request and
// every service binding call is one of them ("Subsequent calls will throw an exception": developers.cloudflare.com/
// workers/runtime-apis/bindings/service-bindings/, Limits), so from about the 32nd row naming a host on, the rows were
// named intake_bytes_unavailable (fetch_failed) although the intake had them. On the LIVE worker (src/worker.js), with
// mock KVs and a mock binding that throws after 31 calls the way Cloudflare does after 32 invocations. No network.
//
// What is held here:
//   A. intakeRowsToRead lists exactly the urls intakeAgreementRows fetches, row for row, for any rows and any host.
//   B. intakeAnswerFromKv answers what the intake's GET /contract/{sha} and GET /agreement/{sha} answer from the same keys.
//   C. 70 rows naming one host: through the binding 31 are listed and 39 are named fetch_failed (the hole); with
//      INTAKE_KV all 70 are listed and the binding is not called once.
//   D. with 31 rows or fewer, every byte of the answer is the same either way, for every endpoint, every status of a
//      row (accepted, withheld, missing, tampered, not anchored) and every way the KV may answer (bulk, single, failing).
//
// Run: node test/resume_intake_kv.test.mjs
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./load.mjs";
import { canonicalUtf8, parseStrict } from "../nenrin/agreement-v0/agreement_canonical.mjs";
import { intakeAgreementRows, intakeRowsToRead, intakeAnswerFromKv, INTAKE_KV_PREFIX, INTAKE_ORIGIN } from "../nenrin/resume-v1/intake_rows.mjs";

// The clock is fixed so that evaluated_at is the same in every read (D compares whole answers byte for byte; with a
// running clock two reads either side of a second differed, 1 run in 3 on 2026-12-02).
const RealDate = Date;
const FIXED = RealDate.parse("2026-12-02T03:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(FIXED); }
  static now() { return FIXED; }
};

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIGIN = "https://ledger.horizonshield.dev", INTAKE = "https://agreement.horizonshield.dev";
const worker = await loadWorker("src/worker.js");
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
let pass = 0, fail = 0;
const t = (name, ok, detail) => { if (ok) { pass++; console.log("ok   " + name); } else { fail++; console.log("NG   " + name + (detail !== undefined ? "   <<< " + JSON.stringify(detail).slice(0, 700) : "")); } };
globalThis.fetch = async () => new Response("not found", { status: 404 });

// ---------- records ----------
const RUN3 = readFileSync(resolve(HERE, "../nenrin/musubi-v0/run0003/contract.json"), "utf8");
const csha = (text) => { const r = parseStrict(text); const b = {}; for (const k of Object.keys(r)) if (k !== "signatures") b[k] = r[k]; return sha("a2a-contract-v0\n" + canonicalUtf8(b)); };
// a contract like run0003 with its own contract_id: the same parties (the-horizons-innovation.com and shield.)
function contract(i) { const r = JSON.parse(RUN3); r.contract_id = "kv-test-" + i; const text = JSON.stringify(r, null, 1); return { text, sha: csha(text), parties: r.parties.map((p) => p.domain) }; }
// an intake agreement whose bytes are attributable (each key_url under its party's domain)
function agreement(i, domains = ["shield.the-horizons-innovation.com", "partner-" + i + ".example"]) {
  const rec = { schema: "a2a-agreement-v1.1", agreement_id: "kv-ag-" + i, parties: domains.map((d, k) => ({ role: k ? "contractor" : "principal", domain: d, key_url: "https://" + d + "/keys/agreement.json" })), publication: "public" };
  const text = canonicalUtf8(rec);
  return { text, sha: sha(text), parties: domains };
}
const crow = (c, over) => ({ sha: c.sha, kind: "contract", schema: "a2a-contract-v0", parties: c.parties, bytes_url: INTAKE + "/contract/" + c.sha, musubi_version: "0.4.0", ...(over || {}) });
const arow = (a, over) => ({ sha: a.sha, kind: "agreement", schema: "a2a-agreement-v1.1", parties: a.parties, bytes_url: INTAKE + "/agreement/" + a.sha, verifier_version: "x", ...(over || {}) });
function ibatch(n, records, { ots_status = "confirmed", bitcoin_block = 975000 + n, block_time = "2026-12-01T01:00:00Z" } = {}) {
  const kinds = {}; for (const r of records) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
  const b = { schema: "nenrin-agreement-batch-v1", anchored_at: "2026-12-01T00:45:00Z", count: records.length, kinds, records: [...records].sort((a, c) => (a.sha < c.sha ? -1 : 1)),
    intake_version: "0.4.0", musubi_version: "0.4.0", verifier_sha256: "0".repeat(64), note: "NENRIN batch" };
  const rc = JSON.stringify(b);
  return { n, work: "NENRIN agreement batch (" + records.length + ")", claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", ots_status, bitcoin_block, block_time };
}

// ---------- the intake as it serves (src/worker.js 340-346 and musubi.js handleMusubiGet of hs-agreement-intake 0.4.0) ----------
// GET /{kind}/{sha}: bytes = AGR.get(prefix+"bytes:"+sha), none 404; withheld(AGR.get(prefix+"meta:"+sha)) 410; else 200
const intakeWithheld = (meta) => { let mo = null; try { mo = meta ? JSON.parse(meta) : null; } catch { mo = null; } return !(mo && mo.verdict === "accepted"); };
function intakeGet(store, u) {
  const m = new URL(u).pathname.match(/^\/(contract|agreement)\/([0-9a-f]{64})$/);
  if (!m) return [404, "{}"];
  const pfx = m[1] === "contract" ? "ctr:" : "agr:";
  const bytes = store.has(pfx + "bytes:" + m[2]) ? store.get(pfx + "bytes:" + m[2]) : null;
  if (bytes === null || bytes === undefined) return [404, JSON.stringify({ error: "not_found" })];
  if (intakeWithheld(store.has(pfx + "meta:" + m[2]) ? store.get(pfx + "meta:" + m[2]) : null)) return [410, JSON.stringify({ error: "withheld" })];
  return [200, bytes];
}

// ---------- mocks ----------
function ledgerKV(entries) {
  const put = new Map([["seq", String(Math.max(0, ...entries.map((e) => e.n)))]]);
  for (const e of entries) put.set("entry:" + e.n, JSON.stringify(e));
  return { get: async (k) => (Array.isArray(k) ? new Map(k.map((x) => [x, put.has(x) ? put.get(x) : null])) : (put.has(k) ? put.get(k) : null)), put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
}
// the intake's KV: how = bulk (a map of strings), single (arrays answered null), throws (every get throws)
function intakeKV(store, how = "bulk") {
  const st = { calls: 0, bulkCalls: 0, maxKeys: 0, singles: 0 };
  return { st, binding: {
    get: async (k) => {
      st.calls++;
      if (how === "throws") throw new Error("KV GET failed: 500");
      if (!Array.isArray(k)) { st.singles++; return store.has(k) ? store.get(k) : null; }
      if (how === "single") return null;
      st.bulkCalls++; st.maxKeys = Math.max(st.maxKeys, k.length);
      if (k.length > 100) throw new Error("400: too many keys");
      return new Map(k.map((x) => [x, store.has(x) ? store.get(x) : null]));
    }, put: async () => { throw new Error("the Résumé must not write to the intake's KV"); }, delete: async () => { throw new Error("no delete"); },
  } };
}
// the binding: answers as the intake does from the same store, and throws after `limit` calls as Cloudflare does
function binding(store, limit = Infinity) {
  const st = { calls: 0 };
  return { st, binding: { fetch: async (req) => {
    st.calls++;
    if (st.calls > limit) throw new Error("Subrequest depth limit exceeded. This request recursed through Workers too many times.");
    const [code, body] = intakeGet(store, req.url);
    return new Response(body, { status: code });
  } } };
}
function intakeStore(records, { withhold = [], missing = [] } = {}) {
  const s = new Map();
  for (const r of records) {
    const pfx = INTAKE_KV_PREFIX[r.kind];
    if (!missing.includes(r.sha)) s.set(pfx + "bytes:" + r.sha, r.text);
    s.set(pfx + "meta:" + r.sha, JSON.stringify({ verdict: withhold.includes(r.sha) ? "refused" : "accepted", parties: r.parties }));
  }
  return s;
}
async function resume(env, ep, path = "/resume?endpoint=") {
  const r = await worker.fetch(new Request(ORIGIN + path + encodeURIComponent(ep)), env, { waitUntil: () => {} });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_e) {}
  return { status: r.status, j, text, kvRead: r.headers.get("x-hs-kv-read"), intakeRead: r.headers.get("x-hs-intake-read") };
}

// ---------- A. intakeRowsToRead lists exactly what intakeAgreementRows fetches ----------
{
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const DOMS = ["shield.the-horizons-innovation.com", "the-horizons-innovation.com", "horizonshield.dev", "gate.horizonshield.dev", "evil.example", "SHIELD.The-Horizons-Innovation.com", "", 7, null];
  const HOSTS = ["shield.the-horizons-innovation.com", "the-horizons-innovation.com", "gate.horizonshield.dev", "mcp.horizonshield.dev", "horizonshield.dev", "x.evil.example", "other.example"];
  const hex = (i) => sha("row" + i);
  function row(i) {
    const k = rnd(12);
    const kind = ["contract", "agreement", "execution", "unknown", "__proto__", "contract"][rnd(6)];
    const s = [hex(i), hex(i).toUpperCase(), "zz" + hex(i).slice(2), hex(i).slice(1), 42][rnd(5)];
    const parties = rnd(5) === 0 ? undefined : rnd(7) === 0 ? "not an array" : Array.from({ length: rnd(4) }, () => DOMS[rnd(DOMS.length)]);
    const sl = typeof s === "string" ? s.toLowerCase() : s;
    const good = (kind === "contract" || kind === "agreement") ? INTAKE + (kind === "contract" ? "/contract/" : "/agreement/") + sl : "x";
    const bytes_url = [good, good, good, "https://evil.example/contract/" + sl, undefined][rnd(5)];
    const r = { sha: s, kind, parties, bytes_url };
    if (k === 0) r.canonical_sha256 = hex(i);
    if (k === 1) return null;
    if (k === 2) return "a string row";
    return r;
  }
  let cases = 0, same = 0, fetched = 0;
  for (let b = 0; b < 300; b++) {
    const records = Array.from({ length: rnd(9) }, (_, i) => row(b * 10 + i));
    for (const host of HOSTS) {
      const asked = [];
      await intakeAgreementRows(records, { n: 1, host, anchored: true, anchorWhy: "x", otsStatus: "confirmed", fetchBytes: async (u) => { asked.push(u); return { ok: false, detail: "probe" }; }, sha256hex: async (s) => sha(s) });
      const listed = intakeRowsToRead(records, host).map((w) => w.url);
      cases++; fetched += asked.length;
      if (JSON.stringify(listed) === JSON.stringify(asked)) same++;
    }
  }
  t(`A. intakeRowsToRead equals the loop's fetches, url for url and in order, in ${cases} (rows, host) cases (${fetched} fetches)`, same === cases && fetched >= 100, { same, cases, fetched });
  const w = intakeRowsToRead([crow(contract(1)), arow(agreement(1))], "shield.the-horizons-innovation.com");
  t("A. each listed row carries its kind and its lower case sha, and the url is the intake's fixed path", w.length === 2 && w.every((x) => x.url === INTAKE_ORIGIN + "/" + x.kind + "/" + x.sha && /^[0-9a-f]{64}$/.test(x.sha)), w);
}

// ---------- B. intakeAnswerFromKv answers what the intake's GET answers ----------
{
  const BYTES = [null, undefined, "", "{}", "bytes"];
  const METAS = [null, undefined, "", "not json", "null", "[]", JSON.stringify({ verdict: "accepted" }), JSON.stringify({ verdict: "refused" }), JSON.stringify({ verdict: "accepted " }), JSON.stringify({ verdict: "ACCEPTED" }), JSON.stringify({})];
  let n = 0, ok = 0;
  for (const bytes of BYTES) for (const meta of METAS) for (const kind of ["contract", "agreement"]) {
    const s = sha("b" + n), pfx = INTAKE_KV_PREFIX[kind], store = new Map();
    if (bytes !== null && bytes !== undefined) store.set(pfx + "bytes:" + s, bytes);
    if (meta !== null && meta !== undefined) store.set(pfx + "meta:" + s, meta);
    const [code, body] = intakeGet(store, INTAKE + "/" + kind + "/" + s);
    const want = code === 200 ? { ok: true, text: body } : { ok: false, detail: "http_" + code };
    const got = intakeAnswerFromKv(store.has(pfx + "bytes:" + s) ? store.get(pfx + "bytes:" + s) : null, store.has(pfx + "meta:" + s) ? store.get(pfx + "meta:" + s) : null);
    n++; if (JSON.stringify(got) === JSON.stringify(want)) ok++;
  }
  t(`B. intakeAnswerFromKv gives the intake's answer in all ${n} cases of bytes and meta (404, 410, 200 with the bytes)`, ok === n, { ok, n });
  t("B. the prefixes are the intake's: ctr: for contracts, agr: for agreements", INTAKE_KV_PREFIX.contract === "ctr:" && INTAKE_KV_PREFIX.agreement === "agr:" && Object.keys(INTAKE_KV_PREFIX).length === 2);
}

// ---------- C. 70 rows naming one host ----------
{
  const recs = [];
  for (let i = 0; i < 60; i++) { const c = contract(i); recs.push({ ...c, kind: "contract" }); }
  for (let i = 0; i < 10; i++) { const a = agreement(i); recs.push({ ...a, kind: "agreement" }); }
  const rowOf = (r) => (r.kind === "contract" ? crow(r) : arow(r));
  const entries = [];
  for (let b = 0; b < 10; b++) entries.push(ibatch(300 + b * 3, recs.slice(b * 7, b * 7 + 7).map(rowOf)));
  const store = intakeStore(recs);
  const EP = "https://shield.the-horizons-innovation.com/";

  const old = binding(store, 31);
  let r = await resume({ LEDGER: ledgerKV(entries), AGREEMENT_INTAKE: old.binding }, EP);
  const ff = (r.j.not_counted || []).filter((x) => x.why === "intake_bytes_unavailable" && x.detail === "fetch_failed");
  t("C. through the binding alone (as before): 31 rows listed, the other 39 named intake_bytes_unavailable fetch_failed", r.status === 200 && r.j.agreements.length === 31 && ff.length === 39 && old.st.calls === 70, { a: r.j.agreements.length, ff: ff.length, calls: old.st.calls });
  t("C. through the binding alone the answer says so: x-hs-intake-read binding", r.intakeRead === "binding", r.intakeRead);

  const kv = intakeKV(store, "bulk"), b2 = binding(store, 31);
  r = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: kv.binding, AGREEMENT_INTAKE: b2.binding }, EP);
  t("C. with INTAKE_KV: all 70 rows listed, nothing in not_counted", r.status === 200 && r.j.agreements.length === 70 && (r.j.not_counted || []).length === 0, { a: r.j.agreements.length, nc: r.j.not_counted });
  t("C. with INTAKE_KV the binding is not called once", b2.st.calls === 0, b2.st.calls);
  t("C. 140 keys (bytes and meta) in 4 bulk calls of at most 40 keys, nothing read one by one", kv.st.bulkCalls === 4 && kv.st.maxKeys === 40 && kv.st.singles === 0, kv.st);
  t("C. the header says it: x-hs-intake-read kv-bulk; ops=4; rows=70", r.intakeRead === "kv-bulk; ops=4; rows=70", r.intakeRead);
  t("C. the ledger's own header is as before (bulk)", /^bulk; ops=\d+$/.test(r.kvRead || ""), r.kvRead);
  const listed = new Set(r.j.agreements.map((x) => x.record_sha256));
  t("C. every row's sha is listed once, with the ledger entry of its batch", listed.size === 70 && recs.every((x) => listed.has(x.sha)), listed.size);

  r = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, "bulk").binding, AGREEMENT_INTAKE: binding(store, 31).binding }, "https://mcp.horizonshield.dev/mcp");
  t("C. a host the rows do not name: nothing listed, nothing read from the intake (rows=0, ops=0)", r.j.agreements.length === 0 && r.intakeRead === "kv-bulk; ops=0; rows=0", r.intakeRead);
}

// ---------- D. 31 rows or fewer: every byte the same either way ----------
{
  const recs = [];
  for (let i = 100; i < 118; i++) { const c = contract(i); recs.push({ ...c, kind: "contract" }); }
  for (let i = 100; i < 106; i++) { const a = agreement(i); recs.push({ ...a, kind: "agreement" }); }
  // an agreement not attributable: a key_url off the party's domain (attribution_withheld either way)
  { const rec = { schema: "a2a-agreement-v1.1", agreement_id: "kv-off", parties: [{ role: "principal", domain: "shield.the-horizons-innovation.com", key_url: "https://shield.the-horizons-innovation.com/keys/a.json" }, { role: "contractor", domain: "partner.example", key_url: "https://other.example/keys/b.json" }], publication: "public" };
    const text = canonicalUtf8(rec); recs.push({ text, sha: sha(text), parties: ["shield.the-horizons-innovation.com", "partner.example"], kind: "agreement" }); }
  const withhold = [recs[2].sha, recs[19].sha], missing = [recs[3].sha, recs[20].sha];
  const tampered = recs[4].sha;
  const store = intakeStore(recs, { withhold, missing });
  store.set("ctr:bytes:" + tampered, recs[4].text.replace("kv-test-104", "kv-test-104x"));
  const rowOf = (r) => (r.kind === "contract" ? crow(r) : arow(r));
  const entries = [
    ibatch(400, recs.slice(0, 8).map(rowOf)),
    ibatch(403, recs.slice(8, 16).map(rowOf), { ots_status: "pending", bitcoin_block: null, block_time: null }),
    ibatch(406, recs.slice(16).map(rowOf)),
    ibatch(409, [crow(recs[0], { bytes_url: "https://evil.example/contract/" + recs[0].sha })]),
    ibatch(412, [rowOf(recs[5])]),  // the same row again in a later batch
  ];
  const EPS = ["https://shield.the-horizons-innovation.com/", "https://the-horizons-innovation.com/", "https://mcp.horizonshield.dev/mcp", "https://gate.horizonshield.dev/", "https://partner-100.example/", "https://partner.example/"];
  let cmp = 0, same = 0, nonEmpty = 0;
  const diffs = [];
  for (const ep of EPS) {
    for (const path of ["/resume?endpoint=", "/resume?format=md&endpoint=", "/trust-signal?endpoint="]) {
      const a = await resume({ LEDGER: ledgerKV(entries), AGREEMENT_INTAKE: binding(store).binding }, ep, path);
      for (const how of ["bulk", "single", "throws"]) {
        const b = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, how).binding, AGREEMENT_INTAKE: binding(store).binding }, ep, path);
        cmp++;
        if (a.status === b.status && a.text === b.text) same++; else diffs.push([ep, path, how, a.status, b.status]);
        if (a.j && Array.isArray(a.j.agreements) && a.j.agreements.length) nonEmpty++;
      }
    }
  }
  t(`D. the same status and every byte the same, through the binding and from INTAKE_KV read in bulk, one by one or failing (${cmp} answers)`, same === cmp, diffs.slice(0, 4));
  t("D. the comparisons cover answers that list agreements (three endpoints the rows name, each read three ways)", nonEmpty === 9, nonEmpty);

  const r = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, "bulk").binding, AGREEMENT_INTAKE: binding(store).binding }, EPS[0]);
  const why = (s) => (r.j.not_counted || []).filter((x) => x.record_sha256 === s).map((x) => x.why + (x.detail ? "/" + x.detail : ""));
  t("D. withheld at the intake: named intake_bytes_unavailable http_410", why(withhold[0]).includes("intake_bytes_unavailable/http_410"), why(withhold[0]));
  t("D. bytes missing at the intake: named intake_bytes_unavailable http_404", why(missing[0]).includes("intake_bytes_unavailable/http_404"), why(missing[0]));
  t("D. tampered bytes: named contract_bytes_do_not_match_the_contract_sha256", why(tampered).includes("contract_bytes_do_not_match_the_contract_sha256"), why(tampered));
  t("D. a batch not yet anchored: its rows named not_yet_anchored", why(recs[9].sha).includes("not_yet_anchored"), why(recs[9].sha));
  t("D. a bytes_url that is not the intake: named, as before", (r.j.not_counted || []).some((x) => x.why === "intake_row_bytes_url_is_not_the_intake"), r.j.not_counted);
  t("D. an agreement whose key_url is off its party's domain: attribution_withheld, as before", why(recs[recs.length - 1].sha).includes("attribution_withheld/key_url_not_under_the_party_domain"), why(recs[recs.length - 1].sha));

  const th = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, "throws").binding, AGREEMENT_INTAKE: binding(store).binding }, EPS[0]);
  t("D. INTAKE_KV failing: the rows go through the binding and the header says binding", th.intakeRead === "binding" && th.status === 200, th.intakeRead);
  const sg = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, "single").binding, AGREEMENT_INTAKE: binding(store).binding }, EPS[0]);
  t("D. INTAKE_KV without bulk get: key by key, and the header says kv-single", /^kv-single; ops=\d+; rows=\d+$/.test(sg.intakeRead || ""), sg.intakeRead);
}

// ---------- E. the Résumé never writes to the intake's KV ----------
{
  const c = contract(900);
  const kv = intakeKV(intakeStore([{ ...c, kind: "contract" }]), "bulk");
  const r = await resume({ LEDGER: ledgerKV([ibatch(500, [crow(c)])]), INTAKE_KV: kv.binding }, "https://shield.the-horizons-innovation.com/");
  t("E. a read with INTAKE_KV bound writes nothing to it (put and delete throw in this mock) and answers 200", r.status === 200 && r.j.agreements.length === 1, r.status);
}

// ---------- F. a KV value the binding would answer otherwise goes through the binding (2026-12-03) ----------
// The binding's answer passes through Response.text(), which drops one leading U+FEFF; workerd's single KV get keeps it
// and a bulk get may not. A second reader found the two ways differ on such a value (2026-12-02). Now intakeAnswerFromKv
// answers null for it, and the row is read through AGREEMENT_INTAKE, so the answer is the binding's by construction.
{
  const BOM = String.fromCharCode(0xFEFF);
  const acc = JSON.stringify({ verdict: "accepted" }), ref = JSON.stringify({ verdict: "refused" });
  t("F. intakeAnswerFromKv: accepted bytes that start with U+FEFF, or that are not text, are not answered from the KV (null)",
    intakeAnswerFromKv(BOM + "{}", acc) === null && intakeAnswerFromKv(BOM, acc) === null && intakeAnswerFromKv(new Uint8Array([1]), acc) === null && intakeAnswerFromKv(7, acc) === null);
  t("F. intakeAnswerFromKv: missing and withheld are answered as the intake answers them, whatever the bytes start with",
    JSON.stringify(intakeAnswerFromKv(null, acc)) === JSON.stringify({ ok: false, detail: "http_404" })
    && JSON.stringify(intakeAnswerFromKv(BOM + "{}", ref)) === JSON.stringify({ ok: false, detail: "http_410" })
    && JSON.stringify(intakeAnswerFromKv(BOM + "{}", "not json")) === JSON.stringify({ ok: false, detail: "http_410" }));
  t("F. intakeAnswerFromKv: U+FEFF anywhere but first is ordinary text", JSON.stringify(intakeAnswerFromKv("{}" + BOM, acc)) === JSON.stringify({ ok: true, text: "{}" + BOM }));

  const cs = [contract(950), contract(951), contract(952)];
  const recs = cs.map((c) => ({ ...c, kind: "contract" }));
  const store = intakeStore(recs);
  store.set("ctr:bytes:" + cs[1].sha, BOM + cs[1].text);   // as the intake would hold a body that began with two of them
  const entries = [ibatch(600, cs.map((c) => crow(c)))];
  const EP = "https://shield.the-horizons-innovation.com/";
  const b0 = binding(store);
  const a = await resume({ LEDGER: ledgerKV(entries), AGREEMENT_INTAKE: b0.binding }, EP);
  t("F. through the binding alone: the three rows are listed (Response.text() drops the leading U+FEFF)", a.status === 200 && a.j.agreements.length === 3 && b0.st.calls === 3, { n: a.j && a.j.agreements.length, calls: b0.st.calls });
  for (const how of ["bulk", "single"]) {
    const b1 = binding(store);
    const r = await resume({ LEDGER: ledgerKV(entries), INTAKE_KV: intakeKV(store, how).binding, AGREEMENT_INTAKE: b1.binding }, EP);
    t("F. INTAKE_KV read " + how + ": every byte the same as through the binding; the one row the KV cannot answer exactly went through the binding, once",
      r.status === a.status && r.text === a.text && b1.st.calls === 1, { same: r.text === a.text, calls: b1.st.calls });
    t("F. INTAKE_KV read " + how + ": the header counts the rows answered from the KV (2 of 3)", new RegExp("^kv-" + how + "; ops=\\d+; rows=2$").test(r.intakeRead || ""), r.intakeRead);
  }
}

console.log(`\nresume_intake_kv: ${pass} ok, ${fail} NG`);
process.exit(fail ? 1 : 0);
