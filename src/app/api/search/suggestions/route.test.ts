import { describe, expect, it, vi } from "vitest";
import { toShelfDoc } from "@/lib/search/shelf-docs";
import { buildShelfIndex } from "@/lib/search/shelf-index";
import { peekShelfIndex } from "@/lib/search/shelf-source";
import { GET } from "./route";

vi.mock("@/lib/search/shelf-source", () => ({ peekShelfIndex: vi.fn() }));

const query = (q: string, channel = "sk-eur") =>
	GET(new Request("https://maky.store/api/search/suggestions?" + new URLSearchParams({ q, channel })));

describe("header product suggestions", () => {
	it("skips a cold market rather than loading it while the shopper types", async () => {
		vi.mocked(peekShelfIndex).mockReturnValueOnce(undefined);
		expect(await query("epos").json()).toEqual([]);
	});

	it("does not consult the shelf for incomplete, oversized or unknown-market requests", async () => {
		vi.mocked(peekShelfIndex).mockClear();
		for (const request of [query(" a "), query("x".repeat(65)), query("epos", "__proto__")]) {
			expect(await request.json()).toEqual([]);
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
		const response = query(" Epos ", "de-eur");
		expect(peekShelfIndex).toHaveBeenLastCalledWith("de-eur");
		expect(response.headers.get("Cache-Control")).toContain("no-store");
		expect(await response.json()).toEqual(
			docs.slice(0, 3).map((doc) => ({ label: doc.name, href: "/de/" + doc.slug })),
		);
	});
});
