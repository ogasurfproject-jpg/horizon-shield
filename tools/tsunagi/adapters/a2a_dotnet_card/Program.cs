// TSUNAGI adapter: the official A2A .NET SDK's Agent Card signature verifier, on this repository's copy of one group of
// a2a-card-sign-v01. See README.md beside this file for how the board builds and runs it.
//
// For each case it hands the served card, as served (a JsonElement, the SDK's overload for verifying a card exactly as
// it was served), to AgentCardSigning.VerifyAsync with ES256 allowed and the key found by kid in the test key set (no
// jku is fetched), and prints one JSON report. It decides nothing: admitted is the SDK's IsVerified, a card it does not
// verify keeps the SDK's reasons as refusal, and anything the SDK throws is kept as error, which the board does not
// count as a verdict. The board compares each verdict with the group's accept_under and reject_under (run_board.py,
// "parse": "a2a_card_readings"). The verdict from the SDK model (the card deserialized into AgentCard and verified from
// there) is printed beside it as model_admitted and is not scored.
using System.Text.Json;
using System.Text.Json.Nodes;
using A2A;

if (args.Length != 2)
{
    Console.Error.WriteLine("usage: dotnet A2aDotnetCard.dll <group directory> <testkey_jwks.json>");
    return 2;
}

string groupDir = args[0];
var keys = new Dictionary<string, AgentCardKey>(StringComparer.Ordinal);
using (JsonDocument jwks = JsonDocument.Parse(File.ReadAllBytes(args[1])))
{
    foreach (JsonElement k in jwks.RootElement.GetProperty("keys").EnumerateArray())
    {
        keys[k.GetProperty("kid").GetString()!] = AgentCardSigning.ImportPublicJsonWebKey(k);
    }
}

// The test key set only; a jku is never fetched.
AgentCardKeyResolver resolve = (request, cancellationToken) =>
    ValueTask.FromResult<AgentCardKey?>(request.KeyId is { } kid && keys.TryGetValue(kid, out var key) ? key : null);
var options = new AgentCardVerificationOptions { AllowedAlgorithms = ["ES256"] };

var results = new JsonArray();
foreach (string path in Directory.GetFiles(groupDir, "*.json").OrderBy(p => Path.GetFileName(p), StringComparer.Ordinal))
{
    using JsonDocument doc = JsonDocument.Parse(File.ReadAllBytes(path), new JsonDocumentOptions { MaxDepth = 256 });
    JsonElement v = doc.RootElement;
    var r = new JsonObject { ["id"] = v.GetProperty("id").GetString() };
    JsonElement served = v.GetProperty("served_card");
    try
    {
        AgentCardSignatureVerificationResult asServed = await AgentCardSigning.VerifyAsync(served, resolve, options);
        r["admitted"] = asServed.IsVerified;
        if (!asServed.IsVerified)
        {
            r["refusal"] = Clip(string.Join("; ", asServed.Errors));
        }
    }
    catch (Exception e)
    {
        r["error"] = "verify: " + e.GetType().Name + ": " + Clip(e.Message);
    }

    try
    {
        AgentCard? card = served.Deserialize<AgentCard>(A2AJsonUtilities.DefaultOptions);
        if (card is null)
        {
            r["model_error"] = "the served card deserialized to null";
        }
        else
        {
            AgentCardSignatureVerificationResult fromModel = await AgentCardSigning.VerifyAsync(card, resolve, options);
            r["model_admitted"] = fromModel.IsVerified;
        }
    }
    catch (Exception e)
    {
        r["model_error"] = e.GetType().Name + ": " + Clip(e.Message);
    }

    results.Add(r);
}

var report = new JsonObject
{
    ["implementation"] = "a2a-dotnet (a2aproject/a2a-dotnet)",
    ["group"] = Path.GetFileName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(groupDir))),
    ["verifier"] = "AgentCardSigning.VerifyAsync on the card as served, ES256, the key found by kid in the test key set",
    ["results"] = results,
};
Console.Out.WriteLine(report.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
return 0;

static string Clip(string s) => s.Length <= 200 ? s : s[..200];
