# Skills for AI agents

Each folder holds one skill: a `SKILL.md` that tells an AI agent when to use it, what to run, and what not to do.

| Skill | What it is for | Changes anything? |
|---|---|---|
| [`check-before-you-deal`](check-before-you-deal/SKILL.md) | Look up an AI agent or an MCP server before connecting to it, handing it work or paying it | No, it only reads |
| [`japan-renovation-quote`](japan-renovation-quote/SKILL.md) | Compare a home renovation quote in Japan with a public price table | No, it only reads |
| [`conduct-witness`](conduct-witness/SKILL.md) | Walk an agent as a witness and file the observation on a public ledger | Yes, it adds a public record |

The first two need `curl`, no account and no key. They send an address, or a kind of work with an amount and a prefecture,
and nothing about the person. They are made for agents that act for a person, and they leave the decision with that person.

## Install

Hermes Agent, from the website or from this repository:

```bash
hermes skills install well-known:https://horizonshield.dev/.well-known/skills/check-before-you-deal
hermes skills install ogasurfproject-jpg/horizon-shield/skills/japan-renovation-quote
```

Any other agent that reads `SKILL.md`: copy the folder into the directory where it keeps its skills. Read the file first, as
you would with any skill from the internet.

An agent that looks for skills on a website finds them at `https://horizonshield.dev/.well-known/skills/index.json`
(discovery v0.1) and `https://horizonshield.dev/.well-known/agent-skills/index.json` (v0.2, with the SHA-256 of each file).

## Without a skill

Both servers also answer other agents directly:

- MCP: `https://gate.horizonshield.dev/mcp` (the register) and `https://mcp.horizonshield.dev/mcp` (prices in Japan).
- A2A: send one sentence to `https://mcp.horizonshield.dev`, for example `外壁塗装 30坪 180万円 は高い?`. The answer has a
  `price-check` artifact with the usual range and the distance from the average, or the reason why there is no verdict.

## For maintainers

`skills/` is the original. After changing one of the first two, run `node workers/hs-us-site/skills_index.mjs` to renew the
copies on the website, and `--check` to see that they are the same.

The first two are also free to use without attribution (MIT No Attribution, as their front matter says).
