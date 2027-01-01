import { ReloadAccount } from "@/ui/components/account/reload-account";
import { AccountUnavailable } from "@/ui/components/account/account-unavailable";
import { TyreChoiceLine } from "@/ui/components/cart/tyre-choice-line";
import { formatDate, getLocaleConfigByLocale, getLocaleFromChannel } from "@/config/locale";
import { REVERSE_MAP } from "@/lib/channel-map";
import { isContactFormServable } from "@/lib/contact/servable";
import { formatOrderNumber } from "@/lib/order-number";
import { ContactForm } from "@/ui/components/contact/contact-form";
import { getCurrentUser } from "../../get-current-user";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChevronLeft, CreditCard, MapPin, Truck } from "lucide-react";
import { OrderByNumberDocument } from "@/gql/graphql";
import { storefrontSession } from "@/lib/auth/storefront-session";
import { executeAuthenticatedGraphQL } from "@/lib/graphql";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { formatMoney } from "@/lib/utils";
import { productPath } from "@/lib/product-url";
import { accountOrderLineDisplay } from "@/lib/account-order-line-display";
import { OrderTimeline } from "@/ui/components/account/order-timeline";
import { OrderStatusBadge } from "@/ui/components/account/order-status-badge";
import { OrderStatus, type AddressDetailsFragment } from "@/gql/graphql";
import { accountRoutes } from "@/ui/components/account/routes";
import { cityLine } from "@/lib/address-city-line";
import { linePhoto } from "@/lib/product-photos";
import { localizeCountryName } from "@/checkout/lib/utils/locale";
import {
	accountOrderPayment,
	orderDeliveryName,
	orderLineLabels,
	sameAddress,
	type AccountOrderPayment,
} from "@/lib/account-order-view";
import { ResilientProductImage } from "@/ui/components/ui/resilient-product-image";
import { accountReadOptions } from "../../account-read";

type Props = {
	// `channel` too: money is formatted in the market's locale, not the store default.
	params: Promise<{ channel: string; number: string }>;
};

/** What happens next, for the states in which something still does. Keys in the `account` messages. */
const statusNoteKey: Partial<Record<OrderStatus, string>> = {
	[OrderStatus.Unconfirmed]: "statusNote.unconfirmed",
	[OrderStatus.Unfulfilled]: "statusNote.unfulfilled",
	[OrderStatus.PartiallyFulfilled]: "statusNote.partiallyFulfilled",
	[OrderStatus.Fulfilled]: "statusNote.fulfilled",
};

export default async function OrderDetailPage({ params }: Props) {
	if ((await storefrontSession()) !== "active") return <ReloadAccount />;
	const { channel, number } = await params;
	const locale = getLocaleFromChannel(channel);
	const t = await getTranslations({ locale, namespace: "account" });

	// Saleor's `me.orders` doesn't support filtering by number (UserOrdersArgs
	// only has pagination args). We fetch a page and find client-side. This covers
	// the vast majority of customers; a dedicated `orderByToken` query would be
	// more efficient if order counts grow large.
	const result = await executeAuthenticatedGraphQL(OrderByNumberDocument, {
		// The market's exact language code, so names read in the language of the page, not Slovak.
		variables: { first: 100, languageCode: getLocaleConfigByLocale(locale).graphqlLanguageCode },
		...accountReadOptions(),
	});

	const orders = result.ok ? result.data.me?.orders?.edges : null;
	if (!Array.isArray(orders)) return <AccountUnavailable reason="orders" />;
	const order = orders.find(({ node }) => node.number === number)?.node;

	if (!order) {
		notFound();
	}

	const contactUser = isContactFormServable(REVERSE_MAP[channel]) ? await getCurrentUser() : null;
	const itemCount = order.lines.reduce((sum, l) => sum + l.quantity, 0);
	const noteKey = statusNoteKey[order.status];
	const payment = accountOrderPayment(order);
	const deliveryName = orderDeliveryName(order);
	const oneAddress = sameAddress(order.shippingAddress, order.billingAddress);

	return (
		<div className="space-y-6">
			<LinkWithChannel
				href={accountRoutes.orders}
				className="text-muted-foreground hover:text-foreground -mb-2 inline-flex min-h-11 items-center gap-1 text-sm transition-colors md:min-h-0"
			>
				<ChevronLeft aria-hidden className="h-4 w-4" />
				{t("order.backToOrders")}
			</LinkWithChannel>
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1 className="text-2xl font-semibold tracking-tight">ORD-{order.number}</h1>
					<p className="text-muted-foreground mt-1 text-sm">
						{t("order.placedOn", { date: formatDate(new Date(order.created), locale) })}
					</p>
					{noteKey && <p className="mt-2 text-sm">{t(noteKey)}</p>}
				</div>
				<OrderStatusBadge locale={locale} status={order.status} statusDisplay={order.statusDisplay} />
			</div>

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

			<div className="grid gap-6 lg:grid-cols-[1fr_320px]">
				<div className="space-y-6">
					<div className="border-border-default rounded-xl border">
						<div className="border-border-default border-b px-5 py-4">
							<h2 className="text-sm font-semibold">{t("order.items", { count: itemCount })}</h2>
						</div>
						<div className="divide-border-default divide-y">
							{order.lines.map((line) => {
								// The purchase as the order recorded it, not today's catalogue: a renamed product, a deleted
								// variant or a new price does not change what the customer bought. The live variant only
								// gives the line a link.
								const { productName, variant, code } = orderLineLabels(line);
								const slug = line.variant ? accountOrderLineDisplay(line, line.variant).productSlug : null;
								const lineTotal = line.totalPrice?.gross;
								const photo = linePhoto(line.variant);
								return (
									<div key={line.id} className="flex items-center gap-4 px-5 py-4">
										{photo && (
											<div className="bg-secondary/30 border-border-default h-16 w-16 shrink-0 overflow-hidden rounded-lg border">
												<ResilientProductImage
													src={photo.url}
													alt={photo.alt ?? ""}
													width={128}
													height={128}
													className="h-full w-full object-contain"
												/>
											</div>
										)}
										<div className="min-w-0 flex-1">
											{slug ? (
												<LinkWithChannel
													href={productPath(slug)}
													className="text-sm font-medium hover:underline"
												>
													{productName}
												</LinkWithChannel>
											) : (
												<p className="text-sm font-medium">{productName}</p>
											)}
											{variant && <p className="text-muted-foreground text-[13px]">{variant}</p>}
											<TyreChoiceLine metadata={line.metadata} className="mt-0.5 text-[13px]" />
											{code && (
												<p className="text-muted-foreground text-[13px] break-words">
													{t("order.sku", { sku: code })}
												</p>
											)}
											<p className="text-muted-foreground text-[13px]">
												{t("order.quantity", { quantity: line.quantity })}
											</p>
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

						<div className="border-border-default border-t px-5 py-4">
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
										{formatMoney(
											order.shippingPrice.gross.amount,
											order.shippingPrice.gross.currency,
											locale,
										)}
									</dd>
								</div>
								<div className="border-border-default flex justify-between border-t pt-2 font-semibold">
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

					{/* Shortcut into the ONE withdrawal process, not a second one. It carries
					    no order data in the URL: the form lists the signed-in customer's own
					    orders server-side, so there is nothing to pass and nothing to leak
					    into history, referrers or a shared link.
					    Only the Slovak text states the periods, because only it is approved copy.
					    Every other market's text just points to its withdrawal page, where the
					    market's own reviewed legal text says what applies (src/lib/legal/locale.ts);
					    until 2026-09-26 all twelve markets got the Slovak sentence. */}
					<div className="border-border-default rounded-xl border p-5">
						<h2 className="text-sm font-semibold">{t("withdrawal.title")}</h2>
						<p className="text-muted-foreground mt-1 text-[13px]">{t("withdrawal.body")}</p>
						<LinkWithChannel
							href="/odstupenie-od-zmluvy"
							className="border-border-default bg-surface-primary text-text-primary hover:bg-surface-muted focus-visible:ring-focus-ring mt-3 inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none"
						>
							{t("withdrawal.cta")}
						</LinkWithChannel>
					</div>
				</div>

				<div className="space-y-4">
					{deliveryName && (
						<div className="border-border-default rounded-xl border px-5 py-4">
							<h3 className="mb-3 text-sm font-semibold">{t("order.shipping")}</h3>
							<div className="flex gap-3">
								<Truck aria-hidden className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
								<span className="text-sm">{deliveryName}</span>
							</div>
						</div>
					)}
					{payment && <OrderPayment payment={payment} locale={locale} />}

					{order.shippingAddress && (
						<OrderAddress
							title={t(oneAddress ? "order.sameAddress" : "order.shippingAddress")}
							address={order.shippingAddress}
							locale={locale}
						/>
					)}
					{order.billingAddress && !oneAddress && (
						<OrderAddress title={t("order.billingAddress")} address={order.billingAddress} locale={locale} />
					)}

					{/* `/kontakt` — this pointed at `/contact`, a 404, until 2026-09-26. */}
					<LinkWithChannel
						href="/kontakt"
						className="hover:bg-secondary/50 border-border-default block w-full rounded-xl border px-5 py-3 text-center text-sm font-medium transition-colors"
					>
						{t("order.help")}
					</LinkWithChannel>
				</div>
			</div>
		</div>
	);
}

/** How the order is paid, in the words of the checkout and its confirmation page. */
async function OrderPayment({ payment, locale }: { payment: AccountOrderPayment; locale: string }) {
	const t = await getTranslations({ locale, namespace: "account.order" });
	const tCheckout = await getTranslations({ locale, namespace: "checkout" });

	const text = () => {
		switch (payment.kind) {
			case "paid":
				return payment.method === "online" ? t("paidOnline") : t("paid");
			case "refunded":
				return t("refunded");
			case "partiallyRefunded":
				return t("partiallyRefunded");
			case "notPaid":
				return t("notPaid");
			case "cod":
				return tCheckout("confirmation.codNotice", {
					total: formatMoney(payment.due.amount, payment.due.currency, locale),
				});
			case "nothingDue":
				return tCheckout("confirmation.nothingDue");
			case "authorized":
				return tCheckout("confirmation.paymentAuthorized");
			case "partial":
				return tCheckout("confirmation.paymentPartial");
			case "failed":
				return tCheckout("confirmation.paymentFailed");
			case "pending":
				return tCheckout("confirmation.paymentPending");
		}
	};

	return (
		<div className="border-border-default rounded-xl border px-5 py-4">
			<h3 className="mb-3 text-sm font-semibold">{t("payment")}</h3>
			<div className="flex gap-3">
				<CreditCard aria-hidden className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
				<div className="text-sm leading-relaxed">
					{payment.kind === "paid" && payment.method === "cod" && <p>{tCheckout("payment.methodCod")}</p>}
					<p>{text()}</p>
				</div>
			</div>
		</div>
	);
}

function OrderAddress({
	title,
	address,
	locale,
}: {
	title: string;
	address: AddressDetailsFragment;
	locale: string;
}) {
	return (
		<div className="border-border-default rounded-xl border px-5 py-4">
			<h3 className="mb-3 text-sm font-semibold">{title}</h3>
			<div className="flex gap-3">
				<MapPin aria-hidden className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
				<div className="min-w-0 text-sm leading-relaxed break-words">
					<p className="font-medium">
						{address.firstName} {address.lastName}
					</p>
					{address.companyName && <p className="text-muted-foreground">{address.companyName}</p>}
					<p className="text-muted-foreground">{address.streetAddress1}</p>
					{address.streetAddress2 && <p className="text-muted-foreground">{address.streetAddress2}</p>}
					<p className="text-muted-foreground">{cityLine(address)}</p>
					<p className="text-muted-foreground">
						{localizeCountryName(address.country.code, address.country.country, locale)}
					</p>
				</div>
			</div>
		</div>
	);
}
