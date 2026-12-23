#!/usr/bin/env node
// absence_records.mjs: from one closed day of the gateway's coverage log (src/seki_log.js), the two records an
// event_absence/v1 check reads for one request (agent-evidence-verify 0.14.0, probityai/agent-evidence-vectors#995):
//   observation.json   probity-observation/v1: every line the log holds about that request, as events;
//   capability.json    probity-capabilities/v1: the event types the log is able to hold;
//   case.json          probity-case/v1: the sha256 and the length of the two files above.
// The policy (which witness is accepted, which event type is asked about) is the checker's to write, so it is not made here.
//
//   curl -o lines.json 'https://hs-gateway.oga-surf-project.workers.dev/seki/log/lines?store=hs-seki-demo&day=2026-12-22'
//   curl -o head.json  'https://hs-gateway.oga-surf-project.workers.dev/seki/log/head?store=hs-seki-demo&day=2026-12-22'
//   node tools/absence_records.mjs --lines lines.json --head head.json --request <record_sha256 of the request line> \
//        --case <case id> --out <directory>
//
// The names are kept apart on purpose. "door_decision" is an event of its own: it is there only when the gateway received a
// decision from the door. A door that was asked and gave none is "door_error". So "no door_decision for this request" does
// not say that the door was never asked; "no door_decision and no door_error" does.
//
// coverage is "complete" only when all of these hold, and "unknown" otherwise (never "incomplete": the log cannot name its
// own gaps):
//   - the day is closed and the log declares it (coverage "declared", so the day is not before effective_from);
//   - every declaration line of the day says so too;
//   - the request has its answer line in the same day. A request without one was answered 503 log_unavailable, or the
//     gateway stopped, or the answer fell after midnight: the log does not show how it ended;
//   - the request's lines have the one shape the gateway writes (src/index.js): the request line, at most one door line,
//     then exactly one answer line, which is the last of them. Any other shape is a log this tool does not understand, so
//     it says nothing about it.
// The tool stops, and writes nothing, when the chain does not check, the lines do not end at the given head, a page is
// missing, or the request is not in the day.
//
// Times: the log writes milliseconds and event_absence/v1 reads whole seconds, so the fraction is cut off. The id of every
// event is the record_sha256 of its line, and the line has the full time.
//
// What this does not add: the records are the log owner's own account, as the declaration says. An independent observer is
// not made by writing the same lines in another shape.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { SHAPE, checkDay } from "../src/seki_log.js";

const F = SHAPE.fields;
const HEX64 = /^[0-9a-f]{64}$/;
const DAY_MS = 86400000;
export const PRODUCER = "hs-gateway coverage log (src/seki_log.js)";
export const EVENT_TYPES = Object.freeze(["request", "door_decision", "door_error", "answer"]);

const seconds = (iso) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(String(iso))) throw new Error("not a time of the log: " + iso);
  return iso.slice(0, 19) + "Z";
};
// two spaces, keys in order, one newline at the end: the same bytes on every run
const text = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((n) => [n, x[n]])) : x), 2) + "\n";
const sha = (t) => createHash("sha256").update(t).digest("hex");

function eventType(r) {
  if (r[F.kind] === "request" || r[F.kind] === "answer") return r[F.kind];
  if (r[F.kind] === "door") return r[F.decision] === null || r[F.decision] === undefined ? "door_error" : "door_decision";
  throw new Error("a line of kind " + r[F.kind] + " is not about a request");
}

// lines: the canonical texts of the whole day in order. head: the body of GET /seki/log/head for the same store and day.
export function absenceRecords(lines, head, request, caseId) {
  if (!HEX64.test(String(request))) throw new Error("--request is the record_sha256 of a request line, 64 hex");
  if (typeof caseId !== "string" || !caseId) throw new Error("--case is a nonempty name");
  if (!Array.isArray(lines) || !lines.length) throw new Error("the day has no lines");
  const last = checkDay(lines);
  if (last !== head[F.head]) throw new Error("the lines end at " + last + ", the head says " + head[F.head]);
  if (lines.length !== head[F.records]) throw new Error("there are " + lines.length + " lines, the head says " + head[F.records]);
  const day = lines.map((l) => JSON.parse(l));
  day.forEach((r, i) => {
    if (r[F.store] !== head[F.store] || r[F.day] !== head[F.day] || r[F.schema] !== SHAPE.schema_name) throw new Error("line " + (i + 1) + " is of another store, day or schema");
    if (r[F.n] !== i + 1) throw new Error("line " + (i + 1) + " says it is line " + r[F.n]);
  });
  const from = head[F.range][F.from], until = head[F.range][F.until];
  if (from !== head[F.day] + "T00:00:00.000Z" || Date.parse(until) - Date.parse(from) !== DAY_MS) throw new Error("the range of the head is not its UTC day");

  const asked = day.find((r) => r[F.record] === request);
  if (!asked || asked[F.kind] !== "request") throw new Error("no request line " + request + " in this day");
  const about = day.filter((r) => r === asked || r[F.request_record] === request);
  const declared = head[F.closed] === true && head[F.coverage] === "declared"
    && day.filter((r) => r[F.kind] === "declaration").every((r) => r[F.coverage] === "declared")
    && day[0][F.kind] === "declaration";
  const kinds = about.map((r) => r[F.kind]);
  const answered = kinds.filter((k) => k === "answer").length === 1 && kinds[kinds.length - 1] === "answer"
    && kinds[0] === "request" && kinds.filter((k) => k === "door").length <= 1
    && kinds.every((k) => k === "request" || k === "door" || k === "answer") && kinds.filter((k) => k === "request").length === 1;

  const same = { claim_id: caseId, invocation_id: request, producer: PRODUCER };
  const observation = text({
    schema_version: "probity-observation/v1", ...same,
    scope: { id: head[F.store] + " " + head[F.path] + " " + head[F.day], start: seconds(from), end: seconds(until) },
    coverage: declared && answered ? "complete" : "unknown",
    events: about.map((r) => ({ id: r[F.record], type: eventType(r), time: seconds(r[F.at]) })),
  });
  const capability = text({ schema_version: "probity-capabilities/v1", ...same, visible_event_types: EVENT_TYPES.slice() });
  const file = (name, t) => ({ path: name, sha256: sha(t), length: Buffer.byteLength(t) });
  return {
    "observation.json": observation,
    "capability.json": capability,
    "case.json": text({ schema_version: "probity-case/v1", case_id: caseId,
      artifacts: { observation: file("observation.json", observation), capability: file("capability.json", capability) } }),
  };
}

// The pages of GET /seki/log/lines, in order, as one list. The last page's "next" must be null.
export function joinPages(pages) {
  const out = [];
  pages.forEach((p, i) => {
    const lastPage = i === pages.length - 1;
    if (!Array.isArray(p[F.lines])) throw new Error("page " + (i + 1) + " has no lines");
    if (lastPage !== (p[F.next] === null)) throw new Error(lastPage ? "a page is missing: the last page has a next" : "page " + (i + 1) + " is the last page, but more follow");
    out.push(...p[F.lines]);
  });
  return out;
}

function main(argv) {
  const a = { lines: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, ""), v = argv[i + 1];
    if (v === undefined || !["lines", "head", "request", "case", "out"].includes(k)) throw new Error("usage: --lines page.json [--lines page2.json] --head head.json --request <64 hex> --case <id> --out <directory>");
    if (k === "lines") a.lines.push(v); else a[k] = v;
  }
  if (!a.lines.length || !a.head || !a.request || !a.case || !a.out) throw new Error("usage: --lines page.json [--lines page2.json] --head head.json --request <64 hex> --case <id> --out <directory>");
  const read = (f) => JSON.parse(readFileSync(f, "utf8"));
  const files = absenceRecords(joinPages(a.lines.map(read)), read(a.head), a.request, a.case);
  mkdirSync(a.out, { recursive: true });
  for (const [name, t] of Object.entries(files)) {
    writeFileSync(path.join(a.out, name), t);
    console.log(sha(t) + "  " + path.join(a.out, name));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error("absence_records: " + (e && e.message || e)); process.exit(1); }
}
