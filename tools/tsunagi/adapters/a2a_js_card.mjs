// TSUNAGI adapter: the official A2A JS SDK's Agent Card signature verifier (verifyAgentCardSignature), on this
// repository's copy of one group of a2a-card-sign-v01. The board builds the SDK in its own checkout (npm ci, npm run
// build) and runs this file with Node on the SDK's built package, so the night's result is the default branch's code:
//
//     node <board>/adapters/a2a_js_card.mjs <SDK checkout> <group directory> <testkey_jwks.json>
//
// For each case it hands the served card, parsed from the case's JSON, to the verifier the SDK makes, with the key
// found by kid in the test key set (no jku is fetched). It prints one JSON report and decides nothing: admitted is true
// when the verifier returns; the SDK's own refusals (no signatures, a card it cannot canonicalize, no valid signature)
// are false with the SDK's message kept as refusal; anything else the SDK throws is kept as error, which the board does
// not count as a verdict. The board compares each verdict with the group's accept_under and reject_under
// (run_board.py, "parse": "a2a_card_readings").
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const REFUSALS = [
  'No signatures found on agent card to verify.',
  'Agent card cannot be canonicalized for verification',
  'No valid signatures found on agent card.',
];

const [sdkDir, group, jwksPath] = process.argv.slice(2);
if (!sdkDir || !group || !jwksPath) {
  console.error('usage: node a2a_js_card.mjs <SDK checkout> <group directory> <testkey_jwks.json>');
  process.exit(2);
}
// The SDK logs each signature that does not verify with console.debug, which goes to standard output; the report is
// the only thing this run prints there.
console.debug = () => {};

const sdk = await import(pathToFileURL(join(resolve(sdkDir), 'dist', 'index.js')).href);
const keys = JSON.parse(readFileSync(jwksPath, 'utf8')).keys;
const verify = sdk.verifyAgentCardSignature(async (kid) => {
  // The test key set only; a jku is never fetched.
  const key = keys.find((k) => k.kid === kid);
  if (!key) throw new Error(`kid not in the test key set: ${kid}`);
  return key;
});

const results = [];
for (const name of readdirSync(group).filter((n) => n.endsWith('.json')).sort()) {
  let v;
  try {
    v = JSON.parse(readFileSync(join(group, name), 'utf8'));
  } catch (e) {
    results.push({ id: name.slice(0, -5), error: `read: ${String(e).slice(0, 200)}` });
    continue;
  }
  const r = { id: v.id };
  try {
    await verify(v.served_card);
    r.admitted = true;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (REFUSALS.includes(message)) {
      r.admitted = false;
      r.refusal = message;
    } else {
      r.error = `verify: ${e?.constructor?.name ?? typeof e}: ${message.slice(0, 200)}`;
    }
  }
  results.push(r);
}

process.stdout.write(
  JSON.stringify(
    {
      implementation: 'a2a-js (a2aproject/a2a-js)',
      group: basename(resolve(group)),
      verifier: 'verifyAgentCardSignature on the served card, the key found by kid in the test key set',
      results,
    },
    null,
    1
  ) + '\n'
);
