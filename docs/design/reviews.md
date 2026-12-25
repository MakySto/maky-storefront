# Ratings, reviews and questions

The CMS owns the ratings, the questions and every rule about them. The storefront asks, shows and sends. The contract
between them is `reviews-v1`; its only source is `docs/contracts/reviews-v1/` in the CMS, and
`src/lib/reviews/contract/reviews-v1/` is a copy whose bytes a test holds to the manifest. Change it there, then copy.

## Two revisions of the CMS

The web names what it reads in `X-Maky-Reviews-Revision`. An answer without that header comes from a CMS at 1.1:

- `client.ts` remembers the revision per process and never sends an older CMS a field it would refuse;
- `contract/older.ts` raises an older answer to the current shape. What the older CMS does not know is off.

So the CMS is deployed first and the web second, and going back is the web first. In between nothing is refused, but with
a CMS at 1.1 a guest cannot write a new rating, a rating cannot be changed and cards carry no stars, because the
switches for those parts are missing. Reading, taking back and leaving the invitations work.

## Where it may be switched off

A part is on when `MAKY_REVIEWS_MARKETS` names the market, its texts are written (`copy/`), the CMS has it on, and
`MAKY_REVIEWS_OFF` does not hold it off. Both variables are read on every call: a restart is enough.

| Switch                    | What goes with it                                         | What stays                                   |
| ------------------------- | --------------------------------------------------------- | -------------------------------------------- |
| `reading`                 | every number and text, cards, sorting, parts, shop, SEO   | the pages where a customer manages their own |
| `cards`                   | stars in listings                                         | the product page                             |
| `submissions`             | new ratings, the box in the checkout                      | changing and taking back                     |
| `guests`                  | new ratings of guests, the box in the checkout            | signed-in customers; a guest's own ratings   |
| `editing`                 | changing a rating                                         | new ratings, taking back                     |
| `questions`               | new questions, the section on the product page            | reading, adding to and taking back one's own |
| `fit`                     | answers about fit                                         | general answers                              |
| `community`               | answers of buyers                                         | our answers                                  |
| `photos`, `parts`, `shop` | that part of the form and of the page                     | the rest                                     |
| `sorting`, `seo`          | the order and the filter of listings; the structured data | the rest                                     |

No switch takes away seeing one's own words, taking them back or leaving the list of invitations.

## How fresh it is

| What                      | On an event of the CMS | Without the event                                 |
| ------------------------- | ---------------------- | ------------------------------------------------- |
| Numbers, texts, questions | at once                | within a minute, by the watch                     |
| Switches                  | at once                | within a minute, by the watch                     |
| Answers about fit         | checked on every view  | every ten minutes also those nobody is looking at |

The watch (`watch.ts`, started by `instrumentation.ts`) belongs to every server process. Once a minute it asks
`public/changes` what has changed since the last time and drops those copies. After a start, and when the CMS answers
`reset` (its database was put back from a backup), it drops all of them. If the CMS is down, copies live on for their own
time (`cacheLife`) and then the section is left out. A page that sells never waits for ratings.

## The invitation

The box in the checkout is empty until the customer ticks it. The browser keeps the choice with the address it was made
for, and `checkoutComplete` writes it in the same request that creates the order, at every completion:

- `maky_review_invitation`: `{version, at, notice}` for a "yes", an empty value for anything else;
- `maky_review_invitation_proof`: what was decided (`yes`, `no`, `unknown`), for which completion, market, wording and
  recipient. The recipient is a digest, never the address.

The CMS invites only when both agree with the order. The checkout never waits for the CMS and never fails because of it.

## Links in letters

`/sk/hodnotenie#<token>.<line>.<stars>`: the secret is in the fragment, so no server log has it, and it leaves the address
as soon as it is read. A damaged line or star still opens the whole purchase; only a damaged token asks for a new link
(`link-fragment.ts`).

## An answer about fit

It stands on the fitment rows of one variant. Their version is `fit-` and twelve hex digits; the recipe, with examples
anybody can recompute, is `src/lib/reviews/__fixtures__/fit-version.json`. The page shows such an answer only while the
version is the one it stands on.

## Trying it

`scripts/sandbox/reviews/README.md` runs the whole path on one computer with made-up people and orders.
