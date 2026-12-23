# Ratings and questions on one computer

Everything runs on loopback with made-up people, orders and products. Nothing here reaches the real shop, the
real CMS, a mail provider or a customer.

| What                                         | Where          | How                                                                      |
| -------------------------------------------- | -------------- | ------------------------------------------------------------------------ |
| PostgreSQL with an empty database `…_test`   | your choice    | `pnpm payload migrate` in the CMS, then the sample accounts (below)      |
| Stand-in shop (`saleor.mjs`)                 | 127.0.0.1:3191 | `node scripts/sandbox/reviews/saleor.mjs`, after `pnpm generate:offline` |
| Mail server and a switch that breaks the CMS | 3192 and 3193  | `node scripts/sandbox/reviews/services.mjs`                              |
| CMS (`maky-cms`)                             | localhost:3190 | `next dev -p 3190` with the variables below                              |
| Web, as in production                        | localhost:3100 | `next build`, then `next start -p 3100`                                  |

Sample accounts and switches, in the CMS: `npx payload run tests/acceptance/reviews/sandboxSeed.ts`. It refuses
any database that is not a `_test` one on this computer.

Variables of the CMS: `SALEOR_API_URL=http://127.0.0.1:3191/graphql/`, `SALEOR_ORDERS_TOKEN` (any value),
`PAYLOAD_PUBLIC_SERVER_URL=http://localhost:3190`, `REVIEW_EMAIL_DELIVERY_MODE=sink`,
`REVIEW_INVITATION_MODE=sink`, `SMTP_HOST=127.0.0.1`, `SMTP_PORT=3192`, `MAKY_JOBS_AUTORUN=on`,
`STOREFRONT_REVALIDATE_URL=http://127.0.0.1:3100/api/revalidate/payload` and `STOREFRONT_REVALIDATE_SECRET`.

Variables of the web: `NEXT_PUBLIC_SALEOR_API_URL=http://127.0.0.1:3191/graphql/`,
`NEXT_PUBLIC_STOREFRONT_URL=http://localhost:3100`, `NEXT_PUBLIC_DEFAULT_CHANNEL=sk-eur`,
`PAYLOAD_CMS_URL=http://localhost:3193`, `PAYLOAD_CF_ACCESS_CLIENT_ID` and `…_SECRET` (any value),
`MAKY_REVIEWS_MARKETS=sk`, `MAKY_LIVE_MARKETS=sk`, `MAKY_SALEOR_WRITES=allow`, `REVALIDATE_SECRET`,
`PAYLOAD_REVALIDATE_SECRET` (the CMS calls it `STOREFRONT_REVALIDATE_SECRET`) and the same
`MAKY_FORMS_HMAC_SECRET` as the CMS. All of them are throwaway values made up for this.

## The scenarios of the assignment

`journey.mjs` plays S01, S02, S03 and S14 in a browser and writes down what the pages print:

```bash
REVALIDATE_SECRET=… node scripts/sandbox/reviews/journey.mjs ../maky-cms/tests/acceptance/reviews/03-MAKY-testovacie-data.json /tmp/web.json
```

The CMS runs the other ten: `RUN_DB_TESTS=1 REVIEWS_RESULTS=/tmp/cms.json pnpm vitest run --config ./vitest.config.mts tests/int/reviewsScenarios.int.spec.ts`.
Join the two lists of `results` into one file and give it to `tests/acceptance/reviews/04-overit-vysledky.mjs`
in the CMS. Neither script looks at the expected values before it has written its own.

## The best rated first

`order.mjs` adds thirty products to one category, rates five of them and walks through „Najlepšie hodnotené“ and
„4 a viac“ the way a visitor does, with the switch on and off. At the end it takes the ratings back:

```bash
MAKY_FORMS_HMAC_SECRET=… REVALIDATE_SECRET=… node scripts/sandbox/reviews/order.mjs
```

`invitation.mjs` follows the invitation from the tick in the checkout through the order and the letter to the page
the letter opens. `HURRY` is a command that makes the waiting jobs of the CMS due at once:

```sh
HURRY="bash hurry.sh" node scripts/sandbox/reviews/invitation.mjs
```

`catalogue-load.mjs` measures the same listing with 100, 2 000 and 2 001 rated products, with one failed page of
the shop's answers and with a CMS that is down or slow. It starts the web itself, so stop yours first.

## Withdrawal from the contract

`../orders/withdrawal.mjs` sends one of two sets of an order back, cuts the line to the CMS before and after the
CMS stores the notice, closes the browser and waits for the server to finish both. It needs a CMS with a published
returns-v3 wording (`FORMS_CMS_URL` of `services.mjs`), `WITHDRAWAL_EXPERIENCE=returns-v3`,
`WITHDRAWAL_BACKEND_LIVE=true` and `WITHDRAWAL_ATTEMPTS_DIR` on the web, and takes two minutes.

`../orders/withdrawal-context.mjs` checks with the same setting that the form keeps to its purchase: two tabs with
two orders, no silent choice, impossible numbers of pieces, somebody else's order, a sign-out and another sign-in
half way, and a guest. It confirms nothing and takes half a minute.

`../early-typing.mjs` holds the scripts back and writes into the contact form and the withdrawal form meanwhile.

Letters leave once a minute, so the journey waits up to a minute for its first one.
