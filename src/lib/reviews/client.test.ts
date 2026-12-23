import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./contract/reviews-v1/fixtures/public.settings.json";
import questionsFixture from "./contract/reviews-v1/fixtures/public.questions.json";
import mineFixture from "./contract/reviews-v1/fixtures/questions.accept-proposal.json";

/**
 * One web, two generations of the CMS: what each is sent and how its answer is read. The CMS here is a stand-in that
 * is as strict as the real one about a field it does not know.
 */
const client = await import("./client");
const { contractViolations } = await import("./contract/schema");

const HEADER = "X-Maky-Reviews-Revision";
const NEW_FIELDS = ["surface", "cursor", "limit", "proposalRevision"];
const json = (status: number, body: object, revision: string | null) =>
	new Response(JSON.stringify({ version: 1, ...body }), {
		status,
		headers: { "content-type": "application/json", ...(revision ? { [HEADER]: revision } : {}) },
	});
const { cards: _c, editing: _e, fit: _f, guests: _g, ...olderParts } = fixture.response.capabilities;
const [ownQuestion] = mineFixture.response.questions;
const { proposalRevision: _p, ...olderQuestion } = ownQuestion!;
const answer = (over: object) => ({ by: "maky", helpful: 0, id: ownQuestion!.id, text: "Áno.", ...over });
const olderBasis = { variantId: "VmFyOjE=", vehicle: "Octavia", version: "fit-1" };
const pairOf = (...answers: object[]) => ({ ...questionsFixture.response.questions[0]!, answers });

const OLDER: Record<string, object> = {
	"public/settings": { ok: true, market: "SK", capabilities: olderParts },
	"public/summaries": { ok: true, enabled: true, market: "SK", items: [] },
	"public/rated": {
		ok: true,
		enabled: true,
		market: "SK",
		items: [{ product: "UHI6MQ==", stars1to5: [0, 0, 0, 0, 2], variant: "VmFyOjE=" }],
	},
	"public/questions": {
		...questionsFixture.response,
		questions: [
			pairOf(answer({ basis: null }), answer({ basis: null, by: "buyer" })),
			pairOf(answer({ basis: olderBasis })),
		],
	},
	"questions/mine": { ok: true, questions: [{ ...olderQuestion, proposal: "Takto?" }] },
};

let sent: { path: string; body: string; query: URLSearchParams; revision: string | null }[] = [];
function serve(answerTo: (path: string, fields: string) => Response) {
	vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
		const url = new URL(address);
		const path = url.pathname.replace("/api/reviews/v1/", "");
		const body = String(init.body ?? "");
		sent.push({ path, body, query: url.searchParams, revision: new Headers(init.headers).get(HEADER) });
		return answerTo(path, `${url.search}${body}`);
	});
}
const older = (path: string, fields: string) => {
	if (NEW_FIELDS.some((field) => fields.includes(field)))
		return json(422, { ok: false, error: { code: "INVALID_REQUEST", reference: "0123456789" } }, null);
	return OLDER[path] ? json(200, OLDER[path], null) : new Response("Not Found", { status: 404 });
};

beforeEach(() => {
	sent = [];
	client.forgetCmsRevision();
	client.resetReviewsReads();
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.stubEnv("PAYLOAD_CMS_URL", "http://cms.test");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "fake");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "fake-secret-of-a-test-0123456789abcdef");
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

const value = <T>(outcome: { status: string; value?: T }): T => {
	expect(outcome.status).toBe("ok");
	return outcome.value as T;
};

describe("a CMS that is still at 1.1", () => {
	beforeEach(() => serve(older));

	it("is told what this web reads and is never sent a field it would refuse", async () => {
		value(await client.readPublicSummaries("SK", [{ subject: "shop" }], "card"));
		value(await client.readPublicRated("SK"));
		expect(sent.map(({ path }) => path)).toEqual(["public/settings", "public/summaries", "public/rated"]);
		expect(sent.every(({ revision }) => revision === "1.2")).toBe(true);
	});

	it("has every part it does not name switched off", async () => {
		const { capabilities } = value(await client.readPublicSettings("SK"));
		expect(capabilities).toMatchObject({ cards: false, editing: false, fit: false, guests: false });
		expect(capabilities.submissions).toBe(olderParts.submissions);
	});

	it("is read in the shape of 1.2: a whole order, no wording to agree to, no answer about fit", async () => {
		const rated = value(await client.readPublicRated("SK"));
		expect(rated).toMatchObject({ next: null, state: "complete", total: 1 });
		expect(contractViolations("public.rated", rated)).toEqual([]);

		const { questions } = value(
			await client.readPublicQuestions({ market: "SK", subject: "variant:VmFyOjE=" }),
		);
		expect(questions.map(({ answers }) => answers.map((each) => each.class))).toEqual([
			["general", "experience"],
		]);
		const actor = { type: "session", session: "0".repeat(64) } as const;
		const mine = value(await client.reviewsCommand("questions/mine", { actor }));
		expect(mine).toMatchObject({ next: null, questions: [{ proposal: null, proposalRevision: null }] });
		expect(contractViolations("response.questions.mine", mine)).toEqual([]);
	});

	it("does not offer a list of changes", async () => {
		expect(await client.readPublicChanges("SK", null)).toEqual({ status: "unavailable" });
	});
});

describe("a CMS at 1.2", () => {
	const newer = (path: string) =>
		path === "public/settings"
			? json(200, fixture.response, "1.2")
			: json(200, { ok: true, enabled: true, market: "SK", items: [] }, "1.2");

	it("is asked for a surface, and remembered from its first answer", async () => {
		serve(newer);
		value(await client.readPublicSummaries("SK", [{ subject: "shop" }], "card"));
		value(await client.readPublicSummaries("SK", [{ subject: "shop" }], "detail"));
		expect(sent.map(({ path }) => path)).toEqual(["public/settings", "public/summaries", "public/summaries"]);
		expect(sent.slice(1).map(({ body }) => (JSON.parse(body) as { surface: string }).surface)).toEqual([
			"card",
			"detail",
		]);
	});

	it("that goes back to 1.1 is understood after one refusal, and so is one that comes up", async () => {
		serve(newer);
		await client.readPublicSettings("SK");
		serve(older);
		expect((await client.readPublicSummaries("SK", [{ subject: "shop" }], "card")).status).toBe("rejected");
		value(await client.readPublicSummaries("SK", [{ subject: "shop" }], "card"));
		serve(newer);
		await client.readPublicSettings("SK");
		expect(await client.cmsRevision()).toBe("1.2");
	});

	it("is not held to be an older one because something in front of it answered", async () => {
		serve(newer);
		await client.readPublicSettings("SK");
		serve(() => new Response("<html>login</html>", { status: 403 }));
		await client.readPublicSettings("SK");
		expect(await client.cmsRevision()).toBe("1.2");
	});
});
