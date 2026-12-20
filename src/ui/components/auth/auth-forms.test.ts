import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { LoginMode } from "./login-mode";
import { SetPasswordMode } from "./set-password-mode";

vi.mock("next-intl", () => ({
	useTranslations: () => Object.assign((key: string) => key, { rich: () => "reset" }),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ channel: "sk-eur" }) }));
vi.mock("@saleor/auth-sdk/react", () => ({ useSaleorAuthContext: () => ({ signIn: vi.fn() }) }));

it("identifies login fields for autofill while keeping native submission disabled before hydration", () => {
	const html = renderToStaticMarkup(createElement(LoginMode));
	expect(html).toMatch(/<form[^>]*method="post"/i);
	expect(html).toMatch(/<input(?=[^>]*disabled)(?=[^>]*name="email")[^>]*autocomplete="username"/i);
	expect(html).toMatch(
		/<input(?=[^>]*disabled)(?=[^>]*name="password")[^>]*autocomplete="current-password"/i,
	);
	expect(html).toMatch(/<button(?=[^>]*disabled)[^>]*type="submit"/i);
});

it("keeps the reset token out of form fields and marks both new passwords for autofill", () => {
	const html = renderToStaticMarkup(
		createElement(SetPasswordMode, { email: "test@example.test", token: "private-marker" }),
	);
	expect(html).toMatch(/<form[^>]*method="post"/i);
	expect(html).not.toContain("private-marker");
	expect(html).toMatch(/<input[^>]*autocomplete="username"/i);
	for (const name of ["password", "confirmPassword"]) {
		expect(html).toMatch(
			new RegExp('<input(?=[^>]*disabled)(?=[^>]*name="' + name + '")[^>]*autocomplete="new-password"', "i"),
		);
	}
	expect(html).toMatch(/<button(?=[^>]*disabled)[^>]*type="submit"/i);
});
