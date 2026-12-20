"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { hasRenewalCookie, renewSession } from "@/lib/auth/renew-session";

/** Mounted only on requests with a refresh cookie and no usable access token. */
export function SessionRenewalClient({
	query,
	serverTime,
	pending,
	unavailable,
	children,
}: {
	query: string;
	serverTime: number;
	pending?: ReactNode;
	unavailable?: ReactNode;
	children: ReactNode;
}) {
	const router = useRouter();
	const [failure, setFailure] = useState<{ at: number; temporary: boolean }>();
	useEffect(() => {
		let active = true;
		void renewSession(query, () => router.refresh(), serverTime).then((ok) => {
			if (active && !ok) setFailure({ at: serverTime, temporary: hasRenewalCookie() });
		});
		return () => {
			active = false;
		};
	}, [query, router, serverTime]);
	if (failure?.at !== serverTime) return pending ?? children;
	return failure.temporary && unavailable ? unavailable : children;
}
