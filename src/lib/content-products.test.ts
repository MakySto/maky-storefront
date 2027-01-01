import { beforeEach, describe, expect, it, vi } from "vitest";

const executePublicGraphQL = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/graphql", () => ({ executePublicGraphQL }));

const { resolveContentProducts } = await import("./content-products");

/** The picture of a part named in a description's box: the part's first photograph that may be seen. */
const photo = (id: string, hidden = "") => ({
	photo: `https://cdn.maky.store/thumbnails/products/${id}_512.webp`,
	url: `https://cdn.maky.store/products/${id}.jpg`,
	alt: null,
	type: "IMAGE",
	metadata: [{ key: "cfm_hidden_at", value: hidden }],
});

const imageWith = async (...cardMedia: ReturnType<typeof photo>[]) => {
	const node = { id: "P1", name: "Priečnik", slug: "priecnik-711300", translation: null, cardMedia };
	executePublicGraphQL.mockResolvedValue({ ok: true, data: { products: { edges: [{ node }] } } });
	return (await resolveContentProducts(["P1"], "sk-eur", "sk-SK")).get("P1");
};

beforeEach(() => executePublicGraphQL.mockReset());

describe("the picture of a part in the contents of a box", () => {
	it("is the first photograph CFM has not hidden", async () => {
		const part = await imageWith(photo("new", "2027-01-15T09:30:00Z"), photo("old"));
		expect(part).toEqual({
			href: "/sk/priecnik-711300",
			image: `/_next/image?url=${encodeURIComponent(
				"https://cdn.maky.store/thumbnails/products/old_512.webp",
			)}&w=256&q=75`,
		});
	});

	it("is absent when there is none, and the link stays", async () => {
		expect(await imageWith(photo("new", "2027-01-15T09:30:00Z"))).toEqual({
			href: "/sk/priecnik-711300",
			image: null,
		});
	});
});
