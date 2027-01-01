import { Suspense, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactSection } from "./contact-section";
import { QuoteRequestNotice } from "./quote-request";

/**
 * `/sk/kontakt` is prerendered by the build and kept on disk across restarts, while the switch for the
 * form is a variable that a restart changes. The section therefore has to take its answer after
 * `connection()`, or the old HTML meets a new payload and React draws the whole document again.
 */
const connection = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("next/server", () => ({ connection }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("./contact-form", () => ({ ContactForm: () => null }));
vi.mock("./quote-request", () => ({ QuoteRequestNotice: () => null }));

type Section = ReactElement<
	{ channel: string },
	(props: { channel: string }) => Promise<ReactElement | null>
>;
type Boundary = ReactElement<{ fallback: Section; children: Section }>;

const render = (element: Section) => element.type(element.props);

beforeEach(() => {
	vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
	connection.mockReset();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

/** Render the section with `before` in the environment, and `after` once the request is there. */
async function answers(before: string, after: string) {
	vi.stubEnv("MAKY_CONTACT_FORM_MARKETS", before);
	connection.mockImplementation(async () => {
		vi.stubEnv("MAKY_CONTACT_FORM_MARKETS", after);
	});
	const boundary = ContactSection({ channel: "sk-eur" }) as Boundary;
	expect(boundary.type).toBe(Suspense);
	const prerendered = await render(boundary.props.fallback);
	const current = (await render(boundary.props.children)) as Section;
	return { prerendered, current: await render(current) };
}

describe("contact form switch", () => {
	it("shows the form after a restart that turns it on, whatever the build prerendered", async () => {
		const { prerendered, current } = await answers("", "sk");
		expect(prerendered?.type).toBe(QuoteRequestNotice);
		expect(current?.type).toBe("section");
		expect(connection).toHaveBeenCalledTimes(1);
	});

	it("lets nobody write into the form that only holds the place", async () => {
		const { prerendered, current } = await answers("sk", "sk");
		const inert = (section: ReactElement | null) =>
			(section as ReactElement<{ children: ReactElement<{ inert?: boolean }>[] }>).props.children.at(-1)
				?.props.inert;
		expect(inert(prerendered)).toBe(true);
		expect(inert(current)).toBe(false);
	});

	it("hides the form after a restart that turns it off, and says why", async () => {
		const { prerendered, current } = await answers("sk", "");
		expect(prerendered?.type).toBe("section");
		expect(current?.type).toBe(QuoteRequestNotice);
		expect(console.info).toHaveBeenCalledExactlyOnceWith(
			"[contact] form-off",
			expect.stringContaining("MAKY_CONTACT_FORM_MARKETS is unset"),
		);
	});
});
