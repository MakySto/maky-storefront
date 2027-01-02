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
 * `exchange` repeats the order of CFM's writes (CarFitManager-4, `apps/saleor_sync/gallery_lane.py` at 83bdcc56:
 * `_upload`, `apply`, `_order`, `_retire`). It is a transcription, not CFM's program: what it has to keep is WHEN a
 * row is without an address, hidden, moved, shown and assigned to the variant, because a page may be rendered
 * between any two writes and a run may stop there for good. The judge of what a customer may see is `check` below,
 * which knows the truth of each row from the simulation itself and not from the code under test.
 *
 * Every case also runs in the order CFM had until 72d22fc7, which moved a photograph to the front and gave it to
 * the variant while it was still hidden. CFM no longer does that; a gallery can still look like it, because Saleor's
 * own dashboard lets anybody move a hidden row.
 */

/** CFM's order of writes, by the revision that has it. */
type Order = "83bdcc56" | "72d22fc7";
const ORDERS: readonly Order[] = ["83bdcc56", "72d22fc7"];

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

/** `assigned` are the variant's photographs as Saleor answers them: in the order they were assigned. */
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
	assigned: photos.slice(0, 1).map(({ id }) => id),
});

/** CFM's writes that bring the gallery to `target`, one per step. Started again, it continues where it stopped. */
function* exchange(shop: Shop, target: Photo[], writes: Order = "83bdcc56"): Generator<string> {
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

	function* show() {
		for (const id of arriving) {
			const row = rowOf(id)!;
			row.metadata.cfm_hidden_at = "";
			row.visible = true;
			yield `show ${id}`;
		}
	}
	function* unassign(which: readonly string[]) {
		for (const id of shop.assigned.filter((assigned) => which.includes(assigned))) {
			shop.assigned = shop.assigned.filter((assigned) => assigned !== id);
			yield `unassign ${id}`;
		}
	}
	const hero = wanted[0]!;
	function* putFirst() {
		const order = [...wanted, ...shop.rows.map(({ id }) => id).filter((id) => !wanted.includes(id))];
		if (order.join() !== shop.rows.map(({ id }) => id).join()) {
			shop.rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
			yield "reorder";
		}
		if (!shop.assigned.includes(hero)) {
			// So that the new main photograph ends up first with the variant: Saleor answers in the order of assignment.
			if (writes === "83bdcc56") yield* unassign(wanted);
			shop.assigned.push(hero);
			yield `assign ${hero}`;
		}
	}
	if (writes === "83bdcc56") {
		yield* show();
		yield* putFirst();
	} else {
		yield* putFirst();
		yield* show();
	}
	for (const row of shop.rows.filter(({ id, visible }) => visible && !wanted.includes(id))) {
		row.metadata.cfm_hidden_at = "2027-01-15T09:31:00Z";
		row.visible = false;
		yield `hide ${row.id}`;
	}
	// What left the gallery, and only now: until it is hidden the old main photograph stays with the variant.
	yield* unassign(shop.rows.map(({ id }) => id).filter((id) => !wanted.includes(id)));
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
	const own = shop.assigned.map((id) => media.find((row) => row.id === id)!);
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
			"cart and order line": names([linePhoto({ media: shop.assigned.map((id) => ({ id })), product })?.url]),
			"line whose variant has no photo": names([linePhoto({ media: [], product })?.url]),
			"offers, search and the home page": names(productPhotos(media).map(({ url }) => url)),
		},
	};
}

/** The rules every render has to keep, whatever moment it caught. `twice`: a pair CFM has not linked may be seen. */
function check(shop: Shop, moment: string, { twice = false } = {}) {
	const allowed = new Set(shop.rows.filter(({ visible }) => visible).map(({ id }) => id));
	const page = surfaces(shop);
	for (const [surface, shown] of Object.entries(page.lists)) {
		const at = `${surface}, ${moment}`;
		expect(
			shown.filter((id) => !allowed.has(id)),
			`hidden photo: ${at}`,
		).toEqual([]);
		if (!twice) expect(new Set(shown.map(photograph)).size, `a photo twice: ${at}`).toBe(shown.length);
		if (allowed.size > 0) expect(shown.length, `no photo: ${at}`).toBeGreaterThan(0);
	}
	// The line of a cart or an order: of the photographs the variant has, the one the customer meets first.
	const own = new Set(shop.assigned.map(photograph));
	const { gallery } = page.lists;
	if (!twice) {
		expect(page.lists["cart and order line"], `the variant's photo, ${moment}`).toEqual(
			[gallery.find((id) => own.has(photograph(id))) ?? gallery[0]].filter(Boolean),
		);
	}
	// Seen from Saleor's copy, or, when the gallery no longer holds the photograph, left as the text has it.
	expect([...allowed, DESCRIBED], `description, ${moment}`).toContain(page.description);
	// On sale at its price at every moment, and out of the feed only while there is no picture for it.
	expect(page.feed.skipped, `feed, ${moment}`).toBe(allowed.size > 0 ? null : "no-image");
	const offers = allowed.size > 0 ? page.feed.items : (page.feed.skipped && page.feed.unpictured) || [];
	expect(offers.map(({ price, availability }) => [price.amount, availability])).toEqual([[899, "backorder"]]);
	return page;
}

const seen = (shop: Shop, moment: string) => check(shop, moment).lists.gallery.join(" ");

/** Runs an exchange to its end and returns each different gallery a visitor could have seen, in order. */
function galleriesDuring(shop: Shop, target: Photo[], writes?: Order): string[] {
	const galleries = [seen(shop, "before")];
	for (const write of exchange(shop, target, writes)) {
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

const MAIN: Photo = { ...A, role: "main" };

/** What a visitor may see in turn, in CFM's order of today and, where it differs, in the earlier one. */
const EXCHANGES: [string, Photo[], Photo[], string[], string[]?][] = [
	["a better file at the same address", [A, B, C], [A2, B, C], ["A B C", "A2 B C"]],
	["another file of the same photo", [A, B, C], [A3, B, C], ["A B C", "A3 B C"]],
	["two photos at once", [A, B, C], [A3, B2, C], ["A B C", "A3 B2 C"], ["A B C", "A3 B C", "A3 B2 C"]],
	["a photo in the middle", [A, B, C], [A, B2, C], ["A B C", "A B2 C"]],
	["the only photo of a product", [A], [A3], ["A", "A3"]],
	["the first photos of a product", [], [A, B], ["", "A", "A B"]],
	["a photo that leaves", [A, B, C], [A, C], ["A B C", "A C B", "A C"]],
	["a square put in front", [MAIN, B], [CARD, MAIN, B], ["A B", "A B card", "card A B"], ["A B", "card A B"]],
	["a new photo and another order", [A, B, C], [B, A3, C], ["A B C", "B A3 C"], ["A B C", "B A C", "B A3 C"]],
];
const CASES = EXCHANGES.flatMap(([name, before, target, galleries, earlier = galleries]) =>
	ORDERS.map(
		(writes) => [name, writes, before, target, writes === "83bdcc56" ? galleries : earlier] as const,
	),
);

describe("an exchange of photographs, rendered after every write", () => {
	it.each(CASES)("%s (%s)", (_, writes, before, target, galleries) => {
		expect(galleriesDuring(shopWith(...before), target, writes)).toEqual(galleries);
	});

	it.each(CASES)(
		"%s (%s), stopped after any write and then started again",
		(_, order, before, target, galleries) => {
			const writes = [...exchange(shopWith(...before), target, order)].length;
			expect(writes).toBeGreaterThan(1);
			for (let stop = 0; stop <= writes; stop += 1) {
				const shop = shopWith(...before);
				const run = exchange(shop, target, order);
				for (let write = 0; write < stop; write += 1) run.next();
				const stopped = seen(shop, `stopped after ${stop}`);
				expect(galleries).toContain(stopped);
				expect(galleriesDuring(shop, target, order)).toEqual(galleries.slice(galleries.indexOf(stopped)));
				// Once it is done, doing it again writes nothing.
				expect([...exchange(shop, target, order)]).toEqual([]);
			}
		},
	);

	/** What CFM does when somebody presses "return" at any moment: the earlier gallery is the target again. */
	it.each(CASES.filter(([, , before]) => before.length > 0))(
		"%s (%s), stopped after any write and then taken back",
		(_, order, before, target) => {
			const writes = [...exchange(shopWith(...before), target, order)].length;
			for (let stop = 0; stop <= writes; stop += 1) {
				const shop = shopWith(...before);
				const run = exchange(shop, target, order);
				for (let write = 0; write < stop; write += 1) run.next();
				expect(galleriesDuring(shop, before, order).at(-1)).toBe(before.map(({ id }) => id).join(" "));
				expect(shop.assigned).toContain(before[0]!.id);
			}
		},
	);

	it.each(ORDERS)("the main picture is the old one, then the new one, and never another (%s)", (writes) => {
		const shop = shopWith(A, B, C);
		const mains: string[] = [];
		for (const write of exchange(shop, [A3, B, C], writes)) {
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

	/**
	 * Saleor answers a variant's photographs in the order they were assigned. On 2027-01-02 that was the other one
	 * first for each of the 3 227 variants with two (2 412 Thule WingBar Edge, 815 Nordrive: a part, then the set).
	 * CFM takes the other ones off the variant before it assigns a new main photograph, and leaves every variant
	 * alone whose main photograph does not change. `check` holds the line to the gallery at every write; this names
	 * the files, and what the variant holds, as CFM's contract lists it (`PRODUCT_PHOTO_V1`, fifth edition, §6).
	 */
	it.each(ORDERS)("the line of a variant with more photographs follows the main one (%s)", (writes) => {
		const shop = { ...shopWith(A, B, C), assigned: ["C", "A"] };
		const lines = [check(shop, "before").lists["cart and order line"]].concat(
			Array.from(
				exchange(shop, [A3, B, C], writes),
				(write) => check(shop, write).lists["cart and order line"],
			),
		);
		expect(shop.assigned).toEqual(writes === "83bdcc56" ? ["A3"] : ["C", "A3"]);
		expect(lines.flat().join(" ")).toMatch(/^(A )+(A3 ?)+$/);

		// Moved to the front and not assigned yet: the variant still holds only the old version.
		const stopped = { ...shopWith(A, B, C), assigned: ["C", "A"] };
		for (const write of exchange(stopped, [A3, B, C], writes)) {
			if (write === "reorder") break;
		}
		expect(stopped.assigned).toEqual(["C", "A"]);
		const moved = check(stopped, "moved, not assigned").lists["cart and order line"];
		expect(moved).toEqual([writes === "83bdcc56" ? "A3" : "A"]);
	});

	it("what the variant holds after every write, and what its line shows", () => {
		const shop = { ...shopWith(A, B, C), assigned: ["C", "A"] };
		const moments = Array.from(exchange(shop, [A3, B, C]), (write) => {
			const line = check(shop, write).lists["cart and order line"];
			return `${write}: ${shop.assigned.join(" ")} | ${line.join()}`;
		});
		expect(moments).toEqual([
			"upload A3: C A | A",
			"describe A3: C A | A",
			"show A3: C A | A",
			"reorder: C A | A3",
			"unassign C: A | A3",
			"assign A3: A A3 | A3",
			"hide A: A A3 | A3",
			"unassign A: A3 | A3",
		]);

		// The variant held only the other photograph: for one write it holds none, and the product's first is shown.
		const other = { ...shopWith(A, B, C), assigned: ["C"] };
		const lines = Array.from(exchange(other, [A3, B, C]), (write) => {
			const line = check(other, write).lists["cart and order line"];
			return `${other.assigned.join(" ")} | ${line.join()}`;
		});
		expect([...new Set(lines)]).toEqual(["C | C", " | A3", "A3 | A3"]);
	});

	it("an upload that held the wrong file and was set aside is never seen, and the photo arrives again", () => {
		const shop = shopWith(A, B, C);
		// CFM frees the key (`cfm:rejected:…`), leaves the row hidden and deletes nothing. Its address is the good one's.
		shop.rows.push({
			id: "wrong",
			reference: "cfm:rejected:CFMP-B12345:A3:134536",
			metadata: { ...publicFacts(A3), cfm_hidden_at: "2027-01-15T09:30:00Z" },
			visible: false,
		});
		expect(galleriesDuring(shop, [A3, B, C])).toEqual(["A B C", "A3 B C"]);
		expect(shop.rows.map(({ id }) => id)).toEqual(["A3", "B", "C", "A", "wrong"]);
		expect(galleriesDuring(shop, [{ ...A, previous: [address("A3")] }, B, C])).toEqual(["A3 B C", "A B C"]);
	});

	it("a square in front becomes the picture of the line, also while the variant holds neither photo", () => {
		const shop = shopWith(MAIN, B);
		const lines = Array.from(
			exchange(shop, [CARD, MAIN, B]),
			(write) => check(shop, write).lists["cart and order line"][0],
		);
		expect([...new Set(lines)]).toEqual(["A", "card"]);
		expect(shop.assigned).toEqual(["card"]);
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
	 * A square has an address of its own. Since 83bdcc56 CFM lists the addresses of the same photograph's other squares
	 * beside it (`sk_catalog/sources.py`, `_with_card`), so a newer one, and the way back, is an exchange like any
	 * other. Without that list nothing says they belong together: both are seen from the moment the new one is
	 * uncovered until the old one is hidden. The wide photograph the square was made from is always one of its own.
	 */
	it("a newer square is the same photo only when CFM says so", () => {
		const newer: Photo = { ...CARD, id: "card2", source: address("card2") };
		const told = { ...newer, previous: [CARD.source] };
		for (const writes of ORDERS) {
			const shop = shopWith(CARD, MAIN);
			expect(galleriesDuring(shop, [told, MAIN], writes)).toEqual(["card A", "card2 A"]);
			const back = { ...CARD, previous: [newer.source] };
			expect(galleriesDuring(shop, [back, MAIN], writes)).toEqual(["card2 A", "card A"]);
		}

		const during = (writes: Order) => {
			const shop = shopWith(CARD, MAIN);
			return new Set(
				Array.from(exchange(shop, [newer, MAIN], writes), (write) =>
					check(shop, write, { twice: true }).lists.gallery.join(" "),
				),
			);
		};
		expect([...during("83bdcc56")]).toEqual(["card A", "card A card2", "card2 A card", "card2 A"]);
		expect([...during("72d22fc7")]).toEqual(["card A", "A card", "card2 A card", "card2 A"]);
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
