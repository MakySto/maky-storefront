import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { browserUserHint } from "@/lib/auth/browser-session";
import { useHydrating } from "@/lib/auth/session-navigation";
import { UserMenu } from "./user-menu";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useParams: () => ({ channel: "sk-eur" }) }));
vi.mock("@/lib/auth/session-navigation", () => ({ useHydrating: vi.fn(), useSessionWatch: vi.fn() }));
vi.mock("@/lib/auth/browser-session", () => ({ browserUserHint: vi.fn() }));

const user = { id: "buyer-A", email: "alice@example.test", firstName: "Alice", lastName: "Example" };
const firstRender = () => renderToStaticMarkup(createElement(UserMenu, { user, checkedAt: 1 }));

beforeEach(() => {
	vi.mocked(useHydrating).mockReturnValue(false);
	vi.mocked(browserUserHint).mockReset();
});

it.each([null, "buyer-B", undefined])(
	"withholds late identity before effects when the browser hints at %j",
	(hint) => {
		vi.mocked(browserUserHint).mockReturnValue(hint);
		const html = firstRender();
		expect(html).not.toContain(">AE<");
		expect(html).not.toContain(user.email);
		expect(html).not.toContain("<button");
	},
);

it("shows a matching late menu without a placeholder", () => {
	vi.mocked(browserUserHint).mockReturnValue(user.id);
	expect(firstRender()).toContain(">AE<");
});

it("uses the original server snapshot during hydration", () => {
	vi.mocked(useHydrating).mockReturnValue(true);
	expect(firstRender()).toContain(">AE<");
	expect(browserUserHint).not.toHaveBeenCalled();
});
