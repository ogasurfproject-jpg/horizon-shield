// GET /ledger/head/{n} (2026-12-17, MHW-0): the head as it stood at entry n, in bytes that do not change once n exists.
// Why: GET /ledger/head changes with every new entry and carries prose, so a peer that signs it cannot point anyone at
// the same bytes later. These checks keep the new route to its promise: canonical bytes, no prose, the same bytes
// before and after later appends, the same end marker hash /ledger/head serves at that n, and /ledger/head unchanged.
import { createHash } from "node:crypto";
import { loadWorker, mockKV, checker } from "./load.mjs";
const worker = await loadWorker("src/worker.js");
const chk = checker("hs-ledger head at n");
const B = "https://hs-ledger.example.dev";
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const canon = (o) => "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + JSON.stringify(o[k])).join(",") + "}";
const go = async (env, path) => worker.fetch(new Request(B + path), env, { waitUntil() {} });

function entries(k) {
  const out = [];
  for (let n = 1; n <= k; n++) {
    const rc = JSON.stringify({ schema: "example", n });
    out.push({ n, work: "w" + n, claim_sha256: sha(rc), record_canonical: rc, schema: "v0-plain", created_at: "2026-12-1" + (n % 10) + "T00:00:00.000Z", ots_status: "confirmed", bitcoin_block: 970000 + n });
  }
  return out;
}
const kvOf = (es) => mockKV([["seq", String(es.length)], ...es.map((e) => ["entry:" + e.n, JSON.stringify(e)])]);
function headOf(es, n) {
  let prev = "0".repeat(64);
  for (const e of es.slice(0, n)) prev = sha(canon({ n: e.n, schema: e.schema, claim_sha256: e.claim_sha256, created_at: e.created_at, prev_entry_sha256: prev }));
  return prev;
}

const es = entries(7);
const env5 = { LEDGER: kvOf(es.slice(0, 5)).binding };
const env7 = { LEDGER: kvOf(es).binding };

let r = await go(env5, "/ledger/head/3");
const t5 = await r.text();
const h3 = headOf(es, 3);
const want = canon({ chain: "jidec-chain-v1", entry_sha256: sha(canon({ head: h3, n: 3, prev_entry_sha256: h3, schema: "jidec-head-v1" })), head: h3, n: 3, prev_entry_sha256: h3, root: "0".repeat(64), schema: "jidec-head-v1" });
chk("200 and the bytes are the canonical end marker over 1..3, nothing else", r.status === 200 && t5 === want, t5);
chk("served as JSON, cacheable, not no-store", (r.headers.get("content-type") || "").startsWith("application/json") && r.headers.get("cache-control") === "public, max-age=86400");
const t7 = await (await go(env7, "/ledger/head/3")).text();
chk("the same bytes after two more entries are appended", t7 === t5);
chk("the same bytes when asked again", (await (await go(env5, "/ledger/head/3")).text()) === t5);
const j = JSON.parse(t5);
chk("the marker hash recomputes over n, schema, prev_entry_sha256 and head", sha(canon({ n: j.n, schema: j.schema, prev_entry_sha256: j.prev_entry_sha256, head: j.head })) === j.entry_sha256);

const full = await (await go(env5, "/ledger/head")).json();
const at5 = JSON.parse(await (await go(env5, "/ledger/head/5")).text());
chk("at the newest n it carries the n, head and entry_sha256 that GET /ledger/head serves", at5.n === 5 && at5.head === full.head && at5.entry_sha256 === full.entry_sha256);
chk("GET /ledger/head is unchanged: still indented, with its recipe and what it does not establish",
  full.hold === "entry_sha256" && typeof full.recipe === "string" && Array.isArray(full.does_not_establish) && (await (await go(env5, "/ledger/head")).text()).includes('\n  "'));

r = await go(env5, "/ledger/head/6");
chk("an n not yet in the ledger is 404, not_yet, no-store", r.status === 404 && (await r.json()).error === "not_yet" && r.headers.get("cache-control") === "no-store");
for (const bad of ["/ledger/head/0", "/ledger/head/03", "/ledger/head/-1", "/ledger/head/abc"]) {
  chk("not a head route: " + bad, (await go(env5, bad)).status === 404);
}
chk("a trailing slash is the same path (the worker strips it everywhere)", (await (await go(env5, "/ledger/head/3/")).text()) === t5);
const cut = es.slice(0, 5).filter((e) => e.n !== 2);
const envCut = { LEDGER: mockKV([["seq", "5"], ...cut.map((e) => ["entry:" + e.n, JSON.stringify(e)])]).binding };
r = await go(envCut, "/ledger/head/4");
const jc = await r.json();
chk("a missing entry below n is 409 chain_broken, never a head", r.status === 409 && jc.error === "chain_broken" && jc.broken_at === 2);
chk("below the break it still serves", (await go(envCut, "/ledger/head/1")).status === 200);
process.exit(chk.done() ? 1 : 0);
