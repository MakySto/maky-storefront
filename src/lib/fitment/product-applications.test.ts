import { expect, it } from "vitest";
import { vehiclesOfProduct } from "../product-trail";
import { aProduct, anApplication } from "./fixtures/build";
import { A4_AVANT_B8, PASSAT_VARIANT_B9, n15060Dataset } from "./fixtures/n15060";
import { intendedVehiclesFor } from "./intended-for";
import { collectApplicationsForProduct, datasetSpeaksForProduct } from "./resolve";

const product = aProduct({ saleorProductId: "rack" });
const other = aProduct({ saleorProductId: "other" });

it("preserves source order and includes a row just once even when several variants match", () => {
	const first = anApplication({
		generationId: PASSAT_VARIANT_B9,
		products: [product, other, { ...product, saleorVariantId: "second" }],
	});
	const second = anApplication({ applicationId: "b", generationId: A4_AVANT_B8, products: [product] });
	const data = n15060Dataset({ applications: [first, second] });
	const rows = collectApplicationsForProduct(data, "rack");
	expect(rows).toEqual([first, second]);
	expect(rows[0]).toBe(first);
	expect(vehiclesOfProduct(data, "rack")).toEqual([PASSAT_VARIANT_B9, A4_AVANT_B8]);
	expect(collectApplicationsForProduct(data, "other")).toEqual([first]);
	rows.reverse();
	expect(collectApplicationsForProduct(data, "rack")).toEqual([first, second]);
});

it("keeps product and variant eligibility separate when the first matching reference is held", () => {
	const data = n15060Dataset({
		applications: [
			anApplication({
				generationId: A4_AVANT_B8,
				products: [{ ...product, saleorVariantId: "held", qaStatus: "hold" }, product],
			}),
		],
	});
	expect(datasetSpeaksForProduct(data, "rack")).toBe(true);
	expect(collectApplicationsForProduct(data, "rack")).toHaveLength(1);
	expect(vehiclesOfProduct(data, "rack")).toEqual([]);
	expect(intendedVehiclesFor(data, "rack")).toEqual([]);
	expect(intendedVehiclesFor(data, "rack", product.saleorVariantId)).toHaveLength(1);
});

it("does not share positive or negative rows between snapshots with the same version", () => {
	const positive = anApplication({ products: [product] });
	const a = n15060Dataset({ applications: [positive] });
	const b = { ...a, applications: [{ ...positive, negative: true }] };
	const c = { ...a, applications: [] };
	expect(collectApplicationsForProduct(a, "rack")).toEqual([positive]);
	expect(datasetSpeaksForProduct(b, "rack")).toBe(true);
	expect(collectApplicationsForProduct(b, "rack")).toEqual([]);
	expect(vehiclesOfProduct(b, "rack")).toEqual([]);
	expect(datasetSpeaksForProduct(c, "rack")).toBe(false);
	expect(collectApplicationsForProduct(a, "rack")).toEqual([positive]);
});

it.each(["", "missing"])("leaves %j outside the catalogue", (id) => {
	const data = n15060Dataset();
	expect(datasetSpeaksForProduct(data, id)).toBe(false);
	expect(collectApplicationsForProduct(data, id)).toEqual([]);
	expect(vehiclesOfProduct(data, id)).toEqual([]);
	expect(intendedVehiclesFor(data, id)).toEqual([]);
});
