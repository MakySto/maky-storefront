"use client";

import Link from "next/link";
import { ArrowRight, Banknote, Check, CircleCheck, FileText, Mail, MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { AddressDisplay } from "@/checkout/components/shipping-address/address-display";
import { useOrder } from "@/checkout/hooks/use-order";
import { isSameAddress } from "@/checkout/lib/b2b/company-form-state";
import { isCodDelivery } from "@/checkout/lib/cod";
import { formatMoneyWithFallback } from "@/checkout/lib/utils/money";
import { CheckoutHeader } from "@/checkout/views/saleor-checkout/checkout-header";
import { getStepNumber } from "@/checkout/views/saleor-checkout/flow";
import { OrderSummary } from "@/checkout/views/saleor-checkout/order-summary";
import { marketHref } from "@/lib/channel-map";
import { useLocale } from "@/providers/locale-provider";

/** The order is already placed. A receipt and a settled payment are two distinct facts. */
export function OrderConfirmation() {
	const t = useTranslations("checkout");
	const tCart = useTranslations("cart");
	const tOrder = useTranslations("account.order");
	const tFooter = useTranslations("footer");
	const { locale } = useLocale();
	const { order } = useOrder();
	if (!order) return null;

	const { shippingAddress, billingAddress, deliveryMethod, isPaid, channel } = order;
	// Placed orders have delivery data, not the checkout's isShippingRequired flag.
	const withDelivery = Boolean(shippingAddress || deliveryMethod);
	const sameAddress = isSameAddress(shippingAddress, billingAddress, { includeCompany: true });
	const email = order.userEmail?.trim();

	return (
		<div className="bg-background text-foreground min-h-screen">
			<CheckoutHeader
				step={getStepNumber("CONFIRMATION", withDelivery)}
				isShippingRequired={withDelivery}
				homeHref={marketHref(channel.slug)}
			/>

			<main className="mx-auto max-w-7xl px-4 pb-10 sm:px-6 lg:px-8">
				<header className="relative isolate py-6 sm:py-9 lg:py-11">
					<div
						aria-hidden="true"
						className="art-mountains bg-brand/30 pointer-events-none absolute top-1 right-0 -z-10 h-12 w-1/3 sm:inset-y-0 sm:h-full sm:w-[38%]"
					/>
					<p className="text-status-success flex max-w-[68%] items-center gap-2 text-sm font-bold sm:max-w-[62%] sm:text-base">
						<span className="bg-cta text-cta-text grid size-7 shrink-0 place-items-center rounded-full sm:size-8">
							<Check className="size-4 sm:size-5" strokeWidth={2.75} aria-hidden="true" />
						</span>
						{t("confirmation.confirmedTitle")}
					</p>
					<h1 className="mt-3 text-[1.75rem] leading-[1.1] font-extrabold tracking-[-0.035em] text-balance [overflow-wrap:anywhere] sm:max-w-[63%] sm:text-4xl xl:text-[2.625rem]">
						{t("confirmation.title")}
					</h1>
				</header>

				<div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_37%] lg:grid-rows-[auto_1fr] lg:gap-6 xl:gap-8">
					<section className="border-border bg-card divide-border min-w-0 divide-y rounded-lg border px-5 [overflow-wrap:anywhere] sm:px-7">
						<div className="py-5 sm:py-6">
							<div className="flex flex-wrap items-center justify-between gap-3">
								<h2 className="flex items-center gap-3 text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
									<span aria-hidden="true" className="bg-brand h-0.5 w-6 shrink-0" />
									{t("confirmation.orderNumberLine", { orderNumber: order.number })}
								</h2>
								{isPaid && (
									<span className="text-status-success bg-status-success-bg inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-sm font-semibold">
										<CircleCheck className="size-4" aria-hidden="true" />
										{tOrder("paid")}
									</span>
								)}
							</div>
							<p className="text-muted-foreground mt-3 flex items-start gap-2.5 text-sm leading-relaxed sm:text-base">
								<Mail className="text-brand mt-0.5 size-5 shrink-0" aria-hidden="true" />
								{email
									? t("confirmation.emailNoticeWithAddress", { confirmationEmail: email })
									: t("confirmation.emailNoticeGeneric")}
							</p>
						</div>

						{!isPaid && isCodDelivery(deliveryMethod) && (
							<div className="flex items-start gap-2.5 py-5" data-testid="confirmation-cod">
								<Banknote className="text-brand mt-0.5 size-5 shrink-0" aria-hidden="true" />
								<div>
									<h3 className="font-bold">{t("confirmation.paymentLabel")}</h3>
									<p className="mt-1 text-sm leading-relaxed tabular-nums sm:text-base">
										{t("confirmation.codNotice", {
											total: formatMoneyWithFallback(order.total?.gross, locale),
										})}
									</p>
								</div>
							</div>
						)}

						{(shippingAddress || billingAddress) && (
							<div className="grid gap-5 py-5 sm:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] sm:gap-7 sm:py-6">
								{shippingAddress && (
									<div>
										<h3 className="mb-2 flex items-center gap-2.5 font-bold">
											<MapPin className="text-brand size-5 shrink-0" aria-hidden="true" />
											{t("confirmation.shippingAddressLabel")}
										</h3>
										<AddressDisplay address={shippingAddress} className="pl-7.5 leading-relaxed" />
									</div>
								)}
								{billingAddress && (
									<div>
										<h3 className="mb-2 flex items-center gap-2.5 font-bold">
											<FileText className="text-brand size-5 shrink-0" aria-hidden="true" />
											{t("confirmation.billingAddressLabel")}
										</h3>
										{sameAddress ? (
											<p className="text-muted-foreground pl-7.5 text-sm leading-relaxed">
												{t("payment.sameAsShipping")}
											</p>
										) : (
											<AddressDisplay address={billingAddress} className="pl-7.5 leading-relaxed" />
										)}
									</div>
								)}
							</div>
						)}
					</section>

					<div className="border-border bg-card min-w-0 overflow-hidden rounded-lg border lg:sticky lg:top-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
						<OrderSummary order={order} />
					</div>

					<div className="flex flex-col items-center gap-2 sm:flex-row sm:flex-wrap sm:gap-x-6">
						<Link
							href={marketHref(channel.slug)}
							className="bg-cta text-cta-text hover:bg-cta-hover focus-visible:ring-cta inline-flex min-h-13 w-full items-center justify-center gap-3 rounded-sm px-5 py-3 text-center font-bold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden sm:w-auto sm:px-7"
						>
							{tCart("continueShopping")}
							<ArrowRight className="size-5 shrink-0" aria-hidden="true" />
						</Link>
						<Link
							href={marketHref(channel.slug, "/kontakt")}
							className="text-text-link hover:text-text-link-hover focus-visible:ring-ring inline-flex min-h-11 items-center rounded-sm text-sm font-semibold underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
						>
							{tFooter("contactUs")}
						</Link>
					</div>
				</div>
			</main>
		</div>
	);
}
