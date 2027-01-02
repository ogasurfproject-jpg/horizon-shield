// tool_names_sha256.test.mjs (0.4.28): the two fields that name the tools the derivation ran over.
//
// tool_set_sha256 (since 0.3.x) is SHA-256 of the sorted names joined by one space. ["a b","c"] and ["a","b c"]
// give the same string "a b c", and tool_count is 2 for both, so a rename that only moves a space from one name to
// the next reads as "no surface change". 0.4.28 keeps that field with its meaning (values already in verdicts and
// /history entries must still recompute) and adds tool_names_sha256: SHA-256 of the RFC 8785 (JCS) form of the JSON
// array of the sorted names.
//
// What this suite holds:
//   1. The collision: the old field is the same for the two lists, the new field is not.
//   2. The old field is unchanged: it equals the value in three verdicts the deployed gate issued (the item capture
//      fixtures), recomputed from the tool names in the same verdicts, and pinned literals.
//   3. The new field is what the spec says: SHA-256 of bytes written out by hand here, for names with quotes,
//      backslashes, control characters, non ASCII, an astral character and U+2028.
//   4. JS and Python agree: the reference implementation (workers/hs-ledger/nenrin/coordinate-v1/instant_coordinate.py)
//      gives the same values for both fields on every vector, including a lone surrogate.
//   5. The verdict block and the /history summary carry the new field.
//   6. Through the gate itself (worker.fetch, /sweep, /history, with a mock server): the names are exactly the
//      callable tools, the first 50 in tools/list order, as /spec and the addendum say; a lone surrogate does not
//      switch the field off.
//
// Offline, deterministic. Python 3 is required for part 4; without it the suite fails rather than skip.
// Run: node test/tool_names_sha256.test.mjs   (in workers/hs-verify-gate)

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import * as n from "../src/nenrin_instant.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY_DIR = path.resolve(HERE, "../../hs-ledger/nenrin/coordinate-v1");
const R = [];
const t = (name, ok, detail = "") => R.push({ name, ok: !!ok, detail: String(detail) });
const sha = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");
const has = (name) => typeof n[name] === "function";

// ---- 1. the collision ----------------------------------------------------------------------------------
const A = ["a b", "c"], B = ["a", "b c"];
const oldA = await n.toolSetSha256(A), oldB = await n.toolSetSha256(B);
t("old field: [\"a b\",\"c\"] and [\"a\",\"b c\"] give the same tool_set_sha256 (the defect, kept on purpose)", oldA === oldB && oldA === sha("a b c"), oldA + " " + oldB);
t("new field exists: toolNamesSha256 is exported", has("toolNamesSha256"));
const newA = has("toolNamesSha256") ? await n.toolNamesSha256(A) : null;
const newB = has("toolNamesSha256") ? await n.toolNamesSha256(B) : null;
t("new field: the same two lists give different tool_names_sha256", newA && newB && newA !== newB, newA + " " + newB);
t("new field: [\"a b\",\"c\"] is SHA-256 of the bytes [\"a b\",\"c\"]", newA === sha('["a b","c"]'), newA);
t("new field: [\"a\",\"b c\"] is SHA-256 of the bytes [\"a\",\"b c\"]", newB === sha('["a","b c"]'), newB);
t("new field: a NUL inside a name does not collide either ([\"a\\u0000b\",\"c\"] vs [\"a\",\"b\\u0000c\"])",
  has("toolNamesSha256") && (await n.toolNamesSha256(["a\u0000b", "c"])) !== (await n.toolNamesSha256(["a", "b\u0000c"])));

// ---- 2. the old field is unchanged ---------------------------------------------------------------------
const FIX = path.join(HERE, "fixtures_item_capture");
let fixtures = 0;
for (const f of readdirSync(FIX).filter((x) => x.endsWith(".json")).sort()) {
  const v = JSON.parse(readFileSync(path.join(FIX, f), "utf8"));
  const det = (v && v.checks && v.checks.mcp_endpoint && v.checks.mcp_endpoint.detail) || {};
  const names = Array.isArray(det.callable_tools) ? det.callable_tools : det.tools;
  const issued = v && v.coordinate_derivation && v.coordinate_derivation.tool_set_sha256;
  if (!Array.isArray(names) || !issued) continue;
  fixtures++;
  t("old field: verdict " + f.slice(0, 12) + " (gate " + v.gate_version + ", " + names.length + " tools): toolSetSha256 of its tool names equals the tool_set_sha256 it was issued with",
    (await n.toolSetSha256(names)) === issued && v.coordinate_derivation.tool_count === names.length, issued);
}
t("old field: three issued verdicts were checked", fixtures === 3, fixtures);
// Pinned vectors (tool_names_vectors.json): tool_set_sha256 was computed with nenrin_instant.js as deployed in 0.4.27
// (horizon-shield 195997fa9), tool_names_sha256 with Python's json.dumps(sorted by UTF-16, ensure_ascii=False,
// separators=(",", ":")), which is neither implementation tested here.
const PIN = JSON.parse(readFileSync(path.join(HERE, "tool_names_vectors.json"), "utf8"));
for (const v of PIN.vectors) {
  const names = v.names_json === undefined ? v.names : JSON.parse(v.names_json);
  t("old field pinned: " + v.label, (await n.toolSetSha256(names)) === v.tool_set_sha256, v.tool_set_sha256);
  if (has("toolNamesSha256")) t("new field pinned: " + v.label, (await n.toolNamesSha256(names)) === v.tool_names_sha256, v.tool_names_sha256);
  else t("new field pinned: " + v.label, false, "toolNamesSha256 missing");
}

// ---- 3. the new field is the spec, written out by hand ---------------------------------------------------
if (has("toolNamesSha256")) {
  const hand = [
    [["b", "a"], '["a","b"]'],
    [["say \"hi\"", "back\\slash"], '["back\\\\slash","say \\"hi\\""]'],
    [["tab\there", "nl\nx", "bell\u0007"], '["bell\\u0007","nl\\nx","tab\\there"]'],
    [["\u001f", "\u007f"], '["\\u001f","\u007f"]'],
    [["日本語", "émoji😀", "\u2028line"], '["émoji😀","\u2028line","日本語"]'],
    [["\uff61", "\u{1F600}"], '["\u{1F600}","\uff61"]'],
    [["/slash", "<lt>"], '["/slash","<lt>"]'],
  ];
  for (const [names, bytes] of hand)
    t("new field by hand: " + JSON.stringify(names) + " -> " + bytes, (await n.toolNamesSha256(names)) === sha(bytes) && n.toolNamesCanonical(names) === bytes, n.toolNamesCanonical(names));
  t("new field: reordering does not move it", (await n.toolNamesSha256(["x", "y", "z"])) === (await n.toolNamesSha256(["z", "x", "y"])));
  t("new field: empty and missing lists are null (unmeasured, not failed)", (await n.toolNamesSha256([])) === null && (await n.toolNamesSha256(null)) === null);
  t("new field: non strings and empty names are skipped, as in tool_set_sha256", (await n.toolNamesSha256(["a", "", 3, null, "b"])) === sha('["a","b"]'));
  let dup = false; try { await n.toolNamesSha256(["a", "a"]); } catch (e) { dup = true; }
  t("new field: duplicate names are refused, as in tool_set_sha256", dup);
  t("new field: a lone surrogate is written as \\udXXX (lowercase), as JSON.stringify writes it; the field is not null",
    (await n.toolNamesSha256(["ok", "bad\ud800"])) === sha('["bad\\ud800","ok"]') && n.toolNamesCanonical(["\udc00x"]) === '["\\udc00x"]');
  t("new field: two different lone surrogates give different values (the old field gives the same, both become U+FFFD)",
    (await n.toolNamesSha256(["a\ud800", "b"])) !== (await n.toolNamesSha256(["a\ud801", "b"])) && (await n.toolSetSha256(["a\ud800", "b"])) === (await n.toolSetSha256(["a\ud801", "b"])));
  t("new field: with a lone surrogate name present, the space-shift rename still moves it",
    (await n.toolNamesSha256(["a b", "c", "x\ud800"])) !== (await n.toolNamesSha256(["a", "b c", "x\ud800"])));
  t("new field: a surrogate pair stays one character (not escaped)", n.toolNamesCanonical(["\ud83d\ude00"]) === '["\u{1F600}"]');
} else t("new field by hand", false, "toolNamesSha256 missing");

// ---- 4. JS and Python agree -------------------------------------------------------------------------------
{
  const vecs = PIN.vectors.map((v) => (v.names_json === undefined ? v.names : JSON.parse(v.names_json)));
  vecs.push(A, B, ["ok", "bad\ud800"], ["\udc00tail", "x"], ["hi\ud83d", "\ude00lo"], ["a\ud800", "b"], ["a\ud801", "b"], ["\ud83d\ude00", "\ud83d", "\ude00", "\udbff\udfff"], ["q\"\u0000\u001f\u007f\u2028\\"]);
  const prog = [
    "import json, sys",
    "sys.path.insert(0, sys.argv[1])",
    "import instant_coordinate as ic",
    "out = []",
    "for names in json.loads(sys.stdin.read()):",
    "    out.append([getattr(ic, 'tool_set_sha256_gate', lambda x: 'missing')(names), getattr(ic, 'tool_names_sha256', lambda x: 'missing')(names)])",
    "print(json.dumps(out))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-B", "-c", prog, PY_DIR], { input: JSON.stringify(vecs), encoding: "utf8", timeout: 60000 });
  t("python3 runs the reference implementation", r.status === 0, (r.error && r.error.message) || r.stderr);
  let py = [];
  try { py = JSON.parse(r.stdout || "[]"); } catch (e) { py = []; }
  let i = 0;
  for (const names of vecs) {
    const js = [await n.toolSetSha256(names), has("toolNamesSha256") ? await n.toolNamesSha256(names) : "missing"];
    const p = py[i++] || [];
    t("JS = Python, tool_set_sha256: " + JSON.stringify(names), p[0] === js[0], "py " + p[0] + " js " + js[0]);
    t("JS = Python, tool_names_sha256: " + JSON.stringify(names), p[1] === js[1] && js[1] !== "missing", "py " + p[1] + " js " + js[1]);
  }
}

// ---- 5. the verdict block and the /history summary carry it -----------------------------------------------
{
  const coord = { derived: true, window_id: "w2957", commitment: "c".repeat(64), salt_created_at: "2026-12-31T00:00:00Z", seed: "a1".repeat(32),
    beacon: { height: 900000, block_hash: "aa".repeat(32), block_time: null, sources: [], read_at: "2026-12-31T00:00:00Z" } };
  const d = await n.derivationBlock(coord, "https://target.test/mcp", A);
  t("verdict block: tool_set_sha256 is the old value and tool_names_sha256 the new one, side by side",
    d.tool_set_sha256 === oldA && d.tool_names_sha256 === sha('["a b","c"]') && d.tool_count === 2, JSON.stringify([d.tool_set_sha256, d.tool_names_sha256]));
  const e = await n.derivationBlock(coord, "https://target.test/mcp", []);
  t("verdict block: no names gives null for both fields", e.tool_set_sha256 === null && e.tool_names_sha256 === null);
  const src = readFileSync(path.resolve(HERE, "../src/worker.js"), "utf8");
  t("/history summary (summariseCoordinate) copies tool_names_sha256", /tool_names_sha256: cd\.tool_names_sha256 \|\| null/.test(src));
}

// ---- 6. through the gate: which names, and the lone surrogate ---------------------------------------------
{
  const worker = (await import("../src/worker.js")).default;
  const CTX = { waitUntil(p) { if (p && p.catch) p.catch(() => {}); } };
  const jres = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
  const HASH = "ab".repeat(32), BT = Math.floor(Date.now() / 1000) + 3600;
  let TOOLS = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.hostname === "mempool.space" || u.hostname === "blockstream.info") {
      if (u.pathname === "/api/blocks/tip/height") return new Response(u.hostname === "mempool.space" ? "900006" : "900007");
      if (u.pathname === "/api/block-height/900000") return new Response(HASH);
      if (u.pathname === "/api/block/" + HASH) return jres({ id: HASH, height: 900000, timestamp: BT });
      return new Response("", { status: 404 });
    }
    if (!/\.names\.invalid$/.test(u.hostname)) return new Response("no", { status: 500 });
    if (u.pathname === "/mcp" && init && init.method === "POST") {
      const b = JSON.parse(init.body);
      if (b.method === "initialize") return jres({ jsonrpc: "2.0", id: b.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "n", version: "0" }, capabilities: { tools: {} } } });
      if (b.method === "tools/list") return jres({ jsonrpc: "2.0", id: b.id, result: { tools: TOOLS } });
      return jres({ jsonrpc: "2.0", id: b.id, error: { code: -32601, message: "no" } });
    }
    return new Response("not found", { status: 404 });
  };
  const mkKv = () => { const m = new Map(); return { get: async (k, ty) => { const v = m.has(k) ? m.get(k) : null; return ty === "json" && v !== null ? JSON.parse(v) : v; }, put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); }, delete: async (k) => { m.delete(k); }, list: async (o) => ({ keys: [...m.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) }; };
  const EP = "https://s.names.invalid/mcp";
  const tool = (name, schema = true) => (schema ? { name, description: "t", inputSchema: { type: "object", properties: {} } } : { name, description: "hollow" });
  const entry = async (tools) => {
    TOOLS = tools;
    const env = { HS_VERIFY_KV: mkKv(), SWEEP_TOKEN: "tn", GATE_COMMIT: "tool-names-test" };
    const call = (p, i) => worker.fetch(new Request("https://gate.horizonshield.dev" + p, i), env, CTX);
    const post = (p, b, h) => call(p, { method: "POST", headers: { "content-type": "application/json", ...(h || {}) }, body: JSON.stringify(b) });
    await post("/watch", { endpoint: EP });
    await post("/sweep", { force: true }, { "x-sweep-token": "tn" });
    await post("/sweep", { force: true }, { "x-sweep-token": "tn" });
    const h = await (await call("/history?endpoint=" + encodeURIComponent(EP))).json();
    const e = h.entries && h.entries[h.entries.length - 1];
    return (e && e.coordinate_derivation) || {};
  };
  try {
    const a = await entry([tool("a b"), tool("c")]), b = await entry([tool("a"), tool("b c")]);
    t("gate: the sweep derives, and [\"a b\",\"c\"] vs [\"a\",\"b c\"] differ in tool_names_sha256 only", a.derived === true && a.tool_names_sha256 === sha('["a b","c"]') && b.tool_names_sha256 === sha('["a","b c"]') && a.tool_set_sha256 === b.tool_set_sha256, JSON.stringify([a, b]).slice(0, 200));
    const hollow = await entry([tool("alpha"), tool("   "), tool("hollow", false)]);
    t("gate: a blank name and a tool without inputSchema are outside the names (as written)", hollow.tool_names_sha256 === sha('["alpha"]') && hollow.tool_count === 1, JSON.stringify(hollow).slice(0, 200));
    const many = Array.from({ length: 50 }, (_, i) => "t" + String(i).padStart(2, "0"));
    const m1 = await entry([...many.map((x) => tool(x)), tool("zz_last")]), m2 = await entry([...many.map((x) => tool(x)), tool("zz_renamed")]);
    t("gate: the first 50 callable tools in tools/list order are the names; the 51st is outside (as written)", m1.tool_count === 50 && m1.tool_names_sha256 === sha(JSON.stringify(many)) && m1.tool_names_sha256 === m2.tool_names_sha256, JSON.stringify([m1.tool_count, m1.tool_names_sha256]));
    const r1 = await entry(["x3", "x1", "x2"].map((x) => tool(x))), r2 = await entry(["x2", "x3", "x1"].map((x) => tool(x)));
    t("gate: reordering inside the names moves neither field", r1.tool_names_sha256 === r2.tool_names_sha256 && r1.tool_set_sha256 === r2.tool_set_sha256);
    const s1 = await entry([tool("a b"), tool("c"), tool("x\ud800")]), s2 = await entry([tool("a"), tool("b c"), tool("x\ud800")]);
    t("gate: with a lone surrogate name present, the space-shift rename still moves tool_names_sha256 (not null)", s1.tool_names_sha256 && s2.tool_names_sha256 && s1.tool_names_sha256 !== s2.tool_names_sha256, JSON.stringify([s1.tool_names_sha256, s2.tool_names_sha256]));
  } finally { globalThis.fetch = realFetch; }
}

const passed = R.filter((r) => r.ok).length;
for (const r of R) if (!r.ok) console.log("  NG  " + r.name + "\n      " + r.detail);
console.log("=== " + passed + " / " + R.length + " 合格 (tool_names_sha256、扉 0.4.28) ===");
process.exit(passed === R.length ? 0 : 1);
