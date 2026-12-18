"use client";

import { useState } from "react";
import { AlertCircle, LoaderCircle, Minus, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { QUANTITY_FALLBACK_MAX } from "@/ui/components/ui/quantity-limits";
import { PaymentLockRecovery } from "@/checkout/components/b2b/payment-lock-recovery";
import { buildCheckoutPath } from "@/session-bridge";
import { pushEcommerceEvent, type EcommerceItem } from "@/lib/analytics/ecommerce";
import { cartChangeEvent } from "@/lib/analytics/items";
import { useCartChange } from "./cart-context";
import { deleteCartLine, updateCartLineQuantity, type CartMutationResult } from "./actions";

type CartLineActionsProps = {
	channel: string;
	checkoutId: string;
	lineId: string;
	productName: string;
	quantity: number;
	trackInventory?: boolean | null;
	quantityAvailable?: number | null;
	quantityLimitPerCustomer?: number | null;
	className?: string;
	/**
	 * The line's item for the measurement (`lib/analytics/items.ts`): a confirmed change sends `add_to_cart` or
	 * `remove_from_cart` for the units it added or took away.
	 */
	analytics?: { currency: string | null; item: EcommerceItem } | null;
};

export function resolveMaximumQuantity({
	quantity,
	trackInventory,
	quantityAvailable,
	quantityLimitPerCustomer,
}: Pick<
	CartLineActionsProps,
	"quantity" | "trackInventory" | "quantityAvailable" | "quantityLimitPerCustomer"
>) {
	const limits = [quantityLimitPerCustomer].filter(
		(value): value is number => typeof value === "number" && value >= 0,
	);
	if (trackInventory === true && typeof quantityAvailable === "number") {
		limits.push(Math.max(0, quantityAvailable));
	}
	const configuredLimit = limits.length > 0 ? Math.min(...limits) : QUANTITY_FALLBACK_MAX;

	// An existing checkout can temporarily contain more units than Saleor now
	// reports as available. Never strand the shopper with an invalid control.
	return Math.max(quantity, configuredLimit);
}

type LineFailure = Extract<CartMutationResult, { ok: false }>;

export function CartLineError({ failure, quantity }: { failure: LineFailure; quantity: number }) {
	const t = useTranslations("cart");
	const message =
		failure.reason === "out-of-stock"
			? t("quantityUnavailable")
			: failure.reason === "quantity-limit"
				? t("quantityLimit")
				: t("updateFailed");
	return (
		<p role="alert" className="text-destructive flex basis-full items-start gap-1.5 text-xs leading-relaxed">
			<AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
			<span>
				{message}
				{"unchangedQuantity" in failure &&
					failure.unchangedQuantity === quantity &&
					` ${t("quantityUnchanged")}`}
			</span>
		</p>
	);
}

export function CartLineActions({
	channel,
	checkoutId,
	lineId,
	productName,
	quantity,
	trackInventory,
	quantityAvailable,
	quantityLimitPerCustomer,
	className,
	analytics,
}: CartLineActionsProps) {
	const t = useTranslations("cart");
	const tCommon = useTranslations("common");
	const [isPending, startTransition] = useCartChange();
	const [operation, setOperation] = useState<"update" | "remove" | null>(null);
	const [failure, setFailure] = useState<LineFailure | null>(null);
	// A change refused because a payment is in progress: the way out instead of "try again". The key starts it afresh.
	const [paymentLock, setPaymentLock] = useState({ key: 0, shown: false });
	const settle = (result: CartMutationResult, nextQuantity: number) => {
		if (result.ok) {
			const change = cartChangeEvent(analytics, quantity, nextQuantity);
			if (change) pushEcommerceEvent(change.event, change.payload);
		}
		if (!result.ok && result.reason === "payment-locked") {
			setFailure(null);
			setPaymentLock((current) => ({ key: current.key + 1, shown: true }));
			return;
		}
		setFailure(result.ok ? null : result);
	};
	const maximum = resolveMaximumQuantity({
		quantity,
		trackInventory,
		quantityAvailable,
		quantityLimitPerCustomer,
	});

	const update = (nextQuantity: number) => {
		if (isPending || nextQuantity < 1 || nextQuantity > maximum) return;
		setOperation("update");
		setFailure(null);
		setPaymentLock((current) => (current.shown ? { ...current, shown: false } : current));
		startTransition(async () => {
			try {
				settle(
					await updateCartLineQuantity(channel, checkoutId, lineId, nextQuantity, quantity),
					nextQuantity,
				);
			} catch {
				setFailure({ ok: false });
			} finally {
				setOperation(null);
			}
		});
	};

	const remove = () => {
		if (isPending) return;
		setOperation("remove");
		setFailure(null);
		setPaymentLock((current) => (current.shown ? { ...current, shown: false } : current));
		startTransition(async () => {
			try {
				settle(await deleteCartLine(channel, checkoutId, lineId), 0);
			} catch {
				setFailure({ ok: false });
			} finally {
				setOperation(null);
			}
		});
	};

	const controlClass =
		"inline-flex size-11 shrink-0 items-center justify-center rounded-xs transition-colors " +
		"hover:bg-surface-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring " +
		"disabled:pointer-events-none disabled:opacity-40";
	const isUpdating = isPending && operation === "update";
	const isRemoving = isPending && operation === "remove";

	return (
		<div className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
			<div className="border-border-default bg-surface-primary inline-flex items-center rounded-sm border">
				<button
					type="button"
					onClick={() => update(quantity - 1)}
					disabled={isPending || quantity <= 1}
					className={controlClass}
					aria-label={`${t("decreaseQuantity")}: ${productName}`}
				>
					<Minus className="h-4 w-4" aria-hidden />
				</button>
				<span
					className="grid min-w-7 place-items-center text-center text-base font-semibold tabular-nums"
					role="status"
					aria-live="polite"
					aria-label={t("quantityLabel", { quantity })}
				>
					{isUpdating ? (
						<LoaderCircle className="text-brand size-4 motion-safe:animate-spin" aria-hidden />
					) : (
						quantity
					)}
				</span>
				<button
					type="button"
					onClick={() => update(quantity + 1)}
					disabled={isPending || quantity >= maximum}
					className={controlClass}
					aria-label={`${t("increaseQuantity")}: ${productName}`}
				>
					<Plus className="h-4 w-4" aria-hidden />
				</button>
			</div>

			<button
				type="button"
				onClick={remove}
				disabled={isPending}
				className={cn(controlClass, "text-text-secondary hover:bg-status-danger-bg hover:text-status-danger")}
				aria-label={t("removeItemAria", { product: productName })}
				title={isRemoving ? t("removing") : t("remove")}
			>
				{isRemoving ? (
					<LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
				) : (
					<Trash2 className="size-[1.125rem]" strokeWidth={1.75} aria-hidden />
				)}
			</button>

			{isUpdating ? (
				<span className="sr-only" role="status">
					{tCommon("loading")}
				</span>
			) : null}

			{failure && <CartLineError failure={failure} quantity={quantity} />}

			{paymentLock.shown ? (
				<PaymentLockRecovery
					key={paymentLock.key}
					className="basis-full"
					checkoutId={checkoutId}
					channelSlug={channel}
					subject="cart"
					payOriginal={{ href: buildCheckoutPath({ checkoutId, step: "payment" }) }}
					finishOrder={{ href: buildCheckoutPath({ checkoutId, step: "payment" }) }}
				/>
			) : null}
		</div>
	);
}
