"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Lock, Eye, EyeOff, CheckCircle } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import { Label } from "@/ui/components/ui/label";
import { announceSessionChange, useHydrating } from "@/lib/auth/session-navigation";
import { marketHref } from "@/lib/channel-map";
import { accountErrorKey } from "@/ui/components/account/account-error";

type Props = {
	email: string;
	token: string;
};

export function SetPasswordMode({ email, token }: Props) {
	// A native submit before hydration would reload the form instead of signing in.
	const hydrating = useHydrating();
	const t = useTranslations("account");
	// The checkout's reset form already has these texts in every language.
	const tReset = useTranslations("checkout.contactSection.resetPassword");
	const tr = useTranslations();
	const params = useParams<{ channel: string }>();

	const [showPassword, setShowPassword] = useState(false);
	const [showConfirmPassword, setShowConfirmPassword] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState(false);

	const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		// A password manager can fill both fields without dispatching input events.
		const form = new FormData(e.currentTarget);
		const password = String(form.get("password") ?? "");
		const confirmPassword = String(form.get("confirmPassword") ?? "");
		setError("");

		if (!password) {
			setError(t("errors.enterNewPassword"));
			return;
		}

		if (password.length < 8) {
			setError(tReset("passwordTooShort"));
			return;
		}

		if (password !== confirmPassword) {
			setError(t("passwordsDoNotMatch"));
			return;
		}

		setIsSubmitting(true);

		try {
			const response = await fetch("/api/auth/set-password", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email, token, password }),
			});

			const data = (await response.json()) as {
				errors?: Array<{ message: string; code?: string }>;
				success?: boolean;
			};

			if (data.errors?.length) {
				const err = data.errors[0];
				// Saleor's message is only read to recognise a dead link that came back without a code.
				const code = err.code ?? (/token/i.test(err.message ?? "") ? "INVALID_TOKEN" : null);
				setError(tr(accountErrorKey("setPassword", code)));
				return;
			}

			if (data.success) {
				announceSessionChange();
				setSuccess(true);
				setTimeout(() => {
					// The market URL (/sk), not the internal channel (/sk-eur), which would only redirect.
					window.location.replace(marketHref(params.channel, "/login"));
				}, 2000);
			}
		} catch {
			setError(tr("checkout.errors.generic"));
		} finally {
			setIsSubmitting(false);
		}
	};

	if (success) {
		return (
			<div className="mx-auto my-16 w-full max-w-md">
				<div className="border-border bg-card rounded-lg border p-8 shadow-sm">
					<div className="flex flex-col items-center gap-4 text-center">
						<div className="bg-status-success-bg flex h-16 w-16 items-center justify-center rounded-full">
							<CheckCircle className="text-status-success h-8 w-8" />
						</div>
						<h1 className="text-2xl font-semibold">{t("passwordUpdated")}</h1>
						<p className="text-muted-foreground">{t("reset.success")}</p>
						<p className="text-muted-foreground text-sm">{t("redirecting")}</p>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="mx-auto my-16 w-full max-w-md">
			<div className="border-border bg-card rounded-lg border p-8 shadow-sm">
				<div className="mb-6 text-center">
					<h1 className="text-2xl font-semibold">{t("setNewPassword")}</h1>
					<p className="text-muted-foreground mt-2 text-sm">
						{t.rich("reset.subtitle", {
							email,
							strong: (chunks) => <span className="font-medium">{chunks}</span>,
						})}
					</p>
				</div>

				<form method="post" onSubmit={handleSubmit} className="space-y-4">
					<input type="hidden" name="username" value={email} autoComplete="username" />
					{error && (
						<div role="alert" className="bg-destructive/10 text-destructive rounded-md p-3 text-sm">
							{error}
						</div>
					)}

					<div className="space-y-1.5">
						<Label htmlFor="password" className="text-sm font-medium">
							{tReset("newPasswordLabel")}
						</Label>
						<div className="relative">
							<Lock className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
							<Input
								disabled={hydrating}
								id="password"
								name="password"
								type={showPassword ? "text" : "password"}
								placeholder={t("minEightChars")}
								autoComplete="new-password"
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

					<div className="space-y-1.5">
						<Label htmlFor="confirmPassword" className="text-sm font-medium">
							{tReset("confirmPasswordLabel")}
						</Label>
						<div className="relative">
							<Lock className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
							<Input
								disabled={hydrating}
								id="confirmPassword"
								name="confirmPassword"
								type={showConfirmPassword ? "text" : "password"}
								placeholder={t("confirmPassword")}
								autoComplete="new-password"
								className="h-12 pr-10 pl-10"
								required
							/>
							<button
								type="button"
								onClick={() => setShowConfirmPassword(!showConfirmPassword)}
								aria-label={showConfirmPassword ? t("form.hidePassword") : t("form.showPassword")}
								className="text-muted-foreground hover:text-foreground absolute top-1/2 right-3 -translate-y-1/2"
							>
								{showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
							</button>
						</div>
					</div>

					<Button
						type="submit"
						disabled={hydrating || isSubmitting}
						className="h-12 w-full text-base font-semibold"
					>
						{isSubmitting ? tr("checkout.contactSection.processing") : tReset("submit")}
					</Button>

					<div className="text-center">
						<Link
							href={marketHref(params.channel, "/login")}
							className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-2 hover:no-underline"
						>
							{tReset("backToSignIn")}
						</Link>
					</div>
				</form>
			</div>
		</div>
	);
}
