import { describe, expect, it } from "vitest";

import type { ProductListItemFragment } from "@/gql/graphql";
import { withGalleryPhotos } from "@/lib/gallery-photos";
import { feedItemsFor, type FeedProduct } from "@/lib/merchant-feed/item";
import { linePhoto, productPhotos } from "@/lib/product-photos";
import { buildProductJsonLd } from "@/lib/seo/json-ld";
import { productJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { getGalleryImages, publishedImageUrls } from "@/ui/components/pdp/gallery-images";
import { transformToProductCard } from "@/ui/components/plp/utils";

/**
 * An exchange of a photograph as CFM performs it, looked at after every single write.
 *
 * `exchange` repeats the order of CFM's writes (CarFitManager-4, `apps/saleor_sync/gallery_lane.py` at 72d22fc7:
 * `_upload`, `apply`, `_order`, `_switch`). It is a transcription, not CFM's program: what it has to keep is WHEN a
 * row is without an address, hidden, moved and shown, because a page may be rendered between any two writes and a
 * run may stop there for good. The judge of what a customer may see is `seen` below, which knows the truth of each
 * row from the simulation itself and not from the code under test.
 */

type Photo = {
	/** The version, and the name of its files: `A2`. */
	id: string;
	/** The address in CFM. */
	source: string;
	previous?: string[];
	role?: string;
};

type Row = {
	id: string;
	reference: string | null;
	metadata: Record<string, string>;
	/** The simulation's own truth about the row. */
	visible: boolean;
};

type Shop = { rows: Row[]; assigned: string[] };

const address = (name: string) => `https://carfitmanager.com/media/filer_public/${name}.jpg`;
const file = (id: string) => `https://cdn.maky.store/products/${id}.jpg`;
const rendition = (id: string) => `https://cdn.maky.store/thumbnails/products/${id}_1024.webp`;

/** Which photograph a version is: `A2` is a version of `A`, `card2` of `card`. */
const photograph = (id: string) => id.replace(/\d+$/, "");

const publicFacts = ({ source, previous, role }: Photo): Record<string, string> => ({
	cfm_source_url: source,
	...(previous ? { cfm_previous_source_urls: JSON.stringify(previous) } : {}),
	...(role ? { cfm_photo_role: role } : {}),
});

/** A gallery as it stands today: uploaded before CFM wrote keys, its addresses already known. */
const shopWith = (...photos: Photo[]): Shop => ({
	rows: photos.map((photo) => ({
		id: photo.id,
		reference: null,
		metadata: publicFacts(photo),
		visible: true,
	})),
	assigned: [photos[0]!.id],
});

/** CFM's writes that bring the gallery to `target`, one per step. Started again, it continues where it stopped. */
function* exchange(shop: Shop, target: Photo[]): Generator<string> {
	const rowOf = (id: string) => shop.rows.find((row) => row.id === id);
	const wanted = target.map(({ id }) => id);
	const arriving: string[] = [];

	for (const photo of target) {
		const held = rowOf(photo.id);
		if (held && (held.visible || held.metadata.cfm_source_url)) {
			if (!held.visible) arriving.push(photo.id);
			continue;
		}
		if (!held) {
			shop.rows.push({
				id: photo.id,
				reference: `cfm:media:CFMP-B12345:${photo.id}`,
				metadata: {},
				visible: false,
			});
			yield `upload ${photo.id}`;
		}
		rowOf(photo.id)!.metadata = { ...publicFacts(photo), cfm_hidden_at: "2027-01-15T09:30:00Z" };
		yield `describe ${photo.id}`;
		arriving.push(photo.id);
	}
	for (const photo of target) {
		const held = rowOf(photo.id)!;
		const facts = publicFacts(photo);
		if (Object.entries(facts).every(([key, value]) => held.metadata[key] === value)) continue;
		Object.assign(held.metadata, facts);
		yield `update ${photo.id}`;
	}

	const order = [...wanted, ...shop.rows.map(({ id }) => id).filter((id) => !wanted.includes(id))];
	if (order.join() !== shop.rows.map(({ id }) => id).join()) {
		shop.rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
		yield "reorder";
	}
	const hero = wanted[0]!;
	if (!shop.assigned.includes(hero)) {
		shop.assigned.push(hero);
		yield `assign ${hero}`;
	}
	for (const id of arriving) {
		const row = rowOf(id)!;
		row.metadata.cfm_hidden_at = "";
		row.visible = true;
		yield `show ${id}`;
	}
	for (const row of shop.rows.filter(({ id, visible }) => visible && !wanted.includes(id))) {
		row.metadata.cfm_hidden_at = "2027-01-15T09:31:00Z";
		row.visible = false;
		yield `hide ${row.id}`;
	}
	for (const id of shop.assigned.filter((assigned) => assigned !== hero)) {
		shop.assigned = shop.assigned.filter((assigned) => assigned !== id);
		yield `unassign ${id}`;
	}
}

/** What Saleor answers with: every row, hidden ones included, in gallery order. */
const mediaOf = (rows: readonly Row[]) =>
	rows.map((row, sortOrder) => ({
		id: row.id,
		url: file(row.id),
		photo: rendition(row.id),
		alt: `Fotka ${row.id}`,
		type: "IMAGE" as const,
		sortOrder,
		externalReference: row.reference,
		metadata: Object.entries(row.metadata).map(([key, value]) => ({ key, value })),
	}));

const DESCRIBED = address("A");

/** One render of every surface that shows a picture of the product, as the ids of the versions it shows. */
function surfaces(shop: Shop) {
	const media = mediaOf(shop.rows);
	const own = mediaOf(shop.rows.filter(({ id }) => shop.assigned.includes(id)));
	const variant = {
		id: "UHJvZHVjdFZhcmlhbnQ6MQ==",
		name: "TKS40016",
		ean: null,
		quantityAvailable: 5,
		trackInventory: false,
		metafield: "sale_to_order",
		pricing: {
			price: { gross: { amount: 899, currency: "EUR" } },
			priceUndiscounted: { gross: { amount: 899, currency: "EUR" } },
		},
		media: own,
	};
	const product = {
		id: "UHJvZHVjdDox",
		name: "Nosič bicyklov",
		slug: "nosic-bicyklov",
		description: null,
		seoDescription: "Nosič bicyklov",
		isAvailableForPurchase: true,
		category: { id: "Q2F0ZWdvcnk6MQ==", slug: "nosice-bicyklov", name: "Nosiče bicyklov" },
		attributes: [
			{ attribute: { externalReference: "cfm:attribute:manufacturer" }, values: [{ name: "Spinder" }] },
		],
		media,
		cardMedia: media,
		variants: [variant],
		pricing: {
			priceRange: {
				start: { gross: { amount: 899, currency: "EUR" } },
				stop: { gross: { amount: 899, currency: "EUR" } },
			},
		},
	};
	const name = (url: string | null | undefined) =>
		url?.startsWith("https://cdn.maky.store/")
			? url.replace(/^.*\/(\w+?)(?:_1024)?\.\w+$/, "$1")
			: url ?? null;
	const names = (urls: readonly (string | null | undefined)[]) =>
		urls.filter(Boolean).map((url) => name(url)!);

	const gallery = getGalleryImages(product, variant);
	const published = publishedImageUrls(gallery);
	const jsonLd = buildProductJsonLd(
		productJsonLdOptions(product as unknown as FeedProduct, "sk-eur", gallery),
	) as unknown as { image?: string[] };
	const feed = feedItemsFor(product as unknown as FeedProduct, "sk-eur");
	const card = transformToProductCard(product as unknown as ProductListItemFragment, "sk-eur", "sk-SK");
	const described = JSON.parse(
		withGalleryPhotos(
			JSON.stringify({ blocks: [{ type: "image", data: { file: { url: DESCRIBED }, caption: "" } }] }),
			media,
		) as string,
	) as { blocks: { data: { file: { url: string } } }[] };

	return {
		feed,
		description: name(described.blocks[0]!.data.file.url)!,
		lists: {
			gallery: names(gallery.map(({ url }) => url)),
			enlarged: names(gallery.map(({ url, originalUrl }) => originalUrl ?? url)),
			"variant of a product with a choice": names(
				getGalleryImages({ ...product, variants: [variant, variant] }, variant).map(({ url }) => url),
			),
			"variant without its own photo": names(
				getGalleryImages({ ...product, variants: [variant, variant] }, { media: [] }).map(({ url }) => url),
			),
			"structured data": names([jsonLd.image ?? []].flat()),
			"share image": names(published.slice(0, 1)),
			feed: names(
				[...feed.items, ...((feed.skipped && feed.unpictured) || [])].flatMap((item) => [
					item.imageLink,
					...item.additionalImageLinks,
				]),
			),
			card: names([card.image === "/placeholder.svg" ? null : card.image, card.hoverImage]),
			"cart and order line": names([linePhoto(variant)?.url]),
			"line whose variant has no photo": names([linePhoto({ media: [], product })?.url]),
			"offers, search and the home page": names(productPhotos(media).map(({ url }) => url)),
		},
	};
}

/** The rules every render has to keep, whatever moment it caught. */
function check(shop: Shop, moment: string) {
	const allowed = new Set(shop.rows.filter(({ visible }) => visible).map(({ id }) => id));
	const page = surfaces(shop);
	for (const [surface, shown] of Object.entries(page.lists)) {
		const at = `${surface}, ${moment}`;
		expect(
			shown.filter((id) => !allowed.has(id)),
			`hidden photo: ${at}`,
		).toEqual([]);
		expect(new Set(shown.map(photograph)).size, `a photo twice: ${at}`).toBe(shown.length);
		if (allowed.size > 0) expect(shown.length, `no photo: ${at}`).toBeGreaterThan(0);
	}
	// Seen from Saleor's copy, or, when the gallery no longer holds the photograph, left as the text has it.
	expect([...allowed, DESCRIBED], `description, ${moment}`).toContain(page.description);
	if (allowed.size > 0) {
		expect(page.feed.skipped, `feed, ${moment}`).toBeNull();
		expect(page.feed.items.map(({ price, availability }) => [price.amount, availability])).toEqual([
			[899, "backorder"],
		]);
	}
	return page;
}

const seen = (shop: Shop, moment: string) => check(shop, moment).lists.gallery.join(" ");

/** Runs an exchange to its end and returns each different gallery a visitor could have seen, in order. */
function galleriesDuring(shop: Shop, target: Photo[]): string[] {
	const galleries = [seen(shop, "before")];
	for (const write of exchange(shop, target)) {
		const gallery = seen(shop, `after: ${write}`);
		if (gallery !== galleries.at(-1)) galleries.push(gallery);
	}
	return galleries;
}

const A: Photo = { id: "A", source: address("A") };
const B: Photo = { id: "B", source: address("B") };
const C: Photo = { id: "C", source: address("C") };
/** A better file at the same address. */
const A2: Photo = { id: "A2", source: address("A") };
/** Another file of the same photograph: a new address, the old one kept in the list. */
const A3: Photo = { id: "A3", source: address("A3"), previous: [address("A")] };
const B2: Photo = { id: "B2", source: address("B2"), previous: [address("B")] };
const CARD: Photo = { id: "card", source: address("card"), role: "card" };

const EXCHANGES: [string, Photo[], Photo[], string[]][] = [
	["a better file at the same address", [A, B, C], [A2, B, C], ["A B C", "A2 B C"]],
	["another file of the same photo", [A, B, C], [A3, B, C], ["A B C", "A3 B C"]],
	["two photos at once", [A, B, C], [A3, B2, C], ["A B C", "A3 B C", "A3 B2 C"]],
	["a photo in the middle", [A, B, C], [A, B2, C], ["A B C", "A B2 C"]],
	["the only photo of a product", [A], [A3], ["A", "A3"]],
	["a photo that leaves", [A, B, C], [A, C], ["A B C", "A C B", "A C"]],
	[
		"a square card put in front",
		[{ ...A, role: "main" }, B],
		[CARD, { ...A, role: "main" }, B],
		["A B", "card A B"],
	],
	["a new photo and another order", [A, B, C], [B, A3, C], ["A B C", "B A C", "B A3 C"]],
];

describe("an exchange of photographs, rendered after every write", () => {
	it.each(EXCHANGES)("%s", (_, before, target, galleries) => {
		expect(galleriesDuring(shopWith(...before), target)).toEqual(galleries);
	});

	it.each(EXCHANGES)("%s, stopped after any write and then started again", (_, before, target, galleries) => {
		const writes = [...exchange(shopWith(...before), target)].length;
		expect(writes).toBeGreaterThan(1);
		for (let stop = 0; stop <= writes; stop += 1) {
			const shop = shopWith(...before);
			const run = exchange(shop, target);
			for (let write = 0; write < stop; write += 1) run.next();
			const stopped = seen(shop, `stopped after ${stop}`);
			expect(galleries).toContain(stopped);
			expect(galleriesDuring(shop, target)).toEqual(galleries.slice(galleries.indexOf(stopped)));
		}
	});

	it("the main picture stays the old one until the new one may be seen, and then is the new one", () => {
		const shop = shopWith(A, B, C);
		const mains: string[] = [];
		for (const write of exchange(shop, [A3, B, C])) {
			const { lists } = check(shop, write);
			for (const surface of [
				"card",
				"feed",
				"structured data",
				"share image",
				"cart and order line",
			] as const) {
				mains.push(lists[surface][0]!);
			}
		}
		expect(mains.join(" ")).toMatch(/^(A )+(A3 ?)+$/);
	});

	it.each([
		["at the same address", A2, A],
		["with an address of its own", A3, { ...A, previous: [address("A3")] }],
	])("goes back to the old file %s without a duplicate", (_, better, old) => {
		const shop = shopWith(A, B, C);
		galleriesDuring(shop, [better, B, C]);
		expect(shop.rows.map(({ id }) => id)).toEqual([better.id, "B", "C", "A"]);
		expect(galleriesDuring(shop, [old, B, C])).toEqual([`${better.id} B C`, "A B C"]);
		// And there again: both rows now name each other.
		expect(galleriesDuring(shop, [better, B, C])).toEqual(["A B C", `${better.id} B C`]);
	});

	it("the description keeps showing the photograph it names", () => {
		const shop = shopWith(A, B, C);
		const described = Array.from(exchange(shop, [A3, B, C]), (write) => check(shop, write).description);
		expect([...new Set(described)]).toEqual(["A", "A3"]);
	});

	it("a photo that joins the gallery hidden and stays hidden changes nothing", () => {
		const shop = shopWith(A, B);
		const before = surfaces(shop);
		shop.rows.unshift({
			id: "D",
			reference: "cfm:media:CFMP-B12345:D",
			metadata: { cfm_source_url: address("D"), cfm_hidden_at: "2027-01-15T09:30:00Z" },
			visible: false,
		});
		const { lists, description } = check(shop, "a hidden photo first");
		expect({ lists, description }).toEqual({ lists: before.lists, description: before.description });
	});

	/**
	 * CFM gives a square its own address and no earlier one, so nothing tells the web that a newer square is the
	 * old one in another version. Both are then seen for the moment between the two writes. With the old address
	 * in the new one's list it is an exchange like any other, which is what the web asks CFM for.
	 */
	it("a newer square is the same photo only when CFM says so", () => {
		const newer: Photo = { ...CARD, id: "card2", source: address("card2") };
		const told = { ...newer, previous: [CARD.source] };
		expect(galleriesDuring(shopWith(CARD, A), [told, A])).toEqual(["card A", "card2 A"]);

		const shop = shopWith(CARD, A);
		const files = Array.from(exchange(shop, [newer, A]), () => surfaces(shop).lists.gallery.join(" "));
		expect([...new Set(files)]).toEqual(["card A", "A card", "card2 A card", "card2 A"]);
	});
});

describe("galleries outside an exchange", () => {
	it("an old gallery without any of CFM's keys is shown whole on every surface", () => {
		const shop = shopWith(A, B, C);
		for (const row of shop.rows) row.metadata = {};
		const { lists, description } = check(shop, "without keys");
		expect(lists.gallery).toEqual(["A", "B", "C"]);
		expect(lists.feed).toEqual(["A", "B", "C"]);
		expect(lists.card).toEqual(["A", "B"]);
		expect(lists["cart and order line"]).toEqual(["A"]);
		expect(description).toBe(DESCRIBED);
	});

	it("with everything hidden no surface falls back to a hidden file, and the product is still on sale", () => {
		const shop = shopWith(A, B);
		for (const row of shop.rows) {
			row.metadata.cfm_hidden_at = "2027-01-15T09:30:00Z";
			row.visible = false;
		}
		const { lists, description, feed } = check(shop, "all hidden");
		expect(Object.values(lists).flat()).toEqual([]);
		expect(description).toBe(DESCRIBED);
		expect(feed).toMatchObject({
			items: [],
			skipped: "no-image",
			unpictured: [{ imageLink: "", availability: "backorder", price: { amount: 899, currency: "EUR" } }],
		});
	});
});
