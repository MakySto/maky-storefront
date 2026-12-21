/**
 * Public checkout metadata: the id of the last Saleor transaction whose Stripe payment the browser was given to
 * confirm. An id only, never anything about the card or the customer. Saleor copies it to the order.
 *
 * The browser keeps the same id in the storage of one tab. A customer who closes that tab after the money moved
 * and before Saleor heard of it (a lost answer, a late webhook) opens a checkout that looks unpaid: nothing in it
 * says that a payment may be on its way. The checkout itself says so, in every tab, browser and device.
 */
export const CARD_ATTEMPT_KEY = "maky.card.attempt.v1";
