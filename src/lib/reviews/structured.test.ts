import { describe, expect, it } from "vitest";
import { type Summary } from "./contract/types.generated";
import { ratingWords } from "./labels";
import { reviewsCopy } from "./copy";
import { withRating } from "./structured";

type Input = Parameters<typeof withRating>;

const summary = (stars1to5: number[]) =>
	({ stars1to5, ratingCount: stars1to5.reduce((sum, votes) => sum + votes, 0) }) as unknown as Summary;
const votes = summary([0, 0, 1, 1, 2]);
const variant = (price: unknown = { amount: 199, currency: "EUR" }) => ({ price });
const rate = (jsonLd: unknown, variants: unknown[], position: number, of = votes) =>
	withRating(jsonLd as Input[0], variants as Input[1], position, of) as unknown as Record<string, unknown>;
const rating = {
	"@type": "AggregateRating",
	ratingValue: "4.3",
	ratingCount: 4,
	bestRating: 5,
	worstRating: 1,
};

describe("stars in structured data", () => {
	it("say the number the page shows, with every vote counted", () => {
		const single = rate({ "@type": "Product", name: "A" }, [variant()], 0);
		expect(single.aggregateRating).toEqual(rating);
		expect(ratingWords(votes.stars1to5, reviewsCopy("sk-SK")!)).toMatchObject({ count: 4, mean: "4,3" });
	});

	it("stand on the one variant they belong to, also when another one has no price", () => {
		const group = { "@type": "ProductGroup", hasVariant: [{ sku: "A" }, { sku: "C" }] };
		const rated = rate(group, [variant(), variant(null), variant()], 2);
		expect(rated).not.toHaveProperty("aggregateRating");
		expect(rated.hasVariant).toEqual([{ sku: "A" }, { sku: "C", aggregateRating: rating }]);
		expect(group.hasVariant).toEqual([{ sku: "A" }, { sku: "C" }]);
	});

	it("are left out without votes and when it is not certain whose they are", () => {
		const plain = { "@type": "Product", name: "A" };
		expect(rate(plain, [variant()], 0, summary([0, 0, 0, 0, 0]))).toBe(plain);
		expect(rate(plain, [variant(), variant()], 1)).toBe(plain);
		const group = { "@type": "ProductGroup", hasVariant: [{ sku: "A" }] };
		expect(rate(group, [variant(), variant(null)], 1)).toBe(group);
		expect(rate(group, [variant()], 5)).toBe(group);
	});
});
