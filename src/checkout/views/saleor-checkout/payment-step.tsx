"use client";

import { useState, useCallback, useEffect, useRef, type FC } from "react";
import { ChevronLeft, AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { CHANNEL_MAP, REVERSE_MAP, marketHref } from "@/lib/channel-map";
import { useLocale } from "@/providers/locale-provider";
import { Button } from "@/ui/components/ui/button";
import { CheckoutSummaryContext, buildPaymentSummaryRows } from "./checkout-summary-context";
import { type CheckoutFragment, type CountryCode, type AddressFragment } from "@/checkout/graphql";
import { useCheckout } from "@/checkout/hooks/use-checkout";
import { useUser } from "@/checkout/hooks/use-user";
import { useCheckoutPayment } from "@/checkout/hooks/use-checkout-payment";
import { MobileStickyAction } from "./mobile-sticky-action";

import {
	PaymentGatewayAlerts,
	PaymentMethodArea,
	PaymentError,
	BillingAddressSection,
	type BillingAddressData,
} from "@/checkout/components/payment";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";
import { getFormattedMoney, formatMoneyWithFallback } from "@/checkout/lib/utils/money";
import { orderSubmitGate } from "@/checkout/lib/payment/order-submit-gate";
import { hasPaymentQuote, type PaymentChoiceState } from "@/checkout/lib/payment/payment-quote";
import { isCheckoutFreeOrder } from "@/checkout/lib/payment/checkout-pay-amount";
import {
	paymentCoverageNotice,
	shouldShowPaymentMethodArea,
} from "@/checkout/lib/payment/should-show-payment-method-area";
import { usesClientPaymentSubmit } from "@/checkout/lib/payment";
import {
	consumePaymentCompletionError,
	consumeVerificationNotice,
	setCheckoutPaymentBusy,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { AuthorizedPaymentRecovery } from "@/checkout/components/payment/stripe/authorized-payment-recovery";
import { useCheckoutPaymentReturnError } from "@/checkout/providers/checkout-payment-return-error";
import { useCheckoutB2b } from "@/checkout/providers/checkout-b2b";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { usePaymentInfoMeasurement } from "@/checkout/hooks/use-checkout-measurement";
import { defaultSameAsShipping } from "@/checkout/lib/b2b/company-form-state";
import { b2bStatusMessage } from "@/checkout/lib/b2b/status-message";
import { B2bBillingSummary } from "@/checkout/components/b2b/b2b-billing-summary";
import { B2bStatusNotice } from "@/checkout/components/b2b/b2b-status-notice";
import { PaymentLockRecovery } from "@/checkout/components/b2b/payment-lock-recovery";
import { withoutCountryBoundErrors } from "@/checkout/lib/address-errors";
import { PaymentLockReporterProvider } from "@/checkout/components/b2b/payment-lock-context";
import { OrderLegalNote } from "@/checkout/components/payment/order-legal-note";
import { CheckoutPromoCode } from "@/checkout/components/promo-code/checkout-promo-code";
import { PaymentMethodChoice } from "@/checkout/components/payment/cod/payment-method-choice";
import { CodOrderCheckout } from "@/checkout/components/payment/cod/cod-order-checkout";
import { codOffer, hasCodDeliverySelected, isWithinCodMax } from "@/checkout/lib/cod";
import { getCheckoutPayAmount } from "@/checkout/lib/payment/checkout-pay-amount";

interface PaymentStepProps {
	checkout: CheckoutFragment;
	onBack: () => void;
	onGoToInformation?: () => void;
}

/**
 * Payment step (E9 rewire, B.4.4): the mock card/PayPal/iDEAL selector is gone —
 * payment UI is resolved from `checkout.availablePaymentGateways` via the payment
 * registry (`PaymentGatewayAlerts` + `PaymentMethodArea`), and the pay pipeline
 * (billing update → live refetch → price-change guard → executePayment →
 * navigateToOrderConfirmation) lives in `useCheckoutPayment`.
 * Copy externalized to next-intl (`checkout.payment.*`, krok 2A).
 */
export const PaymentStep: FC<PaymentStepProps> = ({
	checkout: initialCheckout,
	onBack,
	onGoToInformation,
}) => {
	const t = useTranslations("checkout");
	const common = useTranslations("common");
	const footer = useTranslations("footer");
	const { locale } = useLocale();
	// Use live checkout data to ensure we have the latest total (including shipping)
	const { checkout: liveCheckout } = useCheckout();
	const checkout = liveCheckout || initialCheckout;

	const { user, authenticated } = useUser();
	const isShippingRequired = checkout.isShippingRequired;
	const hasShippingAddress = !!checkout.shippingAddress;
	const shippingAddress = checkout.shippingAddress;

	const [isPaymentBusy, setIsPaymentBusy] = useState(false);
	// From what is STORED, so Payment, Back/Forward and a reload agree: "same as delivery" only when there is no
	// billing address yet or the stored one is the delivery address. A different billing company is never
	// replaced by a copy of the delivery address (zadanie 02, §2).
	const [sameAsBilling, setSameAsBilling] = useState(() => defaultSameAsShipping(checkout));

	// Company purchase: the billing address (and company) was saved in the Information step and is not written
	// again here; the payment waits for the backend's confirmed state.
	const b2b = useCheckoutB2b();
	const { refreshCheckout, setCheckout, shippingCountries } = useCheckoutData();
	const preserveBilling = b2b.businessMode && Boolean(checkout.billingAddress);
	const b2bChecksTax = b2b.businessMode && b2b.euMarket;
	const { evaluate: evaluateB2b } = b2b;
	useEffect(() => {
		if (b2bChecksTax) void evaluateB2b("confirm");
	}, [b2bChecksTax, evaluateB2b]);
	const marketCountry = CHANNEL_MAP[REVERSE_MAP[checkout.channel.slug] ?? ""]?.country as
		| CountryCode
		| undefined;
	const defaultCountry =
		(marketCountry && shippingCountries.includes(marketCountry) ? marketCountry : shippingCountries[0]) ||
		"US";
	const [billingData, setBillingData] = useState<BillingAddressData>(() => ({
		countryCode: (checkout.billingAddress?.country?.code ||
			shippingAddress?.country?.code ||
			defaultCountry) as CountryCode,
		formData: {
			firstName: checkout.billingAddress?.firstName || "",
			lastName: checkout.billingAddress?.lastName || "",
			streetAddress1: checkout.billingAddress?.streetAddress1 || "",
			streetAddress2: checkout.billingAddress?.streetAddress2 || "",
			companyName: checkout.billingAddress?.companyName || "",
			city: checkout.billingAddress?.city || "",
			postalCode: checkout.billingAddress?.postalCode || "",
			countryArea: checkout.billingAddress?.countryArea || "",
			phone: checkout.billingAddress?.phone || "",
		},
	}));

	// The billing section owns the draft. Re-reading totals after a method change also returns a new
	// address object. Copying that snapshot here would silently submit different data from the visible form.
	const [paymentChoice, setPaymentChoice] = useState<PaymentChoiceState>("ready");
	const isChoosingPayment = paymentChoice !== "ready";
	const retryPaymentQuote = async () => {
		setPaymentChoice("saving");
		let verified = false;
		try {
			const quote = await refreshCheckout({ updateState: false });
			if (hasPaymentQuote(checkout, quote)) {
				setCheckout(quote);
				verified = true;
			}
		} catch {
			// A refused read keeps the retry visible. It can never submit the order.
		} finally {
			setPaymentChoice(verified ? "ready" : "unverified");
		}
	};

	const {
		submit,
		errors,
		setPaymentError,
		setBillingErrors,
		setPriceChangeNotice,
		priceChangeNotice,
		provider,
		canSubmit,
		isLoading,
		isCompletingOrder,
	} = useCheckoutPayment({
		checkout,
		submissionBlocked: isChoosingPayment || isPaymentBusy,
		billingData,
		sameAsBilling,
		hasShippingAddress,
		shippingAddress,
		userAddresses: user?.addresses,
		authenticated,
		preserveBilling,
	});

	const isFreeOrder = isCheckoutFreeOrder(checkout);

	// Cash on delivery (`lib/cod.ts`): on offer when the chosen delivery has a cash-on-delivery version in Saleor.
	// Not for an order with nothing to pay, and not once a card payment already covers the order.
	const cod = codOffer(checkout);
	const showPaymentMethods = shouldShowPaymentMethodArea(checkout);
	const coverageNotice = paymentCoverageNotice(checkout, hasCodDeliverySelected(checkout));
	const codOnOffer = cod !== null && showPaymentMethods && (cod.selected || !isFreeOrder);
	const codSelected = codOnOffer && Boolean(cod?.selected);
	const codWithinMax = cod !== null && isWithinCodMax(cod, getCheckoutPayAmount(checkout));
	// With cash on delivery the order button is its own (as with Stripe), never the shared Pay row of a provider.
	const usesClientSubmit = usesClientPaymentSubmit(provider) || codSelected || !showPaymentMethods;

	// `add_payment_info` (`lib/analytics/checkout-events.ts`): every payment form reports here that the customer has
	// submitted it, cash on delivery, the card or wallet form and the free order alike.
	const measurePaymentInfo = usePaymentInfoMeasurement(checkout);
	// Stable between renders, as `setIsPaymentBusy` was: the express checkout keeps it in a callback's dependencies.
	const onPaymentActivityChange = useCallback(
		(active: boolean) => {
			if (active) measurePaymentInfo(codSelected ? "cash_on_delivery" : "online");
			setIsPaymentBusy(active);
		},
		[measurePaymentInfo, codSelected],
	);

	const { error: returnError, clearError: clearReturnError } = useCheckoutPaymentReturnError();

	const handlePaymentError = useCallback(
		(message: string, kind?: "notice") => {
			clearReturnError();
			setPaymentError(message, kind);
		},
		[clearReturnError, setPaymentError],
	);

	// A refusal is about the way of paying it was given for, so it goes once the customer chooses another one.
	const paymentRefusal = errors.payment || errors.notice || returnError;
	const changePaymentChoice = useCallback(
		(choice: PaymentChoiceState) => {
			if (choice === "saving" && paymentRefusal) handlePaymentError("");
			setPaymentChoice(choice);
		},
		[handlePaymentError, paymentRefusal],
	);

	// A payment already in progress refused a new one (contract revision 2, §5): the panel that ends it takes the place
	// of the error line. The key starts it afresh each time.
	const [paymentLock, setPaymentLock] = useState({ key: 0, shown: false });
	const reportPaymentLock = useCallback(() => {
		clearReturnError();
		setPaymentError("");
		setPaymentLock((current) => ({ key: current.key + 1, shown: true }));
	}, [clearReturnError, setPaymentError]);

	useEffect(() => {
		// Move a return error from the checkout shell to this visit of the step, once.
		// A refused completion may also have left a copy during the processing-screen transition.
		const stashedError = consumePaymentCompletionError();
		const notice = consumeVerificationNotice(checkout.id);
		const message = returnError || stashedError;
		if (message) handlePaymentError(message);
		else if (notice) handlePaymentError(notice, "notice");
	}, [checkout.id, handlePaymentError, returnError]);

	const handleBillingDataChange = useCallback((data: BillingAddressData) => {
		setBillingData(data);
	}, []);

	// Another billing country: a refusal of the postal code, province or phone was about the one before.
	const billingCountry = billingData.countryCode;
	const lastBillingCountry = useRef(billingCountry);
	useEffect(() => {
		if (lastBillingCountry.current === billingCountry) return;
		lastBillingCountry.current = billingCountry;
		const kept = withoutCountryBoundErrors(errors);
		if (kept !== errors) setBillingErrors(kept);
	}, [billingCountry, errors, setBillingErrors]);

	// Summary rows for context display
	const summaryRows = buildPaymentSummaryRows(checkout, locale);

	// Handle step navigation from summary
	const handleGoToStep = (step: number) => {
		if (step === 1 && onGoToInformation) {
			onGoToInformation();
		} else if (step === 2) {
			onBack();
		}
	};

	const total = checkout.totalPrice?.gross;
	const totalStr = formatMoneyWithFallback(total, locale);

	const buttonText = isLoading
		? isCompletingOrder
			? t("payment.creatingOrder")
			: t("payment.processingPayment")
		: t("placeOrder");

	// A delivery address stored before the phone became required (a cart from an earlier visit) has none: the
	// customer adds it in the first step before anything can be paid.
	const deliveryPhoneMissing = isShippingRequired && hasShippingAddress && !shippingAddress?.phone?.trim();

	const isDisabled =
		isChoosingPayment ||
		isPaymentBusy ||
		isLoading ||
		(!canSubmit && !isFreeOrder) ||
		!b2b.gate.allowed ||
		deliveryPhoneMissing;

	// The checkout around this step locks its own ways out (header steps, logo, the summary's cart link) while an
	// attempt runs: the customer must not change the order that is being paid for.
	const paymentInProgress = isPaymentBusy || isLoading || paymentChoice === "saving";
	useEffect(() => {
		setCheckoutPaymentBusy(paymentInProgress);
	}, [paymentInProgress]);
	useEffect(() => () => setCheckoutPaymentBusy(false), []);

	const b2bStatus = b2bChecksTax
		? b2bStatusMessage({
				outcome: b2b.outcome,
				pending: b2b.pending || (b2b.outcome === null && !b2b.gate.allowed),
				vies: b2b.vies,
				hasVatId: Boolean(b2b.input?.vatId),
				exemptionAvailable: b2b.exemptionAvailable,
			})
		: null;
	// "Pokračovať s DPH" confirms THIS taxed total; once confirmed the sentence stays, the button goes.
	const offerTaxedConfirmation = b2b.gate.state === "needs_confirmation";
	// The company check found the checkout locked: the same panel as a refused payment.
	const outcomeLocked = b2bStatus !== null && b2b.outcome?.kind === "locked";
	const showPaymentLock = b2b.config.uiEnabled && (paymentLock.shown || outcomeLocked);

	const paymentContent = (
		<>
			{priceChangeNotice ? (
				<div
					className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
					role="status"
				>
					<AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
					<div>
						<p className="font-medium text-amber-800">
							{priceChangeNotice.reason === "b2b"
								? t("payment.orderUpdated")
								: t("payment.priceChangedTitle")}
						</p>
						<p className="mt-1 text-sm text-amber-700">
							{t("payment.priceChangedBody", {
								previousTotal: getFormattedMoney(
									{
										amount: priceChangeNotice.previousAmount,
										currency: priceChangeNotice.currency,
									},
									false,
									locale,
								),
								newTotal: getFormattedMoney(
									{
										amount: priceChangeNotice.newAmount,
										currency: priceChangeNotice.currency,
									},
									false,
									locale,
								),
							})}
						</p>
					</div>
				</div>
			) : null}

			<CheckoutSummaryContext
				checkout={checkout}
				rows={summaryRows}
				onGoToStep={paymentInProgress ? undefined : handleGoToStep}
			/>

			<PaymentGatewayAlerts gateways={checkout.availablePaymentGateways} />

			{coverageNotice ? (
				<div className="space-y-2">
					<PaymentError
						kind="notice"
						message={
							coverageNotice === "partialCoverage"
								? t("payment.partialCoverage")
								: coverageNotice === "coveredCod"
									? t("payment.coveredCod")
									: t("payment.verificationUnavailable")
						}
					/>
					<div className="flex flex-wrap items-center gap-x-5 gap-y-2">
						{cod?.selected && coverageNotice !== "verificationUnavailable" && (
							<PaymentMethodChoice
								checkout={checkout}
								offer={cod}
								removeOnly
								disabled={paymentInProgress || isChoosingPayment}
								onChoiceChange={changePaymentChoice}
							/>
						)}
						<a
							className="text-text-link inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
							href={marketHref(checkout.channel.slug, "/kontakt")}
							target="_blank"
							rel="noopener noreferrer"
						>
							{footer("contactUs")}
						</a>
					</div>
				</div>
			) : usesClientSubmit && !isFreeOrder && !codSelected ? (
				<AuthorizedPaymentRecovery checkout={checkout} onError={handlePaymentError} />
			) : null}

			{/* A checkout that already holds a payment, or a part of it, has nothing left to fail but the order itself. */}
			<PaymentError
				kind={
					errors.notice
						? "notice"
						: errors.billing
							? "billing"
							: codSelected || isFreeOrder || !showPaymentMethods
								? "order"
								: "payment"
				}
				message={errors.notice || errors.billing || errors.payment || returnError || undefined}
			/>

			{/* Client-submit (Stripe): billing ABOVE the payment UI so the Pay button — rendered
			    inside the Stripe form — is the LAST interaction on the page. Server-submit keeps
			    billing above the shared Pay row at the bottom. */}
			{b2b.businessMode && b2b.input ? (
				<B2bBillingSummary
					billingAddress={checkout.billingAddress}
					input={b2b.input}
					onEdit={onGoToInformation}
					disabled={paymentInProgress}
				/>
			) : (
				<BillingAddressSection
					defaultCountry={defaultCountry}
					disabled={paymentInProgress}
					billingAddress={checkout.billingAddress}
					shippingAddress={shippingAddress}
					userAddresses={authenticated ? (user?.addresses as AddressFragment[]) : undefined}
					defaultBillingAddressId={user?.defaultBillingAddress?.id}
					isShippingRequired={isShippingRequired}
					errors={errors}
					onChange={handleBillingDataChange}
					onSameAsShippingChange={setSameAsBilling}
					initialSameAsShipping={sameAsBilling}
				/>
			)}

			{showPaymentLock ? (
				<div inert={paymentInProgress}>
					<PaymentLockRecovery
						key={paymentLock.key}
						checkoutId={checkout.id}
						channelSlug={checkout.channel.slug}
						localeSlug={locale}
						subject="payment"
						onReleased={() => {
							// Stays on screen to say so; the new quote is confirmed before anything can be paid again.
							setPaymentLock((current) => ({ ...current, shown: true }));
							void refreshCheckout().then(() => (b2bChecksTax ? b2b.evaluate("confirm") : undefined));
						}}
						finishOrder={{ onClick: () => void refreshCheckout() }}
					/>
				</div>
			) : null}

			{b2bStatus && !outcomeLocked ? (
				<B2bStatusNotice
					message={b2bStatus}
					pending={b2b.pending || paymentInProgress}
					detail={offerTaxedConfirmation ? t("b2b.taxedTotal", { total: totalStr }) : undefined}
					on={{
						continueWithVat: offerTaxedConfirmation ? () => b2b.confirmTaxed() : undefined,
						retry: () => void b2b.evaluate("evaluate"),
						recheck: () => void b2b.evaluate("confirm"),
						refreshStatus: () => {
							void refreshCheckout().then(() => b2b.evaluate("confirm"));
						},
					}}
				/>
			) : null}

			{deliveryPhoneMissing ? (
				<div
					className="bg-status-warning-bg border-status-warning-border text-foreground flex items-start gap-3 rounded-lg border p-4"
					role="alert"
				>
					<AlertTriangle className="text-status-warning mt-0.5 h-5 w-5 shrink-0" />
					<div className="space-y-2">
						<p className="text-sm">{t("payment.deliveryPhoneMissing")}</p>
						{onGoToInformation ? (
							<button
								type="button"
								onClick={onGoToInformation}
								disabled={paymentInProgress}
								className="text-sm font-medium underline underline-offset-2 hover:no-underline"
							>
								{t("payment.addDeliveryPhone")}
							</button>
						) : null}
					</div>
				</div>
			) : null}

			{/* A discount code or a gift card: here, where the final sum is in view and a delivery is already chosen
			    (a delivery voucher needs one). Locked while a payment is being confirmed. */}
			<CheckoutPromoCode checkout={checkout} disabled={paymentInProgress || isChoosingPayment} />

			{codOnOffer && cod && b2b.gate.allowed && !deliveryPhoneMissing ? (
				<PaymentMethodChoice
					checkout={checkout}
					offer={cod}
					disabled={paymentInProgress || isChoosingPayment}
					onChoiceChange={changePaymentChoice}
				/>
			) : null}

			{paymentChoice === "saving" ? (
				// A `div`: the spinner is one, and a paragraph cannot hold it.
				<div role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
					<LoadingSpinner />
					{t("payment.loadingTotal")}
				</div>
			) : paymentChoice === "unverified" ? (
				<div role="alert" className="space-y-2 text-sm">
					<p className="text-destructive">{t("payment.totalsRefreshFailed")}</p>
					<Button
						type="button"
						variant="outline-solid"
						onClick={() => void orderSubmitGate.run(retryPaymentQuote)}
					>
						{common("retry")}
					</Button>
				</div>
			) : null}

			{codSelected && cod ? (
				b2b.gate.allowed && !deliveryPhoneMissing && codWithinMax ? (
					<CodOrderCheckout
						checkout={checkout}
						offer={cod}
						billing={{
							billingData,
							sameAsBilling,
							hasShippingAddress,
							shippingAddress,
							userAddresses: user?.addresses,
							authenticated,
							preserveBilling,
						}}
						disabled={isChoosingPayment || paymentInProgress}
						onError={handlePaymentError}
						onBillingErrors={setBillingErrors}
						onPaymentActivityChange={onPaymentActivityChange}
					/>
				) : null
			) : paymentChoice !== "unverified" &&
			  showPaymentMethods &&
			  b2b.gate.allowed &&
			  !deliveryPhoneMissing ? (
				<PaymentMethodArea
					disabled={isChoosingPayment}
					provider={provider}
					checkout={checkout}
					billing={{
						billingData,
						sameAsBilling,
						hasShippingAddress,
						shippingAddress,
						userAddresses: user?.addresses,
						authenticated,
						preserveBilling,
					}}
					onPaymentError={handlePaymentError}
					onBillingErrors={setBillingErrors}
					onPriceChangeNotice={setPriceChangeNotice}
					onPaymentActivityChange={onPaymentActivityChange}
				/>
			) : null}

			{!usesClientSubmit ? <OrderLegalNote channelSlug={checkout.channel.slug} /> : null}

			<div className="flex flex-wrap items-center justify-between gap-3">
				<button
					type="button"
					onClick={onBack}
					disabled={paymentInProgress}
					className="text-brand hover:text-brand-strong flex min-h-11 items-center gap-1 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50"
				>
					<ChevronLeft className="h-4 w-4" />
					{isShippingRequired ? t("common.backToShipping") : t("common.backToInformation")}
				</button>
				{!usesClientSubmit ? (
					<Button
						type="submit"
						disabled={isDisabled}
						className="hidden h-auto min-h-13 min-w-[200px] flex-wrap rounded-sm px-6 text-base font-bold whitespace-normal md:flex"
					>
						{isLoading ? (
							<span className="flex items-center gap-2">
								<LoadingSpinner />
								{buttonText}
							</span>
						) : (
							<>
								{buttonText}
								<span className="tabular-nums">· {totalStr}</span>
							</>
						)}
					</Button>
				) : null}
			</div>

			{!usesClientSubmit ? (
				<MobileStickyAction label={buttonText} isLoading={isLoading} disabled={isDisabled} total={totalStr} />
			) : null}
		</>
	);

	return (
		<PaymentLockReporterProvider value={b2b.config.uiEnabled ? reportPaymentLock : null}>
			{usesClientSubmit ? (
				<div className="space-y-6">{paymentContent}</div>
			) : (
				<form className="space-y-6" onSubmit={isDisabled ? (event) => event.preventDefault() : submit}>
					{paymentContent}
				</form>
			)}
		</PaymentLockReporterProvider>
	);
};
