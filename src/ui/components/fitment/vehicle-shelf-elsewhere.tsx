import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { ArrowRight, Car } from "lucide-react";

import { getLocaleFromChannel } from "@/config/locale";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { ProductGrid } from "@/ui/components/plp/product-grid";
import type { ProductCardData } from "@/ui/components/plp/product-card";
import type { ItemList } from "@/ui/components/plp/item-list-measurement";

/**
 * The car's own sets on a sub-shelf that holds none of them (Thule, Menabo …): read from the family's shelf and
 * listed right here, under the line that says where they come from (`VehicleListingFilter`, `other-shelf`).
 *
 * A shopper who picked a maker and a car used to meet a panel with one button and no products. The sets are
 * known and on sale one shelf up, so the page shows them; the button only remains for the rest of the list
 * when there are more than one page of them.
 */
export async function VehicleShelfElsewhere({
	channel,
	products,
	total,
	familyName,
	familyPath,
	itemList,
}: {
	channel: string;
	products: ProductCardData[];
	/** How many of the car's sets the family's shelf holds in all. */
	total: number;
	familyName: string;
	/** Channel-relative path of the family's shelf, where the whole list is. */
	familyPath: string;
	itemList?: ItemList | null;
}) {
	if (products.length === 0) return null;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "fitment" });
	return (
		<section
			aria-label={familyName}
			data-testid="vehicle-shelf-elsewhere"
			className="max-w-page mx-auto w-full px-4 pt-6 pb-16 sm:px-6 lg:px-8"
		>
			<ProductGrid products={products} columns="full" list={itemList ?? null} />
			{total > products.length ? (
				<div className="mt-8 flex justify-center">
					<LinkWithChannel
						href={familyPath}
						className="border-border-strong text-text-primary hover:border-brand hover:text-brand focus-visible:ring-ring inline-flex h-12 items-center justify-center gap-2 rounded-xs border bg-transparent px-6 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
					>
						{t("listingOtherShelfAll", { count: total, category: familyName })}
						<ArrowRight className="h-4 w-4" aria-hidden="true" />
					</LinkWithChannel>
				</div>
			) : null}
		</section>
	);
}

/**
 * One line for a car that also has sets on the van shelf ("Strešné nosiče a koše na dodávky"), on the other shelves
 * of the family. It names the shelf by its own name and says nothing of what the sets are: whether a van's set is
 * a basket or bars is the shelf's and the cards' to say.
 */
export async function VanShelfHint({
	channel,
	vehicleLabel,
	category,
	count,
	href,
}: {
	channel: string;
	vehicleLabel: string | null;
	category: string;
	count: number;
	/** Market-prefixed URL of the van shelf (the chip's own). */
	href: string;
}) {
	if (count <= 0) return null;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "fitment" });
	return (
		<div
			data-testid="van-shelf-hint"
			className="border-border-subtle bg-surface-card mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-sm border p-3 shadow-xs sm:p-4"
		>
			<span className="bg-status-info-bg text-status-info flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
				<Car className="h-4 w-4" aria-hidden="true" />
			</span>
			<p className="text-text-primary min-w-[12rem] flex-1 text-sm">
				{t("listingVanShelfBody", { vehicle: vehicleLabel ?? "", category })}
			</p>
			<Link
				href={href}
				className="text-text-link hover:text-text-link-hover inline-flex items-center gap-1.5 text-sm font-semibold underline decoration-1 underline-offset-2"
			>
				{t("listingVanShelfAction", { count })}
				<ArrowRight className="h-4 w-4" aria-hidden="true" />
			</Link>
		</div>
	);
}
