import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { reviewsCopy } from "@/lib/reviews/copy";
import samples from "@/lib/reviews/contract/reviews-v1/fixtures/public.reviews.json";
import { type PublicReview } from "@/lib/reviews/contract/types.generated";
import { ReviewEntry } from "./review-entry";

vi.mock("./post-actions", () => ({ PostActions: () => null }));

const [sample] = samples.response.reviews as unknown as PublicReview[];
const print = (over: Partial<PublicReview>) =>
	renderToStaticMarkup(
		<ReviewEntry
			review={{ ...sample!, ...over }}
			channel="sk"
			copy={reviewsCopy("sk-SK")!}
			context="own"
			sameVariant
		/>,
	);

describe("one review", () => {
	it("says that a translation is a machine's and offers the original", () => {
		const html = print({ language: "hu", text: "Jó.", translation: "Dobré." });
		expect(html).toContain('lang="sk-SK"');
		expect(html).toContain("Dobré.");
		expect(html).toContain("Automatický preklad");
		expect(html).toContain("Zobraziť originál");
	});

	it("prints an original as text, never as markup", () => {
		const html = print({ language: "sk", text: '<img src=x onerror="alert(1)">', translation: null });
		expect(html).toContain("&lt;img src=x");
		expect(html).not.toContain("<img src=x");
		expect(html).not.toContain("Automatický preklad");
	});
});
