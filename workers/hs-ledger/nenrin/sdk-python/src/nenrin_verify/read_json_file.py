"""The one way every nenrin-verify command reads a file it was given (nenrin-verify 0.13.0).

A file is read when its bytes are one JSON text in UTF-8 with no byte order mark and no NUL byte. Anything else is refused
before a single check runs: a file that is not there, that is empty or that was cut short, UTF-8 with a BOM (RFC 8259
section 8.1: a writer must not add one; a reader may ignore it, but these tools bind bytes, so they do not), UTF-16 or
UTF-32 with or without a BOM (Windows PowerShell 5.1 writes UTF-16LE with > and Out-File), and bytes that are not UTF-8
(a legacy code page; PowerShell 5.1 Set-Content). Nothing is converted: reading UTF-16 as if it were UTF-8 text would
check other bytes than the file's.

json.loads(bytes) would read UTF-16 and UTF-32 and drop a UTF-8 BOM by itself; this module never hands it bytes.

A refusal is the exception UnreadableFile. A command turns it into two lines on stderr and exit code 4 (UNREADABLE_EXIT):
0 and 1 are the verdicts, 2 is a usage error, 3 is furui's not_yet, so 4 means "could not read the file; nothing was
checked" in every command. The JavaScript twin is sdk/read_json_file.mjs in npm nenrin-verify 0.12.0; the two print the
same lines.

The fix lines name PowerShell commands. The workflow byte-boundary-windows.yml runs each of them as printed, on
windows-latest, with Windows PowerShell 5.1 and with PowerShell 7, and compares the bytes they write.
"""
import json
import os
import sys

# ---- read_json_file block: begin. furui_witness.py and find_contributions.py carry this block byte for byte (ops/no_raw_file_read.mjs checks it) ----
UNREADABLE_EXIT = 4

_IN_OUT = 'where in.json is this file: [IO.File]::WriteAllText("$PWD\\out.json", [IO.File]::ReadAllText("$PWD\\in.json"%s))'
FIX = {
    "utf8_bom": "save it as UTF-8 without a BOM (Windows PowerShell 5.1 adds one with -Encoding utf8). In PowerShell, " + _IN_OUT % "",
    "utf16_bom": "save it as UTF-8 without a BOM (Windows PowerShell 5.1 writes UTF-16 with > and Out-File). In PowerShell, " + _IN_OUT % "",
    "utf32_bom": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % "",
    "utf16le": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % ", [Text.Encoding]::Unicode",
    "utf16be": "save it as UTF-8 without a BOM. In PowerShell, " + _IN_OUT % ", [Text.Encoding]::BigEndianUnicode",
    "not_utf8": "save it as UTF-8 without a BOM; it may be in a legacy code page (Windows PowerShell 5.1 Set-Content writes one). In Windows PowerShell 5.1, " + _IN_OUT % ", [Text.Encoding]::Default",
    "nul": "save it as UTF-8 text; JSON never holds a NUL byte.",
    "no_file": "check the path.",
    "empty": "the program that was to write it may have stopped early; write it again.",
    "not_json": "it may be cut short, or it may be another file than the one you meant; write it again as one JSON text.",
}


def sniff(b):
    """None when the bytes are readable, else (kind, form) naming what was seen."""
    b = bytes(b)
    if b.startswith(b"\xef\xbb\xbf"):
        return "utf8_bom", "it is UTF-8 with a byte order mark (EF BB BF), not UTF-8 without one"
    if b.startswith(b"\xff\xfe\x00\x00"):
        return "utf32_bom", "it is UTF-32LE with a byte order mark (FF FE 00 00), not UTF-8"
    if b.startswith(b"\x00\x00\xfe\xff"):
        return "utf32_bom", "it is UTF-32BE with a byte order mark (00 00 FE FF), not UTF-8"
    if b.startswith(b"\xff\xfe"):
        return "utf16_bom", "it is UTF-16LE with a byte order mark (FF FE), not UTF-8"
    if b.startswith(b"\xfe\xff"):
        return "utf16_bom", "it is UTF-16BE with a byte order mark (FE FF), not UTF-8"
    z = b.find(b"\x00")
    if z >= 0:
        if len(b) >= 2 and b[0] != 0 and b[1] == 0:
            return "utf16le", "it looks like UTF-16LE without a byte order mark (a NUL after the first byte), not UTF-8"
        if len(b) >= 2 and b[0] == 0 and b[1] != 0:
            return "utf16be", "it looks like UTF-16BE without a byte order mark (a NUL before the first character), not UTF-8"
        return "nul", "it holds a NUL byte at offset %d, which UTF-8 text never does" % z
    try:
        b.decode("utf-8")
    except UnicodeDecodeError as e:
        return "not_utf8", "it is not UTF-8: byte 0x%02X at offset %d does not start a UTF-8 sequence" % (b[e.start], e.start)
    return None


def json_form(b, lines=False):
    """None when readable bytes hold one JSON text, else (kind, form). Only the syntax is looked at: what a command thinks
    of a repeated member name or a large number is the command's own check, and its own answer. With lines=True, JSON
    lines are readable as well when the first line is a JSON text."""
    if not b:
        return "empty", "it is empty"

    def no(x):
        raise ValueError(x)   # NaN and Infinity are not JSON
    text = bytes(b).decode("utf-8")
    for t in (text, text.split("\n", 1)[0]) if lines else (text,):
        try:
            json.loads(t, parse_constant=no, parse_int=len, parse_float=len)
            return None
        except RecursionError:
            return None   # nested deeper than this Python reads: the command says so itself
        except ValueError:
            pass
    return "not_json", "it is UTF-8 text but not JSON"


def cannot_open(path):
    """What to say of a path that could not be opened, in the same words on every system."""
    if os.path.isdir(path):
        return "it is a directory"
    return "it could not be opened" if os.path.exists(path) else "there is no such file"


def refusal_lines(prog, path, kind, form):
    """The two lines a command prints on stderr for a refused file."""
    return "%s: could not read %s: %s. Nothing was checked.\n%s: fix: %s\n" % (prog, path, form, prog, FIX[kind])


# ---- read_json_file block: end ----


class UnreadableFile(Exception):
    """The file is not there, or its bytes are not one JSON text in UTF-8 without a BOM; nothing was checked."""

    code = "unreadable_file"

    def __init__(self, path, kind, form):
        self.path, self.kind, self.form, self.fix = str(path), kind, form, FIX[kind]
        super().__init__("could not read " + self.path + ": " + form + ". Nothing was checked.")


def read_checked_bytes(path, syntax="text"):
    """The bytes a file holds, after the checks (raises UnreadableFile). syntax is "text" for one JSON text, "lines" for
    that or JSON lines, "bytes" for a file whose syntax the command looks at itself."""
    try:
        with open(path, "rb") as f:
            b = f.read()
    except OSError:
        raise UnreadableFile(path, "no_file", cannot_open(path)) from None
    s = sniff(b) or (None if syntax == "bytes" else json_form(b, syntax == "lines"))
    if s:
        raise UnreadableFile(path, s[0], s[1])
    return b


def read_text_file(path):
    """The text of a JSON file: its bytes decoded as UTF-8, exactly, after the check."""
    return read_checked_bytes(path).decode("utf-8")


def read_json_file(path, loads=json.loads):
    """A JSON file: read_text_file, then loads (json.loads unless the command has its own parser). Never bytes to loads."""
    return loads(read_text_file(path))


def check_file(path, syntax="text"):
    """Raise UnreadableFile when path names a file that would be refused; for commands that read the file later
    with code that cannot change (the vendored agreement verifier, the MUSUBI modules)."""
    read_checked_bytes(path, syntax)


def report_unreadable(prog, e, stream=None):
    """The two lines a command prints for UnreadableFile; returns UNREADABLE_EXIT."""
    stream = stream or sys.stderr
    stream.write(refusal_lines(prog, e.path, e.kind, e.form))
    stream.flush()
    return UNREADABLE_EXIT
