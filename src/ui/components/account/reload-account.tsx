"use client";

import { useEffect } from "react";
import { AccountSkeleton } from "./account-skeleton";

/**
 * Only visible when Next reused a signed-in layout but the new child request
 * no longer has access. A fresh layout gates its children behind sign-in or
 * renewal, so this cannot repeat for a guest or an unavailable session.
 */
export function ReloadAccount() {
	useEffect(() => {
		window.location.reload();
	}, []);
	return <AccountSkeleton />;
}
