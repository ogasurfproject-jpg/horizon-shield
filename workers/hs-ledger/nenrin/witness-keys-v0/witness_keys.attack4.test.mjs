// node witness_keys.attack4.test.mjs    no network; Z1 to Z15 are the holes our reviewers found on the evening of 2026-12-30 in the fourth version (the reader that knew exact forms nested in each other), on which each of them fails.
// Each test says what should hold; a FAIL line is the hole, and its message counts the forms that the reader gets wrong.
// Z9 and Z10 time one reading of one page; they say how long it took. Temporary trees go under $TMPDIR and are left there (nothing here deletes a file).
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { indexOfDays, reads, servedKey, sha256 } from "./witness_keys.mjs";

let n = 0; let bad = 0;
const t = async (name, f) => { try { await f(); n++; console.log("ok   " + name); } catch (e) { bad++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n")[0]); } };
const raw = () => { for (;;) { const b = Buffer.from(generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x, "base64url"); if (!/[+/]/.test(b.toString("base64"))) return b; } };      // no + or / in base64, so a key can also stand in a member name
const A = raw(); const B = raw(); const C = raw(); const K = A.toString("base64"); const K0 = B.toString("base64"); const K2 = C.toString("base64");
const AT = "2026-12-30T04:24:00Z"; const wire = (k) => Buffer.concat([Buffer.from("0000000b7373682d6564323535313900000020", "hex"), k]).toString("base64");
const said = (doc, key, o = {}) => reads(typeof doc === "string" ? doc : JSON.stringify(doc), key, { at: AT, ...o });
const nest = (d, x, name) => { let v = x; for (let i = 0; i < d; i++) v = { [name]: v }; return v; };
const tmp = (p) => mkdtempSync(path.join(tmpdir(), p));
// every page in `docs` says that K0 is no longer in use: none may read as naming it
const noneNames = (docs) => { const wrong = Object.entries(docs).filter(([, d]) => said(d, K0) === "names").map(([k]) => k); assert.deepEqual(wrong, [], wrong.length + " of " + Object.keys(docs).length + " forms read as naming the retired key: " + wrong.join(", ")); };

// ---- 1. a key the page no longer uses, read as named
await t("Z1 the items beside the key in a list are read (a pair of key and state, a word after the key)", () => noneNames({
  top_list_word: [K0, "revoked since 2026-11-01"],
  keys_list_word: { keys: [K0, "revoked"] },
  pairs_key_state: { keys: [[K, "active"], [K0, "revoked"]] },
  pairs_key_days: { keys: [[K, "2026-11-01", null], [K0, "2025-01-01", "2026-11-01"]] },
  list_state_object: { keys: [K0, { status: "revoked" }] },
  verification_method_word: { verificationMethod: [K0, "revoked"] },
  dated_pair: { keys: { 2026: [K0, "revoked"] } },
}));
await t("Z2 a list of other keys beside the key is read for what else it says (a sentence in keys, in revoked_keys, an event under a day)", () => noneNames({
  keys_sentence: { key: K0, keys: [K, "the key in 'key' above was revoked on 2026-11-01"] },
  keys_object_note: { key: K0, keys: [{ key: K, note: "replaces the key above, which is revoked" }] },
  revoked_keys_sentence: { key: K0, revoked_keys: [K2, "and the key above, since 2026-11-01"] },
  dated_event: { key: K0, "2026-11-01": { event: "the key above was revoked", successor: K } },
  dated_list_word: { key: K0, 2026: [K, "revoked: the one above"] },
  keys_deeper_than_200: { key: K0, keys: nest(200, { note: "the key above is revoked" }, "x") },
}));
await t("Z3 a member whose name is another key does not let through whatever its value says of this key", () => noneNames({
  key_name_sentence: { key: K0, [K]: "replaces the key above, which was revoked on 2026-11-01" },
  key_name_object: { key: K0, [K]: { note: "successor; the key above is revoked" } },
}));
await t("Z4 a name that only begins like another kind of key (encoding, encryption_note, kem_status) does not let through its value", () => noneNames({
  encoding_sentence: { key: K0, encoding: "base64. This key was revoked on 2026-11-01" },
  encryption_note: { key: K0, encryption_note: "this signing key was revoked on 2026-11-01" },
  kem_status: { key: K0, kem_status: "the signing key above is revoked" },
}));
await t("Z5 an entry of a revoked list whose type names another algorithm does not hide the key it lists", () => noneNames({
  type_ml_dsa: { keys: [K0], revoked: [{ key: K0, type: "replaced in the ML-DSA migration" }] },
  type_rsa: { keys: [K0], revoked: [{ key: K0, type: "rsa-era key" }] },
}));
await t("Z6 the address after an OpenSSH key or a key= line is not a place for words (revoked-2026-11-01@host, do-not-use@revoked.example)", () => noneNames({
  ssh_comment_local: `ssh-ed25519 ${wire(B)} revoked-2026-11-01@witness.example\n`,
  ssh_comment_domain: `ssh-ed25519 ${wire(B)} do-not-use@revoked.example\n`,
  key_line_address: `key=${K0} revoked@a.example\n`,
  json_ssh_address: { key: `ssh-ed25519 ${wire(B)} retired-since-2026-11-01@a.example` },
}));
await t("Z7 a time in microseconds or nanoseconds that has passed is not read as milliseconds far ahead", () => noneNames({
  expires_at_us: { key: K0, expires_at: 1790000000000000 },
  exp_ns: { key: K0, exp: 1790000000000000000 },
  revoked_at_us: { key: K0, revoked_at: 1790000000000000 },
}));

// ---- 2. a key in use, read as an earlier one
await t("Z8 a reason member that says no reason (-, not revoked, N/A., none given) or the reason of a retirement still ahead does not put the key in use aside", () => {
  const docs = { reason_dash: { key: K, revocation_reason: "-" }, reason_not_revoked: { key: K, revocation_reason: "not revoked" }, reason_na_dot: { key: K, revocation_reason: "N/A." }, reason_none_given: { key: K, revoked_reason: "none given" }, retirement_ahead: { key: K, retirement_at: "2027-06-01", retirement_reason: "scheduled yearly rotation" } };
  const wrong = Object.entries(docs).filter(([, d]) => said(d, K) === "earlier").map(([k]) => k); assert.deepEqual(wrong, [], wrong.length + " of " + Object.keys(docs).length + " forms put the key in use aside: " + wrong.join(", "));
});

// ---- 3. long pages
const timed = (page) => { const t0 = process.hrtime.bigint(); const r = said(page, K); return [r, Number(process.hrtime.bigint() - t0) / 1e6]; };
await t("Z9 a page that begins as a PEM block and has blank lines is read in less than a second (2,275 bytes; the cost grows with the cube of the size)", () => {
  const page = "-----BEGIN PUBLIC KEY-----\r\n" + "\r\n".repeat(1100) + K + "\r\nx"; const [r, ms] = timed(page);
  assert.ok(ms < 1000, Buffer.byteLength(page) + " bytes took " + ms.toFixed(0) + " ms (" + r + ")");
});
await t("Z10 a page of 64 KB with spaces in a reason member is read in less than a second", () => {
  const h = `{"key":"${K}","reason":"`; const page = h + " ".repeat(65536 - h.length - 3) + `x"}`; const [r, ms] = timed(page);
  assert.ok(ms < 1000, Buffer.byteLength(page) + " bytes took " + ms.toFixed(0) + " ms (" + r + ")");
});

// ---- 4. readings by hand
const handTakes = (docs) => { const wrong = Object.entries(docs).filter(([, d]) => said(d, K0, { byHand: { names: [K0] } }) === "names").map(([k]) => k); assert.deepEqual(wrong, [], wrong.length + " of " + Object.keys(docs).length + " pages that call the key revoked are named by a reading by hand: " + wrong.join(", ")); };
await t("Z11 a line with the key and the word revoked is one line also after a comma or a bracket, so a reading by hand cannot name its key", () => handTakes({
  comma: `${K0}, revoked on 2026-11-01\n`, comma_in_json: { key: K0, note: `${K0}, revoked on 2026-11-01` }, bracket: `[${K0}] revoked\n`, brace: `{${K0}} revoked\n`,
}));
await t("Z12 a reading by hand cannot undo an exact form that the reader let fall (a member written twice, a list deeper than 200) or a word written with an escape", () => handTakes({
  written_twice: `{"key":"${K0}","status":"revoked","status":"active"}`,
  deeper_than_200: JSON.stringify({ revoked: (() => { let v = [K0]; for (let i = 0; i < 200; i++) v = [v]; return v; })() }, null, 1),
  escaped_word: `{"key":"${K0}","note":"${K0} r\\u0065voked"}`,
}));

// ---- 5. the days on file
const u = "https://a.example/k"; const doc = K + "\n"; const other = K0 + "\n"; const h = sha256(doc); const h0 = sha256(other);
const logOf = (days, ots = false) => { const d = tmp("wk4-log-"); mkdirSync(path.join(d, "observations")); mkdirSync(path.join(d, "documents")); for (const b of [doc, other]) writeFileSync(path.join(d, "documents", sha256(b)), b); for (const [day, obs] of days) { writeFileSync(path.join(d, "observations", day + ".json"), JSON.stringify({ observations: obs })); if (ots) writeFileSync(path.join(d, "observations", day + ".json.ots"), "a stamp"); } return d; };
const row = (day, more = {}) => ({ key_url: u, fetched_at: day + "T03:00:00Z", status: 200, document_sha256: h, names: [K], ...more });
await t("Z13 a row of a day file whose keys are not keys makes that row unclear, and does not stop the index of every page", () => {
  const wrong = [];
  for (const badKeys of [["x"], "AAAA", [123]]) {
    const d = logOf([["2027-01-01", [row("2027-01-01")]], ["2027-01-02", [row("2027-01-02", { does_not_name: badKeys }), row("2027-01-02", { key_url: "https://b.example/k" })]], ["2027-01-03", [row("2027-01-03")]]]);
    try { indexOfDays(d, [{ key_url: u, key: K }], { problems: [], byHand: {} }); } catch (e) { wrong.push(JSON.stringify(badKeys) + ": " + e.message.slice(0, 50)); }
  }
  assert.deepEqual(wrong, [], wrong.length + " of 3 rows stop the whole index: " + wrong.join("; "));
});
await t("Z14 a day whose file is gone while its stamp is still there is not a day on which nobody looked", () => {
  const gone = [["2027-01-01", [row("2027-01-01")]], ["2027-01-03", [row("2027-01-03")]]]; const d = logOf(gone, true); writeFileSync(path.join(d, "observations", "2027-01-02.json.ots"), "the stamp of the day whose page did not name the key");
  const code = servedKey({ index: indexOfDays(d, [], { problems: [], byHand: {} }), key_url: u, key: K, at: "2027-01-02T12:00:00Z" }).code;
  assert.notEqual(code, "served_then", "with the day on file the answer is served_before; with only its stamp left it is " + code);
});
await t("Z15 a row of a day file with the key_url __proto__ does not make the key served_then at a page nobody looked at", () => {
  const d = logOf([["2027-01-01", [row("2027-01-01", { key_url: "__proto__" })]], ["2027-01-02", [row("2027-01-02", { key_url: "__proto__" })]]]);
  const index = indexOfDays(d, [], { problems: [], byHand: {} }); const polluted = K in {}; const code = servedKey({ index, key_url: "https://never.example/k", key: K, at: "2027-01-01T12:00:00Z" }).code; delete Object.prototype[K];
  assert.ok(!polluted && code === "never_seen", "every object of the process has the key as a member: " + polluted + "; a page that was never looked at gives " + code);
});

console.log(n + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
