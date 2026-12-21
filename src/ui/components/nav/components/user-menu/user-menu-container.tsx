import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { UserIcon, UserSearch } from "lucide-react";
import { UserMenu } from "./user-menu";
import { sessionCheckTime, storefrontUser } from "@/lib/auth/storefront-session";
import { SessionRenewal } from "@/ui/components/auth/session-renewal";
import { marketHref } from "@/lib/channel-map";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { headerActionClass, headerActionLabelClass } from "@/ui/components/header/header-action";

export async function UserMenuContainer({ channel }: { channel: string }) {
	const { state, user, unavailable } = await storefrontUser();
	if (user) return <UserMenu key={user.id} user={user} checkedAt={sessionCheckTime()} />;

	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "nav" });
	const iconClass = "h-5 w-5 lg:h-[1.375rem] lg:w-[1.375rem]";
	const label = <span className={headerActionLabelClass}>{t("myAccount")}</span>;
	const link = (
		<LinkWithChannel href={marketHref(channel, "/login")} className={headerActionClass}>
			<UserIcon className={iconClass} aria-hidden="true" />
			{label}
		</LinkWithChannel>
	);
	if (!unavailable && state !== "renew") return link;

	// An upstream failure says nothing about identity. Recheck on an explicit
	// visit to the account, without prefetching or reusing a cached account page.
	const session = await getTranslations({ locale, namespace: "account.session" });
	const accountHref = marketHref(channel, "/account");
	const retry = (
		<a href={accountHref} className={headerActionClass} title={session("unavailable")}>
			<UserSearch className={iconClass} aria-hidden="true" />
			{label}
			<span className="sr-only"> {session("unavailable")}</span>
		</a>
	);
	if (unavailable) return retry;

	const pending = (
		<a href={accountHref} className={headerActionClass} aria-busy="true">
			<UserIcon className={iconClass} aria-hidden="true" />
			{label}
		</a>
	);
	return (
		<SessionRenewal serverTime={sessionCheckTime()} pending={pending} unavailable={retry}>
			{link}
		</SessionRenewal>
	);
}
