package nenrinverify

// v0.8.0 (verifier_version 0.2.0): delegation_rules (provenance-v0/VERIFIER.md section 5A). Absent or null is v0 and
// the report says so; "strict-1" adds (a) party_id_missing, (b) party_gap and (c) verdicts compared by canonical form;
// any other value is refused with unknown_delegation_rules, never an error. conformance-v0/strict-1 runs in
// TestFrozenCorpora.

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func strict1Fixture(t *testing.T, folder, name string) Value {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "conformance-v0", folder, "fixtures", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	v, err := ParseJSON(b)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func reasonsOf(r *Report) string {
	var out []string
	for _, c := range r.Refusals {
		out = append(out, c.Code+":"+c.Reason)
	}
	return strings.Join(out, ",")
}

func TestDelegationRulesKeyAndUnknownValues(t *testing.T) {
	if VerifierVersion != "0.2.0" {
		t.Fatalf("VerifierVersion %s", VerifierVersion)
	}
	base := strict1Fixture(t, "pinned", "s00_base")
	r0, err := VerifyBundle(base)
	if err != nil || r0.DelegationRules != "v0" || r0.Verdict != "accepted" {
		t.Fatalf("absent: %+v %v", r0, err)
	}
	r1, err := VerifyBundleRules(base, "strict-1")
	if err != nil || r1.DelegationRules != "strict-1" || r1.Verdict != "accepted" {
		t.Fatalf("strict-1: %+v %v", r1, err)
	}
	for _, name := range []string{"st1_null", "st1_unknown_strict_2", "st1_unknown_empty", "st1_unknown_case", "st1_unknown_number", "st1_unknown_true", "st1_unknown_false", "st1_unknown_object", "st1_unknown_array"} {
		r, err := VerifyBundle(strict1Fixture(t, "strict-1", name))
		if err != nil || r.DelegationRules != "v0" {
			t.Errorf("%s: %+v %v", name, r, err)
			continue
		}
		unknown := strings.Contains(reasonsOf(r), "unknown_delegation_rules")
		if (name == "st1_null") == unknown || (name != "st1_null" && r.Verdict != "refused") {
			t.Errorf("%s: %s %s", name, r.Verdict, reasonsOf(r))
		}
	}
}

func TestStrict1ClosesTheThreeWeaknesses(t *testing.T) {
	a := strict1Fixture(t, "strict-1", "st1_a_witness_missing_nosig")
	if r, _ := VerifyBundle(a); !strings.Contains(reasonsOf(r), "party_id_missing") || r.DelegationRules != "strict-1" {
		t.Errorf("(a): %s", reasonsOf(r))
	}
	gap := strict1Fixture(t, "pinned-s28", "s28_r3_party_gap")
	if r, _ := VerifyBundle(gap); r.Verdict != "accepted" {
		t.Errorf("(b) v0: %s", r.Verdict)
	}
	if r, _ := VerifyBundleRules(gap, "strict-1"); !strings.Contains(reasonsOf(r), "party_gap") {
		t.Errorf("(b) strict-1: %s", reasonsOf(r))
	}
	dup := strict1Fixture(t, "pinned-s28", "s28_r4_object_verdict_dup")
	wd := func(r *Report) bool {
		return strings.Contains(strings.Join(r.Signature().Findings, ","), "witness_disagreement")
	}
	if r, _ := VerifyBundle(dup); !wd(r) {
		t.Errorf("(c) v0 lost witness_disagreement")
	}
	if r, _ := VerifyBundleRules(dup, "strict-1"); wd(r) {
		t.Errorf("(c) strict-1 still gives witness_disagreement")
	}
}
