This inventory covers the contents of the public repository horizon-shield at commit 38a38863fe87a5c6002fa39fa871b98eb3bccfd4 and nothing else.

# Attribution inventory v1

Status: version 1. It lists what the repository itself declares at that commit. Where the repository does not say where something came from, section 5 says so. An empty row or a missing item does not mean that nothing exists; it means it was not found by the searches described in section 6.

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

Selection: links at this commit to public GitHub issues, pull requests or discussions where someone outside the project reported a problem, contributed code or vectors, or caused a change in a specification or in code. Reproductions and adoptions that did not lead to a change are not listed.

| Link | What the repository records |
|---|---|
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/27#issuecomment-5895642128 | Endpoint claim naming a different URL; fixed with served_by (finding EXT-001) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/27 | The public exchange for EXT-001; fix commit https://github.com/ogasurfproject-jpg/horizon-shield/commit/18d83151 |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5986387324 | Unsigned approval accepted in settle v0 to v1.3; approver fields and 9 vectors adopted in settle v1.10 |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5994495262 | Report that the Node twin of contract_v0 never ran on Windows, fixed in nenrin-verify 0.4.6, and its confirmation (this and the next two links are cited together in README.md) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5996060002 | As above |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/29#issuecomment-5999171440 | As above |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6231349053 | A question and implementation notes that led to settle core revisions 0.1 to 0.3 (this and the next link are cited together in README.md) |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6231509565 | As above |
| https://github.com/ogasurfproject-jpg/horizon-shield/issues/49#issuecomment-6270997049 | Two notes that became settle core revision 0.6 |
| https://github.com/a2aproject/A2A/discussions/1631 | Five places where the provenance specification text forced a guess; text fixed in interop-v0.1 |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/30 | Pull request from outside, cited in README.md with the interop-v0.1 text fix and the interop-v0.2 edge vectors |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/38 | Pull request from outside: an independent verifier for trace-intake |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/40 | Pull request from outside: an implementation for nenrin-action-presence |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/42 | Pull request from outside: an implementation for nenrin-action-presence |
| https://github.com/ogasurfproject-jpg/horizon-shield/pull/44 | Pull request from outside: an implementation for nenrin-provenance |
| Public repository agent-governance-vocabulary (personal account), pull request 192, a review comment; full URL in docs/metrics/sources.json | Review of the NENRIN crosswalk; three rows moved down before merge |
| https://github.com/a2aproject/a2a-go/issues/445#issuecomment-5879965988 | Correction to the fix this project proposed upstream: empty values must be removed recursively |

Not included because the repository records them without a GitHub link: finding EXT-000 (workers/hs-verify-gate/ext/FINDINGS_EXTERNAL.md) and one report on a ledger entry (workers/hs-ledger/CHANGELOG.md).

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

- Built only from the files at commit 38a38863fe87a5c6002fa39fa871b98eb3bccfd4, read through git. The working tree was not read.
- No network was used. Nothing was fetched from a registry, a repository or a web page.
- Lockfiles are taken as declared. Transitive dependencies are summarised by count and by the licence fields the lockfiles hold.
- Licences are as stated in the repository (lockfile fields, LICENSE and NOTICE files, READMEs). None was checked upstream.
- The repository's git history was not searched for copied code. Only the tree at that commit was read.
- Third-party copies were found by file names (LICENSE, NOTICE, SOURCE, UPSTREAM, PINS), by searches for phrases such as "copied from", "byte for byte from" and "vendored", and by reading the READMEs those searches pointed to. A copy that is not declared in one of these ways would not be found.
- This inventory says nothing about whether any item was taken from elsewhere beyond what the repository declares.
- This file is not edited after it is declared. A correction is a new version of the file and a new declaration record whose supersedes field names the sha256 of the declaration for this version (docs/attribution/HS-ATTRIBUTION-DECLARATION-v1.json).
