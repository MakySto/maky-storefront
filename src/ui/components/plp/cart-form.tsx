"use client";

import { createContext, useActionState, useContext, useEffect } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, CheckCircle2, HelpCircle } from "lucide-react";

import { PaymentLockRecovery } from "@/checkout/components/b2b/payment-lock-recovery";
import { pushEcommerceEvent } from "@/lib/analytics/ecommerce";
import { singleItemPayload } from "@/lib/analytics/items";
import { buildCheckoutPath } from "@/session-bridge";
import { useOpenCart } from "@/ui/components/cart/cart-context";

import type { AddToCartResult } from "./add-to-cart-result";

type CartFormAction = (previous: AddToCartResult | null, formData: FormData) => Promise<AddToCartResult>;

const CartFormResultContext = createContext<AddToCartResult | null>(null);

/**
 * The last outcome of the surrounding `<CartForm>` — a new object for every submission, so a
 * button can tell one add from the next. Null before the first submission and outside a form.
 */
export function useCartFormResult(): AddToCartResult | null {
	return useContext(CartFormResultContext);
}

/**
 * The add-to-cart form, with the outcome shown to the customer.
 *
 * Both add-to-cart surfaces used `<form action={serverAction}>`, which can carry
 * a pending state and nothing else — so a refusal from Saleor reached a server
 * `console.error` and the shopper saw a button that had simply finished. On a
 * catalogue sold to order, "out of stock" and "silence" must not look the same.
 *
 * `useActionState` is what makes the result reachable in the DOM; the action,
 * the variant selection and the session are otherwise untouched.
 *
 * A confirmed add opens the cart drawer (owner, 2026-11-27). Until then the only sign was a small
 * "Pridané do košíka." under the button, and the drawer, which shows the line that was just added
 * and the way to the checkout, stayed closed: a shopper who wanted to pay had to find the cart
 * icon in the header (audit of the live store, 2026-11-27, S1). It opens for the product page and
 * for a listing card alike, and only for `added`: a refusal and a "we do not know" keep the
 * customer where the message about them is.
 */
export function CartForm({
	action,
	className,
	quietSuccess = false,
	children,
}: {
	action: CartFormAction;
	className?: string;
	/**
	 * The listing card's form: a success is told by the button itself ("Pridané", then back) and
	 * to assistive tech by a hidden status line, not by a visible line under the button. A line
	 * appearing in one card of a grid pushed that card's purchase row out of line with the rest of
	 * its row. A refusal, and a "we do not know", still show — a shopper must see those.
	 */
	quietSuccess?: boolean;
	children: React.ReactNode;
}) {
	const [result, formAction] = useActionState(action, null);
	const openCart = useOpenCart();

	// One new `result` object per submission, so adding twice opens the drawer twice. The drawer's
	// lines arrive with the action's own response (the action revalidates the cart), so by the time
	// this effect runs the new line is already in it.
	useEffect(() => {
		if (shouldOpenCartAfter(result)) openCart?.();
	}, [result, openCart]);

	// The `add_to_cart` event (`lib/analytics/ecommerce.ts`): once per confirmed add, from the item the action read
	// from Saleor. Every add-to-cart surface (the product page, a listing card) goes through this form.
	useEffect(() => {
		if (result?.status === "added") pushEcommerceEvent("add_to_cart", singleItemPayload(result.analytics));
	}, [result]);

	return (
		<form action={formAction} className={className}>
			<CartFormResultContext.Provider value={result}>{children}</CartFormResultContext.Provider>
			<AddToCartStatus result={result} quietSuccess={quietSuccess} />
		</form>
	);
}

/** Whether an add-to-cart outcome opens the cart drawer: a confirmed add, and nothing else. */
export function shouldOpenCartAfter(result: AddToCartResult | null): boolean {
	return result?.status === "added";
}

/** `useActionState` hands back one object per submission: a stable number for it, for the panel's key. */
const resultKeys = new WeakMap<object, number>();
let lastResultKey = 0;
function keyOfResult(result: object): number {
	let key = resultKeys.get(result);
	if (key === undefined) {
		key = ++lastResultKey;
		resultKeys.set(result, key);
	}
	return key;
}

function AddToCartStatus({
	result,
	quietSuccess,
}: {
	result: AddToCartResult | null;
	quietSuccess: boolean;
}) {
	const t = useTranslations("cart");
	const tTyre = useTranslations("tyreSize");

	// The quiet form keeps its status region in the DOM from the start, so the announcement is a
	// change to a region that already exists — the form assistive tech reliably reads.
	if (quietSuccess && (!result || result.status === "added")) {
		return (
			<p role="status" className="sr-only">
				{result ? t("addedToCart") : ""}
			</p>
		);
	}

	if (!result) return null;

	if (result.status === "added") {
		return (
			<p role="status" className="text-status-success mt-2 flex items-center gap-1.5 text-sm">
				<CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
				{t("addedToCart")}
			</p>
		);
	}

	// Deliberately not an error: we do not know that it failed, and telling a
	// customer to try again could put the item in twice.
	if (result.status === "unconfirmed") {
		return (
			<p role="status" className="text-text-secondary mt-2 flex items-center gap-1.5 text-sm">
				<HelpCircle className="size-4 shrink-0" aria-hidden="true" />
				{t("addUnconfirmed")}
			</p>
		);
	}

	// A payment in progress keeps the cart from changing: the way out of it, for this very checkout.
	if (result.reason === "payment-locked" && result.paymentLock) {
		const { checkoutId, channelSlug } = result.paymentLock;
		const payment = { href: buildCheckoutPath({ checkoutId, step: "payment" }) };
		return (
			<PaymentLockRecovery
				// Each refused add starts the panel afresh; re-renders of the same answer keep it where it is.
				key={keyOfResult(result)}
				className="mt-2"
				checkoutId={checkoutId}
				channelSlug={channelSlug}
				subject="cart"
				payOriginal={payment}
				finishOrder={payment}
			/>
		);
	}

	const message =
		result.reason === "unavailable"
			? t("addUnavailable")
			: result.reason === "invalid"
				? t("addInvalid")
				: result.reason === "not-found"
					? t("addNotFound")
					: result.reason === "payment-locked"
						? t("addPaymentLocked")
						: // A snow chain or sock added without a size that belongs to it (`lib/tyre-size`): the way out
							// is on the product page, so each says what to choose.
							result.reason === "size-required"
							? tTyre("errorRequired")
							: result.reason === "size-invalid"
								? tTyre("errorInvalid")
								: result.reason === "size-condition"
									? tTyre("errorCondition")
									: t("addFailed");

	return (
		<p role="alert" className="text-status-danger mt-2 flex items-center gap-1.5 text-sm">
			<AlertCircle className="size-4 shrink-0" aria-hidden="true" />
			{message}
		</p>
	);
}
