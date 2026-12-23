import { describe, expect, it } from "vitest";
import { barsAt, sharedBarsAt } from "./parts";

const at = Date.parse("2026-12-23T00:00:00Z");
const part = (role: string, quantity: number, id = "P-135", more: object = {}) => ({
	id,
	maker: "DEMO",
	lengthMm: 1350,
	quantity,
	revision: 1,
	role,
	...more,
});
const feet = { id: "F", maker: "DEMO", quantity: 4, revision: 1, role: "feet" };
const set = (...components: object[]) =>
	JSON.stringify({
		version: 1,
		versions: [{ components, source: "test", validFrom: "2026-01-01T00:00:00Z", validTo: null }],
	});

describe("bars that may lend their ratings to another set", () => {
	it.each([
		["two pieces of one bar", [part("bars", 2), feet]],
		["two entries of one piece", [part("bars", 1), part("bars", 1), feet]],
		["one front and one rear", [part("bars-front", 1), part("bars-rear", 1, "P-127"), feet]],
		["with a lock and a tool", [part("bars", 2), feet, { ...feet, role: "lock" }, { ...feet, role: "tool" }]],
	])("%s", (_name, components) => {
		expect(sharedBarsAt(set(...components), at)).toEqual(barsAt(set(...components), at));
		expect(sharedBarsAt(set(...components), at)).not.toBeNull();
	});

	it.each([
		["one bar", [part("bars", 1), feet]],
		["four bars", [part("bars", 4), feet]],
		["only the front one", [part("bars-front", 1), feet]],
		["two fronts", [part("bars-front", 2), feet]],
		["two fronts and two rears", [part("bars-front", 2), part("bars-rear", 2, "P-127"), feet]],
		["two different bars without a place", [part("bars", 1), part("bars", 1, "P-127"), feet]],
		["a part nobody knows", [part("bars", 2), { ...feet, role: "mystery" }]],
		["a bar without a length", [part("bars", 2, "P-135", { lengthMm: null }), feet]],
		["no bars", [feet]],
	])("not %s", (_name, components) => {
		expect(sharedBarsAt(set(...components), at)).toBeNull();
	});

	it("a changed rear bar is another pair", () => {
		const pair = (rear: string) => sharedBarsAt(set(part("bars-front", 1), part("bars-rear", 1, rear)), at);
		expect(pair("P-127")?.subject).not.toBe(pair("P-128")?.subject);
	});
});
