// node witness_keys.attack.test.mjs    no network; W1 to W16 are the holes found on 2026-12-30 in the version of that morning, on which each of them fails.
// The behaviour of a page (slow, moved, cut off) is played by a fetch put in place of the real one, because the sandbox shuts 127.0.0.1 too.
// Temporary trees go under $TMPDIR and are left there (nothing here deletes).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { indexOfDays, mergeIndex, names, observe, pairsIn, servedKey, sha256 } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)); const KEPT = path.join(HERE, "..", "survive-v0", "kept", "objects");
let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const raw = (pub) => Buffer.from(pub.export({ format: "jwk" }).x, "base64url"); const fresh = () => raw(generateKeyPairSync("ed25519").publicKey);
const A = fresh(); const B = fresh(); const b64 = (k) => k.toString("base64");
const b58 = (b) => { const X = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; let v = BigInt("0x" + b.toString("hex")); let s = ""; while (v) { s = X[Number(v % 58n)] + s; v /= 58n; } return s; };
const tmp = (p) => mkdtempSync(path.join(tmpdir(), p));
const url = "https://a.example/k";
const page = (doc) => async () => ({ status: 200, body: Buffer.from(doc) });
const look = async (d, doc, pairs = [{ key_url: url, key: b64(A) }]) => (await observe({ pairs, fetch: page(doc), now: new Date(d) })).observations;
const sig = JSON.parse(readFileSync(path.join(KEPT, readdirSync(KEPT).find((x) => x.endsWith(".sig.json") && readFileSync(path.join(KEPT, x), "utf8").includes("sencor.ai"))), "utf8"));
const check = (pages, ...a) => { const d = tmp("wk-ix-"); writeFileSync(path.join(d, "keys.json"), JSON.stringify({ pages })); return spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--index", path.join(d, "keys.json"), ...a], { encoding: "utf8" }); };
const sencorPage = (a, b) => ({ [sig.key_url]: { [sig.public_key_ed25519_b64]: { first_seen: a, last_seen: b, days: 2 } } });
// a kept copy of one ledger entry that lists `sha`, filed at `at`, and the given files under objects/
const keptWith = (sha, at, files) => { const d = tmp("wk-kept-"); mkdirSync(path.join(d, "ledger")); mkdirSync(path.join(d, "objects")); writeFileSync(path.join(d, "ledger", "1.json"), JSON.stringify({ n: 1, record_canonical: JSON.stringify({ records: [{ sha }] }), created_at: at })); for (const [f, body] of Object.entries(files)) writeFileSync(path.join(d, "objects", f), body); return d; };

// ---- 1. can check.mjs be made to say served_then when it is not so
await t("W1 a key the page stopped naming is not served_then in the gap before it is named again", async () => {
  let i = mergeIndex({}, await look("2026-12-30T04:24:00Z", JSON.stringify({ k: b64(A) })));
  for (let d = 31; d <= 61; d++) i = mergeIndex(i, await look(new Date(Date.UTC(2026, 11, d, 4, 24)).toISOString(), JSON.stringify({ k: b64(B) })));   // 31 looks: the page names B only
  i = mergeIndex(i, await look("2027-03-01T04:24:00Z", JSON.stringify({ k: b64(B), previous: [b64(A)] })));                                              // A comes back on a list of old keys
  assert.notEqual(servedKey({ index: i, key_url: url, key: b64(A), at: "2027-01-15T12:00:00Z" }).code, "served_then");
});
await t("W2 the seven days after the last sight do not cover a day on which a look saw the key gone", async () => {
  let i = mergeIndex({}, await look("2026-12-30T04:24:00Z", JSON.stringify({ k: b64(A) })));
  const o = await look("2026-12-31T04:24:00Z", JSON.stringify({ k: b64(B) })); assert.deepEqual(o[0].does_not_name, [b64(A)]); i = mergeIndex(i, o);
  assert.notEqual(servedKey({ index: i, key_url: url, key: b64(A), at: "2026-12-31T12:00:00Z" }).code, "served_then");
});
await t("W3 check.mjs: a record that only quotes a witness's key_url and key, with nobody's signature, is not served_then", () => {
  const body = JSON.stringify({ schema: "a-note", about: { key_url: sig.key_url, public_key_ed25519_b64: sig.public_key_ed25519_b64 } }); const h = sha256(body);
  const d = keptWith(h, "2026-12-30T10:00:00Z", { [h]: body });
  const r = check(sencorPage("2026-12-01", "2026-12-30"), "--record", path.join(d, "objects", h)); assert.notEqual(r.status, 0, r.stdout);
});
await t("W4 check.mjs: --window-days that is not a number is refused, not read as no limit", () => {
  const r = check(sencorPage("2026-10-01", "2026-10-02"), "--key-url", sig.key_url, "--key", sig.public_key_ed25519_b64, "--at", "2026-12-30T00:00:00Z", "--window-days", "seven"); assert.notEqual(r.status, 0, r.stdout);
});
await t("W5 check.mjs: --at without a zone gives the same answer in Tokyo as in UTC", () => {
  const run = (TZ) => { const d = tmp("wk-tz-"); writeFileSync(path.join(d, "keys.json"), JSON.stringify({ pages: sencorPage("2026-12-01", "2026-12-01") })); return spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--index", path.join(d, "keys.json"), "--key-url", sig.key_url, "--key", sig.public_key_ed25519_b64, "--at", "2026-12-09T08:00:00"], { encoding: "utf8", env: { ...process.env, TZ } }).stdout.split("  ")[0]; };
  const tokyo = run("Asia/Tokyo"); const utc = run("UTC"); assert.equal(tokyo, utc, "Tokyo " + tokyo + ", UTC " + utc);
});
await t("W6 check.mjs: a file whose bytes are not the sha256 of its name is not read as that record", () => {
  const listed = JSON.stringify({ schema: "what-the-ledger-listed" }); const h = sha256(listed);
  const d = keptWith(h, "2026-12-30T10:00:00Z", { [h]: JSON.stringify({ other: "bytes" }), [h + ".sig.json"]: JSON.stringify({ key_url: sig.key_url, public_key_ed25519_b64: sig.public_key_ed25519_b64 }) });
  const r = check(sencorPage("2026-12-01", "2026-12-30"), "--record", path.join(d, "objects", h)); assert.notEqual(r.status, 0, r.stdout);
});
await t("W7 a record filed on the first day before that day's look is served_later, not served_then", async () => {
  const i = mergeIndex({}, await look("2026-12-30T04:24:06Z", JSON.stringify({ k: b64(A) })));
  assert.equal(servedKey({ index: i, key_url: url, key: b64(A), at: "2026-12-30T00:10:00Z" }).code, "served_later");
});
await t("W8 the index counts a day that comes late between the first and the last", async () => {
  let i = {}; for (const d of ["2026-12-30", "2027-01-05", "2027-01-02"]) i = mergeIndex(i, await look(d + "T03:30:00Z", JSON.stringify({ k: b64(A) })));
  assert.equal(i[url][b64(A)].days, 3);
});

// ---- 2. can a page be read as naming a key it does not name
await t("W9 a page that lists the key as revoked does not name it", () => {
  assert.ok(!names(JSON.stringify({ public_key_ed25519_b64: b64(B), revoked: [{ public_key_ed25519_b64: b64(A), reason: "stolen 2026-12-31" }] }), b64(A)));
});
await t("W10 a page whose answer only echoes its own address does not name the key that is in the address", async () => {
  const echo = async (u) => ({ status: 200, body: Buffer.from("<html>No such page: " + u + "</html>") });
  for (const key_url of ["https://echo.example/search?q=" + A.toString("hex"), "https://echo.example/anything/" + A.toString("base64url")]) {
    const p = pairsIn([{ key_url, public_key_ed25519_b64: b64(A) }]); if (!p.length) continue;
    const { observations } = await observe({ pairs: p, fetch: echo, now: new Date("2026-12-30T04:24:00Z") }); assert.deepEqual(observations[0].names, [], key_url);
  }
});
await t("W11 an X25519 JWK is not an Ed25519 key", () => {
  assert.ok(!names(JSON.stringify({ keys: [{ kty: "OKP", crv: "X25519", use: "enc", x: A.toString("base64url") }] }), b64(A)));
});
await t("W12 a multibase value is the key only with the ed25519-pub prefix 0xed 0x01", () => {
  for (const p of [[0xed, 0x00], [0xec, 0xff]]) { const s = "z" + b58(Buffer.concat([Buffer.from(p), A])); assert.match(s, /^z6Mk/); assert.ok(!names(JSON.stringify({ publicKeyMultibase: s }), b64(A)), s); }
});

// ---- 3. big, slow, moved, cut off: is a whole day lost
await t("W13 slow pages do not add up: twenty pages that each take the most they may still end within the time of four", async () => {
  const pairs = Array.from({ length: 20 }, (_, i) => ({ key_url: "https://slow" + i + ".example/k", key: b64(A) }));
  const slow = () => new Promise((r) => setTimeout(() => r({ status: 0, body: Buffer.alloc(0) }), 100));   // 100 ms stands for the 20 s of observe.mjs; the job has 15 min, so 45 such pages end the day
  const s = Date.now(); await observe({ pairs, fetch: slow, now: new Date() }); assert.ok(Date.now() - s < 400, (Date.now() - s) + " ms");
});
// a tree with this directory and a kept copy beside it; objects and ledger entries are links to the real ones
const tree = (extraObjects = {}, extraLedger = {}) => {
  const d = tmp("wk-tree-"); const W = path.join(d, "witness-keys-v0"); const K = path.join(d, "survive-v0", "kept");
  mkdirSync(W, { recursive: true }); for (const f of ["witness_keys.mjs", "page_says.mjs", "check.mjs", "observe.mjs", "witness_keys.test.mjs", "LEAVE_OUT.json", "READ_BY_HAND.json"]) copyFileSync(path.join(HERE, f), path.join(W, f));
  for (const sub of ["objects", "ledger"]) { mkdirSync(path.join(K, sub), { recursive: true }); for (const f of readdirSync(path.join(KEPT, "..", sub))) symlinkSync(path.join(KEPT, "..", sub, f), path.join(K, sub, f)); }
  for (const [f, b] of Object.entries(extraObjects)) writeFileSync(path.join(K, "objects", f), b); for (const [f, b] of Object.entries(extraLedger)) writeFileSync(path.join(K, "ledger", f), b);
  return W;
};
await t("W14 the tests the job runs before it looks still pass when the kept copy gains a second record of the same witness", () => {
  let i = 0; let rec; do rec = JSON.stringify({ answer: { day: "2027-01-05", n: i++, witness: { key_url: sig.key_url } } }); while (!sha256(rec).startsWith("0")); const h = sha256(rec);   // a sha that sorts first, as about half of all new ones do against 79d5...
  const W = tree({ [h]: rec, [h + ".sig.json"]: JSON.stringify({ key_url: sig.key_url, public_key_ed25519_b64: sig.public_key_ed25519_b64, signed_domain: "sencor.ai" }) }, { "9999.json": JSON.stringify({ n: 9999, record_canonical: JSON.stringify({ records: [{ sha: h }] }), created_at: "2027-01-06T00:30:00.000Z" }) });
  const order = readdirSync(path.join(W, "..", "survive-v0", "kept", "objects")).filter((x) => x.endsWith(".sig.json") && readFileSync(path.join(W, "..", "survive-v0", "kept", "objects", x), "utf8").includes("sencor.ai"));
  const r = spawnSync(process.execPath, [path.join(W, "witness_keys.test.mjs")], { encoding: "utf8" }); assert.equal(r.status, 0, "picked " + order[0].slice(0, 8) + " of " + order.length + "; " + (r.stderr.split("\n").find((x) => /Error/.test(x)) || ""));
});
// observe.mjs with a fetch put in place of the real one: WK_PAGES = { host: { status, body } | { throws } } (undici throws a TypeError for a 3xx under redirect "error")
const stub = (d) => { const p = path.join(d, "stub.mjs"); writeFileSync(p, `const P = JSON.parse(process.env.WK_PAGES); globalThis.fetch = async (u, o = {}) => { const x = P[new URL(u).hostname]; if (!x) throw new TypeError("fetch failed"); if (x.status >= 300 && x.status < 400 && o.redirect === "error") throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") }); return new Response(x.body ?? "", { status: x.status, headers: x.location ? { location: x.location } : {} }); };\n`); return p; };
const runObserve = (W, out, pages) => spawnSync(process.execPath, ["--import", "file://" + stub(W), path.join(W, "observe.mjs"), "--kept", path.join(W, "kept"), "--out", out], { encoding: "utf8", env: { ...process.env, WK_PAGES: JSON.stringify(pages) } });
const smallKept = (pairs) => { const W = tmp("wk-obs-"); for (const f of ["witness_keys.mjs", "page_says.mjs", "observe.mjs", "LEAVE_OUT.json", "READ_BY_HAND.json"]) copyFileSync(path.join(HERE, f), path.join(W, f)); mkdirSync(path.join(W, "kept", "objects"), { recursive: true }); for (const p of pairs) { const b = JSON.stringify({ key_url: p[0], public_key_ed25519_b64: p[1] }); writeFileSync(path.join(W, "kept", "objects", sha256(b) + ".sig.json"), b); } return W; };
await t("W15 a second run of the same day (the first one's stamp failed) leaves keys.json saying only what the day's file says", () => {
  const W = smallKept([["https://a.example/k", b64(A)], ["https://b.example/k", b64(B)]]); const out = path.join(W, "log");
  let r = runObserve(W, out, { "a.example": { status: 200, body: b64(A) }, "b.example": { status: 200, body: b64(B) } }); assert.equal(r.status, 0, r.stderr + r.stdout);
  r = runObserve(W, out, { "b.example": { status: 200, body: b64(B) } }); assert.equal(r.status, 0, r.stderr + r.stdout);   // a.example does not answer now; the run is green and is recorded
  const day = readdirSync(path.join(out, "observations"))[0]; const o = JSON.parse(readFileSync(path.join(out, "observations", day), "utf8")).observations;
  const backed = (u, k) => o.some((x) => x.key_url === u && (x.names || []).includes(k)); const pages = JSON.parse(readFileSync(path.join(out, "keys.json"), "utf8")).pages;
  for (const [u, ks] of Object.entries(pages)) for (const [k, e] of Object.entries(ks)) if (e.last_seen === day.slice(0, 10)) assert.ok(backed(u, k), u + " is in keys.json for " + e.last_seen + " but not in that day's file");
});
await t("W16 a page that moved is written down as moved (its status), not as a host that did not answer", () => {
  const W = smallKept([["https://a.example/k", b64(A)], ["https://b.example/k", b64(B)]]); const out = path.join(W, "log");
  const r = runObserve(W, out, { "a.example": { status: 301, location: "https://a.example/new" }, "b.example": { status: 200, body: b64(B) } }); assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(readFileSync(path.join(out, "observations", readdirSync(path.join(out, "observations"))[0]), "utf8")).observations.find((x) => x.key_url === "https://a.example/k");
  assert.equal(o.status, 301, JSON.stringify(o));
});

// ---- 4. closed on the way
await t("W17 a page that a record only mentions is not asked; the parties of a signed record are", () => {
  const W = smallKept([["https://b.example/k", b64(B)]]); const put = (o) => { const b = JSON.stringify(o); writeFileSync(path.join(W, "kept", "objects", sha256(b)), b); }; const party = (host, k) => ({ key_url: "https://" + host + "/k", public_key_ed25519_b64: b64(k) });
  put({ schema: "a-note", about: party("quoted.example", A) }); put({ schema: "a2a-contract-v0", parties: [party("party.example", A)], note: party("inside.example", A), signatures: [] }); const out = path.join(W, "log");
  const r = runObserve(W, out, { "b.example": { status: 200, body: b64(B) } }); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(out, "observations", readdirSync(path.join(out, "observations"))[0]), "utf8")).observations.map((x) => x.key_url), ["https://b.example/k", "https://party.example/k"]);
});
await t("W18 a second run of the day adds what the first did not get, and the index is what the two directories say", () => {
  const W = smallKept([["https://a.example/k", b64(A)], ["https://b.example/k", b64(B)]]); const out = path.join(W, "log"); const pages = () => JSON.parse(readFileSync(path.join(out, "keys.json"), "utf8")).pages;
  let r = runObserve(W, out, { "a.example": { status: 200, body: b64(A) } }); assert.equal(r.status, 0, r.stderr); assert.deepEqual(Object.keys(pages()), ["https://a.example/k"]);
  r = runObserve(W, out, { "b.example": { status: 200, body: b64(B) } }); assert.equal(r.status, 0, r.stderr); assert.deepEqual(Object.keys(pages()), ["https://a.example/k", "https://b.example/k"]); assert.deepEqual(pages(), indexOfDays(out));
});
await t("W19 the days on file in this repository, read again, give the index on file", () => {
  const L = path.join(HERE, "log"); const kept = JSON.parse(readFileSync(path.join(L, "keys.json"), "utf8")).pages; const again = indexOfDays(L, Object.entries(kept).flatMap(([key_url, ks]) => Object.keys(ks).map((key) => ({ key_url, key })))); assert.ok(Object.keys(again).length >= 18);
  for (const [u, ks] of Object.entries(kept)) for (const [k, e] of Object.entries(ks)) assert.deepEqual(again[u][k], e, u);
});

console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
