// Copyright 2026 The A2A Authors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package a2acrypto

import (
	"context"
	"crypto"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/a2aproject/a2a-go/v2/a2a"
)

// testdata/signing_interop_vectors.json holds the cross-SDK Agent Card signature vectors (A2A specification
// section 8.4) that a2a-python and a2a-dotnet also test against: one card signed by a2a-python, @a2a-js/sdk,
// a2a-go and an independent reference signer, and the same card edited after signing.
//
//go:embed testdata/signing_interop_vectors.json
var interopVectorsJSON []byte

type interopVectors struct {
	TestKey struct {
		Kid string `json:"kid"`
		JWK jwk    `json:"jwk"`
	} `json:"test_key"`
	Vectors []struct {
		ID               string          `json:"id"`
		Disposition      string          `json:"disposition"`
		ServedCard       json.RawMessage `json:"served_card"`
		CanonicalUTF8Hex string          `json:"canonical_utf8_hex"`
	} `json:"vectors"`
}

func TestSigningInteropVectors(t *testing.T) {
	var iv interopVectors
	if err := json.Unmarshal(interopVectorsJSON, &iv); err != nil {
		t.Fatalf("parse signing_interop_vectors.json: %v", err)
	}
	if len(iv.Vectors) != 5 {
		t.Fatalf("got %d vectors, want 5", len(iv.Vectors))
	}
	pub, err := iv.TestKey.JWK.publicKey()
	if err != nil {
		t.Fatalf("test key: %v", err)
	}
	verifier := NewVerifier(VerifierConfig{KeyResolver: KeyResolverFunc(func(_ context.Context, kid string) (crypto.PublicKey, error) {
		if kid != iv.TestKey.Kid {
			return nil, fmt.Errorf("unknown kid %q", kid)
		}
		return pub, nil
	})})

	for _, v := range iv.Vectors {
		t.Run(v.ID, func(t *testing.T) {
			var card struct {
				Signatures []a2a.AgentCardSignature `json:"signatures"`
			}
			if err := json.Unmarshal(v.ServedCard, &card); err != nil {
				t.Fatalf("parse served card: %v", err)
			}
			var errs []error
			verified := false
			for i := range card.Signatures {
				if err := verifier.Verify(t.Context(), v.ServedCard, &card.Signatures[i]); err != nil {
					errs = append(errs, err)
					continue
				}
				verified = true
				break
			}

			switch v.Disposition {
			case "MUST-ACCEPT":
				if !verified {
					t.Fatalf("card does not verify as served: %v", errs)
				}
				payload, err := canonicalizeJSON(v.ServedCard)
				if err != nil {
					t.Fatalf("canonicalize served card: %v", err)
				}
				if got := hex.EncodeToString(payload); got != v.CanonicalUTF8Hex {
					t.Errorf("canonical bytes differ from the vector\n got %s\nwant %s", got, v.CanonicalUTF8Hex)
				}
			case "MUST-REJECT":
				if verified {
					t.Fatal("card verifies, but it was edited after signing")
				}
			default:
				t.Fatalf("unknown disposition %q", v.Disposition)
			}
		})
	}
}
