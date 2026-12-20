"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { browserUserHint } from "./browser-session";
import { logout } from "./bff-client";
import { marketHref } from "@/lib/channel-map";

const SESSION_CHANGE_KEY = "maky:session-change";

function lastChange() {
	try {
		return window.localStorage.getItem(SESSION_CHANGE_KEY);
	} catch {
		return undefined;
	}
}

function sessionChannel() {
	try {
		return new window.BroadcastChannel(SESSION_CHANGE_KEY);
	} catch {
		return undefined;
	}
}

export async function logoutToHome(channel: string) {
	await logout();
	announceSessionChange();
	// Discard the entire document, including the original inline RSC data.
	window.location.replace(marketHref(channel));
}

export function announceSessionChange() {
	try {
		// Just a timestamp. Other tabs and frozen documents share no identity data.
		window.localStorage.setItem(SESSION_CHANGE_KEY, String(Date.now()));
	} catch {
		// Reuse this document’s listener. A separate sender would also deliver to
		// the initiating tab and could interrupt its own navigation.
		const own = watches.get(window)?.bus;
		const bus = own ?? sessionChannel();
		try {
			bus?.postMessage("changed");
		} catch {
			// A browser may disable both storage and cross-tab messages.
		} finally {
			if (!own) bus?.close();
		}
	}
}

// A signed-in menu and an account layout can coexist. Each needs protection
// independently, but the document must only navigate once for a given change.
const watches = new WeakMap<Window, ReturnType<typeof subscribe>>();

function subscribe(channel: string) {
	const initial = lastChange();
	// Keep no credentials. Compare browser hints with each other, not with
	// server data, when a frozen document may have missed both notifications.
	const viewer = browserUserHint();
	let leaving = false;
	const leave = () => {
		if (leaving) return;
		leaving = true;
		document.body.hidden = true;
		window.location.replace(marketHref(channel));
	};
	const reload = () => {
		if (leaving) return;
		leaving = true;
		document.body.hidden = true;
		window.location.reload();
	};
	const onStorage = (event: StorageEvent) => {
		if (event.key === SESSION_CHANGE_KEY && event.newValue) leave();
	};
	const onHide = (event: PageTransitionEvent) => {
		if (event.persisted) document.body.hidden = true;
	};
	const changedWhileAway = () => {
		const current = browserUserHint();
		return current !== viewer || current === null;
	};
	const resume = () => {
		if (leaving) return;
		const current = lastChange();
		if (initial === undefined || current === undefined || viewer === undefined) reload();
		else if (current !== initial || changedWhileAway()) leave();
		else document.body.hidden = false;
	};
	const onShow = (event: PageTransitionEvent) => {
		if (event.persisted) resume();
	};
	// Storage can be readable while a write in another tab fails with a quota error.
	const bus = sessionChannel();
	if (bus) bus.onmessage = leave;
	window.addEventListener("storage", onStorage);
	window.addEventListener("pagehide", onHide);
	window.addEventListener("pageshow", onShow);
	return {
		users: 0,
		resume,
		changedWhileAway,
		bus,
		initial,
		leave,
		reload,
		dispose() {
			bus?.close();
			window.removeEventListener("storage", onStorage);
			window.removeEventListener("pagehide", onHide);
			window.removeEventListener("pageshow", onShow);
		},
	};
}

// Two visible windows can change focus without changing visibility. When neither
// storage nor cross-tab messages work, check the account on return. A focus event
// must never unmask a frozen document before pageshow has revalidated it.
function watchAccount(watch: ReturnType<typeof subscribe>) {
	const onFocus = () => {
		if (!document.hidden && !document.body.hidden && watch.changedWhileAway()) watch.leave();
	};
	const onVisibility = () => {
		if (document.hidden) {
			if (!watch.bus || lastChange() === undefined) document.body.hidden = true;
		} else if (document.body.hidden) {
			watch.resume();
		} else {
			onFocus();
		}
	};
	document.addEventListener("visibilitychange", onVisibility);
	window.addEventListener("focus", onFocus);
	return () => {
		document.removeEventListener("visibilitychange", onVisibility);
		window.removeEventListener("focus", onFocus);
	};
}

export function watchForSessionChange(channel: string, cameWithDocument = true, account = false) {
	const watch = watches.get(window) ?? subscribe(channel);
	watches.set(window, watch);
	watch.users++;
	const stopAccount = account ? watchAccount(watch) : undefined;
	// Only the initial HTML can miss a change before hydration. A guest product
	// can gain its first signed-in menu much later, e.g. after adding an item.
	const stamp = Number(watch.initial);
	if (stamp > performance.timeOrigin && stamp <= Date.now()) {
		if (cameWithDocument) watch.leave();
		// A delayed account response may predate the change. Recheck at the
		// current URL, without sending a shopper back home on public pages.
		else if (account) watch.reload();
	}
	return () => {
		stopAccount?.();
		if (--watch.users === 0) {
			watch.dispose();
			watches.delete(window);
		}
	};
}

const never = () => () => {};

/** Only the initial server HTML uses the server snapshot. */
export function useHydrating() {
	return useSyncExternalStore(
		never,
		() => false,
		() => true,
	);
}

/** Protect the account itself even if the header could not read the user. */
export function useSessionWatch(channel: string, account = false) {
	const hydrating = useHydrating();
	const [cameWithDocument] = useState(hydrating);
	useEffect(
		() => watchForSessionChange(channel, cameWithDocument, account),
		[channel, cameWithDocument, account],
	);
}
