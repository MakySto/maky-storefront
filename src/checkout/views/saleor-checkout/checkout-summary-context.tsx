"use client";

import { type FC } from "react";
import { useTranslations } from "next-intl";
import { type CheckoutFragment } from "@/checkout/graphql";
import { formatShippingPrice } from "@/checkout/lib/utils/money";
import { codOffer } from "@/checkout/lib/cod";
import { localizeCountryName } from "@/checkout/lib/utils/locale";
import { cityLine } from "@/lib/address-city-line";

interface SummaryRow {
	/** Message key under the `checkout` namespace (e.g. "summary.contact") */
	labelKey: string;
	/** Raw display value (customer data); ignored when `valueKey` is set */
	value?: string;
	/** Message key under the `checkout` namespace for fully-translated values (e.g. "summary.digitalDelivery") */
	valueKey?: string;
	onChangeStep?: number;
}

interface CheckoutSummaryContextProps {
	checkout: CheckoutFragment;
	/** Rows to display (Contact, Ship to, Method) */
	rows: SummaryRow[];
	/** Callback when user clicks Change */
	onGoToStep?: (step: number) => void;
}

/**
 * Summary context showing current checkout state (Contact, Ship to, Method).
 * Used in ShippingStep and PaymentStep to show context from previous steps.
 */
export const CheckoutSummaryContext: FC<CheckoutSummaryContextProps> = ({ rows, onGoToStep }) => {
	const t = useTranslations("checkout");

	return (
		<section className="divide-border border-border bg-background divide-y rounded-sm border px-3 text-sm sm:px-4">
			{rows.map((row) => (
				<div
					key={row.labelKey}
					className="flex items-center gap-2 py-2 sm:gap-4 @max-[18rem]/checkout:flex-col @max-[18rem]/checkout:items-start"
				>
					{/* On a phone the label sits above its value: beside it the value had a column too narrow for a phone
					    number or an e-mail address, and both broke in the middle. */}
					<div className="min-w-0 flex-1 sm:flex sm:items-start sm:gap-4">
						<span className="text-muted-foreground mb-1 block text-xs font-medium sm:mb-0 sm:w-24 sm:shrink-0 sm:text-sm">
							{t(row.labelKey)}
						</span>
						<span className="block min-w-0 font-medium [overflow-wrap:anywhere] sm:flex-1">
							{row.valueKey ? t(row.valueKey) : row.value ?? ""}
						</span>
					</div>
					{row.onChangeStep !== undefined && onGoToStep && (
						<button
							type="button"
							onClick={() => onGoToStep(row.onChangeStep!)}
							aria-label={`${t("common.change")} – ${t(row.labelKey)}`}
							className="text-brand hover:text-brand-strong min-h-11 shrink-0 text-[0.8125rem] font-semibold underline underline-offset-4 hover:no-underline sm:text-sm"
						>
							{t("common.change")}
						</button>
					)}
				</div>
			))}
		</section>
	);
};

// =============================================================================
// Helper functions to build summary rows
// =============================================================================

/** Format address as single line string. `locale` localizes the country name (store default when omitted). */
export function formatAddressLine(address: CheckoutFragment["shippingAddress"], locale?: string): string {
	if (!address) return "";
	return [
		address.streetAddress1,
		cityLine(address),
		localizeCountryName(address.country?.code, address.country?.country, locale),
	]
		.filter(Boolean)
		.join(", ");
}

/**
 * The delivery address with the phone as Saleor stored it. Saleor reads a number without a calling code as a number
 * of the delivery country, so a customer who typed a foreign number that way sees here, with the calling code, which
 * number the courier will call, while "Change" is still one click away.
 */
export function formatDeliveryLine(address: CheckoutFragment["shippingAddress"], locale?: string): string {
	const line = formatAddressLine(address, locale);
	const phone = address?.phone?.trim();
	return phone ? `${line} · ${phone}` : line;
}

/** A shipping method's name: Saleor's translation for the customer's language when there is one. */
export function shippingMethodName(method: {
	name: string;
	translation?: { name?: string | null } | null;
}): string {
	return method.translation?.name?.trim() || method.name;
}

/** Get shipping method display string */
export function formatShippingMethod(checkout: CheckoutFragment, locale?: string): string {
	const deliveryMethod = checkout.deliveryMethod;
	// The CheckoutFragment selects `deliveryMethod { ... on ShippingMethod { id } ... on Warehouse { id } }`
	// WITHOUT `__typename`, so at runtime `__typename` is absent (GraphQL only returns it when selected) and
	// the old `__typename === "ShippingMethod"` guard always failed → "Method —". Match the id against
	// `shippingMethods` directly: a ShippingMethod id resolves to its name; a Warehouse (click & collect)
	// id won't match any shipping method and falls through to "—".
	const methodId = deliveryMethod?.id;
	const chosen = checkout.shippingMethods?.find((m) => m.id === methodId);

	if (!chosen) return "—";

	// With cash on delivery the checkout is on the delivery's cash-on-delivery version (`lib/cod.ts`): the row
	// names the delivery the customer chose and its own price; the fee has its own line in the payment choice and
	// in the order summary.
	const cod = codOffer(checkout);
	const method = cod?.selected ? cod.base : chosen;
	const charged = checkout.shippingPrice?.gross;
	const price =
		cod?.selected && charged && charged.amount >= cod.fee
			? { ...charged, amount: Math.round((charged.amount - cod.fee) * 100) / 100 }
			: charged;
	const priceStr = formatShippingPrice(price, locale);

	return `${shippingMethodName(method)}${priceStr ? ` · ${priceStr}` : ""}`;
}

/** Build standard summary rows for shipping step. `locale` localizes the country name. */
export function buildShippingSummaryRows(checkout: CheckoutFragment, locale?: string): SummaryRow[] {
	return [
		{ labelKey: "summary.contact", value: checkout.email || "", onChangeStep: 1 },
		{
			labelKey: "summary.shipTo",
			value: formatDeliveryLine(checkout.shippingAddress, locale),
			onChangeStep: 1,
		},
	];
}

/** Build standard summary rows for payment step. `locale` localizes the country name. */
export function buildPaymentSummaryRows(checkout: CheckoutFragment, locale?: string): SummaryRow[] {
	const rows: SummaryRow[] = [{ labelKey: "summary.contact", value: checkout.email || "", onChangeStep: 1 }];

	// Only show shipping info for physical products
	if (checkout.isShippingRequired) {
		rows.push(
			{
				labelKey: "summary.shipTo",
				value: formatDeliveryLine(checkout.shippingAddress, locale),
				onChangeStep: 1,
			},
			{ labelKey: "summary.method", value: formatShippingMethod(checkout, locale), onChangeStep: 2 },
		);
	} else {
		// Digital products - show delivery type instead
		rows.push({ labelKey: "summary.delivery", valueKey: "summary.digitalDelivery" });
	}

	return rows;
}
