# The board's adapter for the official A2A .NET SDK

The official .NET SDK (a2aproject/a2a-dotnet) runs the five s0-control vectors of a2a-card-sign-v01 in its own test
suite, from its own copy of them. This adapter lets the board score the same verifier on this repository's copy of the
group, case by case, the way `../a2a_sdk_card.py` does for the Python SDK.

The board builds it inside the board's run, against the SDK checked out from its default branch (the row
`a2aproject-a2a-dotnet` in `../../implementations.json`):

    dotnet build <board>/adapters/a2a_dotnet_card/A2aDotnetCard.csproj -c Release -o <sdk>/.tsunagi/a2a_dotnet_card/out -p:ImplDir=<sdk>
    dotnet <sdk>/.tsunagi/a2a_dotnet_card/out/A2aDotnetCard.dll <group directory> <testkey_jwks.json>

`ImplDir` is the SDK's checkout. The SDK is built from that checkout (`src/A2A/A2A.csproj`), not taken from NuGet, so
the night's result is the default branch's code. Nothing of the build is written beside these files:
`Directory.Build.props` puts the intermediate files into the SDK's checkout with the output.

For each case the adapter passes the served card, as served, to `AgentCardSigning.VerifyAsync` (the overload that takes
the card's JSON, which the SDK documents for verifying a card exactly as it was served), with ES256 allowed and the key
found by kid in the test key set; a jku is never fetched. It prints one JSON report and decides nothing: `admitted` is
the SDK's `IsVerified`, a card it does not verify keeps the SDK's reasons as `refusal`, and anything the SDK throws is
kept as `error`, which the board does not count as a verdict. The verdict from the SDK's model (the card deserialized
into `AgentCard` and verified from there) is printed beside it as `model_admitted` and is not scored.

The board compares each verdict with the group's `accept_under` and `reject_under` (`run_board.py`,
`"parse": "a2a_card_readings"`), not with the SDK's copy of the vectors or its own tests, which run beside it as the
row's other run.
