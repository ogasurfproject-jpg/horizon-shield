package nenrinverify

import (
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// The shared byte forms (testdata/byte_boundary_refusals.json, made by nenrin_verify/read_json_file.py): the Go reader
// gives the same answer and prints the same two lines as the Python and JavaScript readers.
func TestByteBoundaryRefusals(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "byte_boundary_refusals.json"))
	if err != nil {
		t.Fatal(err)
	}
	type form struct {
		Name, Hex, Kind, Form, Lines string
		Readable                     bool
	}
	var doc struct {
		Cases     []form
		JSONCases []form `json:"json_cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) != 19 || len(doc.JSONCases) != 31 {
		t.Fatalf("%d byte forms and %d JSON forms", len(doc.Cases), len(doc.JSONCases))
	}
	dir := t.TempDir()
	for i, c := range append(doc.Cases, doc.JSONCases...) {
		b, _ := hex.DecodeString(c.Hex)
		kind, form := SniffBytes(b)
		if i >= len(doc.Cases) {
			if kind != "" {
				t.Errorf("%s: refused for its bytes: %s", c.Name, kind)
			}
			kind, form = JSONForm(b)
		}
		if (kind == "") != c.Readable || kind != c.Kind || form != c.Form {
			t.Errorf("%s: got %q %q, want readable=%v %q %q", c.Name, kind, form, c.Readable, c.Kind, c.Form)
			continue
		}
		p := filepath.Join(dir, c.Name+".json")
		if err := os.WriteFile(p, b, 0o600); err != nil {
			t.Fatal(err)
		}
		got, err := ReadCheckedFile(p)
		if c.Readable && len(b) == 0 {
			continue // its bytes are readable, and it is refused as empty: the JSON form "empty" says so
		}
		if c.Readable {
			if err != nil || string(got) != string(b) {
				t.Errorf("%s: readable bytes not returned as they are: %v", c.Name, err)
			}
			continue
		}
		u, ok := err.(*UnreadableFile)
		if !ok {
			t.Errorf("%s: want *UnreadableFile, got %v", c.Name, err)
			continue
		}
		u.Path = "FILE"
		if u.Lines("PROG") != c.Lines {
			t.Errorf("%s: lines differ:\n%s\nwant\n%s", c.Name, u.Lines("PROG"), c.Lines)
		}
	}
	for path, want := range map[string]string{filepath.Join(dir, "none.json"): "there is no such file", dir: "it is a directory"} {
		_, err := ReadCheckedFile(path)
		if u, ok := err.(*UnreadableFile); !ok || u.Kind != "no_file" || u.Form != want {
			t.Errorf("%s: %v, want %q", path, err, want)
		}
	}
	if UnreadableExit != 4 {
		t.Errorf("UnreadableExit %d, want 4", UnreadableExit)
	}
}
