import { useSyncExternalStore } from "react";

/**
 * Where the customer is in the withdrawal form, kept in the address fragment.
 *
 * The fragment never leaves the browser and names only a step, so Back and Forward work while
 * nothing about the order or the customer is in the address. No fragment does anything by itself.
 */
export const WITHDRAWAL_FRAGMENT = "#odstupenie";

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	window.addEventListener("popstate", listener);
	window.addEventListener("hashchange", listener);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("popstate", listener);
		window.removeEventListener("hashchange", listener);
	};
}

export function useFragment(): string {
	return useSyncExternalStore(
		subscribe,
		() => window.location.hash,
		() => "",
	);
}

/** Next keeps its own router state in `history.state`; it copies that state into this entry itself. */
export function navigateFragment(fragment: string): void {
	const { pathname, search } = window.location;
	window.history.pushState(null, "", `${pathname}${search}${fragment}`);
	for (const listener of listeners) listener();
}
