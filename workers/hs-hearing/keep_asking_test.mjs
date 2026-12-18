/* 2026-12-16 keep asking, checked with the real runDailyTick (KV and clock are stand-ins, no network).
   A store listed in env.KEEP_ASKING_STORES is asked every second day without the three-unanswered
   hand-off, its re-ask lead changes from send to send, and when every question is cooling down
   nothing is sent. A store that is not listed behaves as before. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRCDIR = path.join(HERE, "src");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hskeep-"));
for (const f of fs.readdirSync(SRCDIR)) {
  if (!f.endsWith(".js")) continue;
  let body = fs.readFileSync(path.join(SRCDIR, f), "utf8");
  body = body.replace(/from "\.\/([a-z0-9_]+)\.js"/g, 'from "./$1.mjs"');
  fs.writeFileSync(path.join(TMP, f.replace(/\.js$/, ".mjs")), body);
}
const AP = await import(path.join(TMP, "autopilot.mjs") + "?v=" + Math.random());

const RealDate = Date;
let FAKE = RealDate.parse("2026-12-17T21:17:00Z");
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(FAKE); else super(...a); }
  static now() { return FAKE; }
}
globalThis.Date = FakeDate;
const D = 86400000;

let SENT = [];
globalThis.fetch = async (url, init) => {
  let body = {};
  try { body = JSON.parse((init && init.body) || "{}"); } catch (_e) {}
  const u = String(url);
  if (/api\.resend\.com|api\.line\.me\/v2\/bot\/message\/push/.test(u)) {
    SENT.push({ at: FAKE, html: body.html || "", text: (body.messages && body.messages[0] && body.messages[0].text) || "" });
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const SID = "hs-keep-001";
function makeEnv(keepList) {
  const kv = new Map();
  const env = {
    RESEND_API_KEY: "test-key",
    HS_HEARING_KV: {
      get: async (k, type) => (kv.has(k) ? (type === "json" ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
      list: async () => ({ keys: [...kv.keys()].map((name) => ({ name })), list_complete: true }),
    },
  };
  if (keepList !== undefined) env.KEEP_ASKING_STORES = keepList;
  return env;
}
async function setup(keepList, apInit, profile) {
  const env = makeEnv(keepList);
  const store = { store_id: SID, email: "keep@example.invalid", company: "テスト訪問看護", industry: "nursing",
                  verification: "verified", hearing_mode: "onboarding", hearing_mode_at: "2026-09-01T00:00:00Z",
                  autopilot: apInit || {} };
  await env.HS_HEARING_KV.put("hearing:" + SID, JSON.stringify({ profile: profile || { industry: "nursing", company: "テスト訪問看護" } }));
  await env.HS_HEARING_KV.put("store:" + SID, JSON.stringify(store));
  return { env, stores: [store] };
}
async function tick(env, stores) {
  SENT = [];
  const log = await AP.runDailyTick(env, { listAllStores: async () => stores });
  return { log, sent: SENT.slice() };
}
async function run(env, stores, days, startIso) {
  FAKE = RealDate.parse(startIso);
  const out = [];
  for (let d = 0; d < days; d++) {
    const r = await tick(env, stores);
    out.push({ day: d, sent: r.sent, log: r.log });
    FAKE += D;
  }
  return out;
}

let fail = 0;
const ok = (name, cond, detail) => { console.log((cond ? "  ok   " : "  NG   ") + name + (detail ? "  " + detail : "")); if (!cond) fail++; };

// 0. the flag
ok("flag: listed store", AP.keepAsking({ KEEP_ASKING_STORES: "a, " + SID + " b" }, SID) === true);
ok("flag: off by default", AP.keepAsking({}, SID) === false && AP.keepAsking({ KEEP_ASKING_STORES: "" }, SID) === false);
ok("flag: no partial match", AP.keepAsking({ KEEP_ASKING_STORES: SID + "x" }, SID) === false);
ok("flag: /health count is a number only", AP.keepAskingCount({ KEEP_ASKING_STORES: "a,b a" }) === 2 && AP.keepAskingCount({}) === 0);
ok("flag: /health mark", AP.ASK_CADENCE_MARK === "keep-asking-20261216");

// 1. not listed: unchanged, three unanswered sends hand the store to a human
{
  const { env, stores } = await setup(undefined);
  const days = await run(env, stores, 20, "2026-12-17T21:17:00Z");
  const sendDays = days.filter((x) => x.sent.length).map((x) => x.day);
  ok("not listed: stops after 3 unanswered sends", sendDays.length === 3, "days " + sendDays.join(","));
  ok("not listed: handed to a human", !!stores[0].autopilot.needs_human);
  const { env: env2, stores: stores2 } = await setup("some-other-store");
  const days2 = await run(env2, stores2, 20, "2026-12-17T21:17:00Z");
  ok("another store listed: same days as not listed", days2.filter((x) => x.sent.length).map((x) => x.day).join(",") === sendDays.join(","));
}

// 2. listed: every second day, no hand-off, lead changes
{
  const { env, stores } = await setup(SID);
  const days = await run(env, stores, 30, "2026-12-17T21:17:00Z");
  const sendDays = days.filter((x) => x.sent.length).map((x) => x.day);
  const gaps = sendDays.slice(1).map((d, i) => d - sendDays[i]);
  ok("listed: sends past the third", sendDays.length >= 12, sendDays.length + " sends on days " + sendDays.join(","));
  ok("listed: never closer than 2 days", gaps.every((g) => g >= 2), "gaps " + gaps.join(","));
  ok("listed: every second day, also over the 28-day cap", gaps.every((g) => g === 2));
  ok("listed: never handed to a human", !stores[0].autopilot.needs_human);
  ok("listed: one send at a time", days.every((x) => x.sent.length <= 1));
  const firstLines = days.filter((x) => x.sent.length).map((x) => {
    const html = x.sent[0].html;
    const lead = AP.REASK_LEADS.find((l) => html.includes(l.trim()));
    return lead ? AP.REASK_LEADS.indexOf(lead) : -1;
  });
  const leads = firstLines.filter((i) => i >= 0);
  const same = leads.slice(1).filter((l, i) => l === leads[i]).length;
  ok("listed: re-asks carry a lead", leads.length > 0, "leads " + firstLines.join(","));
  ok("listed: no two leads in a row the same", same === 0);
}

// 3. listed, tick a few seconds early on the second day: still sends (47 h, not 48 h)
{
  const { env, stores } = await setup(SID);
  FAKE = RealDate.parse("2026-12-17T21:17:30Z");
  const a = await tick(env, stores);
  FAKE = RealDate.parse("2026-12-19T21:17:10Z");
  const b = await tick(env, stores);
  ok("listed: early tick on day 2 still sends", a.sent.length === 1 && b.sent.length === 1);
}

// 4. a hand-off mark from no replies is taken off; other marks stay
{
  const { env, stores } = await setup(SID, { unanswered_sends: 3, last_send_at: "2026-12-10T21:17:00Z",
    needs_human: { since: "2026-12-11T21:17:00Z", why: "3回続けて送って、返事が一度も無い" } });
  const r = await run(env, stores, 1, "2026-12-17T21:17:00Z");
  ok("listed: no-reply hand-off removed and a question goes out", !stores[0].autopilot.needs_human && r[0].sent.length === 1);
  const { env: e2, stores: s2 } = await setup(SID, { last_send_at: "2026-12-10T21:17:00Z",
    needs_human: { since: "2026-12-11T21:17:00Z", why: "見積書が届いた。人が読む番" } });
  const r2 = await run(e2, s2, 1, "2026-12-17T21:17:00Z");
  ok("listed: other hand-off marks stay, nothing sent", !!s2[0].autopilot.needs_human && r2[0].sent.length === 0);
}

// 5. every question cooling down: nothing sent, no stand-in q_trust, logged. The asked ledger keeps 50
//    rows (mergeAsked), so this uses the default question set (15 questions, 45 rows), not nursing (100).
{
  const T = RealDate.parse("2026-12-17T21:17:00Z");
  const PROF = { company: "テスト店" };
  const all = AP.nextQuestions(PROF, {}, 999).map((q) => q.qid);
  const asked = [];
  for (const q of all) for (let k = 0; k < 3; k++) asked.push({ qid: q, at: new RealDate(T - (3 - k) * D).toISOString(), answered: false });
  const { env, stores } = await setup(SID, { asked, last_send_at: new RealDate(T - 3 * D).toISOString(), nudges: 4, penalty: 5 }, PROF);
  const r = await run(env, stores, 1, "2026-12-17T21:17:00Z");
  const skipped = r[0].log.skipped.join(" ");
  ok("listed, all cooling: nothing sent", r[0].sent.length === 0, all.length + " questions, " + stores[0].autopilot.asked.length + " ledger rows");
  ok("listed, all cooling: logged", skipped.includes(SID + ":keep:送れる設問が全部冷却中"), skipped);
  FAKE = T + 15 * D;
  const back = AP.nextQuestions(PROF, stores[0].autopilot, 1, { keep: true });
  const backNo = AP.nextQuestions(PROF, stores[0].autopilot, 99);
  ok("listed: a question past the limit comes back after 14 days, with a lead", back.length === 1 && back[0].lead === true, back[0] && back[0].qid);
  ok("not listed: past the limit stays dropped (never-give-up aside)", backNo.every((q) => AP.NEVER_GIVE_UP.indexOf(q.qid) >= 0), backNo.map((q) => q.qid).join(","));
}

// 6. lead rotation helpers
{
  const ap = {};
  const seen = [];
  for (let i = 0; i < AP.REASK_LEADS.length; i++) { seen.push(AP.reaskLead(ap)); AP.noteLead(ap, [{ lead: true }]); }
  ok("leads: all different over one round", new Set(seen).size === AP.REASK_LEADS.length);
  const before = ap.lead_seq; AP.noteLead(ap, [{ lead: false }]);
  ok("leads: a send without a lead does not move the count", ap.lead_seq === before);
  ok("leads: first is the 12-14 lead", AP.reaskLead({}) === AP.REASK_LEAD);
  ok("leads: no dash characters", AP.REASK_LEADS.every((l) => !/[\u2012-\u2015\u2500]/.test(l)));
}

// 7. listed: a never-give-up question asked with no answer since goes behind fresh questions
{
  FAKE = RealDate.parse("2026-12-17T21:17:00Z");
  const first = AP.nextQuestions({ industry: "nursing" }, {}, 999);
  const ng = first.find((q) => AP.NEVER_GIVE_UP.indexOf(q.qid) >= 0);
  const apA = { asked: [{ qid: ng.qid, at: new RealDate(FAKE - 5 * D).toISOString(), answered: false }] };
  const k = AP.nextQuestions({ industry: "nursing" }, apA, 999, { keep: true });
  const n = AP.nextQuestions({ industry: "nursing" }, apA, 999);
  const ki = k.findIndex((q) => q.qid === ng.qid), ni = n.findIndex((q) => q.qid === ng.qid);
  ok("listed: silent never-give-up re-ask goes behind fresh ones", ki > ni && k[ki].lead === true, ng.qid + " " + ni + " -> " + ki);
  ok("not listed: never-give-up keeps its place", ni === first.findIndex((q) => q.qid === ng.qid));
}

// 8. /health carries the mark and the count, not the store ids
{
  const H = await import(path.join(TMP, "hearing.mjs") + "?v=" + Math.random());
  const env = makeEnv(SID);
  const r = await H.default.fetch(new Request("https://hearing.example.dev/health"), env, { waitUntil() {} });
  const j = await r.json();
  ok("/health: ask_cadence and keep_asking_stores", j.ask_cadence === "keep-asking-20261216" && j.keep_asking_stores === 1, JSON.stringify({ a: j.ask_cadence, k: j.keep_asking_stores }));
  ok("/health: no store id in the body", !JSON.stringify(j).includes(SID));
}

console.log(fail ? "FAIL " + fail : "ALL PASS");
process.exit(fail ? 1 : 0);
