import { companyInfo } from "@/config/company";
import { marketHref } from "@/lib/channel-map";
import { servesCases } from "@/lib/withdrawal/case/service";
import { findUnsettledAttempt } from "@/lib/withdrawal/notice/attempt-store";
import { readNoticeSession } from "@/lib/withdrawal/notice/session";
import { NoticeForm, type NoticeFormProps } from "./notice-form";

/** The form of the `returns-v3` notice, the same on the public page and on an order. */
export async function OnlineNotice({
	channel,
	...form
}: { channel: string } & Pick<
	NoticeFormProps,
	"prefill" | "entryOrder" | "orders" | "nextOrders" | "accepting"
>) {
	// An order's detail is about that order. An attempt from elsewhere is offered on the public page.
	const session = form.entryOrder ? null : await readNoticeSession(channel);
	const unsettled = session
		? await findUnsettledAttempt(session.browser, session.user, channel).catch(() => null)
		: null;
	return (
		<NoticeForm
			{...form}
			unsettled={unsettled?.submissionId ?? null}
			channel={channel}
			statusHref={servesCases(channel) ? marketHref(channel, "/odstupenie-od-zmluvy/stav") : null}
			links={{
				email: companyInfo.email,
				postalAddress: `${companyInfo.legalName}, ${companyInfo.returnAddress}`,
				modelFormHref: marketHref(channel, "/odstupenie-od-zmluvy/vzorovy-formular"),
				complaintHref: marketHref(channel, "/reklamacie-a-vratenie"),
				privacyHref: marketHref(channel, "/ochrana-osobnych-udajov"),
			}}
		/>
	);
}
