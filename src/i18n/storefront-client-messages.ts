import type { AbstractIntlMessages } from "next-intl";

// getTranslations still sees the complete, fallback-merged catalog on the server.
// Checkout and order confirmation have their own providers outside [channel].
const serverOnly = ["tyrePages", "catalog", "search", "brands", "trust", "cms", "company"];
const checkoutOnly = [
	"payment",
	"b2b",
	"confirmation",
	"shipping",
	"notFound",
	"steps",
	"unavailable",
	"placeOrder",
	"meta",
];

/** Limit the messages serialized into the market layout, without changing the request's catalog. */
export function storefrontClientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
	const client = { ...messages };
	for (const key of serverOnly) delete client[key];
	// The vehicle selector names the page of the photos' authors; what that page says stays on the server.
	const credits = messages.photoCredits;
	if (credits && typeof credits === "object") client.photoCredits = { title: credits.title! };

	// Accounts, drawer and configurator share checkout strings, including promo and paymentLock.
	const checkout = messages.checkout;
	if (checkout && typeof checkout === "object") {
		const shared = { ...checkout };
		for (const key of checkoutOnly) delete shared[key];
		client.checkout = shared;
	}
	return client;
}
