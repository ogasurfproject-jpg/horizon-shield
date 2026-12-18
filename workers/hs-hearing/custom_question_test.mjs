/* /admin/ask-custom: one question whose text comes from the request (2026-12-13).
   Real worker, mock KV, mock fetch. No network. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRCDIR = path.join(HERE, "src");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hscustom-"));
for (const f of fs.readdirSync(SRCDIR)) {
  if (!f.endsWith(".js")) continue;
  let body = fs.readFileSync(path.join(SRCDIR, f), "utf8");
  body = body.replace(/from "\.\/([a-z0-9_]+)\.js"/g, 'from "./$1.mjs"');
  fs.writeFileSync(path.join(TMP, f.replace(/\.js$/, ".mjs")), body);
}
const worker = (await import(path.join(TMP, "hearing.mjs") + "?v=" + Math.random())).default;
const AP = await import(path.join(TMP, "autopilot.mjs"));

let fails = 0;
function ok(name, cond, detail) {
  if (cond) { console.log("  ok   " + name); return; }
  fails++; console.log("  NG   " + name + (detail ? "  <- " + detail : ""));
}

const RealDate = Date;
let FAKE = RealDate.parse("2026-12-17T01:00:00Z");
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(FAKE); else super(...a); }
  static now() { return FAKE; }
}
globalThis.Date = FakeDate;

let SENT = [];
globalThis.fetch = async (url, init) => {
  let body = {};
  try { body = JSON.parse((init && init.body) || "{}"); } catch (_e) {}
  SENT.push({ url: String(url), text: JSON.stringify(body) });
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

function makeEnv() {
  const kv = new Map();
  return {
    HEARING_ADMIN_SECRET: "testkey", RESEND_API_KEY: "test-key", _kv: kv,
    HS_HEARING_KV: {
      get: async (k, type) => { if (!kv.has(k)) return null; const v = kv.get(k); return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { kv.delete(k); },
      list: async () => ({ keys: [...kv.keys()].map((name) => ({ name })), list_complete: true }),
      getWithMetadata: async (k) => ({ value: kv.has(k) ? kv.get(k) : null, metadata: null }),
    },
  };
}
async function seed(env, ap) {
  await env.HS_HEARING_KV.put("store:s1", JSON.stringify({ store_id: "s1", email: "s1@example.invalid", company: "Shop One",
    industry: "construction", verification: "verified", autopilot: ap || {} }));
  await env.HS_HEARING_KV.put("hearing:s1", JSON.stringify({ store_id: "s1", profile: { industry: "construction", company: "Shop One", extra: {} } }));
}
async function call(env, body, key) {
  const req = new Request("https://hearing.example/admin/ask-custom", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Admin-Key": key === undefined ? "testkey" : key }, body: JSON.stringify(body) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
const TEXT = "May we introduce your answers in short posts? Reply yes, no, or show me each post first.";

{
  const env = makeEnv(); await seed(env);
  let r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT }, "wrong");
  ok("1 needs the admin key", r.status === 403, r.status);
  r = await call(env, { store_id: "s1", qid: "q_focus", text: TEXT });
  ok("2 refuses a bank qid (must start with q_x_)", r.status === 400, JSON.stringify(r.body));
  r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: "short" });
  ok("3 refuses a text under 10 characters", r.status === 400, JSON.stringify(r.body));
  r = await call(env, { store_id: "nope", qid: "q_x_sns_ok", text: TEXT });
  ok("4 unknown store is 404", r.status === 404, r.status);
  SENT = [];
  r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT, dry_run: true });
  ok("5 dry_run sends nothing and writes nothing", r.status === 200 && r.body.dry_run === true && SENT.length === 0
     && !(JSON.parse(env._kv.get("store:s1")).autopilot.pending), JSON.stringify(r.body));
  r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT });
  const st = JSON.parse(env._kv.get("store:s1"));
  ok("6 sends one message with the given text", r.status === 200 && SENT.length === 1 && SENT[0].text.includes("short posts"), JSON.stringify(r.body));
  ok("7 pending wave holds the qid and the text", st.autopilot.pending && st.autopilot.pending.qids.includes("q_x_sns_ok")
     && st.autopilot.pending.asked_texts.q_x_sns_ok === TEXT, JSON.stringify(st.autopilot.pending));
  ok("8 asked ledger has one custom entry", (st.autopilot.asked || []).filter((a) => a.qid === "q_x_sns_ok" && a.custom).length === 1);
  r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT });
  ok("9 refuses again within 3 days", r.status === 409 && r.body.reason === "cooling_3_days", JSON.stringify(r.body));
  const extraPatch = AP.settlePendingOnAnswer(st, "Yes, that is fine.");
  ok("10 a reply settles into extra.q_x_sns_ok", extraPatch && extraPatch.q_x_sns_ok && extraPatch.q_x_sns_ok.text.includes("Yes"), JSON.stringify(extraPatch));
  ok("11 the custom answer is not in the publishable FAQ list", AP.enrichFaqs({ extra: { q_x_sns_ok: { text: "Yes, that is fine with us." } } }).length === 0);
}
{
  const env = makeEnv(); await seed(env, { needs_human: { since: "2026-12-01T00:00:00Z", why: "test" } });
  const r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT });
  ok("12 nothing while the store is handed to a person", r.status === 409 && r.body.reason === "needs_human", JSON.stringify(r.body));
}
{
  const env = makeEnv(); await seed(env);
  const h = JSON.parse(env._kv.get("hearing:s1")); h.profile.extra.q_x_sns_ok = { text: "yes", at: "2026-12-16T00:00:00Z" };
  await env.HS_HEARING_KV.put("hearing:s1", JSON.stringify(h));
  const r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT });
  ok("13 refuses a question already answered", r.status === 409 && r.body.reason === "already_answered", JSON.stringify(r.body));
}
{
  const env = makeEnv();
  const at = (d) => new RealDate(FAKE - d * 86400000).toISOString();
  await seed(env, { asked: [{ qid: "q_x_sns_ok", at: at(30), custom: true }, { qid: "q_x_sns_ok", at: at(20), custom: true }, { qid: "q_x_sns_ok", at: at(10), custom: true }] });
  const r = await call(env, { store_id: "s1", qid: "q_x_sns_ok", text: TEXT });
  ok("14 at most 3 asks", r.status === 409 && r.body.reason === "asked_3_times", JSON.stringify(r.body));
}
console.log(fails ? `custom_question_test: ${fails} failed` : "custom_question_test: all passed");
process.exit(fails ? 1 : 0);
