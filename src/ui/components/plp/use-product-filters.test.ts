import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ProductCardData } from "./product-card";
import { useProductFilters } from "./use-product-filters";

vi.mock("next/navigation", () => ({
	usePathname: () => "/sk/nosice-bicyklov",
	useSearchParams: () => new URLSearchParams("cursor=x&direction=next"),
	useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next-intl", () => ({
	useLocale: () => "sk-SK",
	useTranslations: () => (key: string) => key,
}));

it("composes edits against pending controls without reordering the old page", () => {
	const onNavigate = vi.fn();
	const controls = new URLSearchParams(
		"vehicle=1&brand=thule&sort=price_asc&price=100-200&cursor=old&direction=next",
	);
	const products = [
		{ id: "A", price: 10 },
		{ id: "B", price: 1 },
	] as ProductCardData[];
	function Probe() {
		const filters = useProductFilters({ products, controls, onNavigate });
		expect(filters.filteredProducts.map((x) => x.id)).toEqual(["A", "B"]);
		expect(filters.sortValue).toBe("price_asc");
		expect(filters.selectedPriceRange).toBe("100-200");
		filters.handleSortChange("price_desc");
		filters.handleClearFilters();
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	expect(onNavigate.mock.calls).toEqual([
		["vehicle=1&brand=thule&sort=price_desc&price=100-200"],
		["vehicle=1&sort=price_asc"],
	]);
});
