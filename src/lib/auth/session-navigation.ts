"use client";

import { logout } from "@/app/actions";
import { marketHref } from "@/lib/channel-map";

const SESSION_CHANGE_KEY = "maky:session-change";

function lastChange() {
	try {
		return window.localStorage.getItem(SESSION_CHANGE_KEY);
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
		// Storage may be disabled. The current tab still navigates.
	}
}

/** Mount only in the signed-in header. Frozen tabs can miss storage events. */
export function watchForSessionChange(channel: string) {
	const initial = lastChange();
	const leave = () => {
		document.body.hidden = true;
		window.location.replace(marketHref(channel));
	};
	// A logout or new login in a different tab can land after the server sent
	// this document but before hydration registered its storage listener.
	if (initial && Number(initial) > performance.timeOrigin && Number(initial) <= Date.now()) {
		leave();
	}
	const onStorage = (event: StorageEvent) => {
		if (event.key === SESSION_CHANGE_KEY && event.newValue) leave();
	};
	const onHide = (event: PageTransitionEvent) => {
		if (event.persisted) document.body.hidden = true;
	};
	const onShow = (event: PageTransitionEvent) => {
		if (!event.persisted) return;
		const current = lastChange();
		if (initial === undefined || current === undefined) window.location.reload();
		else if (current !== initial) leave();
		else document.body.hidden = false;
	};
	window.addEventListener("storage", onStorage);
	window.addEventListener("pagehide", onHide);
	window.addEventListener("pageshow", onShow);
	return () => {
		window.removeEventListener("storage", onStorage);
		window.removeEventListener("pagehide", onHide);
		window.removeEventListener("pageshow", onShow);
	};
}
