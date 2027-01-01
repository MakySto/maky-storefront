"use server";

import { actorFor, authorFor, type Door } from "../actor";
import { reviewsCommand } from "../client";
import { limited, resultOf } from "../command";
import {
	type Actor,
	type Content,
	type Entry,
	type PartResult,
	type Purchase,
	type ResponseSubmissions,
} from "../contract/types.generated";
import { heldOffHere, writtenMarket, type Capability, type ReviewsMarket } from "../markets";
import { purchasesOf } from "../own";
import { done, failure, type Failure, type Result } from "../result";
import { allowed } from "../settings";

/**
 * Ratings of the signed-in customer or of a guest with an open order. Every action proves the purchase again:
 * the page may have been open for an hour, in a second tab, or left behind by somebody who has signed out.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ready = { readonly ok: true; readonly market: ReviewsMarket; readonly actor: Actor };

async function ready(
	channel: string,
	door: Door,
	/** What the command needs proved: the purchase, or only who is asking. */
	proof: "purchase" | "author",
	/** What has to be on. Reading and taking back one's own needs nothing. */
	...needs: readonly Capability[]
): Promise<Ready | Failure> {
	if (needs.length > 0) {
		const on = await allowed(channel, ...needs);
		if (!on.ok) return on;
	}
	const market = writtenMarket(channel);
	if (!market) return failure("CAPABILITY_OFF");
	const held = await limited("write");
	if (held) return held;
	const actor = await (proof === "purchase" ? actorFor(market, door) : authorFor(door));
	return actor.ok ? { ok: true, market, actor: actor.value } : actor;
}

/** Only the known fields travel, whatever object the browser sent. */
const contentOf = ({ stars, text, signature, vehicle, answers, aspects, photos }: Content): Content => ({
	stars,
	text: text ?? null,
	signature: signature ?? null,
	vehicle: vehicle ?? null,
	answers: answers ?? null,
	aspects: aspects ?? null,
	photos: photos ?? null,
});

/** What the customer may rate, as it is at this moment. */
export async function currentPurchase(channel: string, door: Door): Promise<Result<Purchase>> {
	const start = await ready(channel, door, "purchase");
	if (!start.ok) return start;
	const purchases = await purchasesOf(start.actor);
	if (!purchases.ok) return purchases;
	const [purchase] = purchases.value;
	return purchase ? done(purchase) : failure("NOT_FOUND");
}

/** What of the purchase the stars belong to, beside the choice the CMS gave out for it. */
export type PlacedEntry = Entry & { readonly kind: "product" | "part" | "shop" };

export interface Submission {
	/** One attempt of the customer. The same id after a lost answer finds what the first one stored. */
	readonly attempt: string;
	readonly entries: readonly PlacedEntry[];
	/** The line of the order that is being rated; `null` for the shop alone. */
	readonly line: string | null;
	readonly help: { readonly message: string } | null;
	/** The customer confirms that the goods arrived. */
	readonly received: boolean;
}

export async function submitRatings(
	channel: string,
	door: Door,
	{ attempt, entries: sent, help, line: lineId, received }: Submission,
): Promise<Result<ResponseSubmissions>> {
	if (!UUID.test(attempt) || !Array.isArray(sent)) return failure("INVALID_REQUEST");
	const start = await ready(
		channel,
		door,
		"purchase",
		"submissions",
		...(door.as === "guest" ? (["guests"] as const) : []),
	);
	if (!start.ok) return start;
	let entries: readonly Entry[] = sent;
	if (entries.some(({ photos }) => photos?.length)) {
		const photosOn = await allowed(channel, "photos");
		if (!photosOn.ok) return photosOn;
	}
	// The CMS refuses what it has switched off. What only this process holds off is not in its answer, and a
	// page opened before the restart still holds the old choices. So the choices are read again, by their place.
	if (heldOffHere("parts") || heldOffHere("shop")) {
		const offered = await purchasesOf(start.actor);
		if (!offered.ok) return offered;
		const [purchase] = offered.value;
		const line = purchase?.lines.find(({ id }) => id === lineId);
		const choices = {
			part: line?.part.choice,
			product: line?.product.choice,
			shop: purchase?.shop.choice,
		};
		const renewed = sent.flatMap((entry: PlacedEntry) => {
			const choice = choices[entry.kind];
			return choice ? [{ ...entry, choice }] : [];
		});
		if (renewed.length !== sent.length) return failure("CAPABILITY_OFF");
		entries = renewed;
	}
	return resultOf(
		await reviewsCommand(
			"submissions",
			{
				actor: start.actor,
				entries: entries.map((entry) => ({ choice: entry.choice, ...contentOf(entry) })),
				language: start.market.language,
				privateHelp: help ? { requested: true, message: help.message.trim() || null } : null,
				received,
			},
			attempt,
		),
	);
}

/** After a lost answer: was that attempt stored? `NOT_FOUND` says that it was not. */
export async function submissionState(
	channel: string,
	door: Door,
	attempt: string,
): Promise<Result<ResponseSubmissions>> {
	if (!UUID.test(attempt)) return failure("INVALID_REQUEST");
	const start = await ready(channel, door, "author");
	if (!start.ok) return start;
	return resultOf(await reviewsCommand("submissions/status", { actor: start.actor, submission: attempt }));
}

export async function updateRating(
	channel: string,
	door: Door,
	input: { attempt: string; id: string; expectedVersion: number; content: Content },
): Promise<Result<PartResult>> {
	if (!UUID.test(input.attempt)) return failure("INVALID_REQUEST");
	const start = await ready(channel, door, "author", "editing");
	if (!start.ok) return start;
	const result = resultOf(
		await reviewsCommand(
			"mine/update",
			{
				actor: start.actor,
				id: input.id,
				expectedVersion: input.expectedVersion,
				content: contentOf(input.content),
			},
			input.attempt,
		),
	);
	return result.ok ? done(result.value.result) : result;
}

export async function withdrawRating(channel: string, door: Door, id: string): Promise<Result<PartResult>> {
	const start = await ready(channel, door, "author");
	if (!start.ok) return start;
	const result = resultOf(await reviewsCommand("mine/withdraw", { actor: start.actor, id }));
	return result.ok ? done(result.value.result) : result;
}

export async function acceptWording(
	channel: string,
	door: Door,
	input: { id: string; expectedVersion: number },
): Promise<Result<PartResult>> {
	const start = await ready(channel, door, "author", "editing");
	if (!start.ok) return start;
	const result = resultOf(
		await reviewsCommand("mine/accept-proposal", {
			actor: start.actor,
			id: input.id,
			expectedVersion: input.expectedVersion,
		}),
	);
	return result.ok ? done(result.value.result) : result;
}

export async function removePhoto(channel: string, door: Door, id: string): Promise<Result<null>> {
	const start = await ready(channel, door, "author");
	if (!start.ok) return start;
	const result = resultOf(await reviewsCommand("media/remove", { actor: start.actor, id }));
	return result.ok ? done(null) : result;
}
