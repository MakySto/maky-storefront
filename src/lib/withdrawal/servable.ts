import "server-only";
import { accessSync, constants } from "node:fs";
import { missingFormsSettings } from "@/lib/forms/env";
import { legalLocaleFor } from "@/lib/legal/locale";
import { withdrawalAttemptsDir, withdrawalBlockReason, withdrawalExperience } from "./contract";

/**
 * Why the online function is not offered by this process, `null` when it is. For the log, so it names
 * settings and never their values.
 *
 * Being switched on is not enough. A form with no way to the CMS, or one that cannot keep a confirmed
 * notice before sending it, would let a customer write everything down and refuse at the end. The
 * page then offers e-mail and post from the start.
 */
export function onlineFunctionProblem(): string | null {
	const blocked = withdrawalBlockReason();
	if (blocked) return blocked;
	const notice = withdrawalExperience() === "returns-v3";
	// The previous form is worked on without a backend. The new one needs the key even for its review.
	if (notice || process.env.NODE_ENV === "production") {
		const missing = missingFormsSettings();
		if (missing.length > 0) return `the forms transport is not configured: ${missing.join(", ")}`;
	}
	if (notice && !isWritable(withdrawalAttemptsDir())) return "WITHDRAWAL_ATTEMPTS_DIR is not writable";
	return null;
}

function isWritable(directory: string | null): boolean {
	if (!directory) return false;
	try {
		accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK);
		return true;
	} catch {
		return false;
	}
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
