import { cache } from "react";
import { actorFor } from "@/lib/reviews/actor";
import { type Purchase } from "@/lib/reviews/contract/types.generated";
import { purchasesOf } from "@/lib/reviews/own";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { marketWith } from "@/lib/reviews/settings";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";

/**
 * "Ohodnotiť" beside one line of an order in the account.
 *
 * Whether a line may be rated is the CMS's to say, from the same facts it checks when a rating is stored. The
 * page used to guess it from `FULFILLED`, which hid the link from a customer who had received the goods and
 * sent them back. A line the CMS does not know, or one it gives no choice for, gets no link: a link that opens
 * on a refusal is worse than none, and the rest of the order does not depend on it.
 */
const purchaseOf = cache(async (channel: string, number: string): Promise<Purchase | null> => {
	const market = await marketWith(channel, "submissions");
	if (!market) return null;
	const actor = await actorFor(market, { as: "account", order: number });
	if (!actor.ok) return null;
	const purchases = await purchasesOf(actor.value);
	return (purchases.ok && purchases.value.find(({ order }) => order.number === number)) || null;
});

/** Whether the customer has something left to rate on this very line. */
export function rateableLine(purchase: Purchase | null, lineId: string): boolean {
	const line = purchase?.lines.find(({ id }) => id === lineId);
	return Boolean(line && (line.product.choice || line.part.choice));
}

/** Streams in after the order. Render it inside `<Suspense fallback={null}>`. */
export async function OrderLineRating({
	channel,
	orderNumber,
	lineId,
	name,
}: {
	channel: string;
	orderNumber: string;
	lineId: string;
	name: string;
}) {
	const purchase = await purchaseOf(channel, orderNumber).catch(() => null);
	const market = purchase && rateableLine(purchase, lineId) ? await marketWith(channel, "submissions") : null;
	if (!market) return null;
	return (
		<LinkWithChannel
			href={`${REVIEW_ROUTES.accountOrder(orderNumber)}?line=${encodeURIComponent(lineId)}`}
			className="text-text-link hover:text-text-link-hover focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xs text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
		>
			{market.copy.account.orderButton}
			<span className="sr-only">: {name}</span>
		</LinkWithChannel>
	);
}
