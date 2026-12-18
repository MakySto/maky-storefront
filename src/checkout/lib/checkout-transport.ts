import type {
	AddressInput,
	PaymentGatewaysInitializeMutationVariables,
	TransactionInitializeMutationVariables,
	TransactionProcessMutationVariables,
} from "@/checkout/graphql";
import type {
	CheckoutActionResult,
	CheckoutCompleteActionResult,
	PaymentGatewaysInitializeActionResult,
	PlacedOrderLookupResult,
	TransactionInitializeActionResult,
	TransactionProcessActionResult,
} from "@/checkout/lib/checkout-action-types";
import type { PaymentTerms } from "./payment/payment-quote";
import type { CheckoutFetchResult } from "@/checkout/lib/checkout-types";

/**
 * Host-provided mutation/fetch surface for the payment layer.
 *
 * The payment modules (`lib/payment/*`, payment components) call Saleor exclusively
 * through this interface instead of importing `@/checkout/lib/actions` directly. The
 * Next.js implementation lives in `@/checkout/checkout-transport-next` and is installed
 * once by `CheckoutApp`; tests install fakes via `setCheckoutTransport`.
 */
export type CheckoutTransport = {
	/** Live checkout read bypassing any host-side cache (maps to `refreshCheckoutAction`). */
	fetchCheckout: (checkoutId: string) => Promise<CheckoutFetchResult>;
	updateBillingAddress: (input: {
		checkoutId: string;
		billingAddress: AddressInput;
		saveAddress: boolean;
	}) => Promise<CheckoutActionResult>;
	initializePaymentGateways: (
		variables: PaymentGatewaysInitializeMutationVariables,
	) => Promise<PaymentGatewaysInitializeActionResult>;
	initializeTransaction: (
		variables: TransactionInitializeMutationVariables,
		terms?: PaymentTerms,
	) => Promise<TransactionInitializeActionResult>;
	processTransaction: (
		variables: TransactionProcessMutationVariables,
	) => Promise<TransactionProcessActionResult>;
	/** `checkoutComplete` — converts a fully-paid checkout into an order. */
	completeCheckout: (checkoutId: string, freeOrder?: PaymentTerms) => Promise<CheckoutCompleteActionResult>;
	/**
	 * `checkoutComplete` for an order paid on delivery (`lib/cod.ts`): the host checks again that the checkout is on
	 * a cash-on-delivery delivery, within its limit, and still at the total the customer was shown.
	 */
	completeCodCheckout: (
		checkoutId: string,
		expectedAmount: number,
		terms?: PaymentTerms,
	) => Promise<CheckoutCompleteActionResult>;
	/**
	 * Read-only for every checkout that still exists: finds the order of a checkout whose order request got no
	 * answer (`findPlacedOrderAction`). The verification screen is its only caller.
	 */
	findPlacedOrder: (checkoutId: string) => Promise<PlacedOrderLookupResult>;
};

// Module-level holder, set once by the checkout shell before any payment code runs.
// Matches the existing module-level coordination style of this layer (single-flight
// lock in finalize-checkout-order).
let activeTransport: CheckoutTransport | null = null;

export function setCheckoutTransport(transport: CheckoutTransport): void {
	activeTransport = transport;
}

export function getCheckoutTransport(): CheckoutTransport {
	if (!activeTransport) {
		throw new Error(
			"CheckoutTransport is not installed. Render CheckoutApp (which installs the Next.js transport) or call setCheckoutTransport() first.",
		);
	}
	return activeTransport;
}
