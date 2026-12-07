#!/usr/bin/env node
// TSUNAGI batch adapter for the serializer of AER-1's JavaScript conformance runner (zambodotdev/aer-1, conformance.js),
// on the corpus a2a-task-evidence-canon-v0/codepoint-ascii-integer.
//
//     cd <aer-1 checkout> && node aer1_canon_batch.mjs conformance.js <in.json> <out.json>
//
// conformance.js serializes with canonicalJson(value), the canonical JSON of the draft's Section 7.1 as the runner
// writes it: member names by code point, JSON.stringify, then every character from U+007F up as \uXXXX in lower case
// hex. The runner is a script, not a module: it exports nothing, and its last statement, process.exitCode = main();,
// runs its corpus. This adapter reads its text, requires that statement to be the last one, leaves that one statement
// out, and evaluates the rest in a fresh context that has the runner's own require; that defines the runner's functions
// and constants and runs nothing else. Then, for each case of the batch the board writes, [{"name", "input"}, ...], it
// parses the input with that context's JSON.parse, calls canonicalJson on it and writes
// {"<case>": {"canonical_hex": "<lower case hex of the UTF-8 bytes>"}}; a case the function throws on is
// {"<case>": {"error": "..."}}. If the text does not end with that statement, or does not define the function, the
// adapter says so and exits 3, so the cell shows that the board's adapter needs updating, not a wrong answer. The board
// compares every answer with the corpus itself; this adapter decides nothing. The SHA-256 of the file it read is printed
// to stderr. Node.js standard library only.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

const LAST = "process.exitCode = main();";
const FUNCTION = "canonicalJson";

function run(argv) {
  if (argv.length !== 3) {
    console.error("usage: node aer1_canon_batch.mjs <conformance.js> <in.json> <out.json>");
    return 2;
  }
  const runner = path.resolve(argv[0]);
  const name = path.basename(runner);
  const raw = readFileSync(runner);
  console.error(`aer1_canon_batch: ${name} sha256 ${createHash("sha256").update(raw).digest("hex")}`);
  let src = raw.toString("utf8").replace(/\s+$/, "");
  if (!src.endsWith(LAST)) {
    console.error(`aer1_canon_batch: ${name} does not end with ${LAST}; the board's adapter needs updating`);
    return 3;
  }
  src = src.slice(0, src.length - LAST.length);
  if (src.startsWith("#!")) src = "//" + src.slice(2);   // the hashbang line, kept as a comment so line numbers stay
  const context = vm.createContext({
    require: createRequire(runner), module: { exports: {} }, exports: {},
    __filename: runner, __dirname: path.dirname(runner),
    console, Buffer, TextEncoder, TextDecoder, URL,
    process: { argv: [process.argv[0], runner], env: {}, exitCode: undefined, platform: process.platform,
               versions: process.versions },
  });
  let fn;
  try {
    fn = vm.runInContext(`${src}\n;(typeof ${FUNCTION} === "function" ? ${FUNCTION} : undefined);\n`, context,
                         { filename: runner });
  } catch (e) {
    console.error(`aer1_canon_batch: ${name} without its last statement threw ${e && e.name}: ${e && e.message}`);
    return 3;
  }
  if (typeof fn !== "function") {
    console.error(`aer1_canon_batch: ${name} defines no ${FUNCTION}; the board's adapter needs updating`);
    return 3;
  }
  const parse = vm.runInContext("JSON.parse", context);
  const cases = JSON.parse(readFileSync(argv[1], "utf8"));
  const out = {};
  for (const c of cases) {
    try {
      const s = fn(parse(c.input));
      if (typeof s !== "string") throw new TypeError(`${FUNCTION} returned ${typeof s}, not a string`);
      out[c.name] = { canonical_hex: Buffer.from(s, "utf8").toString("hex") };
    } catch (e) {   // a failure is recorded as this case's answer, never hidden
      out[c.name] = { error: `${e && e.name}: ${e && e.message}`.slice(0, 200) };
    }
  }
  writeFileSync(argv[2], JSON.stringify(out));
  return 0;
}

process.exitCode = run(process.argv.slice(2));
