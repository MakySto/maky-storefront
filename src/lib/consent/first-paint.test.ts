import { describe, expect, it } from "vitest";

import {
	CONSENT_BAR_ATTRIBUTE,
	CONSENT_BAR_FIRST_PAINT,
	CONSENT_CHOICE_ATTRIBUTE,
	CONSENT_KEPT_STYLE,
	CONSENT_KEPT_STYLE_ID,
	EARLY_CHOICE_GLOBAL,
	consentFirstPaintScript,
	takeEarlyConsentChoice,
} from "./first-paint";
import {
	CONSENT_MAX_AGE_MS,
	CONSENT_STORAGE_KEY,
	consentFromToggles,
	readStoredConsent,
} from "./stored-consent";

const NOW = Date.UTC(2026, 11, 14);

/** An element as far as the script looks at one: its attributes and what encloses it. */
interface FakeElement {
	attributes: Record<string, string>;
	parent: FakeElement | null;
	getAttribute(name: string): string | null;
	closest(selector: string): FakeElement | null;
}

function element(attributes: Record<string, string>, parent: FakeElement | null = null): FakeElement {
	const self: FakeElement = {
		attributes,
		parent,
		getAttribute: (name) => attributes[name] ?? null,
		closest(selector) {
			const match = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
			if (!match) throw new Error(`unexpected selector ${selector}`);
			const name = match[1]!;
			const value = match[2];
			for (let node: FakeElement | null = self; node; node = node.parent) {
				if (name in node.attributes && (value === undefined || node.attributes[name] === value)) return node;
			}
			return null;
		},
	};
	return self;
}

type ClickListener = (event: { target: unknown }) => void;

/** The page as the parser has it when the script runs: storage, `<head>` and the document's click listeners. */
function page(stored: string | null | Error) {
	const head: { tag: string; id?: string; textContent?: string }[] = [];
	const listeners = new Set<ClickListener>();
	const window: Record<string, unknown> = {};
	const run = new Function("window", "document", "localStorage", "Date", consentFirstPaintScript);
	run(
		window,
		{
			createElement: (tag: string) => ({ tag }),
			head: { appendChild: (node: { tag: string }) => void head.push(node) },
			addEventListener: (type: string, listener: ClickListener, capture: boolean) => {
				expect([type, capture]).toEqual(["click", true]);
				listeners.add(listener);
			},
			removeEventListener: (_type: string, listener: ClickListener) => void listeners.delete(listener),
		},
		{
			getItem: (key: string) => {
				if (stored instanceof Error) throw stored;
				return key === CONSENT_STORAGE_KEY ? stored : null;
			},
		},
		{ now: () => NOW },
	);
	return {
		/** Whether the bar as the server drew it is kept hidden. */
		hidden: head.length > 0,
		head,
		window,
		listeners,
		click: (target: unknown) => listeners.forEach((listener) => listener({ target })),
	};
}

function record(ts: unknown) {
	return JSON.stringify({ v: 1, ts, consent: consentFromToggles({ analytics: true, marketing: false }) });
}

describe("the script before the cookie bar", () => {
	it("adds nothing on a first visit, so the bar the server drew is seen", () => {
		expect(page(null).head).toEqual([]);
	});

	it("hides the bar the server drew when a choice that still counts is stored, a refusal included", () => {
		const rule = [{ tag: "style", id: CONSENT_KEPT_STYLE_ID, textContent: CONSENT_KEPT_STYLE }];
		expect(page(record(NOW - 1000)).head).toEqual(rule);
		const refusal = JSON.stringify({
			v: 1,
			ts: NOW - 1000,
			consent: consentFromToggles({ analytics: false, marketing: false }),
		});
		expect(page(refusal).head).toEqual(rule);
	});

	it("hides only the bar as the server drew it, never the one the component has taken over", () => {
		expect(CONSENT_KEPT_STYLE).toBe(
			`[${CONSENT_BAR_ATTRIBUTE}="${CONSENT_BAR_FIRST_PAINT}"]{display:none!important}`,
		);
	});

	it("agrees with the component's own reading of the store on which records count", () => {
		const records = [
			null,
			"",
			"not json",
			"null",
			JSON.stringify({ v: 1, ts: NOW - 1000 }),
			JSON.stringify({ v: 1, ts: NOW - 1000, consent: null }),
			JSON.stringify({ v: 1, ts: NOW - 1000, consent: "yes" }),
			record(NOW - 1000),
			record(NOW - CONSENT_MAX_AGE_MS + 1000),
			record(NOW - CONSENT_MAX_AGE_MS),
			record(NOW - CONSENT_MAX_AGE_MS - 1000),
			record(String(NOW)),
			record(undefined),
		];
		for (const stored of records) {
			const component = readStoredConsent({ getItem: () => stored }, NOW) !== null;
			expect(page(stored).hidden, String(stored)).toBe(component);
		}
	});

	it("hides nothing, and still listens, when the store cannot be read", () => {
		const blocked = page(new Error("SecurityError"));
		expect(blocked.head).toEqual([]);
		expect(blocked.listeners.size).toBe(1);
	});

	it("remembers a tap on the bar as the server drew it, the last one if there were several", () => {
		const { window, click } = page(null);
		const bar = element({ [CONSENT_BAR_ATTRIBUTE]: CONSENT_BAR_FIRST_PAINT });
		const reject = element({ [CONSENT_CHOICE_ATTRIBUTE]: "reject" }, bar);
		const accept = element({ [CONSENT_CHOICE_ATTRIBUTE]: "accept" }, bar);

		click(element({}, reject)); // the label inside the button
		expect(window[EARLY_CHOICE_GLOBAL]).toBe("reject");
		click(accept);
		expect(window[EARLY_CHOICE_GLOBAL]).toBe("accept");
	});

	it("does not remember a tap anywhere else, or on the bar once the component has taken it over", () => {
		const { window, click } = page(null);
		click(element({}));
		click(element({}, element({ [CONSENT_BAR_ATTRIBUTE]: CONSENT_BAR_FIRST_PAINT })));
		click(element({ [CONSENT_CHOICE_ATTRIBUTE]: "accept" }, element({})));
		click({});
		click(null);
		expect(window[EARLY_CHOICE_GLOBAL]).toBeUndefined();
	});

	it("hands the tap over once and then stops listening", () => {
		const { window, click, listeners } = page(null);
		const bar = element({ [CONSENT_BAR_ATTRIBUTE]: CONSENT_BAR_FIRST_PAINT });
		const accept = element({ [CONSENT_CHOICE_ATTRIBUTE]: "accept" }, bar);
		click(accept);

		expect(takeEarlyConsentChoice(window)).toBe("accept");
		expect(listeners.size).toBe(0);
		click(accept);
		expect(takeEarlyConsentChoice(window)).toBeNull();
	});

	it("hands over nothing where there was no tap, no script, or a value it does not know", () => {
		expect(takeEarlyConsentChoice(page(null).window)).toBeNull();
		expect(takeEarlyConsentChoice({})).toBeNull();
		expect(takeEarlyConsentChoice({ [EARLY_CHOICE_GLOBAL]: "everything" })).toBeNull();
	});
});
