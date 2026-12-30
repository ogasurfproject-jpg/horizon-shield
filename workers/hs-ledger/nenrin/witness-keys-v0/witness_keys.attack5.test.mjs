// node witness_keys.attack5.test.mjs    no network; V1 to V8 are the holes found on the night of 2026-12-30 (JST) in the fifth version (commit eb7c50f1b, the reader that reads
// only "one key and nothing it does not know"), on which each of them fails. Each test says what should hold; a FAIL line is the hole, and its message counts the forms that the
// reader gets wrong. Nothing here writes a file.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reads } from "./witness_keys.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (b) => { let v = BigInt("0x" + b.toString("hex")); let o = ""; while (v) { o = B58[Number(v % 58n)] + o; v /= 58n; } return o; };
const raw = () => Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x, "base64url");
// a key whose base64 has both "+" and "/", and whose base58 has 43 letters (so it also looks like base64 without "="): about one key in 17 is such a key
let A; for (;;) { A = raw(); const s = A.toString("base64"); if (s.includes("+") && s.includes("/") && b58(A).length === 43) break; }
const K = A.toString("base64"); const K1 = raw().toString("base64"); const hex = A.toString("hex");
const AT = "2026-12-30T04:24:00Z"; const said = (doc, key = K, o = {}) => reads(typeof doc === "string" ? doc : JSON.stringify(doc), key, { at: AT, ...o });
const wire = (x) => Buffer.concat([Buffer.from("0000000b7373682d6564323535313900000020", "hex"), x]).toString("base64");
const spki = (x) => Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), x]).toString("base64");
const wrongs = (docs, bad, o) => { const w = Object.entries(docs).filter(([, d]) => said(d, K, o) === bad).map(([k]) => k); assert.deepEqual(w, [], w.length + " of " + Object.keys(docs).length + " forms read as " + bad + ": " + w.join(", ")); };

// ---- 2. a page that names the key, read as naming another one
await t("V1 a key written in base58 that happens to be 43 letters long is not read as another key in base64 (one key in 17)", () => wrongs({
  line: b58(A) + "\n",
  key_eq: "key=" + b58(A) + "\n",
  json_key: { key: b58(A) },
  json_public_key_alg: { public_key: b58(A), alg: "ed25519" },
}, "no"));
await t("V2 a reading by hand that lists another key does not make the key \"no\" where the key is on the page in a spelling that onPage() does not see", () => wrongs({
  html_json_slash: `<script type="application/json">{"keys":["${K1}","${K.replace(/\//g, "\\/")}"]}</script>`,
  jsonl_slash: JSON.stringify({ key: K1 }) + "\n" + JSON.stringify({ key: K }).replace(/\//g, "\\/"),
  text_u_escape: `keys: ${K1}\nalso: ${K.replace(/\+/g, "\\u002B").replace(/\//g, "\\u002F")}`,
  json_u_in_text: `{"keys":["${K1}","${K.replace(/\+/g, "\\u002b")}"]} trailing`,
  url_encoded: `${K1}\nhttps://verify.example/?pk=${encodeURIComponent(K)}`,
  html_entity: `<p>${K1}</p><p>${K.replace(/\+/g, "&#43;").replace(/\//g, "&#x2F;")}</p>`,
  hex_0x: `${K1}\n0x${hex}`,
  hex_colons: `${K1}\n${hex.match(/../g).join(":")}`,
  hex_groups: `${K1}\n${hex.match(/.{8}/g).join(" ")}`,
  b64url_after_dash: `${K1}\ned25519-${A.toString("base64url")}`,
  ssh_wrapped: `${K1}\nssh-ed25519 ${wire(A).slice(0, 40)}\n${wire(A).slice(40)}`,
  json_buffer: { keys: [K1, { type: "Buffer", data: [...A] }] },
  json_bytes: { current: K1, other: [...A] },
  json_base58: { current: K1, other: b58(A) },
  utf16le: Buffer.from(`${K1}\n${K}\n`, "utf16le").toString("utf8"),
}, "no", { byHand: { names: [K1] } }));

// ---- 3. against(): words that put the key aside, which a reading by hand missed
await t("V3 against() reads the words beside the key in a JSON page, not only the exact forms (a note, a status in a sentence, a word in the list)", () => wrongs({
  one_line_comment: `{"key":"${K}","comment":"revoked"}`,
  note_beside: { key: K, note: "this key was revoked on 2026-11-01" },
  status_sentence: { key: K, status: "revoked since 2026-11-01" },
  status_dot: { key: K, status: "revoked." },
  revoked_yes_sentence: { key: K, revoked: "yes, on 2026-11-01" },
  list_word: { keys: [K, "revoked since 2026-11-01"] },
  note_above: { witness: { key: K }, note: "the witness key above was retired in November" },
  word_in_other_member: { key: K, m0: "revoked" },
}, "names", { byHand: { names: [K] } }));
await t("V4 against() finds the word also when it is joined to another (key_revoked, isRevoked, revoked_at=, REVOKED_2026)", () => wrongs({
  text_snake: `${K} status=key_revoked`,
  text_camel: `${K} isRevoked=true`,
  text_revoked_at: `${K} revoked_at=2026-11-01`,
  json_string_upper_snake: { keys: [`${K} (status=REVOKED_2026_11_01)`] },
}, "names", { byHand: { names: [K] } }));
await t("V5 against() sees the key on a line with \"revoked\" also when it is written with \\/, %2B, \\u002B, &#43; or as 0x and hex", () => wrongs({
  html_json_slash: `<pre>{"key":"${K.replace(/\//g, "\\/")}","status":"revoked"}</pre>`,
  url_encoded: `revoked: https://x.example/k?pk=${encodeURIComponent(K)}\n${K1}`,
  text_u_escape: `${K.replace(/\+/g, "\\u002B")} revoked on 2026-11-01`,
  html_entity: `<li>${K.replace(/\+/g, "&#43;").replace(/\//g, "&#x2F;")} (revoked)</li>`,
  hex_0x: `0x${hex} revoked 2026-11-01\n${K1}`,
}, "names", { byHand: { names: [K] } }));

// ---- 1 and 2. a time in digits that is also a day in digits
await t("V6 ten or twelve digits that are a day and an hour (2025010100, 202706010000) are not read as seconds of 2034 or milliseconds of 1976", () => {
  const w = []; const want = (name, doc, not) => { const r = said(doc); if (r === not) w.push(name + "=" + r); };
  want("revoked_at_yyyymmddhh_past", { key: K, revoked_at: "2025010100" }, "names");
  want("expires_yyyymmddhh_past_number", { key: K, expires: 2025010100 }, "names");
  want("expires_yyyymmddhhmm_ahead", { key: K, expires: "202706010000" }, "earlier");
  want("revoked_at_yyyymmddhhmm_ahead", { key: K, revoked_at: "202706010000" }, "earlier");
  assert.deepEqual(w, [], w.length + " of 4 forms read the wrong way: " + w.join(", "));
});

// ---- 3. readings by hand: their last day, their address
await t("V7 a reading by hand whose last day has passed, or cannot be read, counts for nothing also when it says earlier", () => {
  const doc = { key: K, note: "in use" }; const w = [];
  for (const until of ["2026-12-29", "2026/12/31"]) { const r = said(doc, K, { byHand: { earlier: [K], until } }); if (r === "earlier") w.push(until); }
  assert.equal(said(doc, K, { byHand: { names: [K], until: "2026-12-29" } }), "unclear", "the same entry with names");
  assert.deepEqual(w, [], w.length + " of 2 forms still read as earlier: until " + w.join(", "));
});
await t("V8 a reading by hand for a page that names its own domain does not name the key when the same bytes are served at another address", () => {
  const w = [];
  const mine = JSON.stringify({ key: K, domain: "a.example", note: "the key this domain signs with" });
  if (reads(mine, K, { at: AT, key_url: "https://b.example/k.json", byHand: { names: [K], key_url: "https://a.example/k.json" } }) === "names") w.push("synthetic");
  const h = "27b0e83763823dc166e07d457f534caee1f6cd2b39c5794e2f3174bdafa53856"; const byHand = JSON.parse(readFileSync(path.join(HERE, "READ_BY_HAND.json"), "utf8"));
  const real = readFileSync(path.join(HERE, "log", "documents", h), "utf8"); const k = byHand[h].names[0];
  if (reads(real, k, { at: AT, key_url: "https://other.example/keys/agreement.json", byHand: byHand[h] }) === "names") w.push("kept page " + h.slice(0, 8));
  assert.equal(reads(JSON.stringify({ key: K, domain: "a.example" }), K, { at: AT, key_url: "https://b.example/k.json" }), "unclear", "the machine itself does not read a page of another domain");
  assert.deepEqual(w, [], w.length + " of 2 forms read as naming the key at another address: " + w.join(", "));
});
console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
