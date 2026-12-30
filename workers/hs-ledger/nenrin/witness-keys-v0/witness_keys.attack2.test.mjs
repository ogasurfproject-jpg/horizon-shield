// node witness_keys.attack2.test.mjs    no network; X1 to X18 are the holes found on 2026-12-30 in the version that closed W1 to W19 (witness_keys_2.tar.gz), on which each of them fails.
// Each test says what should hold; a FAIL line is the hole. Pages are played by a fetch put in place of the real one, and the time of observe.mjs by a Date put in place of the real one.
// The job of .github/workflows/issuer-keys.yml cannot run here: X16 to X18 read its witnesses job, decide which steps run as GitHub would (if: absent = success(), !cancelled() = run),
// and play the steps with node: the test step and observe.mjs are run for real, "ots stamp" is played by writing <day>.json.ots, and "record" by keeping the workspace as the new main.
// Temporary trees go under $TMPDIR and are left there (nothing here deletes).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexOfDays, mergeIndex, observe, reads, servedKey, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const KEPT = path.join(HERE, "..", "survive-v0", "kept");
const YML = process.env.WK_YML || path.join(HERE, "..", "..", "..", "..", ".github", "workflows", "issuer-keys.yml");
let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const pair = () => generateKeyPairSync("ed25519"); const raw = (pub) => Buffer.from(pub.export({ format: "jwk" }).x, "base64url");
const kA = pair(); const kB = pair(); const A = raw(kA.publicKey); const B = raw(kB.publicKey); const b64 = (k) => k.toString("base64");
const K = b64(A); const K0 = b64(B); const AT = "2026-12-30T04:24:00Z";
const wire = (k) => Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), k]).toString("base64");
const tmp = (p) => mkdtempSync(path.join(tmpdir(), p));
const said = (doc, key) => reads(typeof doc === "string" ? doc : JSON.stringify(doc), key, { at: AT });
// every page in `docs` lists K as the key in use and K0 as one it no longer uses: K0 must not be read as named
const allEarlier = (docs) => { const wrong = Object.entries(docs).filter(([, d]) => said(d, K0) === "names").map(([k]) => k); assert.deepEqual(wrong, [], "read as naming the retired key: " + wrong.join(", ")); };

// ---- 1. reads(): a key the page no longer uses, read as named
await t("X1 a key whose state is said one level down (revocation:{}, validity.notAfter, status:{value}, attributes.enabled:false, a history of events) is not named", () => allEarlier({
  revocation_object: { keys: [{ key: K }, { key: K0, revocation: { at: "2026-11-01T00:00:00Z", reason: "laptop lost" } }] },
  validity_not_after: { keys: [{ key: K }, { key: K0, validity: { notBefore: "2025-01-01T00:00:00Z", notAfter: "2026-11-01T00:00:00Z" } }] },
  status_object: { keys: [{ key: K }, { key: K0, status: { value: "revoked", since: "2026-11-01" } }] },
  key_vault_attributes: { keys: [{ key: { kty: "OKP", crv: "Ed25519", x: A.toString("base64url") }, attributes: { enabled: true } }, { key: { kty: "OKP", crv: "Ed25519", x: B.toString("base64url") }, attributes: { enabled: false } }] },
  history_of_events: { keys: [{ key: K0, history: [{ event: "created", at: "2025-01-01" }, { event: "revoked", at: "2026-11-01" }] }, { key: K }] },
}));
await t("X2 a page that is not strict JSON (YAML, TOML, JSON with a BOM, a comment or a trailing comma) does not name the key its next line retires", () => {
  const doc = { keys: [{ key: K, status: "active" }, { key: K0, status: "revoked" }] }; const pretty = JSON.stringify(doc, null, 2);
  allEarlier({ yaml: `keys:\n  - key: ${K}\n    status: active\n  - key: ${K0}\n    status: revoked\n`, toml: `[[keys]]\nkey = "${K}"\nstatus = "active"\n\n[[keys]]\nkey = "${K0}"\nstatus = "revoked"\n`,
    json_with_bom: "﻿" + pretty, jsonc: pretty.replace("{", "{ // our keys\n"), trailing_comma: pretty.replace(/\n}$/, ",\n}") });
});
await t("X3 a heading's word reaches past a sentence or a table header under it, and a table cell beside the key counts", () => allEarlier({
  markdown_sentence: `## Current\n\n${K}\n\n## Revoked\n\nThe keys below were retired in November after a laptop was lost.\n\n${K0}\n`,
  html_paragraph: `<h2>Current</h2><p>${K}</p><h2>Revoked</h2><p>These are kept here for audit purposes</p><p>${K0}</p>`,
  html_table_status_cell: `<table><tr><th>Key</th><th>Status</th></tr><tr><td>${K}</td><td>active</td></tr><tr><td>${K0}</td><td>revoked</td></tr></table>`,
  html_table_under_heading: `<h2>Current</h2><p>${K}</p><h2>Revoked keys</h2><table><tr><th>Key</th><th>Since</th></tr><tr><td>${K0}</td><td>2026-11-01</td></tr></table>`,
  html_struck_out: `<p>${K}</p><p><del>${K0}</del></p>`,
}));
await t("X4 a flag that is not true or false (revoked: 1, active: 0, active: \"false\", enabled: \"no\") still puts the key aside", () => allEarlier({
  revoked_1: { keys: [{ key: K }, { key: K0, revoked: 1 }] }, active_0: { keys: [{ key: K }, { key: K0, active: 0 }] },
  active_false_string: { keys: [{ key: K }, { key: K0, active: "false" }] }, enabled_no: { keys: [{ key: K }, { key: K0, enabled: "no" }] },
}));
await t("X5 a state in a member that is not called key, status or state (lifecycle, lifecycle_state, KeyState: PendingDeletion, state: DESTROY_SCHEDULED) is read", () => allEarlier({
  lifecycle: { keys: [{ key: K }, { key: K0, lifecycle: "retired" }] }, lifecycle_state: { keys: [{ key: K }, { key: K0, lifecycle_state: "retired" }] },
  aws_kms_key_state: { keys: [{ key: K, KeyState: "Enabled" }, { key: K0, KeyState: "PendingDeletion" }] }, gcp_kms_state: { keys: [{ key: K, state: "ENABLED" }, { key: K0, state: "DESTROY_SCHEDULED" }] },
}));
await t("X6 a last day written another way (2026/11/01, an HTTP date, 01.11.2026, 2026年11月1日) is a day that has passed", () => allEarlier({
  slashes: { keys: [{ key: K }, { key: K0, expires: "2026/11/01" }] }, http_date: { keys: [{ key: K }, { key: K0, expires: "Sun, 01 Nov 2026 00:00:00 GMT" }] },
  german: { keys: [{ key: K }, { key: K0, valid_until: "01.11.2026" }] }, japanese: { keys: [{ key: K }, { key: K0, valid_until: "2026年11月1日" }] },
}));
await t("X7 the other eight languages: common words for a key put aside are read (Traditional Chinese, 停用, 使用停止, 철회, gesperrt, retiré, obsolète, retirada, substituída, ritirata, ...)", () => {
  const words = ["使用停止の鍵", "この鍵はもう使っていません", "已撤銷", "已過期", "已停用", "철회됨", "무효", "gesperrt", "zurückgezogen", "ersetzt", "retiré", "obsolète", "remplacée", "revoque", "retirada", "reemplazada", "substituída", "desativada", "ritirata", "sostituita"];
  allEarlier(Object.fromEntries(words.map((w) => [w, `${K}\n${w}: ${K0}\n`])));
});
await t("X8 an OpenSSH line whose expiry-time has passed does not name its key", () => allEarlier({ authorized_keys: `ssh-ed25519 ${wire(A)} witness\nexpiry-time="20261101" ssh-ed25519 ${wire(B)} witness\n` }));
// ---- 1. reads(): the key in use, read as an earlier key
await t("X9 the key in use, named beside a retired one as its successor, replacement or new key, is still named", () => {
  const docs = { successor: { current: K, revoked: [{ key: K0, successor: K }] }, replacement: { current: K, previous_keys: [{ key: K0, replacement: K }] }, new_key: { current: K, previous_keys: [{ key: K0, new_key: K }] },
    superseded_with: { current: K, retired: [{ key: K0, superseded_with: K }] }, one_line: `${K}\n${K0} (revoked, replaced by ${K})\n` };
  const wrong = Object.entries(docs).filter(([, d]) => !["names", "unclear"].includes(said(d, K))).map(([k]) => k); assert.deepEqual(wrong, [], "the key in use read as earlier: " + wrong.join(", "));
});
await t("X10 a word that says the key is NOT put aside, in the other languages, and 旧 inside 復旧, do not put it aside", () => {
  const docs = { german: `nicht widerrufen\n${K}\n`, french: `${K} (non révoqué)\n`, spanish: `${K} (no revocada)\n`, japanese_before: `${K} 失効前の鍵です\n`, japanese_not_expired: `${K} 期限切れではありません\n`, chinese: `${K} 未吊销\n`, recovery: { "復旧用の鍵": K } };
  const wrong = Object.entries(docs).filter(([, d]) => !["names", "unclear"].includes(said(d, K))).map(([k]) => k); assert.deepEqual(wrong, [], "the key in use read as earlier: " + wrong.join(", "));      // "unclear" came later: the reader says that it does not know the word
});

// ---- 2. servedKey()
const url = "https://a.example/k";
const look = async (d, status, body) => (await observe({ pairs: [{ key_url: url, key: K }], fetch: async () => ({ status, body: Buffer.from(body ?? "") }), now: new Date(d + "T04:24:00Z") })).observations;
await t("X11 days on which the page answered 404 or 410 are not days on which it served the key, between two sights or after the last", async () => {
  let i = {}; for (const [d, s] of [["2027-01-01", 200], ["2027-01-02", 404], ["2027-01-03", 404], ["2027-01-04", 404], ["2027-01-05", 200]]) i = mergeIndex(i, await look(d, s, s === 200 ? K : "Not Found"));
  assert.notEqual(servedKey({ index: i, key_url: url, key: K, at: "2027-01-03T12:00:00Z" }).code, "served_then", "between two sights, three looks found no page");
  i = {}; for (const [d, s] of [["2027-01-01", 200], ["2027-01-02", 410], ["2027-01-03", 410]]) i = mergeIndex(i, await look(d, s, s === 200 ? K : "Gone"));
  assert.notEqual(servedKey({ index: i, key_url: url, key: K, at: "2027-01-03T12:00:00Z" }).code, "served_then", "after the last sight, two looks found the page gone");
});
await t("X12 servedKey: an index entry of the first form (first_seen, last_seen, no seen) is not served_then before the first day's look", () => {
  const r = servedKey({ index: { [url]: { [K]: { first_seen: "2027-01-01", last_seen: "2027-01-03", days: 3 } } }, key_url: url, key: K, at: "2027-01-01T01:00:00Z" });
  assert.notEqual(r.code, "served_then", "the hour of the first look is not kept, so 01:00 on the first day cannot be said to be served");
});

// ---- 3. sameDay() and indexOfDays()
await t("X13 indexOfDays: a row whose bytes are not kept is not believed (a document_sha256 in capitals, or a document missing)", () => {
  const d = tmp("wk2-ix-"); for (const x of ["observations", "documents"]) mkdirSync(path.join(d, x));
  const h = sha256("not kept"); writeFileSync(path.join(d, "observations", "2027-01-01.json"), JSON.stringify({ observations: [
    { key_url: url, fetched_at: "2027-01-01T04:24:00Z", status: 200, document_sha256: h.toUpperCase(), names: [K], does_not_name: [] },
    { key_url: "https://b.example/k", fetched_at: "2027-01-01T04:24:00Z", status: 200, document_sha256: h, names: [K], does_not_name: [] }] }));
  const i = indexOfDays(d); const named = Object.entries(i).filter(([, ks]) => (ks[K] || {}).days > 0).map(([u]) => u);
  assert.deepEqual(named, [], "named on the word of the day's file alone: " + named.join(", "));
});

// ---- 4. check.mjs: signersOf() and the time of a record
const signedRecord = (dir, body, priv, pub, key_url) => { const h = sha256(body); writeFileSync(path.join(dir, "objects", h), body); writeFileSync(path.join(dir, "objects", h + ".sig.json"), JSON.stringify({ key_url, public_key_ed25519_b64: pub, signature_ed25519_b64: priv ? sign(null, Buffer.from(body), priv).toString("base64") : Buffer.concat([Buffer.from([1]), Buffer.alloc(63)]).toString("base64") })); return h; };
const runCheck = (pages, ...a) => { const d = tmp("wk2-ck-"); writeFileSync(path.join(d, "keys.json"), JSON.stringify({ pages })); return spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--index", path.join(d, "keys.json"), ...a], { encoding: "utf8" }); };
await t("X14 check.mjs: the time of a record is that of the entry that lists it, not of an earlier entry whose text only contains its sha256", () => {
  const k = tmp("wk2-kept-"); for (const x of ["ledger", "objects"]) mkdirSync(path.join(k, x)); const w = "https://w.example/k";
  const h = signedRecord(k, JSON.stringify({ schema: "a-note", text: "filed in December" }), kA.privateKey, K, w);
  writeFileSync(path.join(k, "ledger", "1.json"), JSON.stringify({ n: 1, created_at: "2026-11-01T00:00:00Z", record_canonical: JSON.stringify({ heads: [{ chain: "someone-else", event: "{\"content\":\"see " + h + "\"}" }] }) }));
  writeFileSync(path.join(k, "ledger", "2.json"), JSON.stringify({ n: 2, created_at: "2026-12-20T00:00:00Z", record_canonical: JSON.stringify({ records: [{ sha: h }] }) }));
  const pages = { [w]: { [K]: { first_seen: "2026-10-25", last_seen: "2026-11-02", days: 9, seen: [["2026-10-25T04:24:00Z", "2026-11-02T04:24:00Z"]], not_named: [["2026-11-03T04:24:00Z", "2026-12-30T04:24:00Z"]] } } };
  const r = runCheck(pages, "--record", path.join(k, "objects", h)); assert.notEqual(r.status, 0, "said ok: " + r.stdout.trim());
});
await t("X15 check.mjs: a small order key (the identity point) is not a signer, since its signature holds over any bytes", () => {
  const k = tmp("wk2-kept-"); for (const x of ["ledger", "objects"]) mkdirSync(path.join(k, x)); const w = "https://w.example/k"; const id = Buffer.alloc(32); id[0] = 1;
  const h = signedRecord(k, JSON.stringify({ schema: "a-note", text: "nobody signed this" }), null, b64(id), w);
  writeFileSync(path.join(k, "ledger", "1.json"), JSON.stringify({ n: 1, created_at: "2026-12-01T00:00:00Z", record_canonical: JSON.stringify({ records: [{ sha: h }] }) }));
  const r = runCheck({ [w]: { [b64(id)]: { first_seen: "2026-11-01", last_seen: "2026-12-30", days: 60, seen: [["2026-11-01T04:24:00Z", "2026-12-30T04:24:00Z"]] } } }, "--record", path.join(k, "objects", h));
  assert.notEqual(r.status, 0, "said ok: " + r.stdout.trim());
});

// ---- 5. the witnesses job of issuer-keys.yml, played
const jobSteps = () => {
  const y = readFileSync(YML, "utf8"); const j = y.slice(y.indexOf("\n  witnesses:")); const s = j.slice(j.indexOf("\n    steps:"));
  return s.split(/\n {6}- /).slice(1).map((c) => ({ text: c, if: (c.match(/^\s*if: (.*)$/m) || [])[1] }));
};
const runsNow = (cond, failed) => (cond === undefined ? !failed : /!cancelled\(\)|always\(\)/.test(cond) ? true : /failure\(\)/.test(cond) ? failed : !failed);
const stubDate = (d) => { const p = path.join(d, "stub.mjs"); writeFileSync(p, `const P = JSON.parse(process.env.WK_PAGES); const R = Date; const T = R.parse(process.env.WK_NOW);
globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } };
globalThis.fetch = async (u) => { const x = P[new URL(u).hostname]; if (!x) throw new TypeError("fetch failed"); return new Response(x.body ?? "", { status: x.status }); };\n`); return p; };
// a main: witness-keys-v0 with its files, the real kept copy beside it (for the test step), and a small kept copy for the look
const makeMain = (pairs, mjs) => {
  const m = tmp("wk2-main-"); const W = path.join(m, "witness-keys-v0"); mkdirSync(W); for (const f of ["witness_keys.mjs", "page_says.mjs", "check.mjs", "observe.mjs", "witness_keys.test.mjs", "LEAVE_OUT.json", "READ_BY_HAND.json"]) copyFileSync(path.join(HERE, f), path.join(W, f));
  if (mjs) { const f = path.join(W, "page_says.mjs"); const s = readFileSync(f, "utf8"); const b = mjs(s); assert.notEqual(b, s, "the change was not made"); writeFileSync(f, b); }
  mkdirSync(path.join(m, "survive-v0")); symlinkSync(KEPT, path.join(m, "survive-v0", "kept")); mkdirSync(path.join(m, "small", "objects"), { recursive: true });
  for (const [u, k] of pairs) { const b = JSON.stringify({ key_url: u, public_key_ed25519_b64: k }); writeFileSync(path.join(m, "small", "objects", sha256(b) + ".sig.json"), b); }
  return m;
};
// one run of the job on a copy of main; the copy becomes main only when the record step runs
const job = (main, now, pages) => {
  const ws = tmp("wk2-ws-"); cpSync(main, ws, { recursive: true, verbatimSymlinks: true }); const W = path.join(ws, "witness-keys-v0"); const day = now.slice(0, 10); const F = path.join(W, "log", "observations", day + ".json"); const stub = stubDate(ws);
  let failed = false; let recorded = false; const ran = [];
  for (const st of jobSteps()) {
    if (!runsNow(st.if, failed)) continue; let status = 0;
    if (st.text.includes("witness_keys.test.mjs")) status = spawnSync(process.execPath, [path.join(W, "witness_keys.test.mjs")], { encoding: "utf8" }).status;
    else if (st.text.includes("observe.mjs")) status = spawnSync(process.execPath, ["--import", "file://" + stub, path.join(W, "observe.mjs"), "--kept", path.join(ws, "small"), "--out", path.join(W, "log"), ...(failed && /steps\.test\.outcome != 'success' && '--bytes-only'/.test(st.text) ? ["--bytes-only"] : [])], { encoding: "utf8", env: { ...process.env, WK_PAGES: JSON.stringify(pages), WK_NOW: now } }).status;
    else if (st.text.includes("ots stamp")) { if (existsSync(F) && !existsSync(F + ".ots")) writeFileSync(F + ".ots", "played stamp\n"); }
    else if (st.text.includes("git commit")) recorded = true;
    ran.push((st.text.split("\n")[0]).slice(0, 30) + "=" + status); if (status !== 0) failed = true;
  }
  return { main: recorded ? ws : main, ran };
};
const dayFile = (m, d) => { const p = path.join(m, "witness-keys-v0", "log", "observations", d + ".json"); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).observations : []; };
await t("X16 issuer-keys.yml: a run in which no page answered (the fault is on this side) does not stamp the day, so the next run of the day looks again", () => {
  let m = makeMain([["https://a.example/k", K]]); let r = job(m, "2027-01-01T03:30:00Z", {}); m = r.main;
  r = job(m, "2027-01-01T09:00:00Z", { "a.example": { status: 200, body: K } }); m = r.main;
  assert.ok(dayFile(m, "2027-01-01").some((o) => (o.names || []).includes(K)), "the day on main has no answer; steps of the second run: " + r.ran.join(", "));
});
await t("X17 issuer-keys.yml: when the test step fails because the reader is wrong, that reader does not write keys.json on main", () => {
  const broken = (s) => s.replace('return ["names", "unclear", "earlier"][r];', 'return "names";');      // the reader of the morning: a key put aside is named
  let m = makeMain([["https://a.example/k", K]], broken); const r = job(m, "2027-01-01T03:30:00Z", { "a.example": { status: 200, body: JSON.stringify({ current: K0, revoked: [K] }) } }); m = r.main;
  const p = path.join(m, "witness-keys-v0", "log", "keys.json"); const pages = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).pages : {};
  assert.equal(((pages["https://a.example/k"] || {})[K] || {}).days || 0, 0, "keys.json on main names the revoked key; steps: " + r.ran.join(", "));
  assert.ok(r.ran.some((x) => /^name: test .*=[1-9]/.test(x)), "the test step did not fail: " + r.ran.join(", ")); const W = path.join(m, "witness-keys-v0"); assert.equal(dayFile(m, "2027-01-01")[0].names, undefined, "the bytes of the day are kept, without a word on what they say");
  assert.equal(indexOfDays(path.join(W, "log"))["https://a.example/k"][K].earlier.length, 1, "and the right reader reads that day afterwards");
});
await t("X18 issuer-keys.yml: a run whose index cannot be made again does not leave on main a stamped day that keys.json does not know", () => {
  let m = makeMain([["https://a.example/k", K]]); m = job(m, "2027-01-01T03:30:00Z", { "a.example": { status: 200, body: K } }).main;
  const docs = path.join(m, "witness-keys-v0", "log", "documents"); for (const f of readdirSync(docs)) writeFileSync(path.join(docs, f), readFileSync(path.join(docs, f), "utf8").replace(/\n?$/, "\r\n"));      // one kept page whose bytes changed on the way (a line ending, an editor)
  const r = job(m, "2027-01-02T03:30:00Z", { "a.example": { status: 200, body: K0 } }); m = r.main;
  const looks = dayFile(m, "2027-01-02").filter((o) => o.status === 200); const e = ((JSON.parse(readFileSync(path.join(m, "witness-keys-v0", "log", "keys.json"), "utf8")).pages[url] || {})[K]) || {};
  const known = (e.not_named || []).some(([a, b]) => a.slice(0, 10) <= "2027-01-02" && b.slice(0, 10) >= "2027-01-02");
  assert.ok(!looks.length || known, "2027-01-02 is on main with a look that did not find the key, keys.json still ends at " + e.last_seen + "; steps: " + r.ran.join(", "));
});
console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
