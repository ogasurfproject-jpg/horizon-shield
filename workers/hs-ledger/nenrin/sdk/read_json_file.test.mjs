// read_json_file.test.mjs : every command of the npm package refuses a file it cannot read (not there, empty, cut short, not
// JSON, not UTF-8 without a BOM) with exit 4 and the two lines, before it checks anything, and still reads the same JSON written as UTF-8 (nenrin-verify 0.12.0).
//   node read_json_file.test.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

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
};
const plain = join(t, "plain.json");
writeFileSync(plain, text);
const cmds = [
  ["nenrin-verify", ["nenrin_verify.mjs", "F"]],
  ["nenrin-verify", ["nenrin_verify.mjs", "furui-vectors", "F"]],
  ["tsugi-verify", ["tsugi_verify.mjs", "F"]],
  ["tsugi-verify", ["tsugi_verify.mjs", "G", "--pool", "F", "--q", "2"]],
  ["nenrin-agreement-verify", ["agreement_cli.mjs", "F"]],
  ["nenrin-agreement-verify", ["agreement_cli.mjs", "G", "--keys", "F"]],
  ["nenrin-tsunagi", ["tsunagi.mjs", "score", "nenrin-interop-v0", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "intake", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "bind", "F"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "span", "F", "G"]],
  ["nenrin-trace-verify", ["trace_verify.mjs", "--batch", "intake", "F", join(t, "o.json")]],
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
    const a = argv.map((x) => (x === "F" ? f : x === "G" ? plain : x));
    a[0] = join(HERE, a[0]);
    const p = spawnSync(process.execPath, a, { encoding: "utf8" });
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
console.log(fail ? fail + " of " + n + " FAILED" : "ALL PASS (" + n + "): every command refuses an unreadable file with exit 4 and two lines");
process.exit(fail ? 1 : 0);
