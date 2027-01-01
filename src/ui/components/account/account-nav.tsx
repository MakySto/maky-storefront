"use client";

import { usePathname, useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { LayoutGrid, Receipt, MapPin, MessageSquareText, Settings, LogOut } from "lucide-react";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { cn } from "@/lib/utils";
import { useSessionWatch } from "@/lib/auth/session-navigation";
import { useLogout } from "@/ui/components/account/use-logout";
import { useAccountUser } from "@/ui/components/account/account-context";
import { accountRoutes } from "@/ui/components/account/routes";
import { marketHref } from "@/lib/channel-map";

/** `label` is a key in the `account` messages. */
const navItems: ReadonlyArray<{
	href: string;
	label: string;
	icon: typeof LayoutGrid;
	exact?: boolean;
}> = [
	{ href: accountRoutes.overview, label: "menu.overview", icon: LayoutGrid, exact: true },
	{ href: accountRoutes.orders, label: "menu.orders", icon: Receipt },
	{ href: accountRoutes.addresses, label: "addresses", icon: MapPin },
	{ href: accountRoutes.settings, label: "settings", icon: Settings },
];

/** `reviewsLabel` is set only where ratings and questions are switched on; their words are not in the messages. */
export function AccountNav({ reviewsLabel = null }: { reviewsLabel?: string | null }) {
	const user = useAccountUser();
	const t = useTranslations("account");
	const tAuth = useTranslations("checkout.contactSection");
	const pathname = usePathname();
	const { channel } = useParams<{ channel: string }>();
	// The header menu is absent when its own read of the customer failed, and this shell can still
	// hold the customer's data, so it watches for a change of session itself.
	useSessionWatch(channel, true);
	const { triggerRef, signOut, pending, errorDialog } = useLogout(channel);

	const channelPrefix = marketHref(channel);

	const isActive = (href: string, exact?: boolean) => {
		const accountPath = pathname.startsWith(channelPrefix) ? pathname.slice(channelPrefix.length) : pathname;
		if (exact) return accountPath === href;
		return accountPath.startsWith(href);
	};

	const initials =
		user.firstName && user.lastName
			? `${user.firstName[0]}${user.lastName[0]}`
			: user.email.slice(0, 2).toUpperCase();

	const items = navItems.map((item) => ({ ...item, text: t(item.label) }));
	if (reviewsLabel) {
		items.splice(2, 0, {
			href: accountRoutes.reviews,
			label: "reviews",
			icon: MessageSquareText,
			text: reviewsLabel,
		});
	}

	return (
		<div className="grid grid-cols-[1fr_auto] items-center gap-x-3 md:flex md:flex-col md:items-stretch">
			<LinkWithChannel
				href="/"
				className="text-muted-foreground hover:text-foreground mb-4 inline-flex min-h-11 items-center gap-1.5 text-[13px] transition-colors md:mb-8 md:min-h-0"
			>
				<span className="text-base leading-none">&lsaquo;</span>
				{t("menu.backToStore")}
			</LinkWithChannel>

			<div className="mb-8 hidden md:block">
				{user.avatar ? (
					<Image
						src={user.avatar.url}
						alt={user.avatar.alt ?? ""}
						width={44}
						height={44}
						className="mb-3 h-11 w-11 rounded-full"
					/>
				) : (
					<div className="bg-foreground text-background mb-3 flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold">
						{initials}
					</div>
				)}
				<p className="leading-tight font-semibold">
					{user.firstName} {user.lastName}
				</p>
				<p className="text-muted-foreground mt-0.5 text-sm">{user.email}</p>
			</div>

			<nav
				aria-label={t("meta.accountTitle")}
				className="col-span-2 row-start-2 flex gap-1 overflow-x-auto md:flex-col md:gap-0.5"
			>
				{items.map(({ href, text, icon: Icon, exact }) => {
					const active = isActive(href, exact);
					return (
						<LinkWithChannel
							key={href}
							href={href}
							className={cn(
								"flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors",
								"whitespace-nowrap",
								active
									? "bg-foreground text-background"
									: "text-muted-foreground hover:bg-secondary hover:text-foreground",
							)}
						>
							<Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2 : 1.75} />
							{text}
						</LinkWithChannel>
					);
				})}
			</nav>

			<div className="col-start-2 row-start-1 mb-4 md:mt-auto md:mb-0 md:pt-10">
				<button
					ref={triggerRef}
					type="button"
					onClick={signOut}
					disabled={pending}
					className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-1.5 py-2 text-[13px] font-medium transition-colors md:gap-3 md:px-3.5 md:text-sm"
				>
					<LogOut aria-hidden className="size-4 md:size-[18px]" strokeWidth={1.75} />
					{tAuth("signOut")}
				</button>
				{errorDialog}
			</div>
		</div>
	);
}
