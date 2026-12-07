/**
 * The base (Slovak) names of the products a listing read, before the exact-locale resolver
 * (`lib/saleor/exact-locale.ts`) translated them: the names the measurement reports a product under in every market
 * (`ecommerce.ts`), so that a product seen in Germany and bought in Slovakia is one row in a report.
 *
 * Kept beside the translated product, not inside it: the resolver's contract is that a foreign product carries no
 * Slovak copy at all, so nothing translated can ever fall back to it on the page. A listing reads these by product id
 * and hands them to `transformToProductCard`, as the product page keeps `baseSlug` and `baseName` beside its product.
 */

export interface BaseNames {
	name: string | null;
	category: string | null;
}

/** The base names of the products as Saleor returned them, by product id. */
export function baseNamesById(
	products: ReadonlyArray<{ id: string; name?: string | null; category?: { name?: string | null } | null }>,
): ReadonlyMap<string, BaseNames> {
	return new Map(
		products.map((product) => [
			product.id,
			{ name: product.name ?? null, category: product.category?.name ?? null },
		]),
	);
}
