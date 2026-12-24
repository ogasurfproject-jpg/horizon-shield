// Puts the skills of skills/ on https://horizonshield.dev/.well-known/ for agents that look for skills on a website.
//   node workers/hs-us-site/skills_index.mjs           write the copies and the two index files
//   node workers/hs-us-site/skills_index.mjs --check   write nothing; exit 1 when they differ from skills/
//   node workers/hs-us-site/skills_index.mjs --live    write nothing; read them from the site, exit 1 when they differ
// Two index files, because two forms are in use: /.well-known/skills/index.json (discovery v0.1, a list of files) and
// /.well-known/agent-skills/index.json (discovery v0.2, one address and its SHA-256).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)), SKILLS = join(HERE, "..", "..", "skills"), OUT = join(HERE, "public");
const SITE = "https://horizonshield.dev", W = ".well-known";
const NAMES = ["check-before-you-deal", "japan-renovation-quote"];

const want = new Map(), v01 = [], v02 = [];
for (const name of NAMES) {
  const md = readFileSync(join(SKILLS, name, "SKILL.md"));
  const head = /^---\n([\s\S]*?)\n---\n/.exec(md.toString("utf8"))[1];
  const field = (k) => new RegExp("^" + k + ": (.+)$", "m").exec(head)[1];
  if (field("name") !== name) throw new Error(name + ": the name inside SKILL.md is another one");
  const path = `${W}/skills/${name}/SKILL.md`;
  want.set(path, md);
  v01.push({ name, description: field("description"), files: ["SKILL.md"] });
  v02.push({ name, type: "skill-md", description: field("description"), url: "/" + path, digest: "sha256:" + createHash("sha256").update(md).digest("hex") });
}
const json = (o) => Buffer.from(JSON.stringify(o, null, 2) + "\n");
want.set(`${W}/skills/index.json`, json({ skills: v01 }));
want.set(`${W}/agent-skills/index.json`, json({ $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json", skills: v02 }));

const mode = process.argv[2] || "";
const files = (d) => !existsSync(d) ? [] : readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]);
let bad = 0;
const say = (ok, what) => { console.log((ok ? "ok    " : "DIFF  ") + what); if (!ok) bad++; };
for (const [path, bytes] of want) {
  if (mode === "") { mkdirSync(dirname(join(OUT, path)), { recursive: true }); writeFileSync(join(OUT, path), bytes); console.log("wrote " + path); }
  else if (mode === "--check") say(existsSync(join(OUT, path)) && readFileSync(join(OUT, path)).equals(bytes), path);
  else if (mode === "--live") {
    const r = await fetch(`${SITE}/${path}`, { headers: { "cache-control": "no-cache" }, redirect: "error" }).catch((e) => ({ status: String(e.cause || e) }));
    say(r.status === 200 && Buffer.from(await r.arrayBuffer()).equals(bytes), `${r.status} ${r.headers ? r.headers.get("content-type") : ""} ${path}`);
  } else throw new Error("unknown option " + mode);
}
if (mode === "--check") for (const f of [...files(join(OUT, W, "skills")), ...files(join(OUT, W, "agent-skills"))]) {
  if (!want.has(relative(OUT, f).replaceAll("\\", "/"))) say(false, relative(OUT, f) + " (no such skill)");
}
process.exit(bad ? 1 : 0);
