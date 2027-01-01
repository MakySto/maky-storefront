import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALE_MAP } from "@/config/locale";

/** The order page as a customer reads it: the purchase the order recorded, each fact once. */

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
const load = (locale: string) =>
	JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")) as Record<string, never>;

vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL: query }));
vi.mock("@/lib/auth/storefront-session", () => ({ storefrontSession: async () => "active" }));
vi.mock("next-intl/server", () => ({
	getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
		createTranslator({ locale, messages: load(locale), namespace: namespace as never }),
}));
vi.mock("@/ui/atoms/link-with-channel", () => ({
	LinkWithChannel: ({ href, children }: { href: string; children: ReactNode }) =>
		createElement("a", { href }, children),
}));
vi.mock("@/ui/components/ui/resilient-product-image", () => ({
	ResilientProductImage: ({ src }: { src: string }) => createElement("img", { src }),
}));
vi.mock("@/ui/components/cart/tyre-choice-line", () => ({ TyreChoiceLine: () => null }));

const EUR = (amount: number) => ({ amount, currency: "EUR" });
const address = {
	firstName: "Jana",
	lastName: "Nováková",
	companyName: "",
	streetAddress1: "Hlavná 1",
	streetAddress2: "",
	city: "Žilina",
	postalCode: "01001",
	countryArea: "",
	country: { code: "SK", country: "Slovakia" },
};
const line = {
	id: "line-1",
	quantity: 1,
	productName: "Snehové reťaze – N16105",
	variantName: "N16105",
	productSku: "N16105",
	productVariantId: "variant-1",
	translatedProductName: "",
	translatedVariantName: "",
	metadata: [],
	totalPrice: { gross: EUR(87.9) },
	variant: {
		id: "variant-1",
		name: "N16105",
		translation: null,
		product: { id: "p", name: "Premenované reťaze", slug: "retaze-n16105", translation: null },
	},
};
const ORDER = {
	id: "order-1",
	channel: { slug: "sk-eur" },
	number: "111",
	created: "2026-11-20T10:00:00Z",
	status: "UNCONFIRMED",
	statusDisplay: "Unconfirmed",
	origin: "CHECKOUT",
	paymentStatus: "NOT_CHARGED",
	isPaid: false,
	chargeStatus: "NONE",
	authorizeStatus: "NONE",
	totalBalance: EUR(-94.89),
	shippingMethodName: "Doručenie na adresu, platba na dobierku",
	deliveryMethod: { translation: null, metadata: [{ key: "maky_cod_for", value: "m" }] },
	shippingAddress: address,
	billingAddress: { ...address, id: "other-id" },
	subtotal: { gross: EUR(87.9) },
	shippingPrice: { gross: EUR(6.99) },
	total: { gross: EUR(94.89), tax: EUR(17.75) },
	lines: [line],
	fulfillments: [],
};

async function page(order: object, channel = "sk-eur") {
	query.mockResolvedValue({ ok: true, data: { me: { orders: { edges: [{ node: order }] } } } });
	const { default: OrderDetailPage } = await import("./page");
	const element = await OrderDetailPage({ params: Promise.resolve({ channel, number: "111" }) });
	const { prelude } = await prerender(element);
	const html = await new Response(prelude as unknown as BodyInit).text();
	return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}
const count = (text: string, part: string) => text.split(part).length - 1;

beforeEach(() => query.mockReset());

describe("the order in the account", () => {
	it("says each fact once: the code, the address, the country in the market's language", async () => {
		const { html, text } = await page(ORDER);
		expect(count(text, "N16105")).toBe(1);
		expect(count(text, "Hlavná 1")).toBe(1);
		expect(text).toContain("Dodacia a fakturačná adresa");
		expect(text).toContain("Slovensko");
		expect(text).not.toContain("Slovakia");
		expect(html).toContain('href="/account/orders"');
	});

	it("says how it is delivered and paid, and what happens next", async () => {
		const { text } = await page(ORDER);
		expect(text).toContain("Doručenie na adresu, platba na dobierku");
		expect(text).toMatch(/Dobierka: sumu 94,89\s€ zaplatíte pri prevzatí zásielky\./);
		expect(text).toContain("Objednávku sme prijali.");
	});

	it("keeps the name and the price of the purchase, whatever the catalogue says today", async () => {
		const { text } = await page(ORDER);
		expect(text).toContain("Snehové reťaze – N16105");
		expect(text).not.toContain("Premenované reťaze");
		expect(text).toMatch(/87,90\s€/);
	});

	it("keeps a line whose product is no longer sold, without a link", async () => {
		const { html, text } = await page({ ...ORDER, lines: [{ ...line, variant: null }] });
		expect(text).toContain("Snehové reťaze – N16105");
		expect(html).not.toContain("retaze-n16105");
	});

	it("shows the variant's photo, else the product's, and never one CFM has hidden", async () => {
		const photo = (id: string, hidden = "") => ({
			id,
			url: `https://cdn.maky.store/thumbnails/products/${id}_256.webp`,
			alt: "",
			type: "IMAGE",
			metadata: [{ key: "cfm_hidden_at", value: hidden }],
		});
		const HIDDEN_PHOTO = photo("new", "2027-01-15T09:30:00Z");
		const images = async (variant: { id: string }[], product: object[]) => {
			const { html } = await page({
				...ORDER,
				lines: [
					{
						...line,
						variant: {
							...line.variant,
							media: variant.map(({ id }) => ({ id })),
							product: { ...line.variant.product, media: product },
						},
					},
				],
			});
			return [...html.matchAll(/<img src="[^"]*\/(\w+)_256\.webp"/g)].map(([, id]) => id);
		};
		const [first, own] = [photo("first"), photo("own")];
		expect(await images([own], [first, own])).toEqual(["own"]);
		expect(await images([HIDDEN_PHOTO, own], [HIDDEN_PHOTO, first, own])).toEqual(["own"]);
		// The photograph assigned last is the one that stands first in the gallery.
		expect(await images([own, first], [first, own])).toEqual(["first"]);
		expect(await images([HIDDEN_PHOTO], [HIDDEN_PHOTO, photo("first")])).toEqual(["first"]);
		expect(await images([HIDDEN_PHOTO], [HIDDEN_PHOTO])).toEqual([]);
	});

	it("shows both addresses when they differ", async () => {
		const { text } = await page({
			...ORDER,
			billingAddress: { ...address, companyName: "Skúšobná s. r. o." },
		});
		expect(text).toContain("Dodacia adresa");
		expect(text).toContain("Fakturačná adresa");
		expect(text).toContain("Skúšobná s. r. o.");
	});

	it("links the parcel to its carrier", async () => {
		const { html } = await page({
			...ORDER,
			status: "FULFILLED",
			fulfillments: [
				{ id: "f", status: "FULFILLED", created: ORDER.created, trackingNumber: "ZB123456789SK", lines: [] },
			],
		});
		expect(html).toContain('href="https://tandt.posta.sk/zasielky/ZB123456789SK"');
	});

	it("opens the withdrawal for this very order, or the market's own page where there is no form", async () => {
		const slovak = await page(ORDER);
		expect(slovak.html).toContain('href="#odstupenie"');
		expect(slovak.html).not.toContain('href="/odstupenie-od-zmluvy"');

		const german = await page({ ...ORDER, channel: { slug: "de-eur" } }, "de-eur");
		expect(german.html).toContain('href="/odstupenie-od-zmluvy"');
		expect(german.html).not.toContain('href="#odstupenie"');
	});

	it.each(Object.keys(LOCALE_MAP))("has every word in %s", async (locale) => {
		const messages = load(locale) as unknown as { account: { statusNote: Record<string, string> } };
		const { REVERSE_MAP } = await import("@/lib/channel-map");
		const { getLocaleFromChannel } = await import("@/config/locale");
		const channel = Object.keys(REVERSE_MAP).find((slug) => getLocaleFromChannel(slug) === locale);
		const { text } = await page(ORDER, channel);
		expect(text).toContain(messages.account.statusNote.unconfirmed);
		expect(text).not.toMatch(/\b(account|checkout|order|statusNote|confirmation|timeline)\.[a-zA-Z]+/);
	});
});
