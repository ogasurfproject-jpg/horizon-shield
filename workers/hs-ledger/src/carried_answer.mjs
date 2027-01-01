// carried_answer.mjs (2027-01-01)
//
// A record filed at POST /witness may carry a signed witness answer (witness-answer-v0 or v0.2) in its member `answer`.
// Until this file the intake read the outer record only: it checked who signed the record and never looked inside. So a
// record signed by one witness could carry the answer of another, and be stored and counted under the first one's domain.
// Here the answer is read the way its own specification says (nenrin/witness-answer-v0/witness_answer_v0.py, draft-oga-
// audit-witness-answer), and it is taken only when it is the answer of the witness that signed the record.
//
// carriedAnswer(record, ctx) -> { present: false }
//                             | { present: true, ok: true, day_sha256, outcome, schema }
//                             | { present: true, ok: false, step, why }
// The steps, in order: schema, record, witness, key, text, shape, about, time, signature. Nothing here reads the network: the
// caller has already checked that the outer signature verifies and that witness.key_url serves that same key.
//
// The shape rules are those of check_shape and check_shape_v02 of the Python helper; test/carried_answer.test.mjs runs
// both over the same cases and holds them to the same answers.
import { ed25519PointOk } from "./ed25519_point.mjs";

export const ANSWER_V0 = "witness-answer-v0";
export const ANSWER_V02 = "witness-answer-v0.2";
export const CLOCK_SKEW_S = 300;       // the skew POST /witness allows a full walk, for the answer's observed_at
const ANSWER_KEYS = ["day", "day_sha256", "kind", "leaf_index", "limits", "n", "observed_at", "recomputed", "root", "schema", "signature", "tool", "witness"];
const ANSWER_KEYS_V02 = [...ANSWER_KEYS, "failures", "implementation", "ledger_head", "outcome", "runner_id"].sort();
const FURUI_STEPS = ["envelope_shape", "leaf_sha256", "audit_path", "signature", "runner_key", "bitcoin_anchor"];
const FAILURE_STEPS = [...FURUI_STEPS, "day_record", "ledger_head"];
const RUNNERS = ["runner-1", "runner-2"];
const OUTCOMES = ["match", "mismatch", "incomplete"];
const LIMITS_MAX = 20, LINE_MAX = 500, NAME_MAX = 120, TOOL_MAX = 200, DETAIL_MAX = 200, FAILURES_MAX = 64, HEAD_N_MAX = 1e9;
const H64 = /^[0-9a-f]{64}$/;

class Bad extends Error {}
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const sameKeys = (o, want) => { const k = Object.keys(o).sort(); return k.length === want.length && k.every((x, i) => x === want[i]); };
const isInt = (x, lo, hi = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(x) && !Object.is(x, -0) && x >= lo && x <= hi;
const isHex = (x) => typeof x === "string" && H64.test(x);
const chars = (s) => { let n = 0; for (const _ of s) n++; return n; };   // code points, as the helper counts them
// the characters Python's str.strip() removes; JavaScript's trim() has another list (it has U+FEFF and lacks U+001C to
// U+001F and U+0085), and an answer must not be good for one reader and bad for the other
const PY_SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const OUTER_SPACE = new RegExp("^[" + PY_SPACE + "]|[" + PY_SPACE + "]$");

function line(s, what, mx = LINE_MAX) {
  if (typeof s !== "string" || s === "" || chars(s) > mx || OUTER_SPACE.test(s) || /[\u0000-\u001f\u007f]/.test(s))
    throw new Bad(what + " must be one non-empty line (<= " + mx + " chars, no control characters, no outer spaces)");
}
function realDay(d) {
  const m = typeof d === "string" ? /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(d) : null;
  if (!m) return false;
  const y = +m[1], mo = +m[2], da = +m[3];
  if (y < 1 || mo < 1 || mo > 12 || da < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return da <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}
const isoSecond = (t) => typeof t === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(t) && realDay(t.slice(0, 10));

// RFC 8785 on the value set an answer may use: no fractions, integers within +-(2^53-1), printable ASCII names, no lone
// surrogates. Members are walked as they are (a member named __proto__ stays a member); `skip` is left out at the top.
export function answerCanonical(v, skip = null) {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") { if (!Number.isSafeInteger(v) || Object.is(v, -0)) throw new Bad("a number in the answer is not a whole number within 2^53 - 1"); return String(v); }
  if (typeof v === "string") { if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v)) throw new Bad("a text in the answer holds a lone surrogate"); return JSON.stringify(v); }
  if (Array.isArray(v)) return "[" + v.map((x) => answerCanonical(x)).join(",") + "]";
  const names = Object.keys(v).filter((k) => k !== skip).sort();
  for (const k of names) if (!/^[ -~]*$/.test(k)) throw new Bad("a member name in the answer is not printable ASCII");
  return "{" + names.map((k) => JSON.stringify(k) + ":" + answerCanonical(v[k])).join(",") + "}";
}

const strictlyUp = (li) => li.every((x, i) => i === 0 || x > li[i - 1]);
const inOrder = (rc, all) => { const want = all.filter((x) => rc.includes(x)); return rc.length === want.length && rc.every((x, i) => x === want[i]); };

function shapeCommon(a) {
  line(a.tool, "tool", TOOL_MAX);
  if (!isoSecond(a.observed_at)) throw new Bad("observed_at must be YYYY-MM-DDTHH:MM:SSZ");
  if (a.observed_at.slice(0, 10) < a.day) throw new Bad("observed_at cannot be before the day");
  if (!Array.isArray(a.limits) || a.limits.length < 1 || a.limits.length > LIMITS_MAX) throw new Bad("limits must be a list of 1 to " + LIMITS_MAX + " lines");
  for (const x of a.limits) line(x, "each limit");
}
function shapeV0(a) {
  if (!sameKeys(a, ANSWER_KEYS)) throw new Bad("the answer must carry exactly the members " + ANSWER_KEYS.join(", "));
  if (a.kind !== "furui-day" && a.kind !== "tooshi-day") throw new Bad("kind must be furui-day or tooshi-day");
  if (!realDay(a.day)) throw new Bad("day must be a real YYYY-MM-DD");
  if (!isHex(a.day_sha256)) throw new Bad("day_sha256 must be 64 lower-case hex");
  const li = a.leaf_index, rc = a.recomputed;
  if (!Array.isArray(rc) || rc.length < 1 || !rc.every((x) => typeof x === "string") || new Set(rc).size !== rc.length) throw new Bad("recomputed must be a non-empty list of distinct strings");
  if (a.kind === "furui-day") {
    if (!isInt(a.n, 1)) throw new Bad("furui-day: n must be an integer >= 1");
    if (!isHex(a.root)) throw new Bad("furui-day: root must be 64 lower-case hex");
    if (!Array.isArray(li) || li.length < 1 || !li.every((i) => isInt(i, 0)) || !strictlyUp(li) || li[li.length - 1] >= a.n) throw new Bad("furui-day: leaf_index must be a non-empty strictly increasing list of leaves < n");
    if (!inOrder(rc, FURUI_STEPS)) throw new Bad("furui-day: recomputed takes the step names " + FURUI_STEPS.join(", ") + ", in this order");
  } else {
    if (a.n !== null || a.root !== null || !Array.isArray(li) || li.length !== 0) throw new Bad("tooshi-day: n and root are null and leaf_index is []");
    if (rc[0] !== "day_view" || !rc.every((x) => /^(?:day_view|[0-9][0-9a-z_]{0,63})$/.test(x)) || !strictlyUp(rc.slice(1))) throw new Bad("tooshi-day: recomputed starts with day_view, then the check ids the run made, sorted");
  }
  shapeCommon(a);
  return "match";
}
function shapeV02(a) {
  if (!sameKeys(a, ANSWER_KEYS_V02)) throw new Bad("the answer must carry exactly the members " + ANSWER_KEYS_V02.join(", "));
  if (a.kind !== "furui-day") throw new Bad("a v0.2 answer has kind furui-day");
  if (!realDay(a.day)) throw new Bad("day must be a real YYYY-MM-DD");
  if (!RUNNERS.includes(a.runner_id)) throw new Bad("runner_id must be one of " + RUNNERS.join(", "));
  if (!OUTCOMES.includes(a.outcome)) throw new Bad("outcome must be one of " + OUTCOMES.join(", "));
  const match = a.outcome === "match", li = a.leaf_index, rc = a.recomputed, f = a.failures, im = a.implementation, lh = a.ledger_head;
  if (!isHex(a.day_sha256)) throw new Bad("a record commits to day_sha256, so the answer it carries must name it (64 lower-case hex)");
  if (!(a.root === null || isHex(a.root))) throw new Bad("root must be 64 lower-case hex or null");
  if (!(a.n === null || isInt(a.n, 1))) throw new Bad("n must be an integer >= 1 or null");
  if (match && (a.root === null || a.n === null)) throw new Bad("a match names day_sha256, root and n");
  if (!Array.isArray(li) || !li.every((i) => isInt(i, 0)) || !strictlyUp(li) || (li.length && (a.n === null || li[li.length - 1] >= a.n))) throw new Bad("leaf_index must be a strictly increasing list of leaves < n");
  if (!Array.isArray(rc) || !inOrder(rc, FURUI_STEPS)) throw new Bad("recomputed takes the step names " + FURUI_STEPS.join(", ") + ", in this order");
  if (match && (!li.length || !rc.length)) throw new Bad("a match lists the leaves and the steps it recomputed");
  if (!Array.isArray(f) || f.length > FAILURES_MAX) throw new Bad("failures must be a list of at most " + FAILURES_MAX);
  for (const x of f) {
    if (!isObj(x) || !sameKeys(x, ["detail", "leaf", "step"])) throw new Bad("each failure is exactly {leaf, step, detail}");
    if (!(x.leaf === null || isInt(x.leaf, 0)) || !FAILURE_STEPS.includes(x.step)) throw new Bad("a failure names a leaf index or null and a step of " + FAILURE_STEPS.join(", "));
    line(x.detail, "failure detail", DETAIL_MAX);
  }
  if (match === f.some((x) => x.step !== "ledger_head")) throw new Bad("a match carries no failure but ledger_head ones; a mismatch or incomplete names at least one other");
  if (!isObj(im) || !sameKeys(im, ["name", "origin", "sha256", "version"]) || !["operator-kit", "own"].includes(im.origin)
      || typeof im.name !== "string" || !/^[a-z0-9-]{1,40}$/.test(im.name) || typeof im.version !== "string" || !/^[0-9.]{1,20}$/.test(im.version) || !isHex(im.sha256))
    throw new Bad("implementation must be exactly {origin: operator-kit|own, name [a-z0-9-]{1,40}, version [0-9.]{1,20}, sha256 64 hex}");
  if (lh !== null && !(isObj(lh) && sameKeys(lh, ["head", "n", "observed_at"]) && isInt(lh.n, 1, HEAD_N_MAX) && isHex(lh.head) && isoSecond(lh.observed_at)))
    throw new Bad("ledger_head must be null or exactly {n 1..10^9, head 64 hex, observed_at YYYY-MM-DDTHH:MM:SSZ}");
  shapeCommon(a);
  return a.outcome;
}
export function answerShape(a) {   // -> the outcome; throws with the first problem
  if (!isObj(a)) throw new Bad("the answer must be a JSON object");
  if (a.schema === ANSWER_V0) return shapeV0(a);
  if (a.schema === ANSWER_V02) return shapeV02(a);
  throw new Bad("schema must be " + ANSWER_V0 + " or " + ANSWER_V02);
}

const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64Of = (u8) => btoa(String.fromCharCode(...u8));
export async function keyIdOf(pubB64) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", b64ToBytes(pubB64)));
  return "ed25519:" + [...d.slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// The first number in a JSON text that is not written as a plain whole number (3.0, 3e0, -0, 1.5), or null. JSON.parse reads
// 3.0 and 3 alike, and so does the canonical form made from what it read; a reader that keeps whole numbers and fractions
// apart, as Python does, reads a fraction, which an answer may not hold. So the text decides, not the value.
export function notPlainInteger(text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) { i++; while (i < text.length && text.charCodeAt(i) !== 34) i += text.charCodeAt(i) === 92 ? 2 : 1; continue; }
    if (c !== 45 && (c < 48 || c > 57)) continue;
    let e = i + 1;
    while (e < text.length && /[0-9+\-.eE]/.test(text[e])) e++;
    const tok = text.slice(i, e);
    if (!/^(?:0|-?[1-9][0-9]*)$/.test(tok)) return tok.slice(0, 40);
    i = e - 1;
  }
  return null;
}

// record: the parsed jidec-path-v1 record and text: the bytes it was parsed from; pubB64: the key that signed it and that its key_url serves, or null when the
// record is unsigned or names no key_url; nowMs: the receipt time.
export async function carriedAnswer(record, { text, pubB64 = null, nowMs = Date.now() } = {}) {
  if (!Object.hasOwn(record, "answer")) return { present: false };
  const a = record.answer, no = (step, why) => ({ present: true, ok: false, step, why });
  if (!isObj(a) || (a.schema !== ANSWER_V0 && a.schema !== ANSWER_V02))
    return no("schema", "the member answer carries a signed witness answer: an object whose schema is " + ANSWER_V0 + " or " + ANSWER_V02);
  if (record.mode !== "commitment") return no("record", "a record that carries an answer has mode commitment");
  const w = record.witness;
  if (!pubB64 || typeof w.key_url !== "string") return no("record", "a record that carries an answer is signed and names witness.key_url, so that it can be told whose answer it is");
  const aw = a.witness;
  if (!isObj(aw) || !sameKeys(aw, ["key_id", "key_url", "name"])) return no("witness", "answer.witness must be exactly {name, key_id, key_url}");
  if (aw.key_url !== w.key_url || aw.name !== w.name)
    return no("witness", "the answer names another witness than the record that carries it: witness.name and witness.key_url must be the same in both. A record files the answer of the witness that signed it, not somebody else's");
  const s = a.signature;
  if (!isObj(s) || !sameKeys(s, ["alg", "key_id", "sig"]) || s.alg !== "ed25519") return no("key", "answer.signature must be exactly {alg: ed25519, key_id, sig}");
  const kid = await keyIdOf(pubB64);
  if (aw.key_id !== kid || s.key_id !== kid)
    return no("key", "the answer is signed under another key (" + String(aw.key_id).slice(0, 40) + ") than the one that signed the record and is served now (" + kid + "); after a change of key, sign the answer again");
  const odd = typeof text === "string" ? notPlainInteger(text) : "(the text was not given)";
  if (odd !== null) return no("text", "a record that carries an answer writes every number as a plain whole number, without a point, an exponent or a minus zero: " + odd);
  let outcome;
  try { line(aw.name, "witness.name", NAME_MAX); outcome = answerShape(a); } catch (e) { if (!(e instanceof Bad)) throw e; return no("shape", e.message); }
  if (record.commitment !== a.day_sha256) return no("about", "the record commits to another digest than the day_sha256 of the answer it carries");
  let u; try { u = new URL(record.base); } catch (_e) { return no("about", "base must be the URL of the day record the answer is about"); }
  const last = u.pathname.split("/").pop();
  const wantLast = a.kind === "furui-day" ? a.day_sha256 : a.day + ".json";
  if (u.search || u.hash || record.base.includes("?") || record.base.includes("#") || last !== wantLast || record.purpose !== a.kind + "-v0: " + a.day)
    return no("about", "base is the URL of the day record, without query or fragment, ending in " + wantLast + ", and purpose is \"" + a.kind + "-v0: " + a.day + "\"");
  // the shape lets 99:99:99 through, as the helper does; a time that is no time compares as neither later nor earlier, so ask for "not later"
  if (!(Date.parse(a.observed_at) <= nowMs + CLOCK_SKEW_S * 1000)) return no("time", "observed_at is later than the time this record arrived, or is no time of day");
  if (!/^[A-Za-z0-9+/]{86}==$/.test(typeof s.sig === "string" ? s.sig : "")) return no("signature", "answer.signature.sig must be 88 characters of base64 (64 bytes)");
  const sig = b64ToBytes(s.sig), raw = b64ToBytes(pubB64);
  let good = false;
  try {
    const pre = new TextEncoder().encode(a.schema + "\n" + answerCanonical(a, "signature"));
    if (b64Of(sig) === s.sig && ed25519PointOk(raw)) {
      const key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
      good = await crypto.subtle.verify({ name: "Ed25519" }, key, sig, pre);
    }
  } catch (e) { if (e instanceof Bad) return no("shape", e.message); throw e; }
  if (!good) return no("signature", "the signature of the answer does not verify over its canonical form");
  return { present: true, ok: true, day_sha256: a.day_sha256, outcome, schema: a.schema };
}
