import "server-only";
import { withinDeadline } from "@/ui/components/fitment/within-deadline";
import { type ProductCardData } from "@/ui/components/plp/product-card";
import { ratingWords } from "./labels";
import { cardNumbersOf } from "./numbers";
import { marketWith } from "./settings";
import { variantSubject } from "./subject";

/** A list never waits for stars. A read that comes later is in the cache for the next visitor. */
const WAIT_MS = 400;

/**
 * The stars on the cards of a list, all of them from one request per sixty different products. A card speaks
 * about exactly one variant. A grouped card, a product with a choice, a product without votes and a batch the
 * CMS did not answer all stay without stars. Saleor's own `Product.rating` is never read, and a rating of the
 * same bars in another set never stands in for the rating of a set.
 */
export async function withRatings<Card extends ProductCardData>(
	channel: string,
	cards: readonly Card[],
): Promise<Card[]> {
	const rated = await withinDeadline(numbersFor(channel, cards), WAIT_MS).catch(() => undefined);
	if (!rated) return [...cards];
	const { copy, numbers } = rated;
	return cards.map((card) => {
		const own = card.variantId ? numbers[variantSubject(card.variantId)] : undefined;
		if (!own) return card;
		const { mean, count, whole } = ratingWords(own.stars1to5, copy);
		return mean ? { ...card, rating: { mean, count, label: whole } } : card;
	});
}

async function numbersFor(channel: string, cards: readonly ProductCardData[]) {
	const subjects = cards.flatMap(({ variantId }) => (variantId ? [variantSubject(variantId)] : []));
	const market = subjects.length > 0 ? await marketWith(channel, "sorting") : null;
	return market ? { copy: market.copy, numbers: await cardNumbersOf(market.code, subjects) } : undefined;
}
