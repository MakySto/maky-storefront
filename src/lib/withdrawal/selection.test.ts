import { describe, expect, it } from "vitest";
import { type OwnedOrderLine } from "./account-orders";
import { parseQuantity } from "./quantity";
import {
	emptyManualRow,
	manualRowProblems,
	selectedLines,
	selectionProblems,
	stepQuantity,
	toggleLine,
} from "./selection";

const line = (id: string, quantity: number): OwnedOrderLine => ({
	id,
	quantity,
	productName: id,
	name: id,
	detail: null,
	// Equal on purpose: a SKU does not identify a line.
	sku: "SAME-SKU",
	image: null,
});
const LINES = [line("line-205", 2), line("line-225", 1)];

describe("parseQuantity", () => {
	it.each(["1", "2", 2, " 2 ", "02"])("accepts %s", (raw) => {
		expect(parseQuantity(raw, 2).ok).toBe(true);
	});

	it.each([
		["", "required"],
		["   ", "required"],
		[undefined, "required"],
		["0", "notWhole"],
		["-1", "notWhole"],
		["1.5", "notWhole"],
		["1,5", "notWhole"],
		["1e2", "notWhole"],
		["dva", "notWhole"],
		["3", "tooMany"],
		["99999999999999999999", "tooMany"],
	])("refuses %s and says why", (raw, problem) => {
		expect(parseQuantity(raw, 2)).toEqual({ ok: false, problem });
	});
});

describe("choosing lines", () => {
	it("selects one piece of a line, not everything that was bought", () => {
		expect(toggleLine({}, "line-205")).toEqual({ "line-205": "1" });
	});

	it("removes a line that is unticked and keeps the others", () => {
		expect(toggleLine({ "line-205": "2", "line-225": "1" }, "line-205")).toEqual({ "line-225": "1" });
	});

	it("steps within what was bought", () => {
		expect(stepQuantity("1", 1, 2)).toBe("2");
		expect(stepQuantity("2", 1, 2)).toBe("2");
		expect(stepQuantity("1", -1, 2)).toBe("1");
	});

	it("reports an unusable quantity instead of changing it", () => {
		const problems = selectionProblems({ "line-205": "3", "line-225": "" }, LINES);
		expect(problems).toEqual({
			"line-205": "Zadajte najviac 2.",
			"line-225": "Zadajte počet kusov alebo položku odznačte.",
		});
	});

	it("posts exactly the chosen lines by their line id", () => {
		expect(selectedLines({ "line-205": "1" }, [...LINES].reverse())).toEqual([
			{ orderLineId: "line-205", quantity: "1" },
		]);
	});
});

describe("rows typed by hand", () => {
	it("keeps an unfinished second row and says what is missing on it", () => {
		const rows = [
			{ key: "a", productName: "Strešný box", quantity: "1", sku: "" },
			{ key: "b", productName: "", quantity: "2", sku: "TH-6299" },
		];
		expect(manualRowProblems(rows)).toEqual({
			b: { productName: "Doplňte názov tovaru alebo riadok odstráňte." },
		});
	});

	it("treats a row that was added and left blank as unfinished too", () => {
		expect(Object.keys(manualRowProblems([emptyManualRow("a")]))).toEqual(["a"]);
	});
});
