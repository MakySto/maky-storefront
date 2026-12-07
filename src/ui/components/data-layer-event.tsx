"use client";

import { useEffect } from "react";

import {
	pushEcommerceEvent,
	type EcommerceEventName,
	type EcommercePayload,
} from "@/lib/analytics/ecommerce";

/**
 * Puts one funnel event into `dataLayer` when the page shows what it is about (`lib/analytics/ecommerce.ts`): the
 * product page's `view_item`, a listing's `view_item_list`, the cart page's `view_cart`. Renders nothing.
 *
 * Once per `eventKey`: a re-render with the same key sends nothing, a new key (another variant chosen, another page
 * of a listing) sends the event again.
 */
export function DataLayerEvent({
	event,
	eventKey,
	payload,
}: {
	event: EcommerceEventName;
	eventKey: string;
	payload: EcommercePayload | null;
}) {
	useEffect(() => {
		pushEcommerceEvent(event, payload);
		// Sent for the key the page was rendered with; the payload belongs to that key.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [event, eventKey]);

	return null;
}
