import "server-only";
import { CHANNEL_MAP } from "@/lib/channel-map";
import { cmsRevision, reviewsCommand } from "./client";
import { resultOf } from "./command";
import {
	type Actor,
	type Option,
	type OwnQuestion,
	type OwnReview,
	type Purchase,
} from "./contract/types.generated";
import { REVISION } from "./contract/schema";
import { heldOffHere, reviewsMarket } from "./markets";
import { done, failure, type Result } from "./result";
import { ownMay, reviewsState } from "./settings";

/** What one customer may see of their own: purchases, ratings, questions. Asked for every time, kept nowhere. */

/**
 * The CMS leaves out the choices it has switched off. What only this process holds off is taken out here, so
 * no page offers it. A rating that already exists stays: its author may still see it and take it back.
 */
async function offeredHere(purchase: Purchase, guest: boolean): Promise<Purchase> {
	const slug = Object.entries(CHANNEL_MAP).find(
		([each, { country }]) => country === purchase.market && reviewsMarket(each),
	)?.[0];
	// An older CMS does not know that guests have a switch of their own and offers them every choice.
	const allowed = slug && (!guest || ownMay(await reviewsState(slug)).guests);
	const writing = Boolean(allowed) && !heldOffHere("submissions");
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
		photos: purchase.photos && !heldOffHere("photos") && Boolean(slug),
		shop: without(purchase.shop, shop),
	};
}

export async function purchasesOf(actor: Actor): Promise<Result<readonly Purchase[]>> {
	const result = resultOf(await reviewsCommand("eligibility", { actor }));
	if (!result.ok) return result;
	const guest = actor.type === "session";
	return done(await Promise.all(result.value.purchases.map((purchase) => offeredHere(purchase, guest))));
}

/** The most the CMS gives in one page of somebody's own list. */
const ON_PAGE = 50;
/** Two thousand of one's own. It only stops a CMS that never ends its list. */
const PAGES_AT_MOST = 40;

/** A whole list of one's own, page after page. Half of it is never shown as if it were everything. */
async function whole<T>(
	page: (next: {
		cursor?: string;
		limit?: number;
	}) => Promise<Result<{ items: readonly T[]; next: string | null }>>,
): Promise<Result<readonly T[]>> {
	// An older CMS sends the whole list at once and refuses to be asked for a page of it.
	const limit = (await cmsRevision()) === REVISION ? { limit: ON_PAGE } : {};
	const items: T[] = [];
	let cursor: string | null = null;
	for (let index = 0; index < PAGES_AT_MOST; index += 1) {
		const read = await page({ ...limit, ...(cursor ? { cursor } : {}) });
		if (!read.ok) return read;
		items.push(...read.value.items);
		cursor = read.value.next;
		if (!cursor) return done(items);
	}
	return failure("UNAVAILABLE");
}

export const reviewsOf = (actor: Actor): Promise<Result<readonly OwnReview[]>> =>
	whole(async (next) => {
		const result = resultOf(await reviewsCommand("mine", { actor, ...next }));
		return result.ok ? done({ items: result.value.reviews, next: result.value.next }) : result;
	});

export const questionsOf = (actor: Actor): Promise<Result<readonly OwnQuestion[]>> =>
	whole(async (next) => {
		const result = resultOf(await reviewsCommand("questions/mine", { actor, ...next }));
		return result.ok ? done({ items: result.value.questions, next: result.value.next }) : result;
	});
