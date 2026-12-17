import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowUpRightIcon } from "lucide-react";
import { getLocaleFromChannel } from "@/config/locale";
import { getHeroShowcase, type HeroShowcase } from "@/lib/homepage/showcase";

/** A small product link on the photograph. Only the product's own gallery shot gets a
 * "shown here" caption. An owner's illustration gets a recommendation instead. */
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
			className="group bg-scrim/65 text-text-inverse hover:bg-scrim/90 focus-visible:ring-text-inverse absolute right-8 bottom-4 hidden max-w-[42%] items-center gap-4 rounded-md border border-white/25 px-4 py-3 backdrop-blur-md transition-colors focus-visible:ring-2 lg:flex"
		>
			<span className="min-w-0">
				<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<span className="text-copper-200 text-[0.6875rem] font-bold tracking-[0.14em] uppercase">
						{showsProduct ? t("heroPhotoCaption") : t("heroRecommended")}
					</span>
					{product.price && <span className="text-sm font-bold tabular-nums">{product.price}</span>}
				</span>
				<span className="mt-0.5 line-clamp-2 text-sm leading-snug font-semibold">{product.name}</span>
			</span>
			<ArrowUpRightIcon
				className="size-5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
				aria-hidden
			/>
		</Link>
	);
}
