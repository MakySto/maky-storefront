"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

let taken: string | null = null;

/**
 * The part of the address behind "#". A browser never sends it to a server, so it is in no log and no
 * referrer; it is taken out of the address bar at the first look, before anything else on the page can read
 * it, and kept only in the memory of this page.
 */
function take(): string | null {
	const hash = window.location.hash.slice(1);
	if (hash && /^[0-9A-Za-z._=-]{16,400}$/.test(hash)) {
		taken = hash;
		window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
	}
	return taken;
}

function onHash(notify: () => void): () => void {
	window.addEventListener("hashchange", notify);
	return () => window.removeEventListener("hashchange", notify);
}

/** The token and what follows it, split at the dots. `null` on the server and without a link. */
export function useLinkToken(): readonly [readonly string[] | null, () => void] {
	const [dropped, setDropped] = useState<string | null>(null);
	const hash = useSyncExternalStore(onHash, take, () => null);
	const forget = useCallback(() => {
		setDropped(taken);
		taken = null;
	}, []);
	useEffect(() => {
		if (!hash) return;
		// The router remembers the address the page was opened with and would write it back at the next refresh.
		// Called without the router's own state the same call reaches it too, once it listens.
		const timer = setTimeout(() =>
			window.history.replaceState(null, "", window.location.pathname + window.location.search),
		);
		return () => clearTimeout(timer);
	}, [hash]);
	return [hash && hash !== dropped ? hash.split(".") : null, forget];
}
