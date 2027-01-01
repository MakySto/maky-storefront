import { describe, expect, it } from "vitest";

import { fullVehicleName, generationSuffix, vehicleNameParts } from "./vehicle-name";

// Makes, models and generations as the live pages printed them on 2026-12-23.
describe("a car's full name", () => {
	it.each([
		["Abarth", "500", "500", "Abarth 500"],
		["Abarth", "Punto Evo", "Punto Evo", "Abarth Punto Evo"],
		["Audi", "100 Avant", "Audi 100 Avant", "Audi 100 Avant"],
		["Kia", "Optima", "Kia Optima", "Kia Optima"],
		["Renault", "Renault Laguna", "Renault Laguna", "Renault Laguna"],
		["DR Automobiles", "DR 3.0", "DR 3.0", "DR Automobiles DR 3.0"],
		["SUBARU", "Impreza", "Subaru Impreza", "SUBARU Impreza"],
		["Chrysler", "300 C", "300 C (LX)", "Chrysler 300 C (LX)"],
	])("says %s %s, generation %s, once", (make, model, generation, name) => {
		expect(fullVehicleName(make, model, generation)).toBe(name);
	});

	it.each([
		["AUDI", "A6 Avant", "FN", "AUDI A6 Avant FN"],
		["Mazda", "6", "6GG", "Mazda 6 6GG"],
		["Fiat", "500", "500e", "Fiat 500 500e"],
		["Subaru", "Impreza", "GU", "Subaru Impreza GU"],
	])("keeps what tells %s %s %s apart", (make, model, generation, name) => {
		expect(fullVehicleName(make, model, generation)).toBe(name);
	});

	it("leaves out the parts it has no name for", () => {
		expect(fullVehicleName("Abarth", "500", null)).toBe("Abarth 500");
		expect(fullVehicleName(null, "500", "500")).toBe("500");
		expect(fullVehicleName("Abarth", null, "500")).toBe("Abarth 500");
		expect(fullVehicleName(null, null, null)).toBe("");
	});

	it("gives a caller that puts the year between them the parts, each said once", () => {
		expect(vehicleNameParts("Abarth", "500", "500")).toEqual(["Abarth", "500", ""]);
		expect(vehicleNameParts("RENAULT", "Renault Laguna", null)).toEqual(["", "Renault Laguna", ""]);
		expect(vehicleNameParts("Audi", "A6 Avant", "C8")).toEqual(["Audi", "A6 Avant", "C8"]);
	});

	it("gives a caller that styles the generation apart only what it adds", () => {
		expect(generationSuffix("Abarth", "500", "500")).toBe("");
		expect(generationSuffix("Kia", "Optima", "Kia Optima")).toBe("");
		expect(generationSuffix("Audi", "A6 Avant", "C8")).toBe("C8");
	});
});
