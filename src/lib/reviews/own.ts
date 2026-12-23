import "server-only";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { reviewsCommand } from "./client";
import { resultOf } from "./command";
import {
	type Actor,
	type Option,
	type OwnQuestion,
	type OwnReview,
	type Purchase,
} from "./contract/types.generated";
import { heldOffHere, reviewsMarket } from "./markets";
import { done, type Result } from "./result";

/** What one customer may see of their own: purchases, ratings, questions. Asked for every time, kept nowhere. */

/**
 * The CMS leaves out the choices it has switched off. What only this process holds off is taken out here, so
 * no page offers it. A rating that already exists stays: its author may still see it and take it back.
 */
function offeredHere(purchase: Purchase): Purchase {
	const open = Object.entries(CHANNEL_MAP).some(
		([slug, { country }]) => country === purchase.market && reviewsMarket(slug),
	);
	const writing = open && !heldOffHere("submissions");
	const [parts, shop] = [writing && !heldOffHere("parts"), writing && !heldOffHere("shop")];
	const without = <T extends Option>(option: T, on: boolean): T =>
		on || !option.choice ? option : { ...option, choice: null, reason: "capability-off" };
	return {
		...purchase,
		lines: purchase.lines.map((line) => ({
			...line,
			part: without(line.part, parts),
			product: without(line.product, writing),
		})),
		photos: purchase.photos && writing && !heldOffHere("photos"),
		shop: without(purchase.shop, shop),
	};
}

export async function purchasesOf(actor: Actor): Promise<Result<readonly Purchase[]>> {
	const result = resultOf(await reviewsCommand("eligibility", { actor }));
	return result.ok ? done(result.value.purchases.map(offeredHere)) : result;
}

export async function reviewsOf(actor: Actor): Promise<Result<readonly OwnReview[]>> {
	const result = resultOf(await reviewsCommand("mine", { actor }));
	return result.ok ? done(result.value.reviews) : result;
}

export async function questionsOf(actor: Actor): Promise<Result<readonly OwnQuestion[]>> {
	const result = resultOf(await reviewsCommand("questions/mine", { actor }));
	return result.ok ? done(result.value.questions) : result;
}
