import { decodeCookieValue } from "./constants";
import { sessionCookieNames, tokenUserHint } from "./storefront-tokens";

export function readSessionCookie(name: string) {
	const prefix = name + "=";
	const item = document.cookie.split(/;\s*/).find((pair) => pair.startsWith(prefix));
	return item ? decodeCookieValue(item.slice(prefix.length)) : undefined;
}

/**
 * A change can arrive while a guest tab has no menu to receive it. Compare
 * only the identity hint with the user Saleor already returned. Unknown
 * formats require a fresh server read, never a guess at who is signed in.
 */
export function browserUserHint(): string | null | undefined {
	const api = process.env.NEXT_PUBLIC_SALEOR_API_URL;
	if (!api) return undefined;
	try {
		const names = sessionCookieNames(api);
		const access = readSessionCookie(names.access);
		const token = access || readSessionCookie(names.refresh);
		return token ? tokenUserHint(token, api) : null;
	} catch {
		return undefined;
	}
}
