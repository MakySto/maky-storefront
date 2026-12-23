import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type OwnedOrderLine } from "@/lib/withdrawal/account-orders";
import { type WithdrawalFormProps } from "./withdrawal-form";

vi.mock("@/app/[channel]/(main)/odstupenie-od-zmluvy/actions", () => ({}));

const { WithdrawalForm } = await import("./withdrawal-form");

/**
 * The regression this file exists for.
 *
 * A customer with a newer order opened the detail of an older one, followed the withdrawal
 * link and got a form with the NEWER order selected and "the whole order" already chosen.
 * One click on the final button would have withdrawn from the wrong contract. Whatever the
 * form is opened from decides the order, and nothing decides the scope but the customer.
 */
const newer = { id: "test-order-4822", number: "4822", createdAt: "2026-12-12T09:00:00.000Z" };
const older = { id: "test-order-4821", number: "4821", createdAt: "2026-12-05T09:00:00.000Z" };

function line(id: string, name: string, detail: string, quantity: number): OwnedOrderLine {
	return { id, name, detail, productName: `${name} · ${detail}`, sku: null, quantity, image: null };
}

const olderWithLines = {
	...older,
	lines: [
		line("test-line-205", "Snehové reťaze", "205/55 R16 · súprava", 2),
		line("test-line-225", "Snehové reťaze", "225/45 R17 · súprava", 1),
	],
};
const newerWithLines = { ...newer, lines: [line("test-box", "Strešný box", "450 l · čierny", 1)] };

function render(overrides: Partial<WithdrawalFormProps>): string {
	const props: WithdrawalFormProps = {
		submissionId: "863370d9-52d9-416e-860f-d5c84f000421",
		action: async (state) => state,
		prefill: { name: "Jana Príkladová", email: "jana@example.test", phone: null },
		// Newest first, which is how Saleor returns `me.orders`.
		orders: [newerWithLines, olderWithLines],
		alternatives: { email: "info@example.test", postalAddress: "Skladová 1, 900 01 Modra" },
		modelFormHref: "/sk/odstupenie-od-zmluvy/vzorovy-formular",
		...overrides,
	};
	return renderToStaticMarkup(createElement(WithdrawalForm, props));
}

/** The value React would post for a hidden or read-only field, or `null` when it is not there. */
function valueOf(html: string, name: string): string | null {
	const input = html.match(new RegExp(`<input[^>]*\\bname="${name}"[^>]*>`))?.[0];
	return input?.match(/\bvalue="([^"]*)"/)?.[1] ?? null;
}

describe("withdrawal opened from the detail of an older order", () => {
	it("opens ORD-4821, not the newest order", () => {
		const html = render({ entryOrder: olderWithLines });
		expect(valueOf(html, "saleorOrderId")).toBe("test-order-4821");
		expect(valueOf(html, "orderNumber")).toBe("ORD-4821");
		expect(html).not.toContain("Strešný box");
	});

	it("does not choose the scope for the customer", () => {
		const html = render({ entryOrder: olderWithLines });
		expect(valueOf(html, "scope") ?? "").toBe("");
		expect(html).not.toMatch(/<input[^>]*type="radio"[^>]*\bchecked/);
	});
});

describe("withdrawal opened without an order", () => {
	it.each([
		["one order", [olderWithLines]],
		["several orders", [newerWithLines, olderWithLines]],
	])("chooses neither the order nor the scope for a customer with %s", (_label, orders) => {
		const html = render({ orders });
		expect(valueOf(html, "saleorOrderId")).toBeNull();
		expect(valueOf(html, "orderNumber") ?? "").toBe("");
		expect(html).not.toMatch(/<input[^>]*type="radio"[^>]*\bchecked/);
	});
});
