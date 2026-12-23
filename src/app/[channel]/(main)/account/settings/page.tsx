import { ReloadAccount } from "@/ui/components/account/reload-account";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { formatDate, getLocaleFromChannel } from "@/config/locale";
import { getTranslations } from "next-intl/server";
import { Mail, Calendar } from "lucide-react";
import { EditNameForm } from "@/ui/components/account/edit-name-form";
import { ChangePasswordForm } from "@/ui/components/account/change-password-form";
import { DeleteAccountSection } from "@/ui/components/account/delete-account-section";
import { getCurrentUser } from "../get-current-user";

export default async function AccountSettingsPage({
	params,
}: {
	// The market segment is in the route, and the page needs it: a translation asked for
	// without a locale is answered in Slovak whenever the request locale is out of scope.
	params: Promise<{ channel: string }>;
}) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const locale = getLocaleFromChannel((await params).channel);
	const t = await getTranslations({ locale, namespace: "account" });
	const user = await getCurrentUser();
	if (!user) return <AccountUnavailable />;

	// In the market's language: this was pinned to "en-US" until 2026-09-26.
	const memberSince = formatDate(new Date(user.dateJoined), locale, {
		dateStyle: undefined,
		month: "long",
		year: "numeric",
	});

	return (
		<div className="space-y-8">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{t("settings")}</h1>
				<p className="text-muted-foreground mt-1 text-sm">{t("manageSettings")}</p>
			</div>

			<div className="divide-border-default border-border-default divide-y rounded-lg border">
				<div className="p-4 sm:p-6">
					<div className="flex items-center justify-between">
						<div>
							<p className="text-muted-foreground text-sm">{t("email")}</p>
							<div className="flex items-center gap-2">
								<Mail className="text-muted-foreground h-4 w-4" />
								<p className="font-medium">{user.email}</p>
							</div>
						</div>
					</div>
				</div>

				<div className="p-4 sm:p-6">
					<EditNameForm firstName={user.firstName} lastName={user.lastName} />
				</div>

				<div className="p-4 sm:p-6">
					<ChangePasswordForm />
				</div>

				<div className="p-4 sm:p-6">
					<div className="text-muted-foreground flex items-center gap-2 text-sm">
						<Calendar className="h-4 w-4" />
						<span>{t("profile.memberSince", { date: memberSince })}</span>
					</div>
				</div>
			</div>

			<div className="border-destructive/20 rounded-lg border p-4 sm:p-6">
				<DeleteAccountSection />
			</div>
		</div>
	);
}
