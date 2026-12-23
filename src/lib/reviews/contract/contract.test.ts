import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { format, resolveConfig } from "prettier";
import { describe, expect, it } from "vitest";
import { bestRatedScore, displayMean } from "../maths";
import { barsAt } from "../parts";
import { signReviewsRequest } from "../signature";
import { contractViolations } from "./schema";

/**
 * The storefront's half of the shared proof: the same samples and vectors the CMS checks its code with
 * (`tests/unit/reviewsContract.unit.spec.ts` there). A sample is a real exchange recorded by the CMS on
 * PostgreSQL; a vector was computed apart from both applications.
 */

const PACK = join(__dirname, "reviews-v1");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- samples are plain JSON
type Json = Record<string, any>;

const read = <T = Json>(file: string): T => JSON.parse(readFileSync(join(PACK, file), "utf8")) as T;
const operations = read<{
	signed: Record<string, { request: string; response: string }>;
	public: Record<string, { request?: string; response: string }>;
}>("operations.json");
const sampleOf = (name: string) =>
	read<{ request: Json; response: Json }>(`fixtures/${name.replaceAll("/", ".")}.json`);

describe("the vendored reviews-v1 contract", () => {
	it("is byte for byte what the CMS released", () => {
		const { files } = read<{ files: Record<string, string> }>("manifest.json");
		const present = readdirSync(PACK, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile() && entry.name !== "manifest.json")
			.map((entry) => join(entry.parentPath, entry.name).slice(PACK.length + 1));
		// The README stays in the CMS repository, which is private. This one is public.
		expect([...present, "README.md"].sort()).toEqual(Object.keys(files).sort());
		for (const file of present) {
			const digest = createHash("sha256")
				.update(readFileSync(join(PACK, file), "utf8"), "utf8")
				.digest("hex");
			expect(digest, file).toBe(files[file]);
		}
	});

	it("is what the committed types say", async () => {
		const generator = "../../../../scripts/generate-reviews-types.mjs";
		const { generateReviewsTypes } = (await import(generator)) as {
			generateReviewsTypes: (schema: unknown, operations: unknown) => string;
		};
		const path = join(__dirname, "types.generated.ts");
		const expected = await format(generateReviewsTypes(read("schema.json"), operations), {
			...(await resolveConfig(path)),
			filepath: path,
		});
		expect(readFileSync(path, "utf8")).toBe(expected);
	});

	it("accepts every recorded exchange and refuses one extra key", () => {
		for (const [name, { request, response }] of Object.entries(operations.signed)) {
			const sample = sampleOf(name);
			expect(contractViolations(request, sample.request), name).toEqual([]);
			expect(contractViolations(response, sample.response), name).toEqual([]);
			expect(contractViolations(response, { ...sample.response, note: "x" }), name).not.toEqual([]);
		}
		for (const [name, { response }] of Object.entries(operations.public)) {
			if (name === "media") continue;
			expect(contractViolations(response, sampleOf(`public.${name}`).response), name).toEqual([]);
		}
		for (const file of readdirSync(join(PACK, "fixtures")).filter((each) => each.startsWith("error."))) {
			expect(contractViolations("error", read(`fixtures/${file}`).response), file).toEqual([]);
		}
	});

	it("A20 refuses every wrong value of the shared list", () => {
		const { cases } = read<{
			cases: { change: [path: string, value: unknown][]; name: string; operation: string }[];
		}>("vectors/invalid-commands.json");
		for (const { change, name, operation } of cases) {
			const body = structuredClone(sampleOf(operation).request);
			for (const [path, value] of change) {
				const keys = path.split(".");
				const last = keys.pop() as string;
				const parent = keys.reduce<Json>((each, key) => each[key] as Json, body);
				parent[last] = value;
			}
			expect(contractViolations(operations.signed[operation].request, body), name).not.toEqual([]);
		}
		expect(cases.length).toBeGreaterThan(15);
	});
});

describe("the shared vectors", () => {
	it("A21 signs exactly the bytes, the operation, the attempt and the time", () => {
		const { cases, secret } = read<{ cases: Record<string, string>[]; secret: string }>(
			"vectors/signature.json",
		);
		for (const { body, idempotencyKey, operation, signature, timestamp } of cases) {
			const signed = { timestamp, operation, idempotencyKey, rawBody: body };
			expect(signReviewsRequest(secret, signed)).toBe(signature);
			expect(signReviewsRequest(secret, { ...signed, operation: "reports" })).not.toBe(signature);
		}
	});

	it("shares bars only when the whole documented pair is the same", () => {
		const { cases } = read<{ cases: { components: unknown[]; key: string | null; name: string }[] }>(
			"vectors/part-keys.json",
		);
		const at = Date.parse("2026-12-23T00:00:00Z");
		const documentOf = (...versions: object[]) => JSON.stringify({ version: 1, versions });
		const version = (components: unknown[], validFrom: string, validTo: string | null) => ({
			components,
			source: "test",
			validFrom,
			validTo,
		});
		for (const { components, key, name } of cases) {
			const bars = barsAt(documentOf(version(components, "2026-01-01T00:00:00Z", null)), at);
			expect(bars?.subject ?? null, name).toBe(key && `part:${key}`);
		}
		const { components } = cases[0];
		const old = version(components, "2026-01-01T00:00:00Z", "2026-06-01T00:00:00Z");
		const current = version(components, "2026-06-01T00:00:00Z", null);
		expect(barsAt(documentOf(old), at)).toBeNull();
		expect(barsAt(documentOf(old, current), at)).not.toBeNull();
		// Two versions that claim the same moment disagree, and a disagreement is not evidence.
		expect(barsAt(documentOf(current, current), at)).toBeNull();
		expect(barsAt("{broken", at)).toBeNull();
	});

	it("rounds for the eye only, and weighs the best rated by votes", () => {
		const { bestRated, summaries } = read<{
			bestRated: { order: string[]; subjects: { id: string; stars1to5: number[] }[] };
			summaries: { display: { en: string | null; sk: string | null }; stars1to5: number[] }[];
		}>("vectors/rating-maths.json");
		for (const { display, stars1to5 } of summaries) {
			expect(displayMean(stars1to5, "sk-SK")).toBe(display.sk);
			expect(displayMean(stars1to5, "en-US")).toBe(display.en);
		}
		const votes = (stars: number[]) => stars.reduce((sum, count) => sum + count, 0);
		const order = [...bestRated.subjects].sort(
			(a, b) =>
				Number(votes(a.stars1to5) === 0) - Number(votes(b.stars1to5) === 0) ||
				bestRatedScore(b.stars1to5) - bestRatedScore(a.stars1to5) ||
				votes(b.stars1to5) - votes(a.stars1to5) ||
				a.id.localeCompare(b.id),
		);
		expect(order.map(({ id }) => id)).toEqual(bestRated.order);
	});
});
