import { describe, expect, it } from "vitest";
import { historicalOrderLineName } from "./order-line-name";

const tyre = (size: string) => [
	{ key: "maky_tyre_mode", value: "size" },
	{ key: "maky_tyre_size", value: size },
];

describe("the name of a purchased line", () => {
	it("joins the product, the chosen tyre size and the variant", () => {
		expect(
			historicalOrderLineName({
				productName: "Snehové reťaze",
				variantName: "súprava",
				metadata: tyre("205/55 R16"),
			}),
		).toEqual({
			productName: "Snehové reťaze",
			variantName: "súprava",
			detail: "205/55 R16 · súprava",
			fullName: "Snehové reťaze · 205/55 R16 · súprava",
		});
	});

	it("does not repeat a size the variant already says", () => {
		expect(
			historicalOrderLineName({
				productName: "Snehové reťaze",
				variantName: "205/55 R16 · súprava",
				metadata: tyre("205/55 R16"),
			}).fullName,
		).toBe("Snehové reťaze · 205/55 R16 · súprava");
	});

	it("uses the name the order was placed under before the base one", () => {
		expect(
			historicalOrderLineName({
				productName: "Snow chains",
				translatedProductName: "Snehové reťaze",
				variantName: "set",
				translatedVariantName: "súprava",
			}).fullName,
		).toBe("Snehové reťaze · súprava");
	});

	it.each([
		["the variant id", { variantName: "variant-1", productVariantId: "variant-1" }],
		["the SKU", { variantName: "TEST-205", productSku: "TEST-205" }],
		["the product's own name", { variantName: "Strešný box" }],
		["nothing", { variantName: "" }],
	])("leaves out a variant label that is only %s", (_label, fields) => {
		expect(historicalOrderLineName({ productName: "Strešný box", ...fields }).fullName).toBe("Strešný box");
	});

	it("cleans control characters and never leaves a line without a name", () => {
		expect(historicalOrderLineName({ productName: "  Strešný box\u0085Northline  " }).fullName).toBe(
			"Strešný box Northline",
		);
		expect(historicalOrderLineName({ productName: " " }).fullName).toBe("Položka objednávky");
	});
});
