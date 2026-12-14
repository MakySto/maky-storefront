import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRightIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { getHeroShowcase, type HeroShowcase } from "@/lib/homepage/showcase";

/**
 * The translucent card floating over the hero photo: the product in the photo, its cut-out, its
 * name, its category and its price in this market, and a link.
 *
 * Light glass, as the approved hero draws it (second pass, 2026-09-24): the photo shows through
 * the card's SURFACE only — the words and the product sit on it fully opaque, so they read. The
 * cut-out is multiplied into the glass, so its white studio ground disappears; that is also why
 * there is no backdrop blur — a blurred backdrop isolates the card, and the cut-out's white
 * ground then stood on it as a box (seen in the preview, 2026-09-24). It says
 * "Na fotke" only when the photo comes from this product's own gallery (`showsProduct`); over an
 * illustration — the owner's banner from Payload — it says "Odporúčame" instead.
 *
 * Desktop only: on a phone the words fill the photo. A fault, or a market that does not sell the
 * product under its own name, leaves the card out and the hero whole.
 */
export async function HeroProductCard({
	params,
	productId,
	showsProduct,
}: {
	params: Promise<{ channel: string }>;
	/** The product of the market's hero photo (`HERO_SCENERY`). */
	productId: string;
	/** The hero photo is this product's own; otherwise the card only recommends it. */
	showsProduct: boolean;
}) {
	const { channel } = await params;

	let showcase: HeroShowcase | null = null;
	try {
		showcase = await getHeroShowcase(channel, productId);
	} catch (error) {
		console.warn(
			`[Homepage] hero card left out for ${channel}:`,
			error instanceof Error ? error.message : error,
		);
	}
	const product = showcase?.product;
	if (!product) return null;

	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "home" });

	return (
		<Link
			href={product.href}
			// A caption to the photo, not a second hero (owner, 2026-09-24/25): small and light — only
			// its ground is see-through (90 %: at 75 % the small grey caption fell under the contrast a reader needs, on a bright photo), the name and the price stay opaque — and low on the right,
			// below the roof box it names, so the box and most of the car stay in view at every
			// width. Two lines for the name at most (a `block` beside the clamp used to switch it
			// off, and the card ran to four), no category line: "Strešný box" is in the name.
			className="group bg-surface-card/90 text-text-primary hover:bg-surface-card/95 focus-visible:ring-text-inverse absolute right-6 bottom-36 hidden w-[21rem] items-center gap-3 rounded-sm border border-white/50 p-2 pr-3.5 shadow-xl transition-colors focus-visible:ring-2 focus-visible:outline-hidden lg:flex xl:right-8"
		>
			<span className="relative h-16 w-24 shrink-0">
				{product.image && (
					<Image src={product.image} alt="" fill sizes="96px" className="object-contain mix-blend-multiply" />
				)}
			</span>
			<span className="min-w-0 flex-1">
				<span className="text-text-primary block text-[0.6875rem] font-semibold tracking-[0.14em] uppercase">
					{showsProduct ? t("heroPhotoCaption") : t("heroRecommended")}
				</span>
				<span className="mt-0.5 line-clamp-2 text-sm leading-snug font-bold">{product.name}</span>
				{/* The price, and the arrow beside it rather than in a disc of its own: the name gets
				    that width, and fits its two lines. */}
				<span className="mt-1 flex items-center justify-between gap-2">
					{product.price && (
						<span className="text-base font-extrabold tracking-[-0.01em] tabular-nums">{product.price}</span>
					)}
					<ArrowRightIcon
						className="text-text-secondary ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
						strokeWidth={2.25}
						aria-hidden="true"
					/>
				</span>
			</span>
		</Link>
	);
}
