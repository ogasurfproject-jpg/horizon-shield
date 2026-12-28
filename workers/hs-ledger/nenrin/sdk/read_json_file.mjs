// read_json_file.mjs : the one way every nenrin-verify command reads a file it was given (nenrin-verify 0.12.0).
//
// A file is read when its bytes are one JSON text in UTF-8 with no byte order mark and no NUL byte. Anything else is
// refused before a single check runs: a file that is not there, that is empty or that was cut short, UTF-8 with a BOM
// (RFC 8259 section 8.1: a writer must not add one; a reader may ignore it, but these tools bind bytes, so they do
// not), UTF-16 or UTF-32 with or without a BOM (Windows PowerShell 5.1 writes UTF-16LE with > and Out-File), and bytes
// that are not UTF-8 (a legacy code page; PowerShell 5.1 Set-Content).
// Nothing is converted: reading UTF-16 as if it were UTF-8 text would check other bytes than the file's, and the
// sha256 a report gives for its input would not be the file's.
//
// A file in which one object names a member twice is refused as well (0.13.0). JSON.parse keeps the last of the two and
// says nothing, other parsers keep the first, so such a file is two records: a person or another program may read the
// one that was not checked. So is a file nested more than 200 deep, which some parsers read and others do not. One command
// reads such a record on: nenrin-agreement-verify, whose verdict on it is duplicate_json_key, or what the record earns.
//
// A number with more than 640 digits in a row is refused by every command (0.13.0). Python reads an integer of up to 4,300
// digits, or of as few as 640 where PYTHONINTMAXSTRDIGITS says so, and JavaScript reads it at any length, so one file had
// two answers. Digits inside a string or a name are text and are read.
//
// A refusal is the exception UnreadableFile. A command turns it into two lines on stderr and exit code 4
// (UNREADABLE_EXIT): 0 and 1 are the verdicts, 2 is a usage error (and agreement-verify's "incomplete"), 3 is
// furui's not_yet, so 4 means "could not read the file; nothing was checked" in every command.
// The Python package has the same function, nenrin_verify/read_json_file.py (PyPI nenrin-verify 0.13.0); the two print
// the same lines.
//
// The fix lines name PowerShell commands. The workflow byte-boundary-windows.yml runs each of them as printed, on
// windows-latest, with Windows PowerShell 5.1 and with PowerShell 7, and compares the bytes they write.
import { readFileSync, statSync } from "node:fs";

export const UNREADABLE_EXIT = 4;

const IN_OUT = 'where in.json is this file: [IO.File]::WriteAllText("$PWD\\out.json", [IO.File]::ReadAllText("$PWD\\in.json"%s))';
const FIX = {
  utf8_bom: "save it as UTF-8 without a BOM (Windows PowerShell 5.1 adds one with -Encoding utf8). In PowerShell, " + IN_OUT.replace("%s", ""),
  utf16_bom: "save it as UTF-8 without a BOM (Windows PowerShell 5.1 writes UTF-16 with > and Out-File). In PowerShell, " + IN_OUT.replace("%s", ""),
  utf32_bom: "save it as UTF-8 without a BOM. In PowerShell, " + IN_OUT.replace("%s", ""),
  utf16le: "save it as UTF-8 without a BOM. In PowerShell, " + IN_OUT.replace("%s", ", [Text.Encoding]::Unicode"),
  utf16be: "save it as UTF-8 without a BOM. In PowerShell, " + IN_OUT.replace("%s", ", [Text.Encoding]::BigEndianUnicode"),
  not_utf8: "save it as UTF-8 without a BOM; it may be in a legacy code page (Windows PowerShell 5.1 Set-Content writes one). In Windows PowerShell 5.1, " + IN_OUT.replace("%s", ", [Text.Encoding]::Default"),
  nul: "save it as UTF-8 text; JSON never holds a NUL byte.",
  no_file: "check the path.",
  empty: "the program that was to write it may have stopped early; write it again.",
  not_json: "it may be cut short, or it may be another file than the one you meant; write it again as one JSON text.",
  repeated_name: "write each member once; ask whoever made the file which of the two is meant.",
  too_deep: "a record is nested a few levels deep, so this may be another file than the one you meant.",
  long_number: "write the number with the digits it needs; ask whoever made the file what it is.",
};

export class UnreadableFile extends Error {
  constructor(path, kind, form) {
    super("could not read " + path + ": " + form + ". Nothing was checked.");
    this.name = "UnreadableFile";
    this.code = "unreadable_file";
    this.path = path;
    this.kind = kind;
    this.form = form;
    this.fix = FIX[kind];
  }
}

// The offset of the first byte that does not start a well-formed UTF-8 sequence (the same rules as Python's strict
// utf-8 codec and TextDecoder with fatal: no overlong forms, no surrogates, nothing past U+10FFFF), or -1.
export function firstBadUtf8(b) {
  const n = b.length;
  const cont = (i, lo = 0x80, hi = 0xbf) => i < n && b[i] >= lo && b[i] <= hi;
  for (let i = 0; i < n;) {
    const c = b[i];
    if (c < 0x80) { i += 1; continue; }
    if (c >= 0xc2 && c <= 0xdf) { if (!cont(i + 1)) return i; i += 2; continue; }
    if (c >= 0xe0 && c <= 0xef) {
      const lo = c === 0xe0 ? 0xa0 : 0x80, hi = c === 0xed ? 0x9f : 0xbf;
      if (!cont(i + 1, lo, hi) || !cont(i + 2)) return i;
      i += 3; continue;
    }
    if (c >= 0xf0 && c <= 0xf4) {
      const lo = c === 0xf0 ? 0x90 : 0x80, hi = c === 0xf4 ? 0x8f : 0xbf;
      if (!cont(i + 1, lo, hi) || !cont(i + 2) || !cont(i + 3)) return i;
      i += 4; continue;
    }
    return i;
  }
  return -1;
}

const hex2 = (x) => "0x" + x.toString(16).toUpperCase().padStart(2, "0");

// null when the bytes are readable, else [kind, form] naming what was seen.
export function sniff(b) {
  const at = (...xs) => b.length >= xs.length && xs.every((x, i) => b[i] === x);
  if (at(0xef, 0xbb, 0xbf)) return ["utf8_bom", "it is UTF-8 with a byte order mark (EF BB BF), not UTF-8 without one"];
  if (at(0xff, 0xfe, 0x00, 0x00)) return ["utf32_bom", "it is UTF-32LE with a byte order mark (FF FE 00 00), not UTF-8"];
  if (at(0x00, 0x00, 0xfe, 0xff)) return ["utf32_bom", "it is UTF-32BE with a byte order mark (00 00 FE FF), not UTF-8"];
  if (at(0xff, 0xfe)) return ["utf16_bom", "it is UTF-16LE with a byte order mark (FF FE), not UTF-8"];
  if (at(0xfe, 0xff)) return ["utf16_bom", "it is UTF-16BE with a byte order mark (FE FF), not UTF-8"];
  const z = b.indexOf(0);
  if (z >= 0) {
    if (b.length >= 2 && b[0] !== 0 && b[1] === 0) return ["utf16le", "it looks like UTF-16LE without a byte order mark (a NUL after the first byte), not UTF-8"];
    if (b.length >= 2 && b[0] === 0 && b[1] !== 0) return ["utf16be", "it looks like UTF-16BE without a byte order mark (a NUL before the first character), not UTF-8"];
    return ["nul", "it holds a NUL byte at offset " + z + ", which UTF-8 text never does"];
  }
  const bad = firstBadUtf8(b);
  if (bad >= 0) return ["not_utf8", "it is not UTF-8: byte " + hex2(b[bad]) + " at offset " + bad + " does not start a UTF-8 sequence"];
  return null;
}

// null when readable bytes hold one JSON text, else [kind, form]. Only the syntax is looked at: what a command thinks of
// a repeated member name or a large number is the command's own check, and its own answer.
// With lines = true, JSON lines are readable as well when the first line is a JSON text.
export function jsonForm(b, lines = false) {
  if (b.length === 0) return ["empty", "it is empty"];
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
  for (const t of lines ? [text, text.split("\n", 1)[0]] : [text]) {
    try { JSON.parse(t); return null; } catch (e) { if (!(e instanceof SyntaxError)) return null; }
  }
  return ["not_json", "it is UTF-8 text but not JSON"];
}

// What to say of a path that could not be opened, in the same words on every system.
function cannotOpen(path) {
  let st;
  try { st = statSync(path); } catch (e) { return e && e.code === "ENOENT" ? "there is no such file" : "it could not be opened"; }
  return st.isDirectory() ? "it is a directory" : "it could not be opened";
}

// The strings of a JSON text, with their quotes, and { } [ ] and the comma, in the order of the text. A string that never
// ends runs to the end of the text. Not a regular expression: one that skips a string's escapes uses V8's stack for each.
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

// Whether brackets outside strings are ever more than MAX_DEPTH deep. Counted before parsing, because how deep a parser
// gets depends on the parser: Python's stops near 1,000, Go's encoding/json at 10,000, and JSON.parse at none.
export const MAX_DEPTH = 200;
export function tooDeep(text) {
  let depth = 0;
  for (const t of tokens(text)) {
    if (t === "{" || t === "[") { if (++depth > MAX_DEPTH) return true; } else if (t === "}" || t === "]") depth--;
  }
  return false;
}

// The first member name, in the order of the text, that one object of a JSON text holds twice, or null. Names are
// compared as they are read: "\\u0061" is "a".
export function repeatedName(text) {
  const open = [];   // for each open object the names so far and whether a name comes next; for an array null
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

// The words for it. A name is printed only when it is short and plain.
export function repeatedForm(name) {
  return "one object in it has two members " + (/^[ !#-[\]-~]{1,64}$/.test(name) ? 'named "' + name + '"' : "of one name")
    + ", and another program may read the other one";
}

// Whether a JSON text holds a number with more than MAX_DIGITS digits in a row. 640 is the lowest limit a Python can be given
// for the integers it reads (sys.int_info.str_digits_check_threshold), so up to there every Python reads them.
export const MAX_DIGITS = 640;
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

const isJson = (t) => { try { JSON.parse(t); return true; } catch (e) { return false; } };
const blank = (t) => /^[ \t\r]*$/.test(t);

// What is wrong with a text that one program should read as another does, [kind, form], or null.
function oneReading(text, lines) {
  if (tooDeep(text)) return ["too_deep", "it is nested more than " + MAX_DEPTH + " deep"];
  if (lines && !isJson(text)) {
    const all = text.split("\n");
    for (let i = 0; i < all.length; i++) {
      if (blank(all[i])) continue;
      if (!isJson(all[i])) return ["not_json", "it is UTF-8 text but not JSON" + (i ? ": line " + (i + 1) + " is not a JSON text" : "")];
      const name = repeatedName(all[i]);
      if (name !== null) return ["repeated_name", repeatedForm(name)];
    }
    return null;
  }
  if (!isJson(text)) return null;   // jsonForm says so
  const name = repeatedName(text);
  return name === null ? null : ["repeated_name", repeatedForm(name)];
}

// The bytes a file holds, after the checks above (throws UnreadableFile). syntax is "text" for one JSON text, "lines" for
// that or JSON lines, "bytes" for a file whose syntax the command looks at itself. once = false is for
// nenrin-agreement-verify, which has its own answer for a member named twice.
export function readCheckedBytes(path, syntax = "text", once = true) {
  let b;
  try { b = readFileSync(path); } catch (e) { throw new UnreadableFile(String(path), "no_file", cannotOpen(path)); }
  let s = sniff(b);
  if (!s && syntax !== "bytes") {
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
    if (once && b.length) s = oneReading(text, syntax === "lines");
    s = s || jsonForm(b, syntax === "lines");
    if (!s && longNumber(text)) s = ["long_number", "it holds a number with more than " + MAX_DIGITS + " digits in a row, which not every program reads"];
  }
  if (s) throw new UnreadableFile(String(path), s[0], s[1]);
  return b;
}

// The text of a JSON file: its bytes decoded as UTF-8, exactly, after the check.
export function readTextFile(path, once = true) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readCheckedBytes(path, "text", once));
}

// A JSON file: readTextFile, then parse (JSON.parse unless the command has its own strict parser).
export function readJsonFile(path, parse = JSON.parse, once = true) {
  return parse(readTextFile(path, once));
}

// The two lines a command prints for UnreadableFile; returns UNREADABLE_EXIT. Anything else is thrown on.
export function reportUnreadable(prog, e) {
  if (!(e instanceof UnreadableFile)) throw e;
  process.stderr.write(prog + ": " + e.message + "\n" + prog + ": fix: " + e.fix + "\n");
  return UNREADABLE_EXIT;
}

// Ends a command once everything it printed has been taken. process.exit() alone drops what a pipe has not taken yet: a report
// of more than 64 KB was cut off there when it went to another program, and the exit code said nothing of it.
export async function leaveWith(code) {
  process.stdout.on("error", () => process.exit(code));   // the other program has closed the pipe
  await new Promise((taken) => process.stdout.write("", taken));
  process.exit(code);
}
