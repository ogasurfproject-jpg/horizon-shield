// TSUNAGI batch adapter for Pavlo Tvardovskyi's TypeScript/Bun implementation of RVR v0
// (pipavlo82/recomputable-verification-receipts, conformance/rvr-v0/adapter.ts), on the corpus
// erc8404-rvr-canonical-json-v0.
//
//     cd <the implementation checkout> && bun rvr_pavlo_ts_batch.ts <in.json> <out.json>
//
// The implementation exports only runGate. So this adapter reads conformance/rvr-v0/adapter.ts, writes the same bytes
// followed by one line, `export { strictJsonParse, canonicalBytes, RvrError }`, to a new temporary directory (never into
// the checkout), imports that copy, checks that the copy is exactly the original bytes followed by that line, and
// removes the directory. Nothing in the module changes: it has no code at the top level that reads a file, and the
// three names are its own. For each case of the batch the board writes, [{"name", "input"}, ...], it calls
// strictJsonParse(text), then canonicalBytes(value), and writes {"<case>": {"canonical_hex": "<lower case hex>"}}.
// An RvrError (the implementation's StrictJsonError or CanonicalizationError) is a refusal,
// {"<case>": {"rejected": true, "why": "<class>: <message>"}}; any other exception is {"<case>": {"error": "..."}}.
// The board compares every answer with the corpus itself; this adapter decides nothing. The sha256 of the module it ran
// and the Bun version are printed to stderr.
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const MODULE = join("conformance", "rvr-v0", "adapter.ts")
const SUFFIX = "\nexport { strictJsonParse, canonicalBytes, RvrError }\n"

const args = process.argv.slice(2)
if (args.length !== 2) {
  console.error("usage: bun rvr_pavlo_ts_batch.ts <in.json> <out.json>  (cwd: the implementation checkout)")
  process.exit(2)
}
const [inPath, outPath] = args as [string, string]

const original = readFileSync(resolve(process.cwd(), MODULE))
const copyBytes = Buffer.concat([original, Buffer.from(SUFFIX, "utf8")])
const dir = mkdtempSync(join(tmpdir(), "tsunagi-rvr-"))
const copyPath = join(dir, "adapter.ts")
let impl: any
try {
  writeFileSync(copyPath, copyBytes)
  const written = readFileSync(copyPath)
  if (!written.subarray(0, original.length).equals(original) || written.subarray(original.length).toString("utf8") !== SUFFIX) {
    throw new Error("the copy is not the original module followed by the export line")
  }
  impl = await import(copyPath)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
for (const name of ["strictJsonParse", "canonicalBytes", "RvrError"]) {
  if (impl[name] === undefined) throw new Error(`${MODULE} has no ${name}`)
}
console.error(`rvr_pavlo_ts_batch: ${MODULE} sha256 ${createHash("sha256").update(original).digest("hex")}, bun ${process.versions.bun ?? "none"}`)

const cases = JSON.parse(readFileSync(inPath, "utf8")) as { name: string; input: string }[]
const out: Record<string, unknown> = {}
for (const c of cases) {
  try {
    const value = impl.strictJsonParse(c.input)
    out[c.name] = { canonical_hex: Buffer.from(impl.canonicalBytes(value)).toString("hex") }
  } catch (error) {
    const e = error as Error
    if (error instanceof impl.RvrError) out[c.name] = { rejected: true, why: `${e.constructor.name}: ${e.message}`.slice(0, 200) }
    else out[c.name] = { error: `${e?.name ?? "Error"}: ${e?.message ?? String(error)}`.slice(0, 200) }
  }
}
writeFileSync(outPath, JSON.stringify(out))
