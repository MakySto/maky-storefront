import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isCategorySlug } from "@/config/categories";
import { categorySegment, isLocalizedRootSegment } from "@/config/category-routes";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { type FitmentDataset } from "@/lib/fitment/contract";
import { canonicalCatalogPath, categoryAliasTarget } from "./category-aliases";
import { parseContentSnapshot } from "./contract";
import { catalogLanguageForMarket } from "./language";
import { isPubliclyVisible } from "./publication";
import { catalogRedirectTarget } from "./redirects";
import { buildCatalogTree } from "./tree";

/**
 * The localized-root map, checked against the delivery (COMMERCE-2 M1).
 *
 * `category-routes.test.ts` and `proxy.test.ts` prove the routing agrees with the map. Only the
 * artifacts can prove the map agrees with the catalogue: that each language publishes its pages
 * under the root this storefront routes or under the Slovak root (a page with no text in that
 * language yet, served at the market's spelling by `resolveVehiclePath`), and that every page stays
 * reachable — at its market address, and from the other spelling in one hop.
 *
 * Same inputs as the other acceptance tests, skipped without them:
 *
 *     MAKY_CATALOG_CONTENT_PATH=…/maky_catalog_content_1.0.0-{lang}-<date>.json \
 *     MAKY_FITMENT_DATASET_PATH=…/maky_roof_fitment_<version>.json pnpm check:catalog
 */
const TEMPLATE = process.env.MAKY_CATALOG_CONTENT_PATH?.trim();
const FITMENT_PATH = process.env.MAKY_FITMENT_DATASET_PATH?.trim();
const ROOT = "stresne-nosice";

const MARKET_FOR = new Map<string, string>();
for (const market of Object.keys(CHANNEL_MAP)) {
	const language = catalogLanguageForMarket(market);
	if (language && !MARKET_FOR.has(language)) MARKET_FOR.set(language, market);
}

const contentPath = (language: string) => TEMPLATE!.split("{lang}").join(language);
const available = Boolean(
	TEMPLATE?.includes("{lang}") &&
		FITMENT_PATH &&
		existsSync(FITMENT_PATH) &&
		[...MARKET_FOR.keys()].every((language) => existsSync(contentPath(language))),
);

type View = {
	snapshot: ReturnType<typeof parseContentSnapshot>;
	tree: ReturnType<typeof buildCatalogTree>;
};

let dataset: FitmentDataset | null = null;
const views = new Map<string, View>();

function view(language: string): View {
	let loaded = views.get(language);
	if (!loaded) {
		dataset ??= JSON.parse(readFileSync(FITMENT_PATH!, "utf8")) as FitmentDataset;
		const snapshot = parseContentSnapshot(JSON.parse(readFileSync(contentPath(language), "utf8")));
		loaded = { snapshot, tree: buildCatalogTree(snapshot, dataset) };
		views.set(language, loaded);
	}
	return loaded;
}

function renders(language: string, path: string): boolean {
	const node = view(language).tree.byUrlPath.get(path);
	return Boolean(node?.page && isPubliclyVisible(node.page));
}

describe.skipIf(!available)("localized category roots, against the delivered catalogue", () => {
	it("publishes each language under the root the map names or under the Slovak root", () => {
		const strays: string[] = [];
		for (const [language, market] of MARKET_FOR) {
			const segment = categorySegment(market, ROOT);
			for (const page of view(language).snapshot.pages) {
				const first = page.urlPath.split("/")[1];
				if (first !== segment && first !== ROOT) strays.push(`${language}: ${page.urlPath}`);
			}
		}
		expect(strays).toEqual([]);
	});

	it("routes every page that renders — the proxy recognises its first segment in its market", () => {
		const unrouted: string[] = [];
		for (const [language, market] of MARKET_FOR) {
			for (const path of view(language).tree.byUrlPath.keys()) {
				if (!renders(language, path)) continue;
				const first = path.split("/")[1]!;
				if (!isCategorySlug(first) && !isLocalizedRootSegment(market, first)) {
					unrouted.push(`${language}: ${path}`);
				}
			}
		}
		expect(unrouted).toEqual([]);
	});

	it("never aliases the address of a page that renders", () => {
		const aliased: string[] = [];
		for (const [language, market] of MARKET_FOR) {
			for (const path of view(language).tree.byUrlPath.keys()) {
				if (!renders(language, path)) continue;
				const address = canonicalCatalogPath(market, path);
				const target = categoryAliasTarget(market, address.split("/").filter(Boolean));
				if (target) aliased.push(`${language}: ${address} -> ${target}`);
			}
		}
		expect(aliased).toEqual([]);
	});

	it("takes the other spelling of every page that renders to its address, in one hop", () => {
		const broken: string[] = [];
		let checked = 0;
		for (const [language, market] of MARKET_FOR) {
			if (language === "sk") continue;
			const segment = categorySegment(market, ROOT);
			for (const path of view(language).tree.byUrlPath.keys()) {
				if (!renders(language, path)) continue;
				const tail = path.split("/").filter(Boolean).slice(1);
				const address = `/${[segment, ...tail].join("/")}`;
				const target = categoryAliasTarget(market, [ROOT, ...tail]);
				checked += 1;
				if (canonicalCatalogPath(market, path) !== address)
					broken.push(
						`${language}: ${path} is addressed ${canonicalCatalogPath(market, path)} (want ${address})`,
					);
				else if (target !== address)
					broken.push(`${language}: /${ROOT}/${tail.join("/")} -> ${target} (want ${address})`);
				else if (catalogRedirectTarget(market, target))
					broken.push(`${language}: ${target} is itself retired`);
			}
		}
		expect(broken).toEqual([]);
		expect(checked).toBeGreaterThan(9 * 1400);
	});
});
