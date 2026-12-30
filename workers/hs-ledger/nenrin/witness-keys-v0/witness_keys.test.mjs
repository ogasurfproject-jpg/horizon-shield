// node witness_keys.test.mjs    no network; the signers and the kept records are the real ones of this repository
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, indexOfDays, mergeIndex, names, observe, pairsIn, reads, sameDay, servedKey, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const KEPT = path.join(HERE, "..", "survive-v0", "kept", "objects");
let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok   " + name); };
const raw = (pub) => Buffer.from(pub.export({ format: "jwk" }).x, "base64url"); const fresh = () => raw(generateKeyPairSync("ed25519").publicKey);
const A = fresh(); const B = fresh(); const b64 = (k) => k.toString("base64");
const wire = (k) => Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), k]).toString("base64");
const b58 = (b) => { const X = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let v = BigInt("0x" + b.toString("hex")); let s = ""; while (v) { s = X[Number(v % 58n)] + s; v /= 58n; } return s; };

await t("a page names the key in each usual form, and not another key", () => {
  const forms = { base64: JSON.stringify({ public_key_ed25519_b64: b64(A) }), "base64 without =": JSON.stringify({ k: b64(A).replace("=", "") }), jwk: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", x: A.toString("base64url") }] }), hex: JSON.stringify({ pubkey: A.toString("hex") }), "hex in capitals": A.toString("hex").toUpperCase(), "a line with =": `key=${b64(A)}\n`, openssh: `ssh-ed25519 ${wire(A)} witness\n`, pem: `-----BEGIN PUBLIC KEY-----\n${Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), A]).toString("base64")}\n-----END PUBLIC KEY-----\n`, "a member name": JSON.stringify({ keys: { [b64(A)]: { use: "witness" } } }), html: `<html><meta name="witness-key" content="${b64(A)}"><p>Hello</p></html>`, did: JSON.stringify({ verificationMethod: [{ publicKeyMultibase: "z" + b58(Buffer.concat([Buffer.from([0xed, 1]), A])) }] }) };
  for (const [k, doc] of Object.entries(forms)) { assert.ok(names(doc, b64(A)), k); assert.ok(!names(doc, b64(B)), k); }
  assert.ok(names(`${forms.base64}\n${JSON.stringify({ second: b64(B) })}`, b64(B)), "a page with two keys names both"); assert.ok(names(JSON.stringify([b64(A), b64(B)]), b64(B)));
});
await t("what only looks like the key is not the key", () => {
  const cut = Buffer.from(A); cut[31] ^= 1; for (const doc of [b64(cut), b64(A).slice(1), `x${b64(A)}`, `${A.toString("hex")}00`, sha256(A), "", "{}"]) assert.ok(!names(doc, b64(A)), doc);
  const w = Buffer.from(wire(A), "base64"); w[18] = 33; assert.ok(!names(`ssh-ed25519 ${w.toString("base64")}`, b64(A)), "an OpenSSH word that gives another length");
  for (const u of ["https://e.example/?k=" + encodeURIComponent(b64(A)), "https://e.example/" + encodeURIComponent(encodeURIComponent(b64(A))), "https://e.example/" + A.toString("hex").toUpperCase(), "https://e.example/z" + b58(Buffer.concat([Buffer.from([0xed, 1]), A]))]) assert.equal(reads(JSON.stringify({ key: b64(A) }), b64(A), { key_url: u }), "in_address", u); assert.equal(reads(b64(A), b64(A), { key_url: "https://e.example/" + b64(B) }), "names");
  assert.throws(() => names("x", "not a key"), /not an Ed25519/);
});
await t("signers are read from records of any shape, once each; no key, no https or a password in the address: not a signer", () => {
  const p = pairsIn([{ witness: { key_url: "https://a.example/k", public_key_ed25519_b64: b64(A) } }, [{ x: [{ key_url: "https://a.example/k", public_key_ed25519_b64: b64(A).replace("=", "") }] }], { key_url: "https://a.example/k", public_key_ed25519_b64: b64(B) }, { key_url: "http://b.example/k", public_key_ed25519_b64: b64(A) }, { key_url: "https://u:p@b.example/k", public_key_ed25519_b64: b64(A) }, { key_url: "https://u@b.example/k", public_key_ed25519_b64: b64(A) }, { key_url: "https://c.example/k" }, { key_url: "https://c.example/k", public_key_ed25519_b64: "AAAA" }, null, 3]);
  assert.deepEqual(p.map((x) => x.key_url), ["https://a.example/k", "https://a.example/k"]); assert.deepEqual(new Set(p.map((x) => x.key)), new Set([b64(A), b64(B)]));
  assert.deepEqual(pairsIn([{ key_url: "https://a.example/k", public_key_ed25519_b64: b64(A) }, { key_url: "https://a.example/k2", public_key_ed25519_b64: b64(A) }], ["https://a.example/k"]).map((x) => x.key_url), ["https://a.example/k2"], "a page whose owner asked to be left out");
});
await t("the kept copy of the ledger names its signers", () => {
  const objects = []; for (const f of readdirSync(KEPT)) { try { objects.push(JSON.parse(readFileSync(path.join(KEPT, f), "utf8"))); } catch { /* not JSON */ } }
  const p = pairsIn(objects); assert.ok(new Set(p.map((x) => x.key_url)).size >= 10, String(p.length)); assert.ok(p.some((x) => x.key_url === "https://sencor.ai/keys/witness.pub"));
});
const pairs = [{ key_url: "https://a.example/k", key: b64(A) }, { key_url: "https://a.example/k", key: b64(B) }, { key_url: "https://gone.example/k", key: b64(A) }, { key_url: "https://down.example/k", key: b64(A) }, { key_url: "https://long.example/k", key: b64(A) }];
const site = (doc) => async (u) => { const h = new URL(u).hostname; return h === "a.example" ? { status: 200, body: Buffer.from(doc) } : h === "gone.example" ? { status: 404, body: Buffer.from(b64(A)) } : h === "down.example" ? { status: 0, body: Buffer.alloc(0) } : { status: 200, body: Buffer.alloc(MAX_BYTES + 1, 65) }; };
await t("one look: each page once, the bytes under their digest, and a page that fails names nothing", async () => {
  let asked = 0; const f = site(JSON.stringify({ k: b64(A) })); const { observations: o, raw: r } = await observe({ pairs, fetch: (u) => { asked++; return f(u); }, now: new Date("2026-12-30T03:30:00.123Z") });
  assert.equal(asked, 4); assert.deepEqual(o[0], { key_url: "https://a.example/k", fetched_at: "2026-12-30T03:30:00Z", status: 200, document_sha256: sha256(Buffer.from(JSON.stringify({ k: b64(A) }))), names: [b64(A)], does_not_name: [b64(B)] });
  assert.deepEqual(o.slice(1).map((x) => [x.status, x.error, x.names]), [[404, "status", undefined], [0, "no_answer", undefined], [200, "too_long", undefined]]); assert.deepEqual(Object.keys(r), [o[0].document_sha256]);
});
await t("the index counts days, not looks, in whatever order they come", async () => {
  const day = async (d, doc) => (await observe({ pairs, fetch: site(doc), now: new Date(d + "T03:30:00Z") })).observations; const doc = JSON.stringify({ k: b64(A) }); let i = {};
  for (const d of ["2026-12-30", "2026-12-30", "2027-01-02", "2026-12-29"]) i = mergeIndex(i, await day(d, doc)); i = mergeIndex(i, await day("2027-01-05", JSON.stringify({ k: b64(B) })));
  assert.deepEqual(i, { "https://a.example/k": { [b64(A)]: { first_seen: "2026-12-29", last_seen: "2027-01-02", days: 3, seen: [["2026-12-29T03:30:00Z", "2026-12-30T03:30:00Z"], ["2027-01-02T03:30:00Z", "2027-01-02T03:30:00Z"]], not_named: [["2027-01-05T03:30:00Z", "2027-01-05T03:30:00Z"]] },
    [b64(B)]: { first_seen: "2027-01-05", last_seen: "2027-01-05", days: 1, seen: [["2027-01-05T03:30:00Z", "2027-01-05T03:30:00Z"]], not_named: [["2026-12-29T03:30:00Z", "2026-12-30T03:30:00Z"], ["2027-01-02T03:30:00Z", "2027-01-02T03:30:00Z"]] } } });
});
const index = { "https://a.example/k": { [b64(A)]: { first_seen: "2026-12-30", last_seen: "2027-02-01", days: 30 } } };
await t("the reader's question: then, later, before, never", () => {
  const ask = (at, key = b64(A), key_url = "https://a.example/k", windowDays) => servedKey({ index, key_url, key, at, ...(windowDays === undefined ? {} : { windowDays }) }).code;
  assert.equal(ask("2026-12-30T00:00:00Z"), "served_then"); assert.equal(ask("2027-02-08T23:59:59Z"), "served_then"); assert.equal(ask("2027-02-09T00:00:01Z"), "served_before"); assert.equal(ask("2027-02-02T00:00:00Z", b64(A), undefined, 0), "served_before");
  assert.equal(ask("2026-12-29T23:59:59Z"), "served_later"); assert.equal(ask("2027-01-01T00:00:00Z", b64(B)), "never_seen"); assert.equal(ask("2027-01-01T00:00:00Z", b64(A), "https://b.example/k"), "never_seen"); assert.equal(ask("soon"), "at_not_a_time");
  assert.equal(ask("2027-01-01T00:00:00Z", A.toString("hex")), "served_then", "the key may be written another way");
});
await t("check.mjs: a kept record is looked up by the time of its ledger entry, not by the time it gives; exit 0, 1 and 2", () => {
  const d = mkdtempSync(path.join(tmpdir(), "wk-")); try {
    const f = "79d5ad6e4364c638f3179d467b7176afe749ef4faa1d8cff4238f1b777ca2639.sig.json"; const sig = JSON.parse(readFileSync(path.join(KEPT, f), "utf8")); const run = (pages, ...a) => { writeFileSync(path.join(d, "keys.json"), JSON.stringify({ pages })); return spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--index", path.join(d, "keys.json"), ...a], { encoding: "utf8" }); };
    const rec = path.join(KEPT, f.replace(".sig.json", "")); const page = (a, b) => ({ [sig.key_url]: { [sig.public_key_ed25519_b64]: { first_seen: a, last_seen: b, days: 2 } } });
    let r = run(page("2026-11-01", "2026-12-30"), "--record", rec); assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /^ok    served_then  https:\/\/sencor\.ai\/keys\/witness\.pub  named from 2026-11-01 to 2026-12-30, 2 days  filed 2026-11-09T00:30:33\.790Z in entry 273, Bitcoin block 975121\n$/);
    r = run(page("2026-12-30", "2026-12-30"), "--record", rec + ".sig.json"); assert.equal(r.status, 1); assert.match(r.stdout, /served_later/); assert.equal(run({}, "--record", rec).status, 1);
    r = run(page("2026-10-01", "2026-11-08"), "--record", rec, "--window-days", "0"); assert.equal(r.status, 1, "the record says 8 November and was filed on the 9th, when the key was gone"); assert.match(r.stdout, /served_before/);
    assert.equal(run(page("2026-12-30", "2026-12-30"), "--key-url", sig.key_url, "--key", sig.public_key_ed25519_b64, "--at", "2026-12-30T10:00:00Z").status, 0); assert.equal(run({}, "--record", path.join(d, "keys.json")).status, 2); assert.equal(run({}).status, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
// ---- 2026-12-30, second version: what a page says of a key it no longer uses, and what the days between two sights say
await t("a key that the page puts aside is an earlier key, not one it names", () => {
  const old = { public_key_ed25519_b64: b64(B) }; const cur = { public_key_ed25519_b64: b64(A) }; const is = (doc, k, at = "2026-12-30T04:24:00Z") => reads(typeof doc === "string" ? doc : JSON.stringify(doc), b64(k), { at });
  for (const doc of [{ ...cur, earlier_keys: [{ ...old, retired_at: "2026-09-18T03:00:00Z" }] }, { ...cur, previous: b64(B) }, { ...cur, revokedKeys: { "2026": old } }, { keys: [cur, { ...old, status: "retired" }] }, { keys: [cur, { ...old, revoked: true }] }, { keys: [cur, { ...old, active: false }] }, { keys: [cur, { ...old, retiredAt: 1790000000 }] },
    { keys: [cur, { ...old, not_after: "2026-12-29" }] }, { keys: { [b64(A)]: { state: "active" }, [b64(B)]: { state: "superseded" } } }, { keys: { [b64(A)]: "active", [b64(B)]: "revoked" } }, { keys: [cur, old], revoked: [old] }, { ...cur, note: "until 18 September 2026 the old key " + b64(B) + " was here" }, { keys: [cur, { ...old, revocation_reason: "lost laptop" }] },
    `ssh-ed25519 ${wire(A)} witness\n# old keys\nssh-ed25519 ${wire(B)} witness\n`, `ssh-ed25519 ${wire(A)} witness\nssh-ed25519 ${wire(B)} witness, no longer in use\n`, `<h2>Current</h2><p>${b64(A)}</p><h2>Revoked</h2><p>${b64(B)}</p>`, `いまの鍵\n${b64(A)}\n失効した鍵\n${b64(B)}\n`, { "鍵": b64(A), "旧鍵": b64(B) }, { keys: [cur, { ...old, "失効": true }] }, { keys: [cur, { ...old, status: "widerrufen" }] }, { claves: [b64(A)], claves_anteriores: [b64(B)] }]) { const d = JSON.stringify(doc); assert.equal(is(doc, B), "earlier", d); assert.equal(is(doc, A), "names", d); }
});
await t("and a key in use is not put aside by a word that is not about it", () => {
  const cur = { public_key_ed25519_b64: b64(A) }; const at = "2026-12-30T04:24:00Z";
  for (const doc of [{ ...cur, retired_at: null, revoked_at: null, compromised_from: null, reason: null, status: "active" }, { ...cur, revoked: false, previous: null }, { ...cur, retired_at: "2027-12-01" }, { ...cur, valid_until: "2026-12-30" }, { ...cur, expires_at: "2027-01-01T00:00:00Z", rotated_at: "2026-12-01" }, { ...cur, previous: "https://a.example/keys/2025.json", revocation: "https://a.example/revoked" }, { ...cur, supersedes: "witness-2025" },
    { ...cur, earlier_keys: [], earlier_keys_are: "Keys this page named before, with the last day of each." }, { keys: [{ status: "retired", public_key_ed25519_b64: b64(B), replaced_by: b64(A) }, cur] }, { ...cur, not_revoked: true }, { non_revoked_keys: [cur] }, { ...cur, status: "never revoked" }, { ...cur, "失効": false }, `この鍵は失効していません\n${b64(A)}\n`, `This page was made when the old one of the year before last was taken down\n${b64(A)}\n`, { ...cur, what_this_is: "It replaced an old key in 2026." }, `# witness key, replaces the one of 2025, which is revoked. Ask us for the old one if you need it for a record.\nssh-ed25519 ${wire(A)} witness\n`,
    { verificationMethod: [{ type: "Ed25519VerificationKey2020", publicKeyMultibase: "z" + b58(Buffer.concat([Buffer.from([0xed, 1]), A])) }], keyAgreement: [{ type: "X25519KeyAgreementKey2020", publicKeyMultibase: "z" + b58(Buffer.concat([Buffer.from([0xec, 1]), B])) }] }]) assert.equal(reads(typeof doc === "string" ? doc : JSON.stringify(doc), b64(A), { at }), "names", JSON.stringify(doc));
  for (const doc of [{ kty: "EC", crv: "P-256", x: A.toString("base64url"), y: B.toString("base64url") }, { keys: [{ kty: "OKP", crv: "X25519", x: A.toString("base64url") }] }, { x25519: b64(A) }, { use: "enc", key: b64(A) }]) assert.equal(reads(JSON.stringify(doc), b64(A), { at }), "no", JSON.stringify(doc));
});
await t("the days of two looks say what can be said of the days between them", async () => {
  const at = async (time, doc) => (await observe({ pairs, fetch: site(JSON.stringify(doc)), now: new Date(time) })).observations; const inUse = { k: b64(A) }; const other = { k: b64(B) }; const asEarlier = { k: b64(B), earlier: [b64(A)] };
  const day = (d, doc) => at(`2027-01-${String(d).padStart(2, "0")}T04:24:00Z`, doc); const build = async (days) => { let i = {}; for (const [d, doc] of days) i = mergeIndex(i, await day(d, doc)); return i; };
  const ask = (i, time) => servedKey({ index: i, key_url: "https://a.example/k", key: b64(A), at: time });
  let i = await build([[1, inUse], [2, inUse], [3, other], [4, other], [6, inUse], [7, inUse], [8, asEarlier]]);
  assert.equal(ask(i, "2027-01-01T04:23:59Z").code, "served_later"); assert.equal(ask(i, "2027-01-01T04:24:00Z").code, "served_then"); assert.equal(ask(i, "2027-01-02T04:00:00Z").code, "served_then"); assert.equal(ask(i, "2027-01-02T12:00:00Z").code, "changed_around_then"); assert.equal(ask(i, "2027-01-03T12:00:00Z").code, "served_before");
  const twice = mergeIndex(i, await at("2027-01-01T02:00:00Z", inUse)); assert.equal(ask(twice, "2027-01-01T03:00:00Z").code, "served_then", "an earlier look of the same day counts"); assert.equal(twice["https://a.example/k"][b64(A)].days, 4);
  assert.equal(ask(i, "2027-01-05T12:00:00Z").code, "served_before"); assert.equal(ask(i, "2027-01-07T04:23:00Z").code, "served_then"); assert.equal(ask(i, "2027-01-07T05:00:00Z").code, "changed_around_then"); assert.equal(ask(i, "2027-01-08T12:00:00Z").code, "served_before"); assert.equal(ask(i, "2027-03-01T00:00:00Z").code, "served_before");
  i = await build([[1, asEarlier], [2, asEarlier]]); assert.equal(ask(i, "2027-01-02T12:00:00Z").code, "named_as_earlier"); i = await build([[1, other]]); assert.equal(ask(i, "2027-01-02T12:00:00Z").code, "never_seen");
  i = await build([[1, inUse], [31, inUse]]); const r = ask(i, "2027-01-15T00:00:00Z"); assert.equal(r.code, "served_then"); assert.equal(r.nobody_looked_days, 30, "a long time without a look is said"); assert.equal(ask(await build([[1, inUse], [2, inUse], [3, inUse]]), "2027-01-02T12:00:00Z").nobody_looked_days, undefined);
  for (const time of ["2027-01-02", "2027-01-02T12:00:00", "2027-01-02 12:00:00Z", "2027-13-02T12:00:00Z"]) assert.equal(ask(i, time).code, "at_not_a_time", time); assert.equal(ask(i, "2027-01-15T09:00:00+09:00").code, "served_then"); assert.equal(servedKey({ index: i, key_url: "https://a.example/k", key: b64(A), at: "2027-01-15T00:00:00Z", windowDays: NaN }).ok, false);
});
await t("one page more than there is time for is written down as not asked, and a fetch that throws as no answer", async () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ key_url: `https://h${i}.example/k`, key: b64(A) })); let r = await observe({ pairs: many, fetch: async () => { throw new Error("x"); }, budgetMs: 0 }); assert.deepEqual(r.observations.map((x) => x.error), Array(5).fill("not_asked"));
  r = await observe({ pairs: many, fetch: async () => { throw new Error("x"); } }); assert.deepEqual(r.observations.map((x) => [x.status, x.error]), Array(5).fill([0, "no_answer"])); r = await observe({ pairs: many.slice(0, 1), fetch: async () => ({ status: 308, body: Buffer.alloc(0), moved_to: "https://n.example/k" }) }); assert.deepEqual([r.observations[0].error, r.observations[0].moved_to], ["status", "https://n.example/k"]);
});
await t("two looks of a day: an answer is kept, the same bytes are not written twice, and other bytes stand beside the first", () => {
  const o = (key_url, time, more) => ({ key_url, fetched_at: "2027-01-01T" + time + ":00Z", ...more }); const a1 = o("https://a.example/k", "04:24", { status: 200, document_sha256: "aa", names: [b64(A)], does_not_name: [] }); const b0 = o("https://b.example/k", "04:24", { status: 0, error: "no_answer" });
  const b1 = o("https://b.example/k", "09:00", { status: 200, document_sha256: "bb", names: [], does_not_name: [b64(A)] }); const a2 = o("https://a.example/k", "09:00", { status: 200, document_sha256: "a2", names: [], does_not_name: [b64(A)] });
  assert.deepEqual(sameDay([a1, b0], [o("https://a.example/k", "09:00", { status: 0, error: "no_answer" }), b1]), [a1, b1]); assert.deepEqual(sameDay([a1, b0], [{ ...a1, fetched_at: "2027-01-01T09:00:00Z" }, b0]), [a1, b0]); assert.deepEqual(sameDay([a1], [a2]), [a1, a2]);
  const i = mergeIndex({}, sameDay([a1], [a2])); assert.equal(servedKey({ index: i, key_url: a1.key_url, key: b64(A), at: "2027-01-01T12:00:00Z" }).code, "served_before"); assert.equal(servedKey({ index: i, key_url: a1.key_url, key: b64(A), at: "2027-01-01T06:00:00Z" }).code, "changed_around_then");
});
await t("the index is read again from the kept pages: a new pair is looked up in the old days, a word in the day's file is not believed, and bytes that are not those of their name stop it", () => {
  const d = mkdtempSync(path.join(tmpdir(), "wk-")); try {
    for (const x of ["observations", "documents"]) mkdirSync(path.join(d, x)); const doc = JSON.stringify({ k: b64(A), revoked: [b64(B)] }); const h = sha256(doc); const u = "https://a.example/k"; writeFileSync(path.join(d, "documents", h), doc);
    const file = (rows) => writeFileSync(path.join(d, "observations", "2027-01-01.json"), JSON.stringify({ observations: rows })); const row = { key_url: u, fetched_at: "2027-01-01T04:24:00Z", status: 200, document_sha256: h, names: [b64(B)], does_not_name: [] };
    file([row]); const i = indexOfDays(d, [{ key_url: u, key: b64(A) }, { key_url: "https://b.example/k", key: b64(A) }]); assert.deepEqual(Object.keys(i), [u]); assert.equal(i[u][b64(A)].days, 1); assert.deepEqual([i[u][b64(B)].days, i[u][b64(B)].earlier.length], [0, 1]); assert.deepEqual(indexOfDays(path.join(d, "none")), {});
    file([{ ...row, fetched_at: "2027-01-02T04:24:00Z" }]); assert.throws(() => indexOfDays(d), /another day/); file([row]); writeFileSync(path.join(d, "documents", h), doc + " "); assert.throws(() => indexOfDays(d), /not those of the name/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
await t("check.mjs: the signature is part of the question, and a question that cannot be read is not answered", () => {
  const d = mkdtempSync(path.join(tmpdir(), "wk-")); try {
    const O = (h) => path.join(KEPT, h); const run = (...a) => spawnSync(process.execPath, [path.join(HERE, "check.mjs"), ...a], { encoding: "utf8" }); const ix = path.join(d, "keys.json"); const say = (pages) => writeFileSync(ix, JSON.stringify({ pages })); const day = { first_seen: "2026-08-01", last_seen: "2026-12-30", days: 100 };
    const contract = O("14474983d760126e1a918ab1cd9f750985f7ee7c97a1c0c235bf450f7718f9f8"); const parties = JSON.parse(readFileSync(contract, "utf8")).parties; say(Object.fromEntries(parties.map((p) => [p.key_url, { [p.public_key_ed25519_b64]: day }])));
    let r = run("--index", ix, "--record", contract); assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(r.stdout.match(/^ok    served_then/gm).length, 2, "both parties of a contract signed it");
    r = run("--index", ix, "--record", O("650c9474e64b" + readdirSync(KEPT).find((x) => x.startsWith("650c9474e64b")).slice(12, 64))); assert.equal(r.status, 1); assert.match(r.stdout, /^no    signature_not_kept  https:\/\/gate\.horizonshield\.dev\/keys\/witness\.json/);
    const h = "79d5ad6e4364c638f3179d467b7176afe749ef4faa1d8cff4238f1b777ca2639"; const sig = JSON.parse(readFileSync(O(h + ".sig.json"), "utf8")); for (const x of ["ledger", "objects"]) mkdirSync(path.join(d, x)); writeFileSync(path.join(d, "ledger", "1.json"), JSON.stringify({ n: 1, created_at: "2026-12-01T00:00:00Z", records: [h] })); writeFileSync(path.join(d, "objects", h), readFileSync(O(h)));
    // a contract under a name that the ledger lists for something else, and a contract whose signature is not one
    const c = readFileSync(contract); writeFileSync(path.join(d, "ledger", "2.json"), JSON.stringify({ n: 2, created_at: "2026-10-01T00:00:00Z", records: ["ab".repeat(32), path.basename(contract)] })); writeFileSync(path.join(d, "objects", "ab".repeat(32)), c); r = run("--index", ix, "--record", path.join(d, "objects", "ab".repeat(32))); assert.equal(r.status, 2, r.stdout); assert.match(r.stderr, /not the record of this name/);
    const forged = JSON.parse(c); forged.signatures[0].signature = forged.signatures[1].signature; writeFileSync(path.join(d, "objects", path.basename(contract)), JSON.stringify(forged)); r = run("--index", ix, "--record", path.join(d, "objects", path.basename(contract))); assert.equal(r.status, 1); assert.match(r.stdout, /signature_does_not_hold/); assert.match(r.stdout, /served_then/);
    const other = b64(B); writeFileSync(path.join(d, "objects", h + ".sig.json"), JSON.stringify({ ...sig, public_key_ed25519_b64: other })); say({ [sig.key_url]: { [other]: day } }); r = run("--index", ix, "--record", path.join(d, "objects", h)); assert.equal(r.status, 1, "somebody else's key beside a true signature"); assert.match(r.stdout, /signature_does_not_hold/);
    const q = ["--key-url", sig.key_url, "--key", other, "--at", "2026-12-01T00:00:00Z"]; assert.equal(run("--index", ix, ...q).status, 0); for (const bad of [["--windowdays", "3"], ["--window-days"], ["--window-days", "-1"], ["--window-days", "1.5"], ["--index", ix]]) assert.equal(run("--index", ix, ...q, ...bad).status, 2, bad.join(" ")); assert.equal(run("--index", path.join(d, "no.json"), ...q).status, 2); assert.equal(run("--index", ix, ...q.slice(0, 5), "2026-12-01").status, 2); assert.equal(run("--index", ix, "--key-url", sig.key_url, "--key", "x", "--at", "2026-12-01T00:00:00Z").status, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
console.log(n + " passed");
