// Every Bitcoin block an entry's proof reaches (2026-12-27, SPEC_BITCOIN_BLOCKS_v1.md).
// Why: entry 583's proof reaches block 981555 and block 981559, and the page, ?format=json and the MCP tool
// nenrin_ledger_entry named 981555 only (found by an outside reader, NOSAI discussion #14). These checks hold the
// added fields (bitcoin_blocks, bitcoin_blocks_attestations, bitcoin_blocks_pending, bitcoin_blocks_error) to the
// proof bytes the ledger serves, and bitcoin_block and block_time to what was stored.
// Cases: a proof with two blocks (583, real), one block (162, real), pending (584, real, as kept on 2026-12-26),
// the same 584 after the stamping run upgraded it to two blocks (real, as served on 2026-12-27),
// a stored bitcoin_block that is not the earliest in the proof (9, real), no proof, a proof upgraded twice
// (0, 1, then 2 blocks, through POST /ledger/{n}/ots), two attestations at one height, and proofs that cannot be read.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorker, loadWorkerModule, mockKV, checker } from "./load.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const worker = await loadWorker("src/worker.js");
const { otsAttestations, bitcoinBlocksFields } = await loadWorkerModule("src/ots_blocks.mjs");
const { otsParse } = await loadWorkerModule("nenrin/sdk/furui_day.mjs");
let mcp = null;
try { mcp = await loadWorker("../hs-jidec-mcp/src/worker.js"); } catch (e) { if (String((e && e.code) || "") !== "ENOENT") throw e; }
const chk = checker("hs-ledger bitcoin blocks");
const B = "https://hs-ledger.example.dev";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const FXALL = JSON.parse(readFileSync(join(HERE, "bitcoin_blocks.fixture.json"), "utf8"));
const FX = FXALL.entries, UP = FXALL.upgraded;
const TOKEN = "test-token-not-a-secret";

// ---- a small writer of OpenTimestamps proofs, for the synthetic cases ----
const MAGIC = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
const varuint = (v) => { const o = []; do { let c = v % 128; v = Math.floor(v / 128); if (v) c |= 0x80; o.push(c); } while (v); return Buffer.from(o); };
const varbytes = (b) => Buffer.concat([varuint(b.length), b]);
const btc = (h) => ({ att: "0588960d73d71901", payload: varuint(h) });
const pend = (uri) => ({ att: "83dfe30d2ef90c8e", payload: varbytes(Buffer.from(uri)) });
const app = (hexArg, next) => ({ op: 0xf0, arg: Buffer.from(hexArg, "hex"), next });
const pre = (hexArg, next) => ({ op: 0xf1, arg: Buffer.from(hexArg, "hex"), next });
const h256 = (next) => ({ op: 0x08, next });
const ser = (node) => {
  const kids = Array.isArray(node) ? node : [node];
  return Buffer.concat(kids.map((k, i) => Buffer.concat([i < kids.length - 1 ? Buffer.from([0xff]) : Buffer.alloc(0),
    k.att ? Buffer.concat([Buffer.from([0x00]), Buffer.from(k.att, "hex"), varbytes(k.payload)])
          : Buffer.concat([Buffer.from([k.op]), k.arg ? varbytes(k.arg) : Buffer.alloc(0), ser(k.next)])])));
};
const proof = (digestHex, tree) => Buffer.concat([MAGIC, varuint(1), Buffer.from([0x08]), Buffer.from(digestHex, "hex"), ser(tree)]);
const b64 = (b) => Buffer.from(b).toString("base64");

// ---- the ledger in a mock KV ----
const rcNew = JSON.stringify({ schema: "example-bitcoin-blocks", n: 700 });
const shaNew = sha(rcNew);
const e700 = { n: 700, work: "synthetic", claim_sha256: shaNew, record_canonical: rcNew, schema: "v0-plain", created_at: "2026-12-27T00:00:00.000Z", ots_status: "unstamped", bitcoin_block: null, block_time: null, stamped_at: null };
const rc701 = JSON.stringify({ schema: "example-bitcoin-blocks", n: 701 });
const e701 = { ...e700, n: 701, claim_sha256: sha(rc701), record_canonical: rc701, ots_status: "confirmed", bitcoin_block: 981700, block_time: "2026-12-27 01:00 UTC" };
const rc702 = JSON.stringify({ schema: "example-bitcoin-blocks", n: 702 });
const e702 = { ...e700, n: 702, claim_sha256: sha(rc702), record_canonical: rc702, ots_status: "confirmed", bitcoin_block: 981701, block_time: "2026-12-27 01:10 UTC" };
const rc703 = JSON.stringify({ schema: "example-bitcoin-blocks", n: 703 });
const e703 = { ...e700, n: 703, claim_sha256: sha(rc703), record_canonical: rc703, ots_status: "confirmed", bitcoin_block: 981702, block_time: "2026-12-27 01:20 UTC" };
// 701: two attestations at one height. 702: a proof of another digest. 703: a truncated proof.
const p701 = proof(e701.claim_sha256, [app("aa", h256(btc(981700))), app("bb", h256(btc(981700))), app("cc", h256(pend("https://a.example")))]);
const p702 = proof(sha("something else"), [app("aa", h256(btc(981701)))]);
const p703 = proof(e703.claim_sha256, [app("aa", h256(btc(981702)))]).subarray(0, 60);

// 704: a jidec-claim-v1 audit, for the seven-step recipe and its markdown form.
const H = (c) => c.repeat(64);
const rc704 = JSON.stringify({ schema: "jidec-claim-v1", issued_at: "2026-12-27T00:00:00Z", work_id: "w", input_sha256: H("1"), reference_bundle_sha256: H("2"), reference_bundle_version: "v", algorithm_commit: "a".repeat(40), algorithm_url: "https://example.invalid/a", thresholds_sha256: H("3"), result_sha256: H("4"), pdf_sha256: H("5"), verifier_recipe_url: "https://example.invalid/r" });
const e704 = { ...e700, n: 704, claim_sha256: sha(rc704), record_canonical: rc704, schema: "v1", ots_status: "confirmed", bitcoin_block: 981711, block_time: "2026-12-27 03:00 UTC" };
const p704 = proof(e704.claim_sha256, [app("aa", h256(btc(981711))), app("bb", h256(btc(981713)))]);

const kv = mockKV([
  ["seq", "704"],
  ...Object.values(FX).flatMap((x) => [["entry:" + x.entry.n, JSON.stringify(x.entry)], ["ots:" + x.entry.n, x.ots_base64]]),
  ["entry:700", JSON.stringify(e700)],
  ["entry:701", JSON.stringify(e701)], ["ots:701", b64(p701)],
  ["entry:702", JSON.stringify(e702)], ["ots:702", b64(p702)],
  ["entry:703", JSON.stringify(e703)], ["ots:703", b64(p703)],
  ["entry:704", JSON.stringify(e704)], ["ots:704", b64(p704)],
]);
const env = { LEDGER: kv.binding, LEDGER_ADMIN_TOKEN: TOKEN };
const go = (path, init = {}) => worker.fetch(new Request(B + path, init), env, { waitUntil() {} });
const getj = async (path, accept) => { const r = await go(path, accept ? { headers: { accept } } : {}); return { s: r.status, h: r.headers, j: JSON.parse(await r.text()) }; };
const page = async (n) => { const r = await go("/ledger/" + n); return { s: r.status, ct: r.headers.get("content-type") || "", t: await r.text() }; };
const sameStored = (j, e) => Object.keys(e).every((k) => JSON.stringify(j[k]) === JSON.stringify(e[k]));

// ---- fixtures are what they say they are ----
for (const [n, x] of Object.entries(FX)) chk("fixture " + n + ": ots_sha256 is the SHA-256 of its proof bytes", sha(Buffer.from(x.ots_base64, "base64")) === x.ots_sha256);
chk("fixture 583 is the proof the ledger served (53c556ef..., 2,949 bytes)", FX["583"].ots_sha256.startsWith("53c556ef76d5c968") && Buffer.from(FX["583"].ots_base64, "base64").length === 2949);
chk("fixture 583: its record bytes hash to its claim", sha(FX["583"].entry.record_canonical) === FX["583"].entry.claim_sha256);

// ---- 583: two blocks ----
let r = await getj("/ledger/583?format=json");
chk("583 json: 200, no-store", r.s === 200 && r.h.get("cache-control") === "no-store");
chk("583 json: bitcoin_blocks is [981555, 981559]", JSON.stringify(r.j.bitcoin_blocks) === "[981555,981559]", JSON.stringify(r.j.bitcoin_blocks));
chk("583 json: two Bitcoin attestations, four calendar attestations still in the proof", r.j.bitcoin_blocks_attestations === 2 && r.j.bitcoin_blocks_pending === 4);
chk("583 json: bitcoin_block 981555 and block_time stay as stored", r.j.bitcoin_block === 981555 && r.j.block_time === "2026-12-25 13:26 UTC");
chk("583 json: every stored field is served unchanged", sameStored(r.j, FX["583"].entry));
chk("583 json: no error field", !("bitcoin_blocks_error" in r.j));
chk("583 json: the stored fields come first, in their stored order, the new ones after", JSON.stringify(Object.keys(r.j)) === JSON.stringify([...Object.keys(FX["583"].entry), "bitcoin_blocks", "bitcoin_blocks_attestations", "bitcoin_blocks_pending"]), JSON.stringify(Object.keys(r.j)));
const r583a = await getj("/ledger/583", "application/json");
chk("583: Accept: application/json gives the same body", JSON.stringify(r583a.j) === JSON.stringify(r.j));
chk("583: nothing stored was changed by reading", kv.store.get("entry:583") === JSON.stringify(FX["583"].entry) && kv.store.get("ots:583") === FX["583"].ots_base64);
let p = await page(583);
chk("583 page: 200 html", p.s === 200 && p.ct.startsWith("text/html"));
chk("583 page: lists every block the proof reaches", p.t.includes("Every Bitcoin block the proof reaches</div><div class=\"v\">981555, 981559</div>"));
chk("583 page: says two attestations and that the earliest is the one in the status", p.t.includes("(2 Bitcoin attestations)") && p.t.includes("The earliest is the one in the status."));
chk("583 page: the status badge still names block 981555", p.t.includes("Bitcoin-anchored, block 981555 (2026-12-25 13:26 UTC)"));
chk("583 page: no dash characters added", !/[\u2012-\u2015\u2212]/.test(p.t));
let v = await getj("/verify/583");
chk("583 /verify: carries bitcoin_block and bitcoin_blocks", v.j.bitcoin_block === 981555 && JSON.stringify(v.j.bitcoin_blocks) === "[981555,981559]");
chk("583 /verify: step 2 says the proof may hold more than one attestation", v.j.recipe[1].step === 2 && /bitcoin_blocks/.test(v.j.recipe[1].note || ""));
const vm = await (await go("/verify/583", { headers: { accept: "text/markdown" } })).text();
chk("583 /verify with Accept: text/markdown: a non-v1 entry still answers its JSON recipe, with the list (the markdown form is for v1 audits only, as before)", JSON.parse(vm).bitcoin_blocks.length === 2);
const otsBytes = new Uint8Array(await (await go("/ledger/583/ots")).arrayBuffer());
chk("583: the list is read from the very bytes /ledger/583/ots serves", JSON.stringify(bitcoinBlocksFields(otsBytes, FX["583"].entry.claim_sha256).bitcoin_blocks) === "[981555,981559]");

v = await getj("/verify/704");
chk("704 /verify (jidec-claim-v1): the seven-step recipe carries bitcoin_blocks [981711, 981713] and the note on step 2", v.j.recipe.length === 7 && JSON.stringify(v.j.bitcoin_blocks) === "[981711,981713]" && /bitcoin_blocks/.test(v.j.recipe[1].note || ""));
const vm704 = await (await go("/verify/704", { headers: { accept: "text/markdown" } })).text();
chk("704 /verify markdown: lists every block and the step 2 note", vm704.includes("Every Bitcoin block the proof reaches: 981711, 981713.") && vm704.includes("Note: the proof may hold more than one Bitcoin attestation"), vm704.slice(0, 300));

const llms = await (await go("/llms.txt")).text();
chk("llms.txt says bitcoin_block is the one recorded when the proof was stamped, not the first (entries 9 to 87 record a later one)", llms.includes("keeps `bitcoin_block`\n(the one recorded when the proof was stamped) and lists every one in\n`bitcoin_blocks`") && !llms.includes("(the first)"));

// ---- 162: one block ----
r = await getj("/ledger/162?format=json");
chk("162 json: one block [973157], one attestation, two calendar attestations", JSON.stringify(r.j.bitcoin_blocks) === "[973157]" && r.j.bitcoin_blocks_attestations === 1 && r.j.bitcoin_blocks_pending === 2, JSON.stringify(r.j.bitcoin_blocks));
chk("162 json: stored fields unchanged (anchored_by included)", sameStored(r.j, FX["162"].entry) && r.j.bitcoin_block === 973157);
p = await page(162);
chk("162 page: one block, one attestation, can still grow", p.t.includes("<div class=\"v\">973157</div>") && p.t.includes("(1 Bitcoin attestation)") && p.t.includes("2 calendar (pending) attestations; upgrading it"));

// ---- 584: pending ----
r = await getj("/ledger/584?format=json");
chk("584 json: pending, bitcoin_blocks [] (a proof with no Bitcoin attestation yet), three calendar attestations", r.j.ots_status === "pending" && Array.isArray(r.j.bitcoin_blocks) && r.j.bitcoin_blocks.length === 0 && r.j.bitcoin_blocks_attestations === 0 && r.j.bitcoin_blocks_pending === 3, JSON.stringify(r.j).slice(0, 200));
chk("584 json: bitcoin_block stays null and the pending view is still served", r.j.bitcoin_block === null && typeof r.j.pending_stage === "string" && typeof r.j.pending_hours === "number");
p = await page(584);
chk("584 page: none yet, and the list can grow", p.t.includes("<div class=\"v\">none yet</div>") && p.t.includes("3 calendar (pending) attestations; upgrading it against those calendars can add blocks"));

// ---- 9: the stored bitcoin_block is not the earliest in the proof ----
r = await getj("/ledger/9?format=json");
chk("9 json: bitcoin_blocks [959782, 959784, 959785], bitcoin_block stays 959784", JSON.stringify(r.j.bitcoin_blocks) === "[959782,959784,959785]" && r.j.bitcoin_block === 959784, JSON.stringify(r.j.bitcoin_blocks));
p = await page(9);
chk("9 page: says the status block is the recorded one and names the earliest", p.t.includes("The status names block 959784, the one recorded when the proof was stamped; the earliest the proof reaches is 959782."));

// ---- no proof ----
r = await getj("/ledger/700?format=json");
chk("700 json (unstamped, no proof): bitcoin_blocks, _attestations, _pending all null", r.j.bitcoin_blocks === null && r.j.bitcoin_blocks_attestations === null && r.j.bitcoin_blocks_pending === null && !("bitcoin_blocks_error" in r.j));
p = await page(700);
chk("700 page: no blocks line", !p.t.includes("Every Bitcoin block the proof reaches"));

// ---- two attestations at one height ----
r = await getj("/ledger/701?format=json");
chk("701: two attestations at 981700 give one block and count two", JSON.stringify(r.j.bitcoin_blocks) === "[981700]" && r.j.bitcoin_blocks_attestations === 2 && r.j.bitcoin_blocks_pending === 1);

// ---- proofs that cannot be read: the entry is still served, nothing is guessed ----
r = await getj("/ledger/702?format=json");
chk("702: a proof of another digest gives null and ots_digest_is_not_claim_sha256", r.s === 200 && r.j.bitcoin_blocks === null && r.j.bitcoin_blocks_error === "ots_digest_is_not_claim_sha256" && r.j.bitcoin_block === 981701);
r = await getj("/ledger/703?format=json");
chk("703: a truncated proof gives null and ots_truncated, bitcoin_block kept", r.s === 200 && r.j.bitcoin_blocks === null && r.j.bitcoin_blocks_error === "ots_truncated" && r.j.bitcoin_block === 981702);
p = await page(703);
chk("703 page: 200 and says the proof could not be read", p.s === 200 && p.t.includes("could not be read for its Bitcoin blocks (ots_truncated)"));
for (const [name, bytes, code] of [
  ["trailing bytes", Buffer.concat([proof(shaNew, btc(1)), Buffer.from([0])]), "ots_trailing"],
  ["unknown op", Buffer.concat([MAGIC, varuint(1), Buffer.from([0x08]), Buffer.from(shaNew, "hex"), Buffer.from([0x99])]), "ots_unknown_op"],
  ["bad magic", Buffer.concat([Buffer.from("x"), proof(shaNew, btc(1)).subarray(1)]), "ots_header"],
  ["version 2", Buffer.concat([MAGIC, varuint(2), Buffer.from([0x08]), Buffer.from(shaNew, "hex"), ser(btc(1))]), "ots_version"],
  ["empty", Buffer.alloc(0), "ots_truncated"],
]) chk("unreadable proof (" + name + "): " + code, bitcoinBlocksFields(bytes, shaNew).bitcoin_blocks_error === code, JSON.stringify(bitcoinBlocksFields(bytes, shaNew)));
let deep = btc(5); for (let i = 0; i < 300; i++) deep = h256(deep);
chk("a proof deeper than 256 ops is refused, not followed", bitcoinBlocksFields(proof(shaNew, deep), shaNew).bitcoin_blocks_error === "ots_too_deep");

// ---- upgrade: the list grows as the proof is upgraded (POST /ledger/{n}/ots, as the stamping run does) ----
const post = (n, body, key = TOKEN) => go("/ledger/" + n + "/ots", { method: "POST", headers: { "content-type": "application/json", "x-ledger-key": key }, body: JSON.stringify(body) });
const stage0 = proof(shaNew, [app("01", h256(pend("https://alice.example"))), app("02", h256(pend("https://bob.example"))), app("03", h256(pend("https://carol.example")))]);
const stage1 = proof(shaNew, [app("01", h256(pend("https://alice.example"))), app("02", h256(pend("https://bob.example"))), app("03", h256(pend("https://carol.example"))), app("04", h256(btc(981600)))]);
const stage2 = proof(shaNew, [app("01", h256(pend("https://alice.example"))), app("02", h256(pend("https://bob.example"))), app("03", h256(pend("https://carol.example"))), app("04", h256(btc(981600))), pre("05", h256(app("06", h256(btc(981598)))))]);
chk("upgrade: without the key the proof is not taken", (await post(700, { ots_base64: b64(stage0), status: "pending" }, "wrong")).status === 401 && (await getj("/ledger/700?format=json")).j.bitcoin_blocks === null);
await post(700, { ots_base64: b64(stage0), status: "pending" });
r = await getj("/ledger/700?format=json");
chk("upgrade stage 0 (submitted): pending, [] and 3 calendar attestations", r.j.ots_status === "pending" && JSON.stringify(r.j.bitcoin_blocks) === "[]" && r.j.bitcoin_blocks_pending === 3 && r.j.bitcoin_block === null);
await post(700, { ots_base64: b64(stage1), status: "confirmed", bitcoin_block: 981600, block_time: "2026-12-27 02:00 UTC" });
r = await getj("/ledger/700?format=json");
chk("upgrade stage 1: confirmed, [981600], bitcoin_block 981600", r.j.ots_status === "confirmed" && JSON.stringify(r.j.bitcoin_blocks) === "[981600]" && r.j.bitcoin_block === 981600 && r.j.block_time === "2026-12-27 02:00 UTC");
await post(700, { ots_base64: b64(stage2), status: "confirmed" });
r = await getj("/ledger/700?format=json");
chk("upgrade stage 2: a later upgrade adds an earlier block, [981598, 981600], two attestations", JSON.stringify(r.j.bitcoin_blocks) === "[981598,981600]" && r.j.bitcoin_blocks_attestations === 2, JSON.stringify(r.j.bitcoin_blocks));
chk("upgrade stage 2: bitcoin_block and block_time stay what the stamping run wrote (981600)", r.j.bitcoin_block === 981600 && r.j.block_time === "2026-12-27 02:00 UTC");
p = await page(700);
chk("upgrade stage 2 page: both blocks, and the earliest named beside the recorded one", p.t.includes("<div class=\"v\">981598, 981600</div>") && p.t.includes("the earliest the proof reaches is 981598"));

// ---- a real upgrade: entry 584 was pending on 2026-12-26 and confirmed in two blocks on 2026-12-27 ----
{
  const u = UP["584"], before = FX["584"];
  chk("fixture upgraded.584: ots_sha256 is the SHA-256 of its proof bytes, and it is the same claim as the pending 584", sha(Buffer.from(u.ots_base64, "base64")) === u.ots_sha256 && u.entry.claim_sha256 === before.entry.claim_sha256);
  const kv2 = mockKV([["seq", "584"], ["entry:584", JSON.stringify(before.entry)], ["ots:584", before.ots_base64]]);
  const env2 = { LEDGER: kv2.binding, LEDGER_ADMIN_TOKEN: TOKEN };
  const go2 = (path, init = {}) => worker.fetch(new Request(B + path, init), env2, { waitUntil() {} });
  let j = await (await go2("/ledger/584?format=json")).json();
  chk("real upgrade, before: pending, []", j.ots_status === "pending" && JSON.stringify(j.bitcoin_blocks) === "[]");
  const pr = await go2("/ledger/584/ots", { method: "POST", headers: { "content-type": "application/json", "x-ledger-key": TOKEN }, body: JSON.stringify({ ots_base64: u.ots_base64, status: "confirmed", bitcoin_block: u.entry.bitcoin_block, block_time: u.entry.block_time }) });
  j = await (await go2("/ledger/584?format=json")).json();
  chk("real upgrade, after: confirmed, [981628, 981632], bitcoin_block 981628 as the stamping run wrote it", pr.status === 200 && j.ots_status === "confirmed" && JSON.stringify(j.bitcoin_blocks) === "[981628,981632]" && j.bitcoin_block === 981628 && j.block_time === u.entry.block_time, JSON.stringify(j.bitcoin_blocks));
  chk("real upgrade, after: the answer from the upgraded proof is what the ledger serves for 584 today", JSON.stringify(bitcoinBlocksFields(Buffer.from(u.ots_base64, "base64"), u.entry.claim_sha256)) === JSON.stringify({ bitcoin_blocks: [981628, 981632], bitcoin_blocks_attestations: 2, bitcoin_blocks_pending: 3 }));
}

// ---- the parser reads what nenrin-verify's reader reads ----
const cases = [...Object.values(FX).map((x) => Buffer.from(x.ots_base64, "base64")), Buffer.from(UP["584"].ots_base64, "base64"), p701, stage0, stage1, stage2];
let agree = 0;
for (const c of cases) {
  const a = otsAttestations(c), o = otsParse(c);
  if (a.digest === o.digest && JSON.stringify(a.bitcoin) === JSON.stringify(o.bitcoin.map((x) => x[0])) && a.pending === o.pending) agree++;
}
chk("the heights, digest and pending count agree with nenrin-verify's otsParse on all " + cases.length + " proofs", agree === cases.length, agree + "/" + cases.length);

// ---- MCP: nenrin_ledger_entry passes the fields through ----
if (!mcp) chk("hs-jidec-mcp source found next to hs-ledger", false, "../hs-jidec-mcp/src/worker.js");
else {
  const menv = { LEDGER_SVC: { fetch: (req) => worker.fetch(req, env, { waitUntil() {} }) } };
  const call = async (name, args) => {
    const res = await mcp.fetch(new Request("https://hs-jidec-mcp.example.dev/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), menv);
    const j = JSON.parse(await res.text());
    return { err: j.result && j.result.isError, body: JSON.parse(j.result.content[0].text), sc: j.result.structuredContent };
  };
  let m = await call("nenrin_ledger_entry", { n: 583 });
  chk("MCP nenrin_ledger_entry 583: bitcoin_blocks [981555, 981559], bitcoin_block 981555", !m.err && JSON.stringify(m.body.bitcoin_blocks) === "[981555,981559]" && m.body.bitcoin_block === 981555, JSON.stringify(m.body).slice(0, 200));
  chk("MCP nenrin_ledger_entry 583: structuredContent carries the same list", !m.sc || JSON.stringify(m.sc.bitcoin_blocks) === "[981555,981559]");
  m = await call("nenrin_ledger_entry", { n: 162 });
  chk("MCP nenrin_ledger_entry 162: [973157]", JSON.stringify(m.body.bitcoin_blocks) === "[973157]");
  m = await call("nenrin_ledger_entry", { n: 584 });
  chk("MCP nenrin_ledger_entry 584: pending, [] and 3", m.body.ots_status === "pending" && JSON.stringify(m.body.bitcoin_blocks) === "[]" && m.body.bitcoin_blocks_pending === 3);
}

process.exit(chk.done() ? 1 : 0);
