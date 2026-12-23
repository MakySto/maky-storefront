/**
 * How a car's make, model and generation become one name, wherever a page writes the car out in full.
 *
 * CFM names some generations after their model, with the maker or without it (71 of the 1,524 cars with a photo,
 * 2026-12-23), and joining the three as they come wrote "Abarth 500 500" and "Kia Optima Kia Optima" on set cards,
 * in the Garage and beside the photos' authors. The names stay as CFM has them: addresses and search use them too.
 *
 * Pure and without imports, so the header can use it in the browser.
 */

type Name = string | null | undefined;

/** Does `text` begin with `name` as whole words? "300 C (LX)" with "300 C", but "6GG" not with "6". */
function beginsWith(text: string, name: string): boolean {
	return (
		name.length > 0 &&
		text.toLocaleLowerCase().startsWith(name.toLocaleLowerCase()) &&
		!/^[\p{L}\p{N}]/u.test(text.slice(name.length))
	);
}

/** "Renault Laguna" under Renault is "Laguna": the step before it names the maker. Never an empty label. */
export function withoutMaker(model: string, makers: readonly string[]): string | undefined {
	const text = model.trim();
	for (const maker of makers) {
		const name = maker.trim();
		if (!beginsWith(text, name)) continue;
		const rest = text
			.slice(name.length)
			.replace(/^[\s\-–—:]+/u, "")
			.trim();
		if (rest) return rest;
	}
	return text || undefined;
}

/**
 * What a generation's name adds to its model's: "FN" of the A6 Avant FN, "(LX)" of the "300 C (LX)", and nothing
 * of the Abarth 500 called "500" or of the Kia Optima called "Kia Optima".
 */
export function generationSuffix(make: Name, model: Name, generation: Name): string {
	const name = generation?.trim() ?? "";
	const car = model?.trim() ?? "";
	const said = [`${make?.trim() ?? ""} ${car}`.trim(), car].find((words) => car && beginsWith(name, words));
	return said ? name.slice(said.length).trim() : name;
}

/** "AUDI A6 Avant FN", "Abarth 500": no part of the car said twice, and a part it has no name for left out. */
export function fullVehicleName(make: Name, model: Name, generation?: Name): string {
	const maker = make?.trim() ?? "";
	return [maker, withoutMaker(model ?? "", [maker]), generationSuffix(make, model, generation)]
		.filter(Boolean)
		.join(" ");
}
