import { beforeEach, describe, expect, it, vi } from "vitest";

const { executeAuthenticatedGraphQL } = vi.hoisted(() => ({ executeAuthenticatedGraphQL: vi.fn() }));
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL }));
vi.mock("@/lib/fitment/saleor-instance", () => ({ expectedSaleorInstance: () => "shop.test" }));
const { isOrderNumber, orderFactsOf, readAccountOrders } = await import("./orders");

const market = { slug: "sk" } as Parameters<typeof readAccountOrders>[0];
const order = (over: object = {}) => ({
	id: "T3JkZXI6MQ==",
	number: "7201",
	created: "2026-11-25T10:00:00Z",
	status: "FULFILLED",
	origin: "CHECKOUT",
	original: null,
	userEmail: " Peter@Example.test ",
	invitation: null,
	channel: { slug: "sk-eur" },
	fulfillments: [{ status: "FULFILLED", lines: [{ quantity: 1, orderLine: { id: "TDE=" } }] }],
	lines: [
		{
			id: "TDE=",
			productName: "Nosič",
			translatedProductName: "",
			variantName: "",
			translatedVariantName: "",
			quantity: 2,
			vehicle: " Škoda Octavia ",
			thumbnail: null,
			variant: null,
		},
	],
	...over,
});
const answer = (nodes: object[], over: object = {}) => ({
	ok: true,
	data: {
		me: {
			id: "VXNlcjox",
			email: "Peter@example.test",
			orders: { edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: true, endCursor: "next" } },
			...over,
		},
	},
});

describe("purchases of a signed-in customer", () => {
	beforeEach(() => vi.clearAllMocks());

	it("keeps the internal code of an unnamed set out of what the CMS stores and mails", () => {
		const named = (variantName: string) =>
			orderFactsOf(order({ lines: [{ ...order().lines[0]!, variantName }] }) as never, "VTox", "shop")
				?.lines[0]?.variantName;
		expect(named("N21048|CFMP-B-NOR-57acce2f8ef56b-000000")).toBeNull();
		expect(named("120 cm")).toBe("120 cm");
	});

	it("are read with their own token, for one market, and keep a line whose variant is gone", async () => {
		executeAuthenticatedGraphQL.mockResolvedValue(
			answer([order(), order({ id: "x", number: "7202", channel: { slug: "cz-czk" } })]),
		);
		const read = await readAccountOrders(market);
		expect(read).toMatchObject({
			status: "ok",
			next: "next",
			actor: { type: "account", customerId: "VXNlcjox", email: "peter@example.test", instance: "shop.test" },
		});
		const orders = read.status === "ok" ? read.actor.orders : [];
		expect(orders).toHaveLength(1);
		expect(orders[0]).toMatchObject({
			number: "7201",
			email: "peter@example.test",
			deliveries: [],
			invitation: null,
			lines: [{ name: "Nosič", variantId: null, quantity: 2, vehicle: "Škoda Octavia" }],
		});
	});

	it("reads the ticked box of the checkout and nothing that only looks like it", async () => {
		const invitationOf = async (invitation: string | null) => {
			executeAuthenticatedGraphQL.mockResolvedValueOnce(answer([order({ invitation })]));
			const read = await readAccountOrders(market, { number: "7201" });
			return read.status === "ok" ? read.actor.orders[0]!.invitation : "?";
		};
		const at = "2026-11-25T10:00:00Z";
		expect(await invitationOf(JSON.stringify({ version: 1, at, notice: "sk-2026-12" }))).toEqual({
			at,
			notice: "sk-2026-12",
		});
		for (const other of ["true", "{", "{}", JSON.stringify({ version: 1, at: "včera", notice: "x" })])
			expect(await invitationOf(other)).toBeNull();
	});

	it("tells a signed-out customer from a shop that does not answer", async () => {
		executeAuthenticatedGraphQL.mockResolvedValueOnce({ ok: true, data: { me: null } });
		expect(await readAccountOrders(market)).toEqual({ status: "signed-out" });
		executeAuthenticatedGraphQL.mockResolvedValueOnce({ ok: false });
		expect(await readAccountOrders(market)).toEqual({ status: "unavailable" });
		expect(isOrderNumber("7201")).toBe(true);
		expect(isOrderNumber("7201 or 1")).toBe(false);
	});
});
