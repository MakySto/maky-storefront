"use client";

import { useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import { throttle } from "lodash-es";
import { Button } from "@/ui/components/ui/button";
import { cn } from "@/lib/utils";
import { MAIN_BUY_BUTTON_SELECTOR, stickyBarShouldShow } from "./sticky-bar-visibility";
import { GateIcon, gateButtonKey, gateButtonLook, HELD_BACK_LABEL, useTyreSizeGate } from "./tyre-fit-box";

function subscribeToScroll(callback: () => void) {
	const handler = throttle(callback, 100);
	window.addEventListener("scroll", handler, { passive: true });
	return () => {
		handler.cancel();
		window.removeEventListener("scroll", handler);
	};
}

function getScrollSnapshot() {
	const mainButton = document.querySelector(MAIN_BUY_BUTTON_SELECTOR);
	return stickyBarShouldShow(mainButton ? mainButton.getBoundingClientRect().bottom : null);
}

function getServerScrollSnapshot() {
	return false;
}

interface StickyBarProps {
	productName: string;
	price: string;
	show?: boolean;
}

function StickyAddButton() {
	const { pending } = useFormStatus();
	// Was hardcoded English — "Add to bag" shipped on the Slovak storefront, on the
	// mobile buy bar of every product page. Both keys already existed in all twelve
	// locales; the button simply never used them.
	const tCommon = useTranslations("common");
	const tProduct = useTranslations("product");
	const tTyre = useTranslations("tyreSize");
	// A snow chain or sock needs its tyre size first: the bar says what the next step is and takes the customer to it
	// instead of submitting.
	const gate = useTyreSizeGate();
	const holdBack = gate !== null && !gate.complete ? gate : null;
	const look = gateButtonLook(holdBack);

	return (
		<Button
			type={holdBack ? "button" : "submit"}
			onClick={holdBack ? (event) => holdBack.take(event.currentTarget) : undefined}
			size="lg"
			disabled={pending}
			variant={look.variant}
			data-testid="sticky-buy-button"
			className={cn(
				"h-auto min-h-12 max-w-[58%] min-w-0 rounded-sm px-3 text-[0.9375rem] leading-tight font-bold whitespace-normal transition-none disabled:opacity-100 sm:px-6",
				look.className,
			)}
		>
			<GateIcon gate={holdBack} className="hidden size-4 shrink-0 min-[360px]:inline" />
			<span className={holdBack && !pending ? HELD_BACK_LABEL : "text-balance [overflow-wrap:anywhere]"}>
				{pending
					? tProduct("addingToCart")
					: holdBack
						? tTyre(gateButtonKey(holdBack))
						: tCommon("addToCart")}
			</span>
		</Button>
	);
}

export function StickyBar({ productName, price, show = false }: StickyBarProps) {
	const scrolledPastThreshold = useSyncExternalStore(
		subscribeToScroll,
		getScrollSnapshot,
		getServerScrollSnapshot,
	);

	// Only show if both conditions are met
	const isVisible = show && scrolledPastThreshold;

	return (
		<div
			className={cn(
				"border-border-subtle bg-surface-card fixed right-0 bottom-0 left-0 z-[var(--z-header)] border-t transition-transform duration-200 motion-reduce:transition-none md:hidden",
				// Stay flush with the screen edge, including inside the tyre gate.
				"mb-0!",
				isVisible ? "translate-y-0" : "translate-y-full",
			)}
			// Off screen is also out of reach: a hidden bar took keyboard focus and was read out to a screen reader.
			inert={!isVisible}
			aria-hidden={!isVisible}
		>
			<div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
				<div className="min-w-0 flex-1">
					<p className="text-text-secondary truncate text-[0.8125rem]">{productName}</p>
					<p className="text-price-current text-base leading-tight font-extrabold [overflow-wrap:anywhere] tabular-nums min-[360px]:text-lg">
						{price}
					</p>
				</div>
				<StickyAddButton />
			</div>
		</div>
	);
}
