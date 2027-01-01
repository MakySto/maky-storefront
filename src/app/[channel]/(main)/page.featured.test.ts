import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * Where the featured section is rendered (2026-12-21): the shelves are up to six Saleor queries, one after
 * another. In the page's shell they held back the first byte of every homepage nobody had opened since a
 * restart, for an hour, or since the last catalogue event.
 */
const { categories, connection, selection } = vi.hoisted(() => ({
	categories: vi.fn<(channel: string) => string[]>(),
	connection: vi.fn(async () => {}),
	selection: vi.fn(async () => null),
}));
vi.mock("next/server", () => ({ connection }));
vi.mock("@/lib/homepage/scenery", () => ({
	getSceneryOrNone: async () => null,
	heroImage: () => null,
	heroWithPhoto: (_: unknown, key: string) => key,
}));
vi.mock("@/lib/homepage/season", () => ({ chainSeasonNow: async () => true }));
vi.mock("@/lib/homepage/featured", async (load) => ({
	...(await load<typeof import("@/lib/homepage/featured")>()),
	getFeaturedSelection: selection,
}));
vi.mock("@/lib/market-assortment", async (load) => ({
	...(await load<typeof import("@/lib/market-assortment")>()),
	getMarketAssortment: async (channel: string) => ({
		state: "known",
		categories: new Set(categories(channel)),
	}),
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

type Section = ReactElement<{ channel: string; offered: readonly string[] }>;

/** The page's own children, and whether a boundary stands around the one that takes the offered shelves. */
async function featuredSection(channel: string) {
	const { default: Page } = await import("./page");
	const { CategoryGridPhotos } = await import("@/ui/components/homepage");
	const tree = (await Page({ params: Promise.resolve({ channel }) })) as ReactElement<{
		children: ReactNode[];
	}>;
	const isSection = (e: ReactNode): e is Section =>
		isValidElement<{ offered?: unknown }>(e) && "offered" in e.props && e.type !== CategoryGridPhotos;
	for (const child of tree.props.children) {
		if (!isValidElement<{ children?: ReactNode; fallback?: ReactNode }>(child)) continue;
		if (child.type === Suspense && isSection(child.props.children)) {
			return { section: child.props.children, fallback: child.props.fallback };
		}
		if (isSection(child) && typeof child.type === "function" && /Featured/.test(child.type.name)) {
			return { section: child, fallback: undefined };
		}
	}
	throw new Error("no featured section on the page");
}

/** Renders the section the way React would: the component, then the component it returns. */
async function render(section: Section) {
	const first: unknown = await (section.type as (props: Section["props"]) => Promise<unknown>)(section.props);
	if (!isValidElement<Section["props"]>(first)) return first;
	return (first.type as (props: Section["props"]) => Promise<unknown>)(first.props);
}

beforeEach(() => {
	connection.mockClear();
	selection.mockClear();
});

it("reads the shelves at request time, behind a skeleton, never into the shell", async () => {
	categories.mockReturnValue(["stresne-nosice", "stresne-boxy", "autochladnicky"]);
	const { section, fallback } = await featuredSection("de-eur");
	expect(isValidElement(fallback)).toBe(true);

	let release!: () => void;
	connection.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
	const rendered = render(section);
	await Promise.resolve();
	expect(connection).toHaveBeenCalledOnce();
	expect(selection).not.toHaveBeenCalled();

	release();
	expect(await rendered).toBeNull();
	expect(selection).toHaveBeenCalledExactlyOnceWith("de-eur", section.props.offered);
});

it("keeps the section of a market without shelves in the shell, with no skeleton to collapse", async () => {
	categories.mockReturnValue(["stresne-nosice"]);
	const { section, fallback } = await featuredSection("us-usd");
	expect(fallback).toBeUndefined();
	expect(await render(section)).toBeNull();
	expect(selection).toHaveBeenCalledOnce();
	expect(connection).not.toHaveBeenCalled();
});
