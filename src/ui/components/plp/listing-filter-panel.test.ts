import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/sk-SK.json";
import { ListingFilterPanel, type ListingFilterPanelProps } from "./listing-filter-panel";

type Provider = ComponentType<Omit<Parameters<typeof NextIntlClientProvider>[0], "children">>;

const render = (props: Partial<ListingFilterPanelProps>) =>
	renderToStaticMarkup(
		createElement(
			NextIntlClientProvider as Provider,
			{
				locale: "sk-SK",
				timeZone: "UTC",
				messages,
			},
			createElement(ListingFilterPanel, {
				activeCount: 0,
				priceRanges: [],
				query: "",
				onChange: vi.fn(),
				...props,
			}),
		),
	);

describe("category panel", () => {
	it("keeps a selected maker outside the top five visible in the collapsed list", () => {
		const brands = Array.from({ length: 8 }, (_, index) => ({
			name: `Maker ${index}`,
			slug: `maker-${index}`,
			count: 8 - index,
		}));
		const html = render({ query: "brand=maker-7", activeCount: 1, brands });
		expect(html).toContain("Maker 4");
		expect(html).not.toContain("Maker 5");
		expect(html).toContain("Maker 7");
		expect(html).toContain('aria-checked="true"');
		expect(html).toContain(messages.common.showMore + " (2)");
		expect(html).toContain(messages.plp.brandSearch);
		expect(html).toContain(messages.plp.clearAll);
	});

	it("follows the vehicle spec draft while withholding counts computed for other choices", () => {
		const specFilters = [
			{
				param: "colour",
				title: "Farba",
				options: [
					{ value: "black", label: "čierna", count: 123, selected: true },
					{ value: "silver", label: "strieborná", count: 456, selected: false },
				],
			},
		];
		const current = render({ query: "vehicle=1&colour=black", specFilters });
		expect(current).toContain(">123<");
		const draft = render({
			query: "vehicle=1&colour=silver",
			specFilters,
			hideSpecCounts: true,
			onNavigate: vi.fn(),
		});
		expect(draft).not.toContain(">123<");
		expect(draft).not.toContain(">456<");
		expect(draft.indexOf('aria-checked="true"')).toBeGreaterThan(draft.indexOf("čierna"));
		expect(draft.indexOf('aria-checked="true"')).toBeLessThan(draft.indexOf("strieborná"));
	});

	it("leaves a short shelf open without an unnecessary search or expansion control", () => {
		const html = render({ brands: [{ name: "Thule", slug: "thule", count: 12 }] });
		expect(html).toContain("Thule");
		expect(html).not.toContain(messages.common.showMore);
		expect(html).not.toContain('type="search"');
		expect(html).not.toContain(messages.plp.clearAll);
	});
});
