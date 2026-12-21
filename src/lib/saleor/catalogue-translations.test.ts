import { getOperationAST, parse, print, visit } from "graphql";
import { afterEach, expect, it, vi } from "vitest";
import * as documents from "@/gql/graphql";
import { getLocaleConfigByLocale } from "@/config/locale";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { __forgetCategoryOutcome, readCategoryOutcome } from "@/lib/listing/category-outcome";
import { getProductOutcome } from "./product-outcome";

const execute = vi.hoisted(() => vi.fn());
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL: execute }));
vi.mock("next/cache", () => ({ cacheTag: vi.fn(), cacheLife: vi.fn() }));

afterEach(() => {
	__forgetCategoryOutcome();
	execute.mockReset();
});

// Inspect the generated documents, including their shared card and variant fragments.
// Callers that don't opt in must still receive translations.
it.each([
	"ProductDetails",
	"CategoryOverview",
	"ProductListByCategoryGrouped",
	"ProductListByCategory",
	"ProductList",
	"ProductListPaginated",
	"ProductListByCollection",
	"HomeHeroProduct",
	"HomepageShelf",
	"MerchantFeedProducts",
	"SearchProducts",
	"SearchProductsByIds",
	"WishlistProducts",
] as const)("%s keeps translations by default and skips only translation fields", (name) => {
	const ast = parse(documents[`${name}Document`].toString(), { noLocation: true });
	const option = getOperationAST(ast)?.variableDefinitions?.find(
		(v) => v.variable.name.value === "skipTranslations",
	);
	expect(option && print(option)).toBe("$skipTranslations: Boolean = false");
	let guarded = 0;
	visit(ast, {
		Field(node) {
			const skip = node.directives?.find((d) => d.name.value === "skip");
			if (skip) {
				expect(node.name.value).toBe("translation");
				expect(print(skip)).toBe("@skip(if: $skipTranslations)");
				guarded++;
			}
			// Feed and collection also have independent translations outside the shared fragments.
			if (
				node.name.value === "translation" &&
				name !== "MerchantFeedProducts" &&
				name !== "ProductListByCollection"
			)
				expect(skip).toBeDefined();
		},
	});
	expect(guarded).toBeGreaterThan(0);
});

const base = {
	name: "Nosič",
	slug: "nosic",
	description: "Popis",
	seoTitle: "Názov",
	seoDescription: "SEO popis",
};
const abroad = {
	name: "Rack",
	slug: "rack",
	description: "Description",
	seoTitle: "Title",
	seoDescription: "SEO description",
};

it.each(Object.values(CHANNEL_MAP))(
	"$locale asks for its own SEO copy, including on a slug retry",
	async ({ saleorSlug: channel, locale }) => {
		const source = channel === "sk-eur";
		const lang = getLocaleConfigByLocale(locale).graphqlLanguageCode;
		const expected = source ? base : abroad;
		const resource = source ? base : { ...base, translation: abroad };
		for (const entity of ["product", "category"] as const) {
			execute.mockReset();
			if (!source) execute.mockResolvedValueOnce({ ok: true, data: { [entity]: null } });
			execute.mockResolvedValueOnce({ ok: true, data: { [entity]: resource } });
			const result =
				entity === "product"
					? await getProductOutcome(expected.slug, channel)
					: await readCategoryOutcome(expected.slug, channel, locale);
			expect(result).toMatchObject({ status: "found", resource: expected });
			const variables = execute.mock.calls.map(([, options]) => options.variables);
			expect(variables.map((v) => v.slugLang)).toEqual(source ? [null] : [null, lang]);
			for (const v of variables) expect(v).toMatchObject({ channel, lang, skipTranslations: source });
		}
	},
);

it("does not publish the source text abroad when translated SEO copy is incomplete", async () => {
	const incomplete = { ...base, translation: { ...abroad, seoDescription: " " } };
	execute.mockResolvedValue({ ok: true, data: { product: incomplete, category: incomplete } });
	expect((await getProductOutcome(base.slug, "ca-cad")).status).toBe("not-found");
	expect((await readCategoryOutcome(base.slug, "ca-cad", "en-CA")).status).toBe("not-found");
});
