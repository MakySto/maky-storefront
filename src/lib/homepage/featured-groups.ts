/**
 * The pure halves of the homepage's featured products (`./featured.ts`): how a shelf's products
 * are chosen across makers and how the rows of several shelves are mixed into one.
 *
 * Nothing here reads Saleor or knows a market, so the rules can be tested on plain lists.
 */

/**
 * Round-robin over the lists: the first of each, then the second of each, and so on, until
 * `limit` items are taken or every list is used up. A list keeps its own order.
 */
export function interleave<T>(lists: readonly (readonly T[])[], limit: number): T[] {
	const out: T[] = [];
	for (let round = 0; out.length < limit; round++) {
		let took = false;
		for (const list of lists) {
			if (round >= list.length) continue;
			took = true;
			out.push(list[round]);
			if (out.length >= limit) break;
		}
		if (!took) break;
	}
	return out;
}

/**
 * The family a product belongs to, from its name: the first five words. The catalogue lists each
 * size and each colour of one model as a product of its own ("Strešný box Thule Motion 3 - XL -
 * Titan Glossy", "… - XL - Black Glossy", "… - XXL - Titan Glossy"), so five shelf places taken by
 * price would be five sizes of one box. Crude on purpose: it only decides what is shown first.
 */
export function productFamily(name: string): string {
	return name
		.toLowerCase()
		.replace(/\s[–—-]\s/g, " ")
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 5)
		.join(" ");
}

/**
 * Up to `limit` items from one shelf, spread over its makers and models.
 *
 * `items` come in the shelf's order (the homepage asks for the most expensive first, so the order
 * is each maker's flagship before its accessories). The makers take turns in the order they first
 * appear, and each family is shown once: a shelf with three models shows three cards, never the
 * same box in a second size under the same name (snow chains, 2026-11-29: the 30 most expensive
 * in DE were three SnowDrive models in many sizes).
 */
export function pickAcrossBrands<T>(
	items: readonly T[],
	brandOf: (item: T) => string,
	nameOf: (item: T) => string,
	limit: number,
): T[] {
	const byBrand = new Map<string, T[]>();
	const seen = new Set<string>();
	for (const item of items) {
		const family = productFamily(nameOf(item));
		if (seen.has(family)) continue;
		seen.add(family);
		const brand = brandOf(item);
		const list = byBrand.get(brand);
		if (list) list.push(item);
		else byBrand.set(brand, [item]);
	}
	return interleave([...byBrand.values()], limit);
}

/** A tab of the featured section: its key, its label and its products. */
export type FeaturedTab<T> = { readonly id: string; readonly name: string; readonly products: readonly T[] };

/**
 * The tabs of a hand-picked collection: one per category among its products, in the order the
 * collection first names them. The products keep the collection's order.
 */
export function groupByCategory<T extends { category?: { id: string; name: string } | null }>(
	items: readonly T[],
): FeaturedTab<T>[] {
	const tabs: { id: string; name: string; products: T[] }[] = [];
	for (const item of items) {
		const category = item.category;
		if (!category) continue;
		const tab = tabs.find((t) => t.id === category.id);
		if (tab) tab.products.push(item);
		else tabs.push({ id: category.id, name: category.name, products: [item] });
	}
	return tabs;
}
