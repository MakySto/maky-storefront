import { describe, it, expect, vi } from "vitest";
import { loadCatalogView } from "./resolve";

const inputs = vi.hoisted(() => ({
	snapshot: { language: "sk", pages: [] },
	dataset: { makes: [], models: [], generations: [], applications: [] },
}));
vi.mock("./snapshot", () => ({
	loadCatalogContent: async () => ({ snapshot: inputs.snapshot, status: {} }),
}));
vi.mock("@/lib/fitment/provider", () => ({ loadFitmentDataset: async () => ({ dataset: inputs.dataset }) }));

async function read() {
	const view = await loadCatalogView("sk", "sk");
	if (!view.ready) throw Error(view.reason);
	return view.tree;
}
describe("vehicle tree used on successive suggestions", () => {
	it("shares the tree only until the market snapshot or fitment dataset changes", async () => {
		const original = await read();
		expect(await read()).toBe(original);
		inputs.snapshot = { ...inputs.snapshot };
		const replacement = await read();
		expect(replacement).not.toBe(original);
		inputs.dataset = { ...inputs.dataset };
		expect(await read()).not.toBe(replacement);
	});
});
