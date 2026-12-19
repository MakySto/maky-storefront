import { type ComponentProps, type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import messages from "@/i18n/messages/sk-SK.json";
import { ProductCard, type ProductCardData } from "./product-card";

vi.mock("./actions", () => ({ addListingItemToCartAction: vi.fn() }));

const card: ProductCardData = {
	id: "epos-2",
	name: "Thule Epos 2 – skladací nosič pre dva bicykle",
	brand: "THULE",
	slug: "thule-epos-2",
	href: "/sk/thule-epos-2",
	channel: "sk-eur",
	isPurchasable: true,
	price: 849,
	currency: "EUR",
	image: "",
};

// createElement supplies children as its third argument.
const Provider = NextIntlClientProvider as ComponentType<
	Omit<ComponentProps<typeof NextIntlClientProvider>, "children">
>;

function renderCard(overrides: Partial<ProductCardData> = {}) {
	return renderToStaticMarkup(
		createElement(
			Provider,
			{ locale: "sk-SK", timeZone: "UTC", messages },
			createElement(ProductCard, { product: { ...card, ...overrides }, purchase: "button" }),
		),
	);
}

const heading = (html: string) => html.match(/<h2.*?<\/h2>/s)?.[0] ?? "";
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

describe("category card selection cues", () => {
	it("keeps a leading manufacturer inside the product link, once and in the original spelling", () => {
		const html = renderCard();
		expect(heading(html)).toContain(">Thule </span>");
		expect(text(heading(html))).toBe(card.name);
		expect(text(html).match(/thule/gi)).toHaveLength(1);
	});

	it("does not split a similar model or guess a manufacturer when it is missing", () => {
		for (const brand of ["Pro", null]) {
			const html = renderCard({ brand, name: "Pro-USER Diamant" });
			expect(text(heading(html))).toBe("Pro-USER Diamant");
			expect(heading(html)).not.toContain(">Pro </span>");
		}
	});

	it("keeps a chain's exact type, maker, measure and size with just one SKU", () => {
		const html = renderCard({
			name: "Snehové reťaze DAC Blue ICE 9 mm, veľkosť MIS.100 – D1738",
			brand: "DAC",
			category: { id: "c1", slug: "snehove-retaze", name: "Snehové reťaze" },
			productCode: "D1738",
		});
		expect(heading(html)).toContain(">Snehové reťaze DAC </span>");
		expect(heading(html)).toContain("Blue ICE 9\u00a0mm, veľkosť MIS.100");
		expect(text(html).match(/D1738/g)).toHaveLength(1);
		expect(html).not.toContain("card-tyre-fit");
	});

	it("keeps an embedded code once but still labels a different catalogue code", () => {
		const name = "Adaptér Peruzzo PZ-859 pre nosič bicykla";
		const html = renderCard({ name, brand: "Peruzzo", productCode: "PZ-859" });
		expect(text(html).match(/PZ-859/g)).toHaveLength(1);
		expect(text(heading(html))).toBe(name);
		const other = renderCard({ name: "Adaptér Peruzzo PZ-859B", brand: "Peruzzo", productCode: "PZ-859" });
		expect(text(other)).toContain("SKU: PZ-859");
	});

	it("uses the supplied type and labelled values without repeating the short note", () => {
		const html = renderCard({
			name: "Epos 2",
			category: { id: "c1", slug: "nosice-bicyklov", name: "Nosiče bicyklov" },
			specs: [{ key: "cfm:attribute:bike_capacity", label: "Počet bicyklov", value: "2" }],
			note: "Počet bicyklov: 2",
		});
		expect(text(html)).toContain("THULE");
		expect(text(html)).toContain("Nosiče bicyklov");
		expect(text(html).match(/Počet bicyklov/g)).toHaveLength(1);
		expect(html).toMatch(/<dd[^>]*>2<\/dd>/);
	});

	it("only strikes out a price that really was higher, even when another variant is on sale", () => {
		for (const compareAtPrice of [null, 0, 800, 849]) {
			expect(renderCard({ badge: "sale", compareAtPrice })).not.toContain("line-through");
		}
		const html = renderCard({ badge: "sale", compareAtPrice: 899 });
		expect(html).toContain("text-price-sale");
		expect(html).toMatch(/line-through[^>]*>899/);
		expect(html).toContain(messages.common.sale);
	});

	it("makes no stock or fit claim for incomplete catalogue data", () => {
		const html = renderCard({ quantityAvailable: 50, trackInventory: false });
		expect(html).not.toContain(messages.common.inStock);
		expect(html).not.toContain(messages.common.onDemandShort);
		expect(html).not.toContain("card-vehicle");
		expect(html).not.toContain("card-tyre-fit");
		expect(html).not.toContain("<form");
	});
});
