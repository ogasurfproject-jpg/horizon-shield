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

// The bytes a file holds, after the checks above (throws UnreadableFile). syntax is "text" for one JSON text, "lines" for
// that or JSON lines, "bytes" for a file whose syntax the command looks at itself.
export function readCheckedBytes(path, syntax = "text") {
  let b;
  try { b = readFileSync(path); } catch (e) { throw new UnreadableFile(String(path), "no_file", cannotOpen(path)); }
  const s = sniff(b) || (syntax === "bytes" ? null : jsonForm(b, syntax === "lines"));
  if (s) throw new UnreadableFile(String(path), s[0], s[1]);
  return b;
}

// The text of a JSON file: its bytes decoded as UTF-8, exactly, after the check.
export function readTextFile(path) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readCheckedBytes(path));
}

// A JSON file: readTextFile, then parse (JSON.parse unless the command has its own strict parser).
export function readJsonFile(path, parse = JSON.parse) {
  return parse(readTextFile(path));
}

// The two lines a command prints for UnreadableFile; returns UNREADABLE_EXIT. Anything else is thrown on.
export function reportUnreadable(prog, e) {
  if (!(e instanceof UnreadableFile)) throw e;
  process.stderr.write(prog + ": " + e.message + "\n" + prog + ": fix: " + e.fix + "\n");
  return UNREADABLE_EXIT;
}
