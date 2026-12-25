import { type Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { formatPageTitle } from "@/config/brand";
import { companyInfo } from "@/config/company";
import { marketHref } from "@/lib/channel-map";
import { legalLocaleFor } from "@/lib/legal/locale";
import { servesCases } from "@/lib/withdrawal/case/service";
import { LegalPage } from "@/ui/components/legal/legal-page";
import { RouteLoading } from "@/ui/components/route-loading";
import { CaseStatus, SwitchedOff } from "@/ui/components/withdrawal/case/case-status";

/**
 * `/sk/odstupenie-od-zmluvy/stav` — what happens with one accepted withdrawal.
 *
 * The page itself knows nothing about any case. The browser asks for one with the key from an
 * e-mail, so this HTML is the same for everybody. Slovak only, like the online function; a switched
 * off status explains itself, because links to it are already in people's mailboxes.
 */
const TITLE = "Stav odstúpenia od zmluvy";

export const metadata: Metadata = {
	title: formatPageTitle(TITLE),
	robots: { index: false, follow: false },
	referrer: "no-referrer",
};

export default function Page(props: { params: Promise<{ channel: string }> }) {
	return (
		<Suspense fallback={<RouteLoading />}>
			<StatusPage {...props} />
		</Suspense>
	);
}

async function StatusPage(props: { params: Promise<{ channel: string }> }) {
	// The switch is read for every request, not once for all of them during the build.
	await connection();
	const { channel } = await props.params;
	const noticeHref = marketHref(channel, "/odstupenie-od-zmluvy");
	// The market switch leads here too. The other markets have no online status, only their own page.
	if (legalLocaleFor(channel) !== "sk") redirect(noticeHref);

	const contact = {
		email: companyInfo.email,
		postalAddress: `${companyInfo.legalName}, ${companyInfo.returnAddress}`,
	};
	return (
		<LegalPage title={TITLE}>
			<div className="not-prose">
				{servesCases(channel) ? (
					<CaseStatus channel={channel} contact={contact} noticeHref={noticeHref} />
				) : (
					<SwitchedOff contact={contact} noticeHref={noticeHref} />
				)}
			</div>
		</LegalPage>
	);
}
