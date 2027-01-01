import { type OwnedOrder, type OwnedOrderChoices } from "@/lib/withdrawal/account-orders";
import {
	NOTICE_REQUEST_HEADER,
	type ConfirmResult,
	type NoticeDraft,
	type NoticeRequest,
	type PrepareResult,
	type RecoverResult,
} from "@/lib/withdrawal/notice/notice";

/**
 * Asks the shop and gives back its answer. Anything else than an answer is thrown, and what that
 * means is for the caller to say: after a confirmation it is "nobody knows", never "it failed".
 */
export async function askShop<Result>(channel: string, request: NoticeRequest): Promise<Result> {
	const response = await fetch("/api/withdrawal", {
		method: "POST",
		headers: { "Content-Type": "application/json", [NOTICE_REQUEST_HEADER]: "1" },
		body: JSON.stringify({ ...request, channel }),
		credentials: "same-origin",
		cache: "no-store",
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as Result;
}

export const noticeApi = (channel: string) => ({
	prepare: (draft: NoticeDraft) => askShop<PrepareResult>(channel, { ask: "review", draft }),
	confirm: (token: string) => askShop<ConfirmResult>(channel, { ask: "confirm", token }),
	recover: (reference: string, mode: "check" | "complete") =>
		askShop<RecoverResult>(channel, { ask: mode, reference }),
	loadOrder: (orderId: string) => askShop<OwnedOrder | null>(channel, { ask: "order", orderId }),
	loadOrders: (after: string | null) => askShop<OwnedOrderChoices>(channel, { ask: "orders", after }),
});
