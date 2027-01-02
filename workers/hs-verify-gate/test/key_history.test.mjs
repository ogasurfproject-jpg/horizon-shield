// key_history (gate 0.4.18): the key history route, the JWKS it feeds, and the attribution rule for revoked keys.
// The two failures this suite exists for: a key rotated in the card without the history being updated, and a
// revoked key's signature counted without independent proof of time. Run: node test/key_history.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import worker from "../src/worker.js";
import { KEY_HISTORY, KEY_HISTORY_ANCHORS, anchorsFor, attributable, cardJwksKeys, earlierKeys, findKey } from "../src/key_history.js";
import { canonicalUtf8, sha256Hex } from "../src/witness.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CTX = { waitUntil(p) { if (p && p.catch) p.catch(() => {}); } };
const O = "https://gate.horizonshield.dev";
const pick = (use) => KEY_HISTORY.find((k) => k.use === use);
const ENV_OK = { GATE_COMMIT: "key-history-local", WITNESS_PUBKEY_B64: pick("witness").public_key_ed25519_b64, OPERATOR_PUBKEY_B64: pick("operator").public_key_ed25519_b64, AGREEMENT_PUBKEY_B64: pick("agreement").public_key_ed25519_b64 };
const get = async (p, env) => { const r = await worker.fetch(new Request(O + p), env, CTX); return { s: r.status, text: await r.text() }; };

let pass = 0, fail = 0;
const t = (name, ok, d) => { ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  NG   ") + name + (ok || d === undefined ? "" : "  <<< " + d)); };

// route
let r = await get("/.well-known/key-history.json", ENV_OK);
const doc = JSON.parse(r.text);
t("route: 200, schema key-history-v1, 5 keys (agent-card, agreement, witness and an earlier one, operator)", r.s === 200 && doc.schema === "key-history-v1" && doc.keys.length === 5 && ["agent-card", "agreement", "witness", "operator"].every((u) => doc.keys.some((k) => k.use === u)), r.text.slice(0, 200));
const recomputed = await sha256Hex(canonicalUtf8({ schema: doc.schema, subject: doc.subject, keys: doc.keys, rule: doc.rule }));
t("route: history_sha256 recomputes from the served keys and rule (what the ledger anchors)", doc.history_sha256 === recomputed && /^[0-9a-f]{64}$/.test(recomputed), doc.history_sha256 + " vs " + recomputed);
t("route: every configured key matches the active key in the history", doc.env_consistency.every((c) => c.configured === true && c.matches_active === true), JSON.stringify(doc.env_consistency));
t("route: says what it does not establish (3 lines, incl. undetected theft)", doc.does_not_establish.length === 3 && doc.does_not_establish.some((x) => x.includes("stolen")));
r = await get("/.well-known/key-history.json", { GATE_COMMIT: "x", WITNESS_PUBKEY_B64: "AAAA" + pick("witness").public_key_ed25519_b64.slice(4) });
const doc2 = JSON.parse(r.text);
const w = doc2.env_consistency.find((c) => c.use === "witness"), o = doc2.env_consistency.find((c) => c.use === "operator");
t("route: a configured key that is not the active one is shown as a mismatch, not hidden", w.configured === true && w.matches_active === false);
t("route: an unset key says configured false (not a mismatch, not a match)", o.configured === false && o.matches_active === null);
t("route: the history does not change with env (same history_sha256)", doc2.history_sha256 === doc.history_sha256);

// JWKS
r = await get("/.well-known/jwks.json", ENV_OK);
const fixture = readFileSync(path.resolve(HERE, "../../a2a-card-sign/interop-go/fixtures/gate_jwks_20260928.json"), "utf8");
t("jwks: served bytes identical to the 0.4.17 JWKS pinned on 2026-09-28 (one active key, nothing changed)", r.text === fixture, r.text.slice(0, 120));
const served = JSON.parse(r.text).keys[0], active = pick("agent-card");
t("jwks: the key the card is signed with is the active agent-card key in the history (rotation guard)", served.kid === active.kid && served.x === active.public_jwk.x && served.y === active.public_jwk.y && active.status === "active", served.kid + " / " + active.kid);
const synth = [
  { use: "agent-card", kid: "a", status: "active" }, { use: "agent-card", kid: "b", status: "retired" }, { use: "agent-card", kid: "c", status: "revoked" }, { use: "witness", kid: "w", status: "active" },
];
t("jwks: verifiers get active and retired card keys, never a revoked one", JSON.stringify(cardJwksKeys(synth).map((k) => k.kid)) === JSON.stringify(["a", "b"]));
const pubs = KEY_HISTORY.map((k) => k.public_key_ed25519_b64 || k.public_jwk.x);
t("history: no public key is used for two purposes", new Set(pubs).size === pubs.length);
t("history: every entry names the commit that first published it and a since date", KEY_HISTORY.every((k) => /^[0-9a-f]{8}$/.test(k.since_commit) && /^\d{4}-\d{2}-\d{2}$/.test(k.since)));

// the rule
const H = [
  { use: "agent-card", kid: "act", public_jwk: { x: "X1" }, since: "2026-09-01", status: "active" },
  { use: "agent-card", kid: "ret", public_jwk: { x: "X2" }, since: "2026-03-01", status: "retired", retired_at: "2026-09-01T00:00:00Z" },
  { use: "witness", kid: "rev", public_key_ed25519_b64: "REV=", since: "2026-06-01", status: "revoked", revoked_at: "2026-09-20T00:00:00Z", compromised_from: "2026-09-15T00:00:00Z" },
];
const A = (ref, when) => attributable(ref, when, H).attributable;
t("rule: active key, no time proof: attributable", A({ kid: "act" }, null) === true);
t("rule: retired key, no time proof: still attributable (normal rotation)", A({ kid: "ret" }, null) === true);
t("rule: retired key, bytes proven only after retirement: not attributable", A({ kid: "ret" }, "2026-09-10T00:00:00Z") === false);
t("rule: revoked key, no time proof: NOT attributable", A({ public_key_ed25519_b64: "REV=" }, null) === false);
t("rule: revoked key, bytes proven before compromised_from: attributable", A({ public_key_ed25519_b64: "REV=" }, "2026-09-14T23:59:59Z") === true);
t("rule: revoked key, bytes proven at compromised_from or later: NOT attributable", A({ public_key_ed25519_b64: "REV=" }, "2026-09-15T00:00:00Z") === false && A({ public_key_ed25519_b64: "REV=" }, "2026-09-18T00:00:00Z") === false);
t("rule: bytes proven before the key existed: not attributable (backdating)", A({ kid: "act" }, "2026-08-01T00:00:00Z") === false);
t("rule: a key not in the history: null (this history cannot say), never true", A({ kid: "stranger" }, null) === null);
t("rule: an unparsable time is refused, not read as no proof", A({ public_key_ed25519_b64: "REV=" }, "yesterday") === false);
t("rule: kid plus a different x is not the listed key", findKey({ kid: "act", jwk_x: "OTHER" }, H) === null);
t("rule: the served rule states the revoked-key condition", doc.rule.some((x) => x.startsWith("revoked:") && x.includes("before compromised_from")));

// anchors (2026-10-03): the list fixed outside this server, and never claimed for a list it did not fix
t("anchors: served, and kept out of history_sha256 (the hash still recomputes from schema, subject, keys, rule only)", doc.anchors && doc.anchors.not_covered_by_history_sha256 === true && doc.history_sha256 === recomputed);
t("anchors: every current anchor carries exactly the served history_sha256", doc.anchors.current.every((a) => a.history_sha256 === doc.history_sha256) && doc.anchors.covers_served_list === (doc.anchors.current.length > 0));
t("anchors: every listed anchor is well formed (64-hex hash, ledger entry, Bitcoin block, OTS proof URL, seed in the repository)", KEY_HISTORY_ANCHORS.length > 0 && KEY_HISTORY_ANCHORS.every((a) => /^[0-9a-f]{64}$/.test(a.history_sha256) && Number.isInteger(a.jidec_entry) && Number.isInteger(a.bitcoin_block) && /^https:\/\//.test(a.ots_url) && /^https:\/\/github\.com\//.test(a.seed_in_repository)));
const rotated = anchorsFor("0".repeat(64));
t("anchors: a rotated list with no anchor of its own is reported as not anchored, and the old anchor moves to previous", rotated.covers_served_list === false && rotated.current.length === 0 && rotated.previous.length === KEY_HISTORY_ANCHORS.length);
t("anchors: a deposit outside this domain, when listed, is a Zenodo DOI with its record URL", KEY_HISTORY_ANCHORS.every((a) => a.zenodo_doi === undefined || (/^10\.5281\/zenodo\.\d+$/.test(a.zenodo_doi) && a.zenodo_record === "https://zenodo.org/records/" + a.zenodo_doi.split(".").pop())));
t("anchors: says what the anchor does not establish (theft)", typeof doc.anchors.does_not_establish === "string" && doc.anchors.does_not_establish.includes("stolen"));
// 0.4.28: the list of 2026-12-30 is ledger entry 619, stamped in Bitcoin block 982305 (ots-nightly 2026-12-30)
t("anchors: the served list is covered by ledger entry 619 (block 982305), and entry 60 stands under previous", doc.history_sha256 === "1e0e4831b8388a29099808dc1f54b7bf200c9cab7b9d44441abf882d8f4e335f" && doc.anchors.covers_served_list === true && doc.anchors.current.length === 1 && doc.anchors.current[0].jidec_entry === 619 && doc.anchors.current[0].bitcoin_block === 982305 && doc.anchors.previous.map((a) => a.jidec_entry).join(",") === "60", JSON.stringify({ h: doc.history_sha256.slice(0, 12), current: doc.anchors.current.map((a) => a.jidec_entry), previous: doc.anchors.previous.map((a) => a.jidec_entry) }));
console.log("  info  served history " + doc.history_sha256.slice(0, 12) + (doc.anchors.covers_served_list ? " is anchored (JIDEC entry " + doc.anchors.current.map((a) => a.jidec_entry).join(",") + ")" : " is NOT yet anchored"));

// 0.4.27: the first key of the witness page, which this history had left out
const OLD = "pmhGlFaNCqEUiWeCAqzMDjmFDrO8WuwiRFKsVnAjkmM=", NOW = pick("witness").public_key_ed25519_b64;
t("history: one active key per use, and it is listed first", ["agent-card", "agreement", "witness", "operator"].every((u) => KEY_HISTORY.filter((k) => k.use === u && k.status === "active").length === 1 && pick(u).status === "active"));
for (const [entry, block] of [[45, "2026-09-17T01:24:00Z"], [47, "2026-09-18T02:51:00Z"]])
  t("earlier witness key: the record in ledger entry " + entry + " is attributable at the time of its Bitcoin block", attributable({ public_key_ed25519_b64: OLD }, block).attributable === true);
t("earlier witness key: bytes proven later than its last record are not", attributable({ public_key_ed25519_b64: OLD }, "2026-09-18T04:00:00Z").attributable === false);
t("the witness key in use: bytes proven while the earlier one was still signing are not", attributable({ public_key_ed25519_b64: NOW }, "2026-09-16T12:00:00Z").attributable === false);
t("earlierKeys: retired ones of the same use, never an active or a revoked one", JSON.stringify(earlierKeys("agent-card", synth).length) === "1" && earlierKeys("witness", H).length === 0 && earlierKeys("witness").length === 1 && earlierKeys("operator").length === 0);
r = await get("/keys/witness.json", ENV_OK);
const page = JSON.parse(r.text);
t("key page: the key in use stays alone at the top, the earlier one stands under earlier_keys with its last day", page.public_key_ed25519_b64 === NOW && page.earlier_keys.length === 1 && page.earlier_keys[0].public_key_ed25519_b64 === OLD && page.earlier_keys[0].retired_at === "2026-09-18T03:00:00Z");

console.log("\n=== " + pass + " / " + (pass + fail) + " 合格 (key history、扉 0.4.27) ===");
process.exit(fail ? 1 : 0);
