// check reads a policy, a .tlog-proof and the entry it is about, with filippo.io/torchwood and nothing of any_log_c2sp.py.
//
//	check POLICY PROOF ENTRY     ENTRY: the 32 bytes of the entry in hex
//
// It prints GOOD and the extra data, or REFUSED and why.
package main

import (
	"encoding/hex"
	"fmt"
	"os"

	"filippo.io/torchwood"
	"golang.org/x/mod/sumdb/tlog"
)

func main() {
	if len(os.Args) != 4 {
		fmt.Fprintln(os.Stderr, "check POLICY PROOF ENTRY")
		os.Exit(2)
	}
	read := func(path string) []byte {
		b, err := os.ReadFile(path)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(2)
		}
		return b
	}
	policy, err := torchwood.ParsePolicy(read(os.Args[1]))
	if err != nil {
		fmt.Fprintln(os.Stderr, "the policy:", err)
		os.Exit(2)
	}
	entry, err := hex.DecodeString(os.Args[3])
	if err != nil {
		fmt.Fprintln(os.Stderr, "the entry:", err)
		os.Exit(2)
	}
	proof := read(os.Args[2])
	if err := torchwood.VerifyProof(policy, tlog.RecordHash(entry), proof); err != nil {
		fmt.Println("REFUSED", err)
		os.Exit(1)
	}
	extra, err := torchwood.ProofExtraData(proof)
	if err != nil {
		fmt.Println("REFUSED", err)
		os.Exit(1)
	}
	fmt.Println("GOOD", hex.EncodeToString(extra))
}
