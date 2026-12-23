import { type ReactNode, Suspense } from "react";
import { type Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { formatPageTitle } from "@/config/brand";
import { sessionCheckTime } from "@/lib/auth/storefront-session";
import { SessionRenewal } from "@/ui/components/auth/session-renewal";
import { AuthProvider } from "@/lib/auth";
import { LoginForm } from "@/ui/components/login-form";
import { AccountNav } from "@/ui/components/account/account-nav";
import { AccountSkeleton } from "@/ui/components/account/account-skeleton";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { AccountProvider } from "@/ui/components/account/account-context";
import { reviewsMarket } from "@/lib/reviews/markets";
import { getAccountProfile } from "./get-current-user";

export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "account.meta" });
	return {
		// Was the English "My Account" in every market until 2026-09-26.
		title: formatPageTitle(t("accountTitle")),
		// Applies to the whole /account subtree — overview, orders, addresses and
		// settings — none of which override `robots`. See the cart page for why this
		// is noindex rather than a robots.txt Disallow.
		robots: { index: false, follow: true },
	};
}

export default function AccountLayout({
	children,
	params,
}: {
	children: ReactNode;
	params: Promise<{ channel: string }>;
}) {
	return (
		<Suspense fallback={<AccountSkeleton />}>
			<AccountShell params={params}>{children}</AccountShell>
		</Suspense>
	);
}

/**
 * The sign-in form needs the Saleor auth provider: `LoginMode` calls `useSaleorAuthContext()`,
 * which throws outside it. /login wraps the form; this shell did not, so every signed-out visit to
 * /account or /account/orders — and any visit with an expired session — ended in Next's English
 * "This page couldn't load" (seen on production 2026-09-23).
 */
function SignIn() {
	return (
		<AuthProvider>
			<LoginForm />
		</AuthProvider>
	);
}

async function AccountShell({
	children,
	params,
}: {
	children: ReactNode;
	params: Promise<{ channel: string }>;
}) {
	const { state, user } = await getAccountProfile();
	if (state === "renew") {
		return (
			<SessionRenewal
				serverTime={sessionCheckTime()}
				pending={<AccountSkeleton />}
				unavailable={<AccountUnavailable />}
			>
				<SignIn />
			</SessionRenewal>
		);
	}

	if (state === "guest") return <SignIn />;
	if (!user) return <AccountUnavailable />;

	// Not only while something is switched on: this is also the way back to one's own words.
	const reviews = reviewsMarket((await params).channel);

	return (
		<AccountProvider user={user}>
			<div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
				<div className="flex flex-col gap-8 md:flex-row">
					<aside className="shrink-0 md:min-h-[60vh] md:w-52">
						<AccountNav reviewsLabel={reviews?.copy.account.nav ?? null} />
					</aside>
					<div className="min-w-0 flex-1">{children}</div>
				</div>
			</div>
		</AccountProvider>
	);
}
