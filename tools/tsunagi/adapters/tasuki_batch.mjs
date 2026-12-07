// TSUNAGI adapter for the JavaScript tasuki walk (parse "batch_tasuki_referee"): tasuki.mjs walk on each closed world.
//   node tasuki_batch.mjs <path of tasuki-v0/tasuki.mjs> IN OUT
// For each case of IN ({name, record_sha256, now, answers}), the walk runs with a getter that answers from the case's
// answers only (a URL not in them: 404 with {"error":"not_found"}), at the case's now; nothing reaches the network. It
// writes verdict, exit, causes and [link, state, follows] per link to OUT, one JSON object keyed by case name, or
// {"error": "..."} when the walk throws (OutOfScope included: settle->recompute by recomputation is not in tasuki.mjs).
// It decides nothing: the board's referee (tasuki_corpus.py) compares.
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [impl, fin, fout] = process.argv.slice(2);
const T = await import(pathToFileURL(realpathSync(impl)).href);
const enc = new TextEncoder();
const getter = (world) => async (url) => {
  const a = Object.prototype.hasOwnProperty.call(world, url) ? world[url] : undefined;
  if (a === undefined) return [404, enc.encode('{"error":"not_found"}')];
  return [a.status, "body_b64" in a ? new Uint8Array(Buffer.from(a.body_b64, "base64")) : enc.encode(a.body)];
};
const at = (s) => Date.parse(s.slice(0, 19) + "Z");
const out = {};
for (const c of JSON.parse(readFileSync(fin, "utf8"))) {
  try {
    const r = await T.walk(c.record_sha256, getter(c.answers), at(c.now));
    out[c.name] = { verdict: r.verdict, exit: T.EXIT[r.verdict], causes: r.causes, links: r.links.map((x) => [x.link, x.state, x.follows]) };
  } catch (e) {
    out[c.name] = { error: (e && e.constructor ? e.constructor.name : "Error") + ": " + String(e && e.message).slice(0, 200) };
  }
}
writeFileSync(fout, JSON.stringify(out));
