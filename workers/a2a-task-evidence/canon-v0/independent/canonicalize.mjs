// SPDX-License-Identifier: Apache-2.0
// Samuel Erdtman's canonicalize (npm, pinned in the workflow) on every vector that has outputs: the canonical bytes of
// the input as JSON.parse reads it. Runs in GitHub Actions only, copied beside the node_modules it was installed in.
//
//     node canonicalize.mjs vectors.json report.json
import { readFileSync, writeFileSync } from 'node:fs';
import canonicalize from 'canonicalize';

const [vectorsPath, outPath] = process.argv.slice(2);
const doc = JSON.parse(readFileSync(vectorsPath, 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('./node_modules/canonicalize/package.json', import.meta.url), 'utf8'));
const rep = { implementation: `canonicalize ${pkg.version} (JavaScript)`, answers: {} };
for (const v of doc.vectors) {
  if (!v.outputs) continue;
  try {
    rep.answers[v.id] = { canonical_utf8_hex: Buffer.from(canonicalize(JSON.parse(v.input_text)), 'utf8').toString('hex') };
  } catch (e) {
    rep.answers[v.id] = { refused: `${e.name}: ${e.message}` };
  }
}
writeFileSync(outPath, JSON.stringify(rep, null, 1));
console.log('wrote', outPath);
