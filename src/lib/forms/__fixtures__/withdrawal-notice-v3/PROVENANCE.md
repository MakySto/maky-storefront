# Withdrawal notice contract pack — `withdrawal-notice-v3`

Vendored copy of `docs/contracts/withdrawal-notice-v3/` in `MakySto/maky-cms`. Every file beside
this one is authored there and copied in verbatim; this file is the only one written here.

|                     |                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------ |
| provider repository | `MakySto/maky-cms`                                                                   |
| provider revision   | patch B on top of `470a9bda`, not merged; replace with the commit when it is merged   |
| contract revision   | `3.0.0`, status `candidate`                                                          |
| manifest SHA-256    | `e051f79c517f92e5eb49112d859ff82f3587ad6deb849f0abac798df84dbcedc`                   |
| vendored on         | 2026-12-23                                                                           |

`src/lib/withdrawal/notice/contract-v3.test.ts` recomputes the digest of every file and validates the
whole serialised request of every source and scope against `request.schema.json`. To take over a new
revision copy the directory again, then change the digest here and in that test.

The older pack `forms-backend-v1` stays for the `returns-v2` form and for the contact form.
