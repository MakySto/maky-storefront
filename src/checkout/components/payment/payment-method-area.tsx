"use client";

import { type FC } from "react";
import { type AddressFragment, type CheckoutFragment } from "@/checkout/graphql";
import { type ResolvedPaymentProvider } from "@/checkout/lib/payment";
import { type CheckoutPriceChangeNotice } from "@/checkout/lib/payment/checkout-pay-amount";
import { IntegratedPaymentUi } from "./integrated-payment-ui";
import { type BillingAddressData } from "./billing-address-section";

type PaymentMethodAreaProps = {
	disabled?: boolean;
	provider: ResolvedPaymentProvider;
	checkout?: CheckoutFragment;
	billing?: {
		billingData: BillingAddressData;
		sameAsBilling: boolean;
		hasShippingAddress: boolean;
		shippingAddress: AddressFragment | null | undefined;
		userAddresses: ReadonlyArray<AddressFragment> | undefined;
		authenticated: boolean;
		preserveBilling?: boolean;
	};
	onPaymentError?: (message: string) => void;
	onBillingErrors?: (errors: Record<string, string>, focusField?: string) => void;
	onPriceChangeNotice?: (notice: CheckoutPriceChangeNotice) => void;
	onPaymentActivityChange?: (active: boolean) => void;
};

/** Renders the payment UI for the resolved provider. */
export const PaymentMethodArea: FC<PaymentMethodAreaProps> = ({ disabled, ...props }) => {
	// Keep Elements mounted while a choice is saved. The fieldset covers native buttons,
	// inert also covers Stripe's embedded frames, and the submit gate covers queued SDK events.
	return (
		<fieldset disabled={disabled} inert={disabled} className="min-w-0 disabled:opacity-60">
			<IntegratedPaymentUi {...props} />
		</fieldset>
	);
};
