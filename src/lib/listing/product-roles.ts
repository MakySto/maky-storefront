import type { ProductFilterInput } from "@/gql/graphql";
import { ACCESSORY_PRODUCT_TYPE_SLUG } from "@/config/categories";
import { NO_PRODUCTS_SENTINEL_ID } from "@/lib/fitment/plp-vehicle-filter";
import { isAccessoryCategory } from "@/lib/search/shelf-docs";

interface ShelfProduct {
	readonly id: string;
	readonly slug: string;
	readonly productType: { readonly slug: string };
	readonly category?: { readonly slug: string } | null;
}

export interface ProductIdGroups {
	readonly main: readonly string[];
	readonly accessories: readonly string[];
}

// Temporary until CFM supplies the corrected role for these three standalone parts.
// Match the exact base slug AND current Saleor type in every language, so a type
// correction takes precedence. Never match SKU fragments (whole sets also contain GP019).
const carrierParts = new Map([
	["adapter-pre-nosice-bicykla-pureinstinct-na-stvorhranne-tyce-pz-859", "bike-carrier"],
	["gp-peruzzo-platforma-saturn-na-tazne-zariadenie-pz-gp019", "bike-carrier"],
	["gp-prislusenstvo-ku-nosicu-lyzi-pz-gp1001", "ski-carrier"],
]);

/** Use the compact type filters unless the complete, bounded facet read proves a
 * difference. Saleor checks the two totals against the live filtered count again. */
export function partitionShelf(
	products: readonly ShelfProduct[],
	expected: number | null | undefined,
): (ProductIdGroups & { corrected: boolean }) | undefined {
	if (!expected || products.length !== expected) return;
	const main: string[] = [];
	const accessories: string[] = [];
	const seen = new Set<string>();
	let corrected = false;
	for (const product of products) {
		if (!product.id || !product.productType?.slug || seen.has(product.id)) return;
		seen.add(product.id);
		const type = product.productType.slug;
		if (type === ACCESSORY_PRODUCT_TYPE_SLUG) {
			accessories.push(product.id);
		} else if (isAccessoryCategory(product.category?.slug) || carrierParts.get(product.slug) === type) {
			corrected = true;
			accessories.push(product.id);
		} else {
			main.push(product.id);
		}
	}
	return { main, accessories, corrected };
}

export function correctedProductGroups(
	products: readonly ShelfProduct[],
	expected: number | null | undefined,
): ProductIdGroups | undefined {
	const groups = partitionShelf(products, expected);
	if (groups?.corrected) return { main: groups.main, accessories: groups.accessories };
}

export function listingGroupFilter(
	filter: ProductFilterInput | undefined,
	types: readonly string[],
	products?: readonly string[],
): ProductFilterInput {
	if (!products) return { ...filter, productTypes: [...types] };
	const allowed = filter?.ids ? new Set(filter.ids) : null;
	const ids = products.filter((id) => !allowed || allowed.has(id));
	// Saleor treats an empty ids array as unrestricted, even for an active fitment.
	return { ...filter, ids: ids.length ? ids : [NO_PRODUCTS_SENTINEL_ID] };
}

/** The opening row can otherwise be four nearly identical pack sizes. Show the
 * first item of up to four makers already on this page. Never move a product
 * across a group or page boundary, or alter the cursor supplied by Saleor. */
export function firstBrandChoices<T extends { id: string; brand?: string | null }>(
	cards: T[],
	accessoryIds: readonly string[],
): T[] {
	const accessories = new Set(accessoryIds);
	const makers = new Set<string>();
	const first: T[] = [];
	const rest: T[] = [];
	for (const card of cards) {
		const brand = card.brand?.trim().toLowerCase();
		if (first.length < 4 && !accessories.has(card.id) && (!first.length || (brand && !makers.has(brand)))) {
			first.push(card);
			if (brand) makers.add(brand);
		} else {
			rest.push(card);
		}
	}
	return [...first, ...rest];
}
