// hs-cron-dispatch core (2026-11-04): which workflow a Cloudflare cron starts, how it is started, and what is written down.
// No Cloudflare import here, so node can test every rule without the network (test/dispatch.test.mjs).
//
// Why: GitHub starts scheduled workflows hours late (2026-10-28 to 11-03: survive-drill 03:17 came at 09:00 to 11:15
// UTC, issuer-keys 03:23 at 09:10 to 11:30, receipt-anchor 01:37 at 06:46 to 09:03, tooshi-daily 04:05 at 11:50,
// seki-heartbeat 21:17 at 00:10 to 02:56 the next day, jidec-stamp hourly came 1 to 6 times a day instead of 24).
// Cloudflare cron triggers fire on time, so this Worker calls GitHub's workflow_dispatch at the times the workflows
// name. The GitHub schedules stay as a late fallback; every workflow here does nothing when its day is already done.
// 0.2.0 (2026-11-04): ots-nightly.yml at 19:10 UTC with mode=nightly (nenrin-verify 0.9.0, v090). Until that workflow is
// on main, GitHub answers its dispatch 404; like any 4xx that is written down as failed and not retried.
// 0.3.0 (2026-11-04): a slot that still has no answer or a 5xx after the 3 s retry is tried again at +5 and +15 minutes
// from the slot time, by the Durable Object alarm (no new cron line; the account's 5 Free Cron Triggers are all used).
// Why: jidec-stamp 11:17 UTC on 11-04 met GitHub answering 500 from 11:16 to 11:18 and was failed after two calls.
// 0.3.1 (2026-11-05): bot-watch.yml at 06:17 UTC on the hourly cron line (no new cron line). bot-watch reads this
// Worker's GET /log and opens an issue for a job whose day has no successful run; a failed dispatch makes no run, so
// GitHub sends no mail for it, and this is how such a day is told.
// 0.3.2 (2026-12-02): yakumo-guardian.yml (the patrol of production, every 6 h) at 00:17, 06:17, 12:17 and 18:17 UTC on
// the hourly cron line (no new cron line), as four jobs of one workflow like tooshi-daily. GitHub ran its "23 */6 * * *"
// schedule one or two times a day instead of four, and not at all from 12-01 02:35 to 12-02 00:38 UTC, when bot-watch
// called it OVERDUE. The patrol is safe to run twice: its runs queue in its concurrency group and it keeps one issue by
// title.
// 0.3.3 (2026-12-03): the hourly cron line becomes "17,53 * * * *" (one line, two minutes; still 5 lines). At :53:
// pending-mirror.yml and status-probe.yml every hour, and peer-head-anchor.yml at 02:53 UTC, the time its own schedule
// names. GitHub ran the two hourly ":23" schedules one to three times a day from 11-23 to 12-02 and not at all on 12-03
// up to 12:30 UTC (bot-watch called both OVERDUE at 12-03 06:17 UTC), and it never started peer-head-anchor's 02:53 run
// of 12-03 nor its 11:29 fallback (that day was dispatched by hand at 08:50 UTC). All three are safe to run twice:
// pending-mirror commits only a new record, status-probe commits at most every 6 h, peer-head-anchor appends nothing
// when no pinned head moved, and each queues in its concurrency group. :53 keeps them off the :17 minute and outside
// the minutes 24 to 50 in which the deploy script may start.
// 0.3.4 (2026-12-05): tsunagi-board.yml at 18:53 UTC on the hourly line (no new cron line; its own schedule names 18:41).
// GitHub ran that schedule at 15:17 UTC on 12-02 and 19:57 UTC on 12-03, and had not started the run of 12-04 four hours
// after its time (that night was dispatched by hand at 22:25 UTC). The board is not safe to run twice in a day (each run
// is a board.json and a step of every streak), so its workflow does nothing on a scheduled run when ops/tsunagi/board.json
// on main was measured less than 20 hours before; a run by workflow_dispatch (this Worker, or a person) always runs.
// 0.3.5 (2026-12-22): tsunagi-board.yml is dispatched in ogasurfproject-jpg/tsunagi, where the board has been made since
// 2026-12-20. 0.3.4 kept starting the copy in horizon-shield at 18:53 UTC, which still made a board there every night,
// while the board of the tsunagi repository waited for GitHub's own schedule (20:41 UTC) and came out at 23:25 to 23:51
// UTC or later on 12-19 to 12-21. A job may now name its repository (repo); the others stay in REPO. Its token is
// GH_DISPATCH_TOKEN_TSUNAGI when that secret is set, else GH_DISPATCH_TOKEN (a fine-grained token that has the tsunagi
// repository added with Actions: read and write). A token that does not reach the repository gets a 404 from GitHub:
// that is a 4xx, written down as failed and not retried, and GitHub's own schedule in the tsunagi repository stays the
// late fallback. /selfcheck also answers, by HTTP code only, whether the token reaches the tsunagi repository's Actions.
// 0.3.6 (2026-12-30): log-witness.yml every hour at :53 on the hourly line (no new cron line). It reads where the log of
// hs-gateway stands while its day is open, and its README says that this closes the gap from thirty-one hours to about
// one. GitHub's own schedule ("37 * * * *", on main since 2026-12-29 11:15 UTC) had not started it once in the first four
// hours. A second run in the same hour writes nothing when no log has a new line, and runs queue in the concurrency group.
//
// Rules this file keeps:
//   - One POST /repos/{repo}/actions/workflows/{file}/dispatches per job and cron slot. A slot is claimed in the log
//     before the call, so a second invocation of the same cron minute (Cloudflare does not promise exactly once) calls
//     nothing and is written down as duplicate_slot.
//   - 204 (or 200) is ok. 4xx is written down and not retried (a wrong token or a missing input does not heal by
//     itself). A network error or 5xx is retried once after RETRY_WAIT_MS; the workflows are idempotent per day, so a
//     dispatch that GitHub took although the answer was lost costs one extra run that does nothing.
//   - If that retry also gets no answer or a 5xx, the slot is queued in the Durable Object and called once more at
//     RETRY_AFTER_MIN[0] and, if still no answer or a 5xx, at RETRY_AFTER_MIN[1] minutes after the slot time (not after
//     the failure). A retry is part of the slot's first claim: it claims nothing, so a cron invocation of the same
//     minute during the wait is still duplicate_slot, and the queued item is taken off the queue before its call, so
//     an alarm that runs twice calls once. The first failed record stays in the log; the retry writes its own record
//     with retry: 1 or 2 and after_failed_slot: true.
//   - The token is never written to the log, never served, and never put in an error text.
//   - Every decision is written to the log, one record per UTC day, served at GET /log?day=YYYY-MM-DD; GET /status
//     says, per job, the last result and whether the last ok dispatch is older than its period plus a grace.
//     failed_in_view counts slots that never got an ok dispatch (a slot ok on a retry is not a failure), and a slot
//     whose retry is still waiting is counted in retrying_in_view instead, until RETRY_STALE_MS after its due time.

export const VERSION = "0.3.6";
export const REPO = "ogasurfproject-jpg/horizon-shield";
export const TSUNAGI_REPO = "ogasurfproject-jpg/tsunagi";
export const REF = "main";
export const USER_AGENT = "hs-cron-dispatch/" + VERSION + " (+https://github.com/" + REPO + "/tree/main/workers/hs-cron-dispatch)";
export const GITHUB_API = "https://api.github.com";
export const API_VERSION = "2022-11-28";
export const RETRY_WAIT_MS = 3000;
export const FETCH_TIMEOUT_MS = 20000;
export const LOG_KEEP_DAYS = 400;
export const SELFCHECK_EVERY_MS = 10 * 60 * 1000;
// Delayed retries, in minutes after the slot time. One call each, no 3 s retry inside.
export const RETRY_AFTER_MIN = [5, 15];
// A queued retry whose record has not come RETRY_STALE_MS after its due time is taken as lost (failed) by /status.
export const RETRY_STALE_MS = 30 * 60 * 1000;

// The cron lines of wrangler.jsonc, UTC. The test checks that wrangler.jsonc says exactly these.
export const CRONS = ["17,53 * * * *", "37 1 * * *", "23 3 * * *", "5,35 4 * * *", "10 19 * * *"];
// 0.3.3: a cron line this version replaced, taken as the line that replaced it. wrangler deploy switches the version
// and the cron triggers in separate steps, so for a few seconds 0.3.3 can be invoked with 0.3.2's "17 * * * *". Jobs
// are chosen by the scheduled time either way, and the slot claim stops a second call. (A version rollback leaves the
// triggers as they are: going back to 0.3.2 means deploying the 0.3.2 tree, which sets its own triggers.)
export const CRON_REPLACED = { "17 * * * *": "17,53 * * * *" };

// hour null: every hour at that minute. inputs(ms): the workflow_dispatch inputs; each workflow declares them.
export const JOBS = [
  { id: "jidec-stamp", file: "jidec-stamp.yml", hour: null, minute: 17, period_h: 1, inputs: () => ({}) },
  { id: "receipt-anchor", file: "receipt-anchor.yml", hour: 1, minute: 37, period_h: 24, inputs: (ms) => ({ date: utcDay(ms - 86400000) }) },
  { id: "survive-drill", file: "survive-drill.yml", hour: 3, minute: 17, period_h: 24, inputs: () => ({ slot: "cron" }) },
  { id: "issuer-keys", file: "issuer-keys.yml", hour: 3, minute: 23, period_h: 24, inputs: () => ({ slot: "cron" }) },
  { id: "tooshi-daily", file: "tooshi-daily.yml", hour: 4, minute: 5, period_h: 24, inputs: () => ({ slot: "schedule" }) },
  { id: "tooshi-daily-second", file: "tooshi-daily.yml", hour: 4, minute: 35, period_h: 24, inputs: () => ({ slot: "second" }) },
  { id: "ots-nightly", file: "ots-nightly.yml", hour: 19, minute: 10, period_h: 24, inputs: () => ({ mode: "nightly" }) },
  { id: "seki-heartbeat", file: "seki-heartbeat.yml", hour: 21, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "bot-watch", file: "bot-watch.yml", hour: 6, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "yakumo-guardian-00", file: "yakumo-guardian.yml", hour: 0, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "yakumo-guardian-06", file: "yakumo-guardian.yml", hour: 6, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "yakumo-guardian-12", file: "yakumo-guardian.yml", hour: 12, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "yakumo-guardian-18", file: "yakumo-guardian.yml", hour: 18, minute: 17, period_h: 24, inputs: () => ({}) },
  { id: "peer-head-anchor", file: "peer-head-anchor.yml", hour: 2, minute: 53, period_h: 24, inputs: () => ({}) },
  { id: "pending-mirror", file: "pending-mirror.yml", hour: null, minute: 53, period_h: 1, inputs: () => ({}) },
  { id: "status-probe", file: "status-probe.yml", hour: null, minute: 53, period_h: 1, inputs: () => ({}) },
  { id: "tsunagi-board", file: "tsunagi-board.yml", repo: TSUNAGI_REPO, hour: 18, minute: 53, period_h: 24, inputs: () => ({}) },
  { id: "log-witness", file: "log-witness.yml", hour: null, minute: 53, period_h: 1, inputs: () => ({}) }
];
// /status calls a job late when its last ok dispatch is older than period_h plus this.
export const GRACE_H = 1;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
export function slotMinute(ms) { return new Date(Math.floor(ms / 60000) * 60000).toISOString().slice(0, 16) + "Z"; }

export function jobsAt(ms) {
  const d = new Date(ms);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return JOBS.filter((j) => j.minute === m && (j.hour === null || j.hour === h));
}

// The minutes of a day a cron line fires (only the forms CRONS uses: numbers, lists, *). For the test.
export function cronMinutes(expr) {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5 || f.slice(2).some((x) => x !== "*")) throw new Error("cron form not used here: " + expr);
  const field = (s, max) => (s === "*" ? [...Array(max).keys()] : s.split(",").map((x) => { if (!/^\d+$/.test(x) || +x >= max) throw new Error("bad cron field " + s); return +x; }));
  const out = [];
  for (const h of field(f[1], 24)) for (const m of field(f[0], 60)) out.push(h * 60 + m);
  return out.sort((a, b) => a - b);
}

// ---- the log -------------------------------------------------------------------------------------------------------
// store: { getDay(day) -> {day, slots:[...], entries:[...]} | null, claim(day, slot, entry) -> bool, append(day, entry),
//          getMeta(key) -> any, putMeta(key, value),
//          queueRetry(item) (one item per job@slot; the alarm is set to the earliest due),
//          takeDueRetries(now) -> [item] (removed from the queue before they are returned; the alarm moves on) }.
// A retry item: { key: job@slot, job, slot, day, ms (the slot's scheduledTime), step (1 or 2), due (ms) }. No token.
// Production: the Durable Object in worker.js. Tests: memoryStore().

export function memoryStore() {
  const days = new Map(), meta = new Map(), retries = new Map();
  const day0 = (d) => { if (!days.has(d)) days.set(d, { day: d, slots: [], entries: [] }); return days.get(d); };
  const cp = (v) => JSON.parse(JSON.stringify(v));
  const s = {
    _days: days, _meta: meta, _retries: retries, _alarm: null,
    async getDay(d) { return days.has(d) ? cp(days.get(d)) : null; },
    async claim(d, slot, entry) { const x = day0(d); if (x.slots.includes(slot)) return false; x.slots.push(slot); x.entries.push(entry); return true; },
    async append(d, entry) { day0(d).entries.push(entry); },
    async getMeta(k) { return meta.has(k) ? cp(meta.get(k)) : null; },
    async putMeta(k, v) { meta.set(k, cp(v)); },
    async queueRetry(item) { retries.set(item.key, cp(item)); s._alarm = earliestDue([...retries.values()]); },
    async takeDueRetries(now) {
      const due = [...retries.values()].filter((x) => x.due <= now).sort((a, b) => a.due - b.due);
      for (const x of due) retries.delete(x.key);
      s._alarm = earliestDue([...retries.values()]);
      return cp(due);
    }
  };
  return s;
}

export function earliestDue(items) { return items.length ? Math.min(...items.map((x) => x.due)) : null; }

function clip(s, n) { return String(s == null ? "" : s).replace(/[\r\n\t]+/g, " ").slice(0, n); }
function scrub(s, token) { let t = String(s == null ? "" : s); if (token) t = t.split(token).join("[token]"); return t; }

// ---- one dispatch --------------------------------------------------------------------------------------------------

// The repository a job's workflow is in (0.3.5), and the token for it: tokens[repo] when given and not empty, else token.
export function repoOf(job) { return job.repo || REPO; }
export function tokenFor(job, token, tokens) { return (tokens && job.repo && tokens[job.repo]) || token; }

export function dispatchRequest(job, ms, token) {
  return {
    url: GITHUB_API + "/repos/" + repoOf(job) + "/actions/workflows/" + job.file + "/dispatches",
    init: {
      method: "POST",
      headers: { authorization: "Bearer " + token, accept: "application/vnd.github+json", "x-github-api-version": API_VERSION, "user-agent": USER_AGENT, "content-type": "application/json" },
      body: JSON.stringify({ ref: REF, inputs: job.inputs(ms) })
    }
  };
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

async function callOnce(doFetch, req, token) {
  try {
    const res = await doFetch(req.url, { ...req.init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    let body = "";
    if (res.status !== 204) { try { body = await res.text(); } catch (_e) { body = ""; } }
    return { http: res.status, body: clip(scrub(body, token), 200) };
  } catch (e) {
    return { http: 0, body: clip(scrub("fetch_failed: " + ((e && e.message) || e), token), 200) };
  }
}

export function retryable(http) { return http === 0 || http >= 500; }

// once: a delayed retry calls one time only (no 3 s retry inside).
export async function dispatchJob({ job, ms, token, doFetch, sleep, once = false }) {
  const req = dispatchRequest(job, ms, token);
  const tries = [];
  let r = await callOnce(doFetch, req, token);
  tries.push(r);
  if (!once && retryable(r.http)) {
    await (sleep || sleepReal)(RETRY_WAIT_MS);
    r = await callOnce(doFetch, req, token);
    tries.push(r);
  }
  const ok = r.http === 204 || r.http === 200;
  return { ok, http: r.http, tries: tries.map((t) => ({ http: t.http, body: t.body })), inputs: job.inputs(ms) };
}

// ---- one cron invocation -------------------------------------------------------------------------------------------

export async function runCron({ store, token: token0, tokens, cron, scheduledTime, now, doFetch, sleep }) {
  const ms = Number.isFinite(scheduledTime) ? scheduledTime : now;
  const day = utcDay(ms), slot = slotMinute(ms), at = new Date(now).toISOString();
  const jobs = jobsAt(ms);
  const out = [];
  if (!CRONS.includes(cron) && !Object.prototype.hasOwnProperty.call(CRON_REPLACED, cron)) {
    await store.append(day, { at, slot, cron: clip(cron, 40), job: null, result: "unknown_cron", why: "this cron line is not in CRONS; nothing dispatched" });
    return [{ result: "unknown_cron" }];
  }
  if (!jobs.length) {
    await store.append(day, { at, slot, cron, job: null, result: "no_job", why: "no job is due at " + slot.slice(11, 16) + " UTC" });
    return [{ result: "no_job" }];
  }
  for (const job of jobs) {
    const key = job.id + "@" + slot;
    const token = tokenFor(job, token0, tokens);
    const base = { at, slot, cron, job: job.id, file: job.file, ...(job.repo ? { repo: job.repo } : {}) };
    const first = await store.claim(day, key, { ...base, result: "claimed" });
    if (!first) {
      await store.append(day, { ...base, result: "duplicate_slot", why: "this job was already claimed for " + slot + "; nothing dispatched" });
      out.push({ job: job.id, result: "duplicate_slot" });
      continue;
    }
    if (!token) {
      await store.append(day, { ...base, result: "token_not_configured", why: "GH_DISPATCH_TOKEN is not set on this Worker; the GitHub schedule is the only start today" });
      out.push({ job: job.id, result: "token_not_configured" });
      continue;
    }
    const d = await dispatchJob({ job, ms, token, doFetch, sleep });
    const e = { ...base, result: d.ok ? "dispatched" : "failed", http: d.http, tries: d.tries, inputs: d.inputs };
    if (!d.ok && !retryable(d.http)) e.why = "GitHub refused the dispatch (not retried)";
    if (!d.ok && retryable(d.http)) {
      const due = retryDue(ms, 1);
      e.why = "no answer or a server error twice; called again at +" + RETRY_AFTER_MIN[0] + " min from the slot";
      e.retry_next = new Date(due).toISOString();
      await store.queueRetry({ key, job: job.id, slot, day, ms, step: 1, due });
    }
    await store.append(day, e);
    if (!d.ok) console.error("hs-cron-dispatch: " + job.id + " " + slot + " failed http " + d.http + " " + (d.tries[d.tries.length - 1] || {}).body);
    out.push({ job: job.id, result: e.result, http: d.http, ...(e.retry_next ? { retry_next: e.retry_next } : {}) });
  }
  return out;
}

// ---- the delayed retries (the Durable Object alarm) ----------------------------------------------------------------

// The due time of retry step 1 or 2: the slot's scheduled time plus RETRY_AFTER_MIN, never the time of the failure.
export function retryDue(slotMs, step) { return slotMs + RETRY_AFTER_MIN[step - 1] * 60000; }

export async function runRetries({ store, token: token0, tokens, now, doFetch }) {
  const items = await store.takeDueRetries(now);
  const out = [];
  const at = new Date(now).toISOString();
  for (const it of items) {
    const job = JOBS.find((j) => j.id === it.job);
    const token = job ? tokenFor(job, token0, tokens) : token0;
    const base = { at, slot: it.slot, cron: null, via: "alarm", job: it.job, file: job ? job.file : null, ...(job && job.repo ? { repo: job.repo } : {}), retry: it.step, after_failed_slot: true };
    if (!job) {
      await store.append(it.day, { ...base, result: "failed", http: null, why: "this job is no longer in JOBS; retry dropped" });
      out.push({ job: it.job, slot: it.slot, retry: it.step, result: "failed" });
      continue;
    }
    if (!token) {
      await store.append(it.day, { ...base, result: "failed", http: null, why: "GH_DISPATCH_TOKEN is not set on this Worker any more; retry dropped" });
      out.push({ job: it.job, slot: it.slot, retry: it.step, result: "failed" });
      continue;
    }
    const d = await dispatchJob({ job, ms: it.ms, token, doFetch, once: true });
    const e = { ...base, result: d.ok ? "dispatched" : "failed", http: d.http, tries: d.tries, inputs: d.inputs };
    if (!d.ok && !retryable(d.http)) e.why = "GitHub refused the dispatch on retry " + it.step + " (not retried)";
    else if (!d.ok && it.step < RETRY_AFTER_MIN.length) {
      const due = retryDue(it.ms, it.step + 1);
      e.why = "no answer or a server error on retry " + it.step + "; called again at +" + RETRY_AFTER_MIN[it.step] + " min from the slot";
      e.retry_next = new Date(due).toISOString();
      await store.queueRetry({ ...it, step: it.step + 1, due });
    } else if (!d.ok) e.why = "no answer or a server error at the slot and at +" + RETRY_AFTER_MIN.join(" and +") + " min; final";
    await store.append(it.day, e);
    if (!d.ok) console.error("hs-cron-dispatch: " + it.job + " " + it.slot + " retry " + it.step + " failed http " + d.http + " " + (d.tries[d.tries.length - 1] || {}).body);
    out.push({ job: it.job, slot: it.slot, retry: it.step, result: e.result, http: d.http, ...(e.retry_next ? { retry_next: e.retry_next } : {}) });
  }
  return out;
}

// ---- what is served ------------------------------------------------------------------------------------------------

export async function statusView({ store, now, tokenConfigured, lookbackDays = 3 }) {
  const days = [];
  for (let i = lookbackDays - 1; i >= 0; i--) days.push(utcDay(now - i * 86400000));
  const entries = [];
  for (const d of days) { const x = await store.getDay(d); if (x) entries.push(...x.entries); }
  const jobs = JOBS.map((j) => {
    const mine = entries.filter((e) => e.job === j.id && e.result !== "claimed");
    const last = mine[mine.length - 1] || null;
    // The last ok dispatch by the time it was made (a retry is made minutes after its slot).
    const oks = mine.filter((e) => e.result === "dispatched");
    const lastOk = oks.reduce((a, e) => (!a || Date.parse(e.at) >= Date.parse(a.at) ? e : a), null);
    // Per slot: ok if any dispatch of it was ok; else the last failed record decides between waiting and failed.
    const bySlot = new Map();
    for (const e of mine) if (e.result === "dispatched" || e.result === "failed") { const x = bySlot.get(e.slot) || { ok: false, lastFail: null }; if (e.result === "dispatched") x.ok = true; else x.lastFail = e; bySlot.set(e.slot, x); }
    let failures = 0, retrying = 0;
    for (const x of bySlot.values()) {
      if (x.ok || !x.lastFail) continue;
      const waiting = x.lastFail.retry_next && now <= Date.parse(x.lastFail.retry_next) + RETRY_STALE_MS;
      if (waiting) retrying++; else failures++;
    }
    const late = !lastOk || now - Date.parse(lastOk.at) > (j.period_h + GRACE_H) * 3600000;
    return { job: j.id, workflow: j.file, repo: repoOf(j), at_utc: (j.hour === null ? "every hour" : String(j.hour).padStart(2, "0")) + ":" + String(j.minute).padStart(2, "0"),
      last: last ? { slot: last.slot, result: last.result, http: last.http ?? null, ...(last.retry ? { retry: last.retry } : {}) } : null,
      last_ok_slot: lastOk ? lastOk.slot : null, last_ok_at: lastOk ? lastOk.at : null,
      failures_in_view: failures, retrying_in_view: retrying, late };
  });
  return { worker: "hs-cron-dispatch", version: VERSION, repo: REPO, now: new Date(now).toISOString(), crons_utc: CRONS,
    token_configured: !!tokenConfigured, days_in_view: days, late_jobs: jobs.filter((j) => j.late).map((j) => j.job),
    failed_in_view: jobs.reduce((a, j) => a + j.failures_in_view, 0), retrying_in_view: jobs.reduce((a, j) => a + j.retrying_in_view, 0),
    retry_after_min: RETRY_AFTER_MIN, jobs,
    note: "late: no ok dispatch made within the job's period plus " + GRACE_H + " h (in the days in view). failed_in_view: slots with no ok dispatch at the slot or on a retry (+" + RETRY_AFTER_MIN.join(" and +") + " min); the failed record of a slot ok on a retry stays in the log and is not counted. retrying_in_view: slots whose retry is still due. The GitHub schedules stay as a late fallback; a job here that is late or failed still runs from GitHub's own cron, hours late." };
}

export function validDay(s) { return typeof s === "string" && DAY_RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")); }

// A read only call with the token (the workflow file's metadata), at most once per SELFCHECK_EVERY_MS; the answer is
// the HTTP code only. 200 means the token reaches the repository's Actions. A cached answer is used only while the token
// is still there or still missing as it was, so the first look after a secret put calls GitHub.
// 0.3.5: the same for the tsunagi repository's tsunagi-board.yml, with the token tsunagi-board is dispatched with
// (tsunagi_http, and tsunagi_token: "own" for GH_DISPATCH_TOKEN_TSUNAGI, "shared" for GH_DISPATCH_TOKEN).
export async function selfcheck({ store, token, tokens, now, doFetch }) {
  const job = JOBS.find((j) => j.id === "tsunagi-board");
  const tt = tokenFor(job, token, tokens);
  const which = tt ? (tt === token ? "shared" : "own") : null;
  const prev = await store.getMeta("selfcheck");
  if (prev && prev.token_configured === !!token && (prev.tsunagi_token ?? null) === which && now - Date.parse(prev.at) < SELFCHECK_EVERY_MS) return { ...prev, cached: true };
  const look = async (repo, file, tok) => {
    try {
      const res = await doFetch(GITHUB_API + "/repos/" + repo + "/actions/workflows/" + file, { method: "GET", headers: { authorization: "Bearer " + tok, accept: "application/vnd.github+json", "x-github-api-version": API_VERSION, "user-agent": USER_AGENT }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      return res.status;
    } catch (_e) { return 0; }
  };
  const r = { at: new Date(now).toISOString(), token_configured: !!token, github_http: token ? await look(REPO, "jidec-stamp.yml", token) : null,
    tsunagi_token: which, tsunagi_http: tt ? await look(TSUNAGI_REPO, job.file, tt) : null };
  await store.putMeta("selfcheck", r);
  return { ...r, cached: false };
}

function json(o, status = 200) {
  return new Response(JSON.stringify(o, null, 1) + "\n", { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" } });
}

export async function handleFetch({ request, store, token, tokens, now, doFetch }) {
  const u = new URL(request.url);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  if (u.pathname === "/" || u.pathname === "/status") return json(await statusView({ store, now, tokenConfigured: !!token }));
  if (u.pathname === "/log") {
    const d = u.searchParams.get("day") || utcDay(now);
    if (!validDay(d)) return json({ error: "bad_day", want: "YYYY-MM-DD" }, 400);
    const x = await store.getDay(d);
    return json(x ? { day: d, entries: x.entries } : { day: d, entries: [] });
  }
  if (u.pathname === "/selfcheck") return json(await selfcheck({ store, token, tokens, now, doFetch }));
  return json({ error: "not_found", paths: ["/status", "/log?day=YYYY-MM-DD", "/selfcheck"] }, 404);
}
