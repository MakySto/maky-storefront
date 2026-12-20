/** Private account reads have a visible retry action. Bound each read, including time in the queue. */
export function accountReadOptions() {
	return { cache: "no-cache" as const, retry: false, signal: AbortSignal.timeout(5_000) };
}
