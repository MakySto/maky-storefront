"use client";

import { useReportWebVitals } from "next/web-vitals";
import { reportCatalogueVital } from "@/lib/analytics/catalogue-vitals";

export default function CatalogueVitalsReporter() {
	useReportWebVitals(reportCatalogueVital);
	return null;
}
