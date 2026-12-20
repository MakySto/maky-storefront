"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Mail, Lock, Eye, EyeOff } from "lucide-react";
import { useSaleorAuthContext } from "@saleor/auth-sdk/react";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import { Label } from "@/ui/components/ui/label";
import { announceSessionChange, useHydrating } from "@/lib/auth/session-navigation";
import { marketHref } from "@/lib/channel-map";
import { accountErrorKey } from "@/ui/components/account/account-error";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginMode() {
	// A native submit before hydration would reload the form instead of signing in.
	const hydrating = useHydrating();
	const params = useParams<{ channel: string }>();
	const { signIn } = useSaleorAuthContext();
	const t = useTranslations("account");
	// Sign-in texts the checkout already translated; `tr` resolves full paths (account-error.ts).
	const tAuth = useTranslations("checkout.contactSection");
	const tr = useTranslations();

	const emailInput = useRef<HTMLInputElement>(null);
	const [showPassword, setShowPassword] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState("");
	const [resetMessage, setResetMessage] = useState("");
	const [resetEmailSent, setResetEmailSent] = useState(false);

	const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		// A password manager can fill both fields without dispatching input events.
		const form = new FormData(e.currentTarget);
		const password = String(form.get("password") ?? "");
		const email = String(form.get("email") ?? "").trim();
		setError("");

		if (!email || !EMAIL_RE.test(email)) {
			setError(tAuth("enterValidEmail"));
			return;
		}

		if (!password) {
			setError(t("enterPassword"));
			return;
		}

		setIsSubmitting(true);

		try {
			const result = await signIn({ email, password });

			if (result.data?.tokenCreate?.errors?.length) {
				// The SDK types only `message`, but its tokenCreate mutation asks Saleor for `code` too.
				const { code } = result.data.tokenCreate.errors[0] as { code?: string | null };
				setError(tr(accountErrorKey("signIn", code)));
				return;
			}

			if (result.data?.tokenCreate?.token) {
				announceSessionChange();
				// Friendly market URL (e.g. /sk), not the internal Saleor slug (/sk-eur, which
				// would only 301 back to /sk). marketHref maps every channel via REVERSE_MAP.
				window.location.replace(marketHref(params.channel));
			}
		} catch {
			setError(tr("checkout.errors.generic"));
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleForgotPassword = async () => {
		setError("");
		setResetMessage("");
		const email = emailInput.current?.value.trim() ?? "";

		if (!email || !EMAIL_RE.test(email)) {
			setError(email ? tAuth("enterValidEmail") : tAuth("enterEmailFirst"));
			return;
		}

		setIsSubmitting(true);

		try {
			const response = await fetch("/api/auth/reset-password", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					email,
					channel: params.channel,
					redirectUrl: `${window.location.origin}${marketHref(params.channel, "/login")}`,
				}),
			});

			const data = (await response.json()) as {
				errors?: Array<{ message: string; code?: string | null }>;
				success?: boolean;
			};

			if (data.errors?.length) {
				setError(tr(accountErrorKey("forgotPassword", data.errors[0].code)));
				return;
			}

			setResetEmailSent(true);
			setResetMessage(tAuth("resetLinkSent", { email }));
		} catch {
			setError(tr("checkout.errors.generic"));
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<div className="mx-auto my-16 w-full max-w-md">
			<div className="border-border bg-card rounded-lg border p-8 shadow-sm">
				<div className="mb-6 text-center">
					<h1 className="text-2xl font-semibold">{t("welcomeBack")}</h1>
					<p className="text-muted-foreground mt-2 text-sm">
						{t("signIn.noAccount")}{" "}
						<Link
							href={marketHref(params.channel, "/signup")}
							className="text-foreground font-medium underline underline-offset-2 hover:no-underline"
						>
							{t("signIn.createAccountLink")}
						</Link>
					</p>
				</div>

				<form method="post" onSubmit={handleLogin} className="space-y-4">
					{error && (
						<div role="alert" className="bg-destructive/10 text-destructive rounded-md p-3 text-sm">
							{error}
						</div>
					)}

					{resetMessage && (
						<div
							aria-live="polite"
							className="bg-status-success-bg text-status-success rounded-md p-3 text-sm"
						>
							{resetMessage}
						</div>
					)}

					<div className="space-y-1.5">
						<Label htmlFor="email" className="text-sm font-medium">
							{tAuth("emailPlaceholder")}
						</Label>
						<div className="relative">
							<Mail className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
							<Input
								disabled={hydrating}
								id="email"
								name="email"
								type="email"
								placeholder={t("form.emailPlaceholder")}
								ref={emailInput}
								autoComplete="username"
								spellCheck={false}
								onChange={() => setResetEmailSent(false)}
								className="h-12 pl-10"
								required
							/>
						</div>
					</div>

					<div className="space-y-1.5">
						<Label htmlFor="password" className="text-sm font-medium">
							{tAuth("passwordPlaceholder")}
						</Label>
						<div className="relative">
							<Lock className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
							<Input
								disabled={hydrating}
								id="password"
								name="password"
								type={showPassword ? "text" : "password"}
								placeholder={t("enterPassword")}
								autoComplete="current-password"
								className="h-12 pr-10 pl-10"
								required
							/>
							<button
								type="button"
								onClick={() => setShowPassword(!showPassword)}
								aria-label={showPassword ? t("form.hidePassword") : t("form.showPassword")}
								className="text-muted-foreground hover:text-foreground absolute top-1/2 right-3 -translate-y-1/2"
							>
								{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
							</button>
						</div>
					</div>

					<div className="flex justify-end">
						<button
							type="button"
							onClick={handleForgotPassword}
							disabled={hydrating || isSubmitting}
							className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-2 hover:no-underline disabled:opacity-50"
						>
							{resetEmailSent ? tAuth("resendResetLink") : tAuth("forgotPassword")}
						</button>
					</div>

					<Button
						type="submit"
						disabled={hydrating || isSubmitting}
						className="h-12 w-full text-base font-semibold"
					>
						{isSubmitting ? tAuth("processing") : tAuth("signIn")}
					</Button>
				</form>
			</div>
		</div>
	);
}
