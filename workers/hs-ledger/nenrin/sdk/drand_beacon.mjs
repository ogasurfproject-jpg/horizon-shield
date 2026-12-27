#!/usr/bin/env node
// drand beacon, checked offline: one round of drand's chained BLS beacon (scheme pedersen-bls-chained, the League of
// Entropy "default" network), with no network and no trust in the chain information file. The JavaScript twin of
// nenrin_verify/drand_beacon.py: the same report, key for key and byte for byte (sdk-python/tests/test_drand_beacon.py).
//
//   node drand_beacon.mjs RECORD --chain-info INFO.json [--previous-signature HEX]
//   node drand_beacon.mjs vectors VECTORS.json [--reports]
//
// Checks, in order: the chain hash recomputed from the information file (drand's chain.Info.Hash) equals the one the
// record carries; the scheme is pedersen-bls-chained; round_time = genesis + (round - 1) x period; randomness =
// sha256(signature); the BLS signature (G1 public key, G2 signature, message sha256(previous signature || round as
// uint64 BE), DST BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_); and two controls that must fail (the next round, one
// bit of the previous signature changed). BLS12-381 is @noble/curves 1.9.7, vendored in vendor/noble (VENDORED.json),
// so the package still has no dependencies.
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readCheckedBytes, readJsonFile, UnreadableFile, reportUnreadable } from "./read_json_file.mjs";
import { pathToFileURL } from "node:url";
import { bls12_381 } from "./vendor/noble/curves-1.9.7/esm/bls12-381.js";

export const SCHEMA = "nenrin-drand-beacon-v0";
export const SCHEME = "pedersen-bls-chained";
export const DST = "BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_";
export const DOES_NOT_ESTABLISH = [
  "that the drand network was honest: a valid signature shows the drand group's key signed this round",
  "that the record was written at round_time: a beacon bounds a record from below only if the record could not " +
    "have been made without it",
  "anything about a scheme other than pedersen-bls-chained",
];
const SAFE = Number.MAX_SAFE_INTEGER;

const isHex = (x, n) => typeof x === "string" && x.length === 2 * n && /^[0-9a-f]*$/.test(x);
const toN = (x) => (Number.isSafeInteger(x) ? x : null);
const sha256 = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
const hexBytes = (h) => Buffer.from(h, "hex");

export function chainHash(info) {
  const head = Buffer.alloc(12);
  head.writeUInt32BE(info.period, 0);
  head.writeBigInt64BE(BigInt(info.genesis_time), 4);
  const parts = [head, hexBytes(info.public_key), hexBytes(info.groupHash)];
  const bid = info.beaconID;
  if (!(bid === undefined || bid === null || bid === "" || bid === "default")) parts.push(Buffer.from(bid, "utf8"));
  return sha256(...parts).toString("hex");
}

export function message(previousSignature, round) {
  const r = Buffer.alloc(8);
  r.writeBigUInt64BE(BigInt(round));
  return sha256(previousSignature, r);
}

export function nobleVerify(publicKey, msg, signature) {
  try {
    return bls12_381.verify(new Uint8Array(signature), new Uint8Array(msg), new Uint8Array(publicKey)) === true;
  } catch {
    return false; // a malformed point is a signature that does not verify
  }
}

export function check(beacon, info, previousSignature = null, verify = nobleVerify) {
  const rep = {
    schema: SCHEMA, round: null, scheme: null, beacon_id: null, previous_signature_from: null,
    chain_hash: { from_chain_info: null, in_record: null, matches: false },
    round_time: { in_record: null, by_formula: null, matches: false },
    randomness_is_sha256_of_signature: false, signature_checked: false, signature_valid: null,
    controls: { next_round_rejected: null, altered_previous_rejected: null },
    problems: [], ok: false, does_not_establish: DOES_NOT_ESTABLISH,
  };
  const P = rep.problems;
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  if (!isObj(beacon)) { P.push("no_beacon"); return rep; }
  if (!isObj(info)) { P.push("no_chain_info"); return rep; }
  const rnd = toN(beacon.round), rt = toN(beacon.round_time);
  rep.round = rnd;
  rep.scheme = typeof info.schemeID === "string" ? info.schemeID : null;
  const meta = info.metadata;
  const bid = "beaconID" in info ? info.beaconID
    : meta !== null && typeof meta === "object" && !Array.isArray(meta) && "beaconID" in meta ? meta.beaconID : "default";
  rep.beacon_id = typeof bid === "string" ? bid : null;
  if ((previousSignature === null || previousSignature === undefined) && "previous_signature" in beacon) {
    previousSignature = beacon.previous_signature;
    rep.previous_signature_from = "record";
    if (previousSignature === undefined) previousSignature = null;
  } else if (previousSignature !== null && previousSignature !== undefined) {
    rep.previous_signature_from = "argument";
  } else {
    previousSignature = null;
  }
  let goodInfo = true;
  for (const [k, n] of [["public_key", 48], ["groupHash", 32]]) {
    if (!isHex(info[k], n)) { P.push("chain_info_bad:" + k); goodInfo = false; }
  }
  const period = toN(info.period), genesis = toN(info.genesis_time);
  for (const [k, v] of [["period", period], ["genesis_time", genesis]]) {
    if (v === null) { P.push("chain_info_bad:" + k); goodInfo = false; }
  }
  if (goodInfo && !(period > 0 && period < 2 ** 32)) { P.push("chain_info_bad:period"); goodInfo = false; }
  if (typeof rep.beacon_id !== "string") { P.push("chain_info_bad:beaconID"); goodInfo = false; }
  let goodBeacon = true;
  for (const [k, n] of [["chain_hash", 32], ["randomness", 32], ["signature", 96]]) {
    if (!isHex(beacon[k], n)) { P.push("beacon_bad:" + k); goodBeacon = false; }
  }
  if (!(rnd !== null && rnd >= 1)) { P.push("beacon_bad:round"); goodBeacon = false; }
  if (rt === null) { P.push("beacon_bad:round_time"); goodBeacon = false; }
  if (previousSignature === null) P.push("no_previous_signature");
  else if (!isHex(previousSignature, 96)) P.push("previous_signature_bad");
  if (rep.scheme !== SCHEME) P.push("scheme_not_checked_here");
  if (goodInfo) rep.chain_hash.from_chain_info = chainHash({ ...info, period, genesis_time: genesis, beaconID: bid });
  if (isHex(beacon.chain_hash, 32)) rep.chain_hash.in_record = beacon.chain_hash;
  rep.chain_hash.matches = Boolean(goodInfo && rep.chain_hash.from_chain_info === rep.chain_hash.in_record);
  if (goodInfo && !rep.chain_hash.matches) P.push("chain_hash_mismatch");
  if (goodInfo && rnd !== null && rnd >= 1 && rt !== null) {
    rep.round_time.in_record = rt;
    const f = BigInt(genesis) + (BigInt(rnd) - 1n) * BigInt(period);
    if (f >= -BigInt(SAFE) && f <= BigInt(SAFE)) {
      rep.round_time.by_formula = Number(f);
      rep.round_time.matches = rt === Number(f);
      if (!rep.round_time.matches) P.push("round_time_mismatch");
    } else {
      P.push("round_time_out_of_range");
    }
  }
  if (isHex(beacon.signature, 96) && isHex(beacon.randomness, 32)) {
    rep.randomness_is_sha256_of_signature = sha256(hexBytes(beacon.signature)).toString("hex") === beacon.randomness;
    if (!rep.randomness_is_sha256_of_signature) P.push("randomness_mismatch");
  }
  const ready = goodInfo && goodBeacon && rep.chain_hash.matches && rep.scheme === SCHEME && isHex(previousSignature, 96);
  if (ready && verify === null) P.push("signature_not_checked:install nenrin-verify[drand]");
  if (ready && verify !== null) {
    const pk = hexBytes(info.public_key), sig = hexBytes(beacon.signature), prev = hexBytes(previousSignature);
    rep.signature_checked = true;
    rep.signature_valid = Boolean(verify(pk, message(prev, rnd), sig));
    if (!rep.signature_valid) P.push("signature_invalid");
    const altered = Buffer.from(prev);
    altered[altered.length - 1] ^= 1;
    rep.controls.next_round_rejected = !verify(pk, message(prev, rnd + 1), sig);
    rep.controls.altered_previous_rejected = !verify(pk, message(altered, rnd), sig);
    if (rep.signature_valid && !(rep.controls.next_round_rejected && rep.controls.altered_previous_rejected)) P.push("control_not_rejected");
  }
  rep.ok = Boolean(ready && rep.signature_valid && rep.round_time.matches && rep.randomness_is_sha256_of_signature &&
    rep.controls.next_round_rejected && rep.controls.altered_previous_rejected && P.length === 0);
  return rep;
}

// sorted keys, no spaces: the same bytes as Python's json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)
export function canonical(x) {
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x !== null && typeof x === "object") {
    return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonical(x[k])).join(",") + "}";
  }
  return JSON.stringify(x);
}

export function readBeacon(raw) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch { return [null, "record_not_utf8"]; }
  let obj;
  try { obj = JSON.parse(text); } catch {
    try { obj = JSON.parse(text.split("\n", 1)[0]); } catch { return [null, "record_not_json"]; }
  }
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  if (isObj(obj) && isObj(obj.beacon)) return [obj.beacon, null];
  if (isObj(obj) && "signature" in obj && "round" in obj) return [obj, null];
  return [null, "record_has_no_beacon"];
}

const get = (rep, key) => key.split(".").reduce((v, p) => (v !== null && typeof v === "object" ? v[p] : undefined), rep);

export function runVectors(vectors, verify = nobleVerify) {
  let passed = 0;
  const lines = [], reports = [];
  for (const c of vectors.cases) {
    const rep = check(c.beacon, JSON.parse(c.chain_info_json), c.previous_signature ?? null, verify);
    reports.push([c.name, canonical(rep)]);
    const bad = Object.keys(c.expect).filter((k) => canonical(get(rep, k) ?? null) !== canonical(c.expect[k]));
    if (bad.length) lines.push("FAIL " + c.name + ": " + bad.map((k) => k + "=" + canonical(get(rep, k) ?? null) + " want " + canonical(c.expect[k])).join(", "));
    else { passed += 1; lines.push("ok   " + c.name); }
  }
  return { passed, total: vectors.cases.length, lines, reports };
}

function main(argv) {
  if (argv[0] === "vectors") {
    if (argv.length < 2) { console.error("usage: node drand_beacon.mjs vectors VECTORS.json [--reports]"); return 2; }
    const v = readJsonFile(argv[1]);
    const r = runVectors(v);
    if (argv.includes("--reports")) {
      for (const [n, t] of r.reports) process.stdout.write(n + "\t" + t + "\n");
    } else {
      for (const l of r.lines) console.log(l);
      console.log(`${r.passed}/${r.total} drand vectors give the expected verdict (javascript)`);
    }
    return r.passed === r.total ? 0 : 1;
  }
  let info = null, prev = null;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--chain-info" && i + 1 < argv.length) info = argv[++i];
    else if (argv[i] === "--previous-signature" && i + 1 < argv.length) prev = argv[++i].toLowerCase();
    else rest.push(argv[i]);
  }
  if (rest.length !== 1 || info === null) {
    console.error("usage: node drand_beacon.mjs RECORD --chain-info INFO.json [--previous-signature HEX]");
    return 2;
  }
  const [beacon, why] = readBeacon(readCheckedBytes(rest[0], "lines"));
  const rep = check(beacon, readJsonFile(info), prev);
  if (why) rep.problems.unshift(why);
  console.log(JSON.stringify(JSON.parse(canonical(rep)), null, 2));
  return rep.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { process.exitCode = reportUnreadable("nenrin-drand-beacon", e); }
}
