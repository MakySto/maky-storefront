import "server-only";

import { tyreFamilyOf } from "./families";

/**
 * The order in which the products of one tyre size are shown: on the size's own page, and in the answer to a
 * search that asks for the size. One function, so the two lists of the same products never differ in their order.
 */

/** Is this public code a snow sock (a textile chain) of the list? */
export const isTyreSock = (code: string | null | undefined): boolean => tyreFamilyOf(code)?.kind === "sock";

/** Chains first, then socks; inside each the cheapest first, and the code decides between equal prices. */
export function inTyrePageOrder<T extends { readonly productCode?: string | null; readonly price: number }>(
	cards: readonly T[],
): T[] {
	return [...cards].sort(
		(a, b) =>
			Number(isTyreSock(a.productCode)) - Number(isTyreSock(b.productCode)) ||
			a.price - b.price ||
			(a.productCode ?? "").localeCompare(b.productCode ?? ""),
	);
}
