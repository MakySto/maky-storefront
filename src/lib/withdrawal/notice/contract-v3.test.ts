import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractSchemaValidator } from "../../forms/contract-schema-validator";
import { WITHDRAWAL_LIMITS } from "../contract";
import { type NoticeContact, type NoticeDraft } from "./notice";
import { type NoticeSession } from "./service";

/**
 * Every body the `returns-v3` form can send, checked whole against the schema maky-cms published.
 *
 * The bodies are not built here. They are read from the request that leaves the server after a
 * review and a confirmation, so this fails when either side changes without the other.
 */
const PACK = join(
	fileURLToPath(new URL("../../forms/", import.meta.url)),
	"__fixtures__/withdrawal-notice-v3",
);
const MANIFEST_SHA256 = "e051f79c517f92e5eb49112d859ff82f3587ad6deb849f0abac798df84dbcedc";

const read = (path: string) => readFileSync(join(PACK, path), "utf8");
const json = (path: string) => JSON.parse(read(path)) as Record<string, unknown>;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const request = new ContractSchemaValidator(json("request.schema.json"));
const statusRequest = new ContractSchemaValidator(json("status.request.schema.json"));

const executeAuthenticatedGraphQL = vi.hoisted(() => vi.fn());
vi.mock("@/lib/graphql", () => ({ executeAuthenticatedGraphQL }));
vi.mock("@/gql/graphql", () => ({
	WithdrawalOrderDocument: "order",
	WithdrawalOrderChoicesDocument: "choices",
}));

const { confirmNotice, prepareNotice, recoverNotice } = await import("./service");

const attempts = mkdtempSync(join(tmpdir(), "withdrawal-v3-"));
afterAll(() => rmSync(attempts, { recursive: true, force: true }));

const ACCOUNT: NoticeSession = { channel: "sk-eur", browser: "a".repeat(32), user: "user-jana" };
const GUEST: NoticeSession = { ...ACCOUNT, user: null };
const JANA: NoticeContact = { name: "Jana Príkladová", email: "jana@example.test", phone: "", note: "" };

let sent: { url: string; body: string }[];
let orderLines: { id: string; productName: string; quantity: number; productSku: string | null }[];

beforeEach(() => {
	vi.stubEnv("WITHDRAWAL_EXPERIENCE", "returns-v3");
	vi.stubEnv("WITHDRAWAL_ATTEMPTS_DIR", attempts);
	vi.stubEnv("PAYLOAD_CMS_URL", "https://cms.example.test");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_ID", "id");
	vi.stubEnv("PAYLOAD_CF_ACCESS_CLIENT_SECRET", "secret");
	vi.stubEnv("MAKY_FORMS_HMAC_SECRET", "a-test-secret-that-is-long-enough");
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
		sent.push({ url, body: init.body });
		return new Response(read("fixtures/created.201.json"), { status: 201 });
	});
	orderLines = [
		{ id: "line-205", productName: "Snehové reťaze", quantity: 2, productSku: "TEST-205" },
		{ id: "line-225", productName: "Snehové reťaze", quantity: 1, productSku: null },
	];
	executeAuthenticatedGraphQL.mockImplementation(async () => ({
		ok: true,
		data: {
			me: {
				id: "user-jana",
				orders: {
					edges: [
						{
							node: {
								id: "order-4821",
								number: "4821",
								created: "2026-12-05T10:00:00Z",
								channel: { slug: "sk-eur" },
								lines: orderLines.map((line) => ({
									variantName: "súprava",
									productVariantId: "variant",
									translatedProductName: "",
									translatedVariantName: "",
									thumbnail: null,
									metadata: [],
									...line,
								})),
							},
						},
					],
				},
			},
		},
	}));
});

const manual = (
	scope: NoticeDraft["scope"],
	contact: Partial<NoticeContact> = {},
	identification = "ORD-4821",
	rows = [{ key: "1", productName: "Snehové reťaze", quantity: "1", sku: "" }],
): NoticeDraft => ({
	contact: { ...JANA, ...contact },
	order: { kind: "manual", identification, rows },
	scope,
	website: "",
});
const verified = (
	scope: NoticeDraft["scope"],
	lines = [{ orderLineId: "line-205", quantity: "1" }],
): NoticeDraft => ({
	contact: JANA,
	order: { kind: "verified", orderId: "order-4821", lines },
	scope,
	website: "",
});

async function send(draft: NoticeDraft, session: NoticeSession): Promise<Record<string, unknown>> {
	const prepared = await prepareNotice(draft, session);
	if (prepared.status !== "review") throw new Error(`not reviewed: ${JSON.stringify(prepared)}`);
	expect(sent).toEqual([]);
	const confirmed = await confirmNotice(prepared.token, session);
	expect(confirmed.status).toBe("received");
	expect(sent).toHaveLength(1);
	expect(sent[0]!.url).toBe("https://cms.example.test/api/forms/withdrawal");
	return JSON.parse(sent[0]!.body) as Record<string, unknown>;
}

describe("the vendored withdrawal-notice-v3 pack", () => {
	it("is exactly the revision this client was written against", () => {
		expect(sha256(read("manifest.json"))).toBe(MANIFEST_SHA256);
		expect(read("PROVENANCE.md")).toContain(MANIFEST_SHA256);
		const { artifacts } = json("manifest.json") as { artifacts: Record<string, string> };
		for (const [path, digest] of Object.entries(artifacts)) expect(sha256(read(path)), path).toBe(digest);
		const walk = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
				entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(PACK, join(dir, entry.name))],
			);
		expect(walk(PACK).sort()).toEqual([...Object.keys(artifacts), "PROVENANCE.md", "manifest.json"].sort());
	});

	it.each(
		readdirSync(join(PACK, "fixtures")).filter(
			(name) => name.endsWith(".request.json") && name !== "status.request.json",
		),
	)("the provider's own %s passes the validator used here", (name) => {
		expect(request.validate(json(`fixtures/${name}`))).toEqual([]);
	});
});

describe("the request that leaves the server", () => {
	it.each([
		["guest, whole order", manual("wholeOrder"), GUEST],
		["guest, a part", manual("selectedItems"), GUEST],
		["account, whole order", verified("wholeOrder"), ACCOUNT],
		["account, a part", verified("selectedItems"), ACCOUNT],
	] as const)("is valid for %s", async (_name, draft, session) => {
		const body = await send(draft, session);
		expect(request.validate(body)).toEqual([]);
		expect(JSON.stringify(body)).not.toContain("returnTransport");
		expect(JSON.stringify(body)).not.toContain("merchantPickup");
	});

	it("carries no internal id in a notice described by hand, even for a signed-in customer", async () => {
		const body = await send(manual("selectedItems"), ACCOUNT);
		expect(body.source).toBe("guest");
		expect(body.contract).toEqual({ orderNumber: "ORD-4821", saleorOrderId: null, saleorCustomerId: null });
		expect(body.items).toEqual([
			{ orderLineId: null, productName: "Snehové reťaze", sku: null, quantity: 1 },
		]);
	});

	it("names a line of the account by its id and its name, without the SKU of the order", async () => {
		const body = await send(verified("selectedItems"), ACCOUNT);
		expect(body.items).toEqual([
			{ orderLineId: "line-205", productName: "Snehové reťaze · súprava", sku: null, quantity: 1 },
		]);
		expect(body.customerOrderItems).toEqual([]);
	});

	it.each([
		["4821", "Odstupujem od zmluvy k objednávke 4821 v celom rozsahu."],
		["ORD-4821", "Odstupujem od zmluvy k objednávke ORD-4821 v celom rozsahu."],
		[
			"Strešný nosič a držiak bicykla, nákup 5. 12.",
			"Odstupujem od zmluvy v celom rozsahu. Označenie zmluvy: Strešný nosič a držiak bicykla, nákup 5. 12.",
		],
	])("accepts the identification %s as it was written", async (identification, statement) => {
		const body = await send(manual("wholeOrder", {}, identification), GUEST);
		expect(request.validate(body)).toEqual([]);
		expect(body.items).toEqual([]);
		expect(body.contract).toMatchObject({ orderNumber: identification });
		expect(body.customerStatement).toBe(statement);
	});

	it("sends the whole order without the optional overview when it has more than 100 lines", async () => {
		orderLines = Array.from({ length: 105 }, (_, index) => ({
			id: `line-${index}`,
			productName: `Dlhý názov ${index} ${"ž".repeat(200)}`,
			quantity: 1,
			productSku: null,
		}));
		const prepared = await prepareNotice(verified("wholeOrder"), ACCOUNT);
		expect(prepared).toMatchObject({ status: "review", review: { overview: [], overviewOmitted: true } });
		const body = await send(verified("wholeOrder"), ACCOUNT);
		expect(request.validate(body)).toEqual([]);
		expect(body.customerOrderItems).toEqual([]);
		expect(body.customerStatement).toBe("Odstupujem od zmluvy k objednávke ORD-4821 v celom rozsahu.");
	});

	it("leaves the overview out when a hundred long names would not fit the body", async () => {
		orderLines = Array.from({ length: 100 }, (_, index) => ({
			id: `line-${index}`,
			productName: `${index}${"漢".repeat(280)}`,
			quantity: 1,
			productSku: null,
		}));
		const body = await send(verified("wholeOrder"), ACCOUNT);
		expect(request.validate(body)).toEqual([]);
		expect(body.customerOrderItems).toEqual([]);
	});

	it("asks for the status with a valid query of the exact bytes", async () => {
		const prepared = await prepareNotice(manual("wholeOrder"), GUEST);
		if (prepared.status !== "review") throw new Error("not reviewed");
		await confirmNotice(prepared.token, GUEST);
		await recoverNotice(prepared.reference, "check", GUEST);
		expect(sent[1]!.url).toBe("https://cms.example.test/api/forms/withdrawal/status");
		const query = JSON.parse(sent[1]!.body) as Record<string, unknown>;
		expect(statusRequest.validate(query)).toEqual([]);
		expect(query).toEqual({ submissionId: prepared.reference, requestSha256: sha256(sent[0]!.body) });
	});
});

describe("limits, exactly at the edge and one past it", () => {
	const astral = "\u{1F600}";
	const row = (over: Partial<{ productName: string; quantity: string; sku: string }>) => [
		{ key: "1", productName: "Tovar", quantity: "1", sku: "", ...over },
	];
	const cases: [string, (over: number) => NoticeDraft, Record<string, unknown>][] = [
		[
			"name",
			(n) => manual("wholeOrder", { name: astral.repeat(120 + n) }),
			{ contact: { name: expect.any(String) } },
		],
		[
			"e-mail",
			(n) => manual("wholeOrder", { email: `${"a".repeat(254 - 13 + n)}@example.test` }),
			{ contact: { email: expect.any(String) } },
		],
		[
			"phone",
			(n) => manual("wholeOrder", { phone: ` ${astral.repeat(32 + n)} ` }),
			{ contact: { phone: expect.any(String) } },
		],
		[
			"note",
			(n) => manual("wholeOrder", { note: astral.repeat(2000 + n) }),
			{ contact: { note: expect.any(String) } },
		],
		[
			"identification",
			(n) => manual("wholeOrder", {}, astral.repeat(128 + n)),
			{ contact: { orderNumber: expect.any(String) } },
		],
		[
			"product name",
			(n) => manual("selectedItems", {}, "4821", row({ productName: astral.repeat(300 + n) })),
			{ rows: { "1": { productName: expect.any(String) } } },
		],
		[
			"product code",
			(n) => manual("selectedItems", {}, "4821", row({ sku: astral.repeat(128 + n) })),
			{ rows: { "1": { sku: expect.any(String) } } },
		],
		[
			"quantity",
			(n) => manual("selectedItems", {}, "4821", row({ quantity: String(999 + n) })),
			{ rows: { "1": { quantity: expect.any(String) } } },
		],
		[
			"rows",
			(n) =>
				manual(
					"selectedItems",
					{},
					"4821",
					Array.from({ length: 100 + n }, (_, i) => ({
						key: `${i}`,
						productName: `T${i}`,
						quantity: "1",
						sku: "",
					})),
				),
			{ items: expect.any(String) },
		],
	];

	it.each(cases)("%s", async (_name, draft, problem) => {
		const body = await send(draft(0), GUEST);
		expect(request.validate(body)).toEqual([]);
		sent = [];
		expect(await prepareNotice(draft(1), GUEST)).toMatchObject({ status: "invalid", ...problem });
		expect(sent).toEqual([]);
	});

	it("measures the body in UTF-8 bytes and never cuts it", async () => {
		// 100 rows of three-byte characters: every single field is within its limit, the body is not.
		const rows = Array.from({ length: 100 }, (_, i) => ({
			key: `${i}`,
			productName: "漢".repeat(300),
			quantity: "1",
			sku: "",
		}));
		expect(await prepareNotice(manual("selectedItems", {}, "4821", rows), GUEST)).toEqual({
			status: "tooLarge",
		});

		const near = rows.slice(0, 60);
		const body = await send(manual("selectedItems", {}, "4821", near), GUEST);
		expect(Buffer.byteLength(sent[0]!.body)).toBeLessThanOrEqual(WITHDRAWAL_LIMITS.bodyBytes);
		expect(body.items).toHaveLength(60);
	});
});
