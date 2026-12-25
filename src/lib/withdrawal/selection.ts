import { WITHDRAWAL_LIMITS } from "./contract";
import { type OwnedOrderLine } from "./account-orders";
import { parseQuantity, type QuantityProblem } from "./quantity";

/**
 * What the customer has chosen so far, exactly as they typed it.
 *
 * Quantities stay strings until they are checked. A number field that "helps" by turning "" into 1
 * or 5 into 2 changes the scope of the notice without anybody pressing anything, so the only thing
 * that ever changes a quantity here is the customer.
 */
export type LineSelection = Readonly<Record<string, string>>;

export interface ManualRow {
	/** Stable React key. Not an identity of the goods. */
	readonly key: string;
	readonly productName: string;
	readonly quantity: string;
	readonly sku: string;
}

export function emptyManualRow(key: string): ManualRow {
	return { key, productName: "", quantity: "1", sku: "" };
}

/** Ticking a line selects ONE piece of it, whatever was bought; unticking removes it. */
export function toggleLine(selection: LineSelection, lineId: string): LineSelection {
	if (!(lineId in selection)) return { ...selection, [lineId]: "1" };
	return Object.fromEntries(Object.entries(selection).filter(([id]) => id !== lineId));
}

/** The − and + buttons. From a value that is not a valid quantity they go to the nearest valid one. */
export function stepQuantity(raw: string, delta: 1 | -1, max: number): string {
	const current = parseQuantity(raw, Number.MAX_SAFE_INTEGER);
	if (!current.ok) return "1";
	return String(Math.min(Math.max(current.value + delta, 1), max));
}

export function maxQuantity(line: Pick<OwnedOrderLine, "quantity">): number {
	return Math.min(line.quantity, WITHDRAWAL_LIMITS.quantityPerItem);
}

export function quantityMessage(problem: QuantityProblem, max: number): string {
	if (problem === "tooMany") {
		return max === 1 ? "Kúpili ste 1 kus, viac uviesť nemožno." : `Zadajte najviac ${max}.`;
	}
	if (problem === "required") return "Zadajte počet kusov alebo položku odznačte.";
	return "Zadajte celý počet kusov, najmenej 1.";
}

/** Messages for the chosen lines whose quantity is not usable, by line id. */
export function selectionProblems(
	selection: LineSelection,
	lines: readonly OwnedOrderLine[],
): Record<string, string> {
	const problems: Record<string, string> = {};
	for (const line of lines) {
		const raw = selection[line.id];
		if (raw === undefined) continue;
		const max = maxQuantity(line);
		const quantity = parseQuantity(raw, max);
		if (!quantity.ok) problems[line.id] = quantityMessage(quantity.problem, max);
	}
	return problems;
}

export interface ManualRowProblem {
	readonly productName?: string;
	readonly quantity?: string;
	readonly sku?: string;
}

/** Messages for the manual rows that are not complete, by row key. A blank row is not complete either. */
export function manualRowProblems(rows: readonly ManualRow[]): Record<string, ManualRowProblem> {
	const problems: Record<string, ManualRowProblem> = {};
	for (const row of rows) {
		const name = row.productName.trim();
		const quantity = parseQuantity(row.quantity);
		const problem: ManualRowProblem = {
			...(name === "" && { productName: "Doplňte názov tovaru alebo riadok odstráňte." }),
			...([...name].length > WITHDRAWAL_LIMITS.productName && {
				productName: `Názov môže mať najviac ${WITHDRAWAL_LIMITS.productName} znakov.`,
			}),
			...(!quantity.ok && {
				quantity: `Zadajte celý počet kusov od 1 do ${WITHDRAWAL_LIMITS.quantityPerItem}.`,
			}),
			...([...row.sku.trim()].length > WITHDRAWAL_LIMITS.sku && {
				sku: `Kód môže mať najviac ${WITHDRAWAL_LIMITS.sku} znakov.`,
			}),
		};
		if (Object.keys(problem).length > 0) problems[row.key] = problem;
	}
	return problems;
}

/** The chosen lines for the wire, in the order they stand on the order. */
export function selectedLines(
	selection: LineSelection,
	lines: readonly OwnedOrderLine[],
): { orderLineId: string; quantity: string }[] {
	return lines.flatMap((line) => {
		const quantity = selection[line.id];
		return quantity === undefined ? [] : [{ orderLineId: line.id, quantity }];
	});
}
