import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleShelf } from "./__fixtures__/shelf-sample";
import { buildShelfIndex, type ShelfIndex } from "./shelf-index";
import type { SearchResult } from "./types";
import type { VehicleNames } from "./vehicle-intent";

const mocks = vi.hoisted(() => ({
	readShelfIndex: vi.fn(),
	readVehicleCatalog: vi.fn(),
	vehicleShortcuts: vi.fn(),
	searchProducts: vi.fn(),
	executePublicGraphQL: vi.fn(),
	resolveTyreText: vi.fn(),
	resolveTyreInput: vi.fn(),
	tyreSizePagePath: vi.fn(),
	tyreShelfPath: vi.fn(),
	readTyreShelfOffer: vi.fn(),
	tyreSizeProductIds: vi.fn(),
}));

vi.mock("./shelf-source", () => ({ readShelfIndex: mocks.readShelfIndex }));
vi.mock("./vehicle-names", () => ({
	readVehicleCatalog: mocks.readVehicleCatalog,
	vehicleShortcuts: mocks.vehicleShortcuts,
}));
vi.mock("./saleor-provider", () => ({
	searchProducts: mocks.searchProducts,
	// The cards of a page, reduced to what these tests look at.
	toSearchProducts: (nodes: readonly { id: string; name: string; price?: number; code?: string }[]) => ({
		products: nodes.map((node) => ({
			id: node.id,
			name: node.name,
			price: node.price ?? 0,
			...(node.code ? { card: { productCode: node.code } } : {}),
		})),
		dropped: 0,
	}),
}));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: mocks.executePublicGraphQL }));
vi.mock("@/lib/tyre-size/size-lookup", () => ({
	resolveTyreText: mocks.resolveTyreText,
	resolveTyreInput: mocks.resolveTyreInput,
}));
vi.mock("@/lib/tyre-size/size-page-route", () => ({
	tyreSizePagePath: mocks.tyreSizePagePath,
	tyreShelfPath: mocks.tyreShelfPath,
	readTyreShelfOffer: mocks.readTyreShelfOffer,
	tyreSizeProductIds: mocks.tyreSizeProductIds,
}));
// The verdict itself is `choice.ts`'s and tested there; here, that every card is asked for the size.
vi.mock("@/lib/tyre-size/card-fit", () => ({
	attachTyreFit: (cards: readonly object[], size: string) =>
		cards.map((card) => ({ ...card, tyreFit: { size, kind: "fits" } })),
}));

import { answerSearch } from "./search-answer";

const names: VehicleNames = {
	makes: [
		{ id: "mk:skoda", name: "Škoda" },
		{ id: "mk:ford", name: "Ford" },
		{ id: "mk:vw", name: "Volkswagen" },
	],
	models: [
		{ id: "md:octavia", makeId: "mk:skoda", name: "Octavia" },
		{ id: "md:kuga", makeId: "mk:ford", name: "Kuga" },
		{ id: "md:golf", makeId: "mk:vw", name: "Golf" },
	],
	generations: [],
};

const NOTHING: SearchResult = { products: [], pagination: { totalCount: 0 } };
const saleorFinds = (count: number, cursors: { next?: string } = {}): SearchResult => ({
	products: Array.from({ length: Math.min(count, 20) }, (_, i) => ({
		id: `set-${i}`,
		name: `Zostava ${i}`,
		slug: `zostava-${i}`,
		price: 100,
		currency: "EUR",
		isPurchasable: true,
	})),
	pagination: { totalCount: count, hasNextPage: Boolean(cursors.next), nextCursor: cursors.next },
});

let index: ShelfIndex;

beforeEach(() => {
	for (const mock of Object.values(mocks)) mock.mockReset();
	index = buildShelfIndex(sampleShelf("sk"), "sk");
	mocks.readShelfIndex.mockResolvedValue(index);
	mocks.readVehicleCatalog.mockResolvedValue({ names, tree: {} });
	mocks.vehicleShortcuts.mockImplementation(async (_channel, intent) =>
		[...intent.models.map((m: { modelId: string }) => m.modelId), ...intent.makeIds].map((id: string) => ({
			id,
			kind: "model",
			title: id,
			href: `/sk/stresne-nosice/${id}`,
			generations: [],
			related: [],
		})),
	);
	mocks.searchProducts.mockResolvedValue(NOTHING);
	mocks.resolveTyreText.mockReturnValue(null);
	mocks.resolveTyreInput.mockReturnValue(null);
	mocks.tyreSizePagePath.mockReturnValue(null);
	mocks.tyreShelfPath.mockReturnValue(null);
	// A shelf that cannot be read whole: nothing is claimed about a size, the words are searched.
	mocks.readTyreShelfOffer.mockResolvedValue(null);
	mocks.tyreSizeProductIds.mockReturnValue([]);
	// The cards of a page: whatever ids were asked for, in REVERSE, as Saleor answers in its own order.
	mocks.executePublicGraphQL.mockImplementation(
		async (_document, options: { variables: { ids: string[] } }) => ({
			ok: true,
			data: {
				products: {
					edges: [...options.variables.ids].reverse().map((id) => {
						const doc = index.docs.find((candidate) => candidate.id === id);
						return { node: { id, name: doc?.name ?? id, price: doc?.price ?? 0, code: doc?.codes?.[0] } };
					}),
				},
			},
		}),
	);
});

const saleorQueries = () => mocks.searchProducts.mock.calls.map(([options]) => options.query);

describe("a search answered from the shop's own index", () => {
	it("lists the shelf's products in the index's order and does not ask Saleor's search", async () => {
		const answer = await answerSearch({
			query: "strešný box",
			channel: "sk-eur",
			namedShelves: ["stresne-boxy"],
		});

		expect(mocks.searchProducts).not.toHaveBeenCalled();
		expect(answer.note).toBeNull();
		expect(answer.result.pagination.totalCount).toBe(9);
		// Put back in the index's order, whatever order Saleor returned the cards in.
		expect(
			answer.result.products.slice(0, 6).every((product) => product.name.startsWith("Strešný box")),
		).toBe(true);
		expect(answer.result.products[8]!.name).not.toMatch(/^Strešný box/);
	});

	it("pages by position, and a later page continues the same answer", async () => {
		const first = await answerSearch({ query: "nosič", channel: "sk-eur" });
		expect(first.result.products).toHaveLength(20);
		expect(first.result.pagination).toMatchObject({
			totalCount: 27,
			hasNextPage: true,
			hasPreviousPage: false,
			nextCursor: "shelf.20",
		});

		const second = await answerSearch({ query: "nosič", channel: "sk-eur", cursor: "shelf.20" });
		expect(second.result.products).toHaveLength(7);
		expect(second.result.pagination).toMatchObject({
			hasNextPage: false,
			hasPreviousPage: true,
			prevCursor: "shelf.0",
		});
		const seen = new Set([...first.result.products, ...second.result.products].map((product) => product.id));
		expect(seen.size).toBe(27);

		// Past the end is the last page there is, never an empty one.
		const beyond = await answerSearch({ query: "nosič", channel: "sk-eur", cursor: "shelf.4000" });
		expect(beyond.result.products.map((product) => product.id)).toEqual(
			second.result.products.map((product) => product.id),
		);
		expect(mocks.searchProducts).not.toHaveBeenCalled();
	});

	it("reports a failed read of the cards as unavailable, not as nothing found", async () => {
		mocks.executePublicGraphQL.mockResolvedValue({ ok: false, error: { type: "network", message: "down" } });
		const answer = await answerSearch({ query: "strešný box", channel: "sk-eur" });
		expect(answer.result.unavailable).toBe(true);
	});
});

describe("a search the index does not hold", () => {
	it("asks Saleor with the words as typed before it guesses", async () => {
		// Thule's bars exist only inside the sets, which the index leaves to Saleor.
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(6601, { next: "WyJhIl0=" }));
		const answer = await answerSearch({ query: "thule wingbar", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["thule wingbar"]);
		expect(answer.note).toBeNull();
		expect(answer.result.pagination.totalCount).toBe(6601);
		// The next page continues THIS search.
		expect(answer.result.pagination.nextCursor).toBe("f.WyJhIl0=");
	});

	it("corrects a misspelt maker and answers as for the maker spelt right, and says so", async () => {
		const spelt = await answerSearch({ query: "thule", channel: "sk-eur" });
		mocks.searchProducts.mockClear();
		const answer = await answerSearch({ query: "tule", channel: "sk-eur" });

		// Saleor is asked for the words as typed first; the maker's own products are on the shelf.
		expect(saleorQueries()).toEqual(["tule"]);
		expect(answer.note).toBe("brand");
		expect(answer.shownQuery).toBe("thule");
		expect(answer.result.products.length).toBeGreaterThan(0);
		expect(answer.result.products.map((product) => product.id)).toEqual(
			spelt.result.products.map((product) => product.id),
		);
	});

	it("corrects a misspelt maker through Saleor when the shelf has nothing of it", async () => {
		mocks.searchProducts.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce(saleorFinds(6601));
		const answer = await answerSearch({ query: "tule wingbar", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["tule wingbar", "thule wingbar"]);
		expect(answer.note).toBe("brand");
		expect(answer.shownQuery).toBe("thule wingbar");
	});

	it("offers nothing from another shelf when the shelf the words name is empty in the market", async () => {
		// The German shelf of the sample holds no roof box.
		mocks.readShelfIndex.mockResolvedValue(buildShelfIndex(sampleShelf("de"), "de"));
		const answer = await answerSearch({
			query: "Dachbox Nordrive",
			channel: "de-eur",
			namedShelves: ["stresne-boxy"],
		});

		expect(answer.result.products).toEqual([]);
		expect(answer.note).toBeNull();
	});

	it("offers the closest products of the shelf only when nothing else answered", async () => {
		const answer = await answerSearch({ query: "autochladnicka 30l", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["autochladnicka 30l"]);
		expect(answer.note).toBe("closest");
		expect(answer.result.products[0]!.name).toMatch(/autochladnička/);
	});

	it("says a Saleor outage is an outage", async () => {
		mocks.searchProducts.mockResolvedValueOnce({ ...NOTHING, unavailable: true });
		const answer = await answerSearch({ query: "thule wingbar", channel: "sk-eur" });
		expect(answer.result.unavailable).toBe(true);
	});

	it("is answered by Saleor alone while the index is not built yet", async () => {
		mocks.readShelfIndex.mockResolvedValue(null);
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(22642));
		const answer = await answerSearch({ query: "strešný box", channel: "sk-eur", cursor: "shelf.20" });

		// The position belonged to an index this process no longer has: the search starts again.
		expect(mocks.searchProducts.mock.calls[0]![0]).toMatchObject({ query: "strešný box", cursor: undefined });
		expect(answer.result.pagination.totalCount).toBe(22642);
	});
});

describe("a search that names a car", () => {
	it("is answered with the car's page, and Saleor's sets for the same words below it", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(126));
		const answer = await answerSearch({ query: "nosič Kuga", channel: "sk-eur" });

		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:kuga"]);
		expect(saleorQueries()).toEqual(["nosič Kuga"]);
		expect(answer.note).toBeNull();
	});

	it("lists the kits of the shelf that name the car", async () => {
		const answer = await answerSearch({ query: "kit octavia", channel: "sk-eur" });

		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:octavia"]);
		expect(answer.result.products.map((product) => product.name)).toEqual([
			"Montážny kit Nordrive C041 pre Škoda Octavia 1Z - (N21041)",
			"Montážny kit Nordrive C238 pre Škoda Octavia NX - (N21238)",
		]);
		expect(mocks.searchProducts).not.toHaveBeenCalled();
	});

	it("asks Saleor for the car alone when the other words are in a language it cannot read", async () => {
		mocks.readShelfIndex.mockResolvedValue(buildShelfIndex(sampleShelf("de"), "de"));
		mocks.searchProducts
			.mockResolvedValueOnce(NOTHING)
			.mockResolvedValueOnce(saleorFinds(260, { next: "abc" }));
		const answer = await answerSearch({ query: "Montagekit Golf", channel: "de-eur" });

		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:golf"]);
		expect(saleorQueries()).toEqual(["Montagekit Golf", "Golf"]);
		expect(answer.shownQuery).toBe("Golf");
		expect(answer.note).toBe("closest");
		expect(answer.result.pagination.nextCursor).toBe("v.abc");

		// And its second page asks for the car alone again, with Saleor's own cursor.
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(260));
		await answerSearch({
			query: "Montagekit Golf",
			channel: "de-eur",
			cursor: "v.abc",
			direction: "forward",
		});
		expect(mocks.searchProducts.mock.calls.at(-1)![0]).toMatchObject({ query: "Golf", cursor: "abc" });
	});

	// Live on 2026-11-27: "Dachträger Golf" listed the Golf's 260 sets under "Ergebnisse für „Golf“"
	// and the sentence that nothing matched exactly, although the sets are what was asked for.
	it("asks Saleor for the sets without the roof racks' name in the market's language", async () => {
		mocks.readShelfIndex.mockResolvedValue(buildShelfIndex(sampleShelf("de"), "de"));
		mocks.searchProducts
			.mockResolvedValueOnce(NOTHING)
			.mockResolvedValueOnce(saleorFinds(167, { next: "abc" }));
		const request = {
			query: "Dachträger Thule Golf",
			channel: "de-eur",
			namedShelves: ["stresne-nosice"],
			roofRackWords: ["dachtrager"],
		};
		const answer = await answerSearch(request);

		expect(saleorQueries()).toEqual(["Dachträger Thule Golf", "Thule Golf"]);
		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:golf"]);
		// Thule roof racks for a Golf are what was asked for: no note, and the words as typed.
		expect(answer.note).toBeNull();
		expect(answer.shownQuery).toBe("Dachträger Thule Golf");
		expect(answer.result.pagination.nextCursor).toBe("r.abc");

		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(167));
		await answerSearch({ ...request, cursor: "r.abc", direction: "forward" });
		expect(mocks.searchProducts.mock.calls.at(-1)![0]).toMatchObject({ query: "Thule Golf", cursor: "abc" });
	});

	it("answers the roof racks of a maker with Saleor's sets, with no car named", async () => {
		mocks.readShelfIndex.mockResolvedValue(buildShelfIndex(sampleShelf("de"), "de"));
		mocks.searchProducts.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce(saleorFinds(11968));
		const answer = await answerSearch({
			query: "Dachträger Thule",
			channel: "de-eur",
			namedShelves: ["stresne-nosice"],
			roofRackWords: ["dachtrager"],
		});

		expect(saleorQueries()).toEqual(["Dachträger Thule", "Thule"]);
		expect(answer.note).toBeNull();
		expect(answer.result.pagination.totalCount).toBe(11968);
		// The sets are still chosen by car.
		expect(answer.askForVehicle).toBe(true);
	});

	// Live on 2026-11-27: "strešný nosič thule" listed three bike carriers "na strešný nosič Thule"
	// and none of the maker's twelve thousand sets.
	it("does not answer the roof racks of a maker with another shelf's products", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(431));
		const answer = await answerSearch({
			query: "strešný nosič peruzzo",
			channel: "sk-eur",
			namedShelves: ["stresne-nosice"],
			roofRackWords: ["stresny", "nosic"],
		});

		// The shelf holds "Nosič bicykla na strešný nosič Peruzzo…", every word of it; it is not a roof rack.
		expect(saleorQueries()).toEqual(["strešný nosič peruzzo"]);
		expect(answer.result.pagination.totalCount).toBe(431);
	});

	it("reads a maker beside a car as whose sets, and a part's name as the part", async () => {
		// The kits carry "Nordrive" in their name: that says whose roof rack, not that a kit is wanted.
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(31));
		const sets = await answerSearch({ query: "nordrive octavia", channel: "sk-eur" });
		expect(saleorQueries()).toEqual(["nordrive octavia"]);
		expect(sets.result.pagination.totalCount).toBe(31);

		mocks.searchProducts.mockClear();
		const kits = await answerSearch({ query: "kit nordrive octavia", channel: "sk-eur" });
		expect(mocks.searchProducts).not.toHaveBeenCalled();
		expect(kits.result.products.map((product) => product.name)).toEqual([
			"Montážny kit Nordrive C041 pre Škoda Octavia 1Z - (N21041)",
			"Montážny kit Nordrive C238 pre Škoda Octavia NX - (N21238)",
		]);
	});

	it("leaves the car out when the words name another shelf", async () => {
		const answer = await answerSearch({
			query: "nosič bicyklov octavia",
			channel: "sk-eur",
			namedShelves: ["nosice-bicyklov"],
		});

		// A bike carrier for an Octavia is a bike carrier: no roof-rack page, and the carriers listed.
		expect(answer.vehicles).toEqual([]);
		expect(answer.result.products[0]!.name).toMatch(/^Nosič (?:\d+ )?bicyk/);
		expect(mocks.searchProducts).not.toHaveBeenCalled();
	});

	it("offers to choose a car when the roof racks are named without one", async () => {
		const answer = await answerSearch({
			query: "strešný nosič",
			channel: "sk-eur",
			namedShelves: ["stresne-nosice"],
		});
		expect(answer.askForVehicle).toBe(true);
		expect(answer.vehicles).toEqual([]);
	});

	it("does not offer to choose a car when another shelf is named beside the roof racks", async () => {
		const answer = await answerSearch({
			query: "nosič bicyklov na strešný nosič",
			channel: "sk-eur",
			namedShelves: ["nosice-bicyklov", "stresne-nosice"],
		});
		expect(answer.askForVehicle).toBe(false);
	});

	it("reads the roof racks named beside another shelf as what the other thing is carried on", async () => {
		const answer = await answerSearch({
			query: "nosič bicykla na strešný nosič octavia",
			channel: "sk-eur",
			namedShelves: ["stresne-nosice", "nosice-bicyklov"],
			roofRackWords: ["stresny", "nosic"],
		});

		// A bike carrier that goes on a roof rack: not the Octavia's roof racks, and no page of theirs.
		expect(answer.vehicles).toEqual([]);
		expect(answer.askForVehicle).toBe(false);
		expect(mocks.searchProducts).not.toHaveBeenCalled();
		expect(answer.result.products[0]!.name).toBe("Nosič bicykla na strešný nosič Peruzzo PureInstinct 710");
	});

	// Live on 2026-11-27: "octavia" listed the two fitting kits the shelf holds for it, found by
	// their category, where Saleor has the car's sets.
	it("answers a car alone with Saleor's sets, not with the kits the shelf holds for it", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(412, { next: "abc" }));
		const answer = await answerSearch({ query: "octavia", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["octavia"]);
		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:octavia"]);
		expect(answer.result.pagination.totalCount).toBe(412);
		expect(answer.result.pagination.nextCursor).toBe("f.abc");
		expect(answer.note).toBeNull();
	});

	it("answers the roof racks for a car with Saleor's sets too", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(412));
		const answer = await answerSearch({
			query: "strešný nosič octavia",
			channel: "sk-eur",
			namedShelves: ["stresne-nosice"],
		});

		// The kits are "parts of roof racks" by category; their names do not say "strešný nosič".
		expect(saleorQueries()).toEqual(["strešný nosič octavia"]);
		expect(answer.result.pagination.totalCount).toBe(412);
	});

	it("lists what the shelf holds for the car when Saleor has no set for it, on every page", async () => {
		const answer = await answerSearch({ query: "octavia", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["octavia"]);
		expect(answer.result.products.map((product) => product.name)).toEqual([
			"Montážny kit Nordrive C041 pre Škoda Octavia 1Z - (N21041)",
			"Montážny kit Nordrive C238 pre Škoda Octavia NX - (N21238)",
		]);

		// A later page of that answer does not ask Saleor again and finds the same products.
		mocks.searchProducts.mockClear();
		const again = await answerSearch({ query: "octavia", channel: "sk-eur", cursor: "shelf.0" });
		expect(mocks.searchProducts).not.toHaveBeenCalled();
		expect(again.result.products).toHaveLength(2);
	});

	it("still answers when the car names cannot be read", async () => {
		mocks.readVehicleCatalog.mockRejectedValue(new Error("no dataset"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const answer = await answerSearch({ query: "strešný box", channel: "sk-eur" });
		expect(answer.result.pagination.totalCount).toBe(9);
		warn.mockRestore();
	});
});

describe("roof-rack sets found without a car", () => {
	it("offers to choose the car above them", async () => {
		// Live, 2026-11-27: "wingbar" listed 6 601 sets whose cards all read "Thule WingBar Edge".
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(6601));
		const answer = await answerSearch({ query: "wingbar", channel: "sk-eur" });

		expect(answer.result.pagination.totalCount).toBe(6601);
		expect(answer.askForVehicle).toBe(true);
	});

	it("does not when the car is named: its own page is offered", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(92));
		const answer = await answerSearch({ query: "wingbar octavia", channel: "sk-eur" });

		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:octavia"]);
		expect(answer.askForVehicle).toBe(false);
	});

	it("does not above a few sets, which a code or a full name found", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(4));
		const answer = await answerSearch({ query: "N21220", channel: "sk-eur" });

		expect(answer.result.pagination.totalCount).toBe(4);
		expect(answer.askForVehicle).toBe(false);
	});

	it("does not when Saleor's answer holds a product of the shelf", async () => {
		const found = saleorFinds(30);
		mocks.searchProducts.mockResolvedValueOnce({
			...found,
			products: [...found.products.slice(0, 2), { ...found.products[2]!, id: index.docs[0]!.id }],
		});
		const answer = await answerSearch({ query: "wingbar", channel: "sk-eur" });

		expect(answer.askForVehicle).toBe(false);
	});
});

describe("a search with a misspelt car", () => {
	const setsFor = (text: string, result: SearchResult) =>
		mocks.searchProducts.mockImplementation(async ({ query }: { query: string }) =>
			query === text ? result : NOTHING,
		);

	it("answers for the car with the nearest name, says so, and pages that answer", async () => {
		// Live, 2026-11-27: "octvia" and "oktavia" listed two fitting kits as "the closest".
		setsFor("octavia", saleorFinds(218, { next: "abc" }));
		const answer = await answerSearch({ query: "octvia", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["octvia", "octavia"]);
		expect(answer.note).toBe("car");
		expect(answer.shownQuery).toBe("octavia");
		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:octavia"]);
		expect(answer.result.pagination.totalCount).toBe(218);
		expect(answer.result.pagination.nextCursor).toBe("c.f.abc");

		// The next page is asked with the words as typed and that cursor: the corrected search goes on.
		mocks.searchProducts.mockClear();
		const second = await answerSearch({ query: "octvia", channel: "sk-eur", cursor: "c.f.abc" });
		expect(mocks.searchProducts.mock.calls.map(([options]) => [options.query, options.cursor])).toEqual([
			["octavia", "abc"],
		]);
		expect(second.note).toBe("car");
		expect(second.shownQuery).toBe("octavia");
	});

	it("corrects the car beside the other words", async () => {
		setsFor("strešný nosič octavia", saleorFinds(174));
		const answer = await answerSearch({
			query: "strešný nosič oktavia",
			channel: "sk-eur",
			namedShelves: ["stresne-nosice"],
			roofRackWords: ["stresny", "nosic"],
		});

		expect(answer.note).toBe("car");
		expect(answer.shownQuery).toBe("strešný nosič octavia");
		expect(answer.result.pagination.totalCount).toBe(174);
	});

	it("keeps the answer to the words as typed when they found something", async () => {
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(7));
		const answer = await answerSearch({ query: "octvia", channel: "sk-eur" });

		expect(saleorQueries()).toEqual(["octvia"]);
		expect(answer.note).toBeNull();
		expect(answer.shownQuery).toBe("octvia");
	});

	it("answers with the car's page and what the shelf holds for it when Saleor has no set", async () => {
		const answer = await answerSearch({ query: "octvia", channel: "sk-eur" });

		expect(answer.note).toBe("car");
		expect(answer.vehicles.map((vehicle) => vehicle.id)).toEqual(["md:octavia"]);
		expect(answer.result.products.every((product) => /Octavia/.test(product.name))).toBe(true);
	});

	it("corrects nothing that is no car's name", async () => {
		const answer = await answerSearch({ query: "autochladnicka 30l", channel: "sk-eur" });
		expect(answer.note).toBe("closest");
		expect(answer.shownQuery).toBe("autochladnicka 30l");
	});

	it("starts the words as typed again when the car can no longer be read from them", async () => {
		mocks.readVehicleCatalog.mockResolvedValue({
			names: { makes: [], models: [], generations: [] },
			tree: {},
		});
		const answer = await answerSearch({ query: "octvia", channel: "sk-eur", cursor: "c.f.abc" });

		expect(mocks.searchProducts.mock.calls.map(([options]) => [options.query, options.cursor])).toEqual([
			["octvia", undefined],
		]);
		expect(answer.note).not.toBe("car");
	});
});

describe("the roof racks named in a market whose shelf holds none of their parts", () => {
	beforeEach(() => {
		// The US and Canada sell the sets only: the shop's own index is empty there.
		mocks.readShelfIndex.mockResolvedValue(buildShelfIndex([], "en"));
	});
	const asked = { channel: "us-usd", namedShelves: ["stresne-nosice"], roofRackWords: ["roof", "rack"] };

	it("lists the sets under the offer to choose a car", async () => {
		// Live, 2026-11-27: "roof rack" answered "No results" in a market with 22 000 roof racks.
		mocks.searchProducts.mockImplementation(async ({ query }: { query: string }) =>
			query === "strešný nosič" ? saleorFinds(22300, { next: "abc" }) : NOTHING,
		);
		const answer = await answerSearch({ ...asked, query: "roof rack" });

		expect(saleorQueries()).toEqual(["roof rack", "strešný nosič"]);
		expect(answer.askForVehicle).toBe(true);
		expect(answer.note).toBeNull();
		expect(answer.shownQuery).toBe("roof rack");
		expect(answer.result.pagination.totalCount).toBe(22300);
		expect(answer.result.pagination.nextCursor).toBe("r.abc");

		mocks.searchProducts.mockClear();
		await answerSearch({ ...asked, query: "roof rack", cursor: "r.abc" });
		expect(mocks.searchProducts.mock.calls.map(([options]) => [options.query, options.cursor])).toEqual([
			["strešný nosič", "abc"],
		]);
	});

	it("still asks for the maker alone beside the shelf's name", async () => {
		mocks.searchProducts.mockImplementation(async ({ query }: { query: string }) =>
			query === "thule" ? saleorFinds(114) : NOTHING,
		);
		const answer = await answerSearch({ ...asked, query: "roof rack thule" });

		expect(saleorQueries()).toEqual(["roof rack thule", "thule"]);
		expect(answer.result.pagination.totalCount).toBe(114);
	});
});

describe("a search that holds a tyre size", () => {
	// The sample shelf's chains and sock, by Saleor id: DAC D1738 (37,90), SnowDrive N16063 (39,90),
	// SnowDrive N16104 (85,90) and the sock N17143 (46,90).
	const DAC = "27425";
	const R9 = "27474";
	const S16 = "27495";
	const SOCK = "27524";
	const OFFER = { products: [], onSale: new Set<string>() };

	const sizeKnown = (fitting: readonly string[]) => {
		mocks.resolveTyreText.mockReturnValue("205/55 R16");
		mocks.tyreSizePagePath.mockReturnValue("/snehove-retaze/205-55-r16");
		mocks.tyreShelfPath.mockReturnValue("/snehove-retaze");
		mocks.readTyreShelfOffer.mockResolvedValue(OFFER);
		mocks.tyreSizeProductIds.mockReturnValue([...fitting]);
	};
	const ids = (answer: { result: SearchResult }) => answer.result.products.map((product) => product.id);

	it("offers the size's page and searches for the rest of the words", async () => {
		mocks.resolveTyreText.mockReturnValue("205/55 R16");
		mocks.tyreSizePagePath.mockReturnValue("/snehove-retaze/205-55-r16");
		const answer = await answerSearch({
			query: "reťaze 205/55 R16",
			channel: "sk-eur",
			namedShelves: ["snehove-retaze"],
		});

		expect(mocks.resolveTyreText).toHaveBeenCalledWith("205/55 R16");
		expect(answer.tyre).toEqual({ label: "205/55 R16", href: "/sk/snehove-retaze/205-55-r16" });
		expect(answer.result.products).toHaveLength(4);
		expect(answer.result.products.every((product) => /reťaze/i.test(product.name))).toBe(true);
	});

	it("searches for the words as typed when the size is one the shop has no page for", async () => {
		mocks.resolveTyreText.mockReturnValue(null);
		mocks.searchProducts.mockResolvedValueOnce(saleorFinds(3));
		const answer = await answerSearch({ query: "reťaze 205/55 R61", channel: "sk-eur" });
		expect(answer.tyre).toBeNull();
		expect(saleorQueries()).toEqual(["reťaze 205/55 R61"]);
	});

	// Live, 2026-12-13: "205 55 r16" answered "No results" and "205/55 R16" every chain of the shelf.
	it.each(["205 55 r16", "205/55 R16", "205/55r16", "2055516", "205/55 R16 91V"])(
		"answers %s alone with the products the lists name for the size, in the size page's order",
		async (query) => {
			sizeKnown([SOCK, S16, DAC]);
			const answer = await answerSearch({ query, channel: "sk-eur" });

			expect(mocks.tyreSizeProductIds).toHaveBeenCalledWith(OFFER, "205/55 R16");
			// Never the text: neither Saleor's search nor the index decides what fits a tyre.
			expect(mocks.searchProducts).not.toHaveBeenCalled();
			// Chains before the sock although the sock costs less than one of them, the cheaper chain
			// first, whatever order Saleor returned the cards in.
			expect(ids(answer)).toEqual([DAC, S16, SOCK]);
			expect(answer.result.pagination).toMatchObject({ totalCount: 3, hasNextPage: false });
			expect(answer.tyre).toEqual({ label: "205/55 R16", href: "/sk/snehove-retaze/205-55-r16" });
			expect(answer.tyreUnserved).toBeNull();
			expect(answer.note).toBeNull();
			expect(answer.shownQuery).toBe(query);
			// Each card is given the size, so it says that it fits and adds to the cart with it.
			expect(answer.result.products.map((product) => product.card?.tyreFit)).toEqual(
				Array.from({ length: 3 }, () => ({ size: "205/55 R16", kind: "fits" })),
			);
		},
	);

	it("lists the size's products the other words find, and not the rest of the shelf", async () => {
		sizeKnown([DAC, SOCK, "a-roof-box"]);
		const chains = await answerSearch({
			query: "reťaze 205/55 R16",
			channel: "sk-eur",
			namedShelves: ["snehove-retaze"],
		});
		// Four products of the shelf carry the word; two of them are made for the size.
		expect(ids(chains)).toEqual([DAC, SOCK]);
		expect(chains.result.pagination.totalCount).toBe(2);
		expect(chains.tyre?.label).toBe("205/55 R16");

		const byMaker = await answerSearch({ query: "snowdrive 205/55 R16", channel: "sk-eur" });
		expect(ids(byMaker)).toEqual([SOCK]);
		expect(mocks.searchProducts).not.toHaveBeenCalled();
	});

	it("searches for words that ask for something else, beside the link to the size's page", async () => {
		sizeKnown([DAC, R9]);
		const answer = await answerSearch({ query: "thule 205/55 R16", channel: "sk-eur" });

		expect(answer.tyre?.label).toBe("205/55 R16");
		expect(answer.result.products.length).toBeGreaterThan(0);
		expect(answer.result.products.every((product) => /thule/i.test(product.name))).toBe(true);
		// A chain among them would say whether it fits: every card is asked for the size.
		expect(answer.result.products.every((product) => !product.card || product.card.tyreFit)).toBe(true);
	});

	it("says that nothing is on sale for the size, lists nothing and corrects no car", async () => {
		sizeKnown([]);
		const answer = await answerSearch({ query: "205 55 r16", channel: "sk-eur" });

		expect(answer.result.products).toEqual([]);
		expect(answer.result.unavailable).toBeUndefined();
		expect(answer.tyreUnserved).toEqual({ label: "205/55 R16", href: "/sk/snehove-retaze" });
		expect(answer.note).toBeNull();
		expect(mocks.searchProducts).not.toHaveBeenCalled();
		expect(mocks.executePublicGraphQL).not.toHaveBeenCalled();
	});

	it("says so for a size no list holds when it is asked for alone and written as a size", async () => {
		mocks.resolveTyreInput.mockReturnValue({ label: "255/40 R19", listed: false });
		mocks.tyreShelfPath.mockReturnValue("/snehove-retaze");
		const answer = await answerSearch({ query: "255/40r19", channel: "sk-eur" });

		expect(answer.tyre).toBeNull();
		expect(answer.tyreUnserved).toEqual({ label: "255/40 R19", href: "/sk/snehove-retaze" });
		expect(answer.result.products).toEqual([]);
		expect(mocks.searchProducts).not.toHaveBeenCalled();

		// Bare digits may be a product's code, and a market without the shelf has nothing to say about tyres.
		await answerSearch({ query: "2554019", channel: "sk-eur" });
		mocks.tyreShelfPath.mockReturnValue(null);
		await answerSearch({ query: "255/40 R19", channel: "us-usd" });
		expect(saleorQueries()).toEqual(["2554019", "255/40 R19"]);
	});

	it("does not call an outage 'nothing fits': the size alone is unavailable, with words they are searched", async () => {
		sizeKnown([DAC]);
		mocks.readTyreShelfOffer.mockRejectedValue(new Error("shelf codes failed"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const alone = await answerSearch({ query: "205/55 R16", channel: "sk-eur" });
		expect(alone.result.unavailable).toBe(true);
		expect(alone.tyreUnserved).toBeNull();

		const withWords = await answerSearch({ query: "reťaze 205/55 R16", channel: "sk-eur" });
		expect(withWords.result.products).toHaveLength(4);
		expect(withWords.tyre?.label).toBe("205/55 R16");
		warn.mockRestore();
	});

	it("pages through a size with more products than a page, and sorts by what the page offers", async () => {
		const many = Array.from({ length: 25 }, (_, i) => `chain-${String(i).padStart(2, "0")}`);
		sizeKnown(many);
		const first = await answerSearch({ query: "205/55 R16", channel: "sk-eur" });
		expect(first.result.products).toHaveLength(20);
		expect(first.result.pagination).toMatchObject({
			totalCount: 25,
			hasNextPage: true,
			nextCursor: "shelf.20",
		});

		const second = await answerSearch({ query: "205/55 R16", channel: "sk-eur", cursor: "shelf.20" });
		expect(second.result.products).toHaveLength(5);
		expect(second.result.pagination).toMatchObject({
			hasNextPage: false,
			hasPreviousPage: true,
			prevCursor: "shelf.0",
		});
		expect(new Set([...ids(first), ...ids(second)]).size).toBe(25);

		sizeKnown([DAC, R9, S16, SOCK]);
		const dearest = await answerSearch({ query: "205/55 R16", channel: "sk-eur", sortBy: "price-desc" });
		expect(ids(dearest)).toEqual([S16, SOCK, R9, DAC]);
		const cheapest = await answerSearch({ query: "205/55 R16", channel: "sk-eur", sortBy: "price-asc" });
		expect(ids(cheapest)).toEqual([DAC, R9, SOCK, S16]);
	});
});
