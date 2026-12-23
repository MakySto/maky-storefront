"use server";

import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import {
	AddressValidationRulesDocument,
	type AddressValidationRulesQuery,
	type AddressValidationRulesQueryVariables,
	CheckoutBillingAddressUpdateDocument,
	type CheckoutBillingAddressUpdateMutation,
	type CheckoutBillingAddressUpdateMutationVariables,
	CheckoutCompleteDocument,
	type CheckoutCompleteMutation,
	type CheckoutCompleteMutationVariables,
	CheckoutCustomerAttachDocument,
	type CheckoutCustomerAttachMutation,
	type CheckoutCustomerAttachMutationVariables,
	CheckoutDeliveryMethodUpdateDocument,
	type CheckoutDeliveryMethodUpdateMutation,
	type CheckoutDeliveryMethodUpdateMutationVariables,
	CheckoutEmailUpdateDocument,
	type CheckoutErrorFragment,
	type CheckoutEmailUpdateMutation,
	type CheckoutEmailUpdateMutationVariables,
	CheckoutMetadataDeleteDocument,
	type CheckoutMetadataDeleteMutation,
	type CheckoutMetadataDeleteMutationVariables,
	CheckoutMetadataUpdateDocument,
	type CheckoutMetadataUpdateMutation,
	type CheckoutMetadataUpdateMutationVariables,
	CheckoutShippingAddressUpdateDocument,
	type CheckoutShippingAddressUpdateMutation,
	type CheckoutShippingAddressUpdateMutationVariables,
	PaymentGatewaysInitializeDocument,
	type PaymentGatewaysInitializeMutation,
	type PaymentGatewaysInitializeMutationVariables,
	RequestPasswordResetDocument,
	type RequestPasswordResetMutation,
	type RequestPasswordResetMutationVariables,
	TransactionInitializeDocument,
	type TransactionInitializeMutation,
	type TransactionInitializeMutationVariables,
	TransactionProcessDocument,
	type TransactionProcessMutation,
	type TransactionProcessMutationVariables,
	UserRegisterDocument,
	type UserRegisterMutation,
	type UserRegisterMutationVariables,
	UserSetDefaultAddressDocument,
	type UserSetDefaultAddressMutation,
	type UserSetDefaultAddressMutationVariables,
} from "@/checkout/graphql";
import { missingDeliveryPhoneError } from "@/checkout/lib/address-errors";
import { addressTranslator, translateAddressErrors } from "@/checkout/lib/server/translate-address-errors";
import { isCheckoutLockedCode, isTaxContextChangedCode } from "@/checkout/lib/b2b/contract";
import { isB2bCheckoutUiEnabled } from "@/checkout/lib/b2b/server/b2b-config";
import { productionEvaluateB2bDeps } from "@/checkout/lib/b2b/server/evaluate-b2b-deps";
import { runPaymentPreflight } from "@/checkout/lib/b2b/server/payment-preflight";
import type {
	CheckoutCompleteActionResult,
	PlacedOrderLookupResult,
	PaymentGatewaysInitializeActionResult,
	PaymentPreflightCode,
	TransactionInitializeActionResult,
	TransactionProcessActionResult,
} from "@/checkout/lib/checkout-action-types";
import type { CheckoutFetchResult } from "@/checkout/lib/checkout-types";
import { CARD_ATTEMPT_KEY } from "@/checkout/lib/payment/card-attempt";
import { getCheckoutPayAmount } from "@/checkout/lib/payment/checkout-pay-amount";
import {
	getCheckoutPaymentCoverage,
	isCheckoutReadyToComplete,
} from "@/checkout/lib/payment/checkout-payment-status";
import { readGatewayAnswer } from "@/checkout/lib/payment/gateway-reading";
import { matchesPaymentTerms, type PaymentTerms } from "@/checkout/lib/payment/payment-quote";
import { codOffer, hasCodDeliverySelected, isCodMethod, isWithinCodMax } from "@/checkout/lib/cod";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";
import { getDummyPaymentGuardError } from "@/checkout/lib/payment/providers/dummy";
import { isDummyPaymentAllowed } from "@/checkout/lib/payment/providers/dummy";
import {
	getStripeClientSecret,
	getStripePaymentGuardError,
	isStripePaymentEnabled,
} from "@/checkout/lib/payment/providers/stripe";
import type { PromoCodeRemoval } from "@/checkout/lib/promo-code";
import { NEWSLETTER_CONSENT_KEY } from "@/checkout/lib/newsletter-consent";
import { REVIEW_INVITATION_KEY, reviewInvitationRecord } from "@/checkout/lib/review-invitation";
import { fetchCheckoutOnServer } from "@/checkout/lib/server/fetch-checkout";
import {
	addPromoCodeOnServer,
	removePromoCodeOnServer,
	type PromoCodeResult,
} from "@/checkout/lib/server/promo-code";
import { resolveFallbackLocale } from "@/checkout/lib/server/resolve-fallback-locale";
import { toTypedDocument } from "@/checkout/lib/server/to-typed-document";
import {
	revalidateStorefrontBrowsePath,
	revalidateStorefrontChrome,
} from "@/lib/auth/revalidate-storefront-chrome";
import { clearCheckoutCookieByValue } from "@/lib/checkout";
import { checkoutGraphqlLocaleVariables } from "@/lib/checkout-locale";
import { executeAuthenticatedGraphQL, executePublicGraphQL } from "@/lib/graphql";

/**
 * Checkout server actions (Track B.4.2).
 *
 * These replace the browser-side urql mutation/query hooks the checkout views used. Checkout
 * mutations carry the static-`sk` `languageCode` (variant C — see `@/lib/checkout-locale`),
 * injected here so callers omit it. Results are returned in a small urql-compatible shape
 * (`{ data?, error? }`) so the existing view call-sites keep reading `result.data?.…` /
 * `result.error`. The payment surface (B.4.4) uses the `{ok}`-shaped actions at the bottom of
 * this file instead — they back the `CheckoutTransport` seam the payment registry drives.
 */

type NoLang<T> = Omit<T, "languageCode">;

/** urql-compatible result shape for the checkout view call-sites. */
type MutationResult<T> = { data?: T; error?: { message: string } };

function toResult<T>(
	result: { ok: true; data: T } | { ok: false; error: { message: string } },
): MutationResult<T> {
	return result.ok ? { data: result.data } : { error: { message: result.error.message } };
}

const emailUpdateDoc = toTypedDocument<CheckoutEmailUpdateMutation, CheckoutEmailUpdateMutationVariables>(
	CheckoutEmailUpdateDocument,
);
const shippingAddressUpdateDoc = toTypedDocument<
	CheckoutShippingAddressUpdateMutation,
	CheckoutShippingAddressUpdateMutationVariables
>(CheckoutShippingAddressUpdateDocument);
const billingAddressUpdateDoc = toTypedDocument<
	CheckoutBillingAddressUpdateMutation,
	CheckoutBillingAddressUpdateMutationVariables
>(CheckoutBillingAddressUpdateDocument);
const deliveryMethodUpdateDoc = toTypedDocument<
	CheckoutDeliveryMethodUpdateMutation,
	CheckoutDeliveryMethodUpdateMutationVariables
>(CheckoutDeliveryMethodUpdateDocument);
const customerAttachDoc = toTypedDocument<
	CheckoutCustomerAttachMutation,
	CheckoutCustomerAttachMutationVariables
>(CheckoutCustomerAttachDocument);
const completeDoc = toTypedDocument<CheckoutCompleteMutation, CheckoutCompleteMutationVariables>(
	CheckoutCompleteDocument,
);
const validationRulesDoc = toTypedDocument<AddressValidationRulesQuery, AddressValidationRulesQueryVariables>(
	AddressValidationRulesDocument,
);
const userRegisterDoc = toTypedDocument<UserRegisterMutation, UserRegisterMutationVariables>(
	UserRegisterDocument,
);
const requestPasswordResetDoc = toTypedDocument<
	RequestPasswordResetMutation,
	RequestPasswordResetMutationVariables
>(RequestPasswordResetDocument);
const setDefaultAddressDoc = toTypedDocument<
	UserSetDefaultAddressMutation,
	UserSetDefaultAddressMutationVariables
>(UserSetDefaultAddressDocument);
const metadataUpdateDoc = toTypedDocument<
	CheckoutMetadataUpdateMutation,
	CheckoutMetadataUpdateMutationVariables
>(CheckoutMetadataUpdateDocument);

/**
 * Durable newsletter-consent record on the checkout (public path — checkout-id-is-credential).
 * Saleor copies checkout metadata onto the order at checkoutComplete, so the consent survives as
 * an auditable record on the order (value, server timestamp, source form, market, locale) visible
 * in the Saleor dashboard. The timestamp is stamped server-side.
 */
export async function updateNewsletterConsentAction(input: {
	checkoutId: string;
	consent: boolean;
	market: string;
	localeSlug: string;
}): Promise<{ ok: boolean }> {
	const record = {
		consent: input.consent,
		at: new Date().toISOString(),
		source: "checkout-information-step",
		market: input.market,
		locale: input.localeSlug,
	};

	const result = await executePublicGraphQL(metadataUpdateDoc, {
		variables: {
			checkoutId: input.checkoutId,
			input: [{ key: NEWSLETTER_CONSENT_KEY, value: JSON.stringify(record) }],
		},
		cache: "no-cache",
	});

	if (!result.ok || result.data.updateMetadata?.errors?.length) {
		return { ok: false };
	}

	return { ok: true };
}

const metadataDeleteDoc = toTypedDocument<
	CheckoutMetadataDeleteMutation,
	CheckoutMetadataDeleteMutationVariables
>(CheckoutMetadataDeleteDocument);

/** The box about an e-mail after the delivery (`lib/review-invitation`): the wording when ticked, `null` when not. */
export async function updateReviewInvitationAction(input: {
	checkoutId: string;
	notice: string | null;
}): Promise<{ ok: boolean }> {
	const { checkoutId, notice } = input;
	if (notice) {
		const result = await executePublicGraphQL(metadataUpdateDoc, {
			variables: {
				checkoutId,
				input: [{ key: REVIEW_INVITATION_KEY, value: reviewInvitationRecord(notice, new Date()) }],
			},
			cache: "no-cache",
		});
		return { ok: result.ok && !result.data.updateMetadata?.errors?.length };
	}
	const result = await executePublicGraphQL(metadataDeleteDoc, {
		variables: { checkoutId, keys: [REVIEW_INVITATION_KEY] },
		cache: "no-cache",
	});
	return { ok: result.ok && !result.data.deleteMetadata?.errors?.length };
}

/** Live checkout read bypassing the client context cache. */
export async function refreshCheckoutAction(
	checkoutId: string,
	localeSlug?: string,
): Promise<CheckoutFetchResult> {
	return fetchCheckoutOnServer(checkoutId, localeSlug);
}

// Checkout-data mutations are keyed by `checkoutId` — the checkout id IS the credential (the same
// §10-approved public-access rule as the checkout read, B.4.2 D2). They MUST use the public path:
// a guest checkout has no customer session, and the authenticated `fetchWithAuth` path does not
// reliably persist for guests. Only the user/account mutations (customer-attach, set-default-address)
// keep the authenticated path — they are account-scoped, not checkoutId-scoped.
export async function checkoutEmailUpdateAction(
	variables: NoLang<CheckoutEmailUpdateMutationVariables>,
	localeSlug?: string,
) {
	return toResult(
		await executePublicGraphQL(emailUpdateDoc, {
			variables: { ...variables, ...checkoutGraphqlLocaleVariables(localeSlug) },
			cache: "no-cache",
		}),
	);
}

/**
 * What both address mutations are sent with: Saleor checks the fields as before, and keeps the address as the
 * customer wrote it. Its normalisation upper-cases the city (in Hungary and Canada also the name and the street),
 * and the customer then met "BRATISLAVA" in the summary and in the form they came back to. The phone is still
 * stored in the international form: that is Saleor's own field type, not this switch.
 */
const KEEP_ADDRESS_AS_TYPED = { enableFieldsNormalization: false } as const;

export async function checkoutShippingAddressUpdateAction(
	variables: NoLang<CheckoutShippingAddressUpdateMutationVariables>,
	localeSlug?: string,
) {
	// The delivery phone is required in every market (owner, 2026-11-16). Checked here too, so no path of the
	// checkout can store a delivery address the courier cannot call about.
	if (!variables.shippingAddress.phone?.trim()) {
		const t = await addressTranslator(localeSlug);
		const refused: MutationResult<CheckoutShippingAddressUpdateMutation> = {
			data: {
				checkoutShippingAddressUpdate: {
					errors: [missingDeliveryPhoneError(t.t) as CheckoutErrorFragment],
					checkout: null,
				},
			},
		};
		return refused;
	}
	const result = toResult(
		await executePublicGraphQL(shippingAddressUpdateDoc, {
			variables: {
				...variables,
				validationRules: { ...KEEP_ADDRESS_AS_TYPED, ...variables.validationRules },
				...checkoutGraphqlLocaleVariables(localeSlug),
			},
			cache: "no-cache",
		}),
	);
	const payload = result.data?.checkoutShippingAddressUpdate;
	if (payload?.errors?.length) {
		payload.errors = await translateAddressErrors(payload.errors, variables.shippingAddress, localeSlug);
	}
	return result;
}

export async function checkoutBillingAddressUpdateAction(
	variables: NoLang<CheckoutBillingAddressUpdateMutationVariables>,
	localeSlug?: string,
) {
	const result = toResult(
		await executePublicGraphQL(billingAddressUpdateDoc, {
			variables: {
				...variables,
				validationRules: { ...KEEP_ADDRESS_AS_TYPED, ...variables.validationRules },
				...checkoutGraphqlLocaleVariables(localeSlug),
			},
			cache: "no-cache",
		}),
	);
	const payload = result.data?.checkoutBillingAddressUpdate;
	if (payload?.errors?.length) {
		payload.errors = await translateAddressErrors(payload.errors, variables.billingAddress, localeSlug);
	}
	return result;
}

export async function checkoutDeliveryMethodUpdateAction(
	variables: NoLang<CheckoutDeliveryMethodUpdateMutationVariables>,
	localeSlug?: string,
) {
	return toResult(
		await executePublicGraphQL(deliveryMethodUpdateDoc, {
			variables: { ...variables, ...checkoutGraphqlLocaleVariables(localeSlug) },
			cache: "no-cache",
		}),
	);
}

/**
 * A discount code or a gift card, from the checkout's order summary. Saleor decides whether it is good; a refusal
 * comes back as a sentence in the customer's language (`promo-code`).
 */
export async function checkoutAddPromoCodeAction(
	input: { checkoutId: string; promoCode: string },
	localeSlug?: string,
): Promise<PromoCodeResult> {
	return addPromoCodeOnServer(input.checkoutId, input.promoCode, localeSlug);
}

export async function checkoutRemovePromoCodeAction(
	input: { checkoutId: string; removal: PromoCodeRemoval },
	localeSlug?: string,
): Promise<PromoCodeResult> {
	return removePromoCodeOnServer(input.checkoutId, input.removal, localeSlug);
}

export async function checkoutCustomerAttachAction(
	variables: NoLang<CheckoutCustomerAttachMutationVariables>,
	localeSlug?: string,
) {
	return toResult(
		await executeAuthenticatedGraphQL(customerAttachDoc, {
			variables: { ...variables, ...checkoutGraphqlLocaleVariables(localeSlug) },
			cache: "no-cache",
		}),
	);
}

export async function addressValidationRulesAction(variables: AddressValidationRulesQueryVariables) {
	return toResult(await executePublicGraphQL(validationRulesDoc, { variables, cache: "no-cache" }));
}

export async function userRegisterAction(variables: UserRegisterMutationVariables) {
	return toResult(await executePublicGraphQL(userRegisterDoc, { variables, cache: "no-cache" }));
}

export async function requestPasswordResetAction(variables: RequestPasswordResetMutationVariables) {
	return toResult(await executePublicGraphQL(requestPasswordResetDoc, { variables, cache: "no-cache" }));
}

export async function userSetDefaultAddressAction(variables: UserSetDefaultAddressMutationVariables) {
	return toResult(await executeAuthenticatedGraphQL(setDefaultAddressDoc, { variables, cache: "no-cache" }));
}

// ---------------------------------------------------------------------------
// {ok}-shaped payment actions (B.4.4) — the CheckoutTransport surface.
//
// checkoutComplete + the transaction mutations are checkoutId-keyed (the checkout
// id is the guest credential) — same §10-approved public-access rule as the
// checkout-data mutations; a guest has no customer session, so the authenticated
// path silently no-ops for them (see 0039bdf). This deliberately diverges from
// upstream's authenticated path. Guards below are defense in depth against direct
// server-action invocation with disabled gateways or tampered amounts.
// ---------------------------------------------------------------------------

const transactionInitializeDoc = toTypedDocument<
	TransactionInitializeMutation,
	TransactionInitializeMutationVariables
>(TransactionInitializeDocument);
const paymentGatewaysInitializeDoc = toTypedDocument<
	PaymentGatewaysInitializeMutation,
	PaymentGatewaysInitializeMutationVariables
>(PaymentGatewaysInitializeDocument);
const transactionProcessDoc = toTypedDocument<
	TransactionProcessMutation,
	TransactionProcessMutationVariables
>(TransactionProcessDocument);

/**
 * Locale-aware translator for user-facing payment action messages (krok 2A — replaces the
 * hardcoded-SK D1 constants). Explicit `localeSlug` (threaded from the client) wins; without
 * it the market cookie decides (`resolveFallbackLocale`), defaulting to sk-SK. The cookie
 * path matters because the `CheckoutTransport` seam carries no locale parameter.
 * Returned `t` is unscoped — call it with full key paths (`checkout.errors.*` /
 * `checkout.payment.*`).
 */
async function getPaymentActionTranslator(localeSlug?: string) {
	return getTranslations({ locale: await resolveFallbackLocale(localeSlug) });
}

export async function initializePaymentGatewaysAction(
	variables: PaymentGatewaysInitializeMutationVariables,
	localeSlug?: string,
): Promise<PaymentGatewaysInitializeActionResult> {
	const result = await executePublicGraphQL(paymentGatewaysInitializeDoc, {
		variables,
		cache: "no-cache",
	});

	if (!result.ok) {
		return { ok: false, error: result.error.message };
	}

	// Operation is `paymentGatewaysInitialize` (plural) but the Saleor payload
	// field is `paymentGatewayInitialize` (singular).
	const payload = result.data.paymentGatewayInitialize;
	if (!payload) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: payload.errors[0].message ?? t("checkout.payment.gatewayInitFailed") };
	}

	return { ok: true, data: payload };
}

/** What became of the card payment the checkout started last (`CARD_ATTEMPT_KEY`). */
type EarlierCardAttempt =
	/** There was none, or it was not made (or its money went back), and the checkout holds nothing. */
	| { kind: "unpaid" }
	/** The checkout holds its money, or a part of it. */
	| { kind: "held"; checkout: ServerCheckout }
	/** Nobody can say yet. Another payment, or an order paid on delivery, could be paid for twice. */
	| { kind: "unknown" };

/**
 * A checkout without an authorization is not proof that nothing was paid: Saleor hears of a payment only from
 * `transactionProcess` or from Stripe's webhook, and a closed tab leaves just the second. So before the customer
 * pays again, or orders for cash on delivery, the payment app is asked about the attempt the checkout remembers,
 * and the checkout is read once more after the answer.
 */
async function readEarlierCardAttempt(
	checkout: ServerCheckout,
	localeSlug?: string,
): Promise<EarlierCardAttempt> {
	const transactionId = checkout.cardAttempt;
	if (!transactionId) return { kind: "unpaid" };

	const answer = await processCheckoutTransactionAction({ id: transactionId }, localeSlug);
	const reading =
		answer.ok && answer.data.transaction?.id === transactionId ? readGatewayAnswer(answer.data) : "unread";
	const live = await fetchCheckoutOnServer(checkout.id, localeSlug);
	if (!live.ok || !live.checkout) return { kind: "unknown" };
	if (getCheckoutPaymentCoverage(live.checkout) !== "none") return { kind: "held", checkout: live.checkout };
	return { kind: reading === "notFinished" ? "unpaid" : "unknown" };
}

/**
 * Written after Saleor made the transaction and before the browser gets the secret to confirm it with. A refused or
 * lost write does not stop the sale (a company checkout may refuse changes while a payment is open): the customer
 * then has the protection of the tab alone, and the log says so.
 */
async function rememberCardAttempt(checkoutId: string, transactionId: string): Promise<void> {
	const result = await executePublicGraphQL(metadataUpdateDoc, {
		variables: { checkoutId, input: [{ key: CARD_ATTEMPT_KEY, value: transactionId }] },
		cache: "no-cache",
	});
	const errors = result.ok ? result.data.updateMetadata?.errors ?? [] : null;
	if (errors?.length === 0) return;
	console.warn(
		"[checkout] card attempt not recorded:",
		errors ? errors.map((error) => error.code).join() : "request failed",
	);
}

export async function initializeCheckoutTransactionAction(
	variables: TransactionInitializeMutationVariables,
	localeSlug?: string,
	terms?: PaymentTerms,
): Promise<TransactionInitializeActionResult> {
	// The guards return sk sentinels — translate at this boundary (the guard modules are
	// client-shared and cannot resolve server locale themselves).
	if (getDummyPaymentGuardError(variables.paymentGateway?.id)) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.testPaymentUnavailable") };
	}

	if (getStripePaymentGuardError(variables.paymentGateway?.id)) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.cardPaymentsDisabled") };
	}

	// Defense in depth: never trust the client-supplied amount, and check whether or not one was sent. The preflight
	// re-reads the checkout, confirms the B2B tax state where that workflow applies, and compares the live amount due
	// with the one the customer was shown. Saleor re-validates coverage at checkoutComplete; this keeps a wrong or
	// unconfirmed amount from being authorized at all.
	const preflight = await runPaymentPreflight(
		{ checkoutId: variables.checkoutId, expectedAmount: variables.amount },
		productionEvaluateB2bDeps(localeSlug),
	);
	if (preflight.kind !== "ready") {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			error: preflightMessage(t, preflight.code, preflight.cause),
			code: preflight.code,
			checkout: preflight.checkout,
		};
	}

	// Another tab can switch to COD with an identical total, or finish a payment while a
	// wallet is open. The live method, currency and payment state must still permit this intent.
	const live = preflight.checkout;
	if (
		!terms ||
		!matchesPaymentTerms(terms, live) ||
		live.id !== variables.checkoutId ||
		hasCodDeliverySelected(live) ||
		(getCheckoutPayAmount(live) ?? 0) <= 0 ||
		live.authorizeStatus !== "NONE" ||
		live.chargeStatus !== "NONE" ||
		!live.availablePaymentGateways?.some((gateway) => gateway.id === variables.paymentGateway?.id)
	) {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			code: "FINAL_STATE_UNCONFIRMED",
			error: t("checkout.payment.orderUpdated"),
			checkout: live,
		};
	}

	const earlier = await readEarlierCardAttempt(live, localeSlug);
	if (earlier.kind === "unknown") {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, unconfirmed: true, error: t("checkout.payment.orderUnconfirmed") };
	}
	if (earlier.kind === "held") {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			code: "FINAL_STATE_UNCONFIRMED",
			// The payment may still be settling, so nothing here claims that it went through.
			error: t(
				isCheckoutReadyToComplete(earlier.checkout)
					? "checkout.payment.authorizedBody"
					: "checkout.payment.partialCoverage",
			),
			checkout: earlier.checkout,
		};
	}

	const result = await executePublicGraphQL(transactionInitializeDoc, { variables, cache: "no-cache" });

	if (!result.ok) {
		return { ok: false, error: result.error.message };
	}

	const payload = result.data.transactionInitialize;
	if (!payload) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const t = await getPaymentActionTranslator(localeSlug);
		// The backend's own guard (MAKY-B2B-V1) on the same mutation, by code — never by its message.
		const code = paymentCodeOf(payload.errors.map((error) => error.code));
		if (code) {
			const live =
				code === "B2B_CONTEXT_CHANGED" ? await fetchCheckoutOnServer(variables.checkoutId, localeSlug) : null;
			return {
				ok: false,
				error: preflightMessage(t, code, "backend"),
				code,
				checkout: live?.ok ? live.checkout : null,
			};
		}
		return {
			ok: false,
			error: payload.errors[0].message ?? t("checkout.payment.gateways.paymentInitFailed"),
		};
	}

	// Only an attempt the browser can confirm may take money, so only that one is remembered.
	if (payload.transaction?.id && getStripeClientSecret(payload.data)) {
		await rememberCardAttempt(variables.checkoutId, payload.transaction.id);
	}

	return { ok: true, data: payload };
}

/** A B2B code of the backend on initialize/complete, as a payment preflight code. */
function paymentCodeOf(codes: ReadonlyArray<unknown>): PaymentPreflightCode | null {
	if (codes.some(isCheckoutLockedCode)) return "CHECKOUT_LOCKED";
	if (codes.some(isTaxContextChangedCode)) return "B2B_CONTEXT_CHANGED";
	return null;
}

function preflightMessage(
	t: Awaited<ReturnType<typeof getPaymentActionTranslator>>,
	code: PaymentPreflightCode,
	cause: string,
): string {
	switch (code) {
		case "TOTAL_CHANGED":
			return t("checkout.payment.totalChanged");
		case "B2B_CONTEXT_CHANGED":
			return t("checkout.payment.orderUpdated");
		case "CHECKOUT_LOCKED":
			return t("checkout.payment.checkoutLocked");
		case "FINAL_STATE_UNCONFIRMED":
			return cause === "checkout-read-failed" || cause === "checkout-not-found" || cause === "no-total"
				? t("checkout.errors.totalVerifyFailed")
				: t("checkout.payment.finalStateUnconfirmed");
	}
}

export async function processCheckoutTransactionAction(
	variables: TransactionProcessMutationVariables,
	localeSlug?: string,
): Promise<TransactionProcessActionResult> {
	// Mirror the initialize guards: when every integrated gateway is disabled for this
	// environment, a direct call to this action must not drive transactions either.
	if (!isStripePaymentEnabled() && !isDummyPaymentAllowed()) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.paymentsDisabled") };
	}

	const result = await executePublicGraphQL(transactionProcessDoc, { variables, cache: "no-cache" });

	if (!result.ok) {
		return { ok: false, error: result.error.message };
	}

	const payload = result.data.transactionProcess;
	if (!payload) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.errors.noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: payload.errors[0].message ?? t("checkout.errors.paymentProcessFailed") };
	}

	return { ok: true, data: payload };
}

/**
 * A checkout that Saleor would only have accepted as paid, and that is not.
 *
 * Cash on delivery needs the channel to take an order without a payment ("Allow unpaid orders"), and with that
 * switched on Saleor no longer refuses a card checkout whose payment does not cover it. This puts the refusal
 * back for the card path: where cash on delivery is on offer, an order with a sum to pay is only created without
 * a payment through `runCodCheckoutCompleteAction`. Checkouts that are offered no cash on delivery are left to
 * Saleor as before.
 */
function isUnpaidWhereCodIsOffered(checkout: ServerCheckout): boolean {
	const amount = getCheckoutPayAmount(checkout);
	return (
		amount !== null &&
		amount > 0 &&
		checkout.authorizeStatus !== "FULL" &&
		(checkout.shippingMethods ?? []).some(isCodMethod)
	);
}

/** How long a payment that has just been confirmed is given to show on the checkout before it is called unpaid. */
const PAYMENT_STATUS_SETTLE_MS = 1500;

/** How long before a checkout that could not be read is read once more. */
const CHECKOUT_READ_RETRY_MS = 500;

export async function runCheckoutCompleteAction(
	checkoutId: string,
	localeSlug?: string,
	freeOrder?: PaymentTerms,
): Promise<CheckoutCompleteActionResult> {
	let live = await fetchCheckoutOnServer(checkoutId, localeSlug);

	// Whether an order may be created without a payment is decided on this read (`isUnpaidWhereCodIsOffered`),
	// so a read that fails decides nothing and the order is not created on it. Until 2026-12-14 such a checkout was
	// handed to Saleor unread, and where the channel takes unpaid orders for cash on delivery Saleor would have
	// made an order of a card checkout that was not paid. It is read once more, and then refused in words that
	// do not ask for a second payment: a payment that was made stays on the checkout, and the page offers to
	// finish the order when it is loaded again.
	if (!live.ok) {
		await new Promise((resolve) => setTimeout(resolve, CHECKOUT_READ_RETRY_MS));
		live = await fetchCheckoutOnServer(checkoutId, localeSlug);
		if (!live.ok) {
			const t = await getPaymentActionTranslator(localeSlug);
			return { ok: false, error: t("checkout.payment.completeBlockedNoNewPayment") };
		}
	}

	if (
		freeOrder &&
		live.checkout &&
		(getCheckoutPayAmount(live.checkout) !== 0 || !matchesPaymentTerms(freeOrder, live.checkout))
	) {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			code: "TOTAL_CHANGED",
			checkout: live.checkout,
			error: t("checkout.payment.orderUpdated"),
		};
	}
	// A zero-total order never passes transactionInitialize, so its B2B state is confirmed here (zadanie 02, §4).
	// Only while the B2B checkout is switched on, and only for a zero total: a paid checkout completes on the
	// payment it already has, and nothing here may stand in its way.
	if (isB2bCheckoutUiEnabled()) {
		if (live.checkout && getCheckoutPayAmount(live.checkout) === 0 && live.checkout.b2bInput) {
			const preflight = await runPaymentPreflight(
				{ checkoutId, expectedAmount: 0 },
				productionEvaluateB2bDeps(localeSlug),
			);
			if (preflight.kind !== "ready") {
				const t = await getPaymentActionTranslator(localeSlug);
				return {
					ok: false,
					error: preflightMessage(t, preflight.code, preflight.cause),
					code: preflight.code,
					checkout: preflight.checkout,
				};
			}
		}
	}

	// A checkout Saleor does not have (its order was placed, or it expired) is left to Saleor, as it always was:
	// nothing new can be ordered from it, and what is said about it is Saleor's to say.
	let latest = live.checkout;
	if (latest && isUnpaidWhereCodIsOffered(latest)) {
		await new Promise((resolve) => setTimeout(resolve, PAYMENT_STATUS_SETTLE_MS));
		const again = await fetchCheckoutOnServer(checkoutId, localeSlug);
		if (!again.ok || !again.checkout || isUnpaidWhereCodIsOffered(again.checkout)) {
			const t = await getPaymentActionTranslator(localeSlug);
			return { ok: false, error: t("checkout.payment.notFullyPaid") };
		}
		latest = again.checkout;
	}

	// A card return can race a change to cash on delivery. The courier must not collect
	// the money as well. A broken or missing delivery pair still carries the COD marker.
	if (latest && getCheckoutPayAmount(latest) !== 0 && hasCodDeliverySelected(latest)) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.payment.completeBlockedNoNewPayment") };
	}

	return completeCheckoutOnSaleor(checkoutId, localeSlug);
}

/**
 * Places an order that is paid on delivery (`lib/cod.ts`). Nothing the browser says is taken on trust: the
 * checkout is read again, its company tax state confirmed where that applies, the total compared with the one the
 * customer was shown, and the order is only created when the checkout really is on a cash-on-delivery delivery
 * and within its limit.
 */
export async function runCodCheckoutCompleteAction(
	checkoutId: string,
	expectedAmount: number,
	localeSlug?: string,
	terms?: PaymentTerms,
): Promise<CheckoutCompleteActionResult> {
	const preflight = await runPaymentPreflight(
		{ checkoutId, expectedAmount },
		productionEvaluateB2bDeps(localeSlug),
	);
	if (preflight.kind !== "ready") {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			error: preflightMessage(t, preflight.code, preflight.cause),
			code: preflight.code,
			checkout: preflight.checkout,
		};
	}

	const offer = codOffer(preflight.checkout);
	if (
		!offer?.selected ||
		!isWithinCodMax(offer, getCheckoutPayAmount(preflight.checkout)) ||
		(terms && !matchesPaymentTerms(terms, preflight.checkout)) ||
		(expectedAmount > 0 &&
			(preflight.checkout.authorizeStatus !== "NONE" || preflight.checkout.chargeStatus !== "NONE"))
	) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, error: t("checkout.payment.codUnavailable"), checkout: preflight.checkout };
	}

	// The courier must not collect money a card payment has already taken.
	const earlier = await readEarlierCardAttempt(preflight.checkout, localeSlug);
	if (earlier.kind === "unknown") {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, unconfirmed: true, error: t("checkout.payment.orderUnconfirmed") };
	}
	if (earlier.kind === "held") {
		const t = await getPaymentActionTranslator(localeSlug);
		return {
			ok: false,
			code: "FINAL_STATE_UNCONFIRMED",
			error: t("checkout.payment.coveredCod"),
			checkout: earlier.checkout,
		};
	}

	return completeCheckoutOnSaleor(checkoutId, localeSlug);
}

/** `checkoutComplete` itself and what follows it; the callers above decide whether it may run. */
async function completeCheckoutOnSaleor(
	checkoutId: string,
	localeSlug?: string,
): Promise<CheckoutCompleteActionResult> {
	const result = await executePublicGraphQL(completeDoc, {
		variables: { checkoutId },
		cache: "no-cache",
	});

	if (!result.ok) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, unconfirmed: true, error: t("checkout.payment.orderUnconfirmed") };
	}

	const payload = result.data.checkoutComplete;
	// A checkout which disappeared during completion may already have become an order.
	if (!payload || payload.errors?.some(({ code }) => code === "NOT_FOUND" || code === "GRAPHQL_ERROR")) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, unconfirmed: true, error: t("checkout.payment.orderUnconfirmed") };
	}

	if (payload.errors?.length) {
		const t = await getPaymentActionTranslator(localeSlug);
		const completeOrderFailed = t("checkout.payment.completeOrderFailed");
		const code = paymentCodeOf(payload.errors.map((error) => error.code));
		if (code) {
			// The payment may already be authorized: the message never asks for a new one. `B2B_TAX_CONTEXT_CHANGED` here
			// means the order would differ from the offer the payment was made for (contract revision 2, §8, also when
			// more was paid): no order was created, and Saleor releases that payment's money by its own mechanism.
			return {
				ok: false,
				error: t(
					code === "B2B_CONTEXT_CHANGED"
						? "checkout.payment.completeOfferChanged"
						: "checkout.payment.completeBlockedNoNewPayment",
				),
				code,
				fieldErrors: payload.errors.map((error) => ({
					field: error.field,
					message: error.message ?? completeOrderFailed,
					code: error.code,
				})),
			};
		}
		return {
			ok: false,
			error: payload.errors[0].message ?? completeOrderFailed,
			fieldErrors: payload.errors.map((error) => ({
				field: error.field,
				message: error.message ?? completeOrderFailed,
				code: error.code,
			})),
		};
	}

	const orderId = payload.order?.id;
	if (!orderId) {
		const t = await getPaymentActionTranslator(localeSlug);
		return { ok: false, unconfirmed: true, error: t("checkout.payment.orderUnconfirmed") };
	}

	// Return orderId for the client `navigateToOrderConfirmation()` — do not `redirect()` here
	// (see @/checkout/lib/navigate-to-order).
	forgetCheckoutAfterOrder(checkoutId, payload.order?.channel?.slug);

	return { ok: true, orderId };
}

/**
 * Cookie clear + cart/chrome revalidation run in `after()` so the client can leave `/checkout?checkout=…`
 * first (B.4.5).
 */
function forgetCheckoutAfterOrder(checkoutId: string, channelSlug: string | null | undefined): void {
	after(async () => {
		await clearCheckoutCookieByValue(checkoutId);
		if (channelSlug) {
			revalidateStorefrontBrowsePath(channelSlug, "/cart");
			revalidateStorefrontChrome(channelSlug);
		}
	});
}

/**
 * Finds the order of a checkout whose order request got no answer (the verification screen asks).
 *
 * Saleor has no public way to look an order up by its checkout. What it does have: `checkoutComplete` for a
 * checkout that no longer exists returns the order that was made from it, or `NOT_FOUND` when there is none
 * (`saleor/graphql/checkout/mutations/checkout_complete.py`, read 2026-12-18). So the mutation is sent here for
 * one case only: Saleor's own read, made just before, no longer returns this checkout. A checkout that is still
 * there is handed back untouched and nothing is completed, so this can never place an order: it can only find
 * one. (A checkout the read hides because its channel was switched off is refused by `checkoutComplete` too.)
 */
export async function findPlacedOrderAction(
	checkoutId: string,
	localeSlug?: string,
): Promise<PlacedOrderLookupResult> {
	const live = await fetchCheckoutOnServer(checkoutId, localeSlug);
	if (!live.ok) return { status: "unknown" };
	if (live.checkout !== null) return { status: "open", checkout: live.checkout };

	const result = await executePublicGraphQL(completeDoc, {
		variables: { checkoutId },
		cache: "no-cache",
	});
	if (!result.ok) return { status: "unknown" };

	const payload = result.data.checkoutComplete;
	const orderId = payload?.order?.id;
	if (orderId) {
		forgetCheckoutAfterOrder(checkoutId, payload.order?.channel?.slug);
		return { status: "placed", orderId };
	}
	if (payload?.errors?.length && payload.errors.every(({ code }) => code === "NOT_FOUND")) {
		return { status: "gone" };
	}
	return { status: "unknown" };
}
