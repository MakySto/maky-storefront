import { useEffect, useRef, useState } from "react";
import { browserUserHint } from "@/lib/auth/browser-session";

/**
 * Whether the person signed in to this browser is still the one the form was opened for.
 *
 * Another tab can sign out or sign somebody else in without this one hearing about it, and Next can
 * bring a hidden page back with everything typed into it. Both come back through one of the events
 * below or through this effect running again, and the cookie is compared before anything is shown on.
 * A guest who signs in keeps what they typed: none of it came from an account.
 */
export function useSignedInChange(): readonly ["signedOut" | "changed" | null, () => void] {
	const known = useRef<ReturnType<typeof browserUserHint>>(null);
	const started = useRef(false);
	const [change, setChange] = useState<"signedOut" | "changed" | null>(null);

	useEffect(() => {
		const compare = () => {
			const now = browserUserHint();
			if (!started.current || known.current === null) {
				started.current = true;
				known.current = now;
				return;
			}
			setChange(now === known.current ? null : now === null ? "signedOut" : "changed");
		};
		compare();
		window.addEventListener("focus", compare);
		window.addEventListener("pageshow", compare);
		document.addEventListener("visibilitychange", compare);
		return () => {
			window.removeEventListener("focus", compare);
			window.removeEventListener("pageshow", compare);
			document.removeEventListener("visibilitychange", compare);
		};
	}, []);

	/** The customer was told and goes on under the present sign-in. */
	const accept = () => {
		known.current = browserUserHint();
		setChange(null);
	};
	return [change, accept];
}
