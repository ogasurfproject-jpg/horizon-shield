package nenrinverify

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Every vector in ../../track-v0/vectors: the report Go writes is the report track.py wrote, byte for byte.
func TestTrackVectors(t *testing.T) {
	root := filepath.Join("..", "..", "track-v0", "vectors")
	ents, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		d := filepath.Join(root, e.Name())
		pv, err := ParseJSON(mustRead(t, filepath.Join(d, "pins.json")))
		if err != nil {
			t.Fatal(err)
		}
		pins := map[string][]byte{}
		po := pv.(*Object)
		for _, k := range po.Keys() {
			dom, raw, err := TrackPin(Get(po, k).(string) + "@" + k)
			if err != nil {
				t.Fatal(err)
			}
			pins[dom] = raw
		}
		rep, err := Track(d, pins, TrackLateBlocks)
		if err != nil {
			t.Fatalf("%s: %v", e.Name(), err)
		}
		got, err := Canonical(rep.Value)
		if err != nil {
			t.Fatal(err)
		}
		want := strings.TrimRight(string(mustRead(t, filepath.Join(d, "expected.json"))), "\n")
		if got != want {
			t.Errorf("%s:\n got  %s\n want %s", e.Name(), got, want)
		}
		n++
	}
	if n < 10 {
		t.Fatalf("only %d vectors", n)
	}
}

// A ledger entry of the copy that cannot be read as one text is a problem in the report, as in track.py (sdk-python
// tests/test_track.py makes the same eight).
func TestTrackEntryProblems(t *testing.T) {
	src := filepath.Join("..", "..", "track-v0", "vectors", "01_one_history")
	entry := string(mustRead(t, filepath.Join(src, "ledger", "102.json")))
	for _, c := range [][2]string{
		{entry[:len(entry)-9], "entry_not_json"},
		{"\ufeff" + entry, "entry_not_json"},
		{`{"_":` + strings.Repeat("[", 200) + strings.Repeat("]", 200) + "," + entry[1:], "entry_too_deep"},
		{strings.Replace(entry, `"bitcoin_block":`, `"bitcoin_block":1,"bitcoin_block":`, 1), "entry_name_twice"},
		{strings.Replace(entry, `{\"`, `{\"schema\":\"x\",\"`, 1), "record_name_twice"},
		{`{"_":` + strings.Repeat("1", 4300) + "," + entry[1:], "entry_outside"},
		{`{"_":` + strings.Repeat("1", 4301) + "," + entry[1:], "entry_outside"},
		{strings.Replace(entry, `{\"`, `{\"_\":1.5,\"`, 1), "record_outside"},
	} {
		d := t.TempDir()
		if err := os.Mkdir(filepath.Join(d, "ledger"), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "ledger", "102.json"), []byte(c[0]), 0o600); err != nil {
			t.Fatal(err)
		}
		rep, err := Track(d, nil, TrackLateBlocks)
		if err != nil {
			t.Fatal(err)
		}
		got, err := Canonical(Get(rep.Value, "problems"))
		if err != nil {
			t.Fatal(err)
		}
		if want := `[{"ledger_entry":102,"what":"` + c[1] + `"}]`; got != want || rep.Verdict != "incomplete" {
			t.Errorf("got %s %s, want %s incomplete", got, rep.Verdict, want)
		}
	}
}

func mustRead(t *testing.T, p string) []byte {
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
