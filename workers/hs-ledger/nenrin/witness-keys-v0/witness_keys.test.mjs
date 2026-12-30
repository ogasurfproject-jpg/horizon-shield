// node witness_keys.test.mjs    no network; the signers and the kept records are the real ones of this repository
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, mergeIndex, names, observe, pairsIn, servedKey, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const KEPT = path.join(HERE, "..", "survive-v0", "kept", "objects");
let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok   " + name); };
const raw = (pub) => Buffer.from(pub.export({ format: "jwk" }).x, "base64url"); const fresh = () => raw(generateKeyPairSync("ed25519").publicKey);
const A = fresh(); const B = fresh(); const b64 = (k) => k.toString("base64");
const wire = (k) => Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), k]).toString("base64");
const b58 = (b) => { const X = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let v = BigInt("0x" + b.toString("hex")); let s = ""; while (v) { s = X[Number(v % 58n)] + s; v /= 58n; } return s; };

await t("a page names the key in each usual form, and not another key", () => {
  const forms = { base64: JSON.stringify({ public_key_ed25519_b64: b64(A) }), "base64 without =": JSON.stringify({ k: b64(A).replace("=", "") }), jwk: JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", x: A.toString("base64url") }] }), hex: JSON.stringify({ pubkey: A.toString("hex") }), "hex in capitals": A.toString("hex").toUpperCase(), "a line with =": `key=${b64(A)}\n`, openssh: `ssh-ed25519 ${wire(A)} witness\n`, did: JSON.stringify({ verificationMethod: [{ publicKeyMultibase: "z" + b58(Buffer.concat([Buffer.from([0xed, 1]), A])) }] }) };
  for (const [k, doc] of Object.entries(forms)) { assert.ok(names(doc, b64(A)), k); assert.ok(!names(doc, b64(B)), k); }
  assert.ok(names(`${forms.base64}\n${JSON.stringify({ old: b64(B) })}`, b64(B)), "a page with two keys names both");
});
await t("what only looks like the key is not the key", () => {
  const cut = Buffer.from(A); cut[31] ^= 1; for (const doc of [b64(cut), b64(A).slice(1), `x${b64(A)}`, `${A.toString("hex")}00`, sha256(A), "", "{}"]) assert.ok(!names(doc, b64(A)), doc);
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
  assert.deepEqual(i, { "https://a.example/k": { [b64(A)]: { first_seen: "2026-12-29", last_seen: "2027-01-02", days: 3 }, [b64(B)]: { first_seen: "2027-01-05", last_seen: "2027-01-05", days: 1 } } });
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
    const f = readdirSync(KEPT).find((x) => x.endsWith(".sig.json") && readFileSync(path.join(KEPT, x), "utf8").includes("sencor.ai")); const sig = JSON.parse(readFileSync(path.join(KEPT, f), "utf8")); const run = (pages, ...a) => { writeFileSync(path.join(d, "keys.json"), JSON.stringify({ pages })); return spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--index", path.join(d, "keys.json"), ...a], { encoding: "utf8" }); };
    const rec = path.join(KEPT, f.replace(".sig.json", "")); const page = (a, b) => ({ [sig.key_url]: { [sig.public_key_ed25519_b64]: { first_seen: a, last_seen: b, days: 2 } } });
    let r = run(page("2026-11-01", "2026-12-30"), "--record", rec); assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /^ok    served_then  https:\/\/sencor\.ai\/keys\/witness\.pub  named from 2026-11-01 to 2026-12-30, 2 days  filed 2026-11-09T00:30:33\.790Z in entry 273, Bitcoin block 975121\n$/);
    r = run(page("2026-12-30", "2026-12-30"), "--record", rec + ".sig.json"); assert.equal(r.status, 1); assert.match(r.stdout, /served_later/); assert.equal(run({}, "--record", rec).status, 1);
    r = run(page("2026-10-01", "2026-11-08"), "--record", rec, "--window-days", "0"); assert.equal(r.status, 1, "the record says 8 November and was filed on the 9th, when the key was gone"); assert.match(r.stdout, /served_before/);
    assert.equal(run(page("2026-12-30", "2026-12-30"), "--key-url", sig.key_url, "--key", sig.public_key_ed25519_b64, "--at", "2026-12-30T10:00:00Z").status, 0); assert.equal(run({}, "--record", path.join(d, "keys.json")).status, 2); assert.equal(run({}).status, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
console.log(n + " passed");
