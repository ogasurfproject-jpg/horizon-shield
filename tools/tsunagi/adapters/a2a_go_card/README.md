# The board's adapter for the official A2A Go SDK

The board copies `main.go` into the SDK's checkout, as the package `tsunagi_a2a_go_card` inside the SDK's own module,
builds it there with the SDK's `go.mod`, and runs it (the row `a2aproject-a2a-go` in `../../implementations.json`):

    go build -o .tsunagi/a2a_go_card ./tsunagi_a2a_go_card                (in the SDK's checkout)
    .tsunagi/a2a_go_card <group directory> <testkey_jwks.json>

So the night's result is the default branch's code, and nothing of the build is written into `tools/tsunagi`, which
the board guards byte for byte.

`build.py` does the copy and the build in one step, from the root of the SDK's checkout. With it, the SDK's own CI can
run the same adapter through the reusable workflow `tsunagi-conformance.yml`, on the commit under test:

    go-version: "1.26.x"
    setup: python3 -I -B {board}/adapters/a2a_go_card/build.py
    command: "{impl}/.tsunagi/a2a_go_card {vectors} {key}"

`build_test.py` checks it offline, with a stand-in for `go`.

For each case the adapter hands the served card's bytes, as served, to `a2acrypto.Verifier.Verify` once per signature,
with the key found by kid in the test key set (a jku is never fetched), and admits the card when any signature
verifies: the loop the SDK's own card resolver runs. It prints one JSON report and decides nothing: a card none of
whose signatures verifies keeps the SDK's errors as `refusal`, and a case the adapter cannot read is kept as `error`,
which the board does not count as a verdict. The board compares each verdict with the group's `accept_under` and
`reject_under` (`run_board.py`, `"parse": "a2a_card_readings"`).
