"use client";

import { use, type ReactNode } from "react";

type Destination = "product" | "search" | "category";

// Only a normal client-side navigation arms the matching fallback. No URL, product,
// vehicle or customer is stored. Each tab owns its timer. Neither the request nor the
// destination waits for the timer, and a direct visit still gets the server skeleton.
let pending: { destination: Destination; ready: Promise<void> } | undefined;

export function beginCatalogueNavigation(destination: Destination) {
	const ready = new Promise<void>((resolve) => {
		window.setTimeout(() => {
			if (pending?.ready === ready) pending = undefined;
			resolve();
		}, 650);
	});
	pending = { destination, ready };
}

// Preserve the previous screen during fast transitions. Committing a placeholder
// immediately can throttle React's next reveal even when the response is ready.
export function CatalogueFallback({
	destination,
	children,
}: {
	destination: Destination;
	children: ReactNode;
}) {
	if (pending?.destination === destination) use(pending.ready);
	return children;
}
