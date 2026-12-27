// src/ots_blocks.mjs
//
// 2026-12-27. Every Bitcoin block an entry's OpenTimestamps proof reaches.
//
// An entry kept one block: bitcoin_block, written by the stamping run when the proof was upgraded. A proof can
// hold more than one Bitcoin attestation (each calendar the claim was submitted to commits it in its own
// transaction), and the page showed only that one. Entry 583 is the case that was found: its proof (2,949 bytes)
// reaches block 981555 and block 981559, and the page said 981555 only (an outside reader, NOSAI discussion #14,
// 2026-12-27). bitcoin_block and block_time stay as they were. The list here is read from the proof bytes the
// ledger serves at /ledger/{n}/ots, at the time of the request; nothing stored is written or changed.
//
// The parser walks the timestamp tree of the proof and collects attestations. It does not hash anything: it
// reports which heights the proof names, not that the proof is valid. Validity is the reader's check against
// Bitcoin (ots verify, or nenrin-verify's anchor step), and SPEC_BITCOIN_BLOCKS_v1.md says so.
//
// Format (python-opentimestamps, the reference): magic, version varuint 1, the file hash op and its digest,
// then the tree: a 0xff byte before every branch but the last, a 0x00 byte and an attestation (8-byte tag,
// varbytes payload) at a leaf, otherwise an op (unary: no argument; append 0xf0 and prepend 0xf1: varbytes).

const MAGIC = [0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94];
const TAG_BITCOIN = "0588960d73d71901";
const TAG_PENDING = "83dfe30d2ef90c8e";
// unary ops and the length of their output, for the file hash op (sha1, ripemd160, sha256, keccak256)
const FILE_HASH = { 0x02: 20, 0x03: 20, 0x08: 32, 0x67: 32 };
const UNARY = new Set([0x02, 0x03, 0x08, 0x67, 0xf2, 0xf3]);
const BINARY = new Set([0xf0, 0xf1]);
const MAX_PROOF_BYTES = 65536;
const MAX_DEPTH = 256;
const MAX_STEPS = 10000;

export class OtsBlocksError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");

// Returns { digest_op, digest, bitcoin: [height, ...] in the order met, pending, other }.
export function otsAttestations(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > MAX_PROOF_BYTES) throw new OtsBlocksError("ots_too_long");
  let pos = 0, steps = 0, pending = 0, other = 0;
  const bitcoin = [];
  const rd = (n) => { if (pos + n > b.length) throw new OtsBlocksError("ots_truncated"); const v = b.subarray(pos, pos + n); pos += n; return v; };
  const varuint = () => {
    let v = 0;
    for (let i = 0; i < 8; i++) {
      const c = rd(1)[0];
      v += (c & 0x7f) * 2 ** (7 * i);
      if (!(c & 0x80)) { if (v > Number.MAX_SAFE_INTEGER) throw new OtsBlocksError("ots_varuint"); return v; }
    }
    throw new OtsBlocksError("ots_varuint");
  };
  const varbytes = (max) => { const n = varuint(); if (n > max) throw new OtsBlocksError("ots_too_long"); return rd(n); };
  const head = rd(MAGIC.length);
  for (let i = 0; i < MAGIC.length; i++) if (head[i] !== MAGIC[i]) throw new OtsBlocksError("ots_header");
  if (varuint() !== 1) throw new OtsBlocksError("ots_version");
  const op = rd(1)[0];
  if (!(op in FILE_HASH)) throw new OtsBlocksError("ots_header");
  const digest = hex(rd(FILE_HASH[op]));
  const item = (tag, depth) => {
    if (tag === 0x00) {
      const t = hex(rd(8));
      const payload = varbytes(8192);
      if (t === TAG_BITCOIN) {
        let v = 0, i = 0, done = false;
        while (i < payload.length && i < 8) {
          const c = payload[i];
          v += (c & 0x7f) * 2 ** (7 * i);
          i++;
          if (!(c & 0x80)) { done = true; break; }
        }
        if (!done || i !== payload.length || v > Number.MAX_SAFE_INTEGER) throw new OtsBlocksError("ots_attestation");
        bitcoin.push(v);
      } else if (t === TAG_PENDING) pending++;
      else other++;
      return;
    }
    steps++;
    if (steps > MAX_STEPS || depth > MAX_DEPTH) throw new OtsBlocksError("ots_too_deep");
    if (BINARY.has(tag)) varbytes(4096);
    else if (!UNARY.has(tag)) throw new OtsBlocksError("ots_unknown_op");
    tree(depth + 1);
  };
  const tree = (depth) => {
    let tag = rd(1)[0];
    while (tag === 0xff) { item(rd(1)[0], depth); tag = rd(1)[0]; }
    item(tag, depth);
  };
  tree(0);
  if (pos !== b.length) throw new OtsBlocksError("ots_trailing");
  return { digest_op: op, digest, bitcoin, pending, other };
}

// The fields added to an entry. proofBytes is null when the ledger holds no proof for the entry.
//   bitcoin_blocks               distinct heights of every Bitcoin attestation in the proof, smallest first;
//                                [] when the proof has none yet; null when there is no proof or it cannot be read
//   bitcoin_blocks_attestations  how many Bitcoin attestations the proof holds (two at one height count two)
//   bitcoin_blocks_pending       how many calendar (pending) attestations the proof still holds; while above 0,
//                                an upgrade of the proof can add blocks to the list
//   bitcoin_blocks_error         only when the proof cannot be read, or is not a proof of claim_sha256
export function bitcoinBlocksFields(proofBytes, claimSha256) {
  if (proofBytes === null || proofBytes === undefined) return { bitcoin_blocks: null, bitcoin_blocks_attestations: null, bitcoin_blocks_pending: null };
  let p;
  try { p = otsAttestations(proofBytes); }
  catch (e) {
    if (e instanceof OtsBlocksError) return { bitcoin_blocks: null, bitcoin_blocks_attestations: null, bitcoin_blocks_pending: null, bitcoin_blocks_error: e.code };
    throw e;
  }
  if (p.digest_op !== 0x08 || (typeof claimSha256 === "string" && p.digest !== claimSha256.toLowerCase()))
    return { bitcoin_blocks: null, bitcoin_blocks_attestations: null, bitcoin_blocks_pending: null, bitcoin_blocks_error: "ots_digest_is_not_claim_sha256" };
  const blocks = [...new Set(p.bitcoin)].sort((a, b) => a - b);
  return { bitcoin_blocks: blocks, bitcoin_blocks_attestations: p.bitcoin.length, bitcoin_blocks_pending: p.pending };
}
