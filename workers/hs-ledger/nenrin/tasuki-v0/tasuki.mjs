// tasuki.mjs: the walk of one paid call, link by link (tasuki-walk v0), a second implementation written from TASUKI.md
// and vectors/tasuki-walk-v1.json, not from nenrin_verify/tasuki.py. It reads what the text says, in the text's order.
// What it does not do: settle->recompute by recomputation (settle v1.x exists only in the Python package); a walk that
// reaches that step ends with OutOfScope, which the vectors runner reports as not compared.
//   node tasuki.mjs <record_sha256> [--now YYYY-MM-DDTHH:MM:SSZ]     (network: GET to the hosts of TASUKI.md section 3)
//   node tasuki.mjs --vectors <vectors.json>
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseJson, canonical as mcanon, sha, envelopeProblem, otsParse, furuiDay, worldGet, ed25519Verify, NetError } from "../sdk/furui_day.mjs";
import { verifyAdmission, admissionSha256 } from "../musubi-v0/admission_verify_v0.mjs";
import { contractSha256 } from "../musubi-v0/clause_eval_v0.mjs";
import { canonical as ccanon } from "../musubi-v0/canonical_v0.mjs";
import { parseStrict } from "../agreement-v0/agreement_canonical.mjs";

export const SCHEMA = "nenrin-tasuki-walk-v0";
export const LINKS = ["adm->check", "check->day", "day->entry", "adm->entry", "adm->exec", "exec->result", "exec->entry",
  "exec->settle", "settle->recompute", "entry->ots", "day->witness"];
export const EXIT = { holds: 0, missing: 1, not_yet: 3 };
export const LEDGER = "https://ledger.horizonshield.dev";
export const FURUI = "https://furui.horizonshield.dev";
export const AGREEMENT = "https://agreement.horizonshield.dev";
export const RAW = "https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/";
const RUNS = RAW + "workers/hs-ledger/nenrin/seki-heartbeat/runs/";
const CHUNKS = RAW + "workers/hs-ledger/nenrin/seki-heartbeat/view-chunks/";
const HOSTS = ["ledger.horizonshield.dev", "furui.horizonshield.dev", "agreement.horizonshield.dev"];
const MIN = 60000, HOUR = 60 * MIN, DAYMS = 24 * HOUR;
const DAY_CLOSE = 47 * MIN, BATCH_DONE = HOUR + 5 * MIN, CHUNK = 1000, LEAF_SCAN = 256, ENTRY_SCAN = 200, DAY_SHIFT = 6 * HOUR;
const RUNNER_PATHS = { 1: "/furui/day/", 2: "/furui2/day/" };
const CONTRACTS = { "hs-seki-demo": {
  "d9599ee00f4aacbd7a8325c91a9123d3ac7d72ba0e9d9961082cfeee2569af44": RAW + "workers/hs-ledger/nenrin/musubi-v0/seki_demo_v2/contract.json",
  "e1fa47a049a94fd725efafa0a1d603e51a16158c58d2638d4c9052c1329109c8": RAW + "workers/hs-ledger/nenrin/musubi-v0/run0003/contract.json" } };
const H64 = /^[0-9a-f]{64}$/;
const ISO = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(\.[0-9]{1,6})?Z$/;
const KU_HOST = /^https:\/\/([A-Za-z0-9.-]+)(?::[0-9]+)?\//;
export const DOES_NOT_ESTABLISH = [
  "A chain that holds shows that each handoff left a record that names the one before it; it does not show that any judgment in it was right.",
  "The admission names a salted commitment to the content, not the content: the walk does not show which content the check read.",
  "The report's bytes are named by their sha256 and are not read: the walk does not show what the report says.",
  "not_yet is a wait for a time or a later record, not a finding either way.",
  "The relying party's key is the one its key_url serves at the time of the walk."];

export class OutOfScope extends Error {}
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isStr = (x) => typeof x === "string";
const num = (x) => (typeof x === "bigint" ? Number(x) : x);
const isInt = (x, lo) => { const v = num(x); return typeof v === "number" && Number.isSafeInteger(v) && v >= lo; };
const own = (o, k) => (isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const truthy = (v) => !(v === undefined || v === null || v === false || v === 0 || v === "" || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length));
const RANK = { holds: 0, not_yet: 1, missing: 2 };
const worst = (ss) => ss.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "holds");
const iso = (s) => { const m = isStr(s) ? ISO.exec(s) : null; if (!m) return null; const t = Date.parse(m[1] + "Z"); return Number.isNaN(t) ? null : t; };
const isoMs = iso;          // read to the second (TASUKI.md section 3)
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (d) => Date.parse(d + "T00:00:00Z");
const fmt = (ms) => new Date(ms).toISOString().slice(0, 19) + "Z";
const daysOf = (...ms) => [...new Set(ms.map(utcDay))].sort();

class Reader {
  constructor(get) { this.get = get; this.memo = new Map(); this.extra = new Set(); }
  allow(host) { this.extra.add(host); }
  async raw(url) {
    if (!this.memo.has(url)) {
      let u;
      try { u = new URL(url); } catch (e) { throw new NetError("not a URL: " + url); }
      const ok = u.protocol === "https:" && (u.port === "" || u.port === "443")
        && (HOSTS.includes(u.hostname) || url.startsWith(RAW) || this.extra.has(u.hostname));
      if (!ok) throw new NetError("not an allowed URL: " + url);
      this.memo.set(url, this.get(url));
    }
    return this.memo.get(url);
  }
  // a field is read only from a 200 answer (TASUKI.md section 3), except where anyStatus is given
  async json(url, anyStatus = false) {
    const [s, b] = await this.raw(url);
    let v = null;
    if (s === 200 || anyStatus) { try { v = parseJson(b); } catch (e) { v = null; } }
    return [s, v, b];
  }
}

// the ledger's entries, read from the head downward and kept (TASUKI.md section 3)
class Entries {
  constructor(rd) { this.rd = rd; this.list = []; this.next = null; }
  async since(t) {
    if (this.next === null) {
      const [s, h] = await this.rd.json(LEDGER + "/ledger/head");
      if (s !== 200 || !isInt(own(h, "n"), 1)) throw new NetError("ledger head without n");
      this.next = num(h.n);
    }
    while (this.next >= 1 && this.list.length < ENTRY_SCAN && (!this.list.length || this.list[this.list.length - 1].created >= t)) {
      const i = this.next;
      const [s, e] = await this.rd.json(LEDGER + "/ledger/" + i + "?format=json");
      const created = isObj(e) ? isoMs(e.created_at) : null;
      if (s !== 200 || created === null) throw new NetError("ledger entry " + i + " without created_at");
      let batch = null;
      if (isStr(e.record_canonical)) { try { const b = parseJson(e.record_canonical); batch = isObj(b) ? b : null; } catch (x) { batch = null; } }
      this.list.push({ n: i, entry: e, created, batch });
      this.next = i - 1;
    }
    const complete = this.next < 1 || (this.list.length > 0 && this.list[this.list.length - 1].created < t);
    return { rows: this.list.filter((x) => x.created >= t), complete };
  }
}

async function otsState(rd, e, n, needBlockTime) {
  if (own(e, "ots_status") !== "confirmed" || !isInt(own(e, "bitcoin_block"), 1) || (needBlockTime && !truthy(own(e, "block_time")))) return ["not_yet", "entry " + n + " is not confirmed in Bitcoin yet"];
  const [s, b] = await rd.raw(LEDGER + "/ledger/" + n + "/ots");
  if (s !== 200) return ["missing", "the proof of entry " + n + " answered http " + s];
  let p;
  try { p = otsParse(b); } catch (x) { return ["missing", "the proof of entry " + n + " does not parse"]; }
  if (p.digest !== e.claim_sha256) return ["missing", "the proof of entry " + n + " commits other bytes"];
  if (!p.bitcoin.some(([h]) => h === num(e.bitcoin_block))) return ["missing", "the proof of entry " + n + " has no Bitcoin attestation at its block"];
  return ["holds", "entry " + n + " is in Bitcoin block " + num(e.bitcoin_block)];
}

export async function walk(R, get, nowMs) {
  const rd = new Reader(get), ents = new Entries(rd);
  const L = {};
  const set = (k, state, why, digests = {}, follows = null) => { L[k] = { link: k, state, why, digests, follows }; };
  const follow = (k, f) => set(k, L[f].state, "follows " + f, {}, f);
  const facts = { record_sha256: R, admission_sha256: null, submitted_at: null, decision: null, rules_version: null, ledger_admission_sha256: null, admission: null };
  const out = () => {
    const links = LINKS.map((k) => L[k]);
    const st = links.map((x) => x.state);
    const verdict = st.includes("missing") ? "missing" : st.includes("not_yet") ? "not_yet" : "holds";
    return { schema: SCHEMA, record_sha256: R, walked_at: fmt(nowMs), links, verdict,
      causes: links.filter((x) => x.state !== "holds" && x.follows === null).map((x) => x.link), facts, does_not_establish: DOES_NOT_ESTABLISH };
  };
  const endAdmission = (why) => {
    for (const k of ["adm->check", "adm->entry", "adm->exec"]) set(k, "missing", why);
    for (const k of ["check->day", "day->entry", "day->witness"]) follow(k, "adm->check");
    for (const k of ["exec->result", "exec->entry", "exec->settle", "settle->recompute"]) follow(k, "adm->exec");
    follow("entry->ots", "adm->entry");
    return out();
  };

  // 4. the admission
  const [, la] = await rd.json(LEDGER + "/admission/" + R, true);
  const rc = own(la, "record_canonical");
  if (!isStr(rc) || sha(rc) !== R) return endAdmission("the ledger does not serve the admission as bytes that hash to it");
  let rec;
  try { rec = parseStrict(rc); } catch (e) { rec = null; }
  if (!isObj(rec)) return endAdmission("the admission record is not a JSON object");
  const t = iso(own(la, "submitted_at"));
  if (t === null) return endAdmission("the ledger's answer has no submitted_at");
  let A = null;
  try { A = admissionSha256(rec); } catch (e) { A = null; }
  const rules = isObj(own(rec, "rules")) ? rec.rules : {};
  Object.assign(facts, { admission_sha256: A, submitted_at: fmt(t), decision: own(rec, "decision") ?? null, rules_version: own(rules, "version") ?? null,
    ledger_admission_sha256: own(own(la, "report"), "admission_sha256") ?? null });
  const rp = isObj(own(rec, "relying_party")) ? rec.relying_party : {};
  const dom = own(rp, "domain"), ku = own(rp, "key_url");
  const hm = isStr(ku) ? KU_HOST.exec(ku) : null;
  const host = hm ? hm[1].toLowerCase() : null;
  let refused = null, rkey = null;
  if (!isStr(dom) || host === null || host !== dom.toLowerCase()) refused = "admission_refused: signer_not_on_own_domain";
  else {
    rd.allow(host);
    const [ks, kd] = await rd.json(ku);
    const pk = own(kd, "public_key_ed25519_b64");
    if (!isStr(pk)) refused = "admission_refused: the key_url answered http " + ks + " without public_key_ed25519_b64";
    else {
      rkey = pk;
      const v = verifyAdmission(rec, pk);
      facts.admission = { verdict: v.verdict, refusals: v.refusals, key_url: ku };
      if (v.verdict !== "accepted") refused = "admission_refused: " + (v.refusals || []).join(",");
    }
  }
  const found = [];        // entries for entry->ots: [link, n, state]
  const daysFound = [];

  // 5. the FURUI links
  if (refused) { set("adm->check", "missing", refused); follow("check->day", "adm->check"); follow("day->entry", "adm->check"); }
  else {
    const content = own(rec, "content"), ver = own(rules, "version");
    let checks = null, bad = null;
    if (!isObj(content)) bad = "no_content_block (rules.version " + ver + ")";
    else if (ver === "0.5" && Array.isArray(own(content, "checks"))) {
      checks = [];
      for (const c of content.checks) {
        if (!isObj(c) || c.why !== "ok") continue;
        const m = isStr(c.key_id) ? /^runner-([0-9])$/.exec(c.key_id) : null;
        const r = m ? Number(m[1]) : null;
        if (!m || !RUNNER_PATHS[r] || !isStr(c.check_sha256) || !H64.test(c.check_sha256)) { bad = "a check of " + c.key_id + " that no runner day can hold"; break; }
        checks.push({ runner: r, sha: c.check_sha256 });
      }
      if (!bad && !checks.length) bad = "no check of checks[] read as an answer";
    } else if (isStr(own(content, "check_sha256")) && H64.test(content.check_sha256)) checks = [{ runner: 1, sha: content.check_sha256 }];
    else bad = "no content.check_sha256";
    if (bad) { set("adm->check", "missing", bad); follow("check->day", "adm->check"); follow("day->entry", "adm->check"); }
    else {
      const days = daysOf(t - 10 * MIN, t);
      const per = [];
      for (const ck of checks) {
        const base = FURUI + RUNNER_PATHS[ck.runner], rid = "runner-" + ck.runner;
        const hits = []; let waited = false;
        for (const d of days) {
          if (nowMs < dayStart(d) + DAYMS + DAY_CLOSE) { waited = true; continue; }
          const [s, a] = await rd.json(base + d + "/leaf/0", true);
          let n = 0;
          if (s === 404 && own(a, "error") === "day_open") {
            const [, st] = await rd.json(base + d + "/status");
            if (own(st, "day") === d && own(own(st, "status"), "state") === "empty") n = 0; else { waited = true; continue; }
          } else if (s !== 200 || !isInt(own(a, "n"), 1)) continue;
          else n = Math.min(num(a.n), LEAF_SCAN);
          for (let i = 0; i < n; i++) {
            const [ls, la2] = i === 0 ? [s, a] : await rd.json(base + d + "/leaf/" + i);
            const env = own(la2, "envelope");
            if (ls !== 200 || !isObj(env) || envelopeProblem(env, rid)) continue;
            let cs = null;
            try { cs = sha(mcanon(env.check)); } catch (x) { cs = null; }
            if (cs === ck.sha) hits.push([d, i]);
          }
        }
        if (hits.length > 1) { per.push({ ac: ["missing", hits.length + " leaves hold the check"] }); continue; }
        if (!hits.length) { per.push({ ac: waited ? ["not_yet", "the day is not closed or not read yet"] : ["missing", "no leaf of " + days.join(", ") + " holds the check"] }); continue; }
        const [d, i] = hits[0];
        const fr = await furuiDay(d, i, (u) => rd.raw(u), { runner: ck.runner });
        const S = Object.fromEntries(fr.steps.map((x) => [x.name, x.state]));
        const p = { leaf: [d, i] };
        p.ac = S.envelope_shape !== "ok" || S.leaf_sha256 !== "ok" ? ["missing", "the leaf does not hold the check"] : ["holds", "leaf " + i + " of " + d];
        const cd = ["audit_path", "signature", "runner_key"].map((k) => S[k]);
        p.cd = cd.includes("fail") ? ["missing", "the day does not hold the leaf"] : cd.includes("not_yet") ? ["not_yet", "the day record is not accepted yet"] : ["holds", "day " + d];
        if (p.cd[0] === "holds") daysFound.push({ day: d, sha: fr.facts.record_sha256, root: fr.facts.root, n: fr.facts.n });
        if (fr.facts.ledger_entry === null) p.de = S.bitcoin_anchor === "not_yet" ? ["not_yet", "the day is not in an anchored batch yet"] : ["missing", "the day is not in a ledger entry"];
        else {
          p.de = ["holds", "entry " + fr.facts.ledger_entry];
          found.push(["day->entry", fr.facts.ledger_entry, S.bitcoin_anchor === "ok" ? "holds" : S.bitcoin_anchor === "not_yet" ? "not_yet" : "missing"]);
        }
        per.push(p);
      }
      const ac = worst(per.map((p) => p.ac[0]));
      set("adm->check", ac, per.map((p) => p.ac[1]).join("; "));
      if (ac !== "holds") { follow("check->day", "adm->check"); follow("day->entry", "adm->check"); }
      else {
        const cd = worst(per.map((p) => p.cd[0]));
        set("check->day", cd, per.map((p) => p.cd[1]).join("; "));
        if (cd !== "holds") follow("day->entry", "check->day");
        else set("day->entry", worst(per.map((p) => p.de[0])), per.map((p) => p.de[1]).join("; "));
      }
    }
  }

  // 6. adm->entry
  if (refused) set("adm->entry", "missing", refused);
  else if (own(la, "status") !== "anchored" || !isInt(own(la, "ledger_entry"), 1)) set("adm->entry", "not_yet", "the ledger says " + own(la, "status"));
  else {
    const n = num(la.ledger_entry);
    const [s, e] = await rd.json(LEDGER + "/ledger/" + n + "?format=json");
    let why = null;
    if (s !== 200 || !isObj(e)) why = "entry " + n + " answered http " + s;
    else if (!isStr(e.record_canonical) || own(e, "claim_sha256") !== sha(e.record_canonical)) why = "entry " + n + " bytes do not hash to its claim";
    else {
      let b = null;
      try { b = parseJson(e.record_canonical); } catch (x) { b = null; }
      const rows = own(b, "schema") === "nenrin-agreement-batch-v1" ? own(b, "records") : undefined;
      if (!Array.isArray(rows) || !rows.some((r) => isObj(r) && r.canonical_sha256 === R && r.record_schema === "a2a-admission-v0")) why = "entry " + n + " does not list the admission";
    }
    if (why) set("adm->entry", "missing", why);
    else { set("adm->entry", "holds", "entry " + n); found.push(["adm->entry", n, (await otsState(rd, e, n, true))[0]]); }
  }

  // 7. the execution links
  let call = null, runDay = null, run = null, exe = null, xs = null;
  if (refused) set("adm->exec", "missing", refused);
  else if (own(rec, "decision") !== "admit") set("adm->exec", "missing", "the admission is not an admit");
  else {
    for (const d of daysOf(t - DAY_SHIFT, t)) {
      const [, r] = await rd.json(RUNS + d + "/RUN.json");
      const calls = own(r, "calls");
      if (!Array.isArray(calls)) continue;
      const rows = calls.filter((c) => isObj(c) && c.record_sha256 === R && !truthy(c.scene));
      if (rows.length === 1) { call = rows[0]; runDay = d; run = r; break; }
    }
    if (!call) set("adm->exec", nowMs < t + DAYMS ? "not_yet" : "missing", "no day file names the call");
    else if (!isStr(call.execution_sha256) || !H64.test(call.execution_sha256)) set("adm->exec", "missing", "the call names no execution_sha256");
    else {
      xs = call.execution_sha256;
      const [s, b] = await rd.raw(AGREEMENT + "/execution/" + xs);
      if (s !== 200 || sha(b) !== xs) set("adm->exec", "missing", "the agreement intake does not serve the execution");
      else {
        try { exe = parseJson(b); } catch (x) { exe = null; }
        const refs = Array.isArray(own(exe, "admission_ref")) ? exe.admission_ref.filter((r) => isObj(r) && r.admission_sha256 === A) : [];
        const nonce = own(own(rec, "action_ref"), "nonce");
        if (refs.length !== 1) set("adm->exec", "missing", "the execution does not name the admission once");
        else if (own(own(refs[0], "executed"), "nonce") !== nonce || nonce === undefined) set("adm->exec", "missing", "the executed nonce is not the admission's");
        else set("adm->exec", "holds", "execution " + xs + " of " + runDay, { execution_sha256: xs, run_day: runDay });
      }
    }
  }
  const execHolds = L["adm->exec"].state === "holds";
  if (!execHolds) follow("exec->result", "adm->exec");
  else {
    const nr = own(exe, "nenrin_ref");
    set("exec->result", isStr(nr) && H64.test(nr) && nr === call.report_sha256 ? "holds" : "missing", "nenrin_ref and the call's report_sha256");
  }
  if (!execHolds) follow("exec->entry", "adm->exec");
  else {
    const { rows, complete } = await ents.since(t - 10 * MIN);
    const hit = rows.filter((x) => own(x.batch, "schema") === "nenrin-agreement-batch-v1" && Array.isArray(x.batch.records)
      && x.batch.records.some((r) => isObj(r) && ((r.sha === xs && r.kind === "execution") || (r.canonical_sha256 === xs && r.record_schema === "a2a-execution-v0"))));
    if (hit.length === 1) {
      const e = hit[0].entry;
      if (own(e, "claim_sha256") !== sha(e.record_canonical)) set("exec->entry", "missing", "entry " + hit[0].n + " bytes do not hash to its claim");
      else { set("exec->entry", "holds", "entry " + hit[0].n); found.push(["exec->entry", hit[0].n, (await otsState(rd, e, hit[0].n, false))[0]]); }
    } else if (hit.length > 1) set("exec->entry", "missing", hit.length + " entries list the execution");
    else set("exec->entry", nowMs < dayStart(utcDay(t)) + DAYMS + BATCH_DONE ? "not_yet" : "missing", complete ? "no entry lists the execution" : "the entries read are incomplete");
  }

  // 8. the settlement links
  if (!execHolds) { follow("exec->settle", "adm->exec"); follow("settle->recompute", "exec->settle"); }
  else {
    const d = runDay;
    const [ss, S] = await rd.json(RUNS + d + "/SETTLED.json");
    let why = null, wait = false, anchored = null, settlement = null;
    if (ss === 404 || (ss === 200 && isObj(S) && S.status !== "final")) { wait = true; why = "the settlement is not final yet"; }
    else if (ss !== 200 || !isStr(own(S, "settlement_sha256")) || !H64.test(S.settlement_sha256)) why = "SETTLED.json names no settlement_sha256";
    else {
      const [s2, b2] = await rd.raw(RUNS + d + "/settlement.json");
      if (s2 !== 200 || sha(b2) !== S.settlement_sha256) why = "settlement.json is not the bytes SETTLED.json names";
      else {
        const [s3, b3] = await rd.raw(RUNS + d + "/execution_" + call.service + ".anchored.json");
        const dec = new TextDecoder("utf-8", { fatal: true });
        try { anchored = s3 === 200 ? parseStrict(dec.decode(b3)) : null; } catch (x) { anchored = null; }
        try { settlement = parseStrict(dec.decode(b2)); } catch (x) { settlement = null; }
        if (!isObj(anchored) || !isObj(settlement)) why = "the anchored execution or the settlement does not read";
        else {
          const body = Object.fromEntries(Object.entries(anchored).filter(([k]) => k !== "anchor"));
          const axs = sha(ccanon(anchored));
          const evs = Array.isArray(own(settlement, "authoritative_event_set")) ? settlement.authoritative_event_set.filter((x) => isObj(x) && x.kind === "execution" && x.sha256 === axs) : [];
          const reads = own(own(settlement, "admission_gate"), "admissions_read");
          if (sha(ccanon(body)) !== xs) why = "the anchored execution is not the execution";
          else if (evs.length !== 1) why = "the settlement does not list the anchored execution once";
          else if (!Array.isArray(reads) || !reads.some((x) => isObj(x) && x.admission_sha256 === A && x.decision === "admit" && x.record_sha256 === axs)) why = "the settlement's admission gate does not read the admission";
        }
      }
    }
    set("exec->settle", why ? (wait ? "not_yet" : "missing") : "holds", why || "settlement of " + d);
    if (L["exec->settle"].state !== "holds") follow("settle->recompute", "exec->settle");
    else {
      const r = await (async () => {
        const m = isStr(own(S, "settle")) ? /^v1\.([0-9]{1,3})$/.exec(S.settle.split(" ")[0]) : null;
        if (!m) return ["missing", "the settle version is not v1.<k>"];
        const cs = own(run, "contract_sha256"), url = own(CONTRACTS[own(run, "store")] || {}, cs);
        if (!url) return ["missing", "the day file names no known contract"];
        const [s4, cb] = await rd.raw(url);
        let c = null;
        try { c = s4 === 200 ? parseStrict(new TextDecoder("utf-8", { fatal: true }).decode(cb)) : null; } catch (x) { c = null; }
        let csha = null;
        try { csha = isObj(c) ? contractSha256(c) : null; } catch (x) { csha = null; }
        if (csha !== cs) return ["missing", "the contract does not hash to the day file's contract_sha256"];
        const lo = num(own(own(c, "lower_bound"), "height")), v = own(S, "view");
        if (!isInt(lo, 0) || num(own(v, "from")) !== lo || !isInt(own(v, "to"), lo)) return ["missing", "the view is not the contract's"];
        const to = num(v.to), starts = [];
        for (let a = lo; a <= to; a += CHUNK) starts.push(a);
        for (const a of [starts[starts.length - 1], ...starts.slice(0, -1)]) {
          const [cs2, ch] = await rd.json(CHUNKS + a + "-" + (a + CHUNK - 1) + ".json");
          if (cs2 === 404) return ["not_yet", "a chunk is written when its 1000 headers are final"];
          const hs = own(ch, "headers");
          if (!Array.isArray(hs) || hs.length !== CHUNK) return ["missing", "chunk " + a + " is not 1000 headers"];
        }
        for (const c2 of own(run, "calls") || []) {
          if (!isObj(c2) || Object.prototype.hasOwnProperty.call(c2, "scene")) continue;
          const [as, , ab] = await rd.json(RUNS + d + "/admission_" + c2.service + ".anchored.json");
          let ad = null;
          try { ad = as === 200 ? parseStrict(new TextDecoder("utf-8", { fatal: true }).decode(ab)) : null; } catch (x) { ad = null; }
          if (!isObj(ad)) return ["missing", "admission_" + c2.service + ".anchored.json is not served"];
        }
        throw new OutOfScope("settle " + m[0] + " recomputation (Python only), relying key " + (rkey ? "read" : "not read"));
      })();
      set("settle->recompute", r[0], r[1]);
    }
  }

  // 9. entry->ots and day->witness
  if (found.length) set("entry->ots", worst(found.map((x) => x[2])), found.map((x) => x[0] + " " + x[1] + " " + x[2]).join("; "));
  else follow("entry->ots", ["day->entry", "adm->entry", "exec->entry"].find((k) => L[k].state !== "holds") || "adm->entry");
  if (L["check->day"].state !== "holds") follow("day->witness", "check->day");
  else {
    const per = [];
    const seen = new Set();
    for (const D of daysFound) {
      if (seen.has(D.sha)) continue;
      seen.add(D.sha);
      const purpose = "furui-day-v0: " + D.day;
      const shas = [];
      const [, pend] = await rd.json(LEDGER + "/witness/pending");
      const row = (r) => isObj(r) && r.purpose === purpose && isStr(r.sha) && H64.test(r.sha);
      for (const p of Array.isArray(own(pend, "pending")) ? pend.pending : []) if (row(p)) shas.push(p.sha);
      const { rows } = await ents.since(dayStart(D.day) + DAYMS);
      for (const x of rows) if (own(x.batch, "schema") === "nenrin-witness-batch-v1" && Array.isArray(x.batch.records))
        for (const r of x.batch.records) if (row(r)) shas.push(r.sha);
      let good = 0, badw = 0;
      for (const ws of [...new Set(shas)]) {
        const [, w] = await rd.json(LEDGER + "/witness/" + ws);
        const wr = isObj(w) ? (w.status === "anchored" ? own(w, "record") : w) : null;
        if (own(wr, "signed") !== true || !truthy(own(wr, "signed_domain"))) continue;
        const g = witnessAnswer(wr, D);
        if (g === "other") continue;          // an answer for another day record is counted beside
        if (g) good++; else badw++;
      }
      per.push(badw ? "missing" : good ? "holds" : "not_yet");
    }
    set("day->witness", per.length ? worst(per) : "not_yet", "witness answers for the days found");
  }
  return out();
}

// a witness intake record of a furui-day answer (TASUKI.md section 9): true good, false bad, "other" another day record,
// null not a furui-day witness-answer-v0 (bad as well: the text counts any answer for this day record that is not good)
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const b64n = (s, n) => { if (!isStr(s) || !B64.test(s) || s.length % 4) return null; const b = Buffer.from(s, "base64"); return b.length === n ? b : null; };
function witnessAnswer(wr, D) {
  const rc = own(wr, "record_canonical");
  let rec = null;
  try { rec = isStr(rc) ? parseJson(rc) : null; } catch (e) { rec = null; }
  const a = own(rec, "answer");
  if (own(a, "schema") !== "witness-answer-v0" || own(a, "kind") !== "furui-day") return false;
  if (a.day_sha256 !== D.sha) return "other";
  const pk = b64n(own(wr, "public_key_ed25519_b64"), 32), w = own(a, "witness"), g = own(a, "signature");
  if (!pk || !isObj(w) || !isObj(g) || g.alg !== "ed25519") return false;
  const kid = "ed25519:" + sha(pk).slice(0, 16);
  if (w.key_id !== kid || g.key_id !== kid) return false;
  let body;
  try { body = mcanon(Object.fromEntries(Object.entries(a).filter(([k]) => k !== "signature"))); } catch (e) { return false; }
  const sg = b64n(g.sig, 64), rs = b64n(own(wr, "signature_ed25519_b64"), 64);
  if (!sg || !ed25519Verify(pk, Buffer.from("witness-answer-v0\n" + body, "utf8"), sg)) return false;
  if (!rs || !ed25519Verify(pk, Buffer.from(rc, "utf8"), rs)) return false;
  if (own(rec, "commitment") !== D.sha) return false;
  return own(a, "root") === D.root && own(a, "n") === D.n;
}

// ---- vectors ----
export async function runVectors(path, out = (l) => process.stdout.write(l + "\n")) {
  const doc = JSON.parse(readFileSync(path, "utf8"));
  let same = 0, outside = 0;
  const rows = [];
  for (const c of doc.cases) {
    const world = { ...doc.answers };
    for (const [u, a] of Object.entries(c.over)) { if (a === null) delete world[u]; else world[u] = a; }
    let got;
    try {
      const r = await walk(c.record_sha256, worldGet(world), iso(c.now));
      got = { verdict: r.verdict, exit: EXIT[r.verdict], causes: r.causes, links: r.links.map((x) => [x.link, x.state, x.follows]) };
    } catch (e) {
      if (e instanceof OutOfScope) { outside++; out(JSON.stringify({ name: c.name, outside: e.message })); rows.push({ name: c.name, outside: e.message }); continue; }
      throw e;
    }
    const ok = mcanon(got) === mcanon(c.expect);
    same += ok ? 1 : 0;
    const diff = ok ? [] : got.links.map((x, i) => [x, c.expect.links[i]]).filter(([a, b]) => JSON.stringify(a) !== JSON.stringify(b));
    rows.push({ name: c.name, same: ok, got: ok ? undefined : got, diff });
    out(JSON.stringify({ name: c.name, same: ok, diff }));
  }
  out(same + "/" + doc.cases.length + " tasuki vectors agree (javascript)" + (outside ? ", " + outside + " not compared (settle recomputation)" : ""));
  return same === doc.cases.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const a = process.argv.slice(2);
  if (a[0] === "--vectors" && a.length === 2) process.exitCode = await runVectors(a[1]);
  else if (a.length >= 1 && H64.test(a[0])) {
    const i = a.indexOf("--now");
    const now = i >= 0 ? iso(a[i + 1]) : Math.floor(Date.now() / 1000) * 1000;
    try {
      const get = async (url) => {
        const r = await fetch(url, { method: "GET", redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(30000) });
        return [r.status, new Uint8Array(await r.arrayBuffer()).subarray(0, 8 * 1024 * 1024)];
      };
      const res = await walk(a[0], async (u) => { try { return await get(u); } catch (e) { throw new NetError(u + ": " + e.message); } }, now);
      process.stdout.write(JSON.stringify(res, null, 1) + "\n");
      process.exitCode = EXIT[res.verdict];
    } catch (e) {
      if (e instanceof NetError || e instanceof OutOfScope) { process.stderr.write(String(e.message) + "\n"); process.exitCode = 2; } else throw e;
    }
  } else { process.stderr.write("usage: node tasuki.mjs <record_sha256> [--now YYYY-MM-DDTHH:MM:SSZ] | --vectors <vectors.json>\n"); process.exitCode = 2; }
}
