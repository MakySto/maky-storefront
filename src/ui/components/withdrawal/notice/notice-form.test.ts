import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NOTICE_LEGAL_VERSION } from "@/lib/withdrawal/notice/notice";
import { Sk } from "@/ui/content/legal/odstupenie-od-zmluvy";
import { NoticeForm, type NoticeFormProps } from "./notice-form";

vi.mock("next/navigation", () => ({ usePathname: () => "/sk/odstupenie-od-zmluvy" }));

const line = (id: string, detail: string, quantity: number) => ({
	id,
	name: "Snehové reťaze",
	detail,
	productName: `Snehové reťaze · ${detail}`,
	sku: "TEST-SKU",
	quantity,
	image: null,
});
const newer = { id: "test-order-4822", number: "4822", createdAt: "2026-12-12T09:00:00.000Z" };
const older = {
	id: "test-order-4821",
	number: "4821",
	createdAt: "2026-12-05T09:00:00.000Z",
	lines: [line("a", "205/55 R16 · súprava", 2), line("b", "225/45 R17 · súprava", 1)],
};

const customer = { name: "Jana Skúšobná", email: "jana@example.test", phone: null };

function render(props: Partial<NoticeFormProps>): string {
	return renderToStaticMarkup(
		createElement(NoticeForm, {
			channel: "sk-eur",
			prefill: null,
			links: {
				email: "info@example.test",
				postalAddress: "Testovacia 1",
				modelFormHref: "/model",
				complaintHref: "/complaint",
				privacyHref: "/privacy",
			},
			...props,
		}),
	);
}
const checked = (html: string) => html.match(/<(input|option)[^>]*\s(checked|selected)=""[^>]*>/g) ?? [];

describe("what the form opens with", () => {
	it("asks a guest for the purchase and decides nothing for them", () => {
		const html = render({});
		expect(html).toContain('data-view="udaje"');
		expect(html).toContain("Číslo objednávky alebo opis nákupu");
		expect(checked(html)).toEqual([]);
	});

	it("does not pick one of the customer's orders, not even the only one", () => {
		for (const orders of [[newer], [newer, older]]) {
			const html = render({
				prefill: { name: "Jana Skúšobná", email: "jana@example.test", phone: null },
				orders,
			});
			expect(html).toContain("ORD-4822");
			expect(checked(html).filter((tag) => !tag.includes('value=""'))).toEqual([]);
		}
	});

	it("opens an older order as that order, with every line offered and none chosen", () => {
		const html = render({ prefill: customer, entryOrder: older, orders: [newer] });
		expect(html).toContain('data-view="vyber"');
		expect(html).toContain("ORD-4821");
		expect(html).not.toContain("ORD-4822");
		expect(checked(html)).toEqual([]);
	});

	it("shows nothing at all when it is switched off and nothing waits for an answer", () => {
		expect(render({ accepting: false })).toBe("");
	});

	it("offers an attempt without a known result before another one is written", () => {
		for (const accepting of [true, false]) {
			const html = render({ accepting, unsettled: "863370d9-52d9-416e-860f-d5c84f000421" });
			expect(html).toContain("Overiť");
			// The reference opens nothing by itself, but there is no reason to print it either.
			expect(html).not.toContain("863370d9");
		}
	});
});

/**
 * Every stored notice names the instructions the customer had in front of them. The name is worth
 * something only while the text behind it stays the same: a changed text needs a new version in
 * `notice.ts`, the same version published in the CMS, and a new hash here.
 */
it("the instructions are the ones their version names", () => {
	const html = renderToStaticMarkup(
		createElement(Sk, { channel: "sk-eur", form: null, formAbove: true, modelFormHref: "/model" }),
	);
	const text = html
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	expect(NOTICE_LEGAL_VERSION).toBe("withdrawal-sk-v3");
	expect(createHash("sha256").update(text).digest("hex")).toBe(
		"de41b0be69ee6ebbeb75459970d89914689ebc5dd3fef098d5218d09ab3d2379",
	);
});
