"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { renewSession } from "@/lib/auth/renew-session";

/** Mounted only on requests with a refresh cookie and no usable access token. */
export function SessionRenewal({
	serverTime,
	pending,
	children,
}: {
	serverTime: number;
	pending?: ReactNode;
	children: ReactNode;
}) {
	const router = useRouter();
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let active = true;
		void renewSession(() => router.refresh(), serverTime).then((ok) => {
			if (active && !ok) setFailed(true);
		});
		return () => {
			active = false;
		};
	}, [router, serverTime]);
	return failed ? children : pending ?? children;
}
