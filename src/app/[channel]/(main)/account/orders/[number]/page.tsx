import { ReloadAccount } from "@/ui/components/account/reload-account";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { TyreChoiceLine } from "@/ui/components/cart/tyre-choice-line";
import { formatDate, getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { isContactFormServable } from "@/lib/contact/servable";
import { ContactForm } from "@/ui/components/contact/contact-form";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MapPin, CreditCard } from "lucide-react";
import { OrderByNumberDocument } from "@/gql/graphql";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { formatMoney } from "@/lib/utils";
import { productPath } from "@/lib/product-url";
import { accountOrderLineDisplay } from "@/lib/account-order-line-display";
import { companyInfo } from "@/config/company";
import { marketHref, REVERSE_MAP } from "@/lib/channel-map";
import { newSubmissionId } from "@/lib/forms/payload-forms-client";
import { formatOrderNumber } from "@/lib/order-number";
import { toOwnedOrder } from "@/lib/withdrawal/account-orders";
import { servesCases } from "@/lib/withdrawal/case/service";
import { withdrawalExperience } from "@/lib/withdrawal/contract";
import { historicalOrderLineName } from "@/lib/withdrawal/order-line-name";
import { withdrawalPrefill } from "@/lib/withdrawal/prefill";
import { servesOnlineFunction } from "@/lib/withdrawal/servable";
import { OrderCases } from "@/ui/components/withdrawal/case/order-cases";
import { OrderWithdrawalLink, OrderWithdrawalSection } from "@/ui/components/withdrawal/order-withdrawal";
import { OnlineNotice } from "@/ui/components/withdrawal/notice/online-notice";
import { WithdrawalForm } from "@/ui/components/withdrawal/withdrawal-form";
import { OrderTimeline } from "@/ui/components/account/order-timeline";
import { OrderStatusBadge } from "@/ui/components/account/order-status-badge";
import { type AddressDetailsFragment } from "@/gql/graphql";
import { cityLine } from "@/lib/address-city-line";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { REVIEW_ROUTES } from "@/lib/reviews/routes";
import { marketWith } from "@/lib/reviews/settings";
import { accountReadOptions } from "../../account-read";
import { getCurrentUser } from "../../get-current-user";
import {
	loadWithdrawalOrderAction,
	loadWithdrawalOrderChoicesAction,
	submitWithdrawalAction,
} from "../../../odstupenie-od-zmluvy/actions";

type Props = {
	// `channel` too: money is formatted in the market's locale, not the store default.
	params: Promise<{ channel: string; number: string }>;
};

const WITHDRAWAL_PATH = "/odstupenie-od-zmluvy";

export default async function OrderDetailPage({ params }: Props) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const { channel, number } = await params;
	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "account" });

	if (!/^[1-9]\d{0,8}$/.test(number)) notFound();

	// One order, asked for by its number. The page used to read the first 100 and search them, so the
	// 101st was "not found". Saleor scopes `me.orders` to the session, so another customer's number
	// comes back empty, exactly like one that does not exist.
	const result = await executeAuthenticatedGraphQL(OrderByNumberDocument, {
		// The market's exact language code, so names read in the language of the page, not Slovak.
		variables: { number: Number(number), languageCode: getLocaleConfigByLocale(locale).graphqlLanguageCode },
		...accountReadOptions(),
	});

	const orders = result.ok ? result.data.me?.orders?.edges : null;
	if (!Array.isArray(orders)) return <AccountUnavailable reason="orders" />;
	const order = orders.find(({ node }) => node.number === number)?.node;

	if (!order) {
		notFound();
	}

	const servesWithdrawal = servesOnlineFunction(channel) && order.channel.slug === channel;
	const user = servesWithdrawal ? await getCurrentUser() : null;
	const ctaClass =
		"border-border-default bg-surface-card text-text-primary hover:bg-surface-muted focus-visible:ring-focus-ring inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none";
	const withdrawalLink = servesWithdrawal ? (
		<OrderWithdrawalLink className={ctaClass}>{t("withdrawal.cta")}</OrderWithdrawalLink>
	) : (
		<LinkWithChannel href={WITHDRAWAL_PATH} className={ctaClass}>
			{t("withdrawal.cta")}
		</LinkWithChannel>
	);

	const contactUser = isContactFormServable(REVERSE_MAP[channel]) ? await getCurrentUser() : null;
	const itemCount = order.lines.reduce((sum, l) => sum + l.quantity, 0);
	const reviews = await marketWith(channel, "submissions");
	// Only goods that left the shop. Whether they may be rated is decided on the page the link opens.
	const shipped = new Set(
		order.fulfillments
			.filter(({ status }) => status === "FULFILLED")
			.flatMap(({ lines }) => (lines ?? []).map(({ orderLine }) => orderLine?.id)),
	);

	const header = (
		<div className="flex flex-wrap items-start justify-between gap-4">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{formatOrderNumber(order.number)}</h1>
				<p className="text-muted-foreground mt-1 text-sm">
					{t("order.placedOn", { date: formatDate(new Date(order.created), locale) })}
				</p>
			</div>
			<div className="flex flex-wrap items-center gap-3">
				<OrderStatusBadge locale={locale} status={order.status} statusDisplay={order.statusDisplay} />
				{/* Next to the number and the state, because it is about this order. Where the online
					    function is served, the form opens on this page with this order. Everywhere else it is
					    the market's own withdrawal page, whose reviewed text says what applies there. */}
				{withdrawalLink}
			</div>
		</div>
	);

	const detail = (
		<div className="grid gap-6 lg:grid-cols-[1fr_320px]">
			<div className="space-y-6">
				<div className="rounded-xl border">
					<div className="border-b px-5 py-4">
						<h2 className="text-sm font-semibold">{t("order.items", { count: itemCount })}</h2>
					</div>
					<div className="divide-y">
						{order.lines.map((line) => {
							// The purchase, not today's catalogue: a deleted variant stays on the order it was
							// bought in, and the amount is what the order charged for the line.
							const display = line.variant ? accountOrderLineDisplay(line, line.variant) : null;
							const recorded = historicalOrderLineName(line);
							const productName = display?.productName ?? recorded.productName;
							const variantName = display ? display.variantName : recorded.variantName;
							const lineTotal = line.totalPrice?.gross;
							return (
								<div key={line.id} className="flex items-center gap-4 px-5 py-4" data-line={line.id}>
									{line.thumbnail && (
										<div className="bg-secondary/30 h-16 w-16 shrink-0 overflow-hidden rounded-lg border">
											<ResilientProductImage
												src={line.thumbnail.url}
												alt={line.thumbnail.alt ?? ""}
												width={128}
												height={128}
												className="h-full w-full object-contain"
											/>
										</div>
									)}
									<div className="min-w-0 flex-1">
										{display ? (
											<LinkWithChannel
												href={productPath(display.productSlug)}
												className="text-sm font-medium hover:underline"
											>
												{productName}
											</LinkWithChannel>
										) : (
											<p className="text-sm font-medium">{productName}</p>
										)}
										{variantName && <p className="text-muted-foreground text-[13px]">{variantName}</p>}
										<TyreChoiceLine metadata={line.metadata} className="mt-0.5 text-[13px]" />
										<p className="text-muted-foreground text-[13px]">
											{t("order.quantity", { quantity: line.quantity })}
										</p>
										{reviews && shipped.has(line.id) && (
											<LinkWithChannel
												href={`${REVIEW_ROUTES.accountOrder(order.number)}?line=${encodeURIComponent(
													line.id,
												)}`}
												className="text-text-link hover:text-text-link-hover focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xs text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
											>
												{reviews.copy.account.orderButton}
												<span className="sr-only">: {productName}</span>
											</LinkWithChannel>
										)}
									</div>
									{lineTotal && (
										<span className="text-sm font-medium tabular-nums">
											{formatMoney(lineTotal.amount, lineTotal.currency, locale)}
										</span>
									)}
								</div>
							);
						})}
					</div>

					<div className="border-t px-5 py-4">
						<dl className="space-y-2 text-sm">
							<div className="flex justify-between">
								<dt className="text-muted-foreground">{t("order.subtotal")}</dt>
								<dd className="tabular-nums">
									{formatMoney(order.subtotal.gross.amount, order.subtotal.gross.currency, locale)}
								</dd>
							</div>
							<div className="flex justify-between">
								<dt className="text-muted-foreground">{t("order.shipping")}</dt>
								{/* The amount, also when it is 0 — never a "free shipping" word (CLAUDE.md §6, §9). */}
								<dd className="tabular-nums">
									{formatMoney(order.shippingPrice.gross.amount, order.shippingPrice.gross.currency, locale)}
								</dd>
							</div>
							<div className="flex justify-between border-t pt-2 font-semibold">
								<dt>{t("order.total")}</dt>
								<dd className="tabular-nums">
									{formatMoney(order.total.gross.amount, order.total.gross.currency, locale)}
								</dd>
							</div>
							{/* Below the total, because it is part of it: every amount above is gross. */}
							{order.total.tax.amount > 0 && (
								<div className="flex justify-between">
									<dt className="text-muted-foreground">{t("order.taxIncluded")}</dt>
									<dd className="text-muted-foreground tabular-nums">
										{formatMoney(order.total.tax.amount, order.total.tax.currency, locale)}
									</dd>
								</div>
							)}
						</dl>
					</div>
				</div>

				<OrderTimeline order={order} locale={locale} />

				{/* Only the Slovak text states the periods, because only it is approved copy.
					    Every other market's text just points to its withdrawal page, where the
					    market's own reviewed legal text says what applies (src/lib/legal/locale.ts);
					    until 2026-09-26 all twelve markets got the Slovak sentence. */}
				<div className="rounded-xl border p-5">
					<h2 className="text-sm font-semibold">{t("withdrawal.title")}</h2>
					<p className="text-muted-foreground mt-1 mb-3 text-[13px]">{t("withdrawal.body")}</p>
					{withdrawalLink}
				</div>
			</div>

			<div className="space-y-4">
				{order.shippingAddress && (
					<OrderAddress title={t("order.shippingAddress")} address={order.shippingAddress} />
				)}
				{order.billingAddress && (
					<OrderAddress title={t("order.billingAddress")} address={order.billingAddress} />
				)}

				{order.isPaid && (
					<div className="rounded-xl border px-5 py-4">
						<h3 className="mb-3 text-sm font-semibold">{t("order.payment")}</h3>
						<div className="flex items-center gap-3">
							<CreditCard className="text-muted-foreground h-4 w-4" />
							<span className="text-sm">{t(paymentLabelKey(order.paymentStatus))}</span>
						</div>
					</div>
				)}

				{/* `/kontakt` — this pointed at `/contact`, a 404, until 2026-09-26. */}
				<LinkWithChannel
					href="/kontakt"
					className="hover:bg-secondary/50 block w-full rounded-xl border px-5 py-3 text-center text-sm font-medium transition-colors"
				>
					{t("order.help")}
				</LinkWithChannel>
			</div>
		</div>
	);

	return (
		<div className="space-y-6">
			{header}
			{servesCases(channel) && order.channel.slug === channel ? (
				<OrderCases
					channel={channel}
					orderId={order.id}
					contact={{
						email: companyInfo.email,
						postalAddress: `${companyInfo.legalName}, ${companyInfo.returnAddress}`,
					}}
				/>
			) : null}
			{contactUser && (
				<ContactForm
					channel={channel}
					context={{
						kind: "order",
						order: formatOrderNumber(order.number),
						name: [contactUser.firstName, contactUser.lastName].filter(Boolean).join(" "),
						email: contactUser.email,
					}}
				/>
			)}
			{servesWithdrawal ? (
				<OrderWithdrawalSection
					title={t("withdrawal.title")}
					form={
						withdrawalExperience() === "returns-v3" ? (
							<OnlineNotice
								channel={channel}
								prefill={user && withdrawalPrefill(user)}
								entryOrder={toOwnedOrder(order)}
							/>
						) : (
							<WithdrawalForm
								submissionId={newSubmissionId()}
								action={submitWithdrawalAction.bind(null, channel)}
								prefill={user && withdrawalPrefill(user)}
								entryOrder={toOwnedOrder(order)}
								orders={[]}
								loadOrder={loadWithdrawalOrderAction.bind(null, channel)}
								loadOrders={loadWithdrawalOrderChoicesAction.bind(null, channel)}
								alternatives={{ email: companyInfo.email, postalAddress: companyInfo.returnAddress }}
								modelFormHref={marketHref(channel, `${WITHDRAWAL_PATH}/vzorovy-formular`)}
							/>
						)
					}
				>
					{detail}
				</OrderWithdrawalSection>
			) : (
				detail
			)}
		</div>
	);
}

/**
 * The block is only shown for a paid order, so anything not refunded reads as paid. Saleor's raw
 * value (e.g. "PARTIALLY_REFUNDED") was printed as it is until 2026-09-26.
 */
function paymentLabelKey(status: string): string {
	switch (status) {
		case "FULLY_REFUNDED":
			return "order.refunded";
		case "PARTIALLY_REFUNDED":
			return "order.partiallyRefunded";
		default:
			return "order.paid";
	}
}

function OrderAddress({ title, address }: { title: string; address: AddressDetailsFragment }) {
	return (
		<div className="rounded-xl border px-5 py-4">
			<h3 className="mb-3 text-sm font-semibold">{title}</h3>
			<div className="flex gap-3">
				<MapPin className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
				<div className="text-sm leading-relaxed">
					<p className="font-medium">
						{address.firstName} {address.lastName}
					</p>
					<p className="text-muted-foreground">{address.streetAddress1}</p>
					{address.streetAddress2 && <p className="text-muted-foreground">{address.streetAddress2}</p>}
					<p className="text-muted-foreground">{cityLine(address)}</p>
					<p className="text-muted-foreground">{address.country.country}</p>
				</div>
			</div>
		</div>
	);
}
