import { describe, expect, it, vi } from "vitest";
import { toShelfDoc } from "@/lib/search/shelf-docs";
import { buildShelfIndex } from "@/lib/search/shelf-index";
import { peekShelfIndex } from "@/lib/search/shelf-source";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ readCatalog: vi.fn(), readGarage: vi.fn() }));
vi.mock("next-intl/server", () => ({
	getTranslations: async ({ locale }: { locale: string }) => {
		const messages = (await import(`../../../../i18n/messages/${locale}.json`)).default;
		return (key: string) => messages.nav[key];
	},
}));
vi.mock("@/lib/search/vehicle-names", async (load) => ({
	...(await load<typeof import("@/lib/search/vehicle-names")>()),
	readVehicleCatalog: mocks.readCatalog,
}));
vi.mock("@/lib/fitment/provider", () => ({ loadFitmentDataset: async () => ({ dataset: {} }) }));
vi.mock("@/lib/garage/state", () => ({ readGarage: mocks.readGarage }));
vi.mock("@/lib/search/shelf-source", () => ({ peekShelfIndex: vi.fn() }));

const query = (q: string, channel = "sk-eur") =>
	GET(new Request("https://maky.store/api/search/suggestions?" + new URLSearchParams({ q, channel })));

describe("header product suggestions", () => {
	it("skips a cold market rather than loading it while the shopper types", async () => {
		vi.mocked(peekShelfIndex).mockReturnValueOnce(undefined);
		expect(await (await query("epos")).json()).toEqual([]);
	});

	it("does not consult the shelf for incomplete, oversized or unknown-market requests", async () => {
		vi.mocked(peekShelfIndex).mockClear();
		for (const request of [query(" a "), query("x".repeat(65)), query("epos", "__proto__")]) {
			expect(await (await request).json()).toEqual([]);
		}
		expect(peekShelfIndex).not.toHaveBeenCalled();
	});

	it("returns up to three public labels and localized links with no private fields", async () => {
		const docs = [1, 2, 3, 4].map((id) => ({
			id: String(id),
			name: "Thule Epos " + id,
			slug: "thule-epos-" + id,
			codes: ["public|CFMP-internal"],
			price: 1200,
		}));
		const indexed = docs.map((product) =>
			toShelfDoc(
				{ ...product, variants: [{ sku: product.codes[0] }] },
				{ language: "de", localized: true, baseSlugOf: () => null },
			),
		);
		vi.mocked(peekShelfIndex).mockReturnValueOnce(buildShelfIndex(indexed, "de"));
		const response = await query(" Epos ", "de-eur");
		expect(peekShelfIndex).toHaveBeenLastCalledWith("de-eur");
		expect(response.headers.get("Cache-Control")).toContain("no-store");
		expect(await response.json()).toEqual(
			docs.slice(0, 3).map((doc) => ({ label: doc.name, href: "/de/" + doc.slug })),
		);
	});
});

describe("rack sets from the catalogue, outside the warm shelf", () => {
	function prepare(language = "sk", state = "published") {
		const product = toShelfDoc(
			{ id: "kit", name: "Kit Škoda Octavia", slug: "kit-octavia" },
			{ language, localized: language !== "sk", baseSlugOf: () => null },
		);
		vi.mocked(peekShelfIndex).mockReturnValueOnce(buildShelfIndex([product], language));
		const make = {
			id: "maker",
			vehicleId: "maker",
			name: "Škoda",
			urlPath: "/stresne-nosice/skoda",
			page: { state },
		};
		const model = {
			id: "model",
			vehicleId: "model",
			parentId: "maker",
			makeId: "maker",
			name: "Octavia",
			urlPath: "/stresne-nosice/skoda/octavia",
			page: { state },
		};
		const generation = {
			id: "gen",
			vehicleId: "gen",
			modelId: "model",
			name: "NX",
			productionYearFrom: 2020,
			yearFrom: 2020,
			urlPath: "/stresne-nosice/skoda/octavia/nx",
			page: { state },
		};
		mocks.readCatalog.mockResolvedValue({
			names: { makes: [make], models: [model], generations: [generation] },
			tree: { byVehicleId: new Map([make, model, generation].map((node) => [node.id, node])) },
		});
		mocks.readGarage.mockReset().mockResolvedValue({
			active: {
				makeName: "BMW",
				modelName: "Rad 5",
				generationName: "G30",
				stored: { y: 2022 },
			},
		});
	}

	it("offers the whole model before the kit, without changing the saved car", async () => {
		prepare();
		expect(await (await query("Octavia")).json()).toEqual([
			{ kind: "vehicle", label: "Škoda Octavia", href: "/sk/stresne-nosice/skoda/octavia" },
			{ label: "Kit Škoda Octavia", href: "/sk/kit-octavia" },
		]);
		expect(mocks.readGarage).not.toHaveBeenCalled();
	});

	it("links a specific generation in the right market when the year is explicit", async () => {
		prepare("de");
		expect(await (await query("Dachträger Octavia 2024", "de-eur")).json()).toEqual([
			{ kind: "vehicle", label: "Škoda Octavia · NX · 2020+", href: "/de/dachtraeger/skoda/octavia/nx" },
		]);
		expect(mocks.readGarage).not.toHaveBeenCalled();
	});

	it("links the active garage vehicle by explicit filter only for a generic rack query", async () => {
		prepare();
		const result = await query("strešné nosiče");
		expect(result.headers.get("Cache-Control")).toBe("private, no-store");
		expect(await result.json()).toEqual([
			{ kind: "vehicle", label: "BMW Rad 5 G30 · 2022", href: "/sk/stresne-nosice?vehicle=1" },
		]);
		prepare();
		mocks.readGarage.mockResolvedValue({ active: { unresolved: true, stored: { y: 2005 } } });
		expect(await (await query("priečniky")).json()).toEqual([]);
	});

	it("never sends a customer to a draft or to racks when asking for a bike carrier", async () => {
		prepare("sk", "draft");
		expect(await (await query("Octavia")).json()).toEqual([
			{ label: "Kit Škoda Octavia", href: "/sk/kit-octavia" },
		]);
		prepare();
		expect(await (await query("nosič bicyklov Octavia")).json()).toEqual([]);
	});

	it("still suggests products if a car catalogue cannot be loaded", async () => {
		prepare();
		mocks.readCatalog.mockRejectedValueOnce(new Error("unavailable"));
		expect(await (await query("Octavia")).json()).toEqual([
			{ label: "Kit Škoda Octavia", href: "/sk/kit-octavia" },
		]);
	});
});
