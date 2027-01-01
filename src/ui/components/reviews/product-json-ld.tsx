import { Suspense } from "react";
import { type buildProductJsonLd } from "@/lib/seo";
import { type ProductJsonLdOptions } from "@/lib/seo/product-jsonld-options";
import { reviewsMarket } from "@/lib/reviews/markets";
import { numbersOf } from "@/lib/reviews/numbers";
import { firstReviews } from "@/lib/reviews/public";
import { marketWith } from "@/lib/reviews/settings";
import { withRating } from "@/lib/reviews/structured";
import { variantSubject } from "@/lib/reviews/subject";
import { withinDeadline } from "@/ui/components/fitment/within-deadline";

type JsonLd = NonNullable<ReturnType<typeof buildProductJsonLd>>;

/** The markup is worth more on time than with stars: past this it goes out without them. */
const WAIT_MS = 1_500;

const Script = ({ jsonLd }: { jsonLd: JsonLd }) => (
	<script
		type="application/ld+json"
		// "<" as an escape, so a text from the catalogue can never close the element.
		dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replaceAll("<", "\\u003c") }}
	/>
);

/**
 * The one product entity of the page. Where ratings exist it waits a moment for the numbers the page shows,
 * in a boundary of its own; everywhere else it is printed at once, as it always was.
 */
export function ProductJsonLd({
	channel,
	jsonLd,
	variants,
	variantId,
	position,
}: {
	channel: string;
	jsonLd: JsonLd;
	variants: NonNullable<ProductJsonLdOptions["variants"]>;
	variantId: string | undefined;
	/** Where the variant stands among the variants of the product. */
	position: number;
}) {
	if (!variantId || position < 0 || !reviewsMarket(channel)) return <Script jsonLd={jsonLd} />;
	return (
		<Suspense fallback={null}>
			<Rated
				channel={channel}
				jsonLd={jsonLd}
				variants={variants}
				variantId={variantId}
				position={position}
			/>
		</Suspense>
	);
}

async function Rated({
	channel,
	jsonLd,
	variants,
	variantId,
	position,
}: Parameters<typeof ProductJsonLd>[0] & { variantId: string }) {
	const summary = await withinDeadline(visibleSummary(channel, variantId), WAIT_MS).catch(() => null);
	return <Script jsonLd={(summary && withRating(jsonLd, variants, position, summary)) || jsonLd} />;
}

/** The numbers printed under the name of the product, from the same read. */
async function visibleSummary(channel: string, variantId: string) {
	const market = await marketWith(channel, "seo");
	if (!market || !(await marketWith(channel, "reading"))) return null;
	const subject = variantSubject(variantId);
	const numbers = await numbersOf(market.code, subject, null);
	if (!numbers?.own.ratingCount) return null;
	const list = await firstReviews(market, subject);
	return list.status === "ok" ? list.value.summary : null;
}
