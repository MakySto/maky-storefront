import { describe, expect, it } from "vitest";

import { parseProductContent } from "./editorjs";
import { productSubtitle } from "./product-subtitle";

const product = { name: "Nordrive", seoDescription: "  Upevnenie do fixačných bodov. Nosnosť 75 kg.  " };
const mount = "do T-drážky v streche";

function blocks(kit: string, fitting = mount, compatibility = fitting) {
	const list = (...items: string[]) => ({ type: "list", data: { items, style: "unordered" } });
	const data = [
		list(`<strong>Upevnenie:</strong> ${compatibility}`),
		list(`<strong>Upevnenie</strong> · ${fitting}`, `<strong>Kit</strong> · ${kit}`),
	];
	return parseProductContent(JSON.stringify({ blocks: data }))!.blocks;
}

describe("the visible product subtitle", () => {
	it.each(["N21036", "N21274"])("uses the roof fitting for %s and leaves metadata untouched", (kit) => {
		const original = { ...product };
		expect(productSubtitle(product, "sk-SK", blocks(kit))).toBe(`Upevnenie ${mount}. Nosnosť 75 kg.`);
		expect(product).toEqual(original);
	});

	it.each(["de-DE", "de-AT"])("uses the market language for %s", (locale) => {
		const de = { name: "Dachträger Nordrive", seoDescription: "Befestigung an Fixpunkten." };
		const groove = "in der T-Nut im Fahrzeugdach";
		expect(productSubtitle(de, locale, blocks("N21036", groove))).toBe(`Befestigung ${groove}.`);
	});

	it("keeps genuine fixed points on the same kit, and ignores unrelated or conflicting data", () => {
		for (const content of [
			blocks("N21036", "do fixačných bodov"),
			blocks("N21036", mount, "do fixačných bodov"),
			blocks("N21036", mount, "iný typ"),
			blocks("N210360"),
			blocks("N21275"),
			blocks("N21036").slice(1),
			[],
		]) {
			expect(productSubtitle(product, "sk-SK", content)).toBe(product.seoDescription.trim());
		}
	});

	it("does not invent a subtitle or rewrite a different brand, language or a corrected summary", () => {
		const content = blocks("N21274");
		const original = product.seoDescription.trim();
		expect(productSubtitle({ name: "Rack" }, "sk-SK")).toBeNull();
		expect(productSubtitle({ name: "Rack", seoDescription: " Rack " }, "sk-SK")).toBeNull();
		expect(productSubtitle({ ...product, name: "Other" }, "sk-SK", content)).toBe(original);
		expect(productSubtitle(product, "fr-FR", content)).toBe(original);
		expect(productSubtitle({ ...product, seoDescription: mount }, "sk-SK", content)).toBe(mount);
	});
});
