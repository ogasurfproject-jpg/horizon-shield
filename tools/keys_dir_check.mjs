#!/usr/bin/env node
// tools/keys_dir_check.mjs: what may sit under keys/ (2026-12-02).
//
// The site serves this repository, so keys/ of the repository is https://shield.the-horizons-innovation.com/keys/. The
// ledger reads a party's key only at https://<host>/keys/<one file name> (admission-intake 0.5.1 and later, agreement
// intake 0.2.1 and later; keyUrlUnderKeys in workers/hs-ledger/nenrin/musubi-v0/admission_intake.mjs). That rule is about
// the URL; what the site answers at such a URL is decided here. GitHub Pages answers /keys/<name> with keys/<name>.html
// when keys/<name> does not exist, and a directory with its index.html, so a .html file or a subdirectory under keys/
// would make one URL serve a file of another name (C1, 2026-11-30). This check keeps keys/ to plain .json files, one
// level deep, each named the way the ledger's rule reads a name and each with a public key at its top.
//
// Keys made from public labels (2026-12-02). Some keys are made on purpose from a public label (the private half is the
// sha256 of the label, so anyone can sign with them): today keys/seki-check-agent.json and keys/seki-check-principal.json,
// the two keys of the SEKI door's check contract. The admission intake refuses them as key_made_from_public_label by a
// list of their public keys, PUBLIC_LABEL_KEYS in admission_intake.mjs. A list fails open when someone adds such a key and
// forgets the list, so this check ties the two together:
//   - the mark: a key file made from a public label says so in its "note" with the exact words
//       made from public labels
//     (case and spacing as written; the words of the two notes of 2026-11-30, "its two keys are made from public labels
//     (sha256 of 'seki-check-v0:' and the role)"). A file whose strings speak of a public label in any other spelling
//     (another case, other spacing, singular, only in "role") fails, so the mark cannot be half written.
//   - one to one: the public keys of the marked files under keys/ and the keys of PUBLIC_LABEL_KEYS are the same set, one
//     file per key. A marked file whose key is not in the list fails; a key in the list with no marked file under keys/
//     fails (also when the file is unmarked, renamed out of the rule or moved out of keys/).
//   - the list itself: each listed label, hashed with sha256 as the private half, makes the listed public key.
//   - by file name (2026-12-03): PUBLIC_LABEL_KEY_FILES in the same file lists each marked file by its name with its key.
//     A record that pins no key (a2a-agreement-v1) names its key only by key_url, so the agreement intake and the Résumé
//     read a key_url naming one of these files as that key. Each marked file must be listed under its own name with its
//     own key, and each listed name must be a marked file holding the listed key, which is in PUBLIC_LABEL_KEYS.
// Files outside keys/ are not read: the ledger reads no key outside /keys/, so a marked file elsewhere is never a key_url.
//
// Fails (exit 1) on: a subdirectory or any path deeper than keys/<name>; a name not ending in .json; a name the ledger's
// rule would not read (ASCII letters, digits, dot, hyphen, underscore, at most 128, not starting with a dot, no "..");
// a symlink, submodule or executable; a file that is not one JSON object with a string public_key_ed25519_b64 of 32
// bytes at its top; the label rules above; PUBLIC_LABEL_KEYS or PUBLIC_LABEL_KEY_FILES that cannot be read. Reads the tracked files (git
// ls-files), so it sees the tree that is pushed, not a working copy.
//
//   node tools/keys_dir_check.mjs             check keys/ of this repository
//   node tools/keys_dir_check.mjs --root <dir>  check keys/ of the repository at <dir> (and its PUBLIC_LABEL_KEYS)
//   node tools/keys_dir_check.mjs --selftest  the rules on made-up listings
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;   // the name part of keyUrlUnderKeys, character for character
export const LABEL_MARK = "made from public labels";      // the mark, in "note", exactly
const SPEAKS_OF_LABEL = /public[\s_-]*label/i;            // any spelling of it, in any string of the file
export const INTAKE_PATH = "workers/hs-ledger/nenrin/musubi-v0/admission_intake.mjs";

// the public key (base64) a label makes when sha256(label) is the private half
export function keyFromLabel(label) {
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), createHash("sha256").update(label, "utf8").digest()]), format: "der", type: "pkcs8" });
  return Buffer.from(createPublicKey(priv).export({ format: "jwk" }).x, "base64url").toString("base64");
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}

// entries: [{ mode, path }] as git ls-files -s gives them (mode as a string); read(path) -> file text
// opts.publicLabelKeys: { "<public key b64>": "<label>" } (PUBLIC_LABEL_KEYS); omitted, the label rules are not applied
// (the selftest's older cases only); opts.publicLabelKeysError: why the list could not be read
export function checkKeysDir(entries, read, opts = {}) {
  const problems = [];
  const files = entries.filter((e) => e.path === "keys" || e.path.startsWith("keys/"));
  if (!files.length) problems.push("keys/ has no tracked file");
  const marked = [];   // [key, path]
  const keyAt = [];    // [key, path] of every readable key file
  for (const e of files) {
    const rest = e.path.slice("keys/".length);
    if (e.path === "keys" || rest.includes("/")) { problems.push(e.path + ": not one file directly under keys/ (a subdirectory or a deeper path)"); continue; }
    if (!rest.endsWith(".json")) problems.push(e.path + ": not a .json file");
    if (!NAME.test(rest) || rest.includes("..")) problems.push(e.path + ": a name the ledger's key_url rule does not read");
    if (e.mode !== "100644") { problems.push(e.path + ": mode " + e.mode + " (only a plain, non executable file; no symlink, no submodule)"); continue; }
    let o = null;
    try { o = JSON.parse(read(e.path)); } catch (_e) { o = null; }
    const k = o && typeof o === "object" && !Array.isArray(o) ? o.public_key_ed25519_b64 : undefined;
    const raw = typeof k === "string" && /^[A-Za-z0-9+/]{43}=$/.test(k) ? Buffer.from(k, "base64") : null;
    if (!raw || raw.length !== 32) { problems.push(e.path + ": not one JSON object with public_key_ed25519_b64 (32 bytes, base64) at its top"); continue; }
    keyAt.push([k, e.path]);
    const isMarked = typeof o.note === "string" && o.note.includes(LABEL_MARK);
    if (isMarked) marked.push([k, e.path]);
    else if (strings(o).some((s) => SPEAKS_OF_LABEL.test(s)))
      problems.push(e.path + ": speaks of a public label but its note does not carry the mark \"" + LABEL_MARK + "\" (exactly these words)");
  }
  if (opts.publicLabelKeysError) { problems.push("PUBLIC_LABEL_KEYS: cannot be read (" + opts.publicLabelKeysError + ")"); return problems; }
  const list = opts.publicLabelKeys;
  if (list === undefined) return problems;
  if (!list || typeof list !== "object" || Array.isArray(list)) { problems.push("PUBLIC_LABEL_KEYS: not an object of public key to label"); return problems; }
  for (const [k, label] of Object.entries(list)) {
    let made = null;
    try { made = typeof label === "string" && label ? keyFromLabel(label) : null; } catch (_e) { made = null; }
    if (made !== k) problems.push("PUBLIC_LABEL_KEYS: the label " + JSON.stringify(label) + " does not make the key " + k);
  }
  for (const [k, p] of marked) if (!Object.prototype.hasOwnProperty.call(list, k)) problems.push(p + ": carries the mark but its key " + k + " is not in PUBLIC_LABEL_KEYS (" + INTAKE_PATH + ")");
  for (const k of Object.keys(list)) {
    const m = marked.filter(([x]) => x === k).map(([, p]) => p);
    if (m.length === 0) {
      const unmarked = keyAt.filter(([x]) => x === k).map(([, p]) => p);
      problems.push("PUBLIC_LABEL_KEYS: " + list[k] + " " + k + " has no marked file under keys/" + (unmarked.length ? " (" + unmarked.join(", ") + " holds it without the mark)" : ""));
    } else if (m.length > 1) problems.push("PUBLIC_LABEL_KEYS: " + list[k] + " " + k + " is in more than one marked file (" + m.join(", ") + "); one file per key");
  }
  // 2026-12-03: PUBLIC_LABEL_KEY_FILES, the same keys by file name (a record that pins no key names it only by key_url).
  // Each marked file is listed under its own name with its own key, and each listed name is a marked file holding the
  // listed key, which is in PUBLIC_LABEL_KEYS. Omitted, these rules are not applied (the selftest's older cases only).
  const byName = opts.publicLabelKeyFiles;
  if (byName === undefined) return problems;
  if (!byName || typeof byName !== "object" || Array.isArray(byName)) { problems.push("PUBLIC_LABEL_KEY_FILES: not an object of file name to public key"); return problems; }
  for (const [k, p] of marked) {
    const name = p.slice("keys/".length);
    if (!Object.prototype.hasOwnProperty.call(byName, name) || byName[name] !== k) problems.push(p + ": carries the mark but PUBLIC_LABEL_KEY_FILES does not list " + name + " with its key " + k + " (" + INTAKE_PATH + ")");
  }
  for (const [name, k] of Object.entries(byName)) {
    if (!marked.some(([x, p]) => p === "keys/" + name && x === k)) problems.push("PUBLIC_LABEL_KEY_FILES: " + name + " is not a marked file under keys/ holding " + k);
    if (!Object.prototype.hasOwnProperty.call(list, k)) problems.push("PUBLIC_LABEL_KEY_FILES: the key listed for " + name + " is not in PUBLIC_LABEL_KEYS");
  }
  return problems;
}

export function trackedKeys(root) {
  const out = execFileSync("git", ["-C", root, "ls-files", "-s", "-z", "--", "keys"], { encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  return out.split("\0").filter(Boolean).map((line) => { const [meta, p] = line.split("\t"); return { mode: meta.split(" ")[0], path: p }; });
}

// the list the intake refuses by, read from the checked tree itself
export async function loadPublicLabelKeys(root) {
  try {
    const m = await import(pathToFileURL(path.join(root, INTAKE_PATH)).href);
    if (!m.PUBLIC_LABEL_KEYS || typeof m.PUBLIC_LABEL_KEYS !== "object") return { error: INTAKE_PATH + " exports no PUBLIC_LABEL_KEYS" };
    if (!m.PUBLIC_LABEL_KEY_FILES || typeof m.PUBLIC_LABEL_KEY_FILES !== "object") return { error: INTAKE_PATH + " exports no PUBLIC_LABEL_KEY_FILES" };
    return { list: m.PUBLIC_LABEL_KEYS, files: m.PUBLIC_LABEL_KEY_FILES };
  } catch (e) {
    return { error: String((e && e.message) || e).slice(0, 200) };
  }
}

async function selftest() {
  let pass = 0, fail = 0;
  const t = (name, ok) => { ok ? pass++ : fail++; console.log((ok ? "ok   " : "NG   ") + name); };
  const key = JSON.stringify({ public_key_ed25519_b64: Buffer.alloc(32, 7).toString("base64"), purpose: "x" });
  const files = { "keys/seki-door.json": key, "keys/a.json": key, "keys/bad.json": "{\"public_key_ed25519_b64\": \"AAAA\"}", "keys/list.json": "[1]", "keys/x.json": "not json" };
  const read = (p) => { if (!(p in files)) throw new Error("no file"); return files[p]; };
  const ok = (entries) => checkKeysDir(entries, read);
  const f = (p, mode = "100644") => ({ mode, path: p });
  t("plain .json files directly under keys/, each with a key at its top: no problem", ok([f("keys/seki-door.json"), f("keys/a.json"), f("README.md")]).length === 0);
  t("a subdirectory: refused", ok([f("keys/seki-door.json"), f("keys/q-dir/index.html")]).some((s) => /subdirectory/.test(s)));
  t("a .html file (Pages would answer /keys/q-html with it): refused", ok([f("keys/seki-door.json"), f("keys/q-html.html")]).some((s) => /not a \.json/.test(s)));
  t("a name without .json: refused", ok([f("keys/seki-door")]).some((s) => /not a \.json/.test(s)));
  t("index.html at keys/ (Pages would answer /keys/ and /keys/index): refused", ok([f("keys/index.html")]).some((s) => /not a \.json/.test(s)));
  t("a symlink: refused", ok([f("keys/seki-door.json", "120000")]).some((s) => /mode 120000/.test(s)));
  t("an executable: refused", ok([f("keys/seki-door.json", "100755")]).some((s) => /mode 100755/.test(s)));
  t("a submodule: refused", ok([f("keys/sub", "160000")]).some((s) => /mode 160000/.test(s)));
  t("a name starting with a dot, or with '..', or with a space: refused", [".a.json", "a..json", "a b.json"].every((n) => ok([f("keys/" + n)]).some((s) => /does not read/.test(s))));
  t("a key of the wrong length, a JSON list, not JSON: refused", ["keys/bad.json", "keys/list.json", "keys/x.json"].every((p) => ok([f(p)]).some((s) => /public_key_ed25519_b64/.test(s))));
  t("an empty keys/: refused", ok([f("README.md")]).some((s) => /no tracked file/.test(s)));

  // ---- keys made from public labels (2026-12-02) ----
  const KA = keyFromLabel("selftest-v0:agent"), KP = keyFromLabel("selftest-v0:principal"), KO = Buffer.alloc(32, 9).toString("base64");
  const NOTE = "a check contract: its two keys are made from public labels (sha256 of 'selftest-v0:' and the role), so anyone can sign";
  const kf = (k, extra) => JSON.stringify({ public_key_ed25519_b64: k, alg: "ed25519", ...extra });
  const LIST = { [KA]: "selftest-v0:agent", [KP]: "selftest-v0:principal" };
  const L = (fs, list = LIST) => {
    const rd = (p) => { if (!(p in fs)) throw new Error("no file"); return fs[p]; };
    return checkKeysDir(Object.keys(fs).map((p) => f(p)), rd, { publicLabelKeys: list });
  };
  const good = { "keys/seki-door.json": key, "keys/c-agent.json": kf(KA, { note: NOTE }), "keys/c-principal.json": kf(KP, { note: NOTE }) };
  t("L1 keyFromLabel makes the key of RFC 8032 style seed sha256(label) (the intake's two keys from their labels)",
    keyFromLabel("seki-check-v0:agent") === "lYSMUTTSJ68wliA8NolFMXvnkgJ3UBAR4MbLgdIHfNU=" && keyFromLabel("seki-check-v0:principal") === "V6J3TFKzUy0lNoh3DgWxoYF4+UqmMR2c23swnv6ICKs=");
  t("L2 two marked files and a list of the same two keys: no problem", L(good).length === 0);
  t("L3 a marked file whose key is not in the list: refused", L({ ...good, "keys/c-new.json": kf(keyFromLabel("selftest-v0:new"), { note: NOTE }) }).some((s) => /^keys\/c-new\.json: carries the mark/.test(s)));
  t("L4 a key in the list with no file under keys/: refused", L({ "keys/seki-door.json": key, "keys/c-agent.json": kf(KA, { note: NOTE }) }).some((s) => /selftest-v0:principal .* has no marked file/.test(s)));
  t("L5 a key in the list whose file lost the mark (and every word of it): refused, naming the file",
    L({ ...good, "keys/c-principal.json": kf(KP, { note: "the principal of a check contract" }) }).some((s) => /has no marked file under keys\/ \(keys\/c-principal\.json holds it without the mark\)/.test(s)));
  for (const [id, note] of [["L6 upper case", NOTE.replace(LABEL_MARK, "Made From Public Labels")], ["L7 two spaces", NOTE.replace(LABEL_MARK, "made from  public labels")],
    ["L8 a hyphen", NOTE.replace(LABEL_MARK, "made from public-labels")], ["L9 singular", NOTE.replace(LABEL_MARK, "made from a public label")],
    ["L10 a full width space", NOTE.replace(LABEL_MARK, "made from public　labels")], ["L11 a non-breaking space", NOTE.replace(LABEL_MARK, "made from public labels")]]) {
    const p = L({ ...good, "keys/c-agent.json": kf(KA, { note }) });
    t(id + " in the mark: refused twice (the file speaks of a label without the mark, and the list's key has no marked file)",
      p.some((s) => /^keys\/c-agent\.json: speaks of a public label/.test(s)) && p.some((s) => /selftest-v0:agent .* has no marked file/.test(s)));
  }
  t("L12 the mark in role, not in note: refused", L({ ...good, "keys/c-agent.json": kf(KA, { role: "the key is " + LABEL_MARK }) }).some((s) => /^keys\/c-agent\.json: speaks of a public label/.test(s)));
  t("L13 the mark in a note of another key that is not in the list: refused", L({ ...good, "keys/seki-door.json": kf(KO, { note: NOTE }) }).some((s) => /^keys\/seki-door\.json: carries the mark/.test(s)));
  t("L14 the same listed key in two marked files: refused", L({ ...good, "keys/c-agent2.json": kf(KA, { note: NOTE }) }).some((s) => /more than one marked file/.test(s)));
  t("L15 a listed label that does not make its key: refused", L(good, { [KA]: "selftest-v0:agent", [KP]: "selftest-v0:Principal" }).some((s) => /does not make the key/.test(s)));
  t("L16 the marked file renamed to .JSON: refused by the name (it is still under keys/, so it still answers for the list)",
    (() => { const g = { ...good }; g["keys/c-agent.JSON"] = g["keys/c-agent.json"]; delete g["keys/c-agent.json"]; const p = L(g); return p.some((s) => /c-agent\.JSON: not a \.json/.test(s)) && !p.some((s) => /has no marked file/.test(s)); })());
  t("L17 the marked file moved out of keys/ (docs/keys/c-agent.json): refused by the list (files outside keys/ are not read)",
    (() => { const g = { ...good }; g["docs/keys/c-agent.json"] = g["keys/c-agent.json"]; delete g["keys/c-agent.json"]; return L(g).some((s) => /selftest-v0:agent .* has no marked file/.test(s)); })());
  t("L18 a list that cannot be read: refused", checkKeysDir([f("keys/seki-door.json")], read, { publicLabelKeysError: "no such file" }).some((s) => /^PUBLIC_LABEL_KEYS: cannot be read/.test(s)));
  t("L19 a list that is not an object: refused", checkKeysDir([f("keys/seki-door.json")], read, { publicLabelKeys: null }).some((s) => /^PUBLIC_LABEL_KEYS: not an object/.test(s)));
  t("L20 an empty list and no marked file: no problem from the label rules", L({ "keys/seki-door.json": key }, {}).length === 0);
  t("L21 loadPublicLabelKeys on a tree without the intake answers an error, not a list", (await loadPublicLabelKeys(path.join(path.dirname(fileURLToPath(import.meta.url)), "no-such-dir"))).error !== undefined);

  // ---- PUBLIC_LABEL_KEY_FILES (2026-12-03): the same keys by file name ----
  const FILES = { "c-agent.json": KA, "c-principal.json": KP };
  const LF = (fs, byName = FILES, list = LIST) => {
    const rd = (p) => { if (!(p in fs)) throw new Error("no file"); return fs[p]; };
    return checkKeysDir(Object.keys(fs).map((p) => f(p)), rd, { publicLabelKeys: list, publicLabelKeyFiles: byName });
  };
  t("L22 each marked file listed under its own name with its own key: no problem", LF(good).length === 0);
  t("L23 a marked file not in PUBLIC_LABEL_KEY_FILES: refused, naming it", LF(good, { "c-agent.json": KA }).some((s) => /^keys\/c-principal\.json: carries the mark but PUBLIC_LABEL_KEY_FILES does not list/.test(s)));
  t("L24 a listed name that is no marked file (renamed): refused", LF(good, { ...FILES, "c-old.json": KA }).some((s) => /^PUBLIC_LABEL_KEY_FILES: c-old\.json is not a marked file/.test(s)));
  t("L25 a listed name with another file's key: refused twice", (() => { const p = LF(good, { "c-agent.json": KP, "c-principal.json": KP }); return p.some((s) => /c-agent\.json: carries the mark but/.test(s)) && p.some((s) => /^PUBLIC_LABEL_KEY_FILES: c-agent\.json is not a marked file/.test(s)); })());
  t("L26 a listed key that is not in PUBLIC_LABEL_KEYS: refused", LF(good, FILES, { [KA]: "selftest-v0:agent" }).some((s) => /^PUBLIC_LABEL_KEY_FILES: the key listed for c-principal\.json is not in PUBLIC_LABEL_KEYS/.test(s)));
  t("L27 a list of file names that is not an object: refused", LF(good, ["c-agent.json"]).some((s) => /^PUBLIC_LABEL_KEY_FILES: not an object/.test(s)));
  console.log("");
  console.log(fail ? "keys_dir_check selftest: " + fail + " FAILED (" + pass + " passed)" : "keys_dir_check selftest: ALL PASS (" + pass + ")");
  return fail === 0;
}

const IS_MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (IS_MAIN) {
  if (process.argv.includes("--selftest")) process.exit((await selftest()) ? 0 : 1);
  const ri = process.argv.indexOf("--root");
  const root = ri > 0 && process.argv[ri + 1] ? path.resolve(process.argv[ri + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const entries = trackedKeys(root);
  const pl = await loadPublicLabelKeys(root);
  const problems = checkKeysDir(entries, (p) => readFileSync(path.join(root, p), "utf8"), pl.error ? { publicLabelKeysError: pl.error } : { publicLabelKeys: pl.list, publicLabelKeyFiles: pl.files });
  for (const e of entries) console.log((problems.some((s) => s.startsWith(e.path + ":")) ? "NG   " : "ok   ") + e.mode + " " + e.path);
  if (problems.length) { console.log(""); for (const s of problems) console.log("problem: " + s); console.log("keys/: " + problems.length + " problem(s)"); process.exit(1); }
  console.log("keys/: " + entries.length + " plain .json files, each with a public key at its top, nothing else; " +
    Object.keys(pl.list).length + " made from public labels, each marked, each in PUBLIC_LABEL_KEYS and each in PUBLIC_LABEL_KEY_FILES under its own name");
}
