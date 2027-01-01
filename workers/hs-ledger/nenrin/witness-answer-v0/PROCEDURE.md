# Signed witness answers for a TOOSHI day and a FURUI day record

The helper needs Python 3.8 or later, standard library only.

Status: v0, 2026-11-04; v0.2 for a FURUI day, 2026-11-20. Everything this page uses is in this folder (`workers/hs-ledger/nenrin/witness-answer-v0/` in ogasurfproject-jpg/horizon-shield):

* `witness_answer_v0.py`: the helper. Python 3 standard library only. It builds, signs and verifies an answer, compares a TOOSHI day, and writes the body for the ledger's witness intake. It sends nothing; only `verify --fetch` reads your `key_url`.
* `test_witness_answer_v0.py`: its tests. They block every socket before they start. Run `python3 -I -B test_witness_answer_v0.py` (or `python3 -I -B witness_answer_v0.py selftest`).
* `vectors.json`: answers (v0 and v0.2) and an enrollment with their expected verdicts, signed with the public test key of RFC 8032 section 7.1 TEST 1. The tests rebuild it and compare.
* `fixtures/`: `tooshi_day_2026-11-04.json` is a byte copy of `tooshi/days/2026-11-04.json` in this repository; `pipavlo82_witness_json_20261104.json` is the key document `https://pipavlo82.github.io/keys/witness.json` served on 2026-11-04 (a public key).
* `answers/`: signed answers that outside witnesses sent us and agreed to have published, each kept exactly as sent beside the day record it answers and a copy of the witness's key document. `answers/check_answers.py` checks them offline (CI: core tests).

To take the helper by itself:

    curl -sSfo witness_answer_v0.py https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/witness-answer-v0/witness_answer_v0.py
    shasum -a 256 witness_answer_v0.py

## What this is

You recompute one day yourself, from public endpoints, and sign what you got with a key you serve from your own domain. The answer has one shape for both kinds of day:

* `tooshi-day`: you run `tools/tooshi/tooshi_daily.py` and get the same `day_sha256` as the published day file.
* `furui-day`: you run `nenrin-verify furui-day` on the leaves of one day record and get the same record hash and root.

Only signed answers that verify are counted as outside witnesses. Unsigned records (the plain `tooshi_daily.py --witness`) stay where they are today: they are counted as networks that sent a record, not as witnesses.

## The answer, exactly

A JSON object with these keys and no others:

* `schema`: `"witness-answer-v0"`
* `kind`: `"furui-day"` or `"tooshi-day"`
* `day`: `YYYY-MM-DD` (UTC)
* `day_sha256`: for furui-day, the sha256 of the day record's canonical bytes as the ledger serves them (`facts.record_sha256` in the nenrin-verify output); for tooshi-day, the sha256 of the day view as `tooshi_daily.py` computes it
* `n`: number of leaves in the day record (furui-day); `null` (tooshi-day)
* `root`: the RFC 6962 root the day record names (furui-day); `null` (tooshi-day)
* `leaf_index`: the leaves you checked, ascending, each below `n` (furui-day); `[]` (tooshi-day)
* `recomputed`: only what you recomputed yourself. furui-day: the nenrin-verify step names that were ok for every leaf you list, in the tool's order (`envelope_shape`, `leaf_sha256`, `audit_path`, `signature`, `runner_key`, `bitcoin_anchor`). tooshi-day: `"day_view"`, then the ids of the checks your run actually made (state ok, red or notice), sorted
* `tool`: one line of at most 200 characters, for example `nenrin-verify 0.9.0 furui-day` or `tools/tooshi/tooshi_daily.py sha256:<hex>`
* `observed_at`: `YYYY-MM-DDTHH:MM:SSZ`
* `limits`: 1 to 20 lines of at most 500 characters each, in your own words, saying what this answer does not establish. Details that do not fit in `tool` (more tool digests, the block explorers you used) go in a `limits` line
* `witness`: `{"name", "key_id", "key_url"}`
* `signature`: `{"alg": "ed25519", "key_id", "sig"}` with `sig` the base64 of the 64 byte signature

`key_id` is `"ed25519:"` followed by the first 16 hex characters of the sha256 of your raw 32 byte public key. Anyone can compute it from the key, so your key file needs nothing new.

What is signed (the preimage): the UTF-8 bytes of `"witness-answer-v0\n"` followed by the canonical JSON of the answer without `signature`. Canonical JSON is RFC 8785 (JCS). The answer has no floating point numbers, its integers are within plus or minus 2^53 - 1 and its keys are ASCII, so `json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)` in Python gives the same bytes. In the file, write every whole number plainly: `3`, not `3.0`, `3e0` or `-0`. Two readers can take such a number for two different things, and the signature over the canonical form does not show which one the file held. The helper refuses it, and so does the ledger's intake.

## Your key (once)

Your `key_url` must be an https URL on your own domain or on your own `<you>.github.io`. If you already serve `{"public_key_ed25519_b64": "<base64 of the raw 32 byte key>"}` there, use it as `key_url`. Nothing needs to change in that file.

The `key_url` may instead serve one OpenSSH public key line, the `.pub` file `ssh-keygen -t ed25519` writes:

    ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... [comment]

The base64 is the SSH wire form (RFC 4253 section 6.6, RFC 8709 section 4): the string `ssh-ed25519`, then the string of the 32 byte key, nothing after. Those 32 bytes are your key, and `key_id` is computed from them as above. One line only, with at most one final line feed; no options before `ssh-ed25519`, no other key type, a comment in printable ASCII. The ledger's witness intake reads this line, and so do `verify --fetch` and `verify --key-doc` here. `python3 -I -B witness_answer_v0.py key-of witness.pub` prints the base64 to give as `--pub` and the `key_id`. The signature is still a plain Ed25519 signature over the preimage bytes (`--key`, or `preimage` and `attach-sig` below), not the output of `ssh-keygen -Y sign`, which signs a different structure.

Do not use `raw.githubusercontent.com` for the key of a TOOSHI day. The ledger's witness intake refuses a signed record whose key is served from the host the record walked (`self_witness`), and the base of a TOOSHI day record is the day file on `raw.githubusercontent.com`, so a key there is refused for every TOOSHI day, whoever owns it. The answer itself still verifies; `intake-body` refuses to wrap it, so you learn this before you post. For a FURUI day record the intake takes a key at `raw.githubusercontent.com/<owner>/<repo>/<branch or tag>/<path>` (the ref may also be written `refs/heads/<branch>` or `refs/tags/<tag>`) and counts it as `github.com/<owner>`; a commit SHA as the ref is refused, because GitHub serves commits from any fork under the parent repository's path.

Hosts that serve many people's files (gist, github.com, package registries, file and paste services, path-style S3 endpoints and the like) are refused by the helper exactly as the intake refuses them: the helper's list is the intake's list, and a test in `workers/hs-ledger/test/` holds the two equal. This project's GitHub account is refused by both. This project's own domains (`horizonshield.dev`, `the-horizons-innovation.com`, `ogasurfproject-jpg.github.io`, `oga-surf-project.workers.dev` and their subdomains) are refused by the helper for these two kinds: a TOOSHI day and a FURUI day record are this project's own records, so a key there would be the operator witnessing itself. The intake holds the same four domains: it refuses such a key on a FURUI day record (it walks the ledger), and keeps a TOOSHI day record signed with one, which walks raw.githubusercontent.com, without counting it (`count_reason` `operator`). So the helper is narrower on purpose for a TOOSHI day only. The helper also takes the `key_url` only in one spelling: lower-case host, no port, no query or fragment, a path, no `.` or `..` segment.

Otherwise:

    openssl genpkey -algorithm ed25519 -out witness_key.pem
    openssl pkey -in witness_key.pem -pubout -outform DER | tail -c 32 | base64

Publish the second line's output as `{"public_key_ed25519_b64": "..."}` at your `key_url` (your domain or `<you>.github.io`). The URL must answer directly with 200 (no redirect).

### An OpenSSH key

If your key is an Ed25519 key made by `ssh-keygen -t ed25519 -f witness_key`, you can serve `witness_key.pub` as it is: the ledger's witness intake reads a `key_url` that serves one line `ssh-ed25519 <base64> [comment]` and takes the same 32 byte key from it. What you sign does not change: a plain Ed25519 signature over the exact bytes. `ssh-keygen -Y sign` writes an SSHSIG structure over other bytes, so its output does not verify here. These five steps sign with that key (`witness_key` is the private key file, `witness_key.pub` the public one):

1. Print the public key in the base64 form the helper takes as `--pub` (the 32 key bytes are bytes 19 to 50 of the SSH wire form):

        python3 -c 'import base64,sys; b=base64.b64decode(open(sys.argv[1]).read().split()[1]); print(base64.b64encode(b[19:51]).decode())' witness_key.pub

2. Build the answer with `--pub` in place of `--key`, and with your `key_url` set to the URL that serves `witness_key.pub`; then write the bytes to sign:

        python3 -I -B witness_answer_v0.py build-furui ... --key-url <your key_url> --pub <the base64 from step 1> --out answer.json
        python3 -I -B witness_answer_v0.py preimage answer.json --out preimage.bin

   `build-tooshi` takes `--pub` the same way.

3. Sign `preimage.bin` with the Python `cryptography` package (`python3 -m pip install cryptography`). The output is the 64 raw signature bytes:

        python3 -c 'import sys; from cryptography.hazmat.primitives.serialization import load_ssh_private_key as L; k = L(open(sys.argv[1], "rb").read(), password=None); open(sys.argv[3], "wb").write(k.sign(open(sys.argv[2], "rb").read()))' witness_key preimage.bin sig.bin

   If the key has a passphrase, also install `bcrypt` (`python3 -m pip install bcrypt`), and write `import sys, getpass` in place of `import sys` and `password=getpass.getpass().encode()` in place of `password=None`; it then asks for the passphrase.

4. Attach the signature and check it offline against a key document that holds the same key:

        python3 -I -B witness_answer_v0.py attach-sig answer.json --sig-file sig.bin --out answer.json
        printf '{"public_key_ed25519_b64": "%s"}\n' <the base64 from step 1> > witness.json
        python3 -I -B witness_answer_v0.py verify answer.json --key-doc witness.json

   This prints `VERDICT signed_answer_ok identity <your domain>`. A helper that has the `key-of` command also reads the `.pub` line itself, with `--key-doc witness_key.pub` or `--fetch`.

5. For the ledger, write the record bytes, sign them with the command of step 3, and run `intake-body` again with the same `--vantage`:

        python3 -I -B witness_answer_v0.py intake-body answer.json --vantage "<where you ran it from>" --out body.json
        python3 -c 'import sys; from cryptography.hazmat.primitives.serialization import load_ssh_private_key as L; k = L(open(sys.argv[1], "rb").read(), password=None); open(sys.argv[3], "wb").write(k.sign(open(sys.argv[2], "rb").read()))' witness_key body.json.record rsig.bin
        python3 -I -B witness_answer_v0.py intake-body answer.json --vantage "<where you ran it from>" --record-sig-file rsig.bin --pub <the base64 from step 1> --out body.json

   Then POST `body.json` as in step 6 of a TOOSHI day below.

## A TOOSHI day

The commands use 2026-11-06 as the day; put your day in its place.

1. After 03:47 UTC on the day, fetch the script and note its sha256:

        curl -sSfo tooshi_daily.py https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tools/tooshi/tooshi_daily.py
        shasum -a 256 tooshi_daily.py

2. Run the checks. It only reads public endpoints and sends nothing:

        python3 -I -B tooshi_daily.py --out mine.json

   The last line prints `day_sha256`.

3. Compare with the published day once it is there (`tooshi/days/2026-11-06.json` in the repository):

        curl -sSfo day.json https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/tooshi/days/2026-11-06.json
        python3 -I -B witness_answer_v0.py compare-tooshi --result mine.json --published day.json

   `same` means your day view matches byte for byte. If it differs, the tool names the checks that differ. A check can change during the day when a Bitcoin confirmation arrives between two runs; running soon after the published run keeps that small. Report a difference as it is; do not adjust anything.

4. Build and sign the answer. Either sign with the helper:

        python3 -I -B witness_answer_v0.py build-tooshi --result mine.json --tool-file tooshi_daily.py \
          --name <your handle> --key-url <your key_url> --key witness_key.pem \
          --limit "<a line in your words>" --limit "<another line>" --out answer.json

   or sign with your own tool (the helper's Ed25519 is plain Python, not constant time):

        python3 -I -B witness_answer_v0.py build-tooshi ... --pub <your public key base64> --out answer.json
        python3 -I -B witness_answer_v0.py preimage answer.json --out preimage.bin
        openssl pkeyutl -sign -inkey witness_key.pem -rawin -in preimage.bin -out sig.bin
        python3 -I -B witness_answer_v0.py attach-sig answer.json --sig-file sig.bin --out answer.json

5. Check it as anyone else would:

        python3 -I -B witness_answer_v0.py verify answer.json --fetch

   This fetches your `key_url` (the JSON document or the one ssh-ed25519 line) and prints `VERDICT signed_answer_ok identity <your domain>`.

6. File it at the ledger's existing witness intake (optional, but it gives the answer a time anchored in Bitcoin). The helper wraps the answer in a commitment record and signs the record bytes with the same key, which is what the intake checks today:

        python3 -I -B witness_answer_v0.py intake-body answer.json --vantage "<where you ran it from>" --key witness_key.pem --out body.json
        curl -sS -X POST https://ledger.horizonshield.dev/witness -H 'content-type: application/json' --data-binary @body.json

   The reply carries `sha`, `signed: true` and `signed_domain`. Anyone can read it back at `https://ledger.horizonshield.dev/witness/<sha>`. Records are bundled into a ledger entry daily at 00:30 UTC; the Bitcoin stamp follows. Signing elsewhere works here too: without `--key` the helper writes the record bytes to `body.json.record`; sign that file and run again with `--record-sig-file` and `--pub`.

   Since 1 January 2027 the intake also reads the answer inside the record, and takes the record only when the answer is whole and is the answer of the witness that signed the record. Before that it checked the record's signature and did not look at the answer. `intake-body` writes a record that meets all of it:

   * the record is signed, has mode `commitment` and names `witness.key_url`
   * the answer's witness has the same `name` and `key_url`, and both of its `key_id`s are those of the key that signed the record
   * `commitment` is the answer's `day_sha256`, `base` is the URL of the day record, and `purpose` names its kind and day
   * `observed_at` is not later than the arrival (300 seconds of clock skew are allowed), and the answer's own signature verifies

   Otherwise the reply is 422 `bad_answer`, with the `step` that failed and `why`. After a change of key, sign the answer again before you file it.

   Send the POST with curl, as above, or with a User-Agent header of your own. Today the edge in front of the ledger refuses the default User-Agent of Python's urllib with HTTP 403 (Cloudflare error 1010). This note goes when the edge stops refusing it.

## A FURUI day record

1. Install the reader and check every leaf of the day (it reads only the ledger and the runner). Use nenrin-verify 0.9.0 or later (the current release on PyPI), or the version the day record names, if it names one (then install `nenrin-verify==<that version>`). nenrin-verify needs Python 3.9 or later.

        python3 -m pip install 'nenrin-verify>=0.9.0'
        nenrin-verify --version
        nenrin-verify furui-day 2026-11-03 --leaf 0 > leaf0.json
        nenrin-verify furui-day 2026-11-03 --leaf 1 > leaf1.json

   `facts.n` in the output is the number of leaves. Exit 0 is ok, 3 is not yet (for example the Bitcoin anchor), 1 is a failure. In step 2, add `--tool "nenrin-verify <the version it printed> furui-day"`; without `--tool` the helper writes `nenrin-verify 0.8.1 furui-day` into the answer.

2. Build, sign, verify and file as in steps 4 to 6 above, with `build-furui`:

        python3 -I -B witness_answer_v0.py build-furui --check leaf0.json --check leaf1.json \
          --name <your handle> --key-url <your key_url> --key witness_key.pem --limit "<a line>" --out answer.json

   Steps that were not ok for every leaf are left out of `recomputed`. If the anchor is not yet there, `bitcoin_anchor` is not in the answer, and you can sign a second answer after it lands. The intake stores every record it accepts. Since 1 January 2027 it counts an answer once per witness identity, day record and outcome, on whatever day it is filed again; another one is stored and marked `counted: false`.

## witness-answer-v0.2: a FURUI day that did not match (2026-11-20)

v0 can only say "it matched": a step that failed is left out, and nothing is signed when nothing held. v0.2 lets you sign "it did not match" too. It is for furui-day only; tooshi-day stays v0.

The answer has the v0 keys plus five more:

* `runner_id`: `"runner-1"` or `"runner-2"`, the runner whose day record the answer is about
* `outcome`: `"match"`, `"mismatch"` or `"incomplete"`. A match means every listed step held on every listed leaf. A mismatch means a recomputed value differed or a signature failed. Incomplete means a leaf or the record could not be read
* `failures`: a list of `{"leaf", "step", "detail"}`. `leaf` is a leaf index, or `null` for the day record itself. `step` is a step name above, or `day_record` or `ledger_head`. `detail` is one line of at most 200 characters
* `implementation`: `{"origin", "name", "version", "sha256"}`. `origin` is `"operator-kit"` for the operator's kit and `"own"` for a tool you wrote; `sha256` is that of the script you ran
* `ledger_head`: `{"n", "head", "observed_at"}` from one `GET /ledger/head` in your run, or `null` with a `ledger_head` failure when it did not have that shape

Rules the helper holds (`check_shape_v02`):

* A match names `day_sha256`, `root` and `n`, lists leaves and steps, and carries no failure except a `ledger_head` one.
* A mismatch or an incomplete answer names at least one other failure. It carries the values you obtained, and `null` where you obtained none.
* The preimage starts with `"witness-answer-v0.2\n"`, so a v0.2 signature never verifies as a v0 one, and the other way round.
* An answer without `day_sha256` cannot be filed, because the intake record commits to it. Keep it in your own copy.

Build it with `build_furui_v02` and `finish(obj, pub, seed, SCHEMA_V02)` in `witness_answer_v0.py`. `verify`, `preimage` and `intake-body` read the schema from the answer. `vectors.json` has v0.2 cases: a match, a mismatch, an incomplete answer, one changed after signing, and one read as v0.

The operator's daily audit (check 9 of TOOSHI) reads both runners and both schemas. A mismatch is red, an incomplete answer a notice. A match whose failures name a step other than `ledger_head` is read as malformed and not counted. It also reads your `status.json` and your copy of the answer; see `../witness-kit/WITNESS_KIT.md`.

The operator's kit in `../witness-kit/` makes v0.2 answers for you on GitHub Actions. It uses only the Python standard library and openssl.

## What a verified answer shows, and what it does not

It shows that the holder of the key served at `key_url` signed these hashes, this list of recomputed steps and these limits. It does not show that the holder ran the steps, that the content checked was right, that the day's log is complete, or who the holder is beyond the domain that serves the key. The limits you write are part of what is signed and travel with the answer.

## Joining the draw (proposal, not running yet)

A separate pool for day witnesses is proposed. You would join by signing one enrollment statement, `witness-enroll-v0` (`kinds`, `enrolled_at`, `limits`, `witness`, `signature`; preimage `"witness-enroll-v0\n"` plus canonical JSON), built with `witness_answer_v0.py enroll`. Every statement that verifies, from a domain that is not the operator's, would be listed; one entry per domain. The pool file would be public in the repository, and each draw would record the pool's hash, so you can check that you are in it and that the draw used that pool. This page will say when it is running.
