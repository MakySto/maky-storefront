"use client";

import { Fragment, useEffect, useState } from "react";
import clsx from "clsx";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Menu, Transition } from "@headlessui/react";
import { UserInfo } from "./components/user-info";
import { UserAvatar } from "./components/user-avatar";
import { type UserDetailsFragment } from "@/gql/graphql";
import { browserUserHint } from "@/lib/auth/browser-session";
import { useHydrating, useSessionWatch } from "@/lib/auth/session-navigation";
import { useLogout } from "@/ui/components/account/use-logout";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { headerActionClass, headerActionLabelClass } from "@/ui/components/header/header-action";

type Props = {
	user: UserDetailsFragment;
};

const itemClass = (active: boolean) =>
	clsx(
		active && "bg-surface-secondary text-text-primary",
		"text-text-secondary block rounded-2xs px-3 py-2 text-sm font-medium",
	);

export function UserMenu({ user, checkedAt }: Props & { checkedAt: number }) {
	const router = useRouter();
	const t = useTranslations("nav");
	const hydrating = useHydrating();
	// A cart response in a previously anonymous tab may already be obsolete
	// by the time it arrives. Never mount that menu, even for one frame.
	// Recheck once in place. The cart mutation must not run a second time.
	const [unverified] = useState(() => (!hydrating && browserUserHint() !== user.id ? checkedAt : null));
	const checking = unverified === checkedAt;
	useEffect(() => {
		if (checking) router.refresh();
	}, [checking, router]);

	if (checking) {
		return (
			<span className={headerActionClass} aria-hidden>
				<span className="bg-surface-muted h-8 w-8 rounded-full" />
				<span className={headerActionLabelClass}>{t("myAccount")}</span>
			</span>
		);
	}
	return <SignedInMenu user={user} />;
}

function SignedInMenu({ user }: Props) {
	const t = useTranslations("nav");
	const { channel } = useParams<{ channel: string }>();
	useSessionWatch(channel);
	const { triggerRef, signOut, pending, errorDialog } = useLogout(channel);

	return (
		<Menu as="div" className="relative">
			<Menu.Button ref={triggerRef} className={headerActionClass}>
				<UserAvatar user={user} />
				<span className={headerActionLabelClass}>{t("myAccount")}</span>
			</Menu.Button>
			{/* A modal can suspend the leave animation. Discard its menu before restoring focus. */}
			{!errorDialog && (
				<Transition
					as={Fragment}
					enter="transition ease-out duration-100"
					enterFrom="transform opacity-0 scale-95"
					enterTo="transform opacity-100 scale-100"
					leave="transition ease-in duration-75"
					leaveFrom="transform opacity-100 scale-100"
					leaveTo="transform opacity-0 scale-95"
				>
					<Menu.Items className="border-border-subtle bg-surface-card divide-border-subtle absolute right-0 z-[var(--z-dropdown)] mt-2 w-56 origin-top-right divide-y rounded-sm border text-start shadow-lg focus:outline-hidden">
						<UserInfo user={user} />
						<div className="flex flex-col p-1">
							<Menu.Item>
								{({ active }) => (
									<LinkWithChannel href="/account" className={itemClass(active)}>
										{t("myAccount")}
									</LinkWithChannel>
								)}
							</Menu.Item>
							<Menu.Item>
								{({ active }) => (
									<LinkWithChannel href="/account/orders" className={itemClass(active)}>
										{t("myOrders")}
									</LinkWithChannel>
								)}
							</Menu.Item>
						</div>
						<div className="flex flex-col p-1">
							<Menu.Item disabled={pending}>
								{({ active }) => (
									<button
										type="button"
										onClick={signOut}
										disabled={pending}
										className={clsx(itemClass(active), "w-full text-start")}
									>
										{t("logout")}
									</button>
								)}
							</Menu.Item>
						</div>
					</Menu.Items>
				</Transition>
			)}
			{errorDialog}
		</Menu>
	);
}
