import { describe, expect, it } from "vitest";

import { type CatalogContentPage } from "./contract";
import { copyLinkable } from "./copy-links";
import { type CatalogNode } from "./tree";

const page = (urlPath: string, state: string): CatalogContentPage =>
	({ urlPath, state, indexable: true, hasEditorialText: true }) as unknown as CatalogContentPage;

const node = (urlPath: string, state: string | null): CatalogNode =>
	({ urlPath, page: state === null ? null : page(urlPath, state) }) as unknown as CatalogNode;

/**
 * The Multivan as release 3.1.0-full-20261219.5 has it: the export publishes T5, T6 and T7, the dataset
 * has T5 and T6 only, so T7 is an orphan of the export, and its model page's copy links to it.
 */
const tree = {
	byUrlPath: new Map<string, CatalogNode>([
		["/stresne-nosice/volkswagen/multivan/t5", node("/stresne-nosice/volkswagen/multivan/t5", "published")],
		["/stresne-nosice/volkswagen/multivan/t6", node("/stresne-nosice/volkswagen/multivan/t6", "published")],
		["/stresne-nosice/lynk-co/01", node("/stresne-nosice/lynk-co/01", "draft")],
		["/stresne-nosice/audi/a4-allroad", node("/stresne-nosice/audi/a4-allroad", null)],
	]),
	orphanPages: new Map<string, string>([
		["/stresne-nosice/volkswagen/multivan/t7", "veh:gn:b64c3cab-45d7-4126-9fc5-ca7fd00ae85e"],
		["/stresne-nosice/audi/a4-allroad/c5", "veh:gn:3fa546de-da99-413e-93df-c5382e312044"],
	]),
};

describe("copyLinkable: which links in CFM's copy stay links", () => {
	const linkable = copyLinkable(tree, "sk");

	it("keeps a link to a page that renders", () => {
		expect(linkable("/stresne-nosice/volkswagen/multivan/t6")).toBe(true);
	});

	it("drops a link to a page of the export whose vehicle the dataset no longer has", () => {
		// Both answered 404 on the live site on 2026-12-19, linked from the Multivan, T5, T6, B8 and B9 pages.
		expect(linkable("/stresne-nosice/volkswagen/multivan/t7")).toBe(false);
		expect(linkable("/stresne-nosice/audi/a4-allroad/c5")).toBe(false);
	});

	it("drops a link to a retired path of the redirect table", () => {
		expect(linkable("/stresne-nosice/subaru/legacy-kombi/bp")).toBe(false);
	});

	it("drops a link to a page that is known and withheld", () => {
		expect(linkable("/stresne-nosice/lynk-co/01")).toBe(false);
	});

	it("leaves a node without a page of its own and an unknown path alone", () => {
		expect(linkable("/stresne-nosice/audi/a4-allroad")).toBe(true);
		expect(linkable("/doprava-a-platba")).toBe(true);
	});
});
