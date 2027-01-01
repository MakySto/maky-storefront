import { readFileSync } from "node:fs";
import path from "node:path";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CHANNEL_MAP, marketHref } from "@/lib/channel-map";
import { AddToCart } from "./add-to-cart";
import { PurchaseTrust } from "./purchase-trust";
import { SetParts } from "./set-parts";
import { StickyBar } from "./sticky-bar";
import { VariantSectionDynamic } from "./variant-section-dynamic";

/**
 * What the product page hands the purchase block, for a product the shop shows but cannot sell in the market.
 *
 * The page used to pass the sentence "not available to order" down as the availability line, and the block
 * said it again twice (owner, 2026-10-08, a car fridge in the United States). Now the page hands the block
 * where to ask for a quote, and no availability line, and leaves out the two things that only make sense
 * beside a buy button: the sticky bar and the strip of purchase assurances. A product that can be ordered is
 * handed none of this.
 */

const load = (locale: string): Record<string, unknown> =>
	JSON.parse(readFileSync(path.join(process.cwd(), `src/i18n/messages/${locale}.json`), "utf8")) as Record<
		string,
		unknown
	>;

vi.mock("next-intl/server", () => ({
	getTranslations: async (options: { locale: string; namespace?: string }) =>
		createTranslator({
			locale: options.locale,
			messages: load(options.locale) as never,
			namespace: options.namespace as never,
		}),
}));
// Neither is part of what is asked here, and both reach for the request (cookies) or the server (actions).
vi.mock("@/ui/components/plp/actions", () => ({ addVariantToCart: vi.fn() }));
vi.mock("@/ui/components/fitment/pdp-compatibility", () => ({ PdpCompatibility: () => null }));

type Product = Parameters<typeof VariantSectionDynamic>[0]["product"];

const NAME = "PRO-USER CoolZ 83 l";
const REFERENCE = `${NAME} (TK20410)`;
/** The slug and the code, so that the visitor is not asked for them again. */
const DETAILS = "&slug=pro-user-coolz-83-l&code=TK20410";

const gross = { gross: { amount: 549, currency: "USD" } };

/** A product as the page's query returns it, with only what the section reads. */
const productOf = (options: { purchasable: boolean; variantName?: string; ean?: string }): Product =>
	({
		id: "UHJvZHVjdDox",
		name: NAME,
		slug: "pro-user-coolz-83-l",
		isAvailableForPurchase: options.purchasable,
		category: { name: "Car fridges" },
		attributes: [],
		pricing: { priceRange: { start: gross, stop: gross } },
		variants: [
			{
				id: "UHJvZHVjdFZhcmlhbnQ6MQ==",
				name: options.variantName ?? "TK20410",
				ean: options.ean,
				// The internal identifier: it must never reach a link a visitor can read.
				sku: `${options.variantName ?? "TK20410"}|CFMP-B-NOR-57acce2f8ef56b-000000`,
				quantityAvailable: 50,
				trackInventory: true,
				metafield: null,
				selectionAttributes: [],
				nonSelectionAttributes: [],
				pricing: { price: gross, priceUndiscounted: gross },
			},
		],
	}) as unknown as Product;

function* walk(node: ReactNode): Generator<ReactElement> {
	if (Array.isArray(node)) {
		for (const child of node) yield* walk(child as ReactNode);
		return;
	}
	if (!isValidElement(node)) return;
	yield node;
	yield* walk((node.props as { children?: ReactNode }).children);
}

const section = async (channel: string, product: Product, hasDocuments = false): Promise<ReactNode> =>
	VariantSectionDynamic({ product, channel, searchParams: Promise.resolve({}), hasDocuments });

const elementsOf = (tree: ReactNode, type: unknown): ReactElement[] =>
	[...walk(tree)].filter((element) => element.type === type);

/** The words the server section itself renders, excluding props passed to other components. */
const textOf = (node: unknown): string => {
	if (Array.isArray(node)) return node.map(textOf).join("");
	if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
	return typeof node === "string" ? node : "";
};

describe("product codes and downloads beside the title", () => {
	it.each([
		["091021682252", "GTIN"],
		["10614141000415", "GTIN"],
		["96385074", "EAN"],
		["8717809204103", "EAN"],
	])("shows the declared %s once, including any leading zero", async (ean, label) => {
		const product = productOf({ purchasable: true, variantName: "TH978100", ean });
		const text = textOf(await section(CHANNEL_MAP.sk.saleorSlug, product));
		expect(text).toContain("SKU: TH978100");
		expect(text).toContain(`${label}: ${ean}`);
		expect(text.split(ean)).toHaveLength(2);
	});

	it("prints a shared SKU and GTIN only once", async () => {
		const ean = "091021682252";
		const product = productOf({ purchasable: true, variantName: ean, ean });
		const text = textOf(await section(CHANNEL_MAP.sk.saleorSlug, product));
		expect(text).toContain(`SKU / GTIN: ${ean}`);
		expect(text.split(ean)).toHaveLength(2);
	});

	it("never infers a GTIN from the product code or description when the declared code is invalid", async () => {
		const product = productOf({ purchasable: true, variantName: "091021682252", ean: "091021682253" });
		product.description = "EAN výrobcu: 8717809204103";
		const text = textOf(await section(CHANNEL_MAP.sk.saleorSlug, product));
		expect(text).toContain("SKU: 091021682252");
		expect(text).not.toMatch(/GTIN|EAN|8717809204103|091021682253/);
	});

	it("keeps the EAN of a part separate from the set’s own code", async () => {
		const product = productOf({ purchasable: true, variantName: "N21220|N20001" });
		product.variants![0].componentEans = JSON.stringify([
			{ code: "N21220", ean: "8034057212200", role: "kit" },
		]);
		const tree = await section(CHANNEL_MAP.sk.saleorSlug, product);
		expect(textOf(tree)).toContain("SKU: N21220|N20001");
		expect(textOf(tree)).not.toContain("8034057212200");
		expect(elementsOf(tree, SetParts)).toHaveLength(1);
	});

	it("links once to the documents section in the channel language, only when it exists", async () => {
		const product = productOf({ purchasable: true });
		const links = (tree: ReactNode) =>
			elementsOf(tree, "a").filter((a) => (a.props as { href: string }).href === "#product-documents");
		for (const { saleorSlug, locale } of Object.values(CHANNEL_MAP)) {
			const shown = links(await section(saleorSlug, product, true));
			expect(shown, locale).toHaveLength(1);
			const messages = load(locale).product as { content: { navDocuments: string } };
			expect(textOf(shown[0]), locale).toBe(messages.content.navDocuments);
			expect(links(await section(saleorSlug, product)), locale).toHaveLength(0);
		}
	});
});

type PurchaseProps = {
	price: string;
	quoteHref?: string;
	disabled?: boolean;
	disabledReason?: string;
	availability?: ReactNode;
};
const purchaseProps = (tree: ReactNode): PurchaseProps => {
	const [block, ...rest] = elementsOf(tree, AddToCart);
	expect(rest, "one purchase block").toHaveLength(0);
	return (block as ReactElement<PurchaseProps>).props;
};

describe("a product that cannot be ordered in the market", () => {
	it("is handed a quote link to its market's contact page, with its name and public code", async () => {
		for (const [market, row] of Object.entries(CHANNEL_MAP)) {
			const tree = await section(row.saleorSlug, productOf({ purchasable: false }));
			const props = purchaseProps(tree);
			expect(props.quoteHref, market).toBe(
				`${marketHref(market, "/kontakt")}#quote=${encodeURIComponent(REFERENCE)}${DETAILS}`,
			);
			expect(props.disabled, market).toBe(true);
			expect(props.disabledReason, market).toBe("unavailable");
		}
	});

	it("is handed no availability line, so that the sentence is said once, by the block", async () => {
		const props = purchaseProps(await section(CHANNEL_MAP.us.saleorSlug, productOf({ purchasable: false })));
		expect(props.availability).toBeUndefined();
	});

	it("leaves out the sticky bar and the purchase assurances, which belong beside a buy button", async () => {
		const tree = await section(CHANNEL_MAP.us.saleorSlug, productOf({ purchasable: false }));
		expect(elementsOf(tree, StickyBar)).toHaveLength(0);
		expect(elementsOf(tree, PurchaseTrust)).toHaveLength(0);
	});

	it("never puts the internal identifier into the link", async () => {
		const props = purchaseProps(await section(CHANNEL_MAP.us.saleorSlug, productOf({ purchasable: false })));
		expect(props.quoteHref).not.toMatch(/CFMP/i);
		expect(decodeURIComponent(props.quoteHref ?? "")).not.toContain("|");
	});

	it("names the product alone where the variant's name is not a code", async () => {
		// "Black" is a label, not a code: `publicProductCode` shows nothing for it, and so does the link.
		const props = purchaseProps(
			await section(CHANNEL_MAP.us.saleorSlug, productOf({ purchasable: false, variantName: "Black" })),
		);
		expect(props.quoteHref).toBe(`/us/contact#quote=${encodeURIComponent(NAME)}&slug=pro-user-coolz-83-l`);
	});
});

describe("a product that can be ordered", () => {
	it("is handed no quote link, and keeps its availability line, sticky bar and assurances", async () => {
		const tree = await section(CHANNEL_MAP.us.saleorSlug, productOf({ purchasable: true }));
		const props = purchaseProps(tree);
		expect(props.quoteHref).toBeUndefined();
		expect(props.disabled).toBe(false);
		expect(props.disabledReason).toBeUndefined();
		expect(props.availability).toBeDefined();
		expect(elementsOf(tree, StickyBar)).toHaveLength(1);
		expect(elementsOf(tree, PurchaseTrust)).toHaveLength(1);
	});
});

it("localizes a zero price consistently in the purchase panel and sticky button", async () => {
	for (const { saleorSlug, locale } of Object.values(CHANNEL_MAP)) {
		const product = productOf({ purchasable: true });
		const pricing = product.variants![0].pricing!;
		pricing.price = { ...pricing.price!, gross: { ...pricing.price!.gross, amount: 0 } };
		const tree = await section(saleorSlug, product);
		const label = (load(locale).common as { free: string }).free;
		expect(purchaseProps(tree).price, locale).toBe(label);
		const [sticky] = elementsOf(tree, StickyBar);
		expect((sticky.props as { price: string }).price, locale).toBe(label);
	}
});
