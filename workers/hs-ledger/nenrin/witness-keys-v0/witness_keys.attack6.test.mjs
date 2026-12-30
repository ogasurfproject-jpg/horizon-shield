// node witness_keys.attack6.test.mjs    no network; U1 to U5 are the holes found on the night of 2026-12-30 (JST) in the sixth version (commit bb5d46c6b, the reader in which
// the person says what a page says and the machine only refuses a reading that leaves a word unsaid), on which each of them fails. Each test says what should hold; a FAIL line
// is the hole, and its message counts the forms that the reader gets wrong. Files are written only under a new directory in TMPDIR.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { indexOfDays, reads, servedKey, sha256 } from "./witness_keys.mjs";
import { asideWords } from "./page_says.mjs";

let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (b) => { let v = BigInt("0x" + b.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; };
const raw = () => { for (;;) { const k = Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x, "base64url"); if (!asideWords(k.toString("base64")).length) return k; } };      // the letters of a key may spell "old"
// a key whose base64 has both "+" and "/", and whose base58 has 44 letters
let A; for (;;) { A = raw(); const s = A.toString("base64"); if (s.includes("+") && s.includes("/") && b58(A).length === 44) break; }
let A43; for (;;) { A43 = raw(); if (b58(A43).length === 43) break; }
const K = A.toString("base64"); const KB = raw().toString("base64"); const hex = A.toString("hex");
const URL1 = "https://a.example/.well-known/witness.json";
const at = (day) => day + "T04:24:00Z";
const read = (doc, key, byHand, when = "2026-12-30") => reads(typeof doc === "string" ? doc : JSON.stringify(doc), key, { key_url: URL1, at: at(when), byHand: byHand && { key_url: URL1, ...byHand } });
const list = (w, total) => w.length + " of " + total + " forms: " + w.join(", ");

// ---- 1. a reading by hand that was right on the day it was made, of a page that has its own last day
await t("U1 a reading by hand that names a key does not go on naming it after the last day that the page itself gives (the same bytes, no until in the reading)", () => {
  const w = []; const forms = {
    // the page of b7n0de.com as it is on file (374c29cd), with one member that the machine does not know, so that a person reads it
    b7n0de_with_kid: [{ public_key_ed25519_b64: K, use: "external-witness", domain: "a.example", key_url: URL1, valid_from: "2026-11-18", valid_until: "2027-11-18", kid: "w-2026" }, "2027-11-20"],
    expires_day: [{ key: K, expires: "2027-03-01", note: "rotated yearly" }, "2027-03-05"],
    exp_seconds: [{ key: K, exp: 1798761600, kid: "w-1" }, "2027-01-05"],
    revoked_at_ahead: [{ key: K, revoked_at: "2027-02-01", note: "moving to a new host" }, "2027-02-03"],
    not_after_ms: [{ key: K, not_after: 1801440000000, kid: "w-1" }, "2027-02-05"],
  };
  for (const [name, [doc, later]] of Object.entries(forms)) {
    const page = JSON.stringify(doc); const reading = { names: [K], words: asideWords(page), read_on: "2026-12-30" };
    assert.equal(read(page, K), "unclear", name + ": the machine alone does not read this page"); assert.equal(read(page, K, reading), "names", name + ": the reading is right on the day it was made");
    if (read(page, K, reading, later) === "names") w.push(name);
  }
  // and what the reader answers: two looks after the last day of the page, both with the same bytes and the same reading
  const L = mkdtempSync(path.join(tmpdir(), "wk6-u1-")); const page = JSON.stringify(forms.b7n0de_with_kid[0]); const h = sha256(Buffer.from(page));
  mkdirSync(path.join(L, "observations"), { recursive: true }); mkdirSync(path.join(L, "documents")); writeFileSync(path.join(L, "documents", h), page);
  for (const d of ["2027-11-20", "2027-11-22"]) writeFileSync(path.join(L, "observations", d + ".json"), JSON.stringify({ kind: "nenrin-witness-keys-v0", day: d, observations: [{ key_url: URL1, fetched_at: at(d), status: 200, document_sha256: h, unclear: [K] }] }));
  const index = indexOfDays(L, [{ key_url: URL1, key: K }], { problems: [], byHand: { [h]: { key_url: URL1, names: [K], words: asideWords(page), read_on: "2026-12-30" } } });
  const code = servedKey({ index, key_url: URL1, key: K, at: "2027-11-21T12:00:00Z" }).code; if (code === "served_then") w.push("servedKey for a record of 2027-11-21, three days after valid_until 2027-11-18: " + code);
  assert.deepEqual(w, [], list(w, Object.keys(forms).length + 1) + " still name the key after the page's own last day");
});

// ---- 1. an exact form that the machine knows as putting the key aside, written without any word of asideWords(), beside one member it does not know
await t("U2 a reading by hand does not undo an end that has passed when the page gives it as a number (exp, not_after, valid_until in seconds or milliseconds) and no word marks it", () => {
  const forms = {
    exp_seconds: { key: K, exp: 1766880000, kid: "w-1" },
    exp_seconds_string: { key: K, exp: "1766880000", kid: "w-1" },
    exp_ms: { key: K, exp: 1766880000000, kid: "w-1" },
    not_after: { key: K, not_after: 1766880000, kid: "w-1" },
    notAfter_ms: { key: K, notAfter: 1764547200000, kid: "w-1" },
    valid_until_seconds: { key: K, valid_until: 1764547200, kid: "w-1" },
    validTo: { key: K, validTo: 1764547200, kid: "w-1" },
    key_exp: { key: K, key_exp: 1761955200, kid: "w-1" },
  };
  const w = []; for (const [name, doc] of Object.entries(forms)) {
    const page = JSON.stringify(doc); assert.deepEqual(asideWords(page), [], name + ": no word on the page"); assert.equal(read({ key: K, [Object.keys(doc)[1]]: Object.values(doc)[1] }, K), "earlier", name + ": without the member that it does not know the machine reads the end");
    if (read(page, K, { names: [K], words: [] }) === "names") w.push(name);
  }
  assert.deepEqual(w, [], list(w, Object.keys(forms).length) + " are named by a reading by hand although the page's own end has passed");
});

// ---- 1. asideWords(): letters written in other ways are undone after the step that removes the invisible ones and folds the wide ones
await t("U3 asideWords() finds the word also when the whole word is written as escapes or entities that stand for wide letters, bold letters or a soft hyphen", () => {
  const u = (s) => s.split("").map((c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const wide = [..."revoked"].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join(""); const bold = [..."revoked"].map((c) => String.fromCodePoint(0x1d41a + c.charCodeAt(0) - 97)).join("");
  const forms = {
    json_ascii_of_wide: `{"key":"${K}","status":"${u(wide)}","kid":"w-1"}`,                  // what Python's json.dumps writes by default for "ｒｅｖｏｋｅｄ"
    json_ascii_of_bold: `{"key":"${K}","status":"${u(bold)}","kid":"w-1"}`,
    json_ascii_with_soft_hyphen: `{"key":"${K}","status":"${u("re­voked")}","kid":"w-1"}`,
    json_ascii_with_zero_width: `{"key":"${K}","status":"${u("expi​red")}","kid":"w-1"}`,
    html_entities_with_soft_hyphen: `<p>${K}</p><p>${[..."re­voked"].map((c) => "&#" + c.charCodeAt(0) + ";").join("")}</p>`,
    html_entities_of_wide: `<p>${K}</p><p>${[...wide].map((c) => "&#x" + c.charCodeAt(0).toString(16) + ";").join("")}</p>`,
  };
  const w = []; for (const [name, page] of Object.entries(forms)) if (!asideWords(page).some((x) => ["revoked", "expired"].includes(x)) && read(page, K, { names: [K], words: asideWords(page) }) === "names") w.push(name);
  assert.deepEqual(w, [], list(w, Object.keys(forms).length) + " hide the word from asideWords() and let a reading by hand name the key");
});

// ---- 3. not_here written by mistake: the machine checks it only against the spellings that holds() knows
await t("U4 a key that a reading by hand puts in not_here is not \"no\" where the page has it in a spelling that holds() does not see (base58, \\/, \\u002b, 0x, colons, %2B)", () => {
  const did = (vm) => ({ "@context": "https://www.w3.org/ns/did/v1", id: "did:web:a.example", verificationMethod: [{ id: "#k1", type: "Ed25519VerificationKey2020", publicKeyBase64: KB }, vm] });
  const forms = {
    did_publicKeyBase58_44: JSON.stringify(did({ id: "#k0", type: "Ed25519VerificationKey2018", publicKeyBase58: b58(A) })),
    json_slash_escaped: JSON.stringify(did({ id: "#k0", type: "Ed25519VerificationKey2020", publicKeyBase64: K })).replace(/\//g, "\\/"),      // PHP's json_encode by default
    json_u_escaped: JSON.stringify(did({ id: "#k0", publicKeyBase64: "PLACE" })).replace("PLACE", K.replace(/\+/g, "\\u002b").replace(/\//g, "\\u002f")),
    hex_0x: JSON.stringify(did({ id: "#k0", publicKeyHex: "0x" + hex })),
    hex_colons: JSON.stringify(did({ id: "#k0", publicKeyHex: hex.match(/../g).join(":") })),
    url_encoded: JSON.stringify(did({ id: "#k0", href: "https://a.example/k?pk=" + encodeURIComponent(K) })),
  };
  const w = []; for (const [name, page] of Object.entries(forms)) if (read(page, K, { names: [KB], not_here: [K] }) === "no") w.push(name);
  const p43 = JSON.stringify(did({ id: "#k0", type: "Ed25519VerificationKey2018", publicKeyBase58: b58(A43) })); if (read(p43, A43.toString("base64"), { names: [KB], not_here: [A43.toString("base64")] }) === "no") w.push("did_publicKeyBase58_43");
  assert.deepEqual(w, [], list(w, Object.keys(forms).length + 1) + " make a key that is on the page \"no\"");
});

// ---- 3. what the fifth version read and the sixth does not: an end far ahead, given as a number that cannot be a day with its hour
await t("U5 an end far ahead in seconds that cannot be read as a day and an hour (2147483647, 4102444800, 9999999999) leaves a page of one key named, as in the fifth version", () => {
  const forms = { expires_int32_max: { key: K, expires: 2147483647 }, exp_2100: { key: K, exp: 4102444800 }, valid_until_ten_nines: { key: K, valid_until: 9999999999 }, expires_int32_max_string: { key: K, expires: "2147483647" } };
  const w = []; for (const [name, doc] of Object.entries(forms)) { const r = read(doc, K); if (r !== "names") w.push(name + "=" + r); }
  assert.equal(read({ key: K, expires: 2025010100 }, K), "unclear", "a day with its hour stays unclear (V6)");
  assert.deepEqual(w, [], list(w, Object.keys(forms).length) + " are no longer read, so every record of such a key becomes page_to_be_read");
});

console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
