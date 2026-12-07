"use client";

import { useEffect } from "react";

import type { ServerOrder } from "@/checkout/lib/checkout-types";
import { tabStorage } from "@/lib/analytics/purchase-marker";
import { pushPurchaseOnce } from "@/lib/analytics/push-purchase";

type DataLayerWindow = Window & { dataLayer?: unknown[] };

function localStorageOrNull(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

/**
 * Puts the GA4 `purchase` event of a newly placed order into `dataLayer`, once (`push-purchase.ts`).
 *
 * Renders nothing. The tags that read the event (GA4, the Google Ads conversion) are set up in GTM, and
 * Consent Mode decides there what they may send, so the event goes into `dataLayer` whatever the consent,
 * as every other event does. Only the hashed e-mail and phone wait for consent (`purchase-user-data.ts`).
 */
export function PurchaseDataLayer({ orderId, order }: { orderId: string | null; order: ServerOrder | null }) {
	useEffect(() => {
		const w = window as DataLayerWindow;
		w.dataLayer = w.dataLayer || [];
		void pushPurchaseOnce(orderId, order, {
			tabStorage: tabStorage(),
			consentStorage: localStorageOrNull(),
			// Through the array's own push, which the URL redaction (`analytics-url-redaction.ts`) and the tag
			// manager wrap.
			dataLayer: { push: (...items: unknown[]) => w.dataLayer!.push(...items) },
		}).catch((error: unknown) => console.error("[purchase] measurement failed:", error));
		// Runs once for the order the page was rendered with.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [orderId]);

	return null;
}
