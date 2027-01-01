# The SEKI door's check call through MUSUBI

Once a day at 03:47 UTC the door sends its fixed check request: the content check runner (FURUI) checks it, the door (SEKI) admits it, the public ledger (NENRIN) holds the admission. check_loop.py files the execution record under the check contract (../check-contract.json) at the MUSUBI intake, and once Bitcoin has confirmed both records the day is settled with MUSUBI settle v1.19. TOOSHI reads index.json every day. Principal, contractor and relying party are all The HORIZONs Co., Ltd., and the contractor's key is made from a public label.

| day (UTC) | admission record | execution | settlement |
|---|---|---|---|
| 2027-01-01 | 26bb5355 | 686a44a4 | waiting for Bitcoin |
| 2026-12-31 | 6fed91ed | c8e9f7ae | within_grant, final (settle v1.19) |
| 2026-12-30 | a60136e4 | 4a1b4c76 | within_grant, final (settle v1.19) |
| 2026-12-29 | fb572197 | b6e6c2c2 | within_grant, final (settle v1.19) |
| 2026-12-28 | f7db8e88 | eb6862af | within_grant, final (settle v1.19) |
| 2026-12-27 | 8fa13b11 | 501f61d5 | within_grant, final (settle v1.19) |
| 2026-12-26 | 42a15d98 | 974da007 | within_grant, final (settle v1.19) |
| 2026-12-25 | aeebd7e2 | 32aa73e6 | within_grant, final (settle v1.19) |
| 2026-12-24 | 0ee6b817 | a7c99d5b | within_grant, final (settle v1.19) |
| 2026-12-23 | 519396ef | d41892b1 | within_grant, final (settle v1.19) |
| 2026-12-22 | c16a50cc | 57758f32 | within_grant, final (settle v1.19) |
| 2026-12-21 | 84bfbab1 | 1c1a3557 | within_grant, final (settle v1.19) |
| 2026-12-20 | a568451d | f13197fe | within_grant, final (settle v1.19) |
| 2026-12-19 | a9183358 | 489328a2 | deviation, final (settle v1.19) |
| 2026-12-18 | 6d9cf1bb | 4ca195e8 | within_grant, final (settle v1.19) |
| 2026-12-17 | 48d586f9 | 281a9b1e | within_grant, final (settle v1.19) |
| 2026-12-15 | d56380e8 | a07fb61e | within_grant, final (settle v1.19) |
| 2026-12-14 | bea9bf28 | d43e10d8 | within_grant, final (settle v1.19) |
| 2026-12-13 | 44f572a3 | 339f97e3 | within_grant, final (settle v1.19) |
| 2026-12-12 | 162892c2 | e311d307 | within_grant, final (settle v1.19) |
| 2026-12-11 | f25a8cbc | 6ac7f5df | within_grant, final (settle v1.19) |
| 2026-12-10 | fb31b6a3 | b02af2f4 | within_grant, final (settle v1.19) |
| 2026-12-09 | 8337b322 | e527c14b | within_grant, final (settle v1.19) |
| 2026-12-08 | 881c3582 | 20f95839 | within_grant, final (settle v1.19) |
| 2026-12-07 | 27ec8b01 | 44f8b742 | within_grant, final (settle v1.19) |
| 2026-12-06 | 57c22adf | 660b606f | within_grant, final (settle v1.19) |
| 2026-12-05 | 3de642e6 | 843a3af4 | within_grant, final (settle v1.19) |
| 2026-12-04 | 8ed3b152 | f329ef29 | within_grant, final (settle v1.19) |
| 2026-12-03 | 0f7e35f2 | 70a35d2b | within_grant, final (settle v1.19) |
| 2026-12-02 | 724207cf | 02fa47de | within_grant, final (settle v1.19) |
| 2026-12-01 | 61822d83 | c738892f | within_grant, final (settle v1.19) |
| 2026-11-30 | dd4568b0 | fe85f1b2 | within_grant, final (settle v1.19) |
| 2026-11-29 | 2b812141 | 58b8911c | within_grant, final (settle v1.19) |
| 2026-11-28 | fd882c68 | 63ba83c0 | within_grant, final (settle v1.19) |
| 2026-11-27 | 912d4dba | 56bb72fd | within_grant, final (settle v1.19) |
| 2026-11-26 | a60d2813 | e4497aa9 | within_grant, final (settle v1.19) |
| 2026-11-25 | 01ad21b1 | 27307041 | within_grant, final (settle v1.19) |
| 2026-11-24 | f516a9ea | f4c44518 | within_grant, final (settle v1.19) |
| 2026-11-23 | d1731b3a | ad8ae9a0 | within_grant, final (settle v1.19) |
| 2026-11-22 | f2cffe2f | 6d557d27 | within_grant, final (settle v1.19) |
| 2026-11-21 | b984e1c3 | 16617ffe | within_grant, final (settle v1.19) |
| 2026-11-20 | a69f2639 | 825f2a61 | within_grant, final (settle v1.19) |
| 2026-11-19 | 03cf8647 | 36211659 | within_grant, final (settle v1.19) |
| 2026-11-18 | b4c76ee2 | 876250a2 | within_grant, final (settle v1.19) |
| 2026-11-17 | 70a96425 | 7315f192 | within_grant, final (settle v1.19) |
| 2026-11-16 | 5d26fa65 | e123da3e | within_grant, final (settle v1.19) |
| 2026-11-15 | c749dc12 | 877e6205 | within_grant, final (settle v1.19) |
| 2026-11-14 | 4fdb18bf | 9af775c3 | within_grant, final (settle v1.19) |
| 2026-11-13 | 87802c42 | ecddd3da | within_grant, final (settle v1.19) |
| 2026-11-12 | 1f03e62f | 26a90e5c | within_grant, final (settle v1.19) |
| 2026-11-11 | be877c15 | 4db0cc7a | within_grant, final (settle v1.19) |
| 2026-11-09 | ccffd1bd | 6264788f | within_grant, final (settle v1.19) |
| 2026-11-08 | af16aa6e | 09542ebd | within_grant, final (settle v1.19) |
| 2026-11-07 | 38270d2a | 85ce2faa | within_grant, final (settle v1.19) |
| 2026-11-06 | df3cddd1 | 4c0973d4 | within_grant, final (settle v1.19) |
| 2026-11-05 | cd381007 | 8ba9b121 | within_grant, final (settle v1.19) |
| 2026-11-04 | 15a956ec | c0e7779e | within_grant, final (settle v1.19) |
| 2026-11-03 | 413fcf06 | 56a2f439 | within_grant, final (settle v1.19) |
