# reviews-v1

Copied byte for byte from `docs/contracts/reviews-v1/` of the private repository `maky-cms`. That directory
is the only place where the contract is written and changed; its README (not copied here) explains it.

To take a new version: copy the files over `reviews-v1/`, run `node scripts/generate-reviews-types.mjs`, then
`pnpm vitest run src/lib/reviews/contract`. The test recomputes every digest in `manifest.json`, regenerates
the types and checks every recorded exchange against the schema.
