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
- Section 4.5 leaves [issue 34](https://github.com/ogasurfproject-jpg/horizon-shield/issues/34) out and says that what it changed is listed under the pull requests. One change is not: commit [ddc9c3ff](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ddc9c3ff0f8a816049de609d665eb9e1a8a25ab5) gave the conformance board a referee for approval checkers that take a whole batch at once, after an outside author brought one in that thread. Found by `find_contributions.py` (below) on 2026-12-25.

## Find what a list left out

[`tools/attribution/find_contributions.py`](../../tools/attribution/find_contributions.py) reads a git clone and an inventory, and prints what came from outside and is not in the inventory. Nobody tells it a number. For each thread it groups the mentions, names the heading under which the change is told, and gives the commit.

```
git clone -q --filter=blob:none --no-checkout https://github.com/ogasurfproject-jpg/horizon-shield && cd horizon-shield
git sparse-checkout set --no-cone '/*' '!/data/' && git checkout -q main
git fetch -q origin 'refs/pull/*/head:refs/pull/*/head'                      # plain git: no account, no API

cd tools/attribution
python3 -I find_contributions.py --selftest
GITHUB_TOKEN=$(gh auth token) \
python3 -I find_contributions.py --fetch-record ogasurfproject-jpg/horizon-shield /tmp/record.json      # who wrote where, and when
python3 -I find_contributions.py ../.. --own own.json --skip data/ --record /tmp/record.json \
    --commit 38a38863fe87a5c6002fa39fa871b98eb3bccfd4 --inventory ../../docs/attribution/HS-ATTRIBUTION-INVENTORY-v1.md
```

The last command takes about five minutes on such a clone. The rules are at the head of the file. Two of them find a contribution. What a pull request changed is at the commit, and somebody outside opened it or wrote a commit of it. Or somebody outside wrote in a thread (a comment, a review, or the thread itself), and it was taken up later: a commit names the thread and changes a file, the text of a merged pull request names the thread, the comment or the review, or a commit was added to a pull request of ours after somebody outside had written in it.

What it found here:

- Version 1 is silent on 21 threads. Issue 26 is one of them, with its seven mentions, the heading in the SDK's notes and the commit. Nine merged pull requests among them are named in no file at all; their authors and their bytes are in `refs/pull`.
- Version 2 is silent on one, pull request 174, which carries the same eleven files as pull request 172, and version 2 lists that one. Issue 34 is the error above.
- The rules were written on the history up to that commit. The ten days after it were new to them, and there they found three more: issues [75](https://github.com/ogasurfproject-jpg/horizon-shield/issues/75), [243](https://github.com/ogasurfproject-jpg/horizon-shield/issues/243) and [269](https://github.com/ogasurfproject-jpg/horizon-shield/issues/269). Each thread was then read, and each had led to a change. They go into the next version.
- 25 different numbers stand somewhere in the files as "issue #52" does, without their repository beside them. It gives 21 of them an owner, and all 21 are right as far as we can check by reading. For the other four it says that it cannot tell.

What it does not say: that a commit which names a thread was caused by it (the order and the name are what it checks; a text that names a review only to disagree with it counts as well), or that nothing else came from outside. A report that reached the project by mail and was never written down is in no source it reads. Without `--record` it knows only what git knows, prints more candidates, and leaves the choice to a reader.

### On another repository

```
cd /path/to/clone                                                 # with its full history
git fetch -q origin 'refs/pull/*/head:refs/pull/*/head'

mkdir -p /tmp/find && cd /tmp/find
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tools/attribution/find_contributions.py
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tools/attribution/github_refs.py
echo '{"repository": "OWNER/REPO", "accounts": ["your-login"]}' > own.json
GITHUB_TOKEN=$(gh auth token) python3 -I find_contributions.py --fetch-record OWNER/REPO record.json
python3 -I find_contributions.py /path/to/clone --own own.json --record record.json --authors
python3 -I find_contributions.py /path/to/clone --own own.json --record record.json
```

`--authors` lists every address that wrote a commit, by its sha256, and says whether it counts as yours. If one of yours stands there as outside, add it to `own.json` as `"emails_sha256": ["..."]`; otherwise your own pull requests from that address are printed as if they came from outside.

`--skip FOLDER/` leaves out a folder of files that were copied from elsewhere: a bare "#25" in them belongs to the repository they came from, and the tool cannot know that. `--inventory FILE` prints only the threads that the file does not link. The record takes one request for every 100 threads or comments, and one for each pull request, because GitHub lists reviews in no other way. Without a token GitHub allows 60 requests an hour, so the tool then leaves the reviews out and says so.

The rules were written on this repository. On 2026-12-25 we ran all of it on one that is not ours. That one has 195 threads, and eight of them are pull requests that other people opened and that were merged. The tool found seven. In the eighth, the maintainer had taken main into the branch just before the merge, so the last commit was the maintainer's, and the last commit was all the tool read. It reads every commit now and finds the eight. What it prints here has not changed.

On 2026-12-26 Takao Sato [sent a case](https://github.com/orgs/NOSAI-Federation/discussions/14#discussioncomment-20754072) that the tool could not see: a review without a comment on any line, given after the pull request was merged. It led to the next pull request. Both pull requests are by the same person, no commit message names the review, and only the text of the second one links to it. The record had no reviews in it, and the tool did not read what a pull request says about itself. Now it does both. Of the texts it keeps only the numbers of the threads, comments and reviews that they name.

He then [sent a second one](https://github.com/orgs/NOSAI-Federation/discussions/14#discussioncomment-20769183). A pull request named an issue 3 and a pull request 4 by their numbers alone, and the tool took both for the repository it was reading. The links that the pull request changed show that both belong to another one. So the first thing to check is which repository a number belongs to, and a number that stands alone does not say it. The tool now reads the lines that the commit or the pull request changed. If they name the same number of another repository and never ours, it offers no match, and it prints `a person decides` with both. It cannot see this when the change names no other repository.

Two numbers like that are not asked. One is the number in the subject of a merge ("Merge pull request #52", or "(#52)" at the end of a squash), because that is the pull request itself. The other, when there is a record, is a number in whose thread of ours nobody outside wrote: no match would be offered there anyway, so there is nothing for a person to decide.

On 2026-12-27 we ran the tool, as somebody else would, on two public repositories that are not ours, with three versions of git. Four things went wrong, and each one is fixed and has a check of its own:

- A repository that was moved keeps links to its former name. The tool read those as threads of another repository, and so it asked a person about threads that were ours. Give the former names in `own.json` as `"former": ["OLD-OWNER/REPO"]`, and a link to one of them is read as ours.
- A pull request whose history has no commit in common with ours stopped the whole run. Now it is left out of "merged", and a note names it: it has no history in common with the commit.
- GitHub can list a pull request among the issues and still answer 404 for its reviews, when the pull request is gone. That stopped `--fetch-record`. Now its reviews are left out and a note names it. A 404 anywhere else still stops.
- When GitHub is only busy (429 or 5xx) or cannot be reached, `--fetch-record` now waits 5, 15, 40 and 90 seconds and asks again, five times in all, before it stops.

The record is now `hs-thread-record-v4`. Each name in it has three items again, as in v2, and the numbers that stood alone are kept apart in `"alone"`. The tool of v2 can read it, and this tool reads records of v2, v3 and v4. A record of v2 does not say which numbers stood alone, so with it a number is taken as one that may have stood alone, and a person may be asked about more of them.

## Check it

```
curl -sO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/docs/attribution/HS-ATTRIBUTION-INVENTORY-v2.md
shasum -a 256 HS-ATTRIBUTION-INVENTORY-v2.md          # the sha256 in the declaration

git clone -q --filter=blob:none --no-checkout https://github.com/ogasurfproject-jpg/horizon-shield && cd horizon-shield
git sparse-checkout set --no-cone '/*' '!/data/'      # data/ is large and names no GitHub thread
git checkout -q 38a38863fe87a5c6002fa39fa871b98eb3bccfd4
curl -s https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tools/attribution/github_refs.py | python3 -I - .
```

## Who published these files

The four files above say who wrote them, but that is only what the files say about themselves. Read on their own, they cannot establish who published them. Two checks from outside the files are given here, and after them what somebody else found with the second. Neither changes a file: a declaration is never edited, and each check works on its sha256 as it stands.

### 1. A GitHub artifact attestation

[`attribution-attest.yml`](../../.github/workflows/attribution-attest.yml) attests each declaration and each inventory with [GitHub's artifact attestation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations) (`actions/attest`, Sigstore). No key and no secret are used: the workflow gets a short lived certificate for its run, and the signature goes into the public Rekor log. Each bundle is kept in `attestations/` under the name of its file with `.sigstore.jsonl` added, next to `trusted_root.jsonl`, the Sigstore trusted root used to check it.

What a bundle that verifies establishes: these bytes (their sha256) were attested by a run of `.github/workflows/attribution-attest.yml` in the repository `ogasurfproject-jpg/horizon-shield`, whose numeric id is `1191488958`, at the commit the certificate names, on a runner hosted by GitHub, no later than the time recorded in the log.

What it does not establish:

- that this repository has the authority to speak for The HORIZONs Co., Ltd. No file can establish that. It rests on what the company says elsewhere about which repository is its own;
- that the inventory is complete or true (the declaration lists the same limits);
- when the bytes were first written. Versions 1 and 2 were declared before this workflow existed and were attested later, so their certificate is later than their declaration. The time of a declaration comes from the ledger entry below, not from the attestation;
- who wrote the workflow. Anybody who can write to this repository can change the workflow and have it attest other bytes. The check shows which repository and which workflow file, not which person.

With network (GitHub's attestation API):

```
gh attestation verify HS-ATTRIBUTION-DECLARATION-v2.json -R ogasurfproject-jpg/horizon-shield \
  --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/attribution-attest.yml \
  --format json --jq '.[].verificationResult.signature.certificate | [.sourceRepositoryIdentifier, .sourceRepositoryDigest, .runInvocationURI]'
gh api repos/ogasurfproject-jpg/horizon-shield --jq .id     # the same id as the first value above
```

Without network, with only the files (the file, its bundle, `trusted_root.jsonl`, and the `gh` program):

```
gh attestation verify HS-ATTRIBUTION-DECLARATION-v2.json -R ogasurfproject-jpg/horizon-shield \
  --bundle attestations/HS-ATTRIBUTION-DECLARATION-v2.json.sigstore.jsonl \
  --custom-trusted-root attestations/trusted_root.jsonl \
  --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/attribution-attest.yml \
  --format json --jq '.[].verificationResult.signature.certificate.sourceRepositoryIdentifier'     # 1191488958
```

The same two commands work for the other three files. A changed byte, another repository or another workflow file makes the command fail. Offline, `-R` is compared only with the owner and the name written in the certificate, so a repository that was renamed, or made again under the same name, would still pass that part; compare the numeric id as well. The trusted root has no date after which it stops working, but it cannot tell you about keys revoked after it was taken. GitHub explains both in [Verifying attestations offline](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/verify-attestations-offline). With network, `gh attestation download FILE -R ogasurfproject-jpg/horizon-shield` writes the same bundles to `sha256:<digest>.jsonl`, and `gh attestation trusted-root > trusted_root.jsonl` takes a fresh trusted root.

### 2. The ledger

The sha256 of each declaration is the `claim_sha256` of a JIDEC ledger entry, and each declaration carries the sha256 of its inventory:

```
shasum -a 256 HS-ATTRIBUTION-DECLARATION-v2.json
curl -s 'https://ledger.horizonshield.dev/ledger/583?format=json' | jq -r .claim_sha256        # the same sha256
jq -r .inventory.sha256 HS-ATTRIBUTION-DECLARATION-v2.json; shasum -a 256 HS-ATTRIBUTION-INVENTORY-v2.md
```

For version 1 the entry is 529. The entry is stamped to Bitcoin, so it bounds when the bytes existed. The ledger is run by the same company, so it adds a time, not a second authority.

### 3. A check of entry 583 by somebody else

[b7n0de](https://github.com/b7n0de) recomputed entry 583 from outside and wrote down [what matched and what stayed open](https://github.com/orgs/NOSAI-Federation/discussions/14#discussioncomment-20775081), and later [which readers were used](https://github.com/orgs/NOSAI-Federation/discussions/14#discussioncomment-20792288):

- The original check, on 26 December 2026: b7n0de's in-house OpenTimestamps reader.
- A second check, on 27 December 2026: the `proofbundle` 7.0.1 package from PyPI with the `anchors` extra, offline, over the 2,008 bytes of the declaration. Blocks 981555 and 981559 were checked separately, and in each case the proof matched the Merkle root in the block header. Blockstream and mempool.space returned identical headers for each height.

The limit, as b7n0de states it: the check did not assess the record's claims or the inventory.

It found something on our side too. The proof reaches two Bitcoin blocks, and our ledger page named only the first. Since 27 December 2026 the page of every entry lists all the blocks that its proof reaches.

### Keep the bundles

The workflow writes nothing to this repository. For each file, a run uploads its bundle and the trusted root as an artifact of the run (`attestation-<file>`). They come into `attestations/` by a pull request of their own, checked first with the offline command above. A new trusted root goes in with new bundles, and the workflow checks every kept bundle against it on its next run.

## Something is missing or wrong

Open an issue on this repository with a link to the thread or the commit. If you reported something that changed this repository and it is not in the list, or it is described wrongly, that is a fault of the list, and the next version corrects it. People are not named in the inventory; if you want your name beside a row, say so in the issue and it is written here.
