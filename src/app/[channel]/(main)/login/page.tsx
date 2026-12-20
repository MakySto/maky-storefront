import { Suspense } from "react";
import { type Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getLocaleFromChannel } from "@/config/locale";
import { formatPageTitle } from "@/config/brand";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { LoginForm } from "@/ui/components/login-form";
import { sessionCheckTime, storefrontUser } from "@/lib/auth/storefront-session";
import { SessionRenewal } from "@/ui/components/auth/session-renewal";
import { AuthProvider } from "@/lib/auth";
import { marketHref } from "@/lib/channel-map";

export async function generateMetadata(props: { params: Promise<{ channel: string }> }): Promise<Metadata> {
	const { channel } = await props.params;
	const t = await getTranslations({ locale: getLocaleFromChannel(channel), namespace: "account.meta" });
	return {
		// Was the English "Sign In" in every market until 2026-09-26.
		title: formatPageTitle(t("signInTitle")),
		description: t("signInDescription"),
		// See the note on the signup page: the robots.txt Disallow that used to hide
		// this had to be removed so the already-indexed junk URLs can be crawled and
		// dropped. noindex, follow replaces it.
		robots: { index: false, follow: true },
	};
}

type LoginProps = {
	params: Promise<{ channel: string }>;
	searchParams: Promise<{ email?: string; token?: string }>;
};

export default function LoginPage(props: LoginProps) {
	return (
		<Suspense fallback={<LoginSkeleton />}>
			<LoginContent {...props} />
		</Suspense>
	);
}

function LoginSkeleton() {
	return (
		<section className="mx-auto max-w-7xl p-8 pb-24">
			<div className="mx-auto my-16 w-full max-w-md">
				<div className="border-border bg-card rounded-lg border p-8 shadow-sm">
					<div className="mb-6 flex flex-col items-center gap-2">
						<div className="bg-secondary h-7 w-40 animate-pulse rounded" />
						<div className="bg-secondary h-4 w-56 animate-pulse rounded" />
					</div>
					<div className="space-y-4">
						<div className="space-y-1.5">
							<div className="bg-secondary h-4 w-24 animate-pulse rounded" />
							<div className="bg-secondary h-12 w-full animate-pulse rounded-md" />
						</div>
						<div className="space-y-1.5">
							<div className="bg-secondary h-4 w-16 animate-pulse rounded" />
							<div className="bg-secondary h-12 w-full animate-pulse rounded-md" />
						</div>
						<div className="flex justify-end">
							<div className="bg-secondary h-4 w-28 animate-pulse rounded" />
						</div>
						<div className="bg-foreground/10 h-12 w-full animate-pulse rounded-md" />
					</div>
				</div>
			</div>
		</section>
	);
}

async function LoginContent({ params, searchParams }: LoginProps) {
	const [{ channel }, query] = await Promise.all([params, searchParams]);
	const form = (
		<section className="mx-auto max-w-7xl p-8 pb-24">
			<AuthProvider>
				<LoginForm />
			</AuthProvider>
		</section>
	);
	// A session renewal must not redirect a password-reset link away from its form.
	if (query.email && query.token) return form;
	const { state, user, unavailable } = await storefrontUser();
	if (unavailable) return <AccountUnavailable />;
	if (user) redirect(marketHref(channel));
	return state === "renew" ? (
		<SessionRenewal
			serverTime={sessionCheckTime()}
			pending={<LoginSkeleton />}
			unavailable={<AccountUnavailable />}
		>
			{form}
		</SessionRenewal>
	) : (
		form
	);
}
