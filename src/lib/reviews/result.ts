import { type ReviewsErrorCode } from "./contract/types.generated";

/** What a browser is told about a command. No reference to the CMS, no reason beyond what it can act on. */

export type FailureCode =
	| ReviewsErrorCode
	/** The account is no longer signed in. */
	| "SIGNED_OUT"
	/** No answer. A command may still have been stored. */
	| "UNAVAILABLE";

export interface Failure {
	readonly ok: false;
	readonly code: FailureCode;
	/** The path of the refused field, in the words of the contract: `entries[0].text`. */
	readonly field: string | null;
	/** How long to wait, for `TOO_MANY_REQUESTS`. */
	readonly minutes: number | null;
}

export type Result<T> = { readonly ok: true; readonly value: T } | Failure;

export const failure = (
	code: FailureCode,
	{ field = null, seconds = null }: { field?: string | null; seconds?: number | null } = {},
): Failure => ({
	ok: false,
	code,
	field,
	minutes: seconds === null ? null : Math.max(1, Math.ceil(seconds / 60)),
});

export const done = <T>(value: T): Result<T> => ({ ok: true, value });
