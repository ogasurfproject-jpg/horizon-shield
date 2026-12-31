// one_reading.js (0.4.26, 2026-12-29)
//
// Whether a JSON text that somebody else wrote can be read one way only. The gate says "valid", "verifies",
// "reproduced" or "allowed" about other people's cards, key sets, consent files, records and event content. It may
// say so only of bytes that every reader reads the same way. When JSON.parse reads a text one way and another
// reader reads it another way, the answer the gate gives is an answer about one reading, and the person who
// relies on it may hold the other.
//
// The rules are the ones nenrin-verify uses to refuse a file (workers/hs-ledger/nenrin/sdk/read_json_file.mjs and
// sdk-python/src/nenrin_verify/read_json_file.py), applied to the text after it has already parsed as JSON:
//   too_deep        brackets outside strings more than 200 deep (parsers stop at different depths)
//   repeated_name   one object names a member twice (JSON.parse keeps the last, other parsers keep the first)
//   long_number     a number with more than 640 digits in a row (Python reads up to its own limit, JavaScript reads
//                   any length)
// and one more that read_json_file does not need, because the gate goes on to canonicalize what it read:
//   not_finite      a number that does not fit in a double, such as 1e999. JSON.parse reads Infinity, which every
//                   canonical form here writes as null, so a hash or signature over the null would match.
// tokens, tooDeep, repeatedName, repeatedForm and longNumber are the functions of read_json_file.mjs, unchanged.
//
// Where the gate says "valid", "reproduced" or "matches" it asks one thing more (exactProblem):
//   rounded_number  a number whose double is written back as another value, such as 9007199254740993. JavaScript
//                   reads ...992 and hashes that; a language with whole numbers of any size reads ...993. So two
//                   texts that say different numbers would both "match" one hash.
//
// A member named __proto__ is a separate matter: JSON.parse keeps it as a member, but code that copies members
// with out[k] = v or Object.assign drops it, so two readers in the same language see two objects.

export const MAX_DEPTH = 200;
export const MAX_DIGITS = 640;
export const NOT_ONE_READING = "cannot be read the same way by every reader";
export const PROTO_NAME = "__proto__";
export const PROTO_CARD_REASON = "a member named __proto__: this card cannot be read the same way by every reader";

function* tokens(text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) {
      const from = i++;
      while (i < text.length && text.charCodeAt(i) !== 34) i += text.charCodeAt(i) === 92 ? 2 : 1;
      yield text.slice(from, i + 1);
    } else if (c === 123 || c === 125 || c === 91 || c === 93 || c === 44) yield text[i];
  }
}

export function tooDeep(text) {
  let depth = 0;
  for (const t of tokens(text)) {
    if (t === "{" || t === "[") { if (++depth > MAX_DEPTH) return true; } else if (t === "}" || t === "]") depth--;
  }
  return false;
}

export function repeatedName(text) {
  const open = [];
  for (const t of tokens(text)) {
    const top = open.length ? open[open.length - 1] : null;
    if (t === "{") open.push({ names: new Set(), next: true });
    else if (t === "[") open.push(null);
    else if (t === "}" || t === "]") open.pop();
    else if (top === null) continue;
    else if (t === ",") top.next = true;
    else if (top.next) {
      const name = JSON.parse(t);
      if (top.names.has(name)) return name;
      top.names.add(name);
      top.next = false;
    }
  }
  return null;
}

export function repeatedForm(name) {
  return "one object in it has two members " + (/^[ !#-[\]-~]{1,64}$/.test(name) ? 'named "' + name + '"' : "of one name")
    + ", and another program may read the other one";
}

export function longNumber(text) {
  let run = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 48 && c <= 57) { if (++run > MAX_DIGITS) return true; continue; }
    run = 0;
    if (c === 34) for (i++; i < text.length && text.charCodeAt(i) !== 34;) i += text.charCodeAt(i) === 92 ? 2 : 1;
  }
  return false;
}

// The first number literal outside strings that does not fit in a double, or null.
export function nonFiniteNumber(text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) { for (i++; i < text.length && text.charCodeAt(i) !== 34;) i += text.charCodeAt(i) === 92 ? 2 : 1; continue; }
    if (c === 45 || (c >= 48 && c <= 57)) {
      let j = i;
      while (j < text.length && /[-+.eE0-9]/.test(text[j])) j++;
      const lit = text.slice(i, j);
      if (!Number.isFinite(Number(lit))) return lit;
      i = j - 1;
    }
  }
  return null;
}

// The exact value of a JSON number literal, as text: sign, digits without zeros at either end, power of ten.
function exactValue(lit) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(lit);
  if (!m) return lit;
  const all = (m[2] + (m[3] || "")).replace(/^0+/, "");
  if (!all) return "0";                       // -0 and 0 are one value, and RFC 8785 writes both as 0
  const digits = all.replace(/0+$/, "");
  return m[1] + digits + "e" + (Number(m[4] || 0) - (m[3] || "").length + all.length - digits.length);
}

// The first number literal outside strings that is another value than the one its double is written back as, or null.
export function roundedNumber(text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) { for (i++; i < text.length && text.charCodeAt(i) !== 34;) i += text.charCodeAt(i) === 92 ? 2 : 1; continue; }
    if (c === 45 || (c >= 48 && c <= 57)) {
      let j = i;
      while (j < text.length && /[-+.eE0-9]/.test(text[j])) j++;
      const lit = text.slice(i, j);
      if (exactValue(lit) !== exactValue(String(Number(lit)))) return lit;
      i = j - 1;
    }
  }
  return null;
}

// null when the text (already accepted by JSON.parse) reads one way, else { kind, form }.
export function readingProblem(text) {
  if (typeof text !== "string") return null;
  if (tooDeep(text)) return { kind: "too_deep", form: "it is nested more than " + MAX_DEPTH + " deep" };
  const name = repeatedName(text);
  if (name !== null) return { kind: "repeated_name", form: repeatedForm(name) };
  if (longNumber(text)) return { kind: "long_number", form: "it holds a number with more than " + MAX_DIGITS + " digits in a row, which not every program reads" };
  const nf = nonFiniteNumber(text);
  if (nf !== null) return { kind: "not_finite", form: "it holds the number " + (nf.length > 24 ? nf.slice(0, 24) + "..." : nf) + ", which does not fit in a double, so one program reads infinity and another refuses it" };
  return null;
}

// readingProblem, and for the places that go on to say "valid", "reproduced" or "matches": no number may be rounded.
export function exactProblem(text) {
  const p = readingProblem(text);
  if (p || typeof text !== "string") return p;
  const r = roundedNumber(text);
  if (r === null) return null;
  const cut = (s) => s.length > 40 ? s.slice(0, 40) + "..." : s;
  return { kind: "rounded_number", form: "it holds the number " + cut(r) + ", which a double turns into " + cut(String(Number(r))) + ", so one reader has one value and another reader the other" };
}

// The words for a refusal: "<what> cannot be read the same way by every reader: <form>".
export function notOneReading(what, problem) {
  return what + " " + NOT_ONE_READING + ": " + problem.form;
}

// The path of the first member named __proto__ in a parsed value, or null. Depth is bounded by the caller's
// readingProblem check; the walk stops at MAX_DEPTH anyway.
export function protoMemberPath(v, path = "", depth = 0) {
  if (!v || typeof v !== "object" || depth > MAX_DEPTH) return null;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const r = protoMemberPath(v[i], path + "[" + i + "]", depth + 1); if (r) return r; }
    return null;
  }
  for (const k of Object.keys(v)) {
    if (k === PROTO_NAME) return path + "/" + k;
    const r = protoMemberPath(v[k], path + "/" + k, depth + 1);
    if (r) return r;
  }
  return null;
}

// Copy members without losing one named __proto__: defineProperty makes an own member whatever its name.
export function setOwn(o, k, v) {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  return o;
}
export function copyWithout(obj, skip) {
  return Object.fromEntries(Object.keys(obj).filter((k) => !skip.includes(k)).map((k) => [k, obj[k]]));
}
