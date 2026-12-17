import { getLocaleFromChannel } from "@/config/locale";
import { categoriesFor } from "@/config/categories";
import { categorySegment, categoryUrlFor } from "@/config/category-routes";
import { getTranslations } from "next-intl/server";
import { CHANNEL_MAP, marketHref } from "@/lib/channel-map";
import { getMarketAssortment, offersCategory, offersFullRange } from "@/lib/market-assortment";
import { HeaderSearchField } from "./header-search-field";

/**
 * The header search: one wide field with its button inside the right edge.
 *
 * A plain GET form to the search page (`/{market}/search?query=…`), so it searches without
 * JavaScript and a crawler reads it as the search form it is. It was a server action until
 * 2026-11-07: every page of every market then carried a form whose target is an opaque action id
 * and a POST, which tells a crawler nothing and is a request the search page cannot be linked from.
 * The button is a real submit button — Enter was the only way to search before, which a pointer user
 * had to know.
 *
 * Whitespace alone is no query: `pattern` refuses it in the browser, as the action's own `trim()`
 * check used to, and the search page trims what it receives.
 */
export async function HeaderSearch({ channel }: { channel: string }) {
	const locale = getLocaleFromChannel(channel);
	const [t, tCommon, assortment] = await Promise.all([
		getTranslations({ locale, namespace: "nav" }),
		getTranslations({ locale, namespace: "common" }),
		getMarketAssortment(channel),
	]);

	// The same localized shelf names and destinations as the search page. The
	// header already needed the market assortment for the examples in the field.
	const shelves = categoriesFor("home")
		.filter(({ slug }) => offersCategory(assortment, slug))
		.map(({ slug, key }) => ({
			slug,
			key,
			label: t(key),
			aliases: [categorySegment(channel, slug)],
			href: marketHref(channel, categoryUrlFor(channel, slug)),
		}));
	return (
		<HeaderSearchField
			action={marketHref(channel, "/search")}
			channel={CHANNEL_MAP[channel]?.saleorSlug ?? channel}
			locale={locale}
			shelves={shelves}
			labels={{
				search: tCommon("search"),
				clear: tCommon("delete"),
				input: t("searchAriaLabel"),
				categories: t("categories"),
				products: t("products"),
				example: offersFullRange(assortment) ? t("searchPlaceholder") : t("searchPlaceholderRoofRacks"),
			}}
		/>
	);
}
