import { describe, expect, it, vi } from "vitest";
import { isRatedCursor, loadRatedPage, type RatedPage, type SegmentWindow } from "./rated-listing";

/** A shelf as Saleor pages it: keyset cursors, `first/after` and `last/before`. */
const shelf = (...segments: string[][]) =>
	vi.fn(async (segment: number, window: SegmentWindow) => {
		const ids = segments[segment]!;
		const at = window.after ?? window.before;
		const place = at ? ids.indexOf(at.slice(2)) : -1;
		expect(at ? place : 0).toBeGreaterThanOrEqual(0);
		const [start, end] = window.last
			? [Math.max(0, (at ? place : ids.length) - window.last), at ? place : ids.length]
			: [place + 1, Math.min(ids.length, place + 1 + window.first!)];
		return {
			edges: ids.slice(start, end).map((id) => ({ node: { id }, cursor: `c:${id}` })),
			pageInfo: { hasNextPage: end < ids.length, hasPreviousPage: start > 0 },
		};
	});

const source = (ranked: string[], ...segments: string[][]) => ({
	ranked,
	total: segments.flat().length,
	scope: "[]",
	segments: segments.length,
	readProducts: vi.fn(async (ids: readonly string[]) => [...ids].sort().map((id) => ({ id }))),
	readSegment: shelf(...segments),
});
const names = (page: RatedPage<{ id: string }>) => page.items.map(({ id }) => id);

const boxes = Array.from({ length: 17 }, (_, index) => `box-${String(index).padStart(2, "0")}`);
const bags = Array.from({ length: 6 }, (_, index) => `bag-${index}`);

async function walk(from: ReturnType<typeof source>, size: number) {
	const pages: string[][] = [];
	let page = await loadRatedPage(from, size, {});
	pages.push(names(page));
	while (page.pageInfo.hasNextPage) {
		page = await loadRatedPage(from, size, { cursor: page.pageInfo.endCursor, direction: "next" });
		pages.push(names(page));
	}
	const back: string[][] = [names(page)];
	while (page.pageInfo.hasPreviousPage) {
		page = await loadRatedPage(from, size, { cursor: page.pageInfo.startCursor, direction: "prev" });
		back.unshift(names(page));
	}
	return { pages, back };
}

describe("the best rated first, over the whole listing", () => {
	it("[E04] brings a rated product from the last page to the first and leaves the unrated ones last", async () => {
		const from = source(["bag-5", "box-16", "box-00"], boxes, bags);
		const { pages, back } = await walk(from, 5);
		expect(pages[0]).toEqual(["bag-5", "box-16", "box-00", "box-01", "box-02"]);
		const rest = [...boxes, ...bags].filter((id) => !["bag-5", "box-16", "box-00"].includes(id));
		expect(pages.flat()).toEqual(["bag-5", "box-16", "box-00", ...rest]);
		expect(back).toEqual(pages);
	});

	it.each([1, 3, 12, 40])("[E04] shows every product once with pages of %i", async (size) => {
		const from = source([...boxes].reverse().slice(0, 9), boxes, bags);
		const { pages, back } = await walk(from, size);
		expect(pages.flat().sort()).toEqual([...boxes, ...bags].sort());
		expect(back).toEqual(pages);
		expect(pages.slice(0, -1).every((page) => page.length === size)).toBe(true);
	});

	it("starts again when the car changed under the address, even with as many products as before", async () => {
		const from = source(["box-03"], boxes);
		const second = { cursor: (await loadRatedPage(from, 5, {})).pageInfo.endCursor, direction: "next" };
		expect((await loadRatedPage(from, 5, second)).pageInfo.hasPreviousPage).toBe(true);
		const otherCar = await loadRatedPage({ ...from, scope: '[{"ids":["x"]}]' }, 5, second);
		expect(otherCar.pageInfo.hasPreviousPage).toBe(false);
		expect(names(otherCar)[0]).toBe("box-03");
	});

	it("reads further past rated products that stand together, with few requests", async () => {
		const many = Array.from({ length: 150 }, (_, index) => `p-${String(index).padStart(3, "0")}`);
		const from = source(many.slice(0, 120), many);
		const page = await loadRatedPage(from, 12, {
			cursor: (await loadRatedPage(from, 120, {})).pageInfo.endCursor,
		});
		expect(names(page)).toEqual(many.slice(120, 132));
		expect(from.readSegment.mock.calls.length).toBeLessThanOrEqual(5);
	});

	it("[E04] starts again from the first page when a rating changed since the cursor was cut", async () => {
		const before = await loadRatedPage(source(["box-05"], boxes), 5, {});
		const now = source(["box-09", "box-05"], boxes);
		const page = await loadRatedPage(now, 5, { cursor: before.pageInfo.endCursor, direction: "next" });
		expect(names(page)).toEqual(["box-09", "box-05", "box-00", "box-01", "box-02"]);
		expect(page.pageInfo.hasPreviousPage).toBe(false);
	});

	it("knows its own cursors and no others", async () => {
		const { pageInfo } = await loadRatedPage(source(["box-05"], boxes), 5, {});
		expect(isRatedCursor(pageInfo.endCursor)).toBe(true);
		for (const other of ["m~WyJhIl0=", "a~", "WyJhIl0=", "s~", undefined, null]) {
			expect(isRatedCursor(other)).toBe(false);
		}
	});
});
