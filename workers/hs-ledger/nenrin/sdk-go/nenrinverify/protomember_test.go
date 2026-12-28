package nenrinverify

// v0.8.0: a member named "__proto__" is a member like any other. Up to v0.7.1 this port did what the reference command did
// with Object.assign: the file {"__proto__": <bundle>} was accepted, and nothing outside that member said what was.

import (
	"os"
	"path/filepath"
	"testing"
)

func TestABundleInsideAMemberIsNoBundle(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "interop-v0.4", "second-kill", "fixtures", "k00b_base_with_intent.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ text, want string }{{string(b), "accepted"}, {`{"__proto__":` + string(b) + `}`, "refused"}} {
		v, err := ParseJSON([]byte(c.text))
		if err != nil {
			t.Fatal(err)
		}
		r, err := VerifyBundle(v)
		if err != nil || r.Verdict != c.want {
			t.Fatalf("%v %v, want %s", r, err, c.want)
		}
		if r, err = VerifyBundleRules(v, "strict-1"); err != nil || r.Verdict != c.want {
			t.Fatalf("with rules: %v %v, want %s", r, err, c.want)
		}
	}
}

// An object with a member named toString has no text in JavaScript: a TypeError, no report.
func TestAnObjectWithAToStringMemberHasNoText(t *testing.T) {
	for _, s := range []string{`{"toString":"y"}`, `[1,{"toString":null}]`} {
		v, _ := ParseJSON([]byte(s))
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("%s has a text", s)
				}
			}()
			primStr(v)
		}()
	}
	if v, _ := ParseJSON([]byte(`{"valueOf":"y"}`)); primStr(v) != "[object Object]" {
		t.Error("a member named valueOf changes the text")
	}
}
