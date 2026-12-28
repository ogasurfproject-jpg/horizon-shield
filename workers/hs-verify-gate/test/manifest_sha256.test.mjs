// manifest_sha256 (0.4.25, 2026-12-28): the full SHA-256 that the 16 character manifest_hash is cut from.
//
// Why. checks.mcp_endpoint.detail.surface.manifest_hash is the first 16 hex characters of the SHA-256 of the RFC 8785
// form of the sorted tools (name, description, inputSchema). A reader that wants a digest it can name as sha256 (for
// example the surfaceDigest of an observed-conduct record) cannot use 16 characters. 0.4.25 writes the full 64
// characters next to it, as manifest_sha256. manifest_hash itself does not change, so old and new records still compare.
//
// What this suite holds, offline:
//   1  manifest_sha256 is 64 lowercase hex, its first 16 characters are manifest_hash, and it is the SHA-256 of the
//      RFC 8785 bytes of the sorted, stripped tools, computed here independently of the gate
//   2  manifest_hash has the same value as in 0.4.24 (a known answer taken from the 0.4.24 code)
//   3  the order the tools arrive in does not move it; a changed description does
//   4  when canonicalization is refused, manifest_sha256 is null, like manifest_hash
//   5  the surface keys are the 0.4.24 keys in the 0.4.24 order, with manifest_sha256 right after manifest_hash
//   6  a history entry from before 0.4.25 (no manifest_sha256) compared with a new one reports no surface change
//   7  a verdict from POST /check carries it inside the hashed bytes, and record_sha256 recomputes
//
// Run: node test/manifest_sha256.test.mjs   (in workers/hs-verify-gate). Exit 1 on any failure.
import worker, { _surface } from "../src/worker.js";
import { createHash } from "node:crypto";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const CTX = { waitUntil(p) { if (p && p.catch) p.catch(() => {}); } };
const jres = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { "content-type": "application/json" } });
const R = [];
const t = (kind, name, ok, detail = "") => R.push({ kind, name, ok: !!ok, detail: String(detail) });

// RFC 8785 for the plain values used here (objects, arrays, ASCII strings, safe integers, null): keys sorted by
// UTF-16 code units, no white space. Written here so the check does not lean on the gate's own canonicalJson.
const jcs = (v) => {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(jcs).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
};
const stripSorted = (tools) => tools.slice().sort((a, b) => (String(a.name) < String(b.name) ? -1 : 1))
  .map((x) => ({ name: x.name, description: x.description || "", inputSchema: x.inputSchema || null }));
const CLEAN = { detectable: true, lost: [] };
const TOOLS = [{ name: "b", description: "x", inputSchema: { type: "object" } }, { name: "a" }];

// ---- 1 and 2 --------------------------------------------------------------------------------------------------------
{
  const s = await _surface.surfaceHashes(TOOLS, { serverInfo: { name: "s" } }, 1, true, CLEAN);
  const want = sha256(Buffer.from(jcs(stripSorted(TOOLS)), "utf8"));
  t("control", "1 manifest_sha256 is 64 lowercase hex", typeof s.manifest_sha256 === "string" && /^[0-9a-f]{64}$/.test(s.manifest_sha256), s.manifest_sha256);
  t("control", "1 its first 16 characters are manifest_hash", s.manifest_sha256 && s.manifest_sha256.slice(0, 16) === s.manifest_hash, s.manifest_hash);
  t("control", "1 it is the SHA-256 of the RFC 8785 bytes of the sorted tools (name, description, inputSchema), computed independently",
    s.manifest_sha256 === want, s.manifest_sha256 + " vs " + want);
  // known answer: the 0.4.24 code (a5ffd01d) gives manifest_hash f4c9378a5cb1bc2d for these tools
  t("control", "2 manifest_hash is the value the 0.4.24 code gives for the same tools", s.manifest_hash === "f4c9378a5cb1bc2d", s.manifest_hash);
  t("control", "2 the full value is the known answer", s.manifest_sha256 === "f4c9378a5cb1bc2db4e04429c69be928d765f87afbc5016efbfc6aed733352f8", s.manifest_sha256);
}

// ---- 3 ----------------------------------------------------------------------------------------------------------------
{
  const a = await _surface.surfaceHashes(TOOLS, null, 1, true, CLEAN);
  const b = await _surface.surfaceHashes(TOOLS.slice().reverse(), null, 1, true, CLEAN);
  const c = await _surface.surfaceHashes([{ name: "b", description: "y", inputSchema: { type: "object" } }, { name: "a" }], null, 1, true, CLEAN);
  t("control", "3 the order the tools arrive in does not move manifest_sha256", a.manifest_sha256 === b.manifest_sha256);
  t("attack", "3 a changed description moves manifest_sha256 and manifest_hash together", c.manifest_sha256 !== a.manifest_sha256 && c.manifest_hash !== a.manifest_hash && c.manifest_sha256.slice(0, 16) === c.manifest_hash);
}

// ---- 4 ----------------------------------------------------------------------------------------------------------------
{
  const r = await _surface.surfaceHashes([{ name: "a" }], null, 1, true, { detectable: true, lost: ["9007199254740993"] });
  t("control", "4 refused canonicalization: manifest_sha256 is null, like manifest_hash", r.canonicalization === "refused" && r.manifest_sha256 === null && r.manifest_hash === null, JSON.stringify({ c: r.canonicalization, f: r.manifest_sha256, h: r.manifest_hash }));
}

// ---- 5 ----------------------------------------------------------------------------------------------------------------
{
  const s = await _surface.surfaceHashes(TOOLS, { serverInfo: { name: "s" } }, 1, true, CLEAN);
  const KEYS_0424 = ["complete", "pages_followed", "names_hash", "manifest_hash", "server_info_hash", "tool_hashes", "extras_covers", "extras_manifest_hash", "extras_hashes", "canonicalization", "unsafe_integer_scan"];
  const k = Object.keys(s);
  t("control", "5 the surface keys minus manifest_sha256 are the 0.4.24 keys in the 0.4.24 order",
    JSON.stringify(k.filter((x) => x !== "manifest_sha256")) === JSON.stringify(KEYS_0424), k.join(","));
  t("control", "5 manifest_sha256 sits right after manifest_hash", k.indexOf("manifest_sha256") === k.indexOf("manifest_hash") + 1, k.join(","));
}

// ---- 6 ----------------------------------------------------------------------------------------------------------------
{
  const cur = await _surface.surfaceHashes(TOOLS, null, 1, true, CLEAN);
  const prev = { ...cur }; delete prev.manifest_sha256;
  t("control", "6 a surface from before 0.4.25 (no manifest_sha256) and the same surface now: no surface change", _surface.surfaceChange(prev, cur) === null);
  const moved = await _surface.surfaceHashes([{ name: "b", description: "y", inputSchema: { type: "object" } }, { name: "a" }], null, 1, true, CLEAN);
  const ch = _surface.surfaceChange(prev, moved);
  t("attack", "6 a real change is still reported against a surface from before 0.4.25", ch && JSON.stringify(ch.definition_changed) === JSON.stringify(["b"]), JSON.stringify(ch));
}

// ---- 7 ----------------------------------------------------------------------------------------------------------------
{
  const LOG = [];
  const T7 = [{ name: "alpha", description: "tool alpha", inputSchema: { type: "object", properties: {} } }];
  globalThis.fetch = async (url, init) => {
    const u = new URL(typeof url === "string" ? url : url.url);
    const method = (init && init.method) || "GET";
    LOG.push(u.href);
    if (/\.surface\.invalid$/.test(u.hostname) && u.pathname === "/mcp" && method === "POST") {
      const body = JSON.parse(init.body); const id = body.id;
      if (body.method === "initialize") return jres({ jsonrpc: "2.0", id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "it", version: "0" }, capabilities: { tools: {} } } });
      if (body.method === "tools/list") return jres({ jsonrpc: "2.0", id, result: { tools: T7 } });
      return jres({ jsonrpc: "2.0", id, error: { code: -32601, message: "nope" } });
    }
    if (/\.surface\.invalid$/.test(u.hostname)) return new Response("not found", { status: 404 });
    return new Response("stray", { status: 599 });
  };
  const res = await worker.fetch(new Request("https://gate.horizonshield.dev/check", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: "https://one.surface.invalid/mcp" })
  }), {}, CTX);
  const rec = await res.json();
  const surf = rec.checks && rec.checks.mcp_endpoint && rec.checks.mcp_endpoint.detail && rec.checks.mcp_endpoint.detail.surface;
  t("control", "7 the verdict's surface carries manifest_sha256, starting with manifest_hash",
    surf && /^[0-9a-f]{64}$/.test(surf.manifest_sha256) && surf.manifest_sha256.slice(0, 16) === surf.manifest_hash, JSON.stringify(surf).slice(0, 300));
  t("control", "7 it is the SHA-256 of the RFC 8785 bytes of the served tools", surf && surf.manifest_sha256 === sha256(Buffer.from(jcs(stripSorted(T7)), "utf8")));
  const copy = JSON.parse(JSON.stringify(rec)); delete copy.record_sha256; delete copy.recompute_note;
  t("control", "7 record_sha256 recomputes with manifest_sha256 inside the hashed bytes",
    sha256(Buffer.from(JSON.stringify(copy), "utf8")) === rec.record_sha256 && JSON.stringify(copy).includes("\"manifest_sha256\":\""));
  const stray = LOG.filter((h) => !/\.surface\.invalid$|\.horizonshield\.dev$/.test(new URL(h).hostname));
  t("control", "7 no request left the fake network's hosts", stray.length === 0, stray.join(" "));
}

let pass = 0;
for (const r of R) { console.log((r.ok ? "  ok   " : "  NG   ") + "[" + r.kind + "] " + r.name + (r.ok ? "" : "   <<< " + r.detail)); if (r.ok) pass++; }
console.log("");
console.log("=== " + pass + " / " + R.length + " 合格 (manifest_sha256、扉 0.4.25) ===");
process.exit(pass === R.length ? 0 : 1);
