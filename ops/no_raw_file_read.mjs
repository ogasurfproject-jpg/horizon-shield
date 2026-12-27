// ops/no_raw_file_read.mjs
//
// 配っている読む側 (npm と PyPI の nenrin-verify、sdk-go、sdk-java、証人の kit、帰属の道具) が、渡された file を
// 共通の 1 本を通さずに読んでいないかを見張る。
//
// なぜ要るか (2026-12-27)。読む側が file を readFileSync(path, "utf8") や open(path, encoding="utf-8") で読むと、
// BOM 付きの UTF-8、UTF-16 (Windows PowerShell 5.1 の > と Out-File が書く)、壊れた byte で、「読めなかった」とは
// 言わずに例外で落ちるか、黙って U+FFFD に置き換えて判定まで進んだ。どちらも終わりの数は合否と同じ 1 か 2 だった。
// 共通の 1 本 (JS は workers/hs-ledger/nenrin/sdk/read_json_file.mjs、Python は nenrin_verify/read_json_file.py、
// Go は nenrinverify/readfile.go、Java は ReadFile.java) は、UTF-8 で BOM も NUL も無い byte だけを読み、
// ほかは「読めなかった。何も調べていない」と言って終わりの数 4 を返す。直した後に、同じ読み方がまた書かれない
// ことを見張るのがこれ。
//
//   node ops/no_raw_file_read.mjs           走査する
//   node ops/no_raw_file_read.mjs --list    走査した file の一覧も出す
//
// 終了コード 0 = 許可リスト外の該当なし、2 = 該当あり (場所を全部名指しする)、
//            3 = 構文解析器が使えない、または file が解析できない (通ったことにはしない)。
//
// 拾う形。
//   js-read     readFileSync( / readFile( の呼び出し (fs.readFileSync なども)。readCheckedBytes の中は通す。
//   py-read     open( で読む (mode に w a x が無い)、json.load(、.read_text( / .read_bytes(。read_checked_bytes の中は通す。
//   go-read     os.ReadFile( / ioutil.ReadFile(。ReadCheckedFile の中は通す。
//   java-read   Files.readAllBytes( / Files.readString(。readChecked の中は通す。
//   py-block    furui_witness.py と find_contributions.py は 1 file で配る道具なので、read_json_file.py の
//               「read_json_file block」を同じ byte で持つ。違えば該当。
// JS と Python は本物の構文解析器 (Node 同梱の acorn と Python の ast) で木を作って、囲む関数の名を見る。Go と Java
// は行で見る (囲む関数は、その行より前で最後に始まった func / メソッドの名)。
//
// 許可リスト (ALLOW) に足すときは、なぜ読み替えの心配が無いのかを reason に一行で書く。reason の無い項目は受け付けない。

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reexecWithParser, parse } from "./no_swallowed_read.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
const N = "workers/hs-ledger/nenrin";

// file + fn (囲む関数の名、無ければ <top>) + kind で一致させる。1 項目は 1 件にだけ当たる。
export const ALLOW = [
  { file: N + "/sdk/tsunagi.mjs", fn: "pack", kind: "js-read",
    reason: "the package's own tsunagi_corpora.json, found beside the module, not a file anyone hands in" },
  { file: N + "/sdk/tsunagi.mjs", fn: "<top>", kind: "js-read",
    reason: "the usage text, read from the module's own source" },
  { file: N + "/sdk/tsunagi.mjs", fn: "run", kind: "js-read",
    reason: "the last 4096 bytes of the scored program's stderr, shown as a tail and never parsed" },
  { file: N + "/sdk/tsunagi.mjs", fn: "readOutput", kind: "js-read",
    reason: "the scored program's output: an unreadable one scores 0 with the reason (run); a file handed to score is checked first by readCheckedBytes" },
  { file: N + "/sdk-python/src/nenrin_verify/cli.py", fn: "selftest", kind: "py-read", count: 2,
    reason: "the package's own selftest.json" },
  { file: N + "/sdk-python/src/nenrin_verify/cli.py", fn: "tsugi_selftest", kind: "py-read",
    reason: "the package's own tsugi_selftest.json.gz, read as gzip bytes" },
  { file: N + "/sdk-python/src/nenrin_verify/agreement_verify.py", fn: "load_keys", kind: "py-read",
    reason: "vendored byte for byte from agreement-v0; cli.agreement_main checks the --keys file first" },
  { file: N + "/sdk-python/src/nenrin_verify/agreement_verify.py", fn: "load_successions", kind: "py-read",
    reason: "vendored byte for byte; the same --keys file, checked first by cli.agreement_main" },
  { file: N + "/sdk-python/src/nenrin_verify/agreement_verify.py", fn: "main", kind: "py-read",
    reason: "vendored byte for byte; cli.agreement_main checks the record first" },
  { file: N + "/sdk-python/src/nenrin_verify/tsunagi.py", fn: "load_corpus", kind: "py-read", count: 4,
    reason: "the package's own corpora under _repo (expected.json and the fixtures), not a file anyone hands in" },
  { file: N + "/sdk-python/src/nenrin_verify/tsunagi.py", fn: "batch_text", kind: "py-read", count: 3,
    reason: "the package's own corpora under _repo" },
  { file: N + "/sdk-python/src/nenrin_verify/tsunagi.py", fn: "read_output", kind: "py-read", count: 2,
    reason: "the scored program's output: an unreadable one scores 0 with the reason (run); a file handed to score is checked first by check_file" },
  { file: N + "/sdk-python/src/nenrin_verify/a2a_recorder.py", fn: "load_key", kind: "py-read",
    reason: "a PEM private key, read as bytes and handed to cryptography's PEM loader, which refuses anything else" },
  { file: N + "/sdk-python/src/nenrin_verify/a2a_recorder.py", fn: "_state", kind: "py-read", count: 2,
    reason: "the recorder's own state file, written by the recorder itself with encoding utf-8" },
  { file: N + "/sdk-python/src/nenrin_verify/musubi.py", fn: "_layer_order", kind: "py-read",
    reason: "a MUSUBI module's own source, shipped in the package" },
  { file: N + "/sdk-python/src/nenrin_verify/musubi.py", fn: "selftest_all", kind: "py-read", count: 3,
    reason: "the cache this command writes for itself (results and reused.log)" },
  { file: N + "/sdk-python/src/nenrin_verify/musubi.py", fn: "recompute_run0002", kind: "py-read", count: 2,
    reason: "hashed as bytes (sha256), never decoded" },
  { file: N + "/sdk-python/src/nenrin_verify/musubi.py", fn: "settle_core", kind: "py-read",
    reason: "hashed as bytes (sha256), never decoded" },
  { file: N + "/sdk-python/src/nenrin_verify/track_cli.py", fn: "selftest", kind: "py-read", count: 3,
    reason: "the package's own track-v0 vectors (pins.json and expected.json)" },
  { file: N + "/sdk-python/src/nenrin_verify/furui_day.py", fn: "run_vectors", kind: "py-read",
    reason: "furui_day.py stays byte for byte (the TSUNAGI board loads it by path); cli.main checks the vectors file first (_files_named)" },
  { file: N + "/sdk-python/src/nenrin_verify/drand_beacon.py", fn: "main", kind: "py-read", count: 5,
    reason: "drand_beacon.py stays byte for byte (tsunagi pins its sha256); cli.main checks the record, the information file and the vectors file first (_files_named)" },
  { file: N + "/sdk-go/nenrinverify/track.go", fn: "trackAnchors", kind: "go-read",
    reason: "a mirror's ledger entry: its bytes are bound by the sha256 the chain names, and any other bytes fail that hash" },
  { file: N + "/sdk-go/nenrinverify/track.go", fn: "Track", kind: "go-read",
    reason: "a mirror's object, named by its sha256 and refused unless the bytes hash to it" },
  { file: N + "/witness-kit/kit/furui_witness.py", fn: "kept_answers", kind: "py-read",
    reason: "the kit's own answers/<D>/<sha>.json, written by job keep after the check; a file that does not parse is skipped, as before" },
  { file: N + "/witness-kit/kit/furui_witness.py", fn: "_answer", kind: "py-read",
    reason: "the kit's own source, hashed as bytes" },
  { file: "tools/attribution/find_contributions.py", fn: "pages", kind: "py-read",
    reason: "a GitHub API response body, not a file" },
  { file: "tools/attribution/find_contributions.py", fn: "fetched", kind: "py-read", count: 2,
    reason: "the selftest reads back the record it has just written itself" },
  { file: "tools/attribution/find_contributions.py", fn: "selftest", kind: "py-read",
    reason: "the selftest reads the repository's own README" },
];

// ---------------------------------------------------------------- 対象
export function targets(root = ROOT) {
  const out = [];
  const pkg = JSON.parse(readFileSync(path.join(root, N, "sdk/package.json"), "utf8"));
  for (const f of pkg.files) if (f.endsWith(".mjs")) out.push({ rel: N + "/sdk/" + f, lang: "js" });
  for (const f of ["nenrin_verify.mjs", "tsugi_verify.mjs"]) if (!out.some((o) => o.rel.endsWith("/" + f))) out.push({ rel: N + "/sdk/" + f, lang: "js" });
  const pyd = path.join(root, N, "sdk-python/src/nenrin_verify");
  for (const f of readdirSync(pyd).sort()) if (f.endsWith(".py")) out.push({ rel: N + "/sdk-python/src/nenrin_verify/" + f, lang: "py" });
  for (const rel of [N + "/witness-kit/kit/furui_witness.py", "tools/attribution/find_contributions.py"]) out.push({ rel, lang: "py", standalone: true });
  const walk = (d, ext, lang) => {
    const abs = path.join(root, d);
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = d + "/" + e.name;
      if (e.isDirectory()) walk(r, ext, lang);
      else if (e.name.endsWith(ext) && !e.name.endsWith("_test.go")) out.push({ rel: r, lang });
    }
  };
  walk(N + "/sdk-go", ".go", "go");
  walk(N + "/sdk-java/src", ".java", "java");
  return out;
}

// ---------------------------------------------------------------- JS
const JS_ALLOWED_FN = new Set(["readCheckedBytes"]);
export function analyzeJs(src) {
  const ast = parse(src);
  const hits = [];
  const stack = [];
  const name = (n) => (n.id && n.id.name) || (n.key && (n.key.name || n.key.value)) || null;
  const visit = (node, parentName) => {
    if (!node || typeof node.type !== "string") return;
    let fn = parentName;
    if (/Function/.test(node.type)) fn = name(node) || parentName;
    if (node.type === "VariableDeclarator" && node.init && /Function/.test(node.init.type)) fn = node.id.name;
    if (node.type === "CallExpression") {
      const c = node.callee;
      const callee = c.type === "Identifier" ? c.name : c.type === "MemberExpression" && !c.computed ? c.property.name : null;
      if (callee === "readFileSync" || callee === "readFile") {
        const line = src.slice(0, node.start).split("\n").length;
        if (!JS_ALLOWED_FN.has(fn)) hits.push({ kind: "js-read", fn: fn || "<top>", line, why: callee + "( outside readCheckedBytes" });
      }
    }
    for (const k of Object.keys(node)) {
      if (k === "parent") continue;
      const v = node[k];
      if (Array.isArray(v)) for (const x of v) visit(x, fn);
      else if (v && typeof v.type === "string") visit(v, fn);
    }
  };
  void stack;
  visit(ast, null);
  return hits;
}

// ---------------------------------------------------------------- Python (ast, in python3 -I)
const PY_ANALYZER = String.raw`
import ast, json, sys
ALLOWED = {"read_checked_bytes"}
out = []
for p in sys.argv[1:]:
    src = open(p, "rb").read().decode("utf-8")
    try:
        tree = ast.parse(src)
    except SyntaxError as e:
        out.append({"file": p, "error": str(e)}); continue
    hits = []
    def visit(node, fn):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            fn = node.name
        if isinstance(node, ast.Call):
            f = node.func
            name = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
            owner = f.value.id if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) else None
            why = None
            if name == "open" and (isinstance(f, ast.Name) or owner in ("io", "builtins")):
                mode = None
                if len(node.args) >= 2 and isinstance(node.args[1], ast.Constant):
                    mode = node.args[1].value
                for k in node.keywords:
                    if k.arg == "mode" and isinstance(k.value, ast.Constant):
                        mode = k.value.value
                if not (isinstance(mode, str) and any(c in mode for c in "wax")):
                    why = "open( for reading outside read_checked_bytes"
            elif name == "load" and owner == "json":
                why = "json.load( outside read_checked_bytes"
            elif name in ("read_text", "read_bytes"):
                why = name + "( outside read_checked_bytes"
            if why and fn not in ALLOWED:
                hits.append({"kind": "py-read", "fn": fn or "<top>", "line": node.lineno, "why": why})
        for c in ast.iter_child_nodes(node):
            visit(c, fn)
    visit(tree, None)
    out.append({"file": p, "hits": hits})
print(json.dumps(out))
`;
export function analyzePy(absPaths) {
  const r = spawnSync("python3", ["-I", "-c", PY_ANALYZER, ...absPaths], { encoding: "utf8" });
  if (r.status !== 0) return { error: (r.stderr || "python3 failed").slice(0, 300) };
  return { results: JSON.parse(r.stdout) };
}

// ---------------------------------------------------------------- Go and Java (lines)
export function analyzeLines(src, lang) {
  const hits = [];
  const re = lang === "go" ? /\b(os|ioutil)\.ReadFile\(/ : /\bFiles\.(readAllBytes|readString)\(/;
  const fnRe = lang === "go" ? /^func\s+(?:\([^)]*\)\s*)?(\w+)\s*\(/ : /^\s*(?:(?:public|private|protected|static|final|synchronized)\s+)*[\w<>\[\],\s]+\s+(\w+)\s*\([^;]*\)\s*(?:throws [\w.,\s]+)?\{\s*$/;
  const allowedFn = lang === "go" ? "ReadCheckedFile" : "readChecked";
  let fn = "<top>";
  src.split("\n").forEach((l, i) => {
    const m = l.match(fnRe);
    if (m) fn = m[1];
    if (re.test(l) && !/^\s*\/\//.test(l) && fn !== allowedFn) hits.push({ kind: lang + "-read", fn, line: i + 1, why: l.trim().slice(0, 120) });
  });
  return hits;
}

// ---------------------------------------------------------------- the copied Python block
const B = "# ---- read_json_file block: begin.";
const E = "# ---- read_json_file block: end ----";
export function block(src) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return i < 0 || j < i ? null : src.slice(i, j + E.length);
}

export function applyAllow(hits) {
  const used = new Map();
  const remaining = [];
  for (const h of hits) {
    const a = ALLOW.find((x) => x.file === h.rel && x.fn === h.fn && x.kind === h.kind && (used.get(x) || 0) < (x.count || 1));
    if (a && a.reason) used.set(a, (used.get(a) || 0) + 1);
    else remaining.push(h);
  }
  const stale = ALLOW.filter((a) => (used.get(a) || 0) === 0);
  return { remaining, stale, bad: ALLOW.filter((a) => !a.reason) };
}

export function scan(root = ROOT) {
  const files = targets(root).filter((t) => existsSync(path.join(root, t.rel)));
  const hits = [], unparsed = [];
  const canon = block(readFileSync(path.join(root, N, "sdk-python/src/nenrin_verify/read_json_file.py"), "utf8"));
  if (!canon) unparsed.push({ rel: N + "/sdk-python/src/nenrin_verify/read_json_file.py", err: "no read_json_file block" });
  for (const t of files) {
    const src = readFileSync(path.join(root, t.rel), "utf8");
    if (t.lang === "js") {
      try { for (const h of analyzeJs(src)) hits.push({ rel: t.rel, ...h }); } catch (e) { unparsed.push({ rel: t.rel, err: String(e.message).slice(0, 160) }); }
    } else if (t.lang === "go" || t.lang === "java") {
      for (const h of analyzeLines(src, t.lang)) hits.push({ rel: t.rel, ...h });
    }
    if (t.standalone && canon && block(src) !== canon) hits.push({ rel: t.rel, kind: "py-block", fn: "<top>", line: 0, why: "the read_json_file block differs from nenrin_verify/read_json_file.py (or is missing)" });
  }
  const py = files.filter((t) => t.lang === "py");
  const r = analyzePy(py.map((t) => path.join(root, t.rel)));
  if (r.error) unparsed.push({ rel: "(python3)", err: r.error });
  else for (const x of r.results) {
    const rel = path.relative(root, x.file).split(path.sep).join("/");
    if (x.error) unparsed.push({ rel, err: x.error });
    else for (const h of x.hits) hits.push({ rel, ...h });
  }
  return { files, hits, unparsed };
}

function main() {
  reexecWithParser(import.meta.url);
  const { files, hits, unparsed } = scan();
  if (process.argv.includes("--list")) for (const f of files) console.log("  scanned " + f.rel);
  const { remaining, stale, bad } = applyAllow(hits);
  console.log(`no_raw_file_read: ${files.length} files scanned, ${hits.length} hits, ${hits.length - remaining.length} allowlisted, ${remaining.length} new`);
  for (const a of bad) console.log("  allowlist entry without a reason: " + JSON.stringify(a));
  for (const s of stale) console.log("  note: allowlist entry no longer matches (remove it): " + s.file + " " + s.fn + " " + s.kind);
  if (unparsed.length) {
    console.log("=== 解析できなかった file (見ていない物を通ったことにはしない) ===");
    for (const u of unparsed) console.log("  " + u.rel + "  " + u.err);
  }
  if (remaining.length) {
    console.log("=== " + remaining.length + " 件 (共通の 1 本を通らない読み方) ===");
    for (const h of remaining) console.log(`  ${h.rel}:${h.line}  [${h.kind}] ${h.fn}  ${h.why}`);
    console.log("");
    console.log("直し方: 渡された file は readJsonFile / readTextFile / readCheckedBytes (JS)、read_json_file / read_text_file /");
    console.log("        check_file (Python)、ReadCheckedFile (Go)、ReadFile.readChecked (Java) で読む。読み替えの心配が無い読み方なら、");
    console.log("        ALLOW に reason を書いて足す。");
  }
  if (remaining.length || bad.length) process.exit(2);
  if (unparsed.length) process.exit(3);
  console.log("=== 許可リスト外の該当なし ===");
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
