import { describe, expect, it } from "vitest";

import { isShownPhoto, linePhoto, productPhotos } from "./product-photos";

const U = (name: string) => `https://carfitmanager.com/media/filer_public/${name}.jpg`;

const row = (id: string, metadata: Record<string, string> = {}, over: Record<string, unknown> = {}) => ({
	id,
	url: `https://cdn.maky.store/products/${id}.jpg`,
	type: "IMAGE",
	externalReference: null as string | null,
	metadata: Object.entries(metadata).map(([key, value]) => ({ key, value })),
	...over,
});
const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
const HIDDEN = { cfm_hidden_at: "2027-01-15T09:30:00Z" };
const UPLOADED = { externalReference: "cfm:media:CFMP-B12345:9f2c" };

describe("whether a photograph may be shown", () => {
	it.each([
		["an old one without any of CFM's keys", row("a"), true],
		["one without metadata or a reference at all", { metadata: null }, true],
		["one that is ready", row("a", { cfm_source_url: U("a") }, UPLOADED), true],
		["one CFM has uncovered", row("a", { cfm_source_url: U("a"), cfm_hidden_at: "" }, UPLOADED), true],
		["one whose hidden key holds only spaces", row("a", { cfm_hidden_at: "  " }), true],
		["a hidden one", row("a", { cfm_source_url: U("a"), ...HIDDEN }), false],
		["a hidden one from before CFM wrote addresses", row("a", HIDDEN), false],
		["an unfinished upload", row("a", {}, UPLOADED), false],
		["an unfinished upload with an empty address", row("a", { cfm_source_url: " " }, UPLOADED), false],
		[
			"one with somebody else's reference and no address",
			row("a", {}, { externalReference: "erp:77" }),
			true,
		],
	])("%s", (_, photo, shown) => {
		expect(isShownPhoto(photo)).toBe(shown);
	});
});

describe("the photographs of a product", () => {
	it("leaves an old gallery as it is, a repeated file of an unmarked photo included", () => {
		expect(ids(productPhotos([row("a"), row("b"), row("c"), row("d")]))).toEqual(["a", "b", "c", "d"]);
		expect(productPhotos(null)).toEqual([]);
	});

	it("leaves out videos and the grey 'no image' file", () => {
		const placeholder = "https://cdn.maky.store/products/c32bc543a46f5bf4_1.gif";
		const media = [row("v", {}, { type: "VIDEO" }), row("p", {}, { url: placeholder }), row("a")];
		expect(ids(productPhotos(media))).toEqual(["a"]);
	});

	it("shows one photograph once while both of its versions are visible, whichever way they name each other", () => {
		const old = row("old", { cfm_source_url: U("a") });
		const sameAddress = row("new", { cfm_source_url: U("a") });
		const otherFile = row("new", {
			cfm_source_url: U("a2"),
			cfm_previous_source_urls: JSON.stringify([U("a")]),
		});
		expect(ids(productPhotos([sameAddress, row("b"), old]))).toEqual(["new", "b"]);
		expect(ids(productPhotos([otherFile, row("b"), old]))).toEqual(["new", "b"]);
		expect(ids(productPhotos([old, row("b"), otherFile]))).toEqual(["old", "b"]);
	});

	it("the old version keeps the place of the new one that waits hidden at the front", () => {
		const waiting = row("new", { cfm_source_url: U("a"), ...HIDDEN }, UPLOADED);
		const old = row("old", { cfm_source_url: U("a") });
		expect(ids(productPhotos([waiting, row("b"), row("c"), old]))).toEqual(["old", "b", "c"]);
	});

	it("does not join different photographs over an address list that cannot be read", () => {
		const media = ["[", "{}", "[1,null]", "[]", ""].map((list, index) =>
			row(`p${index}`, { cfm_source_url: U(`p${index}`), cfm_previous_source_urls: list }),
		);
		expect(productPhotos(media)).toHaveLength(5);
	});

	it("is empty when everything is hidden or unfinished", () => {
		expect(productPhotos([row("a", HIDDEN), row("b", {}, UPLOADED)])).toEqual([]);
	});
});

describe("the picture of a cart or an order line", () => {
	const product = { media: [row("product")] };
	it("is the variant's own, else the product's first, else none", () => {
		expect(linePhoto({ media: [row("variant")], product })?.id).toBe("variant");
		expect(linePhoto({ media: [row("variant", HIDDEN)], product })?.id).toBe("product");
		expect(linePhoto({ media: [], product })?.id).toBe("product");
		expect(linePhoto({ media: [row("variant", HIDDEN)], product: { media: [row("product", HIDDEN)] } })).toBe(
			null,
		);
		expect(linePhoto(null)).toBe(null);
	});
});
