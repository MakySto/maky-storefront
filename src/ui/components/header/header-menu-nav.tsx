import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { visibleNavLinks } from "@/lib/cms/availability";
import { ALL_CATEGORIES_NAV, HEADER_UTILITY_NAV, marketNavHref } from "./header.config";
import { MenuDestination } from "./menu-destination";

/** The phone drawer shows the full catalogue, including categories missing from a narrow desktop row. */
export async function HeaderMenuNav({ channel }: { channel: string }) {
	const locale = getLocaleFromChannel(channel);
	const [t, tAccount, categories, links] = await Promise.all([
		getTranslations({ locale, namespace: "nav" }),
		getTranslations({ locale, namespace: "account" }),
		visibleNavLinks(channel, ALL_CATEGORIES_NAV),
		visibleNavLinks(channel, HEADER_UTILITY_NAV),
	]);

	const destination = (item: (typeof categories)[number]) => (
		<li key={item.key}>
			<MenuDestination itemKey={item.key} href={marketNavHref(channel, item.href)} label={t(item.key)} />
		</li>
	);

	return (
		<nav aria-label={tAccount("primaryNavigation")}>
			<h2 className="text-text-primary flex items-center gap-3 text-xl font-extrabold tracking-tight">
				<span className="bg-brand h-0.5 w-7 rounded-full" aria-hidden />
				{t("categories")}
			</h2>
			<ul className="divide-border-subtle -mx-2 mt-3 divide-y">{categories.map(destination)}</ul>
			{links.length > 0 && (
				<ul className="border-border-default bg-surface-primary mt-4 grid auto-cols-fr grid-flow-col gap-1 rounded-md border p-1">
					{links.map(destination)}
				</ul>
			)}
		</nav>
	);
}
