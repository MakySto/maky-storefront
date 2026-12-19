import type { CategoryOverviewQuery } from "@/gql/graphql";
import type { GroupConnection, ListingWindow } from "./grouped-listing";
import { partitionShelf, type ProductIdGroups } from "./product-roles";

// One complete rack per family. Prefer two-bike models. Alternatives stay
// in their catalogue positions unless the preferred model can't be bought here.
const bikeFamilies = [
	["TK91759", "TK91763", "TK91764"], // Pro-USER Diamant FG
	["TKS30011", "TKS30012"], // Spinder TX
	["TH944100", "TH945100"], // Thule EasyFold 3
	["TH978100", "TH979100"], // Thule Epos
	["PZ-708W", "PZ-708W/3", "PZ-708W/4"], // Peruzzo Pure Instinct
];

type Slot = { id: string; cursor: string };
export const hasCarrierPriority = (slug: string) =>
	slug === "nosice-bicyklov" || slug === "nosice-bicyklov-na-tazne-zariadenie";

export interface CarrierOrder {
	groups: ProductIdGroups;
	/** Native cursors identify positions in the original main group. */
	slots?: readonly Slot[];
}

export function carrierOrder(
	category: NonNullable<CategoryOverviewQuery["category"]>,
	baseSlug: string,
): CarrierOrder | undefined {
	const count = category.products?.totalCount;
	const head = category.products?.edges;
	if (!head || !count) return;
	const tail = category.tail?.edges ?? [];
	const overlap = head.length + tail.length - count;
	if (overlap < 0 || overlap > Math.min(head.length, tail.length)) return;
	// Both ends are returned in catalogue order. Validate even the portion
	// that won't be appended, so a moving boundary cannot duplicate a card.
	for (let i = 0; i < overlap; i++) {
		const left = head[head.length - overlap + i];
		const right = tail[i];
		if (!left || !right || left.cursor !== right.cursor || left.node.id !== right.node.id) return;
	}
	const edges = [...head, ...tail.slice(overlap)];
	if (edges.some(({ cursor }) => !cursor) || new Set(edges.map(({ cursor }) => cursor)).size !== count)
		return;
	const split = partitionShelf(
		edges.map(({ node }) => node),
		count,
	);
	if (!split) return;
	const groups = { main: split.main, accessories: split.accessories };
	if (!hasCarrierPriority(baseSlug)) return { groups };
	const main = new Set(groups.main);
	const candidates = edges.filter(({ node }) => main.has(node.id));
	const skuIds = new Map<string, string>();
	for (const { node } of candidates) {
		const sku = node.defaultVariant?.sku;
		// Unknown availability is not permission to promote. Keep every other model
		// in the ordinary list so counts and native page boundaries stay intact.
		if (node.isAvailable === true && node.productType.slug === "bike-carrier" && sku)
			skuIds.set(sku, node.id);
	}
	const chosen = new Set<string>();
	for (const family of bikeFamilies) {
		const id = family.map((sku) => skuIds.get(sku)).find(Boolean);
		if (id) chosen.add(id);
	}
	if (!chosen.size) return { groups };
	const ranked = [...chosen, ...groups.main.filter((id) => !chosen.has(id))];
	return { groups, slots: candidates.map(({ cursor }, i) => ({ cursor, id: ranked[i]! })) };
}

/** Saleor filters by ids but doesn't respect their input order. Fetch just the
 * requested page of cards, then restore its order and native position cursors.
 * Keep using the normal two-group pager at the boundary with accessories. */
export function carrierWindow(slots: readonly Slot[] | undefined, request: ListingWindow) {
	if (!slots?.length) return;
	const cursor = request.before ?? request.after;
	const index = cursor ? slots.findIndex((slot) => slot.cursor === cursor) : -1;
	if (cursor && index < 0) return;
	const end = request.last
		? cursor
			? index
			: slots.length
		: Math.min(slots.length, index + 1 + (request.first ?? 0));
	const start = request.last ? Math.max(0, end - request.last) : index + 1;
	const selected = slots.slice(start, end);
	if (!selected.length) return;
	return {
		ids: selected.map((slot) => slot.id),
		restore<N extends { id: string }>(result: GroupConnection<N>): GroupConnection<N> | null {
			if (result.totalCount !== selected.length || result.edges.length !== selected.length) return null;
			const nodes = new Map(result.edges.map(({ node }) => [node.id, node]));
			const edges: { node: N; cursor: string }[] = [];
			for (const slot of selected) {
				const node = nodes.get(slot.id);
				if (!node) return null;
				edges.push({ node, cursor: slot.cursor });
			}
			return {
				edges,
				totalCount: slots.length,
				pageInfo: { hasPreviousPage: start > 0, hasNextPage: end < slots.length },
			};
		},
	};
}
