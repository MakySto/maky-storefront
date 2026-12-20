"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { mayMeasureCatalogue } from "@/lib/analytics/catalogue-vitals";

const Reporter = lazy(() => import("./catalogue-vitals-reporter"));

// The initial document is streamed. Wait for its contents before inspecting the
// heading, and keep the observer library off the critical path and out of previews.
export function CatalogueVitals() {
	const [enabled, setEnabled] = useState(false);
	useEffect(() => {
		function ready() {
			if (mayMeasureCatalogue()) setEnabled(true);
		}
		if (document.readyState === "complete") ready();
		else window.addEventListener("load", ready, { once: true });
		return () => window.removeEventListener("load", ready);
	}, []);
	return enabled ? (
		<Suspense fallback={null}>
			<Reporter />
		</Suspense>
	) : null;
}
