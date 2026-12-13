// alg-sunset-v0, second implementation, written from ALG_SUNSET_v0.md. No dependencies.
//   node alg_sunset.mjs vectors.json
import { readFileSync } from 'node:fs'
const MARGIN = 7200 // a block's time may lag the true time
const COVERS = ['record-with-signature', 'signature-only', 'message-only']
const RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z$/
function ts(s) {
  const m = typeof s === 'string' ? RE.exec(s) : null
  if (!m) throw new Error('time')
  const y = +m[1]
  if (y < 1970 || y > 9999 || +m[4] > 23 || +m[5] > 59 || +m[6] > 59) throw new Error('time')
  const d = new Date(0)
  d.setUTCFullYear(y, +m[2] - 1, +m[3]); d.setUTCHours(+m[4], +m[5], +m[6], 0)
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('time')
  return d.getTime() / 1000
}
export function decide(c) {
  try {
    const now = ts(c.evaluated_at)
    const algs = c.policy && c.policy.algorithms
    if (!Array.isArray(c.signatures) || c.signatures.length === 0 || !algs || typeof algs !== 'object' || Array.isArray(algs) || Object.keys(algs).length === 0) return 'malformed'
    const dates = new Map() // a Map: an algorithm may be named __proto__
    for (const [a, v] of Object.entries(algs)) { // the whole policy is read first
      if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.prototype.hasOwnProperty.call(v, 'distrusted_from')) return 'malformed'
      if (v.distrusted_from !== null) dates.set(a, ts(v.distrusted_from))
    }
    for (const s of c.signatures) { // every anchor of every signature is read before anything is decided
      if (!s || typeof s !== 'object' || typeof s.alg !== 'string' || typeof s.verifies !== 'boolean') return 'malformed'
      const an = s.anchors === undefined ? [] : s.anchors
      if (!Array.isArray(an)) return 'malformed'
      for (const a of an) {
        if (!a || typeof a !== 'object' || typeof a.path_holds !== 'boolean' || !COVERS.includes(a.covers)) return 'malformed'
        ts(a.block_time)
      }
    }
    let best = -1
    for (const s of c.signatures) {
      const anchors = s.anchors === undefined ? [] : s.anchors
      let rank
      if (!Object.prototype.hasOwnProperty.call(algs, s.alg)) rank = 1
      else if (!s.verifies) return 'invalid'
      else {
        const d = dates.has(s.alg) ? dates.get(s.alg) : null
        if (d === null || now < d) rank = 3
        else {
          rank = 1
          for (const a of anchors) {
            if (a.path_holds && a.covers === 'record-with-signature' && ts(a.block_time) + MARGIN < d) { rank = 2; break }
          }
        }
      }
      if (rank > best) best = rank
    }
    return { 3: 'counts', 2: 'counts-by-anchor', 1: 'not-attributable' }[best]
  } catch (e) { return 'malformed' }
}
if (process.argv[2]) {
  const doc = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  let same = 0
  for (const c of doc.cases) { const g = decide(c.input); if (g === c.expect) same++; else console.log('DIFFERENT', c.id, 'expect', c.expect, 'ours', g) }
  console.log(`SAME ${same} / ${doc.cases.length}`)
  process.exit(same === doc.cases.length ? 0 : 1)
}
