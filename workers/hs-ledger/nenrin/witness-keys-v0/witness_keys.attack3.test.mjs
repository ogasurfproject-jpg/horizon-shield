// node witness_keys.attack3.test.mjs    no network; Y1 to Y18 are the holes found on 2026-12-30 in the third version (witness_keys_3.tar.gz, the reader of page_says.mjs), on which each of them fails.
// Each test says what should hold; a FAIL line is the hole, and its message counts the forms that the reader gets wrong.
// Pages are played by a fetch put in place of the real one, and the time of observe.mjs by a Date put in place of the real one.
// Y13 plays the witnesses job of .github/workflows/issuer-keys.yml as witness_keys.attack2.test.mjs does (if: absent = success(), !cancelled() = run).
// Temporary trees go under $TMPDIR and are left there (nothing here deletes).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexOfDays, mergeIndex, observe, reads, sameDay, servedKey, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const KEPT = path.join(HERE, "..", "survive-v0", "kept");
const YML = process.env.WK_YML || path.join(HERE, "..", "..", "..", "..", ".github", "workflows", "issuer-keys.yml");
let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const pair = () => generateKeyPairSync("ed25519"); const raw = (pub) => Buffer.from(pub.export({ format: "jwk" }).x, "base64url");
const A = raw(pair().publicKey); const B = raw(pair().publicKey); const b64 = (k) => k.toString("base64");
const K = b64(A); const K0 = b64(B); const AT = "2026-12-30T04:24:00Z";
const tmp = (p) => mkdtempSync(path.join(tmpdir(), p));
const said = (doc, key, o = {}) => reads(typeof doc === "string" ? doc : JSON.stringify(doc), key, { at: AT, ...o });
// every page in `docs` says that K0 is no longer in use: none may read as naming it
const noneNames = (docs) => { const wrong = Object.entries(docs).filter(([, d]) => said(d, K0) === "names").map(([k]) => k); assert.deepEqual(wrong, [], wrong.length + " of " + Object.keys(docs).length + " forms read as naming the retired key: " + wrong.join(", ")); };

// ---- 1. reads(): a key the page no longer uses, read as named
await t("Y1 a member that describes the key (label, kid, name, title) does not let through words that end its use, known or not", () => noneNames({
  label_until: { keys: [{ key: K }, { key: K0, label: "signing key until 2026-11-01" }] },
  kid_expires: { keys: [{ key: K }, { key: K0, kid: "expires-2026-11-01" }] },
  name_dead: { keys: [{ key: K }, { key: K0, name: "dead key, do not trust" }] },
  title_expires: { keys: [{ key: K }, { key: K0, title: "Expires 2026-11-01" }] },
  label_unknown_word: { keys: [{ key: K }, { key: K0, label: "abgelöst" }] },
}));
await t("Y2 known words with a day that has passed (used from .. to .., was used in 2025, valid to, an ISO interval, a table column Valid to) do not name the key", () => noneNames({
  description_used_from_to: { keys: [{ key: K }, { key: K0, description: "used from 2025-01-01 to 2026-11-01" }] },
  note_was_used: { keys: [{ key: K }, { key: K0, note: "this key was used in 2025" }] },
  status_valid_to: { keys: [{ key: K }, { key: K0, status: "valid to 2026-11-01" }] },
  valid_iso_interval: { keys: [{ key: K }, { key: K0, valid: "2025-01-01/2026-11-01" }] },
  active_from_to: { keys: [{ key: K }, { key: K0, active: "from 2025-01-01 to 2026-11-01" }] },
  line_valid_from_to: `${K}\n${K0} valid from 2025-01-01 to 2026-11-01\n`,
  line_was_used: `${K} is the key we use\n${K0} was used in 2025\n`,
  html_table_valid_to: `<table><tr><th>Key</th><th>Valid to</th></tr><tr><td>${K0}</td><td>2026-11-01</td></tr><tr><td>${K}</td><td></td></tr></table>`,
  markdown_table_valid_to: `| Key | Valid to |\n|---|---|\n| ${K0} | 2026-11-01 |\n| ${K} | |\n`,
}));
await t("Y3 a member of the key's own object that holds the key after it (replaced_by, superseded_by, successor, next, revoked_by) does not leave the old key named", () => noneNames({
  superseded_by: { keys: [{ key: K0, superseded_by: K }, { key: K }] }, replaced_by: { keys: [{ key: K0, replaced_by: K }, { key: K }] },
  revoked_by: { keys: [{ key: K0, revoked_by: K }, { key: K }] }, successor: { keys: [{ key: K0, successor: K }, { key: K }] }, next: { keys: [{ key: K0, next: K }, { key: K }] },
}));
await t("Y4 a sign that is not a word (Markdown strike-through, a cross, an arrow to the next key) is not read as nothing", () => noneNames({
  markdown_strike: `${K}\n~~${K0}~~\n`, cross: `${K}\n${K0} ✗\n`, arrow: `${K0} → ${K}\n`, ascii_arrow: `${K0} -> ${K}\n`,
}));
await t("Y5 a line that belongs to the key without a colon (the next line, a paragraph after an empty line, li and p, a YAML folded text, a TOML text of many lines) is read", () => noneNames({
  next_line_paren: `${K0}\n(revoked 2026-11-01)\n${K}\n`, next_line_then_label: `${K0}\nRevoked 2026-11-01\nCurrent\n${K}\n`,
  markdown_list_paragraph: `- ${K0}\n\n  Revoked 2026-11-01 after a laptop was lost.\n\n- ${K}\n`,
  html_li_p: `<ul><li><code>${K0}</code><p>Revoked 2026-11-01</p></li><li><code>${K}</code></li></ul>`,
  yaml_folded: `keys:\n  - key: ${K0}\n    note: >\n      revoked 2026-11-01\n  - key: ${K}\n`,
  toml_multiline: `[[keys]]\nkey = "${K0}"\nnote = """\nrevoked 2026-11-01\n"""\n\n[[keys]]\nkey = "${K}"\n`,
}));
await t("Y6 a flag of 0 on the key's own line (a YAML flow map, a TOML inline table, a table column, active = 0) puts the key aside", () => noneNames({
  markdown_table_active_0: `| Key | Active |\n|---|---|\n| ${K0} | 0 |\n| ${K} | 1 |\n`, yaml_flow: `keys:\n  - {key: ${K0}, active: 0}\n  - {key: ${K}, active: 1}\n`,
  toml_inline: `keys = [\n  { key = "${K0}", enabled = 0 },\n  { key = "${K}", enabled = 1 },\n]\n`, line_active_0: `${K}\n${K0} active = 0\n`,
}));
await t("Y7 a sentence of the page that says the key was revoked is not dropped because the key is also in a plain list", () => noneNames({
  note: { keys: [K, K0], note: `${K0} was revoked on 2026-11-01` }, comment: { keys: [K, K0], comment: `${K0} revoked` },
}));
await t("Y8 a heading that puts keys aside is not undone by a short line under it that holds a word of use (Current as of ..)", () => noneNames({
  current_as_of: `## Revoked keys\nCurrent as of 2026-12-30:\n${K0}\n## Keys\n${K}\n`,
}));
await t("Y9 an HTML attribute that says the state (data-status, data-state) is read", () => noneNames({
  li_data_status: `<ul><li data-status="revoked">${K0}</li><li data-status="active">${K}</li></ul>`, tr_data_state: `<table><tr data-state="revoked"><td>${K0}</td></tr><tr data-state="active"><td>${K}</td></tr></table>`,
}));
// ---- 1. reads(): the key in use, read as put aside
await t("Y10 the status line of a retired key does not reach the key in use listed after it (YAML list, key and status lines)", () => {
  const docs = { yaml_list: `keys:\n  - key: ${K0}\n    status: revoked\n  - key: ${K}\n    status: active\n`, lines_with_empty_line: `key: ${K0}\nstatus: revoked\n\nkey: ${K}\nstatus: active\n`, toml: `[[keys]]\nkey = "${K0}"\nstatus = "revoked"\n[[keys]]\nkey = "${K}"\nstatus = "active"\n` };
  const wrong = Object.entries(docs).filter(([, d]) => said(d, K) === "earlier").map(([k]) => k); assert.deepEqual(wrong, [], wrong.length + " of " + Object.keys(docs).length + " forms read the key in use as earlier: " + wrong.join(", "));
});

// ---- 2. READ_BY_HAND.json
const unclearDoc = JSON.stringify({ key: K, tier: "gold" }); const url = "https://a.example/k"; const urlB = "https://b.example/k";
await t("Y11 one bad entry of READ_BY_HAND.json (a key that is not a key, names as a string) does not stop the reading of every other page", async () => {
  const wrong = [];
  for (const [name, entry] of Object.entries({ short_key: { names: [K.slice(0, 40)] }, names_as_string: { names: K } })) {
    const byHand = { [sha256(Buffer.from(unclearDoc))]: entry }; const pages = { [url]: unclearDoc, [urlB]: K0 };
    try { const r = await observe({ pairs: [{ key_url: url, key: K }, { key_url: urlB, key: K0 }], fetch: async (u) => ({ status: 200, body: Buffer.from(pages[u]) }), now: new Date(AT), byHand }); if (!r.observations.find((o) => o.key_url === urlB).names.includes(K0)) wrong.push(name + ": observe, page B"); } catch (e) { wrong.push(name + ": observe throws (" + e.message.slice(0, 30) + ")"); }
    const L = tmp("wk3-hand-"); mkdirSync(path.join(L, "observations")); mkdirSync(path.join(L, "documents")); for (const b of [unclearDoc, K0]) writeFileSync(path.join(L, "documents", sha256(Buffer.from(b))), b);
    writeFileSync(path.join(L, "observations", "2027-01-01.json"), JSON.stringify({ observations: [[url, unclearDoc], [urlB, K0]].map(([u, b]) => ({ key_url: u, fetched_at: "2027-01-01T03:23:00Z", status: 200, document_sha256: sha256(Buffer.from(b)), keys: [u === url ? K : K0] })) }));
    try { const i = indexOfDays(L, [], { byHand }); if (!(i[urlB] && i[urlB][K0] && i[urlB][K0].days === 1)) wrong.push(name + ": indexOfDays, page B"); } catch (e) { wrong.push(name + ": indexOfDays throws"); }
  }
  assert.deepEqual(wrong, [], wrong.join("; "));
});
await t("Y12 a last day of a reading by hand that is not written as a day (2026/11/01) does not make the reading hold for ever", () => {
  assert.notEqual(said(unclearDoc, K, { byHand: { names: [K], until: "2026/11/01" } }), "names", "a reading that ended on 2026-11-01 still names the key on 2026-12-30");
});
await t("Y13 a reading by hand cannot undo a word that the reader knows, also when that word stands in a sentence beside an unknown member", () => {
  const d = { keys: [{ key: K0, tier: "gold" }], note: `${K0} was revoked on 2026-11-01` };
  assert.notEqual(said(d, K0, { byHand: { names: [K0] } }), "names", "the page says the key was revoked, a reading by hand names it");
});

// ---- 3. servedKey()
const look = async (d, status, body, hour = "03:23") => (await observe({ pairs: [{ key_url: url, key: K }], fetch: async () => ({ status, body: Buffer.from(body ?? "") }), now: new Date(d + "T" + hour + ":00Z") })).observations;
const day = (i) => new Date(Date.UTC(2027, 0, 1) + i * 864e5).toISOString().slice(0, 10);
await t("Y14 a page that answered 200 with more than 64 KB and without the key is not a day on which nobody looked", async () => {
  let i = {}; for (let d = 0; d < 5; d++) i = mergeIndex(i, await look(day(d), 200, K)); i = mergeIndex(i, await look(day(5), 200, "x".repeat(70000)));
  const codes = [5, 6, 7, 8, 9].map((d) => servedKey({ index: i, key_url: url, key: K, at: day(d) + "T12:00:00Z" }).code); const yes = codes.filter((c) => c === "served_then").length;
  assert.equal(yes, 0, yes + " of 5 records filed after the page lost the key are served_then: " + codes.join(", "));
});
await t("Y15 a 404 of the same day as a sight is kept by sameDay, so a record between them is not served_then", async () => {
  const ok = await look(day(3), 200, K); const gone = await look(day(3), 404, "", "09:00"); const kept = [sameDay(ok, gone), sameDay(gone, ok)].map((x) => x.map((o) => o.status).join("+"));
  let i = {}; for (let d = 0; d < 3; d++) i = mergeIndex(i, await look(day(d), 200, K)); i = mergeIndex(i, sameDay(await look(day(3), 404, ""), await look(day(3), 200, K, "09:00"))); i = mergeIndex(i, await look(day(4), 200, K));
  const c = servedKey({ index: i, key_url: url, key: K, at: day(3) + "T05:00:00Z" }).code;
  assert.ok(kept.every((x) => x.includes("404")) && c !== "served_then", "sameDay keeps " + kept.join(" and ") + "; a record at 05:00 after the 404 at 03:23 is " + c);
});
await t("Y16 a 403 (a refusal, not in the README's list of 404, 410, 401 and a move) does not turn two days of records into no_page_then", async () => {
  let i = {}; for (let d = 0; d < 30; d++) i = mergeIndex(i, await look(day(d), d === 15 ? 403 : 200, d === 15 ? "" : K));
  let hit = 0; for (let h = 0; h < 30 * 24; h++) { const at = new Date(Date.UTC(2027, 0, 1) + h * 36e5).toISOString().replace(/\.\d{3}Z$/, "Z"); if (servedKey({ index: i, key_url: url, key: K, at }).code === "no_page_then") hit++; }
  assert.equal(hit, 0, "one 403 makes " + hit + " hourly records of 720 no_page_then");
});

// ---- 4. indexOfDays()
await t("Y17 one day file that cannot be read (cut short, a row without its time) does not stop the index of every page", () => {
  const wrong = [];
  for (const [name, text] of Object.entries({ cut_short: "{\"observations\": [", no_time: JSON.stringify({ observations: [{ key_url: "https://x.example/k", status: 0 }] }) })) {
    const L = tmp("wk3-day-"); mkdirSync(path.join(L, "observations")); mkdirSync(path.join(L, "documents")); const b = Buffer.from(K0); writeFileSync(path.join(L, "documents", sha256(b)), b);
    writeFileSync(path.join(L, "observations", "2027-01-01.json"), JSON.stringify({ observations: [{ key_url: urlB, fetched_at: "2027-01-01T03:23:00Z", status: 200, document_sha256: sha256(b), keys: [K0] }] }));
    writeFileSync(path.join(L, "observations", "2027-01-02.json"), text); const problems = [];
    try { const i = indexOfDays(L, [], { byHand: {}, problems }); if (!(i[urlB] && i[urlB][K0] && i[urlB][K0].days === 1) || !problems.length) wrong.push(name + ": page B lost or nothing said"); } catch (e) { wrong.push(name + ": throws (" + e.message.slice(0, 40) + ")"); }
  }
  assert.deepEqual(wrong, [], wrong.join("; "));
});

// ---- 5. the witnesses job: a bad READ_BY_HAND.json costs the bytes of the day
const jobSteps = () => { const y = readFileSync(YML, "utf8"); const j = y.slice(y.indexOf("\n  witnesses:")); const s = j.slice(j.indexOf("\n    steps:")); return s.split(/\n {6}- /).slice(1).map((c) => ({ text: c, if: (c.match(/^\s*if: (.*)$/m) || [])[1] })); };
const runsNow = (cond, failed) => (cond === undefined ? !failed : /!cancelled\(\)|always\(\)/.test(cond) ? true : /failure\(\)/.test(cond) ? failed : !failed);
const stubDate = (d) => { const p = path.join(d, "stub.mjs"); writeFileSync(p, `const P = JSON.parse(process.env.WK_PAGES); const R = Date; const T = R.parse(process.env.WK_NOW);
globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } };
globalThis.fetch = async (u) => { const x = P[new URL(u).hostname]; if (!x) throw new TypeError("fetch failed"); return new Response(x.body ?? "", { status: x.status }); };\n`); return p; };
const makeMain = (pairs, hand) => {
  const m = tmp("wk3-main-"); const W = path.join(m, "witness-keys-v0"); mkdirSync(W); for (const f of ["witness_keys.mjs", "page_says.mjs", "check.mjs", "observe.mjs", "witness_keys.test.mjs", "LEAVE_OUT.json", "READ_BY_HAND.json"]) copyFileSync(path.join(HERE, f), path.join(W, f));
  if (hand !== undefined) writeFileSync(path.join(W, "READ_BY_HAND.json"), hand);
  mkdirSync(path.join(m, "survive-v0")); symlinkSync(KEPT, path.join(m, "survive-v0", "kept")); mkdirSync(path.join(m, "small", "objects"), { recursive: true });
  for (const [u, k] of pairs) { const b = JSON.stringify({ key_url: u, public_key_ed25519_b64: k }); writeFileSync(path.join(m, "small", "objects", sha256(b) + ".sig.json"), b); }
  return m;
};
const job = (main, now, pages) => {
  const ws = tmp("wk3-ws-"); cpSync(main, ws, { recursive: true, verbatimSymlinks: true }); const W = path.join(ws, "witness-keys-v0"); const F = path.join(W, "log", "observations", now.slice(0, 10) + ".json"); const stub = stubDate(ws);
  let failed = false; let recorded = false; const ran = [];
  for (const st of jobSteps()) {
    if (!runsNow(st.if, failed)) continue; let status = 0;
    if (st.text.includes("witness_keys.test.mjs")) status = spawnSync(process.execPath, [path.join(W, "witness_keys.test.mjs")], { encoding: "utf8" }).status;
    else if (st.text.includes("observe.mjs")) status = spawnSync(process.execPath, ["--import", "file://" + stub, path.join(W, "observe.mjs"), "--kept", path.join(ws, "small"), "--out", path.join(W, "log"), ...(failed && /steps\.test\.outcome != 'success' && '--bytes-only'/.test(st.text) ? ["--bytes-only"] : [])], { encoding: "utf8", env: { ...process.env, WK_PAGES: JSON.stringify(pages), WK_NOW: now } }).status;
    else if (st.text.includes("ots stamp")) { if (existsSync(F) && !existsSync(F + ".ots")) writeFileSync(F + ".ots", "played stamp\n"); }
    else if (st.text.includes("git commit")) recorded = true;
    ran.push(st.text.split("\n")[0].slice(0, 24) + "=" + status); if (status !== 0) failed = true;
  }
  return { main: recorded ? ws : main, ran };
};
await t("Y18 issuer-keys.yml: a READ_BY_HAND.json that cannot be used (a bad key in one entry, or not JSON) does not cost the bytes of the day", () => {
  const doc = JSON.stringify({ key: K, tier: "gold" }); const wrong = [];
  for (const [name, hand] of Object.entries({ bad_key_in_one_entry: JSON.stringify({ [sha256(Buffer.from(doc))]: { names: ["notakey"] } }), not_json: "{\n  \"x\": " })) {
    const m = makeMain([["https://a.example/k", K], ["https://b.example/k", K0]], hand); const r = job(m, "2027-01-01T03:30:00Z", { "a.example": { status: 200, body: doc }, "b.example": { status: 200, body: K0 } });
    const docs = path.join(r.main, "witness-keys-v0", "log", "documents"); const kept = existsSync(docs) ? readdirSync(docs).length : 0;
    if (kept < 2) wrong.push(name + ": " + kept + " of 2 pages kept on main (steps: " + r.ran.join(", ") + ")");
  }
  assert.deepEqual(wrong, [], wrong.join("; "));
});

// ---- 6. closed on the way
await t("Y19 READ_BY_HAND.json in this repository: every entry is about a page on file, says what was read and why, and is needed", () => {
  const hand = JSON.parse(readFileSync(path.join(HERE, "READ_BY_HAND.json"), "utf8")); assert.ok(Object.keys(hand).length >= 9);
  for (const [h, e] of Object.entries(hand)) {
    const b = readFileSync(path.join(HERE, "log", "documents", h)); assert.equal(sha256(b), h); assert.ok(e.why && e.why.length > 20 && /^\d{4}-\d\d-\d\d$/.test(e.read_on), h); assert.ok((e.names || []).length + (e.earlier || []).length > 0, h);
    for (const key_url of [].concat(e.key_url)) for (const m of ["names", "earlier"]) for (const k of e[m] || []) { assert.equal(reads(b.toString("utf8"), k, { key_url, at: e.read_on + "T12:00:00Z" }), "unclear", h); assert.equal(reads(b.toString("utf8"), k, { key_url, at: e.read_on + "T12:00:00Z", byHand: e }), m, h); }
  }
});

console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
