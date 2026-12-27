// Canonical JSON and hashing shared by the engine, the worker and the tests.
// Keys are sorted at every level by UTF-16 code units (RFC 8785 section 3.2.3), no spaces, UTF-8.
// The text is written member by member. Sorting the keys into a new object and calling JSON.stringify on it is not
// the same: a JavaScript object lists names that look like array indices ("2", "10") first and in number order,
// whatever order they were added in, so "2" would come before "10".
// For the values the reports use (ASCII names, strings, integers and short decimals) this matches Python's
// json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False). sort_keys orders by code points, which
// differs from UTF-16 code units only between a name with a character above U+FFFF and one with U+E000 to U+FFFF.

export function canon(value) {
  if (Array.isArray(value)) return "[" + value.map((x) => (skipped(x) ? "null" : canon(x))).join(",") + "]";
  if (value && typeof value === "object") {
    const members = [];
    for (const k of Object.keys(value).sort()) {
      if (skipped(value[k])) continue;
      members.push(JSON.stringify(k) + ":" + canon(value[k]));
    }
    return "{" + members.join(",") + "}";
  }
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("non-finite number in canonical JSON");
  return JSON.stringify(value);
}

// What JSON.stringify leaves out of an object and writes as null in an array.
function skipped(v) {
  return v === undefined || typeof v === "function" || typeof v === "symbol";
}

export async function sha256Hex(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function round(x, digits = 0) {
  const f = 10 ** digits;
  return Math.round((x + Number.EPSILON) * f) / f;
}
