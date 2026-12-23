import { WITHDRAWAL_LIMITS } from "./contract";

/**
 * A quantity exactly as the customer gave it, or the reason it is not one.
 *
 * Nothing here rounds, raises to one or lowers to a maximum. "0", "-1", "1,5", "" and "99" on a
 * line of two pieces are all mistakes the customer has to see, because whatever number replaced
 * them would become the scope of a legal notice they did not give.
 */
export type QuantityProblem = "required" | "notWhole" | "tooMany";

export type QuantityResult =
	| { readonly ok: true; readonly value: number }
	| { readonly ok: false; readonly problem: QuantityProblem };

export function parseQuantity(raw: unknown, max: number = WITHDRAWAL_LIMITS.quantityPerItem): QuantityResult {
	const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
	if (text === "") return { ok: false, problem: "required" };
	// Digits only: no sign, no decimal separator, no exponent. Leading zeros are the same number.
	if (!/^\d+$/.test(text)) return { ok: false, problem: "notWhole" };
	const value = Number(text);
	if (value < 1) return { ok: false, problem: "notWhole" };
	if (!Number.isSafeInteger(value) || value > max) return { ok: false, problem: "tooMany" };
	return { ok: true, value };
}
