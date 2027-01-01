import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type WithdrawalFormState } from "./actions";

const submitWithdrawalToPayload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/forms/payload-forms-client", () => ({ submitWithdrawalToPayload }));
vi.mock("@/lib/withdrawal/account-orders", () => ({}));
vi.mock("@/lib/auth/has-auth-session", () => ({ hasAuthSession: async () => false }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const { submitWithdrawalAction } = await import("./actions");

function posted(): FormData {
	const form = new FormData();
	for (const [name, value] of Object.entries({
		submissionId: "11111111-1111-4111-8111-111111111111",
		customerName: "Jana Príkladová",
		customerEmail: "jana@example.test",
		customerPhone: "",
		orderNumber: "ORD-4821",
		scope: "wholeOrder",
		items: "[]",
		note: "",
		website: "",
	})) {
		form.set(name, value);
	}
	return form;
}

beforeEach(() => {
	for (const name of [
		"PAYLOAD_CMS_URL",
		"PAYLOAD_CF_ACCESS_CLIENT_ID",
		"PAYLOAD_CF_ACCESS_CLIENT_SECRET",
		"MAKY_FORMS_HMAC_SECRET",
	]) {
		vi.stubEnv(name, "set");
	}
	submitWithdrawalToPayload.mockReset().mockResolvedValue({ status: "unavailable", reason: "timeout" });
});
afterEach(() => vi.unstubAllEnvs());

/** The form of `returns-v2`, still open in a tab after the release that stopped offering it. */
describe("the previous form in an old tab", () => {
	it.each<WithdrawalFormState>([{ status: "idle" }, { status: "failed", kind: "unavailable" }])(
		"cannot start a notice that states a collection nobody chose (%o)",
		async (previous) => {
			expect(await submitWithdrawalAction("sk-eur", previous, posted())).toEqual({
				status: "failed",
				kind: "unavailable",
			});
			expect(submitWithdrawalToPayload).not.toHaveBeenCalled();
		},
	);

	it("may repeat a notice whose result it does not know", async () => {
		const previous: WithdrawalFormState = { status: "confirmationPending" };
		expect(await submitWithdrawalAction("sk-eur", previous, posted())).toEqual(previous);
		expect(submitWithdrawalToPayload).toHaveBeenCalledTimes(1);
		expect(submitWithdrawalToPayload.mock.calls[0]![0]).toMatchObject({
			submissionId: "11111111-1111-4111-8111-111111111111",
		});
	});
});
