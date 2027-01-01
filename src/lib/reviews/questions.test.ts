import { beforeEach, describe, expect, it, vi } from "vitest";

const { after, fitOf, readPublicQuestions, reviewsCommand, reviewsState } = vi.hoisted(() => ({
	after: vi.fn(),
	fitOf: vi.fn(),
	readPublicQuestions: vi.fn(),
	reviewsCommand: vi.fn(),
	reviewsState: vi.fn(),
}));
vi.mock("next/server", () => ({ after }));
vi.mock("./client", () => ({ readPublicQuestions, reviewsCommand }));
vi.mock("./settings", () => ({
	capabilitiesOf: (state: object) => state,
	marketWith: vi.fn(),
	reviewsState,
}));
vi.mock("./fit-basis", () => ({ fitOf }));
const { validQuestions } = await import("./public");
const { sameCar, shownTo } = await import("./fit-answers");

const market = { slug: "sk", code: "SK" } as never;
const basis = { variantId: "A", vehicle: "Škoda Octavia Combi NX", version: "fit-1" };
const pair = (id: string, at: object | null = null) => ({
	id,
	question: `Otázka ${id}`,
	answers: [
		{
			id: `a-${id}`,
			by: "maky",
			text: `Odpoveď ${id}`,
			helpful: 0,
			basis: at,
			class: at ? "fit" : "general",
		},
	],
});
const serve = (all: readonly object[]) =>
	readPublicQuestions.mockImplementation(async ({ limit, offset }: { limit: number; offset: number }) => ({
		status: "ok",
		value: { questions: all.slice(offset, offset + limit), total: all.length },
	}));
const idsOf = async (variantId: string) => {
	const read = await validQuestions(market, "P", variantId);
	return read.status === "ok" ? read.value.map(({ id }) => id) : read.status;
};

beforeEach(() => {
	vi.resetAllMocks();
	after.mockImplementation((task: () => unknown) => task());
	reviewsCommand.mockResolvedValue({ status: "ok" });
	fitOf.mockResolvedValue({ state: "rows", version: "fit-1" });
	reviewsState.mockResolvedValue({ community: true, fit: true });
});

describe("the answered questions of a product", () => {
	it("are all there, the 201st as well, in a few reads at a time", async () => {
		const all = Array.from({ length: 201 }, (_, index) => pair(String(index)));
		serve(all);
		expect(await idsOf("many")).toEqual(all.map(({ id }) => id));
		expect(readPublicQuestions).toHaveBeenCalledTimes(5);
	});

	it("are not shown in part when one page of them did not come", async () => {
		const all = Array.from({ length: 120 }, (_, index) => pair(String(index)));
		serve(all);
		readPublicQuestions.mockResolvedValueOnce({
			status: "ok",
			value: { questions: all.slice(0, 50), total: 120 },
		});
		readPublicQuestions.mockResolvedValueOnce({ status: "unavailable" });
		expect(await idsOf("broken")).toBe("unavailable");
	});
});

describe("an answer about fit", () => {
	beforeEach(() => {
		serve([pair("general"), pair("fit", basis)]);
	});

	it("stands while its rows are the current ones", async () => {
		expect(await idsOf("current")).toEqual(["general", "fit"]);
		expect(reviewsCommand).not.toHaveBeenCalled();
	});

	it("goes when the rows changed or are gone, the CMS is told once, and the rest stays", async () => {
		fitOf.mockResolvedValue({ state: "rows", version: "fit-2" });
		expect(await idsOf("changed")).toEqual(["general"]);
		expect(reviewsCommand).toHaveBeenLastCalledWith("questions/basis-changed", {
			basisVersion: "fit-2",
			variantId: "changed",
		});
		fitOf.mockResolvedValue({ state: "none" });
		expect(await idsOf("gone")).toEqual(["general"]);
		expect(reviewsCommand).toHaveBeenLastCalledWith("questions/basis-changed", {
			basisVersion: null,
			variantId: "gone",
		});
	});

	it("is only held back while the data cannot be read: that is not news about the product", async () => {
		fitOf.mockResolvedValue({ state: "unavailable" });
		expect(await idsOf("down")).toEqual(["general"]);
		expect(reviewsCommand).not.toHaveBeenCalled();
	});

	it("goes with its own switch, and so does the experience of a buyer", async () => {
		const buyer = { id: "b", by: "buyer", text: "Sedí.", helpful: 0, basis: null, class: "experience" };
		const [general, fit] = [pair("general"), pair("fit", basis)];
		serve([{ ...general, answers: [...general.answers, buyer] }, fit]);
		const answers = async () => {
			const read = await validQuestions(market, "P", "switches");
			return read.status === "ok" && read.value.map((each) => each.answers.length);
		};
		expect(await answers()).toEqual([2, 1]);
		reviewsState.mockResolvedValue({ community: false, fit: false });
		expect(await answers()).toEqual([1]);
	});

	it("does not stand without its proof", async () => {
		const [unproven] = [pair("fit")];
		serve([{ ...unproven, answers: [{ ...unproven.answers[0], class: "fit" }] }]);
		expect(await idsOf("unproven")).toEqual([]);
	});

	it("does not stand without the car it is about", async () => {
		serve([pair("fit", { ...basis, vehicle: null })]);
		expect(await idsOf("carless")).toEqual([]);
	});

	it("is not read by somebody with another car", () => {
		const questions = [pair("general"), pair("fit", basis)] as never;
		expect(shownTo(questions, "Octavia Combi NX").map(({ answers }) => answers.length)).toEqual([1, 1]);
		expect(shownTo(questions, null).map(({ answers }) => answers.length)).toEqual([1, 1]);
		const [general, fit] = shownTo(questions, "Octavia Combi 5E");
		expect(general).toMatchObject({ otherCar: null, answers: [{ id: "a-general" }] });
		expect(fit).toMatchObject({ otherCar: basis.vehicle, answers: [] });
		expect(sameCar("ŠKODA Octavia", "skoda octavia combi")).toBe(true);
		expect(sameCar("", "Audi A4")).toBe(false);
	});
});
