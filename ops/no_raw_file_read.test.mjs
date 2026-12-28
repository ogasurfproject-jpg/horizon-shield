// ops/no_raw_file_read.test.mjs
//
// ops/no_raw_file_read.mjs の試験。共通の 1 本を通らない読み方の悪い例が全部引っかかり、通してよい形が通ることを
// 確かめる。次に、共通の 1 本の JavaScript と Python が、同じ byte の形 (sdk-go の testdata にある
// byte_boundary_refusals.json、Python の read_json_file.py が作った物) に同じ答えと同じ 2 行を出すことを確かめる
// (Go は go test、Java は release の workflow が同じ file で確かめる)。最後に、今の木を走査して終了コード 0 になる
// ことも確かめる。
//
//   node ops/no_raw_file_read.test.mjs
//
// 終了コード 0 = 全部通った、1 = どれかが落ちた。

import { reexecWithParser } from "./no_swallowed_read.mjs";
import { analyzeJs, analyzePy, analyzeLines, block, ROOT } from "./no_raw_file_read.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

reexecWithParser(import.meta.url);

let fail = 0;
const chk = (name, ok, extra) => { console.log((ok ? "PASS  " : "FAIL  ") + name + (ok || !extra ? "" : "\n      " + extra)); if (!ok) fail++; };
const N = "workers/hs-ledger/nenrin";

// ---------------------------------------------------------------- JS
const JS_BAD = [
  ["readFileSync with utf8 in a CLI main", `function main(p) { return JSON.parse(readFileSync(p, "utf8")); }`],
  ["fs.readFileSync, member call", `import fs from "node:fs"; export function load(p) { return fs.readFileSync(p).toString(); }`],
  ["readFile at the top level", `const t = readFileSync(process.argv[2], "utf8");`],
  ["an arrow function", `const load = (p) => JSON.parse(readFileSync(p, "utf8"));`],
];
for (const [n, src] of JS_BAD) chk("js flagged: " + n, analyzeJs(src).length === 1, JSON.stringify(analyzeJs(src)));
const JS_GOOD = [
  ["inside readCheckedBytes", `export function readCheckedBytes(path) { const b = readFileSync(path); return b; }`],
  ["readJsonFile", `function main(p) { return readJsonFile(p); }`],
  ["writeFileSync is not a read", `function save(p, t) { writeFileSync(p, t); }`],
];
for (const [n, src] of JS_GOOD) chk("js passes: " + n, analyzeJs(src).length === 0, JSON.stringify(analyzeJs(src)));

// ---------------------------------------------------------------- Python
const t = mkdtempSync(path.join(tmpdir(), "no-raw-read-"));
const PY = [
  ["open for reading, text", `def main(p):\n    return open(p, encoding="utf-8").read()\n`, 1],
  ["open with rb", `def main(p):\n    with open(p, "rb") as f:\n        return f.read()\n`, 1],
  ["json.load of open", `import json\ndef main(p):\n    return json.load(open(p))\n`, 2],
  ["pathlib read_text", `import pathlib\ndef main(p):\n    return pathlib.Path(p).read_text()\n`, 1],
  ["open for writing", `def save(p, t):\n    with open(p, "w", encoding="utf-8") as f:\n        f.write(t)\n`, 0],
  ["open with mode= a", `def save(p, t):\n    open(p, mode="a").write(t)\n`, 0],
  ["inside read_checked_bytes", `def read_checked_bytes(p):\n    with open(p, "rb") as f:\n        return f.read()\n`, 0],
  ["urllib opener .open is not a file", `import urllib.request\ndef get(req):\n    return urllib.request.build_opener().open(req)\n`, 0],
];
const files = PY.map(([n, src], i) => { const f = path.join(t, "c" + i + ".py"); writeFileSync(f, src); return f; });
const pr = analyzePy(files);
chk("python analyzer runs", !pr.error, pr.error);
if (!pr.error) PY.forEach(([n, , want], i) => chk("python " + (want ? "flagged" : "passes") + ": " + n, pr.results[i].hits.length === want, JSON.stringify(pr.results[i].hits)));

// ---------------------------------------------------------------- Go and Java
chk("go flagged: os.ReadFile in a command", analyzeLines(`func vectors(path string) int {\n\tb, err := os.ReadFile(path)\n`, "go").length === 1);
chk("go passes: inside ReadCheckedFile", analyzeLines(`func ReadCheckedFile(path string) ([]byte, error) {\n\tb, err := os.ReadFile(path)\n`, "go").length === 0);
chk("java flagged: Files.readAllBytes in a command", analyzeLines(`    static int vectors(String path) {\n        Object doc = Json.parse(Files.readAllBytes(Paths.get(path)));\n`, "java").length === 1);
chk("java passes: inside readChecked", analyzeLines(`    static byte[] readChecked(String path) throws IOException {\n        byte[] b = Files.readAllBytes(Paths.get(path));\n`, "java").length === 0);

// ---------------------------------------------------------------- the copied block
const canon = block(readFileSync(path.join(ROOT, N, "sdk-python/src/nenrin_verify/read_json_file.py"), "utf8"));
chk("read_json_file.py has its block", !!canon && ["sniff(b)", "json_form(", "cannot_open(", "refusal_lines("].every((x) => canon.includes("def " + x)));
for (const rel of [N + "/witness-kit/kit/furui_witness.py", "tools/attribution/find_contributions.py"]) {
  chk(rel + " carries the block byte for byte", block(readFileSync(path.join(ROOT, rel), "utf8")) === canon);
}
chk("a changed block is told apart", block(canon.replace("Nothing was checked", "Nothing checked")) !== canon);

// ---------------------------------------------------------------- JavaScript and Python give the fixture's answers
const fx = JSON.parse(readFileSync(path.join(ROOT, N, "sdk-go/nenrinverify/testdata/byte_boundary_refusals.json"), "utf8"));
const R = await import(pathToFileURL(path.join(ROOT, N, "sdk/read_json_file.mjs")).href);
const pyFile = path.join(ROOT, N, "sdk-python/src/nenrin_verify/read_json_file.py");
const pyOut = spawnSync("python3", ["-I", "-c", `
import importlib.util, json, sys
s = importlib.util.spec_from_file_location("rjf", sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
out = []
doc = json.load(sys.stdin)
for c in doc["cases"]:
    b = bytes.fromhex(c["hex"]); x = m.sniff(b)
    out.append(None if x is None else [x[0], x[1], m.refusal_lines("PROG", "FILE", x[0], x[1])])
for c in doc["json_cases"]:
    b = bytes.fromhex(c["hex"]); x = m.sniff(b) or m.json_form(b)
    out.append(None if x is None else [x[0], x[1], m.refusal_lines("PROG", "FILE", x[0], x[1])])
print(json.dumps(out))`, pyFile], { input: JSON.stringify(fx), encoding: "utf8" });
chk("python reader runs on the fixture", pyOut.status === 0, pyOut.stderr);
const pyAns = pyOut.status === 0 ? JSON.parse(pyOut.stdout) : [];
chk("the fixture holds 19 byte forms and 31 JSON forms", fx.cases.length === 19 && fx.json_cases.length === 31);
[...fx.cases, ...fx.json_cases].forEach((c, i) => {
  const b = Buffer.from(c.hex, "hex");
  const s = i < fx.cases.length ? R.sniff(b) : R.sniff(b) || R.jsonForm(b);
  let lines = null;
  if (s) { const e = new R.UnreadableFile("FILE", s[0], s[1]); lines = "PROG: " + e.message + "\nPROG: fix: " + e.fix + "\n"; }
  const jsOk = c.readable ? s === null : (s && s[0] === c.kind && s[1] === c.form && lines === c.lines);
  chk("javascript: " + c.name + (c.readable ? " is read" : " is refused as " + c.kind), !!jsOk, JSON.stringify(s));
  const p = pyAns[i];
  const pyOk = c.readable ? p === null : (p && p[0] === c.kind && p[1] === c.form && p[2] === c.lines);
  chk("python: " + c.name, !!pyOk, JSON.stringify(p));
  if (c.readable && b.length) {
    const f = path.join(t, "r" + i + ".json");
    writeFileSync(f, b);
    // The table is about the form of one JSON text. The reader checks three more things: how deep the text goes, that a member
    // stands once, and that no number is longer than every Python reads. The verifier behind nenrin-agreement-verify answers the
    // first two by itself (once = false).
    const kind = (once) => { try { return Buffer.from(R.readTextFile(f, once), "utf8").equals(b) ? null : "other bytes"; } catch (x) { return x instanceof R.UnreadableFile ? x.kind : String(x); } };
    const long = c.name === "number_of_5000_digits" ? "long_number" : null;
    const want = { repeated_name: "repeated_name", nested_900: "too_deep" }[c.name] || long;
    chk("javascript: " + c.name + (long ? " is refused as " + long : " text is the bytes decoded exactly"), kind(false) === long, String(kind(false)));
    chk("javascript: " + c.name + (want ? " is refused as " + want : " is read") + " by every other command", kind(true) === want, String(kind(true)));
  }
});
for (const [p, want] of [[path.join(t, "none.json"), "there is no such file"], [t, "it is a directory"]]) {
  let e = null;
  try { R.readCheckedBytes(p); } catch (x) { e = x; }
  chk("javascript: " + want, e instanceof R.UnreadableFile && e.kind === "no_file" && e.form === want, String(e));
}
chk("UNREADABLE_EXIT is 4", R.UNREADABLE_EXIT === 4);

// ---------------------------------------------------------------- the tree
const run = spawnSync(process.execPath, ["--expose-internals", fileURLToPath(new URL("./no_raw_file_read.mjs", import.meta.url))], { encoding: "utf8" });
chk("the current tree has no read outside the one way (exit 0)", run.status === 0, (run.stdout + run.stderr).slice(-1500));

console.log(fail ? "\n" + fail + " FAILED" : "\nALL PASS (no_raw_file_read)");
process.exit(fail ? 1 : 0);
