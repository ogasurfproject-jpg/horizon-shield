// canon() writes RFC 8785 member order (UTF-16 code units), also for names that look like numbers.
// The three digests below were written by a separate Python program (keys sorted by their UTF-16 code units), not by
// canon(), so a helper that is wrong on both sides cannot pass them.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canon, sha256Hex } from "../src/canon.js";

const hex = (s) => createHash("sha256").update(s, "utf8").digest("hex");
// The form canon() had before: keys sorted into a new object, then JSON.stringify.
const sortedIntoObject = (v) => JSON.stringify((function f(x) {
  if (Array.isArray(x)) return x.map(f);
  if (x && typeof x === "object") { const o = {}; for (const k of Object.keys(x).sort()) { if (x[k] !== undefined) o[k] = f(x[k]); } return o; }
  return x;
})(v));
let n = 0;
const ok = async (name, fn) => { await fn(); n++; };

const T = { payer: "P", destination: "D", token: "T", chain: "C", amount: 12, mode: "exact", revision: 1 };

await ok("names that look like numbers, against the Python digest", () => {
  const t = { ...T, 2: "two", 10: "ten" };
  assert.equal(canon(t), '{"10":"ten","2":"two","amount":12,"chain":"C","destination":"D","mode":"exact","payer":"P","revision":1,"token":"T"}');
  assert.equal(hex(canon(t)), "692ba3b5fecfdd4d1199b28401abf17bbcbe6fc5e4640449612d5496803e2120");
  assert.notEqual(hex(sortedIntoObject(t)), hex(canon(t)), "the old form puts 2 before 10");
});

await ok("the same one level down", () => {
  const t = { ...T, lines: { 3: 3, 20: 2, 100: 1 } };
  assert.equal(hex(canon(t)), "be4304026608e642bb8c39b375517dca2b45968390fea975d241b37c0cbda575");
  assert.ok(canon(t).includes('"lines":{"100":1,"20":2,"3":3}'));
});

await ok("one name above U+FFFF, one just below it: UTF-16 code units, as RFC 8785 asks", () => {
  const t = { ...T, "": 1, "😀": 2 };
  assert.equal(hex(canon(t)), "19cd8584376b1a45ca985009b9976143b1fd49f4cad2a53cbd5ea84ab979b983");
  assert.ok(canon(t).endsWith('"😀":2,"":1}'));
});

await ok("the order the names were added in does not matter", () => {
  assert.equal(canon({ 10: 1, b: 2, 2: 3, a: 4 }), canon({ a: 4, 2: 3, b: 2, 10: 1 }));
  assert.equal(canon({ 10: 1, b: 2, 2: 3, a: 4 }), '{"10":1,"2":3,"a":4,"b":2}');
});

await ok("arrays, nulls, nesting, escapes", () => {
  assert.equal(canon([{ b: 1, a: [2, { d: null, c: "x\"y\n" }] }, "é", -0, 1.5]), '[{"a":[2,{"c":"x\\"y\\n","d":null}],"b":1},"é",0,1.5]');
});

await ok("what JSON.stringify leaves out stays out", () => {
  assert.equal(canon({ a: undefined, b: 1, c: () => 1 }), '{"b":1}');
  assert.equal(canon([undefined, () => 1, 1]), "[null,null,1]");
  assert.equal(canon(undefined), undefined);
});

await ok("a non-finite number is refused at any depth", () => {
  assert.throws(() => canon(NaN), /non-finite/);
  assert.throws(() => canon({ a: [1, Infinity] }), /non-finite/);
});

await ok("without names that look like numbers, the bytes are the ones the old form wrote", () => {
  let seed = 20261227;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const word = () => "abcdefghijklmnopqrstuvwxyz_".split("").filter(() => rnd() < 0.3).join("") || "k";
  const value = (d) => {
    const r = rnd();
    if (d > 2 || r < 0.3) return Math.floor(rnd() * 2e6) - 1e6;
    if (r < 0.5) return word() + "éあ";
    if (r < 0.6) return null;
    if (r < 0.8) return [value(d + 1), value(d + 1)];
    const o = {};
    for (let i = 0; i < 4; i++) o[word()] = value(d + 1);
    return o;
  };
  for (let i = 0; i < 2000; i++) {
    const v = { [word()]: value(0), [word()]: value(0), lines: [value(0)] };
    assert.equal(canon(v), sortedIntoObject(v));
  }
});

await ok("the published sample report is written byte for byte as before", async () => {
  const bytes = readFileSync(new URL("./fixtures/sample_report.json", import.meta.url), "utf8");
  assert.equal(canon(JSON.parse(bytes)), bytes);
  assert.equal(await sha256Hex(canon(JSON.parse(bytes))), "5f59307d0da2ab5179fab418045cd0b1177658777aff37cc360d3b86f762b4f9");
});

console.log(`canon ok ${n}/9`);
