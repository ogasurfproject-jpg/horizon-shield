package nenrinverify

// The one way every Go command reads a file it was given, as sdk/read_json_file.mjs and
// sdk-python/src/nenrin_verify/read_json_file.py: the bytes must be one JSON text in UTF-8 with no byte order mark
// and no NUL byte. Anything else (a file that is not there, is empty or was cut short, UTF-8 with a BOM, UTF-16 or UTF-32
// with or without a BOM, bytes that are not UTF-8) is refused before a single check runs, and nothing is converted. A
// command prints the two lines of Lines and exits UnreadableExit (4): 0 and 1 are the verdicts, 2 is a usage error, 3 is
// furui's not_yet. The texts are the JavaScript and Python ones, byte for byte. The fix lines name PowerShell commands;
// byte-boundary-windows.yml runs them on Windows PowerShell 5.1 and PowerShell 7.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"unicode/utf8"
)

// UnreadableExit is the exit code for a file that could not be read; nothing was checked.
const UnreadableExit = 4

const inOut = `where in.json is this file: [IO.File]::WriteAllText("$PWD\out.json", [IO.File]::ReadAllText("$PWD\in.json"%s))`

var unreadableFix = map[string]string{
	"utf8_bom":  "save it as UTF-8 without a BOM (Windows PowerShell 5.1 adds one with -Encoding utf8). In PowerShell, " + fmt.Sprintf(inOut, ""),
	"utf16_bom": "save it as UTF-8 without a BOM (Windows PowerShell 5.1 writes UTF-16 with > and Out-File). In PowerShell, " + fmt.Sprintf(inOut, ""),
	"utf32_bom": "save it as UTF-8 without a BOM. In PowerShell, " + fmt.Sprintf(inOut, ""),
	"utf16le":   "save it as UTF-8 without a BOM. In PowerShell, " + fmt.Sprintf(inOut, ", [Text.Encoding]::Unicode"),
	"utf16be":   "save it as UTF-8 without a BOM. In PowerShell, " + fmt.Sprintf(inOut, ", [Text.Encoding]::BigEndianUnicode"),
	"not_utf8":  "save it as UTF-8 without a BOM; it may be in a legacy code page (Windows PowerShell 5.1 Set-Content writes one). In Windows PowerShell 5.1, " + fmt.Sprintf(inOut, ", [Text.Encoding]::Default"),
	"nul":       "save it as UTF-8 text; JSON never holds a NUL byte.",
	"no_file":   "check the path.",
	"empty":     "the program that was to write it may have stopped early; write it again.",
	"not_json":  "it may be cut short, or it may be another file than the one you meant; write it again as one JSON text.",

	"repeated_name": "write each member once; ask whoever made the file which of the two is meant.",
	"too_deep":      "a record is nested a few levels deep, so this may be another file than the one you meant.",
	"long_number":   "write the number with the digits it needs; ask whoever made the file what it is.",
}

// UnreadableFile is the error for a file that is not there, or whose bytes are not one JSON text in UTF-8 without a BOM.
type UnreadableFile struct {
	Path, Kind, Form string
}

func (e *UnreadableFile) Error() string {
	return "could not read " + e.Path + ": " + e.Form + ". Nothing was checked."
}

// Fix is the one line that says how to write the file again.
func (e *UnreadableFile) Fix() string { return unreadableFix[e.Kind] }

// Lines is what a command prints on stderr for the refusal.
func (e *UnreadableFile) Lines(prog string) string {
	return prog + ": " + e.Error() + "\n" + prog + ": fix: " + e.Fix() + "\n"
}

// SniffBytes returns "", "" when the bytes are readable, else the kind and the words for what was seen.
func SniffBytes(b []byte) (string, string) {
	switch {
	case bytes.HasPrefix(b, []byte{0xef, 0xbb, 0xbf}):
		return "utf8_bom", "it is UTF-8 with a byte order mark (EF BB BF), not UTF-8 without one"
	case bytes.HasPrefix(b, []byte{0xff, 0xfe, 0, 0}):
		return "utf32_bom", "it is UTF-32LE with a byte order mark (FF FE 00 00), not UTF-8"
	case bytes.HasPrefix(b, []byte{0, 0, 0xfe, 0xff}):
		return "utf32_bom", "it is UTF-32BE with a byte order mark (00 00 FE FF), not UTF-8"
	case bytes.HasPrefix(b, []byte{0xff, 0xfe}):
		return "utf16_bom", "it is UTF-16LE with a byte order mark (FF FE), not UTF-8"
	case bytes.HasPrefix(b, []byte{0xfe, 0xff}):
		return "utf16_bom", "it is UTF-16BE with a byte order mark (FE FF), not UTF-8"
	}
	if z := bytes.IndexByte(b, 0); z >= 0 {
		if len(b) >= 2 && b[0] != 0 && b[1] == 0 {
			return "utf16le", "it looks like UTF-16LE without a byte order mark (a NUL after the first byte), not UTF-8"
		}
		if len(b) >= 2 && b[0] == 0 && b[1] != 0 {
			return "utf16be", "it looks like UTF-16BE without a byte order mark (a NUL before the first character), not UTF-8"
		}
		return "nul", fmt.Sprintf("it holds a NUL byte at offset %d, which UTF-8 text never does", z)
	}
	for i := 0; i < len(b); {
		r, n := utf8.DecodeRune(b[i:])
		if r == utf8.RuneError && n <= 1 {
			return "not_utf8", fmt.Sprintf("it is not UTF-8: byte 0x%02X at offset %d does not start a UTF-8 sequence", b[i], i)
		}
		i += n
	}
	return "", ""
}

// JSONForm returns "", "" when readable bytes hold one JSON text, else the kind and the words. Only the syntax is looked
// at: what a command thinks of a repeated member name or a large number is the command's own check, and its own answer.
func JSONForm(b []byte) (string, string) {
	if len(b) == 0 {
		return "empty", "it is empty"
	}
	var x json.RawMessage
	if err := json.Unmarshal(b, &x); err != nil && !strings.Contains(err.Error(), "max depth") {
		return "not_json", "it is UTF-8 text but not JSON"
	}
	return "", ""
}

// MaxDepth is how deep a file a command reads may be nested.
const MaxDepth = 200

// TooDeep says whether brackets outside strings are ever more than MaxDepth deep. Counted before parsing, because how
// deep a parser gets depends on the parser: Python's stops near 1,000, encoding/json at 10,000, and JSON.parse at none.
func TooDeep(b []byte) bool {
	depth, in := 0, false
	for i := 0; i < len(b); i++ {
		switch c := b[i]; {
		case in && c == '\\':
			i++
		case c == '"':
			in = !in
		case in:
		case c == '{' || c == '[':
			if depth++; depth > MaxDepth {
				return true
			}
		case c == '}' || c == ']':
			depth--
		}
	}
	return false
}

// MaxDigits is how many digits in a row a number may have. 640 is the lowest limit a Python can be given for the integers it
// reads; Go and JavaScript read an integer of any length, so one file had two answers.
const MaxDigits = 640

// LongNumber says whether a JSON text holds a number with more than MaxDigits digits in a row.
func LongNumber(b []byte) bool {
	run, in := 0, false
	for i := 0; i < len(b); i++ {
		c := b[i]
		if !in && '0' <= c && c <= '9' {
			if run++; run > MaxDigits {
				return true
			}
			continue
		}
		run = 0
		switch {
		case in && c == '\\':
			i++
		case c == '"':
			in = !in
		}
	}
	return false
}

// RepeatedName returns the first member name, in the order of the text, that one object of a JSON text holds twice.
// Names are compared as they are read: "\u0061" is "a".
func RepeatedName(b []byte) (string, bool) {
	p := &parser{s: decodeUTF8Lossy(b)}
	func() {
		defer func() { _ = recover() }() // not one JSON text: JSONForm says so
		p.ws()
		p.value()
	}()
	if p.repeated == nil {
		return "", false
	}
	return *p.repeated, true
}

// RepeatedForm returns the words for it. A name is printed only when it is short and plain.
func RepeatedForm(name string) string {
	plain := len(name) > 0 && len(name) <= 64
	for i := 0; i < len(name); i++ {
		if c := name[i]; c < ' ' || c > '~' || c == '"' || c == '\\' {
			plain = false
		}
	}
	which := "of one name"
	if plain {
		which = `named "` + name + `"`
	}
	return "one object in it has two members " + which + ", and another program may read the other one"
}

// cannotOpen says of a path that could not be opened why, in the same words on every system.
func cannotOpen(path string) string {
	st, err := os.Stat(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "there is no such file"
	case err == nil && st.IsDir():
		return "it is a directory"
	}
	return "it could not be opened"
}

// ReadCheckedFile returns the bytes of path after the checks, or an *UnreadableFile. A file in which one object names a
// member twice is refused as well (0.8.0): ParseJSON keeps the last of the two and says nothing, other parsers keep the
// first, so such a file is two records, and a person or another program may read the one that was not checked. So is a
// file nested more than MaxDepth deep, which some parsers read and others do not.
func ReadCheckedFile(path string) ([]byte, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, &UnreadableFile{Path: path, Kind: "no_file", Form: cannotOpen(path)}
	}
	kind, form := SniffBytes(b)
	if kind == "" && TooDeep(b) {
		kind, form = "too_deep", fmt.Sprintf("it is nested more than %d deep", MaxDepth)
	}
	if kind == "" {
		kind, form = JSONForm(b)
	}
	if kind == "" {
		if name, twice := RepeatedName(b); twice {
			kind, form = "repeated_name", RepeatedForm(name)
		}
	}
	if kind == "" && LongNumber(b) {
		kind, form = "long_number", fmt.Sprintf("it holds a number with more than %d digits in a row, which not every program reads", MaxDigits)
	}
	if kind != "" {
		return nil, &UnreadableFile{Path: path, Kind: kind, Form: form}
	}
	return b, nil
}
