import { isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import Page from "./page";

const mocks = vi.hoisted(() => ({ answer: vi.fn(), assortment: vi.fn() }));
vi.mock("@/lib/search/search-answer", () => ({
	answerSearch: mocks.answer,
	ROOF_RACK_SHELF: "stresne-nosice",
}));
vi.mock("@/lib/market-assortment", () => ({
	getMarketAssortment: mocks.assortment,
	offersCategory: (stocked: Set<string>, slug: string) => stocked.has(slug),
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

it("ranks by all category names before the range resolves, but links only stocked categories", async () => {
	let resolve!: (stocked: Set<string>) => void;
	mocks.assortment.mockReturnValue(
		new Promise<Set<string>>((done) => {
			resolve = done;
		}),
	);
	mocks.answer.mockResolvedValue({ result: { products: [], pagination: { totalCount: 0 } }, vehicles: [] });
	const page = Page({
		params: Promise.resolve({ channel: "sk-eur" }),
		searchParams: Promise.resolve({ query: "Nosiče bicyklov" }),
	});
	const content = page.props.children.props.children;
	const rendered: Promise<ReactNode> = content.type(content.props);
	await vi.waitFor(() => expect(mocks.assortment).toHaveBeenCalledExactlyOnceWith("sk-eur"));
	expect(mocks.answer).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ query: "Nosiče bicyklov", namedShelves: ["nosice-bicyklov"] }),
	);
	resolve(new Set(["stresne-nosice"]));
	const result = await rendered;
	if (!isValidElement<{ shelves: unknown[] }>(result)) throw Error("missing empty state");
	expect(result.props.shelves).toEqual([expect.objectContaining({ href: "/sk/stresne-nosice" })]);
});
