"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { parseLinkFragment, type LinkFragment, type LinkPurpose } from "@/lib/reviews/link-fragment";

/** A link behind "#" that was read: usable (`ok`) or not (`invalid`). No link is `null`. */
export type TakenLink = Exclude<LinkFragment, { status: "none" }>;

/** What the page took from its address, and for which page. A link of one page is never read on another. */
let taken: { readonly path: string; readonly link: TakenLink } | null = null;

/**
 * The part of the address behind "#". A browser never sends it to a server, so it is in no log and no
 * referrer; it is taken out of the address bar at the first look, before anything else on the page can read
 * it, and kept only in the memory of this page. That holds for a link that cannot be read as well: a mistyped or
 * cut-off link is not left in the address bar or the history, and it replaces what an earlier link on this page
 * had left, so it never reads as that one.
 */
export function takeFromAddress(purpose: LinkPurpose): TakenLink | null {
	const { hash, pathname, search } = window.location;
	if (hash.length > 1) {
		const read = parseLinkFragment(hash, purpose);
		if (read.status !== "none") taken = { path: pathname, link: read };
		window.history.replaceState(window.history.state, "", pathname + search);
	}
	return taken?.path === pathname ? taken.link : null;
}

function onHash(notify: () => void): () => void {
	window.addEventListener("hashchange", notify);
	return () => window.removeEventListener("hashchange", notify);
}

/** For tests: forgets what an earlier page left. */
export function forgetTakenLinks(): void {
	taken = null;
}

/** The link in the address of this page, read for what the page is for. `null` on the server and without a link. */
export function useLinkToken(purpose: LinkPurpose): readonly [TakenLink | null, () => void] {
	const [dropped, setDropped] = useState<TakenLink | null>(null);
	const link = useSyncExternalStore(
		onHash,
		() => takeFromAddress(purpose),
		() => null,
	);
	const forget = useCallback(() => {
		setDropped(taken?.link ?? null);
		taken = null;
	}, []);
	useEffect(() => {
		if (!link) return;
		// The router remembers the address the page was opened with and would write it back at the next refresh.
		// Called without the router's own state the same call reaches it too, once it listens.
		const timer = setTimeout(() =>
			window.history.replaceState(null, "", window.location.pathname + window.location.search),
		);
		return () => clearTimeout(timer);
	}, [link]);
	return [link && link !== dropped ? link : null, forget];
}
