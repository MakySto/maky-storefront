/**
 * Whether a request was made by a page of this site. A browser sends `Origin` with every POST a script or a
 * form makes and no page can change it. Behind the proxy the visitor's host is in `X-Forwarded-Host`.
 */
export function sameOrigin(headers: Headers): boolean {
	const origin = headers.get("origin");
	const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host");
	if (!origin || !host) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}
