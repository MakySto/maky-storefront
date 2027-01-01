import { missingFormsSettings } from "@/lib/forms/env";
import { legalLocaleFor } from "@/lib/legal/locale";
import { withdrawalBlockReason } from "./contract";

/**
 * Why the online function is not offered by this process, `null` when it is. For the log, so it names
 * settings and never their values.
 *
 * Being switched on is not enough. A form with no way to the CMS would let a customer write everything
 * down and refuse at the end. The page then offers e-mail and post from the start.
 */
export function onlineFunctionProblem(): string | null {
	const blocked = withdrawalBlockReason();
	if (blocked) return blocked;
	// Development is where the form is worked on without a backend.
	const missing = process.env.NODE_ENV === "production" ? missingFormsSettings() : [];
	return missing.length > 0 ? `the forms transport is not configured: ${missing.join(", ")}` : null;
}

/**
 * Whether the online function is served for this market.
 *
 * Two independent conditions, and both are load-bearing. The interlock is operational:
 * it says the Payload backend is ready. The locale check is contractual: the contract pins
 * `market: "SK"` and `locale: "sk"` as literal types, so a notice submitted from any
 * other market is rejected by the endpoint that stores it. Rendering the form on /cz
 * would offer a Czech customer a button that cannot produce a record, which is the one
 * outcome this whole feature exists to prevent.
 *
 * One function for the public page, the order detail and the metadata, so that they cannot
 * disagree about whether the form is there.
 */
export function servesOnlineFunction(channel: string): boolean {
	return onlineFunctionProblem() === null && legalLocaleFor(channel) === "sk";
}
