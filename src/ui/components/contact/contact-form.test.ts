import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement, type ComponentProps } from "react";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CHANNEL_MAP, marketHref } from "@/lib/channel-map";
import { type QuoteRequest } from "@/lib/contact/quote-request";
import { CONTACT_TOPICS } from "@/lib/forms/contact-contract";
import { ContactForm } from "./contact-form";

vi.mock("@/app/[channel]/(main)/kontakt/actions", () => ({ submitContactAction: vi.fn() }));

const quote = vi.hoisted(() => vi.fn<() => QuoteRequest | null>());
vi.mock("./quote-request", () => ({ useQuoteRequest: quote }));

describe("contact form across storefront locales", () => {
	it.each(Object.keys(CHANNEL_MAP))(
		"renders local topics and contextual entry points for %s",
		async (market) => {
			const { locale, saleorSlug: channel } = CHANNEL_MAP[market];
			const messages = (await import(`../../../i18n/messages/${locale}.json`)).default;
			const errors = vi.fn();
			const render = (context?: Parameters<typeof ContactForm>[0]["context"]) =>
				renderToStaticMarkup(
					jsx(NextIntlClientProvider, {
						locale,
						messages,
						timeZone: "UTC",
						onError: errors,
						children: createElement(ContactForm, { channel, context }),
					} satisfies ComponentProps<typeof NextIntlClientProvider>),
				);
			quote.mockReturnValue(null);
			const form = render();
			expect(form.match(/type="radio"/g)).toHaveLength(CONTACT_TOPICS.length);
			expect(form).toContain(`href="${marketHref(channel, "/ochrana-osobnych-udajov")}"`);
			expect(form).not.toContain('name="order"');
			expect(form).not.toContain('name="product"');
			expect(form).toContain(messages.contact.send);
			const fridge = { reference: "CoolZ 83 (TK20410)", slug: "coolz-83", code: "TK20410", car: false };
			quote.mockReturnValue(fridge);
			const request = render();
			expect(request).toContain("CoolZ 83 (TK20410)");
			// The product is known: no topic to choose, no address of it to copy, no question about a roof.
			expect(request).not.toContain('type="radio"');
			expect(request).toContain('type="hidden" name="product" value="coolz-83"');
			expect(request).toContain('type="hidden" name="variant" value="TK20410"');
			expect(request).not.toContain(messages.contact.vehicleHint);
			expect(request).toContain(messages.contact.somethingElse);
			quote.mockReturnValue({ ...fridge, car: true });
			expect(render()).toContain(messages.contact.vehicleHint);
			const account = render({ kind: "order", name: "Guest", order: "ORD-23", email: "test@example.com" });
			expect(account).toContain(messages.contact.askOrder);
			expect(account).not.toContain("CoolZ 83 (TK20410)");
			expect(account).not.toContain("ORD-23");
			expect(account).not.toContain("test@example.com");
			expect(render({ kind: "product", name: "Box", slug: "box", variant: "X42", car: false })).toContain(
				messages.contact.askProduct,
			);
			expect(errors).not.toHaveBeenCalled();
		},
	);

	it("refuses React's reset after a failed attempt, so a retry still carries the topic", () => {
		// React resets a form once its action settles. It restores the controlled text fields but leaves
		// controlled radios unchecked, and the next attempt was then sent without a topic and without a word.
		const source = readFileSync(
			path.join(process.cwd(), "src/ui/components/contact/contact-form.tsx"),
			"utf8",
		);
		const form = source.slice(source.indexOf("<form"), source.indexOf('name="channel"'));
		expect(form).toContain("onReset={(event) => event.preventDefault()}");
	});
});
