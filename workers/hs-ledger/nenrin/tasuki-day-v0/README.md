# tasuki-day v0

One record per closed UTC day, across the public heads of the layers (the gateway coverage log, the SEKI door,
the two FURUI runners, the NENRIN ledger), chained by sha256, stamped with OpenTimestamps and attested in the public
Sigstore Rekor log, on the branch `records/tasuki`. Spec: [TASUKI_DAY_v0.md](TASUKI_DAY_v0.md), which opens with what a
record does not establish.

What a record does not establish is section 0 of the spec; read it before relying on any step below.

## Check one day yourself (five steps)

Each step is one command you can type now. Under each, what it tells you when it does not match. The first record is
of 2026-12-21 and is made at 2026-12-22 00:30 UTC or later; example values for it are added here after it exists.

1. Fetch the record, its proof and its Sigstore bundle.

   ```
   D=2026-12-21
   B=https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/refs/heads/records/tasuki/tasuki-day
   curl -fsS -O "$B/$D.json" -O "$B/$D.json.ots" -O "$B/$D.json.sigstore.json"
   ```

   If not: a 404 on `$D.json` means no record was made for that day (a missed run, a day before 2026-12-21, or a day for which no endpoint answered on any of its three tries). A 404 on
   the `.ots` or the `.sigstore.json` alone means that anchor failed that day; the record says so in the next day's
   `anchors.prev_day_rekor.why`.

2. Take the sha256 of the record and compare it with what the next day's record holds.

   ```
   shasum -a 256 "$D.json"
   N=$(python3 -c 'import datetime,sys; print(datetime.date.fromisoformat(sys.argv[1]) + datetime.timedelta(days=1))' "$D")
   curl -fsS "$B/$N.json" | python3 -c 'import json,sys; print(json.load(sys.stdin)["prev_day"]["sha256"])'
   ```

   If not: the two values differ when the record you hold is not the one the next run read, so one of them was changed
   after the next day was read. No next record yet is a day still at the head of the chain.

3. Check the OpenTimestamps proof (`pip install opentimestamps-client`).

   ```
   ots verify -f "$D.json" "$D.json.ots"
   ```

   If not: "File does not match original" means the proof is over other bytes. "Pending confirmation" means Bitcoin has
   not confirmed it yet: wait for `$D.json.ots.upgraded` (a day or so) and check that one.

4. Check the Sigstore attestation in the public Rekor log, and that it was made by the run that made the record.

   ```
   gh attestation verify "$D.json" -R ogasurfproject-jpg/horizon-shield \
     --signer-workflow ogasurfproject-jpg/horizon-shield/.github/workflows/tasuki-day.yml --source-ref refs/heads/main \
     --deny-self-hosted-runners
   python3 tasuki_day_verify.py . --day "$D" --rekor
   ```

   Without gh, the second command alone reads the entry from the public Rekor API
   (`https://rekor.sigstore.dev/api/v1/log/entries?logIndex=<n>`, one GET) and compares it with the bundle; it does not
   check signatures. If not: "certificate: runInvocationURI" means the attestation is from another run than the one named
   in the record's `read_by`; "does not list <day>.json" means it is over other bytes; "not the entry in the bundle"
   means the public log holds something else at that index. gh's flags bind the workflow, the branch and the runner,
   not the run; the run is bound by the second command.

5. Check the whole chain at once.

   ```
   git clone -q --depth 1 --branch records/tasuki --single-branch https://github.com/ogasurfproject-jpg/horizon-shield.git tasuki-records
   python3 tasuki_day_verify.py tasuki-records/tasuki-day --rekor
   ```

   If not: each day is `holds`, `not_yet` (a proof not yet made or confirmed, an anchor that failed, or a gap before it)
   or `missing` (bytes that do not match their chain, their proof or their run), and `why` names the check.

`tasuki_day_verify.py` is `workers/hs-ledger/nenrin/tasuki-day-v0/tasuki_day_verify.py` on main, standard library only:
`curl -fsSO https://raw.githubusercontent.com/ogasurfproject-jpg/horizon-shield/main/workers/hs-ledger/nenrin/tasuki-day-v0/tasuki_day_verify.py`.

Files here: `tasuki_day.py` (makes one record), `tasuki_day_verify.py` (checks a series), `tasuki_day_test.py`
(`python3 -I -B tasuki_day_test.py . <new dir>`, fake endpoints on 127.0.0.1). Workflow: `.github/workflows/tasuki-day.yml`.
