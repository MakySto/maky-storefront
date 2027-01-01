import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vectors from "@/lib/reviews/contract/reviews-v1/vectors/invitation-proof.json";
import schema from "@/lib/reviews/contract/reviews-v1/schema.json";
import { reviewsCopy } from "@/lib/reviews/copy";
import { REVIEW_INVITATION_KEY, REVIEW_INVITATION_PROOF_KEY } from "./review-invitation";
import { forgetHeldChoice, invitationChoiceFor, rememberInvitationChoice } from "./review-invitation-choice";
import { invitationMetadata, recipientDigest } from "./server/review-invitation-record";

const { notice } = reviewsCopy("sk-SK")!.checkout;
const EMAIL = "jana@example.test";
const CHECKOUT = { email: EMAIL, channel: { slug: "sk-eur" } };
const now = new Date("2026-12-23T10:00:00Z");
const written = (sent: unknown, checkout: Parameters<typeof invitationMetadata>[0] = CHECKOUT) => {
	const items = invitationMetadata(checkout, sent, { now, completion: "c-1" });
	const of = (wanted: string) => items?.find(({ key }) => key === wanted)?.value;
	return {
		record: of(REVIEW_INVITATION_KEY),
		proof: JSON.parse(of(REVIEW_INVITATION_PROOF_KEY) ?? "null") as Record<string, unknown> | null,
	};
};

beforeEach(() => vi.stubEnv("MAKY_REVIEWS_MARKETS", "sk"));
afterEach(() => vi.unstubAllEnvs());

describe("what the order says about the invitation", () => {
	it("writes a yes the way the contract has it, and a proof of what it belongs to", () => {
		const { record, proof } = written({ state: "yes", notice, email: " Jana@Example.test " });
		const { invitationChoice } = schema.$defs;
		const value = JSON.parse(record!) as Record<string, unknown>;
		expect(value).toEqual({ version: 1, at: "2026-12-23T10:00:00.000Z", notice });
		expect(Object.keys(value).sort()).toEqual([...invitationChoice.required].sort());
		expect(notice).toMatch(new RegExp(invitationChoice.properties.notice.pattern));
		expect(proof).toEqual({
			version: 1,
			purpose: "review-invitation",
			state: "yes",
			at: "2026-12-23T10:00:00.000Z",
			completion: "c-1",
			notice,
			market: "SK",
			recipient: recipientDigest(EMAIL),
		});
		expect(JSON.stringify(proof)).not.toContain(EMAIL);
	});

	it("is what the CMS checks: the same recipient and the same proof", () => {
		expect(recipientDigest(vectors.recipient.email)).toBe(vectors.recipient.value);
		const [accepted] = vectors.cases;
		const [choice, proof] = [accepted!.choice, accepted!.proof].map(
			(text) => JSON.parse(text as string) as Record<string, unknown>,
		);
		const ours = written({ state: "yes", notice, email: EMAIL });
		expect(Object.keys(JSON.parse(ours.record!) as object).sort()).toEqual(Object.keys(choice!).sort());
		expect(Object.keys(ours.proof!).sort()).toEqual(Object.keys(proof!).sort());
		expect(ours.proof).toMatchObject({
			version: proof!.version,
			purpose: proof!.purpose,
			state: proof!.state,
		});
	});

	it("overwrites an earlier yes with an empty value when the customer took it back", () => {
		const { record, proof } = written({ state: "no", notice, email: EMAIL });
		expect(record).toBe("");
		expect(proof).toMatchObject({ state: "no", notice });
	});

	it.each([
		["nothing was sent", null],
		["something unreadable was sent", { state: true }],
		["the address changed after the choice", { state: "yes", notice, email: "iny@example.test" }],
		["the wording is not the one shown now", { state: "yes", notice: "sk-2025-01", email: EMAIL }],
	])("is unknown, and no wish, when %s", (_, sent) => {
		const { record, proof } = written(sent);
		expect(record).toBe("");
		expect(proof).toMatchObject({ state: "unknown", notice: null });
	});

	it("says nothing in a market without ratings and about a checkout Saleor no longer has", () => {
		const sent = { state: "yes", notice, email: EMAIL };
		expect(invitationMetadata({ email: EMAIL, channel: { slug: "cz-czk" } }, sent)).toBeUndefined();
		expect(invitationMetadata(null, sent)).toBeUndefined();
	});
});

/** Storages of a browser. `tab` is a second tab of the same browser. */
function storage() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
	};
}

describe("the choice a tab orders with", () => {
	const browser = storage();
	const open = (sessionStorage = storage()) => {
		forgetHeldChoice();
		vi.stubGlobal("window", { sessionStorage, localStorage: browser });
		return sessionStorage;
	};
	afterEach(() => {
		vi.unstubAllGlobals();
		forgetHeldChoice();
	});
	const yes = { state: "yes", notice, email: EMAIL } as const;
	const no = { ...yes, state: "no" } as const;

	it("survives the way to the bank and back, for this checkout only", () => {
		const tab = open();
		rememberInvitationChoice("A", yes, 1);
		open(tab);
		expect(invitationChoiceFor("A")).toEqual(yes);
		expect(invitationChoiceFor("B")).toBeNull();
	});

	it("is unknown in a tab that never saw the box", () => {
		open();
		rememberInvitationChoice("C", yes, 1);
		open();
		expect(invitationChoiceFor("C")).toBeNull();
	});

	it("a later no in another tab beats an older yes, whichever tab orders", () => {
		const first = open();
		rememberInvitationChoice("D", yes, 1);
		const second = open();
		rememberInvitationChoice("D", no, 2);
		open(first);
		expect(invitationChoiceFor("D")?.state).toBe("no");
		open(second);
		expect(invitationChoiceFor("D")?.state).toBe("no");
	});

	it("shares no address between tabs", () => {
		open();
		rememberInvitationChoice("E", yes, 1);
		expect(browser.getItem("maky:review-invitation")).not.toContain(EMAIL);
	});

	it("works without storage for as long as the page lives", () => {
		vi.stubGlobal("window", {
			get sessionStorage(): Storage {
				throw new Error("blocked");
			},
			get localStorage(): Storage {
				throw new Error("blocked");
			},
		});
		rememberInvitationChoice("F", yes, 1);
		expect(invitationChoiceFor("F")).toEqual(yes);
	});
});
