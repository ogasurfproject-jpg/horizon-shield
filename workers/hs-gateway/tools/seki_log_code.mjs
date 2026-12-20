#!/usr/bin/env node
// seki_log_code.mjs: the sha256 of each source file of hs-gateway, as src/seki_log_code.js must hold them (the code that
// writes the coverage log, named in every day's declaration). Every .js and .mjs file in src/ except seki_log_code.js
// itself and build_info.mjs (the build writes its own copy beside the bundle, and the bundle's sha256 is named apart).
//
//   node tools/seki_log_code.mjs           print the constant; exit 1 when src/seki_log_code.js does not hold it
//   node tools/seki_log_code.mjs --write   write src/seki_log_code.js
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
export function expected() {
  const out = {};
  for (const f of readdirSync(SRC).filter((f) => /\.(js|mjs)$/.test(f) && f !== "seki_log_code.js" && f !== "build_info.mjs").sort()) {
    out["src/" + f] = createHash("sha256").update(readFileSync(path.join(SRC, f))).digest("hex");
  }
  return out;
}
export function fileText(code) {
  return "// seki_log_code.js: the sha256 of each source file of hs-gateway, written into every day's declaration of the coverage log\n" +
    "// (src/seki_log.js). Written by tools/seki_log_code.mjs --write; test/seki_log.test.mjs fails when a file no longer matches.\n" +
    "export const SEKI_LOG_CODE = Object.freeze(" + JSON.stringify(code, null, 2) + ");\n";
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = expected();
  const want = fileText(code);
  if (process.argv[2] === "--write") { writeFileSync(path.join(SRC, "seki_log_code.js"), want); console.log("wrote src/seki_log_code.js"); process.exit(0); }
  let have = "";
  try { have = readFileSync(path.join(SRC, "seki_log_code.js"), "utf8"); } catch (e) { have = ""; }
  process.stdout.write(want);
  process.exit(have === want ? 0 : 1);
}
