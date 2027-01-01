/**
 * A listing with the best rated products first and the unrated ones after them, over the WHOLE result.
 *
 * Saleor cannot order by a number Payload holds. The rated products of a market are few and Payload
 * sends them already in order, so the page is made of two parts: that order, narrowed to the products
 * this listing holds under its other filters, and then the listing's own order with those products
 * left out. Nothing is ever ordered within one loaded page only.
 *
 * A cursor carries a revision of the order it was cut from. When a rating or the catalogue changed in
 * between, the walk starts again from the first page instead of skipping or repeating a product.
 */
export interface SegmentWindow {
	readonly first?: number;
	readonly after?: string | null;
	readonly last?: number;
	readonly before?: string | null;
}
interface Connection<N> {
	readonly edges: ReadonlyArray<{ readonly node: N; readonly cursor: string }>;
	readonly pageInfo: { readonly hasNextPage: boolean; readonly hasPreviousPage: boolean };
}

export interface RatedListingSource<N extends { readonly id: string }> {
	/** Rated products of this listing, the best first. */
	readonly ranked: readonly string[];
	/** Every product of the listing under the same filters, the rated ones included. */
	readonly total: number;
	/** The filters it stands under. The vehicle is not in the address, so a cursor has to notice another one. */
	readonly scope: string;
	/** The parts of the listing's own order, one after another (main products, then accessories). */
	readonly segments: number;
	readProducts(ids: readonly string[]): Promise<readonly N[]>;
	readSegment(segment: number, window: SegmentWindow): Promise<Connection<N>>;
}

export interface RatedPage<N> {
	readonly items: readonly N[];
	readonly pageInfo: {
		readonly hasNextPage: boolean;
		readonly hasPreviousPage: boolean;
		readonly startCursor: string | null;
		readonly endCursor: string | null;
	};
	readonly totalCount: number;
}

/** A place between two products of the unrated part. */
interface Spot {
	readonly segment: number;
	readonly cursor: string | null;
}
type Tail<N> = Array<{ node: N } & Spot>;

const CURSOR = /^s~([a-z0-9]+)~(\d{1,7})~(\d)~(.*)$/;
const SALEOR_PAGE_LIMIT = 100;

/** Does this `?cursor=` belong to the rated order? */
export const isRatedCursor = (raw: string | null | undefined): boolean =>
	typeof raw === "string" && CURSOR.test(raw);

function revisionOf({ ranked, total, scope }: RatedListingSource<{ readonly id: string }>): string {
	let hash = 0x811c9dc5;
	for (const character of `${total}|${scope}|${ranked.join("|")}`) {
		hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
	}
	return hash.toString(36);
}

export async function loadRatedPage<N extends { readonly id: string }>(
	source: RatedListingSource<N>,
	size: number,
	params: { readonly cursor?: unknown; readonly direction?: unknown },
): Promise<RatedPage<N>> {
	const { ranked, total, segments } = source;
	const rated = new Set(ranked);
	const revision = revisionOf(source);
	const found = typeof params.cursor === "string" ? CURSOR.exec(params.cursor) : null;
	const known = found?.[1] === revision;
	const index = known ? Math.min(Number(found[2]), total) : 0;
	const spot: Spot = known
		? { segment: Number(found[3]), cursor: found[4] || null }
		: { segment: 0, cursor: null };
	const backward = known && params.direction === "prev";

	async function forward(from: Spot, need: number): Promise<Tail<N>> {
		const items: Tail<N> = [];
		let { segment, cursor } = from;
		let ask = need;
		while (items.length < need && segment < segments) {
			const page = await source.readSegment(segment, { first: ask, after: cursor });
			for (const edge of page.edges) {
				cursor = edge.cursor;
				if (!rated.has(edge.node.id)) items.push({ node: edge.node, segment, cursor });
				if (items.length === need) return items;
			}
			if (page.pageInfo.hasNextPage && page.edges.length > 0) {
				// Only rated products were in the way. Look further each time.
				ask = Math.min(ask * 2, SALEOR_PAGE_LIMIT);
			} else {
				segment += 1;
				cursor = null;
				ask = need - items.length;
			}
		}
		return items;
	}
	async function back(from: Spot, need: number): Promise<Tail<N>> {
		const items: Tail<N> = [];
		let { segment, cursor } = from;
		let ask = need;
		while (items.length < need && segment >= 0) {
			const page = await source.readSegment(segment, { last: ask, before: cursor });
			for (const edge of [...page.edges].reverse()) {
				cursor = edge.cursor;
				if (!rated.has(edge.node.id)) items.unshift({ node: edge.node, segment, cursor });
				if (items.length === need) return items;
			}
			if (page.pageInfo.hasPreviousPage && page.edges.length > 0) {
				ask = Math.min(ask * 2, SALEOR_PAGE_LIMIT);
			} else {
				segment -= 1;
				cursor = null;
				ask = need - items.length;
			}
		}
		return items;
	}

	const start = backward ? Math.max(0, index - size) : index;
	const end = backward ? index : Math.min(total, index + size);
	const head = ranked.slice(start, end);
	const need = end - start - head.length;
	const tail = need === 0 ? [] : backward ? await back(spot, need) : await forward(spot, need);
	const products = head.length ? await source.readProducts(head) : [];
	const byId = new Map(products.map((product) => [product.id, product]));
	const first = head.flatMap((id) => byId.get(id) ?? []);
	if (first.length !== head.length || tail.length !== need) {
		// The catalogue changed under this walk. The first page is right by itself; there is nothing to
		// restart from there, so it shows what it has.
		if (known) return loadRatedPage(source, size, {});
	}

	const cursorAt = (position: number, at: Spot | undefined) =>
		`s~${revision}~${position}~${at?.segment ?? 0}~${at?.cursor ?? ""}`;
	return {
		items: [...first, ...tail.map(({ node }) => node)],
		pageInfo: {
			hasPreviousPage: start > 0,
			hasNextPage: end < total,
			startCursor: cursorAt(start, head.length ? undefined : tail[0]),
			endCursor: cursorAt(end, tail.at(-1)),
		},
		totalCount: total,
	};
}
