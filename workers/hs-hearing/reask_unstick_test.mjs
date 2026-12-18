/* 2026-12-14 Two fixes, checked offline (KV and clock are not used).
   1. After /admin/unstick the nudge schedule counts from the unstick time, not from the
      oldest wave that was dropped, so the first tick after an unstick does not take the cap branch.
   2. A question asked before with no answer since then goes behind questions not yet asked,
      and is sent with REASK_LEAD in front. Never-give-up questions keep their own rules. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRCDIR = path.join(HERE, "src");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "hsreask-"));
for (const f of fs.readdirSync(SRCDIR)) {
  if (!f.endsWith(".js")) continue;
  let body = fs.readFileSync(path.join(SRCDIR, f), "utf8");
  body = body.replace(/from "\.\/([a-z0-9_]+)\.js"/g, 'from "./$1.mjs"');
  fs.writeFileSync(path.join(TMP, f.replace(/\.js$/, ".mjs")), body);
}
const AP = await import(path.join(TMP, "autopilot.mjs") + "?v=" + Math.random());

let fail = 0;
const ok = (name, cond, detail) => { console.log((cond ? "  ok   " : "  NG   ") + name + (detail ? "  " + detail : "")); if (!cond) fail++; };
const D = 86400000;
const T0 = Date.parse("2026-12-13T12:55:00Z");

// 1. penalty clock
const ap1 = { pending: { qids: ["q_x"], sent_at: new Date(T0 - 43 * D).toISOString() },
              nudges: 0, penalty: 0, unstuck_at: new Date(T0).toISOString() };
ok("first tick after unstick: no cap", AP.applyPenaltyPolicy(ap1, T0 + 9 * 3600000).action === null,
   JSON.stringify(AP.applyPenaltyPolicy(ap1, T0 + 9 * 3600000)));
ok("3 days after unstick: first nudge", AP.applyPenaltyPolicy(ap1, T0 + 3 * D + 3600000).action === "nudge1");
const ap1b = { ...ap1 }; delete ap1b.unstuck_at;
ok("without unstuck_at: unchanged (cap)", AP.applyPenaltyPolicy(ap1b, T0 + 9 * 3600000).action === "cap");

// 2. re-ask order and wording
const first = AP.nextQuestions({}, {}, 50);
const x = first.find((q) => AP.NEVER_GIVE_UP.indexOf(q.qid) < 0 && q.qid !== "q_focus");  // q_focus always goes first by design
ok("there is a question that may stop after 3 asks", !!x, x && x.qid);
const RealNow = Date.now;
Date.now = () => T0;
const apAsked = { asked: [{ qid: x.qid, at: new Date(T0 - 10 * D).toISOString(), answered: false }],
                  last_answer_at: new Date(T0 - 20 * D).toISOString() };
const again = AP.nextQuestions({}, apAsked, 50);
const xi = again.findIndex((q) => q.qid === x.qid);
const lastFresh = again.reduce((m, q, i) => (q.qid !== x.qid && !String(q.text).startsWith(AP.REASK_LEAD) ? i : m), -1);
ok("asked, no answer since: placed after the questions not yet asked", xi > lastFresh, "index " + xi + " last fresh " + lastFresh);
ok("asked, no answer since: sent with the re-ask lead", xi >= 0 && again[xi].text.startsWith(AP.REASK_LEAD));
const apAnswered = { ...apAsked, last_answer_at: new Date(T0 - 1 * D).toISOString() };
const ans = AP.nextQuestions({}, apAnswered, 50);
const ai = ans.findIndex((q) => q.qid === x.qid);
ok("answered something since: keeps its place by weight", ai === first.findIndex((q) => q.qid === x.qid), "index " + ai);
const ng = first.find((q) => AP.NEVER_GIVE_UP.indexOf(q.qid) >= 0);
if (ng) {
  const apNg = { asked: [{ qid: ng.qid, at: new Date(T0 - 10 * D).toISOString(), answered: false }] };
  const r = AP.nextQuestions({}, apNg, 50).find((q) => q.qid === ng.qid);
  ok("never-give-up question: no lead added", !r || !r.text.startsWith(AP.REASK_LEAD));
}
Date.now = RealNow;

console.log(fail ? "FAIL " + fail : "ALL PASS");
process.exit(fail ? 1 : 0);
