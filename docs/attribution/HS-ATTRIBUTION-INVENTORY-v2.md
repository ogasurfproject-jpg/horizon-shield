This inventory covers the contents of the public repository horizon-shield at commit 38a38863fe87a5c6002fa39fa871b98eb3bccfd4 and nothing else.

# Attribution inventory v2

Status: version 2. It covers the same commit as version 1 (docs/attribution/HS-ATTRIBUTION-INVENTORY-v1.md, sha256 6eda79deab0eac042c770b5872fc6b34805ea159cd76efbb79437e71c6fe8ef8) and takes its place; version 1 stays in the repository as it was declared. Sections 1, 2, 3 and 5 are version 1's, byte for byte. Section 4 is written again: version 1 had left out most of what came from outside, and section 4.6 says what and why. An empty row or a missing item does not mean that nothing exists; it means it was not found by the searches described in section 6.

Naming rule used in this document: people and personal accounts are not named. Where an outside repository belongs to a personal account, this document gives the repository name and commit and points to the file in this repository that records the full URL. Where a directory or project name carries a word this document does not print, the item is described generically and listed in section 5.

## 1. External code used

### 1.1 Declared package dependencies

Licences in these tables are the `license` field of the matching package-lock.json entry where a lockfile exists. Where there is no lockfile, or the field is absent, the cell says "licence not stated in this repository". "Where from" is what the repository records: the resolved URL in a lockfile, or the package manager implied by the file format when no URL is recorded.

#### Repository root

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| puppeteer-core | 21.11.0 (package.json) | licence not stated in this repository | npm package name only; the root lockfile does not list this name |
| puppeteer | ^21.0.0, locked 21.11.0 (package-lock.json) | Apache-2.0 | https://registry.npmjs.org (resolved URL in package-lock.json) |

The root package.json and the root package-lock.json name different packages (see section 5). Lockfile transitive entries: 107, all resolved from registry.npmjs.org. Licence fields: MIT 75, Apache-2.0 13, ISC 8, BSD-2-Clause 6, BSD-3-Clause 3, 0BSD 1, Python-2.0 1.

#### note-post/note-post

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| puppeteer-core | 21.11.0 | licence not stated in this repository | npm package name only; no lockfile |

#### An internal check tool under tools/ (directory name withheld, see section 5)

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @modelcontextprotocol/sdk | 1.32.1 | MIT | https://registry.npmjs.org |

Lockfile entries: 95, all from registry.npmjs.org. Licence fields: MIT 85, ISC 7, BSD-3-Clause 2, BSD-2-Clause 1.

#### workers/a2a-card-sign

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @a2a-js/sdk | 1.1.0 | Apache-2.0 | https://registry.npmjs.org |
| jose | ^6.2.3, locked 6.2.12 | MIT | https://registry.npmjs.org |

Lockfile entries: 2.

#### workers/a2a-card-sign/interop-matrix

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @a2a-js/sdk | 1.3.0 (package.json) | licence not stated in this repository | npm package name only; no lockfile |
| a2a-sdk[signing] | ==1.2.1 (requirements.txt) | licence not stated in this repository | Python requirements file; no index URL recorded |
| cryptography | >=44 | licence not stated in this repository | Python requirements file; no index URL recorded |
| rfc8785 | ==0.1.4 | licence not stated in this repository | Python requirements file; no index URL recorded |

#### workers/a2a-card-sign/interop-matrix/go-shapes

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| github.com/a2aproject/a2a-go/v2 | v2.9.1-0.20261207153336-1f826801fc88 | licence not stated in this repository | Go module path (go.mod), hash in go.sum |
| github.com/google/uuid | v1.6.0 (indirect) | licence not stated in this repository | Go module path (go.mod), hash in go.sum |
| github.com/google/go-cmp | v0.7.0 (go.sum only) | licence not stated in this repository | go.sum |

#### workers/a2a-card-sign/interop-matrix/jcs-go

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| github.com/gowebpki/jcs | v1.0.1 | licence not stated in this repository | Go module path (go.mod); no go.sum in this directory |

#### workers/hs-kira-proxy

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| wrangler (dev) | ^4.92.0, locked 4.92.0 | MIT OR Apache-2.0 | https://registry.npmjs.org |

Lockfile entries: 89. Licence fields: MIT 51, Apache-2.0 18, LGPL-3.0-or-later 10, Apache-2.0 AND LGPL-3.0-or-later 3, MIT OR Apache-2.0 3, Apache-2.0 AND LGPL-3.0-or-later AND MIT 1, CC0-1.0 1, ISC 1, 0BSD 1.

#### workers/hs-monitor

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| wrangler (dev) | ^4.95.0, locked 4.95.0 | MIT OR Apache-2.0 | https://registry.npmjs.org |

Lockfile entries: 93. Licence fields: MIT 51, Apache-2.0 18, LGPL-3.0-or-later 10, BSD-3-Clause 4, Apache-2.0 AND LGPL-3.0-or-later 3, MIT OR Apache-2.0 3, Apache-2.0 AND LGPL-3.0-or-later AND MIT 1, CC0-1.0 1, ISC 1, 0BSD 1.

#### workers/hs-us-report

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @cloudflare/puppeteer | 1.4.0 | Apache-2.0 | https://registry.npmjs.org |
| wrangler (dev) | 4.141.0 | MIT OR Apache-2.0 | https://registry.npmjs.org |

Lockfile entries: 169. Licence fields: MIT 104, Apache-2.0 30, LGPL-3.0-or-later 10, ISC 8, BSD-2-Clause 5, BSD-3-Clause 3, Apache-2.0 AND LGPL-3.0-or-later 3, MIT OR Apache-2.0 3, Apache-2.0 AND LGPL-3.0-or-later AND MIT 1, CC0-1.0 1, 0BSD 1.

#### workers/hs-og

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| workers-og | ^0.0.27, locked 0.0.27 | licence not stated in this repository (no licence field in the lockfile entry) | https://registry.npmjs.org |

Lockfile entries: 25. Licence fields: MIT 21, MPL-2.0 2, ISC 1, no field 1.

#### workers/hs-verify-gate-azure

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @azure/data-tables | 13.3.2 | MIT | https://registry.npmjs.org |
| @azure/functions | 4.17.0 | MIT | https://registry.npmjs.org |
| @azure/identity | 4.14.0 | MIT | https://registry.npmjs.org |
| @azure/storage-blob | 12.34.0 | MIT | https://registry.npmjs.org |
| azurite (dev) | 3.37.0 | MIT | https://registry.npmjs.org |
| esbuild (dev) | 0.28.2 | MIT | https://registry.npmjs.org |

Lockfile entries: 414. Licence fields: MIT 298, Apache-2.0 84, BSD-3-Clause 14, ISC 12, 0BSD 2, BSD-2-Clause 2, BlueOak-1.0.0 1, a URL in place of an identifier 1.

#### workers/hs-ledger/gcp

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @google-cloud/firestore | ^7 | licence not stated in this repository | npm package name only; no lockfile |

#### workers/hs-verify-gate/gcp

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @google-cloud/firestore | ^7.10.0 | licence not stated in this repository | npm package name only; no lockfile |

#### workers/hs-ledger/nenrin/a2a-conduct-js

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| @a2a-js/sdk (dev) | 1.2.1 | Apache-2.0 | https://registry.npmjs.org |
| express (dev) | 5.2.1 | MIT | https://registry.npmjs.org |

Lockfile entries: 70. Licence fields: MIT 64, ISC 4, Apache-2.0 1, BSD-3-Clause 1.

#### workers/hs-ledger/nenrin/musubi-v0/adapters/aps_receipt

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| agent-passport-system | 8.0.1 | Apache-2.0 | https://registry.npmjs.org; PINS.json also records https://github.com/agent-passport-system/agent-passport-system, tag v8.0.1, commit 56e7b293c6cce232eff0b2891ddf7af85bfe01e3 |

Lockfile entries: 4. PINS.json also records https://github.com/pic-standard/pic-standard at commit 330fdd817ef81d43461ea1787939e0d1cc87d589 as a reference the adapter is compared with; it is not a declared dependency.

#### workers/hs-ledger/nenrin/a2a-conduct-walk (pyproject.toml)

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| setuptools (build) | >=61 | licence not stated in this repository | pyproject.toml; no index URL recorded |
| cryptography (optional, "sign") | >=41 | licence not stated in this repository | pyproject.toml; no index URL recorded |

#### workers/hs-ledger/nenrin/sdk-python (pyproject.toml)

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| setuptools (build) | >=77 | licence not stated in this repository | pyproject.toml; no index URL recorded |
| cryptography | >=41 | licence not stated in this repository | pyproject.toml; no index URL recorded |
| a2a-sdk (optional, "a2a") | >=1.0 | licence not stated in this repository | pyproject.toml; no index URL recorded |
| ca2a-runtime (optional, "ca2a") | ==0.4.0 | licence not stated in this repository | pyproject.toml; no index URL recorded |

#### workers/hs-ledger/nenrin/a2a-python-e2e-v0

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| a2a-sdk[http-server] | ==1.2.1 | licence not stated in this repository | requirements.txt; no index URL recorded |
| nenrin-verify | ==0.11.1 | MIT (this repository's own package, workers/hs-ledger/nenrin/sdk-python) | requirements.txt; no index URL recorded |
| uvicorn | no version given | licence not stated in this repository | requirements.txt; no index URL recorded |

#### workers/hs-ledger/nenrin/priorseal-reader-v0

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| pycryptodome | ==3.21.0 | licence not stated in this repository | requirements.txt; no index URL recorded |
| eth-keys | ==0.6.0 | licence not stated in this repository | requirements.txt; no index URL recorded |
| eth-account | ==0.13.4 | licence not stated in this repository | requirements.txt; no index URL recorded |
| cryptography | ==43.0.3 | licence not stated in this repository | requirements.txt; no index URL recorded |

The file names these four as direct and pins 21 more as their dependencies (25 lines in all), each with an exact version and no licence.

#### workers/hs-ledger/nenrin/registry-witness-v0

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| cbor2 | ==6.1.5 | licence not stated in this repository | requirements.txt compiled by uv with sha256 hashes; no index URL recorded |
| cryptography | ==46.0.7 | licence not stated in this repository | same |
| rfc8785 | ==0.1.4 | licence not stated in this repository | same |
| scitt-cose | ==0.4.3 | licence not stated in this repository | same |
| trace-verify | ==0.4.3 | licence not stated in this repository | same |

Two more lines are pinned as transitive (cffi 2.1.1, pycparser 3.11).

#### workers/hs-ledger/nenrin/survive-v0

| Name | Declared version or range | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| opentimestamps | ==0.4.5 | licence not stated in this repository | requirements.txt; no index URL recorded |

#### Manifests that declare no outside dependency

deno.json (root); workers/hs-ccdb-mcp, workers/hs-cron-dispatch, workers/hs-gemini-audit, workers/hs-mcp, workers/hs-ms-marketplace, workers/hs-pilot, workers/hs-sweep-kicker and workers/hs-ledger/nenrin/sdk (package.json); workers/hs-ledger/nenrin/sdk-go, workers/a2a-card-sign/interop-go and workers/a2a-card-sign/interop-matrix/go (go.mod, standard library only).

### 1.2 Third-party code, data and fonts stored in this repository

| Location in this repository | What | Licence as stated in this repository | Where from, as recorded |
|---|---|---|---|
| workers/a2a-card-sign/interop-go/a2acrypto/ | Seven files of the a2acrypto package of a2a-go v2.6.0; one import line changed; export_canon.go and a2a/agent.go are stated to be this project's | Apache-2.0 (UPSTREAM_LICENSE) | https://github.com/a2aproject/a2a-go, commit ebf17c56ef7e63c72883a45454a538bbc0df66b8 |
| workers/a2a-card-sign/interop-matrix/go/a2acrypto/ | The same package, replaced by refresh_upstream.sh with import paths rewritten; export_canon.go is stated to be this project's | Apache-2.0 (UPSTREAM_LICENSE) | https://github.com/a2aproject/a2a-go.git; per-file sha256 in UPSTREAM_SHA256.txt; the commit of the current copy is not recorded in the files read |
| tools/tsunagi/expected/cll-ed8cd5e/ | Vector sets of the checkpointed-local-log reference repository | Apache-2.0 (LICENSE-APACHE copied with them) | https://github.com/action-state-group/checkpointed-local-log, commit ed8cd5e0 |
| tools/tsunagi/expected/trace-anchor-inclusion-v1/ (27 files) | TRACE conformance vectors, anchor inclusion | Apache-2.0 | agentrust-io/trace-spec at e349f18f |
| tools/tsunagi/expected/trace-canonicalization-v1/ (4 files) | TRACE conformance vectors, canonicalization | Apache-2.0 | agentrust-io/trace-spec at e349f18f |
| tools/tsunagi/expected/trace-policy-resolution-v1/ (18 files) | TRACE conformance vectors, policy bundles and manifest | Apache-2.0 | agentrust-io/trace-spec at e349f18f |
| tools/tsunagi/expected/trace-registry-verifier-v1/ | conformance/verifier-v1.json of the TRACE registry | Apache-2.0 and CC BY 4.0 (credited under both, as the README states) | agentrust-io/trace-registry at 7eab4ee4 |
| workers/hs-ledger/nenrin/trace-intake-v0/fixtures/ (28 files) | TRACE conformance vectors, embedded unchanged | Apache-2.0 (NOTICE, SOURCE.json) | https://github.com/agentrust-io/trace-spec, commit 4c7d6eccc468c87f2d00e02118b29164a4a5479b |
| workers/hs-ledger/nenrin/registry-witness-v0/fixture/registry/ | TRACE registry data files, copied unchanged | CC BY 4.0 (NOTICE) | https://github.com/agentrust-io/trace-registry, commit 555f27afb3acc4fc145d8c9275657f31cef37bef (SOURCE_COMMIT) |
| workers/hs-ledger/nenrin/trace-bind-v0/sources/ (5 files) | Producer key files and two submitted records of the TRACE registry | CC BY 4.0 (as stated in trace-terms-v0/README.md) | https://github.com/agentrust-io/trace-registry, commit 58850e9d0f7113be2a4c89b3c2e7b03447f2dcce |
| tools/erc8404/erc-8404_9952d15e.md | The text of ERC-8404, byte for byte | CC0 (the ERC's own copyright section, as the README states) | https://github.com/ethereum/ERCs, commit 9952d15e9791afe661e6e6d2510009d00e14035f |
| tools/x402_check_payment/source/ (32 files) | Seven payment check cases with recorded RPC answers, and the source repository's LICENSE | Apache-2.0 | Public repository "invinoveritas" (personal account), commit d860b8dc0e539dc7c9a888e2600196a94804ad4c; full URL in tools/x402_check_payment/source/README.md |
| tools/x402_check_payment/source-b2f7257/ (3 files) | Two changed case files from a later commit of the same repository | Apache-2.0 (refers to ../source/LICENSE) | Same repository, commit b2f72579c396d9018ac7a8bc73105637df90a78c; full URL in the README there |
| tools/x402_receipt/source/ (8 files) | One recorded delivered-resource payment receipt with its signed files, and LICENSE | Apache-2.0 | Same repository, commit 358ece051c06356f921b4070185882e9b44da3d2; full URL in tools/x402_receipt/source/README.md |
| tools/tsunagi/expected/check-payment-v0.json, check-payment-v1.json, x402-delivered-resource-v0.json, x402-delivered-resource-v1.json | Corpora built from the three directories above plus changed copies | as the source directories | Built by tools/x402_check_payment/build_corpus.py and tools/x402_receipt/build_corpus.py |
| tools/peer_head/captures/ (1 capture and its sha256) | One response of an outside service's public ledger API, taken on 2026-12-03 | licence not stated in this repository | Request URL recorded in tools/peer_head/README.md |
| workers/hs-ledger/nenrin/musubi-v0/fixtures/ (two subdirectories whose names carry a personal account name) | Approver vectors with a reference verifier and its Ed25519 code; leg 1 regression vectors | Vectors CC0-1.0; verifier code MIT (LICENSE copied) | Public repository "preaction-governance-conformance" (personal account), commits 9860841, bcf6592 and bc02683; full URLs in the README of each subdirectory and in musubi-v0/README.md |
| workers/hs-ledger/nenrin/sdk-python/src/nenrin_verify/_repo/musubi-v0/fixtures/ | Copies of the two subdirectories above, shipped in the Python package | as above | Copied from this repository (VENDORED.json) |
| workers/hs-ledger/nenrin/musubi-v0/ca2a-companion-v0/rehearsal/sidecar_swap_control/ | A negative control (two changed records), its manifest, SHA256SUMS and licence; check_swap.py is stated to be this project's | MIT (UPSTREAM-LICENSE.txt) | Public repository "Verifiable-Agent-Trust-Envelope" (personal account), commit f8fa1478d6ac4bb454bb9bbf0bc46f941d316e36; full URL in the README there |
| workers/hs-ledger/nenrin/vate-s3-v0/vate-capture-b3b6d4f/ (19 files and LICENSE) | S3 observation example capture, unchanged | Apache-2.0 | Same repository, commit b3b6d4f9610e159e92d3b41b66e72fc7251758dc; full URL in vate-s3-v0/README.md |
| docs/agentproto-4.4/outside/reader_4_4.py | A reader written outside this project and sent directly, kept byte for byte | MIT (as the README states; licence notice in the file) | Not from a repository; sent on 2026-12-08; sha256 in docs/agentproto-4.4/outside/README.md |
| tools/tsunagi/expected/yoriai-*/ (7 directories, 23 files) | Conformance vectors of the YORIAI project | licence not stated in this repository | Repository "yoriai" of the same owner as this repository, at the commits named in each directory name; recorded in tools/tsunagi/README.md |
| workers/hs-us-report/assets/Geist-Variable.woff2, GeistMono-Variable.woff2; identical copies in assets/us/fonts/ and workers/hs-us-site/public/assets/fonts/ | Geist and Geist Mono variable fonts | SIL Open Font License 1.1 (workers/hs-us-report/assets/LICENSE.geist-fonts.txt; the other two copies state it in a CSS comment only) | Download URL and version not recorded |
| workers/hs-us-report/src/data/zips.json, counties.json, metros.json | ZIP to county and county to metro tables | ZIP to county: CC BY 4.0 (GeoNames, as stated in geo.js); county to metro: MIT (Act Now Coalition regions package, LICENSE.actnow-regions.txt) | https://download.geonames.org/export/zip/ and https://www.census.gov/geographies/reference-files/time-series/demo/metro-micro/delineation-files.html (src/sources.js) |
| workers/hs-law-watch/test/live/ (2 HTML files) | Two web pages of the Ministry of Health, Labour and Welfare of Japan, captured on 2026-09-26 through a third-party scraping service; the pages load jQuery 3.2.1 by URL | licence not stated in this repository | Page ids map to URLs in workers/hs-law-watch/src/sources.js; capture noted in test/live_smoke.mjs |
| workers/a2a-task-evidence/canon-v0/ (vectors TE-00 to TE-03) and the derived corpora tools/tsunagi/expected/a2a-task-evidence-canon-v0-*.json | Test vector inputs derived from an outside example payload | Apache-2.0 (NOTICE) | An outside organisation's public repository; name withheld under this document's naming rule (section 5); repository, commit and NOTICE text recorded in workers/a2a-task-evidence/canon-v0/NOTICE |
| tools/tsunagi/expected/erc8404-v4-lab-v0.json | Controls and expected outputs copied unchanged from a published lab archive | Apache-2.0 (as stated) | Repository name withheld under this document's naming rule (section 5); recorded in tools/tsunagi/README.md and tools/erc8404/README.md |

### 1.3 Third-party resources referenced by URL and loaded when a page is viewed (not stored here)

| Resource | Version as referenced | Licence as stated in this repository | Where referenced |
|---|---|---|---|
| Cloudflare Web Analytics beacon (static.cloudflareinsights.com/beacon.min.js) | none | licence not stated in this repository | 881 files |
| Google Fonts stylesheets (fonts.googleapis.com), 26 families including Noto Sans JP, Noto Serif JP, Inter, JetBrains Mono, IBM Plex Sans JP, Zen Kaku Gothic New | none | licence not stated in this repository | 427 files |
| Leaflet (unpkg.com/leaflet) | 1.9.4 | licence not stated in this repository | map.html |
| Leaflet.heat (unpkg.com/leaflet.heat) | 0.2.0 | licence not stated in this repository | map.html |
| Tabler icons webfont (cdn.jsdelivr.net/npm/@tabler/icons-webfont) | 3.30.0 | licence not stated in this repository | hacker/index.html, hacker/demand/index.html |
| Wrangler configuration schema (unpkg.com/wrangler/config-schema.json) | 4.149.0 | licence not stated in this repository | 4 files (wrangler configuration) |

### 1.4 Outside code that the conformance board fetches and runs (not stored here)

tools/tsunagi/implementations.json lists 54 implementation rows; 23 are marked as not this project's, from 16 outside repositories, each fetched from its own repository at run time. The board also runs an outside ledger checker (VLC-1, stated as MIT) installed from a PyPI wheel pinned by sha256 (tools/tsunagi/README.md). These are not itemised here; see section 5.

## 2. Public specifications implemented

"Code" means the cited file implements or checks the specification; "docs" means the repository describes its use of it in prose.

| Specification | Evidence | Where in the source |
|---|---|---|
| RFC 8785 (JSON Canonicalization Scheme) | code | recompute.js:47; workers/a2a-card-sign/README.md:3 |
| RFC 8032 (EdDSA, Ed25519) | code | docs/agentproto-4.4/check.py:87 |
| RFC 6962 and RFC 9162 (Certificate Transparency Merkle trees) | code | tools/trace_anchor/hs_trace_anchor_test.py:5; tools/cll_signed_checkpoint_reader/rc_check.py:5 |
| RFC 3161 (Time-Stamp Protocol tokens) | code | tools/work-acceptance/war145_check.py:520 |
| RFC 8949 (CBOR) and RFC 9052 (COSE) | code | tools/cll_signed_checkpoint_reader/oc_check.py:4; tools/cll_signed_checkpoint_reader/sig03_check.py:3 |
| RFC 9679 (COSE Key Thumbprint) and RFC 9964 (ML-DSA in COSE) | code | tools/cll_signed_checkpoint_reader/sig03_check.py:4 |
| draft-mih-scitt-checkpointed-local-log (-02, -03) | code | tools/cll_signed_checkpoint_reader/sig03_check.py:3 |
| SCITT (COSE receipts, via scitt-cose) | dependency and docs | workers/hs-ledger/nenrin/registry-witness-v0/requirements.txt:238; tools/cll_signed_checkpoint_reader/README.md:8 |
| RFC 7515, RFC 7517, RFC 7518 (JWS, JWK, JWA; ES256) | code | workers/hs-verify-gate/src/worker.js:288; workers/a2a-card-sign/interop-go/a2acrypto/jwks.go:29 |
| RFC 7638 (JWK Thumbprint) | code | workers/hs-ledger/nenrin/contrast-v0/contrast_v0.mjs:52 |
| RFC 6979 and FIPS 186-5 (deterministic ECDSA, P-256) | code | tools/decision-receipts-reader/0.4/dr_check.py:1519, 2590 |
| RFC 8259 (JSON), RFC 4648 (Base64), RFC 3986 (URI), RFC 8392 (CWT) with RFC 7519 (JWT) claims | code | tools/decision-receipts-reader/0.2/dr_check.py:82, 336, 639, 683 |
| RFC 3339 (timestamps) | code | tools/cll_signed_checkpoint_reader/oc_check.py:4 |
| RFC 9116 (security.txt) | code | workers/hs-ledger/src/worker.js:943 |
| RFC 8615 (well-known URIs) | docs | ops/MCP_CONDUCT_WELLKNOWN_v1_draft.md:13 |
| W3C did:key (DID method) | code | workers/hs-ledger/nenrin/sdk-python/src/nenrin_verify/provenance.py:1077 |
| W3C Verifiable Credentials (eddsa-jcs-2022 proofs) | docs | workers/hs-ledger/nenrin/vouch-pin-v0/README.md:4 |
| JSON Schema (draft 2020-12 dialect) | code | tools/erc8404/hs_v4_reader.py:49 |
| A2A 1.0 (Agent Card signing, section 8.4) | docs | workers/a2a-card-sign/README.md:3 |
| MCP (Model Context Protocol, JSON-RPC 2.0) | docs | workers/hs-mcp/README.md:91 |
| AP2 (Agent Payments Protocol, Cart Mandate attachment) | docs | workers/hs-mcp/README.md:54 |
| x402 (HTTP 402 payments) | docs | tools/x402_receipt/README.md:3 |
| EIP-3009 and EIP-712 | code | tools/x402_check_payment/reader.py:2; tools/x402_receipt/build_corpus.py:305 |
| ERC-8404 (Recomputable Verification Receipts, draft) | code | tools/erc8404/erc8404_corpus.py:2 |
| OpenTimestamps | docs and dependency | workers/hs-ledger/nenrin/survive-v0/README.md:16; workers/hs-ledger/nenrin/survive-v0/requirements.txt:1 |
| Bitcoin block header consensus rules (proof of work) | code | docs/agentproto-4.4/check.py:418 |
| BIP-340 (Schnorr signatures) and Nostr NIP-01 | code | recompute.js:7, 423 |
| drand (public randomness rounds) | code | workers/hs-ledger/nenrin/coordinate-v1/freshness_v2.py:13 |
| TRACE (AgenTrust TRACE specification and registry) | docs | tools/trace_anchor/README.md:42; tools/tsunagi/README.md:166 |
| in-toto Statement v1 (code) and SLSA (docs) | code and docs | tools/decision-receipts-reader/0.2/dr_check.py:39; workers/hs-ledger/nenrin/ring-v1/ring_to_intoto.py:6 |
| OpenTelemetry (span attributes) | code | workers/hs-ledger/nenrin/sdk-go/nenrinverify/trace.go:434 |
| OpenID Connect Discovery 1.0 and OAuth 2.0 JWTs | code | workers/hs-ledger/nenrin/issuer-keys-v0/issuer_keys.mjs:64; workers/hs-ledger/nenrin/idp-bind-v0/idp_bind.mjs:1 |
| SPIFFE (trust domains) | code | workers/hs-ledger/nenrin/contrast-v0/contrast_v0.mjs:110 |
| schema.org (JSON-LD) | code | generate_blog.py:209 |
| Citation File Format 1.2.0 | docs | CITATION.cff:1 |
| SPDX licence identifiers | code | workers/a2a-task-evidence/canon-v0/canon.py:1 |

Named in the repository but no implementation found in the files searched: Sigstore Rekor and Certificate Transparency as systems (workers/hs-ledger/nenrin/NENRIN_SPEC_v1.md:47, named as related components), RFC 9421 (one mention in an ops note, ops/landscape_agent_trust_20260906.md:53).

## 3. Public data sources used

Source names are given in English. Where the repository writes the name in Japanese, the English rendering is this document's; the URL is as written in the repository.

### 3.1 Observation sources of the construction cost dataset (data/jccdb-obs-v2/sources/, 2,485 source records)

Each record states a publisher, URL, retrieval date, sha256 and licence. Grouped by publisher:

| Source (publisher) | Records | Licence as stated | Representative URL as written |
|---|---|---|---|
| U.S. Department of Labor, Wage and Hour Division (wage determinations published on SAM.gov) | 2,213 | US-PD-17USC105 | https://sam.gov/wage-determination/AK20260001/2 |
| U.S. Census Bureau (Building Permits Survey; Survey of Construction with HUD; Economic Census; construction spending) | 85 | US-PD-17USC105 | https://www.census.gov/construction/bps/ |
| U.S. Bureau of Labor Statistics (PPI, OEWS, QCEW, CPI, ECI) | 42 | US-PD-17USC105 | https://www.bls.gov/ppi/ |
| U.S. Army Corps of Engineers, Cost Engineering, Walla Walla District | 13 | US-PD-17USC105 | https://www.nww.usace.army.mil/missions/cost-engineering/ep1110-1-8/ |
| U.S. Federal Highway Administration (price trends; NHCCI) | 10 | US-PD-17USC105 | https://www.fhwa.dot.gov/programadmin/pricetrends.cfm |
| U.S. Federal Transit Administration, Capital Cost Database | 1 | US-PD-17USC105 | https://www.transit.dot.gov/capital-cost-database |
| U.S. Department of Housing and Urban Development, Office of Capital Improvements | 1 | US-PD-17USC105 | https://www.hud.gov/helping-americans/public-indian-housing-capfund |
| U.S. Federal Emergency Management Agency, Schedule of Equipment Rates | 1 | US-PD-17USC105 | https://www.fema.gov/assistance/public/tools-resources/schedule-equipment-rates |
| U.S. Department of Defense, Unified Facilities Supplement (published on WBDG) | 1 | US-PD-17USC105 | https://www.wbdg.org/dod/ufc/ufs-3-701-01 |
| City open-data portals (Austin, Boston, San Diego, San Francisco, Seattle, New York City, and the portal at data.nola.gov) | 7 | OPEN-TERMS | https://data.austintexas.gov/d/3syk-w9eu |
| New Jersey Department of Transportation | 1 | OPEN-TERMS | https://dot.nj.gov/transportation/business/aashtoware/estimation.shtm |
| Montana Department of Transportation; South Dakota Department of Transportation | 2 | restricted | mdt.mt.gov; dot.sd.gov (host as recorded) |
| Ministry of Land, Infrastructure, Transport and Tourism of Japan (MLIT), head office bureaus (labour unit prices, engineer unit prices, deflators, construction package rates, government building budget unit prices) | 40 | PDL1.0 | https://www.mlit.go.jp/tec/gyoumu_tanka.html |
| MLIT construction statistics, provided through e-Stat | 20 | GOV-STD-2.0 | https://www.e-stat.go.jp/ (dataset pages; full URLs in each record) |
| MLIT regional development bureaus (Hokkaido, Tohoku, Kanto, Hokuriku, Chubu, Kinki, Chugoku, Shikoku, Kyushu) and the Okinawa General Bureau of the Cabinet Office | 45 | PDL1.0 for 40; restricted for 5 | https://www.ktr.mlit.go.jp/gijyutu/gijyutu00000041.html |
| Nara Prefecture, prefectural land management department | 3 | restricted | www.pref.nara.lg.jp (host as recorded) |

All 2,485 records parsed and every one states a publisher and a licence. A copy of 23 of these records sits in workers/hs-jccdb-obs/test/fixtures/obs2/sources/ as test fixtures.

### 3.2 Sources cited by the U.S. report worker (workers/hs-us-report/src/sources.js, 20 entries)

U.S. Bureau of Labor Statistics OEWS (https://www.bls.gov/oes/tables.htm); U.S. Census Bureau import and AIES data (https://www.census.gov/trade/downloads/2026/Merch/im_m/IMDB2607.ZIP, https://www2.census.gov/programs-surveys/aies/data/2024/); BLS PPI via FRED (https://fred.stlouisfed.org/series/WPUSI012011); GeoNames postal codes (https://download.geonames.org/export/zip/); Census metro delineation files; state transportation specifications (Texas, California, Florida); Federal Trade Commission pages and 16 CFR Part 429 (https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-429); EPA RRP program (https://www.epa.gov/lead/renovation-repair-and-painting-program); state statutes (Texas, California, Maryland); state licence search pages (Texas TDLR, California CSLB); City of Austin permit exemptions. Each entry carries its own URL in that file.

### 3.3 Sources watched by the law-watch worker (workers/hs-law-watch/src/sources.js)

Japanese government publications read by URL: e-Gov law API (https://laws.e-gov.go.jp/api/2/), e-Gov public comment feeds (https://public-comment.e-gov.go.jp/rss/), the Official Gazette (https://www.kanpo.go.jp/), Ministry of Health, Labour and Welfare pages (https://www.mhlw.go.jp/), MLIT regional bureau unit price pages, and U.S. federal pages also listed in 3.1. Mirrored copies of three U.S. sources are in data/law-watch/mirror/.

### 3.4 Corroborating public pages for the renovation price ranges (data/souba-db.basis.json)

The file lists, per row of data/souba-db.json, public web pages found on 2026-10-18 that state a price for comparable work. The file says these were found afterwards and are not the material the ranges were first set from (see section 5).

### 3.5 Sources named by the renovation price data (data/)

These are the sources that the price and estimating files in data/ name themselves, in a field called source, sources, description, note or updated_by, or in a source field inside a note on material price rises. No URL is recorded for any of them. Where a file writes a name in Japanese, the English rendering is this document's. Whether every figure in a file can be traced to the sources it names is not established (section 5). Line numbers are those of the file at the commit above.

| File (field, line) | Sources named |
|---|---|
| data/souba-db.json (_meta.sources, line 8); data/souba-db-2.2.0.json (_meta.sources, line 6) | Nurikae construction data, December 2025 (2,655 jobs); Reshop Navi tally, February and March 2026; Teigaku roof renovation unit price table, 2026; Reform Guide, 2026 edition; Takara Standard renovation case collection; SHUKEN Re results as of 2026; a survey of 205 termite control companies, April 2026; Economic Research Association, Sekisan Shiryo pocket edition, renovation, 2026; Mitsumore window grille installation costs, 2026 (unit and work costs given apart); Reforma window grille installation and repair costs, 2026; Soken Reform, window grille retrofit costs, 2026. No URL recorded |
| data/souba-db.json (_meta.updated_by, line 7); data/souba-db-2.2.0.json (_meta.updated_by, line 5) | Supervised by the project's supervisor, with field experience stated as 30 years. Later additions are stated as checked against several public price sources, and one set of rows against one job of a member contractor. No URL recorded |
| data/sekou-correction-v1.json (_meta.sources, line 7; _meta.description, line 5) | Reform Guide construction unit price survey, 2026; Ace Interior construction unit price table; a tile work unit price survey, 2023 to 2026; the field experience of the project's supervisor (30 years). The description says the factors come from web research and that field experience. No URL recorded |
| data/zaisai-db.json (line 1364), data/zaisai-db20.json (line 2508), data/zaisai-db32.json (line 1012): the source field of a note on material price rises | Craft Bank Research Institute, April 2026; Japan Federation of Construction Contractors, January 2026; Economic Research Association, April 2026. Named for that note, not for individual prices. No URL recorded |
| data/zaisai-db29.json (line 1199): the same kind of note | Craft Bank Research Institute, April 2026; Japan Federation of Construction Contractors, January 2026. Named for that note, not for individual prices. No URL recorded |
| data/reno-labor-bom-80sqm.json (note, line 3) | States that it follows the public works design labor unit prices, 2026 edition. No URL recorded |
| data/reno-bom-80sqm.json, -v2.json, -v3.json, -v4.json (note, line 3) | States that it follows this project's own construction cost dataset (JCCDB v1.2) and is supervised by the project's supervisor (30 years of field experience). No outside source named |
| data/bom-summary-v2.json (_meta.source, line 6), -v3.json (line 6), -v4.json (line 7) | Other files of this repository: reno-bom-80sqm-v16.json, reno-bom-80sqm-v22.json and reno-bom-80sqm-v22-CLEAN.json (v22.4). None of these three files is at this commit |
| data/hs_real_cases_stats.json (_meta.description, line 7; _meta.data_period, line 6) | The project's own case records (98 cases, 2023 to 2026). No outside source |
| No source named: data/regional-material-coeff.json (note, line 3; reason, line 18), data/reno-bom-80sqm-v5.json and -v6.json (note, line 3), and the other 28 zaisai-db files | The notes give a date, a change or a reason for regional differences, but no source |

## 4. Fixes and reports received from outside

Selection: a person outside the project opened a pull request that was merged, or reported a problem, gave cases or notes, or asked a question, and this repository changed because of it, at or before the commit this document covers. The last column names the commits of this repository in which the change is. What was read and set aside is in section 4.5, with the reason.

### 4.1 Pull requests from outside that were merged (16)

| Pull request | What it changed | Commit |
|---|---|---|
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/20 | Section 6 of the second paper's manuscript, the witness's side | [335ae609](https://github.com/ogasurfproject-jpg/horizon-shield/commit/335ae609ba01a1c42404723aacb526eb5da756c1) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/23 | BECOME_A_WITNESS.md: a second layer on Linux (socket wrapper, address rules, a kernel level test) | [dd61e2ae](https://github.com/ogasurfproject-jpg/horizon-shield/commit/dd61e2aef2ad301a5f0f2b7c10ad1451b5f71bc3) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/24 | BECOME_A_WITNESS.md: vendoring the responder pinned by a manifest of hashes | [1c3fdd2f](https://github.com/ogasurfproject-jpg/horizon-shield/commit/1c3fdd2f9bc37591b816d1e641a1e99086944911) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/30 | interop-v0.2/edge: one fixture per rule section 5 pins, and two open questions about the text | [7546b106](https://github.com/ogasurfproject-jpg/horizon-shield/commit/7546b106ec37f9298725e2cfcc5c4647f2ebe08e) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/36 | A row on the conformance board: a NENRIN verifier written from VERIFIER.md alone | [bb2e7ce2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/bb2e7ce2a3829eca9293b8aadae53559619652d0) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/38 | A row on the conformance board: an independent verifier for trace-intake | [7fc45638](https://github.com/ogasurfproject-jpg/horizon-shield/commit/7fc4563873ce2e367b5dfbb14025f2d813d3d5f9) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/40 | interop-v0.2/action-presence: the degenerate action rule of section 5 as fixtures | [b173e982](https://github.com/ogasurfproject-jpg/horizon-shield/commit/b173e98277da0093e7a3bbdfd8f770fe1791ac84) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/41 | The witness reader's workflow refuses a comparison with a ledger it could not read, with a test | [92abf430](https://github.com/ogasurfproject-jpg/horizon-shield/commit/92abf430fd69e8342880d3cc6ef204d94f6aaea7) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/42 | A row on the conformance board: a reader for nenrin-action-presence | [7734ac94](https://github.com/ogasurfproject-jpg/horizon-shield/commit/7734ac94f9fa23143c7b0533c791c61fd348cb46) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/44 | A row on the conformance board: the verifier of pull request 36 on the interop-v0.3 corpora | [0a3cb134](https://github.com/ogasurfproject-jpg/horizon-shield/commit/0a3cb1341f41a8cfb6275f699060b9aaaa92f60f) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/53 | A workflow that runs the occurrence-binding cases against this project's recorded pilot runs | [74a65ccd](https://github.com/ogasurfproject-jpg/horizon-shield/commit/74a65ccdd1a109d29c14647adf4cd75a41440c40) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/54 | README.md: the badge of the conformance run on the agent-evidence-vectors corpus | [225ff80a](https://github.com/ogasurfproject-jpg/horizon-shield/commit/225ff80a974313abd5ef7c276d13e195600b912a) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/64 | A comparison of this project's APS reader (revision 2) with an outside reader's report, in continuous integration | [37f38e61](https://github.com/ogasurfproject-jpg/horizon-shield/commit/37f38e6109acd5bc10b5336f8667ef5bec38897f) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/76 | The agent-evidence-vectors package pinned at 0.36.3, and the witness sets checked by corpus member | [b5c3737e](https://github.com/ogasurfproject-jpg/horizon-shield/commit/b5c3737e59a26c5ddebace591c1eedd818279efe) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/196 | Four card signature vectors folded into the group s3-unknown-fields; reverted the same day in pull request 198, because the board pins that group by sha256, and landed as a group of their own in pull request 202 | [ea5ed2b5](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ea5ed2b50e740f92093b9d5132c7fd6fcbf2f4e2) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/197 | The survive drill reads the copy this repository keeps, not the canonical one | [fa66848d](https://github.com/ogasurfproject-jpg/horizon-shield/commit/fa66848d105b05914fcf6fd462fa7e11ea9b06c4) |

### 4.2 Reports, notes and questions in this repository's own threads (25)

| Where | What came from outside | What changed | Commits |
|---|---|---|---|
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/10 | A report for the register of report shapes: a read that does not name its venue is blind, not empty (first filed as issue 8, filed again so that the form applied) | Recorded by the gate as mould-gh-10 on 2026-08-20. The record is on the gate, not in this tree | none in this tree |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/23#issuecomment-5823588351 | The deployment steps in BECOME_A_WITNESS.md assumed that the service unit was already installed | The step installs and enables the unit on a first deploy | [0fad9b24](https://github.com/ogasurfproject-jpg/horizon-shield/commit/0fad9b246263a8571376faebfc0b12486be16ffe) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/25 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/25#issuecomment-5870535144 | Repeated attempts to break the first signed contract (a2a-contract-v0): grant keys that no reader knew, a child grant wider than its parent on several axes, badly typed grant values, approvals bound to a handle, and a proof that a batch names a record only among the refused ones, with five vectors for it | Undeclared grant keys are refused; a child grant must narrow on every axis; every key has a type; approvals are bound to the contract's sha256 (settle v1.6); an anchor through a batch must name the record as a listing (settle v1.7) | [4c6b5b53](https://github.com/ogasurfproject-jpg/horizon-shield/commit/4c6b5b534b1c3ccb227fcf504592909eaf707780), [25422d34](https://github.com/ogasurfproject-jpg/horizon-shield/commit/25422d349f7ceb367f3f23630a2308ce753a61b8), [2f07f267](https://github.com/ogasurfproject-jpg/horizon-shield/commit/2f07f2674f98a7c59e3b9cee1a04d5cfe552d72e), [7fe98008](https://github.com/ogasurfproject-jpg/horizon-shield/commit/7fe98008bdf8629cd1e42480128feb0b4a9addd7), [05bca753](https://github.com/ogasurfproject-jpg/horizon-shield/commit/05bca753eab9b8b3b35f102a992d938f1a41b0d6), [ce6f98be](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ce6f98be3a6a037a6fc0819088d06f831e731928), [9c2bec8e](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9c2bec8e72a30c8b57c8eb6176a27f673fd09cb8) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/26 | Two faults of nenrin-verify 0.2.2, with a reproduction: `receipt` and `receipts` fed different checks, and a refused preflight was shown as authorized before execution | One receipt set, and a refused preflight establishes nothing (nenrin-verify 0.2.3) | [88dd8c0f](https://github.com/ogasurfproject-jpg/horizon-shield/commit/88dd8c0f815cca531014ba688a86ab7b9add1588) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/27 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/27#issuecomment-5895642128 | An endpoint claim that names another URL than the one that served the request (finding EXT-001) | `served_by` carries the URL that served; the reference client reads the metadata it used to ignore | [18d83151](https://github.com/ogasurfproject-jpg/horizon-shield/commit/18d831518a99e8b57fff1ce01cc2348b5681320d) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5986387324 | A conditional action was satisfied by an unsigned word inside the contractor's own record; signed approver fields and nine vectors were given | settle v1.10 counts only an approval that verifies against an approver the contract pins; a later form, approval v3 (settle v1.13), also signs the most an approval covers | [53bece9f](https://github.com/ogasurfproject-jpg/horizon-shield/commit/53bece9fc791e12995fcd7cfa4eec8123e9afa57), [44f1b5b7](https://github.com/ogasurfproject-jpg/horizon-shield/commit/44f1b5b7690cbe628cc14ba4e42bc204efc286d2) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5994495262 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5996060002 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5999171440 | The Node twin of contract_v0 never ran on Windows, and the full self test was slow there; both runs were repeated after the fix | Fixed in nenrin-verify 0.4.6; 0.4.7 reuses a nested result within one run, and 0.4.8 prints each module's time | [5926e219](https://github.com/ogasurfproject-jpg/horizon-shield/commit/5926e219c64e4dfb7789e405bff73ce0a87e86d4), [827afef8](https://github.com/ogasurfproject-jpg/horizon-shield/commit/827afef8a93810a9d5b039f135643a2ae7192334), [274d237a](https://github.com/ogasurfproject-jpg/horizon-shield/commit/274d237aadcd8f395b61f159f40b41e366042438) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-6072497212 | A reader written from the text alone read the degenerate action rule (null, 0, an empty string on both sides) another way | VERIFIER.md says which reason and which code such a bundle gets, that the same degenerate value on both sides still fails, and that how often a report lists a finding is outside the verdict signature | [ddc9c3ff](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ddc9c3ff0f8a816049de609d665eb9e1a8a25ab5), [f440f465](https://github.com/ogasurfproject-jpg/horizon-shield/commit/f440f46562897eb397b1d68b98c2fb0205e8632c) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-6093524859 | The author of the reference approval checker made its nonce pattern refuse a trailing newline and suggested moving the pinned copy | The pinned copy moved to that revision, after a check that one line differs | [ed716059](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ed71605938e9609eef6dfa76d0db3888e13d8d95) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-6182737523 | Two faults: an own `__proto__` member was left out of what this project's NENRIN verifiers hash, and the rule for lone surrogates was not written down | The member is kept as an ordinary one in the JavaScript, Python and Go verifiers (nenrin-verify 0.5.3), a corpus of seven cases holds it (interop-v0.3/own-proto), and rule 7 of musubi-canonical-v0 states the surrogate form | [5801fe45](https://github.com/ogasurfproject-jpg/horizon-shield/commit/5801fe450e5ec3ed20aa841453d7066c26ccdec1) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/31#issuecomment-6007626373 | An offer to be an approver that is no party to a contract, which the contract kit had no field for | peer_kit.py takes conditional actions and pinned approvers, and signs an approval with the pinned key | [3ae67a9e](https://github.com/ogasurfproject-jpg/horizon-shield/commit/3ae67a9e6079bd5d80ae7685465d3e6e7cfa67ae) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/31#issuecomment-6020579393 | The contract text claimed the time of signing, which the records do not carry | `establishes` says only that both parties signed the bytes, and `does_not_establish` says that the stated time is the drafting time | [d7d78582](https://github.com/ogasurfproject-jpg/horizon-shield/commit/d7d785823c5293e1a6b203f38b557032af97eb11) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/31#issuecomment-6072446847 | `peer_kit.py settle` dropped two of its options, so its output was printed and not written | Both options are passed on | [ddc9c3ff](https://github.com/ogasurfproject-jpg/horizon-shield/commit/ddc9c3ff0f8a816049de609d665eb9e1a8a25ab5) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/38 | A verifier written from section 2 of the trace-bind text alone gave another reason than the reference for a record with no profile: the text left two readings open | A sentence and two cases were written and taken back the same day, so that the contributor could answer first; the question is open at this commit | [46a6ec15](https://github.com/ogasurfproject-jpg/horizon-shield/commit/46a6ec158543b50676e85d6e4bbe3742c3dd6ef7), [9358dd47](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9358dd47b5ded917e01cf3165a5177b28a303254) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/48 | The conformance referee kept the end of a failing command's stderr and never printed it | Both referees print it when the command wrote no readable output | [feb493ab](https://github.com/ogasurfproject-jpg/horizon-shield/commit/feb493ab41974c6c0868d988951591d29b39f805) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6231349053 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6231509565 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6237903261 | Notes from a separate checker written from the settle core text: 25 places on the first reading, 10 on the second, where the text was silent or wrong | Settle core revisions 0.1 to 0.3, with vectors for the places that were silent | [e0041a48](https://github.com/ogasurfproject-jpg/horizon-shield/commit/e0041a48156f601e00185589a3efbae944ef9df6), [e1c91215](https://github.com/ogasurfproject-jpg/horizon-shield/commit/e1c912153ad3a55c1a3c4789c1062c53a50fa7b3), [aea731eb](https://github.com/ogasurfproject-jpg/horizon-shield/commit/aea731eba556a55571d7c0de9d59641df3cf3713) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6270997049 | Two notes from a third implementation of the settle core | Settle core revision 0.6 says both in words | [67430d93](https://github.com/ogasurfproject-jpg/horizon-shield/commit/67430d93c7a0e886d1ef2c8cf808b6410f6f03d4) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6378107612 | Two outside implementations that follow the text; fuzzing this project's reference against them showed that the reference added a reason the text does not allow | The reference is fixed (settle core revision 0.9, note N23) | [864ac057](https://github.com/ogasurfproject-jpg/horizon-shield/commit/864ac057f97d2f62f4e02328739cd2c469114dd7) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/51 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/51#issuecomment-6246552766 | The acceptance criteria of an outside checker for the pilot, committed before the work, named values the pilot's audit did not carry | Each audit line carries the quoted and the reference amount and a finding, and the fixture names its works exactly | [fe8050a5](https://github.com/ogasurfproject-jpg/horizon-shield/commit/fe8050a559656e21d5aaad18e97dd9b5603a09c5), [dcbdc5d2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/dcbdc5d27e4f87b0785fe6af4303df15bd46dd3a) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/51#issuecomment-6248045761 | A fourth case for the pilot: the same call under another occurrence has to fail the link to its receipt | Case D of the pilot rehearsal | [33c22f5a](https://github.com/ogasurfproject-jpg/horizon-shield/commit/33c22f5af8ff374be7c3973486c6817cc1727189) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/51#issuecomment-6251813762 | Two controls in which two intact signed sidecars change places: every signature verifies and each points to the wrong record | Kept beside the pilot rehearsal, byte for byte, with a check | [d7e640d1](https://github.com/ogasurfproject-jpg/horizon-shield/commit/d7e640d165b46217cd395fe1ee459c4fcca95cd2) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/51#issuecomment-6293690116 | A race in the pilot service: a statement that a call was not executed could be signed while the call was still running | Calls and voids for one request run one at a time, and a call checks again before it signs | [283bee47](https://github.com/ogasurfproject-jpg/horizon-shield/commit/283bee47f24e96ccf6ed66492b918c3c1d35c95b) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/52 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/52#issuecomment-6295737239 | The claims index pinned version 2.2.0 of the renovation price data while 2.3.0 was served; the chain to Bitcoin was then checked end to end from outside | The claims were made again from 2.3.0, with a script for that step, and the claims README gives the path to Bitcoin in one hop | [e1e1328e](https://github.com/ogasurfproject-jpg/horizon-shield/commit/e1e1328e277da5b6f194077e95d6451f4f193348), [6183dcf7](https://github.com/ogasurfproject-jpg/horizon-shield/commit/6183dcf789cd126dbbbeccce44a466c295b8597a) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/56#issuecomment-6343173622 ; https://github.com/ogasurfproject-jpg/horizon-shield/issues/56#issuecomment-6346266684 | A witness on a hosting platform's name, whose policy was in the card's parameters; then a note that the pool hash is not the sha256 of the pool file | The pool builder reads the policy from the card, that platform's names count as separate owners, and BECOME_A_WITNESS.md says what the pool hash covers, with a command | [89305502](https://github.com/ogasurfproject-jpg/horizon-shield/commit/893055028dd9c7b05cc623e609aabcc76b1b217b), [094b9b95](https://github.com/ogasurfproject-jpg/horizon-shield/commit/094b9b95eeac4748241cc12e97af3dcd98804f85) |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/172 | A pull request from outside: a Go column that reports both readings of the card signature rule, and four vectors. It was closed because this project merged the same eleven files as pull request 174 | The column runs in continuous integration; the four vectors are the group s3-unknown-isolated (pull request 202) | [e09700be](https://github.com/ogasurfproject-jpg/horizon-shield/commit/e09700bea73ddaa51a6a732f206937250208ff4b), [fdbb5c18](https://github.com/ogasurfproject-jpg/horizon-shield/commit/fdbb5c186a5f63fbea8ea1c37b3f8a044e350c0f) |

### 4.3 Threads in other repositories (17)

| Where | What came from outside | What changed here | Commits |
|---|---|---|---|
| https://github.com/a2aproject/A2A/discussions/1631 | Five places where the provenance specification text forced a guess | The text was fixed in interop-v0.1 (README.md) | none in this tree |
| https://github.com/a2aproject/A2A/issues/1769 | A review of the note that maps two evidence formats, and points about what the observations cannot show | The note and SPEC.md say which fields each signature covers; a test shows what the format is silent on (task-delegation-bind-v0/boundary_case.test.mjs) | [9454f582](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9454f58240bb2133ae3a99d59f44000e7f32cedf) |
| https://github.com/a2aproject/A2A/issues/2122 | Cases for the card signature corpus: an array element that prunes to an empty object, two undefined fields that no group isolated, and the seven inputs around the specification's worked example | Added to group s1, as group s3-unknown-isolated and as group s5-rule1-seven-inputs | [29582fa2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/29582fa273d585e4c35c40310feedda8294016a9), [fdbb5c18](https://github.com/ogasurfproject-jpg/horizon-shield/commit/fdbb5c186a5f63fbea8ea1c37b3f8a044e350c0f), [884b33b5](https://github.com/ogasurfproject-jpg/horizon-shield/commit/884b33b52f2cdcf31e623f84bd9675802a7da647) |
| https://github.com/a2aproject/a2a-go/issues/445#issuecomment-5879965988 | Correction to the fix this project proposed upstream: empty values must be removed recursively | Cited in README.md; the correction applies to the upstream code | none in this tree |
| https://github.com/modelcontextprotocol/registry/discussions/1547 | Whether every robots.txt refusal in the survey came from a file that was read; a second look at the addresses that failed in transport; a band that does not treat rows on one dead host as independent | tools/survey7_robots_recheck.py, survey8_transport_recheck.py and survey8_domain_cluster.py | [6a4581c7](https://github.com/ogasurfproject-jpg/horizon-shield/commit/6a4581c7e031584ec951621227bffe07e172fb15), [964c25f2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/964c25f2dfb4929500a4e0a5cb15d5ebb73f4506), [9099cda6](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9099cda6df759198ceec60daa1df0798e10cdd8a) |
| https://github.com/modelcontextprotocol/registry/discussions/1548 | Three controls, each adopted as stated, that separate a server's own authorization from a wall in front of the whole host | Three probes in tools/: survey5_prm_probe.py, survey6_wellknown_pair.py and survey4_auth_probe.py | [20251523](https://github.com/ogasurfproject-jpg/horizon-shield/commit/20251523604ae97570d521704cd91aa0cb9219e1), [a1b12029](https://github.com/ogasurfproject-jpg/horizon-shield/commit/a1b1202917aebf6963e0d5f1ec40f41eb325b8c2), [4ca441dc](https://github.com/ogasurfproject-jpg/horizon-shield/commit/4ca441dc72eb771aa551f8aad5d96fbc523a5182) |
| https://github.com/agentrust-io/trace-registry/pull/143 | Ledger entry 127 called this project's witness independent, and the evidence packet did not | Ledger entry 143 withdraws the word and gives the wording that replaces it. A copy of the entry is in workers/hs-ledger/nenrin/survive-v0/kept/ledger/143.json | none in this tree |
| https://github.com/probityai/agent-evidence-vectors/issues/55 | A walk of the gate with an outside verifier: one card signature verified, the other did not, and nothing said what it covered. The same reader ran this project's canonicalizer over an outside corpus and found nine numbers it refused | The gate names what each signature covers and the walk verifies them; the canonicalizer writes numbers as RFC 8785 says | [f45cd370](https://github.com/ogasurfproject-jpg/horizon-shield/commit/f45cd3700eded56abae2f4fdbcf9cd384793d579), [6b4841af](https://github.com/ogasurfproject-jpg/horizon-shield/commit/6b4841af9083ddfe6eb9f9cfe253d2c97743f290) |
| https://github.com/probityai/agent-evidence-vectors/issues/247 | Files that the checksum lists of two pilot witness sets did not name | One file added to one list, and a list added to the other set | [878d68b7](https://github.com/ogasurfproject-jpg/horizon-shield/commit/878d68b7e0d846c515326b5744d68da88c129b47) |
| https://github.com/probityai/agent-evidence-atlas/issues/49 | Three records with one changed field each, on one of which this project's reader stopped with an error | A missing or non integer time is outside both windows, and the reader answers | [1bdbebc5](https://github.com/ogasurfproject-jpg/horizon-shield/commit/1bdbebc5bf5205838ef2246ce8496283a9a8c569) |
| Public repository agent-governance-vocabulary (personal account), pull request 192, a review comment; full URL in docs/metrics/sources.json | Review of the NENRIN crosswalk | Three rows moved down before merge | none in this tree |
| Public repository agent-governance-vocabulary (personal account), issue 177; URL recorded in workers/hs-ledger/nenrin/musubi-v0/ca2a-companion-v0/NOTES.md | A script that left out its type checker where NODE_ENV was production; a referee line that read as a pass although the command had failed; and a gap in the pilot's scene, that no neutral party recorded whether the result met what the buyer asked for | The script installs the type checker everywhere; the line ends with "not a pass"; the pilot has a commitment of the criteria before the work and an acceptance record after it | [c66133b9](https://github.com/ogasurfproject-jpg/horizon-shield/commit/c66133b97bee8d088de237bf945fd0f1a029a0cc), [7e9f1d1c](https://github.com/ogasurfproject-jpg/horizon-shield/commit/7e9f1d1cce79aced11bd2eb8f9f7a7335f5d2016), [2491313b](https://github.com/ogasurfproject-jpg/horizon-shield/commit/2491313beda4fb30a6a9af5f6e852a9db99fd004) |
| Public repository agent-errata (personal account), issue 16; named in workers/hs-ledger/nenrin/musubi-v0/settle-core-v0/SETTLE_CORE_v0.md | Implementations by others were called independent although their authors had read the notes or had the expected outputs; and two places where the settle core text was silent | The word is no longer used for them; settle core revision 0.11 says two places in words | [e9946814](https://github.com/ogasurfproject-jpg/horizon-shield/commit/e9946814e27e272fde7b6c0aba7593ace9d67e25), [c5445ee5](https://github.com/ogasurfproject-jpg/horizon-shield/commit/c5445ee50b0931f5b7e49c9ef4c5f844c4e03be1) |
| Public repository invinoveritas (personal account), issue 10; URL recorded in tools/x402_receipt/README.md | A request that a reader the author does not maintain grade every change to the author's receipt checker, and then two more cases to refuse | The corpora x402-delivered-resource-v0 and -v1 | [9639b9e4](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9639b9e4b95ca655eebcbfd59916c121af76607a), [bf971135](https://github.com/ogasurfproject-jpg/horizon-shield/commit/bf97113580fe3fc9b4213529e66fe304996b4778) |
| Public repository vlc-1 (personal account), pull request 5; named in workers/hs-ledger/src/chain_v1.mjs | Measured with that repository's rubric, this project's ledger was at the lowest level: a removed entry or a cut tail would not show | Each entry binds the one before it and the ledger states its head (jidec-chain-v1) | [df80537a](https://github.com/ogasurfproject-jpg/horizon-shield/commit/df80537a3707b2f2a4cd0aedb220f9e1c416d21e) |
| Public repository Verifiable-Agent-Trust-Envelope (personal account), issue 84; URL recorded in ops/adoption/latest.json | Terms under which an outside crosswalk can be a row of the conformance board: a commit agreed with its author, a saved run beside a repeated one, and the full comparison report kept | The board can pin a row to an agreed commit, marks a run as saved or repeated, and keeps the reports of each night | [9d93562b](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9d93562b5ea57cb3a8c5c9498d8337393ce6aeb3), [a228d771](https://github.com/ogasurfproject-jpg/horizon-shield/commit/a228d77131fedfcd20741e7e1129113a955dc9b2), [927b27e3](https://github.com/ogasurfproject-jpg/horizon-shield/commit/927b27e37719c1e31af876fd38c6ef3d86a4b960) |
| Public repository federation-port (personal account), issues 4 and 5; named in workers/hs-ledger/nenrin/federation-port/ | A draft contract in which the runtime names the target of a call and compares it | The conduct walk component reports whether the walk covers that target (0.2.0, 0.3.0) | [0febb7cb](https://github.com/ogasurfproject-jpg/horizon-shield/commit/0febb7cbbbf4110ad4ff2b00110f0d28d55dfc10), [a23d1259](https://github.com/ogasurfproject-jpg/horizon-shield/commit/a23d125923062e0e5c51f4163d5ec43a128ac3b2) |

### 4.4 Reports from outside that this repository records without a link (13)

| What the repository records | Commits |
|---|---|
| The rules a verdict was made by were outside the signed payload; they are inside it since verification contract 0.2 | [3037a87f](https://github.com/ogasurfproject-jpg/horizon-shield/commit/3037a87f7ab42761b7899f9e1290bda5599300f8) |
| A gap in the last link of trust of the report service; a public canary route closes it | [3a890298](https://github.com/ogasurfproject-jpg/horizon-shield/commit/3a890298cb017f28ffe365c02dc71e71203b2db2) |
| Finding EXT-000: an endpoint that asks for payment was recorded like one that failed (workers/hs-verify-gate/ext/FINDINGS_EXTERNAL.md) | [28505d1c](https://github.com/ogasurfproject-jpg/horizon-shield/commit/28505d1c31f7fda6f8e761376f3140a57e76d463) |
| The gate could not probe endpoints in its own zone when it was called over HTTP; it now goes through a relay on the public edge | [2a1dfc91](https://github.com/ogasurfproject-jpg/horizon-shield/commit/2a1dfc91bebf3b7c18d1df0d13a91c5078b4b388), [a87fa8bc](https://github.com/ogasurfproject-jpg/horizon-shield/commit/a87fa8bc36d1e6e595f39767512b4745dd14ae8b) |
| Which commit a verdict was made by; the gate writes it inside the hashed verdict | [b72b8652](https://github.com/ogasurfproject-jpg/horizon-shield/commit/b72b86526b6fbbe39121e45b942ee1629a49c050) |
| The gate's check of whether a field is inside signed bytes looked at the content and not at the tags | [5e17beec](https://github.com/ogasurfproject-jpg/horizon-shield/commit/5e17beec6319d97d6587c2499e45ac92a8150fb3) |
| A failure and an empty result arrived as the same value in several services; failures now have their own channel, and the gate measures the difference in others (condition 06) | [da4c953c](https://github.com/ogasurfproject-jpg/horizon-shield/commit/da4c953c569bf478babe88e8164d1fc9f262ca02), [8a5c1ae4](https://github.com/ogasurfproject-jpg/horizon-shield/commit/8a5c1ae4de7b89e59f984215d1c7161ade29c0e8), [89849b3d](https://github.com/ogasurfproject-jpg/horizon-shield/commit/89849b3d07a638e905dadc9b9f83b635c41313bb), [b97bbb1d](https://github.com/ogasurfproject-jpg/horizon-shield/commit/b97bbb1da961436bc929c17b367cfaa59d2e4f3b), [3a1e3812](https://github.com/ogasurfproject-jpg/horizon-shield/commit/3a1e38120beffa0b132118fc4f73f803d5c3ee58) |
| An earlier design that already bound a beacon to a record; the addendum on instants narrows its own claim and names it as prior art | [9590496b](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9590496b7d38b8820c89a461eae32fd711fec2f1) |
| What a verdict does and does not establish stood beside the hashed bytes, so a quote could drop it; both lists are now inside them | [74fd08d2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/74fd08d2d29baaf0351a65d96d7e73b94b4b4491) |
| A signing key's URL on another domain refused the whole agreement record; it now costs the record its attribution only | [d2872b22](https://github.com/ogasurfproject-jpg/horizon-shield/commit/d2872b22cbae8b6acb0dd3dd4fedfd62d8d3ee68) |
| Two honest mirrors of the ledger differed by construction, because the copy carried its own time; the holder of a second mirror saw it, and the content now has its own sha256 | [0db849a2](https://github.com/ogasurfproject-jpg/horizon-shield/commit/0db849a2238f13d035c99930c7ad017122663a80) |
| A record filed as plain text was refused (ledger entry 194; workers/hs-ledger/CHANGELOG.md) | [57bbb231](https://github.com/ogasurfproject-jpg/horizon-shield/commit/57bbb231c0ef62b113dd8c4f6dff2a7a3aeacd91) |
| Two notes on the example for an Internet-Draft: which bytes each anchor proof starts from, and what a nonce in the clear lets a holder learn | [9273529c](https://github.com/ogasurfproject-jpg/horizon-shield/commit/9273529ca3d9070c7a46c5c5234ea0b7216047a5), [4ac60d86](https://github.com/ogasurfproject-jpg/horizon-shield/commit/4ac60d86f51e30017c76015dc5a26d9cead85ebf) |

### 4.5 Read and left out

| Thread | Reason |
|---|---|
| Issues 8 and 9 | Filed again by their author as issues 10 and 11 |
| Issue 11 | A second report for the register. The gate could not read it from GitHub and it was not recorded: open at this commit, and the fault is this project's |
| Issue 21 | An outside consumer resolved a record by its address and named the field the reference lacks. No change in this repository at this commit names it |
| Issues 34 and 75, and pull requests 36, 40 and 44 (comments) | Answers, runs and confirmations; what they changed is listed under the pull requests above |
| Issue 55 | Outside rows and records about the pilot's run, listed in docs/INTEROP_TABLE.md; no change of the specification or the code |
| Issues 59, 60 and 243 | A live witness draw, frozen answers to a held-out set and a repeated run: reproductions |
| Issue 62 | A proposal for control fixtures; no pull request at this commit |
| Issues 88 and 231 | Notices from two directories that list this project's servers |
| Pull requests opened by dependency bots | Version updates; no person reported or wrote anything |
| Issue 233 | A question about a submission round; open |
| Issue 198 (a comment) | Agreement with a revert that this project made |
| Threads elsewhere that this repository cites for a run, a merge or an adoption of its work | Reproductions and adoptions: README.md, docs/INTEROP_TABLE.md and ops/adoption/ list them. No change here was found that came from them |
| Threads elsewhere that this project opened or answered with a fix for someone else's code | The change was made there, not here |

### 4.6 What version 1 left out, and why

Version 1 listed 17 links. After it was declared, a reader outside the project found that issue 26, a report of their own that had led to a fix, was not in section 4, and named the cause: the tree refers to it only in a short form, never by a full link. Looking further showed that much more was missing.

- Version 1 collected full GitHub links. The tree also writes a reference as `horizon-shield#26` or as "issue #52", and those were not collected.
- A link that was collected could still be dropped without a word. Issue 25 is linked in README.md, there for a filing, and the changes it led to are named only in code and in commit messages. Section 4.5 is new for this reason: what is read is either listed or left out with a reason.
- Of the 16 merged pull requests from outside, version 1 listed 5. Nine of the other eleven (20, 24, 36, 41, 53, 54, 64, 76 and 197) are not named in the tree by link, by repository and number or in words, so no search of the tree could have found them.
- Version 1 did not read the history. Many commit messages say who reported what, and the tree does not repeat it.
- A search of the tree can also not show that a question in a thread led to a change. For this version the threads themselves were read.

Version 1 said that an item might be missing, but its section 6 did not say how section 4 had been searched, so a reader could not tell how much the list was worth. That was the larger fault.

## 5. Origins not established

Each item says what was searched. "Not established" means the files at this commit do not say; it does not mean the item was taken from elsewhere.

| Item | What was searched | Result |
|---|---|---|
| workers/hs-og/src/wanted-font.ttf (a font file) | hs-og directory for a licence or source; whole tree for the file name | Only an import in src/index.js. Source and licence not established |
| workers-og 0.0.27 (npm) | workers/hs-og/package-lock.json | No licence field. Licence not established from this repository |
| Root package.json (puppeteer-core 21.11.0) and root package-lock.json (puppeteer ^21.0.0) | Both files | They name different packages. Which one a root install uses is not established |
| Python, Go and unlocked npm dependencies in section 1.1 | The manifests themselves | No licence is recorded for them in this repository. Licences not established here |
| Geist fonts (three identical copies) | Licence file, CSS, tools/build_fonts.mjs | Licence stated; download URL and version not established |
| workers/a2a-card-sign/interop-matrix/go/a2acrypto/ | UPSTREAM_SHA256.txt, refresh_upstream.sh | File hashes recorded; the a2a-go commit of the current copy not established from the files read |
| workers/hs-ledger/nenrin/registry-witness-v0/fixture/forks/ | fixture/NOTICE, SOURCE_COMMIT | The NOTICE covers registry/ only. Whether forks/ is copied or constructed is not established |
| tools/tsunagi/expected/yoriai-*/ | tools/tsunagi/README.md | Source repository and commits recorded; licence not stated in this repository |
| tools/peer_head/captures/ and workers/hs-law-watch/test/live/ | READMEs and test files of those directories | Source URLs recorded; terms of use not stated in this repository |
| data/souba-db.json and data/souba-db-2.2.0.json | Their _meta blocks and data/souba-db.basis.json | Sources named without URLs (3.5); whether every figure can be traced to them is not established. The basis file (3.4) lists pages found afterwards and says they are not the material the ranges were first set from |
| data/sekou-correction-v1.json | Its _meta block | Sources named without URLs, and field experience (3.5); whether every figure can be traced to them is not established |
| data/zaisai-db.json, data/zaisai-db20.json, data/zaisai-db29.json, data/zaisai-db32.json | Every field of each file | Sources named without URLs for a note on material price rises (3.5), none for individual prices; whether every figure can be traced to them is not established |
| data/reno-labor-bom-80sqm.json | Every field of the file | A public price basis named without a URL (3.5); whether every figure can be traced to it is not established |
| data/reno-bom-80sqm.json, -v2.json, -v3.json, -v4.json | Every field of each file | Name this project's own dataset and its supervisor (3.5); no outside source stated |
| data/bom-summary-v2.json, -v3.json, -v4.json | Every field of each file | Name other files of this repository that are not at this commit (3.5). Origin not established |
| The other 28 data/zaisai-db*.json files, data/reno-bom-80sqm-v5.json, -v6.json, data/regional-material-coeff.json | Every field of each file | No source stated |
| data/hs_real_cases_stats.json | Its _meta block | Describes statistics of the project's own case records; no public source |
| Internal evaluation data directories under data/ (names withheld under this document's naming rule; 12 directories, 10 with README files) | Directory listing only | Contents not examined for third-party material. Not established |
| An internal check tool under tools/ (directory name withheld) | Its package.json and lockfile only | Dependencies listed in 1.1; the rest of the directory not examined |
| workers/a2a-task-evidence/canon-v0/ vectors | NOTICE | Source is recorded in the NOTICE; its repository name is withheld here under this document's naming rule |
| tools/tsunagi/expected/erc8404-v4-lab-v0.json | tools/tsunagi/README.md, tools/erc8404/README.md | Source is recorded there; its repository name is withheld here under this document's naming rule |
| The 23 outside implementation rows and the outside ledger checker run by the conformance board | tools/tsunagi/implementations.json, tools/tsunagi/README.md | Repositories recorded there; licences of those repositories not itemised in this document |
| Source files without a licence header | A search for SPDX identifiers found 6 files; no other header scan was made | For the rest of the 16,601 files, whether any part was copied from elsewhere is not established by this inventory |
| 41 directories named fixture or fixtures | Only those with a NOTICE, SOURCE, LICENSE or a README that states a copy were read | Provenance of the other fixture files not established |

## 6. How this was made and its limits

For sections 1, 2, 3 and 5, as in version 1:

- Built only from the files at commit 38a38863fe87a5c6002fa39fa871b98eb3bccfd4, read through git. The working tree was not read.
- No network was used. Nothing was fetched from a registry, a repository or a web page.
- Lockfiles are taken as declared. Transitive dependencies are summarised by count and by the licence fields the lockfiles hold.
- Licences are as stated in the repository (lockfile fields, LICENSE and NOTICE files, READMEs). None was checked upstream.
- The repository's git history was not searched for copied code. Only the tree at that commit was read.
- Third-party copies were found by file names (LICENSE, NOTICE, SOURCE, UPSTREAM, PINS), by searches for phrases such as "copied from", "byte for byte from" and "vendored", and by reading the READMEs those searches pointed to. A copy that is not declared in one of these ways would not be found.

For section 4, three sources were read, and the network was used for the second:

- The tree at that commit, for every form in which it names a GitHub thread: a link (with its comment number), owner/repository#number, repository#number, and the words issue, pull request or discussion with a number. The search is tools/attribution/github_refs.py, so it can be run again on any checkout. A number alone (#26) is only a lead: it is also a colour or a heading.
- GitHub's own list of this repository's issues, pull requests and comments, read on 2026-12-25 through its public interface, for everything that an account other than this project's opened or wrote up to the time of that commit (2026-12-15 10:54 UTC).
- The messages of the 5,063 commits that lead to that commit, for thread numbers and for phrases such as "found by", "reported by" and "pointed out".

Its limits:

- A report that came by mail or in a conversation, and that no file and no commit message mentions, is not here.
- Whether a report led to a change was judged by reading the thread and the commit. Another reader may draw the line elsewhere; section 4.5 is there so that it can be argued with.
- Threads in other repositories were followed only where this repository names them. They were not searched for more.
- This inventory says nothing about whether any item was taken from elsewhere beyond what the repository declares.
- This file is not edited after it is declared. A correction is a new version of the file and a new declaration record whose supersedes field names the sha256 of the declaration for this version (docs/attribution/HS-ATTRIBUTION-DECLARATION-v2.json).
