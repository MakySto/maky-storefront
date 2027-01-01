import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Capabilities, type Purchase } from "./contract/types.generated";
import { NOTHING_ON } from "./markets";

/**
 * Every switch against every command, with the settings read from a stand-in for the CMS: what has to be on, and
 * what must go on working with everything off.
 */
const { readPublicSettings, readPublicReviews, reviewsCommand, readPublicPhoto, limited } = vi.hoisted(
	() => ({
		readPublicSettings: vi.fn(),
		readPublicReviews: vi.fn(),
		reviewsCommand: vi.fn(),
		readPublicPhoto: vi.fn(),
		limited: vi.fn(),
	}),
);
vi.mock("./client", () => ({ readPublicSettings, readPublicReviews, reviewsCommand, readPublicPhoto }));
vi.mock("./command", async (original) => ({ ...(await original<object>()), limited }));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("./actor", () => ({
	accountAlone: async () => ({ ok: true, value: { type: "account" } }),
	actorFor: async () => ({ ok: true, value: { type: "session", session: "s" } }),
	authorFor: async () => ({ ok: true, value: { type: "session", session: "s" } }),
}));
vi.mock("./guest", () => ({
	dropGuestSession: vi.fn(),
	keepGuestSession: vi.fn(),
	readGuestSession: async () => "s",
	visitorId: async () => "v",
}));
const ratings = await import("./actions/ratings");
const access = await import("./actions/access");
const signals = await import("./actions/signals");
const { photoTicket } = await import("./photo-ticket");
const { reviewsPage } = await import("./public");
const { reviewsMarket } = await import("./markets");
const { purchasesOf } = await import("./own");
const { GET } = await import("@/app/api/reviews/media/[id]/route");

const ID = "0190b6a0-0000-7000-8000-000000000001";
const GUEST = { as: "guest" } as const;
const content = { stars: 5 as const, text: "Drží", photos: null };
const turn = (...on: (keyof Capabilities)[]) =>
	readPublicSettings.mockResolvedValue({
		status: "ok",
		value: { capabilities: { ...NOTHING_ON, ...Object.fromEntries(on.map((name) => [name, true])) } },
	});
const submit = (over: object = {}) =>
	ratings.submitRatings("sk", GUEST, {
		attempt: ID,
		entries: [{ kind: "product", choice: "c-product", ...content, ...over }],
		help: null,
		line: "line-1",
		received: true,
	} as never);
const option = (choice: string | null) => ({ choice, existing: null, reason: "ok" });
const purchase = {
	lines: [{ id: "line-1", part: { ...option("c-part"), label: "P" }, product: option("c-product") }],
	market: "SK",
	order: { id: "o", number: "4821", placedAt: "2026-12-01T00:00:00Z" },
	photos: true,
	shop: option("c-shop"),
} as unknown as Purchase;

beforeEach(() => {
	vi.resetAllMocks();
	vi.unstubAllEnvs();
	vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk");
	vi.stubEnv("PAYLOAD_CMS_URL", "http://cms.test");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "fake");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "fake-secret-of-a-test-0123456789abcdef");
	limited.mockResolvedValue(null);
	reviewsCommand.mockImplementation(async (operation: string) => ({
		status: "ok",
		value: operation === "eligibility" ? { purchases: [purchase] } : { results: [], result: {}, helpful: 1 },
	}));
	readPublicPhoto.mockResolvedValue(new Response("webp"));
});

const sent = () => reviewsCommand.mock.calls.map(([operation]) => operation as string);

describe("a switch turned off after the page was opened", () => {
	it("refuses new ratings and changes before anything is sent", async () => {
		turn("reading", "photos", "shop");
		for (const answer of [
			await submit(),
			await ratings.updateRating("sk", GUEST, { attempt: ID, id: ID, expectedVersion: 1, content }),
			await ratings.acceptWording("sk", GUEST, { id: ID, expectedVersion: 1 }),
		])
			expect(answer).toMatchObject({ ok: false, code: "CAPABILITY_OFF" });
		expect(sent()).toEqual([]);
	});

	it("keeps new ratings, new ratings of guests and changes apart", async () => {
		const [change, accept] = [
			() => ratings.updateRating("sk", GUEST, { attempt: ID, id: ID, expectedVersion: 1, content }),
			() => ratings.acceptWording("sk", GUEST, { id: ID, expectedVersion: 1 }),
		];
		const [yes, no] = [{ ok: true }, { ok: false, code: "CAPABILITY_OFF" }];
		const asAccount = () =>
			ratings.submitRatings("sk", { as: "account", order: "4821" }, {
				attempt: ID,
				entries: [{ kind: "product", choice: "c-product", ...content }],
				help: null,
				line: "line-1",
				received: true,
			} as never);

		turn("submissions");
		expect(await submit()).toMatchObject(no);
		expect(await asAccount()).toMatchObject(yes);
		expect(await change()).toMatchObject(no);
		expect(await accept()).toMatchObject(no);

		turn("editing");
		expect(await submit()).toMatchObject(no);
		expect(await asAccount()).toMatchObject(no);
		expect(await change()).toMatchObject(yes);
		expect(await accept()).toMatchObject(yes);
	});

	it("offers a guest nothing to choose while guests may not write, whatever the CMS sent", async () => {
		turn("submissions", "parts", "shop", "photos", "reading");
		const guest = await purchasesOf({ type: "session", session: "s" });
		expect(guest.ok && guest.value[0]).toMatchObject({
			lines: [{ part: { choice: null }, product: { choice: null, reason: "capability-off" } }],
			shop: { choice: null },
		});
		const account = await purchasesOf({ type: "account" } as never);
		expect(account.ok && account.value[0]).toMatchObject({ lines: [{ product: { choice: "c-product" } }] });
	});

	it("says 'later', not 'no', when the CMS does not tell what is on", async () => {
		readPublicSettings.mockResolvedValue({ status: "unavailable" });
		expect(await submit()).toMatchObject({ code: "UNAVAILABLE" });
		expect(sent()).toEqual([]);
	});

	it.each([
		["the CMS switched everything off", () => turn()],
		["this server holds the whole market off", () => vi.stubEnv("MAKY_REVIEWS_MARKETS", "")],
	])("keeps the way back to one's own words when %s", async (_name, off) => {
		off();
		expect(await ratings.currentPurchase("sk", GUEST)).toMatchObject({ ok: true });
		expect(await ratings.withdrawRating("sk", GUEST, ID)).toMatchObject({ ok: true });
		expect(await ratings.removePhoto("sk", GUEST, ID)).toMatchObject({ ok: true });
		expect(await access.requestAccess("sk", { order: "4821", email: "a@example.test" })).toMatchObject({
			ok: true,
		});
		expect(await access.unsubscribe("token")).toMatchObject({ ok: true });
		expect(await signals.markHelpful("sk", { type: "review", id: ID }, false)).toMatchObject({ ok: true });
		const before = sent().length;
		expect(await submit()).toMatchObject({ code: "CAPABILITY_OFF" });
		expect(await signals.markHelpful("sk", { type: "review", id: ID }, true)).toMatchObject({
			code: "CAPABILITY_OFF",
		});
		expect(sent()).toHaveLength(before);
	});

	it("measures a vote by what the post stands under", async () => {
		turn("reading");
		expect(await signals.markHelpful("sk", { type: "review", id: ID }, true)).toMatchObject({ ok: true });
		expect(await signals.markHelpful("sk", { type: "answer", id: ID }, true)).toMatchObject({
			code: "CAPABILITY_OFF",
		});
	});
});

describe("a part held off only here", () => {
	it("is not offered, whatever the CMS offers", async () => {
		turn("reading", "submissions", "guests", "parts", "shop", "photos");
		vi.stubEnv("MAKY_REVIEWS_OFF", "parts,shop,photos");
		const read = await purchasesOf({ type: "session", session: "s" });
		expect(read.ok && read.value[0]).toMatchObject({
			lines: [
				{ part: { choice: null, reason: "capability-off" }, product: { choice: "c-product", reason: "ok" } },
			],
			photos: false,
			shop: { choice: null, reason: "capability-off" },
		});
	});

	it("is not stored from an old page, and neither is a part sent as something else", async () => {
		turn("reading", "submissions", "guests", "parts", "shop", "photos");
		vi.stubEnv("MAKY_REVIEWS_OFF", "parts");
		expect(await submit({ kind: "part", choice: "c-part" })).toMatchObject({ code: "CAPABILITY_OFF" });
		expect(sent()).toEqual(["eligibility"]);
		await submit({ kind: "product", choice: "c-part" });
		expect(reviewsCommand.mock.lastCall?.[1]).toMatchObject({ entries: [{ choice: "c-product" }] });
	});

	it("refuses a rating with photos when only photos are off", async () => {
		turn("reading", "submissions", "guests");
		expect(await submit({ photos: [ID] })).toMatchObject({ code: "CAPABILITY_OFF" });
		expect(await submit()).toMatchObject({ ok: true });
	});
});

describe("photos", () => {
	const post = { id: "r", photos: [{ id: ID, alt: "Môj strešný nosič", width: 10, height: 10 }] };
	const open = (address: string) =>
		GET(new Request(`https://maky.test/api/reviews/media/${address}`), {
			params: Promise.resolve({ id: address }),
		});
	const addressOf = async (subject: string) => {
		const page = await reviewsPage(reviewsMarket("sk")!, { subject });
		return page.status === "ok" && page.value.enabled ? page.value.reviews[0]!.photos[0]?.id : undefined;
	};
	beforeEach(() =>
		readPublicReviews.mockResolvedValue({ status: "ok", value: { enabled: true, reviews: [post] } }),
	);

	it("leave nothing behind when they are off: no address, no description, no filter", async () => {
		turn("reading");
		const page = await reviewsPage(reviewsMarket("sk")!, { subject: "variant:A", photos: 1 });
		expect(JSON.stringify(page)).not.toMatch(/nosič|0190b6a0/);
		expect(readPublicReviews.mock.lastCall?.[0]).toMatchObject({ photos: null });
	});

	it("open under the address of the page and stop with their switch", async () => {
		turn("reading", "photos", "parts", "shop");
		const [set, part, shop] = [
			await addressOf("variant:A"),
			await addressOf("part:x"),
			await addressOf("shop"),
		] as string[];
		for (const address of [set, part, shop]) expect((await open(address!)).status).toBe(200);
		expect(readPublicPhoto).toHaveBeenLastCalledWith(ID, "full");

		// Only the bars are switched off: their old address ends, the set keeps its photo.
		vi.stubEnv("MAKY_REVIEWS_OFF", "parts");
		expect((await open(part!)).status).toBe(404);
		expect((await open(set!)).status).toBe(200);
		vi.stubEnv("MAKY_REVIEWS_OFF", "photos");
		for (const address of [set, part, shop]) expect((await open(address!)).status).toBe(404);
	});

	it("do not open under a bare id or a changed address", async () => {
		turn("reading", "photos");
		const ticket = photoTicket(ID, "part:x", "sk")!;
		for (const address of [ID, ticket.replace(".part.", ".product."), `${ticket}x`, ticket.slice(0, -1)])
			expect((await open(address)).status, address).toBe(404);
		expect(readPublicPhoto).not.toHaveBeenCalled();
	});
});
