import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatOrderNumber } from "@/lib/order-number";

const executeAuthenticatedGraphQL = vi.hoisted(() => vi.fn());
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL }));
vi.mock("@/gql/graphql", () => ({
	WithdrawalOrderDocument: "order",
	WithdrawalOrderChoicesDocument: "choices",
}));

const { loadOwnedOrder, loadOwnedOrderChoices, verifyOrderSelection } = await import("./account-orders");

const CHANNEL = "sk-eur";

interface TestPhoto {
	id: string;
	url: string;
	alt: string;
	type: string;
	metadata: { key: string; value: string }[];
}

interface TestLine {
	id: string;
	quantity: number;
	productName: string;
	variantName: string;
	productSku: string | null;
	productVariantId: string | null;
	translatedProductName: string;
	translatedVariantName: string;
	variant: { id: string; media: { id: string }[]; product: { id: string; media: TestPhoto[] } } | null;
	metadata: { key: string; value: string }[];
}

function line(id: string, overrides: Partial<TestLine> = {}): TestLine {
	return {
		id,
		quantity: 1,
		productName: "Snehové reťaze",
		variantName: "súprava",
		productSku: "TEST-CHAIN",
		productVariantId: "variant-1",
		translatedProductName: "",
		translatedVariantName: "",
		variant: { id: "variant-1", media: [], product: { id: "product-1", media: [] } },
		metadata: [],
		...overrides,
	};
}

const tyre = (size: string) => [
	{ key: "maky_tyre_mode", value: "size" },
	{ key: "maky_tyre_size", value: size },
];

/** Two lines of ONE product with one SKU, told apart by the tyre size alone. */
const LINES = [
	line("line-205", { quantity: 2, metadata: tyre("205/55 R16") }),
	line("line-225", { quantity: 1, metadata: tyre("225/45 R17") }),
];

let lines: TestLine[];
let channel: string;

/** Answers like Saleor's `me.orders(where: { ids })` for a session that owns `order-4821` only. */
function answerOwnOrder(_document: string, options: { variables: { id: string } }) {
	const edges =
		options.variables.id === "order-4821"
			? [
					{
						node: {
							id: "order-4821",
							number: "4821",
							created: "2026-12-05T10:00:00.000Z",
							channel: { slug: channel },
							lines,
						},
					},
				]
			: [];
	return Promise.resolve({ ok: true, data: { me: { id: "user-jana", orders: { edges } } } });
}

const verify = (
	claimedLines: { orderLineId: string | null; quantity: unknown }[],
	claimedOrderId = "order-4821",
) => verifyOrderSelection({ channel: CHANNEL, claimedOrderId, claimedLines });

beforeEach(() => {
	lines = LINES;
	channel = CHANNEL;
	executeAuthenticatedGraphQL.mockReset();
	executeAuthenticatedGraphQL.mockImplementation(answerOwnOrder);
});

describe("loadOwnedOrder", () => {
	it("asks Saleor for that one order, not for a page to search", async () => {
		await loadOwnedOrder(CHANNEL, "order-4821");
		expect(executeAuthenticatedGraphQL).toHaveBeenCalledTimes(1);
		expect(executeAuthenticatedGraphQL.mock.calls[0]?.[1]).toMatchObject({
			variables: { id: "order-4821" },
			cache: "no-cache",
		});
	});

	it("names every line from the purchase, with the size that tells it apart", async () => {
		const result = await loadOwnedOrder(CHANNEL, "order-4821");
		expect(result.status === "ok" && result.order.lines.map((item) => item.productName)).toEqual([
			"Snehové reťaze · 205/55 R16 · súprava",
			"Snehové reťaze · 225/45 R17 · súprava",
		]);
	});

	it("keeps a line whose variant was deleted and whose photo is gone", async () => {
		// The customer may well be withdrawing from exactly that line.
		lines = [line("line-gone", { productVariantId: null, variant: null, metadata: tyre("205/55 R16") })];
		const result = await loadOwnedOrder(CHANNEL, "order-4821");
		expect(result.status === "ok" && result.order.lines).toEqual([
			{
				id: "line-gone",
				productName: "Snehové reťaze · 205/55 R16 · súprava",
				name: "Snehové reťaze",
				detail: "205/55 R16 · súprava",
				sku: "TEST-CHAIN",
				quantity: 1,
				image: null,
			},
		]);
	});

	it("shows the variant's photo, else the product's, and never one CFM has hidden", async () => {
		const photo = (id: string, hidden = ""): TestPhoto => ({
			id,
			url: `https://cdn.maky.store/thumbnails/products/${id}_128.webp`,
			alt: id,
			type: "IMAGE",
			metadata: [{ key: "cfm_hidden_at", value: hidden }],
		});
		const hiddenPhoto = photo("new", "2027-01-15T09:30:00Z");
		// The variant only names its photographs; the files are read from the product's gallery.
		const withPhotos = (id: string, variant: TestPhoto[], product: TestPhoto[]) =>
			line(id, {
				variant: {
					id,
					media: variant.map((own) => ({ id: own.id })),
					product: { id: "product-1", media: product },
				},
			});
		lines = [
			withPhotos("own", [photo("variant")], [photo("product"), photo("variant")]),
			withPhotos("fallback", [hiddenPhoto], [hiddenPhoto, photo("product")]),
			withPhotos("none", [hiddenPhoto], [hiddenPhoto]),
		];
		const result = await loadOwnedOrder(CHANNEL, "order-4821");
		expect(result.status === "ok" && result.order.lines.map((item) => item.image)).toEqual([
			{ url: "https://cdn.maky.store/thumbnails/products/variant_128.webp", alt: "variant" },
			{ url: "https://cdn.maky.store/thumbnails/products/product_128.webp", alt: "product" },
			null,
		]);
	});

	it("gives another customer's order and an id that exists nowhere the same answer", async () => {
		expect(await loadOwnedOrder(CHANNEL, "order-of-somebody-else")).toEqual({ status: "notFound" });
	});

	it("does not open an own order of another market", async () => {
		channel = "cz-czk";
		expect(await loadOwnedOrder(CHANNEL, "order-4821")).toEqual({ status: "notFound" });
	});

	it("reports a missing session or a Saleor error as unavailable, never as an empty order", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { me: null } });
		expect(await loadOwnedOrder(CHANNEL, "order-4821")).toEqual({ status: "unavailable" });
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: false, error: { type: "network" } });
		expect(await loadOwnedOrder(CHANNEL, "order-4821")).toEqual({ status: "unavailable" });
	});
});

describe("loadOwnedOrderChoices", () => {
	/** 101 orders in this market behind a cursor that is simply the index. */
	function answerPages(_document: string, options: { variables: { first: number; after: string | null } }) {
		const start = options.variables.after === null ? 0 : Number(options.variables.after);
		const end = Math.min(start + options.variables.first, 101);
		const edges = Array.from({ length: end - start }, (_, index) => ({
			node: {
				id: `order-${start + index + 1}`,
				number: String(5000 - start - index),
				created: "2026-12-01T10:00:00.000Z",
				channel: { slug: CHANNEL },
			},
		}));
		return Promise.resolve({
			ok: true,
			data: {
				me: { id: "u", orders: { edges, pageInfo: { hasNextPage: end < 101, endCursor: String(end) } } },
			},
		});
	}

	it("reaches the 101st order by paging", async () => {
		executeAuthenticatedGraphQL.mockImplementation(answerPages);
		const seen: string[] = [];
		let next: string | null = null;
		do {
			const page = await loadOwnedOrderChoices(CHANNEL, next);
			seen.push(...page.orders.map((order) => order.id));
			next = page.next;
		} while (next !== null);
		expect(seen).toHaveLength(101);
		expect(new Set(seen).size).toBe(101);
		expect(seen.at(-1)).toBe("order-101");
	});

	it("hands the browser a number and a date, and nothing about the goods or addresses", async () => {
		executeAuthenticatedGraphQL.mockImplementation(answerPages);
		const { orders } = await loadOwnedOrderChoices(CHANNEL);
		expect(Object.keys(orders[0] ?? {}).sort()).toEqual(["createdAt", "id", "number"]);
	});

	it("leaves out orders of other markets and is empty for a guest", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue({
			ok: true,
			data: {
				me: {
					id: "u",
					orders: {
						edges: [{ node: { id: "cz", number: "9", created: "x", channel: { slug: "cz-czk" } } }],
						pageInfo: { hasNextPage: false, endCursor: null },
					},
				},
			},
		});
		expect(await loadOwnedOrderChoices(CHANNEL)).toEqual({ orders: [], next: null });
		executeAuthenticatedGraphQL.mockResolvedValue({ ok: true, data: { me: null } });
		expect(await loadOwnedOrderChoices(CHANNEL)).toEqual({ orders: [], next: null });
	});
});

describe("verifyOrderSelection: exactly the confirmed scope, or nothing", () => {
	it("accepts one of two sets and does not touch the other size", async () => {
		expect(await verify([{ orderLineId: "line-205", quantity: "1" }])).toEqual({
			ok: true,
			value: {
				userId: "user-jana",
				saleorOrderId: "order-4821",
				orderNumber: "ORD-4821",
				lines: [
					{
						id: "line-205",
						productName: "Snehové reťaze · 205/55 R16 · súprava",
						sku: "TEST-CHAIN",
						quantity: 1,
					},
				],
				customerOrderItems: [
					{ name: "Snehové reťaze · 205/55 R16 · súprava", quantity: 2 },
					{ name: "Snehové reťaze · 225/45 R17 · súprava", quantity: 1 },
				],
			},
		});
	});

	it("identifies a line by its id, so a changed order of lines with one SKU changes nothing", async () => {
		lines = [...LINES].reverse();
		const result = await verify([{ orderLineId: "line-205", quantity: 1 }]);
		expect(result.ok && result.value.lines.map((item) => item.productName)).toEqual([
			"Snehové reťaze · 205/55 R16 · súprava",
		]);
	});

	it.each([
		["a line of another order", "line-box"],
		["a line that exists nowhere", "line-does-not-exist"],
		["a line without an id", null],
	])("refuses the whole selection over %s, instead of dropping it", async (_label, orderLineId) => {
		expect(
			await verify([
				{ orderLineId: "line-205", quantity: 1 },
				{ orderLineId, quantity: 1 },
			]),
		).toEqual({ ok: false, problem: "lineNotVerified" });
	});

	it("refuses the same line twice, instead of adding or picking one", async () => {
		expect(
			await verify([
				{ orderLineId: "line-205", quantity: 1 },
				{ orderLineId: "line-205", quantity: 1 },
			]),
		).toEqual({ ok: false, problem: "lineNotVerified" });
	});

	it.each([
		[3, "tooMany"],
		[9_999, "tooMany"],
		[0, "notWhole"],
		[-5, "notWhole"],
		[0.4, "notWhole"],
		["1,5", "notWhole"],
		["dva", "notWhole"],
		["", "required"],
		[null, "required"],
	])("refuses the quantity %s, instead of moving it into range", async (quantity, quantityProblem) => {
		expect(await verify([{ orderLineId: "line-205", quantity }])).toEqual({
			ok: false,
			problem: "quantity",
			orderLineId: "line-205",
			quantityProblem,
		});
	});

	it("refuses another customer's order without saying whether it exists", async () => {
		expect(await verify([{ orderLineId: "line-205", quantity: 1 }], "order-of-somebody-else")).toEqual({
			ok: false,
			problem: "orderNotVerified",
		});
	});

	it("notices that the order changed between the review and the sending", async () => {
		expect((await verify([{ orderLineId: "line-205", quantity: 2 }])).ok).toBe(true);
		lines = [line("line-205", { quantity: 1, metadata: tyre("205/55 R16") })];
		expect(await verify([{ orderLineId: "line-205", quantity: 2 }])).toMatchObject({
			ok: false,
			problem: "quantity",
		});
	});

	it("refuses a line whose name does not fit the contract, instead of shortening it", async () => {
		lines = [line("line-long", { productName: "x".repeat(301), variantName: "" })];
		expect(await verify([{ orderLineId: "line-long", quantity: 1 }])).toEqual({
			ok: false,
			problem: "nameTooLong",
			orderLineId: "line-long",
		});
	});

	it("gives no overview rather than a part of it when the order is over the limit", async () => {
		lines = Array.from({ length: 101 }, (_, index) => line(`line-${index}`));
		const over = await verify([]);
		expect(over.ok && over.value.customerOrderItems).toBeNull();
		lines = lines.slice(0, 100);
		const at = await verify([]);
		expect(at.ok && at.value.customerOrderItems).toHaveLength(100);
	});

	it("returns the number in the form the customer was shown, not Saleor's bare integer", async () => {
		// This value becomes `contract.orderNumber` in the stored notice and is printed on
		// the receipt and in both e-mails. It used to be "1099" — an identifier the
		// customer had never seen, on the document the feature exists to produce. The
		// machine handle travels separately as `saleorOrderId`.
		const result = await verify([]);
		expect(result.ok && result.value.orderNumber).toBe(formatOrderNumber("4821"));
		expect(result.ok && result.value.saleorOrderId).toBe("order-4821");
	});
});
