// issuer_keys.test.mjs : no network. The fake issuer serves the real Google keys from the 2026-10-15 run, reordered
// the way Google reorders them between fetches, so the digest moves and the thumbprints do not.
//   node issuer_keys.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { thumbprint, observe, mergeIndex, indexOfDays, sameDay, checkJwks, sha256, issuerHealth, RED_DAYS } from "./issuer_keys.mjs";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync as rf } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { checkIdentity, parseTrust } from "../idp-bind-v0/trusted_identity.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const t = (name, ok, detail) => { ok ? pass++ : fail++; console.log((ok ? "ok   " : "NG   ") + name + (ok || detail === undefined ? "" : "  <<< " + detail)); };

// RFC 7638 section 3.1, the worked example.
t("RFC 7638 example thumbprint", thumbprint({ kty: "RSA", e: "AQAB", alg: "RS256", kid: "2011-04-29",
  n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw" })
  === "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs");
t("a key with a missing required member has no thumbprint", thumbprint({ kty: "RSA", e: "AQAB" }) === null);

const RUN = path.join(HERE, "..", "idp-bind-v0", "real-issuers", "google-2026-10-15");
const pinned = JSON.parse(readFileSync(path.join(RUN, "jwks.json"), "utf8"));
const binding = JSON.parse(readFileSync(path.join(RUN, "binding_a.json"), "utf8"));
const G = "https://accounts.google.com";
const doc = JSON.parse(pinned.document);
// What a later fetch looks like: same keys, other order, other member order, other whitespace.
const reordered = JSON.stringify({ keys: doc.keys.slice().reverse().map((k) => Object.fromEntries(Object.entries(k).reverse())) });
t("the reordered document is other bytes", sha256(reordered) !== pinned.sha256);

const issuerFetch = (jwksText, discIssuer = G, jwksUri = "https://www.googleapis.com/oauth2/v3/certs") => async (url) => {
  if (url === G + "/.well-known/openid-configuration") return { status: 200, text: JSON.stringify({ issuer: discIssuer, jwks_uri: jwksUri }) };
  if (url === jwksUri) return { status: 200, text: jwksText };
  return { status: 404, text: "" };
};
const ISS = [{ name: "google", issuer: G }];
const day1 = await observe({ issuers: ISS, fetch: issuerFetch(reordered), now: new Date("2026-10-16T03:00:00Z") });
const o = day1.observations[0];
t("observation records the discovery and jwks digests and two keys", o.discovery_sha256 && o.jwks_sha256 === sha256(reordered) && o.keys.length === 2, JSON.stringify(o).slice(0, 200));
t("the raw bytes are kept under their digest", day1.raw[o.jwks_sha256] === reordered);
const pinnedThumbs = doc.keys.map(thumbprint).sort();
t("thumbprints equal those of the pinned 2026-10-15 document", JSON.stringify(o.keys.map((k) => k.thumbprint)) === JSON.stringify(pinnedThumbs));

const bad = await observe({ issuers: ISS, fetch: issuerFetch(reordered, "https://evil.example"), now: new Date("2026-10-16T03:00:00Z") });
t("a discovery document naming another issuer records no keys", bad.observations[0].error === "discovery_names_another_issuer" && !bad.observations[0].keys && !Object.keys(bad.raw).length);
const plain = await observe({ issuers: ISS, fetch: issuerFetch(reordered, G, "http://www.googleapis.com/oauth2/v3/certs"), now: new Date("2026-10-16T03:00:00Z") });
t("a jwks_uri that is not https records no keys", plain.observations[0].error === "jwks_uri_not_https");
const down = await observe({ issuers: ISS, fetch: async () => ({ status: 0, text: "" }), now: new Date("2026-10-16T03:00:00Z") });
t("an unreachable issuer is an error row, not an empty key list", down.observations[0].error === "discovery_status" && !("keys" in down.observations[0]));

let index = mergeIndex({}, day1.observations);
const day3 = await observe({ issuers: ISS, fetch: issuerFetch(pinned.document), now: new Date("2026-10-18T03:00:00Z") });
index = mergeIndex(index, day3.observations);
const e = index[G][pinnedThumbs[0]];
t("first_seen and last_seen span the two runs", e.first_seen === "2026-10-16" && e.last_seen === "2026-10-18", JSON.stringify(e));

const r = checkJwks({ index, issuer: G, document: pinned.document, at: binding.bound_at });
t("the binding's pinned JWKS: every key observed within 7 days of bound_at", r.ok && r.code === "every_key_observed", JSON.stringify(r).slice(0, 200));
t("the trust it prints is the pinned document's digest", r.trust === G + "=" + pinned.sha256, r.trust);
const id = checkIdentity({ binding, jwks: pinned, trusted: parseTrust([r.trust]), audience: binding.idp.audience, actorId: binding.actor_id });
t("trusted_identity then names the Google subject as vouched", id.ok && id.vouched === true, JSON.stringify(id));
const idSelf = checkIdentity({ binding, jwks: pinned, trusted: {}, audience: binding.idp.audience, actorId: binding.actor_id });
t("without it the same binding is only self-pinned", idSelf.ok && idSelf.vouched === false);

const extra = JSON.stringify({ keys: doc.keys.concat([{ kty: "RSA", e: "AQAB", kid: "attacker", n: "sXchYxmY2EqKvTq7aMU8v3cCvm9xEd8BB3lQkWwB5aRY1nPfEfBt1nCKA3Kmtk8a3P07pAZ9Dzk7PwYfgk8a" }]) });
const rx = checkJwks({ index, issuer: G, document: extra, at: binding.bound_at });
t("one extra key not served by the issuer: not vouched, no trust printed", !rx.ok && rx.code === "key_not_observed" && rx.trust === null, rx.code);
const rw = checkJwks({ index, issuer: G, document: pinned.document, at: "2026-09-01T00:00:00Z" });
t("observed, but far from bound_at: outside the window", !rw.ok && rw.code === "observed_outside_window", rw.code);
const ri = checkJwks({ index, issuer: "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0", document: pinned.document, at: binding.bound_at });
t("an issuer never observed is said so", !ri.ok && ri.code === "issuer_never_observed");
const rs = checkJwks({ index, issuer: "https://accounts.google.com/", document: pinned.document, at: binding.bound_at });
t("issuer strings are compared exactly (a trailing slash is another issuer)", !rs.ok && rs.code === "issuer_never_observed");

// 2026-12-30: a key that a look did not find is not vouched for by the days before it (the same holes as in witness-keys-v0)
{
  const jwk = (n) => ({ kty: "RSA", e: "AQAB", kid: n, n: Buffer.alloc(32, n).toString("base64url") }); const one = (...ns) => JSON.stringify({ keys: ns.map(jwk) });
  const looks = async (days) => (await Promise.all(days.map(([d, ...ns]) => observe({ issuers: ISS, fetch: issuerFetch(one(...ns)), now: new Date(d.length > 10 ? d : d + "T03:23:00Z") })))).flatMap((x) => x.observations);
  const ask = (ix, n, at, windowDays) => checkJwks({ index: ix, issuer: G, document: one(n), at, ...(windowDays === undefined ? {} : { windowDays }) });
  // the keys are the letters a (97) and b (98): a is there on 1 and 2 March, gone from the 3rd, back on the 20th; b comes on the 3rd
  const obs = await looks([["2027-03-01", "a"], ["2027-03-02", "a"], ["2027-03-03", "b"], ["2027-03-04", "b"], ["2027-03-05", "b"], ["2027-03-20", "a", "b"]]); const ix = mergeIndex({}, obs);
  const q = (n, at) => { const x = ask(ix, n, at); return x.code + (x.keys[0].changed_around_then ? " (around)" : ""); };
  t("while it is served: observed", q("a", "2027-03-01T12:00:00Z") === "every_key_observed" && q("b", "2027-03-04T12:00:00Z") === "every_key_observed");
  t("two days after a look that did not find it: not served then (until 2026-12-30 the seven days covered it)", q("a", "2027-03-04T12:00:00Z") === "key_not_served_then", q("a", "2027-03-04T12:00:00Z"));
  t("between the last look that found it and the first that did not: accepted, and said", q("a", "2027-03-02T20:00:00Z") === "every_key_observed (around)" && q("b", "2027-03-02T20:00:00Z") === "every_key_observed (around)");
  t("a key is not vouched for before a look that did not find it yet", q("b", "2027-03-01T12:00:00Z") === "key_not_served_then", q("b", "2027-03-01T12:00:00Z"));
  t("gone and back: the days in between are not covered", q("a", "2027-03-05T03:00:00Z") === "key_not_served_then" && q("a", "2027-03-15T00:00:00Z") === "every_key_observed (around)", q("a", "2027-03-05T03:00:00Z"));
  t("the window still holds when nobody looked", q("b", "2027-03-27T23:59:59Z") === "every_key_observed" && q("b", "2027-03-28T00:00:01Z") === "observed_outside_window" && q("a", "2027-02-22T00:00:00Z") === "every_key_observed" && q("a", "2027-02-21T23:59:59Z") === "observed_outside_window");
  t("days are counted in whatever order they come", JSON.stringify(mergeIndex(mergeIndex({}, [obs[1], obs[0]]), [obs[1]])[G][thumbprint(jwk("a"))].seen) === JSON.stringify([["2027-03-01T03:23:00Z", "2027-03-02T03:23:00Z"]]) && ix[G][thumbprint(jwk("a"))].days === 3);
  t("a window that is not a number of days, and a time without a zone, are refused", ask(ix, "a", "2027-03-01T12:00:00Z", NaN).code === "window_not_a_number_of_days" && ask(ix, "a", "2027-03-01T12:00:00").code === "at_not_a_time" && !ask(ix, "a", "2027-03-01T12:00:00", 7).ok);
  const down1 = { issuer: G, name: "google", error: "jwks_status" }; const later = (await looks([["2027-03-01T09:00:00Z", "b"]]))[0];
  t("a second look of the day: an answer is kept, the same bytes are not written twice, other bytes stand beside the first", JSON.stringify(sameDay([obs[0]], [down1])) === JSON.stringify([obs[0]]) && sameDay([down1], [obs[0]]).length === 1 && sameDay([obs[0]], [{ ...obs[0], fetched_at: "2027-03-01T09:00:00Z" }]).length === 1 && sameDay([obs[0]], [later]).length === 2);
  // the log of this repository: Google stopped serving the key IfNM... between the looks of 29 and 30 October 2026
  const L = path.join(HERE, "log"); const real = indexOfDays(L); const old = JSON.parse(readFileSync(path.join(L, "keys.json"), "utf8")).issuers; const gone = doc.keys.filter((x) => thumbprint(x).startsWith("IfNM")); const alone = JSON.stringify({ keys: gone });
  t("the index on file is what the days on file say", JSON.stringify(real) === JSON.stringify(old));
  t("a real key, withdrawn: vouched for on 29 October, not on 2 November", gone.length === 1 && checkJwks({ index: real, issuer: G, document: alone, at: "2026-10-29T00:00:00Z" }).ok && checkJwks({ index: real, issuer: G, document: alone, at: "2026-11-02T00:00:00Z" }).code === "key_not_served_then");
  const d = mkdtempSync(path.join(tmpdir(), "issuer-keys-")); try {
    for (const x of ["observations", "jwks"]) mkdirSync(path.join(d, x)); const text = one("a"); const row = { ...obs[0], keys: [{ thumbprint: "x" }] }; const file = (r) => writeFileSync(path.join(d, "observations", "2027-03-01.json"), JSON.stringify({ observations: [r] })); file(row); writeFileSync(path.join(d, "jwks", row.jwks_sha256 + ".json"), text);
    const throws = (re) => { try { indexOfDays(d); return false; } catch (e) { return re.test(e.message); } };
    t("the bytes are read, not the word of the day's file", Object.keys(indexOfDays(d)[G]).join() === thumbprint(jwk("a"))); writeFileSync(path.join(d, "jwks", row.jwks_sha256 + ".json"), text + " "); t("bytes that are not those of their name stop it", throws(/not those of the name/)); file(obs[1]); t("a look of another day in a day's file stops it", throws(/another day/));
    const j = path.join(d, "j.json"); writeFileSync(j, alone); const run = (...a) => spawnSync(process.execPath, [path.join(HERE, "check.mjs"), "--issuer", G, "--jwks", j, ...a], { encoding: "utf8" });
    const no = run("--at", "2026-11-02T00:00:00Z"); t("check.mjs says why, and prints no trust", no.status === 1 && /key_not_served_then/.test(no.stdout) && /a look in between did not find it/.test(no.stdout) && !/--trust/.test(no.stdout), no.stdout); t("check.mjs: vouched for on the day it was served", run("--at", "2026-10-29T00:00:00Z").status === 0);
    t("check.mjs: a window in words, a misspelt option or a missing value is not understood", [["--window-days", "seven"], ["--window", "3"], ["--window-days"]].every((a) => run("--at", "2026-10-29T00:00:00Z", ...a).status === 2));
  } finally { rmSync(d, { recursive: true, force: true }); }
}

// 2026-12-22: a day on which one issuer did not answer (issuerHealth, health.mjs)
const okRow = (name) => ({ name, keys: [{ thumbprint: "t" }] });
const noRow = (name) => ({ name, error: "discovery_status", discovery_status: 0 });
const dayOf = (day, ...rows) => ({ day, observations: rows });
let hh = issuerHealth([dayOf("2026-12-20", okRow("google"), okRow("entra")), dayOf("2026-12-21", okRow("google"), okRow("entra"))]);
t("health: every issuer observed today is complete, nothing missing", hh.complete && hh.day === "2026-12-21" && !hh.missing.length && !hh.red.length, JSON.stringify(hh));
hh = issuerHealth([dayOf("2026-12-20", okRow("google"), okRow("entra")), dayOf("2026-12-21", okRow("google"), noRow("entra"))]);
t("health: one issuer down for one day: not complete (not stamped), a warning, not red", !hh.complete && hh.missing.join() === "entra" && hh.streaks.entra === 1 && !hh.red.length, JSON.stringify(hh));
hh = issuerHealth([dayOf("2026-12-20", okRow("google"), noRow("entra")), dayOf("2026-12-21", okRow("google"), noRow("entra"))]);
t("health: the same issuer down " + RED_DAYS + " days running: red", RED_DAYS === 2 && hh.red.join() === "entra" && hh.streaks.entra === 2, JSON.stringify(hh));
hh = issuerHealth([dayOf("2026-12-20", noRow("google"), okRow("entra")), dayOf("2026-12-21", okRow("google"), noRow("entra"))]);
t("health: two different issuers on two days: each one day, not red", !hh.red.length && hh.streaks.entra === 1, JSON.stringify(hh));
hh = issuerHealth([dayOf("2026-12-19", okRow("google"), noRow("entra")), dayOf("2026-12-21", okRow("google"), noRow("entra"))]);
t("health: a day with no file ends the count (2026-12-20 missing)", !hh.red.length && hh.streaks.entra === 1, JSON.stringify(hh));
hh = issuerHealth([dayOf("2026-12-21", okRow("google"), noRow("entra")), dayOf("2026-12-20", okRow("google"), noRow("entra")), dayOf("2026-12-19", noRow("google"), noRow("entra"))]);
t("health: files in any order; three days running is red too", hh.red.join() === "entra" && hh.streaks.entra === 3 && hh.missing.join() === "entra", JSON.stringify(hh));
// the CLI on a scratch folder: today partial, yesterday partial for the same issuer
const scratch = mkdtempSync(path.join(tmpdir(), "issuer-keys-health-"));
try {
  writeFileSync(path.join(scratch, "2026-12-20.json"), JSON.stringify(dayOf("2026-12-20", okRow("google"), noRow("entra"))));
  writeFileSync(path.join(scratch, "2026-12-21.json"), JSON.stringify(dayOf("2026-12-21", okRow("google"), noRow("entra"))));
  writeFileSync(path.join(scratch, "2026-12-21.json.ots"), "x");
  const gho = path.join(scratch, "gh_output");
  const so = execFileSync(process.execPath, [path.join(HERE, "health.mjs"), "--dir", scratch, "--github-output", gho], { encoding: "utf8" });
  t("health.mjs: ::error:: for the issuer down two days, complete=false red=true, exit 0",
    /::error::entra was not observed on 2026-12-21 \(2 days running\)/.test(so) && rf(gho, "utf8") === "complete=false\nred=true\n", so);
  writeFileSync(path.join(scratch, "2026-12-20.json"), JSON.stringify(dayOf("2026-12-20", okRow("google"), okRow("entra"))));
  writeFileSync(gho, "");
  const s2 = execFileSync(process.execPath, [path.join(HERE, "health.mjs"), "--dir", scratch, "--github-output", gho], { encoding: "utf8" });
  t("health.mjs: one day down is ::warning::, complete=false red=false", /::warning::entra was not observed/.test(s2) && !/::error::/.test(s2) && rf(gho, "utf8") === "complete=false\nred=false\n", s2);
} finally { rmSync(scratch, { recursive: true, force: true }); }

console.log("");
console.log("=== " + pass + " / " + (pass + fail) + (fail ? " 不合格あり" : " 合格") + " (issuer-keys-v0) ===");
process.exit(fail ? 1 : 0);
