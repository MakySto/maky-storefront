"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { marketHref } from "@/lib/channel-map";

// Public /de/dachtraeger and the route the proxy rewrites it to identify one page.
// Preserve the other segments: a product and a vehicle can end with the same slug.
function publicPath(pathname: string) {
	const [, channel, ...segments] = pathname.split("/");
	if (!channel) return "/";
	if (segments[0] === "categories") segments.shift();
	return marketHref(channel, segments.join("/")).replace(/\/+$/, "");
}

type Parent = { readonly page: string; readonly parent: string };
let active: Parent | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function publish(entry: Parent | null) {
	active = entry;
	for (const notify of listeners) notify();
}

/**
 * Next keeps recently visited pages in the DOM, so even a hidden banner can match
 * body:has(...). Only the visible page's layout effect lives through navigation.
 * Scope the registration to its own route as well, including while Back streams.
 */
export function CategoryParent({ page, parent }: Parent) {
	useLayoutEffect(() => {
		const entry = { page: publicPath(page), parent: publicPath(parent) };
		publish(entry);
		return () => {
			if (active === entry) publish(null);
		};
	}, [page, parent]);
	return null;
}

export function navigationState(pathname: string, href: string, registered: Parent | null) {
	const path = publicPath(pathname);
	const destination = publicPath(href);
	if (path === destination) return "page";
	if (
		path.startsWith(destination + "/") ||
		(registered?.page === path && registered.parent === destination)
	) {
		return "location";
	}
	return undefined;
}

export function useCurrentNavigation(href: string) {
	const pathname = usePathname();
	const registered = useSyncExternalStore(
		subscribe,
		() => active,
		() => null,
	);
	return navigationState(pathname, href, registered);
}
