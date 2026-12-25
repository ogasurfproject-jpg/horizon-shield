# Attribution of this repository

What this repository uses from others, what came to it from outside, and what could not be established, at one named commit. Each version is a file and a declaration of its sha256. A version is never edited after it is declared; a correction is the next version, and both stay here.

| Version | Inventory | Declaration | State |
|---|---|---|---|
| v2 | [HS-ATTRIBUTION-INVENTORY-v2.md](HS-ATTRIBUTION-INVENTORY-v2.md) | [HS-ATTRIBUTION-DECLARATION-v2.json](HS-ATTRIBUTION-DECLARATION-v2.json), [ledger entry 583](https://ledger.horizonshield.dev/ledger/583) | current; it supersedes v1. Known errors are listed below |
| v1 | [HS-ATTRIBUTION-INVENTORY-v1.md](HS-ATTRIBUTION-INVENTORY-v1.md) | [HS-ATTRIBUTION-DECLARATION-v1.json](HS-ATTRIBUTION-DECLARATION-v1.json), [ledger entry 529](https://ledger.horizonshield.dev/ledger/529) | superseded by v2: its section 4 left out most of what came from outside |

Both versions cover the same commit, `38a38863fe87a5c6002fa39fa871b98eb3bccfd4`. The declarations are in the JIDEC ledger, which is stamped to Bitcoin. A stamp shows that the bytes existed by then; it does not show that a list is complete or right.

## What changed in v2

Takao Sato ([Poke-nushi](https://github.com/Poke-nushi)) found that a report of their own ([#26](https://github.com/ogasurfproject-jpg/horizon-shield/issues/26)), which had led to a fix, was missing from section 4 of v1, and why: v1 had collected full links only. Section 4 of v2 is written again from three sources (every form of reference in the tree, GitHub's own list of what outside accounts opened and wrote, and the messages of the commits). It goes from 17 links to 71 rows, and what was read and left out is listed with the reason. Section 4.6 says what v1 missed.

## Known errors in v2

A declared version is not edited, so an error found later is written here, and the next version corrects it.

- Section 4.6 says that the changes issue 25 led to are named only in code and in commit messages. That is wrong. [The README of musubi-v0](../../workers/hs-ledger/nenrin/musubi-v0/README.md) names the issue and describes the changes, under settle v1.6, settle v1.7 and the grant type door. Found by this project on 2026-12-25.

## Check it

```
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/docs/attribution/HS-ATTRIBUTION-INVENTORY-v2.md
shasum -a 256 HS-ATTRIBUTION-INVENTORY-v2.md          # the sha256 in the declaration

git clone -q --filter=blob:none --no-checkout https://github.com/ogasurfproject-jpg/horizon-shield && cd horizon-shield
git sparse-checkout set --no-cone '/*' '!/data/'      # data/ is large and names no GitHub thread
git checkout -q 38a38863fe87a5c6002fa39fa871b98eb3bccfd4
curl -s https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tools/attribution/github_refs.py | python3 -I - .
```

## Something is missing or wrong

Open an issue on this repository with a link to the thread or the commit. If you reported something that changed this repository and it is not in the list, or it is described wrongly, that is a fault of the list, and the next version corrects it. People are not named in the inventory; if you want your name beside a row, say so in the issue and it is written here.
