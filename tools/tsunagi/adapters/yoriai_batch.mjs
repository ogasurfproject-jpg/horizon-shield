// TSUNAGI bridge for YORIAI's JavaScript reference implementation (github.com/ogasurfproject-jpg/yoriai, js/).
//
//     node yoriai_batch.mjs <YORIAI checkout> <in.json> <out.json>
//
// Reads a batch the board wrote (tools/tsunagi/yoriai_corpus.py), calls YORIAI's own functions the way its
// vectors/check_*.mjs do, and writes {vector name: {"value": ...}} or {"error": ...} for every vector. It judges nothing:
// the board compares.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [impl, inp, outp] = process.argv.slice(2);
if (!impl || !inp || !outp) {
  console.error("node yoriai_batch.mjs <YORIAI checkout> <in.json> <out.json>");
  process.exit(2);
}
const mod = (p) => import(pathToFileURL(resolve(impl, p)).href);
const b = JSON.parse(readFileSync(inp, "utf8"));
const out = {};
const put = async (name, f) => {
  try {
    out[name] = { value: await f() };
  } catch (e) { // an exception is that vector's answer, not the run's end
    out[name] = { error: `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}` };
  }
};

if (b.corpus === "yoriai-measure-v2" || b.corpus === "yoriai-measure-v2-0.16.5") {
  const { measure } = await mod("js/measure.js");
  for (const v of b.vectors) await put(v.id, () => measure(v.input));
} else if (b.corpus === "yoriai-log-v1" || b.corpus === "yoriai-log-v1-0.16.2" || b.corpus === "yoriai-log-v1-0.16.5" || b.corpus === "yoriai-log-v1-0.16.6") {
  const L = await mod("js/log.js");
  const { sha256 } = await mod("js/measure.js");
  const td = new TextDecoder();
  for (const v of b.canonical) await put(v.id, () => ({ canonical: td.decode(L.canonical(v.value)), sha256: L.hex(sha256(L.canonical(v.value))) }));
  const cm = b.commitment;
  await put(cm.id, () => { const norm = L.normalizedInput(cm.input); return { normalized: norm, input_commitment: L.commitment(cm.salt, norm) }; });
  const t = b.tree;
  const leaves = t.bodies.map(L.leafHash);
  await put(t.leaf_hashes, () => leaves.map(L.hex));
  for (const v of t.roots) await put(v.id, () => L.hex(L.mth(leaves.slice(0, v.size))));
  for (const v of t.inclusion) {
    await put(v.id, () => ({
      path: L.inclusionPath(v.index, leaves.slice(0, v.size)).map(L.hex),
      verifies: Boolean(L.verifyInclusion(v.index, v.size, leaves[v.index], v.path.map(L.unhex), L.unhex(v.root))),
    }));
  }
  for (const v of t.consistency) {
    await put(v.id, () => ({
      proof: L.consistencyProof(v.first, leaves.slice(0, v.second)).map(L.hex),
      verifies: Boolean(L.verifyConsistency(v.first, v.second, L.unhex(v.first_root), L.unhex(v.second_root), v.proof.map(L.unhex))),
    }));
  }
  // the tree over stored nodes, one leaf at a time, as the service builds it
  const nodes = new Map();
  const get = (lv, i) => { const h = nodes.get(lv + "/" + i); if (!h) throw new Error(`missing node ${lv}/${i}`); return h; };
  const at = new Map();
  let atError = null;
  try {
    leaves.forEach((leaf, pos) => {
      for (const [lv, i, h] of L.appendedNodes(pos, leaf, get)) nodes.set(lv + "/" + i, h);
      at.set(pos + 1, L.hex(L.rootAt(pos + 1, get)));
    });
  } catch (e) { atError = `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}`; }
  for (const v of t.nodes_roots) await put(v.id, () => { if (at.has(v.size)) return at.get(v.size); throw new Error(atError ?? `no root at size ${v.size}`); });
  for (const v of t.nodes_inclusion) await put(v.id, () => L.inclusionPathAt(v.index, v.size, get).map(L.hex));
  for (const v of t.nodes_consistency) await put(v.id, () => L.consistencyProofAt(v.first, v.second, get).map(L.hex));
  for (const v of b.receipts) {
    const attestors = v.attestors === "real" ? b.real_attestors.attestors.map((a) => a.address) : (v.attestors ?? null);
    // from v0.16.6: "real" is the enclaves of the attestors file, each with its root as root_pem, as vectors/check_log_js.mjs builds them
    const enclaves = v.enclaves === "real" ? b.real_enclaves : [];
    await put(v.id, async () => (await L.checkReceipt(v.receipt, { key: v.key, request: v.request, answer: v.answer, attestors, enclaves })).map(([n, ok]) => [n, ok]));
  }
  const o = b.ots;
  const walk = (n) => L.otsWalk(n).map(([k, w, m]) => [k, w, L.hex(m)]);
  for (const v of o.real) {
    await put(v.id, () => {
      const data = L.unb64(v.ots), [d, n] = L.otsParseFile(data);
      return { digest: L.hex(d), walk: walk(n), same_bytes: L.hex(L.otsFile(d, n)) === L.hex(data) };
    });
  }
  await put(o.calendar.id, () => {
    const dig = L.unhex(o.calendar.digest), joined = L.otsNew(dig);
    for (const a of o.calendar.answers) L.otsMerge(joined, L.otsCalendarAnswer(L.unb64(a), dig));
    return L.b64(L.otsFile(dig, joined));
  });
  await put(o.upgrade.id, async () => {
    const up = o.upgrade, [d, n] = L.otsParseFile(L.unb64(up.pending));
    await L.otsUpgrade(n, async (url) => (url in up.calendars_answer ? L.unb64(up.calendars_answer[url]) : null));
    return { ots: L.b64(L.otsFile(d, n)), walk: walk(n) };
  });
  const s = b.signatures, seed = L.unhex(s.seed_hex), pub = L.unb64(s.public_key);
  await put(s.head_id, async () => ({
    sig: await L.sign(seed, pub, L.headPayload(s.head)),
    verifies: Boolean((await L.checkSig(L.headPayload(s.head), s.head_sig, s.public_key))[0]),
  }));
  await put(s.receipt_id, async () => ({
    sig: await L.sign(seed, pub, L.receiptPayload(s.receipt)),
    verifies: Boolean((await L.checkSig(L.receiptPayload(s.receipt), s.receipt_sig, s.public_key))[0]),
  }));
  // in the vector file from v0.16.2 on, as vectors/check_log_js.mjs calls it
  for (const v of b.publications ?? []) await put(v.id, async () => (await L.checkPublication(v.publication, v.proof, { key: v.key })).map(([n, ok]) => [n, ok]));
} else if (b.corpus === "yoriai-select-v1" || b.corpus === "yoriai-select-v1-0.16.5") {
  const { select } = await mod("js/select.js");
  for (const v of b.vectors) await put(v.id, () => select(v.input));
} else if (b.corpus === "yoriai-convert-v1" || b.corpus === "yoriai-convert-v1-0.16.4" || b.corpus === "yoriai-convert-v1-0.16.5") {
  const { fromPromptfoo, fromInspect, fromDeepeval } = await mod("js/convert.js"); // fromDeepeval from v0.16.4
  for (const v of b.vectors) await put(v.id, () => {
    const o = v.options ?? {};
    try {
      return { result: v.format === "promptfoo" ? fromPromptfoo(v.input, { questionVar: o.question_var ?? null })
        : v.format === "deepeval" ? fromDeepeval(v.input) : fromInspect(v.input, { scorers: o.scorers ?? null }) };
    } catch (e) { // the conversion's own refusal: its text is that vector's answer (vectors/check_convert_js.mjs)
      if (e instanceof Error) return { error: e.message };
      throw e;
    }
  });
} else if (b.corpus === "yoriai-witness-v1" || b.corpus === "yoriai-witness-v1-0.16.5" || b.corpus === "yoriai-witness-v1-0.16.6" || b.corpus === "yoriai-witness-v1-0.16.7") {
  const W = await mod("js/witness.js");
  const real = b.real_attestors.attestors.map((a) => a.address.toLowerCase());
  const test = [b.test_attestor];
  for (const v of b.keccak256) await put(v.id, () => "0x" + W.bytesToHex(W.keccak256(W.hexToBytes(v.input))));
  for (const v of b.recover) {
    await put(v.id, () => {
      try { return W.recoverAddress(W.eip191Digest(v.message), W.hexToBytes(v.signature)); } catch { return null; } // the check reads it as no address
    });
  }
  for (const v of b.jcs) await put(v.id, () => W.jcs(v.value));
  for (const v of b.cases) {
    const att = v.attestors === "real" ? real : test;
    await put(v.id, () => W.checkWitness(v.record, { attestors: att, expect: v.expect, endpoints: v.endpoints }).checks.map(([n, ok]) => [n, ok]));
  }
  for (const v of b.reports) {
    const att = v.attestors === "test" ? test : v.attestors === "real" ? real : v.attestors;
    await put(v.id, () => W.witnessReport(v.witnesses, v.votes, att, v.endpoints));
  }
  // from v0.16.6, as vectors/check_witness_js.mjs calls them: the service witnessed (WITNESS.md, section 12), then attestors
  // in an enclave (section 13). The board hands each record with the attestors and enclave entries the check gives it.
  if (b.service || b.sha2 || b.pss || b.enclave) {
    const { measure } = await mod("js/measure.js");
    const E = await mod("js/enclave.js");
    const service = (v, enclaves) => {
      const res = W.checkServiceWitness(v.record, { attestors: v.attestors, endpoint: v.endpoint || null, measure, ...(enclaves ? { enclaves } : {}) });
      return { checks: res.checks.map(([n, ok]) => [n, ok]), finding: res.finding };
    };
    for (const v of b.service ?? []) await put(v.id, () => service(v));
    const H = { sha256: E.sha256, sha384: E.sha384, sha512: E.sha512 };
    for (const v of b.sha2 ?? []) await put(v.id, () => W.bytesToHex(H[v.alg](W.hexToBytes(v.input))));
    for (const v of b.pss ?? []) {
      await put(v.id, () => E.rsaPssVerify(BigInt("0x" + v.n), BigInt("0x" + v.e), v.alg, W.hexToBytes(v.message), W.hexToBytes(v.signature), v.salt));
    }
    for (const v of b.enclave ?? []) {
      await put(v.id, () => (v.kind === "service" ? service(v, v.enclaves)
        : W.checkWitness(v.record, { attestors: v.attestors, expect: v.expect, endpoints: v.endpoints, enclaves: v.enclaves }).checks.map(([n, ok]) => [n, ok])));
    }
  }
} else {
  console.error(`unknown corpus ${JSON.stringify(b.corpus)}`);
  process.exit(2);
}
writeFileSync(outp, JSON.stringify(out));
