package main

// go-shapes: what a2a-go says about an a2a-card-sign-v01 vector, at each of the two
// places a caller can hand it bytes.
//
//   go-shapes --corpus <vectors/a2a-card-sign-v01|dir-of-vector-json> --jwks <file> --out <dir>
//
// Writes two verdict files in the shape score.py reads:
//   <out>/go-served-bytes.json   Verifier.Verify(ctx, servedBytes, sig)   — the resolution path
//   <out>/go-parsed-card.json    parse into a2a.AgentCard -> json.Marshal -> Verify
// and prints one line per file. The two columns are the two readings of §8.4.1 rule 1
// that the s3 group is about; the SDK accepts both through the same public API, and
// a2aclient/agentcard/resolver.go hands the verifier the served bytes, so the first
// file is what the SDK does on its own and the second is what a caller who
// re-serializes a card before verifying gets instead.
//
// No network: the key set is read from a file and served through a stub transport.

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"

	"github.com/a2aproject/a2a-go/v2/a2a"
	"github.com/a2aproject/a2a-go/v2/a2acrypto"
)

type stubTransport struct{ body []byte }

func (t stubTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{
		StatusCode: 200, Status: "200 OK",
		Body: io.NopCloser(bytes.NewReader(t.body)), Header: http.Header{}, Request: r,
	}, nil
}

// vectorPaths resolves the vector files: from MANIFEST.json when the directory is a
// corpus root, otherwise every *.json under it.
func vectorPaths(root string) ([]string, error) {
	var man struct {
		Vectors []struct {
			Path string `json:"path"`
		} `json:"vectors"`
	}
	mb := filepath.Join(root, "MANIFEST.json")
	if b, err := os.ReadFile(mb); err == nil {
		if err := json.Unmarshal(b, &man); err == nil && len(man.Vectors) > 0 {
			out := make([]string, 0, len(man.Vectors))
			for _, v := range man.Vectors {
				out = append(out, filepath.Join(root, v.Path))
			}
			sort.Strings(out)
			return out, nil
		}
	}
	paths, err := filepath.Glob(filepath.Join(root, "**", "*.json"))
	if err != nil || len(paths) == 0 {
		paths = nil
		filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
			if err == nil && info != nil && !info.IsDir() && filepath.Ext(p) == ".json" {
				paths = append(paths, p)
			}
			return nil
		})
	}
	sort.Strings(paths)
	if len(paths) == 0 {
		return nil, fmt.Errorf("no vector json under %s", root)
	}
	return paths, nil
}

func main() {
	corpus := flag.String("corpus", "", "corpus root (with MANIFEST.json) or a directory of vector json")
	jwksPath := flag.String("jwks", "", "JWKS file used for key resolution")
	outDir := flag.String("out", "out", "directory for the two verdict files")
	flag.Parse()
	if *corpus == "" || *jwksPath == "" {
		flag.Usage()
		os.Exit(2)
	}
	jwks, err := os.ReadFile(*jwksPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	paths, err := vectorPaths(*corpus)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.MkdirAll(*outDir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	ctx := context.Background()
	servedVerdicts := map[string]bool{}
	parsedVerdicts := map[string]bool{}

	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var v struct {
			ID         string          `json:"id"`
			ServedCard json.RawMessage `json:"served_card"`
		}
		if err := json.Unmarshal(b, &v); err != nil || v.ID == "" || len(v.ServedCard) == 0 {
			continue // not a vector file
		}
		var outer struct {
			Signatures []a2a.AgentCardSignature `json:"signatures"`
		}
		if err := json.Unmarshal(v.ServedCard, &outer); err != nil || len(outer.Signatures) == 0 {
			continue
		}

		allow := []string{}
		for _, sg := range outer.Signatures {
			hb, _ := base64.RawURLEncoding.DecodeString(sg.Protected)
			var ph map[string]any
			_ = json.Unmarshal(hb, &ph)
			if j, ok := ph["jku"].(string); ok {
				allow = append(allow, j)
			}
		}
		vf := a2acrypto.NewVerifier(a2acrypto.VerifierConfig{
			KeyResolver: a2acrypto.NewJWKSKeyResolver(&http.Client{Transport: stubTransport{jwks}}, allow),
		})

		// (1) the resolution path: the verifier gets the served bytes
		accepted := false
		for i := range outer.Signatures {
			if err := vf.Verify(ctx, v.ServedCard, &outer.Signatures[i]); err == nil {
				accepted = true
				break
			}
		}
		servedVerdicts[v.ID] = accepted

		// (2) a caller who parses the card and re-serializes it before verifying
		var card a2a.AgentCard
		if err := json.Unmarshal(v.ServedCard, &card); err != nil {
			parsedVerdicts[v.ID] = false
			continue
		}
		cm, err := json.Marshal(&card)
		if err != nil {
			parsedVerdicts[v.ID] = false
			continue
		}
		var mm map[string]any
		if err := json.Unmarshal(cm, &mm); err != nil {
			parsedVerdicts[v.ID] = false
			continue
		}
		sm, _ := json.Marshal(outer.Signatures)
		var raws []any
		_ = json.Unmarshal(sm, &raws)
		mm["signatures"] = raws
		remarshaled, err := json.Marshal(mm)
		if err != nil {
			parsedVerdicts[v.ID] = false
			continue
		}
		accepted = false
		for i := range outer.Signatures {
			if err := vf.Verify(ctx, json.RawMessage(remarshaled), &outer.Signatures[i]); err == nil {
				accepted = true
				break
			}
		}
		parsedVerdicts[v.ID] = accepted
	}

	write := func(name, file string, verdicts map[string]bool) error {
		payload := map[string]any{"name": name, "verdicts": verdicts}
		b, _ := json.MarshalIndent(payload, "", "  ")
		return os.WriteFile(file, append(b, '\n'), 0o644)
	}
	f1 := filepath.Join(*outDir, "go-served-bytes.json")
	f2 := filepath.Join(*outDir, "go-parsed-card.json")
	if err := write("a2a-go served bytes (resolution path)", f1, servedVerdicts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := write("a2a-go parse then marshal", f2, parsedVerdicts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	accepts := func(m map[string]bool) int {
		n := 0
		for _, v := range m {
			if v {
				n++
			}
		}
		return n
	}
	fmt.Printf("%d vectors\n%s  accept %d\n%s  accept %d\n",
		len(servedVerdicts), f1, accepts(servedVerdicts), f2, accepts(parsedVerdicts))
}
