import { createElement, type ComponentProps } from "react";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CHANNEL_MAP, marketHref } from "@/lib/channel-map";
import { CONTACT_TOPICS } from "@/lib/forms/contact-contract";
import { ContactForm } from "./contact-form";

vi.mock("@/app/[channel]/(main)/kontakt/actions", () => ({ submitContactAction: vi.fn() }));

const quote = vi.hoisted(() => vi.fn<() => string | null>());
vi.mock("./quote-request", () => ({ useQuoteReference: quote }));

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
			quote.mockReturnValue("CoolZ 83 (TK20410)");
			const request = render();
			expect(request).toContain("CoolZ 83 (TK20410)");
			expect(request).toContain('name="product"');
			const account = render({ kind: "order", name: "Guest", order: "ORD-23", email: "test@example.com" });
			expect(account).toContain(messages.contact.askOrder);
			expect(account).not.toContain("CoolZ 83 (TK20410)");
			expect(account).not.toContain("ORD-23");
			expect(account).not.toContain("test@example.com");
			expect(render({ kind: "product", name: "Box", slug: "box", variant: "X42" })).toContain(
				messages.contact.askProduct,
			);
			expect(errors).not.toHaveBeenCalled();
		},
	);
});
