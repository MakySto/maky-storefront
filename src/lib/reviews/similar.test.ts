import { describe, expect, it } from "vitest";
import { closest, isAboutFit, isAboutOrder } from "./similar";

const answers = [
	"Aká je nosnosť priečnikov?",
	"Dá sa nosič zamknúť?",
	"Koľko váži celá zostava?",
	"Akú dĺžku majú tyče?",
];
const find = (typed: string) => closest(typed, answers, (each) => each, 2);

describe("an answer that already exists", () => {
	it("is found in another form of the word, without accents and in other words", () => {
		expect(find("akú má nosnosti")).toEqual([answers[0]]);
		expect(find("kolko to unesie kil")).toEqual([answers[0]]);
		expect(find("je to na zamykanie, da sa zamknut?")).toEqual([answers[1]]);
		expect(find("aké sú dlhé")).toEqual([answers[3]]);
	});

	it("is not made up from words that say nothing", () => {
		expect(find("Dobrý deň, prosím, ako to bude")).toEqual([]);
		expect(find("")).toEqual([]);
		expect(find("farba")).toEqual([]);
	});

	it("tells a question about an order and a question about a car from the rest", () => {
		expect(isAboutOrder("Kde je moja objednávka ORD-7201?")).toBe(true);
		expect(isAboutOrder("Ako vrátim balík?")).toBe(true);
		expect(isAboutOrder("Dá sa nosič zamknúť?")).toBe(false);
		expect(isAboutFit("Sedí to aj na Audi A4?")).toBe(true);
		expect(isAboutFit("Hodí sa pre moje auto?")).toBe(true);
		expect(isAboutFit("Aká je nosnosť?")).toBe(false);
	});
});
