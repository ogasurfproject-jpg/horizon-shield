// TSUNAGI adapter: the official A2A Go SDK's Agent Card signature verifier (a2acrypto.Verifier), on this repository's
// copy of one group of a2a-card-sign-v01. The board copies this file into the SDK's checkout and builds it there with
// the SDK's own go.mod (README.md beside this file), so the night's result is the default branch's code.
//
// For each case it hands the served card's bytes, as served, to Verifier.Verify once per signature, with the key found
// by kid in the test key set (no jku is fetched), and admits the card when any signature verifies: the loop the SDK's
// own card resolver runs (a2aclient/agentcard). It prints one JSON report and decides nothing: a card none of whose
// signatures verifies keeps the SDK's errors as refusal, and a case the adapter cannot read is kept as error, which the
// board does not count as a verdict. The board compares each verdict with the group's accept_under and reject_under
// (run_board.py, "parse": "a2a_card_readings").
package main

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/a2aproject/a2a-go/v2/a2a"
	"github.com/a2aproject/a2a-go/v2/a2acrypto"
)

type result struct {
	ID       string `json:"id"`
	Admitted *bool  `json:"admitted,omitempty"`
	Refusal  string `json:"refusal,omitempty"`
	Error    string `json:"error,omitempty"`
}

func clip(s string) string {
	if len(s) > 200 {
		return s[:200]
	}
	return s
}

// loadKeys reads the test key set: EC P-256 public keys by kid.
func loadKeys(path string) (map[string]crypto.PublicKey, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var set struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			Crv string `json:"crv"`
			X   string `json:"x"`
			Y   string `json:"y"`
		} `json:"keys"`
	}
	if err := json.Unmarshal(raw, &set); err != nil {
		return nil, err
	}
	keys := map[string]crypto.PublicKey{}
	for _, k := range set.Keys {
		if k.Kty != "EC" || k.Crv != "P-256" {
			return nil, fmt.Errorf("kid %q: the test keys are EC P-256, got %s %s", k.Kid, k.Kty, k.Crv)
		}
		x, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil {
			return nil, fmt.Errorf("kid %q: x: %v", k.Kid, err)
		}
		y, err := base64.RawURLEncoding.DecodeString(k.Y)
		if err != nil {
			return nil, fmt.Errorf("kid %q: y: %v", k.Kid, err)
		}
		if len(x) != 32 || len(y) != 32 {
			return nil, fmt.Errorf("kid %q: the coordinates are not 32 bytes each", k.Kid)
		}
		point := append(append([]byte{4}, x...), y...)
		pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), point)
		if err != nil {
			return nil, fmt.Errorf("kid %q: %v", k.Kid, err)
		}
		keys[k.Kid] = pub
	}
	return keys, nil
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: a2a_go_card <group directory> <testkey_jwks.json>")
		os.Exit(2)
	}
	group := os.Args[1]
	keys, err := loadKeys(os.Args[2])
	if err != nil {
		fmt.Fprintln(os.Stderr, "the test key set:", err)
		os.Exit(2)
	}
	// The test key set only; a jku is never fetched.
	resolve := a2acrypto.KeyResolverFunc(func(ctx context.Context, kid string) (crypto.PublicKey, error) {
		if k, ok := keys[kid]; ok {
			return k, nil
		}
		return nil, fmt.Errorf("kid not in the test key set: %q", kid)
	})
	verifier := a2acrypto.NewVerifier(a2acrypto.VerifierConfig{KeyResolver: resolve})

	names, err := filepath.Glob(filepath.Join(group, "*.json"))
	if err != nil {
		fmt.Fprintln(os.Stderr, "the group:", err)
		os.Exit(2)
	}
	sort.Strings(names)
	results := []result{}
	for _, name := range names {
		r := result{ID: strings.TrimSuffix(filepath.Base(name), ".json")}
		raw, err := os.ReadFile(name)
		if err != nil {
			r.Error = "read: " + clip(err.Error())
			results = append(results, r)
			continue
		}
		var v struct {
			ID         string          `json:"id"`
			ServedCard json.RawMessage `json:"served_card"`
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			r.Error = "read: " + clip(err.Error())
			results = append(results, r)
			continue
		}
		r.ID = v.ID
		var card struct {
			Signatures []a2a.AgentCardSignature `json:"signatures"`
		}
		if err := json.Unmarshal(v.ServedCard, &card); err != nil {
			r.Error = "signatures: " + clip(err.Error())
			results = append(results, r)
			continue
		}
		admitted := false
		var errs []string
		for i := range card.Signatures {
			if err := verifier.Verify(context.Background(), v.ServedCard, &card.Signatures[i]); err != nil {
				errs = append(errs, err.Error())
				continue
			}
			admitted = true
			break
		}
		r.Admitted = &admitted
		if !admitted {
			if len(card.Signatures) == 0 {
				errs = append(errs, "the card carries no signature")
			}
			r.Refusal = clip(strings.Join(errs, "; "))
		}
		results = append(results, r)
	}
	out, err := json.MarshalIndent(map[string]any{
		"implementation": "a2a-go (a2aproject/a2a-go)",
		"group":          filepath.Base(filepath.Clean(group)),
		"verifier":       "a2acrypto.Verifier.Verify on the card's bytes as served, once per signature; the card is admitted when any verifies",
		"results":        results,
	}, "", " ")
	if err != nil {
		fmt.Fprintln(os.Stderr, "the report:", err)
		os.Exit(2)
	}
	fmt.Println(string(out))
}
