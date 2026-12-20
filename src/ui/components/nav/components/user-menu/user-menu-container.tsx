import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { UserIcon } from "lucide-react";
import { UserMenu } from "./user-menu";
import { sessionCheckTime, storefrontUser } from "@/lib/auth/storefront-session";
import { SessionRenewal } from "@/ui/components/auth/session-renewal";
import { marketHref } from "@/lib/channel-map";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { headerActionClass, headerActionLabelClass } from "@/ui/components/header/header-action";

export async function UserMenuContainer({ channel }: { channel: string }) {
	const { state, user } = await storefrontUser();
	if (user) return <UserMenu key={user.id} user={user} checkedAt={sessionCheckTime()} />;

	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "nav" });
	const link = (
		<LinkWithChannel href={marketHref(channel, "/login")} className={headerActionClass}>
			<UserIcon className="h-5 w-5 lg:h-[1.375rem] lg:w-[1.375rem]" aria-hidden="true" />
			<span className={headerActionLabelClass}>{t("myAccount")}</span>
		</LinkWithChannel>
	);
	return state === "renew" ? <SessionRenewal serverTime={sessionCheckTime()}>{link}</SessionRenewal> : link;
}
