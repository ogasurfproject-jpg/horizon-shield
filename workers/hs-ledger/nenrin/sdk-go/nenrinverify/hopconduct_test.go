package nenrinverify

// v0.7.1: hop.seq, hop.from, hop.to, conduct.verdict and conduct.detail_ref are read one way in every rule
// (provenance-v0/VERIFIER.md section 5, Missing fields inside a record): a hop or conduct that is missing or not a JSON
// object has every child missing. Before v0.7.1 a missing or null hop or conduct stopped Verify with a TypeError, as
// the reference did (the observation {} of the 2026-12-28 conformance run).

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func pinnedFixture(t *testing.T, name string) map[string]any {
	t.Helper()
	dir := "pinned"
	if strings.HasPrefix(name, "s28_") {
		dir = "pinned-s28"
	}
	b, err := os.ReadFile(filepath.Join("..", "..", "conformance-v0", dir, "fixtures", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func deepCopy(t *testing.T, v any) any {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func verifyMap(t *testing.T, m map[string]any) (*Report, error) {
	t.Helper()
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	v, err := ParseJSON(b)
	if err != nil {
		t.Fatal(err)
	}
	return VerifyBundle(v)
}

type typed struct {
	name    string
	missing bool
	v       any
}

var everyType = []typed{{"missing", true, nil}, {"null", false, nil}, {"0", false, 0}, {"1", false, 1}, {`""`, false, ""},
	{`"x"`, false, "x"}, {"true", false, true}, {"false", false, false}, {"[]", false, []any{}}, {"[1]", false, []any{1}},
	{"{}", false, map[string]any{}}}

func TestEmptyObjectObservationGetsAReport(t *testing.T) {
	b := pinnedFixture(t, "s00_base")
	b["observations"] = append(b["observations"].([]any), map[string]any{})
	rep, err := verifyMap(t, b)
	if err != nil {
		t.Fatal(err)
	}
	want := Signature{Verdict: "refused", Refusals: []string{"delegation_chain_broken", "delegation_observation_invalid", "task_id_mismatch"}, Findings: []string{"evidence_bound_unchecked"}}
	if got := rep.Signature(); !reflect.DeepEqual(got, want) {
		t.Fatalf("want %+v got %+v", want, got)
	}
}

func TestHopAndConductOfEveryJSONTypeNeverStop(t *testing.T) {
	n := 0
	for _, parent := range []string{"hop", "conduct"} {
		for _, ty := range everyType {
			for _, mode := range []string{"append", "replace"} {
				for _, rs := range []bool{true, false} {
					b := pinnedFixture(t, "s00_base")
					obs := b["observations"].([]any)
					o := deepCopy(t, obs[1]).(map[string]any)
					if ty.missing {
						delete(o, parent)
					} else {
						o[parent] = deepCopy(t, ty.v)
					}
					if mode == "append" {
						b["observations"] = append(obs, o)
					} else {
						b["observations"] = []any{obs[0], o}
					}
					b["require_signatures"] = rs
					rep, err := verifyMap(t, b)
					if err != nil {
						t.Errorf("%s=%s %s rs=%v: %v", parent, ty.name, mode, rs, err)
						continue
					}
					if rep.Verdict != "refused" {
						t.Errorf("%s=%s %s rs=%v: %s", parent, ty.name, mode, rs, rep.Verdict)
					}
					n++
				}
			}
		}
	}
	if n != 88 {
		t.Fatalf("%d of 88 bundles gave a report", n)
	}
}

func TestChildOf(t *testing.T) {
	for _, p := range []string{`{}`, `{"hop":null}`, `{"hop":0}`, `{"hop":"x"}`, `{"hop":""}`, `{"hop":true}`, `{"hop":false}`, `{"hop":[]}`, `{"hop":[1]}`} {
		v, err := ParseJSON([]byte(p))
		if err != nil {
			t.Fatal(err)
		}
		if got := childOf(v, "hop", "seq"); got != Undefined {
			t.Errorf("%s: hop.seq is %v, want missing", p, got)
		}
	}
	v, _ := ParseJSON([]byte(`{"hop":{"seq":0}}`))
	if got := childOf(v, "hop", "seq"); got != float64(0) {
		t.Errorf("hop.seq is %v, want 0", got)
	}
}

func TestMissingHopFromIsNeverResolved(t *testing.T) {
	b := pinnedFixture(t, "s28_three_hop_ok")
	seed := sha256.Sum256([]byte("nenrin conformance-v0 s28 test key W2"))
	key := ed25519.NewKeyFromSeed(seed[:])
	calls := 0
	missing := 0
	rec := func(id Value) ed25519.PublicKey {
		calls++
		if id == Undefined {
			missing++
		}
		return DidKeyResolver(id)
	}
	for _, ty := range everyType {
		if !map[string]bool{"missing": true, "null": true, "0": true, `"x"`: true, "[]": true}[ty.name] {
			continue
		}
		q := deepCopy(t, b["observations"].([]any)[1]).(map[string]any)
		edge := q["edge_sig"]
		delete(q, "edge_sig")
		delete(q, "witness_sig")
		if ty.missing {
			delete(q, "hop")
		} else {
			q["hop"] = deepCopy(t, ty.v)
		}
		raw, _ := json.Marshal(q)
		qv, err := ParseJSON(raw)
		if err != nil {
			t.Fatal(err)
		}
		sig := ed25519.Sign(key, []byte(canonical(preimageObs(qv))))
		qo := qv.(*Object)
		qo.set("witness_sig", base64.StdEncoding.EncodeToString(sig))
		qo.set("edge_sig", edge.(string))
		if r := verifySignedObservation(qo, rec); r.ok || r.reason != "edge_sig_invalid" {
			t.Errorf("hop=%s: %+v", ty.name, r)
		}
	}
	if calls != 5 || missing != 0 {
		t.Fatalf("resolver called %d times, %d with a missing hop.from", calls, missing)
	}
}

func TestR4GroupsAMissingSeqApartFromSeq0AndTogetherWithHopNull(t *testing.T) {
	b := pinnedFixture(t, "s00_base")
	b["require_signatures"] = false
	obs := b["observations"].([]any)
	o := deepCopy(t, obs[0]).(map[string]any)
	o["hop"] = 0
	o["conduct"] = map[string]any{"verdict": "fail", "detail_ref": nil}
	b["observations"] = append(obs, o)
	rep, err := verifyMap(t, b)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.Join(rep.Signature().Findings, ","), "witness_disagreement") {
		t.Errorf("hop 0 joined seq 0: %+v", rep.Signature())
	}
	b = pinnedFixture(t, "s00_base")
	b["require_signatures"] = false
	obs = b["observations"].([]any)
	x := deepCopy(t, obs[1]).(map[string]any)
	x["hop"] = nil
	x["conduct"] = map[string]any{"verdict": "a", "detail_ref": nil}
	y := deepCopy(t, obs[1]).(map[string]any)
	delete(y, "hop")
	y["conduct"] = map[string]any{"verdict": "b", "detail_ref": nil}
	b["observations"] = append(obs, x, y)
	rep, err = verifyMap(t, b)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.Join(rep.Signature().Findings, ","), "witness_disagreement") {
		t.Errorf("hop null and hop missing are not one group: %+v", rep.Signature())
	}
}
