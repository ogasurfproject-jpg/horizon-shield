// read_json_file.test.mjs : every command of the npm package refuses a file it cannot read (not there, empty, cut short, not
// JSON, not UTF-8 without a BOM) with exit 4 and the two lines, before it checks anything, and still reads the same JSON written as UTF-8 (nenrin-verify 0.12.0).
//   node read_json_file.test.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { repeatedForm, repeatedName, UnreadableFile, readCheckedBytes } from "./read_json_file.mjs";
import { readOutput } from "./tsunagi.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const t = mkdtempSync(join(tmpdir(), "rjf-"));
const text = '{"cases":[],"note":"probe A","records":[]}';
const forms = {
  utf8_bom: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]),
  utf16le_bom: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]),
  utf16le: Buffer.from(text, "utf16le"),
  utf16be_bom: Buffer.from("﻿" + text, "utf16le").swap16(),
  bad_byte: Buffer.from(text.replace("A", "\u0000")).map((x) => (x === 0 ? 0xe9 : x)),
  empty: Buffer.alloc(0),
  cut_short: Buffer.from(text.slice(0, 20)),
  two_texts: Buffer.from(text + "\n" + text + "\n"),
  not_there: null,
  repeated_name: Buffer.from('{"cases":[],"note":"probe A","records":[],"note":"probe B"}'),
};
// agreement-verify alone reads on when a member is named twice: it has a verdict on such a record, duplicate_json_key
const readsOn = (a) => a[0] === "agreement_cli.mjs" && a[1] === "F";
const plain = join(t, "plain.json");
writeFileSync(plain, text);
const cmds = [
  ["nenrin-verify", ["nenrin_verify.mjs", "F"]],
  ["nenrin-verify", ["nenrin_verify.mjs", "furui-vectors", "F"]],
  ["tsugi-verify", ["tsugi_verify.mjs", "F"]],
  ["tsugi-verify", ["tsugi_verify.mjs", "G", "--pool", "F", "--q", "2"]],
  ["nenrin-agreement-verify", ["agreement_cli.mjs", "F"]],
  ["nenrin-agreement-verify", ["agreement_cli.mjs", "G", "--keys", "F"]],
  ["nenrin-agreement-verify", ["agreement_cli.mjs", "G", "--keys=F"]],
  ["nenrin-tsunagi", ["tsunagi.mjs", "score", "nenrin-interop-v0", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "intake", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "bind", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "span", "F", "G"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "--batch", "intake", "F", join(t, "o.json")]],
  ["tsunagi_reference_batch", ["tsunagi_reference_batch.mjs", "F", join(t, "o.json")]],
  ["nenrin-trace-pin", ["trace_pin_cli.mjs", "F"]],
  ["nenrin-drand-beacon", ["drand_beacon.mjs", "F", "--chain-info", "G"]],
  ["nenrin-drand-beacon", ["drand_beacon.mjs", "G", "--chain-info", "F"]],
  ["nenrin-drand-beacon", ["drand_beacon.mjs", "vectors", "F"]],
];
let fail = 0, n = 0;
for (const [name, b] of Object.entries(forms)) {
  const f = join(t, name + ".json");
  if (b) writeFileSync(f, b);
  for (const [prog, argv] of cmds) {
    if (name === "two_texts" && argv[0] === "drand_beacon.mjs" && argv[1] === "F") continue;   // a drand record may be JSON lines
    const a = argv.map((x) => (x === "F" ? f : x === "G" ? plain : x.replace(/=F$/, () => "=" + f)));
    a[0] = join(HERE, a[0]);
    const p = spawnSync(process.execPath, a, { encoding: "utf8" });
    if (name === "repeated_name" && readsOn(argv)) {
      n++;
      if (p.status === 4) { fail++; console.log("FAIL  " + name + "  " + argv.join(" ") + " must read it on"); }
      continue;
    }
    const lines = p.stderr.split("\n");
    const ok = p.status === 4 && p.stdout === "" && lines[0].startsWith(prog + ": could not read " + f + ": ")
      && lines[0].endsWith(". Nothing was checked.") && lines[1].startsWith(prog + ": fix: ") && lines.length === 3;
    n++;
    if (!ok) { fail++; console.log("FAIL  " + name + "  " + argv.join(" ") + "  exit " + p.status + "\n      " + p.stderr.slice(0, 300)); }
  }
  const p = spawnSync(process.execPath, [join(HERE, "nenrin_verify.mjs"), plain], { encoding: "utf8" });
  n++;
  if (p.status !== 1 || !p.stdout.includes('"verdict"')) { fail++; console.log("FAIL  the UTF-8 file is still read and refused as a bundle (exit 1)"); }
}
// the shared table (made by nenrin_verify/read_json_file.py): the same first name and the same words in every language
const table = join(HERE, "..", "sdk-go", "nenrinverify", "testdata", "byte_boundary_refusals.json");
if (existsSync(table)) {
  const cases = JSON.parse(readFileSync(table, "utf8")).record_cases;
  if (cases.length !== 42) { fail++; console.log("FAIL  " + cases.length + " record cases"); }
  for (const c of cases) {
    const f = join(t, "record.json");
    writeFileSync(f, Buffer.from(c.hex, "hex"));
    const name = c.kind === "repeated_name" || c.readable ? repeatedName(readFileSync(f, "utf8")) : null;
    let e = null;
    try { readCheckedBytes(f); } catch (x) { e = x; }
    n++;
    const ok = c.readable ? name === null && e === null
      : (c.kind !== "repeated_name" || (name !== null && repeatedForm(name) === c.form)) && e instanceof UnreadableFile && e.form === c.form && e.kind === c.kind
        && "PROG: " + e.message.replace(f, "FILE") + "\nPROG: fix: " + e.fix + "\n" === c.lines;
    if (!ok) { fail++; console.log("FAIL  record case " + c.name); }
    if ((c.readable || c.kind === "repeated_name") && readCheckedBytes(f, "text", false).length !== c.hex.length / 2) { fail++; console.log("FAIL  " + c.name + " with once = false"); }
  }
}
// JSON lines: a name may come again in the next line, not twice in one
const log = join(t, "log.jsonl");
for (const [text, want] of [['{"a":1}\n{"a":2}\n', null], ['{"a":1}\n{"b":1,"b":2}\n', "repeated_name"], ['{"a":1,\n"a":2}', "repeated_name"],
  ['{"a":1}\n\n \t\r\n{"a":2}', null], ['{"a":1}\n{"a":1,"a":NaN}\n', "not_json"],
  ['{"a":1}\n{"n":' + "9".repeat(5000) + ',"a":1,"a":2}\n', "repeated_name"],
  ['{"a":1}\n{"a":1,\n"a":2}\n', "not_json"], ['{"a":1}\n{"a":1,"a":2', "not_json"],
  ['{"a":1}\n{"n":' + "9".repeat(641) + "}\n", "long_number"], ['{"a":1}\n{"n":"' + "9".repeat(641) + '"}\n', null],
  ['{"a":1}\n' + "[".repeat(201) + "]".repeat(201), "too_deep"]]) {
  writeFileSync(log, text);
  let kind = null;
  try { readCheckedBytes(log, "lines"); } catch (e) { kind = e.kind; }
  n++;
  if (kind !== want) { fail++; console.log("FAIL  JSON lines " + JSON.stringify(text) + ": " + kind); }
}
// both files of an agreement command are looked at before the record is judged
const bad = join(t, "keys_twice.json"), dup = join(t, "repeated_name.json");
writeFileSync(bad, '{"https://a.example/k":"AAAA","https://a.example/k":"BBBB"}');
const both = spawnSync(process.execPath, [join(HERE, "agreement_cli.mjs"), dup, "--keys", bad], { encoding: "utf8" });
n++;
if (both.status !== 4 || !both.stderr.includes("keys_twice.json")) { fail++; console.log("FAIL  a record and a --keys file that name a member twice: exit " + both.status); }
// a text of any size: a string of 5,000,000 escapes, and 3,000,000 brackets (a regular expression that skipped the
// escapes ended in "Maximum call stack size exceeded" and exit 1, the verdict "refused")
for (const [what, text, want] of [["5,000,000 escapes", '{"a":"' + "\\\\".repeat(5e6) + '"}', null],
  ["5,000,000 escapes and a name twice", '{"a":"' + "\\\\".repeat(5e6) + '","a":1}', "repeated_name"],
  ["3,000,000 deep", "[".repeat(3e6) + "]".repeat(3e6), "too_deep"]]) {
  writeFileSync(log, text);
  let kind = null;
  try { readCheckedBytes(log); } catch (e) { kind = e.kind || String(e); }
  n++;
  if (kind !== want) { fail++; console.log("FAIL  " + what + ": " + kind); }
}
// an implementation's output that names a case twice is no output: the last of the two would be scored
const outp = join(t, "out.json");
for (const [text, want] of [['{"a":{"verdict":"accepted"},"a":{"verdict":"refused"}}', "ValueError"], ['{"a":{"verdict":"accepted"}}', null]]) {
  writeFileSync(outp, text);
  let name = null;
  try { readOutput(outp); } catch (e) { name = e.name; }
  n++;
  if (name !== want) { fail++; console.log("FAIL  readOutput " + text + ": " + name); }
}
console.log(fail ? fail + " of " + n + " FAILED" : "ALL PASS (" + n + "): every command refuses an unreadable file with exit 4 and two lines");
process.exit(fail ? 1 : 0);
