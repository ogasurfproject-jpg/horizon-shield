// sig-seal-v0.1, second implementation, written from SIG_SEAL_v0.md. No dependencies.  node sig_seal.mjs vectors.json
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const HEX64 = /^[0-9a-f]{64}$/, HEXB = /^(?:[0-9a-f]{2})+$/, ALG = /^[a-z0-9][a-z0-9-]{0,31}$/, KID = /^[a-z0-9][a-z0-9-]{0,31}:[0-9a-f]{64}$/
const L = (b) => { const o = Buffer.alloc(8); o.writeBigUInt64BE(BigInt(b.length)); return o }
const sha = (b) => createHash('sha256').update(b).digest('hex')
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
export function covered(line, recordHex, alg, publicKeyHex, signatureHex) {
  if (line === null || typeof line !== 'object' || Array.isArray(line)) return 'malformed'
  const keys = Object.keys(line)
  if (keys.length !== 4 || !['record_sha256', 'alg', 'key_id', 'seal_sha256'].every((k) => own(line, k) && typeof line[k] === 'string')) return 'malformed'
  if (!HEX64.test(line.record_sha256) || !HEX64.test(line.seal_sha256) || !ALG.test(line.alg) || !KID.test(line.key_id)) return 'malformed'
  if (!line.key_id.startsWith(line.alg + ':')) return 'malformed'
  for (const x of [recordHex, publicKeyHex, signatureHex]) if (typeof x !== 'string' || !HEXB.test(x)) return 'malformed'
  if (typeof alg !== 'string' || !ALG.test(alg)) return 'malformed'
  const record = Buffer.from(recordHex, 'hex'), pub = Buffer.from(publicKeyHex, 'hex'), sig = Buffer.from(signatureHex, 'hex')
  if (line.record_sha256 !== sha(record)) return 'another-record'
  const kid = alg + ':' + sha(pub)
  if (line.alg !== alg || line.key_id !== kid) return 'another-signer'
  const a = Buffer.from(alg, 'ascii'), k = Buffer.from(kid, 'ascii')
  const seal = sha(Buffer.concat([Buffer.from('nenrin-signature-seal-v1\0', 'latin1'), L(record), record, L(a), a, L(k), k, L(sig), sig]))
  return line.seal_sha256 === seal ? 'covered' : 'another-signature'
}
if (process.argv[2]) {
  const doc = JSON.parse(readFileSync(process.argv[2], 'utf8')); let same = 0
  for (const c of doc.cases) {
    const i = c.input !== null && typeof c.input === 'object' && !Array.isArray(c.input) ? c.input : {}
    const got = covered(i.line, i.record_hex, i.alg, i.public_key_hex, i.signature_hex)
    if (got === c.expect) same++; else console.log('DIFFERENT', c.id, 'expect', c.expect, 'ours', got)
  }
  console.log(`SAME ${same} / ${doc.cases.length}`); process.exit(same === doc.cases.length ? 0 : 1)
}
