# The delivered-resource receipt, as recorded

Copied byte for byte from [babyblueviper1/invinoveritas@358ece05](https://github.com/babyblueviper1/invinoveritas/tree/358ece051c06356f921b4070185882e9b44da3d2/examples/payment-receipt/delivered-resource)
(2026-12-04), Apache-2.0, (c) babyblueviper1 (`LICENSE`, copied from the root of that repository):

| file | sha256 |
|---|---|
| `terms.json` | `b05605115f37eb26e8603fa45a8da180c0df21b1c77f5142a718331cf9428570` |
| `delivered_body.json` | `043a390746789534d9b3c3db5a841cdafab3651f1227809d7dff55ddafb09e4c` |
| `verdict.json` | `652f62128acb95d481acb04e6d0a9d3d74db2bf1a70d1f289a9f98f32356ffe1` |
| `receipt.json` | `0152860a0886e13884072a1a4921d514729a0094c74658c0838d4ebd2d1e1624` |
| `trace.json` | `235c255c488699b03421db0656ec4bb6bc5dfccaceb0bc6c5c50ead59d5750ce` |
| `governance-pubkey.json` (from `keys/` of the same commit) | `c35939e3e0f2b5007bf39e7850f726d79efe8d5014fbda1553f193587c02160a` |

The five receipt files are the same bytes at 09f06c4, the commit read on [babyblueviper1/invinoveritas#10](https://github.com/babyblueviper1/invinoveritas/issues/10).
`build_corpus.py` checks every one of them against its sha256 before it builds anything. The corpus it builds holds these
files and copies of them changed one way each; every changed copy says what was changed (`what` in each case of
`tools/tsunagi/expected/x402-delivered-resource-v0.json`). Nothing here is edited.
