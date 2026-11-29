import { describe, expect, it, vi } from "vitest";

import { type FitmentDataset } from "@/lib/fitment/contract";
import { type CatalogContentSnapshot } from "./contract";
import { buildCatalogTree } from "./tree";
import { vehiclePageAddress, vehiclePageLinkable } from "./vehicle-trail";

vi.mock("server-only", () => ({}));

import { resolveVehiclePath } from "./resolve";

/**
 * A page a foreign catalogue publishes under the SLOVAK root, asked for by the address every link to it
 * carries.
 *
 * The case is Audi Q7 4M in `it` (2026-11-28): the Italian artifact holds the page at
 * `/stresne-nosice/audi/q7/4m` (Slovak root, Italian heading, 21 Thule sets), the product's breadcrumb,
 * its "Veicolo previsto" box and the Q7 page's tile all link `/it/barre-portatutto/audi/q7/4m`, and that
 * address answered 404 — as did the Slovak spelling, which the proxy sends there with a 301. Measured on
 * the live sitemaps the same day: 754 vehicle pages (12 makes, 252 models, 490 generations) in each of the
 * 11 foreign markets. The tree is built by the real builder, so the shape is the artifacts' own.
 */

const dataset = {
	makes: [{ id: "mk-audi", name: "Audi", urlPath: "/stresne-nosice/audi" }],
	models: [
		{ id: "md-q7", makeId: "mk-audi", name: "Q7", urlPath: "/stresne-nosice/audi/q7" },
		{
			id: "md-subaru",
			makeId: "mk-audi",
			name: "Legacy Kombi",
			urlPath: "/stresne-nosice/audi/legacy-kombi",
		},
	],
	generations: [
		gen("gn-4l", "md-q7", "4L", 2005, 2015, "/stresne-nosice/audi/q7/4l"),
		gen("gn-4m", "md-q7", "4M", 2015, null, "/stresne-nosice/audi/q7/4m"),
		// The fitment tree knows it, the Italian catalogue has no page for it: a real 404.
		gen("gn-5x", "md-q7", "5X", 2026, null, "/stresne-nosice/audi/q7/5x"),
	],
	applications: [],
} as unknown as FitmentDataset;

function gen(id: string, modelId: string, name: string, from: number, to: number | null, urlPath: string) {
	return { id, modelId, name, productionYearFrom: from, productionYearTo: to, qualifiers: {}, urlPath };
}

const page = (vehicleId: string, urlPath: string, kind: string, state = "published") => ({
	publicId: `pg:${vehicleId}`,
	vehicleId,
	kind,
	urlPath,
	state,
	indexable: false,
	hasEditorialText: false,
	h1: null,
	navName: null,
});

const italian = {
	artifact: "CATALOG_CONTENT_SNAPSHOT",
	schemaVersion: "1.0.0",
	generatedAt: "2026-11-28T00:00:00Z",
	language: "it",
	pages: [
		page("mk-audi", "/barre-portatutto/audi", "vehicle_make"),
		page("md-q7", "/barre-portatutto/audi/q7", "vehicle_model"),
		page("gn-4l", "/barre-portatutto/audi/q7/4l", "vehicle_generation"),
		// Published in Italian at the Slovak path, as CFM does until the page is translated.
		page("gn-4m", "/stresne-nosice/audi/q7/4m", "vehicle_generation"),
	],
} as unknown as CatalogContentSnapshot;

const tree = buildCatalogTree(italian, dataset);

/** The route's own reading of a public address: `/it/<category>/<make>/…` → category and segments. */
function routeOf(href: string): { category: string; segments: string[] } {
	const [, , category, ...segments] = href.split("/");
	return { category: category!, segments };
}

describe("the market's spelling serves a page published under the Slovak root", () => {
	it("Audi Q7 4M in Italy resolves at /it/barre-portatutto/audi/q7/4m", () => {
		const node = resolveVehiclePath(tree, "barre-portatutto", ["audi", "q7", "4m"], "it-eur");
		expect(node?.vehicleId).toBe("gn-4m");
		expect(node?.page?.urlPath).toBe("/stresne-nosice/audi/q7/4m");
	});

	it("every vehicle address the trail and the tiles link is one the route serves, the same vehicle", () => {
		for (const node of tree.byVehicleId.values()) {
			if (!node.page || !vehiclePageLinkable("it-eur", node)) continue;
			const href = vehiclePageAddress("it-eur", node);
			const { category, segments } = routeOf(href);
			expect(resolveVehiclePath(tree, category, segments, "it-eur")?.vehicleId, href).toBe(node.vehicleId);
		}
		expect(vehiclePageAddress("it-eur", tree.byVehicleId.get("gn-4m")!)).toBe(
			"/it/barre-portatutto/audi/q7/4m",
		);
	});

	it("pages under the market's own root resolve exactly as before", () => {
		expect(resolveVehiclePath(tree, "barre-portatutto", ["audi", "q7", "4l"], "it-eur")?.vehicleId).toBe(
			"gn-4l",
		);
		expect(resolveVehiclePath(tree, "barre-portatutto", ["audi", "q7"], "it-eur")?.vehicleId).toBe("md-q7");
	});
});

describe("what still does not resolve", () => {
	it("a vehicle the Italian catalogue has no page for, though the tree holds it under the Slovak path", () => {
		expect(tree.byUrlPath.get("/stresne-nosice/audi/q7/5x")?.page).toBeNull();
		expect(resolveVehiclePath(tree, "barre-portatutto", ["audi", "q7", "5x"], "it-eur")).toBeNull();
	});

	it("without the channel the lookup stays literal", () => {
		expect(resolveVehiclePath(tree, "barre-portatutto", ["audi", "q7", "4m"])).toBeNull();
	});

	it("another market's spelling and a segment no category has are not this market's addresses", () => {
		expect(resolveVehiclePath(tree, "dachtraeger", ["audi", "q7", "4m"], "it-eur")).toBeNull();
		expect(resolveVehiclePath(tree, "nothing", ["audi", "q7", "4m"], "it-eur")).toBeNull();
	});

	it("a RELEASE-4 page (Legacy Kombi BH) is addressed and served like every other one", () => {
		// Until 2026-11-28 a hand-made list kept these three at the Slovak address abroad.
		const withBh = buildCatalogTree(
			{
				...italian,
				pages: [
					...italian.pages,
					page("gn-bh", "/stresne-nosice/subaru/legacy-kombi/bh", "vehicle_generation"),
				],
			} as unknown as CatalogContentSnapshot,
			{
				...dataset,
				generations: [
					...dataset.generations,
					gen("gn-bh", "md-subaru", "BH", 1998, 2003, "/stresne-nosice/subaru/legacy-kombi/bh"),
				],
			} as unknown as FitmentDataset,
		);
		const node = withBh.byVehicleId.get("gn-bh")!;
		expect(vehiclePageAddress("it-eur", node)).toBe("/it/barre-portatutto/subaru/legacy-kombi/bh");
		expect(
			resolveVehiclePath(withBh, "barre-portatutto", ["subaru", "legacy-kombi", "bh"], "it-eur")?.vehicleId,
		).toBe("gn-bh");
	});
});
