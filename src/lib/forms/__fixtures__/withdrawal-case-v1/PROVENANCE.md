# Withdrawal case contract pack — `withdrawal-case-v1`

Vendored copy of `docs/contracts/withdrawal-case-v1/` in `MakySto/maky-cms`. Every file beside this
one is authored there and copied in verbatim; this file is the only one written here.

|                     |                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------- |
| provider repository | `MakySto/maky-cms`                                                                 |
| provider revision   | patch C on top of `470a9bda`, not merged; replace with the commit when it is merged |
| contract revision   | `1.0.0`, status `candidate`                                                        |
| manifest SHA-256    | `acef1c9ccb09b6e168c84f5d7aa22a0ba8e8fcf4141a3cf2c3b4c8bb25a58879`                 |
| vendored on         | 2026-12-23                                                                         |

`src/lib/withdrawal/case/contract-case.test.ts` recomputes the digest of every file, sends every kind of
request this shop can make through the real client and validates it, and reads every published answer.
To take over a new revision copy the directory again, then change the digest here and in that test.
