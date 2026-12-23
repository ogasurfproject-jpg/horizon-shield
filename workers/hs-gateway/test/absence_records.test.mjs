// absence_records.test.mjs: the two records an event_absence/v1 check reads, made from a day of the coverage log
// (tools/absence_records.mjs). The log is the real SekiLogDO over node:sqlite (test/lib/seki_log_stand_in.mjs). No network.
//
// What it holds:
//   [1] a request answered before the door was asked: no door event, coverage complete;
//   [2] a request the door admitted: its door_decision is an event, with the id and the time of its line;
//   [3] a door that gave no decision is door_error, never door_decision and never silence;
//   [4] coverage is unknown, not complete, for a day before effective_from, a day not closed, a request without an answer
//       line, and an answer that fell after midnight;
//   [5] nothing is made when a line was changed, taken out or added, the head or the count is another one, a page is
//       missing, or the request is not a request line of the day;
//   [6] the form: the fields event_absence/v1 reads and no others, times in whole seconds, the digests and lengths of
//       case.json, the same bytes on every run;
//   [7] an event of another request of the same day is not among the events;
//   [8] a request whose lines do not have the one shape the gateway writes (two answers, a door after the answer, two
//       doors) is unknown, not complete; a door that fell after midnight leaves its day unknown and is not a request of
//       the next day; pages given out of order stop.
import { standIn } from "./lib/seki_log_stand_in.mjs";
import { SEKI_LOG_CODE } from "../src/seki_log_code.js";
import { absenceRecords, joinPages, EVENT_TYPES } from "../tools/absence_records.mjs";
import { createHash } from "node:crypto";

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name + (detail === undefined ? "" : "   <<< " + JSON.stringify(detail).slice(0, 400))); } };
const stops = (name, fn, want) => { try { fn(); ok(name, false, "it did not stop"); } catch (e) { ok(name, String(e.message).includes(want), e.message); } };
const sha = (t) => createHash("sha256").update(t).digest("hex");
const realNow = Date.now;
const RealDate = Date;
const at = (iso) => { const t = RealDate.parse(iso); Date.now = () => t; };

const STORE = "hs-seki-demo";
const h = (c) => c.repeat(64);
const code = { files: SEKI_LOG_CODE, deploy: { version_id: "v", version_tag: null, version_timestamp: null }, build_sha256: null };
const log = standIn();
const stub = log.ns.get(log.ns.idFromName("log"));
async function put(iso, kind, fields) {
  at(iso);
  const r = await (await stub.fetch("https://log/line", { method: "POST", body: JSON.stringify({ store: STORE, kind, fields, code }) })).json();
  if (!r.ok) throw new Error("the log did not take the line: " + r.detail);
  return r.line.record_sha256;
}
const request = (iso, service) => put(iso, "request", { service, body_read: true, body_sha256: h("a"), body_length: 10 });
const door = (iso, req, decision, error) => put(iso, "door", { request_record: req, door_status: decision ? (decision === "admit" ? 200 : 403) : null, decision, admission_sha256: decision ? h("b") : null, door_record_sha256: decision ? h("c") : null, error: error || null });
const answer = (iso, req, status, error) => put(iso, "answer", { request_record: req, status, error: error || null, body_sha256: h("d"), body_length: 5, content_type: "application/json", tickets_spent: 0 });
async function day(d, now) {
  at(now);
  const head = (await (await stub.fetch("https://log/head?store=" + STORE + "&day=" + d)).json()).head;
  const page = (await (await stub.fetch("https://log/lines?store=" + STORE + "&day=" + d)).json()).page;
  return { head, lines: page.lines, page };
}
const obs = (r) => JSON.parse(r["observation.json"]);

// the log starts on 1 March, so 2 March is the first covered day
const r0 = await request("2027-03-01T10:00:00.500Z", "compare");
await answer("2027-03-01T10:00:00.700Z", r0, 400, "content_mismatch");
const r1 = await request("2027-03-02T09:00:00.999Z", "compare");
await answer("2027-03-02T09:00:01.120Z", r1, 402, "insufficient_tickets");
const r2 = await request("2027-03-02T09:10:00.001Z", "report");
const d2 = await door("2027-03-02T09:10:05.250Z", r2, "admit");
await answer("2027-03-02T09:10:08.000Z", r2, 200);
const r3 = await request("2027-03-02T09:20:00.000Z", "report");
await door("2027-03-02T09:20:01.000Z", r3, null, "seki_unreachable");
await answer("2027-03-02T09:20:01.100Z", r3, 503, "seki_unreachable");
const r4 = await request("2027-03-02T09:30:00.000Z", "report");
const r5 = await request("2027-03-02T23:59:59.900Z", "compare");
await answer("2027-03-03T00:00:00.100Z", r5, 400, "content_mismatch");
const r6 = await request("2027-03-03T10:00:00.000Z", "compare");
await answer("2027-03-03T10:00:00.100Z", r6, 400, "content_mismatch");
await answer("2027-03-03T10:00:00.200Z", r6, 400, "content_mismatch");
const r7 = await request("2027-03-03T10:10:00.000Z", "report");
await answer("2027-03-03T10:10:00.100Z", r7, 402, "insufficient_tickets");
const d7 = await door("2027-03-03T10:10:00.200Z", r7, "admit");
const r8 = await request("2027-03-03T10:20:00.000Z", "report");
await door("2027-03-03T10:20:00.100Z", r8, "admit");
await door("2027-03-03T10:20:00.200Z", r8, "refuse");
await answer("2027-03-03T10:20:00.300Z", r8, 200);
const r9 = await request("2027-03-03T23:59:59.950Z", "report");
await door("2027-03-04T00:00:00.010Z", r9, "admit");
await answer("2027-03-04T00:00:00.020Z", r9, 200);

const D1 = await day("2027-03-01", "2027-03-04T00:00:00.000Z");
const D2 = await day("2027-03-02", "2027-03-04T00:00:00.000Z");
const D3 = await day("2027-03-03", "2027-03-05T00:00:00.000Z");
const D4 = await day("2027-03-04", "2027-03-05T00:00:00.000Z");

console.log("[1] answered before the door was asked");
const A = obs(absenceRecords(D2.lines, D2.head, r1, "case-a"));
ok("its events are the request and the answer", JSON.stringify(A.events.map((e) => e.type)) === '["request","answer"]', A.events);
ok("coverage is complete", A.coverage === "complete");
ok("the scope is the store, the path and the whole UTC day", A.scope.id === "hs-seki-demo /report 2027-03-02" && A.scope.start === "2027-03-02T00:00:00Z" && A.scope.end === "2027-03-03T00:00:00Z", A.scope);

console.log("[2] the door admitted");
const B = obs(absenceRecords(D2.lines, D2.head, r2, "case-b"));
ok("the decision is an event, with the hash of its line", B.events.some((e) => e.type === "door_decision" && e.id === d2 && e.time === "2027-03-02T09:10:05Z"), B.events);
ok("coverage is complete here too", B.coverage === "complete");

console.log("[3] the door gave no decision");
const C = obs(absenceRecords(D2.lines, D2.head, r3, "case-c"));
ok("door_error, not door_decision", JSON.stringify(C.events.map((e) => e.type)) === '["request","door_error","answer"]', C.events);

console.log("[4] coverage unknown");
ok("a day before effective_from", D1.head.coverage !== "declared" && obs(absenceRecords(D1.lines, D1.head, r0, "x")).coverage === "unknown");
const open = await day("2027-03-02", "2027-03-02T23:59:59.950Z");
ok("a day not closed", open.head.closed === false && obs(absenceRecords(open.lines, open.head, r1, "x")).coverage === "unknown");
ok("a request without an answer line", obs(absenceRecords(D2.lines, D2.head, r4, "x")).coverage === "unknown");
ok("an answer after midnight", obs(absenceRecords(D2.lines, D2.head, r5, "x")).coverage === "unknown");
ok("no gaps are named", !("gaps" in obs(absenceRecords(D2.lines, D2.head, r4, "x"))));

console.log("[5] nothing is made");
const i2 = D2.lines.findIndex((l) => JSON.parse(l).record_sha256 === d2);
stops("a line changed", () => absenceRecords(D2.lines.map((l, i) => (i === i2 ? l.replace('"admit"', '"refuse"') : l)), D2.head, r2, "x"), "record_sha256 is not the sha256");
stops("the door line taken out", () => absenceRecords(D2.lines.filter((l, i) => i !== i2), D2.head, r2, "x"), "prev_record_sha256 is not the line before");
stops("the last line taken out", () => absenceRecords(D2.lines.slice(0, -1), D2.head, r1, "x"), "the head says");
stops("another head", () => absenceRecords(D2.lines, { ...D2.head, head: h("e") }, r1, "x"), "the head says");
stops("another count", () => absenceRecords(D2.lines, { ...D2.head, records: D2.head.records + 1 }, r1, "x"), "the head says");
stops("the head of another day", () => absenceRecords(D2.lines, { ...D2.head, utc_day: "2027-03-03" }, r1, "x"), "another store, day or schema");
stops("a request of another day", () => absenceRecords(D2.lines, D2.head, r0, "x"), "no request line");
stops("a line that is not a request", () => absenceRecords(D2.lines, D2.head, d2, "x"), "no request line");
stops("no case id", () => absenceRecords(D2.lines, D2.head, r1, ""), "--case");
ok("two pages join", joinPages([{ lines: D2.lines.slice(0, 3), next: 3 }, { lines: D2.lines.slice(3), next: null }]).length === D2.lines.length);
stops("a missing last page", () => joinPages([{ lines: D2.lines.slice(0, 3), next: 3 }]), "a page is missing");
stops("a page after the last", () => joinPages([{ lines: D2.lines, next: null }, { lines: [], next: null }]), "more follow");

console.log("[6] the form");
const R = absenceRecords(D2.lines, D2.head, r2, "case-b");
const cap = JSON.parse(R["capability.json"]), kase = JSON.parse(R["case.json"]);
ok("observation has the fields the check reads and no others", JSON.stringify(Object.keys(B)) === '["claim_id","coverage","events","invocation_id","producer","schema_version","scope"]', Object.keys(B));
ok("capability has the fields the check reads and no others", JSON.stringify(Object.keys(cap)) === '["claim_id","invocation_id","producer","schema_version","visible_event_types"]', Object.keys(cap));
ok("an event is id, time and type", B.events.every((e) => JSON.stringify(Object.keys(e)) === '["id","time","type"]'));
ok("times are whole seconds", [B.scope.start, B.scope.end, ...B.events.map((e) => e.time)].every((t) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(t)));
ok("both records name the same claim, request and producer", ["claim_id", "invocation_id", "producer"].every((k) => B[k] === cap[k]) && B.claim_id === kase.case_id && B.invocation_id === r2);
ok("every event type used can be seen", [A, B, C].every((o) => o.events.every((e) => cap.visible_event_types.includes(e.type))) && cap.visible_event_types.length === EVENT_TYPES.length);
ok("case.json has the digest and length of each record", ["observation", "capability"].every((k) => { const f = kase.artifacts[k], t = R[f.path]; return f.sha256 === sha(t) && f.length === Buffer.byteLength(t); }));
ok("the same bytes on a second run", JSON.stringify(R) === JSON.stringify(absenceRecords(D2.lines, D2.head, r2, "case-b")));

console.log("[7] other requests");
ok("no line of another request is among the events", A.events.every((e) => e.id !== d2 && e.id !== r2) && A.events.length === 2);

console.log("[8] shapes the gateway does not write, midnight, pages");
ok("the day of [8] is closed and declared, so an unknown below comes from the shape alone", D3.head.closed === true && D3.head.coverage === "declared" && JSON.parse(D3.lines[0]).kind === "declaration");
ok("two answers: unknown", obs(absenceRecords(D3.lines, D3.head, r6, "x")).coverage === "unknown");
const R7 = obs(absenceRecords(D3.lines, D3.head, r7, "x"));
ok("a door after the answer: unknown, and the door is still an event", R7.coverage === "unknown" && R7.events.some((e) => e.id === d7 && e.type === "door_decision"), R7);
ok("two doors: unknown", obs(absenceRecords(D3.lines, D3.head, r8, "x")).coverage === "unknown");
const R9 = obs(absenceRecords(D3.lines, D3.head, r9, "x"));
ok("a door after midnight: its day is unknown and holds only the request", R9.coverage === "unknown" && JSON.stringify(R9.events.map((e) => e.type)) === '["request"]', R9.events);
stops("the request of a door after midnight is not a request of the next day", () => absenceRecords(D4.lines, D4.head, r9, "x"), "no request line");
stops("pages out of order", () => absenceRecords(joinPages([{ lines: D2.lines.slice(3), next: 3 }, { lines: D2.lines.slice(0, 3), next: null }]), D2.head, r1, "x"), "prev_record_sha256 is not the line before");

Date.now = realNow;
console.log((fail ? "FAIL " : "PASS ") + pass + "/" + (pass + fail) + " (absence_records: the two records of event_absence/v1 from a day of the log; coverage is complete only for a closed, declared day and a request that has its answer)");
process.exit(fail ? 1 : 0);
